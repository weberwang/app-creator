import { recordKey } from './reference-keys.mjs';
import { isAbsolute } from 'node:path';
import { readAppWorkshop } from './app-workshop-state.mjs';
import { readJson, WorkflowError } from './io.mjs';
import { batchCheck } from './workshop-review-results.mjs';
import { reviewNodes, resetRestriction } from './workshop-review-dependencies.mjs';
import { reviewRecheck } from './workshop-recheck.mjs';
import { pendingInCurrentStage, projectRoundId, reviewLocation } from './workshop-entry.mjs';
import { readWorkshopContinuationForSource } from './workshop-continuation.mjs';
import { reviewDecisionSource } from './workshop-review-decision.mjs';
import { historyRows, historyScope } from './workshop-history-store.mjs';

/** 已有专用逐项确认和封存的实体不能用整卡批准替代。 */
const entities = new Set(['entity-review', 'foundation-data']);
/** 终态和正在执行的任务不重新领取，返回原编号供核对。 */
const claimable = new Set(['registered', 'delivering', 'delivery-unknown', 'waiting']);

/** 已选技术路线也持有同步授权。用户另提修改时须先撤回，不能沿用旧授权同步新需求。 */
export function signedReview(decision) {
  return decision === 'APPROVED' || decision === 'ROUTES_SELECTED';
}

/** 公开标识只用于定位。决定必须通过审阅入口确认，服务端仍要重读同一轮的真实材料。 */
function targetKey(parts) {
  return recordKey(...parts);
}

/** 只投影可供用户辨别工作项的字段，避免把控制器内部引用带到聊天。 */
function itemSummary(item) {
  const { id, projectId, title, stageId, stageLabel, visualStage, state, stateLabel, path, blocking } = item;
  return { workItemPath: path, workItemId: id, projectId, title, stageId, stageLabel, visualStage, state, stateLabel, blocking };
}

/** 查找已经验签的原决定。实体封存和普通草稿引用不能交给整卡推进器。 */
function decisionReference(row) {
  if (!['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(row.decision) || entities.has(row.kind)) return;
  return row.decisionRef ?? row.reviewRef ?? (row.kind === 'display-plan' ? row.source : undefined);
}

/** 仅用当前正式记录查找既有交接，不重新登记、发送消息或领取任务。 */
function existingContinuation(repo, item, row, source) {
  const node = [row.phaseId, row.visualStage ?? '', row.kind === 'display-plan' ? 'sketch' : row.kind ?? 'concept'].join('/');
  const value = readWorkshopContinuationForSource(repo, { workItemPath: item.path, node,
    intent: row.decision === 'APPROVED' ? 'advance' : 'revise', source });
  if (!value) return;
  // 已有任务只回传状态与编号，不能从只读查询取走其他对话的领取凭据或重复发送交接。
  return { requestId: value.requestId, status: value.status, ...(value.detail && { detail: value.detail }) };
}

/** 单个卡片在窗口内可使用原始编号或 round 别名，两者都要防止误覆盖。 */
function editingCheck(repo, item, row, version, isEditing) {
  const location = reviewLocation(row.kind ?? 'concept', version, item);
  return isEditing(repo, item.path, row.id) || isEditing(repo, item.path, projectRoundId(repo, item.path, location));
}

/** 对照传入的真实审阅版本，不用活动时间、标题或列表顺序隐式指定目标。 */
function describeReview(context, row, rows, isEditing) {
  const { repo, item, work } = context;
  const version = row.pendingSource?.generation ?? row.reviewVersion;
  const kind = row.kind ?? 'concept';
  const current = row.phaseId === item.stageId && (!row.visualStage || row.visualStage === item.visualStage);
  const siblings = rows.filter((entry) => entry.phaseId === row.phaseId && entry.recheckSource);
  const recheck = reviewRecheck(repo, work, item.path, row, siblings, item.staleStageIds);
  const stale = Boolean(row.sourceChanged || recheck || (current && item.staleStageIds?.length));
  // 决定前后保留同一代次的定位，以便并发操作或响应丢失时返回真实结果。撤回必须使用已决定的标识。
  const roundId = targetKey([repo, item.projectId, item.path, item.id, item.reviewRound, row.phaseId,
    row.visualStage, kind, row.id, row.reviewId, version ?? row.decisionKey, row.routeDraftVersion]);
  const targetId = row.decision === 'PENDING' && !stale ? roundId
    : targetKey([roundId, row.decisionKey, row.decision, recheck?.key, stale]);
  const pending = current && !stale && pendingInCurrentStage(item, row)
    && Boolean(row.pendingSource || row.manifestRef || entities.has(kind) || (kind === 'display-plan' && version != null));
  const editing = editingCheck(repo, item, row, version, isEditing);
  const resetReason = resetRestriction(work, row);
  const summary = { targetId, title: row.title, stageId: row.phaseId, visualStage: row.visualStage, kind,
    ...(row.reviewId && { batchId: row.reviewId }), decision: row.decision, decisionSource: row.decisionSource ?? reviewDecisionSource(row.userMessageRef),
    current, pending, ...(editing && { editing }), ...(row.selectedId && { selectedId: row.selectedId }),
    ...(row.choiceAnswers && { choiceAnswers: row.choiceAnswers }),
    ...(row.feedback && { feedback: row.feedback }), ...(row.selectionDetails && { selectionDetails: row.selectionDetails }),
    ...(stale && { stale, reason: recheck?.message || row.reason || '审阅依据已变化，请先核对上游。' }),
    ...(pending && entities.has(kind) && { entityReview: true }),
    ...(recheck?.key && !recheck.returnRequired && { canRecheck: true }),
    canUndo: !stale && !resetReason };
  // 查到旧决定时也提示改稿入口，避免把另一个待审批次或原有推进请求当作修改目标。
  if (signedReview(row.decision) && summary.canUndo && !editing) summary.revisionIntent = 'revise';
  // 资产纯文字意见只进入历史。聊天回读既显示待审状态也显示同轮意见，不能把历史状态用作批准依据。
  if (pending && kind === 'asset-review') {
    context.history ??= historyRows(historyScope(repo, item.path));
    const revision = version;
    const latest = context.history.find((entry) => entry.current && entry.kind === kind && entry.batchId === row.reviewId
      && entry.stageId === row.phaseId && entry.visualStage === row.visualStage && entry.revision === revision);
    if (latest?.status === 'REJECTED' && latest.feedback) {
      summary.pendingFeedback = { feedback: latest.feedback, decisionSource: latest.decisionSource };
    }
  }
  const source = current && !stale && decisionReference(row);
  if (source) {
    summary.decisionRef = source;
    try { summary.workshopContinuation = existingContinuation(repo, item, row, source); }
    catch (error) { summary.continuationError = error.message; }
  }
  return { row, roundId, summary, recheck, resetReason };
}

/** 工坊总览允许展示最近活动项目。聊天写入必须先有唯一的工作项，再在该工作项内确认具体目标。 */
export function chatReviewContext({ projectPath, workItemPath }, isEditing) {
  if (!isAbsolute(projectPath)) throw new WorkflowError('聊天审阅须提供项目绝对路径');
  const dashboard = readAppWorkshop(projectPath, { workItemPath });
  const { project: { path: repo }, workItems, current: item } = dashboard;
  if (!item || (!workItemPath && workItems.length !== 1)) {
    return { repo, dashboard, choices: workItems.map(itemSummary) };
  }
  const work = readJson(repo, item.path, '工作项');
  const rows = reviewNodes(repo, item.path, work, { checkBatch: batchCheck(work), includePendingSketch: true });
  const context = { repo, dashboard, item, work };
  const reviews = rows.filter((row) => row.decision !== 'NOT_REQUIRED')
    .map((row) => describeReview(context, row, rows, isEditing));
  return { ...context, reviews };
}

/** 改稿可指向已通过的上游阶段。只在目标唯一时给出具体操作，查询本身不撤回决定。 */
function revisionAction(reviews) {
  if (!reviews.length) return { status: 'inspected', message: '未找到审阅记录，请核对工作项和实际影响范围。' };
  if (reviews.length > 1) return { status: 'choose-review',
    message: '按用户所指的阶段、内容和批次定位，不能默认选待审项。撤回原决定时用该行的 targetId 请求 revise 并传 feedback。' };
  const [row] = reviews;
  if (row.editing) return { status: 'editing', message: '请先处理原卡未提交的输入或附件。' };
  if (row.stale) return { status: 'stale', message: row.reason };
  if (row.entityReview) return { status: 'entity-review', message: '请通过实体专用工具修改并重新封存。' };
  if (row.pendingFeedback) return { status: 'feedback', message: '本轮已有资产修改意见，请核对并合并新要求，不重复提交相同意见。' };
  if (row.revisionIntent || row.pending) return { status: 'revise', targetId: row.targetId, intent: 'revise',
    message: row.revisionIntent
      ? '仅撤回原决定时调用 request_workshop_chat_review，传本次 targetId、intent=revise 和 feedback。确认影响范围后修订原批次并重新送审，等待新确认。'
      : '按本轮修改意见请求 revise，修订同一批次后重新送审。' };
  if (row.decision === 'REJECTED') return { status: 'feedback', message: '按已退回的意见修订同一批次并重新送审。' };
  return { status: 'blocked', message: '请先在工坊核对当前阶段和可回退范围，不沿用旧确认修改。' };
}

/** 明确当前状态的安全下一步。暂停、跳过和继续等口头意图都不产生确认。 */
function nextAction(reviews, purpose, item) {
  if (purpose === 'pause') return { status: 'paused', message: '保留原稿和待审状态，不签署、不自动推进。' };
  if (purpose === 'skip') return { status: 'unchanged', message: '本次不处理该项。仍需确认的审阅继续阻断依赖它的工作。' };
  if (purpose === 'revise') return revisionAction(reviews);
  const stale = reviews.some((row) => row.stale && row.current);
  if (item.staleStageIds?.length || stale) return { status: 'stale', message: '请先核对已变化的材料和上游决定。' };
  const pending = reviews.filter((row) => row.pending);
  if (pending.length > 1) return { status: 'choose-review', message: '存在多项待审，请按工作项、批次和标题明确目标。' };
  if (pending.length) {
    const [row] = pending;
    if (row.editing) return { status: 'editing', message: '原卡有未提交的输入或附件，请先处理原卡草稿。' };
    if (row.entityReview) return { status: 'entity-review', message: '请用实体专用工具逐项审阅、回写和封存。' };
    if (row.pendingFeedback) return { status: 'feedback', message: '当前资产仍待审，请按本轮已有意见返修，勿重复提交意见。' };
    return { status: 'pending', message: '当前仍待审。讨论或说“继续”不会批准当前稿件。' };
  }
  const tasks = reviews.filter((row) => row.current && row.workshopContinuation && claimable.has(row.workshopContinuation.status));
  if (tasks.length > 1) return { status: 'choose-continuation', message: '有多项可继续的工作，请先明确目标。' };
  if (tasks.length === 1 && purpose === 'continue') {
    return { status: 'claim', requestId: tasks[0].workshopContinuation.requestId, message: '先领取原续作请求，领取成功后再执行。' };
  }
  if (reviews.some((row) => row.revisionIntent)) return { status: 'inspected',
    message: '明确的日常规则按原路径修改，同步受影响的文件并复验，沿用原确认和绑定。仅撤回原决定时按 targetId 请求 revise 并传 feedback，改后重新送审。' };
  return { status: 'inspected', message: '按控制器状态及原续作进度处理，勿重复提交或领取。' };
}

/** 普通问答只读，不创建审阅槽、令牌、预览或新的交接请求。 */
export function readWorkshopChat(args, isEditing) {
  const { choices, item, repo, dashboard, reviews } = chatReviewContext(args, isEditing);
  const result = { projectPath: repo, warnings: dashboard.warnings };
  if (choices) return { ...result, status: choices.length ? 'choose-work-item' : 'no-work-item', workItems: choices };
  const entries = reviews.map(({ summary }) => summary);
  return { ...result, ...itemSummary(item), reviews: entries, ...nextAction(entries, args.purpose, item) };
}
