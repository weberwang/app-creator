import { existsSync } from 'node:fs';
import { STAGES, VISUAL_STAGES } from './constants.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { requireText, validateWork } from './validation.mjs';
import { isGameProject } from './game-project.mjs';
import { assertReleaseTransition } from './release-policy.mjs';
import { bindWorkSource } from './work-source.mjs';
import { invalidateLevelAssembly } from './level-assembly.mjs';
import { invalidateSingleDomainEvidence } from './visual-domain-invalidation.mjs';
import { isWorld3D } from './world3d-contract.mjs';
import { invalidateWorld3DVisual } from './world3d-lifecycle.mjs';
import { invalidateSceneDesign } from './scene-design-contract.mjs';
import { response } from './responses.mjs';
import { needsFoundationData } from './foundation-data.mjs';

/** 只计算 RETURN 的失效引用和恢复入口，预览不写入工作项。 */
export function planReturn({ repo, workItem, work: sourceWork, from, args }) {
  // 项目阶段由专用入口生成失效范围，普通工程返工记录无法表达产品决定的轮次。
  if (isGameProject(sourceWork)) throw new WorkflowError('游戏项目回退请使用 game-stage --return-to 并填写 --reason');
  if (sourceWork.workItemType === 'PROJECT') throw new WorkflowError('产品项目请通过工坊重置受影响的产品阶段');
  assertReleaseTransition(sourceWork, { from, to: 'RETURN' });
  const work = bindWorkSource(structuredClone(sourceWork), workItem);
  const reason = args.reason;
  const affected = args['affected-scope'];
  requireText(reason, '--reason');
  requireText(affected, '--affected-scope');
  if (/^hud:/i.test(affected) && !isWorld3D(work)) throw new WorkflowError('hud 影响域仅用于 world-3d 的常驻界面');
  const scopeName = affected.replace(/^stage:/, '');
  if (scopeName === 'global-data' && !needsFoundationData(work)) throw new WorkflowError('global-data 影响域仅用于正式阶段 4 基础工程');
  const returnState = inferReturnState(affected, work.stageId);
  const invalidatedRefs = [...(work.invalidatedRefs ?? [])];
  for (const name of ['implementationPackageRef', 'evidenceRef', 'planningRef']) {
    if (work[name]?.path) invalidatedRefs.push({ path: work[name].path, state: from });
  }
  let archive;
  if (work.globalState === 'IMPLEMENTING' && work.evidenceRoot) {
    const stateFile = `${work.evidenceRoot}/execution-state.json`;
    if (existsSync(repoPath(repo, stateFile).absolute)) {
      const state = readJson(repo, stateFile, 'Execution State');
      archive = { path: `${work.evidenceRoot}/archive-${work.revision + 1}-execution-state.json`, state };
    }
  }
  invalidateReturnGates(work, affected, returnState);
  if (needsFoundationData(work) && ['global-data', 'foundation-engineering', 'global-baseline'].includes(scopeName)) {
    // 数据契约或整个阶段回退时作废旧引用，普通工程修复继续引用原确认。
    const path = work.globalDataRef?.path ?? `${work.evidenceRoot}/global-data.json`;
    if (existsSync(repoPath(repo, path).absolute)) invalidatedRefs.push({ path, state: work.stageId });
    delete work.globalDataRef;
  }
  if (work.workItemType === 'FOUNDATION') {
    // 数据返工开启新的执行目录，原风格审阅继续在自己的有效轮次读写。
    if (scopeName === 'global-data') work.foundationStyleReviewRoot ??= work.evidenceRoot;
    else if (['foundation-engineering', 'global-baseline', 'visual'].includes(scopeName)) delete work.foundationStyleReviewRoot;
  }
  // 阶段 4 方向重置后，旧代表稿只能作为历史保留。
  if (work.workItemType === 'FOUNDATION' && work.foundationDesignPreviewRef?.path
    && ['stage:foundation-engineering', 'foundation-engineering', 'global-baseline', 'stage:global-baseline', 'visual'].includes(affected)) {
    invalidatedRefs.push({ path: work.foundationDesignPreviewRef.path, state: work.stageId });
    delete work.foundationDesignPreviewRef;
  }
  invalidateReturnVisual(repo, work, affected, invalidatedRefs);
  invalidateLevelAssembly(work, invalidatedRefs, affected);
  if (work.visual?.moduleRuntimeRef?.path) {
    invalidatedRefs.push({ path: work.visual.moduleRuntimeRef.path, state: 'V5' });
    delete work.visual.moduleRuntimeRef;
  }
  if (work.visual && ['V1', 'V2'].includes(work.visual.stage)) {
    for (const name of ['displayPlanDraftRevision', 'displayPlanDraftRef', 'displayPlanReviewRef', 'moduleDesignRef', 'moduleDesignReviewRef', 'versionDesignSnapshotRef']) {
      if (work.visual[name]?.path) invalidatedRefs.push({ path: work.visual[name].path, state: work.visual.stage });
      delete work.visual[name];
    }
    if (!work.globalVisualBaselineRef) delete work.foundationVisualRef;
  }
  const oldEvidenceRoot = work.evidenceRoot;
  // 普通整阶段返工不继承该阶段之后的审阅槽。单项重置会另按依赖保留。
  if (work.reviewStageRoots) {
    for (const stage of Object.keys(work.reviewStageRoots)) {
      if (!work.visual || VISUAL_STAGES.indexOf(stage) >= VISUAL_STAGES.indexOf(work.visual.stage)) delete work.reviewStageRoots[stage];
    }
    if (!Object.keys(work.reviewStageRoots).length) delete work.reviewStageRoots;
  }
  const invalidated = [...new Map(invalidatedRefs.map((item) => [item.path, item])).values()];
  // 失效路径永久阻止复用。仅保存原先已冻结的控制器快照摘要，不能用返工后的文件补算。
  for (const ref of [sourceWork.visual?.functionBaselineRef, sourceWork.visual?.moduleRuntimeRef]) {
    const entry = ref?.path && invalidated.find((item) => item.path === ref.path);
    if (entry && /^[a-f0-9]{64}$/.test(ref.sha256)) entry.sha256 = ref.sha256;
  }
  work.returnRecord = { reason, affectedScope: affected, returnState, resolvedAt: null, invalidatedRefs: invalidated, evidenceRoot: oldEvidenceRoot };
  // 级联重置已撤销的发布依据仍需重验，再次重置不能变回无来源的独立发布任务。
  if (!work.finalIntegrationRef && sourceWork.returnRecord?.previousFinalIntegrationRef) {
    work.returnRecord.previousFinalIntegrationRef = sourceWork.returnRecord.previousFinalIntegrationRef;
  }
  work.blockedRecord = null;
  work.invalidatedRefs = invalidated;
  work.implementationPackageRef = null;
  work.evidenceRef = null;
  work.planningRef = null;
  // 每次 RETURN 使用新证据目录，旧执行状态和结果只作为可追溯历史。
  work.evidenceRoot = `${oldEvidenceRoot}-return-${work.revision + 1}`;
  work.globalState = 'RETURN';
  work.revision += 1;
  return { nextWork: work, archive, returnState, invalidatedRefs: invalidated };
}

/** 按 affected-scope 清除已经失效的质量门，避免旧 PASS 推进新需求。 */
function invalidateReturnGates(work, scope, returnState) {
  const scopeName = scope.startsWith('stage:') ? scope.slice('stage:'.length) : scope;
  let gates = returnState === 'BASELINE' ? ['F1', 'F2', 'F3', 'F4']
    : returnState === 'PROPOSAL' ? ['F2', 'F3', 'F4']
      : ['F3', 'F4'];
  if (['requirements', 'requirements-scope'].includes(scopeName)) gates = ['F0', 'F1', 'F2', 'F3', 'F4'];
  if (/^visual(?::V[1-3])?$/i.test(scope) || /^hud:V[23]$/i.test(scope) || scope === 'function' || scope.startsWith('page:') || scope.startsWith('scene:')) gates = ['F2', 'F3', 'F4'];
  for (const gate of gates) work.gateStatus[gate] = 'NOT_RUN';
}

/** 从最早被影响的视觉阶段回退，并删除该阶段及下游的人工确认引用。 */
function invalidateReturnVisual(repo, work, scope, invalidatedRefs) {
  if (!work.visual) return;
  if (isWorld3D(work)) {
    const earliest = invalidateWorld3DVisual(repo, work, scope, invalidatedRefs);
    if (earliest === 'V1') invalidateFunctionBaseline(work, invalidatedRefs);
    return;
  }
  const scopeName = scope.startsWith('stage:') ? scope.slice('stage:'.length) : scope;
  if (work.workItemType === 'SCENE') {
    invalidateSceneVisual(work, scope, scopeName, invalidatedRefs);
    if (['commercial-initiation', 'requirements', 'requirements-scope', 'global-baseline', 'function'].includes(scopeName) || /^visual(?::V[1-5])?$/i.test(scope) || scope.startsWith('scene:')) invalidateSceneDesign(repo, work, invalidatedRefs, work.visual.stage);
    return;
  }
  if (['implementation', 'engineering'].includes(scopeName)) {
    invalidateSingleDomainEvidence(repo, work, invalidatedRefs, 'V5');
    const runtimeReview = work.visual.reviews?.V5;
    if (runtimeReview?.path) invalidatedRefs.push({ path: runtimeReview.path, state: 'V5' });
    delete work.visual.reviews?.V5;
    return;
  }
  const baselineAffected = ['commercial-initiation', 'requirements', 'requirements-scope', 'global-baseline'].includes(scopeName);
  const stageMatch = scope.match(/^visual(?::(V[1-5]))?$/i);
  const pageOrSceneAffected = scope.startsWith('page:') || scope.startsWith('scene:');
  if (!baselineAffected && !stageMatch && !pageOrSceneAffected && scopeName !== 'function') return;
  const requestedStage = baselineAffected ? 'V1' : scopeName === 'function' ? 'V1' : stageMatch?.[1]?.toUpperCase() ?? 'V2';
  const stageIndex = Math.min(VISUAL_STAGES.indexOf(work.visual.stage), VISUAL_STAGES.indexOf(requestedStage));
  const earliestStage = VISUAL_STAGES[stageIndex];
  invalidateSingleDomainEvidence(repo, work, invalidatedRefs, earliestStage);
  const clearFrom = Math.max(2, stageIndex + 1);
  const reviewOrder = { V2: 2, V3Decomposition: 3, V3Layout: 3, V4: 4, V5: 5 };
  for (const [name, ref] of Object.entries(work.visual.reviews ?? {})) {
    if (reviewOrder[name] >= clearFrom && ref?.path) {
      invalidatedRefs.push({ path: ref.path, state: name });
      delete work.visual.reviews[name];
    }
  }
  if (clearFrom <= 2) delete work.visual.candidateId;
  if (clearFrom <= 4 && work.assetReviewRef?.path) {
    invalidatedRefs.push({ path: work.assetReviewRef.path, state: 'V4' });
    work.assetReviewRef = null;
  }
  if (earliestStage === 'V1') invalidateFunctionBaseline(work, invalidatedRefs);
  if (baselineAffected && work.globalVisualBaselineRef?.path) {
    invalidatedRefs.push({ path: work.globalVisualBaselineRef.path, state: 'V1' });
    work.globalVisualBaselineRef = null;
  }
  work.visual.stage = earliestStage;
  if (work.visual.reuse) {
    if (!work.globalVisualBaselineRef) delete work.visual.reuse;
    else {
      // RETURN 只保留仍有效的继承引用，不把旧复用声明当成新阶段确认。
      work.visual.reuse.inheritedReviews = work.visual.reuse.inheritedReviews.filter((name) => work.visual.reviews[name]?.path);
      if (!work.visual.reuse.inheritedReviews.includes('V2')) work.visual.reuse.impact = 'target';
      else if (!work.visual.reuse.inheritedReviews.includes('V3Layout')) work.visual.reuse.impact = 'layout';
    }
  }
}

/** 场景回退时逐目标作废受影响确认，保留不受影响的目标身份和资源。 */
function invalidateSceneVisual(work, scope, scopeName, invalidatedRefs) {
  const implementationOnly = ['implementation', 'engineering'].includes(scopeName);
  if (implementationOnly) {
    // 实现返修不改动已确认设计与素材，只有正式运行组合需重新验收。
    for (const target of work.visual.targets ?? []) {
      if (target.reviews?.V5?.path) invalidatedRefs.push({ path: target.reviews.V5.path, state: 'V5' });
      if (target.reviews) delete target.reviews.V5;
    }
    if (work.visual.integrationEvidenceRef?.path) invalidatedRefs.push({ path: work.visual.integrationEvidenceRef.path, state: 'V5' });
    delete work.visual.integrationEvidenceRef;
    return;
  }
  const baselineAffected = ['commercial-initiation', 'requirements', 'requirements-scope', 'global-baseline'].includes(scopeName);
  const match = scope.match(/^visual(?::(V[1-5]))?$/i);
  if (!implementationOnly && !baselineAffected && !match && scopeName !== 'function' && !scope.startsWith('scene:')) return;
  const requested = baselineAffected ? 'V1' : scopeName === 'function' ? 'V1' : implementationOnly ? 'V5' : match?.[1]?.toUpperCase() ?? 'V2';
  const index = Math.min(VISUAL_STAGES.indexOf(work.visual.stage), VISUAL_STAGES.indexOf(requested));
  const earliest = VISUAL_STAGES[index];
  const order = { V2: 2, V3Decomposition: 3, V3Layout: 3, V4: 4, V5: 5 };
  const clearFrom = Math.max(2, index + 1);
  for (const target of work.visual.targets ?? []) {
    for (const [name, ref] of Object.entries(target.reviews ?? {})) {
      if (order[name] >= clearFrom && ref?.path) { invalidatedRefs.push({ path: ref.path, state: name }); delete target.reviews[name]; }
    }
    if (clearFrom <= 4 && target.assetReviewRef?.path) { invalidatedRefs.push({ path: target.assetReviewRef.path, state: 'V4' }); delete target.assetReviewRef; }
  }
  if (clearFrom <= 5 && work.visual.integrationEvidenceRef?.path) {
    invalidatedRefs.push({ path: work.visual.integrationEvidenceRef.path, state: 'V5' });
    delete work.visual.integrationEvidenceRef;
  }
  if (clearFrom <= 2 && work.visual.coverageRef?.path) {
    invalidatedRefs.push({ path: work.visual.coverageRef.path, state: 'V2' });
    delete work.visual.coverageRef;
  }
  if (earliest === 'V1') invalidateFunctionBaseline(work, invalidatedRefs);
  if (baselineAffected && work.globalVisualBaselineRef?.path) {
    invalidatedRefs.push({ path: work.globalVisualBaselineRef.path, state: 'V1' });
    work.globalVisualBaselineRef = null;
  }
  work.visual.stage = earliest;
  if (work.visual.reuse) {
    if (!work.globalVisualBaselineRef || clearFrom <= 2) delete work.visual.reuse;
    else {
      work.visual.reuse.inheritedReviews = work.visual.reuse.inheritedReviews.filter((name) => order[name] < clearFrom);
      if (!work.visual.reuse.inheritedReviews.includes('V2')) work.visual.reuse.impact = 'target';
      else if (!work.visual.reuse.inheritedReviews.includes('V3Layout')) work.visual.reuse.impact = 'layout';
    }
  }
}

/** 功能变更时作废原始基线和依赖，避免旧行为范围被复用。 */
function invalidateFunctionBaseline(work, invalidatedRefs) {
  if (work.visual.functionBaselineRef?.path) invalidatedRefs.push({ path: work.visual.functionBaselineRef.path, state: 'V1' });
  delete work.visual.functionBaselineRef;
  if (work.visual.modulePlanRef?.path) invalidatedRefs.push({ path: work.visual.modulePlanRef.path, state: 'V1' });
  delete work.visual.modulePlanRef;
  delete work.visual.functionDependencies;
}

/** 仅从实质受影响阶段推导最早恢复入口，不接受用户指定 target state。 */
export function inferReturnState(scope, stageId) {
  if (/^visual(?::V[1-5])?$/i.test(scope)) return 'REVIEW';
  if (/^hud:V[2-5]$/i.test(scope)) return 'REVIEW';
  const direct = {
    requirements: 'BASELINE', 'global-baseline': 'BASELINE',
    proposal: 'PROPOSAL', design: 'PROPOSAL', 'global-data': 'PROPOSAL',
    implementation: 'REVIEW', engineering: 'REVIEW', function: 'REVIEW', visual: 'REVIEW',
  };
  const scopeName = scope.startsWith('stage:') ? scope.slice('stage:'.length) : scope;
  if (direct[scopeName]) return direct[scopeName];
  if (STAGES.includes(scopeName) || scopeName === 'release') {
    if (['commercial-initiation', 'requirements-scope', 'global-baseline'].includes(scopeName)) return 'BASELINE';
    if (scopeName === 'release' || scopeName === 'global-integration-validation') return 'REVIEW';
    return 'PROPOSAL';
  }
  if (scope.startsWith('module:') || scope.startsWith('scene:') || scope.startsWith('page:')) return 'REVIEW';
  if (scope.startsWith('decision:')) return stageId === 'requirements-scope' ? 'BASELINE' : 'PROPOSAL';
  throw new WorkflowError(`无法从 affected-scope 推导恢复入口：${scope}`);
}


/** 调用方持有工作项锁时落盘，执行状态归档先于工作项迁移。 */
export async function commitReturn(repo, workItem, plan) {
  // 在写入任何归档前复用读取时的校验，避免提交后连 status 都无法读取。
  validateWork(plan.nextWork, { repo });
  if (plan.archive) await atomicWriteJson(repo, plan.archive.path, plan.archive.state);
  await atomicWriteJson(repo, workItem, plan.nextWork);
}

/** 正常 RETURN 与重置功能共用同一份计划和落盘逻辑。 */
export async function enterReturn({ repo, workItem, work, from, args }) {
  const plan = planReturn({ repo, workItem, work, from, args });
  await commitReturn(repo, workItem, plan);
  return response({ status: 'PASS', work: plan.nextWork, changed: true,
    metadata: { returnState: plan.returnState, invalidatedRefs: plan.invalidatedRefs } });
}
