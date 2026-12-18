import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { STACKS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { dialogBackdropMode, validateDialogLayout, validateDialogSample } from './dialog-backdrop.mjs';
import { bindBackgroundPlans } from './target-background.mjs';
import { checkSliceSource } from './target-nine-slice.mjs';
import { checkBackgroundLayers } from './background-decomposition.mjs';

/** 独立的 Node.js 服务安装不含 UI 技能，仅在正式显示任务使用布局推理时加载。 */
const requireLayout = createRequire(import.meta.url);

/** 浮点运算误差与栅格取整误差分开，后者只应用于运行节点边缘。 */
const EPSILON = 1e-6;
/** 参照画布上每条边各取整一次，单边误差最多半像素，宽高误差最多一像素。 */
const RASTER_EDGE = 0.5 + EPSILON;
/** 决策输入与推导结果分开，不能把既有绝对坐标或偏移当作推理依据回填。 */
const DECISION_FIELDS = new Set([
  'id', 'parentId', 'root', 'referenceId', 'floatingKind', 'axisAlignment', 'zOrder', 'clipPolicy',
  'sizePolicy', 'responsiveRule', 'dynamic', 'overlaps', 'visualOverflow', 'reason',
]);

/** 节点和状态标识不做隐式修剪，保持拆解、组合和运行记录的身份一致。 */
function validText(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

/** 互斥状态可共享同一矩形，重复声明同一个状态则不能视为两个独立实例。 */
function checkIds(values, label, required = false) {
  if (!Array.isArray(values) || (required && !values.length)
      || !values.every(validText) || new Set(values).size !== values.length) {
    throw new WorkflowError(label + ' 须为不重复的有效标识数组');
  }
}

/** 组件、运行采样、安全区共用左上原点的正尺寸矩形。 */
function checkBounds(bounds, label, integer = false) {
  const axes = ['x', 'y', 'width', 'height'];
  if (!bounds || !axes.every(key => Number.isFinite(bounds[key]))
      || bounds.width <= 0 || bounds.height <= 0) {
    throw new WorkflowError(label + ' 缺少有效 bounds 或尺寸非正');
  }
  if (integer && !axes.every(key => Number.isSafeInteger(bounds[key]))) {
    throw new WorkflowError(label + ' 设计 bounds 须使用整数像素');
  }
}

/** 沿用父子几何合同，四边距离相对真实父级，不能被另选的定位参照覆盖。 */
function margins(parent, child, label, allowOverflow = false) {
  const distances = {
    left: child.x - parent.x,
    top: child.y - parent.y,
    right: parent.x + parent.width - child.x - child.width,
    bottom: parent.y + parent.height - child.y - child.height,
  };
  if (!allowOverflow && Object.values(distances).some(value => value < -EPSILON)) {
    throw new WorkflowError(label + ' 越出父级、视口或安全区边界');
  }
  return distances;
}

/** 沿用原生合同的 visual_overflow。只放宽非根父框，不能穿过裁切祖先或进入安全区以外。 */
export function validateVisualOverflow(nodes, safeArea) {
  if (!nodes.some(node => node.visualOverflow !== undefined)) return;
  const index = new Map(nodes.map(node => [node.id, node]));
  for (const { id, bounds, parentId, visualOverflow } of nodes) {
    if (visualOverflow === undefined) continue;
    if (!parentId || !validText(visualOverflow?.reason) || !/\p{Script=Han}/u.test(visualOverflow.reason)
        || Object.keys(visualOverflow).length !== 1) {
      throw new WorkflowError(id + ' 仅非根子项可以声明 visualOverflow，须提供中文 reason');
    }
    margins(safeArea, bounds, id + ' 突出区域');
    // 组合预览和实测节点可独立传入，不能假定其父链已经过静态图检查。
    const visited = new Set([id]);
    let ancestor = parentId;
    while (ancestor !== null) {
      const parent = index.get(ancestor);
      if (!parent || visited.has(ancestor)) throw new WorkflowError(id + ' 突出区域缺少有效父链');
      visited.add(ancestor);
      if (parent.clipPolicy !== 'none') margins(parent.bounds, bounds, id + ' 受祖先 ' + ancestor + ' 裁切');
      ancestor = parent.parentId;
    }
  }
}

/** 安全区是视口内的独立根，不能由节点自带另一份根几何来放宽边界。 */
function layoutRoots(viewport, safeArea) {
  if (![viewport?.width, viewport?.height].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new WorkflowError('视觉目标 viewport 必须是正整数像素尺寸');
  }
  const screen = { x: 0, y: 0, width: viewport.width, height: viewport.height };
  checkBounds(safeArea, 'safeArea', true);
  margins(screen, safeArea, 'safeArea');
  return new Map([['viewport', screen], ['safe-area', safeArea]]);
}

/** 只在真实数据容器上登记模板数量范围，动态子项不摊平成逐条布局。 */
function checkSizing(component, decision) {
  const { id, sizePolicy, dynamic } = decision;
  if (!['fixed', 'stretch', 'fit', 'content', 'dynamic'].includes(sizePolicy)) {
    throw new WorkflowError(id + ' 缺少合法的尺寸策略 sizePolicy');
  }
  if (sizePolicy !== 'dynamic') {
    if (dynamic !== undefined || component.assembly === 'dynamic-container') {
      throw new WorkflowError(id + ' 数据容器必须以 dynamic 声明尺寸和条目约束');
    }
    return;
  }
  if (component.role !== 'container' || component.assembly === 'fixed'
      || !validText(dynamic?.source) || !validText(dynamic.rule)
      || !Number.isSafeInteger(dynamic.minCount) || !Number.isSafeInteger(dynamic.maxCount)
      || dynamic.minCount < 0 || dynamic.maxCount < Math.max(1, dynamic.minCount)) {
    throw new WorkflowError(id + ' 动态容器须绑定数据来源、规则和有效条目数量范围');
  }
}

/** 把主稿和差异状态投影到同一套真实父级与参照图，沿用原有浮层和循环约束。 */
function layoutGraph(components, decisions, roots, policy) {
  if (!Array.isArray(components) || !components.length || !Array.isArray(decisions)
      || decisions.length !== components.length) {
    throw new WorkflowError('V2.2 布局决策必须逐项覆盖组件清单');
  }
  const graph = decisions.map((decision, index) => {
    const component = components[index];
    const id = component?.id;
    if (!validText(id) || roots.has(id) || decision?.id !== id
        || !['container', 'asset', 'solid', 'text'].includes(component.role)) {
      throw new WorkflowError('V2.2 布局组件身份、类型或顺序不一致，索引 ' + index);
    }
    checkBounds(component.bounds, id, true);
    checkIds(component.stateIds, id + ' stateIds', true);
    const { parentId, root, referenceId, floatingKind } = decision;
    if (Object.keys(decision).some(key => !DECISION_FIELDS.has(key))
        || (root !== undefined && (parentId !== null || !roots.has(root)))
        || (parentId !== null && (!validText(parentId) || roots.has(parentId)))
        || (referenceId !== undefined && !validText(referenceId))
        || !Number.isSafeInteger(decision.zOrder) || !['none', 'clip', 'mask'].includes(decision.clipPolicy)
        || !validText(decision.responsiveRule) || (decision.reason !== undefined && !validText(decision.reason))) {
      throw new WorkflowError(id + ' 布局决策字段、父级、层序、裁切或适配规则无效');
    }
    checkSizing(component, decision);
    if (decision.overlaps !== undefined) checkIds(decision.overlaps, id + ' overlaps');
    const parent = parentId ?? root ?? 'safe-area';
    return { id, parentId: parent, references: [referenceId ?? parent], mode: 'relative', floatingKind: floatingKind ?? null };
  });
  const errors = policy.validateRelativeLayoutNodes(graph, { label: 'V2.2' });
  if (errors.length) throw new WorkflowError(errors.join('、'));
  return graph;
}

/** 以显式双轴意图推导锚点。右、下停靠向内为负，居中保留有符号偏移。 */
function docking(decision, reference, child, policy) {
  const { horizontal, vertical } = decision.axisAlignment ?? {};
  const errors = policy.validateUiDockingAxes({
    horizontal: { self: horizontal, reference: horizontal, offset: 0 },
    vertical: { self: vertical, reference: vertical, offset: 0 },
  }, decision.id + ' axisAlignment');
  // 拉伸是尺寸驱动，仍需单独指出定位锚点，不能按距离择近或把 stretch 当作点。
  if (errors.length || horizontal === 'stretch' || vertical === 'stretch') {
    throw new WorkflowError(decision.id + ' axisAlignment 必须显式指定水平和垂直停靠点');
  }
  const x = horizontal === 'left' ? child.x - reference.x
    : horizontal === 'right' ? child.x + child.width - (reference.x + reference.width)
      : child.x + child.width / 2 - (reference.x + reference.width / 2);
  const y = vertical === 'top' ? child.y - reference.y
    : vertical === 'bottom' ? child.y + child.height - (reference.y + reference.height)
      : child.y + child.height / 2 - (reference.y + reference.height / 2);
  const anchor = vertical + '-' + horizontal;
  return { selfAnchor: anchor, referenceAnchor: anchor, offset: { x, y } };
}

/** 判断可见矩形是否有正面积交集，紧邻边缘不计遮挡。 */
function intersects(a, b) {
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > EPSILON
    && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > EPSILON;
}

/** 只放行明确指向下层的叠放，防止通配豁免或跨状态误报。 */
function checkOverlaps(components, nodes) {
  const visible = nodes.filter(node => components.get(node.id).role !== 'container')
    .sort((a, b) => a.zOrder - b.zOrder);
  for (const node of nodes) {
    if (components.get(node.id).role === 'container' && node.overlaps?.length) {
      throw new WorkflowError(node.id + ' 无绘制的容器不能声明叠放');
    }
  }
  for (const [index, node] of visible.entries()) {
    const allowed = new Set(node.overlaps);
    const states = components.get(node.id).stateIds;
    for (let i = 0; i < index; i++) {
      const below = visible[i];
      if (!intersects(node.bounds, below.bounds)
          || !components.get(below.id).stateIds.some(id => states.includes(id))) continue;
      if (below.zOrder === node.zOrder || !allowed.delete(below.id)) {
        throw new WorkflowError(node.id + ' 与 ' + below.id + ' 存在未明确层序和 overlaps 的遮挡');
      }
    }
    if (allowed.size) throw new WorkflowError(node.id + ' overlaps 未对应同状态的下层相交组件');
  }
}

/** 可分层的控件只在根上登记一次取舍。整控件复用或整体按压都不算局部独立变化。 */
function layerDecision(component) {
  const { id, role, layering } = component;
  if (!layering || typeof layering !== 'object' || Array.isArray(layering)
      || Object.keys(layering).some(key => !['reuseIds', 'runtimeIds', 'reason'].includes(key))
      || !validText(layering.reason)) {
    throw new WorkflowError(id + ' 的 layering 须说明局部复用、运行时变化与拆图依据');
  }
  const { reuseIds, runtimeIds } = layering;
  checkIds(reuseIds, id + ' layering.reuseIds');
  checkIds(runtimeIds, id + ' layering.runtimeIds');
  const split = Boolean(reuseIds.length || runtimeIds.length);
  if (split && role !== 'container') throw new WorkflowError(id + ' 有局部复用或运行时独立变化，须用容器分层拆解');
  if (!split && role !== 'asset') throw new WorkflowError(id + ' 没有局部复用或运行时变化，固定外观应保留一张整图');
  return { ownerId: id, mode: split ? 'layer' : 'whole', ...layering, parts: [] };
}

/** 从已校验的父链收集实际绘制部件，避免把相邻按钮、定位参照或整屏背景误认成同一控件的层。 */
function targetLayering(components, nodes) {
  const controls = new Map(components.filter(item => item.layering !== undefined)
    .map(item => [item.id, layerDecision(item)]));
  const result = new Map();
  if (!controls.size) return result;
  const parents = new Map(nodes.map(node => [node.id, node.parentId]));
  for (const part of components) {
    if (part.role === 'container') continue;
    let id = part.id;
    while (parents.has(id) && !controls.has(id)) id = parents.get(id);
    controls.get(id)?.parts.push(part);
  }
  for (const { ownerId, mode, reuseIds, runtimeIds, reason, parts } of controls.values()) {
    const ids = new Set(parts.map(item => item.id));
    for (const id of [...reuseIds, ...runtimeIds]) {
      if (!ids.has(id)) throw new WorkflowError(ownerId + ' 的分层依据须指向本控件实际显示的子组件 ' + id);
    }
    if (mode === 'whole' && parts.length !== 1) {
      throw new WorkflowError(ownerId + ' 已选择整图，不能再拆出显示子层');
    }
    // 两张互斥的整图没有分离出可复用的底板。文字也是显示层，但不派发图片任务。
    const states = parts.flatMap(item => item.stateIds);
    if (mode === 'layer' && new Set(states).size === states.length) {
      throw new WorkflowError(ownerId + ' 须在同一状态下有独立显示层，不能仅按状态重复制作整图');
    }
    for (const part of parts) {
      result.set(part.id, { ownerId, mode, reason, reuse: reuseIds.includes(part.id), runtime: runtimeIds.includes(part.id) });
    }
  }
  return result;
}

/** V2.2 在保留拆解顺序的前提下，统一推导各栈可以回读的布局几何。 */
export function buildTargetLayout({ stack, viewport, safeArea, components, decisions, layerType }) {
  if (!STACKS.includes(stack)) throw new WorkflowError('V2.2 缺少有效技术栈');
  const roots = layoutRoots(viewport, safeArea);
  const policy = requireLayout('../../../app-ui-layout/scripts/relative-layout-policy.cjs');
  const graph = layoutGraph(components, decisions, roots, policy);
  const byId = new Map(components.map(component => [component.id, component]));
  const levels = new Map(decisions.map(({ id, zOrder }) => [id, zOrder]));
  const nodes = graph.map(({ id, parentId, references: [referenceId] }, index) => {
    const component = byId.get(id);
    const decision = decisions[index];
    for (const dependency of new Set([parentId, referenceId])) {
      if (!roots.has(dependency) && !component.stateIds.every(state => byId.get(dependency).stateIds.includes(state))) {
        throw new WorkflowError(id + ' 的父级或定位参照 ' + dependency + ' 未覆盖全部使用状态');
      }
    }
    if (levels.has(parentId) && levels.get(parentId) > decision.zOrder) {
      throw new WorkflowError(id + ' 的层序低于父级');
    }
    const parentTargetBounds = roots.get(parentId) ?? byId.get(parentId).bounds;
    const referenceTargetBounds = roots.get(referenceId) ?? byId.get(referenceId).bounds;
    const { bounds } = component;
    if (component.production?.slicePolicy !== undefined) checkSliceSource(stack, component.production, id);
    // 模态输入框由全屏根推导，不能交给布局决策另填安全区或面板尺寸。
    const dialogBackdrop = dialogBackdropMode(component);
    return {
      ...decision, bounds, referenceId, parentTargetBounds, referenceTargetBounds,
      ...(dialogBackdrop && { dialogBackdrop }),
      ...(dialogBackdrop === 'modal' && { hitBounds: { ...roots.get('viewport') } }),
      relativePosition: margins(parentTargetBounds, bounds, id, decision.visualOverflow !== undefined),
      ...docking(decision, referenceTargetBounds, bounds, policy),
    };
  });
  bindBackgroundPlans(stack, viewport, components, nodes);
  validateDialogLayout(components, nodes, viewport, layerType);
  validateVisualOverflow(nodes, safeArea);
  checkOverlaps(byId, nodes);
  // 父链通过校验后才能确定各层归属。派图索引由布局重算，不另存一份分层清单。
  return { nodes: structuredClone(nodes), layers: targetLayering(components, nodes) };
}

/** V2.5 冻结与后续复用均从组件和决策重算，拒绝漏项、换序或手改派生值。 */
export function validateTargetLayout(input) {
  const { nodes, layers } = buildTargetLayout(input);
  if (!Array.isArray(input.nodes) || input.nodes.length !== nodes.length) {
    throw new WorkflowError('V2.2 布局节点未完整覆盖组件');
  }
  for (const [index, expected] of nodes.entries()) {
    if (!isDeepStrictEqual(input.nodes[index], expected)) {
      throw new WorkflowError(expected.id + ' 的冻结布局、锚点或偏移与 V2.2 重算结果不一致');
    }
  }
  return { layers };
}

/** 比较左右和上下边缘，避免起点与尺寸误差叠加造成远端越界。稳定根不作栅格容差处理。 */
function compareBounds(expected, actual, id, root = false) {
  checkBounds(expected, id + ' 目标');
  checkBounds(actual, id);
  const limit = root ? EPSILON : RASTER_EDGE;
  for (const [start, size] of [['x', 'width'], ['y', 'height']]) {
    const delta = actual[start] - expected[start];
    if (Math.abs(delta) > limit || Math.abs(delta + actual[size] - expected[size]) > limit) {
      throw new WorkflowError(id + ' 的运行位置或尺寸偏离 V2.2 布局');
    }
  }
}

/** V3 核对同一代表状态下的实测几何，运行树允许不同遍历顺序，不能遗漏或多报节点。 */
export function validateRuntimeLayout({ nodes, runtimeNodes, viewport, safeArea, components, stateId, layerType, observations = [] }) {
  const roots = layoutRoots(viewport, safeArea);
  if (!Array.isArray(nodes) || !Array.isArray(components) || !Array.isArray(runtimeNodes)
      || !validText(stateId) || nodes.length !== components.length) {
    throw new WorkflowError('V3 缺少代表状态、冻结布局或实际节点');
  }
  const active = new Map();
  for (const [index, node] of nodes.entries()) {
    const component = components[index];
    if (!validText(node?.id) || node.id !== component?.id || !Array.isArray(component.stateIds)) {
      throw new WorkflowError('V3 布局节点与 V2.2 组件顺序不一致');
    }
    if (component.stateIds.includes(stateId)) active.set(node.id, node);
  }
  validateDialogLayout(components, nodes, viewport, layerType);
  const actual = new Map(runtimeNodes.map(node => [node?.id, node]));
  if (!active.size || active.size !== actual.size || runtimeNodes.length !== actual.size) {
    throw new WorkflowError('V3 运行节点重复、缺失或不属于代表状态 ' + stateId);
  }
  for (const [id, node] of active) {
    const sample = actual.get(id);
    if (!sample || sample.parentId !== node.parentId || sample.zOrder !== node.zOrder
        || (sample.stateId !== undefined && sample.stateId !== stateId)
        || (sample.referenceId !== undefined && sample.referenceId !== node.referenceId)) {
      throw new WorkflowError(id + ' 运行状态、父级、参照或层序未还原');
    }
    compareBounds(node.bounds, sample.bounds, id);
    const parent = node.parentId ?? node.root ?? 'safe-area';
    const parentBounds = roots.get(parent) ?? actual.get(parent)?.bounds;
    if (node.dialogBackdrop) validateDialogSample(node, sample, parentBounds, viewport);
    const referenceBounds = roots.get(node.referenceId) ?? actual.get(node.referenceId)?.bounds;
    compareBounds(node.parentTargetBounds, parentBounds, id + ' 父级', roots.has(parent));
    compareBounds(node.referenceTargetBounds, referenceBounds, id + ' 参照', roots.has(node.referenceId));
    margins(parentBounds, sample.bounds, id, node.visualOverflow !== undefined);
    if (node.sizePolicy === 'dynamic' && (!Number.isSafeInteger(sample.itemCount)
        || sample.itemCount < node.dynamic.minCount || sample.itemCount > node.dynamic.maxCount)) {
      throw new WorkflowError(id + ' 的运行条目数量 itemCount 不符合数据容器约束');
    }
  }
  // 取整误差不能制造新的遮挡。仅核对该状态实际可见的叠放双方。
  const measured = Array.from(active.values(), node => ({
    ...node, bounds: actual.get(node.id).bounds, overlaps: node.overlaps?.filter(id => active.has(id)),
  }));
  validateVisualOverflow(measured, safeArea);
  checkOverlaps(new Map(components.map(component => [component.id, component])), measured);
  checkBackgroundLayers(components, nodes, observations, compareBounds);
}
