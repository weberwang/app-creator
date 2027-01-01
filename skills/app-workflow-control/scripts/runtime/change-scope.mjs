import { DISPLAY_CHECKS } from './change-display.mjs';
import { assertKeepGroup, DISPLAY_KINDS, groupChangeScope, groupSourcePaths } from './change-groups.mjs';
import { changeFileIdentity, engineeringScope, relatedChanges } from './change-peers.mjs';
import { fileIdentityKey, pathMatch, readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { inspectExecution } from './execution-state.mjs';
import { expansionTarget, moduleChangeRoute, sharedConsumers } from './module-change-policy.mjs';
import { repairPlan } from './target-repair.mjs';
import { protectedDeliveryPath } from './validation.mjs';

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

/** 仅明确且有理由的结论可以改变传播范围。工作项按实际文件身份去重。 */
export function impactActions(repo, assessment) {
  /** 预览允许暂缺部分判断，重复或互相冲突的结论不能当作停止依据。 */
  function collect(rows = [], field, label) {
    if (!Array.isArray(rows)) throw new WorkflowError(label + ' 必须为数组');
    const actions = new Map();
    for (const row of rows) {
      checkImpactFields(row, [field, 'action', 'reason'], label);
      if (!['modify', 'verify', 'keep'].includes(row.action) || typeof row.reason !== 'string' || !row.reason.trim()) {
        throw new WorkflowError(label + ' 须选择 modify、verify 或 keep 并说明原因');
      }
      const keys = field === 'groupIds' ? impactList(row.groupIds, label, true) : [fileIdentityKey(repo, row.workItemPath)];
      for (const key of keys) {
        if (actions.has(key)) throw new WorkflowError(label + ' 重复、越界或已有判断 ' + key);
        actions.set(key, row.action);
      }
    }
    return actions;
  }
  return {
    groups: collect(assessment?.decisions, 'groupIds', 'assessment.decisions'),
    workItems: collect(assessment?.relatedWorkItems, 'workItemPath', 'assessment.relatedWorkItems'),
  };
}

/** 锁内和归档回读都用当时的候选与文件证据，不能用新文件为旧的 keep 补证。 */
export function checkActionScope(repo, preview, data, actions, complete = false) {
  const remaining = new Set(preview.groupIds);
  for (const id of preview.directGroupIds) {
    if (!remaining.delete(id)) throw new WorkflowError('直接修改组超出本轮范围 ' + id);
  }
  const hasKeep = [...actions.groups.values()].includes('keep');
  const candidates = hasKeep && new Map(preview.groups?.map(group => [group.id, group]));
  const originals = hasKeep && new Map(data?.groups.map(group => [group.id, group]));
  const evidence = hasKeep && new Map(preview.files?.map(file => [fileIdentityKey(repo, file.path), file.exists]));
  for (const [id, action] of actions.groups) {
    if (!remaining.delete(id)) throw new WorkflowError('关联组重复、越界或已是直接修改组 ' + id);
    if (action !== 'keep') continue;
    assertKeepGroup(candidates.get(id), id);
    if (!originals.has(id) || groupSourcePaths(originals.get(id)).some(path => !evidence.get(fileIdentityKey(repo, path)))) {
      throw new WorkflowError('keep 缺少关联组的生产源或素材依据 ' + id);
    }
  }
  if (complete && remaining.size) throw new WorkflowError('尚未判断关联组是否同步修改 ' + [...remaining].join('、'));
  const peers = new Map(preview.relatedWorkItems.map(row => [fileIdentityKey(repo, row.workItemPath), row]));
  for (const [key, action] of actions.workItems) {
    const peer = peers.get(key);
    if (!peer) throw new WorkflowError('关联工作项重复或越界 ' + key);
    peers.delete(key);
    if (action === 'keep' && (peer.workItemType !== 'DISPLAY_LAYER' || !peer.objectId || !peer.workItemId || !Number.isSafeInteger(peer.revision)
      || peer.relations?.length !== 1 || peer.relations[0] !== 'same-host')) {
      throw new WorkflowError('keep 仅适用于有依据的同宿主旁支，请重新评估关联工作项 ' + key);
    }
  }
  if (complete && peers.size) throw new WorkflowError('尚未判断关联工作项是否同步修改 ' + [...peers.keys()].join('、'));
}

/** 只读推导本次调整的可见影响；工作项、分组、实际文件或关联工作项变化后先前判断即过期。 */
export function buildChangeScope(repo, workItem, work, spec, data, records, changedKeys) {
  checkImpactFields(spec, ['scope', 'reason', 'groupIds', 'relatedGroupIds', 'paths', 'relatedWorkItemPaths', 'assessment', 'changes', 'newModule', 'refreshPlan', 'repairCause'], '修改计划');
  if (typeof spec.reason !== 'string' || !spec.reason.trim()) throw new WorkflowError('须说明修改原因 reason');
  if (spec.scope !== undefined && !['production', 'implementation'].includes(spec.scope)) throw new WorkflowError('修订范围 scope 无效');
  const paths = uniquePaths(repo, spec.paths ?? [], '待改路径');
  const declared = uniquePaths(repo, spec.relatedWorkItemPaths ?? [], '补充关联工作项');
  const sources = new Map(paths.map(path => [fileIdentityKey(repo, path), path]));
  const bySource = (data?.groups ?? []).filter(group =>
    groupSourcePaths(group).some(path => sources.has(fileIdentityKey(repo, path)))).map(group => group.id);
  const direct = spec.groupIds === undefined ? bySource : impactList(spec.groupIds, '直接修改组', true);
  const repair = repairPlan(work, spec);
  if (repair && !direct.length) throw new WorkflowError('返修须指定现有生产组 groupIds 或对应源文件');
  const target = expansionTarget(repo, work, spec);
  const route = moduleChangeRoute(work, spec, direct, target, repo);
  // 结构调整允许引用尚未冻结的新功能，留到 V1 校验。直接续做须能在当前方案定位。
  if (route?.phase > 'V1' && !route.upstream.length && route.rows.some(row => row.functionIds)) {
    const ref = work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef;
    const plan = readJson(repo, productionIdentity(repo, ref, '当前模块方案'));
    const ids = new Set(plan.entries.filter(entry => entry.kind === 'function').map(entry => entry.id));
    if (route.rows.some(row => row.functionIds?.some(id => !ids.has(id)))) throw new WorkflowError('functionIds 引用未知功能，新增功能请使用 refreshPlan');
  }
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
  const actions = impactActions(repo, spec.assessment);
  const modify = [], stopped = new Set();
  for (const [id, action] of actions.groups) {
    if (action === 'modify') modify.push(id);
    else stopped.add(id);
  }
  const scope = direct.length ? groupChangeScope(repo, data, direct, modify, related, stopped)
    : { directGroupIds: [], groupIds: [], stateIds: [], groups: [] };
  const affected = new Set(scope.groupIds);
  const keys = new Set(sources.keys());
  for (const group of data?.groups ?? []) {
    if (!affected.has(group.id)) continue;
    // 未修改组仍绑定实际文件用于锁内复核，但其独立源不能成为新的跨工作项传播起点。
    for (const path of groupSourcePaths(group)) {
      const key = fileIdentityKey(repo, path);
      sources.set(key, path);
      if (!stopped.has(group.id)) keys.add(key);
    }
  }
  // 只有只读预览需要收集引用位置，不把反查结果写进返修归档或当作新的审批条件。
  records?.set(workItem, work);
  const engineering = engineeringScope(repo, subject, keys, records, changedKeys);
  // 活动批次可以拆分和新增文件，已有交付、其他批次及授权边界仍须逐项核对。
  if (route?.phase === 'V3' && route.action === 'return' && work.globalState === 'IMPLEMENTING'
      && !direct.length && route.rows.every(row => row.kind === 'fix')) {
    const { state, activeBatch } = inspectExecution(repo, work);
    const pending = new Set(state.units.filter(row => activeBatch.includes(row.unitId) && row.status === 'PENDING').map(row => row.unitId));
    /** 路径提示只辅助定位其他单元；授权独立取自工作项。 */
    const authorized = key => !protectedDeliveryPath(key) && work.allowedPaths.some(pattern => pathMatch(key, fileIdentityKey(repo, pattern)))
      && !work.forbiddenPaths.some(pattern => pathMatch(key, fileIdentityKey(repo, pattern)));
    if (pending.size && engineering.unitIds.every(id => pending.has(id)) && [...keys].every(authorized)) {
      route.action = 'merge';
    }
  }
  const relatedWorkItems = relatedChanges(repo, expansion?.workItemPath ?? workItem, subject, keys, [...declared, ...consumers], actions.workItems, route, records);
  const displayRequired = Boolean(subject.visual || ['DISPLAY_LAYER', 'PAGE', 'SCENE'].includes(subject.workItemType)
    || scope.groups.some(group => DISPLAY_KINDS.has(group.kind)) || engineering.displayUnit
    || relatedWorkItems.some(row => row.objectId || ['DISPLAY_LAYER', 'PAGE', 'SCENE'].includes(row.workItemType)));
  const preview = {
    ...repair,
    // 只改日常正文可以直接按路径同步。涉及工程、显示或已声明的业务变化时，仍按真实变化分流。
    ...(!route && !spec.scope && !direct.length && paths.length && engineering.documents?.length === paths.length
      && !relatedWorkItems.some(peer => peer.relations.includes('frozen-document')) && { documentsOnly: true }),
    ...(route && { route }),
    ...scope, ...engineering, relatedWorkItems, displayRequired,
    ...(displayRequired && { displayChecks: DISPLAY_CHECKS }),
    ...(subject.visual?.hostId && { hostId: subject.visual.hostId }),
    files: [...sources.values()].map(path => changeFileIdentity(repo, path)),
  };
  if (expansion && preview.files.some(file => file.exists)) {
    throw new WorkflowError('新模块只登记新增路径，已有文件请在所属模块单独评估');
  }
  checkActionScope(repo, preview, data, actions);
  // 联动候选和状态范围相同就沿用本次预览，避免只填写复验理由也触发新一轮分析。
  const basis = { workItem: fileIdentityKey(repo, workItem), revision: work.revision, reason: spec.reason, scope: repair?.scope ?? spec.scope, paths, declared,
    ...preview, groups: preview.groups.map(group => group.id),
    relatedWorkItems: relatedWorkItems.map(({ workItemPath, revision, documents, relations }) => ({ workItemPath, revision, documents, relations })) };
  return { ...preview, basisVersion: JSON.stringify(basis) };
}
