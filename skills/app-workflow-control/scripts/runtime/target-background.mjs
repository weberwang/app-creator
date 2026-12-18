import { backgroundTransform, checkNativeBackgroundSize } from '../../../app-domain-toolkit/scripts/visual/native-background-contract.mjs';
import { GAME_STACKS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { bindBackgroundLayers, checkDecomposition } from './background-decomposition.mjs';

export { backgroundTransform };

/** 画幅采用逻辑像素，出血采用源帧像素。只有裁切量除以等比倍率后才能比较。 */
function checkViewport(viewport, label) {
  if (![viewport?.width, viewport?.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32000)
      || viewport.width * viewport.height > 40_000_000) {
    throw new WorkflowError(label + ' 须使用正整数画幅且不超过预览像素预算');
  }
}

/** 焦点和落点独立设置，缺省值均为中心；不允许无效输入静默回到居中。 */
function focus(point = { x: 0.5, y: 0.5 }, label) {
  if (![point?.x, point?.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new WorkflowError(label + ' 需要 [0,1] 范围的焦点坐标 x、y');
  }
  return { x: point.x, y: point.y };
}

/** 从制作尺寸和保护区推导四边可裁量，基准画幅始终参加复算，即使只列出了两个极端比例。 */
function backgroundPlan({ id, production }, viewport) {
  const { width, height, background } = production;
  checkViewport(production, id + ' 背景源帧');
  const rect = background?.protectedRect;
  if (![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isSafeInteger)
      || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
      || rect.x + rect.width > width || rect.y + rect.height > height) {
    throw new WorkflowError(id + ' 构图保护区 protectedRect 必须是源帧内的正尺寸整数矩形');
  }
  if (!Array.isArray(background.viewports) || !background.viewports.length
      || Object.keys(background).some(key => !['viewports', 'protectedRect', 'sourceFocus', 'targetPoint', 'decomposition'].includes(key))) {
    throw new WorkflowError(id + ' 背景须声明 viewports，出血量与适配模式由布局自动推导');
  }
  const bleed = { left: rect.x, top: rect.y, right: width - rect.x - rect.width, bottom: height - rect.y - rect.height };
  const plan = {
    mode: 'cover-v1', sourceSize: { width, height }, protectedRect: rect, bleed,
    ...(background.decomposition !== undefined && { decomposition: checkDecomposition(background.decomposition, id) }),
    sourceFocus: focus(background.sourceFocus, id), targetPoint: focus(background.targetPoint, id), viewports: [],
  };
  for (const size of [viewport, ...background.viewports]) {
    checkViewport(size, id + ' 背景视口');
    const { width, height } = size;
    if (plan.viewports.some(v => v.width === width && v.height === height)) continue;
    const { crop, scale } = backgroundTransform(plan.sourceSize, size, plan);
    for (const edge of ['left', 'top', 'right', 'bottom']) {
      if (crop[edge] / scale > bleed[edge] + 1e-6) {
        throw new WorkflowError(id + ' 在 ' + width + '×' + height + ' 的 ' + edge
          + ' 出血不足，裁切侵入构图保护区，请延展素材、调整焦点或使用独立构图');
      }
    }
    plan.viewports.push({ width, height });
  }
  return plan;
}

/** 全屏装饰底图与世界、前景、交互分开。普通边缘装饰仍走自身的锚点和素材规则。 */
export function bindBackgroundPlans(stack, viewport, components, nodes) {
  const backgrounds = new Set();
  const owners = new Map();
  for (const [i, component] of components.entries()) {
    const { id, production, bounds, role } = component;
    const node = nodes[i];
    const full = bounds.x === 0 && bounds.y === 0 && bounds.width === viewport.width && bounds.height === viewport.height;
    if (production?.background === undefined) {
      // 只对游戏视口根上的满屏不透明位图要求显式方案，不据几何把世界物件或弹窗当作底图。
      if (GAME_STACKS.includes(stack) && role === 'asset' && production?.transparent === false && node.root === 'viewport'
          && full && !node.dialogBackdrop) {
        throw new WorkflowError(id + ' 游戏全屏适配底图缺少 production.background');
      }
      continue;
    }
    if (!GAME_STACKS.includes(stack) || role !== 'asset' || production.transparent !== false || node.dialogBackdrop
        || node.parentId !== null || node.root !== 'viewport' || node.referenceId !== 'viewport' || !full
        || node.selfAnchor !== 'center-center' || node.sizePolicy !== 'fit' || node.floatingKind || node.overlaps?.length) {
      throw new WorkflowError(id + ' 全屏背景须为独立不透明底图，居中覆盖 viewport，sizePolicy 用 fit，不能遮挡其他层');
    }
    for (const stateId of component.stateIds) {
      if (owners.has(stateId)) throw new WorkflowError(stateId + ' 同一状态只能有一张满幅不透明底图');
      owners.set(stateId, id);
    }
    node.background = backgroundPlan(component, viewport);
    backgrounds.add(id);
  }
  bindBackgroundLayers(components, nodes);
  for (const node of nodes) {
    if (backgrounds.has(node.parentId) || backgrounds.has(node.referenceId)) {
      throw new WorkflowError(node.id + ' 不能将全屏装饰背景用作父级或定位参照');
    }
  }
}

/** 将计算出的真实出血写入素材任务提示；不将玩法或区域辅助线画入底图。 */
export function backgroundPrompt(production) {
  if (!production.background) return '';
  const { x, y, width, height } = production.background.protectedRect;
  return '只绘制不透明环境底图，源帧 ' + production.width + '×' + production.height
    + '，左上原点的构图保护区为 (' + x + ',' + y + ')、' + width + '×' + height
    + '。左右上下分别预留 ' + [x, production.width - x - width, y, production.height - y - height].join('、')
    + ' 像素可裁出血，向外自然延展材质、透视和光照。不得绘入棋盘、角色、交互、文字、其他独立图层或辅助线。';
}

/** 每个组、状态、底图、画幅对应一条独立实测，使用未裁切显示框，避免仅凭视口矩形误判覆盖。 */
export function validateBackgroundObservations(components, nodes, observations) {
  const expected = new Map();
  for (const [i, { id, background }] of nodes.entries()) {
    if (!background) continue;
    const { groupId, stateIds } = components[i];
    for (const stateId of stateIds) {
      for (const { width, height } of background.viewports) {
        expected.set(JSON.stringify([groupId, stateId, id, width, height]), background);
      }
    }
  }
  for (const { groupId, stateId, backgrounds = [] } of observations) {
    if (!Array.isArray(backgrounds)) throw new WorkflowError('V3 背景实测 backgrounds 须为数组');
    for (const sample of backgrounds) {
      const size = sample?.viewport;
      const key = JSON.stringify([groupId, stateId, sample?.id, size?.width, size?.height]);
      const plan = expected.get(key);
      if (!plan) throw new WorkflowError('V3 背景采样重复或未绑定已冻结的组、状态与画幅 ' + key);
      expected.delete(key);
      if (sample.receivesInput !== false || sample.sourceSize?.width !== plan.sourceSize.width
          || sample.sourceSize?.height !== plan.sourceSize.height) {
        throw new WorkflowError('V3 背景须实测源帧尺寸并关闭输入 ' + key);
      }
      const result = checkNativeBackgroundSize({
        sourceLogicalSize: sample.sourceSize, logicalSize: size, canvasRect: { x: 0, y: 0, width: size.width, height: size.height },
        backgroundRect: sample.bounds, sourceFocus: plan.sourceFocus, targetPoint: plan.targetPoint,
      });
      if (result.status !== 'pass') throw new WorkflowError('V3 背景 ' + key + ' ' + result.reason);
    }
  }
  if (expected.size) throw new WorkflowError('V3 缺少背景画幅实测 ' + expected.keys().next().value);
}
