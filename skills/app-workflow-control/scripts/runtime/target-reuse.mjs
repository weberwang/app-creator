import { isDeepStrictEqual } from 'node:util';
import { DISPLAY_KINDS } from './change-groups.mjs';
import { WorkflowError } from './io.mjs';
import { readTargetJson, requireEqual, saveTargetJson } from './target-records.mjs';

/** 复用继承的是原稿的人工决定，只能覆盖当时确认的实际显示内容。 */
function requireNewDesign(reason) {
  throw new WorkflowError(reason + '，请回到 V2.1 使用 mode=new 先出设计稿并经用户确认');
}

/** 同时读取人工决策和冻结的派生节点，不能只按几何相同判断组件未变。 */
function originalLayout(repo, origin) {
  const { components } = readTargetJson(repo, origin.decompositionRef, '原组件表');
  const { decisions, nodes } = readTargetJson(repo, origin.layoutRef, '原布局推理');
  return { components, decisions, nodes };
}

/** 复用时由控制器原样取回整份拆解，禁止通过局部覆盖增删显示物体。 */
export function resolveTargetLayout(repo, brief, spec) {
  if (brief.mode === 'new') {
    if (spec.removeIds !== undefined) throw new WorkflowError('新稿须给出完整拆解');
    return spec;
  }
  if (spec !== undefined) requireNewDesign('复用时禁止通过 --spec 增删或修改组件和布局');
  const origin = readTargetJson(repo, brief.sourceGroupsRef, '复用分组').visualTarget;
  const { components, decisions } = originalLayout(repo, origin);
  return { components, decisions };
}

/** 即使重写了整条步骤收据，V2.2 的完整拆解与顺序也须和原稿一致。 */
export function checkReusedLayout(repo, brief, { components, decisions, nodes }, data) {
  const previous = readTargetJson(repo, brief.sourceGroupsRef, '复用分组');
  if (!isDeepStrictEqual({ components, decisions, nodes }, originalLayout(repo, previous.visualTarget))) {
    requireNewDesign('复用稿的组件、布局决策或节点已变化');
  }
  if (data) checkReusedGroups(previous, data);
  return previous.visualTarget;
}

/** 正式分组含冻结引用，底稿不含。仅投影显示契约，允许原路径实施文件、数据样本和逻辑依赖更新。 */
function visibleProduction(data) {
  if (!Array.isArray(data.states) || data.states.some(row => !Array.isArray(row?.groupIds))) {
    throw new WorkflowError('缺少有效的生产状态或组清单');
  }
  const groups = data.groups.filter(group => DISPLAY_KINDS.has(group.kind)).map(group => {
    const { id, kind, stateIds, art, variants, compactControls, targetIds, assembly, dynamic, sourceRef } = group;
    const { samples, ...template } = dynamic ?? {};
    return { id, kind, stateIds, art, variants, compactControls, targetIds, assembly, template, source: sourceRef?.path };
  });
  const visible = new Set(groups.map(group => group.id));
  // 按状态保留可见组的相对次序，添加逻辑组或纯逻辑状态不影响原有显示组合。
  const states = data.states.map(({ stateId, groupIds }) => ({
    stateId, groupIds: groupIds.filter(id => visible.has(id)),
  })).filter(state => state.groupIds.length);
  // 游戏反馈可由逻辑组承载。只追踪实际显示的通道，纯音频或振动变更可沿用原稿。
  const feedback = [];
  for (const group of data.groups) {
    if (group.feedbackEvents === undefined) continue;
    if (!Array.isArray(group.feedbackEvents)) throw new WorkflowError('feedbackEvents 须为游戏反馈事件清单');
    for (const event of group.feedbackEvents) {
      if (!Array.isArray(event?.channels)) throw new WorkflowError('缺少游戏反馈通道 channels');
      const channels = event.channels.filter(channel => !['audio', 'haptic'].includes(channel));
      if (channels.length) feedback.push({ ...event, channels, groupId: group.id });
    }
  }
  return { groups, states, feedback, gameStyle: data.gameStyle, overlay: data.overlay };
}

/** 纯色填充、状态变体和动态模板不一定有独立素材任务，须直接核对分组。 */
function checkReusedGroups(previous, data) {
  if (!isDeepStrictEqual(visibleProduction(previous), visibleProduction(data))) {
    requireNewDesign('复用稿的显示组、可见状态、样式或素材已变化');
  }
}

/** 原清单保留每个组件的选帧、九宫格和背景装配参数，仅允许重新签发本轮记录。 */
export function checkReusedAssets(repo, brief, layout, data, assets) {
  const previous = readTargetJson(repo, brief.sourceGroupsRef, '复用分组');
  checkReusedGroups(previous, data);
  const origin = previous.visualTarget;
  const manifest = readTargetJson(repo, origin.manifestRef, '原始素材清单');
  requireEqual(manifest.tasksRef, origin.tasksRef, '旧清单的制作任务');
  const { tasks } = readTargetJson(repo, origin.tasksRef, '原始制作任务');
  if (!isDeepStrictEqual(tasks, layout.tasks)) requireNewDesign('复用稿的素材区域或制作约束已变化');
  if (assets !== undefined) {
    if (!Array.isArray(assets) || assets.length !== manifest.assets.length
        || assets.some((row, i) => !isDeepStrictEqual(row, { ...manifest.assets[i], recordRef: row?.recordRef }))) {
      requireNewDesign('复用稿的素材或装配参数已变化');
    }
  }
  return { rows: manifest.assets, sourceRef: origin.manifestRef, fonts: manifest.fonts ?? [] };
}

/** 自动生成本轮复用依据，不接受手填新资产或局部替换。 */
export async function resolveTargetAssets(repo, work, directory, brief, layout, tasksRef, data, spec) {
  if (brief.mode !== 'reuse') return spec;
  if (spec !== undefined) requireNewDesign('复用时禁止通过 --spec 替换素材');
  const { rows, sourceRef, fonts } = checkReusedAssets(repo, brief, layout, data);
  const assets = [];
  for (const [index, old] of rows.entries()) {
    const recordRef = await saveTargetJson(repo, directory + '/assets/references/reuse-' + index + '.json', {
      kind: 'asset-reuse', workItemId: work.workItemId, componentId: old.componentId, assetRef: old.assetRef, tasksRef,
      sourceRef, reason: '母稿、参考区域、适用状态、尺寸和正式素材身份未变',
    });
    assets.push({ ...old, recordRef });
  }
  return { assets, fonts };
}
