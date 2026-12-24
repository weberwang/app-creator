import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { sameSharedBaseline } from './module-shared-data.mjs';
import { productionIdentity } from './production-scope.mjs';
import { projectWorkItems } from './project-presence.mjs';

/** 仅忽略已知不影响约定的排列和说明首尾空白，默认值、约束及自定义恢复规则原样比较。 */
function contract({ fields, consumers, ...properties }) {
  for (const key of ['name', 'description', 'meaning']) {
    if (typeof properties[key] === 'string') properties[key] = properties[key].trim();
  }
  if (consumers) properties.consumers = consumers.map(value => value.trim()).sort();
  return properties;
}

/** 以稳定 ID 比较前后定义。省略 fields 表示所有字段都可能受影响，不能按局部字段过滤。 */
export function entityDifference(before, after) {
  const entityId = (before ?? after).id;
  if (!before) return { entityId, action: 'add' };
  if (!after) return { entityId, action: 'remove', removedFields: before.fields.map(field => field.id) };
  const left = new Map(before.fields.map(field => [field.id, field]));
  const right = new Map(after.fields.map(field => [field.id, field]));
  const removedFields = [...left.keys()].filter(id => !right.has(id));
  const fields = [...new Set([...left.keys(), ...right.keys()])].filter(id =>
    !left.has(id) || !right.has(id) || !isDeepStrictEqual(left.get(id), right.get(id))).sort();
  // 同批为新字段登记额外读者时，不把仅使用旧字段的模块纳入复验。
  const next = fields.length && before.consumers.every(value => after.consumers.includes(value))
    ? { ...after, consumers: before.consumers } : after;
  const entire = !isDeepStrictEqual(contract(before), contract(next));
  if (!fields.length && !entire) return;
  return { entityId, action: 'update', ...(!entire && { fields }), ...(removedFields.length && { removedFields }) };
}

/** 只有已知且合法的字段清单才能缩小复验范围。未声明字段的动态引用仍按该实体复验。 */
function specific(fields) {
  return Array.isArray(fields) && fields.length > 0 && fields.every(id =>
    typeof id === 'string' && id.trim() && id.trim() === id) && new Set(fields).size === fields.length;
}

/** 完整记录与字段声明同时校验，防止用不存在的字段绕开影响判定。 */
export function assertEntityUse(ref, record) {
  if (ref.purpose !== undefined && (typeof ref.purpose !== 'string' || !ref.purpose.trim())) {
    throw new WorkflowError('共享实体 ' + ref.id + ' 的用途须为非空文本', 'GLOBAL_DATA_REQUIRED');
  }
  if (ref.fields !== undefined && (!specific(ref.fields)
    || ref.fields.some(id => !record.fields.some(field => field.id === id)))) {
    throw new WorkflowError('共享实体 ' + ref.id + ' 须引用存在且不重复的字段', 'GLOBAL_DATA_REQUIRED');
  }
}

/** 修改和使用均限定到字段时才允许按交集排除，未知范围仅回退到同一实体。 */
export function affectedEntityUse(change, ref) {
  return change.entityId === ref.id && (!specific(change.fields) || !specific(ref.fields)
    || ref.fields.some(id => change.fields.includes(id)));
}

/** 更新定义时重新核实登记范围，禁止把删除、类型或所有权变化伪装成局部新增。 */
export function assertEntityEvolution(before, after, rows) {
  const diff = entityDifference(before, after);
  if (!diff) return;
  const matching = rows.filter(row => row.entityId === before.id && ['shared-add', 'global-data'].includes(row.kind));
  const covered = matching.some(row => !row.fields) || (diff.fields
    && diff.fields.every(id => matching.some(row => row.fields?.includes(id))));
  if (!matching.length || !covered) {
    throw new WorkflowError('共享实体 ' + before.id + ' 的变更范围未覆盖实际定义，请核对字段与 global-data', 'GLOBAL_DATA_REQUIRED');
  }
  if (!matching.some(row => row.kind === 'global-data')) {
    const { fields, consumers } = before;
    const extended = { ...after, consumers, fields: after.fields.filter(field => fields.some(item => item.id === field.id)) };
    if (entityDifference(before, extended)
      || consumers.some(item => !after.consumers.includes(item))) {
      throw new WorkflowError('共享实体 ' + before.id + ' 的原契约已变化，请按 global-data 登记替代职责和复验', 'GLOBAL_DATA_REQUIRED');
    }
  }
  return diff;
}

/** 冻结工程前须完成迁移。动态引用只有补明字段或移除旧引用后才可证明已迁移。 */
export function assertRemovedFieldsUnused(repo, workItem, work, changes, except) {
  const deletions = changes.filter(change => change?.removedFields?.length)
    .map(change => ({ ...change, fields: change.removedFields }));
  if (!deletions.length) return;
  const unresolved = sharedConsumerDetails(repo, workItem, work, deletions)
    .filter(row => !row.owner && row.workItemPath !== except);
  if (unresolved.length) {
    const affected = unresolved.map(row => row.entityId + ' → ' + row.workItemPath);
    throw new WorkflowError('共享字段删除或改名前须迁移下列消费者并核实动态引用：' + affected.join('、'), 'GLOBAL_DATA_REQUIRED');
  }
}

/** 从实际计划提取数据来源，避免将同项目另一个基础工程中的同名实体当成当前定义。 */
function usages(layer) {
  const global = layer?.globalData;
  const records = Array.isArray(global?.records) ? global.records.map(ref => ({ ...ref, workItemPath: global.foundationWorkItemPath })) : [];
  return records.concat(Array.isArray(layer?.moduleData) ? layer.moduleData : []);
}

/** 只读归并定义方和实际使用方。路径来自冻结引用；未登记动态读写入口的模块由变更说明补充。 */
export function sharedConsumerDetails(repo, workItem, work, rows = []) {
  const changes = rows.filter(row => row.entityId && row.kind !== 'shared-new');
  if (!changes.length) return [];
  const origin = fileIdentityKey(repo, workItem);
  const foundation = work.workItemType === 'FOUNDATION';
  const current = work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef;
  const links = current && !foundation ? usages(readJson(repo, productionIdentity(repo, current, '共享实体变更方案')).dataLayer) : [];
  const owners = new Map();
  for (const { entityId } of changes) {
    const source = links.find(ref => ref?.id === entityId)?.workItemPath;
    const own = work.moduleChanges?.some(row => row.kind === 'shared-new' && row.entityId === entityId && ['effective', 'pending'].includes(row.status));
    owners.set(entityId, foundation || own ? origin : source && fileIdentityKey(repo, source));
  }
  const result = [];
  for (const { path, work: peer } of projectWorkItems(repo, work, ['PAGE', 'DISPLAY_LAYER', 'SCENE', 'MODULE'])) {
    const ref = peer.moduleIncrementRef ?? peer.visual?.modulePlanRef ?? peer.modulePlanRef;
    const key = fileIdentityKey(repo, path);
    if (!ref || key === origin || !sameSharedBaseline(repo, foundation ? peer : work, foundation ? work : peer)) continue;
    let plan;
    try { plan = readJson(repo, ref.path, '引用共享实体的模块方案'); }
    catch (error) {
      // 不因无关草案缺失而重置其他工作项，已正式使用的引用不得默认为无依赖。
      if (peer.modulePlanDecisionRef || peer.moduleIncrementRef) throw error;
      continue;
    }
    const refs = usages(plan?.dataLayer);
    const matches = [];
    for (const change of changes) {
      const { entityId } = change;
      const owner = owners.get(entityId);
      const defines = (!owner || owner === key) && peer.moduleChanges?.some(row =>
        row.kind === 'shared-new' && row.entityId === entityId && ['effective', 'pending'].includes(row.status));
      if (defines) matches.push({ entityId, workItemPath: path, purpose: '定义', dynamic: false, owner: true });
      for (const link of refs) {
        if (!link || !affectedEntityUse(change, link)
          || (owner && link.workItemPath && owner !== fileIdentityKey(repo, link.workItemPath))) continue;
        const dynamic = !specific(link.fields);
        matches.push({ entityId, workItemPath: path, dynamic, ...(!dynamic && { fields: link.fields }),
          ...(link.purpose && { purpose: link.purpose }) });
      }
    }
    if (!matches.length) continue;
    productionIdentity(repo, ref, '共享实体使用方的模块方案');
    result.push(...matches);
  }
  return result;
}
