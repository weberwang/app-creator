import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { PROJECT_WORKSHOP_UI, ENTITY_FILE_URI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { renderWorkshopMarkdown } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-markdown.mjs';

/** 使用隔离 DOM 和宿主消息执行实际资源脚本。 */
async function createPanel(uri, { codexPreview = false, sharedCardClient = codexPreview, flowWidth = 0 } = {}) {
  const nodes = new Map(), requests = [];
  const listeners = new Map(), timers = new Set();

  /** 提供页面读取和渲染所需的最小 DOM 行为。 */
  function element(tagName) {
    const handlers = new Map();
    return {
      isConnected: true, querySelector() { return null; }, tagName, children: [], hidden: false, value: '', dataset: {}, attributes: new Map(),
      classList: { toggle() {}, add() {}, remove() {} },
      append(...children) { this.children.push(...children); for (const child of children) child.parentNode = this; },
      before(node) { this.previous = node; }, after(node) { this.next = node; },
      replaceChildren(...children) { this.children = children; for (const child of children) child.parentNode = this; },
      get childElementCount() { return this.children.length; },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      addEventListener(type, handler) { handlers.set(type, handler); }, removeEventListener(type) { handlers.delete(type); },
      getBoundingClientRect() {
        const flow = nodes.get('workshop-flow-scroll');
        if (this === flow) return { left: 0, right: flow.clientWidth };
        const index = this.parentNode?.parentNode?.children.indexOf(this.parentNode) ?? 0;
        const left = index * 152 - (flow?.scrollLeft ?? 0);
        return { left, right: left + 130 };
      },
      focus() { this.focused = true; },
      dispatch(type, event = {}) { if (!this.disabled) handlers.get(type)?.({ preventDefault() {}, ...event }); },
    };
  }

  /** 固定节点按标识复用。 */
  function getNode(id) {
    if (!nodes.has(id)) {
      const node = element();
      if (id === 'workshop-flow-scroll') { node.clientWidth = flowWidth; node.scrollLeft = 0; }
      nodes.set(id, node);
    }
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: getNode, createElement: element, addEventListener() {}, removeEventListener() {} },
    window: {
      parent, setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
      removeEventListener(name, handler) { listeners.get(name)?.delete(handler); },
      setInterval() { return 1; }, clearInterval() {},
      addEventListener(name, handler) {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(handler);
      },
    },
  });
  const { contents: [{ text }] } = await readAppWorkshopResource(uri, { codexPreview, sharedCardClient });
  for (const [, script] of text.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 等待界面处理宿主消息。 */
  async function deliver(message, source = parent) {
    // 挂载子卡后父窗口仍须收到查询答复，不能只调用最后注册的监听器。
    const event = { source, data: { jsonrpc: '2.0', ...message } };
    for (const receive of listeners.get('message')) receive(event);
    await new Promise((resolve) => setImmediate(resolve));
  }

  /** 允许宿主桥和原卡同时注册页面生命周期事件。 */
  function emit(name) { for (const listener of listeners.get(name) ?? []) listener({ type: name }); }
  return { getNode, nodes, requests, deliver, text, emit, timers, current: () => requests.at(-1),
    resizeFlow(width) { getNode('workshop-flow-scroll').clientWidth = width; emit('resize'); } };
}

/** 构造含待处理反馈的实体快照。 */
function entityState(name) {
  return {
    token: 'a'.repeat(32), planSha256: 'c'.repeat(64), scopeName: '报名模块', pendingCount: 1, finalizedAt: null,
    entity: {
      key: 'record:registration', name, sha256: 'd'.repeat(64), status: 'change-requested', description: '报名资料',
      fields: [{ id: 'status', name: '状态', type: 'string', meaning: `${name}的状态` }],
      pendingFieldChanges: [{ action: 'edit', fieldId: 'status', description: '调整状态说明' }],
    },
  };
}

/** 本机编辑器将结构化请求登记成功后，才向原对话发送可读正文。 */
async function acceptEntityHandoff(panel, token, instruction) {
  await new Promise((resolve) => setImmediate(resolve));
  const prepare = panel.current();
  assert.equal(prepare.params.name, 'prepare_workshop_continuation');
  assert.match(prepare.params.arguments.message, instruction);
  assert.ok(prepare.params.arguments.message.includes(token));
  const message = '请处理当前数据实体的待回写请求，完成后重新送审。\n续作编号：entity-revision';
  await panel.deliver({ id: prepare.id, result: { structuredContent: {
    projectPath: 'D:/project', workItemPath: 'work/module.json', requestId: 'entity-revision', status: 'registered', message,
  } } });
  assert.equal(panel.current().method, 'ui/message');
  assert.equal(panel.current().params.content[0].text, message);
}

test('实体卡片展示属性和已有状态，忽略外部窗口及后续实体消息', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const requestCount = panel.requests.length;
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: entityState('伪造') } }, {});
  assert.notEqual(panel.getNode('entity-name').textContent, '伪造');

  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: entityState('报名记录') } });
  assert.equal(panel.getNode('connection-status').hidden, true);
  assert.equal(panel.getNode('entity-review').hidden, false);
  assert.equal(panel.getNode('entity-name').textContent, '报名记录');
  const cells = panel.getNode('fields').children[0].children;
  assert.match(panel.getNode('summary').textContent, /等待回写/);
  assert.equal(cells.length, 4);
  assert.equal(cells[0].textContent, '状态');
  assert.equal(cells[1].textContent, 'string');
  assert.equal(cells[2].textContent, '报名记录的状态');
  assert.match(cells[2].children[0].textContent, /调整状态说明/);
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: entityState('签到记录') } });
  assert.equal(panel.getNode('entity-name').textContent, '报名记录');
  assert.equal(panel.requests.length, requestCount);
  assert.match(panel.text, /submit_v1_entity_panel/);
});

test('实体卡片显示错误后可接收有效快照，封存状态来自记录', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: {} } });
  assert.match(panel.getNode('notice').textContent, /实体信息无法读取/);
  await panel.deliver({ method: 'ui/notifications/tool-result', params: {
    structuredContent: { ...entityState('报名记录'), finalizedAt: '2026-01-01T00:00:00.000Z' },
  } });
  assert.match(panel.getNode('summary').textContent, /已封存/);
  assert.doesNotMatch(panel.getNode('notice').textContent, /实体信息无法读取/);
});

test('实体文件入口通过宿主读取对应资源', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-input', params: {
    arguments: { file: { name: '报名记录.appentity', resourceUri: 'codex-resource://registration' } },
  } });
  assert.equal(panel.current().method, 'resources/read');
  assert.equal(panel.current().params.uri, 'codex-resource://registration');
});

/** 收集节点下可见的文本，用于核对切换阶段后的实际内容。 */
function panelText(node) {
  if (node.hidden) return '';
  return [node.textContent ?? '', ...node.children.map(panelText)].join(' ');
}

/** 进入、回看和重置共用操作栏，冻结的卡片可完全省略该栏。 */
function reviewReset(card) {
  return card.children.find((row) => row.className === 'workshop-review-actions')?.children.find((button) => button.className === 'workshop-review-reset');
}
/** 阶段 5 先加载概览，再通过用户操作进入指定工作项详情。 */
async function enterModuleDetails(panel, items, target) {
  const request = panel.current();
  assert.equal(request.params.arguments.moduleOverview, true);
  await panel.deliver({ id: request.id, result: { structuredContent: {
    stageId: 'scene-production', moduleOverview: items.map((item) => ({
      workItemPath: item.path, title: item.title, state: 'REVIEW', visualStage: item.visualStage, reviews: [],
    })),
  } } });
  const card = panel.getNode('workshop-preview-content').children.find((node) => panelText(node).includes(target.title));
  const button = card.children.find(({ className }) => className === 'workshop-module-actions').children[0];
  button.dispatch('click');
}

test('流程栏定位所选阶段，调整宽度保持可见且普通刷新不干扰手动滚动', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri, { flowWidth: 760 });
  await panel.deliver({ id: panel.current().id, result: {} });
  const stages = ['commercial-initiation', 'requirements-scope', 'global-baseline', 'foundation-engineering',
    'scene-production', 'integration', 'acceptance', 'release'].map((id, index) => ({ id, number: index + 1,
    label: `阶段 ${index + 1}`, status: index === 7 ? 'current' : 'completed' }));
  const current = { path: 'work/release.json', stageId: 'release' };
  const dashboard = { project: { path: 'E:/project' }, current, workItems: [current], stages, visualStages: [] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  const flow = panel.getNode('workshop-flow-scroll');
  const buttons = panel.getNode('workshop-stages').children.map(({ children }) => children[0]);
  buttons[7].dispatch('click');
  assert.equal(buttons[7].attributes.get('aria-pressed'), 'true');
  assert.equal(flow.scrollLeft, 434);
  buttons[6].dispatch('click');
  assert.equal(flow.scrollLeft, 434);
  assert.equal(buttons[6].attributes.get('aria-pressed'), 'true');
  panel.resizeFlow(560);
  assert.equal(flow.scrollLeft, 482);
  flow.scrollLeft = 0;
  panel.getNode('workshop-refresh').dispatch('click');
  const refresh = panel.current();
  await panel.deliver({ id: refresh.id, result: { structuredContent: dashboard } });
  assert.equal(flow.scrollLeft, 0);
});

test('项目面板预览当前阶段审阅结果，较晚的旧响应不会覆盖', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  await panel.deliver({ id: panel.current().id, result: {} });
  const current = { path: '.workflow-control/work-items/example.json', title: '当前报名模块', stageId: 'requirements-scope' };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: {
    project: { name: '无需展示的项目名', path: 'E:/project' }, workItems: [current], current, visualStages: [],
    stages: [
      { id: 'commercial-initiation', number: 1, label: '商业立项', status: 'completed' },
      { id: 'requirements-scope', number: 2, label: '产品定义与版本规划', status: 'active' },
    ],
  } } });
  assert.doesNotMatch(panel.text, /id="workshop-(?:path|open|project-(?:name|path|form)|item-path)"/);
  assert.doesNotMatch(Array.from(panel.nodes.values()).map(panelText).join(' '), /E:\/project|无需展示的项目名/);

  const stageButtons = panel.getNode('workshop-stages').children.map((item) => item.children[0]);
  assert.equal(stageButtons.length, 2);
  stageButtons[0].dispatch('click');
  const first = panel.current();
  assert.equal(first.params.name, 'read_app_workshop_stage');
  assert.equal(first.params.arguments.view, 'summary');
  assert.equal(first.params.arguments.stageId, 'commercial-initiation');
  stageButtons[1].dispatch('click');
  const second = panel.current();
  assert.equal(second.params.name, 'read_app_workshop_stage');
  assert.equal(second.params.arguments.stageId, 'requirements-scope');
  assert.equal(second.params.arguments.workItemPath, current.path);
  assert.equal(second.params.arguments.projectPath, 'E:/project');
  assert.equal(panel.getNode('workshop-stages').children[1].children[0], stageButtons[1]);
  assert.equal(stageButtons[1].attributes.get('aria-pressed'), 'true');
  await panel.deliver({ id: second.id, result: { structuredContent: {
    stageId: 'requirements-scope',
    reviews: [{ id: 'requirements', title: '需求审阅', workItemPath: current.path,
      decision: 'APPROVED', summary: '已确认范围', resettable: true }],
    outputs: [{ title: '普通文档', kind: 'markdown', html: '<p>不能当成审阅结果</p>' }],
  } } });
  await panel.deliver({ id: first.id, result: { structuredContent: {
    stageId: 'commercial-initiation',
    reviews: [{ id: 'old', title: '旧阶段审阅', workItemPath: current.path, decision: 'PENDING' }],
  } } });
  const cards = panel.getNode('workshop-preview-content').children;
  assert.equal(cards.length, 1);
  assert.match(panelText(cards[0]), /需求审阅.*已确认.*已确认范围/);
  assert.doesNotMatch(panelText(cards[0]), /普通文档|旧阶段审阅/);
});

test('阶段没有登记审阅时显示空状态', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  await panel.deliver({ id: panel.current().id, result: {} });
  const stageId = 'foundation-engineering';
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: {
    project: { path: 'E:/project' }, workItems: [],
    stages: [{ id: stageId, number: 4, label: '基础工程与架构实现', status: 'active' }],
  } } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  await panel.deliver({ id: panel.current().id, result: { structuredContent: { stageId, reviews: [],
    outputs: [{ title: '独立文档', kind: 'markdown', html: '<p>非审阅</p>' }] } } });
  const cards = panel.getNode('workshop-preview-content').children;
  assert.equal(cards.length, 0);
  assert.match(panel.getNode('workshop-preview-status').textContent, /暂无审阅记录/);
});

test('Markdown 预览渲染表格和代码，并将文档中的原始标签和图片保留为文字', () => {
  const html = renderWorkshopMarkdown([
    '| 步骤 | 状态 |', '| --- | --- |', '| 设计 | 已完成 |', '',
    '```js', 'const count = 1;', '```', '',
    '<script>项目文档文本</script>', '', '![示意图](https://example.test/image.png)', '',
    '[同项目](./spec.md) · [参考](https://example.test/spec)',
  ].join('\n'));
  assert.match(html, /<table>/);
  assert.match(html, /<pre><code class="language-js">/);
  assert.match(html, /&lt;script&gt;项目文档文本&lt;\/script&gt;/);
  assert.match(html, /<p>示意图<\/p>/);
  assert.doesNotMatch(html, /<script|<img|href="\.\/spec\.md"/);
  assert.match(html, /href="https:\/\/example\.test\/spec" target="_blank" rel="noopener noreferrer"/);
});

test('聊天面板隐藏当前工作项，刷新和阶段预览沿用项目路径', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri, { codexPreview: true });
  const first = { path: '.workflow-control/work-items/first.json', id: 'first', title: '第一个模块', stageId: 'scene-production' };
  const second = { path: '.workflow-control/work-items/second.json', id: 'second', title: '第二个模块', stageId: 'scene-production' };
  const dashboard = {
    project: { name: '目标项目', path: 'E:/projects/target' }, workItems: [first, second], current: first, editorSession: 'a'.repeat(64),
    visualStages: [], warnings: [], stages: [{ id: 'scene-production', number: 5, label: '模块实现', status: 'current' }],
  };
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  // 首次加载及历史结果重放只允许初始化，点击阶段前不应读取阶段内容。
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  assert.deepEqual(panel.requests.map(({ method, params }) => method === 'tools/call' ? params.name : method),
    ['ui/initialize', 'ui/notifications/initialized']);
  assert.equal(panel.getNode('workshop-preview').next.hidden, true);
  assert.doesNotMatch(panel.text, /id="workshop-(?:current-(?:title|name|state|meta)|select)"/);
  panel.getNode('workshop-refresh').dispatch('click');
  let request = panel.current();
  assert.equal(request.params.name, 'read_app_workshop');
  assert.equal(request.params.arguments.projectPath, dashboard.project.path);
  await panel.deliver({ id: request.id, result: { structuredContent: dashboard } });

  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  request = panel.current();
  assert.equal(request.params.name, 'read_app_workshop_stage');
  assert.equal(request.params.arguments.projectPath, dashboard.project.path);
  assert.equal(request.params.arguments.workItemPath, first.path);
});

test('切换审阅后填写原因即可重置选中卡，通过原卡发送一次重置消息', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri, { sharedCardClient: true });
  /** 仅回复当前工具调用，宿主消息单独应答。 */
  const reply = (structuredContent) => panel.deliver({ id: panel.current().id, result: { structuredContent } });
  const current = { path: 'work/one.json', projectId: 'p', stageId: 'scene-production', title: '报名模块', visualStage: 'V2' };
  const dashboard = { project: { path: 'E:/project' }, current, workItems: [current],
    stages: [{ id: 'scene-production', number: 5, label: '模块实现', status: 'current' }], visualStages: [] };
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  await enterModuleDetails(panel, [current], current);
  await reply({ stageId: 'scene-production', workItemPath: current.path, visualStage: 'V2', reviews: [
      { id: 'decomposition', title: '拆解审阅', workItemPath: current.path, decision: 'APPROVED', summary: '拆解已确认', resettable: true },
      { id: 'layout', title: '布局审阅', workItemPath: current.path, decision: 'REJECTED', feedback: '移动标题', resettable: true },
  ] });
  const tabs = panel.getNode('workshop-review-tabs');
  assert.deepEqual(tabs.children.map(({ textContent }) => textContent), ['拆解审阅', '布局审阅']);
  tabs.children[1].dispatch('click');
  assert.match(panelText(panel.getNode('workshop-preview-content')), /布局审阅.*修改意见已提交.*移动标题/);
  reviewReset(panel.getNode('workshop-preview-content').children[0]).dispatch('click');
  /** 核对用户填写原因时可见的操作。 */
  const node = (id) => panel.getNode('workshop-reset-' + id);
  assert.equal(node('panel').hidden, false);
  assert.equal(node('target').textContent, '布局审阅');
  // 模拟 DOM 会按 id 补节点，只检查实际重置表单的 HTML，避免误判变更登记的预览按钮。
  const resetForm = panel.text.match(/<section id="workshop-reset-panel"[\s\S]*?<\/section>/u)?.[0] ?? '';
  assert.match(resetForm, /<button id="workshop-reset-confirm"/);
  assert.doesNotMatch(resetForm, /预览影响|id="workshop-reset-(?:workflow|engineering|item|preview|result|diagram|stages|reviews|file-summary|files|warnings)"/);
  assert.equal(node('confirm').hidden, false);
  assert.equal(node('confirm').textContent, '重置审阅');
  node('reason').value = ' 重新决定布局 ';
  node('reason').dispatch('input');
  node('confirm').dispatch('click');
  const preview = panel.current();
  assert.equal(preview.params.name, 'preview_app_workshop_review_reset');
  assert.deepEqual(JSON.parse(JSON.stringify(preview.params.arguments)), {
    projectPath: dashboard.project.path, workItemPath: current.path, reviewId: 'layout', reason: '重新决定布局',
  });
  assert.equal(node('confirm').disabled, true);
  await reply({ token: 'preview-layout', review: { id: 'layout', workItemPath: current.path }, affectedStages: [{ id: 'V2' }] });
  const apply = panel.current();
  assert.equal(apply.params.name, 'apply_app_workshop_review_reset');
  assert.equal(apply.params.arguments.token, 'preview-layout');
  tabs.children[0].dispatch('click');
  assert.equal(node('target').textContent, '布局审阅');
  const request = { projectPath: dashboard.project.path, workItemPath: current.path, requestId: 'id', message: '重新决定布局' };
  await reply({ reset: true, reviewId: 'layout', workshopContinuation: { ...request, status: 'registered' } });
  assert.equal(panel.current().params.name, 'begin_workshop_continuation_delivery');
  await reply({ canSend: true, deliveryId: 'send' });
  assert.equal(panel.requests.filter(({ method }) => method === 'ui/message').length, 1);
  assert.equal(panel.current().params.content[0].text, request.message);
  await panel.deliver({ id: panel.current().id, result: {} });
  assert.equal(panel.current().params.name, 'finish_workshop_continuation_delivery');
  assert.equal(panel.current().params.arguments.result, 'sent');
  await reply({ ...request, status: 'waiting' });
  assert.match(node('status').textContent, /已重置当前审阅/);
  assert.equal(panel.current().params.name, 'read_app_workshop');
  await reply(dashboard);
  assert.equal(panel.current().params.name, 'read_app_workshop_stage');
});

test('阶段五按模块、V 阶段预览审阅，旧响应和禁止重置原因正确展示', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  const first = { path: 'work/one.json', projectId: 'p', stageId: 'scene-production', title: '编辑页', visualStage: 'V4' };
  const second = { path: 'work/two.json', projectId: 'p', stageId: 'scene-production', title: '报名页', visualStage: 'V3' };
  const dashboard = { project: { path: 'E:/project' }, current: first, workItems: [first, second],
    stages: [{ id: 'scene-production', number: 5, label: '模块实现', status: 'current' }], visualStages: [] };
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  await enterModuleDetails(panel, [first, second], first);
  const old = panel.current();
  panel.getNode('workshop-module-tabs').children[1].dispatch('click');
  assert.equal(panel.current().params.arguments.workItemPath, second.path);
  panel.getNode('workshop-visual-tabs').children[2].dispatch('click');
  const request = panel.current();
  assert.equal(request.params.arguments.visualStage, 'V2');
  await panel.deliver({ id: request.id, result: { structuredContent: {
    stageId: 'scene-production', workItemPath: second.path, visualStage: 'V2',
    reviews: [{ id: 'layout', title: '报名页布局审阅', workItemPath: second.path, decision: 'APPROVED',
      resettable: false, resetReason: '该审阅已冻结' }],
  } } });
  await panel.deliver({ id: old.id, result: { structuredContent: {
    stageId: 'scene-production', workItemPath: first.path, visualStage: 'V4',
    reviews: [{ id: 'old', title: '其他模块审阅', workItemPath: first.path }],
  } } });
  const card = panel.getNode('workshop-preview-content').children[0];
  assert.match(panelText(card), /报名页布局审阅.*已确认.*该审阅已冻结/);
  assert.equal(reviewReset(card), undefined);
  assert.doesNotMatch(panelText(card), /其他模块审阅/);
});

test('非视觉模块直接预览其审阅结果', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  const item = { path: 'service.json', projectId: 'p', stageId: 'scene-production', title: '服务模块' };
  const dashboard = { project: { path: 'E:/project' }, current: item, workItems: [item],
    stages: [{ id: 'scene-production', number: 5, label: '模块实现', status: 'current' }], visualStages: [] };
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  await enterModuleDetails(panel, [item], item);
  const request = panel.current();
  assert.equal(request.params.arguments.workItemPath, item.path);
  assert.equal(request.params.arguments.visualStage, undefined);
  await panel.deliver({ id: request.id, result: { structuredContent: {
    stageId: 'scene-production', workItemPath: item.path,
    reviews: [{ id: 'api', title: '接口方案审阅', workItemPath: item.path, decision: 'APPROVED', resettable: true }],
  } } });
  assert.equal(panel.getNode('workshop-visual-tabs').hidden, true);
  assert.match(panelText(panel.getNode('workshop-preview-content')), /接口方案审阅.*已确认/);
});

test('阶段四的全局实体和视觉审阅均可按服务端授权重置', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  const foundation = { path: 'work/foundation.json', projectId: 'p', stageId: 'foundation-engineering', title: '基础工程' };
  const stages = [{ id: foundation.stageId, number: 4, label: '基础工程', status: 'current' }];
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: {
    structuredContent: { project: { path: 'E:/project' }, current: foundation, workItems: [foundation], stages, visualStages: [] },
  } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  const request = panel.current();
  await panel.deliver({ id: request.id, result: { structuredContent: {
    stageId: foundation.stageId,
    reviews: [
      { id: 'data', kind: 'foundation-data', title: '全局数据实体审阅', workItemPath: foundation.path, decision: 'APPROVED', resettable: true },
      { id: 'style', kind: 'global-style', title: '全局视觉风格审阅', workItemPath: foundation.path, decision: 'APPROVED', resettable: true },
    ],
  } } });
  const content = panel.getNode('workshop-preview-content');
  assert.match(panelText(content), /全局数据实体审阅.*已确认.*重置此审阅/);
  panel.getNode('workshop-review-tabs').children[1].dispatch('click');
  assert.match(panelText(content), /全局视觉风格审阅.*已确认.*重置此审阅/);
  reviewReset(content.children[0]).dispatch('click');
  assert.equal(panel.getNode('workshop-reset-target').textContent, '全局视觉风格审阅');
});

test('重置期间锁定审阅，返回其他审阅时拒绝执行并允许重新选择', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  const item = { path: 'work.json', projectId: 'p', stageId: 'scene-production', title: '页面', visualStage: 'V3' };
  const dashboard = { project: { path: 'E:/project' }, current: item, workItems: [item],
    stages: [{ id: 'scene-production', number: 5, label: '模块实现', status: 'current' }], visualStages: [] };
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  await enterModuleDetails(panel, [item], item);
  const initial = panel.current();
  await panel.deliver({ id: initial.id, result: { structuredContent: {
    stageId: 'scene-production', workItemPath: item.path, visualStage: 'V3',
    reviews: [
      { id: 'first', title: '拆解', workItemPath: item.path, decision: 'APPROVED', resettable: true },
      { id: 'second', title: '布局', workItemPath: item.path, decision: 'APPROVED', resettable: true },
    ],
  } } });
  reviewReset(panel.getNode('workshop-preview-content').children[0]).dispatch('click');
  const confirm = panel.getNode('workshop-reset-confirm');
  const reason = panel.getNode('workshop-reset-reason');
  reason.value = '重审拆解';
  reason.dispatch('input');
  confirm.dispatch('click');
  const pending = panel.current();
  assert.equal(pending.params.name, 'preview_app_workshop_review_reset');
  panel.getNode('workshop-review-tabs').children[1].dispatch('click');
  assert.match(panelText(panel.getNode('workshop-preview-content')), /拆解/);
  await panel.deliver({ id: pending.id, result: { structuredContent: {
    token: 'wrong', review: { id: 'second', workItemPath: item.path }, affectedStages: [],
  } } });
  assert.equal(panel.current(), pending);
  assert.match(panel.getNode('workshop-reset-status').textContent, /审阅已变化/);
  assert.equal(confirm.disabled, false);
  assert.equal(reason.value, '重审拆解');
  panel.getNode('workshop-review-tabs').children[1].dispatch('click');
  assert.match(panelText(panel.getNode('workshop-preview-content')), /布局/);
  assert.equal(panel.getNode('workshop-reset-panel').hidden, true);
});

test('实体卡片允许逐项修改、删除和统一确认', async () => {
  /** 每个操作使用独立快照，避免模拟回写掩盖按钮提交内容。 */
  async function ready() {
    const panel = await createPanel(ENTITY_FILE_URI);
    await panel.deliver({ id: panel.current().id, result: {} });
    const state = entityState('报名记录');
    state.pendingCount = 0;
    state.entity.status = 'pending';
    state.entity.pendingFieldChanges = [];
    await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
    return panel;
  }
  const edit = await ready();
  edit.getNode('fields').children[0].children[3].children[0].children[0].dispatch('click');
  const input = edit.getNode('fields').children[0].children[2].children[0];
  input.value = '包含处理中状态';
  input.dispatch('input');
  edit.getNode('fields').children[0].children[3].children[0].children[0].dispatch('click');
  assert.equal(edit.current().params.arguments.action, 'edit_field');
  assert.equal(edit.current().params.arguments.description, '包含处理中状态');
  const remove = await ready();
  remove.getNode('fields').children[0].children[3].children[0].children[1].dispatch('click');
  assert.equal(remove.current().params.arguments.action, 'delete_field');
  assert.equal(remove.current().params.arguments.fieldId, 'status');
  assert.doesNotMatch(edit.text, /id="(?:add-form|entity-edit)"/);
  assert.match(edit.text, /<table aria-label="数据属性">/);
  assert.match(edit.text, /<tbody id="fields"><\/tbody>/);
  const finalize = await createPanel(ENTITY_FILE_URI);
  await finalize.deliver({ id: finalize.current().id, result: {} });
  const finalState = entityState('报名记录');
  finalState.pendingCount = 0;
  finalState.canFinalize = true;
  finalState.entity.status = 'confirmed';
  finalState.entity.pendingFieldChanges = [];
  await finalize.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: finalState } });
  finalize.getNode('finalize').dispatch('click');
  assert.equal(finalize.current().params.arguments.action, 'finalize');
});

test('属性以表格展示，单项删除后可以撤回', async () => {
  const panel = await createPanel(ENTITY_FILE_URI, { sharedCardClient: true });
  await panel.deliver({ id: panel.current().id, result: { hostInfo: { name: 'App 制作工坊' } } });
  const { entity, ...snapshot } = entityState('报名记录');
  const first = { ...entity, status: 'pending', pendingFieldChanges: [], fields: [entity.fields[0], {
    ...entity.fields[0], id: 'time', name: '时间', meaning: '报名时间',
  }] };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: true, entities: [first] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  const grid = panel.getNode('fields');
  assert.equal(grid.children.length, 2);
  assert.equal(grid.children[0].tagName, 'tr');
  assert.equal(grid.children[0].children[0].tagName, 'th');
  assert.equal(grid.children[0].children[0].attributes.get('scope'), 'row');
  assert.equal(panel.getNode('entity-tabs').hidden, true);
  grid.children[1].children[3].children[0].children[1].dispatch('click');
  const removal = panel.current();
  assert.equal(removal.params.arguments.fieldId, 'time');
  const changed = { ...first, status: 'change-requested', pendingFieldChanges: [
    { action: 'delete', fieldId: 'time', requestId: 'pending-delete' },
  ] };
  await panel.deliver({ id: removal.id, result: { structuredContent: {
    ...initial, pendingCount: 1, canFinalize: false, entities: [changed],
  } } });
  const confirm = panel.getNode('finalize');
  assert.equal(confirm.textContent, '确认审阅');
  assert.equal(confirm.hidden, false);
  confirm.dispatch('click');
  await acceptEntityHandoff(panel, initial.token, /处理卡片中的待回写请求/u);
  await panel.deliver({ id: panel.current().id, result: {} });
  const actions = grid.children[1].children[3].children[0].children;
  actions[actions.length - 1].dispatch('click');
  assert.equal(panel.current().params.arguments.action, 'cancel_request');
  assert.equal(panel.current().params.arguments.requestId, 'pending-delete');
  assert.equal(panel.requests.filter(({ method }) => method === 'ui/message').length, 1);
});

test('从原生表单发起的新增属性可在审阅卡中查看并撤销', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const state = entityState('报名记录');
  state.entity.pendingFieldChanges = [{ action: 'add', description: '记录报名时间', requestId: 'native-add' }];
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
  const list = panel.getNode('detached-field-requests');
  assert.equal(list.hidden, false);
  assert.match(list.children[0].textContent, /新增属性待回写.*记录报名时间/u);
  assert.equal(panel.getNode('fields').children.length, 1);
  assert.equal(panel.getNode('entity-delete').disabled, true);
  list.children[0].children[0].dispatch('click');
  assert.equal(panel.current().params.arguments.action, 'cancel_request');
  assert.equal(panel.current().params.arguments.requestId, 'native-add');
  await panel.deliver({ id: panel.current().id, result: { structuredContent: {
    ...state, pendingCount: 0, entity: { ...state.entity, status: 'pending', pendingFieldChanges: [] },
  } } });
  assert.equal(list.hidden, true);
  assert.equal(panel.getNode('entity-delete').disabled, false);
});

test('自然语言新增请求随实体保留草稿，保存后由整卡确认交接', async () => {
  const panel = await createPanel(ENTITY_FILE_URI, { sharedCardClient: true });
  await panel.deliver({ id: panel.current().id, result: { hostInfo: { name: 'App 制作工坊' } } });
  const { entity, ...snapshot } = entityState('报名记录');
  const first = { ...entity, status: 'pending', pendingFieldChanges: [] };
  const second = { ...first, key: 'record:payment', name: '付款记录' };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: true, entities: [first, second] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  const form = panel.getNode('field-add-form');
  const save = panel.getNode('field-add-save');
  const input = panel.getNode('field-add-description');
  const confirm = panel.getNode('finalize');
  const description = '记录首次报名时间，用于按提交顺序确认资格。';
  panel.getNode('field-add').dispatch('click');
  assert.equal(form.hidden, false);
  assert.equal(save.disabled, true);
  input.value = `  ${description}  `;
  input.dispatch('input');
  assert.equal(confirm.disabled, true);
  assert.equal(panel.getNode('entity-delete').disabled, true);
  const tabs = panel.getNode('entity-tabs').children;
  tabs[1].dispatch('click');
  assert.equal(form.hidden, true);
  assert.equal(confirm.disabled, true);
  tabs[0].dispatch('click');
  assert.equal(input.value.trim(), description);
  // 工坊沙箱禁止原生表单提交，必须从按钮点击走到宿主调用。
  assert.match(panel.text, /id="field-add-save" type="button"/u);
  save.dispatch('click');
  const requestCount = panel.requests.length;
  save.dispatch('click');
  assert.equal(panel.requests.length, requestCount);
  assert.deepEqual({ ...panel.current().params.arguments }, {
    token: initial.token, planSha256: initial.planSha256, key: first.key, sha256: first.sha256, action: 'add_field', description,
  });
  await panel.deliver({ id: panel.current().id, error: { message: '保存失败，请重试' } });
  assert.equal(input.value.trim(), description);
  save.dispatch('click');
  assert.equal(panel.requests.length, requestCount + 1);
  await panel.deliver({ id: panel.current().id, result: { structuredContent: {
    ...initial, pendingCount: 1, canFinalize: false, entities: [{ ...first, status: 'change-requested',
      pendingFieldChanges: [{ action: 'add', description, requestId: 'new-field' }],
    }, second],
  } } });
  assert.equal(form.hidden, true);
  assert.match(panel.getNode('detached-field-requests').children[0].textContent, /记录首次报名时间/u);
  assert.equal(confirm.disabled, false);
  confirm.dispatch('click');
  await acceptEntityHandoff(panel, initial.token, /处理卡片中的待回写请求/u);
});

test('全局实体与 V1 模块实体共用契约详情、属性表格和卡内确认', async () => {
  for (const scope of [{}, { reviewScope: 'global', checkedFlows: [{ id: 'resume', description: '恢复存档' }] }]) {
    const panel = await createPanel(ENTITY_FILE_URI);
    await panel.deliver({ id: panel.current().id, result: {} });
    const { entity, ...snapshot } = entityState('玩家进度');
    const first = { ...entity, status: 'pending', pendingFieldChanges: [],
      attributes: [{ name: '所有者', value: '进度服务' }, { name: '消费者', value: ['HUD', '结算'] }] };
    const second = { ...first, key: 'record:equipment', name: '装备', attributes: [] };
    const initial = { ...snapshot, ...scope, pendingCount: 0, canFinalize: true, entities: [first, second] };
    await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
    const attributes = panel.getNode('entity-attributes');
    assert.deepEqual(Array.from(attributes.children, (node) => node.textContent), ['所有者', '进度服务', '消费者', 'HUD、结算']);
    assert.equal(attributes.hidden, false);
    assert.equal(panel.getNode('fields').children[0].tagName, 'tr');
    panel.getNode('entity-tabs').children[1].dispatch('click');
    assert.equal(attributes.hidden, true);
    assert.equal(attributes.children.length, 0);
    panel.getNode('finalize').dispatch('click');
    assert.deepEqual({ ...panel.current().params.arguments }, {
      token: initial.token, planSha256: initial.planSha256, action: 'finalize',
    });
  }
});

test('模块标签包含全部实体，各自保留草稿，最后统一确认', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const registration = { ...entity, status: 'pending', pendingFieldChanges: [] };
  const checkIn = {
    ...registration, key: 'record:check-in', name: '签到记录', sha256: 'e'.repeat(64),
    fields: [{ ...registration.fields[0], meaning: '签到记录的状态' }],
  };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: true, entities: [registration, checkIn] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  const tabs = panel.getNode('entity-tabs');
  const [registrationTab, checkInTab] = tabs.children;
  const finalButton = panel.getNode('finalize'), guide = panel.getNode('final-note').previous;
  assert.deepEqual(Array.from(tabs.children, (tab) => tab.children[0].textContent), ['报名记录', '签到记录']);
  assert.equal(registrationTab.attributes.get('aria-selected'), 'true');
  assert.equal(finalButton.disabled, false);
  /** 两个实体共用字段 ID 时，切换标签仍保留各自的输入和编辑状态。 */
  const firstRow = () => panel.getNode('fields').children[0].children;
  firstRow()[3].children[0].children[0].dispatch('click');
  const input = firstRow()[2].children[0];
  input.value = '报名状态草稿';
  input.dispatch('input');
  tabs.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(checkInTab.focused, true);
  assert.equal(checkInTab.attributes.get('aria-selected'), 'true');
  assert.equal(firstRow()[2].textContent, '签到记录的状态');
  assert.equal(checkInTab.children[1].textContent, '待确认');
  assert.equal(finalButton.disabled, true);
  assert.match(guide.textContent, /草稿/u);
  registrationTab.dispatch('click');
  assert.equal(firstRow()[2].children[0].value, '报名状态草稿');
  firstRow()[3].children[0].children[0].dispatch('click');
  const edit = panel.current();
  assert.equal(edit.params.arguments.key, registration.key);
  assert.equal(edit.params.arguments.description, '报名状态草稿');
  const waiting = { ...registration, status: 'change-requested' };
  await panel.deliver({ id: edit.id, result: { structuredContent: { ...initial, pendingCount: 1, canFinalize: false, entities: [waiting, checkIn] } } });
  assert.equal(registrationTab.children[1].textContent, '等待回写');
  assert.equal(finalButton.disabled, false);
  assert.match(guide.textContent, /只请求回写/u);
  panel.getNode('refresh').dispatch('click');
  const refreshed = { ...registration, sha256: 'f'.repeat(64) };
  const updated = { ...initial, planSha256: '9'.repeat(64), entities: [refreshed, checkIn] };
  await panel.deliver({ id: panel.current().id, result: { structuredContent: updated } });
  assert.equal(finalButton.disabled, false);
  assert.match(guide.textContent, /核对实体归属和属性/u);
  firstRow()[3].children[0].children[0].dispatch('click');
  firstRow()[2].children[0].value = '待修改的报名属性';
  firstRow()[2].children[0].dispatch('input');
  checkInTab.dispatch('click');
  assert.match(registrationTab.children[1].textContent, /有草稿/);
  assert.equal(finalButton.disabled, true);
  registrationTab.dispatch('click');
  firstRow()[3].children[0].children[1].dispatch('click');
  checkInTab.dispatch('click');
  assert.equal(finalButton.disabled, false);
  finalButton.dispatch('click');
  const finalization = panel.current();
  assert.deepEqual({ ...finalization.params.arguments }, { token: initial.token, planSha256: updated.planSha256, action: 'finalize' });
  await panel.deliver({ id: finalization.id, result: {
    structuredContent: { ...updated, canFinalize: false, finalizedAt: '2026-12-04T00:00:00.000Z' },
  } });
  assert.equal(panel.current().method, 'ui/message');
  await panel.deliver({ id: panel.current().id, result: {} });
  assert.match(panel.getNode('summary').textContent, /已封存/);
});

test('有审阅历史的模块清空实体后仍能在卡片内完成最终确认', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const empty = { ...snapshot, pendingCount: 0, canFinalize: true, entities: [] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: empty } });
  assert.equal(panel.getNode('entity-tabs').hidden, true);
  assert.equal(panel.getNode('details').hidden, true);
  assert.equal(panel.getNode('final-section').hidden, false);
  panel.getNode('finalize').dispatch('click');
  assert.deepEqual({ ...panel.current().params.arguments }, { token: empty.token, planSha256: empty.planSha256, action: 'finalize' });
});

test('切换标签后统一确认并在交接失败时重试', async () => {
  const panel = await createPanel(ENTITY_FILE_URI, { sharedCardClient: true });
  await panel.deliver({ id: panel.current().id, result: { hostInfo: { name: 'App 制作工坊' } } });
  const { entity, ...snapshot } = entityState('报名记录');
  const first = { ...entity, status: 'pending', pendingFieldChanges: [] };
  const second = { ...first, key: 'record:payment', name: '支付记录', sha256: 'e'.repeat(64) };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: true, entities: [first, second] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  panel.getNode('entity-tabs').children[1].dispatch('click');
  assert.equal(panel.getNode('entity-tabs').children[1].attributes.get('aria-selected'), 'true');
  assert.equal(panel.getNode('finalize').disabled, false);
  const row = () => panel.getNode('fields').children[0].children;
  row()[3].children[0].children[0].dispatch('click');
  row()[2].children[0].value = '支付状态草稿';
  row()[2].children[0].dispatch('input');
  assert.equal(panel.getNode('finalize').disabled, true);
  row()[3].children[0].children[1].dispatch('click');
  panel.getNode('finalize').dispatch('click');
  const seal = panel.current();
  assert.equal(seal.params.arguments.action, 'finalize');
  assert.equal(seal.params.arguments.planSha256, initial.planSha256);
  const summary = '审阅《报名模块》已确认。请继续准备下一审阅。\n续作编号：entity-final';
  await panel.deliver({ id: seal.id, result: { structuredContent: {
    ...initial, canFinalize: false, finalizedAt: '2026-12-04T00:00:00.000Z',
    workshopContinuation: { projectPath: 'D:/project', workItemPath: 'work/module.json', requestId: 'entity-final', status: 'registered', message: summary },
  } } });
  const message = panel.current();
  assert.equal(message.method, 'ui/message');
  assert.equal(message.params.content[0].text, summary);
  await panel.deliver({ id: message.id, error: { message: '连接失败' } });
  assert.equal(panel.getNode('finalize').hidden, false);
  panel.getNode('finalize').dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(panel.current().method, 'ui/message');
  assert.notEqual(panel.current().id, message.id);
  await panel.deliver({ id: panel.current().id, result: {} });
  assert.equal(panel.getNode('finalize').hidden, true);
});

test('实体删除绑定当前标签，待回写时可撤销', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const first = { ...entity, status: 'pending', pendingFieldChanges: [] };
  const second = { ...first, key: 'record:payment', name: '支付记录', sha256: 'e'.repeat(64) };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: false, entities: [first, second] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  panel.getNode('entity-tabs').children[1].dispatch('click');
  panel.getNode('entity-delete').dispatch('click');
  const action = panel.current();
  assert.equal(action.params.arguments.action, 'delete_entity');
  assert.equal(action.params.arguments.key, second.key);
  await panel.deliver({ id: action.id, result: { structuredContent: {
    ...initial, pendingCount: 1, entities: [first, { ...second, status: 'change-requested',
      pendingEntityChange: { id: 'delete-payment', operation: 'delete' } }],
  } } });
  assert.match(panel.getNode('entity-change-note').textContent, /实体待删除/);
  assert.equal(panel.getNode('entity-delete').hidden, true);
  assert.equal(panel.getNode('entity-revert').hidden, false);
  panel.getNode('entity-revert').dispatch('click');
  assert.equal(panel.current().params.arguments.action, 'cancel_request');
  assert.equal(panel.current().params.arguments.requestId, 'delete-payment');
  assert.equal(panel.current().params.arguments.key, second.key);
});

test('删除影响计划默认保留功能，勾选后批准并交接原聊天', async () => {
  const panel = await createPanel(ENTITY_FILE_URI, { sharedCardClient: true });
  await panel.deliver({ id: panel.current().id, result: { hostInfo: { name: 'App 制作工坊' } } });
  const { entity, ...snapshot } = entityState('报名记录');
  const deletionPlan = { version: 'revision-3', impacts: [
    { id: 'signup', function: '报名', design: '报名页面', acceptance: '报名流程', takeover: '改由账号管理' },
    { id: 'rank', function: '排名', design: '排名列表', acceptance: '排序结果', takeover: '使用成绩实体' },
  ] };
  const pending = { id: 'delete-record', operation: 'delete', deletionPlan };
  const initial = { ...snapshot, pendingCount: 1, canFinalize: false,
    entities: [{ ...entity, pendingFieldChanges: [], pendingEntityChange: pending }] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  const section = panel.getNode('entity-deletion-plan');
  assert.equal(section.hidden, false);
  assert.match(panel.getNode('final-note').previous.textContent, /删除影响.*计划内的「确认审阅」/u);
  const list = section.children[1];
  assert.equal(list.children.length, 2);
  assert.equal(list.children[0].children[0].textContent, '功能：报名');
  assert.equal(list.children[0].children[1].textContent, '影响设计：报名页面');
  assert.equal(list.children[0].children[2].textContent, '影响验收：报名流程');
  assert.equal(list.children[0].children[3].textContent, '接手方式：改由账号管理');
  const [first, second] = list.children.map(row => row.children[4].children[0]);
  assert.equal(first.checked, false);
  assert.equal(second.checked, false);
  first.checked = true;
  first.dispatch('change');
  section.children[2].dispatch('click');
  const action = panel.current();
  assert.equal(action.params.arguments.action, 'approve_entity_deletion');
  assert.equal(action.params.arguments.requestId, 'delete-record');
  assert.equal(action.params.arguments.planVersion, 'revision-3');
  assert.deepEqual(Array.from(action.params.arguments.cancelImpactIds), ['signup']);
  const approved = { ...initial, entities: [{ ...initial.entities[0], pendingEntityChange: { ...pending,
    deletionPlan: { ...deletionPlan, approval: { cancelImpactIds: ['signup'] } } } }] };
  await panel.deliver({ id: action.id, result: { structuredContent: approved } });
  await acceptEntityHandoff(panel, initial.token, /读取当前请求/u);
  assert.equal(section.children[1].children[0].children[4].children[0].disabled, true);
  await panel.deliver({ id: panel.current().id, error: { message: '通知失败' } });
  assert.match(panel.getNode('notice').textContent, /未能通知/);
  panel.getNode('finalize').dispatch('click');
  assert.equal(panel.current().method, 'ui/message');
});

test('删除计划缺失或失效时保留实体并提示重新分析', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const state = entityState('报名记录');
  state.entity.pendingFieldChanges = [];
  state.entity.pendingEntityChange = { id: 'delete-record', operation: 'delete' };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
  const section = panel.getNode('entity-deletion-plan');
  assert.match(section.children[0].textContent, /卡底「确认审阅」请求分析/);
  assert.match(panel.getNode('final-note').previous.textContent, /卡底「确认审阅」请求分析/u);
  assert.equal(panel.getNode('fields').children.length, 1);
  panel.getNode('refresh').dispatch('click');
  const changed = { ...state, entity: { ...state.entity, pendingEntityChange: { ...state.entity.pendingEntityChange,
    deletionPlan: { version: 1, stale: true, impacts: [] } } } };
  await panel.deliver({ id: panel.current().id, result: { structuredContent: changed } });
  assert.match(section.children[0].textContent, /失效/);
  assert.equal(panel.getNode('entity-revert').hidden, false);
});

test('阶段 4 全局实体确认删除计划时默认不取消任何功能', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('共享配置');
  const state = { ...snapshot, reviewScope: 'global', pendingCount: 1, canFinalize: false,
    entities: [{ ...entity, pendingFieldChanges: [], pendingEntityChange: { id: 'global-delete', operation: 'delete',
      deletionPlan: { version: 1, noImpactReason: '当前没有依赖功能', impacts: [] } } }] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
  const section = panel.getNode('entity-deletion-plan');
  assert.match(section.children[1].textContent, /当前没有依赖功能/);
  assert.equal(section.children[2].textContent, '确认审阅');
  assert.match(section.children[2].title, /删除影响计划/);
  section.children[2].dispatch('click');
  assert.equal(panel.current().params.arguments.action, 'approve_entity_deletion');
  assert.deepEqual(Array.from(panel.current().params.arguments.cancelImpactIds), []);
});

test('单实体卡支持删除并阻止丢弃属性草稿', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const state = entityState('报名记录');
  state.pendingCount = 0;
  state.canFinalize = true;
  state.entity.status = 'pending';
  state.entity.pendingFieldChanges = [];
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
  const row = () => panel.getNode('fields').children[0].children;
  row()[3].children[0].children[0].dispatch('click');
  row()[2].children[0].value = '补充审批状态';
  row()[2].children[0].dispatch('input');
  assert.equal(panel.getNode('entity-delete').disabled, true);
  row()[3].children[0].children[1].dispatch('click');
  assert.equal(panel.getNode('entity-delete').disabled, false);
  panel.getNode('entity-delete').dispatch('click');
  assert.equal(panel.current().params.arguments.action, 'delete_entity');
  assert.equal(panel.current().params.arguments.sha256, state.entity.sha256);
});

test('统一确认失败不发送继续且刷新不自动重试', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const initial = { ...snapshot, pendingCount: 0, canFinalize: true,
    entities: [{ ...entity, status: 'pending', pendingFieldChanges: [] }] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  panel.getNode('finalize').dispatch('click');
  const seal = panel.current();
  assert.equal(seal.params.arguments.planSha256, initial.planSha256);
  assert.equal(seal.params.arguments.action, 'finalize');
  await panel.deliver({ id: seal.id, error: { message: '无法封存' } });
  assert.match(panel.getNode('notice').textContent, /无法封存/);
  assert.equal(panel.requests.filter(({ method }) => method === 'ui/message').length, 0);
  panel.getNode('refresh').dispatch('click');
  await panel.deliver({ id: panel.current().id, result: { structuredContent: initial } });
  assert.equal(panel.current().params.name, 'read_v1_entity_panel');
  assert.equal(panel.requests.filter(({ method }) => method === 'ui/message').length, 0);
});

test('手动封存空模块后交接，重开已封存卡片不重复交接', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const initial = { ...snapshot, pendingCount: 0, canFinalize: true, entities: [] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  panel.getNode('finalize').dispatch('click');
  const seal = panel.current();
  const sealed = { ...initial, canFinalize: false, finalizedAt: '2026-12-04T00:00:00.000Z' };
  await panel.deliver({ id: seal.id, result: { structuredContent: sealed } });
  assert.equal(panel.current().method, 'ui/message');
  await panel.deliver({ id: panel.current().id, result: {} });
  const reopened = await createPanel(ENTITY_FILE_URI);
  await reopened.deliver({ id: reopened.current().id, result: {} });
  await reopened.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: sealed } });
  assert.equal(reopened.requests.filter(({ method }) => method === 'ui/message').length, 0);
});

test('阶段重置一次确认即签发并使用令牌，保留成功回执并刷新实际目标', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri);
  const stageId = 'requirements-scope';
  const current = { path: 'work/foundation.json', projectId: 'p', stageId: 'foundation-engineering', title: '工程' };
  const target = { path: 'work/project.json', projectId: 'p', stageId, title: '需求',
    resetTargets: [{ id: stageId, label: '阶段 2 · 需求范围' }] };
  const dashboard = { project: { path: 'E:/project' }, current, selection: 'selected', workItems: [current, target],
    stages: [{ id: stageId, number: 2, label: '需求范围', status: 'current' }] };
  /** 对最近一条工具调用返回结构化响应。 */
  const reply = (structuredContent) => panel.deliver({ id: panel.current().id, result: { structuredContent } });
  /** 读取实际工坊中的重置控件。 */
  const node = (id) => panel.getNode('workshop-reset-' + id);
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  await reply({ stageId, reviews: [], outputs: [] });
  const before = panel.requests.length;
  panel.getNode('workshop-stage-reset').dispatch('click');
  node('reason').value = '重新规划';
  node('reason').dispatch('input');
  assert.equal(panel.requests.length, before);
  assert.equal(node('confirm').textContent, '确认重置');
  node('confirm').dispatch('click');
  assert.equal(panel.current().params.name, 'preview_app_workshop_reset');
  assert.equal(panel.current().params.arguments.workItemPath, target.path);
  assert.equal(node('confirm').disabled, true);
  await reply({ target: stageId, token: 'stage-preview' });
  assert.equal(panel.current().params.arguments.token, 'stage-preview');
  assert.equal(node('confirm').disabled, true);
  assert.match(node('confirm').textContent, /正在执行/);
  node('confirm').dispatch('click');
  assert.equal(panel.requests.filter(({ params }) => params?.name === 'apply_app_workshop_reset').length, 1);
  await reply({ reset: true, targetStage: stageId, revision: 5, removed: [], warnings: ['工程交付已保留'] });
  assert.equal(node('panel').hidden, true);
  assert.equal(node('reason').value, '');
  assert.equal(panel.current().params.name, 'read_app_workshop');
  assert.equal(panel.current().params.arguments.workItemPath, target.path);
  await reply({ ...dashboard, current: target });
  assert.equal(panel.current().params.name, 'read_app_workshop_stage');
  assert.equal(panel.current().params.arguments.workItemPath, target.path);
  await reply({ stageId, reviews: [], outputs: [] });
  assert.match(node('status').textContent, /已重置.*阶段 2.*版本 5.*未移出文件.*工程交付已保留/);
  assert.equal(node('status').focused, true);
  panel.getNode('workshop-stage-reset').dispatch('click');
  assert.equal(node('confirm').textContent, '确认重置');
  assert.doesNotMatch(node('status').textContent, /已重置|预览/);
});

test('Codex 原卡合并首次读取和焦点事件，答复后没有后台请求或取消消息', async () => {
  const panel = await createPanel(PROJECT_WORKSHOP_UI.resourceUri, { codexPreview: true });
  assert.equal(panel.timers.size, 1);
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: {
    project: { path: 'E:/project' }, workItems: [], stages: [], editorSession: 'original', refreshRevision: 0,
  } } });
  const wait = panel.current();
  assert.equal(wait.params.name, 'read_workshop_refresh');
  assert.equal(panel.timers.size, 1);
  panel.emit('focus');
  assert.equal(panel.current(), wait);
  await panel.deliver({ id: wait.id, result: { structuredContent: { revision: 0, changed: false } } });
  panel.emit('pagehide');
  assert.equal(panel.timers.size, 0);
  assert.equal(panel.current(), wait);
});
