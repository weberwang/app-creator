import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
const scripts = await Promise.all(['workshop-card-actions.js', 'workshop-review-shell.js', 'workshop-inline-review.js', 'workshop-progress-actions.js']
  .map((file) => readFile(new URL(file, assets), 'utf8')));
const workshop = await readFile(new URL('app-workshop.html', assets), 'utf8');
const deletion = await readFile(new URL('workshop-item-deletion.html', assets), 'utf8');
const overview = await readFile(new URL('workshop-stage-overview.html', assets), 'utf8');

/** 只驱动正式视图的工具调用和事件，不使用真实计时器或启动面板服务。 */
export function mount(initial = {}, host = {}, tools = {}, restartCommand = "& 'C:/Program Files/node.exe' 'D:/工坊/restart-workshop.mjs'") {
  const timers = new Map();
  const nodes = new Map();
  const reads = [], refreshes = [], receipts = [], opens = [];
  /** 为表单、阶段和内嵌卡提供最小的可交互节点。 */
  function element() {
    const handlers = new Map();
    return {
      isConnected: true, children: [], style: {}, classList: { add() {}, remove() {} },
      addEventListener(type, handler) { handlers.set(type, handler); },
      removeEventListener(type) { handlers.delete(type); },
      emit(type, event) { return handlers.get(type)?.(event); },
      contentWindow: { postMessage() {} },
      /** 操作区只在存在可点击入口时挂载。 */
      get childElementCount() { return this.children.length; },
      setAttribute() {}, querySelector() { return null; },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      before(node) { this.previous = node; },
      /** 原操作、修复按钮和说明区按实际插入顺序相邻。 */
      after(...items) {
        let anchor = this;
        for (const node of items) {
          node.isConnected = true;
          anchor.next = node;
          anchor = node;
        }
      },
      remove() { this.isConnected = false; },
    };
  }
  /** 所有脚本共享同一组工坊控件。 */
  const get = (id) => nodes.get(id) ?? nodes.set(id, element()).get(id);
  const document = { ...element(), getElementById: get, createElement: element };
  // 模拟宿主加载卡片时静态注入的命令，与项目快照及聊天通道无关。
  get('workshop-restart-command').textContent = restartCommand;
  const window = { ...element(), crypto: webcrypto, workshopCardClient: { setDisconnected() {}, open(value) { receipts.push(value.continuationReceipt); } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; }, clearTimeout(fn) { timers.delete(fn); }, setInterval, clearInterval };
  const context = createContext({ window, document, setTimeout, clearTimeout, setInterval, clearInterval, mountPlatformRelease() {} });
  for (const script of scripts) runInContext(script, context);
  for (const asset of [deletion, overview, workshop]) {
    for (const [, script] of asset.matchAll(/<script>([\s\S]*?)<\/script>/gu)) runInContext(script, context);
  }
  const snapshot = { editorSession: 'editor', refreshRevision: 0, workItems: [], stages: [{ id: 'release', label: '发布' }], ...initial };
  const stageReads = [];
  const latest = { ...snapshot };
  /** 除用例明确指定的工具外，仅允许刷新和恢复原卡。 */
  async function callTool(name, args) {
    if (Object.hasOwn(tools, name)) return tools[name](args);
    if (name === 'open_workshop_inline_review') {
      opens.push(args);
      return { html: '<html></html>', snapshot: { token: 'renewed', editorSession: 'renewed', reconnectKey: 'same' } };
    }
    if (name === 'read_workshop_refresh') return new Promise((resolve, reject) => reads.push({ ...args, resolve, reject }));
    if (name === 'read_app_workshop') {
      refreshes.push(args.workItemPath);
      if (bridge.failure) throw bridge.failure;
      // 模拟工具每次传回独立快照，后续磁盘变化不能提前改写页面已读的版本。
      return structuredClone(latest);
    }
    assert.equal(name, 'read_app_workshop_stage');
    stageReads.push(args.visualStage || args.stageId);
    if (args.stageId !== 'release') return { stageId: args.stageId, reviews: [], outputs: [] };
    return { stageId: 'release', platformRelease: { platforms: [{ id: 'app', requests: [{ id: 'done', status: 'completed' },
      { id: 'retry', action: 'run-packaging', status: 'failed' }, { id: 'sdk', action: 'check-sdk', status: 'failed' }] }] } };
  }
  let view;
  const create = window.mountWorkshopInlineReview;
  window.mountWorkshopInlineReview = (args) => (view = create(args));
  /** 驱动真实内嵌卡消息入口，工具答复由当前测试控制。 */
  const bridge = { request() { throw new Error('未预期的子卡请求'); } };
  function send(method, params) {
    const frame = get('workshop-preview').next.children.at(-1);
    return window.emit('message', { source: frame.contentWindow, data: { jsonrpc: '2.0', id: 1, method, params } });
  }
  const updates = context.mountProjectWorkshop({ callTool, rawRequest: (...args) => bridge.request(...args), projectPath: 'D:/project', snapshot, ...host });
  /** 让已返回的读取及后续渲染全部完成。 */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { window, document, get, view, updates, reads, refreshes, receipts, opens, timers, settle, stageReads, latest, bridge, send };
}
