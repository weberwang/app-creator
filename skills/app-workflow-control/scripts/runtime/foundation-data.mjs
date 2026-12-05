import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { assertFinalizedModuleEntityReview, entityReviewDesignSha256 } from './module-entity-review.mjs';
import { readEntityReviewReset } from './entity-review-reset.mjs';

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
    for (const key of ['meaning', 'identity', 'owner', 'source', 'access', 'persistence', 'lifecycle', 'verification']) {
      requiredText(record[key], `全局实体 ${record.id}.${key}`);
    }
    if (!flows.has(record.verification)) throw new WorkflowError(`全局实体 ${record.id} 缺少已核对的数据流引用`, 'GLOBAL_DATA_REQUIRED');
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

/** 同一项目和架构版本才可共享实体，跨项目或跨栈引用不会混用。 */
function sameFoundation(work, source) {
  return needsFoundationData(source) && source.projectId === work.projectId && source.stack === work.stack
    && source.gameProjectRef?.sha256 === work.gameProjectRef?.sha256
    && source.gameProjectRef?.path === work.gameProjectRef?.path;
}

/** 判断模块是否已有需要引用的标准基础工程，独立小任务无需人为造上游。 */
function hasProjectFoundation(repo, work) {
  const directory = repoPath(repo, '.workflow-control/work-items').absolute;
  if (!existsSync(directory)) return false;
  return readdirSync(directory, { withFileTypes: true }).some((entry) => {
    if (!entry.isFile() || !entry.name.endsWith('.json')) return false;
    try { return sameFoundation(work, readJson(repo, `.workflow-control/work-items/${entry.name}`, '基础工程工作项')); }
    catch { return false; }
  });
}

/** 模块已有正式基础视觉来源时，数据与视觉必须引用同一个基础工作项。 */
function visualFoundationPath(repo, work) {
  if (!work.foundationVisualRef) return null;
  const path = productionIdentity(repo, work.foundationVisualRef, '基础视觉冻结清单');
  const { foundationWorkItemPath } = readJson(repo, path, '基础视觉冻结清单');
  requiredText(foundationWorkItemPath, '基础视觉的来源工作项');
  return fileIdentityKey(repo, foundationWorkItemPath);
}

/** V1 显式引用已确认的共享记录，仅登记模块私有定义，不能重复定义全局 ID。 */
export function assertModuleGlobalData(repo, work, plan) {
  const source = plan.dataLayer?.globalData;
  const visualFoundation = visualFoundationPath(repo, work);
  if (source === undefined && !visualFoundation && !hasProjectFoundation(repo, work)) return;
  if (!source || typeof source.foundationWorkItemPath !== 'string' || !source.ref) {
    throw new WorkflowError('V1 须核对阶段 4 全局数据并登记 dataLayer.globalData', 'GLOBAL_DATA_REQUIRED');
  }
  if (visualFoundation && fileIdentityKey(repo, source.foundationWorkItemPath) !== visualFoundation) {
    throw new WorkflowError('V1 全局数据必须与基础视觉绑定同一个基础工程', 'GLOBAL_DATA_REQUIRED');
  }
  const foundation = readJson(repo, source.foundationWorkItemPath, '阶段 4 全局数据来源');
  if (!sameFoundation(work, foundation) || foundation.globalState !== 'COMPLETE') {
    throw new WorkflowError('V1 全局数据来源须为同项目、同架构且已完成的基础工程', 'GLOBAL_DATA_REQUIRED');
  }
  const { plan: global, ref } = assertFrozenFoundationData(repo, foundation);
  if (source.ref.sha256 !== ref.sha256 || typeof source.ref.path !== 'string'
    || fileIdentityKey(repo, source.ref.path) !== fileIdentityKey(repo, ref.path)) {
    throw new WorkflowError('V1 引用的全局数据与阶段 4 冻结版本不一致', 'GLOBAL_DATA_REQUIRED');
  }
  const globalIds = new Set(global.dataLayer.records.map(({ id }) => id));
  if (!Array.isArray(source.recordIds) || new Set(source.recordIds).size !== source.recordIds.length
    || source.recordIds.some((id) => !globalIds.has(id))) {
    throw new WorkflowError('V1 全局实体引用含未登记或重复的 ID', 'GLOBAL_DATA_REQUIRED');
  }
  if (!source.recordIds.length) requiredText(source.noDataReason, 'V1 未使用全局实体的理由');
  else if (source.noDataReason !== undefined) throw new WorkflowError('引用了全局实体时请移除 noDataReason', 'GLOBAL_DATA_REQUIRED');
  const duplicate = Array.isArray(plan.dataLayer.records) && plan.dataLayer.records.find((record) =>
    typeof record?.id === 'string' && globalIds.has(record.id.trim()));
  if (duplicate) throw new WorkflowError(`V1 实体 ${duplicate.id} 已由阶段 4 定义，请引用全局实体`, 'GLOBAL_DATA_REQUIRED');
}
