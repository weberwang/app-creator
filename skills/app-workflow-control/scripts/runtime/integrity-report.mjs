import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { groupChangeScope, groupSourcePaths } from './change-groups.mjs';
import { engineeringScope, relatedChanges } from './change-peers.mjs';
import { VISUAL_STAGES } from './constants.mjs';
import { fileIdentityKey, readJson, repoPath, withInspectionPaths, WorkflowError } from './io.mjs';
import { currentModuleStage, readProduction } from './module-production.mjs';
import { assertExperienceReady } from './artifacts.mjs';
import { withProductionDependencyInspection } from './production-dependency-inspector.mjs';
import { diagnoseProductionIntegrity } from './production-integrity.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { inspectFunctionSource, loadWork } from './workflow.mjs';
import { withWorld3DFileSnapshots } from './world3d-file-snapshots.mjs';

/** 仅列举活动目录本层，损坏或非常规的 JSON 也须单独列出，不能静默丢失。 */
function workPaths(repo, workItem) {
  if (workItem !== undefined) return [repoPath(repo, workItem, '--work-item').relative];
  const directory = '.workflow-control/work-items';
  const { absolute } = repoPath(repo, directory);
  if (!existsSync(absolute)) return [];
  if (!lstatSync(absolute).isDirectory()) throw new WorkflowError('工作项目录必须为普通目录');
  return readdirSync(absolute).filter(name => /\.json$/i.test(name)).sort().map(name => directory + '/' + name);
}

/** 诊断建议不具有回退、重置、重签或执行授权。 */
const repairs = {
  V1: '核对原方案、对象范围和确认依据，补齐缺失条目后仅重审受影响的方案。',
  V2: '核对已确认的方案与冻结分组，补齐受影响的设计和分组映射。',
  V3: '核对受影响组及其依赖，补测缺失的行为、状态和工程证据。',
  V4: '用本轮可追溯的运行证据重新提交受影响对象，等待用户确认。',
};

/** 在制工作项只复核已跨过的关口，避免严格模式将当前批次待实施或待确认的内容列成缺口。 */
function inspectFrozenPhases(repo, work, completed, issues) {
  const stage = currentModuleStage(work);
  if (!['V2', 'V3', 'V4'].includes(stage) || work.visual?.designIntent === 'proposal') return;
  /** 保留问题归属及相关原件。缺上游批准时不把相同异常再记到下游。 */
  function check(phase, kind, refs, inspect) {
    try { inspect(); return true; }
    catch (error) {
      issues.push({ stage: phase, objectId: work.visual?.objectId ?? work.workItemId, check: kind,
        message: error.message, paths: [...new Set(refs.map(ref => ref?.path).filter(Boolean))] });
      return false;
    }
  }
  const confirmed = check('V1', 'module-plan', [work.modulePlanDecisionRef, work.moduleIncrementRef,
    work.visual?.modulePlanRef ?? work.modulePlanRef], () =>
    assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef));
  if (stage === 'V2') return;
  // readProduction 的首个门禁已逐项诊断，存在范围缺口时不能把同一错误再次归因于 V2。
  if (confirmed && !issues.length) check('V2', 'production', [work.productionGroupsRef, work.visual?.targetProgressRef,
    work.visual?.moduleDesignReviewRef], () => withWorld3DFileSnapshots(repo, work, { historical: true }, () =>
    readProduction(repo, work, { historical: true })));
  if (stage !== 'V4') return;
  // 运行快照存在也可能缺少实际观测。已验收批次允许后续代码演进，但必须仍能核对原始证明。
  if (!issues.length) check('V3', 'runtime', [work.moduleRunRef, work.evidenceRef], () =>
    withWorld3DFileSnapshots(repo, work, { historical: completed }, () => assertExperienceReady(repo, work, { historical: completed })));
  if (completed) check('V4', 'runtime-acceptance', [work.moduleAcceptanceRef, work.moduleVerificationRef], () =>
    assertModuleDecision(repo, work, 'V4', 'runtime-acceptance', work.moduleAcceptanceRef));
}

/** 仅按已登记路径定位生产组及工程单元，沿现有依赖查找消费者，不能据此认定旁支失效。 */
function affectedScope(repo, workItemPath, work, issues) {
  const scope = { productionScopePath: work.productionScopeRef?.path ?? null, hostId: work.visual?.hostId ?? null,
    paths: [...new Set(issues.flatMap(issue => issue.paths))], warnings: [] };
  const keys = new Set();
  for (const path of scope.paths) {
    try { keys.add(fileIdentityKey(repo, path)); }
    catch (error) { scope.warnings.push(error.message); }
  }
  // 组清单和实施包本身可能就是缺失项，任一局部反查失败都须保留原问题和其他可查关系。
  if (keys.size && work.productionGroupsRef) {
    try {
      const data = readJson(repo, work.productionGroupsRef.path, '生产分组');
      if (data.workItemId !== work.workItemId) throw new WorkflowError('生产分组不属于当前工作项');
      const changed = new Set(issues.filter(issue => issue.check === 'groups').flatMap(issue => issue.ids ?? []));
      const entries = new Set(issues.filter(issue => issue.check === 'entries').flatMap(issue => issue.ids ?? []));
      const ids = data.groups.filter(group => changed.has(group.id)
        || group.entryKeys?.some(key => entries.has(key.slice(key.indexOf(':') + 1)))
        || groupSourcePaths(group).some(path => keys.has(fileIdentityKey(repo, path))))
        .map(group => group.id);
      // 删除的组已经无法按现行依赖图展开，仍需明确指出缺失身份，不能把其余组全部判为失效。
      scope.missingGroupIds = [...changed].filter(id => !ids.includes(id));
      if (ids.length) {
        Object.assign(scope, groupChangeScope(repo, data, ids));
        for (const group of data.groups) if (ids.includes(group.id)) {
          for (const path of groupSourcePaths(group)) keys.add(fileIdentityKey(repo, path));
        }
      }
    } catch (error) { scope.warnings.push(error.message); }
  }
  if (keys.size && work.implementationPackageRef) {
    try { Object.assign(scope, engineeringScope(repo, work, keys)); }
    catch (error) { scope.warnings.push(error.message); }
  }
  let relatedWorkItems = [];
  try { relatedWorkItems = relatedChanges(repo, workItemPath, work, keys, []); }
  catch (error) { scope.warnings.push(error.message); }
  return { scope, relatedWorkItems };
}

/** 来源严格复核只用于已声称通过的工作项，避免把在制批次或待用户确认误作历史漏验。 */
function inspectHistory(repo, workItemPath, work) {
  const { workItemId, projectId, stack, workItemType, globalState } = work;
  const objectId = work.visual?.objectId ?? workItemId;
  const completed = ['PASSED', 'INTEGRATING', 'COMPLETE'].includes(globalState);
  const issues = [];
  let unknown = false;
  try { issues.push(...diagnoseProductionIntegrity(repo, work)); }
  catch (error) {
    unknown = true;
    issues.push({ stage: null, objectId, check: 'production', message: error.message, paths: [workItemPath] });
  }
  inspectFrozenPhases(repo, work, completed, issues);
  if (completed) {
    try {
      const result = inspectFunctionSource(repo, work, { historical: true });
      if (result.status !== 'PASS' && !result.blocking?.length) throw new WorkflowError('无法核实历史来源');
      for (const message of new Set(result.blocking)) {
        if (issues.some(issue => issue.message === message)) continue;
        issues.push({ stage: null, objectId, check: 'source', message, paths: [workItemPath] });
      }
    } catch (error) {
      unknown = true;
      issues.push({ stage: null, objectId, check: 'source', message: error.message, paths: [workItemPath] });
    }
  }
  const stages = VISUAL_STAGES.filter(stage => issues.some(issue => issue.stage === stage));
  const actions = stages.map(stage => stage + ' ' + repairs[stage]);
  if (issues.some(issue => !issue.stage)) actions.push('按来源错误核对原始记录，缺失的材料须重新取证，无法定位阶段时先核实来源。');
  return { workItemPath, workItemId, projectId, stack, workItemType, globalState,
    stage: currentModuleStage(work) ?? work.stageId, objectId, productionBatchId: work.productionBatchId ?? null,
    state: unknown ? 'unknown' : issues.length ? 'gaps' : completed ? 'verified' : 'in-progress',
    issues, earliestStage: stages[0] ?? null, actions,
    ...(issues.length ? affectedScope(repo, workItemPath, work, issues) : { relatedWorkItems: [] }) };
}

/** 一份记录无法读取时仍继续核对其他工作项，不能把未验证的字段当作可信身份。 */
function inspectRecord(repo, workItemPath) {
  try { return inspectHistory(repo, workItemPath, loadWork(repo, workItemPath)); }
  catch (error) {
    return { workItemPath, state: 'unknown', earliestStage: null, relatedWorkItems: [],
      issues: [{ stage: null, objectId: null, check: 'work-item', message: error.message, paths: [workItemPath] }],
      actions: ['核对工作项原件及其引用，恢复可核实的来源后再诊断。'] };
  }
}

/** 只读历史报告不提供实际放行结论。一次扫描共享依赖复核，退出后不保留历史判定。 */
export function integrityReport(repo, workItem) {
  const paths = workPaths(repo, workItem);
  const workItems = withInspectionPaths(() => withProductionDependencyInspection(() =>
    paths.map(path => inspectRecord(repo, path))));
  const blocking = workItems.flatMap(row => row.issues.map(issue => row.workItemPath + ' ' + issue.message));
  if (!workItems.length) blocking.push('未找到工作项，历史完整性未知。请核对项目目录或用 --work-item 指定记录。');
  return { status: blocking.length ? 'BLOCKED' : 'STOPPED', stage: 'integrity', changed: false, blocking,
    next: ['保留已核实的工作，仅对缺口及关联范围补证和复验。历史诊断不能替代当前工作项的正式检查与验收。'],
    metadata: { readOnly: true, historical: true, workItems } };
}
