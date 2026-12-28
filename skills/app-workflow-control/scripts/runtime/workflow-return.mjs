import { invalidateSingleDomainEvidence } from './visual-domain-invalidation.mjs';
import { existsSync } from 'node:fs';
import { STAGES, VISUAL_STAGES } from './constants.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { requireText, validateWork } from './validation.mjs';
import { isGameProject } from './game-project.mjs';
import { assertReleaseTransition } from './release-policy.mjs';
import { bindWorkSource } from './work-source.mjs';
import { invalidateLevelAssembly } from './level-assembly.mjs';
import { isWorld3D } from './world3d-contract.mjs';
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
  // 尚未开始规划时重置 V1，需先完成范围和基线，不可直接进入实施评审。
  const returnState = from === 'INTAKE' && affected === 'visual:V1' ? 'PROPOSAL' : inferReturnState(affected, work.stageId);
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
    invalidatedRefs.push({ path: work.visual.moduleRuntimeRef.path, state: 'V3' });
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
      if (VISUAL_STAGES.indexOf(stage) >= VISUAL_STAGES.indexOf(work.visual?.stage ?? work.moduleStage)) delete work.reviewStageRoots[stage];
    }
    if (!Object.keys(work.reviewStageRoots).length) delete work.reviewStageRoots;
  }
  // 仅重做工程或数据时沿用已签图稿和风格槽。重选视觉方向时解除冻结，允许重新派图。
  if (work.workItemType === 'FOUNDATION' && work.foundationVisualRef) {
    if (['foundation-engineering', 'global-baseline', 'visual', 'requirements', 'requirements-scope'].includes(scopeName)) {
      invalidatedRefs.push({ path: work.foundationVisualRef.path, state: work.stageId });
      delete work.foundationVisualRef;
      delete work.foundationStyleReviewRoot;
    } else {
      work.foundationStyleReviewRoot ??= oldEvidenceRoot;
      (work.reviewStageRoots ??= {})['4'] = sourceWork.reviewStageRoots?.['4'] ?? oldEvidenceRoot;
    }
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
  const phase = work.visual?.stage ?? work.moduleStage;
  if (!phase) return;
  const name = scope.replace(/^stage:/, '');
  const requested = /^(?:visual|hud):V[1-4]$/i.test(name) ? name.slice(-2).toUpperCase()
    : /^V[1-4]$/.test(name) ? name : ['implementation', 'engineering'].includes(name) ? 'V3' : ['visual', 'design'].includes(name) ? 'V2' : 'V1';
  // 常规 RETURN 会清空执行轮次，故最晚从 V3 恢复；仅送审意见由 revise-module 保留修改组。
  const stage = VISUAL_STAGES[Math.min(2, VISUAL_STAGES.indexOf(phase), VISUAL_STAGES.indexOf(requested))];
  /** 清除过期引用时保留所属阶段，用于工坊隐藏失效记录并提示返修范围。 */
  const discard = (owner, key, at) => {
    if (owner?.[key]?.path) invalidatedRefs.push({ path: owner[key].path, state: at });
    if (owner) delete owner[key];
  };
  discard(work, 'moduleAcceptanceRef', 'V4');
  discard(work, 'moduleVerificationRef', 'V4');
  discard(work, 'moduleRunRef', 'V3');
  delete work.moduleRevision;
  if (work.visual && !isWorld3D(work)) invalidateSingleDomainEvidence(repo, work, invalidatedRefs, stage);
  if (stage !== 'V3') discard(work, 'productionGroupsRef', 'V2');
  if (stage !== 'V3' && work.visual) {
    // 回到 V2 必须重新签发生产依据。仅退到 V3 时继续使用原冻结稿。
    discard(work.visual, 'targetProgressRef', 'V2');
    // 可选参考稿与受影响的临时生产记录不应泄漏到下一轮。
    for (const target of [work.visual, ...(work.visual.targets ?? [])]) {
      for (const key of Object.keys(target.reviews ?? {})) discard(target.reviews, key, 'V2');
      discard(target, 'assetReviewRef', 'V2');
    }
    discard(work, 'assetReviewRef', 'V2');
    work.assetReviewRef = null;
    if (work.visual.targets) work.visual.targets = [];
  }
  if (stage === 'V1') {
    delete work.moduleIncrementRef;
    if (['global-baseline', 'requirements', 'requirements-scope', 'commercial-initiation'].includes(name)) {
      discard(work, 'globalVisualBaselineRef', 'V1');
      work.globalVisualBaselineRef = null;
    }
    discard(work, 'modulePlanDecisionRef', 'V1');
    discard(work, 'modulePlanRef', 'V1');
    discard(work.visual, 'modulePlanRef', 'V1');
    discard(work.visual, 'functionBaselineRef', 'V1');
    if (work.visual) {
      invalidateSceneDesign(repo, work, invalidatedRefs, stage);
      delete work.visual.functionDependencies;
    }
  }
  if (work.visual) work.visual.stage = stage;
  else work.moduleStage = stage;
}

/** 仅从实质受影响阶段推导最早恢复入口，不接受用户指定 target state。 */
export function inferReturnState(scope, stageId) {
  if (/^visual(?::V[1-4])?$/i.test(scope)) return 'REVIEW';
  if (/^hud:V[2-4]$/i.test(scope)) return 'REVIEW';
  const direct = {
    requirements: 'BASELINE', 'global-baseline': 'BASELINE',
    proposal: 'PROPOSAL', design: 'PROPOSAL', 'global-data': 'PROPOSAL',
    implementation: 'REVIEW', engineering: 'REVIEW', function: 'REVIEW', visual: 'REVIEW',
  };
  const scopeName = scope.startsWith('stage:') ? scope.slice('stage:'.length) : scope;
  if (/^V[1-4]$/.test(scopeName)) return 'REVIEW';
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
