import { isRepairedTarget } from './target-repair.mjs';
import { APP_FRAME_RULE, APP_STYLE_STACKS, GAME_FRAME_RULE, GAME_STACKS, GAME_VISIBLE_STATE_RULE } from './constants.mjs';
import { UI_LAYOUT_RULE } from '../../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { targetContext, frozenTargetGroups } from './target-gate.mjs';
import { stateControlSpecs } from './control-design.mjs';
import { backgroundPrompt } from './target-background.mjs';
import { decompositionPrompt } from './background-decomposition.mjs';
import { revisionEditIds } from './change-assessment.mjs';
import { needsVisualTarget, readTargetJson, readTargetSteps, requireEqual } from './target-records.mjs';
import { visualPrompt, visualStandardsFor } from './visual-standards.mjs';

/** 公共控件页作为样式依据参与版本计算。代表画面不作为模块构图附件，也不改动素材裁片的有序原图。 */
export function withVisualStandards(target, visualStandards) {
  if (!visualStandards) return target;
  const basis = [...target.basis];
  const paths = new Set(basis.map(ref => ref?.path));
  for (const { artRef, technicalRef, settingsRef, decisionRef, kind, imageRef } of visualStandards) {
    for (const ref of [artRef, technicalRef, settingsRef, decisionRef, kind === 'ui-standard' && imageRef]) {
      if (!ref || paths.has(ref.path)) continue;
      paths.add(ref.path);
      basis.push(ref);
    }
  }
  return { ...target, basis, visualStandards, promptFocus: visualPrompt(visualStandards) + (target.promptFocus ?? '') };
}

/** 工作项切换或简报重签后，旧卡片不能沿用原目标给新版本派图。 */
function visualContext(repo, work, steps) {
  const plan = readTargetJson(repo, work.visual.modulePlanRef, '工坊 V1 模块方案');
  return { plan, ...targetContext(repo, work, plan, steps, { historical: work.globalState === 'COMPLETE' }) };
}

/** 正式主稿和独立草图共用分栈规则，只有提供 V1 当态时才细化控件层级。 */
export function frameFocus(stack, plan, stateId) {
  const game = GAME_STACKS.includes(stack);
  if (!game && !APP_STYLE_STACKS.includes(stack)) return '';
  let focus = game ? GAME_VISIBLE_STATE_RULE + GAME_FRAME_RULE : APP_FRAME_RULE;
  if (!plan || !stateId) return focus;
  const current = (plan.controls ?? []).filter(control => control.stateId === stateId);
  const actions = current.filter(control => control.interactive !== false);
  // 同一控件在已领、等待等状态下可能只展示结果，不能从其他状态借用按钮表现。
  if (current.length > actions.length) focus += '只读状态保留清晰读数或状态标记，不暗示可以点击。';
  if (actions.length > 1) focus += '通过间距、轮廓和填充区分主次操作，等价选项保持同级。';
  if (!game) return focus;
  const rewarded = new Set((plan.placements ?? []).filter(point => point.format === 'rewarded').map(point => point.id));
  if (!actions.some(control => rewarded.has(control.placementId))) return focus;
  return focus
    + '仅对本状态可点的激励广告入口，按 skills/app-ui-layout/references/task-details.md#rewarded-presentation 选择视觉重点。'
    + '用已有结果与额外所得的对照强化收益感。只有能续接时才用真实保留的进度和返回点强化挽回感。'
    + '把按钮放在奖励或动作旁，用清晰轮廓和按压层次增强操作吸引力。保留明确的广告标识和免费路径，只画清单内的文字，不提前画出成功状态。';
}

/** 主稿可能只呈现某个互斥状态。按任务限定允许绘制的内容，防止把主稿上的前景带入共用底板。 */
function layerPrompt(layering) {
  if (!layering) return '';
  if (layering.mode === 'whole') {
    return '按 layering.reason 将始终一起使用的固定外观制作成一张整图，保留各部分的相对位置，不拆出装饰或带入周边背景。';
  }
  return '仅制作当前 artTarget 指定的层，排除同控件的其他层和运行时文字、数量。补全本层被遮挡的区域，保留需要的透明边缘。';
}

/** 主稿请求只覆盖代表态，与附带的差异和草图数量无关。素材制作时必须读回原始区域与布局合同。 */
export function visualWorkshopTargets(repo, work, policy) {
  if (!work.visual.targetProgressRef) return [];
  const steps = readTargetSteps(repo, work);
  if (steps.assets || (steps.master && !steps.layout)) return [];
  const { plan, brief, design, layout } = visualContext(repo, work, steps);
  const { briefRef } = steps.brief.result;
  if (!design) {
    if (brief.mode !== 'new' || brief.method === 'figma-direct') return [];
    requireEqual(brief.method, policy.designImageMethod, '工坊出稿路线');
    const { requestId, method, stateId, viewport, safeArea, composition, constraints, levelId, levelRef } = brief;
    const controlSpecs = stateControlSpecs(brief, stateId);
    const artReferences = brief.artReferences;
    return [withVisualStandards({
      id: 'visual:master:' + requestId, label: '完整效果图', productionStep: 'master',
      method, stateId, viewport, sizePolicy: brief.sizePolicy, safeArea, composition, constraints, ...(levelId && { levelId }),
      ...(brief.controlSpecs?.length && { controlSpecs }),
      ...(artReferences && { artReferences }),
      briefRef, designRequestId: requestId, workItemId: work.workItemId, objectId: work.visual.objectId,
      basis: [briefRef, brief.modulePlanRef, levelRef, ...(artReferences ?? []).map(row => row.imageRef)].filter(Boolean),
      styleBaselineRef: brief.globalVisualBaselineRef,
      promptFocus: 'V2.1 依据简报、V1 模块方案、关卡配置和阶段 4 美术规范制作一张完整高保真效果图。'
        + (artReferences ? '按 artReferences 的顺序读取已确认的设定原图，遵守各项用途和定稿造型。交稿时原样带回 artReferences，不重画已有设定页。' : '')
        + '只绘制代表状态下全部可见内容，遵守视口、安全区、空间比例和关卡实际布局。全局稿只用于提取美术方向，不沿用构图。'
        + '本轮新增或修改的每个显示物体都须在设计稿中可见，主稿未覆盖的状态和对象先补差异图，禁止用功能流程图、运行截图或占位草图替代主稿。交稿后整批送审，用户确认前不得拆解。'
        + (brief.sizePolicy === 'exact' ? '输出 PNG 必须与目标视口像素完全一致。'
          : '输出完整 PNG，目标视口用于构图。允许同方向等比缩放，比例偏差不超过 2%，禁止拉伸或裁切。')
        + 'visual-master 交稿记录的 requestId 用 designRequestId，回填工坊候选用外层 requestId。'
        + (brief.controlSpecs?.length ? '按简报逐状态将 stateId 和当态 controlSpecs 原样带入 generationInputs。仅按 presentation 绘图，逐项绑定可见文字下标，读屏名只作核对。交稿保留实际提示词、输入与成稿文字读数 observedVisibleText，仅显示完全相同的状态可用 stateControls 补充说明，控件变化必须先出差异设计稿。' : '')
        + (GAME_STACKS.includes(work.stack) ? '有装饰底图时按基准画幅构图，预留可自然延展的边缘，保持玩法可读，出血辅助线不入画。考虑前后景遮挡、独立停靠和移动后露出的环境，完整画面不拼入分层示意。' : '')
        + UI_LAYOUT_RULE + frameFocus(work.stack, plan, stateId),
    }, brief.visualStandards)];
  }
  if ((brief.mode === 'reuse' && !isRepairedTarget(repo, work)) || policy.formalImageMethod === 'svg-to-png') return [];
  const { tasksRef } = steps.layout.result;
  // 局部返修不再向仅复验的组派图，它们继续沿用原生产或复用记录。
  const editable = work.moduleRevision && revisionEditIds(work.moduleRevision);
  // 混合路线中，原画导出、动画帧、矢量和已有素材均有各自的依据，不重复生成位图。
  const tasks = layout.tasks.filter(task => task.production.method === 'direct-image-generation'
    && (!editable || editable.has(task.groupId)));
  // 这一批素材共用规范文件核验，差异稿的对象级设置只影响实际引用它的组件。
  const cache = new Map();
  const elements = new Map(layout.components.map(row => [row.id, row.elementIds]));
  /** 背景由场景规范负责。其余组件按明确的专项编号或界面合同匹配，避免用名称猜测类别。 */
  function assetStandards({ componentId, artTarget, region, production }) {
    const itemId = region.stateId === brief.stateId ? 'master'
      : 'variant-' + (design.variants.findIndex(row => row.stateId === region.stateId) + 1);
    const reference = brief.artReferences?.find(row => [componentId, artTarget].includes(row.assetId));
    // 同一组内的不同控件也可能分属不同规范页，按 V1 和拆解编号定位，避免复用其他按钮的图稿。
    const controlIds = elements.get(componentId);
    const hasControl = brief.controlSpecs?.some(spec => spec.stateId === region.stateId && controlIds.includes(spec.id));
    const category = reference?.category ?? (production.background || production.backgroundLayer ? 'scene'
      : work.visual.designRoute === 'world-2d' && !hasControl ? 'other' : 'ui');
    return visualStandardsFor(repo, work, {
      kind: 'formal-design', reviewId: 'visual-target', itemId, category, cache, controlIds,
      ...(reference && { artReferences: [reference] }),
    });
  }
  return tasks.map(({ componentId, name, artTarget, stateIds, groupId, masterRef, region, production, globalVisualBaselineRef,
    layering, references, editPrompt }) => withVisualStandards({
    id: 'visual:asset:' + steps.layout.revision + ':' + componentId, label: name, productionStep: 'assets',
    method: 'direct-image-generation', workItemId: work.workItemId, assetId: componentId, componentId, artTarget,
    groupId, stateIds, tasksRef, masterRef, region, production, references, editPrompt, ...(layering && { layering }),
    basis: [tasksRef, ...references.map(row => row.imageRef)],
    styleBaselineRef: globalVisualBaselineRef,
    promptFocus: 'V2.3 共同使用完整效果图和当前组件的参考区域，读取全局美术规范，严格遵守目标尺寸、透明要求、材质、光照和状态。'
      + '按 target.references 原序逐张传入 imageRef 实际图片附件，不得只发路径。'
      + references.map((row, index) => '参考图' + (index + 1) + '用于' + row.purpose + '。').join('')
      + '将以下 editPrompt 原文纳入实际提示词。' + editPrompt
      + '正式交付尺寸为' + production.width + '×' + production.height + '像素，主体比例与画布比例分开控制。'
      + layerPrompt(layering) + backgroundPrompt(production)
      + decompositionPrompt(production, componentId, layout.tasks)
      + '禁止仅凭文字重新设计组件。回填用 generationTaskPath 提交实际 prompt、imageRef 和有序附件 referenceRefs。'
      + '正式生产记录绑定 tasksRef、组件、制作原件 sourceRef、实际 prompt、referenceRefs 和正式产物 assetRef。',
  }, assetStandards({ componentId, artTarget, region, production })));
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
  const labels = { base: '纯背景', layer: '独立装饰', composition: '背景组合' };
  const states = preview?.statePreviewsRef ? readTargetJson(repo, preview.statePreviewsRef, '各状态局部对照索引').states : [];
  return [
    [design?.masterRef, 'V2.1 完整效果图'],
    [preview?.assembledPreviewRef, 'V2.4 素材组合预览'],
    [preview?.annotationRef, 'V2.4 布局标注'],
    ...(preview?.backgroundLayerPreviews ?? []).map(({ kind, componentId, stateIds, imageRef }) =>
      [imageRef, 'V2.4 ' + labels[kind] + ' · ' + componentId + ' · ' + stateIds.join('、')]),
    ...(preview?.backgroundPreviews ?? []).map(({ componentId, viewport, imageRef }) =>
      [imageRef, 'V2.4 底图裁切 · ' + componentId + ' · ' + viewport.width + '×' + viewport.height]),
    ...(design?.variants ?? []).map(variant => [variant.imageRef, '状态差异 · ' + variant.stateId]),
    ...(context.baseline?.overlays ?? []).map(({ stateId, imageRef }) => [imageRef, '原稿标注 · ' + stateId]),
    ...states.flatMap(({ stateId, assembledRef, materialRef }) => [
      [stateId !== context.brief.stateId && assembledRef, 'V2.4 差异组合 · ' + stateId],
      [materialRef.path !== assembledRef.path && materialRef, 'V2.4 无字组合 · ' + stateId],
    ]),
    [preview?.statePreviewsRef, '各状态局部对照索引'],
    [steps.brief.result.briefRef, '视觉设计简报'],
    [design?.measurementsRef, '原稿独立测量'],
    [preview?.layerMetricsRef, '正式图层可见范围'],
    [preview?.fidelityRef, '还原偏差报告'],
    [steps.layout?.result.decompositionRef, '组件拆解'],
    [steps.layout?.result.layoutRef, '布局推理'],
    [steps.layout?.result.tasksRef, '组件参考任务'],
    [steps.assets?.result.manifestRef, '正式素材清单'],
    [!work.productionGroupsRef && steps.freeze?.result.productionGroupsRef, '生产分组'],
  ].filter(([ref]) => ref);
}
