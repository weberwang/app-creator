import { reviewDecisionSource } from './workshop-review-decision.mjs';
import { WorkflowError } from './io.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';

/** 只匹配完整的广告运行过程名称，不从字段类型、业务说明中的片段推断实体用途。 */
function isAdRuntimeLabel(value) {
  if (typeof value !== 'string') return false;
  const label = value.toLowerCase().replace(/[\s_.-]+/g, '').replace(/。$/, '');
  const operation = label.replace(/^(?:ad|rewarded(?:ad|video(?:ad)?)|interstitial(?:ad)?|广告|激励(?:广告|视频(?:广告)?)|插[页屏](?:广告)?)(?:sdk)?/, '');
  if (operation === label) return false;
  // “请求记录”指请求本身，不能通用地去掉“记录”，否则会误拦展示记录等投放数据。
  const action = operation.replace(/(?:entity|实体)$/, '').replace(/(?:state|status|状态|中)$/, '');
  return /^(?:request(?:record)?|response|cache|ready|preload|load|loading|show|showing|display|playback)$/.test(action)
    || /^(?:load|show|display|playback)?(?:callback|mutex|mutexlock|lock)$/.test(action)
    || /^(?:请求(?:记录)?|响应|缓存|就绪|预加载|加载|展示|播放)$/.test(action)
    || /^(?:加载|展示|播放)?(?:回调|互斥锁?|锁)$/.test(action);
}

/** 全局清单、模块冻结和独立审阅都在接纳业务实体前排除广告服务的临时状态。 */
export function assertBusinessEntity(record, code) {
  const label = [record.id, record.name, record.meaning].find(isAdRuntimeLabel);
  if (label) {
    throw new WorkflowError(`“${label}”不能单独登记为业务实体，请由广告服务维护临时状态，奖励或权益沿用原任务结算。`, code);
  }
}

/** 只投影属性表展示和回写需要的字段。 */
function reviewFields(fields) {
  if (!Array.isArray(fields)) return [];
  return fields.map((field) => ({
    id: field.id, name: field.name || field.id, type: field.type ?? '', meaning: field.meaning ?? '',
    ...(typeof field.meaning === 'string' && { meaningHtml: renderWorkshopMarkdown(field.meaning) }),
  }));
}

/** 将数据层记录投影为审阅行，显示和流程条目沿各自的确认流程推进。 */
export function moduleReviewEntities(plan) {
  const rows = new Map();
  const fields = {
    identity: '身份识别', source: '来源', owner: '所有者',
    access: '读写入口', persistence: '持久化', lifecycle: '生命周期', consumers: '消费者', verification: '验收引用',
  };
  for (const record of plan.dataLayer?.records ?? []) {
    const { id, name, meaning: description, fields: recordFields, ...properties } = record;
    const key = `record:${id}`;
    if (typeof id !== 'string' || !id.trim() || rows.has(key)) {
      throw new WorkflowError(`V1 实体审阅标识缺失或重复：${key}`);
    }
    assertBusinessEntity(record, plan.scope === 'global' ? 'GLOBAL_DATA_REQUIRED' : 'V1_ENTITY_REVIEW_REQUIRED');
    rows.set(key, {
      key, kind: 'record', name: name || id, description: description ?? '',
      ...(typeof description === 'string' && { descriptionHtml: renderWorkshopMarkdown(description) }),
      fields: reviewFields(recordFields),
      attributes: Object.entries(properties).filter(([, value]) => value !== undefined)
        .map(([field, value]) => ({ name: fields[field] ?? field, value })),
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

/** 实体沿用原标识的真实用户决定，属性文案修改不撤销决定。 */
export function hasEntityConfirmation(review, entity) {
  return review.confirmations.some((confirmation) => confirmation?.key === entity.key
    && typeof confirmation.decisionRef === 'string' && confirmation.decisionRef.trim());
}

/** 删除影响审批仍走原有表单或面板，不能复用代理确认实体的回执。 */
export function isEntityUserDecisionRef(value) {
  return typeof value === 'string' && /^codex-(?:elicitation|panel):[\w-]+$/.test(value);
}

/** 逐项确认和封存还接受标准代理引用，不能把任意代理说明当成确认。 */
export function isEntityReviewDecisionRef(value) {
  return isEntityUserDecisionRef(value) || reviewDecisionSource(value) === 'agent';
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
  // 已确认实体不能通过直接移除记录绕开专项删除审批。正常删除回写会同步撤销对应逐项确认。
  if (review.confirmations.some(row => !entities.has(row?.key))) {
    throw new WorkflowError('V1 已确认的实体被移除，请先确认删除影响并结清请求', 'V1_ENTITY_REVIEW_REQUIRED');
  }
  const pending = [...entities.values()].filter((entity) => !hasEntityConfirmation(review, entity));
  if (pending.length) {
    throw new WorkflowError(`V1 实体尚未全部确认：${pending.map(({ key }) => key).join('、')}`, 'V1_ENTITY_REVIEW_REQUIRED');
  }
}

/** 正式 V1 推进必须有当前数据范围的独立最终确认，表单预检仍可在确认前运行。 */
export function assertFinalizedModuleEntityReview(plan) {
  assertModuleEntityReview(plan);
  if (!plan.entityReview) return;
  const { finalizedAt, finalizationDecisionRef } = plan.entityReview;
  if (typeof finalizedAt !== 'string' || !Number.isFinite(Date.parse(finalizedAt))
    || !isEntityReviewDecisionRef(finalizationDecisionRef)) {
    throw new WorkflowError('V1 当前数据实体缺少有效的最终确认', 'V1_ENTITY_REVIEW_REQUIRED');
  }
}
