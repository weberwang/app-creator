import { assertProductionIntegrity } from './production-integrity.mjs';
import { needsRemeasure, repairStep } from './target-repair.mjs';
import { checkDraftSubmission } from './workshop-draft-improvement.mjs';
import { saveMeasurements } from './target-measurements.mjs';
import { assertFidelity, fidelityChecks, previewFidelity } from './target-fidelity.mjs';
import { checkTargetLayerMetrics } from './target-layer-metrics.mjs';
import { atomicWriteJson, readJson, WorkflowError } from './io.mjs';
import { checkVisualDraft, loadWork } from './workflow.mjs';
import { withWorkLock } from './work-lock.mjs';
import { assertFrozenModulePlan } from './module-stages.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { validateProductionData } from './module-production.mjs';
import { bindCompactGroups } from './compact-controls.mjs';
import { planReturn } from './workflow-return.mjs';
import { commitReviewWrites } from './workshop-review-transaction.mjs';
import { requireOneOf, requireText, validateWork } from './validation.mjs';
import { response } from './responses.mjs';
import { assembleTarget, saveTargetAssets } from './target-assets.mjs';
import { checkComponentCoverage, checkLayoutChange, decomposeTarget, linkLayoutPeers } from './target-components.mjs';
import { acceptDesign, checkDesign, designStandards, issueDesignBrief, loadDesignBrief } from './target-design.mjs';
import { visualPrompt } from './visual-standards.mjs';
import { frozenTargetGroups, targetContext } from './target-gate.mjs';
import { prepareTargetReview, readTargetReview, requireDesignApproval, targetReviewWrite } from './target-review.mjs';
import { resolveTargetLayout, resolveTargetAssets } from './target-reuse.mjs';
import { needsVisualTarget, newStepDirectory, readTargetJson, readTargetSteps, recordTargetStep, saveTargetJson, targetDirectory, TARGET_STEPS } from './target-records.mjs';

/** 旧版本活动候选只能撤回生产结论；已确认的 V1、首关工程、动画及资产文件全部保留。 */
async function migrateTarget(repo, workItem, work, dryRun) {
  const stage = work.visual?.stage;
  const unchanged = reason => response({ repo, status: 'PASS', work, changed: false, metadata: { reason } });
  if (!needsVisualTarget(work) || stage === 'V1') return unchanged('本工作项无需迁移，按当前阶段继续');
  if (['PASSED', 'INTEGRATING', 'RELEASING', 'COMPLETE'].includes(work.globalState) || work.moduleAcceptanceRef) {
    return unchanged('保留原有终审及其历史依据。缺少视觉生产证据时请恢复原始收据和分组，无法恢复时另开生产批次重新送审');
  }
  if (['RETURN', 'BLOCKED'].includes(work.globalState)) throw new WorkflowError('请先处理已有退回或阻断，不得通过迁移绕过原有条件');
  const previousSteps = readTargetSteps(repo, work);
  if (work.visual.targetProgressRef) {
    const { master } = previousSteps;
    if (!master || master.result.reviewManifestRef) return unchanged('已有本轮视觉生产进度，按原步骤继续或修复');
    // 无人工设计依据的在制包保留工程和历史资料，不能给旧拆解补签一张批准卡。
  }
  if (stage === 'V2' && !work.visual.targetProgressRef && !work.moduleRevision && !work.productionGroupsRef && !work.visual.moduleDesignRef) {
    return unchanged('已在 V2，从 visual-target --step brief 开始');
  }
  assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
  assertFrozenModulePlan(repo, work);
  const args = { 'affected-scope': 'visual:V2', reason: '旧生产缺少完整视觉目标及来源链，保留已确认 V1 和原始工程，重新核对布局与素材' };
  const rollback = planReturn({ repo, workItem, work, from: work.globalState, args });
  const next = rollback.nextWork;
  // 迁移本身只完成切换证据轮次，不授予任何生产通过状态或新的人工决定。
  next.globalState = rollback.returnState;
  next.returnRecord.resolution = '已分离旧证据，按新 V2.1 制作完整独立效果图';
  next.returnRecord.resolvedAt = new Date().toISOString();
  (next.transitionHistory ??= []).push({ from: work.globalState + '/' + stage, to: next.globalState + '/V2', revision: next.revision });
  validateWork(next, { repo });
  const plan = assertFrozenModulePlan(repo, next);
  assertModuleDecision(repo, next, 'V1', 'module-plan', next.modulePlanDecisionRef);
  const previous = new Set((work.invalidatedRefs ?? []).map(ref => ref.path));
  const metadata = { dryRun, from: stage, to: 'V2', preserved: [work.visual.functionBaselineRef, work.modulePlanDecisionRef],
    invalidated: rollback.invalidatedRefs.filter(ref => !previous.has(ref.path)),
    archivePath: work.evidenceRoot + '/before-visual-target-r' + work.revision + '.json' };
  const writes = [{ path: metadata.archivePath, value: work }];
  if (rollback.archive) writes.push({ path: rollback.archive.path, value: rollback.archive.state });
  if (previousSteps.master) {
    // 已有合法的制图来源时保留原件补审，不重绘、不沿用之后的拆解和验收。
    const { brief, master } = previousSteps;
    const { briefRef } = brief.result;
    let input;
    try {
      const existing = loadDesignBrief(repo, next, plan, brief);
      checkDesign(repo, next, existing, briefRef, master.result);
      input = existing;
    } catch (error) {
      metadata.redesignReason = error.message;
    }
    if (input) {
      metadata.preserved.push(master.result.masterRef);
      metadata.nextStep = 'review';
      if (!dryRun) {
        (next.reviewStageRoots ??= {}).V2 = targetDirectory(work);
        const author = { ...next, revision: work.revision };
        const directory = newStepDirectory(author);
        const design = await prepareTargetReview(repo, next, input, briefRef, master.result, directory);
        next.visual.targetProgressRef = await recordTargetStep(repo, author, directory, 'master', brief.ref, design);
        next.returnRecord.resolution = '已保留有效原稿并撤销下游结论，回到 V2.1 人工确认';
        metadata.reviewManifestRef = design.reviewManifestRef;
        if (readTargetReview(repo, next, input, briefRef, design).inherited) metadata.nextStep = 'layout';
        else writes.push(targetReviewWrite(repo, next, design));
        readTargetSteps(repo, next);
      }
    }
  }
  if (!dryRun) {
    validateWork(next, { repo });
    writes.push({ path: workItem, value: next });
    await commitReviewWrites(repo, [{ writes }]);
  }
  return response({ repo, status: 'PASS', work: dryRun ? work : next, changed: !dryRun, metadata });
}

/** 独立素材只有在原生导入和所有组映射均已通过时才能进入组合预览。 */
async function collectAssets(repo, work, plan, context, spec, groups, directory) {
  requireText(groups, '--groups');
  const data = readJson(repo, groups, 'V2 生产分组底稿');
  if (data.visualTarget !== undefined) throw new WorkflowError('visualTarget 由控制器冻结，底稿不得预填');
  linkLayoutPeers(data, context.layout);
  bindCompactGroups(data.groups, context.layout.compact);
  validateProductionData(repo, work, plan, data, { producing: true });
  // 先识别借旧稿修改显示组的情况，避免错误提示引导用户绕过出稿去补素材。
  checkLayoutChange(repo, work, context.brief, data, context.layout);
  checkComponentCoverage(data, context.layout);
  const { tasksRef } = context.steps.layout.result;
  const resolved = repairStep(work) ? spec : await resolveTargetAssets(repo, work, directory, context.brief, context.layout, tasksRef, data, spec);
  return saveTargetAssets(repo, work, directory, data, context.layout, tasksRef, resolved);
}

/** 单次只写一个可重试的生产步骤，若上游发生变化，下一次必须从变化点顺序恢复。 */
async function executeStep(repo, work, plan, step, context, spec, groups, directory) {
  const { brief, design, steps } = context;
  switch (step) {
    case 'brief': return issueDesignBrief(repo, work, plan, spec, directory);
    case 'master': {
      const { briefRef } = steps.brief.result;
      // 请求键只授权本轮换稿，不能冻结到下轮沿用的设计记录里。
      if (spec?.draftKey !== undefined) spec = Object.fromEntries(Object.entries(spec).filter(([key]) => key !== 'draftKey'));
      const draft = await acceptDesign(repo, work, plan, brief, briefRef, spec, directory);
      return prepareTargetReview(repo, work, brief, briefRef, draft, directory);
    }
    case 'remeasure': {
      // 审批卡只绑定原稿与交稿记录。更正另签收据，任何旧布局、素材和预览都不再挂在新链上。
      const measurementsRef = await saveMeasurements(repo, brief, design, directory, spec, context.baseline, work.revision + 1);
      return { ...design, measurementsRef };
    }
    case 'layout': {
      const parts = repairStep(work) ? spec : resolveTargetLayout(repo, brief, spec);
      const layout = await decomposeTarget(repo, work, plan, brief, design, parts, directory, context.baseline);
      const { components } = readTargetJson(repo, layout.decompositionRef, '本轮组件拆解');
      assertFidelity(fidelityChecks(context.baseline, components, brief.stateId, 'V2.2'));
      return { ...layout, designDecisionRef: context.review.designDecisionRef };
    }
    case 'assets': return collectAssets(repo, work, plan, context, spec, groups, directory);
    case 'preview': {
      const preview = await assembleTarget(repo, directory, context);
      const { layers } = checkTargetLayerMetrics(repo, context, preview);
      const report = previewFidelity(context, preview, layers);
      const fidelityRef = await saveTargetJson(repo, directory + '/preview/fidelity.json', report);
      try { assertFidelity(report.checks); }
      catch (error) {
        // 留给返修方检查完整报告与组合效果，不将失败批次写入有效生产链。
        if (error.fidelity) Object.assign(error.fidelity, { fidelityRef, assembledPreviewRef: preview.assembledPreviewRef });
        throw error;
      }
      return { ...preview, fidelityRef };
    }
    case 'freeze': {
      const data = frozenTargetGroups(context);
      validateProductionData(repo, work, plan, data, { producing: true });
      return { productionGroupsRef: await saveTargetJson(repo, directory + '/production-groups.json', data) };
    }
  }
}

/** CLI 和测试共用唯一入口。工作项是链头，失败步骤的临时文件不能变成下一步的依据。 */
export async function visualTarget({ repo, workItem, step, spec, groups, dryRun = false }) {
  requireOneOf(step, [...TARGET_STEPS, 'migrate', 'remeasure'], '--step');
  if (dryRun !== false && (dryRun !== true || step !== 'migrate')) throw new WorkflowError('仅 migrate 支持无参数 --dry-run');
  if (groups !== undefined && step !== 'assets') throw new WorkflowError('仅 assets 允许指定 --groups 底稿');
  if (spec !== undefined && !['brief', 'master', 'layout', 'assets', 'remeasure'].includes(step)) throw new WorkflowError('本步骤不接收 --spec');
  return withWorkLock(repo, workItem, async () => {
    const work = loadWork(repo, workItem);
    if (step === 'migrate') return migrateTarget(repo, workItem, work, dryRun);
    if (!needsVisualTarget(work)) throw new WorkflowError('该模块不走正式二维视觉生产流程');
    checkVisualDraft({ repo, workItem });
    assertProductionIntegrity(repo, work);
    assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
    const plan = assertFrozenModulePlan(repo, work);
    const first = repairStep(work);
    const remeasure = step === 'remeasure';
    if (first && (remeasure ? work.moduleRevision.repairCause !== 'measurement'
        : TARGET_STEPS.indexOf(step) < TARGET_STEPS.indexOf(first))) {
      throw new WorkflowError('同稿返修不允许修改已保留的上游，请从 ' + first + ' 继续');
    }
    const steps = readTargetSteps(repo, work, remeasure ? 'layout' : step);
    const context = targetContext(repo, work, plan, steps);
    // 未通过时连布局底稿都不读取，避免先派发拆解任务、最后再补签。
    if (step === 'layout' || remeasure) requireDesignApproval(context.review);
    if (step === 'layout' && needsRemeasure(repo, work, context.design)) throw new WorkflowError('本轮须先执行 remeasure 再拆解');
    if (remeasure && !first && (context.brief.mode === 'reuse' || readTargetSteps(repo, work).freeze)) {
      throw new WorkflowError('原样复用或已冻结的测量不能在本轮直接改写，请评估 measurement 返修');
    }
    if (remeasure || (first && ['layout', 'assets'].includes(step))) requireText(spec, '--spec');
    if (step === 'brief' || (['master', 'layout', 'assets'].includes(step) && context.brief.mode === 'new')) requireText(spec, '--spec');
    const input = spec === undefined ? undefined : readJson(repo, spec, 'V2 ' + step + ' 输入');
    if (spec !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) {
      throw new WorkflowError('V2 ' + step + ' 的 --spec 须为 JSON 对象');
    }
    const directory = newStepDirectory(work);
    const result = await executeStep(repo, work, plan, step, context, input, groups, directory);
    const receiptStep = remeasure ? 'master' : step;
    const index = TARGET_STEPS.indexOf(receiptStep);
    const previous = steps[TARGET_STEPS[index - 1]]?.ref;
    const progress = await recordTargetStep(repo, work, directory, receiptStep, previous, result);
    work.visual.targetProgressRef = progress;
    work.revision += 1;
    validateWork(work, { repo });
    const metadata = { step, ...result, targetProgressRef: progress, nextStep: TARGET_STEPS[index + 1] ?? 'V3' };
    let standards;
    if (result.briefRef) {
      const { requestId, artReferences, visualStandards } = readTargetJson(repo, result.briefRef, '简报');
      standards = visualStandards;
      metadata.requestId = requestId;
      // 独立制图与工坊派图交付同一份有序原图引用，避免只传设定文字。
      if (artReferences) metadata.artReferences = artReferences;
    } else if (context.design) {
      // 拆解后的工程交接还须携带主稿及差异稿批准时新增的设置，不回写制图前签发的简报。
      standards = designStandards(repo, work, context.brief.artReferences, context.design.variants);
    }
    if (standards) {
      metadata.visualStandards = standards;
      metadata.visualPrompt = visualPrompt(standards);
    }
    if (step === 'master' && !readTargetReview(repo, work, context.brief, steps.brief.result.briefRef, result).inherited) {
      const manifest = readTargetJson(repo, result.reviewManifestRef, '评分改稿设计图');
      await checkDraftSubmission(repo, workItem, manifest, { master: true, masterKey: input?.draftKey });
      await commitReviewWrites(repo, [{ writes: [targetReviewWrite(repo, work, result), { path: workItem, value: work }] }]);
      metadata.nextStep = 'review';
    } else await atomicWriteJson(repo, workItem, work);
    return response({ repo, status: 'PASS', work, changed: true, metadata });
  });
}
