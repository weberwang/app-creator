import { addLevelRequirements, verifyLevelRuns } from './level-runs.mjs';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { matchesProductionSource, productionIdentity, validateProductionScope } from './production-scope.mjs';
import { registeredProjects } from './project-presence.mjs';
import { getWorkSource } from './work-source.mjs';
import { isWorld3D, world3dScopeIds, collectWorld3DReferences } from './world3d-contract.mjs';
import { isWorld2D, collectSceneDesignReferences } from './scene-design-contract.mjs';
import { collectWorldHudReferences } from './world3d-hud.mjs';
import { collectSampleReferences, collectSampleControlReferences } from './production-samples.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { collectVisualResearchPaths } from './visual-research.mjs';
import { moduleDesignDecisionPaths } from './grilling-design.mjs';

/** 规范化项目相对路径，避免 Windows 大小写差异改变证据身份。 */
function evidencePath(repo, path) {
  const { absolute, relative } = repoPath(repo, path, '生产覆盖证据路径');
  return { absolute, key: process.platform === 'win32' ? relative.toLowerCase() : relative };
}

/** 仅比较路径时沿用原始证据的身份规则。 */
function pathKey(repo, path) {
  return evidencePath(repo, path).key;
}

/** 将集合排序比较，确保顺序调整不会虚构缺失或重复覆盖。 */
function equalIds(actual, expected) {
  return Array.isArray(actual) && new Set(actual).size === actual.length && JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
}

/** 将同一真实用例负责的步骤、状态、对象及转移合并，避免重复强制执行。 */
function addCase(cases, caseId, objectIds, stateIds, stepId, transition) {
  const current = cases.get(caseId) ?? { objectIds: new Set(), stateIds: new Set(), stepIds: new Set(), transitions: new Map(), paths: new Map() };
  objectIds.forEach((id) => current.objectIds.add(id));
  stateIds.forEach((id) => current.stateIds.add(id));
  if (stepId) current.stepIds.add(stepId);
  if (transition) current.transitions.set(transition.transitionId, { transitionId: transition.transitionId, fromStateId: transition.fromStateId, toStateId: transition.toStateId });
  cases.set(caseId, current);
}

/** 从事先冻结的总范围推导本批或完整组合的必要行为，不从结果反推范围。 */
function expectedCases(result, { batch, objectId, includeLevels = true } = {}) {
  const cases = new Map();
  const stepIds = batch ? batch.stepIds : [...result.steps.keys()];
  const transitionIds = batch ? batch.transitionIds : [...result.transitions.keys()];
  for (const id of stepIds) {
    const step = result.steps.get(id);
    if (objectId && !step.objectIds.includes(objectId)) continue;
    addCase(cases, step.caseId, step.objectIds, step.stateIds, step.stepId, null);
  }
  for (const id of transitionIds) {
    const transition = result.transitions.get(id);
    const stateIds = [...new Set([transition.fromStateId, transition.toStateId])];
    const objectIds = [...new Set(stateIds.map((stateId) => result.states.get(stateId).objectId))];
    if (objectId && !objectIds.includes(objectId)) continue;
    addCase(cases, transition.caseId, objectIds, stateIds, null, transition);
  }
  const pathIds = batch ? batch.pathIds ?? [] : [...result.paths.keys()];
  for (const id of pathIds) {
    const path = result.paths.get(id);
    const steps = path.stepIds.map((stepId) => result.steps.get(stepId));
    const objectIds = [...new Set(steps.flatMap((step) => step.objectIds))];
    if (objectId && !objectIds.includes(objectId)) continue;
    const stateIds = [...new Set(steps.flatMap((step) => step.stateIds))];
    for (const stepId of path.stepIds) addCase(cases, path.caseId, objectIds, stateIds, stepId, null);
    cases.get(path.caseId).paths.set(path.pathId, [...path.stepIds]);
  }
  // 只按已确认的首批和后续增量分配内容。最终重跑时，同一用例须覆盖各批交付的并集。
  if (result.contentPlan) {
    for (const current of batch ? [batch] : result.batches.values()) {
      for (const [caseId, ids] of result.contentPlan.get(current.batchId)?.cases ?? []) {
        const expected = cases.get(caseId);
        if (!expected) continue; // 单对象验收不承担同批其他对象的独立行为。
        expected.contentIds ??= new Set();
        for (const id of ids) expected.contentIds.add(id);
      }
    }
  }
  // 多批可以复用同一用例。批次验收只核对本批，最终集成按用例合并所有关卡。
  if (includeLevels) {
    for (const current of batch ? [batch] : result.batches.values()) {
      const content = current.levelContent;
      if (!content) continue;
      const expected = cases.get(content.caseId);
      if (!expected) throw new WorkflowError(`关卡批次 ${current.batchId} 缺少适用的验收用例`);
      addLevelRequirements(expected, result, current);
    }
  }
  return cases;
}

/** 控制记录和确认材料不能作为运行原始输出重复登记。 */
function reservedEvidencePaths(repo, work) {
  const paths = [];
  const add = (value) => { if (typeof value === 'string' && value.trim()) paths.push(value); };
  add(getWorkSource(work));
  for (const key of ['modulePlanRef', 'modulePlanDecisionRef', 'moduleAcceptanceRef', 'moduleRunRef', 'productionGroupsRef', 'evidenceRef', 'implementationPackageRef', 'planningRef', 'productionScopeRef', 'integrationScopeRef', 'integrationEvidenceRef', 'globalVisualBaselineRef', 'assetReviewRef', 'grillingRef']) add(work[key]?.path);
  if (work.evidenceRoot) {
    add(`${work.evidenceRoot}/manifest.json`);
    add(`${work.evidenceRoot}/execution-state.json`);
  }
  for (const dependency of work.productionDependencies ?? []) add(dependency.workItemRef?.path);
  // 样本控制记录、样本引用和执行结果路径使用同一份实施包。
  const packPath = work.implementationPackageRef?.path;
  const pack = packPath && existsSync(repoPath(repo, packPath).absolute) ? readJson(repo, packPath, '实施包') : undefined;
  for (const path of collectSampleControlReferences(repo, work, pack)) add(path);
  const visual = work.visual;
  for (const key of ['coverageRef', 'integrationEvidenceRef', 'functionBaselineRef', 'modulePlanRef', 'displayPlanDraftRef', 'displayPlanReviewRef', 'moduleDesignRef', 'moduleDesignReviewRef', 'moduleRuntimeRef', 'versionDesignSnapshotRef', 'modelBaselineRef', 'modelProductionBasisRef', 'sceneDesignRef', 'domainEvidenceRef', 'levelAssemblyRef', 'levelAssemblySnapshotRef']) add(visual?.[key]?.path);
  if (visual?.displayPlanReviewRef?.path) add(readJson(repo, visual.displayPlanReviewRef.path, 'V2 显示清单确认').targetRef);
  const definition = validateProductionScope(repo, work);
  for (const { ref } of definition?.levelOrigins?.values() ?? []) add(ref.path);
  const versionVisual = definition?.scope.versionVisual;
  if (versionVisual) {
    versionVisual.workItemPaths.forEach(add);
  }
  for (const ref of Object.values(visual?.reviews ?? {})) add(ref?.path);
  for (const path of [
    ...collectVisualResearchPaths(repo, work.globalVisualBaselineRef),
    ...collectVisualResearchPaths(repo, visual?.hud?.globalVisualBaselineRef),
    ...moduleDesignDecisionPaths(repo, work),
  ]) add(path);
  const controlReferences = [...collectWorldHudReferences(repo, work), ...collectSampleReferences(repo, work, pack)];
  if (isWorld3D(work) || isWorld2D(work)) controlReferences.push(...(isWorld3D(work) ? collectWorld3DReferences(repo, work) : collectSceneDesignReferences(repo, work)));
  if (controlReferences.length) {
    // 嵌套审查、确认和观测封套不能再登记成原始日志，真实引擎原始输出仍可复用。
    for (const path of controlReferences) {
      try {
        const absolute = repoPath(repo, path).absolute;
        // 控制记录不限扩展名；大场景和模型不在这里整份解析，控制封套的上限由遍历器校验。
        if (!existsSync(absolute) || statSync(absolute).size > 5 * 1024 * 1024) continue;
        const value = readJson(repo, path, '空间引用');
        if (isProductionControlValue(value)) add(path);
      } catch { /* 缺失记录由对应阶段门拒绝，不能扩大原始证据授权。 */ }
    }
  }
  for (const key of ['globalVisualBaselineRef', 'coverageRef', 'integrationEvidenceRef']) add(visual?.hud?.[key]?.path);
  for (const target of [...(visual?.targets ?? []), ...(visual?.hud?.targets ?? [])]) {
    for (const key of ['referenceTarget', 'domainEvidenceRef', 'assetReviewRef']) add(target[key]?.path);
    for (const ref of Object.values(target.reviews ?? {})) add(ref?.path);
  }
  for (const unit of pack?.executionUnits ?? []) add(unit.resultPath);
  return paths;
}

/** 空间、样本与人工决定只说明控制事实，不能充当独立运行原始输出。 */
function isProductionControlValue(value) {
  return value?.schemaVersion === '1.0' && Boolean(
    ['world-2d', 'world-3d'].includes(value.designRoute) ||
    ['scene-design-review', 'world-3d-design-review', 'production-sample'].includes(value.kind) ||
    value.subjectRef || value.commandEvidenceRef || (value.userMessageRef && (value.decision || value.humanStatus)) ||
    [2, 3].includes(value.dimension) || Array.isArray(value.models),
  );
}

/** 识别完整控制记录结构，同时保留普通 JSON 应用日志和命令输出。 */
function isControlRecord(path) {
  const fd = openSync(path, 'r');
  const prefix = Buffer.alloc(256);
  let length;
  try { length = readSync(fd, prefix, 0, prefix.length, 0); } finally { closeSync(fd); }
  if (!prefix.subarray(0, length).toString('utf8').trimStart().startsWith('{')) return false;
  let value;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch { return false; }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== '1.0' || typeof value.workItemId !== 'string') return false;
  const work = typeof value.globalState === 'string' && typeof value.workItemType === 'string' && typeof value.projectId === 'string';
  const manifest = Array.isArray(value.items) && typeof value.implementationPackageRef === 'string' && typeof value.stack === 'string';
  const execution = typeof value.implementationPackageRef === 'string' && Array.isArray(value.units) && value.executionPlan && typeof value.executionPlan === 'object';
  const result = typeof value.implementationPackageRef === 'string' && typeof value.unitId === 'string' && Number.isInteger(value.sequence) && Array.isArray(value.files) && Array.isArray(value.commandOutputs);
  return Boolean(work || manifest || execution || result || isProductionControlValue(value));
}

/** 同一批次的用例共用控制记录和清单，只在本轮同步核验内建立索引。 */
function evidenceIndex(repo, work, manifest, excludedPaths) {
  const reserved = new Set();
  const identities = new Set();
  for (const item of new Set([...excludedPaths, ...reservedEvidencePaths(repo, work)])) {
    const { absolute, key } = evidencePath(repo, item);
    reserved.add(key);
    // 硬链接也属于同一控制记录。Windows 文件 ID 可能超过安全整数范围。
    const file = statSync(absolute, { bigint: true, throwIfNoEntry: false });
    if (file?.isFile()) identities.add(`${file.dev}:${file.ino}`);
  }
  const passed = new Set();
  for (const item of manifest.items) {
    if (item?.status === 'PASS' && typeof item.path === 'string') passed.add(pathKey(repo, item.path));
  }
  return { root: `${pathKey(repo, work.evidenceRoot)}/`, reserved, identities, passed };
}

/** 每条引用仍独立核验摘要、当前文件身份及控制记录结构。 */
function rawEvidence(repo, index, ref, label) {
  const path = productionIdentity(repo, ref, label);
  const { absolute, key } = evidencePath(repo, path);
  const actual = statSync(absolute, { bigint: true });
  const conflicts = index.reserved.has(key) || index.identities.has(`${actual.dev}:${actual.ino}`);
  if (!key.startsWith(index.root) || conflicts || isControlRecord(absolute)) throw new WorkflowError(`${label}必须位于当前证据目录并独立于控制记录`);
  if (!index.passed.has(key)) throw new WorkflowError(`${label}必须列入当前 PASS 证据清单`);
}

/** 核对步骤及实际转移身份；原始输出仍须由执行者如实提供。 */
function validateCase(repo, work, index, actual, expected, label, levelCheck) {
  if ((expected.contentIds || actual?.contentIds !== undefined) &&
      (!expected.contentIds || !equalIds(actual?.contentIds, expected.contentIds))) {
    throw new WorkflowError(`${label} 的 contentIds 遗漏、重复或超出本轮确认范围`);
  }
  // 有机器逐关结果时直接推导覆盖，额外提供的汇总也必须与实际范围一致。
  if (actual?.levelIds !== undefined && (!expected.levelIds || !equalIds(actual.levelIds, expected.levelIds))) {
    throw new WorkflowError(`${label} 的关卡 levelIds 遗漏、重复或超出冻结范围`);
  }
  if (!actual || !equalIds(actual.stepIds, expected.stepIds) || !equalIds(actual.stateIds, expected.stateIds)) throw new WorkflowError(`${label}的步骤或状态覆盖与冻结范围不一致`);
  if (!Array.isArray(actual.transitions) || actual.transitions.length !== expected.transitions.size) throw new WorkflowError(`${label}缺少实际状态转移`);
  const seen = new Set();
  for (const transition of actual.transitions) {
    const wanted = expected.transitions.get(transition?.transitionId);
    if (!wanted || seen.has(transition.transitionId) || transition.fromStateId !== wanted.fromStateId || transition.toStateId !== wanted.toStateId) throw new WorkflowError(`${label}的状态转移身份或前后状态不匹配`);
    seen.add(transition.transitionId);
  }
  const paths = actual.paths ?? [];
  if (!Array.isArray(paths) || paths.length !== expected.paths.size) throw new WorkflowError(`${label}缺少业务路径运行顺序`);
  const pathIds = new Set();
  for (const path of paths) {
    const ordered = expected.paths.get(path?.pathId);
    if (!ordered || pathIds.has(path.pathId) || !Array.isArray(path.stepIds) || JSON.stringify(path.stepIds) !== JSON.stringify(ordered)) throw new WorkflowError(`${label}的路径步骤顺序或重复次数不匹配`);
    pathIds.add(path.pathId);
  }
  rawEvidence(repo, index, actual.evidenceRef, `${label}原始输出`);
  if (expected.levelScenes) verifyLevelRuns(repo, work, actual.evidenceRef, expected, levelCheck.caseId, levelCheck);
}

/** 跨模块功能来源必须逐行为证明本批当前对象的步骤、状态、转移与路径。 */
export function validateVersionFunctionCoverage(repo, work, definition, verified) {
  const batch = definition.batches.get(work.productionBatchId);
  if (!batch) throw new WorkflowError('版本功能来源缺少当前生产批次');
  // 共享功能的早期验证不承担未来正式关卡的交付。
  const expected = expectedCases(definition, { batch, objectId: work.visual.objectId, includeLevels: false });
  if (!expected.size) throw new WorkflowError('版本功能来源未声明当前对象的必要行为');
  for (const [caseId, wanted] of expected) {
    const result = verified.find((entry) => entry.caseId === caseId);
    const dependency = work.visual.functionDependencies.find((entry) => entry.caseId === caseId);
    if (!result || !dependency) throw new WorkflowError(`版本功能依赖缺少必要行为 ${caseId}`);
    if (!equalIds(result.objectIds, [...wanted.objectIds])) throw new WorkflowError(`版本功能依赖 ${caseId} 的对象覆盖不匹配`);
    const source = readJson(repo, dependencyPath(repo, dependency.workItemRef.path), '功能来源工作项');
    if (source.workItemId !== result.workItemId) throw new WorkflowError(`版本功能依赖 ${caseId} 的来源已变化`);
    const manifest = readJson(repo, source.evidenceRef.path, '功能来源证据清单');
    const evidence = readJson(repo, dependencyPath(repo, result.evidenceRef.path), '功能行为证据');
    const index = evidenceIndex(repo, source, manifest, [result.evidenceRef.path]);
    validateCase(repo, source, index, evidence.production, wanted, `版本功能行为 ${caseId}`);
  }
}

/** 核对本批当前实施包及 V1/V3 的实际覆盖，V2 不要求未来运行结果。 */
export function validateProductionBatchEvidence(repo, work, manifest, { historical = false } = {}) {
  const result = validateProductionScope(repo, work);
  if (!result || !result.batch) return;
  if (work.visual && !['V1', 'V3', 'V4'].includes(work.visual.stage)) return;
  // V1 可验证局部风险，整批实际覆盖在 V3 核对。
  if (work.visual?.stage === 'V1' && work.visual.modulePlanRef) return;
  if (!work.visual && !['MODULE', 'INTEGRATION'].includes(work.workItemType)) return;
  if (!manifest || !Array.isArray(manifest.items)) throw new WorkflowError('生产批次缺少证据清单');
  const records = manifest.items.filter((item) => item?.category === 'production-coverage' && item.status === 'PASS');
  if (records.length !== 1) throw new WorkflowError('生产批次必须提供唯一 PASS 的 production-coverage 证据');
  const recordPath = repoPath(repo, records[0].path, '生产批次覆盖记录').relative;
  const root = `${pathKey(repo, work.evidenceRoot)}/`;
  if (!pathKey(repo, recordPath).startsWith(root)) throw new WorkflowError('生产批次覆盖记录必须位于当前证据目录');
  const coverage = readJson(repo, recordPath, '生产批次覆盖记录');
  for (const [key, expected] of Object.entries({ schemaVersion: '1.0', scopeId: result.scope.scopeId, workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, productionBatchId: work.productionBatchId, status: 'PASS' })) {
    if (coverage[key] !== expected) throw new WorkflowError(`生产批次覆盖记录 ${key} 与工作项不匹配`);
  }
  if (!work.implementationPackageRef?.path || !coverage.implementationPackageRef || pathKey(repo, coverage.implementationPackageRef) !== pathKey(repo, work.implementationPackageRef.path)) throw new WorkflowError('生产批次覆盖记录未绑定当前实施包');
  if (work.visual ? coverage.visualStage !== (work.visual.stage === 'V4' ? 'V3' : work.visual.stage) : coverage.visualStage !== undefined) throw new WorkflowError('生产批次覆盖记录的视觉阶段不匹配');
  const expected = expectedCases(result, { batch: result.batch, objectId: work.visual?.objectId, includeLevels: work.visual?.stage !== 'V1' });
  if (!expected.size || !Array.isArray(coverage.cases) || coverage.cases.length !== expected.size) throw new WorkflowError('生产批次覆盖记录未覆盖本批必要行为');
  const seen = new Set();
  const index = evidenceIndex(repo, work, manifest, [recordPath]);
  for (const actual of coverage.cases) {
    const wanted = expected.get(actual?.caseId);
    if (!wanted || seen.has(actual.caseId) || !equalIds(actual.objectIds, wanted.objectIds)) throw new WorkflowError('生产批次行为或对象覆盖不匹配');
    seen.add(actual.caseId);
    validateCase(repo, work, index, actual, wanted, `生产批次行为 ${actual.caseId}`, { caseId: actual.caseId, historical });
  }
}

/** 从正式显示分组及已装配的领域目标归并场景覆盖，多个关卡共享目标时只计一次。 */
function sceneTargets(repo, source) {
  const declared = isWorld3D(source) ? world3dScopeIds(repo, source)
    : (source.visual?.targets ?? []).map(target => target.targetId);
  const targets = new Set(declared);
  if (targets.size !== declared.length) throw new WorkflowError('场景目标不得重复');
  if (source.productionGroupsRef) {
    const file = productionIdentity(repo, source.productionGroupsRef, '最终场景生产分组');
    const data = readJson(repo, file, '最终场景生产分组');
    if (data.workItemId !== source.workItemId || !Array.isArray(data.groups)) throw new WorkflowError('最终场景生产分组未绑定当前来源');
    for (const group of data.groups) {
      if (!['world', 'ui', 'hud'].includes(group.kind) || !group.stateIds?.length || !Array.isArray(group.targetIds)) continue;
      for (const id of group.targetIds) targets.add(id);
    }
  }
  return [...targets];
}

/** 在执行前核对最终集成范围与事先冻结的生产总范围。 */
export function validateProductionIntegrationScope(repo, work, integrationScope) {
  const result = validateProductionScope(repo, work);
  if (!result) {
    // Node.js 的来源是无视觉 MODULE，由最终集成的模块清单冻结实施包、证据和交付文件。
    if (work.stack !== 'nodejs' && work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final' && registeredProjects(repo, work).length) {
      throw new WorkflowError('已登记项目的最终集成必须绑定生产总范围');
    }
    return null;
  }
  if (work.workItemType !== 'INTEGRATION' || work.integrationPurpose !== 'final') throw new WorkflowError('生产总范围的整体检查只能用于最终集成');
  const frozen = integrationScope.productionScopeRef;
  if (!frozen?.path || frozen.sha256 !== work.productionScopeRef.sha256 || pathKey(repo, frozen.path) !== pathKey(repo, work.productionScopeRef.path)) throw new WorkflowError('最终集成范围未绑定当前冻结的生产总范围');
  const expectedCasesMap = expectedCases(result);
  const scopeObjects = new Map(integrationScope.objects.map((entry) => [entry.objectId, entry]));
  for (const object of result.objects.values()) {
    const sourceEntry = scopeObjects.get(object.objectId);
    if (!sourceEntry) throw new WorkflowError(`最终集成缺少生产对象 ${object.objectId}`);
    const sourcePath = productionIdentity(repo, sourceEntry.workItemRef, `生产对象 ${object.objectId} 工作项`);
    const source = readJson(repo, sourcePath, '生产对象当前工作项');
    if (source.projectId !== work.projectId || source.stack !== work.stack || source.workItemType !== object.workItemType || source.visual?.objectId !== object.objectId) throw new WorkflowError(`生产对象 ${object.objectId} 与当前工作项不一致`);
    if (object.workItemType === 'DISPLAY_LAYER' && (source.visual.hostId !== object.hostId || source.visual.layerType !== object.layerType)) throw new WorkflowError(`生产对象 ${object.objectId} 的宿主或类型与总范围不一致`);
    if (!matchesProductionSource(repo, work, source, result)) throw new WorkflowError(`生产对象 ${object.objectId} 未绑定当前冻结的生产总范围`);
    if (object.workItemType === 'SCENE' && !equalIds(sceneTargets(repo, source), object.targetIds)) throw new WorkflowError(`生产对象 ${object.objectId} 的累计目标未覆盖总范围`);
  }
  const scopeCases = new Map(integrationScope.cases.map((entry) => [entry.caseId, entry]));
  for (const [caseId, wanted] of expectedCasesMap) {
    const entry = scopeCases.get(caseId);
    if (!entry || [...wanted.objectIds].some((id) => !entry.objectIds?.includes(id))) throw new WorkflowError(`最终集成缺少生产行为 ${caseId} 或其必要对象`);
  }
  return { result, expectedCasesMap };
}

/** 在最终组合中对照预先冻结的总范围，拒绝遗漏对象、目标、步骤或状态转移。 */
export function validateProductionIntegration(repo, work, integrationScope, manifest) {
  const checked = validateProductionIntegrationScope(repo, work, integrationScope);
  if (!checked) return;
  const { expectedCasesMap } = checked;
  const evidence = readJson(repo, productionIdentity(repo, work.integrationEvidenceRef, '最终集成回归证据'), '最终集成回归证据');
  const casePaths = (evidence.cases ?? []).map((item) => item?.evidenceRef?.path).filter(Boolean);
  const index = evidenceIndex(repo, work, manifest, [work.integrationEvidenceRef.path, ...casePaths]);
  for (const [caseId, wanted] of expectedCasesMap) {
    const entry = evidence.cases?.find((item) => item.caseId === caseId);
    if (!entry) throw new WorkflowError(`最终集成缺少生产行为 ${caseId} 的实际结果`);
    const path = productionIdentity(repo, entry.evidenceRef, `生产行为 ${caseId} 实际记录`);
    const actual = readJson(repo, path, `生产行为 ${caseId} 实际记录`);
    validateCase(repo, work, index, actual.production, wanted, `最终生产行为 ${caseId}`, { caseId });
  }
}
