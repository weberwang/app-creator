import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

/** 以可控 DOM 执行真实阶段阅览脚本，并记录所有工具调用。 */
async function createView(callTool, snapshot, inlineFactory, clipboard, sendMessage) {
  const assetRoot = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
  const [overview, workshop] = await Promise.all([
    ...['workshop-stage-overview.html', 'app-workshop.html'].map(name => readFile(new URL(name, assetRoot), 'utf8')),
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
  const window = { addEventListener() {}, navigator: { clipboard }, ...(inlineFactory && { mountWorkshopInlineReview: inlineFactory }) };
  const context = createContext({ window, URL, document: { getElementById: get, createElement: element } });
  runInContext(await readFile(new URL('workshop-history.js', assetRoot), 'utf8'), context);
  runInContext(await readFile(new URL('workshop-card-actions.js', assetRoot), 'utf8'), context);
  runInContext(await readFile(new URL('workshop-progress-actions.js', assetRoot), 'utf8'), context);
  runInContext(await readFile(new URL('workshop-quality.js', assetRoot), 'utf8'), context);
  for (const source of [overview, await readFile(new URL('workshop-requirement-exploration.html', assetRoot), 'utf8'), workshop]) {
    for (const [, script] of source.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  }
  context.mountProjectWorkshop({ callTool, sendMessage, projectPath: 'D:/项目', snapshot, rawRequest: async () => ({}) });
  // 模拟用户从进度栏进入目标阶段，显式送审仍由工坊定位。
  const index = snapshot.stages.findIndex(stage => stage.id === snapshot.current?.stageId || stage.status === 'current');
  if (!snapshot.editorSelection && !snapshot.focusReviewId) get('workshop-stages').children[Math.max(0, index)]?.children[0].dispatch('click');
  return { get, window, wait: () => new Promise((resolve) => setImmediate(resolve)) };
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
    { path: 'work/done.json', title: '完成页', projectId: 'p', stack: 'flutter', stageId: 'scene-production', state: 'COMPLETE', visualStage: 'V4' },
    { path: 'work/pending.json', title: '首页', projectId: 'p', stack: 'flutter', stageId: 'scene-production', state: 'REVIEW', visualStage: 'V2' },
    { path: 'work/blocked.json', title: '登录服务', projectId: 'p', stack: 'flutter', stageId: 'scene-production', state: 'BLOCKED' },
  ];
  return { current: workItems[1], workItems, visualStages: ['生产分析', '模块方案', '设计与生产', '实现与验证', '审阅与定稿']
    .map((label, index) => ({ id: 'V' + index, label })), warnings: [],
    stages: [
      { id: 'commercial-initiation', number: 1, label: '立项', status: 'completed', summary: '确认产品方向' },
      { id: 'scene-production', number: 5, label: '模块制作', status: 'current', summary: '完成模块实现' },
    ] };
}

const moduleOverview = [
  { workItemPath: 'work/done.json', title: '完成页', state: 'COMPLETE', visualStage: 'V4', reviews: [] },
  { workItemPath: 'work/blocked.json', title: '登录服务', state: 'BLOCKED', blockedReason: '等待接口', reviews: [],
    productionAnalysis: { status: 'ready', coveredCount: 1, functionCount: 1 } },
  { workItemPath: 'work/pending.json', title: '首页', state: 'REVIEW', visualStage: 'V2',
    reviews: [{ id: 'layout', title: '布局审阅', decision: 'PENDING' }] },
];

test('阶段 5 按服务端返回的最后修改时间降序展示工作项，不按状态重排', async () => {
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
  assert.match(textOf(cards[0]), /完成页.*V4.*已完成/);
  assert.match(textOf(cards[1]), /登录服务.*受阻.*等待接口/);
  assert.match(textOf(cards[1]), /研发流程 → 阶段 5 模块制作 → 登录服务 → 查看详情 → 按受阻原因处理/);
  assert.match(textOf(panel.get('workshop-counts')), /受阻 1/);
  assert.match(textOf(cards[2]), /首页.*V2.*待审阅.*布局审阅/);
  assert.equal(buttonFor(cards[1], '打开审阅卡'), null);
  assert.equal(buttonFor(cards[2], 'V0 · 生产分析'), null);
  const progress = cards[2].children.find(row => row.tag === 'ol');
  assert.deepEqual(progress.children.map(row => row.textContent), ['V0', 'V1', 'V2', 'V3', 'V4']);
  assert.equal(progress.children[2].attributes.get('aria-current'), 'step');
  assert.deepEqual(cards[1].children.find(row => row.tag === 'ol').children.map(row => row.textContent), ['V0']);
  assert.equal(panel.get('workshop-module-overview-back').hidden, true);
});

test('阶段 5 缺生产或需求分析时定位 V0，轻量模块仍可回到无视觉阶段的详情', async () => {
  for (const visualStage of ['V1', undefined]) {
    const analysis = { status: visualStage ? 'missing' : 'ready', requirementsPending: !visualStage,
      coveredCount: visualStage ? 0 : 1, functionCount: 1, issues: [], rows: [] };
    const item = { ...moduleOverview[2], visualStage, reviews: [], productionAnalysis: analysis };
    const stages = [];
    const panel = await createView(async (_, args) => {
      if (args.moduleOverview) return { stageId: args.stageId, moduleOverview: [item] };
      stages.push(args.visualStage);
      return { ...args, reviews: [], productionAnalysis: analysis };
    }, stageSnapshot());
    await panel.wait();
    const content = panel.get('workshop-preview-content');
    const progress = content.children[0].children.find(row => row.tag === 'ol');
    assert.equal(progress.children[0].textContent, 'V0');
    assert.equal(progress.children[0].attributes.get('aria-current'), 'step');
    buttonFor(content, '查看详情').dispatch('click');
    await panel.wait();
    const tabs = panel.get('workshop-visual-tabs');
    assert.deepEqual(stages, ['V0']);
    assert.deepEqual(tabs.children.map(node => node.textContent), ['V0 · 生产分析', visualStage ? 'V1 · 模块方案' : '模块详情']);
    assert.equal(tabs.children[0].attributes.get('aria-selected'), 'true');
    tabs.children[1].dispatch('click');
    await panel.wait();
    assert.deepEqual(stages, ['V0', visualStage]);
  }
});

/** 用独立的回读结果模拟分析变更，投递只进入内存，不调用真实宿主。 */
async function createAnalysisView({ editable = true, localHost = false, status = 'incomplete' } = {}) {
  const calls = [], messages = [];
  const snapshot = stageSnapshot();
  snapshot.current.resetTargets = [{ id: 'V0', label: '错误重置目标' }, { id: 'V1', label: '方案' }];
  const item = { ...moduleOverview[2], productionAnalysis: { status, coveredCount: 1, functionCount: 2, quality: { score: 8 } } };
  const analysis = { ...item.productionAnalysis, editable, issues: ['缺少功能 B <script>'], rows: [
    { functionIds: ['A'], operation: '选择主题', shared: '预览模板', changes: '两套配色', sources: '主题集合',
      samples: '长标题', dependencies: '切换能力', review: '两张外观图', verification: '恢复与对比度' },
  ], quality: { sourceVersion: 'source-1', qualityKey: 'key-1', score: 8, items: [
    { id: 'analysis', label: '功能范围', score: 8, criteria: [{ label: '界限', method: 'ai', score: 1 }] },
  ] } };
  if (status === 'missing') {
    Object.assign(item.productionAnalysis, { coveredCount: 0, quality: undefined });
    Object.assign(analysis, item.productionAnalysis, { issues: ['尚未分析功能 A 和 B'], rows: [] });
  }
  const fresh = { ...analysis, quality: analysis.quality && { ...analysis.quality } };
  let viewed = false;
  const panel = await createView(async (name, args) => {
    calls.push({ name, ...args });
    if (args.moduleOverview) return { stageId: args.stageId, moduleOverview: [item] };
    if (args.visualStage !== 'V0') return { ...args, reviews: [{ id: 'plan', title: '正式方案', decision: 'APPROVED', workItemPath: item.workItemPath }] };
    const productionAnalysis = viewed ? fresh : analysis;
    viewed = true;
    return { ...args, productionAnalysis, reviews: [], outputs: [], records: [], summaries: [] };
  }, snapshot);
  panel.window.workshopCardClient = { localHost, forward: async (_, message) => { messages.push(message); } };
  await panel.wait();
  const content = panel.get('workshop-preview-content');
  const overview = textOf(content);
  assert.equal(buttonFor(content, 'V0 · 生产分析'), null);
  buttonFor(content, '查看详情').dispatch('click');
  await panel.wait();
  return { panel, content, calls, messages, fresh, overview };
}

test('V0 与其他阶段同级，统一从查看详情进入，V1 不重复展示分析和专项评分', async () => {
  const { panel, content, calls, overview } = await createAnalysisView();
  assert.match(overview, /首页.*V2.*待审阅.*V0 V1 V2 V3 V4/);
  assert.doesNotMatch(overview, /生产分析|专项评分/);
  assert.deepEqual(calls[1], { name: 'read_app_workshop_stage', stageId: 'scene-production', projectPath: 'D:/项目',
    workItemPath: 'work/pending.json', visualStage: 'V0' });
  const tabs = panel.get('workshop-visual-tabs');
  assert.deepEqual(tabs.children.map(node => node.textContent), ['V0 · 生产分析', 'V1 · 模块方案', 'V2 · 设计与生产']);
  assert.equal(tabs.children[0].attributes.get('aria-selected'), 'true');
  assert.match(textOf(content), /分析缺口.*缺少功能 B <script>.*生产分析专项评分.*8.0 分.*功能 · A/);
  assert.match(textOf(content), /选择主题.*预览模板.*两套配色.*主题集合.*长标题.*切换能力.*两张外观图.*恢复与对比度/);
  assert.equal(panel.get('workshop-stage-state').hidden, true);
  assert.equal(panel.get('workshop-stage-reset').hidden, true);
  assert.equal(panel.get('workshop-review-tabs').hidden, true);
  assert.equal(buttonFor(content, '打开审阅卡'), null);
  buttonFor(tabs, 'V1 · 模块方案').dispatch('click');
  await panel.wait();
  assert.match(textOf(content), /正式方案/);
  assert.doesNotMatch(textOf(content), /生产分析|选择主题|按评分改进/);
  assert.equal(panel.get('workshop-output-quality').hidden, true);
  assert.equal(panel.get('workshop-stage-reset').hidden, false);
  buttonFor(tabs, 'V0 · 生产分析').dispatch('click');
  await panel.wait();
  assert.match(textOf(content), /生产分析专项评分/);
  assert.doesNotMatch(textOf(content), /正式方案/);
});

test('缺失的 V0 仍可从同级标签查看缺口，不在概览生成空评分和操作', async () => {
  const { panel, overview, content } = await createAnalysisView({ status: 'missing' });
  assert.doesNotMatch(overview, /生产分析|专项评分/);
  assert.match(textOf(panel.get('workshop-preview-status')), /未填写 · 已覆盖 0\/2 项功能/);
  assert.match(textOf(content), /分析缺口.*尚未分析功能 A 和 B.*未评分/);
  assert.equal(buttonFor(content, '按评分改进'), null);
});

test('V0 按评分改进只投递一次，绑定分析稿和专项评分，不触发审批', async () => {
  const { panel, content, calls, messages } = await createAnalysisView();
  assert.equal(messages.length, 0);
  buttonFor(content, '按评分改进').dispatch('click');
  await panel.wait();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], calls[1]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]._workshopFeedbackOnly, true);
  assert.match(messages[0].content[0].text, /V0 生产分析卡/);
  const payload = JSON.parse(messages[0].content[0].text.split('\n')[1]);
  assert.equal(payload.visualStage, 'V0');
  assert.equal(payload.workItemPath, 'work/pending.json');
  assert.equal(payload.sourceVersion, 'source-1');
  assert.equal(payload.qualityKey, 'key-1');
  assert.deepEqual(payload.items.map(item => item.id), ['analysis']);
});

test('V0 冻结和只读宿主隐藏改进入口，点击后回读发现冻结或版本变动则停止发送', async () => {
  for (const options of [{ editable: false }, { localHost: true }]) {
    const { content, messages } = await createAnalysisView(options);
    assert.equal(buttonFor(content, '按评分改进'), null);
    assert.match(textOf(content), /8.0 分/);
    assert.deepEqual(messages, []);
  }
  for (const key of ['editable', 'sourceVersion', 'qualityKey']) {
    const { panel, content, fresh, messages } = await createAnalysisView();
    if (key === 'editable') fresh.editable = false;
    else fresh.quality[key] = 'changed';
    buttonFor(content, '按评分改进').dispatch('click');
    await panel.wait();
    assert.match(textOf(content), /生产分析已变更或冻结/);
    assert.deepEqual(messages, []);
  }
});

/** 每个入口独立挂载，记录登记参数、实际发送内容及剪贴板回退行为。 */
async function createRepairView({ reviews = [], overrides = {}, response = {}, unavailable = false, send, clipboard = true } = {}) {
  const calls = [], messages = [], copies = [];
  const snapshot = stageSnapshot();
  snapshot.current.state = reviews.length ? 'REVIEW' : 'RETURN';
  const repair = { workItemId: 'home', title: '首页', visualStage: 'V2', repairKey: 'home-repair',
    ...(!reviews.length && { reason: '调整主色', returnState: 'PROPOSAL' }) };
  const item = { ...moduleOverview[2], state: snapshot.current.state, repair, reviews, nextStep: '普通阶段说明' };
  const receipt = { requestId: 'request-home', workItemPath: item.workItemPath, projectPath: 'D:/项目',
    status: 'registered', message: '服务端登记的返修消息', ...overrides };
  /** 区分只读请求和返修登记，捕获意外重置或提交。 */
  async function callTool(name, args) {
    calls.push({ name, args: { ...args } });
    if (name === 'read_app_workshop_stage') {
      return { stageId: args.stageId, ...(args.moduleOverview ? { moduleOverview: [item] } : item) };
    }
    if (name === 'prepare_workshop_repair') return {
      workItemPath: item.workItemPath, repairKey: repair.repairKey, ...(args.batchId && { batchId: args.batchId }),
      workshopContinuation: receipt, ...response,
    };
    throw new Error('非预期工具 ' + name);
  }
  /** 保留完整参数以确认前端只转发登记消息与对应回执。 */
  async function sendMessage(...args) {
    messages.push(args);
    await send?.();
  }
  const panel = await createView(callTool, snapshot, undefined, clipboard ? {
    /** 记录复制内容，核对其中没有用户意见或内部路径。 */
    async writeText(text) { copies.push(text); },
  } : undefined, unavailable ? undefined : sendMessage);
  await panel.wait();
  return { panel, content: panel.get('workshop-preview-content'), calls, messages, copies, receipt };
}

for (const entry of ['概览', '详情']) {
  test('无审阅记录的待返修工作项从' + entry + '发送一次登记消息，等待中防双击', async () => {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const { panel, content, calls, messages, copies, receipt } = await createRepairView({ send: () => pending });
    assert.match(textOf(content), /待返修.*调整主色.*修订方案.*重新送审/);
    assert.doesNotMatch(textOf(content), /普通阶段说明/);
    if (entry === '详情') {
      buttonFor(content, '查看详情').dispatch('click');
      await panel.wait();
      assert.equal(panel.get('workshop-preview-status').textContent, '待返修');
      assert.match(textOf(content), /调整主色.*修订方案/);
    }
    assert.equal(buttonFor(content, '复制返修指令'), null);
    const button = buttonFor(content, '发送返修指令');
    button.dispatch('click');
    button.dispatch('click');
    await panel.wait();
    button.dispatch('click');
    finish();
    await panel.wait();
    assert.deepEqual(calls.map(({ name }) => name), [
      'read_app_workshop_stage', ...(entry === '详情' ? ['read_app_workshop_stage'] : []), 'prepare_workshop_repair',
    ]);
    assert.deepEqual(calls.at(-1).args, { projectPath: 'D:/项目', workItemPath: 'work/pending.json', repairKey: 'home-repair' });
    assert.deepEqual(messages, [[receipt.message, receipt]]);
    assert.match(textOf(content), /已提交返修指令/);
    assert.ok(buttonFor(content, '发送返修指令')?.disabled ?? true);
    assert.deepEqual(copies, []);
  });
}

test('返修消息已送达时不再向对话发送', async () => {
  const { panel, content, messages } = await createRepairView({ overrides: { status: 'waiting' } });
  buttonFor(content, '发送返修指令').dispatch('click');
  await panel.wait();
  assert.deepEqual(messages, []);
  assert.match(textOf(content), /已提交返修指令/);
});

test('另一窗口正在投递返修时不重发，也不提示手动发送', async () => {
  const { panel, content, messages } = await createRepairView({ overrides: { status: 'delivering' } });
  buttonFor(content, '发送返修指令').dispatch('click');
  await panel.wait();
  assert.deepEqual(messages, []);
  assert.match(textOf(content), /正在发送/);
  assert.equal(buttonFor(content, '复制返修指令'), null);
});

test('返修投递途中进入详情沿用同一个请求，原回执更新当前提示', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const { panel, content, messages } = await createRepairView({ send: () => pending });
  buttonFor(content, '发送返修指令').dispatch('click');
  buttonFor(content, '查看详情').dispatch('click');
  await panel.wait();
  assert.equal(buttonFor(content, '发送返修指令').disabled, true);
  finish();
  await panel.wait();
  assert.equal(messages.length, 1);
  assert.match(textOf(content), /已提交返修指令/);
});

test('回执项目、工作项、返修标识或批次错绑时提示刷新，不发送或复制', async () => {
  for (const options of [
    { overrides: { projectPath: 'D:/其他项目' } }, { overrides: { workItemPath: 'work/other.json' } },
    { response: { repairKey: 'other-repair' } }, { response: { batchId: 'other' } },
  ]) {
    const { panel, content, messages, calls } = await createRepairView(options);
    buttonFor(content, '发送返修指令').dispatch('click');
    await panel.wait();
    assert.equal(calls.at(-1).name, 'prepare_workshop_repair');
    assert.deepEqual(messages, []);
    assert.doesNotMatch(textOf(content), /已提交返修指令/);
    assert.match(textOf(content), /请刷新工坊/);
    assert.equal(buttonFor(content, '复制返修指令'), null);
  }
});

test('发送不可用时可复制原恢复指令，避免泄露退回意见和内部路径', async () => {
  const { panel, content, copies } = await createRepairView({ unavailable: true });
  buttonFor(content, '发送返修指令')?.dispatch('click');
  await panel.wait();
  buttonFor(content, '复制返修指令').dispatch('click');
  await panel.wait();
  assert.match(textOf(content), /已复制，请粘贴到原 Codex 对话/);
  assert.equal(copies.length, 1);
  assert.match(copies[0], /home · V2.*本轮返修意见.*无需重复执行或重置/);
  assert.doesNotMatch(copies[0], /调整主色|pending.json/);
});

test('退回意见仅展示一次，切换后按当前批次发送，失败时可手动复制', async () => {
  const reviews = ['first', 'second'].map((id) => ({ id, title: id, workItemPath: 'work/pending.json',
    decision: 'REJECTED', batchId: id, feedback: '修订意见' + id }));
  const { panel, content, calls, messages, receipt } = await createRepairView({
    reviews, clipboard: false,
    /** 模拟宿主拒绝发送，确认不会自动重试。 */
    async send() { throw new Error('宿主拒绝发送'); },
  });
  assert.equal(textOf(content).match(/修订意见first/g)?.length, 1);
  buttonFor(content, '查看详情').dispatch('click');
  await panel.wait();
  assert.equal(textOf(content).match(/修订意见first/g)?.length, 1);
  buttonFor(panel.get('workshop-review-tabs'), 'second').dispatch('click');
  assert.equal(textOf(content).match(/修订意见second/g)?.length, 1);
  buttonFor(content, '发送返修指令').dispatch('click');
  await panel.wait();
  assert.deepEqual(calls.at(-1), { name: 'prepare_workshop_repair', args: {
    projectPath: 'D:/项目', workItemPath: 'work/pending.json', repairKey: 'home-repair', batchId: 'second',
  } });
  assert.deepEqual(messages, [[receipt.message, receipt]]);
  assert.match(textOf(content), /失败|未能|无法|拒绝发送|未发送/);
  buttonFor(content, '复制返修指令').dispatch('click');
  await panel.wait();
  assert.match(textOf(content), /请手动复制/);
  const input = content.children[0].children.find(({ tag }) => tag === 'textarea');
  assert.ok(input.readOnly);
  assert.match(input.value, /home · V2 · second/);
  assert.doesNotMatch(input.value, /修订意见|first/);
});

test('新稿、受阻、同步、待送审及完成状态不展示返修入口', async () => {
  const repair = { workItemId: 'home', title: '首页', visualStage: 'V2', reason: '原意见', repairKey: 'home-repair' };
  const rejected = { id: 'old', title: '旧稿', decision: 'REJECTED' };
  const current = { ...moduleOverview[2], state: 'RETURN', repair };
  const items = [
    ...moduleOverview.slice(0, 2).map((item) => ({ ...item, repair, reviews: [rejected] })),
    ...[true, false].map((openable) => ({ ...current, reviews: [rejected, { ...current.reviews[0], openable }] })),
    { ...current, reviews: [{ id: 'selected', title: '同步', decision: 'ROUTES_SELECTED' }] },
  ];
  const panel = await createView(async (_, args) => ({ stageId: args.stageId, moduleOverview: items }), stageSnapshot());
  await panel.wait();
  const content = panel.get('workshop-preview-content');
  for (const label of ['待审阅', '待送审', '待同步', '受阻', '已完成']) assert.ok(textOf(content).includes(label));
  assert.doesNotMatch(textOf(content), /待返修|返修指令|原意见/);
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
  buttonFor(panel.get('workshop-preview-content').children[2], '查看详情').dispatch('click');
  assert.equal(calls[1].args.workItemPath, 'work/pending.json');
  assert.equal(calls[1].args.visualStage, 'V2');
  assert.equal(calls[1].args.moduleOverview, undefined);
  assert.equal(panel.get('workshop-module-overview-back').hidden, false);
  panel.get('workshop-module-overview-back').dispatch('click');
  await panel.wait();
  assert.equal(calls[2].args.moduleOverview, true);
  resolveDetails({ stageId: 'scene-production', workItemPath: 'work/pending.json', visualStage: 'V2',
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
  buttonFor(panel.get('workshop-preview-content'), '打开审阅卡').dispatch('click');
  await panel.wait();
  assert.deepEqual(calls, ['read_app_workshop_stage']);
  assert.match(panel.get('workshop-preview-status').textContent, /卡内审阅未就绪/);
});

test('Codex 待审入口绑定工作项与审阅身份，等待期间防止重复打开', async () => {
  const calls = [];
  let resolveOpen;
  const panel = await createView((name, args) => {
    calls.push({ name, args });
    if (name === 'open_workshop_inline_review') return new Promise((resolve) => { resolveOpen = resolve; });
    return Promise.resolve({ stageId: args.stageId, moduleOverview });
  }, { ...stageSnapshot(), editorSession: 'overview-session' }, () => ({
    /** 当前测试只检查送审中的按钮防重。 */
    open() {},
  }));
  await panel.wait();
  const button = buttonFor(panel.get('workshop-preview-content').children[2], '打开审阅卡');
  button.dispatch('click');
  assert.equal(button.textContent, '正在打开…');
  assert.equal(button.disabled, true);
  button.dispatch('click');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].name, 'open_workshop_inline_review');
  assert.equal(calls[1].args.workItemPath, 'work/pending.json');
  assert.equal(calls[1].args.reviewId, 'layout');
  resolveOpen({ html: '审阅卡', snapshot: { editorSession: 'child' } });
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
  const button = buttonFor(panel.get('workshop-preview-content'), '打开审阅卡');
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
    projectPath: 'D:/项目', editorId: 'overview-session', workItemPath: 'work/pending.json', reviewId: 'layout',
  });
  assert.equal(mounted[1].snapshot.editorSession, 'review-session');
  assert.equal(button.disabled, false);
});
test('打开审阅失败后不自动重放，用户再次点击成功后清除错误', async () => {
  let attempts = 0;
  const mounted = [];
  const panel = await createView(async (name, args) => {
    if (name !== 'open_workshop_inline_review') return { stageId: args.stageId, moduleOverview };
    if (++attempts === 1) throw new Error('审阅材料暂时无法读取。');
    return { snapshot: { editorSession: 'restored' } };
  }, { ...stageSnapshot(), editorSession: 'overview-session' }, () => ({ open(data) { mounted.push(data); } }));
  await panel.wait();
  const button = buttonFor(panel.get('workshop-preview-content'), '打开审阅卡');
  button.dispatch('click');
  await panel.wait();
  assert.equal(attempts, 1);
  assert.equal(button.textContent, '打开审阅卡');
  assert.equal(button.disabled, false);
  button.dispatch('click');
  await panel.wait();
  assert.equal(mounted[0].snapshot.editorSession, 'restored');
  assert.equal(button.textContent, '打开审阅卡');
  assert.equal(panel.get('workshop-preview-status').textContent, '');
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

/** 受阻可能发生在当前阶段，必须使用工作项的真实状态，不能依赖流程栏的 current 标签。 */
test('当前工程阻断展示全部原因和恢复路径，不拿其他项目的工作项代替', async () => {
  const stageId = 'foundation-engineering';
  const current = { path: 'work.json', projectId: 'mine', title: '基础工程', stageId, state: 'BLOCKED', blocking: ['等待接口', '待验证'] };
  const snapshot = { current, workItems: [current, { ...current, projectId: 'other', blocking: ['其他项目'] }],
    stages: [{ id: stageId, label: '基础开发', number: 4, status: 'current' }] };
  const panel = await createView(async () => ({ stageId, reviews: [] }), snapshot);
  await panel.wait();
  assert.equal(panel.get('workshop-stage-state').textContent, '受阻');
  const summary = panel.get('workshop-stage-summary');
  assert.match(textOf(summary), /等待接口、待验证.*研发流程 → 阶段 4 基础开发 → 基础工程.*继续验证/);
  assert.doesNotMatch(textOf(summary), /其他项目/);
  assert.equal(buttonFor(summary, '立即处理'), null);
});

/** 从下游进度提示直达上游，未请求回退时也不能把其他项目或同名的普通待审误开。 */
test('进度警告可跳转到项目最早的重审项，材料变化后不会改开其他待办', async () => {
  for (const stale of [true, false]) {
    const snapshot = stageSnapshot();
    const stageId = 'commercial-initiation';
    const project = { path: 'project.json', projectId: 'p', title: '立项', staleStageIds: [stageId], stageId: 'requirements-scope' };
    snapshot.workItems.push(project);
    const row = { id: 'concept', workItemPath: project.path, title: '构想', decision: 'PENDING', openable: true };
    if (stale) row.recheck = { key: 'original', message: '构想已修改' };
    const opens = [];
    const panel = await createView(async (name, args) => {
      if (args.moduleOverview) return { stageId: args.stageId, moduleOverview };
      if (name === 'read_app_workshop_stage') return { stageId, reviews: [row] };
      opens.push(args);
      return { title: row.title };
    }, snapshot, () => ({ open() {} }));
    await panel.wait();
    buttonFor(panel.get('workshop-warnings'), '前往重新确认').dispatch('click');
    await panel.wait();
    assert.equal(panel.get('workshop-preview-title').textContent, '立项');
    assert.deepEqual(opens.map((args) => [args.workItemPath, args.reviewId, args.recheckKey]),
      stale ? [['project.json', 'concept', 'original']] : []);
  }
});

/** 快捷按钮必须从最新模块详情取得对应会话，不能使用已被替换的送审代次。 */
test('顶部立即处理进入正确的受阻模块和 V 阶段，换稿后不自动开卡', async () => {
  for (const same of [true, false]) {
    const snapshot = stageSnapshot();
    const work = snapshot.workItems[2];
    work.visualStage = 'V2';
    const entry = { id: 'session', workItemPath: work.path, stageId: work.stageId, visualStage: 'V2',
      title: '登录设计', reviewVersion: 'original', decision: 'PENDING', openable: true };
    snapshot.reviewEntries = [entry];
    const opens = [];
    const panel = await createView(async (name, args) => {
      if (args.moduleOverview) return { stageId: work.stageId, moduleOverview: moduleOverview.map((item) =>
        item.workItemPath === work.path ? { ...item, visualStage: 'V2', reviews: [entry] } : item) };
      if (name === 'read_app_workshop_stage') return { stageId: args.stageId, workItemPath: args.workItemPath,
        visualStage: args.visualStage, reviews: [{ ...entry, id: 'slot', reviewVersion: same ? 'original' : 'new' }] };
      opens.push(args);
      return { title: entry.title };
    }, snapshot, () => ({ open() {} }));
    await panel.wait();
    buttonFor(panel.get('workshop-warnings'), '立即处理').dispatch('click');
    await panel.wait();
    assert.deepEqual(opens.map((args) => [args.workItemPath, args.reviewId]), same ? [[work.path, entry.id]] : []);
    if (!same) assert.match(textOf(panel.get('workshop-stage-summary')), /原审阅已变化/);
  }
});

/** 通过子卡的真实回调驱动队列，仅定位新快照中可操作的下一项，不自动打开。 */
test('提交后提示下一阶段待办但不预取，手动切换时丢弃迟到的定位', async () => {
  for (const manual of [false, true]) {
    let reviewed, finish;
    const stages = ['立项', '方案', '工程'].map((label, i) => ({ id: 'stage' + i, label }));
    const first = { id: 'first', stageId: stages[0].id, title: '构想', decision: 'PENDING', openable: true };
    const next = { ...first, id: 'next', stageId: stages[1].id, title: '待确认方案' };
    const snapshot = { stages, reviewEntries: [first], focusReviewId: first.id };
    const opened = [];
    const panel = await createView(async (name, args) => {
      if (name === 'read_app_workshop_stage') return { stageId: args.stageId, reviews: [] };
      if (name === 'read_app_workshop') return new Promise((resolve) => { finish = resolve; });
      opened.push(args.reviewId);
      return { title: '审阅' };
    }, snapshot, ({ onReviewed }) => { reviewed = onReviewed; return { open() {} }; });
    await panel.wait();
    reviewed(first.id);
    if (manual) panel.get('workshop-stages').children[2].children[0].dispatch('click');
    finish({ stages, reviewEntries: [{ ...first, decision: 'APPROVED' }, next] });
    await panel.wait();
    assert.equal(panel.get('workshop-preview-title').textContent, manual ? '工程' : '立项');
    if (!manual) assert.match(panel.get('workshop-next-step').textContent, /点击「方案」查看待审项/);
    assert.deepEqual(opened, ['first']);
  }
});

test('工坊按送审身份打开无工作项的立项，返回刷新时不重复打开', async () => {
  const calls = [];
  const entry = { stageId: 'commercial-initiation', id: 'first', title: '构想', decision: 'PENDING', openable: true };
  const snapshot = { stages: stageSnapshot().stages, reviewEntries: [entry], focusReviewId: entry.id, editorSession: 'main' };
  let close;
  let opened;
  const panel = await createView(async (name, args) => {
    calls.push({ name, args });
    if (name === 'read_app_workshop') return snapshot;
    if (name === 'read_app_workshop_stage') return { stageId: args.stageId, outputs: [] };
    return { title: '工坊立项' };
  }, snapshot, ({ onClose, root }) => {
    assert.equal(root.tag, 'workshop-preview');
    close = onClose;
    return { open(data) { opened = data.title; } };
  });
  await panel.wait();
  assert.equal(opened, '工坊立项');
  assert.equal(calls[1].name, 'open_workshop_inline_review');
  assert.equal(calls[1].args.workItemPath, '@project');
  assert.equal(calls[1].args.reviewId, entry.id);
  assert.match(textOf(panel.get('workshop-counts')), /待审阅 1/);
  close();
  await panel.wait();
  assert.equal(calls.filter(({ name }) => name === 'open_workshop_inline_review').length, 1);
  assert.ok(buttonFor(panel.get('workshop-preview-content'), '打开审阅卡'));
});

test('同阶段的记录与入口合并，只有可用的待审项使用新的会话 ID', async () => {
  const calls = [];
  const stageId = 'commercial-initiation';
  const row = { stageId, title: '立项', kind: 'concept', workItemPath: 'p.json', decision: 'PENDING' };
  const entries = [{ ...row, id: 'open', openable: true },
    { ...row, kind: 'another', title: '等待送审', id: 'wait', openable: false },
    { ...row, kind: 'direction', id: 'direction', decision: 'APPROVED', title: '当前方向', openable: true },
    { ...row, id: 'skip', decision: 'NOT_REQUIRED', title: '无需审阅' }];
  const panel = await createView(async (name, args) => {
    calls.push({ name, args });
    if (name === 'open_workshop_inline_review') throw new Error('请刷新');
    return { stageId, reviews: [{ ...row, id: 'stored', summary: '旧记录摘要' }], outputs: [] };
  }, { ...stageSnapshot(), current: { stageId }, reviewEntries: entries, editorSession: 'main' }, () => ({}));
  await panel.wait();
  const tabs = panel.get('workshop-review-tabs');
  const content = panel.get('workshop-preview-content');
  assert.equal(tabs.children.length, 3);
  assert.match(textOf(content), /旧记录摘要/);
  buttonFor(content, '打开审阅卡').dispatch('click');
  await panel.wait();
  assert.equal(calls[1].args.reviewId, 'open');
  for (const tab of tabs.children.slice(1)) {
    tab.dispatch('click');
    assert.equal(buttonFor(content, '打开审阅卡'), null);
  }
  assert.match(textOf(content), /当前方向.*已确认/);
});

test('数值工作台和实体链接没有工作项时仍可定位、自动打开及返回重开', async () => {
  for (const [number, stageId, kind, title] of [
    [2, 'requirements-scope', 'game_balance', '游戏数值工作台'],
    [5, 'scene-production', 'entity-review', '实体链接'],
  ]) {
    const entry = { stageId, kind, id: 'target', title, decision: 'PENDING', openable: true, workItemPath: '@project' };
    const snapshot = { stages: [{ id: stageId, label: title, number }], current: null, reviewEntries: [entry],
      focusReviewId: entry.id, editorSession: 'main' };
    const opened = [];
    const panel = await createView(async (name, args) => {
      if (name === 'read_app_workshop_stage') {
        assert.equal(args.workItemPath, undefined);
        return { stageId, moduleOverview: [], reviews: [], outputs: [] };
      }
      return { name, args };
    }, snapshot, () => ({ open(data) { opened.push(data); } }));
    await panel.wait();
    assert.equal(opened.length, 1);
    buttonFor(panel.get('workshop-preview-content'), kind === 'game_balance' ? '打开数值工作台' : '打开审阅卡').dispatch('click');
    await panel.wait();
    assert.equal(opened.length, 2);
    for (const { name, args } of opened) {
      assert.equal(name, 'open_workshop_inline_review');
      assert.equal(args.workItemPath, '@project');
      assert.equal(args.reviewId, 'target');
    }
  }
});

test('新送审进入已有模块的同名待审行，切换阶段忽略延迟的自动打开', async () => {
  const opened = [];
  let finish;
  const entry = { id: 'session', stageId: 'scene-production', workItemPath: 'work/pending.json',
    title: '布局审阅', visualStage: 'V2', kind: 'layout', decision: 'PENDING', openable: true };
  const panel = await createView(async (name, args) => {
    if (name === 'open_workshop_inline_review') {
      assert.equal(args.reviewId, 'session');
      return new Promise((resolve) => { finish = resolve; });
    }
    return { stageId: args.stageId, moduleOverview };
  }, { ...stageSnapshot(), editorSession: 'main', focusReviewId: entry.id, reviewEntries: [entry] },
  () => ({ open(data) { opened.push(data); } }));
  await panel.wait();
  assert.equal(textOf(panel.get('workshop-preview-content')).match(/布局审阅/g)?.length, 1);
  panel.get('workshop-stages').children[0].children[0].dispatch('click');
  finish({});
  await panel.wait();
  assert.equal(opened.length, 0);
});

/** 通过标签定位历史中的筛选、详情和媒体，不依赖布局顺序。 */
function historyNodes(root, tag) {
  return [...(root.tag === tag ? [root] : []), ...root.children.flatMap((child) => historyNodes(child, tag))];
}

/** 构造同名、状态不同的独立送审版本。 */
function historyRecord(id, status, decision = status) {
  return { id, title: '首页设计', stageId: 'scene-production', visualStage: 'V2', workItemTitle: '首页',
    status, decision, createdAt: '2026-03-05T01:30:00Z' };
}

test('历史按需查询，区分同名轮次、单项状态与原决定，重筛时回到第一页', async () => {
  const calls = [];
  const panel = await createView(async (name, args) => {
    if (name === 'read_app_workshop_stage') return { stageId: args.stageId, moduleOverview: [] };
    calls.push({ name, ...args });
    if (args.status) return { records: [], total: 0 };
    if (args.offset) return { records: [historyRecord('b0000001', 'SUPERSEDED', 'PENDING')], total: 11 };
    const records = [historyRecord('a0000001', 'RESET', 'APPROVED'), historyRecord('a0000002', 'STALE', 'REJECTED')];
    while (records.length < 10) records.push(historyRecord('c' + records.length, 'PENDING'));
    return { records, total: 11 };
  }, stageSnapshot());
  await panel.wait();
  assert.equal(calls.length, 0);
  const history = panel.get('workshop-history').children[0];
  history.open = true;
  history.dispatch('toggle');
  await panel.wait();
  assert.deepEqual(calls[0], { name: 'read_workshop_history', projectPath: 'D:/项目', workItemPath: 'work/pending.json',
    stageId: 'scene-production', visualStage: 'V2', offset: 0, limit: 10 });
  assert.match(textOf(history), /首页设计.*已重置.*原决定 已确认.*V2.*送审.*#a0000001/);
  assert.match(textOf(history), /首页设计.*已失效.*原决定 已退回.*#a0000002/);
  assert.equal(buttonFor(history, '上一页').disabled, true);
  buttonFor(history, '下一页').dispatch('click');
  await panel.wait();
  assert.equal(calls.at(-1).offset, 10);
  assert.match(textOf(history), /首页设计.*已有新版.*#b0000001/);
  assert.equal(buttonFor(history, '下一页').disabled, true);
  const [scope, stage, status] = historyNodes(history, 'select');
  scope.value = 'project'; scope.dispatch('change'); await panel.wait();
  stage.value = 'scene-production';
  stage.dispatch('change');
  await panel.wait();
  assert.equal(calls.at(-1).offset, 0);
  status.value = 'NOT_REQUIRED';
  status.dispatch('change');
  await panel.wait();
  assert.equal(calls.at(-1).stageId, 'scene-production');
  assert.equal(calls.at(-1).status, 'NOT_REQUIRED');
  assert.match(textOf(history), /没有符合筛选条件的记录/);
  scope.value = '@project'; scope.dispatch('change');
  await panel.wait();
  assert.equal(calls.at(-1).workItemPath, '@project');
  assert.equal(calls.at(-1).status, undefined);
  assert.equal(calls.at(-1).stageId, undefined);
});

/** 打开已重置的原始记录，验证普通选择题与视角决定都只读展示。 */
async function historyChoiceText(content, selectedId) {
  const record = { ...historyRecord('choices', 'RESET', 'APPROVED'), content, selectedId };
  const snapshot = stageSnapshot(), { get, window } = await createView(async () => ({ moduleOverview: [] }), snapshot);
  const history = get('history-test'); await window.mountWorkshopHistory({ root: history, snapshot, callTool: async () => ({ record }) }).open(record.id);
  for (const tag of ['input', 'script', 'img']) assert.equal(historyNodes(history, tag).length, 0);
  return textOf(history);
}
test('只读回看逐题显示实际选择，推荐项不代选，题目与选项仅作文本', async () => {
  const text = await historyChoiceText({ choiceGroups: [{ id: 'q1', title: '<script>路线</script>', multiple: true, options: [
    { id: 'o1', label: '直达', recommended: true }, { id: 'o2', label: '<img>沿海' }, { id: 'o3', label: '山区' },
  ] }], choiceAnswers: [{ groupId: 'q1', optionIds: ['o2', 'o3'] }] });
  assert.match(text, /<script>路线<\/script>.*多选.*候选 直达（推荐）.*已选 <img>沿海.*已选 山区/);
});
test('视角回看区分多项推荐和实际确认的主次视角及参数', async () => {
  const camera = { recommendedIds: ['side', 'top'], candidates: [
    { id: 'side', label: '<img>侧面' }, { id: 'top', label: '俯视' }, { id: 'free', label: '自由' }] };
  const selectionDetails = { settings: [{ name: '范围', value: '半场' }],
    additionalViews: [{ id: 'side', settings: [{ name: '范围', value: '八格' }] }] };
  const text = await historyChoiceText({ reviewKind: 'game-camera', camera, selectionDetails }, 'free');
  assert.match(text, /推荐视角 · <img>侧面、俯视.*已选主视角 · 自由.*范围 · 半场.*已选附加视角 · <img>侧面.*范围 · 八格/);
  assert.doesNotMatch(text, /已选(主|附加)视角 · 俯视/);
});

test('已完成模块可直达只读归档，首图按点击加载，原型只显示源码，其他媒体按需读取且拒绝外链', async () => {
  const calls = [];
  const record = { ...historyRecord('edition1', 'APPROVED'), selectedId: 'dark', feedback: '保留深色主题',
    content: { reviewText: '主题方案', prototypeHtml: '<script>throw 1</scr' + 'ipt>', unavailable: ['配图已丢失'] },
    events: [{ status: 'REJECTED', feedback: '调整对比度', changes: { contrast: 5 } }, { status: 'APPROVED' }],
    assets: [{ id: 'image', title: '设计稿', mimeType: 'image/png' }, { id: 'music', title: '音乐', mimeType: 'audio/mpeg' },
      { id: 'clip', title: '动画', mimeType: 'video/mp4' }, { id: 'bad', title: '外部图', mimeType: 'image/png' }] };
  const dataUrls = { image: 'data:image/png;base64,QQ==', music: 'data:audio/mpeg;base64,Qg==',
    clip: 'data:video/mp4;base64,Qw==', bad: 'https://example.org/file' };
  const panel = await createView(async (name, args) => {
    if (name === 'read_app_workshop_stage') return { stageId: args.stageId,
      moduleOverview: [{ ...moduleOverview[0], reviews: [{ ...record, historyId: record.id }] }] };
    calls.push({ name, ...args });
    return args.assetId ? { dataUrl: dataUrls[args.assetId] } : { record };
  }, stageSnapshot());
  await panel.wait();
  const modules = panel.get('workshop-preview-content');
  assert.match(textOf(modules), /已完成.*首页设计.*已确认/);
  assert.equal(buttonFor(modules, '打开审阅卡'), null);
  buttonFor(modules, '回看记录').dispatch('click');
  await panel.wait();
  const history = panel.get('workshop-history').children[0];
  assert.equal(history.open, true);
  assert.deepEqual(calls, [{ name: 'read_workshop_history', projectPath: 'D:/项目',
    workItemPath: 'work/pending.json', recordId: 'edition1' }]);
  assert.equal(historyNodes(history, 'img').length, 0);
  assert.match(textOf(history), /只读回看.*已选 dark.*保留深色主题.*主题方案.*配图已丢失.*状态变更.*调整对比度/);
  assert.equal(buttonFor(history, '重置此审阅'), null);
  for (const details of historyNodes(history, 'details').slice(1)) {
    details.open = true;
    details.dispatch('toggle');
  }
  assert.ok(historyNodes(history, 'pre').some((node) => node.textContent === record.content.prototypeHtml));
  assert.match(textOf(history), /"contrast": 5/);
  assert.equal(historyNodes(history, 'script').length, 0);
  let stopped = 0;
  for (const [title, tag, assetId] of [['设计稿', 'img', 'image'], ['音乐', 'audio', 'music'], ['动画', 'video', 'clip']]) {
    buttonFor(history, title).dispatch('click');
    await panel.wait();
    const player = historyNodes(history, tag)[0];
    assert.equal(player.src, dataUrls[assetId]);
    assert.equal(calls.at(-1).assetId, assetId);
    assert.equal(calls.at(-1).recordId, record.id);
    if (tag !== 'img') player.pause = () => { stopped += 1; };
  }
  buttonFor(history, '外部图').dispatch('click');
  await panel.wait();
  assert.equal(stopped, 2);
  assert.equal(historyNodes(history, 'img').length, 0);
  assert.match(textOf(history), /归档媒体无效/);
  assert.ok(calls.every(({ name }) => name === 'read_workshop_history'));
  buttonFor(history, '返回工作项概览').dispatch('click');
  assert.equal(history.open, false);
  assert.ok(buttonFor(modules, '回看记录'));
  assert.equal(historyNodes(history, 'img').length, 0);
});

test('阶段回读排除旧审阅和失效焦点，仅保留本轮已确认及返修项，回看仍可用', async () => {
  const stageId = 'commercial-initiation';
  const entry = { stageId, id: 'focus', workItemPath: 'p.json', title: '构想', decision: 'PENDING', openable: true };
  const calls = [];
  const panel = await createView(async (name, args) => {
    calls.push({ name, ...args });
    if (name === 'read_app_workshop_stage') return { stageId, outputs: [], reviews: [
      { ...entry, id: 'stored', status: 'RESET', historyId: 'old' },
      { ...entry, id: 'another', title: '方向', decision: 'APPROVED', historyId: 'valid' },
      { ...entry, id: 'revision', title: '关卡', decision: 'REJECTED', feedback: '调整难度' },
      { ...entry, id: 'superseded', title: '旧主题', status: 'SUPERSEDED' },
      { ...entry, id: 'inactive', title: '退出本轮', current: false },
      { ...entry, id: 'stale', title: '已过期', status: 'STALE' },
      { ...entry, id: 'changed', title: '交互', sourceChanged: true, status: 'APPROVED', decision: 'APPROVED' },
    ] };
    if (name === 'read_workshop_history') return { record: { ...entry, id: 'valid', status: 'APPROVED',
      incomplete: true, notice: '原稿未保存', content: { summary: '可核验的摘要' } } };
    throw new Error('不应打开编辑器');
  }, { ...stageSnapshot(), current: { stageId }, reviewEntries: [entry], editorSession: 'main', focusReviewId: 'focus' }, () => ({}));
  await panel.wait();
  const tabs = panel.get('workshop-review-tabs');
  assert.equal(tabs.children.length, 2);
  assert.match(textOf(tabs), /方向.*已确认.*关卡.*待修改/);
  assert.match(textOf(panel.get('workshop-preview-content')), /调整难度/);
  assert.doesNotMatch(textOf(panel.get('workshop-counts')), /待审阅/);
  tabs.children[0].dispatch('click');
  assert.equal(buttonFor(panel.get('workshop-preview-content'), '打开审阅卡'), null);
  buttonFor(panel.get('workshop-preview-content'), '回看记录').dispatch('click');
  await panel.wait();
  assert.deepEqual(calls.map(({ name }) => name), ['read_app_workshop_stage', 'read_workshop_history']);
  assert.equal(calls.at(-1).recordId, 'valid');
  assert.match(textOf(panel.get('workshop-history')), /只读回看.*原稿未保存.*可核验的摘要/);
});

test('读取阶段详情时审阅已撤下，不从带代次的总览缓存恢复入口或焦点', async () => {
  const stageId = 'commercial-initiation';
  const entry = { stageId, id: 'old', workItemPath: 'p.json', title: '旧构想', decision: 'PENDING',
    reviewVersion: 'first', openable: true };
  const calls = [];
  const panel = await createView(async (name) => {
    calls.push(name);
    return { stageId, reviews: [], outputs: [] };
  }, { ...stageSnapshot(), current: { stageId }, reviewEntries: [entry], editorSession: 'main', focusReviewId: entry.id }, () => ({}));
  await panel.wait();
  assert.deepEqual(calls, ['read_app_workshop_stage']);
  assert.doesNotMatch(textOf(panel.get('workshop-preview-content')), /旧构想/);
  assert.doesNotMatch(textOf(panel.get('workshop-counts')), /待审阅/);
});

test('模块概览按批次排除同名失效记录，不将晚到的旧入口挂到有效批次', async () => {
  const entry = { id: 'obsolete', stageId: 'scene-production', kind: 'layout', title: '布局审阅',
    workItemPath: 'work/pending.json', visualStage: 'V2', decision: 'PENDING', batchId: 'old', openable: true };
  const calls = [];
  const panel = await createView(async (name) => {
    calls.push(name);
    return { stageId: entry.stageId, moduleOverview: [{ ...moduleOverview[2], reviews: [
      { ...entry, id: 'layout-old', sourceChanged: true, decision: 'APPROVED', historyId: 'archive' },
      { ...entry, id: 'layout-new', batchId: 'new', openable: false },
    ] }] };
  }, { ...stageSnapshot(), reviewEntries: [entry], focusReviewId: entry.id }, () => ({}));
  await panel.wait();
  const content = panel.get('workshop-preview-content');
  assert.equal(textOf(content).match(/布局审阅/g)?.length, 1);
  assert.equal(buttonFor(content, '打开审阅卡'), null);
  assert.equal(buttonFor(content, '回看记录'), null);
  assert.deepEqual(calls, ['read_app_workshop_stage']);
});

test('未绑定实体查询使用项目范围，切换筛选或关闭后不回填过期响应，错误详情可重试', async () => {
  let finishList, finishRecord;
  let reads = 0;
  const calls = [];
  const record = historyRecord('new', 'APPROVED');
  const panel = await createView(async (name, args) => {
    if (name === 'read_app_workshop_stage') return { stageId: args.stageId, reviews: [], outputs: [] };
    calls.push({ name, ...args });
    if (!args.status && !args.recordId) return new Promise((resolve) => { finishList = resolve; });
    if (!args.recordId) return { records: [record], total: 1 };
    if (++reads === 1) return { record: { ...record, id: 'other' } };
    return new Promise((resolve) => { finishRecord = resolve; });
  }, { current: null, stages: [stageSnapshot().stages[0]] });
  await panel.wait();
  const history = panel.get('workshop-history').children[0];
  history.open = true;
  history.dispatch('toggle');
  const status = historyNodes(history, 'select')[1];
  status.value = 'APPROVED';
  status.dispatch('change');
  await panel.wait();
  finishList({ records: [], total: 0 });
  await panel.wait();
  buttonFor(history, '回看').dispatch('click');
  await panel.wait();
  assert.match(textOf(history), /审阅版本不匹配/);
  buttonFor(history, '重试').dispatch('click');
  history.open = false;
  history.dispatch('toggle');
  finishRecord({ record });
  await panel.wait();
  assert.doesNotMatch(textOf(history), /只读回看|首页设计/);
  history.open = true;
  history.dispatch('toggle');
  await panel.wait();
  assert.ok(buttonFor(history, '回看'));
  assert.ok(calls.every(({ workItemPath }) => workItemPath === '@project'));
});

test('有当前工作项时独立实体仍可从当前卡直达并返回自己的历史列表', async () => {
  const entry = { stageId: 'scene-production', id: 'link', title: '独立实体审阅', kind: 'entity-review',
    decision: 'APPROVED', workItemPath: '@project', historyId: 'entity1' };
  const record = { ...entry, id: entry.historyId, status: 'APPROVED', content: { summary: '实体字段' } };
  const calls = [];
  const panel = await createView(async (name, args) => {
    if (name === 'read_app_workshop_stage') return { stageId: args.stageId, moduleOverview };
    calls.push({ name, ...args });
    return args.recordId ? { record } : { records: [record], total: 1 };
  }, { ...stageSnapshot(), reviewEntries: [entry] });
  await panel.wait();
  const history = panel.get('workshop-history');
  buttonFor(panel.get('workshop-preview-content'), '回看记录').dispatch('click');
  await panel.wait();
  assert.match(textOf(history), /只读回看.*实体字段/);
  buttonFor(history, '返回记录列表').dispatch('click');
  await panel.wait();
  assert.ok(buttonFor(history, '回看'));
  assert.equal(calls[0].recordId, entry.historyId);
  assert.deepEqual(calls.map(({ workItemPath }) => workItemPath), ['@project', '@project']);
});

test('从按需读取的工作项打开时，原记录和制作轮次共同标记本地输入', async () => {
  const snapshot = { ...stageSnapshot(), editorSession: 'main' };
  snapshot.current.reviewRound = 'first';
  let route;
  let identity;
  const panel = await createView(async (name, args) => {
    if (name === 'open_workshop_inline_review') return { html: '<main>布局</main>', snapshot: { editorSession: 'review' } };
    return { stageId: args.stageId, moduleOverview };
  }, snapshot, () => ({
    /** 只观察导航携带的项目与模块归属。 */
    prepare(context, owner) { route = [context.back, owner.path, owner.reviewRound]; },
    /** 按需打开没有预登记的会话编号，沿用服务端记录编号。 */
    open(_data, id) { identity = id; },
  }));
  await panel.wait();
  buttonFor(panel.get('workshop-preview-content'), '打开审阅卡').dispatch('click');
  await panel.wait();
  assert.deepEqual(route, ['返回工作项概览', 'work/pending.json', 'first']);
  assert.equal(identity, 'layout');
});
