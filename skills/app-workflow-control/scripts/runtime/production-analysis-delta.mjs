import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { sameSharedBaseline } from './module-shared-data.mjs';
import { validateModuleChanges } from './module-change-history.mjs';
import { getWorkSource } from './work-source.mjs';

/** 仅还原实际业务和验证事实，纯显示制作、纠正实现偏差不改变业务分析。 */
const unchanged = new Set(['design', 'groups', 'fix']);

/** 同一对象仅显示最后有效的规则。撤回待验证项后，上一交付记录重新可见。 */
function activeRows(work, working) {
  const rows = new Map();
  for (const row of work?.moduleChanges ?? []) {
    if (row.status !== 'effective' && !(working && row.status === 'pending')) continue;
    if (unchanged.has(row.kind)) continue;
    // 替代项移到登记顺序末尾，避免验收后旧项退出导致分析摘要改变。
    rows.delete(row.object);
    rows.set(row.object, row);
  }
  return [...rows.values()];
}

/** 多个变化可共用一份归档，单次投影只核验一次，绝不跨请求缓存历史文件。 */
function archiveReader(repo) {
  const cache = new Map();
  return ref => {
    const key = JSON.stringify([ref.path, ref.sha256]);
    if (!cache.has(key)) cache.set(key, readJson(repo, productionIdentity(repo, ref, 'V0 变更来源')));
    return cache.get(key);
  };
}

/** 对照本轮之前最近一次正式方案，方案结构重编期间也保留既有分析供工作版参考。 */
function previousPlans(repo, work, read) {
  const current = work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef;
  const known = new Set([current?.sha256]);
  const plans = [];
  for (const event of [...(work.transitionHistory ?? [])].reverse()) {
    if (!event.moduleChangeRef) continue;
    const before = read(event.moduleChangeRef).work;
    const ref = before.moduleIncrementRef ?? before.visual?.modulePlanRef ?? before.modulePlanRef;
    if (!ref || known.has(ref.sha256) || (!before.moduleIncrementRef && !before.modulePlanDecisionRef)) continue;
    known.add(ref.sha256);
    const plan = readJson(repo, productionIdentity(repo, ref, 'V0 上批方案'));
    if (before.workItemId !== work.workItemId || plan.workItemId !== work.workItemId) throw new WorkflowError('V0 上批方案来源不一致');
    plans.push(plan);
  }
  return plans;
}

/** 以功能 ID 精确归属。无法区分多项功能时保留模块级影响，不靠关键词猜测。 */
function affectedIds(row, functions, removed) {
  if (row.functionIds) return row.functionIds.filter(id => functions.has(id));
  if (removed.has(row.object)) return [];
  if (functions.has(row.object)) return [row.object];
  const matching = [...functions].filter(([, entry]) => entry.requirementId === row.source).map(([id]) => id);
  return matching.length ? matching : functions.size === 1 ? [...functions.keys()] : [];
}

/** 使用业务称呼，文件路径和摘要只保留在原始影响评估中。 */
function displayNames(values) {
  return [...new Set(values.filter(value => typeof value === 'string' && value.trim()
    && !/(?:[a-z]:[\\/]|(?:[.\w-]+[\\/])+|[\da-f]{64})/iu.test(value)))];
}

/** 只展示已登记的消费者、字段与获益条件，不把控制器路径或自动建议当作业务规则。 */
function dependencies(row, archive) {
  const result = new Set(row.consumers ?? []);
  if (row.entityId) result.add(row.entityId + (row.fields?.length ? '（' + row.fields.join('、') + '）' : ''));
  for (const peer of archive?.preview?.relatedWorkItems ?? []) {
    const decision = archive.impact.assessment.relatedWorkItems?.find(item => item.workItemPath === peer.workItemPath);
    if (decision && decision.action !== 'keep') result.add(peer.workItemId);
  }
  return displayNames([...result]);
}

/** 从来源模块已冻结的实际影响判断反查使用方。只投影依赖，不改写使用方进度或审批。 */
function incoming(repo, work, sources, working, read, workItemPath) {
  const path = workItemPath ?? getWorkSource(work) ?? '.workflow-control/work-items/' + work.workItemId + '.json';
  const identity = fileIdentityKey(repo, path);
  const items = [];
  const candidates = sources.filter(source => source?.workItemId && source.moduleChanges?.length);
  for (const source of candidates.sort((a, b) => a.workItemId.localeCompare(b.workItemId, 'en'))) {
    if (source.workItemId === work.workItemId
      || source.workflowMode === 'light' || source.visual?.designIntent === 'proposal' || !sameSharedBaseline(repo, work, source)) continue;
    let validated = false;
    for (const row of activeRows(source, working)) {
      // 无关旁支的归档损坏不应让本模块卡片失效，实际命中后仍须复核整条变更历史。
      let archive;
      try { archive = read(row.archiveRef); } catch { continue; }
      const related = archive.impact?.assessment?.relatedWorkItems?.find(item =>
        item.action !== 'keep' && fileIdentityKey(repo, item.workItemPath) === identity);
      if (!related) continue;
      if (!validated) validateModuleChanges(repo, source);
      validated = true;
      items.push({ kind: row.kind, object: row.object, status: row.status, after: row.after,
        functionIds: [], dependencies: displayNames([source.workItemId, row.entityId]),
        verification: [...new Set([related.reason, ...row.verification])] });
    }
  }
  return items;
}

/** 比较相同 ID 下实际参与执行的条目、流程和盈利点位，顺序不重要的依赖按集合处理。 */
function facts(plan, id) {
  const entry = plan?.entries?.find(item => item.kind === 'function' && item.id === id);
  if (!entry) return;
  const flows = (plan.rules?.flows ?? []).filter(flow => flow.functionIds?.includes(id));
  const related = plan.entries.filter(item => ['state', 'step', 'transition', 'progress'].includes(item.kind)
    && flows.some(flow => flow[item.kind + 'Ids']?.includes(item.id)));
  const combinations = (plan.rules?.combinations ?? []).filter(rule => rule.functionIds?.includes(id));
  const points = (plan.placements ?? []).filter(point => point.functionId === id);
  const benefits = (plan.monetizationAssessment?.opportunities ?? []).filter(row =>
    row.placementId && points.some(point => point.id === row.placementId));
  return { entry, flows, related, combinations, points, benefits, dependencies: [...(plan.dependencies ?? [])].sort() };
}

/** 生产分析只使用可追溯的操作、失败回退和验收信息，绝不推算收益或评分。 */
function functionImpact(plan, id, changed) {
  const { entry, related, points, benefits, dependencies } = facts(plan, id);
  const texts = [entry.trigger, entry.description, entry.resolution, ...points.map(point => point.eligibility),
    ...benefits.flatMap(row => [row.scenario, row.value])]
    .filter(value => typeof value === 'string' && value);
  return {
    object: entry.name || entry.title || id, after: [...new Set(texts)].join('，') || changed.after,
    functionIds: [id], kind: 'feature', status: changed.status,
    dependencies: displayNames([...dependencies, ...points.flatMap(point => [point.channel, point.format, point.benefit?.owner])]),
    verification: [...new Set([entry.acceptance, ...related.map(row => row.acceptance),
      ...points.flatMap(point => [point.fallback, point.exceptionCase]), ...changed.verification].filter(Boolean))],
  };
}

/** 只补充能从正式功能和变更依据推导的行。缺少操作或验收时继续报告缺口。 */
function newAnalysis(entry, item) {
  if (!item || !(entry.description || entry.trigger) || !entry.acceptance) return;
  const operation = entry.trigger || entry.description;
  return {
    functionIds: [entry.id], operation,
    shared: item.dependencies.length ? '复用能力：' + item.dependencies.join('、') : '沿用所属模块的处理入口，核对新增调用是否需要独立能力',
    changes: '本轮行为：' + item.after, sources: '需求来源：' + (entry.requirementId || item.object),
    samples: '按本次验收对照正常和异常结果：' + item.verification.join('、'),
    dependencies: '核对调用与消费方：' + (item.dependencies.join('、') || item.object),
    review: '核对新增范围：' + (entry.resolution || item.after),
    verification: entry.acceptance,
  };
}

/** 同一行的多个功能可以独立变化，拆开受影响部分，未变化成员保留原八列内容。 */
function updateRows(plan, before, functions, items, removed) {
  const mapped = new Map();
  for (const item of items) for (const id of item.functionIds) {
    if (!mapped.has(id)) mapped.set(id, []);
    mapped.get(id).push(item);
  }
  const rows = [];
  const seen = new Set();
  const previous = new Map((before?.productionAnalysis ?? []).flatMap(row => row.functionIds.map(id => [id, row])));
  const source = plan.productionAnalysis ?? before?.productionAnalysis ?? [];
  if (!Array.isArray(source)) return source;
  for (const row of source) {
    if (!Array.isArray(row?.functionIds) || !row.functionIds.length) { rows.push(row); continue; }
    const ids = row.functionIds.filter(id => !removed.has(id));
    const keep = ids.filter(id => !mapped.has(id));
    if (keep.length) rows.push({ ...row, functionIds: keep });
    for (const id of ids) {
      seen.add(id);
      if (!mapped.has(id)) continue;
      // 新方案已专门改写的分析优先，不能被自动摘要覆盖。
      const old = previous.get(id);
      const explicit = before && (!old || !isDeepStrictEqual({ ...old, functionIds: [] }, { ...row, functionIds: [] }));
      rows.push(reviseRow(row, id, mapped.get(id), explicit));
    }
  }
  for (const [id, entry] of functions) {
    if (seen.has(id)) continue;
    // 首次分析仍须完整填写，只有已有正式方案的增量才可利用冻结事实补行。
    const base = previous.get(id) ?? (before && newAnalysis(entry, mapped.get(id)?.at(-1)));
    if (base) rows.push(reviseRow(base, id, mapped.get(id) ?? []));
  }
  return rows;
}

/** 原有操作与样本保留上下文。变化栏按当前规则重建，依赖和验收按完整文本去重。 */
function reviseRow(row, id, items, explicit = false) {
  const result = { ...row, functionIds: [id] };
  if (!items.length) return result;
  const updates = items.map(item => item.after);
  const feature = items.findLast(item => item.kind === 'feature');
  if (!explicit && feature?.after && row.operation) result.operation = feature.after;
  if (row.changes) result.changes = (explicit ? row.changes + '；' : '') + '现行规则：' + [...new Set(updates)].join('；');
  for (const field of ['dependencies', 'verification']) {
    if (!row[field]) continue;
    result[field] = [...new Set([row[field], ...items.flatMap(item => item[field])])].join('；');
  }
  return result;
}

/** 工作版叠加待验证差异，交付版只处理已生效的变化。所有计算都在副本上进行。 */
export function projectAnalysis(repo, work, plan, { working = false, sources, localOnly = false, workItemPath } = {}) {
  const read = archiveReader(repo);
  const active = activeRows(work, working);
  // 同一对象后续在 V3 改参数时，仍要识别上一轮 V1 已经删除的功能，不能把旧行重新计入覆盖率。
  const structural = active.findLast(row => row.phase === 'V1')
    ?? work.moduleChanges?.findLast(row => row.phase === 'V1' && row.status === 'superseded' && row.acceptanceRef);
  const history = (structural || (!plan && active.length)) ? previousPlans(repo, work, read) : [];
  const before = history[0];
  const current = plan ?? before ?? {};
  const functions = new Map((current.entries ?? []).filter(entry => entry?.kind === 'function').map(entry => [entry.id, entry]));
  const oldIds = new Set((before?.entries ?? []).filter(entry => entry.kind === 'function').map(entry => entry.id));
  const removed = new Set(history.flatMap(source => source.entries
    .filter(entry => entry.kind === 'function' && !functions.has(entry.id)).map(entry => entry.id)));
  const items = [];
  for (const row of active) {
    const ids = affectedIds(row, functions, removed);
    if (localOnly && row.status === 'pending' && row.functionIds?.some(id => !functions.has(id) && !oldIds.has(id))) {
      throw new WorkflowError('V0 变更引用未知功能，请核对 ' + row.object + ' 的 functionIds');
    }
    items.push({ object: row.object, after: row.after, status: row.status, functionIds: ids,
      dependencies: dependencies(row, read(row.archiveRef)), verification: row.verification, kind: row.kind });
  }
  if (before && plan && structural) {
    const rows = plan.productionAnalysis ?? before.productionAnalysis;
    const covered = new Set(Array.isArray(rows) ? rows.flatMap(row => row?.functionIds ?? []) : []);
    for (const id of functions.keys()) {
      const next = facts(plan, id);
      if (covered.has(id) && isDeepStrictEqual(next, facts(before, id))) continue;
      const source = active.findLast(row => row.functionIds?.includes(id) || row.object === id) ?? structural;
      const item = functionImpact(plan, id, source.status === 'superseded' ? { ...source, status: 'effective' } : source);
      // 同一事实既有人工登记又有结构化依据时，只展示一次，补齐从点位和流程解析出的验收项。
      const registered = items.find(row => row.functionIds.length === 1 && row.functionIds[0] === id
        && row.after === item.after && row.status === item.status);
      if (registered) {
        registered.dependencies = [...new Set([...registered.dependencies, ...item.dependencies])];
        registered.verification = [...new Set([...registered.verification, ...item.verification])];
      } else items.push(item);
    }
  }
  const peers = localOnly ? [] : incoming(repo, work, sources ?? projectWorkItems(repo, work,
    ['MODULE', 'PAGE', 'SCENE', 'DISPLAY_LAYER']).map(record => record.work), working, read, workItemPath);
  if (!items.length && !peers.length) return { plan: current };
  const projected = { ...current, productionAnalysis: updateRows(current, before, functions, items, removed) };
  const all = items.concat(peers);
  const pendingCount = active.filter(row => row.status === 'pending').length + peers.filter(row => row.status === 'pending').length;
  const delta = { items: all, pendingCount, effectiveCount: active.length + peers.length - pendingCount,
    affectedCount: new Set(all.flatMap(item => item.functionIds)).size, removedIds: [...removed],
    unmappedCount: all.filter(item => !item.functionIds.length).length,
    qualityStale: Boolean(current.productionAnalysisQuality && (peers.length || !structural || structural.revision !== active.at(-1)?.revision
      || !before && structural.kind !== 'new-module'
      || isDeepStrictEqual(current.productionAnalysisQuality, before?.productionAnalysisQuality))) };
  return { plan: projected, delta, facts: [...functions.keys()].map(id => facts(current, id)) };
}
