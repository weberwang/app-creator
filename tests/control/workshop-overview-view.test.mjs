import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

/** 以可控 DOM 执行真实阶段阅览脚本，并记录所有工具调用。 */
async function createView(callTool, snapshot, inlineFactory, orcaNative = false) {
  const assetRoot = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
  const [overview, workshop] = await Promise.all([
    readFile(new URL('workshop-stage-overview.html', assetRoot), 'utf8'),
    readFile(new URL('app-workshop.html', assetRoot), 'utf8'),
  ]);
  const nodes = new Map();
  /** 支持卡片显示及点击所需的最小浏览器节点。 */
  function element(tag) {
    const listeners = new Map();
    return {
      tag, children: [], attributes: new Map(), hidden: false, value: '', disabled: false, style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      addEventListener(name, callback) { listeners.set(name, callback); },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      dispatch(name) { if (!this.disabled) listeners.get(name)?.({ preventDefault() {} }); },
      get childElementCount() { return this.children.length; },
    };
  }
  const get = (id) => nodes.get(id) ?? nodes.set(id, element(id)).get(id);
  const window = { addEventListener() {}, ...(inlineFactory && { mountWorkshopInlineReview: inlineFactory }) };
  const context = createContext({ window, URL, document: { getElementById: get, createElement: element } });
  if (orcaNative) {
    window.workshopOrcaNative = true;
    runInContext(await readFile(new URL('workshop-orca-review.js', assetRoot), 'utf8'), context);
  }
  for (const source of [overview, workshop]) {
    for (const [, script] of source.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  }
  context.mountProjectWorkshop({ callTool, projectPath: 'D:/项目', snapshot, rawRequest: async () => ({}) });
  return { get, wait: () => new Promise((resolve) => setImmediate(resolve)) };
}

/** 递归读取文本，避免将断言绑定到具体层级与样式。 */
function textOf(node) {
  return [node.textContent || '', ...node.children.map(textOf)].join(' ');
}

/** 查找按钮并触发真实事件，避免直接调用内部实现。 */
function buttonFor(node, label) {
  if (node.tag === 'button' && node.textContent === label) return node;
  for (const child of node.children) {
    const result = buttonFor(child, label);
    if (result) return result;
  }
  return null;
}

/** 建立含视觉和非视觉工作项的阶段快照。 */
function stageSnapshot() {
  const workItems = [
    { path: 'work/done.json', title: '完成页', projectId: 'p', stack: 'flutter', stageId: 'scene-production', state: 'COMPLETE', visualStage: 'V5' },
    { path: 'work/pending.json', title: '首页', projectId: 'p', stack: 'flutter', stageId: 'scene-production', state: 'REVIEW', visualStage: 'V3' },
    { path: 'work/blocked.json', title: '登录服务', projectId: 'p', stack: 'flutter', stageId: 'scene-production', state: 'BLOCKED' },
  ];
  return { current: workItems[1], workItems, visualStages: [], warnings: [],
    stages: [
      { id: 'commercial-initiation', number: 1, label: '立项', status: 'completed', summary: '确认产品方向' },
      { id: 'scene-production', number: 5, label: '模块制作', status: 'current', summary: '完成模块实现' },
    ] };
}

const moduleOverview = [
  { workItemPath: 'work/done.json', title: '完成页', state: 'COMPLETE', visualStage: 'V5', reviews: [] },
  { workItemPath: 'work/blocked.json', title: '登录服务', state: 'BLOCKED', blockedReason: '等待接口', reviews: [] },
  { workItemPath: 'work/pending.json', title: '首页', state: 'REVIEW', visualStage: 'V3',
    reviews: [{ id: 'layout', title: '布局审阅', decision: 'PENDING' }] },
];

test('阶段 5 默认列出工作项并将待审和阻塞排在完成项之前', async () => {
  const calls = [];
  const panel = await createView(async (name, args) => {
    calls.push({ name, args });
    return { stageId: 'scene-production', moduleOverview };
  }, stageSnapshot());
  await panel.wait();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'read_app_workshop_stage');
  assert.equal(calls[0].args.moduleOverview, true);
  assert.equal(calls[0].args.workItemPath, 'work/pending.json');
  const cards = panel.get('workshop-preview-content').children;
  assert.equal(cards.length, 3);
  assert.match(textOf(cards[0]), /首页.*V3.*待审阅.*布局审阅/);
  assert.match(textOf(cards[1]), /登录服务.*受阻.*等待接口/);
  assert.match(textOf(cards[2]), /完成页.*V5.*已完成/);
  assert.equal(buttonFor(cards[1], '打开审阅卡'), null);
  assert.equal(panel.get('workshop-module-overview-back').hidden, true);
});

test('工作项详情按需读取，返回后旧的异步响应不能覆盖概览', async () => {
  const calls = [];
  let resolveDetails;
  const panel = await createView((name, args) => {
    calls.push({ name, args });
    if (args.moduleOverview) return Promise.resolve({ stageId: args.stageId, moduleOverview });
    return new Promise((resolve) => { resolveDetails = resolve; });
  }, stageSnapshot());
  await panel.wait();
  buttonFor(panel.get('workshop-preview-content').children[0], '查看详情').dispatch('click');
  assert.equal(calls[1].args.workItemPath, 'work/pending.json');
  assert.equal(calls[1].args.visualStage, 'V3');
  assert.equal(calls[1].args.moduleOverview, undefined);
  assert.equal(panel.get('workshop-module-overview-back').hidden, false);
  panel.get('workshop-module-overview-back').dispatch('click');
  await panel.wait();
  assert.equal(calls[2].args.moduleOverview, true);
  resolveDetails({ stageId: 'scene-production', workItemPath: 'work/pending.json', visualStage: 'V3',
    reviews: [{ id: 'old', title: '过期详情', decision: 'PENDING', workItemPath: 'work/pending.json' }], outputs: [] });
  await panel.wait();
  const result = textOf(panel.get('workshop-preview-content'));
  assert.match(result, /布局审阅/);
  assert.doesNotMatch(result, /过期详情/);
});

test('Codex 总览在卡内组件缺失时不会转向本机网页', async () => {
  const calls = [];
  const panel = await createView(async (name, args) => {
    calls.push(name);
    return { stageId: args.stageId, moduleOverview };
  }, { ...stageSnapshot(), editorSession: 'overview-session' });
  await panel.wait();
  buttonFor(panel.get('workshop-preview-content').children[0], '打开审阅卡').dispatch('click');
  await panel.wait();
  assert.deepEqual(calls, ['read_app_workshop_stage']);
  assert.match(panel.get('workshop-preview-status').textContent, /卡内审阅未就绪/);
});

test('Orca 待审入口绑定工作项与审阅身份，等待期间防止重复打开', async () => {
  const calls = [];
  let resolveOpen;
  const panel = await createView((name, args) => {
    calls.push({ name, args });
    if (name === 'open_workshop_pending_review') return new Promise((resolve) => { resolveOpen = resolve; });
    return Promise.resolve({ stageId: args.stageId, moduleOverview });
  }, stageSnapshot(), undefined, true);
  await panel.wait();
  const button = buttonFor(panel.get('workshop-preview-content').children[0], '打开审阅卡');
  button.dispatch('click');
  assert.equal(button.textContent, '正在打开…');
  assert.equal(button.disabled, true);
  button.dispatch('click');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].name, 'open_workshop_pending_review');
  assert.equal(calls[1].args.workItemPath, 'work/pending.json');
  assert.equal(calls[1].args.reviewId, 'layout');
  resolveOpen({ opened: true });
  await panel.wait();
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '打开审阅卡');
});

test('Codex 待审入口在卡内打开，失败后可重新尝试', async () => {
  const calls = [];
  const mounted = [];
  const snapshot = { ...stageSnapshot(), editorSession: 'overview-session' };
  const panel = await createView(async (name, args) => {
    calls.push({ name, args });
    if (name === 'open_workshop_inline_review') {
      if (mounted.length === 0) {
        mounted.push('failed');
        throw new Error('审阅卡已变化，请刷新');
      }
      return { html: '<html>审阅</html>', snapshot: { editorSession: 'review-session' } };
    }
    return { stageId: args.stageId, moduleOverview };
  }, snapshot, () => ({ open(data) { mounted.push(data); } }));
  await panel.wait();
  const button = buttonFor(panel.get('workshop-preview-content').children[0], '打开审阅卡');
  button.dispatch('click');
  await panel.wait();
  assert.match(panel.get('workshop-preview-status').textContent, /审阅卡已变化/);
  assert.equal(button.disabled, false);
  button.dispatch('click');
  await panel.wait();
  assert.equal(calls.filter(({ name }) => name === 'open_workshop_pending_review').length, 0);
  const opens = calls.filter(({ name }) => name === 'open_workshop_inline_review');
  assert.equal(opens.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(opens[1].args)), {
    editorId: 'overview-session', workItemPath: 'work/pending.json', reviewId: 'layout',
  });
  assert.equal(mounted[1].snapshot.editorSession, 'review-session');
  assert.equal(button.disabled, false);
});
test('阶段切换后保留统一标题、状态及摘要，并忽略旧概览响应', async () => {
  let resolveOverview;
  const panel = await createView((name, args) => {
    if (args.moduleOverview) return new Promise((resolve) => { resolveOverview = resolve; });
    return Promise.resolve({ stageId: args.stageId, reviews: [], outputs: [] });
  }, stageSnapshot());
  panel.get('workshop-stages').children[0].children[0].dispatch('click');
  await panel.wait();
  assert.equal(panel.get('workshop-preview-title').textContent, '立项');
  assert.equal(panel.get('workshop-stage-summary').textContent, '确认产品方向');
  assert.equal(panel.get('workshop-stage-state').textContent, '已完成');
  resolveOverview({ stageId: 'scene-production', moduleOverview });
  await panel.wait();
  assert.doesNotMatch(textOf(panel.get('workshop-preview-content')), /布局审阅/);
  assert.match(panel.get('workshop-preview-status').textContent, /暂无审阅记录/);
});
