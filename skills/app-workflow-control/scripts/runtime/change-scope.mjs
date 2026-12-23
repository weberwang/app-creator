import { createHash } from 'node:crypto';
import { DISPLAY_CHECKS } from './change-display.mjs';
import { DISPLAY_KINDS, groupChangeScope, groupSourcePaths } from './change-groups.mjs';
import { changeFileIdentity, engineeringScope, relatedChanges } from './change-peers.mjs';
import { fileIdentityKey, pathMatch, repoPath, WorkflowError } from './io.mjs';
import { inspectExecution } from './execution-state.mjs';
import { expansionTarget, moduleChangeRoute, sharedConsumers } from './module-change-policy.mjs';

/** 只接受已理解的字段，避免把拼错的依赖或显示结论当成无需处理。 */
export function checkImpactFields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkflowError(label + ' 必须为对象');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new WorkflowError(label + ' 含未知字段 ' + key);
}

/** 清单必须为非空文本的集合，不能通过重复标识虚增核对数量。 */
export function impactList(values, label, required = false) {
  if (!Array.isArray(values) || (required && !values.length) || new Set(values).size !== values.length
    || values.some(id => typeof id !== 'string' || !id.trim())) {
    throw new WorkflowError(label + ' 必须为不重复的标识清单' + (required ? '且不能为空' : ''));
  }
  return values;
}

/** 规范化文件或工作项身份，禁止同一文件通过大小写或重复斜杠获得多份结论。 */
function uniquePaths(repo, paths, label) {
  const normalized = impactList(paths, label).map(path => repoPath(repo, path, label).relative);
  impactList(normalized.map(path => fileIdentityKey(repo, path)), label);
  return normalized;
}

/** 预览允许只填部分结论。选择联动后可能出现新的关联组，写入前仍须逐项覆盖。 */
function synchronizations(spec) {
  const rows = spec.assessment?.decisions;
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) throw new WorkflowError('assessment.decisions 必须为数组');
  return rows.filter(row => row?.action === 'modify').flatMap(row => impactList(row.groupIds, '同步修改组', true));
}

/** 只读推导本次调整的可见影响；工作项、分组、实际文件或关联工作项变化后先前判断即过期。 */
export function buildChangeScope(repo, workItem, work, spec, data) {
  checkImpactFields(spec, ['scope', 'reason', 'groupIds', 'relatedGroupIds', 'paths', 'relatedWorkItemPaths', 'assessment', 'changes', 'newModule'], '修改计划');
  if (typeof spec.reason !== 'string' || !spec.reason.trim()) throw new WorkflowError('须说明修改原因 reason');
  if (spec.scope !== undefined && !['production', 'implementation'].includes(spec.scope)) throw new WorkflowError('修订范围 scope 无效');
  const paths = uniquePaths(repo, spec.paths ?? [], '待改路径');
  const declared = uniquePaths(repo, spec.relatedWorkItemPaths ?? [], '补充关联工作项');
  const sources = new Map(paths.map(path => [fileIdentityKey(repo, path), path]));
  const bySource = (data?.groups ?? []).filter(group =>
    groupSourcePaths(group).some(path => sources.has(fileIdentityKey(repo, path)))).map(group => group.id);
  const direct = spec.groupIds === undefined ? bySource : impactList(spec.groupIds, '直接修改组', true);
  const target = expansionTarget(repo, work, spec);
  const route = moduleChangeRoute(work, spec, direct, target);
  // 以新模块为依赖起点。来源页面不自动成为新机制的宿主、修改目标或显示验收对象。
  const expansion = route?.newModule;
  const subject = expansion ? { projectId: work.projectId, stack: work.stack, workItemType: 'MODULE',
    workItemId: expansion.id, gameProjectRef: work.gameProjectRef, productProjectRef: work.productProjectRef } : work;
  const consumers = sharedConsumers(repo, workItem, work, route?.rows);
  const related = new Set(impactList(spec.relatedGroupIds ?? [], '补充关联组'));
  for (const id of bySource) if (!direct.includes(id)) related.add(id);
  if (!direct.length && related.size) throw new WorkflowError('声明关联组前须指定直接修改组');
  if (direct.length && !data) throw new WorkflowError('尚无冻结分组，请按 paths 评估实际改动');
  if (!direct.length && !paths.length) throw new WorkflowError('修改前须给出直接修改组 groupIds 或待改文件 paths');
  const scope = direct.length ? groupChangeScope(repo, data, direct, synchronizations(spec), related)
    : { directGroupIds: [], groupIds: [], stateIds: [], groups: [] };
  const affected = new Set(scope.groupIds);
  for (const group of data?.groups ?? []) {
    if (!affected.has(group.id)) continue;
    for (const path of groupSourcePaths(group)) sources.set(fileIdentityKey(repo, path), path);
  }
  const keys = new Set(sources.keys());
  const engineering = engineeringScope(repo, subject, keys);
  // 正在实现的单元内纠偏可继续执行。已交付、尚未激活或越出原计划的文件仍须重新规划。
  if (route?.phase === 'V3' && route.action === 'return' && work.globalState === 'IMPLEMENTING'
      && !direct.length && route.rows.every(row => row.kind === 'fix')) {
    const { pack, state, activeBatch } = inspectExecution(repo, work);
    const pending = pack.executionUnits.filter((unit, i) => activeBatch.includes(unit.unitId) && state.units[i].status === 'PENDING');
    if ([...keys].every(key => pending.some(unit => unit.paths.some(pattern => pathMatch(key, fileIdentityKey(repo, pattern)))))) {
      route.action = 'merge';
    }
  }
  const external = spec.assessment?.relatedWorkItems ?? [];
  if (!Array.isArray(external)) throw new WorkflowError('assessment.relatedWorkItems 必须是数组');
  const modifying = external.filter(row => row?.action === 'modify').map(row => row.workItemPath);
  const relatedWorkItems = relatedChanges(repo, expansion?.workItemPath ?? workItem, subject, keys, [...declared, ...consumers], modifying, route);
  const displayRequired = Boolean(subject.visual || ['DISPLAY_LAYER', 'PAGE', 'SCENE'].includes(subject.workItemType)
    || scope.groups.some(group => DISPLAY_KINDS.has(group.kind)) || engineering.displayUnit
    || relatedWorkItems.some(row => row.objectId || ['DISPLAY_LAYER', 'PAGE', 'SCENE'].includes(row.workItemType)));
  const preview = {
    ...(route && { route }),
    ...scope, ...engineering, relatedWorkItems, displayRequired,
    ...(displayRequired && { displayChecks: DISPLAY_CHECKS }),
    ...(subject.visual?.hostId && { hostId: subject.visual.hostId }),
    files: [...sources.values()].map(path => changeFileIdentity(repo, path)),
  };
  if (expansion && preview.files.some(file => file.sha256 !== null)) {
    throw new WorkflowError('新模块只登记新增路径，已有文件请在所属模块单独评估');
  }
  // 联动候选和状态范围相同就沿用本次预览，避免只填写复验理由也触发新一轮分析。
  const basis = { workItem: fileIdentityKey(repo, workItem), work, reason: spec.reason, scope: spec.scope, paths, declared,
    ...preview, groups: preview.groups.map(group => group.id),
    relatedWorkItems: relatedWorkItems.map(({ workItemPath, sha256 }) => ({ workItemPath, sha256 })) };
  return { ...preview, basisSha256: createHash('sha256').update(JSON.stringify(basis)).digest('hex') };
}
