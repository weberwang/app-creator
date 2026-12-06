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
      children: [], style: {}, hidden: false, value: '', disabled: false, open: false,
      showModal() { this.open = true; },
      close() { this.open = false; },
      classList: { add(name) { classes.add(name); }, toggle(name, active) { if (active) classes.add(name); else classes.delete(name); } },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name); },
      removeAttribute(name) { attributes.delete(name); },
      append(...children) { for (const child of children) child.parentNode = this; this.children.push(...children); },
      replaceChildren(...children) { this.children = []; this.append(...children); },
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this); },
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
  const helpers = await Promise.all(['v3-decomposition-overlay.js', 'v3-rect-transform.js'].map((name) =>
    readFile(new URL('../../skills/app-workflow-control/assets/' + name, import.meta.url), 'utf8')));
  const html = source.replace('<!-- WORKSHOP_REVIEW_TABS -->', `<script>${helper}</script>`)
    .replace('<!-- WORKSHOP_REVIEW_MARKDOWN -->', markdown)
    .replace('<!-- WORKSHOP_V3_HELPERS -->', '<script>' + helpers.join('\n') + '</script>');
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
    items: [{ id: 'approved-v2-source', title: '设计原图', hasImage: true }],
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

/** 返回原图资源并从图上点击指定编号。 */
async function loadDesign(instance) {
  const image = instance.current();
  assert.equal(image.params.arguments.itemId, 'approved-v2-source');
  await instance.deliver({ id: image.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
}

/** 通过原图上的无障碍名称找到编号按钮。 */
function marker(instance, number) {
  return instance.node('source-overlay').children.find((child) => child.getAttribute('aria-label')?.startsWith(`${number} `));
}

/** 从编辑字段中通过稳定名称寻找对应输入。 */
function field(instance, group, name) {
  const inputs = [...instance.node(group).children];
  while (inputs.length) {
    const candidate = inputs.shift();
    if (candidate.getAttribute('data-field') === name) return candidate;
    inputs.push(...candidate.children);
  }
}

test('拆解按编号修改说明和区域，删除可撤销，修改统一提交', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await open(instance, snapshot);
  const imageCall = instance.current();
  assert.equal(imageCall.params.name, 'read_stage5_review_image');
  await loadDesign(instance);
  assert.equal(instance.node('image').src, 'data:image/png;base64,AQID');
  marker(instance, '01').dispatch('click');
  instance.node('description').value = '重新定位并扩大按钮';
  instance.node('description').dispatch('input');
  const x = field(instance, 'bounds-fields', 'bounds.x');
  x.value = '15';
  x.dispatch('change');
  assert.equal(field(instance, 'bounds-fields', 'bounds.x'), x);
  assert.equal(instance.node('source-overlay').children[0].style.left, '7.5%');
  assert.equal(instance.node('approve').disabled, true);
  instance.node('save-entry').dispatch('click');
  const firstSave = instance.current();
  assert.equal(firstSave.params.name, 'save_workshop_review_tab');
  const firstChange = JSON.parse(JSON.stringify(firstSave.params.arguments.change));
  const firstEdit = { id: 'one', label: '按钮', operation: 'edit', description: '重新定位并扩大按钮', change: firstChange };
  await instance.deliver({ id: firstSave.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [firstEdit] } } });
  instance.node('close-entry').dispatch('click');
  marker(instance, '02').dispatch('click');
  instance.node('delete').dispatch('click');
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

test('从设计图查看编号，关闭弹窗后统一确认并交接', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await open(instance, snapshot);
  await loadDesign(instance);
  assert.equal(instance.node('approve').textContent, '确认');
  assert.equal(instance.node('decomposition-detail').open, false);
  const previous = instance.current();
  marker(instance, '02').dispatch('click');
  assert.equal(instance.node('decomposition-detail').open, true);
  assert.equal(instance.node('description').disabled, false);
  assert.equal(instance.node('description').value, '状态图标');
  assert.equal(instance.current(), previous);
  instance.node('close-entry').dispatch('click');
  assert.equal(instance.node('decomposition-detail').open, false);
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

test('编号弹窗渲染 Markdown 说明并提供编辑输入', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.v3.elements[0].description = '**确认按钮**';
  snapshot.v3.elements[0].descriptionHtml = '<p><strong>确认按钮</strong></p>';
  await open(instance, snapshot);
  await loadDesign(instance);
  marker(instance, '01').dispatch('click');
  assert.equal(instance.node('description-preview').hidden, false);
  assert.equal(instance.node('description-preview').innerHTML, '<p><strong>确认按钮</strong></p>');
  assert.equal(instance.node('description').value, '**确认按钮**');
});

test('待删除编号可重新点击撤销，失败时恢复编号状态', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await open(instance, snapshot);
  await loadDesign(instance);
  marker(instance, '02').dispatch('click');
  instance.node('delete').dispatch('click');
  await instance.deliver({ id: instance.current().id, result: { isError: true, content: [{ type: 'text', text: '请重试' }] } });
  assert.equal(instance.node('delete').textContent, '删除此编号');
  assert.equal(instance.node('entry-notice').textContent, '请重试');
  instance.node('delete').dispatch('click');
  let call = instance.current();
  assert.equal(call.params.name, 'save_workshop_review_tab');
  assert.equal(call.params.arguments.id, 'two');
  assert.equal(call.params.arguments.operation, 'delete');
  const deletion = { id: 'two', label: '图标', operation: 'delete', change: { id: 'two', action: 'delete' } };
  await instance.deliver({ id: call.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [deletion] } } });
  instance.node('close-entry').dispatch('click');
  assert.match(marker(instance, '02').getAttribute('aria-label'), /待删除/);
  marker(instance, '02').dispatch('click');
  assert.equal(instance.node('delete').textContent, '撤销删除');
  instance.node('delete').dispatch('click');
  call = instance.current();
  assert.equal(call.params.arguments.operation, 'clear');
  await instance.deliver({ id: call.id, result: { structuredContent: { token: snapshot.tabReview.token, edits: [] } } });
  assert.equal(instance.node('delete').textContent, '删除此编号');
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
  instance.node('image-retry').dispatch('click');
  assert.equal(instance.current().params.name, 'read_stage5_review_image');
  await loadDesign(instance);
  marker(instance, '01').dispatch('click');
  const width = field(instance, 'bounds-fields', 'bounds.width');
  width.value = '999';
  width.dispatch('change');
  assert.match(instance.node('entry-notice').textContent, /画布内/);
  assert.equal(width.value, '30');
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
  await loadDesign(instance);
  assert.equal(instance.node('source-overlay').children.length, 2);
  assert.equal(instance.node('source-overlay').children[0].style.width, '20%');
  assert.equal(marker(instance, '02'), undefined);
  marker(instance, '01').dispatch('click');
  assert.equal(instance.node('description').value, '扩大按钮');
  assert.equal(instance.node('description').disabled, true);
  assert.equal(instance.node('delete').disabled, true);
});

test('布局卡片切换审阅材料时保留节点草稿和最新图片', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.items.push(
    { id: 'layout-reference', title: '布局图', hasImage: true },
    { id: 'handoff', title: '交接样本', description: '核对原生结构', hasImage: true,
      artifacts: [{ path: 'docs/native-layout.json', sha256: 'c'.repeat(64) }] },
    { id: 'notes', title: '资源说明', description: '查看说明文档', hasImage: false,
      artifacts: [{ path: 'docs/assets.md', sha256: 'd'.repeat(64) }] },
  );
  await open(instance, snapshot);
  const first = instance.current();
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '55';
  width.dispatch('change');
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
  assert.equal(field(instance, 'fields', 'sizeDelta.0').value, '55');
  instance.node('item-nav').children[0].dispatch('click');
  assert.equal(instance.node('image').src, 'data:image/jpeg;base64,AQID');
  assert.equal(instance.node('artifacts').hidden, true);
});

test('布局审阅材料使用独立命名空间保存修改', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.tabReview = { token: 't'.repeat(32), edits: [] };
  snapshot.items.push({ id: 'layout-reference', title: '布局图', hasImage: false },
    { id: 'one', title: '资源样本', hasImage: false });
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

test('拆解卡只展示设计原图和交互编号，不加载独立编号图或网格', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.items.unshift({ id: 'decomposition-diagram', title: '编号拆解图', hasImage: true,
    description: '独立编号图说明', artifacts: [{ path: 'removed.png' }] });
  await open(instance, snapshot);
  await loadDesign(instance);
  assert.equal(instance.node('item-nav').hidden, true);
  assert.equal(instance.node('item-nav').children.length, 0);
  assert.equal(instance.node('layout-columns').hidden, true);
  assert.equal(instance.node('entries').children.length, 0);
  assert.equal(instance.node('artifacts').children.length, 0);
  assert.equal(instance.node('item-title').textContent, '设计原图');
  assert.deepEqual(instance.requests.filter((call) => call.params?.name === 'read_stage5_review_image')
    .map((call) => call.params.arguments.itemId), ['approved-v2-source']);
  const overlay = instance.node('source-overlay');
  assert.equal(overlay.hidden, false);
  const marker = overlay.children[3];
  marker.dispatch('click');
  assert.equal(marker.getAttribute('aria-pressed'), 'true');
  assert.equal(instance.node('description').value, '状态图标');
  assert.equal(overlay.children[3], marker);
  assert.equal(instance.node('decomposition-detail').open, true);
});

test('Phaser 工作项共用 Rect Transform 编辑器，并交接边距与三轴变换', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.v3.engine = 'phaser';
  for (const node of snapshot.v3.nodes) Object.assign(node, {
    anchoredPositionZ: 0, localEulerAngles: [0,0,0], localScale: [1,1,1],
  });
  await open(instance, snapshot);
  assert.equal(instance.node('layout-inspector-title').textContent, '界面布局变换');
  assert.equal(instance.node('preset').value, 'center');
  assert.equal(field(instance, 'fields', 'sizeDelta.0').getAttribute('aria-label'), 'Width');
  instance.node('preset').value = 'stretch-horizontal';
  instance.node('preset').dispatch('change');
  assert.match(instance.node('size-help').textContent, /40\.0 × 20\.0/);
  assert.equal(field(instance, 'fields', 'insetMin.0').getAttribute('aria-label'), 'Left');
  assert.equal(field(instance, 'fields', 'insetMax.0').value, '80');
  const changes = [
    ['insetMin.0', '60'], ['anchoredPositionZ', '12'],
    ['localEulerAngles.2', '35'], ['localScale.1', '-1.25'],
  ];
  for (const [key, value] of changes) {
    const input = field(instance, 'fields', key);
    input.value = value;
    input.dispatch('change');
  }
  assert.equal(field(instance, 'fields', 'insetMax.0').value, '80');
  assert.match(instance.node('size-help').textContent, /60\.0 × 20\.0/);
  const frame = instance.node('canvas').children[0];
  assert.match(frame.style.transform, /translateZ\(-12px\).*rotateZ\(-35deg\).*scale3d\(1,-1.25,1\)/);
  assert.equal(frame.children[1].className, 'layout-node');
  instance.node('approve').dispatch('click');
  const [change] = instance.current().params.arguments.changes;
  assert.equal(change.anchoredPositionZ, 12);
  assert.deepEqual(Array.from(change.localEulerAngles), [0,0,35]);
  assert.deepEqual(Array.from(change.localScale), [1,-1.25,1]);
  assert.deepEqual(Array.from(change.anchoredPosition), [-10,0]);
  assert.deepEqual(Array.from(change.sizeDelta), [-140,20]);
});
