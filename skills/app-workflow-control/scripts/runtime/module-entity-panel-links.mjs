import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { repoPath, WorkflowError } from './io.mjs';
import { inspectEntityReview } from './module-entity-review-store.mjs';
import { ENTITY_FILE_EXTENSION } from './app-workshop-tools.mjs';

/** 链接令牌只使用 24 个随机字节的无填充 base64url 表示。 */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** 检查已存在的路径祖先，阻止通过符号链接或重解析点改变存储目录。 */
function assertNoSymlinks(path) {
  let cursor = resolve(path);
  while (true) {
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) {
      throw new WorkflowError('实体链接存储路径不能经过符号链接');
    }
    const parent = dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}

/** 返回本机固定链接目录，测试进程可显式指定独立的绝对目录。 */
function linkDirectory({ create = false } = {}) {
  const configured = process.env.V1_ENTITY_REVIEW_LINKS_DIR;
  if (configured !== undefined && (!configured.trim() || !isAbsolute(configured))) {
    throw new WorkflowError('实体链接目录必须是绝对路径');
  }
  const directory = resolve(configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'v1-entity-review', 'links'));
  assertNoSymlinks(directory);
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!existsSync(directory) || !lstatSync(directory).isDirectory()) {
    throw new WorkflowError('实体链接目录不存在');
  }
  // 建目录后重新核对，避免祖先在创建期间被替换为跳转路径。
  assertNoSymlinks(directory);
  return directory;
}

/** 核对目录和随机文件名后构造唯一的本机令牌文件路径。 */
function tokenPath(token, options) {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    throw new WorkflowError('实体链接令牌格式无效');
  }
  return join(linkDirectory(options), `${token}.json`);
}

/** 将链接一次性原子发布，避免读者看到部分写入的 JSON。 */
function saveLink(token, value) {
  const destination = tokenPath(token, { create: true });
  const temporary = `${destination}.${randomBytes(12).toString('hex')}.tmp`;
  let descriptor;
  try {
    descriptor = openSync(temporary, 'wx', 0o600);
    writeFileSync(descriptor, `${JSON.stringify(value)}\n`, 'utf8');
    closeSync(descriptor);
    descriptor = undefined;
    // 硬链接创建具备排他性，极小概率的令牌碰撞也不能覆盖已存在的链接。
    assertNoSymlinks(dirname(destination));
    linkSync(temporary, destination);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

/** 拒绝审阅目录下的符号链接，避免实体文件写入被替换到其他位置。 */
function assertProjectParents(projectRoot, target) {
  let cursor = dirname(target);
  while (cursor !== projectRoot) {
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) {
      throw new WorkflowError('实体标签文件的目录不能经过符号链接');
    }
    const parent = dirname(cursor);
    if (parent === cursor) throw new WorkflowError('实体标签文件必须位于项目内');
    cursor = parent;
  }
}

/** 复核已有文件和令牌的完整绑定，防止复用其他项目或审阅轮次的链接。 */
function existingEntityToken(path, record) {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 4096) return null;
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (!data || Object.keys(data).length !== 1 || !TOKEN_PATTERN.test(data.token)) return null;
    const binding = readEntityPanelLink(data.token);
    if (binding.repo !== record.repo || binding.key !== record.key || binding.workItemId !== record.workItemId
      || binding.objectId !== record.objectId || binding.target.planPath !== record.target.planPath
      || binding.target.reviewPath !== record.target.reviewPath) return null;
    return data.token;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError || error instanceof WorkflowError) return null;
    throw error;
  }
}

/** 独占发布实体文件；冲突时由调用方检查已经发布的文件。 */
function publishEntityFile(path, token, projectRoot) {
  const temporary = `${path}.${randomBytes(12).toString('hex')}.tmp`;
  let descriptor;
  try {
    assertProjectParents(projectRoot, path);
    descriptor = openSync(temporary, 'wx', 0o600);
    writeFileSync(descriptor, `${JSON.stringify({ token })}\n`, 'utf8');
    closeSync(descriptor);
    descriptor = undefined;
    // 原子硬链接确保两个创建请求不能覆盖彼此或已有文件。
    assertProjectParents(projectRoot, path);
    linkSync(temporary, path);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

/** 将请求绑定到真实工作项和审阅轮次，卡片与文件入口使用相同的授权边界。 */
function entityPanelContext(repo, target, key) {
  if (typeof repo !== 'string' || !isAbsolute(repo) || !existsSync(repo) || !lstatSync(repo).isDirectory()) {
    throw new WorkflowError('实体链接必须绑定实际项目根目录');
  }
  if (key !== undefined && (typeof key !== 'string' || !key.trim())) throw new WorkflowError('实体链接缺少实体标识');
  const projectRoot = realpathSync(repo);
  const state = inspectEntityReview(projectRoot, target);
  if (state.reviewScope === 'global' && !target.workItemPath) {
    throw new WorkflowError('全局数据清单须从阶段 4 的工作项打开');
  }
  const entity = state.entities.find((item) => item.key === key);
  if (key !== undefined && !entity) throw new WorkflowError('当前模块方案不存在该数据实体');
  const record = {
    schemaVersion: '1.0', repo: projectRoot,
    target: {
      planPath: repoPath(projectRoot, target.planPath, 'V1 模块方案').relative,
      reviewPath: repoPath(projectRoot, target.reviewPath, '数据实体审阅记录').relative,
      ...(target.workItemPath && { workItemPath: repoPath(projectRoot, target.workItemPath, '工作项路径').relative }),
    },
    ...(key !== undefined && { key }), workItemId: state.workItemId, objectId: state.objectId,
  };
  return { entity, record, state };
}

/** 卡片只登记本机审阅令牌，无需创建文件入口或修改项目内容。 */
export function openEntityPanel(repo, target, key) {
  const { record, state } = entityPanelContext(repo, target, key);
  const token = randomBytes(24).toString('base64url');
  saveLink(token, record);
  return { token, binding: record, state };
}

/** 重开只查找已有整卡令牌，路径不唯一时要求重新送审。 */
export function findEntityPanelToken(repo, workItemPath, planPath) {
  let directory;
  try { directory = linkDirectory(); } catch { return null; }
  const root = realpathSync(repo);
  const matches = new Map();
  for (const name of readdirSync(directory).filter((entry) => /^[A-Za-z0-9_-]{32}\.json$/u.test(entry))) {
    try {
      const token = name.slice(0, -5);
      const binding = readEntityPanelLink(token);
      if (binding.repo !== root || binding.key || binding.target.planPath !== planPath) continue;
      if (binding.target.workItemPath && binding.target.workItemPath !== workItemPath) continue;
      matches.set(binding.target.reviewPath, token);
    } catch { /* 已失效的链接不参与匹配。 */ }
  }
  return matches.size === 1 ? matches.values().next().value : null;
}

/** 校验方案与实体后，为对应审阅轮次创建或复用可在 Codex 打开的文件。 */
export function createEntityPanelLink(repo, target, key) {
  const { entity, record } = entityPanelContext(repo, target, key);
  const projectRoot = record.repo;
  const hash = createHash('sha256').update(JSON.stringify(record)).digest('hex').slice(0, 24);
  const safeName = (entity.name || key).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 40).replace(/[.\s-]+$/g, '') || '数据实体';
  const prefix = `${safeName}-${hash}`;
  const directory = dirname(repoPath(projectRoot, record.target.reviewPath).absolute);
  const primaryPath = join(directory, `${prefix}${ENTITY_FILE_EXTENSION}`);
  assertProjectParents(projectRoot, primaryPath);
  mkdirSync(directory, { recursive: true });
  assertProjectParents(projectRoot, primaryPath);

  /** 已存在的有效文件始终定位到原标签，失效文件保持原样。 */
  function findExisting() {
    const names = readdirSync(directory).filter((name) => name.endsWith(`-${hash}${ENTITY_FILE_EXTENSION}`)
      || (name.includes(`-${hash}-`) && name.endsWith(ENTITY_FILE_EXTENSION)));
    for (const name of names) {
      const path = join(directory, name);
      const token = existingEntityToken(path, record);
      if (token) return { token, path };
    }
    return null;
  }

  let link = findExisting();
  if (!link) {
    const token = randomBytes(24).toString('base64url');
    saveLink(token, record);
    for (let revision = 0; revision < 1000 && !link; revision += 1) {
      const path = revision === 0 ? primaryPath : join(directory, `${prefix}-${revision}${ENTITY_FILE_EXTENSION}`);
      if (publishEntityFile(path, token, projectRoot)) link = { token, path };
      else link = findExisting();
    }
    if (!link) throw new WorkflowError('实体标签文件创建冲突，请清理无效文件后重试');
  }
  return { label: entity.name, key, ...link, url: link.path.replaceAll('\\', '/') };
}

/** 读取令牌并复核当前项目、工作项、对象和实体身份。 */
export function readEntityPanelLink(token) {
  const path = tokenPath(token);
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new WorkflowError('实体链接不存在或已失效');
  let record;
  try {
    record = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new WorkflowError('实体链接记录无法读取');
  }
  if (record?.schemaVersion !== '1.0' || typeof record.repo !== 'string' || !isAbsolute(record.repo)
    || (record.key !== undefined && (typeof record.key !== 'string' || !record.key.trim()))
    || typeof record.workItemId !== 'string' || !record.workItemId.trim()
    || typeof record.objectId !== 'string' || !record.objectId.trim()
    || !record.target || typeof record.target.planPath !== 'string' || typeof record.target.reviewPath !== 'string'
    || (record.target.workItemPath !== undefined && typeof record.target.workItemPath !== 'string')) {
    throw new WorkflowError('实体链接记录格式无效');
  }
  const state = inspectEntityReview(record.repo, record.target, { linkedEntityKey: record.key });
  if (state.reviewScope === 'global' && !record.target.workItemPath) throw new WorkflowError('全局数据审阅令牌缺少工作项绑定');
  // 仅有删除记录的缺失实体可继续读回，普通失效链接仍需重新生成。
  if (state.workItemId !== record.workItemId || state.objectId !== record.objectId
    || (record.key !== undefined && !state.linkedEntityDeletion && !state.entities.some(({ key }) => key === record.key))) {
    throw new WorkflowError('实体链接所绑定的项目、工作项或数据实体已变化');
  }
  return {
    repo: record.repo, target: record.target, key: record.key,
    workItemId: record.workItemId, objectId: record.objectId,
  };
}
