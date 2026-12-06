import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';

const VERSION = '1.0';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const STATES = new Set(['registered', 'delivering', 'delivery-unknown', 'waiting', 'running', 'review-ready', 'opened', 'blocked', 'completed']);
const MAX_SOURCE_SIZE = 32 * 1024 * 1024;
const MAX_STATE_SIZE = 8 * 1024 * 1024;

/** 短暂竞争时重试取得现有锁，保留超时和遗留锁的原始错误。 */
async function withContinuationLock(repo, workItemPath, operation, signal) {
  for (let attempt = 0; ; attempt += 1) {
    let entered = false;
    try {
      return await withWorkLock(repo, workItemPath, async () => {
        entered = true;
        return operation();
      });
    } catch (error) {
      // 操作内部的 BUSY 不代表此锁竞争，不能整体重跑已有副作用。
      if (entered || error.code !== 'BUSY' || attempt === 4) throw error;
      await delay(25 * (2 ** attempt), undefined, { signal });
    }
  }
}

/** 指令只携带服务端生成的身份，模型领取后再读取可信决定和操作。 */
function continuationMessage(repo, workItemPath, requestId) {
  const args = JSON.stringify({ projectPath: repo, workItemPath, requestId });
  return `$app-creator-workshop:app-workflow-control 请调用 claim_workshop_continuation，参数 ${args}。读取已登记的审阅决定或请求并完成实际工作，依照工作流门禁推进到下一张适用审阅卡；出现阻断或本轮完成时调用 record_workshop_continuation 登记真实结果。`;
}

/** 交接状态位于工作项自己的独立文件，不替代工作流状态及审阅证据。 */
function context(projectPath, workItemPath) {
  const repo = realpathSync(projectPath);
  const path = repoPath(repo, workItemPath, '工作项路径').relative;
  const work = loadWork(repo, path);
  const key = createHash('sha256').update(fileIdentityKey(repo, path)).digest('hex');
  return { repo, work, workItemPath: path, path: `.workflow-control/workshop-continuations/${key}.json` };
}

/** 读取受工作项锁保护的交接队列，并拒绝格式错误的持久化数据。 */
function loadState(current) {
  const file = repoPath(current.repo, current.path, '交接状态').absolute;
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return { schemaVersion: VERSION, workItemId: current.work.workItemId, requests: [] };
  if (!info.isFile() || info.size > MAX_STATE_SIZE) throw new WorkflowError('交接状态文件无效');
  const state = readJson(current.repo, current.path, '交接状态');
  if (state.schemaVersion !== VERSION || state.workItemId !== current.work.workItemId || !Array.isArray(state.requests)
    || state.requests.some((entry) => !UUID.test(entry.id ?? '') || !HASH.test(entry.key ?? '') || !STATES.has(entry.status))) {
    throw new WorkflowError('交接状态文件格式无效');
  }
  return state;
}

/** 状态由原子替换落盘，禁止请求积累超过工作项的有界存储。 */
async function saveState(current, state) {
  if (Buffer.byteLength(JSON.stringify(state), 'utf8') > MAX_STATE_SIZE - 4096) throw new WorkflowError('交接记录超过当前工作项大小上限');
  await atomicWriteJson(current.repo, current.path, state);
}

/** 在领取之前重新核对决定或任务请求的原始文件及摘要。 */
function verifySource(current, source) {
  if (!source || typeof source !== 'object' || !HASH.test(source.sha256 ?? '')) throw new WorkflowError('交接依据缺少有效摘要');
  const file = repoPath(current.repo, source.path, '交接依据');
  const info = lstatSync(file.absolute, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size === 0 || info.size > MAX_SOURCE_SIZE) throw new WorkflowError('交接依据不存在或超出大小限制');
  const bytes = readFileSync(file.absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== source.sha256) throw new WorkflowError('交接依据已变化，请重新送审');
  return { path: file.relative, sha256: source.sha256 };
}

/** 返回界面需要的状态，领取凭据和内部指令不随只读查询暴露。 */
function present(current, entry) {
  return { projectPath: current.repo, workItemPath: current.workItemPath, requestId: entry.id, status: entry.status,
    message: continuationMessage(current.repo, current.workItemPath, entry.id),
    ...(entry.detail && { detail: entry.detail }), ...(entry.receipt && { receipt: entry.receipt }) };
}

/** 精确查找工作项内的随机请求，避免使用其他工作项的请求身份。 */
function findRequest(state, requestId) {
  if (!UUID.test(requestId ?? '')) throw new WorkflowError('交接请求标识无效');
  const entry = state.requests.find((item) => item.id === requestId);
  if (!entry) throw new WorkflowError('交接请求不存在', 'NOT_FOUND');
  return entry;
}

/** 已确认的卡片重开时可通过同一来源恢复原请求，读取不会创建交接。 */
function sourceKey(current, node, intent, reference) {
  return createHash('sha256').update(JSON.stringify([fileIdentityKey(current.repo, current.workItemPath), node, intent,
    fileIdentityKey(current.repo, reference.path), reference.sha256])).digest('hex');
}

/** 只读取当前审阅来源已有的交接，历史记录保持可查看。 */
export function readWorkshopContinuationForSource(projectPath, { workItemPath, node, intent, source }) {
  const current = context(projectPath, workItemPath);
  const reference = verifySource(current, source);
  const key = sourceKey(current, node, intent, reference);
  const entry = loadState(current).requests.find((item) => item.key === key);
  return entry ? present(current, entry) : undefined;
}

/** 仅由可信服务端在保存决定或登记请求后注册，同一来源的重复操作沿用原请求。 */
export async function registerWorkshopContinuation(projectPath, { workItemPath, node, intent, source, instruction }, signal) {
  const initial = context(projectPath, workItemPath);
  if (typeof node !== 'string' || !node.trim() || node.length > 200 || typeof intent !== 'string' || !intent.trim() || intent.length > 100
    || typeof instruction !== 'string' || !instruction.trim() || instruction.length > 4000) throw new WorkflowError('交接范围或动作无效');
  return withContinuationLock(initial.repo, initial.workItemPath, async () => {
    signal?.throwIfAborted();
    const current = context(initial.repo, initial.workItemPath);
    const reference = verifySource(current, source);
    const key = sourceKey(current, node, intent, reference);
    const state = loadState(current);
    let entry = state.requests.find((item) => item.key === key);
    if (entry) {
      if (entry.instruction !== instruction) throw new WorkflowError('同一审阅依据的交接动作已变化');
    } else {
      entry = { id: randomUUID(), key, node, intent, source: reference, instruction, status: 'registered', createdAt: new Date().toISOString() };
      state.requests.push(entry);
      signal?.throwIfAborted();
      await saveState(current, state);
    }
    return present(current, entry);
  }, signal);
}

/** 查询可反复执行，不改变发送状态或领取所有者。 */
export function readWorkshopContinuation(projectPath, { workItemPath, requestId }) {
  const current = context(projectPath, workItemPath);
  return present(current, findRequest(loadState(current), requestId));
}

/** 每次写入都重新读回工作项和队列，使不同窗口竞争同一把锁。 */
async function mutate(projectPath, args, signal, change) {
  const initial = context(projectPath, args.workItemPath);
  return withContinuationLock(initial.repo, initial.workItemPath, async () => {
    signal?.throwIfAborted();
    const current = context(initial.repo, initial.workItemPath);
    const state = loadState(current);
    const entry = findRequest(state, args.requestId);
    const extra = await change(current, entry);
    signal?.throwIfAborted();
    await saveState(current, state);
    return { ...present(current, entry), ...extra };
  }, signal);
}

/** 抢占一次发送权限，结果不确定时禁止其他窗口再次发送。 */
export function beginWorkshopContinuationDelivery(projectPath, args, signal) {
  return mutate(projectPath, args, signal, (current, entry) => {
    if (!['registered', 'blocked'].includes(entry.status)) return { canSend: false };
    verifySource(current, entry.source);
    // 明确阻断后的用户重试开启新一轮领取，但沿用原请求身份防止重复执行。
    delete entry.claimId;
    delete entry.detail;
    entry.deliveryId = randomUUID();
    entry.status = 'delivering';
    return { canSend: true, deliveryId: entry.deliveryId };
  });
}

/** 只有发送方可结算本次尝试，未知结果继续等待领取或外部确定证据。 */
export function finishWorkshopContinuationDelivery(projectPath, args, signal) {
  return mutate(projectPath, args, signal, (_current, entry) => {
    if (!UUID.test(args.deliveryId ?? '') || args.deliveryId !== entry.deliveryId) throw new WorkflowError('交接发送凭据无效');
    if (!['sent', 'failed', 'unknown'].includes(args.result)) throw new WorkflowError('交接发送结果无效');
    // 领取可能先于宿主回执，此时保留运行状态且仍允许相同发送方安全收尾。
    if (entry.status !== 'delivering') {
      if ((entry.status === 'waiting' && args.result === 'sent') || (entry.status === 'delivery-unknown' && args.result === 'unknown')) return {};
      if (['running', 'review-ready', 'opened', 'blocked', 'completed'].includes(entry.status)) return {};
      throw new WorkflowError('交接发送状态已变化');
    }
    entry.status = { sent: 'waiting', failed: 'registered', unknown: 'delivery-unknown' }[args.result];
    if (args.result === 'failed') delete entry.deliveryId;
    return {};
  });
}

/** 宿主能提供确定回执时才修复中断的发送，无法核实时继续等待领取。 */
export function reconcileWorkshopContinuationDelivery(projectPath, args, { verifyDelivery } = {}, signal) {
  return mutate(projectPath, args, signal, async (current, entry) => {
    if (!['delivering', 'delivery-unknown'].includes(entry.status)) return {};
    if (typeof verifyDelivery !== 'function') throw new WorkflowError('缺少可核实的交接发送结果');
    const result = await verifyDelivery({ current, entry, deliveryId: entry.deliveryId });
    if (!['sent', 'failed', 'unknown'].includes(result)) throw new WorkflowError('无法核实交接发送结果');
    entry.status = { sent: 'waiting', failed: 'registered', unknown: 'delivery-unknown' }[result];
    if (result === 'failed') delete entry.deliveryId;
    return {};
  });
}

/** 模型领取时核对真实依据；同一领取凭据重试可恢复，其他领取者不能重复执行。 */
export function claimWorkshopContinuation(projectPath, args, signal) {
  return mutate(projectPath, args, signal, (current, entry) => {
    if (entry.status === 'running' && args.claimId && args.claimId === entry.claimId) {
      verifySource(current, entry.source);
      return { claimed: true, claimId: entry.claimId, node: entry.node, intent: entry.intent, source: entry.source, instruction: entry.instruction };
    }
    if (!['registered', 'delivering', 'delivery-unknown', 'waiting'].includes(entry.status)) return { claimed: false };
    verifySource(current, entry.source);
    entry.claimId = randomUUID();
    entry.status = 'running';
    return { claimed: true, claimId: entry.claimId, node: entry.node, intent: entry.intent, source: entry.source, instruction: entry.instruction };
  });
}

/** 受信服务端核对新卡或完成证据，聊天文本本身不能充当送审回执。 */
export function recordWorkshopContinuation(projectPath, args, { verifyReceipt } = {}, signal) {
  return mutate(projectPath, args, signal, async (current, entry) => {
    if (!UUID.test(args.claimId ?? '') || args.claimId !== entry.claimId) throw new WorkflowError('交接领取凭据无效');
    if (!['blocked', 'review-ready', 'completed'].includes(args.status)) throw new WorkflowError('交接回执状态无效');
    if (entry.status !== 'running') {
      if (entry.status === args.status) return {};
      throw new WorkflowError('交接已结束或正在等待打开新卡');
    }
    if (args.status === 'blocked') {
      if (typeof args.detail !== 'string' || !args.detail.trim() || args.detail.length > 1000) throw new WorkflowError('阻断时须说明实际缺项');
      entry.detail = args.detail.trim();
    } else {
      if (typeof verifyReceipt !== 'function' || !(await verifyReceipt({ current, entry, status: args.status, receipt: args.receipt }))) {
        throw new WorkflowError('尚未核实下一张审阅卡或完成证据');
      }
      if (!args.receipt || typeof args.receipt !== 'object' || Array.isArray(args.receipt)) throw new WorkflowError('交接回执无效');
      entry.receipt = args.receipt;
    }
    entry.status = args.status;
    return {};
  });
}

/** 新卡完成初始化后，由宿主校验绑定关系再登记打开回执。 */
export function ackWorkshopContinuationOpened(projectPath, args, { verifyOpened } = {}, signal) {
  return mutate(projectPath, args, signal, async (current, entry) => {
    if (entry.status === 'opened') return {};
    if (entry.status !== 'review-ready' || typeof verifyOpened !== 'function'
      || !(await verifyOpened({ current, entry, receipt: entry.receipt, receiptId: args.receiptId }))) {
      throw new WorkflowError('尚未核实新审阅卡已打开');
    }
    entry.status = 'opened';
    return {};
  });
}

const identity = {
  projectPath: { type: 'string', description: '原项目绝对路径。' },
  workItemPath: { type: 'string', description: '项目内工作项相对路径。' },
  requestId: { type: 'string', pattern: UUID.source, description: '原交接请求标识。' },
};

/** 工作流工具定义集中声明，注册入口只供服务端在真实决定后调用。 */
export const workshopContinuationTools = [
  ['read_workshop_continuation', '读取交接状态', {}, [], true],
  ['begin_workshop_continuation_delivery', '开始发送交接', {}, [], true],
  ['finish_workshop_continuation_delivery', '记录交接发送结果', { deliveryId: { type: 'string', pattern: UUID.source }, result: { enum: ['sent', 'failed', 'unknown'] } }, ['deliveryId', 'result'], true],
  ['claim_workshop_continuation', '领取工坊交接', { claimId: { type: 'string', pattern: UUID.source } }, [], false],
  ['record_workshop_continuation', '登记工坊交接结果', { claimId: { type: 'string', pattern: UUID.source }, status: { enum: ['blocked', 'review-ready', 'completed'] }, detail: { type: 'string', maxLength: 1000 }, receipt: { type: 'object' } }, ['claimId', 'status'], false],
  ['ack_workshop_continuation_opened', '确认审阅卡已打开', { receiptId: { type: 'string', pattern: UUID.source } }, ['receiptId'], true],
].map(([name, title, fields, required, appOnly]) => ({
  name, title, description: title,
  inputSchema: { type: 'object', properties: { ...identity, ...fields }, required: [...Object.keys(identity), ...required], additionalProperties: false },
  ...(appOnly ? { _meta: { ui: { visibility: ['app'] } } } : {}),
}));
