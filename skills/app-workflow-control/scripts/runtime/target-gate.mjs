import { readMeasurements } from './target-measurements.mjs';
import { assertFidelity, fidelityChecks, previewFidelity } from './target-fidelity.mjs';
import { checkTargetLayerMetrics } from './target-layer-metrics.mjs';
import { checkStatePreviews } from './target-state-preview.mjs';
import { assertRepairContent, isRepairedTarget } from './target-repair.mjs';
import { WorkflowError } from './io.mjs';
import { requireText } from './validation.mjs';
import { bindTargetFonts, checkTargetAssets } from './target-assets.mjs';
import { checkBackgroundPreviews } from './target-background-previews.mjs';
import { checkComponentCoverage, checkLayoutChange, loadTargetLayout } from './target-components.mjs';
import { checkDesign, loadDesignBrief } from './target-design.mjs';
import { levelTemplateTarget } from './target-templates.mjs';
import { readTargetReview, requireDesignApproval } from './target-review.mjs';
import { checkReusedAssets } from './target-reuse.mjs';
import { needsVisualTarget, readTargetJson, readTargetSteps, requireEqual, targetFileKey, targetPng } from './target-records.mjs';

/** 按生产顺序加载已签发步骤。只回读上游，便于从损坏的步骤起重做而不牵连正常文件。 */
export function targetContext(repo, work, plan, steps, options = {}) {
  const context = { steps };
  if (!steps.brief) return context;
  const brief = loadDesignBrief(repo, work, plan, steps.brief, options);
  context.brief = brief;
  if (!steps.master) return context;
  const design = steps.master.result;
  checkDesign(repo, work, brief, steps.brief.result.briefRef, design);
  context.design = design;
  context.baseline = readMeasurements(repo, brief, design);
  context.review = readTargetReview(repo, work, brief, steps.brief.result.briefRef, design);
  if (!steps.layout) return context;
  requireEqual(steps.layout.result.designDecisionRef, requireDesignApproval(context.review), 'V2.2 所用设计稿的人工确认');
  const layout = loadTargetLayout(repo, work, plan, brief, design, steps.layout.result, context.baseline);
  context.layout = layout;
  context.layoutChecks = fidelityChecks(context.baseline, layout.components, brief.stateId, 'V2.2');
  assertFidelity(context.layoutChecks);
  if (!steps.assets) return context;
  const { groupsRef, manifestRef } = steps.assets.result;
  const data = readTargetJson(repo, groupsRef, 'V2.3 生产分组底稿');
  const manifest = readTargetJson(repo, manifestRef, 'V2.3 素材清单');
  requireEqual(manifest.groupsRef, groupsRef, '素材分组来源');
  requireEqual(manifest.tasksRef, steps.layout.result.tasksRef, '素材任务来源');
  // 原稿确认范围在 V3、V4 仍然有效，此时工作项上的修订记录可能已经换成新一轮实施任务。
  assertRepairContent(repo, work, layout.components, data);
  if (brief.mode === 'reuse' && !isRepairedTarget(repo, work)) {
    const prior = checkReusedAssets(repo, brief, layout, data, manifest.assets);
    requireEqual(manifest.fonts, prior.fonts, '原样复用的正式字体');
  } else if (work.visual.stage === 'V2') checkLayoutChange(repo, work, brief, data, layout);
  checkComponentCoverage(data, layout);
  checkTargetAssets(repo, work, data, layout, manifest.tasksRef, manifest.assets, options);
  context.layout = bindTargetFonts(repo, work, layout, manifest.fonts);
  context.data = data;
  context.assets = manifest.assets;
  if (!steps.preview) return context;
  const { assembledPreviewRef, annotationRef } = steps.preview.result;
  targetPng(repo, assembledPreviewRef, 'V2.4 实际素材组合预览', brief.viewport);
  targetPng(repo, annotationRef, 'V2.4 布局标注');
  const reserved = new Set([...layout.designImages, ...manifest.assets.map(row => row.assetRef)].map(ref => targetFileKey(repo, ref)));
  for (const ref of [assembledPreviewRef, annotationRef]) {
    const key = targetFileKey(repo, ref);
    if (reserved.has(key)) throw new WorkflowError('V2.4 组合预览和布局标注须独立生成，不能沿用设计稿或正式素材');
    reserved.add(key);
  }
  checkStatePreviews(repo, context);
  checkBackgroundPreviews(repo, layout, steps.preview.result.backgroundPreviews, steps.preview.result.backgroundLayerPreviews);
  const { layers } = checkTargetLayerMetrics(repo, context);
  const fidelity = previewFidelity(context, steps.preview.result, layers);
  requireEqual(readTargetJson(repo, steps.preview.result.fidelityRef, '还原偏差报告'), fidelity, '还原偏差报告');
  assertFidelity(fidelity.checks);
  return context;
}

/** 显式导出各类证据，便于卡片和工程工具直接使用同一份已核对的 V2 输入。 */
export function frozenTargetGroups({ brief, design, data, steps }) {
  const { mode, scope, stateId, viewport, safeArea } = brief;
  return {
    ...data, visualTarget: {
      mode, scope, stateId, viewport, safeArea, briefRef: steps.brief.result.briefRef,
      ...design, ...steps.layout.result, manifestRef: steps.assets.result.manifestRef, ...steps.preview.result,
      previewStepRef: steps.preview.ref,
    },
  };
}

/** 豁免只能用于不交付屏幕的任务。三维世界仍走场景、镜头和原生证据门。 */
function checkExemption(work, data) {
  const target = data.visualTarget;
  const world = work.visual?.designRoute === 'world-3d';
  if (target === undefined) {
    // 单独调用本入口也要拒绝空交接；正式分组校验另逐区域比对原稿和运行数据。
    if (world) for (const group of data.groups) {
      if (!['ui', 'hud'].includes(group.kind)) continue;
      const specs = group[group.kind + 'Restoration'];
      if (!Array.isArray(specs) || !specs.length || !group.stateIds?.length
        || group.stateIds.some(id => !specs.some(spec => spec?.stateId === id && spec.regions?.length))) {
        throw new WorkflowError('V2 混合场景界面缺少逐状态还原依据 ' + group.id);
      }
    }
    return;
  }
  // 三维空间无需平面主稿，混合宿主的界面仍须逐组交接，不能沿用整项豁免。
  if (world && (work.visual.hud?.scopeIds?.length || data.groups.some(group => ['hud', 'ui'].includes(group.kind)))) {
    throw new WorkflowError('V2 混合场景不能使用整项二维豁免，请按 UI 和 HUD 各自状态交接标注');
  }
  const fields = Object.keys(target ?? {});
  if (target?.mode !== 'exempt' || fields.some(key => !['mode', 'reason', 'basisRef'].includes(key))
      || (!world && data.groups.some(group => !['logic', 'service', 'data'].includes(group.kind)))) {
    throw new WorkflowError('仅无显示的逻辑、纯数据或独立三维世界可声明二维视觉豁免');
  }
  requireText(target.reason, '豁免依据');
  requireEqual(target.basisRef, work.visual?.modulePlanRef ?? work.modulePlanRef, '豁免任务的 V1 范围');
}

/** 所有正式入口复核同一冻结链，人工改写分组和文件名不会产生有效收据。 */
export function assertVisualTarget(repo, work, plan, data, options = {}) {
  if (!work.visual) {
    // 应复用的场景从首关已验收依赖推导，不能靠移除分组中的模板字段跳过后续复核。
    const templates = levelTemplateTarget(repo, work);
    if (templates || data.visualTarget?.mode === 'reuse') {
      return requireEqual(data.visualTarget, templates, '纯数据扩关的已验收视觉模板');
    }
  }
  if (!needsVisualTarget(work)) return checkExemption(work, data);
  if (!work.visual.targetProgressRef || !data.visualTarget) {
    const next = work.moduleAcceptanceRef || ['PASSED', 'INTEGRATING', 'RELEASING', 'COMPLETE'].includes(work.globalState)
      ? '保留原终审记录，恢复本轮 V2 原始收据和分组，无法恢复时另开生产批次重新送审'
      : work.visual.stage === 'V2' ? '执行 visual-target --step brief，完成 V2.1–V2.5'
      : '执行 visual-target --step migrate，保留 V1 并回到 V2';
    throw new WorkflowError('缺少已冻结的完整视觉目标，请' + next, 'VISUAL_TARGET_REQUIRED');
  }
  if (data.visualTarget.mode === 'exempt') throw new WorkflowError('正式显示组件不能豁免视觉目标');
  const steps = readTargetSteps(repo, work);
  if (!steps.freeze) throw new WorkflowError('V2.5 尚未冻结完整视觉目标');
  requireEqual(steps.freeze.result.productionGroupsRef, work.productionGroupsRef, 'V2.5 正式分组');
  const context = targetContext(repo, work, plan, steps, options);
  requireEqual(data, frozenTargetGroups(context), 'V2.5 生产资料、设计来源、布局和组合预览');
}
