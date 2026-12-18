import { WorkflowError } from './io.mjs';

/** 只识别弹窗语义。裁切 mask、普通底板、场景背景和加载遮罩均不代表弹窗蒙版。 */
export function dialogBackdropMode(item) {
  const mode = item.dialogBackdrop;
  if (mode !== undefined) {
    if (mode === 'modal' || mode === 'non-modal') return mode;
    throw new WorkflowError(item.id + ' 弹窗蒙版 dialogBackdrop 须为 modal 或 non-modal');
  }
  // 拆解卡可能只保留中文名称或节点 ID，明确的蒙版名称不能因漏标字段而绕开校验。
  if (item.role === 'dialog-backdrop' || [item.id, item.name, item.title, item.artTarget].some(value =>
    typeof value === 'string' && /(?:弹窗|弹框|对话框|模态)(?:背景|全屏|半透明)?(?:遮罩|蒙版|蒙层)|(?:dialog|modal|popup)[\s._-]*(?:backdrop|mask|scrim|overlay)(?:$|[\s._-]|\d)/iu.test(value))) {
    return 'modal';
  }
}

/** 蒙版是视口边界，不能沿用普通组件的半像素取整容差。 */
export function assertFullScreen(rect, viewport, label) {
  if (rect?.x !== 0 || rect.y !== 0 || rect.width !== viewport.width || rect.height !== viewport.height) {
    throw new WorkflowError(label + ' 必须四边零偏移，宽高与完整视口一致');
  }
}

/** 显式弹窗层和隐式 viewport 根等价，禁止嵌入安全区、面板或其他定位参照。 */
function assertStretch(node, viewport, label) {
  const parent = node.parentId ?? node.root;
  if ((node.parentId === null && node.root !== 'viewport') || node.referenceId !== parent
      || node.sizePolicy !== 'stretch' || node.clipPolicy !== 'none' || node.visualOverflow !== undefined) {
    throw new WorkflowError(label + ' 须从 viewport 根沿真实父级双轴拉伸，不可裁切、突出或另选参照');
  }
  assertFullScreen(node.bounds, viewport, label);
}

/** 冻结时逐态核对模态工作项，避免删除蒙版或把它移到非代表状态来绕过校验。 */
export function validateDialogLayout(components, nodes, viewport, layerType) {
  const byId = new Map(nodes.map((node, i) => [node.id, { node, component: components[i] }]));
  const pending = new Set(layerType === 'modal' ? components.flatMap(item => item.stateIds) : []);
  for (const { node, component } of byId.values()) {
    const mode = dialogBackdropMode(component);
    if (node.dialogBackdrop !== mode) throw new WorkflowError(node.id + ' 弹窗蒙版职责与拆解不一致');
    if (!mode) continue;
    const label = node.id + ' 弹窗蒙版';
    if (!['asset', 'solid'].includes(component.role) || (layerType === 'modal' && mode !== 'modal')) {
      throw new WorkflowError(label + ' 必须是实际绘制层，模态弹窗不能降为非模态');
    }
    assertStretch(node, viewport, label);
    if (node.parentId !== null) {
      const parent = byId.get(node.parentId);
      if (parent?.component.role !== 'container' || parent.node.parentId !== null) {
        throw new WorkflowError(label + ' 须直接挂在全屏弹窗层');
      }
      assertStretch(parent.node, viewport, label + ' 父级');
    }
    if (mode === 'modal') assertFullScreen(node.hitBounds, viewport, label + ' 输入范围');
    for (const state of component.stateIds) pending.delete(state);
  }
  if (pending.size) throw new WorkflowError('模态弹窗缺少全屏弹窗蒙版，状态 ' + [...pending].join('、'));
}

/** 对照冻结身份检查实际绘制与命中区域，不接受用设计框或遮挡层序代替输入检测。 */
export function validateDialogSample(node, sample, parentBounds, viewport) {
  const label = node.id + ' 运行弹窗蒙版';
  if (sample.parentId !== node.parentId) throw new WorkflowError(label + ' 的挂载父级不一致');
  if (node.parentId !== null) assertFullScreen(parentBounds, viewport, label + ' 父级');
  assertFullScreen(sample.bounds, viewport, label);
  if (node.dialogBackdrop === 'modal') assertFullScreen(sample.hitBounds, viewport, label + ' 输入范围');
}

/** 适配采样必须实际改变视口或安全区，至少一次在非零安全区边距下核对。 */
function checkAdaptation(sample, viewport, safeArea, label) {
  const { viewport: next, safeArea: safe } = sample;
  if (![next?.width, next?.height, safe?.width, safe?.height].every(n => Number.isSafeInteger(n) && n > 0)
      || ![safe?.x, safe?.y].every(n => Number.isSafeInteger(n) && n >= 0)
      || safe.x + safe.width > next.width || safe.y + safe.height > next.height
      || (safe.width === next.width && safe.height === next.height
        && safeArea.width === viewport.width && safeArea.height === viewport.height)
      || (next.width === viewport.width && next.height === viewport.height
        && ['x', 'y', 'width', 'height'].every(key => safe[key] === safeArea[key]))) {
    throw new WorkflowError(label + ' 须提供变化后的 viewport、safeArea，至少一次具有非零安全区边距');
  }
  return next;
}

/** 逐组逐态复用已有运行观察和独立输出，不能用代表状态代替仅在差异状态出现的蒙版。 */
export function validateDialogObservations(components, nodes, observations, viewport, safeArea) {
  const expected = new Map();
  for (const [i, node] of nodes.entries()) {
    if (!node.dialogBackdrop) continue;
    const { groupId, stateIds } = components[i];
    const phases = node.dialogBackdrop === 'modal' ? ['enter', 'open', 'adapted', 'exit'] : ['open', 'adapted'];
    for (const stateId of stateIds) {
      for (const phase of phases) expected.set(JSON.stringify([groupId, stateId, node.id, phase]), node);
    }
  }
  for (const { groupId, stateId, dialogBackdrops } of observations) {
    if (dialogBackdrops === undefined) continue;
    if (!Array.isArray(dialogBackdrops)) throw new WorkflowError('V3 弹窗蒙版观察 dialogBackdrops 须为数组');
    for (const sample of dialogBackdrops) {
      const key = JSON.stringify([groupId, stateId, sample?.id, sample?.phase]);
      const node = expected.get(key);
      if (!node) throw new WorkflowError('V3 弹窗蒙版采样重复或未绑定当前组、状态和阶段 ' + key);
      expected.delete(key);
      const screen = sample.phase === 'adapted' ? checkAdaptation(sample, viewport, safeArea, key) : viewport;
      validateDialogSample(node, sample, sample.parentBounds, screen);
      // 命中框即使全屏也可能被禁用，要求实际尝试四边输入并记录宿主是否收到事件。
      if (node.dialogBackdrop === 'modal' && !['left', 'top', 'right', 'bottom'].every(edge =>
        sample.blockedEdges?.[edge] === true)) {
        throw new WorkflowError(key + ' 模态弹窗蒙版须实测四边输入均未穿透');
      }
    }
  }
  if (expected.size) throw new WorkflowError('V3 缺少弹窗蒙版运行采样 ' + expected.keys().next().value);
}
