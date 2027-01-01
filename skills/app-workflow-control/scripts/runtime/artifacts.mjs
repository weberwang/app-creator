import { assertProductionIntegrity } from './production-integrity.mjs';
import { assertPublishSplash } from './release-engine-splash.mjs';
import { assertCreatorResources } from './creator-resource-gate.mjs';
import { currentModuleStage, executionStage, modulePlan, verifyModuleRun } from './module-production.mjs';
import { GAME_STACKS, GATES, PROTECTED_ACTIONS, WORK_STAGES, TRANSITIONS, VERSION } from './constants.mjs';
import { assertGameArchitectureStructure, assertGameGrilling, assertGameMount, assertGameProjectBinding } from './game-project.mjs';
import { assertProductProjectReady, assertProjectReady } from './product-stage-gates.mjs';
import { assertReleaseIntegration } from './release-integration.mjs';
import { assertEngineeringReviews, assertStageReviews } from './engineering-review-gate.mjs';
import { inspectUniTask } from '../../../app-skill-runtime/unity-sdk-async.mjs';
import { existsSync, statSync } from 'node:fs';
import { assertModuleRuntimeCoverage, readModulePlan } from './module-plan.mjs';
import { assertWorldReviewCards } from './v3-world-review.mjs';
import { assertLevelAssemblyHandoff } from './level-assembly.mjs';
import { moduleDesignInputRefs } from './module-design-targets.mjs';
import { assertModuleDesignDecisions, moduleDesignDecisionPaths } from './grilling-design.mjs';
import { readFileSync } from 'node:fs';
import { readJson, requireFile, repoPath, WorkflowError } from './io.mjs';
import { assertOwnedPath, loadProfile, pathMatch, requireOneOf, requireText } from './validation.mjs';
import { buildExecutionBatches } from './execution-batches.mjs';
import { assertWorkflowPolicy } from './task-policy.mjs';
import { assertVisualReuse, resolveReuseOwner } from './visual-reuse-binding.mjs';
import { validateMultiVisualStage } from './multi-visual-contract.mjs';
import { validateDomainTarget } from './domain-target-check.mjs';
import { readFrozenVisualBaseline } from './visual-baseline-identity.mjs';
import { collectVisualResearchInputPaths, collectVisualResearchPaths, validateVisualResearch } from './visual-research.mjs';
import { validateSingleDomainTarget } from './single-domain-check.mjs';
import { validateSceneReuseReview, validateSceneReuseCoverage } from './visual-reuse-binding.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { hasPreciseApproval } from './approval.mjs';
import { validateCommandCapture } from './command-capture.mjs';
import { assertRunnableCommand } from './runnable-command.mjs';
import { validateDeletedFiles } from './deletion-baseline.mjs';
import { validateRobloxEngineeringEvidence } from './roblox-domain-check.mjs';
import { assertProductionDependencies, validateProductionPackage, validateProductionScope } from './production-scope.mjs';
import { validateProductionBatchEvidence } from './production-coverage.mjs';
import { inspectProductionDependencySource } from './production-dependency-inspector.mjs';
import { inspectExecution, validateExecutionState } from './execution-state.mjs';
import { assertFoundationDesignPack, assertModuleRuntime } from './module-stages.mjs';
import { assertFoundationChangePlan, assertFoundationChangeResult, assertFoundationSuccessor } from './foundation-evolution.mjs';
import { assertFoundationVisual, collectFoundationArtPaths } from './foundation-visual.mjs';
import { assertFrozenFoundationData, foundationDataPaths } from './foundation-data.mjs';
import { getWorkSource } from './work-source.mjs';
import { validateFlutterAssetReview } from './flutter-design-contract.mjs';
import { isFigmaApp, isDesignProposal, validateFigmaBaseline, selectedFigmaCandidate } from './figma-app-contract.mjs';
import { isWorld3D, assertWorld3DShape, validateWorld3DStage, validateWorld3DBaseline, validateWorld3DModel, collectWorld3DReferences } from './world3d-contract.mjs';
import { collectWorld3DMutableSourcePaths, hasWorld3DFileSnapshotPath, world3DDesignInputRefs } from './world3d-file-snapshots.mjs';
import { assertRevisionDelivery } from './change-boundary.mjs';
import { withWorld3DModelReuse } from './world3d-model-reuse.mjs';
import { isWorld2D, validateWorld2DDesign, collectSceneDesignReferences } from './scene-design-contract.mjs';
import { validateWorldHud, collectWorldHudReferences } from './world3d-hud.mjs';
import { validateSamplePlan, validateSampleResult, collectSampleReferences } from './production-samples.mjs';
import { validateGeneratedImageReview } from './generated-image-review.mjs';
import { assertFormalImageReviewRoute } from './formal-image-route.mjs';
import { assertVisualAcceptanceTarget } from './visual-acceptance-evidence.mjs';
import { loadHistoricalPromptApprovals } from './visual-prompt-acceptance.mjs';
import { collectSystemCoverageReferences } from './system-coverage.mjs';
import { assertSystemCoverageBindings } from './system-coverage-binding.mjs';
import { collectIntegrationScopeReferences } from './integration-system-sources.mjs';

export { hasPreciseApproval } from './approval.mjs';
export { bindWorkSource } from './work-source.mjs';

const PACKAGE_FIELDS = new Set(['schemaVersion', 'workItemId', 'stack', 'workItemType', 'visualStage', 'executionUnits', 'productionScopeRef', 'productionBatchId', 'productionDependencies', 'systemCoverage']);
const UNIT_FIELDS = new Set(['unitId', 'sequence', 'type', 'owner', 'paths', 'resultPath', 'acceptanceCommands', 'parallelGroup', 'dependsOn', 'foundationChanges', 'sampleRole', 'sampleScopeIds', 'sampleBasisRef', 'sampleDecisionRequired']);

/** 跨栈美术检查记录的固定维度，便于直接比较候选和实装资源。 */
export const ART_QUALITY_DIMENSIONS = Object.freeze([
  'themeFit', 'audienceFit', 'taskReadability', 'viewingComfort', 'artCompletion',
]);
/** AI 位图生产记录需要逐项回应的生成瑕疵查漏维度。 */
const ANTI_AI_DIMENSIONS = Object.freeze([
  'structure-fidelity', 'intentional-detail', 'material-lighting', 'series-consistency',
  'ui-specificity', 'product-character', 'edge-quality', 'integration-cohesion',
]);

/** 接管单元的历史运行记录会再次读取同一实施包，仅在同步核对该对象时复用。 */
const successorPackages = new WeakMap();

/** 要求项目引用存在且与当前工作栈、实施包绑定。 */
export function loadPackage(repo, work) {
  return successorPackages.get(work) ?? readBoundPackage(repo, work, true);
}

/** 回查基础文件去向时只复核接管单元所属的计划，避免经该单元的生产前批再次回查自身。 */
function readBoundPackage(repo, work, inspectDependencies) {
  if (!work.implementationPackageRef?.path) throw new WorkflowError('尚未绑定 implementationPackageRef');
  const pack = readJson(repo, work.implementationPackageRef.path, 'Implementation Package');
  assertAllowedFields(pack, PACKAGE_FIELDS, 'Implementation Package');
  if (pack.schemaVersion !== VERSION || pack.workItemId !== work.workItemId || pack.stack !== work.stack || pack.workItemType !== work.workItemType) {
    throw new WorkflowError('Implementation Package 版本、工作项或技术栈错绑');
  }
  if (work.visual && pack.visualStage !== executionStage(work)) throw new WorkflowError('Implementation Package.visualStage 与当前视觉阶段不匹配');
  validateProductionPackage(repo, work, pack);
  if (inspectDependencies) assertProductionDependencies(repo, work, inspectProductionDependencySource);
  if (!Array.isArray(pack.executionUnits) || !pack.executionUnits.length) throw new WorkflowError('Implementation Package.executionUnits 不能为空');
  const profile = loadProfile(repo, work.stack);
  const seen = new Set();
  pack.executionUnits.forEach((unit, index) => {
    assertAllowedFields(unit, UNIT_FIELDS, `executionUnits[${index}]`);
    requireText(unit.unitId, `executionUnits[${index}].unitId`);
    requireText(unit.owner, `executionUnits[${index}].owner`);
    if (seen.has(unit.unitId)) throw new WorkflowError(`executionUnits.unitId 重复：${unit.unitId}`);
    seen.add(unit.unitId);
    if (unit.sequence !== index + 1) throw new WorkflowError(`executionUnits[${index}] sequence 必须从 1 开始连续递增`);
    requireOneOf(unit.type, ['SHARED', 'MODULE', 'SCENE', 'PAGE', 'DISPLAY_LAYER', 'INTEGRATION', 'RELEASE'], `executionUnits[${index}].type`);
    if (unit.paths === undefined) unit.paths = [];
    if (!Array.isArray(unit.paths)) throw new WorkflowError(`executionUnits[${index}].paths 必须为数组`);
    unit.paths = unit.paths.map((path) => assertOwnedPath(repo, work, profile, path));
    if (!Array.isArray(unit.acceptanceCommands) || !unit.acceptanceCommands.length) throw new WorkflowError(`executionUnits[${index}].acceptanceCommands 不能为空`);
    unit.acceptanceCommands.forEach((command) => assertRunnableCommand(command, `executionUnits[${index}].acceptanceCommands`));
    const resultPath = repoPath(repo, unit.resultPath, `executionUnits[${index}].resultPath`).relative;
    unit.resultPath = resultPath;
    const evidenceRoot = repoPath(repo, work.evidenceRoot, 'Work Item.evidenceRoot').relative;
    if (!pathMatch(resultPath, `${evidenceRoot}/**`)) throw new WorkflowError(`executionUnits[${index}].resultPath 必须位于 evidenceRoot`);
  });
  const typed = new Set(pack.executionUnits.map((unit) => unit.type).filter((type) => ['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(type)));
  if (typed.size > 1) throw new WorkflowError('SCENE/PAGE/DISPLAY_LAYER 不能混入同一实施包');
  if (work.workItemType === 'MODULE' && !work.visual && typed.size) throw new WorkflowError('显示实施单元不能通过无显示模块免除专项制作');
  assertUniqueResultPaths(repo, pack.executionUnits);
  assertResultPathsAvoidReservedFiles(repo, work, pack.executionUnits);
  buildExecutionBatches(pack.executionUnits, { repo });
  // 所有实施入口共用检查，手写实施包也不能跳过系统识别与设计覆盖。
  assertSystemCoverageBindings(repo, work, pack);
  assertFoundationChangePlan(repo, work, pack);
  if (['V3', 'V4'].includes(currentModuleStage(work))) {
    // 在开始实施前就发现漏项，此后仍验证同一实施包中的真实执行结果。
    assertProductionIntegrity(repo, work);
    assertModuleRuntimeCoverage(modulePlan(repo, work), pack);
  }
  validateSamplePlan(repo, work, pack, { validateGlobalBaseline });
  assertWorkflowPolicy(work, pack);
  return pack;
}

/** 拒绝 Schema additionalProperties=false 范围以外的隐式旧字段或拼写错误。 */
function assertAllowedFields(value, allowedFields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkflowError(`${label} 必须为对象`);
  for (const field of Object.keys(value)) {
    if (!allowedFields.has(field)) throw new WorkflowError(`${label} 包含不支持字段：${field}`);
  }
}

/** 规范化所有结果路径，并拒绝同文件、父子路径或 Windows 大小写别名。 */
function assertUniqueResultPaths(repo, units) {
  const results = [];
  for (const unit of units) {
    const path = repoPath(repo, unit.resultPath, `executionUnits.${unit.unitId}.resultPath`).relative;
    const key = process.platform === 'win32' ? path.toLowerCase() : path;
    for (const prior of results) {
      if (pathsOverlap(key, prior.key)) {
        throw new WorkflowError(`执行单元结果路径冲突：${prior.unitId} (${prior.path}) 与 ${unit.unitId} (${path})`);
      }
    }
    results.push({ unitId: unit.unitId, path, key });
  }
}

/** 防止单元结果覆盖 Work、实施包、证据引用或控制器执行状态文件。 */
function assertResultPathsAvoidReservedFiles(repo, work, units) {
  const evidenceRoot = repoPath(repo, work.evidenceRoot, 'Work Item.evidenceRoot').relative;
  const reserved = [`${evidenceRoot}/execution-state.json`];
  const workSource = getWorkSource(work);
  if (workSource) reserved.push(workSource);
  for (const path of collectReservedWorkPaths(work, repo)) reserved.push(path);

  const normalizedReserved = reserved.map((path) => ({
    path: repoPath(repo, path, 'Work Item 保留文件引用').relative,
  }));
  for (const unit of units) {
    const resultPath = repoPath(repo, unit.resultPath, `executionUnits.${unit.unitId}.resultPath`).relative;
    const resultKey = process.platform === 'win32' ? resultPath.toLowerCase() : resultPath;
    for (const entry of normalizedReserved) {
      const reservedKey = process.platform === 'win32' ? entry.path.toLowerCase() : entry.path;
      if (pathsOverlap(resultKey, reservedKey)) {
        throw new WorkflowError(`执行单元结果路径与保留控制文件冲突：${unit.unitId} (${resultPath}) / ${entry.path}`);
      }
    }
  }
}

/** 保护正式引用和预留位置，防止计划或实施结果先占用阶段 4 的文件名。 */
export function collectReservedWorkPaths(work, repo) {
  return [...new Set([...foundationDataPaths(work), ...collectWorkReferencePaths(work, repo)])];
}

/** 只追踪实际材料及已登记引用。空清单没有必需的审阅回执。 */
export function collectWorkReferencePaths(work, repo) {
  const paths = repo ? foundationDataPaths(work).filter((path) => existsSync(repoPath(repo, path).absolute)) : [];
  const collect = (reference) => {
    if (typeof reference?.path === 'string' && reference.path.trim()) paths.push(reference.path);
  };
  for (const name of ['modulePlanRef', 'productionGroupsRef', 'moduleRunRef', 'modulePlanDecisionRef', 'moduleAcceptanceRef', 'implementationPackageRef', 'evidenceRef', 'globalVisualBaselineRef', 'foundationVisualRef', 'globalDataRef', 'assetReviewRef', 'grillingRef', 'planningRef', 'integrationScopeRef', 'integrationEvidenceRef', 'productionScopeRef', 'imageRoutesRef', 'gameProjectRef', 'productProjectRef', 'finalIntegrationRef']) {
    collect(work[name]);
  }
  collect(work.moduleRevision?.archiveRef);
  collect(work.moduleRevision?.previousGroupsRef);
  // 增量和接管记录跨执行轮次复用，后续结果不得占用这些历史证据的路径。
  for (const event of work.transitionHistory ?? []) {
    collect(event?.productionArchiveRef);
    collect(event?.moduleChangeRef);
    collect(event?.moduleChangeAcceptanceRef);
    collect(event?.foundationChangeRef);
  }
  for (const reference of Object.values(work.visual?.reviews ?? {})) collect(reference);
  if (repo) paths.push(
    ...collectVisualResearchPaths(repo, work.globalVisualBaselineRef),
    ...collectVisualResearchPaths(repo, work.visual?.hud?.globalVisualBaselineRef),
    ...collectVisualResearchInputPaths(repo, work.visual?.visualResearchRef),
    ...moduleDesignDecisionPaths(repo, work),
  );
  for (const dependency of work.productionDependencies ?? []) collect(dependency.workItemRef);
  collect(work.visual?.coverageRef);
  collect(work.visual?.integrationEvidenceRef);
  collect(work.visual?.functionBaselineRef);
  collect(work.visual?.modulePlanRef);
  collect(work.visual?.displayPlanDraftRef);
  collect(work.visual?.displayPlanReviewRef);
  if (repo && work.visual?.displayPlanReviewRef?.path) {
    const review = readJson(repo, work.visual.displayPlanReviewRef.path, 'V2 显示清单确认');
    collect({ path: review.targetRef });
  }
  collect(work.visual?.levelAssemblyRef);
  collect(work.visual?.levelAssemblySnapshotRef);
  collect(work.visual?.moduleDesignRef);
  collect(work.visual?.moduleDesignReviewRef);
  collect(work.visual?.moduleRuntimeRef);
  collect(work.visual?.versionDesignSnapshotRef);
  collect(work.visual?.domainEvidenceRef);
  if (repo && work.productionScopeRef) {
    const scope = validateProductionScope(repo, work);
    for (const { ref } of scope?.levelOrigins?.values() ?? []) collect(ref);
    const versionVisual = scope?.scope.versionVisual;
    if (versionVisual) paths.push(...versionVisual.workItemPaths);
  }
  // 保护设计输入，实施单元不能将设计和批准材料登记成可写交付。
  if (repo && work.foundationVisualRef?.path) {
    const manifest = readJson(repo, work.foundationVisualRef.path, '基础视觉冻结清单');
    if (manifest.foundationWorkItemPath) paths.push(manifest.foundationWorkItemPath);
    paths.push(...collectFoundationArtPaths(repo, manifest.baselineDecisionRef));
    for (const baseline of manifest.baselines ?? []) {
      collect(baseline?.ref);
      paths.push(...collectVisualResearchPaths(repo, baseline?.ref));
    }
  }
  if (repo && work.visual?.moduleDesignRef?.path) {
    const manifest = readJson(repo, work.visual.moduleDesignRef.path, '模块视觉稿清单');
    const designInputs = isWorld3D(work) ? world3DDesignInputRefs(manifest) : moduleDesignInputRefs(manifest);
    designInputs.forEach(collect);
  }
  if (repo) paths.push(...collectWorldHudReferences(repo, work), ...collectSampleReferences(repo, work));
  if (repo && work.implementationPackageRef?.path) {
    paths.push(...collectSystemCoverageReferences(readJson(repo, work.implementationPackageRef.path, '系统覆盖实施包')));
  }
  if (repo) paths.push(...collectIntegrationScopeReferences(repo, work));
  for (const dependency of work.visual?.functionDependencies ?? []) {
    for (const reference of [dependency.workItemRef, dependency.evidenceRef]) if (reference?.path) paths.push(dependencyPath(repo, reference.path));
  }
  for (const target of work.visual?.targets ?? []) {
    collect(target.referenceTarget);
    collect(target.domainEvidenceRef);
    collect(target.assetReviewRef);
    for (const reference of Object.values(target.reviews ?? {})) collect(reference);
  }
  for (const reference of work.invalidatedRefs ?? []) collect(reference);
  for (const reference of work.returnRecord?.invalidatedRefs ?? []) collect(reference);
  // 无图场景的源、确认及运行记录也属于保护对象，不能被单元结果覆盖。
  if (repo && isWorld3D(work)) paths.push(...collectWorld3DReferences(repo, work));
  if (repo && isWorld2D(work)) paths.push(...collectSceneDesignReferences(repo, work));
  return paths;
}

/** 检查两个文件路径是否相同或存在父子文件冲突。 */
function pathsOverlap(left, right) {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

/** 校验候选工作项的执行单元结果、命令输出及证据归属。 */
export function validateUnitResult(repo, work, pack, unit, result, { historical = false, foundationReuse = false } = {}) {
  if (!result || result.schemaVersion !== VERSION || result.status !== 'PASS') throw new WorkflowError('执行结果必须绑定 schemaVersion 1.0 且真实状态 PASS');
  for (const [field, expected] of Object.entries({
    workItemId: work.workItemId, stack: work.stack,
    implementationPackageRef: work.implementationPackageRef.path,
    unitId: unit.unitId, sequence: unit.sequence,
  })) if (result[field] !== expected) throw new WorkflowError(`执行结果.${field} 未绑定当前工作项和单元`);
  if (result.exitCode !== 0) throw new WorkflowError('执行单元退出码必须为 0');
  if (!Array.isArray(result.files) || (result.deletedFiles !== undefined && !Array.isArray(result.deletedFiles)) || (!result.files.length && !result.deletedFiles?.length)) throw new WorkflowError('执行结果必须列出实际变更或删除文件');
  const profile = loadProfile(repo, work.stack);
  const protectedPaths = [getWorkSource(work), result.reportPath, ...collectReservedWorkPaths(work, repo), ...pack.executionUnits.map((item) => item.resultPath)].filter(Boolean);
  /** 按操作系统路径语义比较控制记录和交付文件。 */
  const key = (path) => { const relative = repoPath(repo, path).relative; return process.platform === 'win32' ? relative.toLowerCase() : relative; };
  // 基础工程只有下游复验入口可核查接管记录，通用 historical 不免除交付。
  const foundation = work.workItemType === 'FOUNDATION';
  const history = historical && !foundation;
  const reuse = foundation && foundationReuse && work.globalState === 'COMPLETE';
  const protectedSet = new Set(protectedPaths.map(key));
  const mutable = new Set(collectWorld3DMutableSourcePaths(repo, work).map(key));
  if (result.unattributedFiles !== undefined) {
    const scope = new Set([...result.files, ...(result.deletedFiles ?? [])].map(key));
    if (!Array.isArray(result.unattributedFiles) || result.unattributedFiles.some(path => !scope.has(key(path)))) {
      throw new WorkflowError('未归属文件必须来自本轮实际差异');
    }
  }
  const others = pack.executionUnits.filter(other => other.unitId !== unit.unitId);
  result.files.forEach((path) => {
    const normalized = assertOwnedPath(repo, work, profile, path);
    // 路径提示只用于消解多写者冲突，不限定同一任务可采用的实现。
    if (!unit.paths.some(pattern => pathMatch(normalized, pattern)) && others.some(other => other.paths.some(pattern => pathMatch(normalized, pattern)))) {
      throw new WorkflowError(`执行结果越过单元 ${unit.unitId} 的文件所有权：${normalized}`, 'UNIT_PATH_OUT_OF_SCOPE');
    }
    // 历史业务交付可由后批更名或删除；记录和证据仍按原路径验证。
    const reserved = protectedSet.has(key(normalized)) || pathMatch(key(normalized), `${key(work.evidenceRoot)}/**`);
    if (history && (!reserved || (isWorld3D(work) && hasWorld3DFileSnapshotPath(repo, normalized, work)))) return;
    if (reserved && !mutable.has(key(normalized)) && !history && !reuse) throw new WorkflowError(`交付不能覆盖控制记录或冻结依据：${normalized}`);
    if (reuse && !reserved && !existsSync(repoPath(repo, normalized).absolute)) {
      return assertFoundationSuccessor(repo, work, unit, normalized, inspectFoundationSuccessor);
    }
    requireFile(repo, path, '执行结果中报告的交付文件');
  });
  if (!history && !reuse) assertRevisionDelivery(repo, work, unit, result);
  assertFoundationChangeResult(repo, work, unit, result, protectedPaths);
  validateDeletedFiles(repo, work, pack, unit, result.deletedFiles ?? [], profile, protectedPaths, { historical: history && !unit.foundationChanges, deliveredFiles: result.files });
  if (!Array.isArray(result.commandOutputs) || result.commandOutputs.length !== unit.acceptanceCommands.length) {
    throw new WorkflowError('验收命令实际输出必须与声明命令一一对应');
  }
  for (const [index, entry] of result.commandOutputs.entries()) {
    assertRunnableCommand(entry.command, `commandOutputs[${index}].command`);
    if (entry.command !== unit.acceptanceCommands[index]) throw new WorkflowError(`第 ${index + 1} 项验收命令与 Implementation Package 不匹配`);
    if (entry.exitCode !== 0) throw new WorkflowError(`第 ${index + 1} 项验收命令失败`);
    requireText(entry.outputFile, `commandOutputs[${index}].outputFile`);
    const path = requireNonEmptyFile(repo, entry.outputFile, '验收命令真实输出文件');
    validateCommandCapture(repo, path, entry, result.inputDigest);
    const root = repoPath(repo, work.evidenceRoot).relative;
    if (!pathMatch(path, `${root}/**`)) throw new WorkflowError('验收命令输出文件必须保存在当前 evidenceRoot');
  }
  validateSampleResult(repo, work, unit, result);
  return result;
}

/** 校验证据文件和 profile 对应的机器证据类别是否真正存在。 */
export function validateEvidence(repo, work, { requireEngineering = true, requireVisual = false, requireAssetImport = true } = {}) {
  if (!work.evidenceRef?.path) throw new WorkflowError('尚未绑定 evidenceRef');
  const manifest = readJson(repo, work.evidenceRef.path, 'Evidence Manifest');
  const pack = loadPackage(repo, work);
  if (manifest.schemaVersion !== VERSION || manifest.workItemId !== work.workItemId || manifest.stack !== work.stack) {
    throw new WorkflowError('Evidence Manifest 版本、工作项或技术栈错绑');
  }
  if (manifest.implementationPackageRef !== work.implementationPackageRef.path) throw new WorkflowError('Evidence Manifest 实施包错绑');
  if (work.visual && manifest.visualStage !== executionStage(work)) throw new WorkflowError('Evidence Manifest.visualStage 与当前视觉阶段不匹配');
  if (!Array.isArray(manifest.items)) throw new WorkflowError('Evidence Manifest.items 必须为数组');
  const profile = loadProfile(repo, work.stack);
  const validItems = manifest.items.filter((item) => {
    if (!item || item.status !== 'PASS' || typeof item.category !== 'string' || typeof item.path !== 'string') return false;
    assertEvidenceRoot(repo, work, item.path);
    return true;
  });
  if (!validItems.length) throw new WorkflowError('Evidence Manifest 必须包含真实存在的 PASS 证据文件');
  const gameFoundation = work.workItemType === 'FOUNDATION' && GAME_STACKS.includes(work.stack);
  if (requireEngineering) requireKinds(gameFoundation ? ['architecture-structure'] : profile.evidenceRequirements.engineering, validItems, 'engineering');
  if (requireVisual) {
    requireKinds(profile.evidenceRequirements.visual, validItems, 'visual');
    if (executionStage(work) === 'V3') assertGameMount(repo, work, validItems);
  }
  if (requireAssetImport && work.visual?.stage === 'V2' && profile.evidenceRequirements.assetImport?.length) {
    requireKinds(profile.evidenceRequirements.assetImport, validItems, 'assetImport');
  }
  // Roblox 的 V1 和无视觉模块也核对原生运行材料，类别和非空文件本身不能证明 Studio 执行。
  if (gameFoundation && requireEngineering) {
    // 只约束明确声明的证据，不依赖命令文本猜测实际行为。
    if (validItems.some(({ category }) => ['compile', 'build', 'package', 'packaging', 'game-loop', 'gameplay'].includes(category))) {
      throw new WorkflowError('阶段 4 的通过范围不包含玩法、编译或打包证据');
    }
    assertGameArchitectureStructure(repo, work, manifest);
  }
  if (work.stack === 'roblox' && requireEngineering && !gameFoundation) validateRobloxEngineeringEvidence(repo, work, manifest, pack);
  return { manifest, pack };
}

/** 检查 Evidence item 的路径必须位于 evidenceRoot 且真实存在。 */
function assertEvidenceRoot(repo, work, value) {
  const path = requireNonEmptyFile(repo, value);
  const root = repoPath(repo, work.evidenceRoot, 'Work Item.evidenceRoot').relative;
  if (!pathMatch(path, `${root}/**`)) throw new WorkflowError(`Evidence 路径越出 evidenceRoot：${path}`);
}

/** profile 声明的每一类证据均需有 PASS 文件，不认空壳记录。 */
function requireKinds(required, items, label) {
  for (const category of required) {
    const found = items.some((item) => item.category === category);
    if (!found) throw new WorkflowError(`${label} 缺少 profile 要求的证据类别：${category}`);
  }
}

/** 校验人工验收记录绑定唯一对象、阶段与用户消息来源。 */
export function validateHumanReview(repo, ref, { objectId, stage, purpose, candidateId, requireTarget = false, requireQuality = false, allowUnreviewedQuality = false } = {}) {
  if (!ref?.path) throw new WorkflowError(`${purpose} 尚未记录人工验收`);
  const record = readJson(repo, ref.path, `${purpose}人工记录`);
  if (record.schemaVersion !== VERSION || record.objectId !== objectId || record.stage !== stage || record.purpose !== purpose) {
    throw new WorkflowError(`${purpose} 人工记录身份或阶段错绑`);
  }
  requireOneOf(record.decision, ['APPROVED', 'REJECTED'], `${purpose}.decision`);
  requireText(record.userMessageRef, `${purpose}.userMessageRef`);
  if (candidateId !== undefined && record.candidateId !== candidateId) throw new WorkflowError(`${purpose}.candidateId 未绑定已选候选`);
  if (requireQuality || record.qualityChecks !== undefined) validateQualityChecks(repo, record.qualityChecks, `${purpose}.qualityChecks`, { requirePass: !allowUnreviewedQuality });
  if (record.decision !== 'APPROVED') throw new WorkflowError(`${purpose} 未获用户确认`);
  if (requireTarget) {
    requireText(record.targetRef, `${purpose}.targetRef`);
    requireNonEmptyFile(repo, record.targetRef, `${purpose} 已确认目标`);
  }
  return record;
}

/** 确保未决 grilling 对象不会经状态或证据门绕过。 */
export function assertNoOpenGrilling(repo, work) {
  assertGameGrilling(repo, work);
  if (!work.grillingRef?.path) return;
  if (work.grillingRef.path) verifySingleVisualFile(repo, work.grillingRef, '已冻结的模块设计决策');
  const record = readJson(repo, work.grillingRef.path, 'Grilling Record');
  if (record?.schemaVersion !== VERSION || record.workItemId !== work.workItemId) throw new WorkflowError('Grilling Record 版本或工作项错绑');
  if (record.status === 'OPEN') throw new WorkflowError('存在未决拷问，受影响工作停止');
  if (!['CLOSED', 'NOT_REQUIRED'].includes(record.status)) throw new WorkflowError('Grilling Record.status 必须为 OPEN/CLOSED/NOT_REQUIRED');
  assertModuleDesignDecisions(repo, work, record);
  if (record.status === 'CLOSED') {
    requireText(record.userMessageRef, 'Grilling Record.userMessageRef');
    if (!Array.isArray(record.decisions) || !record.decisions.length) throw new WorkflowError('Grilling Record.CLOSED 必须记录用户已经回答的实质决策');
    for (const [index, decision] of record.decisions.entries()) {
      requireText(decision.question, `Grilling decisions[${index}].question`);
      requireText(decision.answer, `Grilling decisions[${index}].answer`);
      requireText(decision.userMessageRef, `Grilling decisions[${index}].userMessageRef`);
    }
  }
}

/** 校验正式资源的技术导入和人工视觉评审都已完成。 */
export function assertAssetReview(repo, work, target = null) {
  const reference = target ? target.assetReviewRef : work.assetReviewRef;
  if (!reference?.path) throw new WorkflowError('ASSETS/V3 需要绑定 assetReviewRef');
  verifySingleVisualFile(repo, reference, 'Asset Review 确认记录');
  const record = readJson(repo, reference.path, 'Asset Review');
  if (record.schemaVersion !== VERSION || record.workItemId !== work.workItemId || record.stack !== work.stack || record.visualStage !== 'ASSETS' || record.candidateId !== (target?.candidateId ?? work.visual.candidateId)) {
    throw new WorkflowError('Asset Review 版本、工作项、技术栈或视觉阶段错绑');
  }
  for (const field of ['technicalStatus', 'humanStatus']) {
    if (record[field] !== 'PASS') throw new WorkflowError(`Asset Review.${field} 必须通过`);
  }
  requireText(record.userMessageRef, 'Asset Review.userMessageRef');
  requireText(record.candidateId, 'Asset Review.candidateId');
  validateQualityChecks(repo, record.qualityChecks, 'Asset Review.qualityChecks');
  if (!Array.isArray(record.assets) || !record.assets.length) throw new WorkflowError('Asset Review.assets 必须包含最终资源或原生组件');
  if (record.promptAcceptanceRef !== undefined || record.textAcceptanceRef !== undefined) assertVisualAcceptanceTarget(work, target);
  // Figma 页面和显示层以工作项自身绑定领域证据，多目标场景则由目标绑定。
  const domainEvidenceRef = target?.domainEvidenceRef ?? (isFigmaApp(work) ? work.visual?.domainEvidenceRef : undefined);
  const historical = record.promptAcceptanceRef !== undefined
    ? loadHistoricalPromptApprovals(repo, work, target, work.stack === 'unity' ? null
      : readJson(repo, domainEvidenceRef?.path, '当前领域清单'), work.visual.stage, record)
    : undefined;
  // Flutter 的资源与组件验收必须消费设计覆盖及当前逐属性观测，文件非空不足以证明还原。
  if (work.stack === 'flutter') validateFlutterAssetReview(repo, work, record);
  for (const asset of record.assets) {
    requireText(asset.assetId, 'Asset Review asset.assetId');
    if (asset.visualReviewScope !== undefined && (asset.assetType !== 'image' || asset.sourceKind !== 'ai-generated'
      || asset.visualReviewScope !== 'combined-runtime-trial' || !historical?.has(asset.assetId))) {
      throw new WorkflowError(`${asset.assetId} 的整张试装确认方式须由历史生图决议逐图授权`);
    }
    if (asset.assetType === 'model') {
      if (target || !isWorld3D(work)) throw new WorkflowError('模型资产评审只适用于 world-3d 世界资源，不能代替 HUD 或图片素材');
      validateWorld3DModel(repo, work, asset);
      continue;
    }
    if (asset.assetType === 'native-component') {
      requireText(asset.output, '原生组件产物');
      requireNonEmptyFile(repo, asset.output, '原生组件产物');
      requireText(asset.componentEvidenceRef, '原生组件检查证据');
      requireNonEmptyFile(repo, asset.componentEvidenceRef, '原生组件检查证据');
      continue;
    }
    if (asset.assetType !== 'image') throw new WorkflowError(`未知 Asset Review assetType：${asset.assetType}`);
    requireText(asset.output, 'Asset Review asset.output');
    requireNonEmptyFile(repo, asset.output, '正式图片资源');
    requireText(asset.sourceRef, 'Asset Review asset.sourceRef');
    requireOneOf(asset.sourceKind, ['ai-generated', 'hand-authored', 'licensed', 'existing'], 'Asset Review asset.sourceKind');
    assertFormalImageReviewRoute(repo, work, asset);
    if (asset.sourceKind === 'ai-generated') {
      const approved = historical?.get(asset.assetId);
      // Web 栈由各自领域门核对正式图片，Unity 继续使用共用资源门核对区域与尺寸。
      if (approved && work.stack !== 'unity') continue;
      const recordPath = verifySingleVisualFile(repo, { path: asset.generationRecord }, 'AI 图片生成记录');
      const approvedSources = target ? [target.referenceTarget] : readApprovedImageSources(repo, work);
      validateGeneratedImageReview(repo, readJson(repo, recordPath, 'AI 图片生成记录'), asset, {
        candidateId: record.candidateId, approvedSources, historicalPrompt: approved?.fullPrompt,
        verifyFile: (ref, label) => verifySingleVisualFile(repo, ref, label),
      });
      if (!approved) validateAntiAiChecks(repo, asset.antiAiChecks, asset.assetId);
    }
  }
  return record;
}

/** 读取页面当前冻结原图；Figma 的额外状态只允许采用确认记录列明的来源。 */
function readApprovedImageSources(repo, work) {
  const path = verifySingleVisualFile(repo, work.visual.reviews?.V2, 'V2 目标确认');
  const approval = readJson(repo, path, 'V2 目标确认');
  return [approval.referenceTarget, ...(isFigmaApp(work) ? approval.approvedTargetRefs ?? [] : [])];
}

/** 技术成果和人的风格检查各有自己的证据，不能以生成成功推断审美通过。 */
export function validateGlobalBaseline(repo, work, { required = false } = {}) {
  // 对象在 V2 关联第 4 阶段冻结依据，离开 V2 时必须已有有效确认。
  if (work.visual && ['V1', 'V2'].includes(work.visual.stage) && !required && !work.globalVisualBaselineRef?.path) return;
  if (!work.globalVisualBaselineRef?.path) {
    if (required || work.visualBaselineRequired) throw new WorkflowError('当前工作项要求视觉基线但没有 globalVisualBaselineRef');
    return;
  }
  const record = readFrozenVisualBaseline(repo, work.globalVisualBaselineRef);
  if (record.schemaVersion !== VERSION || record.baselineId === undefined || record.projectId !== work.projectId || record.stack !== work.stack) throw new WorkflowError('视觉基线版本、项目或技术栈错绑');
  validateVisualResearch(repo, record, work.globalVisualBaselineRef);
  if (isWorld3D(work)) return validateWorld3DBaseline(repo, work, record);
  if (record.designRoute === 'world-3d') throw new WorkflowError('2D／UI 不得引用无图 3D 方向基线绕过图片候选');
  if (isFigmaApp(work)) {
    validateFigmaBaseline(repo, work, record);
    for (const candidate of record.candidates) validateQualityChecks(repo, candidate.qualityChecks, 'Figma 方向质量', { requirePass: false });
    const chosen = selectedFigmaCandidate(record);
    validateQualityChecks(repo, chosen.qualityChecks, '选定 Figma 方向质量', { requirePass: false });
    validateHumanReview(repo, record.selectionReviewRef, { objectId: record.baselineId, stage: 'BASELINE', purpose: 'visual-baseline', candidateId: record.selectedCandidateId, requireTarget: true, allowUnreviewedQuality: true });
    return;
  }
  // 推荐稿可单独确认，多稿比较时仍逐张核对证据与唯一身份。
  if (!Array.isArray(record.candidates) || record.candidates.length === 0) throw new WorkflowError('全局视觉基线至少需要一张候选');
  if (new Set(record.candidates.map((candidate) => candidate.candidateId)).size !== record.candidates.length) throw new WorkflowError('视觉候选必须各自有唯一身份');
  for (const candidate of record.candidates) {
    requireText(candidate.candidateId, '候选ID');
    requireNonEmptyFile(repo, candidate.path, '视觉候选');
    validateQualityChecks(repo, candidate.qualityChecks, `视觉候选 ${candidate.candidateId}.qualityChecks`, {
      requirePass: candidate.candidateId === record.selectedCandidateId,
    });
  }
  const chosen = record.candidates.filter((candidate) => candidate.candidateId === record.selectedCandidateId);
  if (chosen.length !== 1) throw new WorkflowError('视觉基线必须唯一选择候选');
  requireText(record.baselineId, 'Global Visual Baseline.baselineId');
  validateHumanReview(repo, record.selectionReviewRef, { objectId: record.baselineId, stage: 'BASELINE', purpose: 'visual-baseline', candidateId: record.selectedCandidateId, requireQuality: true, requireTarget: true });
}

/** 五项视觉质量维度均需明确 PASS 并附真实可读取的证据文件。 */
function validateQualityChecks(repo, checks, label, { requirePass = true } = {}) {
  if (!Array.isArray(checks) || checks.length !== ART_QUALITY_DIMENSIONS.length) throw new WorkflowError(`${label} 必须恰好包含五项视觉质量维度`);
  for (const dimension of ART_QUALITY_DIMENSIONS) {
    const check = checks.find((item) => item.dimension === dimension);
    if (!check || !['PASS', 'FAIL', 'NOT_RUN'].includes(check.status)) throw new WorkflowError(`${label} 缺少视觉维度状态 ${dimension}`);
    if (requirePass && check.status !== 'PASS') throw new WorkflowError(`${label}.${dimension} 尚未 PASS`);
    if (check.status === 'PASS' || check.evidenceRef) requireNonEmptyFile(repo, check.evidenceRef, `${label}.${dimension}.evidenceRef`);
  }
}

/** 核对 AI 图片审阅的查漏清单、适用理由与外部记录文件。 */
function validateAntiAiChecks(repo, checks, assetId) {
  if (!Array.isArray(checks) || checks.length !== ANTI_AI_DIMENSIONS.length) throw new WorkflowError(`${assetId} 必须逐项记录八项生成瑕疵检查`);
  for (const id of ANTI_AI_DIMENSIONS) {
    const check = checks.find((item) => item.id === id);
    if (!check || !['PASS', 'NOT_APPLICABLE'].includes(check.status)) throw new WorkflowError(`${assetId} 的 ${id} 检查尚未通过`);
    if (check.status === 'PASS') requireNonEmptyFile(repo, check.evidenceRef, `${assetId} ${id} 检查证据`);
    else requireText(check.reason, `${assetId} ${id} 不适用原因`);
  }
}

/** 图片、截图或命令输出需要非空，避免以空文件伪装有效证据。 */
function requireNonEmptyFile(repo, value, label) {
  const path = requireFile(repo, value, label);
  const size = statSync(repoPath(repo, path).absolute).size;
  if (size === 0) throw new WorkflowError(`${label} 是空文件：${path}`, 'EMPTY_EVIDENCE');
  return path;
}

/** 工作项可先完成本地准备，执行发布或关闭受保护工作项前仍需批准。 */
export function requiresProtectedActionApproval(work, to) {
  if (!work.action?.effects?.some((effect) => PROTECTED_ACTIONS.has(effect))) return false;
  return to === 'RELEASING' || to === 'COMPLETE';
}

/** 校验工作项阶段、对象类型、拷问、基线及审批的共同迁移边界。 */
export function assertTransitionInputs(repo, work, to, inspectFunctionSource) {
  // 已通过后仍可新送审一批集成证据，进入集成前不能跳过这次人工决定。
  if (to === 'INTEGRATING' && work.globalState === 'PASSED') assertEngineeringReviews(repo, work);
  if (GAME_STACKS.includes(work.stack) && work.workItemType === 'PROJECT' && !['INTAKE', 'BLOCKED', 'COMPLETE', 'RETURN'].includes(to)) {
    throw new WorkflowError('游戏项目阶段须通过 game-stage 命令推进');
  }
  if (work.workItemType === 'PROJECT' && !GAME_STACKS.includes(work.stack)
    && ['IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASING'].includes(to)) {
    throw new WorkflowError('产品项目须通过 advance_workshop_project_review 推进');
  }
  // 前置批次可先规划；实际进入生产后必须持续绑定已完成的冻结来源。
  if (['IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING', 'COMPLETE'].includes(to)) {
    assertProjectReady(repo, work, verifyFoundation);
    assertReleaseIntegration(repo, work, inspectFunctionSource);
    assertProductionDependencies(repo, work, inspectProductionDependencySource);
  } else if (work.workItemType !== 'PROJECT' && to !== 'BLOCKED') {
    // 早期允许准备草案，但不能对已过期的立项或最终集成给出继续推进指引。
    assertGameProjectBinding(repo, work);
    assertProductProjectReady(repo, work);
    assertReleaseIntegration(repo, work, inspectFunctionSource);
  }
  requireOneOf(to, Object.keys(TRANSITIONS).concat(['RETURN']), '目标全局状态');
  assertNoOpenGrilling(repo, work);
  validateGlobalBaseline(repo, work);
  assertVisualReuse(repo, work);
  if (requiresProtectedActionApproval(work, to) && !hasPreciseApproval(work)) {
    throw new WorkflowError('外部写入、设备、签名、上传、发布、付费或破坏性动作需要当前对象的明确用户批准引用', 'APPROVAL_REQUIRED');
  }
  if (to === 'RELEASE_APPROVAL_REQUIRED' && (!work.action?.effects?.includes('publish') || !work.action?.target)) {
    throw new WorkflowError('发布流程必须先绑定具体发布动作与目标；该状态会等待用户批准', 'APPROVAL_REQUIRED');
  }
  if (!WORK_STAGES.includes(work.stageId)) throw new WorkflowError('Work Item.stageId 无效');
  return to;
}

/** 复核接管方冻结计划、活动批次、原始验收记录及已签署的运行证据。 */
function inspectFoundationSuccessor(repo, work) {
  const pack = readBoundPackage(repo, work, false);
  const state = readJson(repo, `${work.evidenceRoot}/execution-state.json`, '接管单元执行状态');
  const implementing = work.globalState === 'IMPLEMENTING';
  validateExecutionState(repo, work, pack, state, { requireComplete: !implementing, historical: true });
  assertGates(work, implementing ? ['F0', 'F1', 'F2'] : ['F0', 'F1', 'F2', 'F3']);
  if (!implementing) {
    // 生产前批也会复验基础工程。仅沿本次反查的单一对象复用已验证的包，避免形成循环。
    successorPackages.set(work, pack);
    try {
      validateEvidence(repo, work, { requireEngineering: true, requireVisual: work.visual?.stage === 'V4' });
      assertModuleRuntime(repo, work, { historical: true });
    } finally { successorPackages.delete(work); }
  }
  return { pack, state };
}

/** 已完成基础工程仍须保有有效的执行记录与通过证据。 */
export function verifyFoundation(repo, work) {
  assertProductProjectReady(repo, work);
  assertFoundationVisual(repo, work, { validateGlobalBaseline });
  const { pack } = inspectExecution(repo, work, { requireComplete: true, foundationReuse: true });
  assertFoundationDesignPack(repo, work, pack);
  assertReadyToPass(repo, work);
}

/** F0-F3 通过才可越过生产实现阶段，F4 专用于明确受控副作用。 */
export function assertGates(work, gates) {
  const missing = gates.filter((gate) => !GATES.includes(gate) || work.gateStatus[gate] !== 'PASS');
  if (missing.length) throw new WorkflowError(`状态迁移缺少已通过的质量门：${missing.join(', ')}`, 'GATE_BLOCKED');
}

/** 独立设计提案和用户指定的专项审阅按对象核对真实记录。正式模块使用分组与运行验收，不为附加稿逐一建立拆解决定。 */
export function assertVisualReview(repo, work, stage, { historical = false } = {}) {
  if (['LAYOUT', 'V3'].includes(stage) && work.visual?.levelAssemblyRequired) {
    assertLevelAssemblyHandoff(repo, work, readModulePlan(repo, work, { historical }), { historical, verifyOutputs: stage === 'V3' });
  }
  if (!work.visual) return;
  if (isWorld2D(work)) validateWorld2DDesign(repo, work, { requireConfirmation: true });
  if (isWorld3D(work)) {
    assertWorld3DShape(work);
    const contract = validateWorld3DStage(repo, work, stage, { validateEvidence, validateAssetReview: assertAssetReview });
    // UI 目标沿原合同验收，工程包与原生回调始终绑定真实世界宿主。
    if (work.visual.hud !== undefined) validateWorldHud(repo, work, stage, {
      validateGlobalBaseline,
      validateDomainTarget: (root, _hud, target, phase) => validateDomainTarget(root, work, target, phase),
      validateAssetReview: (root, _hud, target) => assertAssetReview(root, work, target),
      manifest: ['ASSETS', 'V3'].includes(stage) ? validateEvidence(repo, work, { requireEngineering: true, requireVisual: stage === 'V3' }).manifest : undefined,
      visualCategories: stage === 'V3' ? loadProfile(repo, work.stack).evidenceRequirements.visual : undefined,
    });
    return contract;
  }
  if (work.workItemType === 'SCENE') {
    const manifest = ['ASSETS', 'V3'].includes(stage)
      ? validateEvidence(repo, work, { requireEngineering: true, requireVisual: stage === 'V3' }).manifest : undefined;
    const result = validateMultiVisualStage(repo, work, stage, {
      validateDomainTarget,
      validateAssetReview: assertAssetReview,
      validateReuseReview: validateSceneReuseReview,
      validateReuseCoverage: validateSceneReuseCoverage,
      manifest,
      visualCategories: stage === 'V3' ? loadProfile(repo, work.stack).evidenceRequirements.visual : undefined,
    });
    if (stage === 'LAYOUT' && !historical && isWorld2D(work) && work.visual.levelAssemblyRequired) {
      assertWorldReviewCards(repo, work);
    }
    return result;
  }
  const reviews = work.visual.reviews ?? {};
  // 页面和显示层也必须重新核对已确认目标及其派生图，不能只检查当前阶段的路径。
  if (['V2', 'LAYOUT', 'ASSETS', 'V3'].includes(stage)) assertSingleVisualIdentity(repo, work, stage);
  // 单目标也执行本栈真实领域合同；公共确认不能替代宿主与布局校验。
  validateSingleDomainTarget(repo, work, stage, { historical });
  if (stage === 'V2') {
    requireText(work.visual.candidateId, 'visual.candidateId');
    validateHumanReview(repo, reviews.V2, { objectId: work.visual.objectId, stage: 'V2', purpose: 'target', candidateId: work.visual.candidateId, requireTarget: true, requireQuality: !isFigmaApp(work), allowUnreviewedQuality: isFigmaApp(work) });
  }
  if (stage === 'LAYOUT' && !isFigmaApp(work)) {
    validateHumanReview(repo, reviews.LAYOUTDecomposition, { objectId: work.visual.objectId, stage: 'LAYOUT', purpose: 'decomposition', candidateId: work.visual.candidateId, requireTarget: true });
    validateHumanReview(repo, reviews.LAYOUTLayout, { objectId: work.visual.objectId, stage: 'LAYOUT', purpose: 'layout', candidateId: work.visual.candidateId, requireTarget: true });
  }
  if (stage === 'ASSETS') {
    const assetRecord = assertAssetReview(repo, work);
    validateEvidence(repo, work, { requireEngineering: true, requireVisual: false });
    verifySingleVisualFile(repo, reviews.ASSETS, 'ASSETS 确认记录');
    const review = validateHumanReview(repo, reviews.ASSETS, { objectId: work.visual.objectId, stage: 'ASSETS', purpose: 'imported-assets', candidateId: work.visual.candidateId });
    if (review.userMessageRef !== assetRecord.userMessageRef) throw new WorkflowError('ASSETS 阶段确认必须绑定资产评审已记录的用户消息');
  }
  if (stage === 'V3') {
    const assetRecord = assertAssetReview(repo, work);
    verifySingleVisualFile(repo, reviews.ASSETS, 'ASSETS 确认记录');
    const v3 = validateHumanReview(repo, reviews.ASSETS, { objectId: work.visual.objectId, stage: 'ASSETS', purpose: 'imported-assets', candidateId: work.visual.candidateId });
    if (v3.userMessageRef !== assetRecord.userMessageRef) throw new WorkflowError('ASSETS 阶段确认必须绑定资产评审已记录的用户消息');
    validateEvidence(repo, work, { requireEngineering: true, requireVisual: true });
    validateHumanReview(repo, reviews.V3, { objectId: work.visual.objectId, stage: 'V3', purpose: 'runtime-acceptance', candidateId: work.visual.candidateId });
  }
}

/** 验证单目标对象的人工确认、目标图和拆解确认链的实际文件身份。 */
function assertSingleVisualIdentity(repo, work, stage) {
  const names = stage === 'V2' ? ['V2'] : ['V2', ...(!isFigmaApp(work) ? ['LAYOUTDecomposition', 'LAYOUTLayout'] : []), ...(stage === 'V3' ? ['V3'] : [])];
  const reviews = work.visual.reviews ?? {};
  let frozenTarget = null;
  for (const name of names) {
    const path = reviews[name]?.path;
    if (!path) throw new WorkflowError(`${name} 尚未记录人工验收`);
    verifySingleVisualFile(repo, reviews[name], `${name} 确认记录`);
    const purpose = { V2: 'target', LAYOUTDecomposition: 'decomposition', LAYOUTLayout: 'layout', V3: 'runtime-acceptance' }[name];
    const review = validateHumanReview(repo, reviews[name], { objectId: work.visual.objectId, candidateId: work.visual.candidateId, stage: name.startsWith('LAYOUT') ? 'LAYOUT' : name, purpose, requireTarget: true, requireQuality: name === 'V2' && !isFigmaApp(work), allowUnreviewedQuality: name === 'V2' && isFigmaApp(work) });
    let expectedOwner = work.workItemId;
    if (review.workItemId !== work.workItemId && ['V2', 'LAYOUTDecomposition', 'LAYOUTLayout'].includes(name) && work.visual.reuse?.inheritedReviews?.includes(name)) {
      expectedOwner = resolveReuseOwner(repo, work, review.workItemId, name);
    }
    if (review.workItemId !== expectedOwner || review.targetId !== work.visual.objectId) throw new WorkflowError(`${name} 人工记录未绑定当前对象及工作项`);
    const currentTarget = verifySingleVisualFile(repo, review.referenceTarget, `${name} 目标图`);
    verifySingleVisualFile(repo, { path: review.targetRef }, `${name} 确认图`);
    if (name === 'V2') {
      if (repoPath(repo, review.targetRef).relative !== currentTarget) throw new WorkflowError('V2 确认图必须是冻结目标图');
      frozenTarget = review.referenceTarget;
    } else if (currentTarget !== repoPath(repo, frozenTarget.path).relative) {
      throw new WorkflowError(`${name} 未绑定 V2 冻结目标图`);
    }
    if (name === 'LAYOUTLayout') {
      const original = review.decompositionReviewRef;
      if (!original || repoPath(repo, original.path).relative !== repoPath(repo, reviews.LAYOUTDecomposition.path).relative) throw new WorkflowError('布局确认未绑定拆解确认');
      verifySingleVisualFile(repo, original, '拆解确认记录');
    }
  }
}

/** 对人工确认所指文件检查项目路径与非空内容。 */
function verifySingleVisualFile(repo, identity, label) {
  if (!identity?.path) throw new WorkflowError(label + ' 必须记录路径');
  const path = requireNonEmptyFile(repo, identity.path, label);
  if (!readFileSync(repoPath(repo, path).absolute).length) throw new WorkflowError(label + ' 文件为空');
  return path;
}

/** 根据当前门禁判定产品质量和证据是否允许完成。 */
export function assertReadyToPass(repo, work, { historical = false } = {}) {
  return withWorld3DModelReuse(() => assertReadyToPassInContext(repo, work, { historical }));
}

/** V4 开卡前重新验证全部机器前置。只允许缺少尚未产生的本次用户决定，不能代替验收。 */
export function assertExperienceReady(repo, work, { historical = false } = {}) {
  return inspectExperience(repo, work, historical);
}

/** 原卡可展示已送审的材料，但未登记的工程变化必须明确提示，不能作为通过凭据。 */
export function previewExperience(repo, work) {
  const warnings = [];
  const experience = inspectExperience(repo, work, false, (error) => {
    // 完整的工程差异仍由正式校验报告。避免长文件列表占满卡片，挤掉草稿输入区。
    if (error.code === 'CREATOR_RESOURCE_AUDIT') warnings.push('Cocos 资源审计未通过');
    else warnings.push(error.message.length > 130 ? '验证后工程内容已变化' : error.message);
  });
  const deliveryWarning = warnings.length
    ? warnings.join('，') + '。当前显示原送审版本，可编辑草稿，重新验证后才能提交。' : undefined;
  return { experience, deliveryWarning };
}

/** 只有预览入口能接收交付差异，其余证据、执行状态与生产完整性仍逐项核验。 */
function inspectExperience(repo, work, historical, reportChange) {
  if (currentModuleStage(work) !== 'V4') throw new WorkflowError('人工体验入口仅在 V4 可用');
  assertModuleRuntime(repo, work, { historical });
  try {
    inspectExecution(repo, work, { requireComplete: true, historical });
  } catch (error) {
    if (!reportChange || !(error instanceof WorkflowError) || error.code !== 'VERIFICATION_STALE') throw error;
    reportChange(error);
  }
  return withWorld3DModelReuse(() => assertReadyToPassInContext(repo, work, { historical, awaitingReview: true, reportChange }));
}

/** 同一次只读门禁共享模型来源核验；后续迁移仍重新读取来源及证据。 */
function assertReadyToPassInContext(repo, work, { historical = false, awaitingReview = false, reportChange } = {}) {
  // 立项和设计阶段只提醒，当前基础工程验收才要求依赖可定位，避免用今天的包状态改判历史证据。
  if (!historical && work.stack === 'unity' && work.workItemType === 'FOUNDATION') {
    const dependency = inspectUniTask(repo);
    if (['MISSING', 'UNVERIFIED', 'DECLARED'].includes(dependency.status)) throw new WorkflowError(dependency.warning);
  }
  if (!awaitingReview) assertEngineeringReviews(repo, work);
  assertGates(work, ['F0', 'F1', 'F2', 'F3']);
  const stage = currentModuleStage(work);
  if (stage && !['V3', 'V4'].includes(stage)) throw new WorkflowError('须完成 V2 生产后才能验证运行结果');
  const { manifest, pack } = validateEvidence(repo, work, { requireEngineering: true, requireVisual: Boolean(work.visual) });
  assertPublishSplash(repo, work, manifest);
  // 复读当前项目，不以计划声明或先前的通过结论替代真实引用检查。
  if (!historical) {
    try {
      assertCreatorResources(repo, work, pack, 'verify');
    } catch (error) {
      // 原稿预览仍执行审计并显示阻断原因。审批、重新送审、阶段推进和证据损坏均不得降级。
      if (!reportChange || !(error instanceof WorkflowError) || error.code !== 'CREATOR_RESOURCE_AUDIT') throw error;
      reportChange(error);
    }
  }
  validateProductionBatchEvidence(repo, work, manifest, { historical });
  const experience = stage && verifyModuleRun(repo, work, manifest, { historical, awaitingReview });
  validateGlobalBaseline(repo, work);
  assertFrozenFoundationData(repo, work);
  return experience;
}

/** 最终整项关闭必须完成所有用户可见对象的 V4 展示与人工验收。 */
export function assertFinalCompletion(repo, work, { historical = false } = {}) {
  if (isDesignProposal(work)) {
    if (work.visual.stage !== 'V2') throw new WorkflowError('仅设计提案只允许在 V2 完成，不代表工程或 V4 通过');
    assertStageReviews(repo, work, 'V2');
    assertGates(work, ['F0', 'F1']);
    validateGlobalBaseline(repo, work, { required: true });
    assertVisualReview(repo, work, 'V2');
    return;
  }
  if (currentModuleStage(work) && currentModuleStage(work) !== 'V4') throw new WorkflowError('最终关闭前必须到达 V4 审阅与定稿');
  assertReadyToPass(repo, work, { historical });
  if (work.workItemType === 'RELEASE') {
    if (work.releaseIntent === 'prepare') assertReleasePreparation(repo, work);
    else if (work.releaseIntent === 'publish') assertReleaseResult(repo, work);
    else throw new WorkflowError('RELEASE 工作项必须明确 releaseIntent=prepare|publish');
  }
}

/** 准备模式以独立材料证明发布就绪，不把准备记录等同于实际发布。 */
function assertReleasePreparation(repo, work) {
  const { manifest, pack } = validateEvidence(repo, work, { requireEngineering: true });
  const matches = manifest.items.filter((entry) => entry.category === 'release-preparation' && entry.status === 'PASS');
  if (matches.length !== 1) throw new WorkflowError('Evidence Manifest 必须唯一包含 PASS 的 release-preparation 结果', 'RELEASE_PREPARATION_REQUIRED');

  const resultPath = requireNonEmptyFile(repo, matches[0].path, 'Release Preparation');
  const result = readJson(repo, resultPath, 'Release Preparation');
  for (const [field, expected] of Object.entries({
    schemaVersion: VERSION, status: 'PASS', workItemId: work.workItemId,
    stack: work.stack, stageId: 'release',
  })) {
    if (result[field] !== expected) throw new WorkflowError(`Release Preparation.${field} 未绑定当前准备工作项`);
  }

  requireText(result.deliverablePath, 'Release Preparation.deliverablePath');
  requireText(result.evidencePath, 'Release Preparation.evidencePath');
  const deliverable = requireNonEmptyFile(repo, result.deliverablePath, '发布准备交付材料');
  const evidence = requireNonEmptyFile(repo, result.evidencePath, '发布准备检查证据');
  const evidenceRoot = repoPath(repo, work.evidenceRoot, 'Work Item.evidenceRoot').relative;
  const manifestPath = repoPath(repo, work.evidenceRef.path, 'Evidence Manifest').relative;
  const key = (path) => process.platform === 'win32' ? path.toLowerCase() : path;
  const reservedMaterials = new Set([key(resultPath), key(manifestPath)]);
  const workSource = getWorkSource(work);
  if (workSource) reservedMaterials.add(key(repoPath(repo, workSource, 'Work Item 源文件').relative));
  reservedMaterials.add(key(repoPath(repo, `${evidenceRoot}/execution-state.json`, '执行状态文件').relative));
  for (const path of collectReservedWorkPaths(work, repo)) {
    reservedMaterials.add(key(repoPath(repo, path, 'Work Item 保留引用').relative));
  }
  for (const unit of pack.executionUnits) {
    reservedMaterials.add(key(repoPath(repo, unit.resultPath, `executionUnits.${unit.unitId}.resultPath`).relative));
  }

  if (!pathMatch(deliverable, `${evidenceRoot}/**`) || !pathMatch(evidence, `${evidenceRoot}/**`)) {
    throw new WorkflowError('发布准备交付材料和检查证据都必须位于当前 evidenceRoot');
  }
  if (key(deliverable) === key(evidence) || reservedMaterials.has(key(deliverable)) || reservedMaterials.has(key(evidence))) {
    throw new WorkflowError('发布准备材料不能使用 Work Item、控制记录、manifest、机器执行状态或单元结果文件');
  }
}

/** 发布完成必须有绑定当前动作、目标、批准消息和实际结果材料的证据。 */
function assertReleaseResult(repo, work) {
  if (work.globalState !== 'RELEASING' && work.globalState !== 'COMPLETE') {
    throw new WorkflowError('RELEASE 工作项只能在记录 RELEASING 后完成');
  }
  if (!work.action?.effects?.includes('publish') || !hasPreciseApproval(work)) {
    throw new WorkflowError('发布结果缺少当前发布动作的精确用户批准', 'APPROVAL_REQUIRED');
  }
  const { manifest } = validateEvidence(repo, work, { requireEngineering: true });
  const item = manifest.items.find((entry) => entry.category === 'release-result' && entry.status === 'PASS');
  if (!item) throw new WorkflowError('Evidence Manifest 缺少当前 release-result 发布结果', 'RELEASE_RESULT_REQUIRED');
  const result = readJson(repo, item.path, 'Release Result');
  const approval = work.action.approval;
  for (const [field, expected] of Object.entries({
    schemaVersion: VERSION, status: 'PASS', workItemId: work.workItemId, stack: work.stack,
    stageId: work.stageId, actionId: work.action.actionId, target: work.action.target,
    userMessageRef: approval.userMessageRef,
    ...(work.finalIntegrationRef && { finalIntegrationPath: work.finalIntegrationRef.path }),
  })) {
    if (result[field] !== expected) throw new WorkflowError(`Release Result.${field} 未绑定当前已批准发布`);
  }
  requireText(result.releaseIdentifier, 'Release Result.releaseIdentifier');
  const resultEvidence = requireNonEmptyFile(repo, result.evidencePath, '发布完成证据');
  const evidenceRoot = repoPath(repo, work.evidenceRoot, 'Work Item.evidenceRoot').relative;
  if (!pathMatch(resultEvidence, `${evidenceRoot}/**`) || resultEvidence === repoPath(repo, item.path).relative) {
    throw new WorkflowError('发布完成证据必须是 evidenceRoot 中独立的非空文件');
  }
}
