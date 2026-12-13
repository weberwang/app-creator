import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORCA_SESSION_ID_PATTERN } from './workshop-orca-handoff.mjs';
import { watchWorkshopFiles } from './workshop-file-events.mjs';
import { WORKSHOP_UI_ROOT } from './workshop-ui.mjs';

/** 票据只在同一安装实例的两个本机进程间共享。 */
const installedPath = fileURLToPath(import.meta.url);
const installKey = createHash('sha256').update(process.platform === 'win32' ? installedPath.toLowerCase() : installedPath).digest('hex').slice(0, 24);
const ID = /^[a-f0-9]{64}$/u;
const SESSION = new RegExp(ORCA_SESSION_ID_PATTERN, 'u');
const VIEW = /^[a-z0-9-]+\.html$/u;
const MAX_AGE = 2 * 60 * 60 * 1000;
const RENEW_WINDOW = 30 * 60 * 1000;
const MAX_ENTRIES = 64;
const MAX_TICKET = 16 * 1024;
const MAX_REQUEST = 1024 * 1024;
const MAX_REPLY = 24 * 1024 * 1024;
const methods = new Set(['snapshot', 'tools/call', 'ui/message']);

/** 限制转发目标为编辑器实际分配的 IPv4 回环端点与随机能力路径。 */
function endpoint(value) {
  if (typeof value !== 'string') return null;
  const match = /^(http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4}))\/([a-f0-9]{64})\/$/u.exec(value);
  return match && Number(match[2]) <= 65535 && { origin: match[1], rpc: `${value}rpc` };
}

/** 以真实本机目录为比较依据，Windows 不区分路径大小写。 */
async function projectKey(value) {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('审阅项目路径无效');
  const path = await realpath(value);
  if (!(await lstat(path)).isDirectory()) throw new Error('审阅项目不存在');
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

/** 校验发布和重新读取的票据都符合内部协议。 */
function valid(record) {
  return record && typeof record === 'object' && typeof record.id === 'string' && ID.test(record.id)
    && typeof record.projectPath === 'string' && isAbsolute(record.projectPath) && record.projectPath.length <= 2048
    && typeof record.uri === 'string' && record.uri.length <= 140
    && record.uri.startsWith(WORKSHOP_UI_ROOT) && VIEW.test(record.uri.slice(WORKSHOP_UI_ROOT.length))
    && typeof record.title === 'string' && record.title.length > 0 && record.title.length <= 160
    && typeof record.sessionId === 'string' && SESSION.test(record.sessionId) && endpoint(record.url)
    && Array.isArray(record.workspaceIds) && record.workspaceIds.length >= 1 && record.workspaceIds.length <= 8
    && record.workspaceIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 1024)
    && Number.isSafeInteger(record.createdAt) && Number.isSafeInteger(record.expiresAt)
    && record.expiresAt - record.createdAt === MAX_AGE;
}

/** 流式限制编辑器回包大小，避免损坏的服务让 worker 无界缓冲。 */
async function readReply(response) {
  if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new Error('工坊审阅返回了无效数据');
  }
  const parts = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_REPLY) throw new Error('工坊审阅返回的数据过大');
    parts.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('工坊审阅返回了无效数据');
  if (!response.ok) throw new Error(typeof value.message === 'string' ? value.message.slice(0, 500) : '审阅操作失败');
  return value;
}

/** 保存短期审阅票据，返回给面板的内容由 worker 单独投影。 */
export function createOrcaPanelInbox({ directory, now = Date.now, fetch = globalThis.fetch } = {}) {
  const privateRoot = join(homedir(), '.app-creator-workshop-orca');
  const folder = directory ? resolve(directory) : join(privateRoot, installKey);

  /** 缺少目录表示尚无送审，拒绝通过目录联接访问票据。 */
  async function ready(create = false) {
    try {
      if (!directory) {
        if (create) await mkdir(privateRoot, { recursive: true, mode: 0o700 });
        if (!(await lstat(privateRoot)).isDirectory()) throw new Error('Orca 审阅目录无效');
      }
      if (create) await mkdir(folder, { recursive: true, mode: 0o700 });
      if (!(await lstat(folder)).isDirectory()) throw new Error('Orca 审阅目录无效');
      return true;
    } catch (error) {
      if (!create && error.code === 'ENOENT') return false;
      throw error;
    }
  }

  /** 同一目录内只读取固定名称的普通文件，限制解码前的文件字节数。 */
  async function read(id) {
    if (typeof id !== 'string' || !ID.test(id)) return null;
    const file = join(folder, `${id}.json`);
    let handle;
    try {
      const before = await lstat(file);
      if (!before.isFile() || before.size > MAX_TICKET) return null;
      handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const after = await handle.stat();
      if (!after.isFile() || after.ino !== before.ino || after.dev !== before.dev || after.size > MAX_TICKET) return null;
      const bytes = Buffer.alloc(MAX_TICKET + 1);
      let size = 0;
      while (size <= MAX_TICKET) {
        const { bytesRead } = await handle.read(bytes, size, bytes.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > MAX_TICKET) return null;
      const record = JSON.parse(bytes.toString('utf8', 0, size));
      return valid(record) && record.id === id ? record : null;
    } catch {
      return null;
    } finally {
      await handle?.close();
    }
  }

  /** 枚举有效票据，用户并发发起多张审阅时按最近送审排序。 */
  async function scan() {
    const tickets = [];
    if (!(await ready())) return tickets;
    const stream = await opendir(folder);
    let checked = 0;
    for await (const entry of stream) {
      if (++checked > MAX_ENTRIES * 4) break;
      if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
      const record = await read(entry.name.slice(0, -5));
      if (record) tickets.push(record);
    }
    return tickets.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }

  /** 发布与续期共用票据校验、大小限制和原子替换。 */
  async function writeTicket(record) {
    if (!valid(record)) throw new Error('Orca 侧栏审阅会话信息无效');
    const data = JSON.stringify(record);
    if (Buffer.byteLength(data) > MAX_TICKET) throw new Error('Orca 侧栏审阅会话信息过大');
    await ready(true);
    const temp = join(folder, `${randomUUID()}.tmp`);
    try {
      await writeFile(temp, data, { flag: 'wx', mode: 0o600 });
      await rename(temp, join(folder, `${record.id}.json`));
    } finally {
      await unlink(temp).catch(() => {});
    }
  }

  return {
    /** 只报告正式票据的变化，临时文件、票据内容和本机路径都不发送给面板。 */
    async watch(onChange) {
      await ready(true);
      return watchWorkshopFiles(folder, [{ directories: [],
        matches: (file) => file.endsWith('.json') && ID.test(file.slice(0, -5)) }], onChange);
    },

    /** 仅在准备好本机编辑会话后发布，临时文件用原子改名交给 worker。 */
    async publish({ id, projectPath, uri, title, sessionId, workspaceIds, url, entry }) {
      const createdAt = now();
      const record = { id, projectPath: await projectKey(projectPath), uri,
        title: typeof title === 'string' ? title.trim().slice(0, 160) : '',
        // 列表只需定位信息，禁止将完整材料、附件或编辑令牌复制到导航索引。
        ...(entry && { entry: { projectId: entry.projectId, reviewRound: entry.reviewRound, stageId: entry.stageId, workItemPath: entry.workItemPath,
          // 续期会改变创建时间，送审顺序仅按首次发布时间计算；不同资源批次各自去重。
          sentAt: createdAt, key: createHash('sha256').update(JSON.stringify([entry.projectId, entry.stageId,
            entry.workItemPath, entry.kind, entry.visualStage, entry.manifestPath, entry.entityKey])).digest('hex'),
          kind: entry.kind, visualStage: entry.visualStage, decision: entry.decision, openable: entry.openable } }),
        sessionId, workspaceIds, url, createdAt, expiresAt: createdAt + MAX_AGE };
      await writeTicket(record);
      const tickets = await scan();
      for (const [index, old] of tickets.entries()) if (old.id !== id && (old.expiresAt <= createdAt || index >= MAX_ENTRIES)) {
        await unlink(join(folder, `${old.id}.json`)).catch(() => {});
      }
      return record;
    },

    /** 只返回当前工作区有权选择且仍然有效的已发布票据。 */
    async list(projectPath) {
      const key = await projectKey(projectPath);
      return (await scan()).filter((item) => item.projectPath === key && item.expiresAt > now()).slice(0, MAX_ENTRIES);
    },

    /** 每次请求重新检查项目身份与有效期，不缓存旧工作区的秘密能力。 */
    async get(projectPath, id) {
      if (!(await ready())) return null;
      const key = await projectKey(projectPath);
      const item = await read(id);
      return item?.projectPath === key && item.expiresAt > now() ? item : null;
    },

    /** 活跃卡接近到期时先确认原会话仍存活，仅为所属工作区延长有效期。 */
    async renew(projectPath, id, workspaceId) {
      const record = await this.get(projectPath, id);
      if (!record || !record.workspaceIds.includes(workspaceId)) throw new Error('此审阅已失效，请在原聊天重新发起。');
      if (record.expiresAt - now() > RENEW_WINDOW) return record;
      const { snapshot } = await this.request(record, 'snapshot', {});
      // 等待原会话应答时同一编号可能已经重新送审，旧连接不能覆盖新票据。
      const current = await this.get(projectPath, id);
      if (!snapshot || JSON.stringify(current) !== JSON.stringify(record)) throw new Error('审阅会话已变化，请刷新。');
      const createdAt = now();
      if (record.expiresAt <= createdAt) throw new Error('此审阅已失效，请在原聊天重新发起。');
      const updated = { ...record, createdAt, expiresAt: createdAt + MAX_AGE };
      await writeTicket(updated);
      return updated;
    },

    /** 提交已由原控制器完成，仅回写列表状态，避免刷新后再次展示待审。 */
    async markReviewed(record, decision) {
      if (!record.entry || !['APPROVED', 'REJECTED'].includes(decision)) return;
      const current = await this.get(record.projectPath, record.id);
      if (current?.sessionId !== record.sessionId || current.url !== record.url) return;
      await writeTicket({ ...current, entry: { ...current.entry, decision, openable: false } });
    },

    /** 通过固定回环路径转交已知会话协议，实际权限和决定由原审阅服务校验。 */
    async request(record, method, params) {
      const target = valid(record) && endpoint(record.url);
      if (!target || record.expiresAt <= now() || !methods.has(method)) throw new Error('Orca 侧栏审阅请求无效');
      const body = JSON.stringify({ method, params: params ?? {} });
      if (Buffer.byteLength(body) > MAX_REQUEST) throw new Error('工坊审阅请求过大');
      let response;
      try {
        response = await fetch(target.rpc, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000),
          headers: { 'Content-Type': 'application/json', Origin: target.origin }, body });
      } catch {
        throw new Error('无法连接原工坊审阅，请从原 Orca 聊天重新打开审阅');
      }
      return readReply(response);
    },
  };
}
