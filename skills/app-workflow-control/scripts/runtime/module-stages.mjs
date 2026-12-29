import { planFacts, groupFacts } from './production-integrity.mjs';
import { currentModuleStage } from './module-production.mjs';
import { sharedDefinitionIds } from './module-shared-data.mjs';
import { atomicWriteJson, fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { readModulePlan, samePlanRef } from './module-plan.mjs';
import { assertFoundationVisual, requiresFoundationVisual } from './foundation-visual.mjs';
import { assertFunctionSnapshotFiles } from './function-baseline-files.mjs';
import { assertFrozenWorldSpace, freezeWorld3DModuleSpace } from './world3d-contract.mjs';
import { assertFrozenWorldHud } from './world3d-hud.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { validateVisualResearch } from './visual-research.mjs';
import { assertLevelAssemblyHandoff } from './level-assembly.mjs';
import { targetDirectory } from './target-records.mjs';

/** 归档分组与关卡装配身份，不复制工程目录，也不制造任何人工决定。 */
export async function archiveModuleVisual(repo, work, to, fileReference) {
  const stage = currentModuleStage(work);
  // 单卡重审后执行目录已轮换，批准和冻结链仍归原 V2 审阅目录。
  const root = stage === 'V2' && work.visual?.targetProgressRef ? targetDirectory(work) : work.evidenceRoot;
  (work.reviewStageRoots ??= {})[stage] = root;
  const path = work.evidenceRoot + '/archive-' + stage + '-' + (work.revision + 1) + '.json';
  const archive = { evidenceRoot: work.evidenceRoot, visualStage: stage, workItemId: work.workItemId, revision: work.revision,
    moduleIncrementRef: work.moduleIncrementRef, modulePlanDecisionRef: work.modulePlanDecisionRef, productionGroupsRef: work.productionGroupsRef };
  // 三维设计走独立清单，需和生产分组一起冻结，防止进入实施后换成另一套有效决定。
  if (to === 'V3' && work.visual?.designRoute === 'world-3d') {
    archive.moduleDesignRef = work.visual.moduleDesignRef;
    archive.moduleDesignReviewRef = work.visual.moduleDesignReviewRef;
  }
  if (to === 'V3' && work.visual?.levelAssemblyRequired) {
    Object.assign(archive, { levelAssemblyRef: work.visual.levelAssemblyRef,
      levelAssemblyWorkItemId: work.workItemId, levelAssemblyObjectId: work.visual.objectId });
  }
  // 语义范围与原阶段一起归档，更新路径内的正文不会覆盖已确认的对象和消费关系。
  if (!isDesignProposal(work)) {
    if (stage === 'V1') archive.productionFacts = planFacts(repo, work);
    if (stage === 'V2') archive.productionFacts = groupFacts(repo, work, readJson(repo, work.productionGroupsRef.path));
  }
  await atomicWriteJson(repo, path, archive);
  if (to === 'V3' && work.visual) {
    work.visual.versionDesignSnapshotRef = fileReference(repo, path);
    if (archive.levelAssemblyRef) work.visual.levelAssemblySnapshotRef = work.visual.versionDesignSnapshotRef;
  }
  return path;
}

/** 冻结 V1 方案而非运行结果，后续仍可沿既有功能基线字段引用工作范围。 */
export async function freezeModulePlan(repo, work, fileReference) {
  readModulePlan(repo, work);
  const path = `${work.evidenceRoot}/module-plan-r${work.revision + 1}.json`;
  await atomicWriteJson(repo, path, {
    schemaVersion: '1.0',
    mode: 'module-plan',
    workItemId: work.workItemId,
    projectId: work.projectId,
    stack: work.stack,
    workItemType: work.workItemType,
    objectId: work.visual.objectId,
    designRoute: work.visual.designRoute,
    ...(work.visual.levelAssemblyRequired && { levelAssemblyRequired: true }),
    hostId: work.visual.hostId,
    layerType: work.visual.layerType,
    ...(work.gameProjectRef && { gameProjectRef: work.gameProjectRef, gameMount: work.gameMount }),
    ...(work.gameGrillingRef !== undefined && { gameGrillingRef: work.gameGrillingRef }),
    productionScopeRef: work.productionScopeRef ?? null,
    productionBatchId: work.productionBatchId ?? null,
    evidenceRoot: work.evidenceRoot,
    modulePlanRef: work.visual.modulePlanRef,
    ...(work.visual.designRoute === 'world-3d' && {
      world3dHudScopeIds: work.visual.hud?.scopeIds ?? null,
      ...freezeWorld3DModuleSpace(repo, work),
    }),
  });
  return fileReference(repo, path);
}

/** 进入 V4 前固定实际验收文件，防止整体验收重用被改写的命令输出。 */
export async function freezeModuleRuntime(repo, work, files, fileReference, experience) {
  if (currentModuleStage(work) !== 'V3') return;
  const path = `${work.evidenceRoot}/module-runtime-r${work.revision + 1}.json`;
  const manifest = readJson(repo, work.evidenceRef.path, 'V3 证据清单');
  const evidence = [work.evidenceRef.path, ...manifest.items.filter((item) => item.status === 'PASS').map((item) => item.path)];
  await atomicWriteJson(repo, path, {
    schemaVersion: '1.0', workItemId: work.workItemId, experience,
    planRef: work.moduleIncrementRef ?? work.modulePlanDecisionRef, designRef: work.productionGroupsRef,
    // 以真实验收绑定首版实体编号，避免后续普通功能调整悄然改变已经发布的共享契约。
    sharedDefinitions: sharedDefinitionIds(repo, work),
    evidenceRoot: work.evidenceRoot, files, evidence: [...new Set(evidence)].map((item) => fileReference(repo, item)),
  });
  work.moduleRunRef = fileReference(repo, path);
  if (work.visual) work.visual.moduleRuntimeRef = work.moduleRunRef;
}

/** 历史来源允许继续演进交付源码，原始验收材料须保持冻结内容。 */
export function assertModuleRuntime(repo, work, { historical = false } = {}) {
  if (currentModuleStage(work) !== 'V4') return;
  const ref = work.moduleRunRef;
  const frozen = readJson(repo, productionIdentity(repo, ref, 'V3 模块运行冻结记录'), 'V3 模块运行冻结记录');
  const handoff = work.transitionHistory?.findLast(row => row.from?.endsWith('/V3') && row.to?.endsWith('/V4'));
  if (!handoff || ref.path !== work.evidenceRoot + '/module-runtime-r' + handoff.revision + '.json'
    || (work.visual && work.visual.moduleRuntimeRef?.path !== ref.path)) {
    throw new WorkflowError('V3 运行冻结记录不属于本工作项最近一次验收交接');
  }
  if (frozen?.schemaVersion !== '1.0' || frozen.workItemId !== work.workItemId
    || !samePlanRef(repo, frozen.planRef, work.moduleIncrementRef ?? work.modulePlanDecisionRef)
    || !samePlanRef(repo, frozen.designRef, work.productionGroupsRef)
    || fileIdentityKey(repo, frozen.evidenceRoot) !== fileIdentityKey(repo, work.evidenceRoot)) {
    throw new WorkflowError('V3 运行记录与当前模块方案、设计或证据目录不匹配');
  }
  if (!Array.isArray(frozen.evidence) || !frozen.evidence.some((item) => item?.path === work.evidenceRef?.path)) {
    throw new WorkflowError('V3 冻结记录缺少当前证据清单');
  }
  // 本轮原始观测与机器报告不可在送审时换成另外一份，即使所填会话相同。
  const current = readJson(repo, work.evidenceRef.path, 'V3 当前证据清单');
  for (const item of current.items ?? []) {
    if (item.status === 'PASS' && !frozen.evidence.some(ref => ref.path === item.path)) {
      throw new WorkflowError('V3 证据清单新增未冻结的验收材料 ' + item.path);
    }
  }
  for (const item of frozen.evidence) productionIdentity(repo, item, 'V3 验收材料');
  assertFunctionSnapshotFiles(repo, work, frozen.files, { historical, label: 'V3 模块验收证据' });
}

/** 阶段四执行计划须引用同一份冻结清单，避免在 COMPLETE 后补登记另一份稿。 */
export function assertFoundationDesignPack(repo, work, pack) {
  if (!work.foundationVisualRef) {
    if (requiresFoundationVisual(repo, work)) throw new WorkflowError('先确认并登记基础视觉冻结清单 foundationVisualRef，再冻结阶段 4 实施计划');
    return;
  }
  const refs = pack.systemCoverage.modules.filter((module) => ['implement', 'reuse'].includes(module.status))
    .flatMap((module) => module.designRefs);
  if (!refs.some((ref) => samePlanRef(repo, ref, work.foundationVisualRef))) {
    throw new WorkflowError('基础工程实施包缺少当前全局视觉冻结清单');
  }
}

/** 视图复用与推进共享计划身份检查，宿主、技术栈或批次变化均需重新确认。 */
export function assertFrozenModulePlan(repo, work, snapshot, { historical = false } = {}) {
  const plan = readModulePlan(repo, work, { historical });
  const frozenPlan = snapshot ?? readJson(repo, productionIdentity(repo, work.visual.functionBaselineRef, 'V1 模块方案冻结记录'), 'V1 模块方案冻结记录');
  const scopeChanged = (frozenPlan?.productionScopeRef || work.productionScopeRef)
    && !samePlanRef(repo, frozenPlan?.productionScopeRef, work.productionScopeRef);
  const grillingChanged = frozenPlan?.gameGrillingRef !== work.gameGrillingRef &&
    !samePlanRef(repo, frozenPlan?.gameGrillingRef, work.gameGrillingRef);
  if (frozenPlan?.schemaVersion !== '1.0' || frozenPlan.mode !== 'module-plan'
    || frozenPlan.workItemId !== work.workItemId || frozenPlan.projectId !== work.projectId
    || frozenPlan.stack !== work.stack || frozenPlan.workItemType !== work.workItemType
    || frozenPlan.objectId !== work.visual.objectId || frozenPlan.designRoute !== work.visual.designRoute
    || Boolean(frozenPlan.levelAssemblyRequired) !== Boolean(work.visual.levelAssemblyRequired)
    || frozenPlan.hostId !== work.visual.hostId || frozenPlan.layerType !== work.visual.layerType
    || frozenPlan.gameMount !== work.gameMount || grillingChanged
    || ((frozenPlan.gameProjectRef || work.gameProjectRef) && !samePlanRef(repo, frozenPlan.gameProjectRef, work.gameProjectRef))
    || scopeChanged || frozenPlan.productionBatchId !== (work.productionBatchId ?? null)
    || !samePlanRef(repo, frozenPlan.modulePlanRef, work.visual.modulePlanRef)) {
    throw new WorkflowError('模块方案已变化或冻结记录错绑，须返回 V1');
  }
  assertFrozenWorldHud(work, frozenPlan);
  assertFrozenWorldSpace(repo, work, frozenPlan);
  return plan;
}

/** 校验 V1 冻结、当前全局方向和当前验收阶段的正式模块稿。 */
export function assertModuleStage(repo, work, {
  loadWork, validateGlobalBaseline, verifyFoundation,
}, { enteringV2 = false, confirmingV2 = false, historical = false } = {}) {
  if (isDesignProposal(work)) {
    if (!enteringV2 && work.visual.stage !== 'V2') return;
    // 候选尚未生成时可直接冻结调研，不提前要求已经选定的全局基线。
    if (work.globalVisualBaselineRef?.path && !work.visual.visualResearchRef) return validateGlobalBaseline(repo, work, { required: true });
    return validateVisualResearch(repo, { projectId: work.projectId, stack: work.stack, visualResearchRef: work.visual.visualResearchRef });
  }
  const source = assertFoundationVisual(repo, work, { loadWork, validateGlobalBaseline });
  if (source && work.workItemType !== 'FOUNDATION') verifyFoundation(repo, source.foundation);
  if (enteringV2 || work.workItemType === 'FOUNDATION') return;
  const plan = assertFrozenModulePlan(repo, work, undefined, { historical });
  if (work.visual.stage === 'V2') {
    if (confirmingV2) {
      validateGlobalBaseline(repo, work, { required: true });
      if (work.visual.levelAssemblyRequired) assertLevelAssemblyHandoff(repo, work, plan, { historical });
    }
    return;
  }
  const archive = readJson(repo, productionIdentity(repo, work.visual.versionDesignSnapshotRef, 'V2 生产快照'), 'V2 生产快照');
  if (archive.workItemId !== work.workItemId || archive.visualStage !== 'V2'
    || !samePlanRef(repo, archive.productionGroupsRef, work.productionGroupsRef)) throw new WorkflowError('生产组已换版，请从 V2 重新冻结');
  if (work.visual.designRoute === 'world-3d' && (!samePlanRef(repo, archive.moduleDesignRef, work.visual.moduleDesignRef)
    || !samePlanRef(repo, archive.moduleDesignReviewRef, work.visual.moduleDesignReviewRef))) {
    throw new WorkflowError('三维设计稿或对应确认已变化，须返回 V2 重新确认');
  }
  if (work.visual.levelAssemblyRequired) assertLevelAssemblyHandoff(repo, work, plan, { historical, verifyOutputs: work.globalState === 'VALIDATING' || work.visual.stage === 'V4' });
}
