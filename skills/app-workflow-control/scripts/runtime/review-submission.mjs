import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

// 同一 MCP 进程可能同时服务多张卡，耗时和清理任务只能归到签发决定的那次请求。
const submissions = new AsyncLocalStorage();
let pending = Promise.resolve();

/** 只记录阶段耗时，令牌、意见、文件名和项目路径均不进入日志。 */
export function markReviewPhase(phase) {
  const trace = submissions.getStore();
  if (!trace) return;
  const now = performance.now();
  trace.times[phase] = Math.round(now - trace.last);
  trace.last = now;
}

/** 工作线程独立完成读盘和文本检索，主线程继续处理回执、刷新和其他项目的提交。 */
function runCleanup(job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./review-cleanup-worker.mjs', import.meta.url), { workerData: job });
    let result;
    worker.once('message', (summary) => { result = summary; });
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code === 0 && result) resolve(result);
      else reject(new Error('审阅清理线程未正常结束'));
    });
  });
}

/** 串行限制扫描并发。清理失败只记诊断，不能拒绝已保存的决定或阻断后面的任务。 */
function enqueue(job, traceId) {
  const queued = performance.now();
  pending = pending.then(async () => {
    await nextTurn();
    const start = performance.now();
    let summary;
    try { summary = await runCleanup(job); }
    catch { summary = { status: 'worker-error' }; }
    console.error(JSON.stringify({ event: 'workshop-review-cleanup', traceId, ...summary,
      queuedMs: Math.round(start - queued), totalMs: Math.round(performance.now() - start) }));
  });
}

/** 只登记服务端生成的决定定位，不传输正文、表单或会话。直接调用审阅工具时同样延后执行。 */
export function scheduleReviewCleanup(job) {
  const trace = submissions.getStore();
  // 决定引用也出现在提交结果中，排队期间不允许调用者通过修改结果改变清理范围。
  const snapshot = structuredClone(job);
  if (trace) trace.job = snapshot;
  else enqueue(snapshot, randomUUID());
}

/** 等待已登记的任务结束，用于离线调用方在移除临时项目之前收尾。前台提交不等待它。 */
export async function waitForReviewCleanup() {
  await pending;
}

/** 续作登记仍属于前台事务。只有处理器完成后，才允许后台清理开始竞争项目资源。 */
export async function withReviewSubmission(tool, operation) {
  const start = performance.now();
  const trace = { id: randomUUID(), last: start, times: {} };
  return submissions.run(trace, async () => {
    let status = 'error';
    try {
      const output = await operation();
      if (!output.isError) status = 'ok';
      return output;
    } finally {
      console.error(JSON.stringify({ event: 'workshop-review-submit', traceId: trace.id, tool, status,
        ...trace.times, totalMs: Math.round(performance.now() - start) }));
      if (trace.job) enqueue(trace.job, trace.id);
    }
  });
}
