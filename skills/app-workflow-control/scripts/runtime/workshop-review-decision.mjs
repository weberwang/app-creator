import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { WorkflowError } from './io.mjs';

/** 来源只随本次审阅提交的异步调用链传播，并发的卡片提交仍使用自己的上下文。 */
const decisionContext = new AsyncLocalStorage();
/** 仅识别服务端 randomUUID 生成的标准小写 UUID v4，拒绝任意文本或拼接引用。 */
const decisionRef = /^codex-(panel|elicitation|agent):[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 只有明确选择代理操作才免宿主表单，不能把缺少表单能力或取消当成授权。 */
export const delegatedOption = { type: 'boolean', enum: [true, false],
  description: '在用户授权范围内代为确认时传 true，记录为代理操作。省略或 false 使用宿主表单。' };

/** 绑定本次操作的真实渠道，提交凭据始终由服务端生成。 */
export function withChatReviewDecision(operation, delegated = false) {
  return decisionContext.run(delegated === true ? 'agent' : 'chat', operation);
}

/** 纯反馈也需登记提交渠道，但不能因此生成可放行的正式确认。 */
export function currentReviewDecisionSource() {
  return decisionContext.getStore() ?? 'panel';
}

/** 表单等待期间其他入口可能先完成。锁内已存在决定时，聊天只能回读，不能按卡片重试路径再次交接。 */
export function guardExistingChatDecision() {
  if (currentReviewDecisionSource() !== 'panel') throw new WorkflowError('本轮已有审阅决定，请核对原记录', 'REVIEW_DECIDED');
}

/** 引用前缀唯一标识渠道，代理操作不生成本人表单回执。 */
const prefixes = { chat: 'elicitation', panel: 'panel', agent: 'agent' };

/** 决定引用与来源由同一处签发，避免不同入口产生互相矛盾的身份。 */
export function newReviewDecisionIdentity() {
  const decisionSource = currentReviewDecisionSource();
  const prefix = 'codex-' + prefixes[decisionSource];
  return { decisionSource, userMessageRef: `${prefix}:${randomUUID()}` };
}

/** 展示时从实际引用推导来源，无法核实的记录不猜测渠道。 */
export function reviewDecisionSource(userMessageRef) {
  const match = typeof userMessageRef === 'string' && decisionRef.exec(userMessageRef);
  if (match) return match[1] === 'elicitation' ? 'chat' : match[1];
}

/** 既有卡片记录只保存引用。表单和代理记录必须显式标明来源，且与引用一致。 */
export function isReviewDecisionIdentity(record) {
  const source = reviewDecisionSource(record?.userMessageRef);
  if (!source) return false;
  return source === record.decisionSource || (source === 'panel' && record.decisionSource === undefined);
}
