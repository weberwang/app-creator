import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 构建最小宿主和 DOM，执行卡片实际脚本并记录协议调用。 */
async function panel() {
  const nodes = new Map();
  const requests = [];
  let listener;
  /** 模拟交互所需的元素属性与事件。 */
  function element() {
    const handlers = new Map();
    const attributes = new Map();
    const classes = new Set();
    return {
      children: [], style: {}, hidden: false, value: '', disabled: false,
      classList: { add(name) { classes.add(name); }, toggle(name, active) { if (active) classes.add(name); else classes.delete(name); } },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name); },
      removeAttribute(name) { attributes.delete(name); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      dispatch(name, extra = {}) { handlers.get(name)?.({ preventDefault() {}, ...extra }); },
    };
  }
  /** 对真实 HTML 中通过 id 获取的元素保持相同实例。 */
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: node, createElement: element },
    window: { parent, setTimeout() {}, clearTimeout() {}, addEventListener(_type, handler) { listener = handler; } },
  });
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/v3-review.html', import.meta.url), 'utf8');
  const helper = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-tabs.js', import.meta.url), 'utf8');
  const markdown = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-markdown.html', import.meta.url), 'utf8');
  const html = source.replace('<!-- WORKSHOP_REVIEW_TABS -->', `<script>${helper}</script>`)
    .replace('<!-- WORKSHOP_REVIEW_MARKDOWN -->', markdown);
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);
  /** 异步响应与工具结果都经过相同的宿主消息通道。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await deliver({ id: requests.at(-1).id, result: {} });
  return { node, requests, deliver, current: () => requests.at(-1) };
}

/** 生成包含多个编号的拆解审阅快照。 */
function decomposition() {
  return {
    token: 'a'.repeat(32), title: '拆解审阅', stage: 'V3', kind: 'decomposition', decision: 'PENDING',
    tabReview: { token: 't'.repeat(32), edits: [] },
    items: [{ id: 'source', title: '拆解图', hasImage: true }],
    v3: { canvas: { width: 200, height: 100 }, elements: [
      { id: 'one', number: '01', title: '按钮', description: '确认按钮', bounds: { x: 10, y: 20, width: 30, height: 20 } },
      { id: 'two', number: '02', title: '图标', description: '状态图标', bounds: { x: 80, y: 10, width: 20, height: 20 } },
    ] },
  };
}

/** 生成含三层父子关系的布局审阅快照。 */
function layout() {
  const node = (id, title, parentId) => ({ id, title, parentId, anchorMin: [.5, .5], anchorMax: [.5, .5],
    pivot: [.5, .5], anchoredPosition: [0, 0], sizeDelta: [40, 20] });
  return {
    token: 'b'.repeat(32), title: '布局审阅', stage: 'V3', kind: 'layout', decision: 'PENDING', items: [],
    v3: { canvas: { width: 200, height: 100 }, nodes: [
      node('one', '容器', null), node('two', '按钮', 'one'), node('three', '文字', 'two'),
    ] },
  };
}

/** 将快照送到真实卡片消息入口。 */
async function open(instance, snapshot) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: snapshot } });
}

/** 从编辑字段中通过稳定名称寻找对应输入。 */
function field(instance, group, name) {
  return instance.node(group).children.map((label) => label.children[0]).find((entry) => entry.getAttribute('data-field') === name);
}

test('拆解按编号修改说明和区域，删除可撤销，修改统一提交', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await open(instance, snapshot);
  const imageCall = instance.current();
  assert.equal(imageCall.params.name, 'read_stage5_review_image');
  await instance.deliver({ id: imageCall.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(instance.node('image').src, 'data:image/png;base64,AQID');
  instance.node('description').value = '重新定位并扩大按钮';
  instance.node('description').dispatch('input');
  const x = field(instance, 'bounds-fields', 'bounds.x');
  x.value = '15';
  x.dispatch('change');
  assert.equal(field(instance, 'bounds-fields', 'bounds.x'), x);
  assert.equal(instance.node('canvas').children[0].style.left, '7.5%');
  assert.equal(instance.node('approve').disabled, true);
  instance.node('delete').dispatch('click');
  assert.equal(instance.node('delete').textContent, '撤销删除');
  instance.node('delete').dispatch('click');
  instance.node('save-entry').dispatch('click');
  const firstSave = instance.current();
  assert.equal(firstSave.params.name, 'save_workshop_review_tab');
  const firstChange = JSON.parse(JSON.stringify(firstSave.params.arguments.change));
  const firstEdit = { id: 'one', label: '按钮', operation: 'edit', description: '重新定位并扩大按钮', change: firstChange };
  await instance.deliver({ id: firstSave.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [firstEdit] } } });
  instance.node('entries').children[1].children[0].dispatch('click');
  instance.node('delete').dispatch('click');
  instance.node('save-entry').dispatch('click');
  const secondSave = instance.current();
  assert.equal(secondSave.params.arguments.operation, 'delete');
  const secondEdit = { id: 'two', label: '图标', operation: 'delete', change: { id: 'two', action: 'delete' } };
  await instance.deliver({ id: secondSave.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [firstEdit, secondEdit] } } });
  instance.node('approve').dispatch('click');
  const call = instance.current();
  assert.equal(call.params.name, 'submit_stage5_review');
  assert.equal(call.params.arguments.decision, 'REJECTED');
  assert.deepEqual(JSON.parse(JSON.stringify(call.params.arguments.changes)), [
    { id: 'one', action: 'edit', description: '重新定位并扩大按钮', bounds: { x: 15, y: 20, width: 30, height: 20 } },
    { id: 'two', action: 'delete' },
  ]);
  await instance.deliver({ id: call.id, error: { message: '请重试' } });
  assert.equal(instance.node('delete').textContent, '撤销删除');
  assert.match(instance.node('notice').textContent, /重试/);
});

test('拆解网格可独立查看和编辑，统一确认后自动交接', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.items[0].hasImage = false;
  await open(instance, snapshot);
  assert.equal(instance.node('approve').textContent, '确认');
  assert.match(instance.node('entries').className, /review-grid/);
  const previous = instance.current();
  instance.node('entries').children[1].children[2].children[0].dispatch('click');
  assert.equal(instance.node('description').disabled, false);
  assert.equal(instance.node('description').value, '状态图标');
  assert.equal(instance.current(), previous);
  assert.equal(instance.node('approve').disabled, false);
  instance.node('approve').dispatch('click');
  assert.equal(instance.current().params.name, 'submit_stage5_review');
  assert.equal(instance.current().params.arguments.decision, 'APPROVED');
  const final = instance.current();
  await instance.deliver({ id: final.id, result: { structuredContent: {
    ...snapshot, decision: 'APPROVED', decisionRef: { path: 'evidence/v3-review.json' },
  } } });
  const handoff = instance.current();
  assert.equal(handoff.method, 'ui/message');
  assert.match(handoff.params.content[0].text, /evidence\/v3-review\.json/);
  await instance.deliver({ id: handoff.id, result: {} });
  assert.equal(instance.node('approve').disabled, true);
});

test('拆解说明按 Markdown 渲染并在下方编辑', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.items[0].hasImage = false;
  snapshot.v3.elements[0].description = '**确认按钮**';
  snapshot.v3.elements[0].descriptionHtml = '<p><strong>确认按钮</strong></p>';
  await open(instance, snapshot);
  assert.equal(instance.node('description-preview').hidden, false);
  assert.equal(instance.node('description-preview').innerHTML, '<p><strong>确认按钮</strong></p>');
  assert.equal(instance.node('description').value, '**确认按钮**');
});

test('拆解网格删除和撤销分别保存，不触发整卡确认', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.items[0].hasImage = false;
  await open(instance, snapshot);
  const grid = () => instance.node('entries').children;
  grid()[1].children[2].children[1].dispatch('click');
  let call = instance.current();
  assert.equal(call.params.name, 'save_workshop_review_tab');
  assert.equal(call.params.arguments.id, 'two');
  assert.equal(call.params.arguments.operation, 'delete');
  const deletion = { id: 'two', label: '图标', operation: 'delete', change: { id: 'two', action: 'delete' } };
  await instance.deliver({ id: call.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [deletion] } } });
  assert.equal(grid()[1].children[2].children[1].textContent, '撤销删除');
  grid()[1].children[2].children[1].dispatch('click');
  call = instance.current();
  assert.equal(call.params.arguments.operation, 'clear');
  await instance.deliver({ id: call.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [] } } });
  assert.equal(grid()[1].children[2].children[1].textContent, '删除');
  assert.equal(instance.node('approve').textContent, '确认');
});

test('布局保留树和同级网格，节点编辑独立保存后统一提交', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.tabReview = { token: 't'.repeat(32), edits: [] };
  snapshot.v3.nodes[2].parentId = 'one';
  await open(instance, snapshot);
  const tree = () => instance.node('entries').children.map((row) => row.children[0]);
  tree()[1].dispatch('click');
  assert.equal(instance.node('approve').textContent, '确认');
  assert.equal(instance.node('layout-grid').children.length, 2);
  instance.node('layout-grid').children[1].children[1].children[0].dispatch('click');
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '60';
  width.dispatch('change');
  assert.equal(instance.node('approve').disabled, true);
  assert.equal(instance.node('save-layout').disabled, false);
});

test('布局拖放与父级选择阻断成环，提交锚点和相对尺寸', async () => {
  const instance = await panel();
  await open(instance, layout());
  const buttons = () => instance.node('entries').children.map((row) => row.children[0]);
  const dragData = { setData() {} };
  buttons()[0].dispatch('dragstart', { dataTransfer: dragData });
  buttons()[2].dispatch('drop');
  assert.match(instance.node('notice').textContent, /不能将节点放到自身或其子节点/);
  buttons()[1].dispatch('click');
  instance.node('parent').value = '';
  instance.node('parent').dispatch('change');
  assert.equal(instance.node('parent').value, '');
  instance.node('preset').value = 'stretch';
  instance.node('preset').dispatch('change');
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '-20';
  width.dispatch('change');
  assert.equal(field(instance, 'fields', 'sizeDelta.0'), width);
  assert.match(instance.node('size-help').textContent, /实际尺寸 180\.0 × 120\.0/);
  assert.equal(instance.node('canvas').children[1].style.width, '90%');
  instance.node('approve').dispatch('click');
  const call = instance.current();
  assert.equal(call.params.name, 'submit_stage5_review');
  assert.deepEqual(JSON.parse(JSON.stringify(call.params.arguments.changes)), [{
    id: 'two', action: 'layout', parentId: null, anchorMin: [0, 0], anchorMax: [1, 1],
    pivot: [.5, .5], anchoredPosition: [0, 0], sizeDelta: [-20, 20],
  }]);
});

test('同级布局节点独立保存几何、移动后仍可保存，重开后统一提交', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.tabReview = { token: 't'.repeat(32), edits: [] };
  snapshot.v3.nodes[2].parentId = 'one';
  await open(instance, snapshot);
  const treeButtons = () => instance.node('entries').children.map((row) => row.children[0]);
  treeButtons()[1].dispatch('click');
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '60';
  width.dispatch('change');
  assert.equal(instance.node('save-layout').hidden, false);
  assert.equal(instance.node('approve').disabled, true);
  instance.node('save-layout').dispatch('click');
  const first = instance.current();
  assert.equal(first.params.name, 'save_workshop_review_tab');
  assert.equal(first.params.arguments.id, 'layout:two');
  assert.equal(first.params.arguments.operation, 'edit');
  assert.equal(first.params.arguments.change.action, 'layout');
  assert.equal(first.params.arguments.change.sizeDelta[0], 60);
  const firstEdit = { id: 'layout:two', label: '按钮', operation: 'edit', description: '按钮',
    change: JSON.parse(JSON.stringify(first.params.arguments.change)) };
  await instance.deliver({ id: first.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [firstEdit] } } });
  treeButtons()[2].dispatch('click');
  instance.node('parent').value = 'two';
  instance.node('parent').dispatch('change');
  assert.equal(instance.node('save-layout').hidden, false);
  instance.node('save-layout').dispatch('click');
  const second = instance.current();
  assert.equal(second.params.arguments.id, 'layout:three');
  assert.equal(second.params.arguments.change.parentId, 'two');
  const secondEdit = { id: 'layout:three', label: '文字', operation: 'edit', description: '文字',
    change: JSON.parse(JSON.stringify(second.params.arguments.change)) };
  await instance.deliver({ id: second.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [firstEdit, secondEdit] } } });
  assert.equal(instance.node('approve').disabled, false);

  const reopened = await panel();
  await open(reopened, { ...snapshot, tabReview: { token: snapshot.tabReview.token, edits: [firstEdit, secondEdit] } });
  const reopenedTree = () => reopened.node('entries').children.map((row) => row.children[0]);
  reopenedTree()[1].dispatch('click');
  assert.equal(field(reopened, 'fields', 'sizeDelta.0').value, '60');
  reopenedTree()[2].dispatch('click');
  assert.equal(reopened.node('parent').value, 'two');
  reopened.node('approve').dispatch('click');
  const submit = reopened.current();
  assert.equal(submit.params.name, 'submit_stage5_review');
  assert.equal(submit.params.arguments.decision, 'REJECTED');
  assert.deepEqual(JSON.parse(JSON.stringify(submit.params.arguments.changes)), [firstEdit.change, secondEdit.change]);
});

test('可拖动布局节点到根，空修改无法提交，未修改时可以确认', async () => {
  const instance = await panel();
  await open(instance, layout());
  const buttons = instance.node('entries').children.map((row) => row.children[0]);
  buttons[2].dispatch('dragstart', { dataTransfer: { setData() {} } });
  instance.node('root-drop').dispatch('drop');
  assert.equal(instance.node('approve').textContent, '确认');
  instance.node('entries').children[2].children[0].dispatch('click');
  instance.node('parent').value = 'two';
  instance.node('parent').dispatch('change');
  assert.equal(instance.node('approve').disabled, false);
  instance.node('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'APPROVED');
});

test('拒绝外部消息和越界区域，图片错误可重试', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: snapshot } }, {});
  assert.notEqual(instance.node('title').textContent, snapshot.title);
  await open(instance, snapshot);
  const call = instance.current();
  await instance.deliver({ id: call.id, result: { content: [{ type: 'image', mimeType: 'image/svg+xml', data: 'AQID' }] } });
  assert.match(instance.node('image-status').textContent, /无法读取/);
  const width = field(instance, 'bounds-fields', 'bounds.width');
  width.value = '999';
  width.dispatch('change');
  assert.match(instance.node('notice').textContent, /画布内/);
  assert.equal(width.value, '30');
  instance.node('image-retry').dispatch('click');
  assert.equal(instance.current().params.name, 'read_stage5_review_image');
});

test('重开已提交卡片时恢复逐项意见并禁用编辑', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.decision = 'REJECTED';
  snapshot.changes = [
    { id: 'one', action: 'edit', description: '扩大按钮', bounds: { x: 10, y: 20, width: 40, height: 20 } },
    { id: 'two', action: 'delete' },
  ];
  await open(instance, snapshot);
  assert.equal(instance.node('description').value, '扩大按钮');
  assert.equal(instance.node('description').disabled, true);
  assert.equal(instance.node('canvas').children.length, 1);
  assert.equal(instance.node('canvas').children[0].style.width, '20%');
  instance.node('entries').children[1].children[0].dispatch('click');
  assert.equal(instance.node('delete').textContent, '撤销删除');
  assert.equal(instance.node('delete').disabled, true);
});

test('切换审阅材料保留草稿、显示附件且忽略过时图片响应', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.items[0].description = '编号拆解图';
  snapshot.items.push(
    { id: 'handoff', title: '交接样本', description: '核对原生结构', hasImage: true,
      artifacts: [{ path: 'docs/native-layout.json', sha256: 'c'.repeat(64) }] },
    { id: 'notes', title: '资源说明', description: '查看说明文档', hasImage: false,
      artifacts: [{ path: 'docs/assets.md', sha256: 'd'.repeat(64) }] },
  );
  await open(instance, snapshot);
  const first = instance.current();
  instance.node('description').value = '修改后的拆解说明';
  instance.node('description').dispatch('input');
  instance.node('item-nav').children[1].dispatch('click');
  const second = instance.current();
  assert.equal(second.params.arguments.itemId, 'handoff');
  assert.equal(instance.node('item-title').textContent, '交接样本');
  assert.equal(instance.node('item-description').textContent, '核对原生结构');
  assert.equal(instance.node('artifacts').children[0].textContent, 'docs/native-layout.json');
  await instance.deliver({ id: second.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'BAUG' }] } });
  assert.equal(instance.node('image').src, 'data:image/png;base64,BAUG');
  await instance.deliver({ id: first.id, result: { content: [{ type: 'image', mimeType: 'image/jpeg', data: 'AQID' }] } });
  assert.equal(instance.node('image').src, 'data:image/png;base64,BAUG');
  instance.node('item-nav').children[2].dispatch('click');
  assert.equal(instance.node('image-frame').hidden, true);
  assert.equal(instance.node('item-description').textContent, '查看说明文档');
  assert.equal(instance.node('artifacts').children[0].textContent, 'docs/assets.md');
  assert.equal(instance.node('description').value, '修改后的拆解说明');
  instance.node('item-nav').children[0].dispatch('click');
  assert.equal(instance.node('image').src, 'data:image/jpeg;base64,AQID');
  assert.equal(instance.node('artifacts').hidden, true);
});

test('审阅材料使用独立命名空间保存修改，和拆解编号一起统一提交', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.items.push({ id: 'one', title: '资源样本', hasImage: false });
  await open(instance, snapshot);
  instance.node('item-nav').children[1].dispatch('click');
  const actions = instance.node('tab-actions');
  actions.children[0].children[1].dispatch('click');
  const save = instance.current();
  assert.equal(save.params.name, 'save_workshop_review_tab');
  assert.equal(save.params.arguments.id, 'material:one');
  assert.equal(save.params.arguments.operation, 'delete');
  await instance.deliver({ id: save.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [
    { id: 'material:one', label: '资源样本', operation: 'delete' },
  ] } } });
  instance.node('approve').dispatch('click');
  const submission = instance.current();
  assert.equal(submission.params.name, 'submit_stage5_review');
  assert.equal(submission.params.arguments.decision, 'REJECTED');
  assert.match(submission.params.arguments.feedback, /删除.*资源样本/);
});
