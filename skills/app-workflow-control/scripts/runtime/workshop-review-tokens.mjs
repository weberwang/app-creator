import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';

const TTL = 24 * 60 * 60 * 1000;
const TOKEN_NAME = /^[A-Za-z0-9_-]{32}\.json$/u;
const memoryTokens = new Map();
const REUSE_SCAN_LIMIT = 128;

/** 项目工作项锁内复用有效轮次令牌，超出读取预算时直接签发新令牌。 */
export async function issueProjectReviewToken(binding, tokenFile) {
  const token = randomBytes(24).toString('base64url');
  const file = tokenFile(token);
  pruneWorkshopReviewTokens(file.root, file.path);
  const directory = dirname(repoPath(file.root, file.path, '审阅令牌').absolute);
  const prefix = file.path.slice(0, file.path.lastIndexOf('/') + 1);
  if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    const names = readdirSync(directory).filter((name) => TOKEN_NAME.test(name));
    if (names.length <= REUSE_SCAN_LIMIT) {
      for (const name of names) {
        try {
          const target = repoPath(file.root, prefix + name, '审阅令牌').absolute;
          const stat = lstatSync(target);
          // 不能复活过期令牌，也不能通过链接读取不属于该目录的凭据。
          if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 65536 || stat.mtimeMs + TTL <= Date.now()) continue;
          if (isDeepStrictEqual(readWorkshopReviewToken(file.root, prefix + name, '审阅令牌'), binding)) return name.slice(0, -5);
        } catch { /* 其他进程可能正在清理或替换该凭据。 */ }
      }
    }
  }
  await atomicWriteJson(file.root, file.path, binding);
  return token;
}

/** 总览重开现有审阅时只在当前插件进程保留访问凭据。 */
export function saveMemoryReviewToken(binding) {
  for (const [token, entry] of memoryTokens) if (entry.expires <= Date.now()) memoryTokens.delete(token);
  const token = randomBytes(24).toString('base64url');
  memoryTokens.set(token, { binding, expires: Date.now() + TTL });
  return token;
}

/** 内存凭据过期后不再授权原卡操作。 */
export function readMemoryReviewToken(token) {
  const entry = memoryTokens.get(token);
  if (!entry) return undefined;
  if (entry.expires <= Date.now()) { memoryTokens.delete(token); return undefined; }
  return entry.binding;
}

/** 优先复用同一代次的已有令牌，使旧卡保存的条目草稿继续生效。 */
export function findExistingReviewToken(kind, expected, score = () => 0) {
  const configured = kind === 'stage5' ? process.env.STAGE5_REVIEW_TOKENS_DIR : process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
  if (configured !== undefined && !isAbsolute(configured)) return null;
  const root = resolve(configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills',
    kind === 'stage5' ? 'stage5-review' : 'v2-sketch-review', 'tokens'));
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory() || lstatSync(root).isSymbolicLink()) return null;
  let best = null;
  let bestScore = -1;
  for (const name of readdirSync(root).filter((entry) => TOKEN_NAME.test(entry))) {
    try {
      const target = repoPath(root, name, '审阅令牌');
      const stat = lstatSync(target.absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) continue;
      const binding = readJson(root, name, '审阅令牌');
      if (!Object.entries(expected).every(([key, value]) => JSON.stringify(binding[key]) === JSON.stringify(value))) continue;
      const candidate = name.slice(0, -5);
      const value = score(candidate);
      if (value > bestScore) { best = candidate; bestScore = value; }
    } catch { /* 过期和无效令牌不能重开审阅。 */ }
  }
  return best;
}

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
