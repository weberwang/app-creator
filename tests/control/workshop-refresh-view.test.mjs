import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
const shell = await readFile(new URL('workshop-review-shell.js', assets), 'utf8');
const inline = await readFile(new URL('workshop-inline-review.js', assets), 'utf8');
const workshop = await readFile(new URL('app-workshop.html', assets), 'utf8');
const overview = await readFile(new URL('workshop-stage-overview.html', assets), 'utf8');

/** 只驱动正式视图的工具调用和事件，不使用真实计时器或启动面板服务。 */
function mount(initial = {}) {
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
      setAttribute() {}, querySelector() { return null; },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      before(node) { this.previous = node; }, after(node) { this.next = node; }, remove() { this.isConnected = false; },
    };
  }
  /** 所有脚本共享同一组工坊控件。 */
  const get = (id) => nodes.get(id) ?? nodes.set(id, element()).get(id);
  const document = { ...element(), getElementById: get, createElement: element };
  const window = { ...element(), crypto: webcrypto, workshopCardClient: { open(value) { receipts.push(value.continuationReceipt); } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
  const context = createContext({ window, document, mountPlatformRelease() {} });
  runInContext(shell, context);
  runInContext(inline, context);
  for (const asset of [overview, workshop]) {
    for (const [, script] of asset.matchAll(/<script>([\s\S]*?)<\/script>/gu)) runInContext(script, context);
  }
  const snapshot = { editorSession: 'editor', refreshRevision: 0, workItems: [], stages: [{ id: 'release', label: '发布' }], ...initial };
  const stageReads = [];
  const latest = { ...snapshot };
  /** 仅模拟刷新与原卡恢复，不允许发送、确认或新开工坊。 */
  async function callTool(name, args) {
    if (name === 'open_workshop_inline_review') {
      opens.push(args);
      return { html: '<html></html>', snapshot: { token: 'renewed', editorSession: 'renewed', reconnectKey: 'same' } };
    }
    if (name === 'read_workshop_refresh') return new Promise((resolve, reject) => reads.push({ ...args, resolve, reject }));
    if (name === 'read_app_workshop') {
      refreshes.push(args.workItemPath);
      // 模拟工具每次传回独立快照，后续磁盘变化不能提前改写页面已读的版本。
      return structuredClone(latest);
    }
    assert.equal(name, 'read_app_workshop_stage');
    stageReads.push(args.visualStage || args.stageId);
    if (args.stageId !== 'release') return { stageId: args.stageId, reviews: [], outputs: [] };
    return { stageId: 'release', platformRelease: { platforms: [{ id: 'app', requests: [{ id: 'done', status: 'completed' }] }] } };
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
  context.mountProjectWorkshop({ callTool, rawRequest: (...args) => bridge.request(...args), projectPath: 'D:/project', snapshot });
  /** 让已返回的读取及后续渲染全部完成。 */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { window, document, get, view, reads, refreshes, receipts, opens, timers, settle, stageReads, latest, bridge, send };
}

/** 在原卡视图中登记下一张可打开的审阅，模拟服务端发来明确定位。 */
function announceReview(ui, id, revision) {
  const stageId = 'commercial-initiation';
  ui.latest.stages = [{ id: stageId, label: '立项' }];
  ui.latest.reviewEntries = [{ id, title: '构想', stageId, kind: 'concept', decision: 'PENDING', openable: true }];
  ui.reads.at(-1).resolve({ revision, focusReviewId: id });
}

test('新送审直接接替未操作的旧卡，有输入时保留原窗口和最新送审位置', async () => {
  const ui = mount();
  const editing = [];
  ui.bridge.request = async (_, params) => { editing.push(params.arguments.editing); return {}; };
  ui.view.open({ html: '初稿', snapshot: { editorSession: 'child' } }, 'first');
  await ui.send('ui/notifications/initialized');
  announceReview(ui, 'second', 1);
  await ui.settle();
  assert.deepEqual(ui.opens.map((row) => row.reviewId), ['second']);
  await ui.send('ui/notifications/initialized');
  await ui.send('ui/notifications/workshop-editing');
  announceReview(ui, 'third', 2);
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(ui.view.active, true);
  const back = ui.get('workshop-preview').next.children[0];
  assert.match(back.textContent, /有新审阅/);
  back.emit('click');
  await ui.settle();
  assert.deepEqual(ui.opens.map((row) => row.reviewId), ['second', 'third']);
  assert.deepEqual(editing, [true, false]);
  const shelf = ui.get('workshop-preview').next.previous;
  assert.equal(shelf.hidden, false);
  assert.match(shelf.children[1].textContent, /失效/);
});

test('聊天更新当前审阅时明确提示用户，返回刷新后已办结的草稿仍可查看', async () => {
  const ui = mount({ stageStamp: 'before' });
  ui.bridge.request = async () => ({});
  ui.view.open({ html: '草稿', snapshot: { editorSession: 'old', reconnectKey: 'key', token: 'token' } }, 'item');
  const panel = ui.get('workshop-preview').next;
  const frame = panel.children.at(-1);
  await ui.send('ui/notifications/initialized');
  await ui.send('ui/notifications/workshop-editing');
  ui.latest.stageStamp = 'after';
  ui.latest.reviewEntries = [{ id: 'item', decision: 'APPROVED' }];
  ui.reads[0].resolve({ revision: 1, stageStamp: 'after' });
  await ui.settle();
  const back = panel.children[0];
  assert.match(back.previous.children[1].textContent, /保留在本页/);
  assert.equal(ui.refreshes.length, 0);
  back.emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(frame.hidden, true);
  panel.previous.children[1].emit('click');
  assert.equal(frame.hidden, false);
  assert.equal(frame.isConnected, true);
  assert.match(back.previous.children[1].textContent, /不能提交/);
});

test('决定落盘和新送审早于发送完成，发送失败保留子卡，成功重试后自动进入最新稿', async () => {
  const ui = mount();
  ui.view.open({ html: '原稿', snapshot: { editorSession: 'child' } }, 'first');
  await ui.send('ui/notifications/initialized');
  ui.bridge.request = async () => ({ structuredContent: { decision: 'REJECTED', workshopContinuation: { requestId: 'next' } } });
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  ui.reads.at(-1).resolve({ revision: 1, stageStamp: 'recorded' });
  await ui.settle();
  announceReview(ui, 'second', 2);
  await ui.settle();
  assert.equal(ui.refreshes.length, 0);
  ui.window.workshopCardClient.deliver = async () => ({ error: '发送失败' });
  await ui.send('workshop/deliver', {});
  await ui.settle();
  assert.equal(ui.view.active, true);
  assert.equal(ui.refreshes.length, 0);
  ui.window.workshopCardClient.deliver = async () => ({ state: { status: 'waiting' } });
  await ui.send('workshop/deliver', {});
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.deepEqual(ui.opens.map((row) => row.reviewId), ['second']);
  assert.equal(ui.timers.size, 0);
});

test('实体交接成功后收到独立审阅记录变化，原工坊无需手动返回即可刷新', async () => {
  const ui = mount({ stageStamp: 'before' });
  ui.view.open({ html: '实体', snapshot: { editorSession: 'child' } }, 'entity');
  await ui.send('ui/notifications/initialized');
  ui.bridge.request = async () => ({});
  await ui.send('ui/message', { role: 'user' });
  ui.latest.stageStamp = 'after';
  ui.reads.at(-1).resolve({ revision: 1, stageStamp: 'after' });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(ui.view.active, false);
  assert.equal(ui.opens.length, 0);
});

test('重启通知自动回到原待审项，没有用户点击，也不触发提交或打开新工坊', async () => {
  const ui = mount({ focusReviewId: 'pending', reviewEntries: [{ id: 'pending', workItemPath: 'work.json', openable: true }] });
  assert.equal(ui.reads[0].projectPath, 'D:/project');
  ui.reads[0].resolve({ revision: 1, reconnected: true });
  await ui.settle();
  assert.equal(ui.view.active, true);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.opens)), [{ projectPath: 'D:/project', editorId: 'editor', workItemPath: 'work.json', reviewId: 'pending' }]);
  assert.equal(ui.refreshes.length, 0);
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.reads[1].revision, 1);
});

test('刷新和断线恢复不以旧快照的失效焦点重开审阅', async () => {
  const entry = { id: 'old', stageId: 'release', workItemPath: 'work.json', title: '旧候选',
    openable: true, decision: 'PENDING', sourceChanged: true };
  const ui = mount({ focusReviewId: entry.id, reviewEntries: [entry] });
  ui.reads[0].resolve({ revision: 1, reconnected: true, focusReviewId: entry.id });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(ui.view.active, false);
  assert.equal(ui.opens.length, 0);
  assert.equal(ui.stageReads.length, 0);
});

test('原卡仅在收到更新版本时刷新一次，重开后旧卡停止监听', async () => {
  const ui = mount();
  assert.equal(ui.reads[0].editorId, 'editor');
  assert.equal(ui.reads[0].revision, 0);
  for (const revision of [0, 1, 1, 0]) {
    const count = ui.reads.length;
    const previous = ui.reads.at(-1).revision;
    ui.reads.at(-1).resolve({ revision, workItemPath: 'work.json' });
    await ui.settle();
    if (revision <= previous) {
      assert.equal(ui.reads.length, count);
      ui.window.emit('focus');
    }
    assert.equal(ui.reads.length, count + 1);
    await ui.settle();
    assert.equal(ui.timers.size, 0);
  }
  assert.deepEqual(ui.refreshes, ['work.json']);
  assert.equal(ui.reads.at(-1).revision, 1);
  ui.reads.at(-1).resolve({ revision: 2, retired: true });
  await ui.settle();
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.refreshes.length, 1);
});

test('编辑中保留原窗口，返回时合并多次送审和原有返回刷新', async () => {
  const ui = mount();
  ui.view.open({ html: '<html>草稿</html>', snapshot: { editorSession: 'child' } }, 'draft');
  for (const revision of [1, 2]) {
    ui.reads.at(-1).resolve({ revision, workItemPath: 'work-' + revision });
    await ui.settle();
    assert.equal(ui.timers.size, 0);
  }
  assert.equal(ui.view.active, true);
  assert.equal(ui.refreshes.length, 0);
  ui.get('workshop-preview').next.children[0].emit('click');
  await ui.settle();
  assert.deepEqual(ui.refreshes, ['work-2']);
  assert.equal(ui.timers.size, 0);
});

test('同版心跳只续订，不重开审阅、刷新阶段或重复传递回执', async () => {
  const ui = mount();
  for (let i = 0; i < 3; i++) {
    ui.reads.at(-1).resolve({ revision: 0, heartbeat: true, focusReviewId: 'old', continuationReceipt: { requestId: 'old' } });
    await ui.settle();
    assert.equal(ui.reads.length, i + 2);
    assert.equal(ui.reads.at(-1).revision, 0);
  }
  assert.equal(ui.refreshes.length + ui.opens.length + ui.receipts.length + ui.stageReads.length, 0);
  assert.equal(ui.timers.size, 0);
  ui.reads.at(-1).resolve({ revision: 0, retired: true });
  await ui.settle();
  ui.window.emit('focus');
  assert.equal(ui.reads.length, 4);
});

test('插件断开时持续退避至 30 秒，心跳恢复后清除提示并重置退避，不覆盖业务消息', async () => {
  const ui = mount();
  const status = ui.get('workshop-connection');
  ui.get('workshop-notice').textContent = '请核对提交结果';
  for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    ui.reads.at(-1).reject(new Error('工坊插件连接断开'));
    await ui.settle();
    assert.deepEqual([...ui.timers.values()], [delay]);
    assert.match(status.textContent, /自动重试/);
    ui.timers.keys().next().value();
    assert.equal(ui.reads.at(-1).revision, 0);
  }
  ui.reads.at(-1).resolve({ revision: 0, heartbeat: true });
  await ui.settle();
  assert.equal(status.hidden, true);
  assert.equal(ui.get('workshop-notice').textContent, '请核对提交结果');
  assert.equal(ui.refreshes.length, 0);
  ui.reads.at(-1).reject(new Error('Transport closed'));
  await ui.settle();
  assert.deepEqual([...ui.timers.values()], [1000]);
  ui.timers.keys().next().value();
  ui.reads.at(-1).resolve({ revision: 1, stageStamp: 'changed' });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(ui.timers.size, 0);
});

test('未知错误保留三次重试机会，隐藏期间取消退避，重新可见时只恢复一条订阅', async () => {
  const ui = mount();
  for (const delay of [1000, 2000, 4000]) {
    ui.reads.at(-1).reject(new Error('项目无法读取'));
    await ui.settle();
    assert.deepEqual([...ui.timers.values()], [delay]);
    ui.timers.keys().next().value();
  }
  ui.reads.at(-1).reject(new Error('项目无法读取'));
  await ui.settle();
  assert.equal(ui.timers.size, 0);
  ui.window.emit('online');
  ui.reads.at(-1).reject(new Error('连接中断'));
  await ui.settle();
  assert.equal(ui.timers.size, 1);
  ui.document.hidden = true;
  ui.document.emit('visibilitychange');
  assert.equal(ui.timers.size, 0);
  ui.document.hidden = false;
  ui.document.emit('visibilitychange');
  ui.window.emit('online');
  ui.window.emit('focus');
  assert.equal(ui.reads.length, 6);
});

test('隐藏时等待，恢复可见后避开输入，恢复联网后重新订阅，销毁后忽略迟到事件', async () => {
  const ui = mount();
  ui.reads[0].reject(new Error('连接中断'));
  await ui.settle();
  assert.equal(ui.timers.size, 1);
  assert.equal(ui.reads.length, 1);
  ui.window.emit('online');
  ui.window.emit('focus');
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.reads.length, 2);
  ui.document.hidden = true;
  ui.document.emit('visibilitychange');
  ui.reads[1].resolve({ revision: 1 });
  await ui.settle();
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.refreshes.length, 0);
  ui.get('app-workshop').querySelector = () => ({});
  ui.document.hidden = false;
  ui.document.emit('visibilitychange');
  assert.equal(ui.refreshes.length, 0);
  ui.get('app-workshop').querySelector = () => null;
  assert.equal(ui.timers.size, 0);
  ui.get('app-workshop').emit('focusout');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  ui.window.emit('pagehide');
  ui.reads[2].resolve({ revision: 2 });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(ui.timers.size, 0);
});

test('原卡刷新须精确命中已经渲染的平台结果才发送回执，再次刷新不重发', async () => {
  const ui = mount();
  for (const platformRequestId of ['other', 'done']) {
    const editorSelection = { stageId: 'release', platformId: 'app', platformRequestId };
    ui.reads.at(-1).resolve({ revision: ui.reads.length, editorSelection, continuationReceipt: { platformRequestId } });
    await ui.settle();
    assert.equal(ui.timers.size, 0);
  }
  ui.get('workshop-refresh').emit('click');
  await ui.settle();
  assert.equal(ui.receipts.length, 1);
  assert.equal(ui.receipts[0].platformRequestId, 'done');
});

test('阶段变化跟随正在查看的当前阶段，不重开审阅，手动回看时保留所选阶段', async () => {
  const stages = ['commercial-initiation', 'requirements-scope', 'global-baseline'].map((id) => ({ id, label: id }));
  const current = { projectId: 'product', stageId: stages[0].id, path: 'project.json' };
  const ui = mount({ stages, current, stageStamp: 'start', selection: 'selected' });
  await ui.settle();
  ui.latest.current = { ...current, stageId: stages[1].id };
  ui.latest.stageStamp = 'second';
  ui.reads[0].resolve({ revision: 1, stageStamp: 'second' });
  await ui.settle();
  assert.deepEqual(ui.stageReads, [stages[0].id, stages[1].id]);
  assert.deepEqual(ui.refreshes, [current.path]);
  ui.get('workshop-stages').children[0].children[0].emit('click');
  await ui.settle();
  ui.latest.current = { ...current, stageId: stages[2].id };
  ui.latest.stageStamp = 'third';
  assert.equal(ui.timers.size, 0);
  ui.reads[1].resolve({ revision: 2, stageStamp: 'third' });
  await ui.settle();
  assert.equal(ui.stageReads.at(-1), stages[0].id);
  assert.deepEqual(ui.refreshes, [current.path, current.path]);
  assert.equal(ui.opens.length, 0);
});

test('原工坊绑定已完成的基础工程时跟随新模块，手动回看后不反复跳转', async () => {
  const stages = ['foundation-engineering', 'scene-production'].map((id) => ({ id, label: id }));
  const current = { projectId: 'project', path: 'base.json', stageId: stages[0].id, state: 'COMPLETE' };
  const ui = mount({ stages, current, selection: 'selected', stageStamp: 'before' });
  await ui.settle();
  ui.latest.stages = [{ ...stages[0], status: 'completed' }, { ...stages[1], status: 'current' }];
  ui.latest.workItems = [current, { ...current, path: 'home.json', stageId: stages[1].id, state: 'INTAKE', visualStage: 'V1' }];
  ui.latest.stageStamp = 'created';
  ui.reads[0].resolve({ revision: 1, stageStamp: 'created' });
  await ui.settle();
  assert.deepEqual(ui.stageReads, [stages[0].id, stages[1].id]);
  ui.get('workshop-stages').children[0].children[0].emit('click');
  await ui.settle();
  ui.latest.stageStamp = 'updated';
  ui.reads[1].resolve({ revision: 2, stageStamp: 'updated' });
  await ui.settle();
  assert.equal(ui.stageReads.at(-1), stages[0].id);
  assert.equal(ui.opens.length, 0);
});

test('手动读取已覆盖的阶段通知不会重复刷新，审阅中连续变化等返回后只刷新一次', async () => {
  const ui = mount({ stageStamp: 'initial' });
  ui.latest.stageStamp = 'manual';
  ui.get('workshop-refresh').emit('click');
  await ui.settle();
  ui.reads[0].resolve({ revision: 1, stageStamp: 'manual' });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  ui.view.open({ html: '<html>保留意见</html>', snapshot: { editorSession: 'child' } }, 'draft');
  for (const revision of [2, 3]) {
    assert.equal(ui.timers.size, 0);
    ui.reads.at(-1).resolve({ revision, stageStamp: String(revision) });
    await ui.settle();
  }
  assert.ok(ui.view.active);
  assert.equal(ui.refreshes.length, 1);
  ui.get('workshop-preview').next.children[0].emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 2);
  assert.equal(ui.opens.length, 0);
});

test('模块详情跟随当前视觉阶段，主动切回旧稿后不再跳转', async () => {
  const stageId = 'scene-production';
  const current = { path: 'module.json', stageId, visualStage: 'V1', projectId: 'project' };
  const ui = mount({ stages: [{ id: stageId, label: '模块' }], current, workItems: [current],
    editorSelection: { stageId, workItemPath: current.path, visualStage: 'V1' } });
  await ui.settle();
  ui.latest.workItems = [{ ...current, visualStage: 'V2' }];
  ui.reads[0].resolve({ revision: 1, stageStamp: 'second' });
  await ui.settle();
  assert.deepEqual(ui.stageReads, ['V1', 'V2']);
  ui.get('workshop-visual-tabs').children[0].emit('click');
  await ui.settle();
  assert.equal(ui.timers.size, 0);
  ui.latest.workItems = [{ ...current, visualStage: 'V2' }];
  ui.reads[1].resolve({ revision: 2, stageStamp: 'third' });
  await ui.settle();
  assert.deepEqual(ui.stageReads, ['V1', 'V2', 'V1', 'V1']);
});

test('重置表单打开时不覆盖输入，取消后无需定时检查即可消费通知', async () => {
  const current = { path: 'project.json', projectId: 'project', stageId: 'release',
    resetTargets: [{ id: 'release', label: '发布' }] };
  const ui = mount({ current, workItems: [current] });
  await ui.settle();
  ui.get('workshop-stage-reset').emit('click');
  assert.equal(ui.get('workshop-reset-panel').hidden, false);
  ui.reads[0].resolve({ revision: 1, stageStamp: 'changed' });
  await ui.settle();
  assert.equal(ui.timers.size + ui.refreshes.length, 0);
  ui.get('workshop-reset-cancel').emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
});

/** 运行项目外层入口，手动交错初始化和工具结果，避免真实宿主的消息时序影响测试。 */
async function projectPanel() {
  const template = await readFile(new URL('entity-review-panel.html', assets), 'utf8');
  const script = template.match(/<script>([\s\S]*?)<\/script>/u)[1].replace('/* PROJECT_WORKSHOP_VIEW */ false', 'true');
  const requests = [], mounts = [], receipts = [];
  const parent = { postMessage(message) { requests.push(message); } };
  const connection = { hidden: false };
  let receive;
  const window = {
    parent, setTimeout() {}, clearTimeout() {},
    addEventListener(type, handler) { if (type === 'message') receive = handler; },
    workshopCardClient: {
      request(raw, ...args) { return raw(...args); },
      open(snapshot) { receipts.push(snapshot); },
    },
  };
  const document = { getElementById(id) { return id === 'connection-status' ? connection : { addEventListener() {} }; } };
  runInContext(script, createContext({ window, document, createWorkshopEntityReview() {},
    mountProjectWorkshop({ snapshot }) { mounts.push(snapshot); } }));
  /** 只从受信父窗口投递标准协议消息。 */
  function deliver(data) { receive({ source: parent, data: { jsonrpc: '2.0', ...data } }); }
  return {
    connection, mounts, receipts, requests,
    /** 模拟宿主异步完成初始化。 */
    async ready() {
      deliver({ id: requests[0].id, result: {} });
      await new Promise((resolve) => setImmediate(resolve));
    },
    /** 复用回执和完整快照使用同一宿主通知。 */
    result(structuredContent, isError = false) {
      deliver({ method: 'ui/notifications/tool-result', params: { structuredContent, isError } });
    },
  };
}

test('复用回执先于初始化答复到达时保留原卡提示，后续完整快照只挂载一次', async () => {
  const panel = await projectPanel();
  const receipt = { reused: true, focusReviewId: 'x' };
  panel.result(receipt);
  assert.match(panel.connection.textContent, /原工坊|原卡片/u);
  await panel.ready();
  assert.equal(panel.connection.hidden, false);
  assert.match(panel.connection.textContent, /原工坊|原卡片/u);
  // 已完成握手的标签页也可能收到不含焦点信息的普通复用回执。
  panel.result({ reused: true });
  assert.match(panel.connection.textContent, /原工坊|原卡片/u);
  assert.deepEqual(panel.requests.map(({ method }) => method), ['ui/initialize', 'ui/notifications/initialized']);
  assert.equal(panel.mounts.length + panel.receipts.length, 0);

  const snapshot = { project: { path: 'D:/项目' }, stages: [], workItems: [], editorSession: 'active' };
  panel.result(snapshot);
  panel.result(receipt);
  panel.result({ ...snapshot, editorSession: 'later' });
  assert.equal(panel.connection.hidden, true);
  assert.deepEqual(panel.mounts, [snapshot]);
  assert.deepEqual(panel.receipts, [snapshot]);
});

test('无效快照和非布尔复用标记仍报错，后续完整项目可正常打开', async () => {
  const panel = await projectPanel();
  await panel.ready();
  // 每次先切回正常提示，防止沿用前一次报错而掩盖本次消息被忽略的问题。
  for (const [invalid, isError] of [[{}], [{ reused: 'true' }], [{ reused: true, workItems: [] }], [{ reused: true }, true]]) {
    panel.result({ reused: true });
    assert.match(panel.connection.textContent, /原工坊|原卡片/u);
    panel.result(invalid, isError);
    assert.match(panel.connection.textContent, /未能读取项目工作流/u);
  }
  const snapshot = { project: { path: 'D:/项目' }, stages: [], workItems: [] };
  panel.result(snapshot);
  assert.deepEqual(panel.mounts, [snapshot]);
  assert.equal(panel.connection.hidden, true);
});
