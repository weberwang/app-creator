import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { readJson, repoPath, WorkflowError } from './io.mjs';

const TTL = 24 * 60 * 60 * 1000;
const TOKEN_NAME = /^[A-Za-z0-9_-]{32}\.json$/u;

/** 临时令牌跨本机进程使用，有效期从实际签发文件计算。 */
export function readWorkshopReviewToken(root, name, label) {
  const { absolute } = repoPath(root, name, label);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (stat?.isFile() && stat.mtimeMs + TTL <= Date.now()) {
    throw new WorkflowError(`${label}已过期，请重新打开审阅卡`, 'NOT_FOUND');
  }
  return readJson(root, name, label);
}

/** 签发时只回收同一专用目录下过期的普通令牌，跳过链接、草稿和其他文件。 */
export function pruneWorkshopReviewTokens(root, name) {
  const { absolute } = repoPath(root, name, '审阅令牌');
  const directory = dirname(absolute);
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const entry of readdirSync(directory)) {
    if (!TOKEN_NAME.test(entry)) continue;
    const prefix = name.slice(0, name.lastIndexOf('/') + 1);
    try {
      const target = repoPath(root, prefix + entry, '审阅令牌').absolute;
      const stat = lstatSync(target, { throwIfNoEntry: false });
      if (stat?.isFile() && stat.nlink === 1 && stat.mtimeMs + TTL <= Date.now()) unlinkSync(target);
    } catch { /* 其他进程可能已在回收该令牌，本卡仍可签发。 */ }
  }
}
