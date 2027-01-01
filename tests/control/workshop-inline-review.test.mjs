import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { createWorkshopCardSessions } from '../../skills/app-workflow-control/scripts/runtime/workshop-card-sessions.mjs';

const clientScript = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-card-client.js', import.meta.url), 'utf8');

/** 构造可控的消息宿主并执行正式内嵌视图脚本。 */
async function createInlineView(rawRequest, onPrevious, onReviewed, callTool) {
  const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-inline-review.js', import.meta.url), 'utf8');
  const events = new Map();
  const elements = [];
  const messages = [];
  const editingCalls = [];
  const draftResets = [];
  /** 用可查询节点模拟宿主和子卡交互。 */
  function element(tag) {
    const handlers = new Map();
    const node = {
      tag, hidden: false, children: [], attributes: new Map(), style: {},
      setAttribute(name, value) { this.attributes.set(name, value); },
      removeAttribute(name) { this.attributes.delete(name); delete this[name]; },
      append(...items) { this.children.push(...items); },
      /** 草稿入口会在切换和失效时重建。 */
      replaceChildren(...items) { this.children = items; },
      before(sibling) { this.previousSibling = sibling; },
      focus() { this.focused = true; },
      scrollIntoView() { this.revealed = true; },
      addEventListener(name, fn) { handlers.set(name, fn); },
      remove() { this.removed = true; },
      dispatch(name, event) { return handlers.get(name)?.(event); },
    };
    if (tag === 'iframe') {
      node.contentWindow = { postMessage(message) { messages.push(message); } };
      node.classList = { toggle(name, value) { node.expanded = name === 'workshop-view-expanded' && value; } };
    }
    elements.push(node);
    return node;
  }
  const root = { hidden: false, after(node) { this.next = node; } };
  const window = {
    crypto: webcrypto,
    addEventListener(name, callback) { events.set(name, callback); },
    /** 发送超时使用可取消的真实计时，避免即时答复被误判为延迟。 */
    setTimeout(callback, delay) {
      return setTimeout(callback, delay).unref();
    },
    clearTimeout,
  };
  const document = { createElement: element };
  const copied = [];
  /** 复制只记录在当前视图的内存中，不接触系统剪贴板。 */
  async function copyWorkshopText(text) { copied.push(text); }
  const context = createContext({ window, document, URL, copyWorkshopText });
  const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
  runInContext(await readFile(new URL('workshop-review-shell.js', assets), 'utf8'), context);
  runInContext(clientScript, context);
  runInContext(script, context);
  let closes = 0;
  /** 编辑状态独立于业务写入，完整记录输入以核对没有用户正文与附件。 */
  async function request(method, params, ...args) {
    if (params?.name !== 'set_workshop_review_editing') return rawRequest(method, params, ...args);
    assert.equal(method, 'tools/call');
    editingCalls.push(plain(params.arguments));
    return { structuredContent: { editing: params.arguments.editing } };
  }
  const view = window.mountWorkshopInlineReview({ root, rawRequest: request, onPrevious, onReviewed, callTool,
    onDraftReset: (target) => draftResets.push(plain(target)), onClose() { closes += 1; } });
  const [panel, back] = elements;
  /** 重新进入旧草稿时，当前沙箱可能早于其他隐藏草稿创建。 */
  function currentFrame() {
    // 隐藏窗口后还会创建查看按钮，回退时仍须定位最后一个沙箱。
    return elements.findLast((node) => node.tag === 'iframe' && !node.hidden && !node.removed)
      || elements.findLast((node) => node.tag === 'iframe');
  }
  /** 模拟当前卡片消息并等待宿主桥完成异步响应。 */
  async function send(data, source = currentFrame().contentWindow) {
    await events.get('message')({ source, data: { jsonrpc: '2.0', ...data } });
  }
  return { root, panel, back, window, editingCalls, draftResets, find: (name) => elements.find((node) => node.className === name),
    get frame() { return currentFrame(); }, messages, copied, view, send, closes: () => closes };
}

test('V0 补充只允许父卡核对绑定范围，本机和其他卡片不能借此读取项目', async () => {
  const reads = [];
  /** 仅读取绑定的模块，模拟工坊详情同时包含无关的生产分析。 */
  async function read(name, args) {
    reads.push(plain({ name, ...args }));
    return { ...args, requirementExploration: { project: { revision: 2 } }, productionAnalysis: '内部内容' };
  }
  for (const mode of ['codex', 'local', 'other']) {
    const ui = await createInlineView(assert.fail, undefined, undefined, read);
    if (mode === 'local') await ui.window.workshopCardClient.request(async () => ({ hostInfo: { name: 'App 制作工坊' } }), 'ui/initialize', {});
    const card = sketch('v0');
    if (mode !== 'other') Object.assign(card.snapshot, { stage: 'V0', kind: 'requirement-exploration' });
    ui.view.open(card, 'r1');
    await ui.send({ id: 1, method: 'ui/initialize' });
    assert.equal(Boolean(ui.messages.at(-1).result.hostCapabilities.workshopV0Feedback), mode === 'codex');
    await ui.send({ method: 'ui/notifications/initialized' });
    await ui.send({ id: 2, method: 'workshop/v0-context', params: { workItemPath: 'other.json', projectPath: 'other' } });
    if (mode === 'codex') {
      const { result } = ui.messages.at(-1);
      assert.equal(result.requirementExploration.project.revision, 2);
      assert.equal(result.productionAnalysis, undefined);
    } else assert.ok(ui.messages.at(-1).error);
  }
  assert.deepEqual(reads, [{ name: 'read_app_workshop_stage', projectPath: 'project', workItemPath: 'work.json',
    stageId: 'scene-production', visualStage: 'V0' }]);
});

test('发送 V0 讨论时另一范围有草稿则阻止刷新，宿主只接收本次消息', async () => {
  const received = [];
  const ui = await createInlineView(async (_, params) => { received.push(plain(params)); return {}; }, undefined, undefined, assert.fail);
  const card = sketch('v0');
  Object.assign(card.snapshot, { stage: 'V0', kind: 'requirement-exploration' });
  ui.view.open(card, 'r1');
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  const params = { role: 'user', content: [{ type: 'text', text: '补充矿洞参考' }] };
  await ui.send({ id: 1, method: 'ui/message', params, keepDraft: true });
  assert.equal(ui.view.blocksRefresh({ stageChanged: true }), true);
  assert.deepEqual(received, [params]);
  await ui.send({ id: 2, method: 'ui/message', params });
  assert.equal(ui.view.blocksRefresh({ stageChanged: true }), false);
});

/** 普通提交和需交接的决定分别在落盘、完成投递后回传原始审阅身份。 */
test('只在审阅完成后允许刷新定位，发送失败保留原卡', async () => {
  for (const delivery of [false, true]) {
    const reviewed = [];
    const ui = await createInlineView(async (method) => method === 'ui/message' ? { isError: true }
      : { structuredContent: { decision: 'APPROVED', ...(delivery && { workshopContinuation: { requestId: 'r' } }) } },
    undefined, (id) => reviewed.push(id));
    ui.view.open(sketch('child'), 'first');
    await ui.send({ method: 'ui/notifications/initialized' });
    await ui.send({ id: 1, method: 'tools/call', params: { name: 'submit_stage5_review' } });
    if (delivery) {
      await ui.send({ id: 2, method: 'ui/message', params: {} });
      assert.deepEqual(reviewed, []);
      assert.equal(ui.view.blocksRefresh({ reviewed: { id: 'first' } }), true);
      ui.window.workshopCardClient.deliver = async () => ({ state: { status: 'waiting' } });
      await ui.send({ id: 3, method: 'workshop/deliver', params: {} });
    }
    assert.deepEqual(reviewed, ['first']);
    assert.equal(ui.view.blocksRefresh({ reviewed: { id: 'first' } }), false);
  }
});

/** 将跨 VM 对象转为本地对象，以便比较完整协议数据。 */
function plain(value) { return JSON.parse(JSON.stringify(value)); }

/** 模拟工坊按同一送审代次重建的子会话。 */
function sketch(editorSession, reviewVersion = 'r1') {
  return { html: '<html>草图</html>', snapshot: { editorSession, token: editorSession + '-token',
    kind: 'global-style-sketches', stage: '4', projectPath: 'project', workItemPath: 'work.json',
    reviewId: 'peach', reviewVersion, reconnectKey: 'peach-' + reviewVersion, decision: 'PENDING' } };
}

test('聊天决定只刷新同一工作项同版的预览，交错到达的输入转为可查看的旧稿', async () => {
  const ui = await createInlineView(async () => assert.fail('旧稿不能继续写入'));
  ui.view.open(sketch('original'), 'item');
  await ui.send({ method: 'ui/notifications/initialized' });
  const change = { reviewChange: { workItemPath: 'work.json', reviewVersion: 'r1' } };
  assert.equal(ui.view.blocksRefresh({ reviewChange: { workItemPath: 'other.json', reviewVersion: 'r1' } }), true);
  assert.equal(ui.view.blocksRefresh({ reviewChange: { workItemPath: 'work.json', reviewVersion: 'r2' } }), true);
  assert.equal(ui.view.blocksRefresh(change), false);
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  const frame = ui.frame;
  assert.equal(ui.view.blocksRefresh(change), true);
  assert.equal(ui.frame, frame);
  assert.ok(!frame.removed);
  await ui.send({ id: 4, method: 'tools/call', params: { name: 'submit_stage5_review', arguments: {} } });
  assert.match(ui.messages.at(-1).error.message, /仅供查看/);
});

test('子会话未执行时同代草图原地换证一次，重连保留窗口与缓存，换稿拒绝复用', async () => {
  const calls = [];
  const ui = await createInlineView(async (_, input) => {
    calls.push(input.arguments);
    return input.arguments.editorId === 'old' ? { isError: true, structuredContent: { inlineSessionMissing: true } }
      : { structuredContent: { image: true } };
  });
  ui.view.open(sketch('old'), 'item', async () => sketch('new'));
  const frame = ui.frame;
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ id: 1, method: 'tools/call', params: { name: 'read_stage5_review_image', arguments: { token: 'old-token' } } });
  assert.deepEqual(calls.map((input) => input.arguments.token), ['old-token', 'new-token']);
  assert.equal(ui.messages.at(-2).method, 'ui/notifications/workshop-reconnected');
  assert.equal(ui.frame, frame);
  ui.view.leave();
  ui.view.open(sketch('again'), 'item');
  assert.equal(ui.frame, frame);
  ui.view.leave();
  ui.view.open(sketch('changed', 'r2'), 'item');
  assert.notEqual(ui.frame, frame);
});

test('所有内嵌视图共用自动换证，保留窗口并将原有表单请求绑定至新会话', async () => {
  for (const name of ['submit_stage1_concept_review', 'submit_stage2_review', 'submit_stage3_review',
    'submit_stage4_style_review', 'submit_stage4_app_style_review', 'read_v1_entity_panel', 'submit_production_sketch_review',
    'read_stage5_review_model', 'read_stage5_review_media', 'read_production_animation_frame', 'save_workshop_review_tab',
    'preview_game_balance', 'prepare_workshop_continuation']) {
    const calls = [];
    const ui = await createInlineView(async (_, input) => {
      calls.push(input.arguments);
      return { structuredContent: {} };
    });
    /** 仅凭服务端返回的相同送审身份核对没有通用版本字段的卡片。 */
    const card = (id) => ({ html: '<html></html>', snapshot: { editorSession: id, token: id + '-token', reconnectKey: name } });
    let attempts = 0;
    ui.view.open(card('first'), name, async () => { attempts++; return card('second'); });
    const frame = ui.frame;
    await Promise.all([ui.view.reconnect(), ui.view.reconnect()]);
    assert.equal(attempts, 1);
    assert.equal(ui.frame, frame);
    assert.equal(calls.length, 0);
    const handoff = name === 'prepare_workshop_continuation';
    const args = handoff ? { editorId: 'first', message: '继续' } : { token: 'first-token', feedback: '保留' };
    await ui.send({ id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.deepEqual(plain(calls), [{ editorId: 'second', name,
      arguments: handoff ? { editorId: 'second', message: '继续' } : { token: 'second-token', feedback: '保留' } }]);
  }
});

test('结果未知或送审代次已变化时绝不重发决定', async () => {
  for (const missing of [true, false]) {
    let calls = 0, restored = 0;
    const ui = await createInlineView(async () => {
      calls++;
      if (!missing) throw new Error('连接超时');
      return { isError: true, structuredContent: { inlineSessionMissing: true } };
    });
    ui.view.open(sketch('old'), 'entry', async () => { restored++; return sketch('new', 'r2'); });
    await ui.send({ id: 1, method: 'tools/call', params: { name: 'submit_stage5_review', arguments: { token: 'old-token' } } });
    assert.equal(calls, 1);
    assert.equal(restored, Number(missing));
    assert.match(ui.messages.at(-1).error.message, /已变化|超时/);
  }
});

test('同一审阅会话保留沙箱草稿，切换后拒绝旧消息并按刷新结果清理', async () => {
  const calls = [];
  const ui = await createInlineView(async (method) => { calls.push(method); return {}; });
  const card = { html: '<html>审阅</html>', snapshot: { editorSession: 'child' } };
  ui.view.open(card, 'entry');
  const draft = ui.frame;
  await ui.send({ method: 'ui/notifications/initialized' });
  assert.equal(ui.view.leave(), true);
  assert.equal(draft.hidden, true);
  await ui.send({ id: 1, method: 'ui/message' }, draft.contentWindow);
  assert.equal(calls.length, 0);
  ui.view.prune([{ id: 'entry', decision: 'PENDING', openable: true }]);
  ui.view.open(card, 'entry');
  assert.equal(ui.frame, draft);
  assert.equal(draft.hidden, false);
  ui.view.leave();
  ui.view.open({ ...card, snapshot: { editorSession: 'replacement' } }, 'entry');
  assert.equal(draft.removed, true);
  assert.notEqual(ui.frame, draft);
  await ui.send({ method: 'ui/notifications/initialized' });
  ui.view.leave();
  ui.view.prune([{ id: 'entry', decision: 'APPROVED' }]);
  assert.equal(ui.frame.removed, true);
});

test('仅当前已初始化的审阅窗口可以扩展，返回时恢复宿主且不写入草稿', async () => {
  const ui = await createInlineView(() => assert.fail('看图不应调用业务工具'));
  const modes = [];
  ui.window.workshopViewer = { expandHost: open => modes.push(open) };
  ui.view.open({ html: '<!doctype html>', snapshot: { editorSession: 'child' } });
  const frame = ui.frame;
  assert.equal(frame.allowFullscreen, true);
  const expand = { method: 'ui/notifications/workshop-viewer', params: { open: true } };
  await ui.send(expand);
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send(expand, {});
  await ui.send({ ...expand, params: { open: 'true' } });
  assert.deepEqual(modes, []);
  await ui.send(expand);
  await ui.send(expand);
  assert.equal(frame.expanded, true);
  ui.back.dispatch('click');
  assert.equal(frame.expanded, false);
  assert.deepEqual(modes, [true, false]);
  assert.deepEqual(ui.editingCalls, []);
});

test('内嵌卡片绑定快照并转发交互，返回后恢复总览', async () => {
  const calls = [];
  const ui = await createInlineView(async (method, params) => {
    calls.push({ method, params: plain(params) });
    return method === 'tools/call' ? { structuredContent: { decision: 'APPROVED' } } : {};
  });
  const card = { html: '<!doctype html><title>审阅</title>', snapshot: { editorSession: 'child', title: '当前审阅' } };
  ui.view.open(card);
  assert.equal(ui.root.hidden, true);
  assert.equal(ui.panel.hidden, false);
  assert.equal(ui.frame.srcdoc, card.html);
  assert.equal(ui.frame.attributes.get('sandbox'), 'allow-scripts allow-downloads');
  await ui.send({ method: 'ui/notifications/initialized' }, {});
  assert.equal(ui.messages.length, 0);
  await ui.send({ id: 1, method: 'ui/initialize', params: {} });
  assert.equal(ui.messages.at(-1).result.hostInfo.name, 'Codex');
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/initialized' });
  assert.equal(ui.messages.filter(({ method }) => method === 'ui/notifications/tool-result').length, 1);
  assert.deepEqual(plain(ui.messages.at(-1).params.structuredContent), card.snapshot);
  await ui.send({ id: 2, method: 'tools/call', params: { name: 'submit_stage2_review', arguments: { token: 'one' } } });
  assert.deepEqual(calls[0], { method: 'tools/call', params: {
    name: 'call_workshop_inline_review', arguments: { editorId: 'child', name: 'submit_stage2_review', arguments: { token: 'one' } },
  } });
  assert.equal(ui.messages.at(-1).result.structuredContent.decision, 'APPROVED');
  await ui.send({ id: 3, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: '继续' }] } });
  assert.equal(calls[1].method, 'ui/message');
  ui.back.dispatch('click');
  assert.equal(ui.root.hidden, false);
  assert.equal(ui.panel.hidden, true);
  assert.equal(ui.frame.removed, true);
  assert.equal(ui.closes(), 1);
  await ui.send({ id: 4, method: 'tools/call', params: { name: 'submit_stage2_review', arguments: {} } });
  assert.equal(calls.length, 2);
});

test('关闭后丢弃未完成请求的答复，错误保留在卡片', async () => {
  let finish;
  const ui = await createInlineView(async (_method, params) => {
    if (params.name === 'call_workshop_inline_review' && params.arguments.name === 'slow') {
      return new Promise((resolve) => { finish = resolve; });
    }
    throw new Error('连接失败');
  });
  ui.view.open({ html: '<html></html>', snapshot: { editorSession: 'child' } });
  await ui.send({ id: 5, method: 'tools/call', params: { name: 'bad', arguments: {} } });
  assert.match(ui.messages.at(-1).error.message, /连接失败/);
  const slow = ui.send({ id: 6, method: 'tools/call', params: { name: 'slow', arguments: {} } });
  const oldWindow = ui.frame.contentWindow;
  ui.back.dispatch('click');
  ui.view.open({ html: '<html>新卡</html>', snapshot: { editorSession: 'new-child' } });
  await ui.send({ id: 7, method: 'ui/initialize', params: {} }, oldWindow);
  assert.equal(ui.messages.some(({ id }) => id === 7), false);
  finish({ structuredContent: { ok: true } });
  await slow;
  assert.equal(ui.messages.some(({ id }) => id === 6), false);
});

test('子卡从提交到发送期间返回工坊，父卡完成唯一一次通知与结算', async () => {
  const calls = [];
  const target = { projectPath: 'D:/project', workItemPath: 'work.json', requestId: 'request' };
  const continuation = { ...target, status: 'registered', message: '继续此轮审阅' };
  const ui = await createInlineView(async (method, params) => {
    const call = params?.arguments;
    calls.push(call?.name || method);
    if (method === 'ui/message') {
      assert.equal(params.content[0].text, continuation.message);
      return {};
    }
    assert.equal(params.name, 'call_workshop_inline_review');
    assert.equal(call.editorId, 'child');
    if (call.name === 'submit_stage5_review') {
      ui.back.dispatch('click');
      assert.equal(ui.closes(), 0);
      return { structuredContent: { workshopContinuation: continuation } };
    }
    if (call.name === 'begin_workshop_continuation_delivery') {
      ui.back.dispatch('click');
      assert.equal(ui.closes(), 0);
      return { structuredContent: { ...target, status: 'delivering', canSend: true, deliveryId: 'ticket' } };
    }
    assert.deepEqual(plain(call.arguments), { ...target, result: 'sent', deliveryId: 'ticket' });
    return { structuredContent: { ...target, status: 'waiting' } };
  });
  ui.view.open({ html: '<html></html>', snapshot: { editorSession: 'child' } });
  const child = { setInterval() { return 1; } };
  runInContext(clientScript, createContext({ window: child, document: {} }));
  let id = 0;
  /** 将子卡实际协议接到父卡桥上，错误按宿主规则抛回。 */
  async function raw(method, params) {
    await ui.send({ method, params, id: ++id });
    const reply = ui.messages.at(-1);
    assert.equal(reply.id, id);
    if (reply.error) throw new Error(reply.error.message);
    return reply.result;
  }
  const client = child.workshopCardClient;
  await client.request(raw, 'ui/initialize', {});
  await assert.rejects(client.request(raw, 'tools/call', { name: 'reconcile_workshop_continuation_delivery',
    arguments: { ...target, result: 'failed', deliveryId: 'fake' } }), /由工坊统一发送/);
  await client.request(raw, 'tools/call', { name: 'submit_stage5_review', arguments: {} });
  await client.request(raw, 'ui/message', { role: 'user', content: [{ type: 'text', text: '继续' }] });
  assert.deepEqual(calls, ['submit_stage5_review', 'begin_workshop_continuation_delivery', 'ui/message', 'finish_workshop_continuation_delivery']);
  assert.equal(ui.closes(), 1);
});

test('父卡已接收用户的返回操作但宿主拒绝发送时保留子卡', async () => {
  const ui = await createInlineView(async (method, params) => {
    if (method === 'ui/message') {
      ui.back.dispatch('click');
      return { isError: true, content: [{ type: 'text', text: '拒绝发送' }] };
    }
    if (params.arguments.name === 'begin_workshop_continuation_delivery') {
      return { structuredContent: { canSend: true, deliveryId: 'ticket' } };
    }
    assert.equal(params.arguments.arguments.result, 'failed');
    return { structuredContent: { status: 'registered' } };
  });
  ui.view.open({ html: '<html></html>', snapshot: { editorSession: 'child' } });
  await ui.send({ id: 1, method: 'workshop/deliver', params: { target: { requestId: 'one' }, message: { content: [] } } });
  assert.equal(ui.messages.at(-1).result.error, '拒绝发送');
  assert.equal(ui.closes(), 0);
  assert.equal(ui.panel.hidden, false);
});

test('子卡仅可打开公开参考链接', async () => {
  const calls = [];
  const ui = await createInlineView(async (method, params) => { calls.push({ method, params }); return {}; });
  ui.view.open({ html: '<html></html>', snapshot: { editorSession: 'child' } });
  for (const [index, url] of ['http://127.0.0.1:55156/', 'http://localhost/', 'http://192.168.1.1/',
    'http://10.0.0.1/', 'file:///C:/private.txt'].entries()) {
    await ui.send({ id: index + 1, method: 'ui/open-link', params: { url } });
    assert.match(ui.messages.at(-1).error.message, /公开参考/);
  }
  assert.equal(calls.length, 0);
  await ui.send({ id: 6, method: 'ui/open-link', params: { url: 'https://example.com/reference' } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'ui/open-link');
  assert.equal(calls[0].params.url, 'https://example.com/reference');
});

test('上一步审阅只用宿主核对过的目标，提交中、已提交和没有前一项时均不可回退', async () => {
  let finish;
  const calls = [];
  const ui = await createInlineView(() => new Promise((resolve) => { finish = resolve; }), (row) => calls.push(row.id));
  const button = ui.find('workshop-review-previous');
  const previousReview = { id: 'style', title: '风格', historyId: 'h1', workItemPath: 'work.json' };
  ui.view.open(sketch('first'), 'first');
  assert.equal(button.hidden, true);
  ui.view.open({ ...sketch('second'), previousReview }, 'second');
  await ui.send({ method: 'ui/notifications/initialized' });
  assert.equal(ui.messages.at(-1).params.structuredContent.previousReview, undefined);
  assert.equal(button.hidden, false);
  button.dispatch('click');
  // 父卡等待回退确认期间，子卡排队的提交不得穿透，也不能让用户去找已移除的预览。
  ui.view.suspend(true);
  await ui.send({ id: 9, method: 'tools/call', params: { name: 'submit_stage5_review' } });
  assert.match(ui.messages.at(-1).error.message, /回退|上一步/);
  assert.doesNotMatch(ui.messages.at(-1).error.message, /预览/);
  assert.equal(finish, undefined);
  ui.view.suspend(false);
  const pending = ui.send({ id: 10, method: 'tools/call', params: { name: 'submit_stage5_review' } });
  assert.equal(button.disabled, true);
  button.dispatch('click');
  finish({ structuredContent: { decision: 'APPROVED' } });
  await pending;
  assert.equal(button.hidden, true);
  button.dispatch('click');
  assert.deepEqual(calls, ['style']);
});

test('卡内导航按原入口返回，重置草稿须确认，隐藏或过期确认不触发通知', async () => {
  const ui = await createInlineView(() => assert.fail('子卡不得代为通知'));
  ui.view.prepare({ back: '返回工作项概览', location: '模块制作 · 商店 · V4' });
  ui.view.open(sketch('old'), 'review');
  const original = ui.frame;
  const reset = ui.find('workshop-reset-draft');
  const preview = ui.find('workshop-draft-check');
  const confirm = ui.find('workshop-confirm-draft');
  const cancel = preview.children[1];
  assert.equal(reset.hidden, true);
  assert.equal(ui.back.textContent, '返回工作项概览');
  assert.equal(ui.find('workshop-review-location').textContent, '模块制作 · 商店 · V4');
  assert.equal(ui.find('workshop-review-bar').revealed, true);
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  assert.equal(reset.hidden, false);
  await reset.dispatch('click');
  assert.equal(preview.hidden, false);
  assert.equal(cancel.focused, true);
  await preview.dispatch('keydown', { key: 'Escape' });
  await confirm.dispatch('click');
  assert.equal(ui.frame, original);
  assert.deepEqual(ui.draftResets, []);
  await reset.dispatch('click');
  await confirm.dispatch('click');
  assert.equal(original.removed, true);
  assert.notEqual(ui.frame, original);
  assert.equal(ui.frame.srcdoc, original.srcdoc);
  assert.equal(preview.hidden, true);
  assert.equal(reset.hidden, true);
  assert.equal(ui.back.textContent, '返回工作项概览');
  await ui.send({ id: 10, method: 'tools/call', params: { name: 'submit_stage5_review' } }, original.contentWindow);
  assert.equal(ui.messages.length, 1);
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  await reset.dispatch('click');
  const draft = ui.frame;
  ui.back.dispatch('click');
  assert.equal(draft.hidden, true);
  await confirm.dispatch('click');
  assert.equal(ui.frame, draft);
  assert.notEqual(draft.removed, true);
  assert.equal(ui.closes(), 1);
  assert.equal(ui.root.hidden, false);
  ui.view.open(sketch('old'), 'review');
  assert.equal(ui.frame, draft);
  assert.equal(preview.hidden, true);
  assert.equal(ui.back.textContent, '返回阶段详情');
  assert.deepEqual(ui.draftResets, [{ workItemPath: 'work.json', reviewId: 'review', action: 'reset' }]);
});

test('内嵌审阅不能请求重启工坊，拒绝后仍可操作原草稿', async () => {
  const calls = [];
  const ui = await createInlineView((...args) => calls.push(args));
  ui.view.open(sketch('draft'), 'original-entry');
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  for (const args of [{}, { editorId: 'draft', token: 'draft-token' }]) {
    await ui.send({ id: 1, method: 'workshop/restart', params: args });
    assert.match(ui.messages.at(-1).error.message, /当前操作不可用/);
  }
  assert.deepEqual(calls, []);
  assert.equal(ui.find('workshop-reset-draft').hidden, false);
});

test('放弃模块草稿沿用原工作项和入口，不带缓存前缀，也不读取子卡伪造的目标', async () => {
  const calls = [];
  const ui = await createInlineView((...args) => calls.push(args));
  const owner = { stageId: 'scene-production', projectId: 'p', path: 'work.json', reviewRound: 'r1', visualStage: 'V4' };
  ui.view.prepare({ workItemPath: 'other.json' }, owner);
  ui.view.open(sketch('draft'), 'original-entry');
  await ui.send({ method: 'ui/notifications/initialized' });
  const params = { reviewId: 'other', workItemPath: 'other.json', text: '草稿', files: ['附件'] };
  await ui.send({ id: 1, method: 'tools/call', params: { name: 'prepare_workshop_draft_reset', arguments: params } });
  assert.match(ui.messages.at(-1).error.message, /工坊统一发送/u);
  assert.deepEqual(calls, []);
  await ui.send({ method: 'ui/notifications/workshop-editing', params });
  ui.view.leave();
  ui.view.prune([]);
  ui.find('workshop-review-actions').children[1].dispatch('click');
  assert.deepEqual(ui.draftResets, []);
  ui.find('workshop-reset-draft').dispatch('click');
  await ui.find('workshop-confirm-draft').dispatch('click');
  assert.deepEqual(ui.draftResets, [{ workItemPath: owner.path, reviewId: 'original-entry', action: 'discard' }]);
});

test('打开重置确认后原稿失效，旧确认不能代替用户放弃草稿', async () => {
  const ui = await createInlineView(() => assert.fail('核对旧稿不应触发提交'));
  ui.view.open(sketch('old'), 'review', async () => sketch('new', 'r2'));
  const draft = ui.frame;
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  const reset = ui.find('workshop-reset-draft');
  const confirm = ui.find('workshop-confirm-draft');
  reset.dispatch('click');
  assert.equal(ui.find('workshop-draft-check').hidden, false);
  await ui.view.reconnect();
  assert.equal(ui.find('workshop-draft-check').hidden, true);
  assert.equal(reset.textContent, '放弃草稿');
  await confirm.dispatch('click');
  assert.equal(ui.frame, draft);
  assert.notEqual(draft.removed, true);
  assert.deepEqual(ui.draftResets, []);
  reset.dispatch('click');
  await confirm.dispatch('click');
  assert.equal(draft.removed, true);
  assert.deepEqual(ui.draftResets, [{ workItemPath: 'work.json', reviewId: 'review', action: 'discard' }]);
});

test('已发出写入的草稿不能依据初始快照清空或绕过回执', async () => {
  let resolve;
  const ui = await createInlineView(() => new Promise((done) => { resolve = done; }));
  ui.view.open(sketch('current'), 'review');
  const before = ui.frame;
  await ui.send({ method: 'ui/notifications/initialized' });
  await ui.send({ method: 'ui/notifications/workshop-editing' });
  const reset = ui.find('workshop-reset-draft');
  reset.dispatch('click');
  const request = ui.send({ id: 1, method: 'tools/call', params: { name: 'submit_stage2_review', arguments: {} } });
  assert.equal(reset.hidden, true);
  assert.equal(ui.view.leave(), false);
  await ui.find('workshop-confirm-draft').dispatch('click');
  assert.equal(ui.frame, before);
  resolve({ structuredContent: { decision: 'APPROVED' } });
  await request;
  assert.equal(reset.hidden, true);
  assert.equal(ui.view.leave(), true);
  assert.equal(before.removed, true);
  assert.deepEqual(ui.draftResets, []);
});

test('同一编辑器换稿或返回已决定结果时释放未填写的预览', async () => {
  const ui = await createInlineView(() => assert.fail('不得提交'));
  for (const revised of [sketch('same', 'r2'), { ...sketch('same'), snapshot: { ...sketch('same').snapshot, decision: 'APPROVED' } }]) {
    ui.view.open(sketch('same'), 'same');
    const original = ui.frame;
    await ui.send({ method: 'ui/notifications/initialized' });
    ui.view.leave();
    ui.view.open(revised, 'same');
    assert.notEqual(ui.frame, original);
    assert.equal(original.removed, true);
    ui.view.leave();
  }
});

test('计算数值和选择参考仍可重置，已保存的模型或已确认的审阅不能清空', async () => {
  const calls = [];
  const ui = await createInlineView(async (_method, params) => {
    calls.push(params.arguments.name);
    return { structuredContent: {} };
  });
  const reset = ui.find('workshop-reset-draft');
  let id = 0;
  /** 模拟卡片初始化并发生本地输入。 */
  async function edit(snapshot) {
    ui.view.open({ html: '<main>预览</main>', snapshot: { editorSession: 'current', token: 'draft', ...snapshot } }, 'tool');
    await ui.send({ method: 'ui/notifications/initialized' });
    await ui.send({ method: 'ui/notifications/workshop-editing' });
  }
  await edit({ modelRevision: 'one' });
  for (const name of ['preview_game_balance', 'suggest_game_balance_model', 'save_game_balance_model']) {
    await ui.send({ id: ++id, method: 'tools/call', params: { name, arguments: { token: 'draft' } } });
    assert.equal(reset.hidden, name === 'save_game_balance_model');
  }
  await edit({ decision: 'NOT_REQUIRED', sketches: [{}] });
  assert.equal(reset.hidden, false);
  await edit({ decision: 'APPROVED' });
  assert.equal(reset.hidden, true);
  await edit({ decision: 'NOT_REQUIRED' });
  assert.equal(reset.hidden, true);
  assert.deepEqual(calls, ['preview_game_balance', 'suggest_game_balance_model', 'save_game_balance_model']);
});

test('按需读取的模块可在概览与详情之间恢复草稿，同名记录、阶段或工作项轮次变化不能串用', async () => {
  const ui = await createInlineView(() => assert.fail('草稿不产生写入'));
  const owner = { stageId: 'scene-production', path: 'work/shop.json', projectId: 'shop',
    reviewRound: 'first', visualStage: 'V4', state: 'REVIEW' };
  const other = { ...owner, path: 'work/orders.json' };
  /** 真实总览只包含模块轮次，未在当前进程送审的卡片需在打开时重新读取。 */
  async function enter(module, label) {
    ui.view.prepare({ back: label }, module);
    ui.view.open(sketch(module.path), 'review');
    await ui.send({ method: 'ui/notifications/initialized' });
    await ui.send({ method: 'ui/notifications/workshop-editing' });
    return ui.frame;
  }
  const original = await enter(owner, '返回工作项概览');
  ui.back.dispatch('click');
  ui.view.prune([], [owner, other]);
  const sibling = await enter(other, '返回工作项概览');
  assert.notEqual(sibling, original);
  ui.back.dispatch('click');
  assert.equal(await enter(owner, '返回阶段详情'), original);
  assert.equal(ui.back.textContent, '返回阶段详情');
  ui.back.dispatch('click');
  ui.view.prune([], [{ ...owner, reviewRound: 'second' }, other]);
  assert.notEqual(original.removed, true);
  assert.notEqual(sibling.removed, true);
  ui.view.prune([], [{ ...other, state: 'COMPLETE' }]);
  assert.notEqual(sibling.removed, true);
  const buttons = ui.find('workshop-review-actions').children.slice(1);
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every((button) => button.textContent.includes('失效')));
});

test('占用标记按核验后的审阅范围和沙箱分别释放，拒绝无绑定的会话', async () => {
  const sessions = createWorkshopCardSessions();
  const id = sessions.register({ uri: 'ui://app/stage1-concept-review.html', snapshot: {},
    scope: { inlineReview: true, token: 'bound' } });
  assert.throws(() => sessions.setEditing(id, true, 'a'), /核对/);
  Object.assign(sessions.getSession(id), { projectPath: 'project', workItemPath: 'work.json', reviewId: 'review' });
  assert.throws(() => sessions.setEditing(id, 'true', 'a'), /核对/);
  assert.throws(() => sessions.setEditing(id, true, 'x'.repeat(65)), /核对/);
  for (const draftId of ['a', 'b', 'b']) assert.deepEqual(sessions.setEditing(id, true, draftId), { editing: true });
  sessions.setEditing(id, false, 'a');
  assert.equal(sessions.hasEditing('project', 'work.json'), true);
  assert.equal(sessions.hasEditing('project', 'work.json', 'review'), true);
  assert.equal(sessions.hasEditing('other', 'work.json', 'review'), false);
  assert.equal(sessions.hasEditing('project', 'other', 'review'), false);
  assert.equal(sessions.hasEditing('project', 'work.json', 'other'), false);
  sessions.setEditing(id, false, 'b');
  assert.equal(sessions.hasEditing('project', 'work.json'), false);
  sessions.setEditing(id, true, 'c');
  await sessions.close();
  assert.equal(sessions.hasEditing('project', 'work.json'), false);
});

test('编辑后同稿重连只转移占用，正式决定或换稿保留旧窗口，明确放弃后才移除', async () => {
  for (const change of ['decision', 'replace']) {
    const calls = [];
    const ui = await createInlineView(async (method) => { calls.push(method); return {}; });
    ui.view.open(sketch('old'), 'item', async () => sketch('renewed'));
    const frame = ui.frame;
    await ui.send({ method: 'ui/notifications/initialized' });
    assert.deepEqual(ui.editingCalls, []);
    await ui.send({ method: 'ui/notifications/workshop-editing', params: { text: '草稿', files: ['附件'] } });
    await ui.view.reconnect();
    const { draftId } = ui.editingCalls[0];
    assert.deepEqual(ui.editingCalls, [
      { editorId: 'old', editing: true, draftId }, { editorId: 'old', editing: false, draftId },
      { editorId: 'renewed', editing: true, draftId },
    ]);
    assert.equal(ui.frame, frame);
    if (change === 'decision') {
      ui.view.leave();
      ui.view.prune([{ id: 'item', decision: 'APPROVED' }]);
    } else {
      ui.view.open(sketch('new', 'r2'), 'item');
      assert.notEqual(ui.frame, frame);
    }
    assert.deepEqual(ui.editingCalls.at(-1), { editorId: 'renewed', editing: false, draftId });
    const shelf = ui.find('workshop-review-actions');
    assert.equal(shelf.hidden, false);
    assert.match(shelf.children[1].textContent, /失效/);
    shelf.children[1].dispatch('click');
    assert.equal(ui.frame, frame);
    assert.match(ui.find('workshop-review-location').textContent, /不能提交/);
    for (const method of ['tools/call', 'workshop/deliver', 'ui/message']) {
      await ui.send({ id: 1, method, params: { name: 'submit_stage5_review' } });
      assert.match(ui.messages.at(-1).error.message, /仅供查看/);
    }
    assert.deepEqual(calls, []);
    ui.find('workshop-reset-draft').dispatch('click');
    assert.notEqual(frame.removed, true);
    await ui.find('workshop-confirm-draft').dispatch('click');
    assert.equal(frame.removed, true);
    assert.equal(shelf.hidden, true);
  }
});

test('已编辑的隐藏窗口不受三张预览上限影响，普通刷新后仍可按原稿身份继续', async () => {
  const ui = await createInlineView(() => assert.fail('不得提交'));
  const frames = [];
  const first = sketch('same');
  Object.assign(first.snapshot, { stage: 'V4', kind: 'runtime-acceptance' });
  for (let index = 0; index < 6; index++) {
    ui.view.open(index === 0 ? first : sketch('same'), String(index));
    await ui.send({ method: 'ui/notifications/initialized' });
    await ui.send({ method: 'ui/notifications/workshop-editing' });
    frames.push(ui.frame);
    ui.view.leave();
  }
  ui.view.prune(frames.map((_, index) => ({ id: String(index), decision: 'PENDING', openable: true })));
  assert.equal(new Set(ui.editingCalls.map((row) => row.draftId)).size, 6);
  assert.ok(frames.every((frame) => frame.hidden && !frame.removed));
  const shelf = ui.find('workshop-review-actions');
  assert.equal(shelf.children.length, 7);
  shelf.children[1].dispatch('click');
  assert.equal(ui.frame, frames[0]);
  ui.view.leave();
  ui.view.open(first, '0');
  assert.equal(ui.frame, frames[0]);
  // 同一会话复用草稿时，新增和解除工程警示都要传给原窗口。
  for (const deliveryWarning of ['工程已变更', undefined]) {
    ui.view.open({ ...first, snapshot: { ...first.snapshot, deliveryWarning } }, '0');
    assert.equal(ui.frame, frames[0]);
    assert.equal(ui.messages.at(-1).method, 'ui/notifications/workshop-reconnected');
    assert.equal(ui.messages.at(-1).params.deliveryWarning, deliveryWarning);
  }
  ui.find('workshop-reset-draft').dispatch('click');
  await ui.find('workshop-confirm-draft').dispatch('click');
  assert.equal(frames[0].removed, true);
  assert.deepEqual(ui.editingCalls.at(-1), { ...ui.editingCalls[0], editing: false });
});

/** 模拟子卡点击失败按钮旁的修复入口，只回传失败请求的编号。 */
async function requestRepair(ui, id = 1, source) {
  await ui.send({ method: 'ui/notifications/workshop-repair', params: { id } }, source);
  return !ui.find('workshop-repair-form').hidden;
}

/** 不同沙箱可使用相同请求编号，必须各自收到失败回执后才允许展开说明。 */
async function failReview(ui, entry = 'original-entry', local = false) {
  ui.view.open(sketch(entry), entry);
  await ui.send({ method: 'ui/notifications/initialized' });
  assert.equal(await requestRepair(ui), false);
  await ui.send({ id: 1, method: 'tools/call', params: { name: 'submit_stage5_review',
    arguments: { token: entry + '-token', feedback: '不能带出的意见' } } });
  const reply = ui.messages.at(-1);
  assert.ok(reply.error || reply.result?.isError);
  assert.equal(Boolean(reply.workshopRepair), !local);
}

/** 只模拟业务失败，消息回执由各用例控制。 */
async function openRepair(onMessage) {
  const ui = await createInlineView((method, params) => method === 'tools/call'
    ? { isError: true, content: [{ type: 'text', text: '提交失败' }] } : onMessage(method, params));
  await failReview(ui);
  assert.equal(await requestRepair(ui), true);
  return ui;
}

/** 通过真实子卡提交桥制造占用错误，区分父卡入口、缓存键和不可信的子卡实参。 */
test('提交失败后请求修复只发送脱敏定位，不重发决定或释放原草稿', async () => {
  for (const reason of ['EBUSY: resource busy or locked', 'Work Item 正被其他控制器修改，请重试']) {
    let finish;
    const calls = [];
    const reviewed = [];
    const ui = await createInlineView((method, params) => {
      calls.push(plain({ method, params }));
      if (method === 'tools/call') return new Promise((resolve) => { finish = resolve; });
      return {};
    }, undefined, (id) => reviewed.push(id));
    const owner = { stageId: 'scene-production', path: 'work.json', projectId: 'private-project',
      reviewRound: 'private-round', visualStage: 'V4' };
    ui.view.prepare({ workItemPath: owner.path }, owner);
    ui.view.open(sketch('private-session'), 'original-entry');
    const frame = ui.frame;
    await ui.send({ method: 'ui/notifications/initialized' });
    await ui.send({ method: 'ui/notifications/workshop-editing' });
    assert.ok(!ui.find('workshop-review-bar').children.some(node => node.className === 'workshop-request-repair'));
    const send = ui.find('workshop-repair-send');
    assert.equal(send.textContent, '发送给 Codex');
    const pending = ui.send({ id: 1, method: 'tools/call', params: { name: 'submit_stage5_review',
      arguments: { token: 'private-session-token', workItemPath: 'forged.json', reviewId: 'forged-entry',
        feedback: '私密草稿', files: ['内部附件.png'] } } });
    assert.equal(await requestRepair(ui), false);
    send.dispatch('click');
    assert.equal(calls.length, 1);
    finish({ isError: true, content: [{ type: 'text', text: reason + '：原始错误路径.log' }] });
    await pending;
    assert.equal(ui.messages.at(-1).result.isError, true);
    assert.equal(ui.messages.at(-1).workshopRepair, true);
    assert.equal(await requestRepair(ui, 2), false);
    assert.equal(await requestRepair(ui, 1, {}), false);
    assert.equal(await requestRepair(ui), true);
    assert.equal(calls.length, 1);
    await send.dispatch('click');
    assert.deepEqual(calls.map(({ method }) => method), ['tools/call', 'ui/message']);
    assert.equal(calls[0].params.arguments.name, 'submit_stage5_review');
    const { params } = calls[1];
    const text = params.content[0].text;
    assert.deepEqual(params, { role: 'user', content: [{ type: 'text', text }] });
    assert.match(text, /^请优先修复.*验证/);
    const scope = JSON.parse(text.slice(text.indexOf('{')));
    assert.equal(scope.workItemPath, owner.path);
    assert.equal(scope.reviewId, 'original-entry');
    assert.match(scope.failure, /占用/);
    assert.doesNotMatch(text, /private-|forged|私密草稿|内部附件|原始错误路径|peach/);
    assert.match(ui.find('workshop-repair-status').textContent, /已发送/);
    assert.deepEqual(reviewed, []);
    assert.deepEqual(ui.draftResets, []);
    assert.deepEqual(ui.editingCalls.map(({ editing }) => editing), [true]);
    assert.equal(ui.view.blocksRefresh({ reviewed: { id: 'original-entry' } }), true);
    assert.equal(ui.frame, frame);
    assert.ok(!frame.removed && !frame.hidden);
  }
});

/** 未识别的故障也可求助，用户单独填写的现象才可随定位发送。 */
test('其他故障可补充描述，取消后不会发送或误触发旧确认', async () => {
  const calls = [];
  const ui = await createInlineView(async (method, params) => {
    calls.push(plain({ method, params }));
    if (method === 'tools/call') throw new Error('未知异常 private-error.log');
    return {};
  });
  await failReview(ui, 'draft');
  assert.ok(ui.messages.at(-1).error);
  const detail = ui.find('workshop-repair-detail');
  const send = ui.find('workshop-repair-send');
  assert.equal(await requestRepair(ui), true);
  detail.value = '尚未确认的说明';
  ui.find('workshop-repair-cancel').dispatch('click');
  await send.dispatch('click');
  assert.deepEqual(calls.map(({ method }) => method), ['tools/call']);
  assert.equal(await requestRepair(ui), true);
  const description = '点击确认后一直转圈，返回再打开也一样。';
  detail.value = description;
  await send.dispatch('click');
  assert.deepEqual(calls.map(({ method }) => method), ['tools/call', 'ui/message']);
  const text = calls[1].params.content[0].text;
  const scope = JSON.parse(text.slice(text.indexOf('{')));
  assert.equal(scope.detail, description);
  assert.ok(scope.failure);
  assert.doesNotMatch(text, /文件占用|遗留锁|强制解锁/);
  assert.doesNotMatch(scope.failure, /占用/);
  assert.doesNotMatch(text, /private-error|draft-token|不能带出的意见|尚未确认的说明/);
});

/** 手动控制消息回执，确保重复点击以及上一张卡的迟到答复都不会改变当前卡。 */
test('请求修复发送中防重，切卡后忽略旧回执', async () => {
  const receipts = [];
  const ui = await openRepair(() => new Promise((resolve) => receipts.push(resolve)));
  const first = ui.frame.contentWindow;
  const status = ui.find('workshop-repair-status');
  const send = ui.find('workshop-repair-send');
  const detail = ui.find('workshop-repair-detail');
  detail.value = '第一张卡的现象';
  const pending = send.dispatch('click');
  assert.equal(send.disabled, true);
  await requestRepair(ui);
  send.dispatch('click');
  assert.equal(receipts.length, 1);
  assert.equal(ui.view.leave(), true);
  await failReview(ui, 'second');
  assert.equal(await requestRepair(ui, 1, first), false);
  assert.equal(await requestRepair(ui), true);
  assert.ok(!detail.value);
  detail.value = '第二张卡的现象';
  const before = [status.hidden, status.textContent];
  receipts[0]({});
  await pending;
  assert.deepEqual([status.hidden, status.textContent], before);
  assert.equal(detail.value, '第二张卡的现象');
  assert.equal(send.disabled, false);
});

/** 明确拒绝可由用户再次发起，连接超时不能直接推断未送达。 */
test('请求修复遭拒可重试，回执未知时提示先核对对话', async () => {
  const calls = [];
  const ui = await openRepair(async (method) => {
    calls.push(method);
    if (calls.length === 1) return { isError: true };
    throw new Error('连接超时');
  });
  const status = ui.find('workshop-repair-status');
  const send = ui.find('workshop-repair-send');
  const detail = ui.find('workshop-repair-detail');
  detail.value = '预览无法打开';
  await send.dispatch('click');
  assert.equal(ui.find('workshop-repair-form').hidden, false);
  assert.equal(send.disabled, false);
  assert.equal(detail.value, '预览无法打开');
  assert.doesNotMatch(status.textContent, /已发送/);
  await send.dispatch('click');
  assert.match(status.textContent, /核对/);
  assert.equal(send.disabled, false);
  assert.equal(detail.value, '预览无法打开');
  assert.deepEqual(calls, ['ui/message', 'ui/message']);
});

/** 断连时允许用户自行复制最新说明，取消后旧按钮不能再读取表单。 */
test('工坊断连后手动复制修复请求，不重发消息', async () => {
  const calls = [];
  const ui = await openRepair(async (method) => {
    calls.push(method);
    throw new Error('工坊连接已中断');
  });
  const copy = ui.find('workshop-repair-copy');
  assert.equal(copy.textContent, '复制修复请求');
  assert.equal(copy.hidden, true);
  await ui.find('workshop-repair-send').dispatch('click');
  assert.equal(copy.hidden, false);
  assert.deepEqual(ui.copied, []);
  ui.find('workshop-repair-detail').value = '切回页面后仍无法提交';
  await copy.dispatch('click');
  const [text] = ui.copied;
  assert.match(text, /^请优先修复.*验证/);
  const scope = JSON.parse(text.slice(text.indexOf('{')));
  assert.equal(scope.reviewId, 'original-entry');
  assert.equal(scope.detail, '切回页面后仍无法提交');
  ui.find('workshop-repair-cancel').dispatch('click');
  await copy.dispatch('click');
  assert.equal(ui.copied.length, 1);
  assert.deepEqual(calls, ['ui/message']);
});

test('后台读取失败不会替换先前操作按钮对应的故障', async () => {
  const ui = await createInlineView((_, params) => ({ isError: true, content: [{ type: 'text',
    text: params.arguments.name === 'submit_stage5_review' ? 'EBUSY' : 'ENOENT' }] }));
  await failReview(ui);
  await ui.send({ id: 2, method: 'tools/call', params: { name: 'read_stage5_review_image' } });
  assert.equal(await requestRepair(ui, 1), true);
  assert.match(ui.find('workshop-repair-summary').textContent, /提交审阅.*占用/);
});

/** 重试在途或已成功时，旧错误旁残留的入口不得再发起修复。 */
test('提交重试中及成功后拒绝旧故障编号', async () => {
  let finish;
  let attempts = 0;
  const ui = await createInlineView(() => ++attempts === 1 ? { isError: true }
    : new Promise((resolve) => { finish = resolve; }));
  await failReview(ui);
  const pending = ui.send({ id: 2, method: 'tools/call', params: { name: 'submit_stage5_review' } });
  assert.equal(await requestRepair(ui), false);
  finish({ structuredContent: { decision: 'APPROVED' } });
  await pending;
  assert.equal(await requestRepair(ui), false);
  assert.equal(attempts, 2);
});

/** 模拟直接派发点击事件，验证只读草稿和本机编辑器不会越过界面限制发消息。 */
test('失效草稿与本机编辑器无法请求修复', async () => {
  for (const local of [false, true]) {
    const calls = [];
    const ui = await createInlineView(async (method) => { calls.push(method); return { isError: true }; });
    if (local) await ui.window.workshopCardClient.request(async () => ({ hostInfo: { name: 'App 制作工坊' } }), 'ui/initialize', {});
    await failReview(ui, 'entry', local);
    if (!local) {
      ui.view.leave();
      ui.view.prune([]);
      ui.find('workshop-review-actions').children[1].dispatch('click');
      assert.match(ui.find('workshop-review-location').textContent, /不能提交/);
    }
    assert.equal(await requestRepair(ui), false);
    await ui.find('workshop-repair-send').dispatch('click');
    assert.deepEqual(calls, ['tools/call']);
  }
});
