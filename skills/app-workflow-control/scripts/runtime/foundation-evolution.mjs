import { AsyncLocalStorage } from 'node:async_hooks';
import { lstatSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { validateDeletedFiles } from './deletion-baseline.mjs';
import { isStandardFoundation } from './foundation-handoff.mjs';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { samePlanRef } from './module-plan.mjs';
import { productionIdentity } from './production-scope.mjs';
import { sameFoundationProject } from './project-baseline-reuse.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { readUnitDelivery } from './system-coverage.mjs';
import { assertOwnedPath, loadProfile, pathMatch, requireText, validateWork } from './validation.mjs';
import { bindWorkSource } from './work-source.mjs';

/** 仅在本次采集、登记或提交调用内识别提交者，并发工作项不能共享临时许可。 */
const submission = new AsyncLocalStorage();
/** 可接管基础业务文件的正式阶段 5 工作项类型。 */
const moduleTypes = ['MODULE', 'SCENE', 'PAGE', 'DISPLAY_LAYER'];

/** 限定待登记结果的入口和工作项，调用结束后恢复原有严格复验。 */
export function withFoundationSubmission(repo, workItem, target, run) {
  return submission.run({ repo, workItem: fileIdentityKey(repo, workItem), ...target }, run);
}

/** 接管方必须绑定当前基础工程对应的项目方案和视觉来源。 */
function sameArchitecture(repo, foundation, work) {
  if (!isStandardFoundation(foundation) || foundation.globalState !== 'COMPLETE'
    || work.stageId !== 'scene-production' || !moduleTypes.includes(work.workItemType)
    || work.workflowMode === 'light' || work.visual?.designIntent === 'proposal'
    || !sameFoundationProject(repo, foundation, work)) return false;
  // 非视觉模块无需消费视觉清单；一旦指定来源则不能借另一份基础工程的交付。
  if (!work.foundationVisualRef) return !work.visual || !foundation.foundationVisualRef;
  return samePlanRef(repo, foundation.foundationVisualRef, work.foundationVisualRef);
}

/** 仅取阶段 4 各单元实际登记的交付，目录声明不构成业务文件来源。 */
function foundationFiles(repo, work) {
  const files = new Map();
  for (const { work: source } of projectWorkItems(repo, work, ['FOUNDATION'])) {
    if (!sameArchitecture(repo, source, work)) continue;
    const pack = readJson(repo, source.implementationPackageRef?.path, '基础工程实施包');
    for (const unit of pack.executionUnits) {
      const result = readUnitDelivery(repo, source, unit);
      const uncertain = new Set((result.unattributedFiles ?? []).map(path => fileIdentityKey(repo, path)));
      for (const path of result.files) {
        const key = fileIdentityKey(repo, path);
        // 核查过的旁支改动不自动成为本工程可移交的业务文件。
        if (uncertain.has(key)) continue;
        if (!files.has(key) || unit.type === 'SHARED') files.set(key, unit.type);
      }
    }
  }
  return files;
}

/** 接管依据须精确到业务文件，授权来自工作项，单元路径提示不构成许可。 */
function changePath(repo, work, profile, value) {
  const normalized = assertOwnedPath(repo, work, profile, value);
  const key = fileIdentityKey(repo, normalized);
  if (normalized !== value || value.includes('*')
    || ['.workflow-control', '.agents', fileIdentityKey(repo, work.evidenceRoot)].some((root) => pathMatch(key, root))) {
    throw new WorkflowError(`foundationChanges 必须精确指定获准修改的业务文件：${value}`);
  }
  return key;
}

/** 计划和实施包都须明确声明更名、接管或有需求依据的移除。 */
export function assertFoundationChangePlan(repo, work, pack) {
  const units = pack.executionUnits.filter((unit) => unit.foundationChanges !== undefined);
  if (!units.length) return;
  const plan = work.planningRef && readJson(repo, work.planningRef.path, '冻结变更计划');
  const files = foundationFiles(repo, work);
  const profile = loadProfile(repo, work.stack);
  const seen = new Set();
  for (const unit of units) {
    const changes = unit.foundationChanges;
    if (!Array.isArray(changes) || !changes.length) throw new WorkflowError('foundationChanges 必须是非空数组');
    if (plan && !isDeepStrictEqual(plan.executionUnits.find((entry) => entry.unitId === unit.unitId)?.foundationChanges, changes)) {
      throw new WorkflowError('foundationChanges 与冻结计划来源不一致');
    }
    for (const change of changes) {
      if (!change || typeof change !== 'object' || Object.keys(change).some((key) => !['path', 'replacement', 'reason', 'removalRef'].includes(key))) {
        throw new WorkflowError('foundationChanges 条目包含无效字段');
      }
      requireText(change.reason, 'foundationChanges.reason');
      const key = changePath(repo, work, profile, change.path);
      if (!files.has(key)) throw new WorkflowError(`未找到同一方案的已完成基础工程交付：${change.path}`);
      if (seen.has(key)) throw new WorkflowError(`foundationChanges 重复声明：${change.path}`);
      seen.add(key);
      if (change.replacement !== null) {
        const next = changePath(repo, work, profile, change.replacement);
        if (key === next || change.removalRef !== undefined) throw new WorkflowError('基础文件更名须指定不同的替代文件且不填写移除依据');
        continue;
      }
      // 直接移除不能消灭共享能力，也不能拿工作项外任意文件充当需求依据。
      if (files.get(key) === 'SHARED') throw new WorkflowError('共享基础能力必须有替代交付');
      const refs = [pack.systemCoverage.requirementsRef, ...pack.systemCoverage.modules
        .filter((item) => item.implementationUnitIds.includes(unit.unitId)).flatMap((item) => item.designRefs)];
      if (!refs.some((ref) => isDeepStrictEqual(ref, change.removalRef))) throw new WorkflowError('移除基础文件须用 removalRef 引用当前冻结需求或本单元设计依据');
      productionIdentity(repo, change.removalRef, '基础文件移除依据');
    }
  }
}

/** 当前替代交付必须真实、非空、独立，且不能拿控制文件充数。 */
function assertReplacement(repo, change, protectedPaths) {
  if (change.replacement === null) return;
  const path = requireFile(repo, change.replacement, '基础文件替代交付');
  const stat = lstatSync(repoPath(repo, path).absolute);
  if (!stat.size || stat.nlink !== 1 || protectedPaths.some((item) => fileIdentityKey(repo, item) === fileIdentityKey(repo, path))) {
    throw new WorkflowError(`基础文件替代交付须为非空、无别名的独立业务文件：${path}`);
  }
}

/** 计划与实际删除必须双向对应，不能声明 A 却在结果中删除 B。 */
export function assertFoundationChangeResult(repo, work, unit, result, protectedPaths) {
  if (!unit.foundationChanges && (!result.deletedFiles?.length || work.stageId !== 'scene-production')) return;
  const changes = unit.foundationChanges ?? [];
  const deleted = new Set((result.deletedFiles ?? []).map((path) => fileIdentityKey(repo, path)));
  const delivered = new Set(result.files.map((path) => fileIdentityKey(repo, path)));
  const uncertain = new Set((result.unattributedFiles ?? []).map(path => fileIdentityKey(repo, path)));
  for (const change of changes) {
    // 发现差异只足以启动核查，不能把其他人的删除或替代文件记为本单元接管。
    if (uncertain.has(fileIdentityKey(repo, change.path)) || (change.replacement && uncertain.has(fileIdentityKey(repo, change.replacement)))) {
      throw new WorkflowError(`基础文件接管的变更归属尚未确认：${change.path}`);
    }
    if (!deleted.has(fileIdentityKey(repo, change.path))) throw new WorkflowError(`deletedFiles 未登记基础文件：${change.path}`);
    if (change.replacement !== null && !delivered.has(fileIdentityKey(repo, change.replacement))) {
      throw new WorkflowError(`files 未登记基础文件替代交付：${change.replacement}`);
    }
    assertReplacement(repo, change, protectedPaths);
  }
  if (deleted.size > changes.length) {
    const files = foundationFiles(repo, work);
    for (const key of deleted) {
      if (files.has(key) && !changes.some((change) => fileIdentityKey(repo, change.path) === key)) {
        throw new WorkflowError(`基础工程交付缺少事前 foundationChanges 声明：${key}`);
      }
    }
  }
}

/** 仅对本人当前活动批次开放登记窗口；正常状态检查或将来批次均不能预支 PASS。 */
function pendingSubmission(repo, path, work, pack, state, unit) {
  const target = submission.getStore();
  if (!target || target.repo !== repo || target.workItem !== fileIdentityKey(repo, path)
    || work.globalState !== 'IMPLEMENTING' || !state.activeBatch.includes(unit.unitId)) return false;
  // 同批并行成员可能同时已更名；每个成员都须有各自冻结的声明和实施前基线。
  return pack.executionUnits.some((item) => state.activeBatch.includes(item.unitId)
    && state.units.some((row) => row.unitId === item.unitId && row.status === 'PENDING')
    && (target.unitId === item.unitId || (target.resultPath && fileIdentityKey(repo, target.resultPath) === fileIdentityKey(repo, item.resultPath))));
}

/** 换代后只追溯本工作项曾通过的接管单元。快照内的历史列表不再递归展开。 */
function* successorVersions(repo, foundation) {
  for (const { path, work: current } of projectWorkItems(repo, foundation, moduleTypes)) {
    if (!sameArchitecture(repo, foundation, current)) continue;
    if (current.implementationPackageRef?.path && ['IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'COMPLETE'].includes(current.globalState)) {
      yield { path, work: current };
    }
    for (const event of current.transitionHistory ?? []) {
      const ref = event?.foundationChangeRef;
      // 当前执行轮次按实时状态核验，不能借用同轮的快照规避阶段门。
      if (!ref || ref.path?.startsWith(current.evidenceRoot + '/')) continue;
      const snapshot = readJson(repo, productionIdentity(repo, ref, '基础文件接管快照'));
      const before = snapshot?.work;
      if (!before?.implementationPackageRef?.path || before.implementationPackageRef.path === current.implementationPackageRef?.path
        || before.globalState !== 'IMPLEMENTING' || !Number.isInteger(before.revision) || before.revision >= current.revision
        || event.revision !== before.revision || ref.path !== before.evidenceRoot + '/foundation-change-' + before.revision + '.json'
        || !current.evidenceRoot.startsWith(before.evidenceRoot + '-return-')
        || ['workItemId', 'projectId', 'stack', 'workItemType'].some((field) => before[field] !== current[field])
        || ['objectId', 'hostId', 'layerType'].some((field) => before.visual?.[field] !== current.visual?.[field])
        || !sameArchitecture(repo, foundation, before)) throw new WorkflowError('基础文件接管快照未绑定当前工作项与原执行轮次');
      yield { path, work: before, snapshot };
    }
  }
}

/** 旧执行状态会随同批其他单元更新，只复用当次提交时冻结的包、结果和原始命令输出。 */
function assertSuccessorSnapshot(repo, work, unit, snapshot) {
  const result = readJson(repo, unit.resultPath, '接管单元结果');
  const paths = [work.implementationPackageRef.path, unit.resultPath, ...result.commandOutputs.map((item) => item.outputFile)];
  if (!Array.isArray(snapshot.files) || snapshot.files.length !== paths.length
    || paths.some((path, index) => snapshot.files[index]?.path !== path)) throw new WorkflowError('基础文件接管快照缺少原实施包、结果或命令输出');
  for (const ref of snapshot.files) productionIdentity(repo, ref, '历史接管证据');
}

/** 仅对确已消失的阶段 4 普通文件，从同一架构的阶段 5 结果反查其去向。 */
export function assertFoundationSuccessor(repo, foundation, owner, file, inspectSuccessor) {
  const key = fileIdentityKey(repo, file);
  for (const { path, work, snapshot } of successorVersions(repo, foundation)) {
    // 无关模块不参与授权，也不因其计划文件损坏而误判为本文件的接管方。
    let candidate;
    try { candidate = readJson(repo, work.implementationPackageRef.path, '接管实施包'); }
    catch { continue; }
    if (!Array.isArray(candidate?.executionUnits) || !candidate.executionUnits.some((unit) => Array.isArray(unit?.foundationChanges)
      && unit.foundationChanges.some((item) => typeof item?.path === 'string' && fileIdentityKey(repo, item.path) === key))) continue;
    validateWork(work, { repo });
    const { pack, state } = inspectSuccessor(repo, bindWorkSource(work, path));
    for (const unit of pack.executionUnits) {
      const change = unit.foundationChanges?.find((item) => fileIdentityKey(repo, item.path) === key);
      if (!change || (owner.type === 'SHARED' && change.replacement === null) || (snapshot && snapshot.unitId !== unit.unitId)) continue;
      // PASS 已由执行状态检查逐项复验；未提交时仍须有真实的删除基线和替代文件。
      if (state.units.find((row) => row.unitId === unit.unitId).status === 'PASS') {
        if (snapshot) assertSuccessorSnapshot(repo, work, unit, snapshot);
        return;
      }
      if (snapshot || !pendingSubmission(repo, path, work, pack, state, unit)) continue;
      assertReplacement(repo, change, []);
      validateDeletedFiles(repo, work, pack, unit, [file], loadProfile(repo, work.stack), [],
        { deliveredFiles: change.replacement ? [change.replacement] : [] });
      return;
    }
  }
  throw new WorkflowError(`基础工程交付文件不存在，缺少有效的阶段 5 接管或移除记录：${file}`, 'NOT_FOUND');
}
