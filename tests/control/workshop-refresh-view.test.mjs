import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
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
      emit(type) { handlers.get(type)?.(); },
      setAttribute() {}, querySelector() { return null; },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      after(node) { this.next = node; }, remove() { this.isConnected = false; },
    };
  }
  /** 所有脚本共享同一组工坊控件。 */
  const get = (id) => nodes.get(id) ?? nodes.set(id, element()).get(id);
  const document = { ...element(), getElementById: get, createElement: element };
  const window = { ...element(), workshopCardClient: { open(value) { receipts.push(value.continuationReceipt); } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
  const context = createContext({ window, document, mountPlatformRelease() {} });
  runInContext(inline, context);
  for (const asset of [overview, workshop]) {
    for (const [, script] of asset.matchAll(/<script>([\s\S]*?)<\/script>/gu)) runInContext(script, context);
  }
  const snapshot = { editorSession: 'editor', refreshRevision: 0, workItems: [], stages: [{ id: 'release', label: '发布' }], ...initial };
  /** 仅模拟刷新与原卡恢复，不允许发送、确认或新开工坊。 */
  async function callTool(name, args) {
    if (name === 'open_workshop_inline_review') {
      opens.push(args);
      return { html: '<html></html>', snapshot: { token: 'renewed', editorSession: 'renewed', reconnectKey: 'same' } };
    }
    if (name === 'read_workshop_refresh') return new Promise((resolve, reject) => reads.push({ ...args, resolve, reject }));
    if (name === 'read_app_workshop') {
      refreshes.push(args.workItemPath);
      return snapshot;
    }
    assert.equal(name, 'read_app_workshop_stage');
    return { stageId: 'release', platformRelease: { platforms: [{ id: 'app', requests: [{ id: 'done', status: 'completed' }] }] } };
  }
  let view;
  const create = window.mountWorkshopInlineReview;
  window.mountWorkshopInlineReview = (args) => (view = create(args));
  context.mountProjectWorkshop({ callTool, projectPath: 'D:/project', snapshot });
  /** 让已返回的读取及后续渲染全部完成。 */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  /** 单独触发指定的退避、长轮询或延迟刷新回调。 */
  function tick(ms) {
    const timer = [...timers].find(([, delay]) => delay === ms)?.[0];
    assert.ok(timer, '未找到计时任务 ' + ms);
    timers.delete(timer);
    timer();
  }
  return { window, document, get, view, reads, refreshes, receipts, opens, timers, tick, settle };
}

test('重启通知自动回到原待审项，没有用户点击，也不触发提交或打开新工坊', async () => {
  const ui = mount({ focusReviewId: 'pending', reviewEntries: [{ id: 'pending', workItemPath: 'work.json', openable: true }] });
  assert.equal(ui.reads[0].projectPath, 'D:/project');
  ui.reads[0].resolve({ revision: 1, reconnected: true });
  await ui.settle();
  assert.equal(ui.view.active, true);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.opens)), [{ projectPath: 'D:/project', editorId: 'editor', workItemPath: 'work.json', reviewId: 'pending' }]);
  assert.equal(ui.refreshes.length, 0);
  ui.tick(250);
  assert.equal(ui.reads[1].revision, 1);
});

test('原卡仅在收到更新版本时刷新一次，重开后旧卡停止监听', async () => {
  const ui = mount();
  assert.equal(ui.reads[0].editorId, 'editor');
  assert.equal(ui.reads[0].revision, 0);
  for (const revision of [0, 1, 1, 0]) {
    ui.reads.at(-1).resolve({ revision, workItemPath: 'work.json' });
    await ui.settle();
    ui.tick(250);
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
    ui.tick(250);
  }
  assert.equal(ui.view.active, true);
  assert.equal(ui.refreshes.length, 0);
  ui.get('workshop-preview').next.children[0].emit('click');
  await ui.settle();
  assert.deepEqual(ui.refreshes, ['work-2']);
  assert.equal(ui.timers.size, 0);
});

test('隐藏时等待，恢复可见后避开输入，网络失败退避，销毁后忽略迟到事件', async () => {
  const ui = mount();
  ui.reads[0].reject(new Error('连接中断'));
  await ui.settle();
  ui.tick(1000);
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
  ui.tick(750);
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
    ui.tick(250);
  }
  ui.get('workshop-refresh').emit('click');
  await ui.settle();
  assert.equal(ui.receipts.length, 1);
  assert.equal(ui.receipts[0].platformRequestId, 'done');
});
