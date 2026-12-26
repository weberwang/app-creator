import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { assetKey } from './module-art.mjs';
import { createReviewReader } from './stage5-review-records.mjs';
import { validateVisualOverflow } from './target-layout.mjs';
import { validateDialogLayout } from './dialog-backdrop.mjs';
import { assetLayer, canvas, checkBox, PIXEL_LIMIT } from './target-preview-assets.mjs';
import { layerFontFile, textOrigin } from './target-layer-metrics.mjs';

/** XML 只用于技术标注和字体排版，外部文案不得变成 SVG 元素或 Pango 指令。 */
function escapeLabel(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** 允许带统一透明度的纯色，不允许透传 Sharp 的画笔参数或不可见的空层。 */
function checkColor(color, label) {
  if (typeof color !== 'string' || !/^#[a-f\d]{6}(?:[a-f\d]{2})?$/iu.test(color) || color.slice(7) === '00') {
    throw new WorkflowError(label + ' 须为可见的 #RRGGBB 或 #RRGGBBAA 纯色');
  }
}

/** 用已登记的字体或系统字体原字号排版，尺寸不足时阻止生产，避免自动缩小掩盖布局问题。 */
async function textLayer(sharp, read, repo, text, box, label) {
  const { value, fontSize, fontFamily, color, align = 'center' } = text ?? {};
  checkColor(color, label);
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value)
    || typeof fontFamily !== 'string' || !fontFamily.trim() || !/^[\p{L}\p{N} .,_-]{1,128}$/u.test(fontFamily)
    || !Number.isFinite(fontSize) || fontSize < 1 || fontSize > 1024 || !['left', 'center', 'right'].includes(align)) {
    throw new WorkflowError(label + ' 文字、字体、字号或对齐参数无效');
  }
  const alpha = parseInt(color.slice(7) || 'ff', 16) * 257;
  const markup = '<span foreground="' + color.slice(0, 7) + '" alpha="' + alpha + '">' + escapeLabel(value) + '</span>';
  const fontfile = layerFontFile(repo, read, text, label);
  const image = sharp({ text: { text: markup, font: fontFamily + ' ' + fontSize, fontfile, dpi: 72, rgba: true, align } });
  const { width, height } = await image.metadata();
  if (width > box.width || height > box.height) throw new WorkflowError(label + ' 文字超出布局，请调整字号或尺寸');
  return { input: await image.png().toBuffer(), ...textOrigin(box, width, height, align) };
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
  layers.sort((a, b) => a.node.zOrder - b.node.zOrder);
  let assembled, batch = [], pixels = 0;
  for (const [i, entry] of layers.entries()) {
    try {
      batch.push(await loadLayer(entry));
      pixels += entry.node.bounds.width * entry.node.bounds.height;
      // 多个全屏图层分批落到同一张画布，限制排队中的解码内存，同时保留全局层序。
      if (pixels >= PIXEL_LIMIT || batch.length >= 128 || i === layers.length - 1) {
        const current = assembled ? sharp(assembled) : canvas(sharp, viewport);
        assembled = await current.composite(batch).png().toBuffer();
        batch = [];
        pixels = 0;
      }
    } catch (error) {
      if (error instanceof WorkflowError) throw error;
      throw new WorkflowError('V2.4 组件 ' + entry.node.id + ' 解码或合成失败 ' + error.message);
    }
  }
  return assembled;
}

/** 从同一批已验摘要的正式资源生成预览与标注。正式装配可同步收集混合前的独立图层证据。 */
export async function renderTargetPreview(options, measureLayer) {
  const active = activeNodes(options);
  const layers = active.filter(entry => entry.component.role !== 'container');
  if (!layers.length) throw new WorkflowError('V2.4 代表状态缺少可绘制组件');
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  const read = createReviewReader();
  const { viewport, safeArea } = options;
  /** 量取的就是即将送入合成器的内容，保留选帧、裁切、补边及文字对齐后的真实偏移。 */
  async function loadLayer(entry) {
    const layer = await renderLayer(sharp, read, options, entry);
    if (measureLayer) await measureLayer(sharp, entry.component, layer);
    return layer;
  }
  // 同一组件的排版与装配方式由 V2.2 固定。差异态只渲染新出现的组件，不重复拼整屏。
  const rendered = new Set(active.map(({ component }) => component.id));
  for (const stateId of options.variantStateIds ?? []) {
    for (const entry of activeNodes({ ...options, stateId })) {
      const { component } = entry;
      if (component.role === 'container' || rendered.has(component.id)) continue;
      await loadLayer(entry);
      rendered.add(component.id);
    }
  }
  for (const component of options.components) {
    if (component.role === 'text' && !rendered.has(component.id)) {
      await textLayer(sharp, read, options.repo, component.text, component.bounds, 'V2.4 差异状态文字 ' + component.id);
    }
  }
  const panel = annotationSize(viewport, active.length);
  const assembled = await compositeLayers(sharp, viewport, layers, loadLayer);
  // 与控制器的 PNG 回读上限一致，禁止保存之后才发现无法在 V4 加载。
  const annotation = await annotate(sharp, assembled, active, viewport, safeArea, panel);
  if (Math.max(assembled.length, annotation.length) > 16 * 1024 * 1024) {
    throw new WorkflowError('V2.4 组合预览或布局标注超过 16 MiB，请检查目标尺寸和素材');
  }
  return { assembled, annotation };
}
