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
      /** 记录弹窗真正打开后的键盘落点。 */
      focus() { this.focused = true; },
      close() { this.open = false; },
      classList: { add(name) { classes.add(name); }, contains(name) { return classes.has(name); },
        toggle(name, active) { if (active) classes.add(name); else classes.delete(name); } },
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
  // 让卡片运行共享图解代码，核对送审内容与当前选中项的实际绑定。
  runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-visual.js', import.meta.url), 'utf8'), context);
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
  return { html, node, requests, deliver, current: () => requests.at(-1) };
}

/** 生成包含多个编号的拆解审阅快照。 */
function decomposition() {
  return {
    token: 'a'.repeat(32), title: '拆解审阅', stage: 'V2', kind: 'decomposition', decision: 'PENDING',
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
    token: 'b'.repeat(32), title: '布局审阅', stage: 'V2', kind: 'layout', decision: 'PENDING', items: [],
    v3: { canvas: { width: 200, height: 100 }, nodes: [
      node('one', '容器', null), node('two', '按钮', 'one'), node('three', '文字', 'two'),
    ] },
  };
}

/** 将快照送到真实卡片消息入口。 */
async function open(instance, snapshot) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: snapshot } });
}

/** 通过补充选择器打开缺少图上编号的布局节点。 */
function selectNode(instance, id) {
  const select = instance.node('layout-node-select');
  select.value = id;
  select.dispatch('change');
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

test('动态容器编号展示配置依据，切换固定项后清除上一项的样本说明', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  snapshot.v3.elements[0].dynamic = { templates: [{}], samples: [{}, {}], dataSource: '关卡表', rule: '按格排列' };
  await open(instance, snapshot);
  await loadDesign(instance);
  marker(instance, '01').dispatch('click');
  assert.match(instance.node('assembly-summary').textContent, /动态容器.*2 份样本.*关卡表.*按格排列/);
  instance.node('close-entry').dispatch('click');
  marker(instance, '02').dispatch('click');
  assert.equal(instance.node('assembly-summary').textContent, '固定布局元素');
});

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
  assert.equal(instance.node('approve').disabled, false);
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

test('拆解预览适应宽高并保持编号归属，原寸切回时复位滚动', async () => {
  const instance = await panel();
  await open(instance, decomposition());
  await loadDesign(instance);
  assert.match(instance.html, /\.image-frame img\s*\{[^}]*max-width:\s*100%;[^}]*max-height:\s*calc\(45vh - 2px\)/u);
  assert.match(instance.html, /\.image-frame\.original img\s*\{\s*max-height:\s*none/u);
  assert.equal(instance.node('source-overlay').children[0].style.left, '5%');
  assert.equal(instance.node('source-overlay').children[0].style.top, '20%');
  instance.node('image-size').dispatch('click');
  assert.equal(instance.node('image-frame').classList.contains('original'), true);
  assert.equal(instance.node('image-size').textContent, '适应卡片');
  instance.node('image-frame').scrollLeft = 300;
  instance.node('image-frame').scrollTop = 200;
  instance.node('image-size').dispatch('click');
  assert.equal(instance.node('image-frame').classList.contains('original'), false);
  assert.equal(instance.node('image-frame').scrollLeft, 0);
  assert.equal(instance.node('image-frame').scrollTop, 0);
  assert.equal(instance.node('image-size').textContent, '查看原始尺寸');
});

test('从设计图查看编号，关闭弹窗后统一确认并交接', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await open(instance, snapshot);
  await loadDesign(instance);
  assert.equal(instance.node('approve').textContent, '确认审阅');
  assert.equal(instance.node('decomposition-detail').open, false);
  assert.equal(instance.node('close-entry').focused, undefined);
  const previous = instance.current();
  marker(instance, '02').dispatch('click');
  assert.equal(instance.node('decomposition-detail').open, true);
  assert.equal(instance.node('close-entry').focused, true);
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
  assert.match(handoff.params.content[0].text, /审阅《拆解审阅》已确认/);
  assert.doesNotMatch(handoff.params.content[0].text, /evidence\/v3-review\.json/);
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
  assert.equal(instance.node('approve').textContent, '确认审阅');
});

test('缺少图上编号的节点仍可切换并独立保存修改', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.tabReview = { token: 't'.repeat(32), edits: [] };
  snapshot.v3.nodes[2].parentId = 'one';
  await open(instance, snapshot);
  const picker = instance.node('layout-node-select');
  assert.equal(instance.node('layout-node-selector').hidden, false);
  assert.deepEqual(picker.children.map(({ value }) => value), ['one', 'two', 'three']);
  selectNode(instance, 'three');
  assert.equal(instance.node('detail-title').textContent, '文字');
  assert.equal(instance.node('approve').textContent, '确认审阅');
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '60';
  width.dispatch('change');
  assert.equal(instance.node('approve').disabled, false);
  assert.equal(instance.node('save-layout').disabled, false);
});

test('布局编辑左侧复用设计稿编号，选中后同步右侧 Rect Transform', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.items = [{ id: 'main', title: '设计稿副本', hasImage: true, shownInLayout: true },
    { id: 'extra', title: '附加参考', hasImage: true }];
  snapshot.v3.engine = 'unity';
  for (const node of snapshot.v3.nodes) Object.assign(node, {
    anchoredPositionZ: 0, localEulerAngles: [0, 0, 0], localScale: [1, 1, 1],
  });
  snapshot.v3.design = { itemId: 'approved-v2-source', ...decomposition().v3 };
  snapshot.v3.design.elements.push({ id: 'three', number: '08', title: '文字', bounds: { x: 10, y: 50, width: 30, height: 20 } });
  // 使用与布局节点顺序和画布尺寸不同的编号坐标，验证设计稿独立绑定拆解稿。
  snapshot.v3.design.elements[1].number = '07';
  snapshot.v3.canvas.width = 420;
  await open(instance, snapshot);
  assert.match(instance.html, /id="node-editor"[\s\S]+?id="layout-design-overlay"[\s\S]+?id="layout-inspector-title"[\s\S]+?id="fields"/);
  assert.doesNotMatch(instance.html, /布局层级|布局预览|id="layout-overview"/);
  assert.equal(instance.node('node-editor').hidden, false);
  assert.equal(instance.node('layout-node-selector').hidden, true);
  assert.equal(instance.node('image-frame').hidden, true);
  assert.equal(instance.current().params.arguments.source, 'approved-design');
  assert.equal(instance.node('layout-design-frame').style.aspectRatio, '200 / 100');
  assert.equal(instance.node('layout-design-image').hidden, true);
  const button = instance.node('layout-design-overlay').children.find((child) => child.textContent === '07');
  assert.equal(button.style.left, '40%');
  button.dispatch('click');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(instance.node('detail-title').textContent, '按钮');
  assert.equal(instance.node('layout-inspector-title').textContent, 'Rect Transform');
  assert.equal(instance.node('parent').value, 'one');
  assert.equal(instance.node('decomposition-detail').open, false);

  await instance.deliver({ id: instance.current().id, result: { isError: true, content: [{ type: 'text', text: '读取失败' }] } });
  assert.equal(instance.node('layout-design-retry').hidden, false);
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  instance.node('layout-design-retry').dispatch('click');
  await loadDesign(instance);
  assert.equal(instance.node('layout-design-image').hidden, false);

  instance.node('item-nav').children[1].dispatch('click');
  assert.equal(instance.current().params.arguments.itemId, 'extra');
  assert.equal(instance.node('layout-design-frame').hidden, false);
  assert.equal(instance.node('node-map').hidden, true);
  assert.equal(button.getAttribute('aria-pressed'), 'true');
});

test('动态容器不出现在父级选项中，直接指定时说明装配限制', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.v3.nodes[2].assembly = 'dynamic-container';
  snapshot.v3.nodes[2].parentId = null;
  await open(instance, snapshot);
  const parent = instance.node('parent');
  assert.deepEqual(parent.children.map(({ value }) => value), ['']);
  parent.value = 'three';
  parent.dispatch('change');
  assert.match(instance.node('notice').textContent, /动态容器按数据生成/);
});

test('父级选择阻断成环，提交锚点和相对尺寸', async () => {
  const instance = await panel();
  await open(instance, layout());
  const parent = instance.node('parent');
  assert.deepEqual(parent.children.map(({ value }) => value), ['']);
  parent.value = 'three';
  parent.dispatch('change');
  assert.match(instance.node('notice').textContent, /不能将节点放到自身或其子节点/);
  selectNode(instance, 'two');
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
  selectNode(instance, 'two');
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '60';
  width.dispatch('change');
  assert.equal(instance.node('save-layout').hidden, false);
  assert.equal(instance.node('approve').disabled, false);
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
  selectNode(instance, 'three');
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
  selectNode(reopened, 'two');
  assert.equal(field(reopened, 'fields', 'sizeDelta.0').value, '60');
  selectNode(reopened, 'three');
  assert.equal(reopened.node('parent').value, 'two');
  reopened.node('approve').dispatch('click');
  const submit = reopened.current();
  assert.equal(submit.params.name, 'submit_stage5_review');
  assert.equal(submit.params.arguments.decision, 'REJECTED');
  assert.deepEqual(JSON.parse(JSON.stringify(submit.params.arguments.changes)), [firstEdit.change, secondEdit.change]);
});

test('拆解弹窗关闭后确认审阅自动保存，失败能重试，字段重排不会卡住提交', async () => {
  const instance = await panel();
  const snapshot = decomposition();
  await open(instance, snapshot);
  await loadDesign(instance);
  marker(instance, '01').dispatch('click');
  instance.node('description').value = '缩小按钮';
  instance.node('description').dispatch('input');
  instance.node('close-entry').dispatch('click');
  const approve = instance.node('approve');
  assert.equal(approve.textContent, '确认审阅');
  assert.equal(approve.disabled, false);
  approve.dispatch('click');
  const first = instance.current();
  assert.equal(first.params.name, 'save_workshop_review_tab');
  assert.equal(approve.disabled, true);
  approve.dispatch('click');
  assert.equal(instance.current(), first);
  await instance.deliver({ id: first.id, error: { message: '无法保存该条修改' } });
  assert.match(instance.node('notice').textContent, /无法保存该条修改/);
  assert.equal(approve.disabled, false);
  assert.equal(instance.current(), first);
  approve.dispatch('click');
  const retry = instance.current();
  assert.equal(retry.params.arguments.change.description, '缩小按钮');
  const change = { description: '缩小按钮', action: 'edit', id: 'one' };
  await instance.deliver({ id: retry.id, result: { structuredContent: { token: snapshot.tabReview.token,
    edits: [{ id: 'one', label: '按钮', operation: 'edit', description: '缩小按钮', change }] } } });
  const submission = instance.current();
  assert.equal(submission.params.name, 'submit_stage5_review');
  assert.equal(submission.params.arguments.decision, 'REJECTED');
  assert.deepEqual(JSON.parse(JSON.stringify(submission.params.arguments.changes)), [change]);
});

test('布局整卡确认同步多个节点和切换前的文字意见，不要求逐个点击保存', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.tabReview = { token: snapshot.token, edits: [] };
  await open(instance, snapshot);
  selectNode(instance, 'one');
  const actions = instance.node('tab-actions');
  actions.children[0].children[0].dispatch('click');
  const note = actions.children[1].children[0];
  note.value = '保留内容边距';
  note.dispatch('input');
  for (const id of ['one', 'two']) {
    selectNode(instance, id);
    const width = field(instance, 'fields', 'sizeDelta.0');
    width.value = '60';
    width.dispatch('change');
  }
  assert.equal(instance.node('approve').disabled, false);
  instance.node('approve').dispatch('click');
  const edits = [];
  for (const id of ['layout:one', 'layout:two', 'layout-note:one']) {
    const save = instance.current();
    assert.equal(save.params.name, 'save_workshop_review_tab');
    assert.equal(save.params.arguments.id, id);
    edits.push({ ...save.params.arguments, label: id });
    await instance.deliver({ id: save.id, result: { structuredContent: { token: snapshot.token, edits: [...edits] } } });
  }
  const submission = instance.current();
  assert.equal(submission.params.name, 'submit_stage5_review');
  assert.equal(submission.params.arguments.decision, 'REJECTED');
  assert.match(submission.params.arguments.feedback, /保留内容边距/);
  assert.deepEqual(Array.from(submission.params.arguments.changes, ({ id }) => id), ['one', 'two']);
});

test('布局节点恢复原值时先清除旧草稿，再按未修改版本确认', async () => {
  const instance = await panel();
  const snapshot = layout();
  const { title, ...values } = snapshot.v3.nodes[0];
  snapshot.tabReview = { token: snapshot.token, edits: [{ id: 'layout:one', label: title, operation: 'edit',
    description: title, change: { ...values, action: 'layout', sizeDelta: [60, 20] } }] };
  await open(instance, snapshot);
  assert.equal(instance.node('save-layout').disabled, true);
  const width = field(instance, 'fields', 'sizeDelta.0');
  width.value = '40';
  width.dispatch('change');
  instance.node('approve').dispatch('click');
  const clear = instance.current();
  assert.equal(clear.params.arguments.operation, 'clear');
  assert.equal(clear.params.arguments.id, 'layout:one');
  await instance.deliver({ id: clear.id, result: { structuredContent: { token: snapshot.token, edits: [] } } });
  assert.equal(instance.current().params.name, 'submit_stage5_review');
  assert.equal(instance.current().params.arguments.decision, 'APPROVED');
  assert.equal(instance.current().params.arguments.changes, undefined);
  assert.equal(instance.current().params.arguments.feedback, undefined);
});

test('父级选择可移到根，恢复原父级后仍可确认', async () => {
  const instance = await panel();
  await open(instance, layout());
  selectNode(instance, 'three');
  instance.node('parent').value = '';
  instance.node('parent').dispatch('change');
  assert.equal(instance.node('parent').value, '');
  assert.equal(instance.node('approve').textContent, '确认审阅');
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
  const map = instance.node('material-map');
  assert.equal(map.hidden, false);
  assert.equal(map.children[0].children[1].children[0].children[0].children[0].textContent, '按钮');
  instance.node('image-retry').dispatch('click');
  assert.equal(instance.current().params.name, 'read_stage5_review_image');
  await loadDesign(instance);
  assert.equal(map.hidden, true);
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
      artifacts: [{ path: 'docs/assets.md', sha256: 'd'.repeat(64), html: '<p>资源说明正文</p>' }] },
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
  assert.equal(instance.node('artifacts').hidden, true);
  assert.equal(instance.node('artifacts').children.length, 0);
  await instance.deliver({ id: second.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'BAUG' }] } });
  assert.equal(instance.node('image').src, 'data:image/png;base64,BAUG');
  await instance.deliver({ id: first.id, result: { content: [{ type: 'image', mimeType: 'image/jpeg', data: 'AQID' }] } });
  assert.equal(instance.node('image').src, 'data:image/png;base64,BAUG');
  instance.node('item-nav').children[2].dispatch('click');
  assert.equal(instance.node('image-frame').hidden, true);
  assert.equal(instance.node('item-description').textContent, '查看说明文档');
  const graph = instance.node('material-map');
  assert.equal(graph.hidden, false);
  assert.equal(graph.children[0].children[0].children[1].textContent, '资源说明');
  assert.equal(instance.node('artifacts').children[0].innerHTML, '<p>资源说明正文</p>');
  assert.equal(instance.node('artifacts').children[0].textContent ?? '', '');
  assert.equal(field(instance, 'fields', 'sizeDelta.0').value, '55');
  instance.node('item-nav').children[0].dispatch('click');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(instance.current().id, second.id);
  assert.equal(instance.node('image').src, 'data:image/jpeg;base64,AQID');
  assert.equal(graph.hidden, true);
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

test('拆解和布局标明修订图，沿用同一个编号底图入口', async () => {
  const instance = await panel();
  const source = decomposition();
  source.v3.revised = true;
  source.items[0].title = '自由揉捏';
  await open(instance, source);
  await loadDesign(instance);
  assert.equal(instance.node('item-title').textContent, '自由揉捏 · 修订图');
  // 每张卡只接收首次快照，布局审阅由独立的宿主实例打开。
  const layoutPanel = await panel();
  const next = layout();
  next.v3.design = { itemId: source.items[0].id, ...source.v3 };
  await open(layoutPanel, next);
  assert.equal(layoutPanel.node('layout-design-title').textContent, '已确认的拆解修订图');
  assert.equal(layoutPanel.current().params.arguments.source, 'approved-design');
  await loadDesign(layoutPanel);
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
  assert.equal(instance.node('node-editor').hidden, true);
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

test('全屏弹窗蒙版及宿主锁定变换，独立面板仍可编辑', async () => {
  const breakdown = await panel();
  const source = decomposition();
  Object.assign(source.v3.elements[0], { dialogBackdrop: 'modal', bounds: { x: 0, y: 0, ...source.v3.canvas } });
  await open(breakdown, source);
  await loadDesign(breakdown);
  marker(breakdown, '01').dispatch('click');
  assert.equal(field(breakdown, 'bounds-fields', 'bounds.width').disabled, true);
  assert.equal(breakdown.node('description').disabled, false);
  const instance = await panel();
  const snapshot = layout();
  const [layer, shade, panelNode] = snapshot.v3.nodes;
  panelNode.parentId = layer.id;
  shade.dialogBackdrop = 'modal';
  for (const item of [layer, shade]) Object.assign(item, {
    anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [0, 0], anchoredPosition: [0, 0],
  });
  await open(instance, snapshot);
  for (const item of [layer, shade]) {
    selectNode(instance, item.id);
    assert.equal(instance.node('parent').disabled, true);
    assert.equal(instance.node('preset').disabled, true);
    assert.match(instance.node('size-help').textContent, /弹窗蒙版/);
    assert.equal(field(instance, 'fields', 'anchorMin.0').disabled, true);
  }
  selectNode(instance, panelNode.id);
  assert.equal(instance.node('preset').disabled, false);
  assert.equal(instance.node('parent').disabled, false);
});

test('背景预设固定居中，缩放双轴联动，切换到普通节点恢复拉伸选项', async () => {
  const instance = await panel();
  const snapshot = layout();
  snapshot.v3.engine = 'phaser';
  for (const node of snapshot.v3.nodes) Object.assign(node, {
    anchoredPositionZ: 0, localEulerAngles: [0, 0, 0], localScale: [1, 1, 1],
  });
  const background = snapshot.v3.nodes.pop();
  snapshot.v3.nodes.unshift({ ...background, parentId: null, role: 'background' });
  await open(instance, snapshot);
  const preset = instance.node('preset');
  assert.equal(preset.value, 'center');
  assert.equal(preset.disabled, true);
  assert.match(instance.node('size-help').textContent, /居中.*等比覆盖/);
  for (const key of ['anchorMin.0', 'anchorMax.1', 'pivot.0', 'anchoredPosition.1']) {
    assert.equal(field(instance, 'fields', key).disabled, true);
  }
  preset.value = 'stretch-horizontal';
  preset.dispatch('change');
  assert.equal(preset.value, 'center');
  const scale = field(instance, 'fields', 'localScale.1');
  scale.value = '1.25';
  scale.dispatch('change');
  assert.equal(field(instance, 'fields', 'localScale.0').value, '1.25');
  selectNode(instance, 'one');
  assert.equal(preset.disabled, false);
  preset.value = 'stretch';
  preset.dispatch('change');
  assert.equal(field(instance, 'fields', 'insetMin.0').disabled, false);
  selectNode(instance, 'three');
  assert.equal(preset.value, 'center');
  assert.equal(field(instance, 'fields', 'localScale.1').value, '1.25');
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
  // 窄栏和宽栏都使用精简轴名，读屏仍能区分旋转和缩放。
  const rotation = field(instance, 'fields', 'localEulerAngles.2');
  assert.equal(rotation.parentNode.textContent, 'Z');
  assert.equal(rotation.getAttribute('aria-label'), 'Rotation Z');
  assert.equal(field(instance, 'fields', 'localScale.2').getAttribute('aria-label'), 'Scale Z');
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
  instance.node('approve').dispatch('click');
  const [change] = instance.current().params.arguments.changes;
  assert.equal(change.anchoredPositionZ, 12);
  assert.deepEqual(Array.from(change.localEulerAngles), [0,0,35]);
  assert.deepEqual(Array.from(change.localScale), [1,-1.25,1]);
  assert.deepEqual(Array.from(change.anchoredPosition), [-10,0]);
  assert.deepEqual(Array.from(change.sizeDelta), [-140,20]);
});

test('缺少底图时节点结构展示画布与草稿父级，改父级不会残留旧关系', async () => {
  const instance = await panel();
  await open(instance, layout());
  const graph = instance.node('node-map');
  assert.equal(graph.hidden, false);
  /** 图中实际的节点说明。 */
  const descriptions = () => graph.children[0].children[1].children.map((node) => node.children[0].children[1].textContent);
  assert.deepEqual(descriptions(), ['200 × 100', '父级 · 根画布', '父级 · 容器', '父级 · 按钮']);
  selectNode(instance, 'two');
  instance.node('parent').value = '';
  instance.node('parent').dispatch('change');
  assert.equal(descriptions()[2], '父级 · 根画布');
});
