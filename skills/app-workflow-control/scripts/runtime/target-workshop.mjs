import { GAME_STACKS, GAME_VISIBLE_STATE_RULE } from './constants.mjs';
import { UI_LAYOUT_RULE } from '../../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { targetContext, frozenTargetGroups } from './target-gate.mjs';
import { revisionEditIds } from './change-assessment.mjs';
import { needsVisualTarget, readTargetJson, readTargetSteps, requireEqual } from './target-records.mjs';

/** 工作项切换或简报重签后，旧卡片不能沿用原目标给新版本派图。 */
function visualContext(repo, work, steps) {
  const plan = readTargetJson(repo, work.visual.modulePlanRef, '工坊 V1 模块方案');
  return targetContext(repo, work, plan, steps, { historical: work.globalState === 'COMPLETE' });
}

/** 主稿请求只覆盖代表态，与附带的差异和草图数量无关。素材制作时必须读回原始区域与布局合同。 */
export function visualWorkshopTargets(repo, work, policy) {
  if (!work.visual.targetProgressRef) return [];
  const steps = readTargetSteps(repo, work);
  if (steps.assets || (steps.master && !steps.layout)) return [];
  const { brief, design, layout } = visualContext(repo, work, steps);
  const { briefRef } = steps.brief.result;
  if (!design) {
    if (brief.mode !== 'new' || brief.method === 'figma-direct') return [];
    requireEqual(brief.method, policy.designImageMethod, '工坊出稿路线');
    const { requestId, method, stateId, viewport, safeArea, composition, constraints, levelId, levelRef } = brief;
    return [{
      id: 'visual:master:' + requestId, label: '完整效果图', productionStep: 'master',
      method, stateId, viewport, safeArea, composition, constraints, ...(levelId && { levelId }),
      briefRef, designRequestId: requestId, workItemId: work.workItemId, objectId: work.visual.objectId,
      basis: [briefRef, brief.modulePlanRef, levelRef].filter(Boolean), styleBaselineRef: brief.globalVisualBaselineRef,
      promptFocus: 'V2.1 依据简报、V1 模块方案、关卡配置和阶段 4 美术规范制作一张完整高保真效果图。'
        + '只绘制代表状态下全部可见内容，遵守视口、安全区、空间比例和关卡实际布局。全局稿只用于提取美术方向，不沿用构图。'
        + '其他状态只按必要差异补图，禁止用功能流程图、运行截图或占位草图替代主稿。交稿后整批送审，用户确认前不得拆解。'
        + '产出目标视口尺寸的 PNG。visual-master 交稿记录的 requestId 用 designRequestId，回填工坊候选用外层 requestId。'
        + UI_LAYOUT_RULE + (GAME_STACKS.includes(work.stack) ? GAME_VISIBLE_STATE_RULE : ''),
    }];
  }
  if (policy.formalImageMethod === 'svg-to-png') return [];
  const { tasksRef } = steps.layout.result;
  // 局部返修不再向仅复验的组派图，它们继续沿用原生产或复用记录。
  const editable = work.moduleRevision && revisionEditIds(work.moduleRevision);
  // 混合路线中，原画导出、动画帧、矢量和已有素材均有各自的依据，不重复生成位图。
  const tasks = layout.tasks.filter(task => task.production.method === 'direct-image-generation'
    && (!editable || editable.has(task.groupId)));
  return tasks.map(({ componentId, name, artTarget, stateIds, groupId, masterRef, region, production, globalVisualBaselineRef }) => ({
    id: 'visual:asset:' + tasksRef.sha256 + ':' + componentId, label: name, productionStep: 'assets',
    method: 'direct-image-generation', workItemId: work.workItemId, assetId: componentId, componentId, artTarget,
    groupId, stateIds, tasksRef, masterRef, region, production,
    basis: [tasksRef, masterRef, ...(masterRef.sha256 === region.imageRef.sha256 ? [] : [region.imageRef])],
    styleBaselineRef: globalVisualBaselineRef,
    promptFocus: 'V2.3 共同使用完整效果图和当前组件的参考区域，读取全局美术规范，严格遵守目标尺寸、透明要求、材质、光照和状态。'
      + '禁止仅凭文字重新设计组件。工坊回填后，仍须记录与 tasksRef 及当前组件绑定的独立生产或复用依据。',
  }));
}

/** 只读展示当前链已产出的图片，失效来源不回退到其他版本。顺序优先主稿和预览，再展示差异。 */
export function visualWorkshopOutputs(repo, work) {
  if (!needsVisualTarget(work) || !work.visual.targetProgressRef) return [];
  const steps = readTargetSteps(repo, work);
  const context = visualContext(repo, work, steps);
  const { design } = context;
  if (steps.freeze) {
    const groups = readTargetJson(repo, steps.freeze.result.productionGroupsRef, '工坊生产分组');
    requireEqual(groups, frozenTargetGroups(context), '工坊 V2 生产资料');
  }
  if (work.visual.stage !== 'V2') {
    requireEqual(steps.freeze?.result.productionGroupsRef, work.productionGroupsRef, '工坊冻结生产分组');
  }
  const preview = steps.preview?.result;
  return [
    [design?.masterRef, 'V2.1 完整效果图'],
    [preview?.assembledPreviewRef, 'V2.4 素材组合预览'],
    [preview?.annotationRef, 'V2.4 布局标注'],
    ...(design?.variants ?? []).map(variant => [variant.imageRef, '状态差异 · ' + variant.stateId]),
    [steps.brief.result.briefRef, '视觉设计简报'],
    [steps.layout?.result.decompositionRef, '组件拆解'],
    [steps.layout?.result.layoutRef, '布局推理'],
    [steps.layout?.result.tasksRef, '组件参考任务'],
    [steps.assets?.result.manifestRef, '正式素材清单'],
    [!work.productionGroupsRef && steps.freeze?.result.productionGroupsRef, '生产分组'],
  ].filter(([ref]) => ref);
}
