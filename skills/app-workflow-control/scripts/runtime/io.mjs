import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 控制器协议错误，CLI 据此返回稳定失败信息。 */
export class WorkflowError extends Error {
  /** 构建可供调用方分类处理的错误实例。 */
  constructor(message, code = 'INVALID_INPUT') {
    super(message);
    this.name = 'WorkflowError';
    this.code = code;
  }
}

/** 统一以 POSIX 表示项目相对路径，并拒绝绝对路径和路径逃逸。 */
export function repoPath(repo, value, label = '路径') {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new WorkflowError(`${label}必须为非空项目相对路径`);
  }
  if (value.includes('\\') || isAbsolute(value) || /^[a-zA-Z]:/.test(value)) {
    throw new WorkflowError(`${label}必须使用 POSIX 项目相对路径：${value}`);
  }
  const segments = value.split('/');
  if (segments.includes('..') || segments.includes('.')) {
    throw new WorkflowError(`${label}不能包含 . 或 ..：${value}`);
  }
  const absolute = resolve(repo, ...segments);
  const relativePath = relative(resolve(repo), absolute);
  if (!relativePath || relativePath === '..' || relativePath.startsWith('..\\') || relativePath.startsWith('../') || isAbsolute(relativePath)) {
    throw new WorkflowError(`${label}不能指向项目根或其外部：${value}`);
  }
  ensureNoSymlinkEscape(repo, absolute, label);
  return { absolute, relative: relativePath.replaceAll('\\', '/') };
}

/** Windows 文件身份不区分大小写，失效检查不能被大小写路径别名绕过。 */
export function fileIdentityKey(repo, value) {
  const normalized = repoPath(repo, value).relative;
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** 限定读取项目内普通文件，冻结引用变化后不展示旧版本。 */
export function readReference(repo, ref, invalidated, limit = 8 * 1024 * 1024) {
  const value = typeof ref === 'string' ? { path: ref } : ref;
  if (!value || typeof value.path !== 'string') return null;
  try {
    const path = repoPath(repo, value.path, '阶段输出路径');
    if (invalidated.has(fileIdentityKey(repo, path.relative))) return null;
    const stat = lstatSync(path.absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    // 无法完整核验大文件，跳过该引用以维持读取预算。
    if (stat.size > limit) return null;
    const bytes = readFileSync(path.absolute);
    if (value.sha256 !== undefined && (!/^[a-f0-9]{64}$/.test(value.sha256)
      || createHash('sha256').update(bytes).digest('hex') !== value.sha256)) return null;
    return { path: path.relative, bytes };
  } catch {
    return null;
  }
}

/** 判定实际绝对路径仍位于指定仓库内。 */
function staysWithin(base, target) {
  const rel = relative(base, target);
  return rel === '' || (!rel.startsWith('..\\') && !rel.startsWith('../') && rel !== '..' && !isAbsolute(rel));
}

// 仅在同步复核历史材料时保存真实路径，不缓存文件内容或路径放行结论。
let inspectionPaths = null;

/** 同步检查结束即清空，后续请求和独立写入不继承路径解析结果。 */
export function withInspectionPaths(run) {
  if (inspectionPaths) return run();
  inspectionPaths = new Map();
  try { return run(); }
  finally { inspectionPaths = null; }
}

/** 每次重新检查文件身份，符号链接和无法区分身份的文件始终重新解析。 */
function inspectionRealPath(path, stat, resolveRealPath) {
  if (!stat || stat.isSymbolicLink() || !stat.ino) return resolveRealPath(path);
  const prior = inspectionPaths.get(path);
  if (prior && prior.dev === stat.dev && prior.ino === stat.ino && prior.ctimeNs === stat.ctimeNs) return prior.real;
  const real = resolveRealPath(path);
  inspectionPaths.set(path, { dev: stat.dev, ino: stat.ino, ctimeNs: stat.ctimeNs, real });
  return real;
}

/** 检查已存在路径的所有父级，避免通过符号链接越过项目边界。 */
function ensureNoSymlinkEscape(repo, target, label) {
  const base = resolve(repo);
  // Windows 原生解析避免每次核对祖先时再次逐级展开同一路径；每次调用仍重新检查边界。
  const resolveRealPath = process.platform === 'win32' ? realpathSync.native : realpathSync;
  let realBase;
  let cursor = target;
  while (staysWithin(base, cursor)) {
    // 即使叶子文件身份未变，也逐级复查祖先，防止途中替换目录或 Junction。
    const stat = inspectionPaths ? lstatSync(cursor, { bigint: true, throwIfNoEntry: false }) : undefined;
    const exists = !inspectionPaths || stat?.isSymbolicLink() ? existsSync(cursor) : Boolean(stat);
    if (exists) {
      realBase ??= inspectionPaths
        ? inspectionRealPath(base, lstatSync(base, { bigint: true }), resolveRealPath)
        : resolveRealPath(base);
      const real = cursor === base ? realBase : inspectionRealPath(cursor, stat, resolveRealPath);
      const rel = relative(realBase, real);
      if (rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) {
        // Windows 并发释放锁时，已打开的句柄可能指向卷内的 $Extend\$Deleted。
        // 原路径确已消失时让 lstat 报 ENOENT，交给取锁方重新校验；仍存在的链接一律拒绝。
        if (process.platform === 'win32' && cursor === target && target.endsWith('.lock')) lstatSync(cursor);
        throw new WorkflowError(`${label}经符号链接越出项目：${cursor}`);
      }
      if (cursor !== target && !(stat ?? lstatSync(cursor)).isDirectory()) {
        throw new WorkflowError(`${label}父级不是目录：${cursor}`);
      }
    }
    if (cursor === base) break;
    cursor = dirname(cursor);
  }
}

/** 支持目录前缀、精确路径与 glob 星号，不启动 shell 解释器。 */
export function pathMatch(path, pattern) {
  const normalized = String(pattern).replaceAll('\\', '/').replace(/\/+$/, '');
  if (normalized === '**' || normalized === '*') return true;
  if (!normalized.includes('*')) return path === normalized || path.startsWith(`${normalized}/`);
  let expressionText = '';
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index];
    if (character === '*' && normalized[index + 1] === '*') {
      index += 1;
      if (normalized[index + 1] === '/') { expressionText += '(?:.*/)?'; index += 1; }
      else expressionText += '.*';
    } else if (character === '*') expressionText += '[^/]*';
    else expressionText += escapeRegex(character);
  }
  const expression = new RegExp(`^${expressionText}(?:/.*)?$`);
  return expression.test(path);
}

/** 转义用户声明的 glob 片段以免将其解释为正则代码。 */
function escapeRegex(value) { return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&'); }

/** 读取并解析 JSON 项目文件，拒绝非普通文件和符号链接文件。 */
export function readJson(repo, value, label = 'JSON 文件') {
  const target = repoPath(repo, value, label);
  if (!existsSync(target.absolute) || !lstatSync(target.absolute).isFile()) {
    throw new WorkflowError(`${label}不存在或不是普通文件：${value}`, 'NOT_FOUND');
  }
  try {
    return JSON.parse(readFileSync(target.absolute, 'utf8'));
  } catch (error) {
    throw new WorkflowError(`${label}不是有效 JSON：${error.message}`);
  }
}

/** 严格校验磁盘上的普通文件并返回项目相对路径。 */
export function requireFile(repo, value, label = '证据文件') {
  const target = repoPath(repo, value, label);
  if (!existsSync(target.absolute) || !lstatSync(target.absolute).isFile()) {
    throw new WorkflowError(`${label}不存在：${value}`, 'NOT_FOUND');
  }
  return target.relative;
}

/** 对输出路径执行同一边界检查，并在不存在时创建必要父目录。 */
export async function atomicWriteJson(repo, value, data, { maxBytes, label = 'JSON 文件' } = {}) {
  const { mkdirSync, openSync, closeSync, writeFileSync, renameSync, unlinkSync } = await import('node:fs');
  const target = repoPath(repo, value, '写入路径');
  // 限额与实际写入复用同一份序列化结果，计入缩进、换行和多字节字符，超限不触碰原文件。
  const content = `${JSON.stringify(data, null, 2)}\n`;
  if (maxBytes !== undefined && Buffer.byteLength(content, 'utf8') > maxBytes) {
    throw new WorkflowError(`${label}超过大小上限，原文件已保留`, 'WRITE_FAILED');
  }
  mkdirSync(dirname(target.absolute), { recursive: true });
  ensureNoSymlinkEscape(repo, target.absolute, '写入路径');
  const temporary = `${target.absolute}.${process.pid}.tmp`;
  let fd;
  try {
    fd = openSync(temporary, 'wx', 0o600);
    writeFileSync(fd, content);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, target.absolute);
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    if (existsSync(temporary)) unlinkSync(temporary);
    throw new WorkflowError(`原子写入失败：${error.message}`, 'WRITE_FAILED');
  }
  return target.relative;
}

/** 从本地包或已安装项目技能解析技术栈 profile。 */
export function stackProfileLocation(repo, stack) {
  const packageSkillRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const localCandidate = resolve(packageSkillRoot, `app-stack-${stack}`, 'profile.json');
  const installedCandidate = resolve(repo, '.agents', 'skills', `app-stack-${stack}`, 'profile.json');
  const candidate = existsSync(localCandidate) ? localCandidate : installedCandidate;
  const root = existsSync(localCandidate) ? packageSkillRoot : resolve(repo, '.agents', 'skills');
  const relativePath = relative(resolve(repo), candidate).replaceAll('\\', '/');
  return { absolute: candidate, root, relative: relativePath };
}

/** 解析重复选项并保留位置参数，供主入口检查未知输入。 */
export function parseArgs(tokens) {
  const args = { _: [] };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = String(tokens[index]);
    if (!token.startsWith('--')) { args._.push(token); continue; }
    const equals = token.indexOf('=');
    const name = token.slice(2, equals < 0 ? undefined : equals);
    const key = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    let value = equals < 0 ? undefined : token.slice(equals + 1);
    if (value === undefined && index + 1 < tokens.length && !String(tokens[index + 1]).startsWith('--')) value = String(tokens[++index]);
    if (value === undefined) value = true;
    args[key] = args[key] === undefined ? value : Array.isArray(args[key]) ? [...args[key], value] : [args[key], value];
  }
  return args;
}
