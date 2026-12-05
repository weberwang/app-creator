import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';

const TOKEN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TTL = 10 * 60 * 1000;
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

/** 仅使用插件的私有预览目录，拒绝通过链接改写其他目录的内容。 */
function previewDirectory(create = false) {
  const configured = process.env.WORKSHOP_RESET_PREVIEWS_DIR
    ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'reset-previews');
  if (!isAbsolute(configured)) throw new WorkflowError('重置预览目录必须是绝对路径');
  const root = resolve(configured);
  for (let path = root; ; path = dirname(path)) {
    if (existsSync(path) && !lstatSync(path).isDirectory()) throw new WorkflowError('重置预览目录无效');
    if (dirname(path) === path) break;
  }
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  return root;
}

/** 仅回收由本功能创建并已过期的普通令牌文件。 */
function removeExpiredPreviews(root, now) {
  for (const name of readdirSync(root)) {
    if (!name.endsWith('.json') || !TOKEN.test(name.slice(0, -5))) continue;
    try {
      const path = repoPath(root, name).absolute;
      const stat = lstatSync(path);
      if (stat.isFile() && stat.nlink === 1 && stat.mtimeMs + TTL < now) unlinkSync(path);
    } catch { /* 其他进程可能已回收或正在使用同一令牌。 */ }
  }
}

/** 令牌绑定项目、操作选项和计划摘要，重连后的 MCP 进程也能核对同一预览。 */
export async function saveResetPreview(preview) {
  const now = Date.now();
  const root = previewDirectory(true);
  removeExpiredPreviews(root, now);
  const token = randomUUID();
  await atomicWriteJson(root, `${token}.json`, { ...preview, expires: now + TTL });
  return token;
}

/** 确认时从共享目录读取，检查项目和时效后才进入工作项锁。 */
export function readResetPreview(repo, token) {
  const expired = '重置预览已过期或不属于当前项目，请重新预览';
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new WorkflowError(expired);
  const root = previewDirectory();
  const name = `${token}.json`;
  const stat = lstatSync(repoPath(root, name).absolute, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > MAX_RECEIPT_BYTES) throw new WorkflowError(expired);
  const preview = readJson(root, name, '重置预览');
  if (preview.repo !== repo || !Number.isSafeInteger(preview.expires) || preview.expires <= Date.now()
    || !/^[a-f0-9]{64}$/.test(preview.hash) || typeof preview.input?.workItemPath !== 'string') {
    throw new WorkflowError(expired);
  }
  return preview;
}

/** 在原工作项锁内写回已完成回执，使跨进程重复提交只返回原结果。 */
export async function saveResetReceipt(token, preview, result) {
  const root = previewDirectory();
  await atomicWriteJson(root, `${token}.json`, { ...preview, result });
}
