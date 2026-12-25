import assert from 'node:assert/strict';
import test from 'node:test';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 模拟整份设计稿，不向卡片提供可直接访问的图片路径。 */
function design(count, overrides = {}) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: index ? `variant-${index}` : 'master', title: index ? `状态 ${index}` : '完整效果图', hasImage: true,
  }));
  return sample({ reviewId: 'visual-target', mode: 'all', reviewVersion: 'round-1', items, ...overrides });
}

/** 只查看工具调用，排除初始化握手和续作消息。 */
function calls(ui, name) {
  return ui.requests.filter((request) => request.params?.name === name);
}

/** 宿主回复的模拟字节只用于识别当前页，浏览器解码信号由各用例控制。 */
async function reply(ui, itemId, data = 'YQ==', mimeType = 'image/png') {
  const read = calls(ui, 'read_stage5_review_image').findLast((entry) => entry.params.arguments.itemId === itemId);
  await ui.deliver({ id: read.id, result: { content: [{ type: 'image', data, mimeType }] } });
}

/** 最小 DOM 允许直接触发禁用的按钮，须在提交函数内再次拦截。 */
function blocked(ui) {
  assert.equal(ui.getNode('approve').disabled, true);
  ui.getNode('approve').dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 0);
}

test('对象图集按对象编号载入，所有图片就绪才可确认，不要求重画界面主稿', async () => {
  const ui = await panel(undefined, 'inline', async () => {});
  const state = design(0, { reviewId: 'content-design', items: ['tree', 'sea'].map(id =>
    ({ id, title: id, hasImage: true, description: '新增主题外观' })) });
  await open(ui, state);
  blocked(ui);
  await reply(ui, 'tree');
  blocked(ui);
  assert.equal(calls(ui, 'read_stage5_review_image').length, 1);
  ui.getNode('image-next').dispatch('click');
  await reply(ui, 'sea');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.getNode('approve').disabled, false);
  assert.match(ui.getNode('status').textContent, /2 张内容设计稿/);
  assert.match(ui.getNode('visual-checks').textContent, /辨识度/);
});

test('V2.1 单张主稿解码完成才可人工确认，重复点击仅写入一次，保存后交接', async () => {
  let finish;
  const ui = await panel(undefined, 'inline', () => new Promise((resolve) => { finish = resolve; }));
  const state = design(1);
  await open(ui, state);
  const approve = ui.getNode('approve');
  assert.equal(approve.textContent, '确认设计稿');
  assert.match(ui.getNode('visual-checks').textContent, /画风.*布局.*操作区域/);
  assert.equal(ui.getNode('selection-label').hidden, true);
  blocked(ui);
  await reply(ui, 'master');
  blocked(ui);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(approve.disabled, false);
  assert.match(ui.getNode('status').textContent, /主稿.*拆解/);
  assert.equal(calls(ui, 'submit_stage5_review').length, 0);
  approve.dispatch('click');
  approve.dispatch('click');
  assert.equal(calls(ui, 'submit_stage5_review').length, 1);
  const submit = ui.current();
  assert.deepEqual({ ...submit.params.arguments }, { token: state.token, decision: 'APPROVED' });
  await ui.deliver({ id: submit.id, result: { structuredContent: {
    ...state, decision: 'APPROVED', decisionRef: { path: 'decision.json' },
  } } });
  assert.equal(ui.current().method, 'ui/message');
});

test('V2.1 首次只取主稿，未读跳转会绕回跳过的差异稿，全部展示后整批确认', async () => {
  const ui = await panel(undefined, false, async () => {});
  const state = design(3);
  await open(ui, state);
  const next = ui.getNode('image-next');
  assert.equal(next.hidden, false);
  assert.equal(next.disabled, true);
  assert.deepEqual(calls(ui, 'read_stage5_review_image').map(({ params }) => ({ ...params.arguments })),
    [{ token: state.token, itemId: 'master' }]);
  await reply(ui, 'master');
  assert.equal(next.disabled, false);
  ui.getNode('item-nav').children[2].dispatch('click');
  await reply(ui, 'variant-2', 'Yg==');
  assert.match(ui.getNode('status').textContent, /2\/3/);
  blocked(ui);
  next.dispatch('click');
  assert.equal(ui.current().params.arguments.itemId, 'variant-1');
  await reply(ui, 'variant-1', 'Yw==');
  assert.equal(ui.getNode('image').src, 'data:image/png;base64,Yw==');
  assert.equal(next.hidden, true);
  assert.match(ui.getNode('status').textContent, /共 3 张.*一次确认/);
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('approve').dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, { token: state.token, decision: 'APPROVED' });
});

test('V2.1 百张图稿不自动排队，逐张查看后可确认，早期缓存淘汰不清空已读进度', async () => {
  const ui = await panel(undefined, false, async () => {});
  const state = design(100);
  await open(ui, state);
  for (const [index, item] of state.items.entries()) {
    assert.equal(calls(ui, 'read_stage5_review_image').length, index + 1);
    assert.equal(ui.current().params.arguments.itemId, item.id);
    assert.equal(ui.getNode('approve').disabled, true);
    await reply(ui, item.id);
    if (index !== 99) ui.getNode('image-next').dispatch('click');
  }
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('item-nav').children[98].dispatch('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls(ui, 'read_stage5_review_image').length, 100);
  ui.getNode('item-nav').children[0].dispatch('click');
  assert.equal(calls(ui, 'read_stage5_review_image').length, 101);
  blocked(ui);
  await reply(ui, 'master');
  assert.equal(ui.getNode('approve').disabled, false);
});

test('V2.1 连续切页并发不超过三张，合并往返中的请求，跳过已隐藏的排队项', async () => {
  const ui = await panel(undefined, false, async () => {});
  await open(ui, design(6));
  for (const index of [1, 0, 1, 2, 3, 4, 5]) ui.getNode('item-nav').children[index].dispatch('click');
  /** 只记录实际派发给宿主的条目。 */
  const ids = () => calls(ui, 'read_stage5_review_image').map(({ params }) => params.arguments.itemId);
  assert.deepEqual(ids(), ['master', 'variant-1', 'variant-2']);
  await reply(ui, 'master');
  assert.deepEqual(ids(), ['master', 'variant-1', 'variant-2', 'variant-5']);
  await reply(ui, 'variant-5', 'Yg==');
  await reply(ui, 'variant-1');
  await reply(ui, 'variant-2');
  assert.match(ui.getNode('status').textContent, /1\/6/);
  assert.equal(ui.getNode('image').src, 'data:image/png;base64,Yg==');
  blocked(ui);
  ui.getNode('image-next').dispatch('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ids().length, 4);
  assert.match(ui.getNode('status').textContent, /2\/6/);
});

test('V2.1 内容摘要相同只读一次，但每个条目都必须在当前画面解码', async () => {
  const state = design(2);
  for (const item of state.items) item.imageSha256 = 'a'.repeat(64);
  let finish;
  const ui = await panel(undefined, false, () => new Promise(resolve => { finish = resolve; }));
  await open(ui, state);
  await reply(ui, 'master');
  const late = finish;
  ui.getNode('item-nav').children[1].dispatch('click');
  late();
  finish();
  await new Promise(resolve => setImmediate(resolve));
  blocked(ui);
  assert.match(ui.getNode('status').textContent, /1\/2/);
  ui.getNode('image-next').dispatch('click');
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls(ui, 'read_stage5_review_image').length, 1);
  assert.equal(ui.getNode('approve').disabled, false);
});

test('V2.1 换版或重置卸载后，旧图稿返回时不再派发后续读取', async () => {
  for (const reset of [false, true]) {
    const ui = await panel(undefined, false, async () => {});
    await open(ui, design(8));
    const old = calls(ui, 'read_stage5_review_image');
    if (reset) ui.dispatchWindow('pagehide', { persisted: false });
    else ui.dispatchWindow('workshop-editor-updated', { detail: design(1, { reviewVersion: 'round-2' }) });
    for (const { id } of old) {
      await ui.deliver({ id, result: { content: [{ type: 'image', data: 'YQ==', mimeType: 'image/png' }] } });
    }
    assert.equal(calls(ui, 'read_stage5_review_image').length, reset ? 1 : 2);
    blocked(ui);
    if (!reset) {
      await reply(ui, 'master', 'Yg==');
      assert.equal(ui.getNode('approve').disabled, false);
      assert.equal(ui.getNode('image').src, 'data:image/png;base64,Yg==');
    }
  }
});

test('V2.1 格式和解码失败仅重试当前图，重连使用同版新凭据，返回复用已显示图片', async () => {
  const ui = await panel(undefined, false, async source => {
    if (source.endsWith('QQ==')) throw new Error('模拟解码失败');
  });
  await open(ui, design(2));
  await reply(ui, 'master', 'QQ==');
  assert.match(ui.getNode('status').textContent, /1 张设计稿加载失败/);
  blocked(ui);
  const retry = ui.getNode('image-retry');
  assert.equal(retry.hidden, false);
  for (const reviewVersion of ['round-1', 'other']) {
    await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
      params: { reviewVersion, token: reviewVersion, editorSession: 'new' } });
  }
  retry.dispatch('click');
  retry.dispatch('click');
  assert.equal(calls(ui, 'read_stage5_review_image').length, 2);
  assert.deepEqual({ ...ui.current().params.arguments }, { token: 'round-1', itemId: 'master' });
  await reply(ui, 'master');
  ui.getNode('image-next').dispatch('click');
  assert.match(ui.getNode('visual-checks').textContent, /对照主稿.*状态变化/);
  await reply(ui, 'variant-1', 'YQ==', 'image/svg+xml');
  blocked(ui);
  retry.dispatch('click');
  await reply(ui, 'variant-1', 'Yg==');
  assert.equal(retry.hidden, true);
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('item-nav').children[0].dispatch('click');
  assert.equal(ui.getNode('image').src, 'data:image/png;base64,YQ==');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls(ui, 'read_stage5_review_image').length, 4);
  ui.getNode('approve').dispatch('click');
  assert.equal(ui.current().params.arguments.token, 'round-1');
});

test('V2.1 图像呈现失败可提交意见，清空意见后仍须等待有效图稿', async () => {
  const ui = await panel(undefined, false, async () => {});
  await open(ui, design(1));
  await reply(ui, 'master');
  ui.getNode('image').dispatch('error');
  assert.equal(ui.getNode('image-frame').hidden, true);
  assert.equal(ui.getNode('image-retry').hidden, false);
  blocked(ui);
  const feedback = ui.getNode('feedback');
  for (const text of ['重新出图', '   ', '请调整主稿底栏']) {
    feedback.value = text;
    feedback.dispatch('input');
    if (!text.trim()) blocked(ui);
  }
  const approve = ui.getNode('approve');
  assert.equal(approve.disabled, false);
  assert.equal(approve.textContent, '提交修改意见');
  approve.dispatch('click');
  assert.equal(ui.current().params.arguments.decision, 'REJECTED');
  assert.equal(ui.current().params.arguments.feedback, '请调整主稿底栏');
});

test('V2.1 无图或缺少主稿不能按普通卡确认，历史回放不会重复审批', async () => {
  for (const item of [{ id: 'master', hasImage: false }, { id: 'variant-1', hasImage: true }]) {
    const ui = await panel();
    await open(ui, design(1, { items: [{ ...item, title: '缺少主稿' }] }));
    blocked(ui);
    assert.equal(calls(ui, 'read_stage5_review_image').length, 0);
  }
  const history = await panel(undefined, false, async () => {});
  await open(history, design(1, { decision: 'APPROVED', decisionRef: { path: 'decision.json' } }));
  await reply(history, 'master');
  assert.equal(history.getNode('feedback').disabled, true);
  assert.equal(history.getNode('approve').textContent, '发送给 Codex');
  history.getNode('approve').dispatch('click');
  assert.equal(calls(history, 'submit_stage5_review').length, 0);
  assert.equal(history.current().method, 'ui/message');
});
