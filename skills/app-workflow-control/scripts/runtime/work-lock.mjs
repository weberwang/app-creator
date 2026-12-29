import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { repoPath, WorkflowError } from './io.mjs';

const BACKOFF = [25, 50, 100, 200];
const WAIT_MS = BACKOFF.reduce((sum, ms) => sum + ms, 0);
const queues = new Map();
const LOCK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 未写完、非普通文件或外部提供的未知格式一律视为不可核实，禁止据此解锁。 */
function readOwner(path, workItem) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) return;
    const owner = JSON.parse(readFileSync(path, 'utf8'));
    if (owner.workItem !== workItem || typeof owner.lockId !== 'string' || !LOCK_ID.test(owner.lockId) || !Number.isInteger(owner.pid)
      || owner.pid <= 0 || owner.pid > 0x7fffffff || typeof owner.host !== 'string'
      || typeof owner.operation !== 'string' || !Number.isSafeInteger(owner.acquiredAt)) return;
    return owner;
  } catch { /* 竞争者可能已经释放，诊断失败不改变加锁结果。 */ }
}

/** 仅输出竞争双方的锁信息到标准错误，不能污染 MCP 或 CLI 的标准输出。 */
function report(lock, event) {
  const owner = readOwner(lock.path, lock.workItem);
  console.error(JSON.stringify({ event, workItem: lock.workItem, pid: process.pid, operation: lock.name,
    waitedMs: Math.round(performance.now() - lock.start),
    ...(owner && { ownerPid: owner.pid, ownerOperation: owner.operation, heldMs: Math.max(0, Date.now() - owner.acquiredAt) }) }));
}

/** 超时表示尚未进入业务操作，保留控制器的 BUSY 协议。 */
function busy(lock) {
  report(lock, 'work-lock-busy');
  return new WorkflowError(`Work Item 正被其他控制器修改，请重试：${lock.workItem}`, 'BUSY');
}

/** 同进程按路径排队。被取消或超时的等待者主动退出，不阻塞后继请求。 */
function waitForTurn(queue, lock, signal) {
  return new Promise((resolve, reject) => {
    /** 交接、取消和到期都要移除同一个等待者。 */
    function finish(error) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      queue.delete(finish);
      if (arguments.length) reject(error);
      else resolve();
    }
    /** 等待取消时不获取文件锁。 */
    function abort() { finish(signal.reason); }
    const timer = setTimeout(() => finish(busy(lock)), WAIT_MS);
    signal?.addEventListener('abort', abort, { once: true });
    queue.add(finish);
  });
}

/** 路径核验期间对方释放锁也可能导致 ENOENT。只把目标锁本身的短暂竞争交给外层退避。 */
function tryAcquire(repo, lock) {
  try {
    // 每次等待后都重新校验父目录，不沿用等待前的路径安全判断。
    repoPath(repo, lock.workItem + '.lock', 'Work Item 锁文件');
    return openSync(lock.path, 'wx', 0o600);
  } catch (error) {
    if (error instanceof WorkflowError) throw error;
    const released = error.code === 'ENOENT' && ['realpath', 'lstat'].includes(error.syscall) && error.path === lock.path;
    if (!released && error.code !== 'EEXIST') throw new WorkflowError(`无法取得 Work Item 锁：${error.message}`, 'LOCK_FAILED');
  }
}

/** 释放时比对文件身份，外部替换的锁不能随本次调用一起删除。 */
function release(path, descriptor) {
  try {
    const held = fstatSync(descriptor, { bigint: true });
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (current?.dev === held.dev && current.ino === held.ino) unlinkSync(path);
  } finally { closeSync(descriptor); }
}

/** 同步、异步入口使用同一文件和进程内排队标识，避免不同路径写法绕开互斥。 */
function workLock(repo, workItem, name) {
  const work = repoPath(repo, workItem, 'Work Item 锁定路径');
  const path = work.absolute + '.lock';
  const key = process.platform === 'win32' ? path.toLowerCase() : path;
  return { path, key, name, workItem: work.relative, start: performance.now() };
}

/** 保存恢复命令所需的进程信息和本次持有编号。 */
function writeOwner(descriptor, lock) {
  const owner = { lockId: randomUUID(), host: hostname(), pid: process.pid, workItem: lock.workItem,
    operation: lock.name, acquiredAt: Date.now() };
  writeFileSync(descriptor, `${JSON.stringify(owner)}\n`);
}

/** 仅用于同步操作。等待会阻塞同进程的持有者释放锁，因此遇到竞争立即返回 BUSY。 */
export function withWorkLockSync(repo, workItem, operation) {
  const lock = workLock(repo, workItem, operation.name || 'withWorkLockSync');
  if (queues.has(lock.key)) throw busy(lock);
  mkdirSync(dirname(lock.path), { recursive: true });
  const descriptor = tryAcquire(repo, lock);
  if (descriptor === undefined) throw busy(lock);
  try {
    writeOwner(descriptor, lock);
    return operation();
  } finally { release(lock.path, descriptor); }
}

/** 进程内按路径交接，跨进程由排他创建裁决。无论业务抛出何种错误都不重放操作。 */
export async function withWorkLock(repo, workItem, operation, { name = operation.name || 'withWorkLock', signal, background = false } = {}) {
  signal?.throwIfAborted();
  const lock = workLock(repo, workItem, name);
  const { path, key } = lock;
  const queue = queues.get(key) ?? new Set();
  if (queues.has(key)) {
    if (background) throw new WorkflowError('工作项正在使用，跳过后台清理', 'BUSY');
    report(lock, 'work-lock-queued');
    await waitForTurn(queue, lock, signal);
  } else queues.set(key, queue);
  try {
    signal?.throwIfAborted();
    // 后台任务只尝试一次。前台正在更新或项目已被移除时，不能排队或重建目录。
    if (!background) mkdirSync(dirname(path), { recursive: true });
    let descriptor = tryAcquire(repo, lock);
    if (background && descriptor === undefined) throw new WorkflowError('工作项正在使用，跳过后台清理', 'BUSY');
    for (let attempt = 0; descriptor === undefined; attempt++) {
      const remaining = WAIT_MS - (performance.now() - lock.start);
      if (attempt === BACKOFF.length || remaining <= 0) throw busy(lock);
      if (!attempt) report(lock, 'work-lock-wait');
      await delay(Math.min(remaining, BACKOFF[attempt]), undefined, { signal });
      signal?.throwIfAborted();
      descriptor = tryAcquire(repo, lock);
    }
    try {
      signal?.throwIfAborted();
      writeOwner(descriptor, lock);
      return await operation();
    } finally { release(path, descriptor); }
  } finally {
    const next = queue.values().next().value;
    if (next) next();
    else queues.delete(key);
  }
}

/** 仅显式恢复指定代次的本机遗留锁。独占恢复标记避免两个恢复者先后删除新持有者的锁。 */
export function recoverWorkLock(repo, workItem, lockId) {
  const work = repoPath(repo, workItem, 'Work Item 锁定路径');
  const path = repoPath(repo, work.relative + '.lock', 'Work Item 锁文件').absolute;
  if (!LOCK_ID.test(lockId)) throw new WorkflowError('请提供锁文件中的 lockId');
  const guard = path + '.recover';
  let descriptor;
  try { descriptor = openSync(guard, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw new WorkflowError('已有锁恢复标记，请核对恢复进程', 'BUSY');
    throw error;
  }
  try {
    const owner = readOwner(path, work.relative);
    if (!owner || owner.lockId !== lockId || owner.host !== hostname()) {
      throw new WorkflowError('无法核实本机锁身份或锁已更换', 'BUSY');
    }
    // 信号 0 只探测进程。权限不足、PID 复用、运行时间过长都不是删除凭据。
    try { process.kill(owner.pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH' && readOwner(path, work.relative)?.lockId === lockId) {
        unlinkSync(path);
        return { status: 'PASS', changed: true, workItem: work.relative, lockId, pid: owner.pid };
      }
    }
    throw new WorkflowError('原持有进程仍在运行或无法确认其退出', 'BUSY');
  } finally { release(guard, descriptor); }
}
