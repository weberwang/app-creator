import { createHash } from 'node:crypto';
import { WorkflowError } from './io.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';

/** 用稳定的字段顺序计算实体版本，避免 JSON 格式调整使确认失效。 */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

/** 投影属性表的三列，并用完整字段定义的摘要核对回写是否发生在指定属性上。 */
function reviewFields(fields) {
  if (!Array.isArray(fields)) return [];
  return fields.map((field) => ({
    id: field.id, name: field.name || field.id, type: field.type ?? '', meaning: field.meaning ?? '',
    ...(typeof field.meaning === 'string' && { meaningHtml: renderWorkshopMarkdown(field.meaning) }),
    sha256: createHash('sha256').update(JSON.stringify(canonical(field))).digest('hex'),
  }));
}

/** 将数据层记录投影为审阅行，显示和流程条目沿各自的确认流程推进。 */
export function moduleReviewEntities(plan) {
  const rows = new Map();
  const { workItemId, objectId } = plan;
  const fields = {
    identity: '身份识别', source: '来源', owner: '所有者',
    access: '读写入口', persistence: '持久化', lifecycle: '生命周期', consumers: '消费者', verification: '验收引用',
  };
  for (const { id, name, meaning: description, fields: recordFields, ...properties } of plan.dataLayer?.records ?? []) {
    const key = `record:${id}`;
    if (typeof id !== 'string' || !id.trim() || rows.has(key)) {
      throw new WorkflowError(`V1 实体审阅标识缺失或重复：${key}`);
    }
    rows.set(key, {
      key, kind: 'record', name: name || id, description: description ?? '',
      ...(typeof description === 'string' && { descriptionHtml: renderWorkshopMarkdown(description) }),
      fields: reviewFields(recordFields),
      attributes: Object.entries(properties).filter(([, value]) => value !== undefined)
        .map(([field, value]) => ({ name: fields[field] ?? field, value })),
      sha256: createHash('sha256').update(JSON.stringify(canonical({
        workItemId, objectId, key, name, description, properties: { ...properties, fields: recordFields },
      }))).digest('hex'),
    });
  }
  return rows;
}

/** 只接受与当前工作项和对象绑定的逐项决定记录。 */
export function assertEntityReviewIdentity(plan, review) {
  if (review?.schemaVersion !== '1.0' || review.workItemId !== plan.workItemId || review.objectId !== plan.objectId
    || !Array.isArray(review.confirmations) || !Array.isArray(review.requests)) {
    throw new WorkflowError('V1 缺少绑定当前模块的实体审阅记录', 'V1_ENTITY_REVIEW_REQUIRED');
  }
}

/** 用用户确认绑定的摘要判断当前定义是否仍有效。 */
export function hasEntityConfirmation(review, entity) {
  return review.confirmations.some((confirmation) => confirmation?.key === entity.key && confirmation.sha256 === entity.sha256
    && typeof confirmation.decisionRef === 'string' && confirmation.decisionRef.trim());
}

/** 用户决定可来自 Codex 原生表单或 Codex 内嵌面板的主动提交。 */
export function isEntityReviewDecisionRef(value) {
  return typeof value === 'string' && /^codex-(?:elicitation|panel):[\w-]+$/.test(value);
}

/** 数据实体的修改与新增完成回写、且当前版本全部确认后，才允许冻结 V1 方案。 */
export function assertModuleEntityReview(plan, review = plan.entityReview) {
  const entities = moduleReviewEntities(plan);
  // 无数据层记录时由 V1 数据合同核对原因。如已有审阅记录，仍需结清待处理请求。
  if (!entities.size && review === undefined) return;
  assertEntityReviewIdentity(plan, review);
  if (review.requests.some((request) => request?.status !== 'applied')) {
    throw new WorkflowError('V1 仍有待处理的实体修改或新增', 'V1_ENTITY_REVIEW_REQUIRED');
  }
  const pending = [...entities.values()].filter((entity) => !hasEntityConfirmation(review, entity));
  if (pending.length) {
    throw new WorkflowError(`V1 实体尚未全部确认：${pending.map(({ key }) => key).join('、')}`, 'V1_ENTITY_REVIEW_REQUIRED');
  }
}

/** 最终确认只绑定本批数据实体，模块中独立的显示设计调整不应使其失效。 */
export function entityReviewScopeSha256({ workItemId, objectId, dataLayer }) {
  const scope = { workItemId, objectId, records: dataLayer?.records ?? [] };
  return createHash('sha256').update(JSON.stringify(canonical(scope))).digest('hex');
}

/** 数据反馈需要核对重新设计后的完整方案，审阅元数据不参与方案摘要。 */
export function entityReviewDesignSha256({ entityReview, ...plan }) {
  return createHash('sha256').update(JSON.stringify(canonical(plan))).digest('hex');
}

/** 正式 V1 推进必须有当前数据范围的独立最终确认，表单预检仍可在确认前运行。 */
export function assertFinalizedModuleEntityReview(plan) {
  assertModuleEntityReview(plan);
  if (!plan.entityReview) return;
  const { finalizedAt, finalizationDecisionRef, finalizationDataSha256, finalizationDesignSha256, requests } = plan.entityReview;
  if (typeof finalizedAt !== 'string' || !Number.isFinite(Date.parse(finalizedAt))
    || !isEntityReviewDecisionRef(finalizationDecisionRef)
    || finalizationDataSha256 !== entityReviewScopeSha256(plan)) {
    throw new WorkflowError('V1 当前数据实体缺少有效的最终确认', 'V1_ENTITY_REVIEW_REQUIRED');
  }
  if ((requests.length || finalizationDesignSha256 !== undefined) && finalizationDesignSha256 !== entityReviewDesignSha256(plan)) {
    throw new WorkflowError('V1 数据反馈后的模块方案已变化，须重新审阅并最终确认', 'V1_ENTITY_REVIEW_REQUIRED');
  }
}
