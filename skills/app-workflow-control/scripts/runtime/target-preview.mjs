import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { assetKey } from './module-art.mjs';
import { createReviewReader } from './stage5-review-records.mjs';
import { validateVisualOverflow } from './target-layout.mjs';
import { validateDialogLayout } from './dialog-backdrop.mjs';
import { assetLayer, canvas, checkBox, PIXEL_LIMIT } from './target-preview-assets.mjs';
import { textOrigin } from './target-layer-metrics.mjs';
import { bitmapLayer } from './target-text-bitmap.mjs';
import { checkColor, readTextResource } from './target-text-resources.mjs';

/** XML 只用于技术标注和字体排版，外部文案不得变成 SVG 元素或 Pango 指令。 */
function escapeLabel(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** 用实际字形透明度生成预览效果。先决定字面位置，再添加效果，避免阴影把字面中心推离原稿。 */
async function nativeEffects(sharp, input, rect, box, text, label) {
  const { stroke, shadow } = text;
  const layers = [];
  /** 效果单独放在字面下方，禁止裁掉越界的描边或投影再报告通过。 */
  async function effect(color, radius, dx, dy, blur) {
    const pad = radius + Math.ceil(blur * 3);
    const left = rect.x - pad + Math.round(dx), top = rect.y - pad + Math.round(dy);
    const width = rect.width + 2 * pad, height = rect.height + 2 * pad;
    checkBox({ x: left, y: top, width, height }, { ...box, x: 0, y: 0 }, label + ' 文字效果');
    const padded = await canvas(sharp, { width, height }).composite([{ input, left: pad, top: pad }]).png().toBuffer();
    const alpha = await sharp(padded).extractChannel('alpha').png().toBuffer();
    const mask = sharp(alpha);
    // Sharp 的形态学以黑色为前景；透明度蒙版白色表示字形，向外扩白须腐蚀黑底。
    if (radius) mask.erode(radius);
    if (blur) mask.blur(Math.max(0.3, blur));
    const bytes = await mask.greyscale().raw().toBuffer();
    // 先用单通道遮罩保留抗锯齿，再把颜色自身的透明度乘入遮罩。
    const opacity = parseInt(color.slice(7) || 'ff', 16);
    if (opacity < 255) for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(bytes[i] * opacity / 255);
    const paint = sharp({ create: { width, height, channels: 3, background: color.slice(0, 7) } });
    layers.push({ left, top, input: await paint.joinChannel(bytes, { raw: { width, height, channels: 1 } }).png().toBuffer() });
  }
  if (shadow) await effect(shadow.color, 0, shadow.x, shadow.y, shadow.blur);
  if (stroke?.width) await effect(stroke.color, Math.ceil(stroke.width), 0, 0, 0);
  layers.push({ input, left: rect.x, top: rect.y });
  return { input: await canvas(sharp, box).composite(layers).png().toBuffer(), left: box.x, top: box.y };
}

/** 位图、字图保留烘焙的颜色和效果。原生排版仅作近似，真实字库、基线与效果须在 V3 核对。 */
async function textLayer(sharp, read, repo, text, box, label) {
  const resource = readTextResource(repo, read, text, box, label);
  if (text.renderMode === 'bitmap') return bitmapLayer(sharp, resource, box);
  if (text.renderMode === 'image') {
    const { bytes, width, height, left, top } = resource;
    const input = await sharp(bytes).resize(width, height, { fit: 'fill' }).png().toBuffer();
    return { input: await canvas(sharp, box).composite([{ input, left, top }]).png().toBuffer(), left: box.x, top: box.y };
  }
  const { value, fontSize, fontFamily, fontWeight, letterSpacing, lineHeight, baseline, color, align = 'center' } = text;
  const alpha = parseInt(color.slice(7) || 'ff', 16) * 257;
  // 72 dpi 下每个设计单位对应 1024 个 Pango 单位；绝对行高不依赖机器默认字族。
  const style = (fontWeight === undefined ? '' : ' weight="' + fontWeight + '"')
    + (letterSpacing === undefined ? '' : ' letter_spacing="' + Math.round(letterSpacing * 1024) + '"')
    + (lineHeight === undefined ? '' : ' line_height="' + Math.round(lineHeight * 1024) + '"');
  const markup = '<span foreground="' + color.slice(0, 7) + '" alpha="' + alpha + '"' + style + '>' + escapeLabel(value) + '</span>';
  const font = [fontFamily, ...(text.fallbackFamilies ?? [])].join(', ') + ' ' + fontSize;
  const image = sharp({ text: { text: markup, font, fontfile: resource.fontfile, dpi: 72, rgba: true, align } });
  const { width, height } = await image.metadata();
  if (width > box.width || height > box.height) throw new WorkflowError(label + ' 文字超出布局，请调整字号或尺寸');
  const origin = textOrigin(box, width, height, align);
  const input = await image.png().toBuffer();
  if (baseline === undefined && !text.stroke && !text.shadow) return { input, ...origin };
  // Sharp 只提供裁掉留白的墨迹框，按常用上伸部比例估计首行基线，不作为实际排版读数。
  const top = baseline === undefined ? origin.top - box.y : Math.round(baseline - Math.min(height, fontSize * 0.8));
  if (top < 0 || top + height > box.height) throw new WorkflowError(label + ' 文字超出基线允许的布局范围');
  return nativeEffects(sharp, input, { x: origin.left - box.x, y: top, width, height }, box, text, label);
}

/** 生产组、拆解组件、素材清单三方必须指向同一资源，禁止通过换路径复用另一目标的记录。 */
async function renderLayer(sharp, read, options, { component, node }) {
  const { repo, groups, assets } = options;
  const { id, groupId, role, artTarget } = component;
  const box = node.bounds;
  const label = 'V2.4 组件 ' + id;
  const group = groups.find(item => item.id === groupId);
  if (!group) throw new WorkflowError(label + ' 未绑定生产组');
  if (role === 'text') return textLayer(sharp, read, repo, component.text, box, label);
  const matches = group.art?.filter(entry => entry.target === artTarget) ?? [];
  const [art] = matches;
  if (!artTarget || matches.length !== 1 || art.kind !== role) throw new WorkflowError(label + ' 缺少唯一匹配的美术来源');
  let input;
  if (role === 'solid') {
    checkColor(art.color, label);
    if (Object.keys(art).length !== 3) throw new WorkflowError(label + ' 仅允许纯色填充');
    input = await sharp({ create: { width: box.width, height: box.height, channels: 4, background: art.color } }).png().toBuffer();
  } else {
    const rows = assets.filter(item => item.componentId === id);
    if (role !== 'asset' || rows.length !== 1 || !rows[0].assetRef || !art.assetRef
      || assetKey(art.assetRef) !== assetKey(rows[0].assetRef)) {
      throw new WorkflowError(label + ' 素材记录缺失、重复或与生产组不一致');
    }
    input = await assetLayer(sharp, read, repo, rows[0], box, label, component.production);
  }
  return { input, top: box.y, left: box.x };
}

/** 标注编号优先放在组件内，父子角点重合时改用另一角或附近空位。 */
function markerBox(box, used, viewport, width) {
  const x = Math.min(box.x, Math.max(0, viewport.width - width));
  const y = Math.min(box.y, Math.max(0, viewport.height - 22));
  const right = Math.max(x, box.x + box.width - width), bottom = Math.max(y, box.y + box.height - 22);
  const candidates = [[x, y], [right, y], [x, bottom], [right, bottom]];
  for (const dy of [24, -24, 48, -48]) {
    if (y + dy >= 0 && y + dy + 22 <= viewport.height) candidates.push([x, y + dy]);
  }
  const candidate = candidates.find(([a, b]) => used.every(([u, v]) => Math.abs(a - u) >= width || Math.abs(b - v) >= 22));
  used.push(candidate ?? candidates[0]);
  return used.at(-1);
}

/** 先检查右栏的像素预算，避免超限任务在读取全部正式素材后才失败。 */
function annotationSize(viewport, count) {
  const width = viewport.width + 560, height = Math.max(viewport.height, 54 + count * 62);
  if (width * height > PIXEL_LIMIT || height > 32000) throw new WorkflowError('V2.4 布局标注尺寸过大');
  return { width, height };
}

/** 继承原布局标注的画面加右栏形式，编号固定为拆解顺序，不依赖某个技术栈或屏幕截图。 */
async function annotate(sharp, assembled, active, viewport, safeArea, { width, height }) {
  const origin = viewport.width + 16;
  const numbers = new Map(active.map(({ node, number }) => [node.id, '#' + number]));
  const used = [], markers = [], frames = [], rows = [];
  const badgeWidth = 16 + String(active.at(-1).number).length * 10;
  for (const [i, { component, node, number }] of active.entries()) {
    const { bounds, parentId, referenceId, axisAlignment, zOrder, offset } = node;
    const { x, y, width: w, height: h } = bounds;
    const stroke = component.role === 'container' ? '#f77821' : '#06badf';
    const [mx, my] = markerBox(bounds, used, viewport, badgeWidth);
    frames.push('<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" stroke="' + stroke + '"/>');
    if (my < y || my >= y + h) {
      frames.push('<line x1="' + x + '" y1="' + y + '" x2="' + mx + '" y2="' + my + '" stroke="' + stroke + '"/>');
    }
    markers.push('<g transform="translate(' + mx + ' ' + my + ')"><rect width="' + badgeWidth
      + '" height="22" fill="#162338" stroke="' + stroke + '"/><text x="5" y="16" fill="white">#' + number + '</text></g>');
    const parent = numbers.get(parentId) ?? (node.root === 'viewport' ? '视口' : '安全区');
    const reference = numbers.get(referenceId) ?? (referenceId === 'viewport' ? '视口' : referenceId === 'safe-area' ? '安全区' : parent);
    const name = String(component.name ?? component.id).slice(0, 27);
    const anchor = axisAlignment.horizontal + ' / ' + axisAlignment.vertical;
    const shift = offset ? '  偏移 ' + offset.x + ', ' + offset.y : '';
    rows.push('<g transform="translate(' + origin + ' ' + (58 + i * 62) + ')">'
      + '<text fill="#fff">#' + number + '   ' + escapeLabel(name) + '</text>'
      + '<text y="18">父级 ' + parent + '   参照 ' + reference + '   ' + escapeLabel(anchor + shift) + '</text>'
      + '<text y="36">' + escapeLabel('位置 ' + x + ', ' + y + '   尺寸 ' + w + ' × ' + h + '   Z ' + zOrder
        + '   ' + node.sizePolicy + ' / ' + node.clipPolicy) + '</text></g>');
  }
  // 标注单独合成，任何框线、编号、说明都不能写入用于 V4 对照的纯素材预览。
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" font-size="14" font-family="sans-serif">'
    + '<g fill="none" stroke-width="2"><rect stroke="#57cd79" stroke-dasharray="6 4" x="' + safeArea.x + '" y="' + safeArea.y
    + '" width="' + safeArea.width + '" height="' + safeArea.height + '"/>' + frames.join('') + '</g>' + markers.join('')
    + '<rect x="' + viewport.width + '" width="560" height="' + height + '" fill="#162338"/><g fill="#cbdced">'
    + '<text x="' + origin + '" y="26">V2.4   布局标注     绿虚线 · 安全区     橙 · 容器     蓝 · 组件</text>'
    + rows.join('') + '</g></svg>';
  return canvas(sharp, { width, height }).composite([{ input: assembled, left: 0, top: 0 }, { input: Buffer.from(svg) }]).png().toBuffer();
}

/** 各状态节点的绝对框必须与拆解一致；父级、重叠和参照关系由 V2.2 先行推导。 */
function activeNodes({ viewport, safeArea, stateId, components, nodes }) {
  if (![viewport?.width, viewport?.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384)
    || viewport.width * viewport.height > PIXEL_LIMIT) throw new WorkflowError('V2.4 视口尺寸无效或过大');
  const screen = { x: 0, y: 0, width: viewport.width, height: viewport.height };
  checkBox(safeArea, screen, 'V2.4 安全区');
  if (!Array.isArray(components) || !Array.isArray(nodes) || components.length !== nodes.length || !stateId) {
    throw new WorkflowError('V2.4 需要代表状态和逐项对应的组件、布局节点');
  }
  const active = [];
  for (const [i, component] of components.entries()) {
    if (!Array.isArray(component?.stateIds)) throw new WorkflowError('V2.4 缺少组件状态');
    if (!component.stateIds.includes(stateId)) continue;
    const node = nodes[i];
    if (!component.id || component.id !== node?.id || !Number.isSafeInteger(node.zOrder)
      || !node.axisAlignment || !isDeepStrictEqual(component.bounds, node.bounds)) {
      throw new WorkflowError('V2.4 组件与布局节点不一致 ' + component.id);
    }
    checkBox(node.bounds, screen, 'V2.4 组件 ' + component.id);
    active.push({ component, node, number: i + 1 });
  }
  const boxes = new Map(active.map(({ node }) => [node.id, node.bounds]));
  for (const { node } of active) {
    const parent = node.parentId === null ? (node.root === 'viewport' ? screen : safeArea) : boxes.get(node.parentId);
    if (!parent || boxes.size !== active.length) throw new WorkflowError('V2.4 组件重复或缺少同一状态的父级 ' + node.id);
    if (node.visualOverflow === undefined) checkBox(node.bounds, parent, 'V2.4 父级内组件 ' + node.id);
  }
  validateDialogLayout(active.map(({ component }) => component), active.map(({ node }) => node), viewport);
  validateVisualOverflow(active.map(({ node }) => node), safeArea);
  return active;
}

/** 完整预览和纯背景组合使用同一层序与分批策略，按需读取当前批次的图层。 */
export async function compositeLayers(sharp, viewport, layers, loadLayer) {
  return (await composeState(sharp, viewport, layers, loadLayer)).assembled;
}

/** 同批送入组合与无字画布，保持原有遮挡顺序；不能先铺无字图再统一叠字。 */
async function composeState(sharp, viewport, layers, loadLayer, separateText = false) {
  layers.sort((a, b) => a.node.zOrder - b.node.zOrder);
  let assembled, material, batch = [], plain = [], pixels = 0;
  /** 每批只保留压缩结果，避免在多个状态间累计解码像素。 */
  const paint = (previous, inputs) => (previous ? sharp(previous) : canvas(sharp, viewport)).composite(inputs).png().toBuffer();
  for (const [i, entry] of layers.entries()) {
    try {
      const layer = await loadLayer(entry);
      batch.push(layer);
      if (separateText && entry.component.role !== 'text') plain.push(layer);
      pixels += entry.node.bounds.width * entry.node.bounds.height;
      // 多个全屏图层分批落到同一张画布，限制排队中的解码内存，同时保留全局层序。
      if (pixels >= PIXEL_LIMIT || batch.length >= 128 || i === layers.length - 1) {
        assembled = await paint(assembled, batch);
        if (plain.length) material = await paint(material, plain);
        batch = [];
        plain = [];
        pixels = 0;
      }
    } catch (error) {
      if (error instanceof WorkflowError) throw error;
      throw new WorkflowError('V2.4 组件 ' + entry.node.id + ' 解码或合成失败 ' + error.message);
    }
  }
  return { assembled, material: separateText ? material ?? await canvas(sharp, viewport).png().toBuffer() : assembled };
}

/** 从同一批已验摘要的正式资源生成预览与标注。正式装配可同步收集混合前的独立图层证据。 */
export async function renderTargetPreview(options, measureLayer, saveState) {
  const active = activeNodes(options);
  const layers = active.filter(entry => entry.component.role !== 'container');
  if (!layers.length) throw new WorkflowError('V2.4 代表状态缺少可绘制组件');
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  const read = createReviewReader();
  const { viewport, safeArea } = options;
  const panel = annotationSize(viewport, active.length);
  const rendered = new Set(), shared = new Map();
  let cacheBytes = 0;
  /** 量取的就是即将送入合成器的内容，保留选帧、裁切、补边及文字对齐后的真实偏移。 */
  async function loadLayer(entry) {
    const { component } = entry;
    if (shared.has(component.id)) return shared.get(component.id);
    const layer = await renderLayer(sharp, read, options, entry);
    if (measureLayer && !rendered.has(component.id)) await measureLayer(sharp, component, layer);
    rendered.add(component.id);
    // 共用层只量一次。压缩位图缓存满后允许重绘，避免随状态数增长常驻内存。
    if (component.stateIds.length > 1 && cacheBytes + layer.input.length <= 16 * 1024 * 1024) {
      shared.set(component.id, layer);
      cacheBytes += layer.input.length;
    }
    return layer;
  }
  /** 从透明画布重建每个有稿状态，避免直接在主稿上覆盖导致已隐藏的图层残留。 */
  async function assemble(stateId, entries) {
    if (!entries.length) throw new WorkflowError('V2.4 差异状态缺少可绘制组件 ' + stateId);
    const separate = Boolean(saveState) && entries.some(entry => entry.component.role === 'text');
    const result = await composeState(sharp, viewport, entries, loadLayer, separate);
    if (saveState) await saveState(sharp, stateId, result);
    return result.assembled;
  }
  const assembled = await assemble(options.stateId, layers);
  for (const stateId of options.variantStateIds ?? []) {
    const entries = activeNodes({ ...options, stateId }).filter(entry => entry.component.role !== 'container');
    await assemble(stateId, entries);
  }
  for (const component of options.components) {
    if (component.role === 'text' && !rendered.has(component.id)) {
      await textLayer(sharp, read, options.repo, component.text, component.bounds, 'V2.4 差异状态文字 ' + component.id);
    }
  }
  // 与控制器的 PNG 回读上限一致，禁止保存之后才发现无法在 V4 加载。
  const annotation = await annotate(sharp, assembled, active, viewport, safeArea, panel);
  if (Math.max(assembled.length, annotation.length) > 16 * 1024 * 1024) {
    throw new WorkflowError('V2.4 组合预览或布局标注超过 16 MiB，请检查目标尺寸和素材');
  }
  return { assembled, annotation };
}
