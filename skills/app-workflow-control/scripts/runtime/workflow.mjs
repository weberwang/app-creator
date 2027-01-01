import { assertProductionIntegrity } from './production-integrity.mjs';
import { isDeepStrictEqual } from 'node:util';
import { repairHistory } from './target-repair.mjs';
import { currentImpactPlan } from './impact-recheck.mjs';
import { changeImpactPlan } from './impact-plan.mjs';
import { productionIdentity } from './production-scope.mjs';
import { assertLevelRelease } from './level-production.mjs';
import { needsGraybox } from './game-graybox.mjs';
import { buildChangeScope } from './change-scope.mjs';
import { previewEdits } from './change-preview.mjs';
import { recordReferenceLocations } from './change-peers.mjs';
import { rateProductionAnalysis } from './production-analysis.mjs';
import { assertRequirementExploration } from './requirement-exploration.mjs';
import { assertBoundAnalysis } from './production-analysis.mjs';
import { captureGitStart, commitVerifiedStage, gitDeliveryBasis } from './stage-git-commit.mjs';
import { confirmRevisionImpact } from './change-assessment.mjs';
import { acceptChanges, registerChanges } from './module-change-history.mjs';
import { incrementSource, prepareIncrementVerification, withdrawnBaseline } from './module-increment.mjs';
import { syncCurrentRequirements } from './current-requirements-export.mjs';
import { changeInstruction } from './module-change-policy.mjs';
import { assertNewSharedIds, sameSharedBaseline } from './module-shared-data.mjs';
import { currentModuleStage, modulePlan, readProduction, reviseModuleLocked } from './module-production.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { response } from './responses.mjs';
import { commitReturn, enterReturn, planReturn } from './workflow-return.mjs';
import { progressCleanup } from './workflow-cleanup.mjs';
export { inferReturnState } from './workflow-return.mjs';
export { response } from './responses.mjs';
import { initializeWork } from './work-initialization.mjs';
export { initializeWork };
export { inspectProductionDependencySource } from './production-dependency-inspector.mjs';
import { existsSync, unlinkSync } from 'node:fs';
import { PROTECTED_ACTIONS, TRANSITIONS, VERSION, VISUAL_STAGES } from './constants.mjs';
import { assertFinalCompletion, assertExperienceReady, assertGates, assertNoOpenGrilling, assertReadyToPass, assertTransitionInputs, bindWorkSource, collectReservedWorkPaths, hasPreciseApproval, loadPackage, requiresProtectedActionApproval, validateEvidence, validateGlobalBaseline, validateUnitResult, verifyFoundation } from './artifacts.mjs';
import { validateFinalIntegration, validateIntegrationScope } from './final-integration.mjs';
import { atomicWriteJson, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { captureWorld3DFileSnapshots, withWorld3DFileSnapshots } from './world3d-file-snapshots.mjs';
import { withWorld3DModelReuse } from './world3d-model-reuse.mjs';
import { requireOneOf, requireText, validateWork } from './validation.mjs';
import { createExecutionPlanSnapshot, expectedActiveBatch } from './execution-batches.mjs';
import { withWorkLock } from './work-lock.mjs';
import { assertWorkflowPolicy, isLightModule, moduleChangeBoundary, persistentModulePhase, workflowMode } from './task-policy.mjs';
import { assertReleaseTransition, releaseIdentity } from './release-policy.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { assertStageReviews } from './engineering-review-gate.mjs';
import { assertPlanningReviews } from './planning-review-files.mjs';
import { validateFeatureDependencies } from './feature-dependencies.mjs';
import { engineeringEvidence } from './function-evidence.mjs';
import { changeDigest, collectDelivery, engineeringChanges, engineeringInventory, freezeDeletionBaseline } from './deletion-baseline.mjs';
import { withFoundationSubmission } from './foundation-evolution.mjs';
import { deliveryFields, inspectExecution, validateExecutionState } from './execution-state.mjs';
import { isFigmaApp, isDesignProposal } from './figma-app-contract.mjs';
import { isWorld3D } from './world3d-contract.mjs';
import { assertFunctionDesignRoute } from './world3d-lifecycle.mjs';

import { freezeSampleResult } from './production-samples.mjs';
import { freezeModulePlan, assertModuleStage, assertFoundationDesignPack, assertFrozenModulePlan, freezeModuleRuntime, assertModuleRuntime, archiveModuleVisual } from './module-stages.mjs';
import { readImageRoutePolicy } from './image-route-policy.mjs';
import { readTargetSteps, readTargetJson, requireEqual } from './target-records.mjs';
import { targetContext, frozenTargetGroups } from './target-gate.mjs';
import { bindLevelTemplates } from './target-templates.mjs';
import { visualStandardsFor } from './visual-standards.mjs';
import { inspectStatusRoutes } from './status-routes.mjs';
import { freezeGameGrilling, inspectGameProject, isGameProject } from './game-project.mjs';
import { assertProjectReady, inspectProductProject } from './product-stage-gates.mjs';
import { assertReleaseIntegration } from './release-integration.mjs';
import { assertFrozenFoundationData, needsFoundationData, readFoundationData, assessFoundationDataEdit } from './foundation-data.mjs';
import { foundationNext } from './foundation-handoff.mjs';
import { assertApplicableTransition, nextTransitions, rebindInstruction, recoveryInstruction, transitionGates, visualHandoff } from './workflow-steps.mjs';
/** 独立的设计提案沿其选稿流程，正式对象统一使用模块阶段门。 */
function moduleStage(repo, work, options) {
  // V1 → V2 发生在 PROPOSAL/REVIEW，早于实施包。开始生产和重新出稿都须检查首关。
  if (options?.enteringV2 || currentModuleStage(work) === 'V2') assertLevelRelease(repo, work, options);
  if (work.moduleStage) {
    if (work.moduleStage !== 'V1') assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
    if (['V3', 'V4'].includes(work.moduleStage)) readProduction(repo, work, options);
    if (work.moduleStage === 'V4') assertModuleRuntime(repo, work, options);
    return;
  }
  if (work.workItemType !== 'FOUNDATION' && !work.visual) return;
  assertModuleStage(repo, work, { loadWork, validateGlobalBaseline, verifyFoundation }, options);
}
/** 将项目内工作项读入并验证栈 profile 与路径合同。 */
export function loadWork(repo, file) {
  const work = readJson(repo, file, 'Work Item');
  validateWork(work, { repo });
  readImageRoutePolicy(repo, work);
  return bindWorkSource(work, repoPath(repo, file, 'Work Item 路径').relative);
}

/** 只读核对将要执行的具体受保护动作，调用者仍须自行执行且不能复用不同动作的批准。 */
export function checkProtectedAction({ repo, workItem, actionId, effect, target }) {
  const work = loadWork(repo, workItem);
  requireText(actionId, '--action-id');
  requireText(effect, '--effect');
  requireText(target, '--target');
  if (!PROTECTED_ACTIONS.has(effect)) throw new WorkflowError('--effect 必须是受保护动作', 'ACTION_MISMATCH');
  if (work.action?.actionId !== actionId || work.action?.target !== target || !work.action?.effects?.includes(effect)) {
    throw new WorkflowError('动作 ID、类型或目标与当前工作项不匹配', 'ACTION_MISMATCH');
  }
  // BLOCKED/RETURN 不能以保留的旧批准绕过工作项恢复要求。
  const figmaTarget = isFigmaApp(work) && work.visual.stage === 'V2' && effect === 'external-write' && /^figma:(?:new:)?[A-Za-z0-9_-]+$/.test(target);
  const figmaEditing = figmaTarget && ['PROPOSAL', 'REVIEW'].includes(work.globalState);
  // 设计阶段只允许既有精确授权的 Figma 写入；设备、付费和发布仍沿原有执行边界。
  if (!figmaEditing && !['IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASING'].includes(work.globalState)) {
    throw new WorkflowError('当前工作项尚未到达可执行受保护动作的阶段', 'ACTION_NOT_READY');
  }
  if (figmaTarget) moduleStage(repo, work, {});
  if (effect === 'publish' && (work.workItemType !== 'RELEASE' || work.globalState !== 'RELEASING')) {
    throw new WorkflowError('发布动作只能在 RELEASE 的 RELEASING 阶段执行', 'ACTION_NOT_READY');
  }
  assertNoOpenGrilling(repo, work);
  assertProjectReady(repo, work, verifyFoundation);
  assertGates(work, ['F0', 'F1', 'F2']);
  if (!hasPreciseApproval(work)) throw new WorkflowError('受保护动作缺少与当前对象和动作一致的明确批准', 'APPROVAL_REQUIRED');
  assertGates(work, ['F4']);
  if (effect === 'publish') {
    assertReleaseIntegration(repo, work, inspectFunctionSource);
    assertReleaseExecutionReady(repo, work);
    // 平台已返回结果时只允许核对回执，不能把恢复状态当成再次执行的许可。
    if (readJson(repo, work.evidenceRef.path, '证据清单').items.some((item) => item.category === 'release-result')) {
      throw new WorkflowError('已有发布结果，请核实原回执，不得重复发布', 'ACTION_NOT_READY');
    }
  }
  return response({ repo, status: 'PASS', work, changed: false, metadata: { actionId, effect, target } });
}

/** 只读核对当前工作项能否开始制作 V2 正式视觉稿。 */
export function checkVisualDraft({ repo, workItem }) {
  const work = loadWork(repo, workItem);
  if (work.visual?.stage !== 'V2' || !['PROPOSAL', 'REVIEW'].includes(work.globalState)) throw new WorkflowError('当前工作项未处于可出稿的 V2 阶段');
  assertNoOpenGrilling(repo, work);
  assertGates(work, transitionGates('PROPOSAL'));
  moduleStage(repo, work, {});
  return response({ repo, status: 'PASS', work });
}

/** 批准等待期间准备证据仍可能失效，实际发布前重新核对工程门及全部已完成单元。 */
function assertReleaseExecutionReady(repo, work) {
  assertReadyToPass(repo, work);
  inspectExecution(repo, work, { requireComplete: true });
}

/** 无写入地收集 Work Item 阶段和资产引用的阻断原因。 */
export function inspectWork(repo, work, { strict = false } = {}) {
  return inspectWorkCore(repo, work, { strict, checkFunctionBaseline: true });
}

/** 实施中仅为登记新的阶段执行证据检查计划；不得用于通过阶段门。 */
export function inspectPendingRegressionExecution(repo, work) {
  if (work?.globalState !== 'IMPLEMENTING' || !['V3'].includes(work.visual?.stage)) throw new WorkflowError('仅 V3 实施期间可检查待登记回归');
  return inspectWorkCore(repo, work, { strict: false, checkFunctionBaseline: false });
}

/** 将已完成来源的功能基线、视觉和执行问题统一纳入复用诊断。 */
export function inspectVisualReuseSource(repo, work) {
  if (work?.globalState !== 'COMPLETE' || work.visual?.stage !== 'V4') throw new WorkflowError('视觉复用来源必须为已完成的 V4 工作项');
  return inspectWorkCore(repo, work, { strict: true, checkFunctionBaseline: true, historical: true });
}

/** 前置批次证明历史完成，当前源码仍由本批和最终集成重新验证。 */
export function inspectProductionDependencyHistory(repo, source, sourcePath) {
  const current = loadWork(repo, sourcePath);
  if (current.globalState !== 'COMPLETE' || JSON.stringify(current) !== JSON.stringify(source)) throw new WorkflowError('生产依赖来源在检查期间变化或尚未完成');
  assertFunctionBaseline(repo, current, { historical: true });
  return inspectWorkCore(repo, current, { strict: true, checkFunctionBaseline: false, historical: true });
}

/** 按用途收集诊断，常规检查始终包含当前功能基线。 */
function inspectWorkCore(repo, work, options) {
  if (isGameProject(work)) {
    const result = inspectGameProject(repo, work);
    if (work.globalState === 'BLOCKED') result.next = [recoveryInstruction(work)];
    return result;
  }
  if (work.workItemType === 'PROJECT') {
    // 产品工作项以审阅决定完结，不能套用工程实施包和单元执行门。
    const { staleStageIds, completedStageIds } = inspectProductProject(repo, work);
    const blocking = staleStageIds.map((id) => `阶段 ${id} 确认依据失效，请重置后重新送审`);
    if (work.globalState === 'BLOCKED') blocking.push(work.blockedRecord?.reason || '项目已阻断');
    const step = work.globalState === 'COMPLETE' ? '按已确认的技术方案进入基础工程' : {
      'commercial-initiation': '确认立项构想后完成 Grilling，再登记立项决定',
      'requirements-scope': '先确认本版盈利模式' + (work.stack === 'nodejs' ? '' : '、支持语言、回退语言和是否允许在设置中切换语言') + '，再逐项确认 PRD 和用户问题与产品价值',
      'global-baseline': '展示并确认以当前 PRD 为依据的技术方案',
    }[work.stageId];
    return { status: blocking.length ? 'BLOCKED' : 'PASS', blocking, completedStageIds,
      next: work.globalState === 'BLOCKED' ? [recoveryInstruction(work)] : blocking.length ? [] : [step], activeBatch: null };
  }
  return withWorld3DModelReuse(() => {
    if (options.historical && isWorld3D(work)) return withWorld3DFileSnapshots(repo, work, { historical: true, stages: ['V1'] }, () => inspectWorkCoreInContext(repo, work, options));
    return inspectWorkCoreInContext(repo, work, options);
  });
}

/** 在适用的来源版本中运行原有只读诊断，不更改最终工作项。 */
function inspectWorkCoreInContext(repo, work, { strict, checkFunctionBaseline, historical = false, onExecution }) {
  const returning = work.globalState === 'RETURN';
  const blocked = returning ? work.returnRecord : work.globalState === 'BLOCKED' ? work.blockedRecord : null;
  const blocking = blocked ? [blocked.reason] : [];
  const next = blocked ? [recoveryInstruction(work)] : [];
  const visualStep = visualHandoff(work, repo);
  if (returning) {
    try { assertGates(work, transitionGates(blocked.returnState)); }
    catch (error) { blocking.push(error.message); }
  }
  let activeBatch = null;
  try {
    assertTransitionInputs(repo, work, work.globalState, inspectFunctionSource);
    // 诊断与真正的推进都必须读回已送审的决定，不能在退回后继续指引实施。
    if (['PROPOSAL', 'REVIEW'].includes(work.globalState)) {
      if (work.stageId === 'scene-production' && (work.gameProjectRef || work.productProjectRef)) assertProjectReady(repo, work, verifyFoundation);
      if (visualStep) {
        if (currentModuleStage(work) === 'V1') assertStageReviews(repo, work, 'V1');
      }
      else assertPlanningReviews(repo, work);
    }
    if (checkFunctionBaseline) assertFunctionBaseline(repo, work, { historical });
    if (work.visual?.stage === 'V2' && work.visual.targetProgressRef && !blocked) {
      // 只读诊断也要报告被替换的上游文件，重新签发步骤的入口仍可独立修复。
      const steps = readTargetSteps(repo, work);
      const context = targetContext(repo, work, modulePlan(repo, work, { historical }), steps, { historical });
      if (steps.freeze) requireEqual(readTargetJson(repo, steps.freeze.result.productionGroupsRef, '冻结生产分组'),
        frozenTargetGroups(context), 'V2.5 正式分组');
    }
    if (work.globalState !== 'RETURN' && (work.moduleStage || (work.visual && work.visual.stage !== 'V1') || work.workItemType === 'FOUNDATION')) moduleStage(repo, work, { historical });
    if (needsFoundationData(work)) {
      // 只读诊断和实际迁移采用同一基线，缺少设计或冻结后篡改都会明确阻断。
      if (work.globalState === 'REVIEW') readFoundationData(repo, work, { requireApproved: true });
      if (work.globalState === 'IMPLEMENTING') assertFrozenFoundationData(repo, work);
    }
  } catch (error) {
    blocking.push(error.message);
    if (error.code === 'GRAYBOX_REWORK') {
      return { status: 'BLOCKED', blocking, next: ['返回 V1，执行 graybox-checklist 核对原范围，保留有效实现，补齐缺口并重新实测送审。'], activeBatch: null };
    }
    // 上游尚未确认时保留当前进度，避免在生产依据可比较前建议重置或重绑。
    if (error.code === 'UPSTREAM_PENDING') {
      return { status: 'BLOCKED', blocking, next: ['先完成项目审阅，再核对原生产依据。依据未变可从当前进度继续。'], activeBatch: null };
    }
    if (error.code === 'UPSTREAM_CHANGED') {
      return { status: 'BLOCKED', blocking, next: [rebindInstruction(work)], activeBatch: null };
    }
  }
  try {
    // 复核可撤回上游结论。先核对已进入阶段的前置门，再提示当前工作。设计交接只需要 F0、F1。
    const entered = visualStep && work.globalState === 'REVIEW' ? 'PROPOSAL' : work.globalState;
    assertGates(work, transitionGates(entered));
    if (work.globalState === 'INTAKE' && work.gateStatus.F0 !== 'PASS') next.push('完成范围与操作边界调查并提交 F0 事实');
    else if (work.globalState === 'BASELINE' && work.gateStatus.F1 !== 'PASS') next.push('完成项目基线与验收边界并通过 F1');
    else if (!visualStep && work.globalState === 'PROPOSAL' && work.gateStatus.F2 !== 'PASS') next.push('明确工作范围及技术实施方案并通过 F2');
  } catch (error) {
    blocking.push(error.message);
    next.push('先用 reassess --spec 补齐本次范围、验收与实施方案的质量门');
  }
  if (!blocking.length && !visualStep && !isDesignProposal(work) && ['REVIEW', 'IMPLEMENTING', 'VALIDATING'].includes(work.globalState) && !work.implementationPackageRef) {
    next.push('冻结与当前工作项绑定的 Implementation Package');
  }
  if (!isDesignProposal(work) && work.globalState === 'REVIEW' && work.implementationPackageRef) {
    try {
      const pack = loadPackage(repo, work);
      if (work.workItemType === 'FOUNDATION') assertFoundationDesignPack(repo, work, pack);
      if (work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final') validateIntegrationScope(repo, work, { inspectSource: inspectFunctionSource });
    }
    catch (error) { blocking.push(error.message); }
  }
  const executionStates = ['IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING', 'COMPLETE'];
  const recoveringImplementation = work.globalState === 'BLOCKED' && work.blockedRecord?.returnState === 'IMPLEMENTING';
  if (!isDesignProposal(work) && (executionStates.includes(work.globalState) || recoveringImplementation)) {
    try {
      const execution = inspectExecution(repo, work, { requireComplete: work.globalState !== 'IMPLEMENTING' && !recoveringImplementation, historical });
      if (work.workItemType === 'FOUNDATION') assertFoundationDesignPack(repo, work, execution.pack);
      activeBatch = execution.activeBatch;
      onExecution?.(execution);
      if (strict && work.globalState === 'IMPLEMENTING' && activeBatch.length) {
        blocking.push(`执行批次尚未全部完成：${activeBatch.join(', ')}`);
      }
    } catch (error) { blocking.push(error.message); }
  }
  if (['VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING', 'COMPLETE'].includes(work.globalState)) {
    try {
      if (work.globalState === 'COMPLETE') assertFinalCompletion(repo, work, { historical });
      else if (currentModuleStage(work) === 'V4' && work.globalState === 'VALIDATING') assertExperienceReady(repo, work, { historical });
      else assertReadyToPass(repo, work, { historical });
    } catch (error) { blocking.push(error.message); }
  }
  if (['PASSED', 'INTEGRATING', 'COMPLETE'].includes(work.globalState)) {
    try { validateFinalIntegration(repo, work, inspectFunctionSource); }
    catch (error) { blocking.push(error.message); }
  }
  if (strict) {
    const requiredByState = { INTAKE: ['F0'], BASELINE: ['F1'], PROPOSAL: ['F2'] };
    if (!visualStep) for (const gate of requiredByState[work.globalState] ?? []) if (work.gateStatus[gate] !== 'PASS') blocking.push(`${gate} 尚未 PASS`);
    if (!visualStep && !isDesignProposal(work) && work.globalState === 'REVIEW' && !work.implementationPackageRef) blocking.push('尚未冻结 Implementation Package');
    if (work.globalState === 'RELEASE_APPROVAL_REQUIRED') {
      if (!hasPreciseApproval(work)) blocking.push('当前发布动作尚未获得精确用户批准');
      else if (work.gateStatus.F4 !== 'PASS') blocking.push('F4 尚未 PASS，不能进入 RELEASING');
    }
    if (work.globalState === 'RELEASING') {
      // check 在发布边界要求真实完成记录，但不会执行发布动作。
      try { assertFinalCompletion(repo, work); } catch (error) { blocking.push(error.message); }
    }
  }
  // 发布批准和平台回执各有独立依据，通用迁移表不能表示仍须核实哪些材料。
  if (!blocking.length && work.globalState === 'RELEASE_APPROVAL_REQUIRED') {
    next.push(hasPreciseApproval(work) && work.gateStatus.F4 === 'PASS'
      ? '复核当前批准和工程依据后执行 transition --to RELEASING'
      : '先取得当前动作和目标的精确用户批准，核对 F4 后再进入发布');
  }
  if (!blocking.length && work.globalState === 'RELEASING') {
    next.push('核对原动作及其平台回执，登记 release-result，经 check 复核后再执行 transition --to COMPLETE，不得重复发布。');
  }
  if (!blocking.length && !next.length) {
    // 基础工程按专用交接步骤关闭，避免把通用集成分支列为下一步。
    const handoff = visualStep ?? foundationNext(work);
    if (handoff) next.push(handoff);
    else next.push(...nextTransitions(work, activeBatch).map((state) => `可按门禁显式迁移到 ${state}`));
  }
  if (!blocking.length && !visualStep && work.globalState === 'REVIEW' && work.implementationPackageRef) next.push('显式迁移到 IMPLEMENTING 并生成新证据目录');
  return { status: blocking.length ? 'BLOCKED' : 'PASS', blocking: [...new Set(blocking)], next: [...new Set(next)], activeBatch };
}

/** 按结果中的 unitId 提交当前批次成员，整批通过后才开放下一批。 */
export async function completeUnit(args) {
  return withWorkLock(args.repo, args.workItem, () => withFoundationSubmission(args.repo, args.workItem, { resultPath: args.resultPath },
    () => completeUnitLocked(args)));
}

/** 在工作项锁内提交并回滚失败的双文件状态写入。 */
async function completeUnitLocked({ repo, workItem, resultPath }) {
  const work = loadWork(repo, workItem);
  if (work.globalState !== 'IMPLEMENTING') throw new WorkflowError('unit-check 只允许用于 IMPLEMENTING 状态');
  assertProjectReady(repo, work, verifyFoundation);
  assertNoOpenGrilling(repo, work);
  validateGlobalBaseline(repo, work);
  if (work.workItemType === 'FOUNDATION') moduleStage(repo, work);
  const pack = loadPackage(repo, work);
  const statePath = `${work.evidenceRoot}/execution-state.json`;
  const state = readJson(repo, statePath, 'Execution State');
  const activeBatch = validateExecutionState(repo, work, pack, state);
  if (!activeBatch.length) throw new WorkflowError('所有执行单元都已经通过');
  // 只有一个活动单元时使用控制器生成的路径，避免调用者重复抄写。
  if (resultPath === undefined && activeBatch.length === 1) resultPath = pack.executionUnits.find(entry => entry.unitId === activeBatch[0]).resultPath;
  const normalizedResultPath = repoPath(repo, resultPath, 'Execution Unit Result 路径').relative;
  const result = readJson(repo, normalizedResultPath, 'Execution Unit Result');
  const resultUnitId = result && typeof result === 'object' && !Array.isArray(result) ? result.unitId : null;
  const unit = pack.executionUnits.find((entry) => entry.unitId === resultUnitId);
  if (!unit) throw new WorkflowError(`Execution Unit Result.unitId 不在冻结计划中：${resultUnitId}`);
  if (!activeBatch.includes(unit.unitId)) throw new WorkflowError(`执行单元不属于当前批次：${unit.unitId}`);
  if (state.units.find((entry) => entry.unitId === unit.unitId)?.status === 'PASS') throw new WorkflowError(`执行单元已通过：${unit.unitId}`);
  if (normalizedResultPath !== unit.resultPath) throw new WorkflowError(`仅接受该计划单元预设结果路径：${unit.resultPath}`);
  // 直接提交的结果和 record 生成的结果共用差异检查，只有单元核验通过后才落盘。
  const changes = engineeringChanges(repo, work, pack, state);
  if (result.inputDigest && changeDigest(changes) !== result.inputDigest) {
    throw new WorkflowError('采集后工程内容已变化，请复验本轮任务', 'VERIFICATION_STALE');
  }
  const reserved = new Set([workItem, ...collectReservedWorkPaths(work, repo), ...pack.executionUnits.map(item => item.resultPath),
    ...(result.reportPath ? [repoPath(repo, result.reportPath, '执行报告').relative] : [])]
    .map(path => process.platform === 'win32' ? path.toLowerCase() : path));
  const enriched = { ...result, ...collectDelivery(repo, work, pack, state, unit, result, reserved, changes) };
  validateUnitResult(repo, work, pack, unit, enriched);
  const previousState = JSON.parse(JSON.stringify(state));
  const stateIndex = state.units.findIndex((entry) => entry.unitId === unit.unitId);
  const sampleSnapshot = freezeSampleResult(repo, work, unit, enriched);
  state.units[stateIndex] = { ...state.units[stateIndex], status: 'PASS',
    delivery: deliveryFields(enriched), ...(sampleSnapshot ? { sampleSnapshot } : {}) };
  state.activeBatch = expectedActiveBatch(state.executionPlan.batches, state.units);
  if (!state.activeBatch.length) state.verifiedChanges = changes;
  if (JSON.stringify(state.activeBatch) !== JSON.stringify(activeBatch)) freezeDeletionBaseline(repo, pack, state);
  work.revision += 1;
  const updated = !isDeepStrictEqual(enriched, result);
  if (updated) await atomicWriteJson(repo, normalizedResultPath, enriched);
  try {
    await atomicWriteJson(repo, statePath, state);
    // 返工会轮换实施包，保留已完成接管的来源和原始结果，避免下一轮误判为基础工程文件丢失。
    if (unit.foundationChanges?.length) {
      const path = work.evidenceRoot + '/foundation-change-' + work.revision + '.json';
      const files = [work.implementationPackageRef.path, unit.resultPath, ...result.commandOutputs.map(output => output.outputFile)];
      await atomicWriteJson(repo, path, { work, unitId: unit.unitId, files: files.map(file => fileReference(repo, file)) });
      (work.transitionHistory ??= []).push({ from: work.globalState, to: work.globalState, revision: work.revision,
        foundationChangeRef: fileReference(repo, path) });
    }
    await atomicWriteJson(repo, workItem, work);
  } catch (error) {
    try {
      await atomicWriteJson(repo, statePath, previousState);
      if (updated) await atomicWriteJson(repo, normalizedResultPath, result);
    } catch (rollbackError) {
      throw new WorkflowError(`Work Item 写入失败且 Execution State 回滚失败：${error.message}; ${rollbackError.message}`, 'WRITE_FAILED');
    }
    throw error;
  }
  return response({ repo, status: 'PASS', work, changed: true, metadata: { completedUnit: unit.unitId, sequence: unit.sequence, activeBatch: state.activeBatch } });
}

/** 按显式门禁迁移全局状态，自动推导 RETURN 恢复入口。 */
export async function transitionWork(args) {
  return withWorkLock(args.repo, args.workItem, () => transitionWorkLocked(args));
}

/** 仅重试最近实际通过的交付。复验和提交在同一工作项锁内完成，不制造新阶段或重复用户决定。 */
export async function retryStageCommit({ repo, workItem }) {
  return withWorkLock(repo, workItem, () => {
    const work = loadWork(repo, workItem);
    if (!['PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING', 'COMPLETE'].includes(work.globalState)
      || work.workItemType === 'PROJECT' || isDesignProposal(work)
      || (currentModuleStage(work) && currentModuleStage(work) !== 'V4')) {
      throw new WorkflowError('仅允许为当前已通过的工程交付重试 Git 提交');
    }
    const { pack } = inspectExecution(repo, work, { requireComplete: true });
    assertReadyToPass(repo, work);
    const gitCommit = commitVerifiedStage(repo, workItem, work, pack);
    const failed = gitCommit.status === 'failed';
    return response({ repo, work, status: failed ? 'BLOCKED' : 'PASS', changed: gitCommit.status === 'committed',
      blocking: failed ? [gitCommit.reason] : [], metadata: { gitCommit } });
  });
}

/** 仅推进已有执行结果的工程验证。人工视觉、显式操作和发布仍由原入口处理。 */
export function canVerifyEngineering(work) {
  return work.globalState === 'VALIDATING' && !currentModuleStage(work) && !work.visual && !work.action
    && (['FOUNDATION', 'INTEGRATION'].includes(work.workItemType)
      || (work.workItemType === 'MODULE' && work.workflowMode === 'light'));
}

/** 在工作项锁内执行一次状态迁移，恢复锁保护下的证据状态。 */
async function transitionWorkLocked({ repo, workItem, to, args, automaticVerification = false }) {
  const work = loadWork(repo, workItem);
  // run 读取后用户仍可重置。锁内复查资格与工作项版本，不能把原请求用于另一轮验收。
  if (automaticVerification && (to !== 'PASSED' || !canVerifyEngineering(work) || args.revision !== work.revision)) {
    throw new WorkflowError('工程验证范围已变化，请重新读取工作项');
  }
  const proposalCompletion = isDesignProposal(work) && work.visual.stage === 'V2' && ['PROPOSAL', 'REVIEW'].includes(work.globalState) && to === 'COMPLETE';
  // V1 发现共享契约变化时，可定向重开已完成的基础工程，同时保留视觉决定。
  const reopenGlobalData = work.globalState === 'COMPLETE' && to === 'RETURN' && needsFoundationData(work)
    && ['global-data', 'stage:global-data'].includes(args['affected-scope']);
  if (!proposalCompletion && !reopenGlobalData && !TRANSITIONS[work.globalState]?.includes(to)) {
    throw new WorkflowError(`拒绝不合法状态迁移：${work.globalState} -> ${to}`, 'INVALID_TRANSITION');
  }
  const from = work.globalState;
  const recoveryState = from === 'BLOCKED' ? work.blockedRecord?.returnState : null;
  assertWorkflowPolicy(work);
  assertReleaseTransition(work, { from, to, recoveryState });
  // RETURN/BLOCKED 是恢复控制记录，应允许登记上游失效或未决问题。
  if (to === 'RETURN') return enterReturn({ repo, workItem, work, from, args });
  if (to === 'BLOCKED') return enterBlocked({ repo, workItem, work, from, args });
  if (args?.decision) {
    if (to !== 'PASSED' || currentModuleStage(work) !== 'V4') throw new WorkflowError('定稿决定仅在 V4 进入 PASSED 时有效');
    work.moduleAcceptanceRef = fileReference(repo, args.decision);
  }
  assertApplicableTransition(work, to);
  if (from === 'RETURN' || from === 'BLOCKED') resolveReturn(work, from, to, args);
  assertTransitionInputs(repo, work, to, inspectFunctionSource);
  assertFunctionBaseline(repo, work);
  if (work.moduleStage || work.workItemType === 'FOUNDATION' || (work.visual && work.visual.stage !== 'V1')) moduleStage(repo, work);
  // 暂停前可能仍在补门（如轻量任务直接从 REVIEW 起步）。原路恢复不提升状态，后续推进仍校验全部前置门。
  if (from !== 'BLOCKED') assertGates(work, transitionGates(to));
  // 轻量模块没有 V1 冻结步骤，提案也没有正式实现。推进前须拦截改稿、失效或新增的待选项。
  if (proposalCompletion || (isLightModule(work) && ['IMPLEMENTING', 'VALIDATING', 'PASSED', 'COMPLETE'].includes(to))) {
    assertBoundAnalysis(repo, work);
  }
  if (needsFoundationData(work)) {
    // 工作项锁与全局实体提交锁共用。开始实施后，以冻结的字节身份持续检查。
    if (to === 'IMPLEMENTING' && !work.globalDataRef) work.globalDataRef = readFoundationData(repo, work, { requireApproved: true }).ref;
    else if (['IMPLEMENTING', 'VALIDATING', 'PASSED', 'COMPLETE'].includes(to)) assertFrozenFoundationData(repo, work);
  }
  let engineeringInputs;
  let gitBasis, acceptedPack;
  if (to === 'VALIDATING') {
    const { pack } = inspectExecution(repo, work, { requireComplete: true });
    if (work.gateStatus.F3 !== 'PASS') throw new WorkflowError('进入 VALIDATING 前须由执行者提交 F3=PASS');
    validateEvidence(repo, work, { requireEngineering: true, requireVisual: false });
    if (!pack.executionUnits.length) throw new WorkflowError('实施包没有可验证的执行单元');
    // 放行时复核已执行单元、证据类别和文件归属，同路径的业务文件可以持续更新。
    if (canVerifyEngineering({ ...work, globalState: to })) engineeringInputs = engineeringSources(repo, work, pack);
    if (from === 'IMPLEMENTING') gitBasis = gitDeliveryBasis(repo, workItem, work, pack);
  }
  if (to === 'PASSED') {
    // 进入通过态前重验执行快照，不能在 VALIDATING 后替换最终集成范围。
    const { pack } = inspectExecution(repo, work, { requireComplete: true });
    if (work.visual?.stage === 'V4') assertFunctionHostResults(repo, work);
    if (work.workItemType === 'FOUNDATION') assertFoundationDesignPack(repo, work, pack);
    if (!args?.decision && currentModuleStage(work) === 'V4') await prepareIncrementVerification(repo, work, fileReference);
    assertReadyToPass(repo, work);
    validateFinalIntegration(repo, work, inspectFunctionSource);
    // 仅真实工程通过触发。恢复暂停、V3 中间验证和归档不能代替定稿。
    if (from === 'VALIDATING' && (!currentModuleStage(work) || currentModuleStage(work) === 'V4')) acceptedPack = pack;
    if (automaticVerification) {
      const entry = work.transitionHistory?.at(-1);
      engineeringInputs = engineeringSources(repo, work, pack);
      if (entry?.to !== 'VALIDATING' || !isDeepStrictEqual(entry.engineeringInputs, engineeringInputs)) {
        throw new WorkflowError('工程验证输入已变化或缺少快照，请重新核对交付文件和命令证据');
      }
    }
    // 仅在原阶段全部验证通过时保留可变业务源；审批及原始日志仍按原文件核验。
    if (!currentModuleStage(work)) await captureWorld3DFileSnapshots(repo, work);
  }
  // 普通准备不执行受保护动作；发布与关闭前仍须核对精确批准与 F4。
  if (requiresProtectedActionApproval(work, to)) assertGates(work, ['F4']);
  if (to === 'RELEASING') {
    const resuming = from === 'BLOCKED' && recoveryState === 'RELEASING';
    if (work.workItemType !== 'RELEASE' || (!resuming && from !== 'RELEASE_APPROVAL_REQUIRED') || !work.action?.effects?.includes('publish')) {
      throw new WorkflowError('RELEASING 只允许 RELEASE 工作项在批准发布阶段记录 publish 动作');
    }
    assertGates(work, ['F4']);
    assertReleaseExecutionReady(repo, work);
  }
  if (to === 'COMPLETE') {
    if (work.workItemType === 'RELEASE') {
      // 两类发布交付由同一策略校验；实际发布仍必须经过批准态与真实发布结果。
      assertReleaseTransition(work, { from, to, recoveryState });
    } else if (!proposalCompletion && from !== 'PASSED' && from !== 'INTEGRATING') {
      throw new WorkflowError('仅 PASSED/INTEGRATING 能进入 COMPLETE');
    }
  }
  if (to === 'INTEGRATING' || to === 'RELEASE_APPROVAL_REQUIRED') {
    const resumedExactState = from === 'BLOCKED' && recoveryState === to;
    const integratedRelease = from === 'INTEGRATING' && to === 'RELEASE_APPROVAL_REQUIRED';
    if (!resumedExactState && !integratedRelease && from !== 'PASSED') throw new WorkflowError('完成当前工作项验证之前不可集成或发布');
    if (resumedExactState || to === 'RELEASE_APPROVAL_REQUIRED') assertReadyToPass(repo, work);
  }
  if (to === 'COMPLETE') {
    // 完成前重验当前执行闭环，避免通过后证据丢失仍写入 COMPLETE。
    if (!proposalCompletion) {
      const { pack } = inspectExecution(repo, work, { requireComplete: true });
      if (work.workItemType === 'FOUNDATION') assertFoundationDesignPack(repo, work, pack);
    }
    assertFinalCompletion(repo, work);
    validateFinalIntegration(repo, work, inspectFunctionSource);

  }
  let createdExecutionStatePath = null;
  if (to === 'IMPLEMENTING') {
    assertPlanningReviews(repo, work);
    if (from === 'BLOCKED') await resumeImplementation(repo, work);
    else createdExecutionStatePath = await startImplementation(repo, work);
  }
  // 仅原路解除暂停时延续项目的审阅轮次，真正的阶段重置仍分配新轮次。
  const resumedReview = from === 'BLOCKED' && work.workItemType === 'PROJECT'
    ? { reviewRevision: projectReviewRevision(work) } : {};
  work.globalState = to;
  work.revision += 1;
  work.transitionHistory ??= [];
  work.transitionHistory.push({ from, to, reason: args.reason ?? args['return-resolution'] ?? null, revision: work.revision, ...resumedReview,
    ...gitBasis,
    ...(engineeringInputs && { engineeringInputs }),
    ...(automaticVerification && { operation: 'verify-engineering', verificationSource: 'automatic',
      evidence: fileReference(repo, work.evidenceRef.path) }) });
  if (to === 'PASSED' && currentModuleStage(work) === 'V4') acceptChanges(work);
  try {
    validateWork(work, { repo });
    await atomicWriteJson(repo, workItem, work);
  } catch (error) {
    if (createdExecutionStatePath) {
      try { unlinkSync(repoPath(repo, createdExecutionStatePath, '新建 Execution State').absolute); }
      catch (rollbackError) {
        throw new WorkflowError(`Work Item 写入失败且新建 Execution State 清理失败：${error.message}; ${rollbackError.message}`, 'WRITE_FAILED');
      }
    }
    throw error;
  }
  const metadata = to === 'COMPLETE' || from === 'RETURN' || to === 'PASSED'
    ? progressCleanup(repo, workItem, work, to === 'COMPLETE' ? work.visual?.stage ?? work.stageId : undefined) : {};
  if (to === 'PASSED' && work.moduleChanges?.length) await syncDocuments(repo, workItem, metadata);
  if (acceptedPack) metadata.gitCommit = commitVerifiedStage(repo, workItem, work, acceptedPack);
  const handoff = recoveryState === 'RELEASING' ? '核对原动作的平台回执，按实际结果登记 release-result，不得重复发布。' : foundationNext(work);
  const next = handoff ? [handoff] : [];
  if (metadata.gitCommit?.status === 'failed') next.unshift('工程已通过，Git 提交失败。' + metadata.gitCommit.reason
    + '。解决原因后用 git-commit --work-item ' + workItem + ' 重试，不重复确认阶段。');
  return response({ repo, status: 'PASS', work, changed: true, metadata, next });
}

/** 暂停当前状态并记录恢复入口，未解决阻断之前不再执行生产门禁。 */
async function enterBlocked({ repo, workItem, work, from, args }) {
  if (from === 'RETURN' || work.returnRecord?.resolvedAt === null) throw new WorkflowError('不能用 BLOCKED 绕过尚未解决的 RETURN');
  requireText(args.reason, '--reason');
  work.blockedRecord = { reason: args.reason, returnState: from, resolvedAt: null };
  if (from === 'RELEASING') work.blockedRecord.releaseIdentity = releaseIdentity(work);
  work.globalState = 'BLOCKED';
  work.revision += 1;
  validateWork(work, { repo });
  await atomicWriteJson(repo, workItem, work);
  return response({ repo, status: 'PASS', work, changed: true, metadata: { blockedFrom: from } });
}

/** 启动前关闭范围门并初始化新证据根内的执行状态。 */
async function startImplementation(repo, work) {
  assertGates(work, ['F0', 'F1', 'F2']);
  // 正式跨对象回归先冻结预期范围，结果不能通过遗漏对象缩小验收。
  const pack = loadPackage(repo, work);
  if (work.workItemType === 'FOUNDATION') assertFoundationDesignPack(repo, work, pack);
  if (work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final') validateIntegrationScope(repo, work, { inspectSource: inspectFunctionSource });
  const executionPlan = createExecutionPlanSnapshot(pack, { repo });
  const statePath = `${work.evidenceRoot}/execution-state.json`;
  if (existsSync(repoPath(repo, statePath).absolute)) throw new WorkflowError('拒绝复用 evidenceRoot：执行状态已经存在');
  const executionState = {
    schemaVersion: VERSION,
    workItemId: work.workItemId,
    stack: work.stack,
    implementationPackageRef: work.implementationPackageRef.path,
    ...(work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final' ? { integrationScopeRef: structuredClone(work.integrationScopeRef) } : {}),
    executionPlan,
    engineeringInventory: engineeringInventory(repo, work, pack),
    gitStart: captureGitStart(repo),
    units: pack.executionUnits.map(({ unitId, sequence }) => ({ unitId, sequence, status: 'PENDING' })),
    activeBatch: executionPlan.batches[0]?.unitIds ?? [],
  };
  freezeDeletionBaseline(repo, pack, executionState);
  await atomicWriteJson(repo, statePath, executionState);
  return statePath;
}

/** 恢复 BLOCKED 的 IMPLEMENTING 时重验既有批次，不重建或清空执行进度。 */
async function resumeImplementation(repo, work) {
  assertGates(work, ['F0', 'F1', 'F2']);
  inspectExecution(repo, work);
}

/** 只有显式声明解决说明且目标等于推导入口，才关闭 RETURN。 */
function resolveReturn(work, from, to, args) {
  const record = from === 'RETURN' ? work.returnRecord : work.blockedRecord;
  const expected = record?.returnState;
  if (!expected) throw new WorkflowError('BLOCKED/RETURN 缺少完整的恢复来源记录');
  if (to !== expected) throw new WorkflowError(`恢复入口由 affected-scope 推导为 ${expected}，拒绝迁移至 ${to}`);
  requireText(args['return-resolution'], '--return-resolution');
  if (from === 'RETURN' && to === 'IMPLEMENTING' && work.evidenceRoot === record.evidenceRoot) throw new WorkflowError('RETURN 恢复到实现阶段前必须绑定全新 evidenceRoot');
  record.resolvedAt = new Date().toISOString();
  record.resolution = args['return-resolution'];
  if (from === 'BLOCKED') work.blockedRecord = null;
}

/** 来源必须先符合工作项合同，再执行完整状态及工程证据检查。 */
export function inspectFunctionSource(repo, source, { historical = false } = {}) {
  validateWork(source, { repo });
  return inspectWorkCore(repo, source, { strict: true, checkFunctionBaseline: true, historical });
}

/** 冻结工程记录的内容身份，避免后续只凭路径存在复用过期证据。 */
function fileReference(repo, path) {
  const relative = requireFile(repo, path, '功能基线文件');
  return { path: relative };
}

/** 自动复验核对从提交到放行期间的工程文件和证据清单，沿用已有的执行单元校验结果。 */
function engineeringSources(repo, work, pack) {
  const inputs = [fileReference(repo, work.evidenceRef.path), ...collectFunctionFiles(repo, work, pack)];
  return inputs;
}

/** 收集本工作项的真实计划、执行结果、输出及证据文件，供 V1 和工程复验共用。 */
function collectFunctionFiles(repo, work, pack = inspectExecution(repo, work, { requireComplete: true }).pack) {
  const engineering = engineeringEvidence(repo, work);
  const paths = [work.implementationPackageRef.path, `${work.evidenceRoot}/execution-state.json`];
  for (const unit of pack.executionUnits) {
    paths.push(unit.resultPath);
    const result = readJson(repo, unit.resultPath, '功能执行结果');
    for (const output of result.commandOutputs ?? []) paths.push(output.outputFile);
    // 已验证交付文件变化时需重新验证行为，但不据此自动撤销视觉确认。
    for (const path of result.files ?? []) paths.push(path);
  }
  for (const item of engineering.items) if (item.status === 'PASS') paths.push(item.path);
  return [...new Set(paths)].map((path) => fileReference(repo, path));
}

/** 显示层执行结果必须明确记录实际验证的宿主与层类型。 */
function assertFunctionHostResults(repo, work, { historical = false } = {}) {
  if (work.workItemType !== 'DISPLAY_LAYER') return;
  const { pack } = inspectExecution(repo, work, { requireComplete: true, historical });
  for (const unit of pack.executionUnits) {
    const result = readJson(repo, unit.resultPath, '显示层功能执行结果');
    if (result.hostId !== work.visual.hostId || result.layerType !== work.visual.layerType) throw new WorkflowError('显示层功能执行结果未绑定当前宿主及类型');
  }
}

/** V2 起复核 V1 方案，仅历史来源可允许业务交付增量变化。 */
export function assertFunctionBaseline(repo, work, { historical = false } = {}) {
  return withWorld3DFileSnapshots(repo, work, { historical }, () => assertFunctionBaselineInContext(repo, work, { historical }));
}

/** 核对 V1 方案、生产组和本轮运行记录，禁止跳过规划审批。 */
function assertFunctionBaselineInContext(repo, work, { historical = false } = {}) {
  assertProductionIntegrity(repo, work);
  if (!work.visual || isDesignProposal(work) || work.visual.stage === 'V1') return;
  const ref = work.visual.functionBaselineRef;
  if (!ref?.path) throw new WorkflowError('缺少有效功能基线');
  requireFile(repo, ref.path, '功能基线');
  const snapshot = readJson(repo, ref.path, '功能基线');
  assertFunctionDesignRoute(work, snapshot);
  if (snapshot.schemaVersion !== VERSION || snapshot.workItemId !== work.workItemId || snapshot.projectId !== work.projectId || snapshot.stack !== work.stack || snapshot.objectId !== work.visual.objectId) throw new WorkflowError('功能基线工作项、项目或对象身份错绑');
  if (snapshot.mode === 'module-plan') {
    // V3/V4 的生产组已回放原票。升级后停留在 V2 的项目也必须重验，不能仅凭旧冻结文件显示通过。
    if (work.visual.stage === 'V2') assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
    if (['V3', 'V4'].includes(work.visual.stage)) readProduction(repo, work, { historical });
    assertFrozenModulePlan(repo, work, snapshot, { historical });
    assertModuleRuntime(repo, work, { historical });
    if (work.visual.stage === 'V4' && (work.visual.functionDependencies ?? []).length) validateFeatureDependencies(repo, work, historical ? (root, source) => inspectFunctionSource(root, source, { historical: true }) : inspectFunctionSource);
    return;
  }
  throw new WorkflowError('当前模块需要已确认的 V1 模块方案，请返回 V1');
}

/** 相邻推进一个视觉阶段，并在阶段变化时作废旧包与执行证据。 */
export async function advanceVisual(args) {
  return withWorkLock(args.repo, args.workItem, () => advanceVisualLocked(args));
}

/** 当前阶段全部前置条件通过后才写入下一个阶段，V4 复用 V3 同一证据目录。 */
async function advanceVisualLocked({ repo, workItem, to, decision, groups }) {
  const work = loadWork(repo, workItem);
  const from = currentModuleStage(work);
  if (!from) throw new WorkflowError('当前工作项没有模块阶段');
  requireOneOf(to, VISUAL_STAGES, '--to');
  if (VISUAL_STAGES[VISUAL_STAGES.indexOf(from) + 1] !== to) throw new WorkflowError('模块阶段必须相邻推进 ' + from + ' -> ' + to);
  if (isDesignProposal(work) && from === 'V2') throw new WorkflowError('设计提案在 V2 交付，不能进入正式实现');
  assertProjectReady(repo, work, verifyFoundation);
  if (to === 'V4' ? work.globalState !== 'VALIDATING' : !['PROPOSAL', 'REVIEW'].includes(work.globalState)) {
    throw new WorkflowError('当前状态不能推进模块阶段 ' + work.globalState);
  }
  if ((decision && to !== 'V2') || (groups && to !== 'V3')) throw new WorkflowError('决定仅用于 V1，分组仅在 V2 冻结');
  // 优先核对审批所绑定的原始方案，避免用另一工作项的方案驱动装配检查。
  assertProductionIntegrity(repo, work);
  if (from === 'V2') assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
  assertTransitionInputs(repo, work, work.globalState, inspectFunctionSource);
  assertNoOpenGrilling(repo, work);
  assertGates(work, transitionGates('PROPOSAL'));
  moduleStage(repo, work, { enteringV2: to === 'V2', confirmingV2: to === 'V3' });
  const previousState = work.globalState;
  let batches;
  let incrementSourceRef;
  if (to === 'V2' && isDesignProposal(work)) assertBoundAnalysis(repo, work);
  if (to === 'V2' && !isDesignProposal(work)) {
    // 人工决定和自动冻结共用 V0 入口，不能借增量路径绕过两级分析。
    assertRequirementExploration(repo, work);
    assertStageReviews(repo, work, 'V1');
    if (decision) work.modulePlanDecisionRef = fileReference(repo, decision);
    if (!work.modulePlanDecisionRef && needsGraybox(repo, work)) {
      throw new WorkflowError('进入 V2 前须在本批 module-plan 卡确认灰盒试玩体验或明确同意跳过灰盒');
    }
    if (!decision && !work.modulePlanDecisionRef) incrementSourceRef = incrementSource(repo, work);
    if (incrementSourceRef) {
      // 与人工首版共用原方案合同和运行门禁，不签发虚拟审批决定。
      work.moduleIncrementRef = work.visual?.modulePlanRef ?? work.modulePlanRef;
      if (!work.moduleIncrementRef) throw new WorkflowError('须先登记本轮模块增量方案');
    } else assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
    if (work.visual) {
      freezeGameGrilling(repo, work);
      work.visual.functionBaselineRef = await freezeModulePlan(repo, work, fileReference);
    } else modulePlan(repo, work);
  } else if (to === 'V3') {
    if (groups) work.productionGroupsRef = fileReference(repo, groups);
    if (work.moduleStage) await bindLevelTemplates(repo, work);
    ({ batches } = readProduction(repo, work, { producing: true }));
  } else if (to === 'V4') {
    assertFunctionBaseline(repo, work);
    inspectExecution(repo, work, { requireComplete: true });
    assertFunctionHostResults(repo, work);
    const experience = assertReadyToPass(repo, work);
    if (isWorld3D(work)) await captureWorld3DFileSnapshots(repo, work);
    await freezeModuleRuntime(repo, work, collectFunctionFiles(repo, work), fileReference, experience);
  }
  const archivePath = await archiveModuleVisual(repo, work, to, fileReference);
  if (work.visual) work.visual.stage = to;
  else work.moduleStage = to;
  if (to !== 'V4') {
    work.evidenceRoot = work.evidenceRoot + '-' + to + '-r' + (work.revision + 1);
    work.globalState = 'PROPOSAL';
    work.gateStatus.F2 = work.gateStatus.F3 = 'NOT_RUN';
  }
  work.revision += 1;
  const increment = to === 'V2' && work.moduleIncrementRef;
  (work.transitionHistory ??= []).push({ from: previousState + '/' + from, to: work.globalState + '/' + to, revision: work.revision,
    ...(!isDesignProposal(work) && { productionArchiveRef: { path: archivePath } }),
    ...(increment && { moduleIncrementRef: increment, incrementSourceRef }) });
  validateWork(work, { repo });
  await atomicWriteJson(repo, workItem, work);
  const metadata = { archivedStage: from, archivePath, ...(batches && { batches }), ...progressCleanup(repo, workItem, work, from) };
  if (increment) await syncDocuments(repo, workItem, metadata);
  return response({ repo, status: 'PASS', work, changed: true, metadata });
}

/** 预览和锁内登记使用同一份分组来源，避免返工过程中漏掉先前的使用方。 */
export function changeGroups(repo, work, records) {
  // 刚退到 V2 时新分组还未交接，仍能从原清单追查受影响的邻组和消费者。
  const previous = work.moduleRevision?.previousGroupsRef;
  const current = work.visual?.stage === 'V2' && work.visual.targetProgressRef
    ? readTargetSteps(repo, work).assets?.result.groupsRef : undefined;
  const data = work.productionGroupsRef ? readProduction(repo, work).data
    : previous || current ? readTargetJson(repo, previous ?? current, '修改前生产分组') : undefined;
  if (records && data) records.set((work.productionGroupsRef ?? previous ?? current).path, data);
  return data;
}

/** 所有工作项都能在实际修改前预览依赖。读取已有清单，既不写入锁也不推进阶段。 */
export function assessChange({ repo, workItem, spec }) {
  const work = loadWork(repo, workItem);
  // 开工后直接用内容差异复查，不必为了补查新增文件另写修改计划。
  if (spec === undefined) {
    const changePreview = previewEdits(repo, workItem, work, changeGroups, { detailed: true });
    return response({ repo, work, status: 'PASS', metadata: { changePreview }, next: [changePreview.next] });
  }
  const plan = readJson(repo, spec, '修改计划');
  if (needsFoundationData(work) && Object.hasOwn(plan, 'entityDraft')) {
    const draft = plan.entityDraft === null ? null : readJson(repo, plan.entityDraft, '实体修改草案');
    const impact = assessFoundationDataEdit(repo, workItem, work, draft);
    return response({ repo, work, status: 'PASS', metadata: { impact }, next: [
      impact.action === 'retain' ? '沿用原实体与审阅。' : '按字段与消费者在负责模块登记差异，保留无关视觉与全局绑定。',
    ] });
  }
  const records = Array.isArray(plan.paths) && plan.paths.length ? new Map() : undefined;
  const impact = buildChangeScope(repo, workItem, work, plan, changeGroups(repo, work, records), records);
  // 预览定位直接和间接引用，保持评估只读。同步动作由代理按实际字段含义和各文件的写入权限执行。
  if (records) impact.recordReferences = recordReferenceLocations(repo, plan.paths, records);
  impact.impactPlan = changeImpactPlan(repo, work, impact, plan);
  const next = ['写入前列全受影响的路径和字段，补查未登记的使用方。区分同步修改、仅复验和保留，按依赖更新相关文件后回查。'];
  if (impact.documentsOnly) {
    return response({ repo, work, status: 'PASS', metadata: { impact }, next: [impact.impactPlan.next] });
  }
  if (impact.repairCause) {
    const previous = repairHistory(repo, work).at(-1);
    if (previous?.cause === impact.repairCause) {
      next.push('连续返修同一环节。上轮原因是“' + previous.reason + '”。先对照原稿标注、布局、字库和共享素材核查上游，再决定是否仍从本环节重做。');
    }
    next.push('填写 assessment 并执行 revise-module，从 ' + impact.nextStep + ' 继续。'
      + (impact.repairCause === 'design' ? '新设计稿须重新确认。' : '仅修正已有偏差，保留原稿和批准，改变设计须按 design 另行评估。'));
    return response({ repo, work, status: 'PASS', metadata: { impact }, next });
  }
  if (impact.displayRequired) next.push('核对宿主和同级控件，逐项判断布局、尺寸、位置、输入、适配和可见内容与外观。新增或修改显示物体，先在所属模块 V2 出设计稿并确认。');
  if (impact.route) return response({ repo, work, status: 'PASS', metadata: { impact },
    next: [...next, changeInstruction(impact.route, needsGraybox(repo, work))] });
  const phase = currentModuleStage(work);
  if (work.stageId === 'scene-production' && phase && workflowMode(work) === 'standard' && !isDesignProposal(work)) {
    // V1–V3 正常推进时由持续模式提示相同边界，避免在同一响应重复输出。
    if (!persistentModulePhase(work)) next.push(moduleChangeBoundary);
    // 仅凭新增文件或共享路径无法判断业务语义。给出本模块的最早受影响环节，不推定需要重置项目。
    next.push('填入 changes 区分模块 V1 决定、V2 设计与 V3 实现。私有字段和约束内细化沿用方案，只重审改变的决定，保留必要验收。');
  }
  if (phase === 'V4' && work.globalState === 'VALIDATING') {
    // revise-module 只能修改已有组，新增内容或组不能强行借用旧组的局部返修入口。
    if (impact.directGroupIds.length) {
      next.push('仅修改现有组且业务方案不变时，在同一计划核对 scope、填入 assessment 后执行 revise-module，联动范围扩大先重算。');
    }
    next.push('已明确的业务增量直接续做。当前模块需更新 V1 或 V2 时，只在方案结构变化时填写 refreshPlan，视觉变化只确认受影响的稿件。');
  } else next.push('把评估结论写入当前任务约定或 systemCoverage.impact，再实施修改。');
  return response({ repo, work, status: 'PASS', metadata: { impact }, next });
}

/** 复核合并后的占用关系，允许原对象更新待审定义，禁止换对象抢占相同实体名。 */
function checkSharedNames(repo, work, rows, creating = false) {
  if (!rows.some(row => row.kind === 'shared-new')) return;
  const replaced = new Set(rows.map(row => row.object));
  const retained = (work.moduleChanges ?? []).filter(row => row.status === 'effective'
    || (row.status === 'pending' && !replaced.has(row.object)));
  const ids = [...retained, ...rows].filter(row => row.kind === 'shared-new').map(row => row.entityId);
  assertNewSharedIds(repo, work, ids, { creating });
}

/** 新机制以自身初始快照登记，不复制发起方的验收、执行范围和生产进度。 */
async function createExpansion(repo, workItem, source, preview, impact) {
  const { id, objective } = preview.route.newModule;
  const args = { id, objective, type: 'MODULE', stack: source.stack, 'project-id': source.projectId,
    'game-project': source.gameProjectRef?.path };
  const origin = { workItemPath: workItem, workItemId: source.workItemId, revision: source.revision };
  /** 在新工作项排他锁内核对实际绑定版本，避免评估期间项目换版后混入旧决定。 */
  async function prepare(work, path) {
    bindWorkSource(work, path);
    if (!sameSharedBaseline(repo, work, source)) throw new WorkflowError('新模块与来源项目基线不一致，请重新核对来源');
    checkSharedNames(repo, work, preview.route.rows, true);
    const archive = work.evidenceRoot + '/module-change-1.json';
    if (existsSync(repoPath(repo, archive).absolute)) throw new WorkflowError('新模块已有变更归档，拒绝覆盖');
    await atomicWriteJson(repo, archive, { work, preview, impact, origin });
    work.revision = 1;
    work.transitionHistory = [{ from: 'INTAKE', to: 'INTAKE', revision: 1, reason: impact.reason }];
    registerChanges(work, preview, fileReference(repo, archive));
  }
  const result = await initializeWork({ repo, args, prepare });
  Object.assign(result.metadata, { origin, route: preview.route, impact, impactPlan: preview.impactPlan });
  return result;
}

/** 按最早受影响的环节合并登记，一次写入全部差异，绝不在此重置项目或代签确认。 */
async function applyModuleChanges(repo, workItem, work, plan) {
  // 同一请求在响应丢失后可安全重试。修改任意输入仍须走原评估，不能只按变化编号复用。
  const last = work.transitionHistory?.findLast(event => event.moduleChangeRef)?.moduleChangeRef;
  if (last && !plan.newModule) {
    const archive = readJson(repo, productionIdentity(repo, last, '本轮增量归档'));
    if (isDeepStrictEqual(archive.preview?.request, plan)) {
      return response({ repo, work, changed: false, status: 'PASS',
        metadata: { route: archive.preview.route, impact: archive.impact, repeated: true } });
    }
  }
  const data = changeGroups(repo, work);
  const confirmed = confirmRevisionImpact(repo, workItem, work, plan, data);
  const { preview, impact } = confirmed;
  preview.request = plan;
  preview.impactPlan = changeImpactPlan(repo, work, preview, plan);
  const { action, phase, scope } = preview.route;
  const from = work.globalState;
  if (action === 'new-module') return createExpansion(repo, workItem, work, preview, impact);
  if (['RETURN', 'BLOCKED'].includes(from)) throw new WorkflowError('须先恢复当前工作项');
  checkSharedNames(repo, work, preview.route.rows);
  if (action === 'revise') {
    await reviseModuleLocked(repo, workItem, work, { ...plan, scope }, { ...confirmed, data });
    return response({ repo, work, changed: true, status: 'PASS', metadata: { impact, impactPlan: preview.impactPlan, route: preview.route } });
  }
  if (action === 'return' && !TRANSITIONS[from]?.includes('RETURN')) throw new WorkflowError('当前进度不能进入模块返工');
  const continuous = ['continue', 'new-batch'].includes(action);
  const reset = (continuous || action === 'return') && planReturn({ repo, workItem, work, from,
    args: { reason: plan.reason, 'affected-scope': phase } });
  const restored = !reset && withdrawnBaseline(repo, work, preview.route.rows);
  const next = reset ? reset.nextWork : restored || bindWorkSource(structuredClone(work), workItem);
  if (continuous) {
    // 在同一工作项保留上一批交付快照，仅开启本轮所需工程目录，不产生用户返工待办。
    next.globalState = 'PROPOSAL';
    delete next.returnRecord;
    next.gateStatus.F2 = next.gateStatus.F3 = 'NOT_RUN';
  }
  if (!reset && !restored) next.revision += 1;
  const archive = work.evidenceRoot + '/module-change-' + next.revision + '.json';
  await atomicWriteJson(repo, archive, { work, preview, impact });
  (next.transitionHistory ??= []).push({ from, to: next.globalState, revision: next.revision, reason: plan.reason });
  registerChanges(next, preview, fileReference(repo, archive));
  await commitReturn(repo, workItem, reset || { nextWork: next });
  return response({ repo, work: next, changed: true, status: 'PASS', metadata: { impact, impactPlan: preview.impactPlan, route: preview.route,
    ...(reset && !continuous && { returnState: reset.returnState, invalidatedRefs: reset.invalidatedRefs }) } });
}

/** 工作项归档是事实来源。文档发布失败时返回可重试提示，不重复登记同一批改动。 */
async function syncDocuments(repo, workItem, metadata) {
  try {
    metadata.currentRequirements = await syncCurrentRequirements(repo, workItem, loadWork, verifyFoundation);
  } catch (error) {
    metadata.documentSyncError = '变更已登记，文档尚未生成。修复后执行 current-requirements --write。' + error.message;
  }
}

/** 结构化差异统一分流，单纯已有组的返修继续遵守原生产边界。 */
export async function reviseModule({ repo, workItem, spec }) {
  const plan = readJson(repo, spec, '修订计划');
  /** 锁内重新加载来源，预览、分流与归档使用同一份计划快照。 */
  const apply = () => withWorkLock(repo, workItem, async () => {
    const work = loadWork(repo, workItem);
    assertLevelRelease(repo, work);
    if (plan.repairCause !== undefined && (plan.changes !== undefined || plan.productionAnalysisQuality !== undefined
        || plan.analysisBasis !== undefined)) {
      throw new WorkflowError('repairCause 不得与需求变更或生产评分混用');
    }
    if (plan.productionAnalysisQuality !== undefined || plan.analysisBasis !== undefined) {
      await rateProductionAnalysis(repo, work, plan);
      return response({ repo, work, changed: true, status: 'PASS', metadata: { analysisBasis: plan.analysisBasis } });
    }
    if (plan.changes !== undefined) {
      const result = await applyModuleChanges(repo, workItem, work, plan);
      await syncDocuments(repo, result.metadata.workItemPath ?? workItem, result.metadata);
      return result;
    }
    const metadata = await reviseModuleLocked(repo, workItem, work, plan);
    return response({ repo, work, changed: true, status: 'PASS', metadata });
  });
  // 先锁项目内的登记入口，再锁来源和新目标。两个模块同时声明同一实体时只有首个可以登记。
  const registering = plan?.newModule !== undefined || (Array.isArray(plan?.changes) && plan.changes.some(row => row?.kind === 'shared-new'));
  return registering ? withWorkLock(repo, '.workflow-control/module-registration', apply) : apply();
}
/** status 与 check 共用只读诊断，不执行工作命令也不改 JSON。 */
export function inspect({ repo, workItem, check = false }) {
  const work = loadWork(repo, workItem);
  // 复用本次已经核实的执行状态。内部轮询、正式验收和无活动批次的状态查询不重复扫描工程。
  let execution, changePreview;
  const result = inspectWorkCore(repo, work, { strict: check, checkFunctionBaseline: true, onExecution: value => { execution = value; } });
  if (!check && execution?.activeBatch.length && work.globalState === 'IMPLEMENTING') {
    try { changePreview = previewEdits(repo, workItem, work, changeGroups, { execution }); }
    catch (error) {
      changePreview = { incomplete: error.message, next: '未能完整核对工程差异，先检查变更来源并重新执行 assess-change。' };
    }
    if (changePreview) result.next.unshift(changePreview.next + '用不带 --spec 的 assess-change 查看引用和关联工作项。');
  }
  // 状态只提供当前适用的规范目录，制作时按本次对象重新解析，避免整批应用局部设置。
  const visualStandards = visualStandardsFor(repo, work, { inventory: true });
  const imageRoutes = readImageRoutePolicy(repo, work);
  const impactPlan = currentImpactPlan(repo, work, currentModuleStage(work));
  return response({ repo, ...result, work, metadata: { ...(changePreview && { changePreview }), ...(impactPlan && { impactPlan }),
    mode: check ? 'check' : 'status', ...(visualStandards && { visualStandards }), ...(result.activeBatch ? { activeBatch: result.activeBatch } : {}),
    ...(imageRoutes ? { imageRoutes } : {}), ...inspectStatusRoutes(repo, work) } });
}
