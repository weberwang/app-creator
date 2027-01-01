import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setImmediate as yieldToSignals } from 'node:timers/promises';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { ambiguousDeliveryPaths, captureGitStart, hasRepository } from './stage-git-commit.mjs';
import { gitRecoveryConflicts, initialGitConflict } from './stage-git-index.mjs';
import { assertOwnedPath } from './validation.mjs';
import { loadWork } from './workflow.mjs';
import { withWorkLock } from './work-lock.mjs';

const MAX_FILE = 2 * 1024 * 1024;
const MAX_FILES = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 只在文件操作边界响应取消，避免中断尚未落定的暂存事务。 */
function checkCancellation(signal) {
  if (signal?.aborted) throw new WorkflowError('操作已取消，部分文件可能已完成，请重新预览并检查中断记录', 'CANCELLED');
}

/** 确认路径既属于工作项，也不会指向控制记录或 Windows 路径别名。 */
function ownedPath(repo, work, value, internal = false) {
  const path = internal ? repoPath(repo, value, '暂存路径').relative : assertOwnedPath(repo, work, null, value);
  const parts = path.split('/');
  if (parts.some((part) => /[:\x00-\x1f\x7f]/.test(part) || /[. ]$/.test(part)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part)
    || /^\.(?:git|workflow-control)$/i.test(part))) {
    throw new WorkflowError('路径包含控制目录或不支持的文件别名');
  }
  let cursor = resolve(repo);
  for (const part of parts) {
    cursor = resolve(cursor, part);
    const info = lstatSync(cursor, { throwIfNoEntry: false });
    if (!info) break;
    if (info.isSymbolicLink()) throw new WorkflowError(`路径包含符号链接：${path}`);
  }
  return path;
}

/** 读取稳定普通文件，保存文件状态与原文；不存在使用 null 表示。 */
function capture(repo, work, path, internal = false) {
  const name = ownedPath(repo, work, path, internal);
  const target = repoPath(repo, name).absolute;
  const before = lstatSync(target, { throwIfNoEntry: false });
  if (!before) return null;
  if (!before.isFile() || before.nlink !== 1 || before.size > MAX_FILE) throw new WorkflowError(`文件不是可记录的普通文件或超过 2 MiB：${name}`);
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino) throw new WorkflowError(`文件身份已变化：${name}`);
    const bytes = readFileSync(fd);
    const after = lstatSync(target);
    if (bytes.length !== before.size || after.dev !== before.dev || after.ino !== before.ino
      || after.nlink !== 1 || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      throw new WorkflowError(`读取时文件发生变化：${name}`);
    }
    return { size: bytes.length, mode: opened.mode & 0o777, base64: bytes.toString('base64') };
  } finally { closeSync(fd); }
}

/** 根据 UUID 定位工作项变更记录，禁止任意指定控制文件。 */
function recordPath(id) {
  if (!UUID.test(id ?? '')) throw new WorkflowError('变更记录 ID 无效');
  return `.workflow-control/work-item-changes/${id}.json`;
}

/** 校验快照编码与字节数，防止损坏的恢复记录被当成实际文件。 */
function validSnapshot(snapshot) {
  if (snapshot === null) return true;
  if (!snapshot || typeof snapshot.base64 !== 'string'
    || !Number.isInteger(snapshot.size) || snapshot.size < 0 || snapshot.size > MAX_FILE
    || !Number.isInteger(snapshot.mode) || snapshot.mode < 0 || snapshot.mode > 0o777) return false;
  const bytes = Buffer.from(snapshot.base64, 'base64');
  return bytes.toString('base64') === snapshot.base64 && bytes.length === snapshot.size
    && bytes.toString('base64') === snapshot.base64;
}

/** 加载绑定工作项的记录，并校验每一份快照及文件身份。 */
function readRecord(repo, workItemPath, id) {
  const workPath = repoPath(repo, workItemPath, '工作项').relative;
  const work = loadWork(repo, workPath);
  const record = readJson(repo, recordPath(id), '工作项变更记录');
  if (record.schemaVersion !== '1.0' || record.id !== id || record.workItemId !== work.workItemId
    || record.projectId !== work.projectId || fileIdentityKey(repo, record.workItemPath) !== fileIdentityKey(repo, workPath)
    || !['capturing', 'sealed'].includes(record.status) || !Array.isArray(record.files)
    || record.files.length < 1 || record.files.length > MAX_FILES) throw new WorkflowError('变更记录与当前工作项不匹配');
  const names = new Set();
  for (const entry of record.files) {
    const key = fileIdentityKey(repo, ownedPath(repo, work, entry.path));
    if (names.has(key) || !validSnapshot(entry.before) || (record.status === 'sealed' && !validSnapshot(entry.after))) throw new WorkflowError('变更记录内容或文件身份无效');
    names.add(key);
  }
  return { work, workPath, record };
}

/** 判断当前内容是否与某一冻结版本一致。 */
function equalSnapshot(left, right) {
  return left === null ? right === null : right !== null && left.base64 === right.base64 && left.size === right.size && left.mode === right.mode;
}

/** 与工程基线使用同一内容摘要，二进制快照按原始字节计算。 */
function snapshotHash(snapshot) {
  return createHash('sha256').update(Buffer.from(snapshot.base64, 'base64')).digest('hex');
}

/** 与文件系统使用相同的大小写语义，避免逐条解析不参与恢复的项目路径。 */
function inventoryByKey(inventory) {
  return new Map(Object.entries(inventory).map(([path, row]) =>
    [process.platform === 'win32' ? path.toLowerCase() : path, row]));
}

/** 手动冻结只能证明指定版本。若实施起点不同或执行中发现混杂，就不能据此接管整份文件。 */
function recoveryConflicts(repo, work, record) {
  const paths = record.files.map(entry => entry.path);
  const conflicts = new Set();
  if (record.evidenceRoot !== work.evidenceRoot) throw new WorkflowError('变更记录不属于本轮实施');
  const statePath = work.evidenceRoot + '/execution-state.json';
  const state = lstatSync(repoPath(repo, statePath).absolute, { throwIfNoEntry: false })
    ? readJson(repo, statePath, '执行状态') : null;
  if (state) {
    const inventory = state.engineeringInventory;
    if (state.workItemId !== work.workItemId || state.stack !== work.stack
      || state.implementationPackageRef !== work.implementationPackageRef?.path
      || !inventory || typeof inventory !== 'object' || Array.isArray(inventory)) {
      throw new WorkflowError('缺少本轮实施的可信工程基线，不能恢复文件');
    }
    const groups = new Map(state.executionPlan.units.map(unit => [unit.unitId, unit.parallelGroup]));
    const ambiguous = ambiguousDeliveryPaths(repo, state.units.map(unit => ({
      parallelGroup: groups.get(unit.unitId), delivery: unit.delivery,
    })));
    // 只核对待恢复文件的实际原文，不因时间戳重写误报冲突，也不重读无关工程文件。
    const beforeByKey = inventoryByKey(inventory);
    const verified = state.verifiedChanges && inventoryByKey(state.verifiedChanges);
    for (const { path, before, after } of record.files) {
      const key = fileIdentityKey(repo, path);
      const row = beforeByKey.get(key);
      const matches = before === null ? !beforeByKey.has(key)
        : row?.[6] === 1 && row[5] === snapshotHash(before);
      // 单元尚在实施时依赖显式操作记录，验证完毕后还须核对封存版本，不能撤回后续写者的内容。
      const stale = verified && verified.get(key) !== (after === null ? null : snapshotHash(after) + ':1');
      if (!matches || stale || ambiguous.has(key)) conflicts.add(path);
    }
  } else if (work.implementationPackageRef && !['PROPOSAL', 'REVIEW'].includes(work.globalState)) {
    throw new WorkflowError('实施状态丢失，不能确认恢复范围');
  }
  if (hasRepository(repo) || record.gitStart || state?.gitStart) {
    const atCapture = initialGitConflict(repo, record.gitStart);
    for (const path of paths) if (atCapture(path)) conflicts.add(path);
    const start = state ? state.gitStart : record.gitStart;
    for (const path of gitRecoveryConflicts(repo, start, paths)) conflicts.add(path);
  }
  return conflicts;
}

/** 生成有界文本预览，二进制文件只显示路径和大小。 */
function describe(snapshot) {
  if (!snapshot) return { exists: false };
  const bytes = Buffer.from(snapshot.base64, 'base64');
  const decoded = bytes.toString('utf8');
  const text = !bytes.includes(0) && Buffer.from(decoded, 'utf8').equals(bytes);
  return { exists: true, size: snapshot.size, mode: snapshot.mode, type: text ? 'text' : 'binary',
    ...(text && { preview: decoded.slice(0, 4096), truncated: decoded.length > 4096 }) };
}

/** 开始实施前冻结显式文件清单及其当前版本。 */
export async function beginChanges(repo, { workItemPath, paths }, signal) {
  const initial = repoPath(repo, workItemPath, '工作项').relative;
  return withWorkLock(repo, initial, async () => {
    checkCancellation(signal);
    const work = loadWork(repo, initial);
    if (!Array.isArray(paths) || paths.length < 1 || paths.length > MAX_FILES) throw new WorkflowError('必须显式指定 1 至 20 个文件');
    const keys = new Set();
    const files = paths.map((value) => {
      const path = ownedPath(repo, work, value);
      const key = fileIdentityKey(repo, path);
      if (keys.has(key)) throw new WorkflowError('文件清单存在重复或路径别名');
      keys.add(key);
      return { path, before: capture(repo, work, path) };
    });
    const id = randomUUID();
    const gitStart = captureGitStart(repo, files.map(entry => entry.path));
    const record = { schemaVersion: '1.0', id, workItemPath: initial, workItemId: work.workItemId,
      evidenceRoot: work.evidenceRoot, gitStart,
      projectId: work.projectId, status: 'capturing', files, pending: null };
    await atomicWriteJson(repo, recordPath(id), record);
    return { id, workItemPath: initial, files: files.map(({ path, before }) => ({ path, before: describe(before) })) };
  });
}

/** 实施完成后冻结实际内容，不接受调用者虚构的文件路径。 */
export async function sealChanges(repo, { workItemPath, id }, signal) {
  return withWorkLock(repo, workItemPath, async () => {
    checkCancellation(signal);
    const { work, record } = readRecord(repo, workItemPath, id);
    if (record.status !== 'capturing') throw new WorkflowError('变更记录已经封存');
    for (const entry of record.files) entry.after = capture(repo, work, entry.path);
    record.status = 'sealed';
    await atomicWriteJson(repo, recordPath(id), record);
    return { id, status: record.status, files: record.files.map(({ path, before, after }) => ({ path, changed: !equalSnapshot(before, after) })) };
  });
}

/** 显示指定方向的当前状态和前后版本，整个操作只读取项目。 */
export function previewChanges(repo, { workItemPath, id, direction }) {
  if (!['undo', 'reapply'].includes(direction)) throw new WorkflowError('方向必须为 undo 或 reapply');
  const { work, record } = readRecord(repo, workItemPath, id);
  if (record.status !== 'sealed') throw new WorkflowError('请先封存实施后的文件版本');
  const conflicts = recoveryConflicts(repo, work, record);
  const files = record.files.map((entry) => {
    const current = capture(repo, work, entry.path);
    const from = direction === 'undo' ? entry.after : entry.before;
    const to = direction === 'undo' ? entry.before : entry.after;
    const state = equalSnapshot(current, to) ? 'already'
      : !conflicts.has(entry.path) && equalSnapshot(current, from) ? 'ready' : 'conflict';
    return { path: entry.path, state, from: describe(from), to: describe(to), current: describe(current) };
  });
  const pending = record.pending ? { path: record.pending.path, direction: record.pending.direction } : null;
  return { id, direction, pending, files };
}

/** 读取暂存文件并验证内容，避免误删他人文件。 */
function validateStash(repo, work, pending) {
  const current = capture(repo, work, pending.stash, true);
  if (!equalSnapshot(current, pending.from)) throw new WorkflowError('暂存文件发生变化，请人工核对恢复记录');
}

/** 将中断前原文件接回空路径，目标已存在时保留两份内容。 */
function putBack(repo, work, pending) {
  validateStash(repo, work, pending);
  const source = repoPath(repo, pending.stash).absolute;
  createExclusive(repo, pending.path, pending.from);
  if (!equalSnapshot(capture(repo, work, pending.path), pending.from)) throw new WorkflowError('恢复文件与原版本不一致，保留暂存文件');
  unlinkSync(source);
}

/** 使用独占创建写入冻结版本，并补齐受 umask 影响的文件模式。 */
function createExclusive(repo, path, snapshot) {
  const fd = openSync(repoPath(repo, path).absolute, 'wx', snapshot.mode);
  try {
    writeFileSync(fd, Buffer.from(snapshot.base64, 'base64'));
    fchmodSync(fd, snapshot.mode);
  } finally { closeSync(fd); }
}

/** 恢复中断时按当前文件实际状态判断完成、回退或冲突。 */
export async function recoverChanges(repo, { workItemPath, id }, signal) {
  return withWorkLock(repo, workItemPath, async () => {
    checkCancellation(signal);
    const { work, record } = readRecord(repo, workItemPath, id);
    const pending = record.pending;
    if (!pending) return { id, recovered: false };
    const entry = record.files.find((item) => item.path === pending.path);
    if (!entry || pending.stash !== `${entry.path}.workshop-change-${id}` || !['undo', 'reapply'].includes(pending.direction)
      || !validSnapshot(pending.from) || !validSnapshot(pending.to)) throw new WorkflowError('中断恢复记录无效');
    const from = pending.direction === 'undo' ? entry.after : entry.before;
    const to = pending.direction === 'undo' ? entry.before : entry.after;
    if (!equalSnapshot(pending.from, from) || !equalSnapshot(pending.to, to)) throw new WorkflowError('中断记录与冻结版本不匹配');
    if (recoveryConflicts(repo, work, record).has(entry.path)) throw new WorkflowError('文件归属存在冲突，保留中断记录');
    const target = capture(repo, work, pending.path);
    const stash = capture(repo, work, pending.stash, true);
    if (stash && !equalSnapshot(stash, from)) throw new WorkflowError('暂存文件发生变化，请人工核对');
    if (stash && equalSnapshot(target, to)) unlinkSync(repoPath(repo, pending.stash).absolute);
    else if (stash && target === null) putBack(repo, work, pending);
    else if (stash || (!equalSnapshot(target, from) && !equalSnapshot(target, to))) throw new WorkflowError('中断后文件出现其他版本，保留文件并人工核对');
    record.pending = null;
    await atomicWriteJson(repo, recordPath(id), record);
    return { id, recovered: true, path: entry.path };
  });
}

/** 先检查全部选定路径，再逐文件保留暂存与恢复日志，避免覆盖第三版。 */
export async function applyChanges(repo, { workItemPath, id, direction, paths }, signal) {
  return withWorkLock(repo, workItemPath, async () => {
    checkCancellation(signal);
    const { work, record } = readRecord(repo, workItemPath, id);
    if (record.pending) throw new WorkflowError('存在中断的文件操作，请先恢复');
    if (!Array.isArray(paths) || !paths.length) throw new WorkflowError('必须显式指定待操作文件');
    const preview = previewChanges(repo, { workItemPath, id, direction });
    const chosen = paths.map((path) => {
      const normalized = ownedPath(repo, work, path);
      const match = preview.files.find((item) => fileIdentityKey(repo, item.path) === fileIdentityKey(repo, normalized));
      if (!match) throw new WorkflowError(`文件未登记在本次变更：${path}`);
      return match;
    });
    if (new Set(chosen.map((item) => fileIdentityKey(repo, item.path))).size !== chosen.length) throw new WorkflowError('文件清单存在重复路径');
    if (chosen.some((item) => item.state === 'conflict')) throw new WorkflowError('选定文件包含后续修改或归属不明，请先处理冲突');
    const changed = [];
    for (const item of chosen.filter((value) => value.state === 'ready')) {
      // 交还事件循环以接收终止信号，此时尚未进入本文件的日志临界区。
      await yieldToSignals();
      checkCancellation(signal);
      const entry = record.files.find((value) => value.path === item.path);
      const from = direction === 'undo' ? entry.after : entry.before;
      const to = direction === 'undo' ? entry.before : entry.after;
      // 暂存与目标同目录，崩溃后可从记录恢复；每次写入目标均采用独占创建。
      const stash = `${entry.path}.workshop-change-${id}`;
      if (capture(repo, work, stash, true) !== null) throw new WorkflowError(`暂存路径已存在：${stash}`);
      record.pending = { path: entry.path, stash, direction, from, to };
      await atomicWriteJson(repo, recordPath(id), record);
      if (!equalSnapshot(capture(repo, work, entry.path), from)) throw new WorkflowError(`文件在执行前变化：${entry.path}`);
      if (from) {
        renameSync(repoPath(repo, entry.path).absolute, repoPath(repo, stash).absolute);
        validateStash(repo, work, record.pending);
      }
      if (to) createExclusive(repo, entry.path, to);
      if (!equalSnapshot(capture(repo, work, entry.path), to)) throw new WorkflowError(`恢复后文件变化，保留暂存：${entry.path}`);
      if (from) unlinkSync(repoPath(repo, stash).absolute);
      record.pending = null;
      await atomicWriteJson(repo, recordPath(id), record);
      changed.push(entry.path);
    }
    checkCancellation(signal);
    return { id, direction, changed, already: chosen.filter((value) => value.state === 'already').map((value) => value.path) };
  });
}
