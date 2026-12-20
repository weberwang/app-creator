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

test('V2.1 主稿和差异稿预载完成便可整卡确认，无需逐张切换、单选或审批', async () => {
  const ui = await panel(undefined, false, async () => {});
  const state = design(3);
  await open(ui, state);
  const reads = calls(ui, 'read_stage5_review_image');
  assert.deepEqual(reads.map(({ params }) => ({ ...params.arguments })),
    state.items.map(({ id }) => ({ token: state.token, itemId: id })));
  await reply(ui, 'master');
  await reply(ui, 'variant-2', 'Yg==');
  assert.match(ui.getNode('status').textContent, /2\/3/);
  blocked(ui);
  await reply(ui, 'variant-1', 'Yw==');
  assert.equal(ui.getNode('image').src, 'data:image/png;base64,YQ==');
  assert.match(ui.getNode('status').textContent, /共 3 张.*一次确认/);
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('approve').dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, { token: state.token, decision: 'APPROVED' });
});

test('V2.1 百张图稿最多同时读取或解码三张，切页与连续重试均不重复排队', async () => {
  let finish;
  const ui = await panel(undefined, false, (source) => {
    if (source.endsWith('Yg==')) return new Promise((resolve) => { finish = resolve; });
  });
  const state = design(100);
  await open(ui, state);
  const ids = () => calls(ui, 'read_stage5_review_image').map(({ params }) => params.arguments.itemId);
  assert.deepEqual(ids(), ['master', 'variant-1', 'variant-2']);
  ui.getNode('item-nav').children[99].dispatch('click');
  await reply(ui, 'master', 'Yg==');
  assert.equal(ids().length, 3);
  await reply(ui, 'variant-1', 'YQ==', 'image/svg+xml');
  assert.equal(ids()[3], 'variant-99');
  ui.getNode('image-retry').dispatch('click');
  ui.getNode('image-retry').dispatch('click');
  assert.equal(ids().length, 4);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ids()[4], 'variant-1');
  // 前两次含一次格式失败，共 101 个读取请求。每完成一张，最多放行下一张。
  for (let index = 2; index < 101; index++) {
    assert.equal(ids().length, Math.min(index + 3, 101));
    assert.equal(ui.getNode('approve').disabled, true);
    await reply(ui, ids()[index]);
  }
  assert.equal(ids().length, 101);
  assert.equal(new Set(ids()).size, 100);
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
    assert.equal(calls(ui, 'read_stage5_review_image').length, reset ? 3 : 4);
    blocked(ui);
    if (!reset) {
      await reply(ui, 'master', 'Yg==');
      assert.equal(ui.getNode('approve').disabled, false);
      assert.equal(ui.getNode('image').src, 'data:image/png;base64,Yg==');
    }
  }
});

test('V2.1 后台解码或格式失败时当前页可一次重试，重连只用同版新凭据，不覆盖当前图', async () => {
  const ui = await panel(undefined, false, async (source) => {
    if (source.endsWith('QQ==')) throw new Error('模拟解码失败');
  });
  await open(ui, design(3));
  ui.getNode('item-nav').children[1].dispatch('click');
  assert.match(ui.getNode('visual-checks').textContent, /对照主稿.*状态变化/);
  await reply(ui, 'variant-1', 'Yg==');
  await reply(ui, 'master', 'QQ==');
  await reply(ui, 'variant-2', 'YQ==', 'image/svg+xml');
  assert.match(ui.getNode('status').textContent, /2 张设计稿加载失败/);
  assert.equal(ui.getNode('image').src, 'data:image/png;base64,Yg==');
  blocked(ui);
  const retry = ui.getNode('image-retry');
  assert.equal(retry.hidden, false);
  for (const reviewVersion of ['round-1', 'other']) {
    await ui.deliver({ method: 'ui/notifications/workshop-reconnected',
      params: { reviewVersion, token: reviewVersion, editorSession: 'new' } });
  }
  retry.dispatch('click');
  const reads = calls(ui, 'read_stage5_review_image');
  assert.equal(reads.length, 5);
  assert.deepEqual(reads.slice(-2).map(({ params }) => ({ ...params.arguments })),
    [{ token: 'round-1', itemId: 'master' }, { token: 'round-1', itemId: 'variant-2' }]);
  blocked(ui);
  await reply(ui, 'master');
  await reply(ui, 'variant-2');
  assert.equal(retry.hidden, true);
  assert.equal(ui.getNode('approve').disabled, false);
  ui.getNode('item-nav').children[0].dispatch('click');
  assert.equal(ui.getNode('image').src, 'data:image/png;base64,YQ==');
  assert.equal(calls(ui, 'read_stage5_review_image').length, 5);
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
