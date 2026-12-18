import { WorkflowError } from './io.mjs';

/** 只给屏幕空间装饰指定远近关系。特效的层序取决于所处环境，不固定在最前面。 */
const DEPTHS = { far: '远景', middle: '中景', near: '近景', foreground: '前景', effect: '环境特效' };
/** 每张独立装饰至少有一个不能并入底图的理由，交互物件另走玩法和控件流程。 */
const TRIGGERS = new Set(['anchor', 'motion', 'occlusion', 'reuse', 'state', 'parallax', 'loading', 'extension']);

/** 空白或重复的名称无法明确哪些内容仍留在底图。 */
function text(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

/** 单张静态底图可直接沿用制作说明，拆出独立装饰时必须说明保留和补画内容。 */
export function checkDecomposition(value, id) {
  if (!Array.isArray(value?.merged) || !value.merged.length || !value.merged.every(text)
      || new Set(value.merged).size !== value.merged.length || !text(value.reason) || !text(value.fill)
      || Object.keys(value).some(key => !['merged', 'reason', 'fill'].includes(key))) {
    throw new WorkflowError(id + ' 背景拆解 decomposition 须说明不重复的合并内容 merged、合并理由 reason 与遮挡补全 fill');
  }
  return value;
}

/** 组件 ID 仅关联底图，不能让独立装饰成为随底图裁切的子项。 */
export function bindBackgroundLayers(components, nodes) {
  const byId = new Map(nodes.map((node, index) => [node.id, { node, component: components[index] }]));
  const layers = new Set();
  for (const [i, { id, production, role, stateIds, bounds, layering, name, artTarget }] of components.entries()) {
    const layer = production?.backgroundLayer;
    if (layer === undefined) continue;
    const node = nodes[i];
    const base = byId.get(layer?.baseId);
    if (!base?.node.background || production.background !== undefined
        || stateIds.some(state => !base.component.stateIds.includes(state))) {
      throw new WorkflowError(id + ' 独立背景层的 baseId 必须指向覆盖全部使用状态的满幅底图');
    }
    const plan = base.node.background.decomposition;
    if (!plan) throw new WorkflowError(layer.baseId + ' 拆分独立装饰前须登记底图 decomposition');
    if (plan.merged.some(value => [id, name, artTarget].includes(value))) {
      throw new WorkflowError(id + ' 独立背景层不能重复列入底图 merged');
    }
    if (role !== 'asset' || production.transparent !== true || layering !== undefined || node.dialogBackdrop
        || node.parentId !== null || node.root !== 'viewport' || node.referenceId !== 'viewport' || node.floatingKind
        || node.sizePolicy !== 'fixed' || bounds.width !== production.width || bounds.height !== production.height
        || node.zOrder <= base.node.zOrder || !node.overlaps?.includes(layer.baseId)) {
      throw new WorkflowError(id + ' 独立背景层须为视口根下的透明原尺寸素材，按 fixed 停靠并显式叠放在底图之上');
    }
    if (!Object.hasOwn(DEPTHS, layer.depth) || typeof layer.depth !== 'string'
        || !Array.isArray(layer.triggers) || !layer.triggers.length || layer.triggers.some(item => !TRIGGERS.has(item))
        || new Set(layer.triggers).size !== layer.triggers.length || !text(layer.reason) || !text(layer.fill)
        || Object.keys(layer).some(key => !['baseId', 'depth', 'triggers', 'reason', 'fill'].includes(key))) {
      throw new WorkflowError(id + ' 独立背景层须注明景别 depth、拆分依据 triggers、原因 reason 和遮挡补全 fill');
    }
    node.backgroundLayer = layer;
    layers.add(id);
  }
  // 先收齐所有层再检查，输入顺序不能影响跨层关系。
  for (const node of nodes) {
    if (layers.has(node.parentId) || layers.has(node.referenceId)) {
      throw new WorkflowError(node.id + ' 不能将独立装饰作为其他组件的父级或定位参照');
    }
    const layer = node.backgroundLayer;
    if (!layer || layer.depth === 'effect') continue;
    for (const id of node.overlaps) {
      const lower = byId.get(id)?.node.backgroundLayer;
      if (lower && lower.depth !== 'effect' && Object.keys(DEPTHS).indexOf(lower.depth) > Object.keys(DEPTHS).indexOf(layer.depth)) {
        throw new WorkflowError(node.id + ' 的远近景顺序与实际叠放矛盾，请检查 ' + id + ' 和 zOrder');
      }
    }
  }
}

/** 只按正式组件的显式归属拆图，不能把同一区域内的棋盘等前景当成背景素材。 */
export function decompositionPrompt(production, componentId, tasks) {
  const layer = production.backgroundLayer;
  if (layer) {
    return '只制作当前独立' + DEPTHS[layer.depth] + '，保留透明边缘和完整轮廓，不绘入底图、其他图层、文字或交互内容。'
      + '拆分依据为' + layer.reason + '。遮挡补全要求为' + layer.fill + '。清理相邻对象残影及不属于本层的投影。';
  }
  if (!production.background) return '';
  const plan = production.background.decomposition;
  const exclude = tasks.filter(task => task.production.backgroundLayer?.baseId === componentId).map(task => task.artTarget);
  return (plan ? '底图保留' + plan.merged.join('、') + '。遮挡补全要求为' + plan.fill + '。' : '')
    + (exclude.length ? '单独制作的' + exclude.join('、') + '不得重复画入。' : '')
    + '补齐移走玩法对象、HUD 和装饰后露出的环境，保持透视和光照连续，清除残影及不属于环境的投影。';
}

/** 静态原尺寸图层按基准锚点平移，不继承底图 cover 的缩放。 */
function anchoredBounds(node, viewport) {
  const { horizontal, vertical } = node.axisAlignment;
  const dx = viewport.width - node.referenceTargetBounds.width;
  const dy = viewport.height - node.referenceTargetBounds.height;
  return {
    ...node.bounds,
    x: node.bounds.x + (horizontal === 'left' ? 0 : horizontal === 'right' ? dx : dx / 2),
    y: node.bounds.y + (vertical === 'top' ? 0 : vertical === 'bottom' ? dy : dy / 2),
  };
}

/** 位移或视差层提交同一逻辑空间中两个不同时刻的采样，不能用相同静帧代替运动。 */
function checkMovement(layer, motion, key) {
  if (!layer.triggers.some(item => item === 'motion' || item === 'parallax')) return;
  if (!Array.isArray(motion) || motion.length < 2 || motion.some((point, i) =>
    ![point?.timeMs, point?.x, point?.y].every(Number.isFinite) || point.timeMs < 0
    || (i > 0 && point.timeMs <= motion[i - 1].timeMs))
    || motion.every(point => point.x === motion[0].x && point.y === motion[0].y)) {
    throw new WorkflowError('V3 移动背景层须提供不同时间和位置的实测 motion ' + key);
  }
}

/** 各状态和画幅都要从正式引擎回读独立层的基准框、输入与层序，即使代表画面未显示该层。 */
export function checkBackgroundLayers(components, nodes, observations, compareBounds) {
  const expected = new Map();
  const bases = new Map(nodes.filter(node => node.background).map(node => [node.id, node.background]));
  for (const [i, node] of nodes.entries()) {
    if (!node.backgroundLayer) continue;
    const { groupId, stateIds } = components[i];
    for (const stateId of stateIds) {
      for (const { width, height } of bases.get(node.backgroundLayer.baseId).viewports) {
        expected.set(JSON.stringify([groupId, stateId, node.id, width, height]), node);
      }
    }
  }
  for (const { groupId, stateId, backgroundLayers = [] } of observations) {
    if (!Array.isArray(backgroundLayers)) throw new WorkflowError('V3 独立背景层实测 backgroundLayers 须为数组');
    for (const sample of backgroundLayers) {
      const size = sample?.viewport;
      const key = JSON.stringify([groupId, stateId, sample?.id, size?.width, size?.height]);
      const node = expected.get(key);
      if (!node) throw new WorkflowError('V3 独立背景层实测重复或未绑定当前组、状态与画幅 ' + key);
      expected.delete(key);
      if (sample.receivesInput !== false || sample.zOrder !== node.zOrder || sample.baseId !== node.backgroundLayer.baseId
          || sample.parentId !== null) {
        throw new WorkflowError('V3 独立背景层须与底图并列，核对归属、层序并关闭输入 ' + key);
      }
      compareBounds(anchoredBounds(node, size), sample.bounds, key + ' 背景停靠');
      checkMovement(node.backgroundLayer, sample.motion, key);
    }
  }
  if (expected.size) throw new WorkflowError('V3 缺少独立背景层实测 ' + expected.keys().next().value);
}
