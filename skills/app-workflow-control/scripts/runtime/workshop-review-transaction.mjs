import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { atomicWriteJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';

/** 多项预览按固定顺序占用工作项与实体锁，任一锁不可用时不提交任何改动。 */
export function withReviewLocks(repo, paths, operation, index = 0) {
  if (index === paths.length) return operation();
  return withWorkLock(repo, paths[index], () => withReviewLocks(repo, paths, operation, index + 1));
}

/** 方案预览与回滚均替换原始字节，避免重新序列化使冻结引用的摘要失效。 */
function replaceBytes(entry, bytes) {
  if (!bytes) return unlinkSync(entry.absolute);
  const temporary = entry.absolute + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, bytes, { flag: 'wx', mode: entry.mode });
    renameSync(temporary, entry.absolute);
  }
  finally { if (existsSync(temporary)) unlinkSync(temporary); }
}

/** 单文件原子替换，批次内遇到写入错误时按相反顺序还原已经提交的文件。 */
export async function commitReviewWrites(repo, items, verify) {
  const entries = new Map();
  for (const { writes } of items) {
    for (const { path, value, bytes, expectedSha256 } of writes) {
      const { absolute, relative } = repoPath(repo, path, '重置记录');
      const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
      if (entries.has(key)) throw new WorkflowError('多个审阅指向同一份重置记录，请核对工作项引用');
      const stat = lstatSync(absolute, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new WorkflowError('重置记录类型或链接已变化，请重新预览');
      const previous = stat && readFileSync(absolute);
      if (bytes !== undefined && (!Buffer.isBuffer(bytes) || !previous
        || createHash('sha256').update(previous).digest('hex') !== expectedSha256)) {
        throw new WorkflowError('技术方案已变化，请重新打开审阅卡');
      }
      entries.set(key, { absolute, relative, value, bytes, previous, mode: stat?.mode });
    }
  }
  const done = [];
  try {
    for (const entry of entries.values()) {
      if (entry.bytes) replaceBytes(entry, entry.bytes);
      else await atomicWriteJson(repo, entry.relative, entry.value);
      done.push(entry);
    }
    // 技术方案、决定和活动槽全部写入后再复核来源，失败时仍可整批撤销。
    return await verify?.();
  } catch (error) {
    const failures = [];
    for (const entry of done.reverse()) {
      try {
        // 用户在提交期间另存了内容时保留其文件，不能用较早的原稿覆盖。
        if (entry.bytes && !readFileSync(entry.absolute).equals(entry.bytes)) continue;
        replaceBytes(entry, entry.previous);
      }
      catch { failures.push(entry.relative); }
    }
    if (failures.length) throw new WorkflowError('重置写入失败，请检查未恢复记录：' + failures.join('、'));
    throw error;
  }
}
