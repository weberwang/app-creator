import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { WorkflowError } from './io.mjs';
import { isEntityReviewDecisionRef } from './module-entity-review.mjs';

/** 删除影响表单由 V1 与阶段 3 共用同一输入结构。 */
export const entityDeletionImpactInput = {
  noImpactReason: { type: 'string', maxLength: 2000 },
  impacts: { type: 'array', maxItems: 100, items: { type: 'object', additionalProperties: false,
    required: ['id', 'function', 'design', 'acceptance', 'takeover'], properties: {
      id: { type: 'string' }, function: { type: 'string' }, design: { type: 'string' },
      acceptance: { type: 'string' }, takeover: { type: 'string' },
      entries: { type: 'array', items: { type: 'object', required: ['kind', 'id'], additionalProperties: false,
        properties: { kind: { type: 'string' }, id: { type: 'string' } } } },
    } } },
};

/** 影响描述和标识均须包含可供用户判断的实际文字。 */
function text(value, label, limit = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new WorkflowError(`${label}不能为空或超出长度限制`);
  return value.trim();
}

/** 将方案中的功能和验收条目统一按类型与标识绑定。 */
function entryKey(entry) {
  return JSON.stringify([entry.kind, entry.id]);
}

/** 记录方案当前全部条目，删除实体时默认保护未受影响功能。 */
function entriesOf(plan) {
  if (plan.entries !== undefined && !Array.isArray(plan.entries)) throw new WorkflowError('模块方案条目格式无效');
  const flows = plan.checkedFlows?.map(({ id, description }) => ({ kind: 'flow', id, acceptance: description })) ?? [];
  const entries = [...(plan.entries ?? []), ...flows].filter((entry) => typeof entry?.kind === 'string' && entry.kind.trim()
    && typeof entry.id === 'string' && entry.id.trim()).map(({ kind, id, acceptance }) => ({ kind, id,
      ...(typeof acceptance === 'string' && acceptance.trim() && { hasAcceptance: true }) }));
  if (new Set(entries.map(entryKey)).size !== entries.length) throw new WorkflowError('模块方案条目标识重复');
  return entries;
}

/** 全局实体的验收引用是走查流程 ID，模块实体使用结构化条目标识。 */
function verificationKey(record) {
  const value = record?.verification;
  if (typeof value === 'string') return entryKey({ kind: 'flow', id: value });
  return value && entryKey(value);
}

/** 保留该实体的真实影响范围与原始方案快照，等待用户在卡片确认。 */
export function createEntityDeletionPlan(session, request, input) {
  if (typeof request?.key !== 'string' || !request.key.trim()
    || (session?.entities && !session.entities.has(request.key))) throw new WorkflowError('待删除实体不存在');
  if (!Array.isArray(input?.impacts) || input.impacts.length > 100) throw new WorkflowError('删除影响清单无效');
  const protectedEntries = entriesOf(session.plan);
  const existing = new Set(protectedEntries.map(entryKey));
  const impactIds = new Set();
  const impacts = input.impacts.map((impact) => {
    if (!impact || typeof impact !== 'object' || Array.isArray(impact)) throw new WorkflowError('删除影响内容无效');
    const id = text(impact.id, '影响标识', 200);
    if (impactIds.has(id)) throw new WorkflowError('删除影响标识重复');
    impactIds.add(id);
    if (impact.entries !== undefined && (!Array.isArray(impact.entries) || impact.entries.length > 200)) {
      throw new WorkflowError('影响条目清单无效');
    }
    const entries = (impact.entries ?? []).map((entry) => {
      const reference = { kind: text(entry?.kind, '条目类型', 200), id: text(entry?.id, '条目标识', 200) };
      if (!existing.has(entryKey(reference))) throw new WorkflowError('影响条目不属于当前模块方案');
      return reference;
    });
    if (new Set(entries.map(entryKey)).size !== entries.length) throw new WorkflowError('影响条目重复');
    return { id, function: text(impact.function, '受影响功能'), design: text(impact.design, '影响设计'),
      acceptance: text(impact.acceptance, '影响验收'), takeover: text(impact.takeover, '接手方式'),
      ...(entries.length && { entries }) };
  });
  const recordId = request.key.startsWith('record:') ? request.key.slice('record:'.length) : request.key;
  const record = session.plan.dataLayer?.records?.find(({ id }) => id === recordId);
  const verification = verificationKey(record);
  if (verification && existing.has(verification)
    && !impacts.some((impact) => impact.entries?.some((entry) => entryKey(entry) === verification))) {
    throw new WorkflowError('实体已有验收条目，影响方案必须关联该条目');
  }
  const noImpactReason = impacts.length ? undefined : text(input.noImpactReason, '无影响原因');
  const sharedEntries = (session.plan.dataLayer?.records ?? []).filter(({ id }) => id !== recordId).map(verificationKey).filter(Boolean);
  return { version: randomUUID(), reviewVersion: session.reviewVersion, impacts,
    ...(noImpactReason && { noImpactReason }), protectedEntries, sharedEntries };
}

/** 批准与回写共用取消范围，确保共用条目不会随单项功能一同移除。 */
function cancelledEntryKeys(plan, cancelled) {
  const removed = new Set(plan.impacts.filter(({ id }) => cancelled.has(id)).flatMap(({ entries = [] }) => entries.map(entryKey)));
  if (plan.sharedEntries?.some((key) => removed.has(key))
    || plan.impacts.some((impact) => !cancelled.has(impact.id) && impact.entries?.some((entry) => removed.has(entryKey(entry))))) {
    throw new WorkflowError('取消项与保留项关联同一功能条目，请先调整选择');
  }
  return removed;
}

/** 只有原方案与影响计划均未变化时，才接受用户的逐项取消选择。 */
export function approveEntityDeletionPlan(session, request, input, decisionRef) {
  const plan = request?.deletionPlan;
  if (!plan || plan.version !== input?.planVersion || plan.reviewVersion !== session.reviewVersion || plan.approval) {
    throw new WorkflowError('删除影响方案已变化，请重新读取后确认');
  }
  // 删除影响只绑定受保护条目及其引用，允许无关的文案更新。
  const current = createEntityDeletionPlan(session, request, plan);
  if (!isDeepStrictEqual(current.protectedEntries, plan.protectedEntries) || !isDeepStrictEqual(current.sharedEntries, plan.sharedEntries)) {
    throw new WorkflowError('删除影响方案已变化，请重新读取后确认');
  }
  if (!isEntityReviewDecisionRef(decisionRef)) throw new WorkflowError('缺少用户实际审阅决定');
  const chosen = input.cancelImpactIds;
  if (!Array.isArray(chosen) || new Set(chosen).size !== chosen.length
    || chosen.some((id) => typeof id !== 'string' || !plan.impacts.some((impact) => impact.id === id))) {
    throw new WorkflowError('取消的影响项无效或重复');
  }
  cancelledEntryKeys(plan, new Set(chosen));
  plan.approval = { decisionRef, cancelImpactIds: [...chosen] };
}

/** 结清前核对真实回写，未明确取消的功能和验收条目必须仍然存在。 */
export function assertEntityDeletionApplied(session, request) {
  const plan = request?.deletionPlan;
  if (!plan || !isEntityReviewDecisionRef(plan.approval?.decisionRef) || !Array.isArray(plan.approval.cancelImpactIds)
    || !Array.isArray(plan.protectedEntries) || !Array.isArray(plan.impacts)) {
    throw new WorkflowError('删除实体前需要用户确认影响方案');
  }
  const cancelled = new Set(plan.approval.cancelImpactIds);
  if (cancelled.size !== plan.approval.cancelImpactIds.length
    || [...cancelled].some((id) => !plan.impacts.some((impact) => impact.id === id))) throw new WorkflowError('删除影响确认无效');
  const removed = cancelledEntryKeys(plan, cancelled);
  // 批准后接手实体可能新增验收引用，原快照无法覆盖这类变化。
  for (const record of session.plan.dataLayer?.records ?? []) {
    if (`record:${record.id}` !== request.key && removed.has(verificationKey(record))) {
      throw new WorkflowError(`取消项与保留项关联同一功能条目，实体 ${record.id} 仍引用已取消的验收条目`);
    }
  }
  const current = new Map(entriesOf(session.plan).map((entry) => [entryKey(entry), entry]));
  for (const entry of plan.protectedEntries) {
    const key = entryKey(entry);
    if (removed.has(key) && current.has(key)) throw new WorkflowError(`已取消的方案条目仍然存在：${entry.kind}:${entry.id}`);
    if (!removed.has(key) && !current.has(key)) throw new WorkflowError(`保留的方案条目已被删除：${entry.kind}:${entry.id}`);
    if (!removed.has(key) && entry.hasAcceptance && !current.get(key)?.hasAcceptance) {
      throw new WorkflowError(`保留的方案条目缺少验收说明：${entry.kind}:${entry.id}`);
    }
  }
}
