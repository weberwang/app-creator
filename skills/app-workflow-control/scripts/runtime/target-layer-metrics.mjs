import { repoPath, WorkflowError } from './io.mjs';
import { createReviewReader, digest } from './stage5-review-records.mjs';
import { checkBox, PIXEL_LIMIT } from './target-preview-assets.mjs';
import { readTargetJson, requireEqual } from './target-records.mjs';
import { regionKey } from './target-measurements.mjs';

/** 字体文件同样是生产输入。拒绝未验摘要的绝对路径及仅靠改扩展名伪装的文件。 */
export function layerFontFile(repo, read, { fontRef }, label) {
  if (fontRef === undefined) return;
  const { path, bytes } = read(repo, fontRef, label + ' 字体文件', 64 * 1024 * 1024);
  if (bytes.length < 12 || !(bytes.readUInt32BE(0) === 0x00010000
      || ['OTTO', 'true', 'ttcf', 'wOFF', 'wOF2'].includes(bytes.toString('latin1', 0, 4)))) {
    throw new WorkflowError(label + ' 字体文件格式无效');
  }
  return repoPath(repo, path).absolute;
}

/** 生成和回读共用整像素起点，奇数余量向右、向下保留一像素。 */
export function textOrigin(box, width, height, align = 'center') {
  const spare = box.width - width;
  const left = align === 'center' ? Math.floor(spare / 2) : align === 'right' ? spare : 0;
  return { left: box.x + left, top: box.y + Math.floor((box.height - height) / 2) };
}

/** 只对单层渲染产物取样。每行每列保留最高 alpha，极弱的半透明光效和字形抗锯齿仍属于可见内容。 */
export async function measureTargetLayer(sharp, { id }, { input, left, top }) {
  const { data, info: { width, height } } = await sharp(input, { limitInputPixels: PIXEL_LIMIT })
    .ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
  const columns = Buffer.alloc(width), rows = Buffer.alloc(height);
  for (let y = 0, offset = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[offset++];
      if (alpha > columns[x]) columns[x] = alpha;
      if (alpha > rows[y]) rows[y] = alpha;
    }
  }
  return { id, left, top, columns: columns.toString('base64'), rows: rows.toString('base64') };
}

/** 投影的字节数就是栅格尺寸，无须在冻结或跨机器回读时重新排版文本。 */
function projection(encoded, limit, label, threshold = 1) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(limit / 3) * 4) {
    throw new WorkflowError(label + ' 缺少有效的透明度投影');
  }
  const values = Buffer.from(encoded, 'base64');
  const first = values.findIndex(alpha => alpha >= threshold);
  if (first < 0 || values.length > limit || values.toString('base64') !== encoded) {
    throw new WorkflowError(label + ' 透明度投影无效、全透明或超出组件');
  }
  // 超长横幅的投影不能展开成函数参数，否则会超过引擎调用栈上限。
  return { length: values.length, first, size: values.findLastIndex(alpha => alpha >= threshold) - first + 1,
    peak: values.reduce((a, b) => Math.max(a, b), 0) };
}

/** 记录请求的字体和实际墨迹。Pango 可能逐字回退，文件摘要无法证明每个字形最终命中了哪个字体。 */
function fontDetails({ fontFamily, fontSize, align = 'center', fontRef, imageRef, atlasRef, descriptorRef, stroke, shadow, baseline }) {
  if (imageRef || atlasRef) return { fontFamily, fontSize, align,
    ...(imageRef ? { imageRef } : { atlasRef, descriptorRef }) };
  const extra = stroke || shadow || baseline !== undefined ? '，描边、阴影或基线以 V3 原生采样为准' : '';
  return {
    fontFamily, fontSize, align, ...(fontRef && { fontRef }), fontVerified: false,
    fontWarning: (fontRef ? '已核验指定字体文件摘要，仍需确认实际字体及逐字回退'
      : '使用系统字体排版，无法证明实际命中字库，请核对运行字体或在 V2.3 提供正式字体') + extra,
  };
}

/** 由图层证据重建绝对可见框，防止把布局框或手填 visibleBounds 当作实测值。 */
function measuredBounds(component, sample, threshold = 1) {
  const { bounds, role, text } = component;
  const label = 'V2.4 图层 ' + component.id;
  const x = projection(sample.columns, bounds.width, label, threshold);
  const y = projection(sample.rows, bounds.height, label, threshold);
  // 同一张图的两个投影必须包含相同的全局最大值。
  if (x.peak !== y.peak) throw new WorkflowError(label + ' 透明度投影不一致');
  const { left, top } = sample;
  if (role === 'text') {
    requireEqual({ left, top }, textOrigin(bounds, x.length, y.length, text.align), label + ' 文字对齐');
  } else {
    requireEqual({ x: left, y: top, width: x.length, height: y.length }, bounds, label + ' 装配范围');
  }
  const visible = { x: left + x.first, y: top + y.first, width: x.size, height: y.size };
  checkBox(visible, bounds, label);
  if (threshold === 1 && (role === 'solid' || component.production?.background)) requireEqual(visible, bounds, label + ' 满幅填充');
  return visible;
}

/** 以冻结的组件及状态顺序生成清单。共享组件只存一份像素投影，每个有稿状态都保留独立对照行。 */
export function buildTargetLayerMetrics(context, assembledPreviewRef, samples) {
  const { brief, design, layout: { components, nodes }, assets, data: { groups }, steps } = context;
  const states = [brief.stateId, ...(design?.variants ?? []).map(row => row.stateId)];
  if (!Array.isArray(samples)) throw new WorkflowError('V2.4 缺少图层实测证据');
  const remaining = new Map(samples.map(sample => [sample?.id, sample]));
  if (remaining.size !== samples.length) throw new WorkflowError('V2.4 图层实测证据重复');
  const layers = [];
  for (const component of components) {
    const { id, role, stateIds } = component;
    if (role === 'container') continue;
    const active = states.filter(state => stateIds.includes(state));
    if (!active.length) continue;
    const sample = remaining.get(id);
    if (!sample) throw new WorkflowError('V2.4 缺少图层实测证据 ' + id);
    remaining.delete(id);
    const visibleBounds = measuredBounds(component, sample);
    const font = role === 'text' ? fontDetails(component.text) : {};
    for (const stateId of active) {
      // 阈值来自已确认的独立标注。仅当主体与外影能按透明度分离时才声明，不能用渲染结果倒推阈值。
      const source = context.baseline?.regions.get(regionKey(stateId, id));
      const body = source?.subjectBounds ? { subjectBounds: measuredBounds(component, sample, source.subjectAlpha) } : {};
      layers.push({ id, stateId, visibleBounds, ...body, ...font });
    }
  }
  if (remaining.size) throw new WorkflowError('V2.4 含未绑定显示组件的图层实测证据');
  // 收据承接本轮清单，摘要还覆盖直接调用装配器时的真实输入，不能移植另一张同尺寸预览的证据。
  const binding = digest(JSON.stringify([steps?.assets?.ref, brief.stateId, brief.viewport, brief.safeArea,
    design?.masterRef, design?.variants, components, nodes, groups, assets, assembledPreviewRef, samples]));
  return { binding, samples, layers };
}

/** 在同步冻结链上复核实际文件、字体和输入关联，逐项复算可见范围及状态覆盖。 */
export function checkTargetLayerMetrics(repo, context, preview = context.steps?.preview?.result) {
  const { layerMetricsRef, assembledPreviewRef } = preview ?? {};
  const label = 'V2.4 图层实测证据';
  const stepPath = context.steps?.preview?.ref?.path;
  const path = assembledPreviewRef?.path;
  if (typeof path !== 'string' || !path.endsWith('/preview/assembled.png')
      || (stepPath && stepPath !== path.replace(/preview\/assembled\.png$/u, 'step.json'))
      || layerMetricsRef?.path !== path.replace(/assembled\.png$/u, 'layer-metrics.json')) {
    throw new WorkflowError(label + ' 缺失或与组合预览目录不一致');
  }
  const metrics = readTargetJson(repo, layerMetricsRef, label);
  const expected = buildTargetLayerMetrics(context, assembledPreviewRef, metrics?.samples);
  requireEqual(metrics, expected, label);
  const read = createReviewReader();
  for (const component of context.layout.components) {
    if (component.role === 'text') layerFontFile(repo, read, component.text, 'V2.4 组件 ' + component.id);
  }
  return expected;
}
