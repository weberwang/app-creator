import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { PROJECT_WORKSHOP_UI, ENTITY_FILE_URI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { renderWorkshopMarkdown } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-markdown.mjs';

/** 使用隔离 DOM 和宿主消息执行实际资源脚本。 */
async function createPanel(uri) {
  const nodes = new Map();
  const requests = [];
  let receive;

  /** 提供页面读取和渲染所需的最小 DOM 行为。 */
  function element(tagName) {
    const handlers = new Map();
    return {
      tagName, children: [], hidden: false, value: '', attributes: new Map(),
      classList: { toggle() {}, add() {}, remove() {} },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      get childElementCount() { return this.children.length; },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      addEventListener(type, handler) { handlers.set(type, handler); },
      focus() { this.focused = true; },
      dispatch(type, event = {}) { if (!this.disabled) handlers.get(type)?.({ preventDefault() {}, ...event }); },
    };
  }

  /** 固定节点按标识复用。 */
  function getNode(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: getNode, createElement: element },
    window: {
      parent, setTimeout() {}, clearTimeout() {},
      addEventListener(_name, handler) { receive = handler; },
    },
  });
  const { contents: [{ text }] } = await readAppWorkshopResource(uri);
  for (const [, script] of text.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 等待界面处理宿主消息。 */
  async function deliver(message, source = parent) {
    receive({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }

  return { getNode, nodes, requests, deliver, text, current: () => requests.at(-1) };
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

test('项目面板只渲染当前阶段的 Markdown，较晚的旧响应不会覆盖预览', async () => {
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

  /** 阶段节点用真实按钮，非交互子元素不拦截键盘激活。 */
  function buttons(node) {
    if (node.tagName === 'button') return [node];
    return node.children.flatMap(buttons);
  }
  const stageButtons = buttons(panel.getNode('workshop-stages'));
  assert.equal(stageButtons.length, 2);
  stageButtons[0].dispatch('click');
  const first = panel.current();
  assert.equal(first.params.name, 'read_app_workshop_stage');
  assert.equal(first.params.arguments.stageId, 'commercial-initiation');
  stageButtons[1].dispatch('click');
  const second = panel.current();
  assert.equal(second.params.name, 'read_app_workshop_stage');
  assert.equal(second.params.arguments.stageId, 'requirements-scope');
  assert.equal(second.params.arguments.workItemPath, current.path);
  assert.equal(second.params.arguments.projectPath, 'E:/project');
  assert.equal(buttons(panel.getNode('workshop-stages'))[1], stageButtons[1]);
  assert.equal(stageButtons[1].attributes.get('aria-pressed'), 'true');
  await panel.deliver({ id: second.id, result: { structuredContent: {
    stageId: 'requirements-scope',
    outputs: [
      { title: '需求清单', path: 'spec/requirements.md', kind: 'markdown', html: renderWorkshopMarkdown('# 已登记的需求\n\n**范围**') },
      { title: '技术记录', path: 'spec/record.json', kind: 'text', text: '机器记录正文' },
    ],
  } } });
  await panel.deliver({ id: first.id, result: { structuredContent: {
    stageId: 'commercial-initiation',
    outputs: [{ title: '立项方案', path: 'spec/concept.md', kind: 'markdown', html: renderWorkshopMarkdown('# 晚到的第一阶段输出') }],
  } } });
  const cards = panel.getNode('workshop-preview-content').children;
  assert.equal(cards.length, 1);
  assert.match(panelText(cards[0]), /需求清单/);
  const markdown = cards[0].children.find((node) => node.className === 'workshop-output-markdown');
  assert.match(markdown.innerHTML, /<h1>已登记的需求<\/h1>/);
  assert.match(markdown.innerHTML, /<strong>范围<\/strong>/);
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

test('聊天面板渲染宿主项目，刷新、切换工作项和预览时沿用项目路径', async () => {
  const panel = await createPanel('ui://app-workshop/project-workshop.html');
  const first = { path: '.workflow-control/work-items/first.json', id: 'first', title: '第一个模块', stageId: 'scene-production' };
  const second = { path: '.workflow-control/work-items/second.json', id: 'second', title: '第二个模块', stageId: 'scene-production' };
  const dashboard = {
    project: { name: '目标项目', path: 'E:/projects/target' }, workItems: [first, second], current: first,
    visualStages: [], warnings: [], stages: [{ id: 'scene-production', number: 5, label: '模块实现', status: 'current' }],
  };
  await panel.deliver({ id: panel.current().id, result: {} });
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: dashboard } });
  assert.match(panel.getNode('workshop-current-name').textContent, /第一个模块/);

  panel.getNode('workshop-refresh').dispatch('click');
  let request = panel.current();
  assert.equal(request.params.name, 'read_app_workshop');
  assert.equal(request.params.arguments.projectPath, dashboard.project.path);
  await panel.deliver({ id: request.id, result: { structuredContent: dashboard } });

  panel.getNode('workshop-select').value = second.path;
  panel.getNode('workshop-select').dispatch('change');
  request = panel.current();
  assert.equal(request.params.arguments.projectPath, dashboard.project.path);
  assert.equal(request.params.arguments.workItemPath, second.path);
  await panel.deliver({ id: request.id, result: { structuredContent: { ...dashboard, current: second } } });

  panel.getNode('workshop-stages').children[0].children[0].dispatch('click');
  request = panel.current();
  assert.equal(request.params.name, 'read_app_workshop_stage');
  assert.equal(request.params.arguments.projectPath, dashboard.project.path);
  assert.equal(request.params.arguments.workItemPath, second.path);
});

test('实体卡片允许逐项修改、删除、新增和确认', async () => {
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
  const add = await ready();
  add.getNode('add-description').value = '记录报名时间';
  add.getNode('add-description').dispatch('input');
  add.getNode('add-form').dispatch('submit');
  assert.equal(add.current().params.arguments.action, 'add_field');
  assert.equal(add.current().params.arguments.description, '记录报名时间');
  const confirm = await ready();
  confirm.getNode('confirm').dispatch('click');
  assert.equal(confirm.current().params.arguments.action, 'confirm');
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

test('模块标签包含全部实体，各自保留草稿和确认，最后可提交模块封存', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const registration = { ...entity, status: 'pending', pendingFieldChanges: [] };
  const checkIn = {
    ...registration, key: 'record:check-in', name: '签到记录', sha256: 'e'.repeat(64),
    fields: [{ ...registration.fields[0], meaning: '签到记录的状态' }],
  };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: false, entities: [registration, checkIn] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  const tabs = panel.getNode('entity-tabs');
  const [registrationTab, checkInTab] = tabs.children;
  const finalButton = panel.getNode('finalize');
  assert.deepEqual(Array.from(tabs.children, (tab) => tab.children[0].textContent), ['报名记录', '签到记录']);
  assert.equal(registrationTab.attributes.get('aria-selected'), 'true');
  assert.equal(finalButton.disabled, true);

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
  panel.getNode('confirm').dispatch('click');
  const confirmCheckIn = panel.current();
  assert.equal(confirmCheckIn.params.arguments.key, checkIn.key);
  assert.equal(confirmCheckIn.params.arguments.sha256, checkIn.sha256);

  const checkInConfirmed = { ...checkIn, status: 'confirmed' };
  const partial = { ...initial, entities: [registration, checkInConfirmed] };
  await panel.deliver({ id: confirmCheckIn.id, result: { structuredContent: partial } });
  assert.equal(checkInTab.children[1].textContent, '已确认');
  assert.equal(finalButton.disabled, true);
  registrationTab.dispatch('click');
  assert.equal(firstRow()[2].children[0].value, '报名状态草稿');
  firstRow()[3].children[0].children[0].dispatch('click');
  const edit = panel.current();
  assert.equal(edit.params.arguments.key, registration.key);
  assert.equal(edit.params.arguments.description, '报名状态草稿');
  const waiting = { ...registration, status: 'change-requested' };
  await panel.deliver({ id: edit.id, result: { structuredContent: { ...partial, pendingCount: 1, entities: [waiting, checkInConfirmed] } } });
  assert.equal(registrationTab.children[1].textContent, '等待回写');
  assert.equal(finalButton.disabled, true);

  panel.getNode('refresh').dispatch('click');
  const refreshed = { ...registration, sha256: 'f'.repeat(64) };
  const updated = { ...partial, planSha256: '9'.repeat(64), entities: [refreshed, checkInConfirmed] };
  await panel.deliver({ id: panel.current().id, result: { structuredContent: updated } });
  panel.getNode('confirm').dispatch('click');
  const confirmRegistration = panel.current();
  assert.equal(confirmRegistration.params.arguments.key, refreshed.key);
  assert.equal(confirmRegistration.params.arguments.sha256, refreshed.sha256);
  const confirmed = { ...updated, canFinalize: true, entities: [{ ...refreshed, status: 'confirmed' }, checkInConfirmed] };
  await panel.deliver({ id: confirmRegistration.id, result: { structuredContent: confirmed } });
  assert.equal(finalButton.disabled, false);

  const addition = panel.getNode('add-description');
  addition.value = '待补的报名属性';
  addition.dispatch('input');
  checkInTab.dispatch('click');
  assert.match(registrationTab.children[1].textContent, /有草稿/);
  assert.equal(finalButton.disabled, true);
  registrationTab.dispatch('click');
  panel.getNode('add-clear').dispatch('click');
  checkInTab.dispatch('click');
  assert.equal(finalButton.disabled, false);
  finalButton.dispatch('click');
  const finalization = panel.current();
  assert.deepEqual({ ...finalization.params.arguments }, { token: initial.token, planSha256: updated.planSha256, action: 'finalize' });
  await panel.deliver({ id: finalization.id, result: {
    structuredContent: { ...confirmed, canFinalize: false, finalizedAt: '2026-12-04T00:00:00.000Z' },
  } });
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

test('实体标签的修改和删除分别提交当前实体', async () => {
  const panel = await createPanel(ENTITY_FILE_URI);
  await panel.deliver({ id: panel.current().id, result: {} });
  const { entity, ...snapshot } = entityState('报名记录');
  const first = { ...entity, status: 'pending', pendingFieldChanges: [] };
  const second = { ...first, key: 'record:payment', name: '支付记录', sha256: 'e'.repeat(64) };
  const initial = { ...snapshot, pendingCount: 0, canFinalize: false, entities: [first, second] };
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: initial } });
  panel.getNode('entity-edit').dispatch('click');
  const input = panel.getNode('entity-edit-description');
  input.value = '调整报名范围';
  input.dispatch('input');
  assert.equal(panel.getNode('confirm').disabled, true);
  panel.getNode('entity-tabs').children[1].dispatch('click');
  panel.getNode('entity-delete').dispatch('click');
  let action = panel.current();
  assert.equal(action.params.arguments.action, 'delete_entity');
  assert.equal(action.params.arguments.key, second.key);
  await panel.deliver({ id: action.id, result: { structuredContent: {
    ...initial, pendingCount: 1, entities: [first, { ...second, status: 'change-requested', pendingEntityChange: { operation: 'delete' } }],
  } } });
  assert.match(panel.getNode('entity-change-note').textContent, /删除待回写/);
  panel.getNode('entity-tabs').children[0].dispatch('click');
  assert.equal(input.value, '调整报名范围');
  panel.getNode('entity-save').dispatch('click');
  action = panel.current();
  assert.equal(action.params.arguments.action, 'edit_entity');
  assert.equal(action.params.arguments.key, first.key);
  assert.equal(action.params.arguments.description, '调整报名范围');
});
