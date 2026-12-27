import { WorkflowError } from './io.mjs';
import { regionKey } from './target-measurements.mjs';
import { runtimeTextChecks, validateTextPlan } from './target-typography.mjs';

/** 原稿标注与视觉主体允许两设计单位的测量差；运行节点对冻结框仍遵守原半像素约束。 */
const LIMIT = 2;
/** 使用可读名称定位两个对象的相对关系。 */
const labels = { gapX: '水平净距', gapY: '垂直净距', centerX: '水平中心差', centerY: '垂直中心差',
  widthRatio: '宽度比', heightRatio: '高度比' };

/** 相对距离保留符号，防止前后位置反转或重叠后得到相同绝对距离。 */
function relationValue(metric, a, b) {
  switch (metric) {
    case 'gapX': return b.x - a.x - a.width;
    case 'gapY': return b.y - a.y - a.height;
    case 'centerX': return b.x + b.width / 2 - a.x - a.width / 2;
    case 'centerY': return b.y + b.height / 2 - a.y - a.height / 2;
    case 'widthRatio': return a.width / b.width;
    case 'heightRatio': return a.height / b.height;
  }
}

/** 尺寸和远端边缘都需验证，避免原点偏移与缩小互相抵消。每个框报告偏差最大的指标。 */
function compareBox(expected, actual, label) {
  if (![actual?.x, actual?.y, actual?.width, actual?.height].every(Number.isFinite)
      || actual.width <= 0 || actual.height <= 0) {
    return { metric: label, expected: null, actual: null, delta: null, status: 'block', reason: '缺少有效实测矩形' };
  }
  const fields = ['左', '上', '宽', '高', '右', '下'];
  /** 顺序与指标一一对应。 */
  const edges = box => [box.x, box.y, box.width, box.height, box.x + box.width, box.y + box.height];
  const a = edges(expected), b = edges(actual);
  let worst = 0;
  for (let i = 1; i < fields.length; i++) {
    if (Math.abs(a[i] - b[i]) > Math.abs(a[worst] - b[worst])) worst = i;
  }
  return compareValue(label + '·' + fields[worst], a[worst], b[worst], LIMIT);
}

/** 不让输入方指定容差。比值用相对误差，像素距离用绝对误差。 */
function compareValue(metric, expected, actual, limit) {
  const delta = actual - expected;
  const status = !Number.isFinite(delta) || Math.abs(delta) > limit + 1e-6 ? 'block'
    : Math.abs(delta) > limit / 2 + 1e-6 ? 'warn' : 'pass';
  return { metric, expected, actual, delta, status };
}

/** 缺少可证明的边界或字形来源只列入人工核对，不能伪造为零偏差。 */
function pending(metric, reason) {
  return { metric, expected: null, actual: null, delta: null, status: 'pending', reason };
}

/** 依据状态匹配设计标注。布局阶段只检查可读几何，预览与运行再使用真实图层和原生读数。 */
export function fidelityChecks(baseline, components, stateId, stage, samples = [], previewLayers = []) {
  const { regions, relations } = baseline;
  const layout = stage === 'V2.2', runtime = stage === 'V3';
  const byId = new Map(components.map(item => [item.id, item]));
  const measured = new Map(), pairs = new Map(), checks = [];
  const frozen = new Map(previewLayers.map(row => [regionKey(row.stateId, row.id), row]));
  for (const row of samples) {
    const key = regionKey(row?.stateId ?? stateId, row?.id);
    if (measured.has(key)) throw new WorkflowError('重复的图层或运行采样 ' + row.id);
    measured.set(key, row);
  }
  for (const item of components) {
    if (item.role === 'container') continue;
    const reference = item.referenceStateId ?? stateId;
    if (!regions.has(regionKey(reference, item.id)) ||
        (item.stateIds.includes(stateId) && !regions.has(regionKey(stateId, item.id)))) {
      throw new WorkflowError(item.id + ' 缺少独立原稿测量，不能用拆解坐标代替');
    }
  }
  for (const [key, region] of regions) {
    const { id, role, stateId: state, bounds, visibleBounds } = region;
    const item = byId.get(id);
    if (!item?.stateIds.includes(state) || item.role !== role || (role === 'text' && item.text?.value !== region.value)) {
      throw new WorkflowError(state + '/' + id + ' 与原稿标注的对象、角色、文案或状态不符');
    }
    const sample = measured.get(key);
    /** 记录可定位到具体组件的结果，避免漏掉同屏其他偏差。 */
    const add = result => checks.push({ id, stateId: state, stage, ...result });
    if (layout || runtime) add(compareBox(bounds, layout ? item.bounds : sample?.bounds, '布局'));
    // 差异态不在代表状态的运行树内，仍要独立核对被冻结的节点边缘。
    if (runtime && state !== stateId && sample?.bounds) {
      const { x, y, width, height } = sample.bounds;
      const box = item.bounds;
      const deviation = Math.max(Math.abs(x - box.x), Math.abs(y - box.y),
        Math.abs(x + width - box.x - box.width), Math.abs(y + height - box.y - box.height));
      if (deviation > 0.500001) add(compareValue('差异状态冻结边缘偏移', 0, deviation, 0.5));
    }
    if (layout && role === 'text') validateTextPlan(item, region);
    if (runtime && region.hitBounds) add(compareBox(region.hitBounds, sample?.hitBounds, '点击范围'));
    if (sample?.fontWarning && stage === 'V2.4') add(pending('字体选用', sample.fontWarning));
    const actual = layout ? (item.visibleBounds ?? item.bounds)
      : (sample?.visibleBounds ?? (runtime && role === 'solid' ? sample?.bounds : undefined));
    if (!visibleBounds) {
      add(pending('可见区域', region.pendingReason));
      // 原稿无法分离前景时仍有两个独立要求：预览必须有实际图层，运行也不能相对预览错位。
      if (!layout && !actual) add(compareBox(bounds, actual, '可见区域'));
    } else if (!layout || item.visibleBounds !== undefined) {
      add(compareBox(visibleBounds, actual, '可见区域'));
    }
    if (!layout && region.subjectBounds) {
      add(compareBox(region.subjectBounds, sample?.subjectBounds, role === 'text' ? '字形墨迹' : '实体主体'));
      if (sample?.subjectBounds && actual && (sample.subjectBounds.x < actual.x - 1e-6 || sample.subjectBounds.y < actual.y - 1e-6
          || sample.subjectBounds.x + sample.subjectBounds.width > actual.x + actual.width + 1e-6
          || sample.subjectBounds.y + sample.subjectBounds.height > actual.y + actual.height + 1e-6)) {
        add({ ...pending('实体主体', '主体范围越出可见范围'), status: 'block' });
      }
    }
    if (runtime) {
      const layer = frozen.get(key);
      if (layer) {
        add(compareBox(layer.visibleBounds, actual, '冻结图层可见区域'));
        if (layer.subjectBounds) add(compareBox(layer.subjectBounds, sample?.subjectBounds, '冻结图层主体'));
      }
      if (role === 'text') runtimeTextChecks(item.text, sample, add, compareValue);
    }
    // 同一关系两端各自选用独立主体或可见范围，避免文字投影参与按钮居中计算。
    pairs.set(key, layout ? { expected: bounds, actual: item.bounds }
      : { expected: region.subjectBounds ?? visibleBounds, actual: region.subjectBounds ? sample?.subjectBounds : actual });
  }
  for (const { stateId: state, from, to, metric } of relations) {
    const a = pairs.get(regionKey(state, from)), b = pairs.get(regionKey(state, to));
    const name = labels[metric] + ' → ' + to;
    const expected = a.expected && b.expected && relationValue(metric, a.expected, b.expected);
    const result = Number.isFinite(expected) && a.actual && b.actual
      ? compareValue(name, expected, relationValue(metric, a.actual, b.actual), metric.endsWith('Ratio') ? expected * 0.05 : LIMIT)
      : pending(name, '关系依赖的可见范围尚未确定');
    checks.push({ id: from, stateId: state, stage, ...result });
  }
  return checks;
}

/** 缺少运行采样或超差不能由其他通过项抵消；CLI 只返回有用的定位信息。 */
export function assertFidelity(checks) {
  const blocks = checks.filter(row => row.status === 'block');
  if (!blocks.length) return;
  const { stage, id, stateId, metric, delta, reason } = blocks[0];
  const error = new WorkflowError(stage + ' ' + stateId + '/' + id + ' ' + metric + ' 偏离独立原稿，'
    + (reason ?? '偏差 ' + delta) + '，请核查测量、拆解、素材或实际渲染', 'VISUAL_FIDELITY');
  error.fidelity = { count: blocks.length, checks: blocks.slice(0, 50).map(row => ({ ...row,
    repairCause: row.stage === 'V2.2' ? 'layout' : row.stage === 'V2.4' ? 'assets' : 'implementation' })) };
  throw error;
}

/** 预览报告和对应的原稿、拆解与图层同时冻结，回读时按原始数据复算。 */
export function previewFidelity(context, preview, layers) {
  const { baseline, layout, brief, design, steps } = context;
  const checks = [...context.layoutChecks, ...fidelityChecks(baseline, layout.components, brief.stateId, 'V2.4', layers)];
  return { measurementsRef: design.measurementsRef, layoutRef: steps.layout.result.layoutRef,
    layerMetricsRef: preview.layerMetricsRef, checks };
}

/** 各栈可提交统一设计单位，或提供实际内容视口统一换算。只在基准画幅执行固定几何对比。 */
export function runtimeSamples(restoration, target, baseline) {
  const { runtimeNodes, variantNodes = [], sampling } = restoration;
  if (!Array.isArray(runtimeNodes) || !Array.isArray(variantNodes)) throw new WorkflowError('缺少运行节点数组');
  const expected = new Set([...baseline.regions.values()].filter(row => row.stateId !== target.stateId)
    .map(row => regionKey(row.stateId, row.id)));
  for (const row of variantNodes) {
    if (!expected.delete(regionKey(row?.stateId, row?.id))) throw new WorkflowError('差异状态采样重复或不属于当前稿件');
  }
  if (expected.size) throw new WorkflowError('缺少差异状态实测 variantNodes ' + [...expected][0]);
  if (sampling === undefined) return { runtimeNodes, variantNodes };
  const { origin, viewport } = sampling ?? {};
  const { width, height } = target.viewport;
  if (!['top-left', 'bottom-left'].includes(origin) || ![viewport?.x, viewport?.y, viewport?.width, viewport?.height].every(Number.isFinite)
      || viewport.width <= 0 || viewport.height <= 0 || Math.abs(viewport.width / width - viewport.height / height) > 1e-6) {
    throw new WorkflowError('sampling 须声明坐标原点和等比的实际内容视口');
  }
  const scale = width / viewport.width;
  /** 先扣除实际画布偏移，向上为正时按矩形上边缘翻转。 */
  function convert(rect) {
    if (![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite)) throw new WorkflowError('无效原生采样框');
    const y = rect.y - viewport.y;
    return { x: (rect.x - viewport.x) * scale, y: (origin === 'top-left' ? y : viewport.height - y - rect.height) * scale,
      width: rect.width * scale, height: rect.height * scale };
  }
  /** 对象内相对字距、基线与偏移只换算长度，坐标原点只影响绝对位置。 */
  function scaleLengths(row, fields) {
    const result = { ...row };
    for (const field of fields) if (row[field] !== undefined) {
      if (!Number.isFinite(row[field])) throw new WorkflowError('无效实测长度 ' + field);
      result[field] = row[field] * scale;
    }
    return result;
  }
  /** 语言切换后的实测样式使用同一个内容视口。 */
  function normalizeText(row) {
    const result = scaleLengths(row, ['fontSize', 'letterSpacing', 'lineHeight', 'baseline']);
    if (row.stroke) result.stroke = scaleLengths(row.stroke, ['width']);
    if (row.shadow) result.shadow = scaleLengths(row.shadow, ['x', 'y', 'blur']);
    return result;
  }
  /** 统一位置、命中区和字号的单位，保留原始证据不回写。 */
  function normalize(row) {
    const result = { ...normalizeText(row), bounds: convert(row?.bounds) };
    for (const field of ['visibleBounds', 'subjectBounds', 'hitBounds', 'parentBounds']) {
      if (row[field] !== undefined) result[field] = convert(row[field]);
    }
    if (Array.isArray(row.cases)) result.cases = row.cases.map(normalizeText);
    return result;
  }
  return { runtimeNodes: runtimeNodes.map(normalize), variantNodes: variantNodes.map(normalize) };
}
