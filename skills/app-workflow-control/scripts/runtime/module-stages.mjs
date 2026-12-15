import { existsSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { readModulePlan, samePlanRef } from './module-plan.mjs';
import { assertFoundationVisual, requiresFoundationVisual } from './foundation-visual.mjs';
import { assertModuleDraftUnchanged, assertModuleVisualDesign } from './module-visual-design.mjs';
import { assertFunctionSnapshotFiles } from './function-baseline-files.mjs';
import { freezeWorld3DModuleSpace, isWorld3D, world3dModelArchiveEvidenceRoot } from './world3d-contract.mjs';
import { assertFrozenWorldHud, captureWorldHudAssets, isWorldHudReturn } from './world3d-hud.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { validateVisualResearch } from './visual-research.mjs';
import { assertLevelAssemblyHandoff } from './level-assembly.mjs';
import { assertDisplayPlanReview, needsDisplayPlanReview } from './display-plan-review.mjs';

/** 沿用阶段归档固定视觉与模型依据，V3 同时固定真实关卡部件交接。 */
export async function archiveModuleVisual(repo, work, to, fileDigest) {
  // 保留已经走过的阶段对应的卡片身份，后续仍能从原卡发起定向重置。
  if ((work.visual.stage === 'V2' && work.visual.displayPlanReviewRef)
    || existsSync(repoPath(repo, work.evidenceRoot + '/stage5-card-reviews').absolute)) {
    (work.reviewStageRoots ??= {})[work.visual.stage] ??= work.evidenceRoot;
  }
  const archive = {
    visualStage: work.visual.stage, implementationPackageRef: work.implementationPackageRef,
    evidenceRef: work.evidenceRef, planningRef: work.planningRef ?? null, revision: work.revision,
    ...(to === 'V4' && work.visual.levelAssemblyRef && {
      levelAssemblyRef: work.visual.levelAssemblyRef,
      levelAssemblyWorkItemId: work.workItemId,
      levelAssemblyObjectId: work.visual.objectId,
    }),
  };
  if (to === 'V3') archive.versionVisualSnapshot = structuredClone(work);
  if (isWorld3D(work) && work.visual.stage === 'V3' && !(isWorldHudReturn(work) && work.visual.modelProductionBasisRef)) {
    archive.world3dModelProductionBasis = { workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, objectId: work.visual.objectId, candidateId: work.visual.candidateId, domainEvidenceRef: work.visual.domainEvidenceRef };
  }
  if (isWorld3D(work) && work.visual.stage === 'V4') {
    archive.world3dModelBaseline = { workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, objectId: work.visual.objectId, candidateId: work.visual.candidateId, evidenceRoot: world3dModelArchiveEvidenceRoot(repo, work), assetReviewRef: work.assetReviewRef, domainEvidenceRef: work.visual.domainEvidenceRef, snapshotVersion: '1.0' };
    archive.world3dHudAssets = captureWorldHudAssets(work);
  }
  const archivePath = `${work.evidenceRoot}/archive-${work.visual.stage}-${work.revision + 1}.json`;
  if (work.implementationPackageRef || work.evidenceRef || archive.world3dModelProductionBasis || archive.versionVisualSnapshot || archive.levelAssemblyRef) {
    await atomicWriteJson(repo, archivePath, archive);
  }
  if (archive.world3dModelProductionBasis) work.visual.modelProductionBasisRef = fileDigest(repo, archivePath);
  if (archive.world3dModelBaseline) work.visual.modelBaselineRef = fileDigest(repo, archivePath);
  if (to === 'V3') work.visual.versionDesignSnapshotRef = fileDigest(repo, archivePath);
  if (archive.levelAssemblyRef && !(isWorldHudReturn(work) && work.visual.levelAssemblySnapshotRef)) {
    work.visual.levelAssemblySnapshotRef = fileDigest(repo, archivePath);
  }
  return archivePath;
}

/** 冻结 V1 方案而非运行结果，后续仍可沿既有功能基线字段引用工作范围。 */
export async function freezeModulePlan(repo, work, fileDigest) {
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
  return fileDigest(repo, path);
}

/** 通过 V5 后固定实际验收文件，防止整体验收重用被改写的命令输出。 */
export async function freezeModuleRuntime(repo, work, files, fileDigest) {
  if (work.visual?.stage !== 'V5' || !work.visual.modulePlanRef) return;
  const path = `${work.evidenceRoot}/module-runtime-r${work.revision + 1}.json`;
  const manifest = readJson(repo, work.evidenceRef.path, 'V5 证据清单');
  const evidence = [work.evidenceRef.path, ...manifest.items.filter((item) => item.status === 'PASS').map((item) => item.path)];
  await atomicWriteJson(repo, path, {
    schemaVersion: '1.0', workItemId: work.workItemId,
    planRef: work.visual.functionBaselineRef, designRef: work.visual.versionDesignSnapshotRef,
    evidenceRoot: work.evidenceRoot, files, evidence: [...new Set(evidence)].map((item) => fileDigest(repo, item)),
  });
  work.visual.moduleRuntimeRef = fileDigest(repo, path);
}

/** 历史来源允许继续演进交付源码，原始验收材料须保持冻结内容。 */
export function assertModuleRuntime(repo, work, { historical = false } = {}) {
  if (work.visual.stage !== 'V5') return;
  const ref = work.visual.moduleRuntimeRef;
  if (!ref && !['PASSED', 'INTEGRATING', 'COMPLETE'].includes(work.globalState)) return;
  const frozen = readJson(repo, productionIdentity(repo, ref, 'V5 模块运行冻结记录'), 'V5 模块运行冻结记录');
  if (frozen?.schemaVersion !== '1.0' || frozen.workItemId !== work.workItemId
    || !samePlanRef(repo, frozen.planRef, work.visual.functionBaselineRef)
    || !samePlanRef(repo, frozen.designRef, work.visual.versionDesignSnapshotRef)
    || fileIdentityKey(repo, frozen.evidenceRoot) !== fileIdentityKey(repo, work.evidenceRoot)) {
    throw new WorkflowError('V5 运行记录与当前模块方案、设计或证据目录不匹配');
  }
  if (!Array.isArray(frozen.evidence) || !frozen.evidence.some((item) => item?.path === work.evidenceRef?.path)) {
    throw new WorkflowError('V5 冻结记录缺少当前证据清单');
  }
  for (const item of frozen.evidence) productionIdentity(repo, item, 'V5 验收材料');
  assertFunctionSnapshotFiles(repo, work, frozen.files, { historical, label: 'V5 模块验收证据' });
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
  return plan;
}

/** 校验 V1 冻结、当前全局方向和当前验收阶段的正式模块稿。 */
export function assertModuleStage(repo, work, {
  loadWork, validateGlobalBaseline, assertVisualReview, validateHumanReview, verifyFoundation,
}, { enteringV2 = false, draftingV2 = false, confirmingV2 = false, historical = false } = {}) {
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
    // 返工保留草案时先恢复审阅入口。出稿和推进 V3 仍须核验新一轮的正式决定。
    if (work.globalState === 'RETURN' && !confirmingV2 && !draftingV2 && !work.visual.displayPlanReviewRef) return;
    if (confirmingV2) {
      assertVisualReview(repo, work, 'V2');
      assertConfirmedDesign(repo, work, plan, validateHumanReview);
    } else if (draftingV2 || work.visual.displayPlanDraftRef || work.visual.displayPlanReviewRef) {
      // 草图先登记真实状态；只有多状态显示对象需要额外人工确认。
      if (needsDisplayPlanReview(repo, work)) assertDisplayPlanReview(repo, work, validateHumanReview);
    }
    return;
  }

  // 原生领域合同可以随生产推进，稿件、覆盖矩阵和用户确认沿用 V2 归档。
  const path = productionIdentity(repo, work.visual.versionDesignSnapshotRef, 'V2 模块稿冻结记录');
  const { versionVisualSnapshot: frozen } = readJson(repo, path, 'V2 模块稿冻结记录');
  if (frozen?.visual?.stage !== 'V2' || frozen.workItemId !== work.workItemId || frozen.projectId !== work.projectId
    || frozen.stack !== work.stack || frozen.visual.objectId !== work.visual.objectId
    || !samePlanRef(repo, frozen.foundationVisualRef, work.foundationVisualRef)
    || !samePlanRef(repo, frozen.globalVisualBaselineRef, work.globalVisualBaselineRef)
    || !samePlanRef(repo, frozen.visual.modulePlanRef, work.visual.modulePlanRef)
    || ((frozen.visual.displayPlanDraftRef || work.visual.displayPlanDraftRef)
      && (frozen.visual.displayPlanDraftRevision !== work.visual.displayPlanDraftRevision
        || !samePlanRef(repo, frozen.visual.displayPlanDraftRef, work.visual.displayPlanDraftRef)))
    || ((frozen.visual.displayPlanReviewRef || work.visual.displayPlanReviewRef)
      && !samePlanRef(repo, frozen.visual.displayPlanReviewRef, work.visual.displayPlanReviewRef))
    || !samePlanRef(repo, frozen.visual.moduleDesignRef, work.visual.moduleDesignRef)
    || !samePlanRef(repo, frozen.visual.moduleDesignReviewRef, work.visual.moduleDesignReviewRef)) {
    throw new WorkflowError('模块视觉稿或其确认已变化，须返回 V2');
  }
  assertVisualReview(repo, frozen, 'V2');
  assertConfirmedDesign(repo, frozen, plan, validateHumanReview);
  // V3–V5 返工会主动清空领域证据。重做期间只用已复核的 V2 归档比对设计，不能把归档写成新阶段证据。
  const rebuilding = work.returnRecord && !work.visual.domainEvidenceRef
    && ['RETURN', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'BLOCKED'].includes(work.globalState);
  const draft = rebuilding ? { ...work, visual: { ...work.visual, domainEvidenceRef: frozen.visual.domainEvidenceRef } } : work;
  assertModuleDraftUnchanged(repo, frozen, draft);
  if (['V4', 'V5'].includes(work.visual.stage)) assertLevelAssemblyHandoff(repo, work, plan, { historical });
}

/** 归档和后续验收同时核对已确认文字方案及其正式视觉稿。 */
function assertConfirmedDesign(repo, work, plan, validateHumanReview) {
  const design = assertModuleVisualDesign(repo, work, plan);
  // 纯空间规格继续由三维合同确认；带二维或镜头画面的工作项才要求状态草图。
  const requiresDraft = work.visual.designRoute !== 'world-3d' || Boolean(work.visual.hud?.scopeIds?.length)
    || plan.entries.some(({ kind }) => kind === 'element') || Boolean(design.scene2dDesignRefs?.length || design.worldViews?.length);
  if (needsDisplayPlanReview(repo, work, { requiresDraft })) {
    assertDisplayPlanReview(repo, work, validateHumanReview);
    // 旧稿的人工确认只覆盖它实际依据的文字方案版本。
    if (!samePlanRef(repo, design.displayPlanReviewRef, work.visual.displayPlanReviewRef)) {
      throw new WorkflowError('V2 正式视觉稿未绑定当前显示清单确认，须按现行方案出稿并重新确认');
    }
  }
}
