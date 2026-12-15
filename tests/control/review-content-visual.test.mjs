import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { workshopResourceUri } from '../../skills/app-workflow-control/scripts/runtime/workshop-ui.mjs';

/** 模拟正文节点的替换与移动，检查图和原文在渲染后是否仍分别可读。 */
function element(tagName) {
  const handlers = new Map();
  return {
    tagName, childNodes: [], hidden: false, disabled: false, value: '', dataset: {},
    classList: { add() {}, toggle() {}, remove() {}, contains() { return false; } },
    get children() { return this.childNodes.filter((child) => child.tagName); },
    get firstElementChild() { return this.children[0]; },
    get firstChild() { return this.childNodes[0]; },
    get textContent() { return this.childNodes.map((child) => child.textContent).join(''); },
    set textContent(text) { this.childNodes = text ? [{ textContent: String(text) }] : []; },
    // 附件夹具只包含简单段落，验证图解从正文取值而非直接读取 HTML 字符串。
    set innerHTML(html) { this.textContent = html.replace(/<[^>]+>/gu, ''); },
    append(...items) { this.childNodes.push(...items); },
    replaceChildren(...items) { this.childNodes = items; },
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
    focus() {},
    addEventListener(name, handler) { handlers.set(name, handler); },
    dispatch(name) { handlers.get(name)?.({ preventDefault() {} }); },
  };
}

/** 运行正式组装资源，不替换图引擎，也不连接工坊或发起媒体请求。 */
async function open(view, snapshot) {
  const nodes = new Map();
  const messages = [];
  const listeners = new Map();
  const parent = { postMessage(message) { messages.push(message); } };
  /** 保证脚本引用和断言指向同一个 DOM 对象。 */
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, Object.assign(element('div'), { id }));
    return nodes.get(id);
  }
  const context = createContext({
    document: { getElementById: get, createElement: element },
    window: { parent, setTimeout() {}, clearTimeout() {}, addEventListener(key, callback) { listeners.set(key, callback); } },
  });
  const { contents: [{ text }] } = await readAppWorkshopResource(workshopResourceUri(view));
  for (const [, script] of text.matchAll(/<script>([\s\S]*?)<\/script>/gu)) runInContext(script, context);
  /** 模拟发送卡片快照或当前媒体读取的回执。 */
  async function send(data) {
    listeners.get('message')({ source: parent, data: { jsonrpc: '2.0', ...data } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await send({ id: messages.at(-1).id, result: {} });
  await send({ method: 'ui/notifications/tool-result', params: {
    structuredContent: { decision: 'PENDING', token: 'a'.repeat(32), ...snapshot },
  } });
  return { get, send, messages };
}

// 夹具的路径只用来验证稿件身份，图中不可出现文件路径。
const ref = { path: 'docs/plan.md', sha256: 'b'.repeat(64) };

test('立项卡由实际文稿画出流程，长文可展开且无额外提交', async () => {
  const conceptText = '揽件 → 分拣 → 送达\n' + '送达后核对收件信息。'.repeat(20);
  const { get, messages } = await open('stage1-concept-review.html', { title: '快递站', conceptText, conceptRef: ref });
  assert.match(get('plan-visual').textContent, /流程图.*揽件.*分拣.*送达/u);
  assert.equal(get('concept').firstElementChild.tagName, 'details');
  assert.equal(get('concept').firstElementChild.children[1].textContent, conceptText);
  assert.ok(!messages.some((message) => message.method === 'tools/call'));
});

test('产品章节切换时图解同步更新并保留各自的反馈草稿', async () => {
  const { get } = await open('stage2-review.html', {
    title: '功能设计', reviewKind: 'prd-user-journey', reviewText: '用户体验', reviewRef: ref,
    items: [{ id: 'a', title: '到店', description: '出示订单 → 取货' },
      { id: 'b', title: '退款', children: [{ id: 'c', title: '退回原账户', description: '按原渠道退款' }] }],
  });
  assert.match(get('plan-visual').textContent, /出示订单.*取货/u);
  get('feedback').value = '增加扫码';
  get('feedback').dispatch('input');
  get('section-navigation').children[0].children[1].dispatch('click');
  assert.match(get('plan-visual').textContent, /退款.*退回原账户/u);
  assert.doesNotMatch(get('plan-visual').textContent, /取货/u);
  assert.equal(get('feedback').value, '');
  get('section-navigation').children[0].children[0].dispatch('click');
  assert.equal(get('feedback').value, '增加扫码');
});

test('技术方案保留正式图件和缩放，独立实体图从实际字段生成', async () => {
  const { get } = await open('stage3-review-entities.html', {
    title: '技术方案', reviewKind: 'technical-plan', reviewText: '数据层', reviewRef: ref,
    reviewDiagram: { title: '架构图', sourceRef: ref, previewRef: ref, previewData: 'AQID' },
    globalEntities: [{ id: 'order', title: '订单', children: [{ id: 'count', title: '数量', fieldType: 'int' }] }],
  });
  assert.equal(get('plan-visual').hidden, true);
  assert.equal(get('diagram-image').src, 'data:image/png;base64,AQID');
  get('diagram-size').dispatch('click');
  assert.equal(get('diagram-size').textContent, '适应卡片');
  assert.match(get('entity-visual').textContent, /订单.*数量.*int/u);
  get('diagram-image').dispatch('error');
  assert.equal(get('diagram-error').hidden, false);
  assert.equal(get('diagram-size').textContent, '重新加载原图');
  assert.match(get('plan-visual').textContent, /数据层/u);
  get('diagram-size').dispatch('click');
  assert.equal(get('diagram-error').hidden, true);
  assert.equal(get('plan-visual').hidden, true);
  assert.equal(get('diagram-image').src, 'data:image/png;base64,AQID');
});

test('工程审阅从附件提取流程，切到原图后隐藏图解，加载失败仍可重试', async () => {
  const { get, send, messages } = await open('stage5-review.html', {
    title: '工程验证', mode: 'all', items: [
      { id: 'steps', title: '路径', artifacts: [{ ...ref, html: '<p>首页 → 详情 → 支付</p>' }] },
      { id: 'image', title: '详情图', description: '核对收款方', hasImage: true },
      { id: 'other', title: '检查项', children: [{ id: 's', title: '受理范围' }] },
    ],
  });
  assert.match(get('item-visual').textContent, /流程图.*首页.*详情.*支付/u);
  assert.doesNotMatch(get('item-visual').textContent, /docs|查看附件|<p>/u);
  assert.equal(get('artifacts').children[0].firstElementChild.tagName, 'details');
  get('item-nav').children[1].dispatch('click');
  assert.equal(get('item-visual').hidden, true);
  await send({ id: messages.at(-1).id, error: { message: '无法读取图片' } });
  assert.match(get('item-visual').textContent, /核对收款方/u);
  assert.equal(get('image-retry').hidden, false);
  get('image-retry').dispatch('click');
  const request = messages.at(-1);
  get('item-nav').children[2].dispatch('click');
  await send({ id: request.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] } });
  assert.equal(get('item-visual').hidden, false);
  assert.match(get('item-visual').textContent, /受理范围/u);
});

test('同名短卡采用实际阶段和当前项生成结构图', async () => {
  const { get } = await open('stage5-review.html', {
    title: '查看首关', stage: 'V4', mode: 'all', items: [{ id: 'first', title: '查看首关', description: '查看首关' }],
  });
  assert.equal(get('item-visual').hidden, false);
  assert.match(get('item-visual').textContent, /V4.*查看首关/u);
});

test('实体卡跟随当前实体重绘，空清单仍展示已走查的实际数据流', async () => {
  const { get } = await open('entity-file.html', {
    planSha256: ref.sha256, entities: [
      { key: 'order', name: '订单', fields: [{ id: 'number', name: '单号', type: 'string' }] },
      { key: 'store', name: '门店', fields: [{ id: 'region', name: '城市' }] },
    ],
  });
  assert.match(get('entity-visual').textContent, /订单.*单号/u);
  get('entity-tabs').children[1].dispatch('click');
  assert.match(get('entity-visual').textContent, /门店.*城市/u);
  assert.doesNotMatch(get('entity-visual').textContent, /订单/u);
  const empty = await open('entity-file.html', {
    planSha256: ref.sha256, entities: [], checkedFlows: [{ id: 'open', description: '打开本地文件' }],
  });
  assert.equal(empty.get('entity-visual').hidden, true);
  assert.match(empty.get('flow-visual').textContent, /打开本地文件/u);
});

test('实体删除图只展示当前有效影响，长说明可展开，取消功能的勾选始终独立', async () => {
  const deletionPlan = { version: 'a', impacts: [
    { id: 'list', function: '订单列表', design: '重新核对布局。'.repeat(30), acceptance: '保留排序', takeover: '交给门店' },
  ] };
  const entity = {
    key: 'order', name: '订单', fields: [], pendingEntityChange: { id: 'remove', operation: 'delete', deletionPlan },
  };
  const { get } = await open('entity-file.html', {
    planSha256: ref.sha256, entities: [entity, { ...entity, name: '门店', key: 'store',
      pendingEntityChange: { ...entity.pendingEntityChange, deletionPlan: { ...deletionPlan, stale: true } } }],
  });
  assert.match(get('entity-impact-visual').textContent, /删除影响.*订单列表.*交给门店/u);
  const item = get('entity-deletion-plan').children[1].children[0];
  assert.equal(item.children[1].firstElementChild.tagName, 'details');
  assert.equal(item.children[4].firstElementChild.checked, false);
  get('entity-tabs').children[1].dispatch('click');
  assert.equal(get('entity-impact-visual').hidden, true);
  assert.equal(get('entity-impact-visual').textContent, '');
});

test('单项与卡片同名时保留一处标题，纯步骤正文可展开，简短提醒不被折叠', async () => {
  const description = '确认派送 → 到达村庄 → 领取邮戳';
  const { get } = await open('stage5-review.html', {
    title: '首关验收', stage: 'V4', mode: 'all', items: [{ id: 'demo', title: '首关验收', description }],
  });
  assert.equal(get('item-title').hidden, true);
  assert.match(get('item-visual').textContent, /流程图.*确认派送.*到达村庄.*领取邮戳/u);
  assert.doesNotMatch(get('item-visual').textContent, /首关验收/u);
  assert.equal(get('item-description').firstElementChild.tagName, 'details');
  assert.match(get('item-description').textContent, /确认派送 → 到达村庄 → 领取邮戳/u);
  const { get: plan } = await open('stage1-concept-review.html', {
    title: '配送方案', conceptText: '出发 → 到达\n请核对里程。', conceptRef: ref,
  });
  assert.doesNotMatch(plan('plan-visual').textContent, /配送方案/u);
  assert.equal(plan('concept').textContent, '出发 → 到达\n请核对里程。');
});
