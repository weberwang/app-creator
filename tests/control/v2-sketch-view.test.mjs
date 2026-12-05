import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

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
  return { getNode, requests, deliver, currentRequest };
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
      id: 'ready', name: '填写状态', state: '表单待提交',
      regions: [
        { label: '报名表单', x: 10, y: 10, width: 80, height: 60 },
        { label: '提交按钮', x: 30, y: 55, width: 40, height: 10 },
      ],
    }, { id: 'loading', name: '提交中', state: '提交中', regions: [{ label: '进度', x: 5, y: 5, width: 90, height: 90 }] }],
    entities: [{ id: 'registration', name: '报名记录', fields: [{ id: 'name', name: '姓名', type: '文本', meaning: '报名人姓名' }] }],
  };
}

/** 将展示工具结果送入卡片。 */
async function open(panel, state = sample(), source) {
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } }, source);
}

test('工具结果展示状态草图及对应图例', async () => {
  const panel = await createPanel();
  await open(panel);
  assert.equal(panel.getNode('review').hidden, false);
  assert.equal(panel.getNode('title').textContent, '报名页面草图');
  const sketch = panel.getNode('sketches').children[0].children;
  assert.equal(sketch[0].textContent, '填写状态');
  assert.equal(sketch[1].textContent, '表单待提交');
  assert.equal(sketch[2].children[0].style.left, '10%');
  assert.equal(sketch[2].children[1].style.width, '40%');
  assert.deepEqual(sketch[3].children.map((item) => item.textContent), ['报名表单', '提交按钮']);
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
  assert.equal(request.params.name, 'submit_v2_sketch_review');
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
  assert.match(panel.currentRequest().params.content[0].text, /evidence\/sketch-rejected\.json/);
  const approved = await createPanel();
  await open(approved);
  approved.getNode('approve').dispatch('click');
  request = approved.currentRequest();
  assert.equal(request.params.arguments.decision, 'APPROVED');
  await approved.deliver({ id: request.id, result: { structuredContent: sample('APPROVED') } });
  assert.match(approved.getNode('status').textContent, /已确认/);
  const automatic = approved.currentRequest();
  assert.equal(automatic.method, 'ui/message');
  assert.match(automatic.params.content[0].text, /evidence\/sketch-reviewed.json/);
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
  assert.equal(request.params.name, 'submit_v2_sketch_review');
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
  assert.equal(panel.getNode('approve').textContent, '确认');
  panel.getNode('approve').dispatch('click');
  request = panel.currentRequest();
  assert.equal(request.params.arguments.decision, 'REJECTED');
  assert.match(request.params.arguments.feedback, /删除「另一张草图」/);
  assert.match(request.params.arguments.feedback, /调整表单状态/);
});

test('本地参考始终展示，用户点击后才请求联网并绑定当前状态', async () => {
  const panel = await createPanel();
  await open(panel);
  assert.match(panel.getNode('research-entries').children[0].children[1].textContent, /表单和提交反馈/);
  assert.equal(panel.requests.some((request) => request.method === 'ui/message'), false);
  panel.getNode('sketch-tabs').children[1].dispatch('click');
  panel.getNode('research').dispatch('click');
  let request = panel.currentRequest();
  assert.equal(request.method, 'ui/message');
  assert.match(request.params.content[0].text, /v2-online-reference/);
  assert.match(request.params.content[0].text, /提交中/);
  assert.match(request.params.content[0].text, /work\/plan\.json/);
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
  const single = sample('NOT_REQUIRED');
  single.sketches = [single.sketches[0]];
  single.referenceResearch.entries = [];
  await open(panel, single);
  assert.equal(panel.getNode('empty-research').hidden, false);
  assert.equal(panel.getNode('approve').textContent, '确认');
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

test('单状态填写修改说明后由确认提交并自动交接', async () => {
  const panel = await createPanel();
  const single = sample('NOT_REQUIRED');
  single.sketches = [single.sketches[0]];
  await open(panel, single);
  panel.getNode('feedback').value = '调整表单标题';
  panel.getNode('feedback').dispatch('input');
  panel.getNode('approve').dispatch('click');
  const request = panel.currentRequest();
  assert.equal(request.params.name, 'submit_v2_sketch_review');
  assert.equal(request.params.arguments.decision, 'REJECTED');
  assert.equal(request.params.arguments.feedback, '调整表单标题');
  await panel.deliver({ id: request.id, result: { structuredContent: {
    ...single, decision: 'REJECTED', feedback: '调整表单标题', decisionRef: { path: 'evidence/single-feedback.json' },
  } } });
  assert.equal(panel.currentRequest().method, 'ui/message');
  assert.match(panel.currentRequest().params.content[0].text, /evidence\/single-feedback\.json/);
});

test('单状态也可以先主动请求联网参考', async () => {
  const panel = await createPanel();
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
    assert.equal(request.params.name, 'submit_v2_sketch_review');
    assert.equal(request.params.arguments.decision, 'REJECTED');
    assert.match(request.params.arguments.feedback, /调整标题/);
  }
});
