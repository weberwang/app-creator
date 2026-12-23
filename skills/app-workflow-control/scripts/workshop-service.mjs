#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { receive, send } from './runtime/workshop-rpc.mjs';

/** 外层只管理这一条 stdio 连接下的固定工坊服务，不接受脚本、路径、进程号或其他插件标识。 */
const restartTool = {
  name: 'restart_workshop_service', title: '重启工坊',
  description: '由工坊原卡主动检查当前服务，仅在服务失效时重启。恢复后须重新读取原卡状态。',
  _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};
const offline = '工坊服务连接已中断。请点击「重启工坊」，恢复后核对原审阅状态，不要重复提交。';
let active, handshake, recovery;
let closing = false;
// 业务线程离线时宿主仍可发现恢复工具。仅保留静态目录，绝不缓存项目响应。
const catalogs = new Map();

/** 工具错误保留为卡片可读内容，其他协议请求使用 JSON-RPC 错误。 */
function fail(id, method, message) {
  if (method === 'tools/call') {
    send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: message }] } });
  } else send({ jsonrpc: '2.0', id, error: { code: -32000, message } });
}

/** 每代独立保存未完成请求。崩溃时只结算失败，严禁向新线程转发任何旧业务动作。 */
function retire(service) {
  if (active === service) active = undefined;
  service.control?.finish(false);
  for (const [id, request] of service.pending) {
    if (!request.cancelled) fail(id, request.method, offline);
  }
  service.pending.clear();
  for (const requestId of service.forms) {
    send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId, reason: offline } });
  }
  service.forms.clear();
}

/** 只启动随插件打包的服务线程。线程退出不关闭宿主连接，也不另开网络端口。 */
function start() {
  const worker = new Worker(new URL('./module-entity-review-mcp.mjs', import.meta.url), {
    workerData: 'workshop-service', argv: ['--compact-tools'],
  });
  const service = { worker, pending: new Map(), forms: new Set() };
  active = service;
  // 未捕获异常随后会触发 exit。只在 exit 统一结算，避免把线程错误传播给外层进程。
  worker.on('error', () => {});
  worker.once('exit', () => retire(service));
  worker.on('message', message => {
    if (active !== service) return;
    if (message.method) {
      if (message.id !== undefined) service.forms.add(message.id);
      if (message.method === 'notifications/cancelled') service.forms.delete(message.params?.requestId);
    } else {
      if (service.control && message.id === service.control.id) {
        service.control.finish(!message.error && Boolean(message.result));
        return;
      }
      const request = service.pending.get(message.id);
      if (!request) return;
      service.pending.delete(message.id);
      if (request.cancelled || message.cancelled) return;
      if (request.method === 'initialize' && message.result) handshake = request.params;
      if (request.method === 'tools/list' && message.result) message.result.tools.push(restartTool);
      if (message.result && ['tools/list', 'resources/list', 'resources/templates/list'].includes(request.method)) {
        catalogs.set(request.method, message.result);
      }
    }
    send(message);
  });
  return service;
}

/** 健康检查和重新握手使用内部编号，不能被当成业务回执返回给卡片。 */
function check(service, method, timeout) {
  return new Promise(resolve => {
    const id = randomUUID();
    const timer = setTimeout(() => finish(false), timeout);
    /** 超时、退出和应答共用一次结算，迟到响应交由编号过滤。 */
    function finish(ok) {
      clearTimeout(timer);
      service.control = undefined;
      resolve(ok);
    }
    service.control = { id, finish };
    service.worker.postMessage({ jsonrpc: '2.0', id, method, params: method === 'initialize' ? handshake : {} });
  });
}

/** 健康线程继续使用原会话；卡死时也不能强停仍可能写文件或等待用户表单的业务。 */
async function recover() {
  const previous = active;
  if (previous) {
    if (await check(previous, 'ping', 2500)) return false;
    if (previous.forms.size || [...previous.pending.values()].some(request => request.busy)) {
      throw new Error('工坊仍有操作未完成，请稍后检查连接并核对结果。');
    }
    await previous.worker.terminate();
  }
  if (closing) throw new Error('工坊窗口已关闭。');
  const next = start();
  if (!await check(next, 'initialize', 15000) || active !== next) {
    await next.worker.terminate();
    throw new Error('工坊服务未能启动，请重试或在 Codex 插件设置中关闭再启用工坊。');
  }
  next.worker.postMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return true;
}

/** 同时到达的重启点击共用同一个操作；返回就绪后仍由卡片读回自身的项目与审阅。 */
async function restart(id, args = {}) {
  if (!handshake || !args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) {
    return fail(id, 'tools/call', '仅允许已初始化的工坊发起无参数重启。');
  }
  try {
    recovery ??= recover().finally(() => { recovery = undefined; });
    const restarted = await recovery;
    const text = restarted ? '工坊服务已重启，请核对原卡连接。' : '工坊服务可用，请核对原卡连接。';
    send({ jsonrpc: '2.0', id, result: { structuredContent: { ready: true, restarted }, content: [{ type: 'text', text }] } });
  } catch (error) {
    fail(id, 'tools/call', error.message);
  }
}

/** 守护入口只拦截恢复请求；业务调用的标识、宿主元数据和双向表单协议原样保留。 */
function route(message) {
  if (message?.jsonrpc !== '2.0') return;
  const { id, method, params } = message;
  if (method === 'tools/call' && params?.name === restartTool.name) {
    if (id !== undefined) void restart(id, params.arguments);
    return;
  }
  if (id !== undefined && method) {
    // 宿主心跳只说明外层可达。业务线程的健康检查另走内部 ping。
    if (handshake && (method === 'ping' || catalogs.has(method))) {
      return send({ jsonrpc: '2.0', id, result: catalogs.get(method) ?? {} });
    }
    if (recovery || !active) return fail(id, method, offline);
    if (active.pending.has(id) || active.control?.id === id) return fail(id, method, '请求标识正在使用');
    const busy = method === 'tools/call' && params?.name !== 'read_workshop_refresh';
    // 只保存重建所需的握手参数，不保留提交内容、表单或附件。
    active.pending.set(id, { method, busy, ...(method === 'initialize' && { params: params ?? {} }) });
  } else if (!active) return;
  else if (!method && !active.forms.delete(id)) return;
  else if (method === 'notifications/cancelled' && active.pending.get(params?.requestId)?.method === 'tools/call') {
    // 取消可能先于业务写入结束，仍按未完成处理直到线程确认。
    active.pending.get(params.requestId).cancelled = true;
  }
  active.worker.postMessage(message);
}

start();
receive(route, () => {
  closing = true;
  // EOF 后不再启动新线程，已经收下的批量请求仍可发完回执。
  active?.worker.postMessage(null);
});
