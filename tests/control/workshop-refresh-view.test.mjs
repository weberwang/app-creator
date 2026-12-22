import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { projectPanel } from './workshop-card-client-fixture.mjs';

const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
const scripts = await Promise.all(['workshop-card-actions.js', 'workshop-review-shell.js', 'workshop-inline-review.js', 'workshop-progress-actions.js']
  .map((file) => readFile(new URL(file, assets), 'utf8')));
const workshop = await readFile(new URL('app-workshop.html', assets), 'utf8');
const overview = await readFile(new URL('workshop-stage-overview.html', assets), 'utf8');

/** 只驱动正式视图的工具调用和事件，不使用真实计时器或启动面板服务。 */
function mount(initial = {}, host = {}, tools = {}) {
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
  // 模拟宿主加载卡片时静态注入的命令，与项目快照及聊天通道无关。
  get('workshop-restart-command').textContent = "& 'C:/Program Files/node.exe' 'D:/工坊/restart-workshop.mjs'";
  const window = { ...element(), crypto: webcrypto, workshopCardClient: { setDisconnected() {}, open(value) { receipts.push(value.continuationReceipt); } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; }, clearTimeout(fn) { timers.delete(fn); }, setInterval, clearInterval };
  const context = createContext({ window, document, setTimeout, clearTimeout, setInterval, clearInterval, mountPlatformRelease() {} });
  for (const script of scripts) runInContext(script, context);
  for (const asset of [overview, workshop]) {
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
  const updates = context.mountProjectWorkshop({ callTool, rawRequest: (...args) => bridge.request(...args), projectPath: 'D:/project', snapshot, ...host });
  /** 让已返回的读取及后续渲染全部完成。 */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { window, document, get, view, updates, reads, refreshes, receipts, opens, timers, settle, stageReads, latest, bridge, send };
}

/** 在原卡视图中登记下一张可打开的审阅，模拟服务端发来明确定位。 */
function announceReview(ui, id, revision) {
  const stageId = 'commercial-initiation';
  ui.latest.stages = [{ id: stageId, label: '立项' }];
  ui.latest.reviewEntries = [{ id, title: '构想', stageId, kind: 'concept', decision: 'PENDING', openable: true }];
  ui.updates.notice({ refreshEditorId: 'editor', refreshRevision: revision });
  ui.reads.at(-1).resolve({ revision, changed: true, focusReviewId: id });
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
  const location = back.previous.children.find((node) => node.className === 'workshop-review-location');
  assert.match(location.textContent, /保留在本页/);
  assert.equal(ui.refreshes.length, 0);
  back.emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(frame.hidden, true);
  panel.previous.children[1].emit('click');
  assert.equal(frame.hidden, false);
  assert.equal(frame.isConnected, true);
  assert.match(location.textContent, /不能提交/);
  assert.equal(back.previous.children.find((node) => node.className === 'workshop-review-previous').hidden, true);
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
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  ui.view.open({ html: '实体', snapshot: { editorSession: 'child' } }, 'entity');
  await ui.send('ui/notifications/initialized');
  ui.bridge.request = async () => ({});
  await ui.send('ui/message', { role: 'user' });
  assert.equal(ui.reads.length, 2);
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
  assert.equal(ui.reads.length, 1);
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

test('手动刷新即使收到相同阶段摘要也重新读取详情，完成前持续反馈', async () => {
  const current = { path: 'project.json', stageId: 'release', projectId: 'project' };
  const ui = mount({ current, workItems: [current], stageStamp: 'same' });
  const button = ui.get('workshop-refresh');
  await ui.settle();
  // 点击和初始版本查询重合，不能因摘要已知而吞掉这次操作。
  button.emit('click');
  const waiting = button.textContent;
  ui.reads[0].resolve({ revision: 1, stageStamp: 'same' });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.deepEqual(ui.stageReads, ['release', 'release']);
  assert.equal(waiting, '正在刷新…');
  assert.equal(button.textContent, '刷新');
  assert.match(ui.get('workshop-notice').textContent, /已刷新/);
  ui.window.emit('focus');
  ui.reads.at(-1).resolve({ revision: 2, stageStamp: 'same' });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
});

test('重置表单内点击刷新保留输入并说明延后，取消时执行一次', async () => {
  const current = { path: 'project.json', stageId: 'release', projectId: 'project',
    resetTargets: [{ id: 'release', label: '发布' }] };
  const ui = mount({ current, workItems: [current] });
  await ui.settle();
  ui.get('workshop-stage-reset').emit('click');
  ui.get('workshop-reset-reason').value = '未提交的原因';
  ui.get('workshop-refresh').emit('click');
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  assert.equal(ui.refreshes.length, 0);
  assert.equal(ui.get('workshop-reset-reason').value, '未提交的原因');
  assert.match(ui.get('workshop-notice').textContent, /重置.*刷新/);
  ui.get('workshop-reset-cancel').emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.match(ui.get('workshop-notice').textContent, /已刷新/);
});

test('本地编辑器手动刷新也等待审阅结束，保留当前窗口与输入', async () => {
  const ui = mount({ refreshRevision: undefined });
  ui.view.open({ html: '修改意见', snapshot: { editorSession: 'child' } }, 'draft');
  await ui.send('ui/notifications/initialized');
  await ui.send('ui/notifications/workshop-editing');
  ui.get('workshop-refresh').emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 0);
  assert.equal(ui.view.active, true);
  assert.match(ui.get('workshop-notice').textContent, /返回阶段详情.*刷新/);
  ui.get('workshop-preview').next.children[0].emit('click');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.match(ui.get('workshop-notice').textContent, /已刷新/);
});

test('刷新返回前开始填写重置原因，迟到的结果不能关闭表单', async () => {
  const current = { path: 'project.json', stageId: 'release', projectId: 'project',
    resetTargets: [{ id: 'release', label: '发布' }] };
  let finish;
  const ui = mount({ current, workItems: [current] }, {}, {
    /** 由测试控制读取完成时机，保留用户开始填写后的响应。 */
    read_app_workshop() { return new Promise(resolve => { finish = resolve; }); },
  });
  ui.get('workshop-refresh').emit('click');
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  ui.get('workshop-stage-reset').emit('click');
  ui.get('workshop-reset-reason').value = '正在填写';
  finish(ui.latest);
  await ui.settle();
  assert.equal(ui.get('workshop-reset-panel').hidden, false);
  assert.equal(ui.get('workshop-reset-reason').value, '正在填写');
  assert.match(ui.get('workshop-notice').textContent, /重置.*刷新/);
  ui.get('workshop-reset-cancel').emit('click');
  await ui.settle();
  finish(ui.latest);
  await ui.settle();
  assert.match(ui.get('workshop-notice').textContent, /已刷新/);
});

test('展开记录后收起外层面板，内部展开的详情不再阻止刷新', async () => {
  const ui = mount();
  const root = ui.get('app-workshop');
  // 内部详情仍为 open，但它的上层面板已折叠。
  root.querySelector = selector => selector.includes('#workshop-history details[open]') ? {} : null;
  ui.get('workshop-refresh').emit('click');
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
});

test('手动刷新失败或旧卡失效时明确提示，不报告成功', async () => {
  const ui = mount();
  const button = ui.get('workshop-refresh');
  ui.bridge.failure = new Error('读取项目失败');
  button.emit('click');
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  assert.match(ui.get('workshop-notice').textContent, /读取项目失败/);
  assert.equal(button.disabled, false);
  button.emit('click');
  ui.reads.at(-1).resolve({ revision: 0, retired: true });
  await ui.settle();
  assert.equal(ui.get('workshop-connection').hidden, false);
  assert.match(ui.get('workshop-connection').textContent, /最新工坊/);
  assert.equal(button.disabled, true);
  assert.equal(ui.refreshes.length, 1);
});

test('首次读取后空闲半小时和两小时均无请求，激活与连续刷新合并，旧卡退役后停止', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const ui = mount();
  assert.equal(ui.reads[0].editorId, 'editor');
  assert.equal(ui.reads[0].revision, 0);
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  for (const minutes of [30, 90]) {
    t.mock.timers.tick(minutes * 60000);
    await ui.settle();
    assert.equal(ui.timers.size + ui.refreshes.length + ui.stageReads.length, 0);
    assert.equal(ui.reads.length, 1);
  }
  ui.window.emit('focus');
  ui.document.emit('visibilitychange');
  for (let i = 0; i < 10; i++) ui.get('workshop-refresh').emit('click');
  assert.equal(ui.reads.length, 2);
  ui.reads[1].resolve({ revision: 0, changed: false });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  ui.window.emit('focus');
  ui.reads[2].resolve({ revision: 1, retired: true });
  await ui.settle();
  ui.window.emit('focus');
  ui.document.emit('visibilitychange');
  assert.equal(ui.reads.length, 3);
});

test('编辑中保留原窗口，返回时合并多次送审和原有返回刷新', async () => {
  const ui = mount();
  ui.view.open({ html: '<html>草稿</html>', snapshot: { editorSession: 'child' } }, 'draft');
  for (const revision of [1, 2]) {
    ui.window.emit('focus');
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

test('只处理发给本卡的新版本，读取期间多次送审只追加一次核对', async () => {
  const ui = mount();
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  ui.updates.notice({ refreshEditorId: 'other', refreshRevision: 1 });
  ui.updates.notice({ refreshEditorId: 'editor', refreshRevision: 0 });
  assert.equal(ui.reads.length, 1);
  for (const refreshRevision of [1, 2, 3]) ui.updates.notice({ refreshEditorId: 'editor', refreshRevision });
  assert.equal(ui.reads.length, 2);
  ui.reads[1].resolve({ revision: 1, changed: true, workItemPath: 'first' });
  await ui.settle();
  assert.equal(ui.reads[2].revision, 1);
  ui.reads[2].resolve({ revision: 3, changed: true, workItemPath: 'latest' });
  await ui.settle();
  ui.updates.notice({ refreshEditorId: 'editor', refreshRevision: 3 });
  assert.equal(ui.reads.length, 3);
  assert.deepEqual(ui.refreshes, ['first', 'latest']);
});

test('提交断线后保留原草稿，无法写剪贴板时保留可手选的命令，检查连接不重放提交', async () => {
  const ui = mount();
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  ui.view.open({ html: '意见', snapshot: { editorSession: 'child' } }, 'draft');
  await ui.send('ui/notifications/initialized');
  await ui.send('ui/notifications/workshop-editing');
  const frame = ui.get('workshop-preview').next.children.at(-1);
  const calls = [];
  ui.bridge.request = async (_, params) => { calls.push(params.arguments.name); throw new Error('Transport closed'); };
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  const button = ui.get('workshop-reconnect');
  assert.equal(button.hidden, false);
  assert.match(ui.get('workshop-connection').textContent, /已中断/);
  ui.window.emit('focus');
  ui.document.emit('visibilitychange');
  ui.get('workshop-refresh').emit('click');
  ui.updates.notice({ refreshEditorId: 'editor', refreshRevision: 1 });
  assert.equal(ui.reads.length, 1);
  await ui.get('workshop-copy-restart').emit('click');
  assert.equal(ui.get('workshop-restart-command').hidden, false);
  assert.match(ui.get('workshop-connection').textContent, /手动复制.*PowerShell/);
  assert.equal(ui.reads.length, 1);
  button.emit('click');
  button.emit('click');
  assert.equal(ui.reads.length, 2);
  ui.reads[1].reject(new Error('Transport closed'));
  await ui.settle();
  assert.match(ui.get('workshop-connection').textContent, /仍未连接/);
  button.emit('click');
  ui.reads[2].resolve({ revision: 0, changed: false });
  await ui.settle();
  assert.equal(button.hidden, true);
  assert.equal(ui.reads.length, 3);
  assert.equal(ui.get('workshop-restart-command').hidden, true);
  assert.equal(ui.get('workshop-copy-restart').hidden, true);
  assert.equal(ui.view.active, true);
  assert.equal(ui.get('workshop-preview').next.children.at(-1), frame);
  assert.deepEqual(calls, ['submit_stage5_review']);
  assert.equal(ui.timers.size + ui.refreshes.length + ui.opens.length, 0);
});

test('读取新送审详情时断线，恢复后使用原定位且只打开一次', async () => {
  const ui = mount();
  ui.bridge.failure = new Error('Transport closed');
  announceReview(ui, 'pending', 1);
  await ui.settle();
  assert.equal(ui.get('workshop-reconnect').hidden, false);
  assert.equal(ui.opens.length, 0);
  ui.bridge.failure = undefined;
  ui.get('workshop-reconnect').emit('click');
  ui.reads[1].resolve({ revision: 1, changed: true, reconnected: true });
  await ui.settle();
  assert.deepEqual(ui.opens.map(entry => entry.reviewId), ['pending']);
  assert.equal(ui.reads.length, 2);
});

test('隐藏不发请求，恢复可见后避开输入，销毁后忽略迟到结果', async () => {
  const ui = mount();
  ui.reads[0].resolve({ revision: 0, changed: false });
  await ui.settle();
  ui.document.hidden = true;
  ui.document.emit('visibilitychange');
  ui.window.emit('focus');
  assert.equal(ui.reads.length, 1);
  ui.get('app-workshop').querySelector = () => ({});
  ui.document.hidden = false;
  ui.document.emit('visibilitychange');
  ui.window.emit('focus');
  assert.equal(ui.reads.length, 2);
  ui.reads[1].resolve({ revision: 1, changed: true });
  await ui.settle();
  assert.equal(ui.refreshes.length, 0);
  ui.get('app-workshop').querySelector = () => null;
  ui.get('app-workshop').emit('focusout');
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  ui.window.emit('focus');
  ui.window.emit('pagehide');
  ui.reads[2].resolve({ revision: 2, changed: true });
  await ui.settle();
  assert.equal(ui.refreshes.length, 1);
  assert.equal(ui.timers.size, 0);
});

test('原卡刷新须精确命中已经渲染的平台结果才发送回执，再次刷新不重发', async () => {
  const ui = mount();
  for (const platformRequestId of ['other', 'done']) {
    ui.window.emit('focus');
    const editorSelection = { stageId: 'release', platformId: 'app', platformRequestId };
    ui.reads.at(-1).resolve({ revision: ui.reads.length, editorSelection, continuationReceipt: { platformRequestId } });
    await ui.settle();
    assert.equal(ui.timers.size, 0);
  }
  ui.get('workshop-refresh').emit('click');
  ui.reads.at(-1).resolve({ revision: 2, changed: false });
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
  ui.window.emit('focus');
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
  ui.window.emit('focus');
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
    ui.window.emit('focus');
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
  ui.get('workshop-visual-tabs').children[1].emit('click');
  await ui.settle();
  assert.equal(ui.timers.size, 0);
  ui.latest.workItems = [{ ...current, visualStage: 'V2' }];
  ui.window.emit('focus');
  ui.reads[1].resolve({ revision: 2, stageStamp: 'third' });
  await ui.settle();
  assert.deepEqual(ui.stageReads, ['V1', 'V2', 'V1', 'V1']);
});

/** 用同名的兄弟批次检验回退按工作项、记录和当前代次打开，不依赖列表顺序。 */
async function previousPanel() {
  const stageId = 'scene-production';
  const current = { path: 'home.json', stageId, visualStage: 'V3', projectId: 'project', reviewRound: 'r1' };
  const target = { id: 'plan', title: '设计稿', stageId, visualStage: 'V2', workItemPath: current.path, historyId: 'approved' };
  const calls = [];
  const service = { historyId: target.historyId, openable: true, messages: [], request: {
    requestId: 'back', status: 'registered', workItemPath: current.path, message: '用户回退修改，请等待。' } };
  const ui = mount({ stages: [{ id: stageId, label: '模块' }], current, workItems: [current] }, {
    /** 记录原始交接对象，模拟消息回执失败。 */
    async sendMessage(...args) {
      service.messages.push(args);
      if (service.fail) throw new Error('发送失败');
    },
  }, {
    /** 核对旧稿时才提供批次号，打开表单不能提前读取。 */
    preview_app_workshop_review_reset(args) {
      calls.push(['preview', args.workItemPath, args.reviewId, args.reason]);
      return { token: 'bound', review: { ...target, batchId: 'shop', historyId: service.historyId } };
    },
    /** 仅在真实点击确认后切换至重置后的模块轮次。 */
    apply_app_workshop_review_reset(args) {
      calls.push(['apply', args.token, args.reopenOnly]);
      ui.latest.current = { ...current, visualStage: 'V2', reviewRound: 'r2' };
      ui.latest.workItems = [ui.latest.current];
      return { reset: true, reviewId: target.id, workshopContinuation: service.request };
    },
    /** 概览和正式阶段回读分开，防止误开列表第一项。 */
    read_app_workshop_stage(args) {
      if (args.moduleOverview) return { stageId, moduleOverview: [] };
      calls.push(['stage', args.workItemPath, args.visualStage]);
      const row = { ...target, historyId: 'new', decision: 'PENDING' };
      return { ...args, reviews: [{ ...row, id: 'another' }, { ...row, openable: service.openable }] };
    },
  });
  await ui.settle();
  ui.bridge.request = async (_, params) => {
    assert.equal(params.name, 'set_workshop_review_editing');
    return {};
  };
  ui.view.open({ html: '当前卡', snapshot: { workItemPath: current.path, editorSession: 'child', decision: 'PENDING' },
    previousReview: target }, 'current');
  await ui.send('ui/notifications/initialized');
  await ui.send('ui/notifications/workshop-editing');
  const panel = ui.get('workshop-preview').next;
  const previous = panel.children[0].previous.children.find((node) => node.className === 'workshop-review-previous');
  return { ...ui, calls, panel, previous, service };
}

test('单卡重置拒绝空白原因，准备失败或凭据不符时保留原因供重试', async () => {
  const stageId = 'commercial-initiation';
  const current = { path: 'project.json', projectId: 'project', stageId };
  const target = { id: 'concept', workItemPath: current.path, historyId: 'current', title: '立项', decision: 'APPROVED', resettable: true };
  const editorSelection = { stageId, resetMode: 'review', resetWorkItemPath: current.path, reviewId: target.id };
  const calls = [];
  let reply;
  const ui = mount({ stages: [{ id: stageId, label: '立项' }], current, workItems: [current], editorSelection }, {}, {
    /** 用同一个表单连续重试，核对每次请求的目标。 */
    read_app_workshop_stage() { return { stageId, reviews: [target], outputs: [] }; },
    /** 根据本轮数据模拟请求失败或服务端返回的凭据。 */
    preview_app_workshop_review_reset(args) {
      calls.push(args.reason);
      if (reply instanceof Error) throw reply;
      return reply;
    },
    /** 记录实际被消费的令牌。 */
    apply_app_workshop_review_reset(args) {
      calls.push(args.token);
      return { reset: true, reviewId: target.id };
    },
  });
  await ui.settle();
  const reason = ui.get('workshop-reset-reason');
  const confirm = ui.get('workshop-reset-confirm');
  reason.value = '   ';
  reason.emit('input');
  confirm.emit('click');
  await ui.settle();
  assert.deepEqual(calls, []);
  assert.match(ui.get('workshop-reset-status').textContent, /填写重置原因/);
  reason.value = '补充方案';
  reason.emit('input');
  for (reply of [
    new Error('暂时无法读取审阅'),
    { review: target },
    { token: 'wrong-item', review: { ...target, workItemPath: 'other.json' } },
    { token: 'stale', review: { ...target, historyId: 'previous' } },
    { token: 'changed', review: { ...target, decision: 'REJECTED' } },
  ]) {
    confirm.emit('click');
    await ui.settle();
    assert.deepEqual(calls.splice(0), ['补充方案']);
    assert.match(ui.get('workshop-reset-status').textContent, reply instanceof Error ? /暂时无法读取审阅/ : /审阅已变化/);
    assert.equal(reason.value, '补充方案');
    assert.equal(confirm.disabled, false);
    assert.ok(!confirm.hidden);
    assert.equal(confirm.textContent, '重置审阅');
    assert.equal(ui.refreshes.length, 0);
  }
  reply = { token: 'fresh', review: target };
  confirm.emit('click');
  await ui.settle();
  assert.deepEqual(calls, ['补充方案', 'fresh']);
  assert.equal(ui.refreshes.length, 1);
});

test('核对超时不提交，执行超时用原令牌取回回执，不自动重置或重复通知', async () => {
  const stageId = 'global-baseline';
  const current = { path: 'project.json', projectId: 'project', stageId };
  const target = { id: 'technical-plan', workItemPath: current.path, title: '技术方案', decision: 'APPROVED', resettable: true };
  const editorSelection = { stageId, resetMode: 'review', resetWorkItemPath: current.path, reviewId: target.id };
  const calls = [];
  const ui = mount({ stages: [{ id: stageId, label: '技术方案' }], current, workItems: [current], editorSelection }, {
    /** 只记录宿主收到的消息。 */
    async sendMessage(text) { calls.push(text); },
  }, {
    /** 只允许对当前技术方案执行重置。 */
    read_app_workshop_stage() { return { stageId, reviews: [target], outputs: [] }; },
    /** 首次依赖核对超时，第二次返回真实可用的令牌。 */
    preview_app_workshop_review_reset() {
      calls.push('prepare');
      if (calls.length === 1) throw new Error('操作超时，请刷新后重试。');
      return { token: 'original', review: target };
    },
    /** 模拟已落盘但应答丢失，重试只返回同一次操作的回执。 */
    apply_app_workshop_review_reset({ token }) {
      calls.push(token);
      if (calls.length === 3) throw new Error('操作超时，请刷新后重试。');
      return { reset: true, reviewId: target.id, workshopContinuation: {
        requestId: 'request', workItemPath: current.path, status: 'registered', message: '重送方案',
      } };
    },
  });
  await ui.settle();
  const confirm = ui.get('workshop-reset-confirm');
  const status = ui.get('workshop-reset-status');
  ui.get('workshop-reset-reason').value = '修订技术方案';
  confirm.emit('click');
  assert.match(status.textContent, /正在核对审阅依赖/);
  await ui.settle();
  assert.match(status.textContent, /尚未提交重置/);
  assert.deepEqual(calls, ['prepare']);
  confirm.emit('click');
  await ui.settle();
  assert.match(status.textContent, /结果尚未确认/);
  assert.deepEqual(calls, ['prepare', 'prepare', 'original']);
  assert.equal(confirm.textContent, '重试本次重置');
  confirm.emit('click');
  await ui.settle();
  assert.deepEqual(calls, ['prepare', 'prepare', 'original', 'original', '重送方案']);
  assert.match(status.textContent, /已重置当前审阅/);
});

test('填写原因后一次点击即重置并通知 Codex，消息异常或已发送都不重复重置', async () => {
  const stageId = 'commercial-initiation';
  const current = { path: 'project.json', projectId: 'project', stageId };
  const target = { id: 'concept', workItemPath: current.path, title: '立项', decision: 'APPROVED', resettable: true };
  const editorSelection = { stageId, resetMode: 'review', resetWorkItemPath: current.path, reviewId: target.id };
  for (const mode of ['success', 'failed', 'waiting', 'missing', 'other']) {
    const calls = [];
    const request = { requestId: 'reset', status: mode === 'waiting' ? 'waiting' : 'registered',
      workItemPath: mode === 'other' ? 'other.json' : current.path, message: '已重置立项，请补充同步方案。' };
    const ui = mount({ stages: [{ id: stageId, label: '立项' }], current, workItems: [current], editorSelection }, {
      /** 模拟宿主接收消息和回执丢失，均不调用真实对话。 */
      async sendMessage(text) {
        calls.push(text);
        if (mode === 'failed') throw new Error('未收到回执');
      },
    }, {
      /** 只展示已选中的一张卡片。 */
      read_app_workshop_stage() { return { stageId, reviews: [target], outputs: [] }; },
      /** 只返回后台凭据，不依赖用于展示影响的明细。 */
      preview_app_workshop_review_reset(args) {
        calls.push(args.reason);
        return { token: 'reset-token', review: target };
      },
      /** 重放与首次确认使用同一个请求。 */
      apply_app_workshop_review_reset(args) {
        calls.push([args.token, args.reopenOnly]);
        return { reset: true, reviewId: target.id, workshopContinuation: mode === 'missing' ? undefined : request };
      },
    });
    await ui.settle();
    assert.match(ui.get('workshop-reset-status').textContent, /发送给 Codex/u);
    ui.get('workshop-reset-reason').value = '补充同步方案';
    ui.get('workshop-reset-reason').emit('input');
    await ui.settle();
    assert.deepEqual(calls, []);
    assert.match(ui.get('workshop-reset-status').textContent, /发送给 Codex/u);
    ui.get('workshop-reset-confirm').emit('click');
    ui.get('workshop-reset-confirm').emit('click');
    await ui.settle();
    assert.deepEqual(calls, ['补充同步方案', ['reset-token', undefined], ...(['success', 'failed'].includes(mode) ? [request.message] : [])]);
    assert.equal(ui.refreshes.length, 1);
    const status = ui.get('workshop-reset-status').textContent;
    assert.match(status, /已重置当前审阅/u);
    if (mode === 'failed') assert.match(status, /无需再次重置/u);
    if (['missing', 'other'].includes(mode)) assert.match(status, /未发送 Codex 消息/u);
  }
});

test('上一步审阅打开和取消都不请求凭据，保留原卡草稿，确认后只打开回读的目标批次', async () => {
  const ui = await previousPanel();
  const frame = ui.panel.children.at(-1);
  const confirm = ui.get('workshop-reset-confirm');
  const reason = ui.get('workshop-reset-reason');
  assert.equal(ui.previous.hidden, false);
  assert.match(ui.previous.title, /设计稿/u);
  ui.previous.emit('click');
  await ui.settle();
  assert.deepEqual(ui.calls, []);
  assert.equal(ui.panel.inert, true);
  assert.equal(ui.get('workshop-reset-target').textContent, '模块 · V2 · 设计稿');
  assert.match(reason.value, /回到上一步审阅/u);
  assert.equal(confirm.textContent, '确认回退并修改');
  await ui.send('tools/call', { name: 'submit_stage5_review' });
  ui.get('workshop-reset-cancel').emit('click');
  confirm.emit('click');
  assert.equal(ui.panel.inert, false);
  assert.equal(ui.panel.children.at(-1), frame);
  assert.deepEqual(ui.calls, []);
  assert.deepEqual(ui.service.messages, []);
  ui.previous.emit('click');
  reason.value = ' 调整设计稿 ';
  reason.emit('input');
  await ui.settle();
  assert.deepEqual(ui.calls, []);
  confirm.emit('click');
  confirm.emit('click');
  await ui.settle();
  assert.deepEqual(ui.calls, [['preview', 'home.json', 'plan', '调整设计稿'], ['apply', 'bound', true], ['stage', 'home.json', 'V2']]);
  assert.deepEqual(ui.opens.map(({ workItemPath, reviewId }) => [workItemPath, reviewId]), [['home.json', 'plan']]);
  assert.deepEqual(ui.service.messages, [[ui.service.request.message, ui.service.request]]);
  assert.equal(ui.previous.hidden, true);
  assert.equal(frame.hidden, true);
});

test('上一步通知失败仍重开原卡，保留撤回成功与消息失败提示', async () => {
  const ui = await previousPanel();
  ui.service.fail = true;
  ui.previous.emit('click');
  await ui.settle();
  ui.get('workshop-reset-confirm').emit('click');
  await ui.settle();
  assert.equal(ui.opens[0].reviewId, 'plan');
  assert.match(ui.get('workshop-reset-status').textContent, /已撤回.*无需再次重置/u);
});

test('上一步审阅的已确认轮次变化时拒绝继续，材料需重送时不跳转别的待办', async () => {
  const ui = await previousPanel();
  ui.service.historyId = 'replaced';
  ui.previous.emit('click');
  ui.get('workshop-reset-confirm').emit('click');
  await ui.settle();
  assert.match(ui.get('workshop-reset-status').textContent, /上一步审阅已变化/u);
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.opens.length, 0);
  assert.deepEqual(ui.service.messages, []);
  ui.get('workshop-reset-cancel').emit('click');
  ui.service.historyId = 'approved';
  ui.service.openable = false;
  ui.previous.emit('click');
  ui.get('workshop-reset-confirm').emit('click');
  await ui.settle();
  assert.equal(ui.opens.length, 0);
  assert.equal(ui.service.messages.length, 1);
  assert.match(ui.get('workshop-reset-status').textContent, /重新送审/u);
});

test('项目级卡片清空草稿只通知一次，登记或发送失败仍重建窗口或返回详情', async () => {
  const stageId = 'commercial-initiation', reviewId = 'entry', projectPath = 'D:/project';
  const current = { projectId: 'p', path: 'work.json', stageId };
  const entry = { id: reviewId, title: '构想', stageId, decision: 'PENDING', openable: true };
  for (const mode of ['reset', 'discard', 'prepare-failure', 'send-failure', 'workItemPath', 'reviewId', 'action']) {
    const action = ['discard', 'send-failure'].includes(mode) ? 'discard' : 'reset';
    const prepared = [], sent = [];
    const request = { requestId: mode, message: '本次草稿已清空。', workItemPath: current.path, status: 'registered' };
    const ui = mount({ project: { path: projectPath }, current, workItems: [current], stages: [{ id: stageId }],
      focusReviewId: reviewId, reviewEntries: [entry] }, {
      /** 消息只由服务端提供，不拼接草稿内容。 */
      async sendMessage(...args) {
        sent.push(args);
        if (mode === 'send-failure') throw new Error('发送失败');
      },
    }, {
      /** 保留完整参数以检查操作身份和字段范围。 */
      prepare_workshop_draft_reset(args) {
        prepared.push({ ...args });
        if (mode === 'prepare-failure') throw new Error('登记失败');
        const result = { workItemPath: current.path, reviewId, action, workshopContinuation: request };
        if (Object.hasOwn(result, mode)) result[mode] = '其他操作';
        return result;
      },
    });
    await ui.settle();
    if (mode === 'discard') ui.window.crypto = { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) };
    ui.bridge.request = async () => ({});
    const panel = ui.get('workshop-preview').next, original = panel.children.at(-1);
    const bar = panel.children[0].previous;
    await ui.send('ui/notifications/initialized');
    await ui.send('ui/notifications/workshop-editing', { text: '草稿', files: ['附件'], reviewId: '伪造' });
    if (action === 'discard') { ui.view.leave(); panel.previous.children[1].emit('click'); }
    bar.children.find((node) => node.className === 'workshop-reset-draft').emit('click');
    const confirm = bar.children.find((node) => node.className === 'workshop-draft-check').children.at(-1);
    await Promise.all([confirm.emit('click'), confirm.emit('click')]);
    await ui.settle();
    assert.equal(original.isConnected, false);
    assert.equal(ui.view.active, action === 'reset');
    const operationId = prepared[0]?.operationId;
    assert.match(operationId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u);
    assert.deepEqual(prepared, [{ projectPath, workItemPath: current.path, reviewId, action, operationId }]);
    assert.deepEqual(sent, ['reset', 'discard', 'send-failure'].includes(mode) ? [[request.message, request]] : []);
    if (mode.endsWith('failure')) assert.match(ui.get('workshop-draft-status').textContent, /无需再次重置/u);
  }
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

test('断线后复制本机重启命令不发聊天或工具请求，手动核对连接后原卡继续接收送审', async () => {
  let ui, raw;
  const panel = await projectPanel(host => {
    raw = host.rawRequest;
    ui = mount(host.snapshot, host);
    return ui.updates;
  });
  await panel.ready();
  panel.result({ project: { path: 'D:/项目' }, stages: [], workItems: [], editorSession: 'original', refreshRevision: 0 });
  const first = panel.requests.at(-1);
  panel.deliver({ id: first.id, error: { code: -32000, message: 'Transport closed' } });
  await ui.settle();
  await assert.rejects(raw('tools/call', { name: 'call_workshop_inline_review' }), /恢复插件连接/);
  await assert.rejects(raw('ui/message', { name: 'read_workshop_refresh' }), /恢复插件连接/);
  ui.window.emit('focus');
  assert.equal(panel.requests.at(-1), first);
  const copied = [];
  ui.window.navigator = { clipboard: { async writeText(value) { copied.push(value); } } };
  const copy = ui.get('workshop-copy-restart');
  assert.equal(copy.hidden, false);
  await Promise.all([copy.emit('click'), copy.emit('click')]);
  assert.deepEqual(copied, ["& 'C:/Program Files/node.exe' 'D:/工坊/restart-workshop.mjs'"]);
  assert.match(ui.get('workshop-connection').textContent, /已复制.*PowerShell/);
  assert.equal(ui.updates.blocked(), true);
  ui.window.emit('focus');
  ui.document.emit('visibilitychange');
  assert.equal(panel.requests.at(-1), first);
  ui.get('workshop-reconnect').emit('click');
  const probe = panel.requests.at(-1);
  assert.equal(probe.params.name, 'read_workshop_refresh');
  assert.equal(probe.id, first.id + 1);
  panel.deliver({ id: probe.id, result: { structuredContent: { revision: 0, changed: false } } });
  await ui.settle();
  assert.equal(panel.requests.at(-1), probe);
  assert.equal(ui.get('workshop-reconnect').hidden, true);
  panel.result({ reused: true, refreshEditorId: 'original', refreshRevision: 1 });
  assert.equal(panel.requests.at(-1).id, probe.id + 1);
  assert.equal(panel.requests.at(-1).params.name, 'read_workshop_refresh');
});

test('工坊版本查询完全无响应时也能离线取得重启命令', async () => {
  let ui;
  const panel = await projectPanel(host => {
    ui = mount(host.snapshot, host);
    return ui.updates;
  });
  await panel.ready();
  panel.result({ project: { path: 'D:/项目' }, stages: [], workItems: [], editorSession: 'original', refreshRevision: 0 });
  const probe = panel.requests.at(-1);
  panel.expire();
  await ui.settle();
  assert.equal(ui.updates.blocked(), true);
  assert.equal(ui.get('workshop-restart-command').hidden, false);
  assert.equal(panel.requests.at(-1), probe);
});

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
  assert.deepEqual(panel.notices, [receipt]);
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
