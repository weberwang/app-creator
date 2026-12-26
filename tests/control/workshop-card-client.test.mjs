import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 构造可选择附件的最小宿主，直接执行正式共享客户端。 */
async function client(extra = [], { cardStatus = false, setTimeout } = {}) {
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-card-client.js', import.meta.url), 'utf8');
  const listeners = new Map();
  let selectedTabs = [];
  let observer;
  const root = {
    children: [], append(...nodes) { this.children.push(...nodes); },
    querySelectorAll(selector) { return this.children.filter((node) => node.matches(selector)); },
  };
  /** 构造供附件控件使用的简单 DOM 节点。 */
  function element(tagName) {
    const handlers = new Map();
    return {
      tagName: tagName.toUpperCase(), children: [], parentNode: root, disabled: false, readOnly: false, hidden: false,
      setAttribute(name, value) { this[name] = value; },
      getAttribute(name) { return this[name] ?? null; },
      closest() { return null; },
      matches(selector) {
        return selector.split(', ').some((part) => {
          const tag = this.tagName.toLowerCase();
          return part === tag || (part === `${tag}[data-workshop-attachments]` && 'data-workshop-attachments' in this)
            || (part === 'input[type="text"][data-workshop-attachments]' && tag === 'input' && this.type === 'text' && 'data-workshop-attachments' in this);
        });
      },
      after(node) {
        const siblings = this.parentNode.children;
        siblings.splice(siblings.indexOf(this) + 1, 0, node);
        if (this.id === 'feedback') this.parentNode.controls = node;
      },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      addEventListener(name, handler) { handlers.set(name, handler); },
      dispatch(name, event) { handlers.get(name)?.(event); },
    };
  }
  const field = element('textarea');
  field.id = 'feedback';
  field.setAttribute('data-workshop-attachments', '');
  root.append(field, ...extra.map(({ tag, ...properties }) => Object.assign(element(tag), properties)));
  const statusSlot = cardStatus ? element('div') : null;
  statusSlot?.setAttribute('data-workshop-status', 'card');
  const messages = [];
  const document = { body: root, createElement: element, querySelector() { return statusSlot; }, querySelectorAll() { return selectedTabs; },
    /** 模拟多条捕获监听，点击既要识别来源，又要执行只读保护。 */
    addEventListener(name, handler) {
      const previous = listeners.get(name);
      listeners.set(name, event => { previous?.(event); return handler(event); });
    } };
  const window = {
    setTimeout,
    parent: { postMessage(message) { messages.push(message); } },
    MutationObserver: class { constructor(callback) { observer = callback; } observe() {} },
    btoa(value) { return Buffer.from(value, 'binary').toString('base64'); },
    addEventListener(name, handler) {
      // 消息按注册顺序交给历史恢复、重连处理和迟到回执，模拟真实的多监听窗口。
      const previous = listeners.get(name);
      listeners.set(name, (event) => { previous?.(event); return handler(event); });
    },
    dispatchEvent(event) { listeners.get(event.type)?.(event); },
  };
  const context = createContext({ document, window, MutationObserver: window.MutationObserver, Uint8Array, Map, WeakSet, WeakMap, Set });
  runInContext(source, context);
  return { api: window.workshopCardClient, root, field, observer, statusSlot, messages, listeners, window, document, selectTab(id, label) {
    selectedTabs = [{ id, textContent: label, closest() { return null; } }];
  } };
}

test('子卡只在原失败按钮后插入修复入口，点击只传请求编号，重试后移除', async () => {
  const { api, root, listeners, window, messages, document } = await client([], { setTimeout: fn => setTimeout(fn, 0) });
  await api.request(async () => ({ hostCapabilities: { workshopDelivery: true } }), 'ui/initialize', {});
  const save = document.createElement('button'), other = document.createElement('button');
  root.append(save, other);
  /** 模拟点击按钮内的图标，随后另一个操作先收到成功回执。 */
  function start(button, id) {
    listeners.get('click')({ target: { closest: () => button } });
    api.trackAction(id, 'tools/call', { name: 'save_workshop_review_tab' });
  }
  const fail = { jsonrpc: '2.0', id: 1, workshopRepair: true, result: { isError: true } };
  start(save, 1);
  start(other, 2);
  listeners.get('message')({ source: {}, data: fail });
  listeners.get('message')({ source: window.parent, data: { jsonrpc: '2.0', id: 2, result: {} } });
  assert.equal(root.children.at(-2), save);
  listeners.get('message')({ source: window.parent, data: fail });
  await new Promise(resolve => setTimeout(resolve, 0));
  const entry = root.children.at(-2);
  assert.equal(root.children.at(-3), save);
  assert.equal(root.children.at(-1), other);
  assert.equal(entry.textContent, '请求 AI 修复');
  entry.dispatch('click', { stopPropagation() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [
    { jsonrpc: '2.0', method: 'ui/notifications/workshop-repair', params: { id: 1 } },
  ]);
  entry.remove = () => root.children.splice(root.children.indexOf(entry), 1);
  start(save, 3);
  listeners.get('message')({ source: window.parent, data: { jsonrpc: '2.0', id: 3, result: {} } });
  assert.equal(root.children.at(-2), save);
  entry.dispatch('click', { stopPropagation() {} });
  assert.equal(messages.length, 1);
});

/** 模拟浏览器粘贴，并检查客户端是否接管默认输入。 */
function paste(field, clipboardData) {
  let prevented = false;
  field.dispatch('paste', { clipboardData, preventDefault() { prevented = true; } });
  return prevented;
}

test('内嵌卡首次编辑通知外层保护草稿，连续操作不会携带输入内容或重复通知', async () => {
  const { api, messages, listeners } = await client();
  listeners.get('input')();
  assert.equal(messages.length, 0);
  await api.request(async () => ({ hostCapabilities: { workshopDelivery: true } }), 'ui/initialize', {});
  for (const name of ['pointerdown', 'click', 'keydown', 'paste', 'drop']) listeners.get(name)?.({ text: '用户输入' });
  assert.equal(messages.length, 0);
  listeners.get('input')();
  listeners.get('change')();
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{ jsonrpc: '2.0', method: 'ui/notifications/workshop-editing' }]);
});

test('有效附件独立触发编辑保护，取消选择和超限文件不登记，通知中没有文件信息', async () => {
  for (const method of ['paste', 'chooser']) {
    const { api, root, field, messages, listeners } = await client();
    await api.request(async () => ({ hostCapabilities: { workshopDelivery: true } }), 'ui/initialize', {});
    const chooser = root.controls.children[1];
    listeners.get('change')({ target: chooser });
    chooser.dispatch('change');
    paste(field, { files: [{ name: '超限.png', size: 11 * 1024 * 1024 }] });
    assert.equal(messages.length, 0);
    const files = [{ name: '未提交.png', size: 1 }];
    if (method === 'paste') paste(field, { files });
    else {
      chooser.files = files;
      chooser.dispatch('change');
    }
    assert.equal(api.hasAttachments(), true);
    assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{ jsonrpc: '2.0', method: 'ui/notifications/workshop-editing' }]);
  }
});

test('附件只紧跟标记为修改意见的文本框，普通参数控件没有入口', async () => {
  const { root } = await client([
    { tag: 'input', type: 'number', 'data-workshop-attachments': '' },
    { tag: 'input', type: 'checkbox' }, { tag: 'input', type: 'radio' },
    { tag: 'input', type: 'text' }, { tag: 'select' }, { tag: 'textarea', id: 'reset-reason' },
  ]);
  assert.equal(root.children[1], root.controls);
  assert.equal(root.children.filter((node) => node.className === 'workshop-card-attachment').length, 1);
});

test('粘贴剪贴板中的截图和文件只加入草稿，随明确提交发送一次', async () => {
  const { api, root, field } = await client();
  const screenshot = { name: '截图.png', type: 'image/png', size: 1, async arrayBuffer() { return Uint8Array.of(1).buffer; } };
  const document = { name: '检查记录.pdf', type: 'application/pdf', size: 1, async arrayBuffer() { return Uint8Array.of(2).buffer; } };
  assert.equal(paste(field, { files: [screenshot, document], items: [{ kind: 'file', getAsFile: () => screenshot }] }), true);
  assert.equal(api.hasAttachments(), true);
  const list = root.controls.children[2];
  assert.deepEqual(list.children.map((item) => item.children[0].textContent), ['截图.png', '检查记录.pdf']);

  const messages = [];
  await api.request(async (method, params) => { messages.push({ method, params }); return {}; }, 'ui/message', {
    role: 'user', content: [{ type: 'text', text: '请参考附件。' }],
  });
  assert.equal(messages.length, 1);
  const { content } = messages[0].params;
  assert.deepEqual(Array.from(content, ({ type }) => type), ['text', 'text', 'image', 'text', 'resource']);
  assert.equal(content[2].data, 'AQ==');
  assert.equal(content[4].resource.name, '检查记录.pdf');
  assert.equal(content[4].resource.blob, 'Ag==');
  assert.equal(api.hasAttachments(), false);
});

test('纯文字、普通文本框和当前不可编辑的输入框保持原生粘贴', async () => {
  const { api, root, field } = await client([{ tag: 'textarea', id: 'ordinary' }]);
  const fileData = { files: [{ name: '截图.png', size: 1 }] };
  assert.equal(paste(field, { files: [], items: [{ kind: 'string', type: 'text/plain' }] }), false);
  assert.equal(paste(field, { files: [], items: [{ kind: 'file', getAsFile: () => null }] }), false);
  assert.equal(paste(root.children.find(({ id }) => id === 'ordinary'), fileData), false);
  for (const state of ['disabled', 'readOnly', 'hidden']) {
    field[state] = true;
    assert.equal(paste(field, fileData), false);
    field[state] = false;
  }
  assert.equal(api.hasAttachments(), false);
});

test('粘贴与文件选择共享大小及件数限制，拒绝后保留原附件', async () => {
  const { root, field } = await client();
  const [, chooser, list, status] = root.controls.children;
  chooser.files = [{ name: '原附件.txt', size: 1 }];
  chooser.dispatch('change');
  assert.equal(paste(field, { files: [{ name: '大图.png', size: 10 * 1024 * 1024 }] }), true);
  assert.match(status.textContent, /10 MiB/);
  const files = Array.from({ length: 20 }, (_, index) => ({ name: `${index}.txt`, size: 1 }));
  assert.equal(paste(field, { files }), true);
  assert.match(status.textContent, /20 个/);
  assert.deepEqual(list.children.map((item) => item.children[0].textContent), ['原附件.txt']);
});

test('禁用文本框隐藏添加按钮并保留已选文件，恢复编辑后显示按钮', async () => {
  const { root, field, observer } = await client();
  const [add, chooser, list] = root.controls.children;
  chooser.files = [{ name: '修订说明.txt', size: 1 }];
  chooser.dispatch('change');
  field.disabled = true;
  observer([{ type: 'attributes', target: field, attributeName: 'disabled' }]);
  assert.equal(add.hidden, true);
  assert.equal(root.controls.hidden, false);
  assert.equal(list.children[0].children[0].textContent, '修订说明.txt');
  field.disabled = false;
  observer([{ type: 'attributes', target: field, attributeName: 'disabled' }]);
  assert.equal(add.hidden, false);
});

/** 提供工作项实际登记后的续作对象。 */
function continuation() {
  return { projectPath: 'D:/project', workItemPath: 'work/item.json', requestId: 'request-1',
    message: '请推进到下一审阅节点。', status: 'registered' };
}

test('开卡并发确认去重，失败后只在再次打开时确认，成功后不再发送', async () => {
  const retries = [];
  const { api } = await client([], { setTimeout(callback, ms) { retries.push({ callback, ms }); } });
  const receipt = { ...continuation(), receiptId: 'receipt-1' };
  const snapshot = { continuationReceipt: receipt };
  const calls = [];
  /** 首次模拟宿主拒绝，重试时确认原回执。 */
  async function raw(method, params) {
    calls.push({ method, name: params.name, receipt: params.arguments });
    if (calls.length === 1) throw new Error('暂时无法确认');
    return { structuredContent: { status: 'opened' } };
  }
  await Promise.all([api.open(snapshot, raw), api.open(snapshot, raw)]);
  assert.equal(calls.length, 1);
  assert.equal(retries.length, 0);
  await api.open(snapshot, raw);
  await api.open(snapshot, raw);
  assert.deepEqual(calls, Array(2).fill({ method: 'tools/call', name: 'ack_workshop_continuation_opened', receipt }));
  assert.equal(retries.length, 0);
});

test('交接待办只在返回前台时读取一次，断线后须由原父窗口确认恢复，终态不再读取', async () => {
  const { api, listeners, document, window, root } = await client();
  const pending = { ...continuation(), status: 'waiting' };
  const calls = [];
  /** 第一轮保持待办，第二轮断开传输，重连后查到终态。 */
  async function raw(method, params) {
    calls.push(params.name || method);
    if (calls.length === 2) throw new Error('MCP error -32000: Transport closed');
    return { structuredContent: { ...pending, status: calls.length === 1 ? 'running' : 'completed' } };
  }
  /** 先恢复可见性，再收到焦点，两个事件即使分开发送也只查询一次。 */
  async function activate() {
    document.hidden = true;
    listeners.get('visibilitychange')({ type: 'visibilitychange' });
    document.hidden = false;
    listeners.get('visibilitychange')({ type: 'visibilitychange' });
    await new Promise((resolve) => setImmediate(resolve));
    listeners.get('focus')({ type: 'focus' });
  }
  api.open({ workshopContinuation: pending }, raw);
  assert.deepEqual(calls, []);
  await activate();
  assert.equal(calls.length, 1);
  await activate();
  const data = { jsonrpc: '2.0', method: 'ui/notifications/workshop-reconnected' };
  listeners.get('message')({ source: {}, data });
  await activate();
  assert.equal(calls.length, 2);
  listeners.get('message')({ source: window.parent, data });
  assert.equal(calls.length, 2);
  await activate();
  await activate();
  assert.deepEqual(calls, Array(3).fill('read_workshop_continuation'));
  assert.match(root.children.at(-2).textContent, /本轮工作已完成/);
});

test('提交报错可能发生在落盘后，再次确认须先回读原决定', async () => {
  const { api } = await client();
  const snapshot = { token: 'token', reviewVersion: 'round', reconnectKey: 'key', ...continuation() };
  const submission = { name: 'submit_stage1_concept_review', arguments: { token: snapshot.token } };
  const calls = [];
  /** 模拟首次提交在归档后报错，回读只提供同轮原始结果。 */
  async function raw(method, params) {
    calls.push(params.name);
    if (calls.length === 1) return { isError: true };
    return { structuredContent: { ...snapshot, decisionSource: 'panel', decisionRef: { path: 'result', sha256: 'a'.repeat(64) },
      workshopContinuation: continuation() } };
  }
  assert.equal((await api.submitProjectReview(raw, snapshot, submission)).isError, true);
  assert.ok((await api.submitProjectReview(raw, snapshot, submission)).structuredContent.decisionRef);
  assert.deepEqual(calls, [submission.name, 'read_project_review_submission']);
});

test('宿主超时不重发消息，结算回执丢失只重试同一凭据', async () => {
  const { api } = await client();
  for (const timedOut of [true, false]) {
    const receipts = [];
    let messages = 0;
    const result = await api.deliver(async (method, params) => {
      if (method === 'ui/message') {
        messages += 1;
        if (timedOut) throw new Error('宿主超时');
        return {};
      }
      if (params.name === 'begin_workshop_continuation_delivery') {
        return { structuredContent: { canSend: true, deliveryId: 'same-ticket' } };
      }
      assert.equal(params.name, timedOut || !receipts.length ? 'finish_workshop_continuation_delivery' : 'reconcile_workshop_continuation_delivery');
      receipts.push(params.arguments);
      if (receipts.length === 1) throw new Error('结算回执丢失');
      return { structuredContent: { status: timedOut ? 'delivery-unknown' : 'waiting' } };
    }, { target: { requestId: 'one' }, message: { content: [] } });
    assert.equal(messages, 1);
    assert.equal(receipts.length, 2);
    assert.deepEqual(receipts[0], receipts[1]);
    assert.equal(receipts[0].deliveryId, 'same-ticket');
    assert.equal(receipts[0].result, timedOut ? 'unknown' : 'sent');
    assert.equal(result.error, timedOut ? '宿主超时' : undefined);
  }
});

test('宿主传输关闭后交接保留未知状态，不重试结算或再次发送', async () => {
  for (const failedAt of ['ui/message', 'finish_workshop_continuation_delivery']) {
    const { api } = await client();
    const calls = [];
    /** 分别模拟发送与保存回执时连接关闭，未知结果不能当成明确拒绝。 */
    async function raw(method, params) {
      const operation = params.name || method;
      calls.push(operation);
      if (operation === failedAt) throw new Error('Transport closed');
      return { structuredContent: { canSend: true, deliveryId: 'ticket' } };
    }
    const response = await api.deliver(raw, { target: { requestId: 'one' }, message: { content: [] } });
    assert.equal(response.state.status, 'delivery-unknown');
    assert.deepEqual(calls, ['begin_workshop_continuation_delivery', 'ui/message',
      ...(failedAt === 'ui/message' ? [] : [failedAt])]);
  }
});

test('宿主答复迟到时使用原发送凭据恢复未知状态，只有明确拒绝才允许重试', async () => {
  for (const isError of [true, false]) {
    let delay;
    const { api } = await client([], { setTimeout(callback) { delay = callback; } });
    const receipts = [];
    let messages = 0;
    /** 模拟原消息仍在等待，宿主在登记未知之后才返回确定结果。 */
    async function raw(method, params) {
      if (method === 'ui/message') {
        messages += 1;
        delay();
        return { isError };
      }
      if (params.name === 'begin_workshop_continuation_delivery') {
        return { structuredContent: { canSend: true, deliveryId: 'provided-by-host' } };
      }
      receipts.push([params.name, params.arguments.deliveryId, params.arguments.result]);
      return { structuredContent: { status: isError ? 'registered' : 'waiting' } };
    }
    const response = await api.deliver(raw, { target: { requestId: 'one' }, message: { content: [] } });
    assert.equal(messages, 1);
    assert.deepEqual(receipts, [
      ['finish_workshop_continuation_delivery', 'provided-by-host', 'unknown'],
      ['reconcile_workshop_continuation_delivery', 'provided-by-host', isError ? 'failed' : 'sent'],
    ]);
    assert.equal(response.state.status, isError ? 'registered' : 'waiting');
    assert.equal(response.state.deliveryId, undefined);
  }
});

/** 各卡的实际提交、回读和外层转发入口。数值卡只使用独立的工具请求函数。 */
const cardTools = {
  'entity-review-panel': ['submit_v1_entity_panel', 'call_workshop_inline_review'],
  'stage1-concept-review': ['submit_stage1_concept_review', 'read_project_review_submission'],
  'stage4-style-review': ['submit_stage4_style_review', 'read_project_review_submission'],
  'stage5-review': ['submit_stage5_review', 'read_stage5_submission'],
  'v2-sketch-review': ['submit_production_sketch_review'],
  'v3-review': ['submit_stage5_review'],
  'v4-frame-animation': ['submit_stage5_review'],
  'game-balance': ['preview_game_balance'],
};

/** 在可控时钟中执行真实 RPC，独立卡没有共享客户端，内嵌卡还需模拟消息交接。 */
async function cardRpc(file, shared) {
  const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
  const source = shared ? await readFile(new URL('workshop-card-client.js', assets), 'utf8') : '';
  const balance = file === 'game-balance';
  const script = await readFile(new URL(file + (balance ? '.js' : '.html'), assets), 'utf8');
  const start = script.indexOf(balance ? 'function request(' : 'function rawRequest(');
  const request = script.slice(start).match(/^function [\s\S]*?\n\s+\}\);\r?\n\s*\}/u)?.[0];
  assert.ok(request, file);
  const events = new Map();
  const clock = new Map();
  const pending = new Map();
  const messages = [];
  /** 相对当前请求的起点依次触发到期回调，不让新登记的延时核实提前执行。 */
  function advanceTo(ms) {
    for (const delay of [...clock.keys()].sort((a, b) => a - b)) {
      if (delay <= ms) clock.get(delay)?.();
    }
  }
  /** 同时记录外层转发与子卡直接发送的请求。 */
  function send(message) { messages.push(message); }
  const window = {
    parent: { postMessage: send },
    addEventListener(name, callback) { events.set(name, callback); },
    /** 模拟浏览器一次性计时器，已触发的请求不会污染下一次回读。 */
    setTimeout(callback, ms) { clock.set(ms, () => { clock.delete(ms); callback(); }); return ms; },
    clearTimeout(id) { clock.delete(id); },
  };
  // 此处单独提取 RPC 函数，显式提供父卡尚未挂载时的事件入口。
  const context = createContext({ window, document: {}, send, sequence: 0, nextId: 0, pending, pendingCalls: pending, projectEvents: undefined });
  runInContext(source + '\n' + request, context);
  return { window, clock, advanceTo, pending, messages, events, rawRequest: context.rawRequest ?? context.request };
}

test('独立卡、内嵌卡和外层工具调用在 30 秒仍等待，60 秒超时并移除原请求', async () => {
  for (const [file, tools] of Object.entries(cardTools)) {
    for (const shared of [false, true]) {
      const { rawRequest, advanceTo, clock, pending, messages } = await cardRpc(file, shared);
      for (const name of tools) {
        const response = rawRequest('tools/call', { name });
        const { id } = messages.at(-1);
        advanceTo(30000);
        assert.ok(pending.has(id), name);
        assert.deepEqual([...clock.keys()], [60000], name);
        advanceTo(60000);
        await assert.rejects(response, /超时/u);
        assert.equal(pending.has(id), false, name);
      }
    }
  }
});

test('刷新请求使用普通工具的 60 秒超时，清理原请求时不发取消也不重试', async () => {
  const { rawRequest, advanceTo, clock, pending, messages } = await cardRpc('entity-review-panel', true);
  const refresh = rawRequest('tools/call', { name: 'read_workshop_refresh' });
  const { id } = messages[0];
  assert.deepEqual([...clock.keys()], [60000]);
  advanceTo(45000);
  assert.ok(pending.has(id));
  advanceTo(60000);
  await assert.rejects(refresh, /超时/u);
  assert.equal(messages.length, 1);
  assert.equal(clock.size, 0);
  assert.equal(pending.size, 0);
});

/** 消息交接使用独立的短回执和 30 秒宿主等待，工具调用延长时不应改变这些时限。 */
async function timedOutCard(file) {
  const { window, clock, pending, messages, events, rawRequest } = await cardRpc(file, true);
  const receipts = [];
  /** 除宿主消息外只模拟账本读写，避免接触真实聊天。 */
  async function host(method, params, onTimeout) {
    if (method === 'ui/message') {
      const response = rawRequest(method, params, onTimeout);
      clock.get(10000)();
      clock.get(30000)();
      return response;
    }
    if (params.name === 'begin_workshop_continuation_delivery') return { structuredContent: { canSend: true, deliveryId: 'ticket' } };
    if (params.name === 'reconcile_workshop_continuation_delivery') receipts.push(params.arguments);
    else assert.equal(params.arguments.result, 'unknown');
    return { structuredContent: { status: 'delivery-unknown' } };
  }
  const result = await window.workshopCardClient.deliver(host, { target: { requestId: 'one' }, message: { content: [] } });
  assert.equal(result.state.status, 'delivery-unknown');
  assert.equal(pending.size, 0);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].params.deliveryId, undefined);
  /** 正式事件必须来自原父窗口，并带同一个请求编号。 */
  function reply(value, source = window.parent) {
    return events.get('message')({ source, data: { jsonrpc: '2.0', id: messages[0].id, ...value } });
  }
  return { reply, receipts, clock, events, messages };
}

test('各卡真实 RPC 超时后仅接收原父窗口匹配的迟到结果，重复和伪造回执无效', async () => {
  for (const file of Object.keys(cardTools).filter((item) => item !== 'game-balance')) {
    const { reply, receipts, clock, messages } = await timedOutCard(file);
    await reply({ result: { isError: true } }, {});
    await reply({ id: 98, result: { isError: true } });
    await reply({ error: { message: '超时' } });
    await reply({ result: { isError: 'false' } });
    assert.equal(receipts.length, 0);
    const isError = file === 'stage5-review';
    await reply({ result: { isError } });
    await reply({ result: { isError: !isError } });
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].deliveryId, 'ticket');
    assert.equal(receipts[0].result, isError ? 'failed' : 'sent');
    assert.equal(clock.has(300000), false);
    assert.equal(messages.length, 1);
  }
});

test('关闭原窗口和保留期限届满后释放待核实凭据', async () => {
  for (const unload of [true, false]) {
    const { reply, receipts, clock, events } = await timedOutCard('entity-review-panel');
    if (unload) events.get('pagehide')();
    else clock.get(300000)();
    await reply({ result: { isError: true } });
    assert.equal(receipts.length, 0);
    assert.equal(clock.has(300000), false);
  }
});

test('审阅反馈正文保持原文，已登记的续作消息优先于回退文案', async () => {
  const { api } = await client();
  const state = { title: '首关球员可换装', decision: 'REJECTED', feedback: '对比三视图修改prb纹理' };
  const actual = api.reviewHandoffText(state);
  assert.match(actual, /对比三视图修改prb纹理/u);
  assert.doesNotMatch(actual, /\.json|[A-Za-z]:[\\/]/u);
  assert.equal(api.reviewHandoffText({ ...state, handoffText: '实际审核结果' }), '实际审核结果');
  assert.equal(api.reviewHandoffText({ ...state, handoffText: '实际审核结果',
    workshopContinuation: { message: '请处理当前修改' } }), '请处理当前修改');
});

test('专项机器参数未绑定时不会发送到对话', async () => {
  const { api } = await client();
  const calls = [];
  /** 记录宿主实际收到的协议消息。 */
  async function raw(method, params) { calls.push({ method, params }); return {}; }
  await assert.rejects(api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text',
    text: '$app-creator-workshop:app-workflow-control 当前选择 {"projectPath":"D:/project"}' }] }), /尚未绑定/u);
  assert.equal(calls.length, 0);
});

test('纯文字返修不领取续作，附带用户上传的参考且不泄漏内部标志', async () => {
  const { api, root } = await client();
  const chooser = root.controls.children[1];
  chooser.files = [{ name: '参考.txt', type: 'text/plain', size: 1,
    async arrayBuffer() { return Uint8Array.of(97).buffer; } }];
  chooser.dispatch('change');
  const calls = [];
  /** 同一卡片可能曾绑定续作，纯文字意见仍须直接交给宿主。 */
  async function raw(method, params) { calls.push({ method, params }); return {}; }
  api.open({ editorSession: 'editor-1', workshopContinuation: continuation() }, raw);
  const text = '请按意见修改纹理并重新送审。';
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text }], _workshopFeedbackOnly: true });
  assert.deepEqual(calls.map(({ method }) => method), ['ui/message']);
  assert.equal(calls[0].params.content[0].text, text);
  assert.equal(calls[0].params.content[2].resource.blob, 'YQ==');
  assert.equal('_workshopFeedbackOnly' in calls[0].params, false);
  assert.equal(api.hasAttachments(), false);
});

/** 两个同名、无 ID 的输入框与普通审阅共存，模拟同一面板内的多份意见。 */
async function feedbackClient() {
  const spec = { tag: 'textarea', 'aria-label': '补充意见', 'data-workshop-attachments': 'isolated' };
  const state = await client([spec, spec]);
  const { children } = state.root;
  const [first, second] = children.filter(node => node['data-workshop-attachments'] === 'isolated');
  /** 按紧跟当前字段的控件定位，避免用标签误选另一个同名输入框。 */
  function controls(field) { return children[children.indexOf(field) + 1].children; }
  return { ...state, first, second, controls };
}

/** 用含有非 ASCII 字节的样本核对选择、粘贴与重试时的完整载荷。 */
function feedbackFile(name, type = 'image/png') {
  return { name, type, size: 3,
    /** 每次读取都返回相同的原始字节。 */
    async arrayBuffer() { return Uint8Array.of(0, 128, 255).buffer; } };
}

test('同名独立字段分开发送，转发和整卡交接均不读取或清空其附件', async () => {
  const { api, field, first, second, controls } = await feedbackClient();
  const [, chooser, list] = controls(second);
  chooser.files = [feedbackFile('乙.pdf', 'application/pdf')];
  chooser.dispatch('change');
  assert.equal(api.hasAttachments(first), false);
  assert.equal(api.hasAttachments(second), true);
  assert.equal(api.hasAttachments(), false);
  assert.equal(api.attachmentFeedback(), '');
  const calls = [];
  /** 记录真实宿主载荷，且只允许正式交接领取原始续作。 */
  async function raw(method, params) {
    if (method === 'ui/message') { calls.push(params); return {}; }
    if (params.name === 'begin_workshop_continuation_delivery') {
      return { structuredContent: { ...continuation(), canSend: true, deliveryId: 'ticket' } };
    }
    assert.equal(params.name, 'finish_workshop_continuation_delivery');
    return { structuredContent: { ...continuation(), status: 'waiting' } };
  }
  api.open({ editorSession: 'editor', workshopContinuation: continuation() }, raw);
  paste(field, { files: [feedbackFile('整卡.png')] });
  assert.equal(api.hasAttachments(first), false);
  assert.equal(paste(first, { items: [{ kind: 'file', getAsFile: () => feedbackFile('甲.png') }] }), true);
  await api.forward(raw, { role: 'user', content: [{ type: 'text', text: '原文' }], _workshopFeedbackOnly: true });
  assert.equal(calls[0].content.length, 1);
  await api.sendFeedback(raw, first, '仅发送甲');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { role: 'user', content: [
    { type: 'text', text: '仅发送甲' }, { type: 'text', text: '字段「补充意见」的附件：甲.png' },
    { type: 'image', mimeType: 'image/png', data: 'AID/' },
  ] });
  assert.equal(api.hasAttachments(first), false);
  assert.equal(controls(first)[2].children.length, 0);
  assert.equal(api.hasAttachments(), true);
  assert.equal(api.hasAttachments(second), true);
  await api.sendFeedback(raw, first, '纯文字');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[2])), { role: 'user', content: [{ type: 'text', text: '纯文字' }] });
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.equal(calls[3].content[0].text, continuation().message);
  assert.equal(calls[3].content.length, 3);
  assert.match(calls[3].content[1].text, /整卡\.png/u);
  assert.equal(api.hasAttachments(), false);
  assert.equal(api.hasAttachments(second), true);
  await api.sendFeedback(raw, second, '发送乙');
  assert.equal(calls[4].content[2].resource.name, '乙.pdf');
  assert.equal(calls[4].content[2].resource.blob, 'AID/');
  assert.equal(list.children.length, 0);
});

test('独立发送复用防重锁，宿主拒绝、返回错误或抛错均保留原始附件以便重试', async () => {
  const { api, first, second, controls } = await feedbackClient();
  paste(first, { files: [feedbackFile('意见.png')] });
  const errors = [{ isError: true }, { error: { message: '发送失败' } }, new Error('超时')];
  const messages = [];
  /** 前三次分别返回三种失败，最后一次才确认接收。 */
  async function raw(method, params) {
    assert.equal(method, 'ui/message');
    messages.push(params);
    const error = errors.shift();
    if (error instanceof Error) throw error;
    return error ?? {};
  }
  for (const reason of [/未接收/u, /发送失败/u, /超时/u]) {
    const pending = api.sendFeedback(raw, first, '意见');
    const duplicate = api.sendFeedback(raw, second, '另一个意见');
    controls(first)[2].children[0].children[1].dispatch('click');
    await Promise.all([assert.rejects(duplicate, /正在发送/u), assert.rejects(pending, reason)]);
    assert.equal(api.hasAttachments(first), true);
  }
  await api.sendFeedback(raw, first, '意见');
  assert.equal(messages.length, 4);
  assert.deepEqual(messages.map(message => message.content[2].data), Array(4).fill('AID/'));
  assert.equal(api.hasAttachments(first), false);
});

test('选择、粘贴和移除按独立字段分别计算 20 个文件与 10 MiB 限额', async () => {
  const { first, second, field, controls } = await feedbackClient();
  const files = Array.from({ length: 20 }, (_, index) => ({ name: index + '.png', size: 1 }));
  paste(field, { files });
  const [, chooser, list, status] = controls(first);
  chooser.files = files;
  chooser.dispatch('change');
  assert.equal(list.children.length, 20);
  paste(first, { files: [feedbackFile('超数.png')] });
  assert.match(status.textContent, /20 个/u);
  list.children[0].children[1].dispatch('click');
  paste(first, { files: [feedbackFile('补充.png')] });
  assert.equal(list.children.length, 20);
  assert.equal(list.children.at(-1).children[0].textContent, '补充.png');
  paste(second, { files: [{ name: '足额.png', size: 10 * 1024 * 1024 }] });
  paste(second, { files: [feedbackFile('超量.png')] });
  assert.match(controls(second)[3].textContent, /10 MiB/u);
  assert.equal(controls(second)[2].children.length, 1);
});

test('独立意见拒绝普通字段、其他卡的同名节点、非文字正文和本机编辑器请求', async () => {
  const { api, field, first } = await feedbackClient();
  const other = await feedbackClient();
  const calls = [];
  /** 本机仅允许初始化，不能接收自由意见。 */
  async function raw(method) { calls.push(method); return { hostInfo: { name: 'App 制作工坊' } }; }
  paste(first, { files: [feedbackFile('保留.png')] });
  await assert.rejects(api.sendFeedback(raw, field, '正文'), /输入框/u);
  await assert.rejects(api.sendFeedback(raw, other.first, '正文'), /输入框/u);
  await assert.rejects(api.sendFeedback(raw, first, field), /消息内容/u);
  await api.request(raw, 'ui/initialize', {});
  await assert.rejects(api.sendFeedback(raw, first, '正文'), /对话/u);
  assert.equal(api.hasAttachments(first), true);
  assert.deepEqual(calls, ['ui/initialize']);
});

test('字段附件随受控续作作为完整内容块发送', async () => {
  const { api, root } = await client();
  const chooser = root.controls.children[1];
  chooser.files = [{ name: '参考.txt', type: 'text/plain', size: 3,
    async arrayBuffer() { return Uint8Array.from([97, 98, 99]).buffer; } }];
  chooser.dispatch('change');
  assert.equal(api.hasAttachments(), true);
  const calls = [];
  /** 模拟服务器登记与宿主接收回执。 */
  async function raw(method, params) {
    calls.push({ method, params });
    if (params?.name === 'begin_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'delivering', canSend: true, deliveryId: 'delivery-1',
    } };
    if (params?.name === 'finish_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'waiting',
    } };
    return {};
  }
  api.open({ workshopContinuation: continuation() }, raw);
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '旧消息' }] });
  assert.deepEqual(calls.map(({ method, params }) => params?.name || method), [
    'begin_workshop_continuation_delivery', 'ui/message', 'finish_workshop_continuation_delivery',
  ]);
  assert.equal(calls[1].params.content[0].text, '请推进到下一审阅节点。');
  assert.equal(calls[1].params.content[2].type, 'resource');
  assert.equal(calls[1].params.content[2].resource.name, '参考.txt');
  assert.equal(calls[1].params.content[2].resource.blob, 'YWJj');
  assert.equal(calls[2].params.arguments.result, 'sent');
  assert.equal(api.hasAttachments(), false);
});

test('发送中重复触发被锁定，宿主拒绝后保留附件', async () => {
  const { api, root, field } = await client();
  const chooser = root.controls.children[1];
  chooser.files = [{ name: '图.png', type: 'image/png', size: 1,
    async arrayBuffer() { return Uint8Array.from([1]).buffer; } }];
  chooser.dispatch('change');
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const outcomes = [];
  /** 在宿主答复前暂停一次发送，复现重复点击。 */
  async function raw(method, params) {
    if (params?.name === 'begin_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'delivering', canSend: true, deliveryId: 'delivery-1',
    } };
    if (params?.name === 'finish_workshop_continuation_delivery') {
      outcomes.push(params.arguments.result);
      return { structuredContent: { ...continuation(), status: 'registered' } };
    }
    if (method === 'ui/message') {
      await wait;
      return { isError: true, content: [{ type: 'text', text: '宿主不接受附件' }] };
    }
    return {};
  }
  api.open({ workshopContinuation: continuation() }, raw);
  const first = api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  await assert.rejects(api.request(raw, 'ui/message', { role: 'user', content: [] }), /正在发送/);
  assert.equal(paste(field, { files: [{ name: '稍后的附件.png', size: 1 }] }), false);
  release();
  await assert.rejects(first, /不接受附件/);
  assert.equal(api.hasAttachments(), true);
  assert.equal(root.controls.children[2].children.length, 1);
  assert.deepEqual(outcomes, ['failed']);
});

test('附件总大小超过限制时保留原有附件', async () => {
  const { api, root } = await client();
  const chooser = root.controls.children[1];
  chooser.files = [{ name: '过大.zip', size: 10 * 1024 * 1024 + 1 }];
  chooser.dispatch('change');
  assert.equal(api.hasAttachments(), false);
  assert.match(root.controls.children[3].textContent, /10 MiB/);
});

test('回退消息绑定自己的回执，重开后的待审和附件不能跟随投递', async () => {
  const { api, root } = await client();
  const chooser = root.controls.children[1];
  chooser.files = [{ name: '新草稿.png', type: 'image/png', size: 1 }];
  chooser.dispatch('change');
  const notice = { ...continuation(), requestId: 'reset-id', message: '已回退，请等待用户修改。' };
  const calls = [];
  /** 模拟重开原卡后同时存在另一个请求，检查通知沿用原始目标。 */
  async function raw(method, params) {
    calls.push({ method, params });
    if (params?.name === 'begin_workshop_continuation_delivery') {
      return { structuredContent: { ...notice, canSend: true, deliveryId: 'one', status: 'delivering' } };
    }
    if (params?.name === 'finish_workshop_continuation_delivery') return { structuredContent: { ...notice, status: 'completed' } };
    return {};
  }
  api.open({ workshopContinuation: continuation() }, raw);
  const params = { role: 'user', content: [{ type: 'text', text: notice.message }], _workshopReset: notice };
  await assert.rejects(api.request(raw, 'ui/message', { ...params, content: [] }), /通知凭据/u);
  await api.request(raw, 'ui/message', params);
  assert.equal(calls[0].params.arguments.requestId, notice.requestId);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { method: 'ui/message', params: { role: 'user', content: params.content } });
  assert.equal(calls[2].params.arguments.result, 'sent');
  assert.equal(api.hasAttachments(), true);
});

test('平台待办重发重新核对请求，不能借用另一个尚未投递的决定', async () => {
  const { api } = await client();
  const decision = { ...continuation(), requestId: 'decision', message: '原卡决定' };
  const platform = { ...continuation(), requestId: 'platform', message: '继续检查平台 SDK' };
  const original = '工坊阶段 8 平台接入请求。请用参数 {"requestId":"sdk"} 调用 read_platform_release_request';
  const sent = [];
  /** 模拟重连后的宿主，仅允许发送平台登记返回的安全正文。 */
  async function raw(method, params) {
    if (method === 'ui/message') { sent.push(params.content[0].text); return {}; }
    if (params.name === 'prepare_workshop_continuation') {
      assert.equal(params.arguments.editorId, 'project');
      assert.equal(params.arguments.message, original);
      return { structuredContent: platform };
    }
    const record = params.arguments.requestId === 'platform' ? platform : decision;
    return { structuredContent: params.name === 'begin_workshop_continuation_delivery'
      ? { ...record, status: 'delivering', canSend: true, deliveryId: 'send-' + record.requestId }
      : { ...record, status: 'waiting' } };
  }
  api.open({ editorSession: 'project', workshopContinuation: decision }, raw);
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: original }] });
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.deepEqual(sent, [platform.message, decision.message]);
});

test('返修单独投递服务端指令，不替换另一张卡已登记的待发决定', async () => {
  const { api } = await client();
  const decision = { ...continuation(), requestId: 'decision', message: '原卡决定' };
  const repair = { ...continuation(), requestId: 'repair', message: '本轮返修' };
  const sent = [];
  /** 用两份独立回执复现先提交审阅、再发送返修、最后投递审阅的顺序。 */
  async function raw(method, params) {
    if (method === 'ui/message') { sent.push(params.content[0].text); return {}; }
    if (params.name === 'submit_stage5_review') return { structuredContent: { workshopContinuation: decision } };
    if (params.name === 'prepare_workshop_repair') return { structuredContent: { workshopContinuation: repair } };
    const record = params.arguments.requestId === 'repair' ? repair : decision;
    if (params.name === 'begin_workshop_continuation_delivery') {
      return { structuredContent: { ...record, status: 'delivering', canSend: true, deliveryId: 'send-' + record.requestId } };
    }
    return { structuredContent: { ...record, status: 'waiting' } };
  }
  await api.request(raw, 'tools/call', { name: 'submit_stage5_review' });
  await api.request(raw, 'tools/call', { name: 'prepare_workshop_repair' });
  await api.request(raw, 'ui/message', { role: 'user', _workshopReset: repair, content: [{ type: 'text', text: repair.message }] });
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.deepEqual(sent, ['本轮返修', '原卡决定']);
});

test('前一条消息仍在等待宿主时，新一次草稿通知不串用请求或被吞掉', async () => {
  const { api } = await client();
  const received = [];
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  /** 第一次本地投递暂不返回，模拟用户再次清空或放弃另一张卡。 */
  async function raw(method, params) {
    if (method === 'ui/initialize') return { hostInfo: { name: 'App 制作工坊' } };
    received.push(params.workshopContinuation.requestId);
    if (received.length === 1) await wait;
    return {};
  }
  await api.request(raw, 'ui/initialize', {});
  const operations = ['first', 'second'].map(requestId => api.request(raw, 'ui/message', {
    _workshopReset: { ...continuation(), requestId, message: '已重置草稿', noticeOnly: true },
    role: 'user', content: [{ type: 'text', text: '已重置草稿' }],
  }));
  release();
  await Promise.all(operations);
  assert.deepEqual(received, ['first', 'second']);
});

test('本机编辑器只登记队列，由聊天预览负责实际送达', async () => {
  const { api } = await client();
  const calls = [];
  /** 本机宿主确认连接并记录交接参数。 */
  async function raw(method, params) {
    calls.push({ method, params });
    if (method === 'ui/initialize') return { hostInfo: { name: 'App 制作工坊' } };
    return {};
  }
  await api.request(raw, 'ui/initialize', {});
  api.open({ workshopContinuation: continuation() }, raw);
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'ui/message');
  assert.equal(calls[1].params.workshopContinuation.requestId, 'request-1');
  assert.equal(calls[1].params.content[0].text, continuation().message);
});

test('转发编辑器队列保留原有附件内容块', async () => {
  const { api } = await client();
  const calls = [];
  /** 返回可发送状态并记录已接收的完整消息。 */
  async function raw(method, params) {
    calls.push({ method, params });
    if (params?.name === 'read_workshop_editor_handoff') return { structuredContent: {
      handoff: { workshopContinuation: continuation() },
    } };
    if (params?.name === 'begin_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'delivering', canSend: true, deliveryId: 'delivery-1',
    } };
    if (params?.name === 'finish_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'waiting',
    } };
    return {};
  }
  await api.request(raw, 'tools/call', { name: 'read_workshop_editor_handoff', arguments: {} });
  await api.forward(raw, { role: 'user', content: [
    { type: 'text', text: continuation().message },
    { type: 'text', text: '字段「意见」的附件：图.png' },
    { type: 'image', mimeType: 'image/png', data: 'AQ==' },
  ] });
  const sent = calls.find(({ method }) => method === 'ui/message');
  assert.equal(sent.params.content.length, 3);
  assert.equal(sent.params.content[2].data, 'AQ==');
});

test('附件超过 20 个时不加入草稿', async () => {
  const { api, root } = await client();
  const chooser = root.controls.children[1];
  chooser.files = Array.from({ length: 21 }, (_, index) => ({ name: `${index}.txt`, size: 1 }));
  chooser.dispatch('change');
  assert.equal(api.hasAttachments(), false);
  assert.match(root.controls.children[3].textContent, /20 个/);
});

test('切换审阅标签后选择和粘贴的附件保留各自的条目归属', async () => {
  const { api, root, field, selectTab } = await client();
  const chooser = root.controls.children[1];
  selectTab('first', '第一项');
  chooser.files = [{ name: '一.txt', type: 'text/plain', size: 1, async arrayBuffer() { return Uint8Array.from([1]).buffer; } }];
  chooser.dispatch('change');
  selectTab('second', '第二项');
  const file = { name: '二.txt', type: 'text/plain', size: 1, async arrayBuffer() { return Uint8Array.of(2).buffer; } };
  assert.equal(paste(field, { files: [], items: [{ kind: 'file', getAsFile: () => file }] }), true);
  let content;
  /** 捕获发送给聊天的真实内容块。 */
  async function raw(method, params) { if (method === 'ui/message') content = params.content; return {}; }
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.match(content[1].text, /第一项.*一.txt/);
  assert.match(content[3].text, /第二项.*二.txt/);
});

test('阻断后由用户点击使用同一请求重试', async () => {
  const { api, root } = await client();
  const calls = [];
  /** 模拟恢复后服务端允许再次交接。 */
  async function raw(method, params) {
    calls.push({ method, params });
    if (params?.name === 'begin_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'delivering', canSend: true, deliveryId: 'delivery-2',
    } };
    if (params?.name === 'finish_workshop_continuation_delivery') return { structuredContent: {
      ...continuation(), status: 'waiting',
    } };
    return {};
  }
  api.open({ workshopContinuation: { ...continuation(), status: 'blocked', detail: '等待补齐原型。' } }, raw);
  const button = root.children.at(-1);
  assert.equal(button.hidden, false);
  assert.match(root.children.at(-2).textContent, /等待补齐原型/);
  button.dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.map(({ method, params }) => params?.name || method), [
    'begin_workshop_continuation_delivery', 'ui/message', 'finish_workshop_continuation_delivery',
  ]);
  assert.equal(calls[0].params.arguments.requestId, 'request-1');
  assert.equal(button.hidden, true);
});

test('发送结果未知时用户只能查询，不能重复发送', async () => {
  const { api, root } = await client();
  const calls = [];
  /** 核验服务器仍无法确认发送结果。 */
  async function raw(method, params) {
    calls.push({ method, params });
    return { structuredContent: { ...continuation(), status: 'delivery-unknown' } };
  }
  api.open({ workshopContinuation: { ...continuation(), status: 'delivery-unknown' } }, raw);
  const button = root.children.at(-1);
  assert.equal(button.textContent, '查询状态');
  button.dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.map(({ params }) => params.name), ['read_workshop_continuation']);
  assert.equal(button.disabled, false);
});

test('整卡提交区承载交接状态，已登记时不额外提供重试按钮', async () => {
  const { api, statusSlot } = await client([], { cardStatus: true });
  /** 只提供本机宿主身份，其余交接回执由当前用例显式给出。 */
  async function raw(method) {
    return method === 'ui/initialize' ? { hostInfo: { name: 'App 制作工坊' } } : {};
  }
  await api.request(raw, 'ui/initialize', {});
  api.open({ workshopContinuation: continuation() }, raw);
  const [notice, retry] = statusSlot.children;
  assert.match(notice.textContent, /等待发送/);
  assert.equal(retry.hidden, true);
  await api.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.match(notice.textContent, /宿主已接收/);
  assert.equal(retry.hidden, true);
  api.open({ workshopContinuation: { ...continuation(), status: 'delivery-unknown' } }, raw);
  assert.equal(retry.hidden, false);
  assert.equal(retry.textContent, '查询状态');
});
