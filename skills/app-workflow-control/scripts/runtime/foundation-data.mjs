import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { assertBusinessEntity, assertFinalizedModuleEntityReview, entityReviewDesignSha256, moduleReviewEntities } from './module-entity-review.mjs';
import { readEntityReviewReset } from './entity-review-reset.mjs';
import { assertProductProjectReady } from './product-stage-gates.mjs';
import { assertModuleSharedData, sameSharedBaseline } from './module-shared-data.mjs';
import { affectedEntityUse, assertEntityEvolution, assertEntityUse, assertRemovedFieldsUnused, entityDifference, sharedConsumerDetails } from './entity-difference.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';
import { validateModuleChanges } from './module-change-history.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { deliverySource } from './current-requirements.mjs';

/** 只有正式阶段 4 建立全局契约，本地轻量修复继续使用已有依据。 */
export function needsFoundationData(work) {
  return work?.workItemType === 'FOUNDATION' && work.stageId === 'foundation-engineering' && work.workflowMode !== 'light';
}

/** 清单与审阅回执由控制器维护，不能作为工程执行单元的输出覆盖。 */
export function foundationDataPaths(work) {
  if (!needsFoundationData(work)) return [];
  const path = work.globalDataRef?.path ?? `${work.evidenceRoot}/global-data.json`;
  return [path, `${posix.dirname(path)}/global-data-review.json`];
}

/** 合同中的文字必须已有结论，标识使用可直接引用的原值。 */
function requiredText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowError(`${label}缺少内容`, 'GLOBAL_DATA_REQUIRED');
}

/** 集合按稳定且唯一的 ID 组织，字段和实体各自在本层去重。 */
function indexItems(list, label, { allowEmpty = false } = {}) {
  if (!Array.isArray(list) || (!allowEmpty && !list.length)) throw new WorkflowError(`${label}必须登记条目`, 'GLOBAL_DATA_REQUIRED');
  const result = new Set();
  for (const item of list) {
    requiredText(item?.id, `${label} ID`);
    if (item.id !== item.id.trim() || result.has(item.id)) throw new WorkflowError(`${label} ID 重复或带空格：${item.id}`, 'GLOBAL_DATA_REQUIRED');
    result.add(item.id);
  }
  return result;
}

/** 全局编号、所有权和共享契约均来源于本期实际走查。空清单也要留下判定依据。 */
function validateContract(plan, work) {
  if (plan?.schemaVersion !== '1.0' || plan.scope !== 'global' || plan.workItemId !== work.workItemId
    || plan.objectId !== work.workItemId || plan.projectId !== work.projectId || plan.stack !== work.stack) {
    throw new WorkflowError('阶段 4 全局数据清单未绑定当前基础工程', 'GLOBAL_DATA_REQUIRED');
  }
  const flows = indexItems(plan.checkedFlows, '阶段 4 已核对的数据流');
  for (const flow of plan.checkedFlows) requiredText(flow.description, `数据流 ${flow.id} 的核对结果`);
  const layer = plan.dataLayer;
  indexItems(layer?.records, '阶段 4 全局实体', { allowEmpty: true });
  if (!layer.records.length) {
    requiredText(layer.noDataReason, '阶段 4 无需独立全局实体的理由');
    return;
  }
  if (layer.noDataReason !== undefined) throw new WorkflowError('已有全局实体时请移除 noDataReason', 'GLOBAL_DATA_REQUIRED');
  for (const record of layer.records) {
    assertSharedRecord(record);
    requiredText(record.verification, `全局实体 ${record.id}.verification`);
    if (!flows.has(record.verification)) throw new WorkflowError(`全局实体 ${record.id} 缺少已核对的数据流引用`, 'GLOBAL_DATA_REQUIRED');
  }
}

/** 全局清单和模块新增的共享记录遵守同一完整性要求，验收分别指向流程和模块条目。 */
export function assertSharedRecord(record) {
  assertBusinessEntity(record, 'GLOBAL_DATA_REQUIRED');
  for (const key of ['meaning', 'identity', 'owner', 'source', 'access', 'persistence', 'lifecycle']) {
    requiredText(record[key], `全局实体 ${record.id}.${key}`);
  }
  if (!Array.isArray(record.consumers) || !record.consumers.length
    || record.consumers.some((value) => typeof value !== 'string' || !value.trim())
    || new Set(record.consumers.map((value) => value.trim())).size !== record.consumers.length) {
    throw new WorkflowError(`全局实体 ${record.id} 缺少有效消费者`, 'GLOBAL_DATA_REQUIRED');
  }
  indexItems(record.fields, `全局实体 ${record.id} 的字段`);
  for (const field of record.fields) {
    requiredText(field.type, `全局属性 ${field.id} 的类型`);
    requiredText(field.meaning, `全局属性 ${field.id} 的含义`);
  }
}

/** 只读加载当前草案或实施前已冻结的清单，审阅文件始终和该清单同轮。 */
export function readFoundationData(repo, work, { requireApproved = false } = {}) {
  if (!needsFoundationData(work)) throw new WorkflowError('仅正式阶段 4 基础工程有全局数据清单');
  const path = repoPath(repo, foundationDataPaths(work)[0], '全局数据清单').relative;
  if (posix.basename(path) !== 'global-data.json') throw new WorkflowError('全局数据引用必须指向阶段 4 的 global-data.json');
  if (work.invalidatedRefs?.some((reference) => reference?.path === path)) {
    throw new WorkflowError('阶段 4 全局清单已随阶段回退失效', 'GLOBAL_DATA_REQUIRED');
  }
  const reviewPath = `${posix.dirname(path)}/global-data-review.json`;
  if (!existsSync(repoPath(repo, path).absolute)) {
    throw new WorkflowError('阶段 4 缺少 global-data.json，请走查共享流程并登记实体或空清单理由', 'GLOBAL_DATA_REQUIRED');
  }
  const bytes = readFileSync(repoPath(repo, requireFile(repo, path, '全局数据清单')).absolute);
  const ref = { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  if (work.globalDataRef && ref.sha256 !== work.globalDataRef.sha256) {
    throw new WorkflowError('阶段 4 冻结的全局数据清单已变化，请按影响范围回退', 'GLOBAL_DATA_REQUIRED');
  }
  let plan;
  try { plan = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new WorkflowError('阶段 4 全局数据清单不是有效 JSON', 'GLOBAL_DATA_REQUIRED'); }
  validateContract(plan, work);
  if (requireApproved && (plan.dataLayer.records.length || plan.entityReview !== undefined || existsSync(repoPath(repo, reviewPath).absolute))) {
    assertGlobalEntityReview(repo, plan, reviewPath);
  }
  return { plan, path, reviewPath, ref };
}

/** 历史回执只有与当轮清单、完整契约和存储回执一致时才算全局确认。 */
function assertGlobalEntityReview(repo, plan, reviewPath) {
  try {
    assertFinalizedModuleEntityReview(plan);
    if (plan.entityReview?.finalizationDesignSha256 !== entityReviewDesignSha256(plan) || readEntityReviewReset(repo, plan)
      || !isDeepStrictEqual(plan.entityReview, readJson(repo, reviewPath, '全局实体审阅记录'))) {
      throw new WorkflowError('全局实体确认与当前清单不一致');
    }
  } catch {
    throw new WorkflowError('阶段 4 全局数据实体尚未统一确认，或清单已变更、重置', 'GLOBAL_DATA_REVIEW_REQUIRED');
  }
}

/** 下游只能使用已经由基础工程进入实施时冻结并持续有效的清单。 */
export function assertFrozenFoundationData(repo, work) {
  if (!needsFoundationData(work)) return;
  if (!work.globalDataRef) throw new WorkflowError('阶段 4 尚未冻结全局数据清单', 'GLOBAL_DATA_REQUIRED');
  return readFoundationData(repo, work, { requireApproved: true });
}

/** 只读取实际登记了共享演进的方案，按来源筛选，避免回调完整的当前文档生成流程。 */
function foundationInputs(repo, path, foundation, ids, skip) {
  const inputs = [];
  for (const { path: modulePath, work } of projectWorkItems(repo, foundation, ['PAGE', 'DISPLAY_LAYER', 'SCENE', 'MODULE'])) {
    if (work.workItemId === skip || !Array.isArray(work.moduleChanges)) continue;
    const relevant = work.moduleChanges.some(row => ['pending', 'effective'].includes(row.status)
      && ['shared-add', 'global-data'].includes(row.kind) && (!ids || ids.has(row.entityId)));
    if (!relevant || !sameSharedBaseline(repo, work, foundation)) continue;
    // 只使用控制器已登记的版本。新方案尚未冻结时不能拿自由编辑的草案替代原交付。
    const active = bindWorkSource(work, modulePath);
    validateModuleChanges(repo, active);
    const source = work.moduleIncrementRef || work.modulePlanDecisionRef ? active : deliverySource(repo, active);
    if (!source.moduleIncrementRef && !source.modulePlanDecisionRef) continue;
    const ref = source.moduleIncrementRef ?? source.visual?.modulePlanRef ?? source.modulePlanRef;
    if (!ref) continue;
    const plan = readJson(repo, productionIdentity(repo, ref, '共享实体演进方案'));
    const data = plan.dataLayer?.globalData;
    if (!data?.foundationWorkItemPath || fileIdentityKey(repo, data.foundationWorkItemPath) !== fileIdentityKey(repo, path)
      || !data.records?.some(item => item.record && (!ids || ids.has(item.id)))) continue;
    assertModuleDecision(repo, source, 'V1', 'module-plan', source.modulePlanDecisionRef);
    if (plan.workItemId !== work.workItemId) throw new WorkflowError('共享实体演进方案工作项不匹配', 'GLOBAL_DATA_REQUIRED');
    const effective = source.moduleChanges.filter(row => ['pending', 'effective'].includes(row.status));
    inputs.push({ plan, effective, source, summary: { workItemPath: modulePath } });
  }
  return inputs;
}

/** 已交付的演进也可能被继续修改。旧引用只能精确命中同一来源、同一实体的真实归档版本。 */
function archivedGlobalRecord(repo, inputs, path, global, ref) {
  for (const { source } of inputs) {
    for (const row of source?.moduleChanges ?? []) {
      if (row.entityId !== ref.id || !['shared-add', 'global-data'].includes(row.kind)
        || !['pending', 'effective', 'superseded'].includes(row.status)) continue;
      const { work } = readJson(repo, productionIdentity(repo, row.archiveRef, '全局实体演进归档'));
      if (!work.moduleIncrementRef && !work.modulePlanDecisionRef) continue;
      const planRef = work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef;
      const data = readJson(repo, productionIdentity(repo, planRef, '全局实体演进前方案')).dataLayer?.globalData;
      if (!data || fileIdentityKey(repo, data.foundationWorkItemPath) !== fileIdentityKey(repo, path)) continue;
      const record = data.records.find(item => item.id === ref.id)?.record;
      if (!record) continue;
      const previous = moduleReviewEntities({ ...global, dataLayer: { records: [record] } });
      if (previous.get('record:' + ref.id)?.sha256 === ref.sha256) return record;
    }
  }
}

/** 字典和依赖核验共用同一份按实体投影。原签名始终核对冻结定义，增量不回写原件。 */
export function currentFoundationEntities(repo, foundationWorkItemPath, frozenPlan, inputs) {
  const records = new Map(frozenPlan.dataLayer.records.map(record => [record.id, record]));
  const original = moduleReviewEntities(frozenPlan);
  const owners = new Map();
  for (const { plan, effective, summary } of inputs) {
    const data = plan?.dataLayer?.globalData;
    if (!data?.foundationWorkItemPath
      || fileIdentityKey(repo, data.foundationWorkItemPath) !== fileIdentityKey(repo, foundationWorkItemPath)) continue;
    for (const { id, sha256, record } of data.records) {
      if (record === undefined) continue;
      const rows = effective.filter(row => row.entityId === id && ['shared-add', 'global-data'].includes(row.kind));
      if (!rows.length || record?.id !== id || !records.has(id) || sha256 !== original.get('record:' + id)?.sha256) {
        throw new WorkflowError('全局实体 ' + id + ' 缺少匹配的冻结来源和演进登记', 'GLOBAL_DATA_REQUIRED');
      }
      if (owners.has(id)) {
        throw new WorkflowError('全局实体 ' + id + ' 存在多处当前定义，请先合并到 ' + owners.get(id), 'GLOBAL_DATA_REQUIRED');
      }
      assertSharedRecord(record);
      if (!frozenPlan.checkedFlows.some(flow => flow.id === record.verification)) {
        throw new WorkflowError('全局实体 ' + id + ' 缺少已核对的数据流引用', 'GLOBAL_DATA_REQUIRED');
      }
      assertEntityEvolution(records.get(id), record, rows);
      owners.set(id, summary.workItemPath);
      records.set(id, record);
    }
  }
  const entities = owners.size ? moduleReviewEntities({ ...frozenPlan, dataLayer: { records: [...records.values()] } }) : original;
  return [...records.values()].map(record => ({ id: record.id, sha256: entities.get('record:' + record.id).sha256, record }));
}

/** 阶段 4 编辑在独立草案上比较，取消或等价保存不轮换证据、签名或视觉决定。 */
export function assessFoundationDataEdit(repo, workItemPath, work, draft) {
  const { plan } = assertFrozenFoundationData(repo, work);
  if (draft === null) return { action: 'retain', changes: [], relatedWorkItems: [] };
  validateContract(draft, work);
  const current = currentFoundationEntities(repo, workItemPath, plan, foundationInputs(repo, workItemPath, work));
  const before = new Map(current.map(item => [item.id, item.record]));
  const after = new Map(draft.dataLayer.records.map(record => [record.id, record]));
  const changes = [...new Set([...before.keys(), ...after.keys()])].sort()
    .map(id => entityDifference(before.get(id), after.get(id))).filter(Boolean);
  const details = sharedConsumerDetails(repo, workItemPath, work, changes);
  for (const change of changes) {
    change.consumers = details.filter(row => row.entityId === change.entityId);
  }
  return { action: changes.length ? 'revalidate' : 'retain', changes,
    relatedWorkItems: [...new Set(details.map(row => row.workItemPath))].sort() };
}

/** 模块已有正式基础视觉来源时，数据与视觉必须引用同一个基础工作项。 */
function visualFoundationPath(repo, work) {
  if (!work.foundationVisualRef) return null;
  const path = productionIdentity(repo, work.foundationVisualRef, '基础视觉冻结清单');
  const { foundationWorkItemPath } = readJson(repo, path, '基础视觉冻结清单');
  requiredText(foundationWorkItemPath, '基础视觉的来源工作项');
  return fileIdentityKey(repo, foundationWorkItemPath);
}

/** 只核对模块实际使用的已冻结实体，允许其他共享实体独立演进。 */
export function assertModuleGlobalData(repo, work, plan, { freeze = false, historical = false } = {}) {
  const source = plan.dataLayer?.globalData;
  const moduleIds = assertModuleSharedData(repo, work, plan, { historical });
  // 扩展沿用原实体的身份、所有者和恢复规则，不能用差异说明代替真实的阶段 4 引用。
  for (const row of work.moduleChanges ?? []) {
    if (!['shared-add', 'global-data'].includes(row.kind) || !['pending', 'effective'].includes(row.status)) continue;
    if (!moduleIds.has(row.entityId) && (!Array.isArray(source?.records) || !source.records.some(record => record?.id === row.entityId))) {
      throw new WorkflowError('共享扩展必须引用原冻结实体 ' + row.entityId, 'GLOBAL_DATA_REQUIRED');
    }
  }
  if (source === undefined) return;
  if (!source || typeof source.foundationWorkItemPath !== 'string' || !source.foundationWorkItemPath.trim()
    || !Array.isArray(source.records) || !source.records.length) {
    throw new WorkflowError('V1 全局引用须登记来源和实际使用的实体；无共享依赖时省略 dataLayer.globalData', 'GLOBAL_DATA_REQUIRED');
  }
  const ids = indexItems(source.records, 'V1 引用的全局实体');
  const visualFoundation = visualFoundationPath(repo, work);
  if (visualFoundation && fileIdentityKey(repo, source.foundationWorkItemPath) !== visualFoundation) {
    throw new WorkflowError('V1 全局数据必须与基础视觉绑定同一个基础工程', 'GLOBAL_DATA_REQUIRED');
  }
  const foundation = readJson(repo, source.foundationWorkItemPath, '阶段 4 全局数据来源');
  if (!needsFoundationData(foundation) || !sameSharedBaseline(repo, work, foundation) || foundation.globalState !== 'COMPLETE') {
    throw new WorkflowError('V1 全局数据来源须为同项目、同架构且已完成的基础工程', 'GLOBAL_DATA_REQUIRED');
  }
  // 引用全局实体时仍须确认来源基础工程绑定当前项目方案。
  assertProductProjectReady(repo, foundation);
  const { plan: global } = assertFrozenFoundationData(repo, foundation);
  const frozen = moduleReviewEntities(global);
  const original = new Map(global.dataLayer.records.map(record => [record.id, record]));
  const inputs = foundationInputs(repo, source.foundationWorkItemPath, foundation, ids, work.workItemId);
  inputs.push({ plan, effective: (work.moduleChanges ?? []).filter(row => ['pending', 'effective'].includes(row.status)),
    summary: { workItemPath: getWorkSource(work) } });
  const entities = new Map(currentFoundationEntities(repo, source.foundationWorkItemPath, global, inputs).map(item => [item.id, item]));
  const deletions = [];
  // 旧摘要只能沿用到未变化的已用字段；定义方始终持有原件引用，演进内容单独核对。
  for (const ref of source.records) {
    const { id, sha256 } = ref;
    const entity = entities.get(id);
    if (!entity) throw new WorkflowError(`V1 引用了未登记的全局实体 ${id}`, 'GLOBAL_DATA_REQUIRED');
    if (entity.sha256 !== sha256 && !ref.record) {
      const prior = sha256 === frozen.get('record:' + id).sha256 ? original.get(id)
        : archivedGlobalRecord(repo, inputs, source.foundationWorkItemPath, global, ref);
      const diff = prior && entityDifference(prior, entity.record);
      if (!prior || (!historical && diff && affectedEntityUse(diff, ref))) {
        throw new WorkflowError(`V1 引用的全局实体 ${id} 与阶段 4 冻结版本不一致`, 'GLOBAL_DATA_REQUIRED');
      }
      assertEntityUse(ref, prior);
    } else {
      assertEntityUse(ref, entity.record);
    }
    if (ref.record) deletions.push(entityDifference(original.get(id), entity.record));
  }
  if (freeze) assertRemovedFieldsUnused(repo, source.foundationWorkItemPath, foundation, deletions, getWorkSource(work));
  const duplicate = Array.isArray(plan.dataLayer.records) && plan.dataLayer.records.find((record) =>
    typeof record?.id === 'string' && entities.has(record.id.trim()));
  if (duplicate) throw new WorkflowError(`V1 实体 ${duplicate.id} 已由阶段 4 定义，请引用全局实体`, 'GLOBAL_DATA_REQUIRED');
}
