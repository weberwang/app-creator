import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';

export const GENERATION_DIGEST = /^[a-f0-9]{64}$/;

/** 从同一个文件描述符读取和计算摘要，避免检查的内容与解析的内容分离。 */
export function inspectGenerationFile(repo, path, { maxBytes = 256 * 1024 * 1024, keepBytes = false } = {}) {
  const file = repoPath(repo, path, '生成文件');
  const initial = lstatSync(file.absolute, { throwIfNoEntry: false });
  if (!initial?.isFile() || initial.isSymbolicLink() || initial.size === 0 || initial.size > maxBytes) {
    throw new WorkflowError(`生成文件不存在、为空或超过 ${maxBytes} 字节：${file.relative}`);
  }
  const descriptor = openSync(file.absolute, 'r');
  try {
    const opened = fstatSync(descriptor);
    if (opened.dev !== initial.dev || opened.ino !== initial.ino || opened.size !== initial.size ||
      opened.mtimeMs !== initial.mtimeMs || opened.ctimeMs !== initial.ctimeMs) {
      throw new WorkflowError(`读取前生成文件已变化：${file.relative}`);
    }
    const buffer = Buffer.allocUnsafe(keepBytes ? initial.size : Math.min(initial.size, 128 * 1024));
    const hash = createHash('sha256');
    let read = 0;
    while (read < initial.size) {
      const offset = keepBytes ? read : 0;
      const count = readSync(descriptor, buffer, offset, Math.min(buffer.length - offset, initial.size - read), read);
      if (count === 0) throw new WorkflowError(`生成文件未读完：${file.relative}`);
      hash.update(buffer.subarray(offset, offset + count));
      read += count;
    }
    // 比较打开文件及当前路径，原子替换与原位改写都应重新检查。
    const current = lstatSync(file.absolute, { throwIfNoEntry: false });
    if (!current?.isFile() || current.dev !== opened.dev || current.ino !== opened.ino || current.size !== opened.size ||
      current.mtimeMs !== opened.mtimeMs || current.ctimeMs !== opened.ctimeMs) {
      throw new WorkflowError(`读取期间生成文件已变化：${file.relative}`);
    }
    return { path: file.relative, sha256: hash.digest('hex'), ...(keepBytes ? { bytes: buffer } : {}) };
  } finally {
    closeSync(descriptor);
  }
}
