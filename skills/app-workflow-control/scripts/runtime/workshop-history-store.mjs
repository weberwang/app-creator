import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';

export const HISTORY_STATES = ['PENDING', 'ROUTES_SELECTED', 'APPROVED', 'REJECTED', 'NOT_REQUIRED', 'RESET', 'SUPERSEDED', 'STALE'];
const HASH = /^[a-f0-9]{64}$/;
const MEDIA = /^(?:image\/(?:png|jpeg|webp|gif)|audio\/(?:wav|mpeg)|video\/(?:webm|mp4)|model\/gltf-binary)$/;

/** 同一轮次以实际工作项、审阅用途、批次和版本为准，标题不参与身份判定。 */
export function historyDigest(value) {
  return createHash('sha256').update(Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
}

/** 工作项档案独立于证据轮次。独立实体没有工作项，写到插件本机数据区。 */
export function historyScope(projectPath, workItemPath) {
  const project = realpathSync(projectPath);
  if (workItemPath === '@project') {
    const repo = process.env.V1_ENTITY_REVIEW_LINKS_DIR ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'v1-entity-review', 'links');
    if (!isAbsolute(repo)) throw new WorkflowError('实体链接目录必须为绝对路径');
    const key = historyDigest(project);
    return { project, repo, key, dir: 'history/' + key, workItemPath, work: { objective: '独立实体', stageId: 'scene-production' } };
  }
  const path = repoPath(project, workItemPath, '工作项路径').relative;
  const work = readJson(project, path, '工作项');
  if (!work.projectId || !work.workItemId) throw new WorkflowError('工作项缺少项目或工作项标识');
  const key = historyDigest(work.projectId);
  return { project, repo: project, key, dir: '.workflow-control/review-history/' + key, workItemPath: path, work };
}

/** 每个工作项单独维护索引，避免两个模块同时送审时覆盖对方的记录。 */
export function historyIndexPath(scope, item) {
  const owner = item ? [item.path, item.id] : [scope.workItemPath, scope.work.workItemId];
  return scope.dir + '/indexes/' + historyDigest(owner) + '.json';
}

/** 只读访问不创建目录。项目文件不可通过符号链接或硬链接替换历史正文。 */
function stored(scope, path, fallback) {
  if (!existsSync(scope.repo)) return fallback;
  const target = repoPath(scope.repo, path, '审阅历史').absolute;
  if (!existsSync(target)) return fallback;
  const stat = lstatSync(target);
  if (!stat.isFile() || stat.nlink !== 1) throw new WorkflowError('审阅历史文件无效');
  return readJson(scope.repo, path, '审阅历史');
}

/** 读取索引时只返回本项目匹配的行，路径不采信客户端或索引内的输入。 */
export function indexRows(scope, path) {
  const prefix = scope.dir + '/indexes/';
  if (!path.startsWith(prefix) || !/^[a-f0-9]{64}\.json$/.test(path.slice(prefix.length))) {
    throw new WorkflowError('审阅历史索引无效');
  }
  const index = stored(scope, path, null);
  if (!index) return [];
  if (index.project !== scope.key || !Array.isArray(index.rows)
    || index.rows.some((row) => !HASH.test(row?.id) || !HISTORY_STATES.includes(row.status))) {
    throw new WorkflowError('审阅历史索引无效');
  }
  rememberHistoryOwner(scope, path, index.rows);
  return index.rows;
}

// 路由只帮助定位所属索引，永远要重新核验该索引、记录及附件的归属。
const owners = new Map();

/** 仅记住近期记录的索引路径，不在跨请求目录中保留事件、正文与资源。 */
export function rememberHistoryOwner(scope, path, rows) {
  for (const row of rows) {
    const key = JSON.stringify([scope.repo, scope.key, row.id]);
    owners.delete(key);
    owners.set(key, path);
    if (owners.size > 32768) owners.delete(owners.keys().next().value);
  }
}

/** 按项目及仓库同时隔离，相同项目 ID 的两个本地副本不会共用路由。 */
export function historyOwner(scope, id) {
  return owners.get(JSON.stringify([scope.repo, scope.key, id]));
}

/** 审批、重置和写入一律读取所属工作项的真实索引，不经过分页缓存。 */
export function historyRows(scope) {
  return indexRows(scope, historyIndexPath(scope));
}

/** 仅枚举受限目录中的文件名，由查询侧选定范围后再读具体索引。 */
export function historyIndexFiles(scope) {
  if (!existsSync(scope.repo)) return [];
  const dir = repoPath(scope.repo, scope.dir + '/indexes', '审阅历史').absolute;
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(file => /^[a-f0-9]{64}\.json$/.test(file))
    .map(file => scope.dir + '/indexes/' + file);
}

/** 同一批次的重送、重置和最终决定在同一个索引事务内追加，保留当时的决定。 */
export async function changeHistory(scope, apply) {
  const path = historyIndexPath(scope);
  return withWorkLock(scope.repo, path, async () => {
    const rows = historyRows(scope);
    if (await apply(rows)) {
      await atomicWriteJson(scope.repo, path, { project: scope.key, rows });
      rememberHistoryOwner(scope, path, rows);
    }
  });
}

/** 归档文件以字节摘要命名，复用相同资源。只接受回看播放器支持的非脚本格式。 */
export async function freezeHistory(scope, id, snapshot) {
  const { freezeReviewContent } = await import('./workshop-history-content.mjs');
  const data = await freezeReviewContent(scope.project, snapshot, async (bytes, mimeType) => {
    if (!Buffer.isBuffer(bytes) || !MEDIA.test(mimeType)) throw new WorkflowError('审阅媒体格式无效');
    const digest = historyDigest(bytes);
    const path = scope.dir + '/media/' + digest + '.json';
    if (!existsSync(repoPath(scope.repo, path).absolute)) {
      // 不同工作项可同时写相同字节。使用每个资源独立的临时文件再原子替换。
      const { mkdir, writeFile, rename, unlink } = await import('node:fs/promises');
      const { randomUUID } = await import('node:crypto');
      const temp = path + '.' + randomUUID();
      await mkdir(repoPath(scope.repo, scope.dir + '/media').absolute, { recursive: true });
      const file = repoPath(scope.repo, temp).absolute;
      await writeFile(file, JSON.stringify({ data: bytes.toString('base64') }), { flag: 'wx', mode: 0o600 });
      try { await rename(file, repoPath(scope.repo, path).absolute); }
      finally { await unlink(file).catch(() => {}); }
    }
    return digest;
  });
  const body = { id, ...data };
  const hash = historyDigest(body);
  await atomicWriteJson(scope.repo, scope.dir + '/records/' + hash + '.json', body);
  return hash;
}

/** 明细按内容寻址，索引只带摘要。评分附件损坏时仍允许查看和处理原审阅。 */
export function readReviewQuality(scope, row) {
  if (!row?.qualityRef || row.qualityBody !== row.body || !HASH.test(row.qualityRef)) return;
  try {
    const file = stored(scope, scope.dir + '/quality/' + row.qualityRef + '.json', null);
    if (file?.id === row.id && file.body === row.body && historyDigest(file) === row.qualityRef) return file.quality;
  } catch { /* 可选评分不可影响原稿的读取。 */ }
}

/** 必须在索引锁内更新引用，人工补分不改变稿件身份、审阅决定或送审时间。 */
export async function writeReviewQuality(scope, row, quality) {
  const file = { id: row.id, body: row.body, quality };
  const ref = historyDigest(file);
  await atomicWriteJson(scope.repo, scope.dir + '/quality/' + ref + '.json', file);
  const { items, ...summary } = quality;
  Object.assign(row, { qualityRef: ref, qualityBody: row.body, quality: summary });
}

/** 任何失效材料都明确标记，不用新稿或同名文件补写历史。 */
export function historyDetail(scope, row, assetId) {
  if (!HASH.test(row.body)) throw new WorkflowError('审阅记录缺少快照');
  const body = stored(scope, scope.dir + '/records/' + row.body + '.json', null);
  if (!body || body.id !== row.id || historyDigest(body) !== row.body) {
    if (assetId) throw new WorkflowError('审阅快照已变化');
    return { record: { ...row, incomplete: true, notice: '审阅快照缺失或校验失败，仅展示已登记的决定。' } };
  }
  if (!assetId) {
    const { qualityRef, qualityBody, quality, ...summary } = row;
    const detail = readReviewQuality(scope, row);
    return { record: { ...summary, ...body, ...(detail && { quality: detail, qualityKey: qualityRef }) } };
  }
  const asset = body.assets?.find((item) => item.id === assetId);
  if (!asset || !HASH.test(assetId) || !MEDIA.test(asset.mimeType)) throw new WorkflowError('资源不属于该审阅');
  const media = stored(scope, scope.dir + '/media/' + assetId + '.json', null);
  if (!media || historyDigest(Buffer.from(media.data, 'base64')) !== assetId) throw new WorkflowError('历史资源缺失或已变化');
  return { dataUrl: 'data:' + asset.mimeType + ';base64,' + media.data };
}
