import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson, readJson, repoPath, withInspectionPaths, WorkflowError } from './io.mjs';

const TTL = 24 * 60 * 60 * 1000;
const TOKEN_NAME = /^[A-Za-z0-9_-]{32}\.json$/u;
const memoryTokens = new Map();
const REUSE_SCAN_LIMIT = 128;

/** 项目工作项锁内复用有效轮次令牌，超出读取预算时直接签发新令牌。 */
export async function issueProjectReviewToken(binding, tokenFile) {
  const token = randomBytes(24).toString('base64url');
  const file = tokenFile(token);
  const names = pruneAndListTokens(file.root, file.path);
  if (names.length <= REUSE_SCAN_LIMIT) {
    const existing = withInspectionPaths(() => matchingProjectToken(file.root, names, binding));
    if (existing) return existing;
  }
  await atomicWriteJson(file.root, file.path, binding);
  return token;
}

/** 使用纳秒时间戳核对有效期，避免转换文件身份时丢失精度。 */
function expired(stat) {
  return stat.mtimeNs <= BigInt(Date.now() - TTL) * 1_000_000n;
}

/** 只允许处理同一个未被替换或新增硬链接的普通文件。 */
function sameTokenFile(before, after) {
  return after.isFile() && after.nlink === 1n && before.ino !== 0n
    && before.dev === after.dev && before.ino === after.ino && before.ctimeNs === after.ctimeNs;
}

/** 仅用已核验的目录和固定格式文件名预筛，读取仍由 readJson 检查完整路径。 */
function matchingProjectToken(root, names, binding) {
  for (const name of names) {
    try {
      const target = join(root, name);
      const stat = lstatSync(target, { bigint: true });
      if (!stat.isFile() || stat.nlink !== 1n || stat.size > 65536n || expired(stat)) continue;
      if (!isDeepStrictEqual(readJson(root, name, '审阅令牌'), binding)) continue;
      // 匹配后复核，防止读取期间被替换或过期的凭据重新获得授权。
      const current = lstatSync(target, { bigint: true });
      if (sameTokenFile(stat, current) && !expired(current)) return basename(name, '.json');
    } catch { /* 其他进程可能正在清理或替换该凭据。 */ }
  }
  return null;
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
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return null;
  return withInspectionPaths(() => findDraftToken(root, expected, score));
}

/** 旧绑定只用于查找草稿和提交锁，实际操作仍须独立校验令牌有效期。 */
function findDraftToken(root, expected, score) {
  let best = null;
  let bestScore = -1;
  for (const name of readdirSync(root).filter((entry) => TOKEN_NAME.test(entry))) {
    try {
      const stat = lstatSync(join(root, name));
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
  pruneAndListTokens(root, name);
}

/** 一次枚举同时回收过期凭据并收集候选，预算按回收后仍存在的令牌文件名计算。 */
function pruneAndListTokens(root, name) {
  const { absolute, relative } = repoPath(root, name, '审阅令牌');
  const directory = dirname(absolute);
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return [];
  const prefix = relative.slice(0, relative.lastIndexOf('/') + 1);
  const remaining = [];
  for (const entry of readdirSync(directory)) {
    if (!TOKEN_NAME.test(entry)) continue;
    try {
      // 固定文件名不能含路径分隔符，预筛仅查元数据，删除前重新检查路径边界与身份。
      const stat = lstatSync(join(directory, entry), { bigint: true, throwIfNoEntry: false });
      if (!stat) continue;
      if (stat.isFile() && stat.nlink === 1n && expired(stat)) {
        const target = repoPath(root, prefix + entry, '审阅令牌').absolute;
        const current = lstatSync(target, { bigint: true });
        if (sameTokenFile(stat, current) && expired(current)) {
          unlinkSync(target);
          continue;
        }
      }
    } catch { /* 其他进程可能已在回收该令牌，本卡仍可签发。 */ }
    // 多留一个名字标记超限，后续仍要完成同目录其余令牌的清理。
    if (remaining.length <= REUSE_SCAN_LIMIT) remaining.push(prefix + entry);
  }
  return remaining;
}
