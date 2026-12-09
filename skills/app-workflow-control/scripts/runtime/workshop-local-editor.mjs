import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const MAX_BODY = 15 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_PENDING_HANDOFFS = 8;
const CAPABILITY = /^[a-f0-9]{64}$/;
const HANDOFF_TIMEOUT = 25000;

/** 使用系统默认浏览器打开编辑器，调用方可在失败时显示链接。 */
async function launchDefaultBrowser(url) {
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

/** 控制接口只接受带有限大小的 JSON，避免无界缓冲。 */
async function readJsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new Error('请求格式无效');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('请求内容过大');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('请求内容无效');
  return data;
}

/** 本机编辑器只中转用户明确选择的文件字节，不接受能引导宿主读取其他地址的资源链接。 */
function handoffContent(content) {
  if (!Array.isArray(content) || content.length > 41 || content[0]?.type !== 'text') throw new Error('交接内容无效');
  let total = 0;
  let files = 0;
  return content.map((block, index) => {
    if (index === 0 && typeof block.text === 'string' && block.text.trim() && block.text.length <= 4000) {
      return { type: 'text', text: block.text };
    }
    if (block.type === 'text' && index > 0 && typeof block.text === 'string'
      && /^字段「[^\r\n]{1,200}」的附件：[^\r\n]{1,255}$/u.test(block.text)) return { type: 'text', text: block.text };
    const resource = block.type === 'resource' ? block.resource : undefined;
    const mimeType = resource?.mimeType ?? block.mimeType;
    const data = resource?.blob ?? block.data;
    if (index === 0 || (block.type !== 'image' && !resource) || typeof data !== 'string'
      || !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(mimeType ?? '')
      || (block.type === 'image' && !/^image\/(?:png|jpeg|webp|gif)$/i.test(mimeType))
      || !/^(?:[A-Za-z0-9+/]+={0,2})?$/.test(data) || data.length % 4 !== 0) throw new Error('附件格式无效');
    total += Buffer.from(data, 'base64').length;
    files += 1;
    if (files > 20 || total > MAX_ATTACHMENT_BYTES) throw new Error('单次交接最多支持 20 个文件，合计不超过 10 MiB');
    if (!resource) return { type: 'image', mimeType, data };
    const name = typeof resource.name === 'string' && resource.name.length <= 255 && !/[\\/\u0000-\u001f]/u.test(resource.name)
      ? resource.name : `附件-${index}`;
    return { type: 'resource', resource: { uri: `attachment://workshop/${index}/${encodeURIComponent(name)}`, name, mimeType, blob: data } };
  });
}

/** 每个插件进程维护唯一回环服务，编辑器访问凭证与聊天交接标识分离。 */
export function createWorkshopLocalEditor({ readResource, callTool, allowHandoff = () => false, prepareHandoff, launchBrowser = launchDefaultBrowser }) {
  if (typeof readResource !== 'function' || typeof callTool !== 'function' || typeof allowHandoff !== 'function') {
    throw new TypeError('编辑器需要资源、工具和交接处理函数');
  }
  const sessions = new Map();
  const capabilities = new Map();
  let server;
  let starting;
  let origin;

  /** 查找会话，避免将浏览器能力用于聊天端交接。 */
  function sessionFor(id) {
    const session = sessions.get(id);
    if (!session) throw new Error('编辑器会话不存在或已结束');
    return session;
  }

  /** 将结果作为 JSON 输出，禁止浏览器缓存任何审阅数据。 */
  function json(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(JSON.stringify(value));
  }

  /** 确认 Codex 已接收对应消息后，再让编辑器显示交接成功。 */
  function acknowledge(session, id) {
    if (!id || session.handoffs[0]?.id !== id) return;
    const delivered = session.handoffs.shift();
    session.delivered.add(delivered.key);
    for (const resolve of delivered.waiters) resolve(true);
  }

  /** 交接消息去重并等待宿主实际确认，避免重试产生重复消息。 */
  async function queueHandoff(session, content, key, workshopContinuation, feedbackOnly) {
    if (session.delivered.has(key)) return {};
    let entry = session.handoffs.find((item) => item.key === key);
    if (!entry) {
      if (session.handoffs.length >= MAX_PENDING_HANDOFFS) throw new Error('待发送交接过多，请先回到 Codex 处理已有请求');
      entry = { id: randomUUID(), key, text: content[0].text, waiters: new Set(),
        ...(content.length > 1 && { content }), ...(workshopContinuation && { workshopContinuation }),
        ...(feedbackOnly && { feedbackOnly: true }) };
      session.handoffs.push(entry);
    }
    const delivered = await new Promise((resolve) => {
      const onDelivery = (value) => { clearTimeout(timer); entry.waiters.delete(onDelivery); resolve(value); };
      const timer = setTimeout(() => onDelivery(false), HANDOFF_TIMEOUT);
      timer.unref();
      entry.waiters.add(onDelivery);
    });
    if (!delivered) throw new Error(feedbackOnly ? 'Codex 暂未接收修改意见，请重试' : '审阅已保存，Codex 暂未接收继续请求，请重试');
    return {};
  }

  /** Orca 直接接收已校验的交接，同一版的并发请求共享发送和回执。 */
  async function deliverOrcaHandoff({ deliver, handoffs }, text, key) {
    let entry = handoffs.get(key);
    if (!entry) {
      entry = { recovery: {} };
      handoffs.set(key, entry);
    }
    entry.pending ??= Promise.resolve().then(() => deliver(text, entry.recovery)).catch((error) => {
      entry.pending = undefined;
      throw error;
    });
    // 卡片的协议等待短于 Orca 的回执窗口，超时后保留原发送供下次查询。
    let timer;
    try {
      await Promise.race([entry.pending, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('审阅已保存，仍在等待 Orca 回执，请稍后重试交接')), HANDOFF_TIMEOUT);
        timer.unref();
      })]);
    } finally {
      clearTimeout(timer);
    }
    return {};
  }

  /** 浏览器只能请求所属会话的快照、授权工具和经验证的交接。 */
  async function execute(session, payload) {
    if (payload.method === 'snapshot') return { snapshot: session.snapshot };
    if (payload.method === 'tools/call') {
      const { name, arguments: args } = payload.params ?? {};
      if (typeof name !== 'string' || !name || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具请求无效');
      if (name === 'prepare_workshop_continuation' && prepareHandoff && !session.orca) {
        return prepareHandoff(session, args.message);
      }
      const previousRevision = session.revision;
      const output = await callTool(name, args, session);
      if (session.handoffOwner && session.revision !== previousRevision) session.handoffOwner.revision += 1;
      return output;
    }
    if (payload.method === 'ui/message') {
      const { role, content, _workshopFeedbackOnly } = payload.params ?? {};
      const blocks = handoffContent(content);
      const text = blocks[0].text;
      const feedbackOnly = _workshopFeedbackOnly === true && session.snapshot.feedbackOnly === true;
      let continuation = feedbackOnly ? undefined : [...(session.scope.continuations?.values() ?? [])].find((entry) => entry.message === text);
      if (role !== 'user' || (session.orca && blocks.length !== 1) || (_workshopFeedbackOnly && !feedbackOnly)
        || (!continuation && !(await allowHandoff(text, session)))) {
        throw new Error('当前审阅尚不能请求继续');
      }
      if (!continuation && !feedbackOnly && prepareHandoff && !session.orca) {
        // 旧式请求的文本只用来核对有效操作，排队的对话消息一律换成服务端的可读正文。
        const prepared = await prepareHandoff(session, text);
        continuation = prepared.structuredContent;
        if (typeof continuation?.message !== 'string') throw new Error('当前审阅尚未登记续作消息');
        blocks[0] = { type: 'text', text: continuation.message };
      }
      // 同一实体链接可以反复提交新意见，只合并同一版快照中的重试。
      const key = continuation?.requestId ?? JSON.stringify([session.revision, text]);
      const receiver = session.handoffOwner ?? session;
      if (continuation && receiver.delivered.has(key)) {
        const { projectPath, workItemPath, requestId } = continuation;
        const observed = await callTool('read_workshop_continuation', { projectPath, workItemPath, requestId }, session);
        // 仅已登记实际阻断的任务可在补齐缺项后重新入队，已送达或未知状态保持防重。
        if (observed.structuredContent?.status === 'blocked') receiver.delivered.delete(key);
      }
      return session.orca ? deliverOrcaHandoff(session.orca, text, key) : queueHandoff(receiver, blocks, key, continuation, feedbackOnly);
    }
    throw new Error('当前操作不可用');
  }

  /** 只接受本机精确 Host、有效能力和同源写入，避免跨站请求操作项目。 */
  async function respond(request, response) {
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const expectedHost = new URL(origin).host;
    if (request.headers.host !== expectedHost) return json(response, 403, { message: '请求来源无效' });
    const pathname = new URL(request.url, origin).pathname;
    const [, capability, resource, ...rest] = pathname.split('/');
    const session = CAPABILITY.test(capability ?? '') && capabilities.get(capability);
    if (!session || rest.length || !['', 'frame', 'rpc'].includes(resource ?? '')) return json(response, 404, { message: '编辑器会话不存在' });
    if (request.method === 'GET' && pathname === `/${capability}`) {
      // 补全尾斜杠，使相对资源和请求绑定当前能力路径。
      response.writeHead(302, { Location: `/${capability}/`, 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    if (request.method === 'GET' && (resource === '' || resource === 'frame')) {
      const html = resource === 'frame'
        ? (await readResource(session.uri))?.contents?.[0]?.text
        : await readFile(new URL('../../assets/workshop-local-editor-host.html', import.meta.url), 'utf8');
      if (typeof html !== 'string') return json(response, 404, { message: '编辑器资源不可用' });
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'" });
      response.end(html);
      return;
    }
    if (request.method !== 'POST' || resource !== 'rpc' || request.headers.origin !== origin) return json(response, 403, { message: '请求来源无效' });
    try {
      const value = await execute(session, await readJsonBody(request));
      json(response, 200, value);
    } catch (error) {
      json(response, 400, { message: error.message || '操作失败' });
    }
  }

  /** 首次打开才启动服务，并复用并发请求已创建的监听器。 */
  async function ensureServer() {
    if (origin) return;
    if (!starting) {
      starting = new Promise((resolve, reject) => {
        server = createServer((request, response) => {
          void respond(request, response).catch(() => json(response, 500, { message: '编辑器暂时不可用' }));
        });
        // 已打开的浏览器连接不应阻止 MCP 标准输入结束后退出。
        server.on('connection', (socket) => socket.unref());
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          origin = `http://127.0.0.1:${server.address().port}`;
          server.unref();
          resolve();
        });
      }).finally(() => { starting = undefined; });
    }
    await starting;
  }

  /** 复用进程内监听器，为当前卡片返回独立的本机地址。 */
  async function editorUrl(session) {
    await ensureServer();
    return `${origin}/${session.capability}/`;
  }

  return {
    /** 卡片创建时保留独立快照，并将敏感浏览器能力留在服务端。 */
    register({ uri, snapshot, scope, projectPath }) {
      if (typeof uri !== 'string' || !uri.startsWith('ui://') || !snapshot || typeof snapshot !== 'object') throw new Error('编辑器会话信息无效');
      const id = randomBytes(32).toString('hex');
      const capability = randomBytes(32).toString('hex');
      const session = { uri, snapshot, scope, projectPath, revision: 0, handoffs: [], delivered: new Set(), capability };
      sessions.set(id, session);
      capabilities.set(capability, session);
      return id;
    },

    /** 总览创建独立审阅会话，用户决定仍回传发起打开的总览会话。 */
    async openChild(owner, { uri, snapshot, scope }) {
      const parent = typeof owner === 'string' ? sessionFor(owner) : owner;
      if (!parent || parent.scope.view !== 'project-workshop.html') throw new Error('当前会话不是工坊总览');
      const id = randomBytes(32).toString('hex');
      const capability = randomBytes(32).toString('hex');
      const child = { uri, snapshot, scope, revision: 0, handoffs: [], delivered: new Set(), capability, handoffOwner: parent };
      sessions.set(id, child);
      capabilities.set(capability, child);
      return this.open(id);
    },

    /** 仅供主进程核对会话绑定，浏览器拿不到会话对象。 */
    getSession(editorId) { return sessionFor(editorId); },

    /** 首次打开前允许调用方校验并保存选中的审阅，失败时提供可复制地址。 */
    async open(editorId, prepare) {
      const session = sessionFor(editorId);
      if (prepare !== undefined) {
        if (typeof prepare !== 'function') throw new TypeError('编辑器准备函数无效');
        prepare(session);
      }
      const url = await editorUrl(session);
      try {
        await launchBrowser(url);
        return { url, opened: true };
      } catch {
        return { url, opened: false };
      }
    },

    /** 已核对工作区的送审复用交接函数，浏览器只持有卡片访问凭证。 */
    async openInOrca(editorId, sessionId, deliver) {
      const session = sessionFor(editorId);
      const target = sessionId.toLowerCase().replace(/^orca_session_id:/, '');
      if (session.orca && session.orca.target !== target) throw new Error('此卡片已绑定到另一个 Orca 对话，请从当前对话重新打开审阅');
      if (!session.orca) {
        if (typeof deliver !== 'function') throw new Error('Orca 会话尚未绑定');
        session.orca = { target, deliver, handoffs: new Map() };
      }
      const { title, scopeName, project } = session.snapshot;
      return { url: await editorUrl(session), title: title || scopeName || project?.name || '工坊审阅',
        ...(session.projectPath && { uri: session.uri, projectPath: session.projectPath, workspaceIds: session.orca.deliver.workspaceIds }) };
    },

    /** 获取待交接消息，确认后出队并返回当前内容修订号。 */
    handoff(editorId, ackId, knownRevision = 0) {
      const session = sessionFor(editorId);
      acknowledge(session, ackId);
      const entry = session.handoffs[0];
      return { handoff: entry ? { id: entry.id, text: entry.text,
        ...(entry.content && { content: entry.content }), ...(entry.workshopContinuation && { workshopContinuation: entry.workshopContinuation }),
        ...(entry.feedbackOnly && { feedbackOnly: true }) } : null, revision: session.revision,
        ...(session.revision > 0 && session.revision !== knownRevision ? { snapshot: session.snapshot } : {}) };
    },

    /** Codex 卡片引用自己已绑定的快照，登记旧式专项续作。 */
    prepareHandoff(editorId, message) {
      if (!prepareHandoff) throw new Error('工坊续作不可用');
      return prepareHandoff(sessionFor(editorId), message);
    },

    /** 结束 MCP 进程或测试时关闭监听并解除等待。 */
    async close() {
      if (starting) await starting;
      for (const session of sessions.values()) {
        for (const entry of session.handoffs) for (const resolve of entry.waiters) resolve(false);
      }
      sessions.clear();
      capabilities.clear();
      if (server) {
        const closing = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        server.closeAllConnections();
        await closing;
      }
      server = undefined;
      origin = undefined;
    },
  };
}
