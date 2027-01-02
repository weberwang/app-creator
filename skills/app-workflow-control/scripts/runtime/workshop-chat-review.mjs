import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { WorkflowError } from './io.mjs';
import { chatReviewContext, readWorkshopChat, signedReview } from './workshop-chat-targets.mjs';
import { chatReviewForm } from './workshop-chat-form.mjs';
import { pendingReviewSnapshot, resubmissionReview } from './workshop-pending-review.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from './workshop-review-results.mjs';
import { reviewSubmitTool } from './workshop-editor-tools.mjs';
import { choiceAnswersSchema } from './project-review-choices.mjs';
import { readResetPreview } from './workshop-reset-previews.mjs';
import { delegatedOption, withChatReviewDecision } from './workshop-review-decision.mjs';

/** 操作必须定位到项目内的具体工作项，不能传入决定凭据或伪造来源。 */
const destination = {
  projectPath: { type: 'string', description: '项目绝对路径。' },
  workItemPath: { type: 'string', description: '已明确的项目内工作项相对路径。' },
};
/** 仅允许可在确认表单中直接核对的候选，路线与材料绑定由服务端读取。 */
const selection = {
  languages: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string' } },
  defaultLanguage: { type: 'string' },
  orientation: { type: 'string', enum: ['portrait', 'landscape'] },
  allowLanguageSwitch: { type: 'boolean', description: '支持至少两种语言时，可在设置中提供手动切换语言的入口。' },
  customDirection: { type: 'string', maxLength: 2000 },
};

/** 在紧凑目录下只读查询并入 read_workshop，确认工具独立保留，不能通过查询分发写操作。 */
export const chatReviewTools = [{
  name: 'read_workshop_chat', title: '核对聊天涉及的审阅',
  description: '只读列出工作项、有效轮次、待审与续作。明确撤回或重审原卡时先传 purpose=revise 定位原决定。日常规则按原路径同步，无需撤回。',
  annotations: { readOnlyHint: true },
  inputSchema: { type: 'object', required: ['projectPath'], additionalProperties: false,
    properties: { ...destination, purpose: { type: 'string', enum: ['inspect', 'revise', 'continue', 'pause', 'skip'],
      description: '撤回原决定用 revise。日常增改用 inspect 核对本模块，沿用已有确认与绑定。' } } },
}, {
  name: 'request_workshop_chat_review', title: '在聊天中提交审阅',
  description: '确认、退稿、撤回或重审前先查 read_workshop_chat。撤回原确认再改稿时用已决定的 targetId 请求 revise 并传 feedback。明确的日常规则同步不调用此工具。' +
    '默认使用宿主表单，取消不写入。授权代理用 delegated=true 并明确提供各项选择。撤回时先核对影响，再带返回的 impactId 提交。不得用作实际验收、删除、导出或发布授权。',
  annotations: { readOnlyHint: false, destructiveHint: true },
  inputSchema: { type: 'object', required: ['projectPath', 'workItemPath', 'targetId', 'intent'], additionalProperties: false,
    properties: { ...destination, targetId: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' },
      delegated: delegatedOption,
      impactId: { type: 'string', description: '代理撤回时回传本次预览的编号，目标和原因须保持一致。' },
      choiceAnswers: { ...choiceAnswersSchema, description: '代理确认文字选择题时，按本轮题号和选项编号逐题作答。' },
      intent: { type: 'string', enum: ['approve', 'revise', 'undo', 'recheck'] },
      feedback: { type: 'string', maxLength: 4000, description: '修改或撤回已确认内容时必填，原因限 1000 字。退回待审稿时可预填修改意见。' },
      selectedId: { type: 'string', description: '候选标识。代理提交时直接采用，原生表单中作为初值。' },
      selectionDetails: { type: 'object', properties: selection, additionalProperties: false } } },
}];

/** 同一进程内等候表单期间不重复打扰用户。跨连接仍由原有工作项锁及版本校验裁决。 */
const awaiting = new Set();

/** 嵌套的候选初值也只允许声明字段，不能夹带技术方案、确认或删除授权。 */
function validateProposal({ intent, feedback, selectedId, selectionDetails: details, delegated, impactId, choiceAnswers }) {
  if (delegated !== undefined && typeof delegated !== 'boolean') throw new WorkflowError('代理标识必须为布尔值');
  if (impactId !== undefined && (!delegated || !['revise', 'undo'].includes(intent))) throw new WorkflowError('仅代理撤回可使用预览编号');
  if (choiceAnswers !== undefined && (!delegated || intent !== 'approve')) throw new WorkflowError('仅代理确认可提交分组选择');
  if (feedback !== undefined && (!['revise', 'undo'].includes(intent) || feedback.length > 4000)) {
    throw new WorkflowError('修改意见请单独退回，不能和批准或重审合并');
  }
  if (intent !== 'approve' && (selectedId !== undefined || details !== undefined)) throw new WorkflowError('只有确认提议可带候选初值');
  if (details === undefined) return;
  if (!details || typeof details !== 'object' || Array.isArray(details) || !Object.keys(details).length
    || Object.keys(details).some((key) => !Object.hasOwn(selection, key))) throw new WorkflowError('选择初值包含无效字段');
  for (const [key, value] of Object.entries(details)) {
    if (key === 'languages') {
      if (!Array.isArray(value) || !value.length || value.some((code) => typeof code !== 'string' || !code.trim())
        || new Set(value).size !== value.length) throw new WorkflowError('支持语言初值无效');
    } else if (key === 'allowLanguageSwitch') {
      if (typeof value !== 'boolean') throw new WorkflowError('手动切换语言初值无效');
    } else if (typeof value !== 'string' || !value.trim() || value.length > 2000) throw new WorkflowError('选择初值无效');
  }
}

/** 业务结果不携带卡片令牌、内部 HTML、临时预览凭据或未提交的卡内输入。 */
function unchanged(status, message, target) {
  return { status, recorded: false, message, ...(target && { review: target.summary }) };
}

/** 只通知同一项目的原窗口，明确哪一版已经失效，不让其他正在浏览的卡片自动退出。 */
function notifyChange(initial, host, feedbackOnly = false) {
  const { context: { dashboard, item }, target: { row } } = initial;
  const reviewVersion = row.pendingSource?.generation ?? row.reviewVersion;
  const change = !feedbackOnly && reviewVersion != null ? { workItemPath: item.path, reviewVersion } : undefined;
  host.notify(dashboard, change);
}

/** 并发或重试返回已存在的决定。不同意见只能在用户明确选择既有决定并预览影响后撤回。 */
function decided(target, input) {
  const { summary } = target;
  const approved = signedReview(summary.decision);
  const conflict = (input.intent === 'approve' && !approved) || (input.intent === 'revise' && approved)
    || (input.feedback && input.feedback.trim() !== summary.feedback)
    || (input.selectedId && input.selectedId !== summary.selectedId)
    || (input.choiceAnswers && !isDeepStrictEqual(input.choiceAnswers, summary.choiceAnswers))
    || (input.selectionDetails && !isDeepStrictEqual(input.selectionDetails, summary.selectionDetails));
  const message = conflict ? '本轮已有不同的决定，未覆盖原记录。请先核对原决定及撤回影响。'
    : summary.workshopContinuation ? '本轮已有决定，请沿用原记录和续作进度。' : '本轮已有决定，暂未查到续作。请回读工坊进度，不要重新签署。';
  return { ...unchanged(conflict ? 'conflict' : 'already-decided', message, target),
    decision: summary.decision, workshopContinuation: summary.workshopContinuation };
}

/** 每次重新定位时只接受初始工作项和版本。不将过期的批准重定向到后来的新稿。 */
function locate(input, host) {
  const context = chatReviewContext(input, host.isEditing);
  const target = context.reviews?.find(({ summary }) => summary.targetId === input.targetId);
  if (!target) {
    const completed = context.reviews?.find(({ roundId, summary }) => roundId === input.targetId
      && !summary.stale && summary.decision !== 'PENDING');
    return { stopped: completed && ['approve', 'revise'].includes(input.intent) ? decided(completed, input)
      : unchanged('stale', '审阅目标、轮次或材料已变化。请重新查询并核对当前稿件。') };
  }
  const { summary } = target;
  if (summary.editing) return { stopped: unchanged('editing', '原卡有未提交的输入或附件，请先在原卡提交或明确放弃草稿。', target) };
  if (input.intent === 'revise' && summary.pendingFeedback && input.feedback?.trim() === summary.pendingFeedback.feedback) {
    return { stopped: unchanged('already-feedback', '本轮已收到相同意见，原稿仍然待审。', target) };
  }
  if (summary.entityReview) return { stopped: unchanged('entity-review', '请通过实体专用工具逐项审阅并单独封存。', target) };
  if (input.intent === 'recheck') {
    if (!summary.canRecheck) return { stopped: unchanged('card-required', summary.reason || '当前没有可直接重审的稿件。', target) };
  } else if (summary.stale) return { stopped: unchanged('stale', summary.reason, target) };
  else if (input.intent === 'undo' || (input.intent === 'revise' && signedReview(summary.decision))) {
    if (!summary.canUndo) return { stopped: unchanged('blocked', target.resetReason || '该记录无法撤回。', target) };
  } else if (summary.decision !== 'PENDING') return { stopped: decided(target, input) };
  else if (!summary.pending) return { stopped: unchanged('blocked', '该稿件不属于当前待审阶段，请核对工作项。', target) };
  return { context, target };
}

/** 表单等待期间不持有文件锁；恢复执行时再核对原始范围、上游和草稿。 */
function revalidate(initial, input, host) {
  const latest = locate(input, host);
  if (latest.stopped) {
    // 另一进程刚写入决定时，交接可能尚未登记。走同一回读路径，不能提前返回一个缺少编号的结果。
    if (latest.stopped.decision && !latest.stopped.workshopContinuation) {
      throw new WorkflowError('本轮决定已由其他入口提交，请核对交接进度', 'REVIEW_DECIDED');
    }
    if (latest.stopped.decision || latest.stopped.status === 'stale') notifyChange(initial, host);
    return latest.stopped;
  }
  const { item } = initial.context;
  const now = latest.context.item;
  if (latest.target.row.decisionKey !== initial.target.row.decisionKey
    || !isDeepStrictEqual(latest.target.summary.pendingFeedback, initial.target.summary.pendingFeedback)
    || item.stageId !== now.stageId || item.visualStage !== now.visualStage || item.state !== now.state) {
    return unchanged('stale', '等待确认期间审阅状态发生了变化，请核对最新内容。');
  }
}

/** 同意框以外不允许客户端提供任何额外操作或任意目标。 */
function confirmation(message, title) {
  return { mode: 'form', message, requestedSchema: { type: 'object', required: ['confirm'],
    properties: { confirm: { type: 'boolean', title, default: false } } } };
}

/** 为所有原生表单补上来自工作项的身份，卡片草稿不会自动合并进聊天意见。 */
async function ask(initial, form, host, signal) {
  const { item, dashboard } = initial.context;
  const { summary } = initial.target;
  const line = [dashboard.project.name, item.projectId, item.id, item.title, summary.batchId, summary.targetId.slice(0, 12)]
    .filter(Boolean).map((part) => String(part).replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim()).join(' · ');
  const message = [line, form.message, '其他窗口里未提交的文字或附件不会随本次操作保存。如需保留并提交，请取消并返回原卡。'].join('\n\n');
  signal.throwIfAborted();
  const content = await host.ask({ ...form, message }, signal);
  signal.throwIfAborted();
  if (!content) return;
  if (content.confirm !== true || Object.keys(content).some((key) => !Object.hasOwn(form.requestedSchema.properties, key))) {
    throw new WorkflowError('请核对表单并明确勾选确认');
  }
  return content;
}

/** 撤回沿用单卡依赖分析与原子回退，仅使相关决定失效，保留文件、无关决定和原历史。 */
async function resetDecision(initial, input, host, signal) {
  const { context: { repo, item }, target } = initial;
  const reason = input.feedback?.trim();
  if (!reason || reason.length > 1000) throw new WorkflowError('撤回决定或修改已批准内容前，请提供 1 至 1000 字的原因');
  if (input.impactId) {
    // 预览只授权同一项目、工作项、原决定和原因。锁内还会复算下游范围，旧预览不能确认新影响。
    const saved = readResetPreview(repo, input.impactId);
    if (saved.mode !== 'review' || saved.result || saved.input.reviewId !== target.row.id
      || saved.input.workItemPath !== item.path || saved.input.reason !== reason) {
      throw new WorkflowError('撤回预览与当前目标或原因不符，请重新预览');
    }
    if (saved.locks.some(path => host.isEditing(repo, path))) return unchanged('editing', '受影响的工作项有未提交草稿。', target);
    return commitReset(initial, input, host, signal, input.impactId, reason);
  }
  const preview = await previewWorkshopReviewReset(repo, { workItemPath: item.path, reviewId: target.row.id, reason });
  const affected = new Set([item.path, ...preview.affectedReviews.map((entry) => entry.workItemPath),
    ...preview.affectedStages.map((stage) => stage.workItemPath)]);
  /** 跨阶段时一并核对下游窗口，避免回退时使仍在编辑的原稿失效。 */
  const editing = () => [...affected].some((path) => host.isEditing(repo, path));
  const busy = unchanged('editing', '受影响的工作项有未提交草稿，请先处理原卡输入或附件。', target);
  const changed = revalidate(initial, input, host);
  if (changed || editing()) return changed || busy;
  const impact = [
    '撤回「' + preview.review.title + '」的原决定并重新审阅，保留工程文件和审阅历史。',
    '原因「' + reason + '」',
    ...preview.affectedStages.map(({ label }) => '回退阶段 · ' + label),
    ...preview.affectedReviews.map(({ workItemId, stage, title, decision }) => ['失效审阅', workItemId, stage, title, decision].join(' · ')),
    '保留其他 ' + preview.retainedReviews.length + ' 项审阅。',
    ...preview.warnings,
  ].join('\n');
  if (input.delegated) {
    return { ...unchanged('preview', '请核对撤回范围，确认后用相同参数和 impactId 再次提交。', target), impact, impactId: preview.token };
  }
  if (impact.length > 5000) return unchanged('card-required', '涉及的下游较多，请在工坊查看完整回退范围后确认。', target);
  const answer = await ask(initial, confirmation(impact, '我已核对影响范围，确认撤回并重新审阅'), host, signal);
  if (!answer) return unchanged('cancelled', '已取消，原决定不变。');
  const stop = revalidate(initial, input, host);
  if (stop || editing()) return stop || busy;
  return commitReset(initial, input, host, signal, preview.token, reason);
}

/** 两种渠道共用锁内范围复核、历史和重新送审提示。 */
async function commitReset(initial, input, host, signal, token, reason) {
  const { context: { repo, item, work }, target } = initial;
  const result = await withChatReviewDecision(() => applyWorkshopReviewReset(repo, token, signal), input.delegated);
  notifyChange(initial, host);
  if (input.intent === 'revise') {
    // 重置只撤回旧签名。即使原槽已显示待审，也必须送入修订后的正文或清单，再单独核对。
    const { stageId, visualStage, kind, batchId } = target.summary;
    const review = resubmissionReview(work, target.row);
    const resubmit = { workItemPath: item.path, stageId, visualStage, kind, batchId, review };
    return { status: 'reset', recorded: true, ...result, reason, resubmit,
      message: '已撤回原决定。按意见修订同一项和批次，用最新材料调用 refresh_app_workshop 重新送审，当前对话没有原卡时用 show_app_workshop。'
        + '不要传旧 previousReview。回读新稿的 PENDING，重新确认后再推进。' };
  }
  return { status: 'reset', recorded: true, ...result, reason, message: '已撤回受影响的决定。请按原因修订并重新送审，原交接不再作为放行依据。' };
}

/** 仅使用服务器派生的原槽和材料路径。重开只能得到待审稿，不能顺便批准。 */
function reopen(initial, host, signal, recheckKey) {
  const { context: { repo, item, dashboard }, target } = initial;
  const session = { scope: { view: 'project-workshop.html', projectPath: repo }, snapshot: dashboard };
  return pendingReviewSnapshot(session, { projectPath: repo, workItemPath: item.path, reviewId: target.row.id, recheckKey },
    signal, host.dispatch);
}

/** 换稿只重建当前阶段的待审轮次，包含阶段回退的重审留给原有工坊预览。 */
async function recheckReview(initial, input, host, signal) {
  const { target } = initial;
  const prompt = '为「' + target.row.title + '」按已变化的材料重新送审。旧版不再用于放行，新稿仍需单独审阅。';
  const answer = input.delegated || await ask(initial, confirmation(prompt, '确认重新送审'), host, signal);
  if (!answer) return unchanged('cancelled', '已取消重新送审。');
  const stop = revalidate(initial, input, host);
  if (stop) return stop;
  await reopen(initial, host, signal, target.recheck.key);
  notifyChange(initial, host);
  return { status: 'rechecked', recorded: false, message: '新稿已待审，请重新核对。' };
}

/** 只返回真实提交产生的公开字段；资产的纯反馈没有决定文件，也不能领取推进任务。 */
function submitted(value) {
  const { decision, decisionRef, decisionSource, approval, feedback, feedbackOnly, selectedId, choiceAnswers,
    selectionDetails, routeSyncRequired, workshopContinuation } = value;
  if (feedbackOnly) return { status: 'feedback', recorded: false, decision: 'PENDING', decisionSource, feedback, feedbackOnly,
    message: '已记录本轮返修意见，原稿仍然待审。' };
  if (!decisionRef) throw new WorkflowError('未取得可核对的正式决定，请回读工坊状态');
  return { status: 'recorded', recorded: true, decision, decisionRef,
    decisionSource, approval, feedback, selectedId, choiceAnswers, selectionDetails, routeSyncRequired, workshopContinuation };
}

/** 整卡申请只能调用从真实资源映射出来的提交器，复用原来的草稿事务、版本锁、历史和交接登记。 */
async function submitDecision(initial, input, host, signal) {
  const { target } = initial;
  // 取锁退避统一由控制器负责，避免重放已经签发令牌的开卡操作。
  const { uri, snapshot } = await reopen(initial, host, signal);
  const submit = reviewSubmitTool(uri);
  if (!submit || !snapshot.token || snapshot.decision !== 'PENDING'
    || snapshot.reviewVersion !== (target.row.pendingSource?.generation ?? target.row.reviewVersion)) {
    return unchanged('stale', '未能核对本轮审阅，未提交决定。');
  }
  if (snapshot.tabReview?.edits?.some(({ operation }) => ['edit', 'delete', 'add'].includes(operation))) {
    return unchanged('editing', '原卡有已保存的逐项修改，请回卡核对后统一提交。', target);
  }
  const { title, stageId, visualStage, kind } = target.summary;
  const proposal = chatReviewForm(snapshot, { ...input, title, stageId, visualStage, kind });
  if (proposal.cardRequired) return unchanged('card-required', proposal.cardRequired, target);
  const before = revalidate(initial, input, host);
  if (before) return before;
  let args = proposal.delegatedSubmission;
  if (!args) {
    const content = await ask(initial, proposal.form, host, signal);
    if (!content) return unchanged('cancelled', '未确认本次操作，审阅状态不变。');
    args = proposal.submission(content);
  }
  signal.throwIfAborted();
  // 并发裁决只比较当前渠道最终提交的意见和选项。
  initial.confirmed = { ...input, feedback: args.feedback, selectedId: args.selectedId,
    selectionDetails: args.selectionDetails, choiceAnswers: args.choiceAnswers };
  const stop = revalidate(initial, initial.confirmed, host);
  if (stop) return stop;
  const output = await withChatReviewDecision(() => host.submit(submit, { token: snapshot.token, ...args }, signal), input.delegated);
  if (output.isError) throw new WorkflowError(output.content?.[0]?.text || '审阅提交失败');
  notifyChange(initial, host, output.structuredContent?.feedbackOnly);
  return submitted(output.structuredContent);
}

/** 两个进程可能同时取得用户答复。只等候并回读另一个进程的落盘结果，绝不重放提交、夺锁或重新弹表。 */
async function resolveConcurrentReview(initial, input, host, signal, error) {
  const busy = error.code === 'BUSY';
  const waits = busy || error.code === 'REVIEW_DECIDED' ? [25, 50, 100, 200, 400] : [0];
  for (const wait of waits) {
    if (wait) await delay(wait, undefined, { signal });
    const { stopped } = locate(initial.confirmed ?? input, host);
    if (!stopped) continue;
    if (['editing', 'already-feedback'].includes(stopped.status)) return stopped;
    if (!['already-decided', 'conflict', 'stale'].includes(stopped.status)) break;
    // 决定和续作分别持锁，允许另一端完成交接登记后再回传同一编号。
    if (stopped.decision && !stopped.workshopContinuation && wait !== waits.at(-1)) continue;
    notifyChange(initial, host);
    return stopped;
  }
  if (busy) return unchanged('busy', '工作项被占用，暂未查到结果，未重复提交。请稍后只读查询原稿和续作进度。');
  throw error;
}

/** 代理须显式指定，缺失表单、表单取消和只读查询都不自动转为代理确认。 */
export async function callWorkshopChat(name, input, host, signal) {
  if (name === 'read_workshop_chat') return readWorkshopChat(input, host.isEditing);
  validateProposal(input);
  const initial = locate(input, host);
  if (initial.stopped) return initial.stopped;
  signal.throwIfAborted();
  if (input.impactId && input.intent === 'revise' && !signedReview(initial.target.row.decision)) {
    throw new WorkflowError('预览编号只能用于撤回原决定');
  }
  if (!input.delegated && !host.ask) return unchanged('card-required', '宿主未提供聊天确认表单，请在原审阅卡继续。', initial.target);
  const key = initial.target.roundId;
  if (awaiting.has(key)) return unchanged('awaiting-confirmation', '该轮已有待处理的确认表单，请先完成或取消它。');
  awaiting.add(key);
  try {
    if (input.intent === 'recheck') return await recheckReview(initial, input, host, signal);
    if (input.intent === 'undo' || signedReview(initial.target.row.decision)) return await resetDecision(initial, input, host, signal);
    return await submitDecision(initial, input, host, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    if (error.code === 'REVIEW_EDITING') return unchanged('editing', error.message, initial.target);
    return await resolveConcurrentReview(initial, input, host, signal, error);
  } finally {
    awaiting.delete(key);
  }
}
