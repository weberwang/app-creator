import assert from 'node:assert/strict';
import { createCardClient } from './workshop-card-client-fixture.mjs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { buildSketchLabels } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-labels.mjs';
import { allowWorkshopEditorHandoff } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';

/** 用宿主协议模拟卡片，验证草图展示和真实用户操作。 */
async function createPanel() {
  const nodes = new Map();
  const requests = [];
  let listener;

  /** 只实现卡片使用的元素接口，避免依赖桌面或浏览器。 */
  function createElement() {
    const handlers = new Map();
    const classes = new Set();
    return {
      children: [], hidden: false, value: '', style: {},
      classList: { add(name) { classes.add(name); }, remove(name) { classes.delete(name); }, toggle(name, active) { if (active) classes.add(name); else classes.delete(name); }, contains: (name) => classes.has(name) },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {},
      addEventListener(type, handler) { handlers.set(type, handler); },
      dispatch(type) { handlers.get(type)?.({ preventDefault() {} }); },
    };
  }

  /** 为固定标识复用同一个元素。 */
  function getNode(id) {
    if (!nodes.has(id)) nodes.set(id, createElement());
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const document = { getElementById: getNode, createElement };
  const context = createContext({
    document,
    window: {
      parent, setTimeout() {}, clearTimeout() {},
      addEventListener(_type, handler) { listener = handler; },
    },
  });
  const html = await readFile(new URL('../../skills/app-workflow-control/assets/v2-sketch-review.html', import.meta.url), 'utf8');
  const tabs = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-tabs.js', import.meta.url), 'utf8');
  const markdown = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-markdown.html', import.meta.url), 'utf8');
  // 让卡片运行共享图解代码，核对送审内容与当前选中项的实际绑定。
  runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-visual.js', import.meta.url), 'utf8'), context);
  runInContext(tabs, context);
  for (const [, script] of markdown.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 传入宿主消息后等待异步回调，保证检查的是最终界面状态。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  const currentRequest = () => requests.at(-1);
  await deliver({ id: currentRequest().id, result: {} });
  return { getNode, requests, deliver, currentRequest,
    /** 模拟已挂载的 Codex 卡片交接组件。 */
    enableCardClient() { context.window.workshopCardClient = createCardClient(); } };
}

/** 一组带重叠区域和显示实体的草图审阅快照。 */
function sample(decision = 'PENDING', feedback = '') {
  return {
    token: 'a'.repeat(32), title: '报名页面草图', designSummary: '展示报名信息与提交状态', decision, feedback,
    referenceResearch: { entries: [{ label: '本地方案', summary: '表单和提交反馈保持靠近', source: 'project/notes.md' }] },
    researchContext: { projectPath: 'E:/workshop', workItemPath: 'work/registration.json',
      planRef: { path: 'work/plan.json', sha256: 'f'.repeat(64) }, reviewVersion: 3 },
    ...(decision === 'APPROVED' && { continuation: { projectPath: 'E:/workshop', workItemPath: 'work/registration.json',
      decisionRef: { path: 'evidence/sketch-reviewed.json', sha256: 'd'.repeat(64) } } }),
    sketches: [{
      id: 'ready', name: '填写状态', stateId: 'form-ready', state: '表单待提交',
      regions: [
        { label: '报名表单', x: 10, y: 10, width: 80, height: 60 },
        { label: '提交按钮', x: 30, y: 55, width: 40, height: 10 },
      ],
    }, { id: 'loading', name: '提交中', stateId: 'form-loading', state: '提交中', regions: [{ label: '进度', x: 5, y: 5, width: 90, height: 90 }] }],
    entities: [{ id: 'registration', name: '报名记录', fields: [{ id: 'name', name: '姓名', type: '文本', meaning: '报名人姓名' }] }],
  };
}

/** 将展示工具结果送入卡片。 */
async function open(panel, state = sample(), source) {
  const snapshot = { ...state, sketchLabels: buildSketchLabels(state.sketches) };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: snapshot } }, source);
}

/** 表单提交期间只改变按钮反馈，两个业务状态使用同一张草图。 */
function sharedSketch(decision = 'PENDING') {
  const state = sample(decision);
  const [ready, loading] = state.sketches;
  ready.variants = [{ stateId: loading.stateId, state: loading.state, difference: '提交按钮显示进度并阻止重复点击。' }];
  return { ...state, sketches: [ready], tabReview: { token: state.token, edits: [] } };
}

test('多个业务状态共用一张草图时显示差异，仍按服务端决定整体确认', async () => {
  const panel = await createPanel();
  await open(panel, sharedSketch());
  assert.equal(panel.getNode('sketches').children.length, 1);
  assert.equal(panel.getNode('sketch-tabs').hidden, true);
  assert.equal(panel.getNode('variants-section').hidden, false);
  const row = panel.getNode('variant-actions');
  assert.equal(row.children[3].textContent, '填写状态 / 提交中的差异表现');
  assert.equal(row.children[4].textContent, 'V1 状态 form-loading · 提交按钮显示进度并阻止重复点击。');
  panel.getNode('approve').dispatch('click');
  const request = panel.currentRequest();
  assert.equal(request.params.name, 'submit_production_sketch_review');
  assert.equal(request.params.arguments.decision, 'APPROVED');
  await panel.deliver({ id: request.id, result: { structuredContent: sharedSketch('APPROVED') } });
  assert.equal(row.children[0].hidden, true);
  assert.match(row.children[4].textContent, /阻止重复点击/);
});

test('差异意见跨页签保留，修改与删除分别针对局部表现并统一提交', async () => {
  const panel = await createPanel();
  const state = sharedSketch();
  state.sketches[0].variants.push({ stateId: 'form:invalid', state: '填写有误', difference: '标出待修正的字段。' });
  state.sketches.push({ id: 'done', name: '完成页', stateId: 'form-done', state: '已提交', regions: [] });
  await open(panel, state);
  const grid = panel.getNode('variant-actions');
  const tabs = panel.getNode('sketch-tabs');
  assert.equal(grid.children.length, 2);
  assert.equal(tabs.children.length, 2);
  grid.children[0].children[0].children[0].dispatch('click');
  const input = grid.children[0].children[1].children[0];
  input.value = '按钮内展示进度';
  input.dispatch('input');
  tabs.children[1].dispatch('click');
  assert.equal(panel.getNode('variants-section').hidden, true);
  assert.equal(tabs.children[0].children[1].textContent, '未保存');
  assert.equal(panel.getNode('approve').disabled, true);
  assert.equal(panel.getNode('research').disabled, true);
  tabs.children[0].dispatch('click');
  assert.equal(grid.children[0].children[1].children[0].value, input.value);
  grid.children[0].children[1].children[1].children[0].dispatch('click');
  let request = panel.currentRequest();
  const edit = { id: 'sketch-variant:ready:form-loading', label: '填写状态 / 提交中的差异表现',
    operation: 'edit', description: input.value };
  assert.equal(request.params.name, 'save_workshop_review_tab');
  assert.equal(request.params.arguments.id, edit.id);
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [edit] } } });
  grid.children[1].children[0].children[1].dispatch('click');
  request = panel.currentRequest();
  const remove = { id: 'sketch-variant:ready:form%3Ainvalid', label: '填写状态 / 填写有误的差异表现', operation: 'delete' };
  assert.equal(request.params.arguments.id, remove.id);
  assert.equal(request.params.arguments.operation, 'delete');
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [edit, remove] } } });
  assert.equal(grid.children.length, 2);
  assert.equal(panel.getNode('research').disabled, true);
  assert.equal(panel.getNode('approve').disabled, false);
  panel.getNode('approve').dispatch('click');
  const { decision, feedback } = panel.currentRequest().params.arguments;
  assert.equal(decision, 'REJECTED');
  assert.match(feedback, /提交中的差异表现.*按钮内展示进度/);
  assert.match(feedback, /删除「填写状态 \/ 填写有误的差异表现」/);
});

test('工具结果展示状态草图及对应图例', async () => {
  const panel = await createPanel();
  await open(panel);
  assert.equal(panel.getNode('review').hidden, false);
  assert.equal(panel.getNode('title').textContent, '报名页面草图');
  const sketch = panel.getNode('sketches').children[0].children;
  assert.equal(sketch[0].textContent, '填写状态');
  assert.equal(sketch[1].textContent, '表单待提交 · V1 状态 form-ready');
  assert.equal(sketch[2].children[0].style.left, '10%');
  assert.equal(sketch[2].children[1].style.width, '40%');
  const labels = panel.getNode('state-labels');
  assert.match(labels.className, /review-grid/);
  assert.deepEqual(labels.children.map((item) => item.children[4].textContent), ['报名表单', '提交按钮']);
  assert.equal(panel.getNode('common-labels-section').hidden, true);
  assert.equal(panel.getNode('sketch-tabs').children.length, 2);
  panel.getNode('sketch-tabs').children[1].dispatch('click');
  assert.equal(panel.getNode('sketches').children[0].children[0].textContent, '提交中');
});

test('已登记的确认和修改意见展示并锁定操作', async () => {
  const panel = await createPanel();
  await open(panel, sample('APPROVED'));
  assert.match(panel.getNode('status').textContent, /已确认/);
  assert.equal(panel.requests.some((request) => request.method === 'ui/message'), false);
  const other = await createPanel();
  await open(other, sample('REJECTED', '将按钮移到页面底部'));
  assert.match(other.getNode('status').textContent, /等待调整/);
  assert.equal(other.getNode('feedback').value, '将按钮移到页面底部');
  assert.equal(other.getNode('approve').disabled, true);
  assert.equal(other.requests.some((request) => request.method === 'tools/call'), false);
});

test('用户在卡片中提交确认及修改意见，失败时保留输入', async () => {
  const panel = await createPanel();
  await open(panel);
  panel.getNode('feedback').value = '将按钮移到页面底部';
  panel.getNode('approve').dispatch('click');
  let request = panel.currentRequest();
  assert.equal(request.params.name, 'submit_production_sketch_review');
  assert.equal(request.params.arguments.decision, 'REJECTED');
  assert.equal(request.params.arguments.feedback, '将按钮移到页面底部');
  await panel.deliver({ id: request.id, result: { isError: true, content: [{ type: 'text', text: '重试' }] } });
  assert.equal(panel.getNode('feedback').value, '将按钮移到页面底部');
  panel.getNode('approve').dispatch('click');
  request = panel.currentRequest();
  await panel.deliver({ id: request.id, result: { structuredContent: {
    ...sample('REJECTED', '将按钮移到页面底部'), decisionRef: { path: 'evidence/sketch-rejected.json' },
  } } });
  assert.match(panel.getNode('status').textContent, /等待调整/);
  assert.equal(panel.currentRequest().method, 'ui/message');
  assert.match(panel.currentRequest().params.content[0].text, /用户意见「将按钮移到页面底部」/);
  const approved = await createPanel();
  await open(approved);
  approved.getNode('approve').dispatch('click');
  request = approved.currentRequest();
  assert.equal(request.params.arguments.decision, 'APPROVED');
  await approved.deliver({ id: request.id, result: { structuredContent: sample('APPROVED') } });
  assert.match(approved.getNode('status').textContent, /已确认/);
  const automatic = approved.currentRequest();
  assert.equal(automatic.method, 'ui/message');
  assert.match(automatic.params.content[0].text, /审阅《报名页面草图》已确认/);
  await approved.deliver({ id: automatic.id, result: { isError: true } });
  assert.match(approved.getNode('notice').textContent, /确认已保存/);
  assert.equal(approved.getNode('approve').disabled, false);
  approved.getNode('approve').dispatch('click');
  const retry = approved.currentRequest();
  assert.equal(retry.method, 'ui/message');
  await approved.deliver({ id: retry.id, result: {} });
  assert.equal(approved.getNode('approve').disabled, true);
});

test('显示方案与参考说明使用服务端渲染的 Markdown', async () => {
  const panel = await createPanel();
  const state = sample();
  state.designSummary = '**表单**';
  state.designSummaryHtml = '<p><strong>表单</strong></p>';
  state.referenceResearch.entries[0].summaryHtml = '<p><em>参考说明</em></p>';
  await open(panel, state);
  assert.equal(panel.getNode('summary').innerHTML, '<p><strong>表单</strong></p>');
  assert.equal(panel.getNode('research-entries').children[0].children[1].innerHTML, '<p><em>参考说明</em></p>');
  assert.equal(panel.getNode('research-entries').children[0].children.length, 2);
});

test('外部来源和重复结果不能替换当前草图', async () => {
  const panel = await createPanel();
  await open(panel, sample(), {});
  assert.notEqual(panel.getNode('title').textContent, '报名页面草图');
  await open(panel);
  await open(panel, { ...sample(), title: '其他草图' });
  assert.equal(panel.getNode('title').textContent, '报名页面草图');
});

test('每个状态的修改或删除可单独保存并在统一提交时带上', async () => {
  const panel = await createPanel();
  const state = { ...sample(), tabReview: { token: 'a'.repeat(32), edits: [] } };
  await open(panel, state);
  const actions = panel.getNode('tab-actions');
  actions.children[0].children[0].dispatch('click');
  const input = actions.children[1].children[0];
  input.value = '改为可编辑的表单';
  input.dispatch('input');
  assert.equal(panel.getNode('approve').disabled, true);
  actions.children[1].children[1].children[0].dispatch('click');
  let request = panel.currentRequest();
  assert.equal(request.params.name, 'save_workshop_review_tab');
  assert.equal(request.params.arguments.id, 'ready');
  const first = { id: 'ready', label: '表单待提交', operation: 'edit', description: '改为可编辑的表单' };
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [first] } } });
  panel.getNode('sketch-tabs').children[1].dispatch('click');
  actions.children[0].children[1].dispatch('click');
  request = panel.currentRequest();
  assert.equal(request.params.arguments.id, 'loading');
  assert.equal(request.params.arguments.operation, 'delete');
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token,
    edits: [first, { id: 'loading', label: '提交中', operation: 'delete' }] } } });
  panel.getNode('approve').dispatch('click');
  request = panel.currentRequest();
  assert.equal(request.params.name, 'submit_production_sketch_review');
  assert.equal(request.params.arguments.decision, 'REJECTED');
  assert.match(request.params.arguments.feedback, /改为可编辑的表单/);
  assert.match(request.params.arguments.feedback, /删除「提交中」/);
});

test('同状态草图网格可单独编辑删除，和状态意见共同提交', async () => {
  const panel = await createPanel();
  const state = { ...sample(), tabReview: { token: 'a'.repeat(32), edits: [] } };
  state.sketches.push({ id: 'ready-alt', name: '另一张草图', state: '表单待提交', regions: [] });
  await open(panel, state);
  const grid = panel.getNode('sketch-actions');
  assert.match(grid.className, /review-grid/);
  assert.equal(grid.children.length, 2);
  grid.children[1].children[0].children[1].dispatch('click');
  let request = panel.currentRequest();
  assert.equal(request.params.arguments.id, 'sketch:ready-alt');
  assert.equal(request.params.arguments.operation, 'delete');
  const deleted = { id: 'sketch:ready-alt', label: '另一张草图', operation: 'delete' };
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [deleted] } } });
  const actions = panel.getNode('tab-actions');
  actions.children[0].children[0].dispatch('click');
  actions.children[1].children[0].value = '调整表单状态';
  actions.children[1].children[0].dispatch('input');
  actions.children[1].children[1].children[0].dispatch('click');
  request = panel.currentRequest();
  const edit = { id: 'ready', label: '表单待提交', operation: 'edit', description: '调整表单状态' };
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [deleted, edit] } } });
  assert.equal(panel.getNode('approve').textContent, '确认审阅');
  panel.getNode('approve').dispatch('click');
  request = panel.currentRequest();
  assert.equal(request.params.arguments.decision, 'REJECTED');
  assert.match(request.params.arguments.feedback, /删除「另一张草图」/);
  assert.match(request.params.arguments.feedback, /调整表单状态/);
});

test('本地参考始终展示，用户点击后才请求联网并绑定当前状态', async () => {
  const panel = await createPanel();
  panel.enableCardClient();
  const state = sample();
  await open(panel, state);
  assert.match(panel.getNode('research-entries').children[0].children[1].textContent, /表单和提交反馈/);
  assert.equal(panel.requests.some((request) => request.method === 'ui/message'), false);
  panel.getNode('sketch-tabs').children[1].dispatch('click');
  panel.getNode('research').dispatch('click');
  let request = panel.currentRequest();
  assert.equal(request.method, 'ui/message');
  assert.match(request.params.content[0].text, /v2-online-reference/);
  assert.match(request.params.content[0].text, /提交中/);
  assert.match(request.params.content[0].text, /work\/plan\.json/);
  // 宿主逐字核对专项指令，实际卡片消息须能通过交接校验。
  const session = { scope: { view: 'v2-sketch-review.html' }, snapshot: state };
  assert.equal(allowWorkshopEditorHandoff(request.params.content[0].text, session), true);
  assert.equal(allowWorkshopEditorHandoff(request.params.content[0].text.replace('plan.json', 'other.json'), session), false);
  await panel.deliver({ id: request.id, result: { isError: true } });
  assert.equal(panel.getNode('research').disabled, false);
  panel.getNode('research').dispatch('click');
  request = panel.currentRequest();
  await panel.deliver({ id: request.id, result: {} });
  assert.equal(panel.getNode('research').disabled, true);
  assert.equal(panel.getNode('approve').disabled, true);
});

test('单状态可选择使用本地参考继续，且不提交草图确认', async () => {
  const panel = await createPanel();
  panel.enableCardClient();
  const single = sample('NOT_REQUIRED');
  single.sketches = [single.sketches[0]];
  single.referenceResearch.entries = [];
  await open(panel, single);
  assert.equal(panel.getNode('empty-research').hidden, false);
  assert.equal(panel.getNode('approve').textContent, '确认审阅');
  panel.getNode('approve').dispatch('click');
  const request = panel.currentRequest();
  assert.equal(request.method, 'ui/message');
  assert.match(request.params.content[0].text, /v2-use-local-reference/);
  assert.doesNotMatch(request.params.content[0].text, /v2-online-reference/);
  assert.equal(panel.requests.some((entry) => entry.method === 'tools/call'), false);
  await panel.deliver({ id: request.id, result: {} });
  assert.equal(panel.getNode('research').disabled, true);
  const requestCount = panel.requests.length;
  panel.getNode('research').dispatch('click');
  assert.equal(panel.requests.length, requestCount);
});

test('缺少工坊交接组件时，专项请求保留在卡片中并提示重试', async () => {
  const panel = await createPanel();
  const single = sample('NOT_REQUIRED');
  single.sketches = [single.sketches[0]];
  await open(panel, single);
  const count = panel.requests.length;
  panel.getNode('approve').dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(panel.requests.length, count);
  assert.match(panel.getNode('notice').textContent, /工坊交接组件不可用/);
});

test('单状态填写修改说明后由确认提交并自动交接', async () => {
  const panel = await createPanel();
  const single = sample('NOT_REQUIRED');
  single.sketches = [single.sketches[0]];
  await open(panel, single);
  panel.getNode('feedback').value = '调整表单标题';
  panel.getNode('feedback').dispatch('input');
  panel.getNode('approve').dispatch('click');
  const request = panel.currentRequest();
  assert.equal(request.params.name, 'submit_production_sketch_review');
  assert.equal(request.params.arguments.decision, 'REJECTED');
  assert.equal(request.params.arguments.feedback, '调整表单标题');
  await panel.deliver({ id: request.id, result: { structuredContent: {
    ...single, decision: 'REJECTED', feedback: '调整表单标题', decisionRef: { path: 'evidence/single-feedback.json' },
  } } });
  assert.equal(panel.currentRequest().method, 'ui/message');
  assert.match(panel.currentRequest().params.content[0].text, /用户意见「调整表单标题」/);
});

test('单状态也可以先主动请求联网参考', async () => {
  const panel = await createPanel();
  panel.enableCardClient();
  const single = sample('NOT_REQUIRED');
  single.sketches = [single.sketches[0]];
  await open(panel, single);
  assert.equal(panel.getNode('research').hidden, false);
  panel.getNode('research').dispatch('click');
  const request = panel.currentRequest();
  assert.match(request.params.content[0].text, /v2-online-reference/);
  await panel.deliver({ id: request.id, result: {} });
  assert.equal(panel.getNode('approve').disabled, true);
});

test('未提交的整卡意见阻止联网，清空后可继续请求', async () => {
  const panel = await createPanel();
  panel.enableCardClient();
  await open(panel);
  panel.getNode('feedback').value = '调整操作位置';
  panel.getNode('feedback').dispatch('input');
  assert.equal(panel.getNode('research').disabled, true);
  const count = panel.requests.length;
  panel.getNode('research').dispatch('click');
  assert.equal(panel.requests.length, count);
  assert.match(panel.getNode('notice').textContent, /先提交修改意见/);
  panel.getNode('feedback').value = '';
  panel.getNode('feedback').dispatch('input');
  assert.equal(panel.getNode('research').disabled, false);
  panel.getNode('research').dispatch('click');
  const request = panel.currentRequest();
  assert.equal(request.method, 'ui/message');
  await panel.deliver({ id: request.id, result: {} });
});

test('已保存的草图和状态意见阻止联网，保留意见供统一提交', async () => {
  for (const id of ['ready', 'sketch:ready']) {
    const panel = await createPanel();
    const state = { ...sample(), tabReview: { token: 'a'.repeat(32), edits: [
      { id, label: '表单待提交', operation: 'edit', description: '调整标题' },
    ] } };
    await open(panel, state);
    assert.equal(panel.getNode('research').disabled, true);
    const count = panel.requests.length;
    panel.getNode('research').dispatch('click');
    assert.equal(panel.requests.length, count);
    assert.match(panel.getNode('notice').textContent, /先提交修改意见/);
    panel.getNode('approve').dispatch('click');
    const request = panel.currentRequest();
    assert.equal(request.params.name, 'submit_production_sketch_review');
    assert.equal(request.params.arguments.decision, 'REJECTED');
    assert.match(request.params.arguments.feedback, /调整标题/);
  }
});

test('公共标签跨状态使用同一编号，独有标签分别编辑、删除和撤销', async () => {
  const panel = await createPanel();
  const state = { ...sample(), tabReview: { token: 'a'.repeat(32), edits: [] } };
  state.sketches[1].regions.unshift({ ...state.sketches[0].regions[0] });
  await open(panel, state);
  const common = panel.getNode('common-labels');
  const local = panel.getNode('state-labels');
  assert.match(common.className, /review-grid/);
  assert.match(local.className, /review-grid/);
  assert.equal(common.children[0].children[4].textContent, '报名表单');
  assert.equal(local.children[0].children[4].textContent, '提交按钮');

  common.children[0].children[0].children[0].dispatch('click');
  const form = common.children[0].children[1];
  const input = form.children[0];
  assert.equal(input.value, '报名表单');
  input.value = '报名信息';
  input.dispatch('input');
  assert.equal(panel.getNode('approve').disabled, true);
  form.children[1].children[0].dispatch('click');
  let request = panel.currentRequest();
  assert.equal(request.params.arguments.id, 'sketch-label:ready:1');
  const renamed = { id: 'sketch-label:ready:1', label: '公共数字标签 1 / 报名表单', operation: 'edit', description: '报名信息' };
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [renamed] } } });

  panel.getNode('sketch-tabs').children[1].dispatch('click');
  assert.equal(common.children[0].children[4].textContent, '报名信息');
  assert.equal(local.children[0].children[4].textContent, '进度');
  const canvas = () => panel.getNode('sketches').children[0].children[2];
  assert.equal(canvas().children[0].children[0].textContent, '1');
  assert.equal(canvas().children[0].children[0].title, '报名信息');

  local.children[0].children[0].children[1].dispatch('click');
  request = panel.currentRequest();
  assert.equal(request.params.arguments.operation, 'delete');
  const removed = { id: 'sketch-label:loading:2', label: '提交中 / 数字标签 2 / 进度', operation: 'delete' };
  assert.equal(request.params.arguments.id, removed.id);
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [renamed, removed] } } });
  assert.equal(canvas().children[1].children.length, 0);

  local.children[0].children[0].children[2].dispatch('click');
  request = panel.currentRequest();
  assert.equal(request.params.arguments.operation, 'clear');
  await panel.deliver({ id: request.id, result: { structuredContent: { token: state.token, edits: [renamed] } } });
  assert.equal(canvas().children[1].children[0].textContent, '2');
  panel.getNode('approve').dispatch('click');
  const submitted = panel.currentRequest();
  assert.match(submitted.params.arguments.feedback, /sketch-label:ready:1.*报名信息/);
  assert.doesNotMatch(submitted.params.arguments.feedback, /sketch-label:loading:2/);
});

test('有区域先看草图，切换到无区域的状态时只展示对应状态和差异图', async () => {
  const panel = await createPanel();
  const state = sample();
  state.sketches[1].regions = [];
  state.sketches[1].variants = [{ stateId: 'form-checking', state: '校验中', difference: '等待校验结果' }];
  await open(panel, state);
  const sketches = panel.getNode('sketches');
  assert.equal(sketches.children[0].children[2].className, 'canvas');
  assert.equal(panel.getNode('sketch-map').hidden, true);
  panel.getNode('sketch-tabs').children[1].dispatch('click');
  const graph = sketches.children[0].children[2].children[0];
  assert.equal(graph.children[0].children[1].textContent, '提交中');
  const nodes = graph.children[1].children;
  assert.equal(nodes[1].children[0].children[0].textContent, '校验中');
  assert.equal(nodes[1].children[0].children[1].textContent, '等待校验结果');
});

test('无草图的单状态方案展示参考和实际实体，仍保留原始设计说明', async () => {
  const panel = await createPanel();
  const state = sample('NOT_REQUIRED');
  state.sketches = [];
  await open(panel, state);
  const map = panel.getNode('sketch-map');
  assert.equal(map.hidden, false);
  const nodes = map.children[0].children[1].children;
  assert.deepEqual(nodes.slice(0, 2).map((item) => item.children[0].children[0].textContent), ['本地方案', '报名记录']);
  assert.equal(panel.getNode('summary').textContent, state.designSummary);
});
