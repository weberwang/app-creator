import assert from 'node:assert/strict';
import test from 'node:test';
import { panel, open, sample } from './stage5-review-harness.mjs';

/** 两张稿件共用创意，分别描述宿主中的等待动作和完整跳转画面。 */
function loadingReview() {
  return sample({ stage: '4', kind: 'loading-design', mode: 'all',
    items: [{ id: 'scene-wait', title: '等待层', hasImage: true }, { id: 'navigation-progress', title: '进度页', hasImage: true }],
    loadingIdeas: [
      { name: '出航', source: '送信航线', 'scene-wait': '罗盘轻摆', 'navigation-progress': '按进度航行' },
      { name: '折船', source: '折信操作', 'scene-wait': '信纸掀角', 'navigation-progress': '逐步折船' },
    ], recommendationReason: '航线可展示连续下载进度' });
}

/** 只提供工具回执，验证 DOM 交互和请求，不分析画面内容。 */
async function supplyImage(ui, data) {
  await ui.deliver({ id: ui.current().id, result: { content: [{ type: 'image', mimeType: 'image/png', data }] } });
}

test('加载审阅按当前视图展示本稿动作、项目来源、取舍与备选，适配预览仅用于跳转稿', async () => {
  const ui = await panel(undefined, true);
  await open(ui, loadingReview());
  const card = ui.getNode('loading-ideas');
  assert.equal(card.hidden, false);
  assert.equal(card.children[0].textContent, '本稿 · 出航');
  assert.equal(card.children[1].textContent, '罗盘轻摆');
  // 两类加载都按失败来源决定能否重试，卡片自身的图片重读仍独立处理。
  const retryScope = /纯本地加载不设重试.*仅远程数据或资源加载失败.*可安全重试.*按需提供重试/u;
  assert.match(ui.getNode('visual-checks').textContent, /透明.*紧凑.*实际宿主.*遮挡/u);
  assert.match(ui.getNode('visual-checks').textContent, retryScope);
  assert.equal(ui.getNode('image-design').hidden, true);
  const comparison = card.children[2].children;
  assert.equal(comparison[1].textContent, '送信航线');
  assert.equal(comparison[2].textContent, '航线可展示连续下载进度');
  assert.equal(comparison[4].textContent, '信纸掀角');
  ui.getNode('item-nav').children[1].dispatch('click');
  assert.equal(card.children[1].textContent, '按进度航行');
  assert.match(ui.getNode('visual-checks').textContent, /全局全屏.*完整画面.*独立背景.*等比铺满.*主体.*等比完整.*进度与提示.*安全区.*独立布局/u);
  assert.match(ui.getNode('visual-checks').textContent, retryScope);
  assert.equal(ui.getNode('image-design').hidden, false);
  assert.equal(card.children[2].children[4].textContent, '逐步折船');
  const other = await panel(undefined, true);
  await open(other, sample({ items: [loadingReview().items[1]] }));
  assert.equal(other.getNode('loading-ideas').hidden, true);
  assert.equal(other.getNode('image-design').hidden, true);
});

test('跳转平面稿可切换横竖屏、平板和模拟安全区，切换条目复位且不改变原图与提交', async () => {
  const ui = await panel(undefined, 'inline');
  const state = loadingReview();
  await open(ui, state);
  await supplyImage(ui, 'YQ==');
  const get = ui.getNode;
  get('item-nav').children[1].dispatch('click');
  await supplyImage(ui, 'Yg==');
  const count = ui.requests.length;
  const preview = get('image-design');
  const frame = get('image-frame');
  const [modes, hint] = preview.children;
  const [ratio, label] = modes.children;
  const safe = label.children[0];
  assert.match(hint.textContent, /平面稿.*等比居中裁切.*风险.*模拟.*分层重排.*设备验收/u);
  assert.equal(ratio.value, '');
  assert.equal(safe.disabled, true);
  get('image-size').dispatch('click');
  for (const target of [9 / 16, 9 / 20, 16 / 9, 20 / 9, 3 / 4, 4 / 3]) {
    ratio.value = ratio.children.find(option => option.value === String(target)).value;
    ratio.dispatch('change');
    assert.equal(frame.style.aspectRatio, String(target));
    assert.equal(frame.classList.contains('loading-viewport'), true);
    assert.equal(get('image-size').hidden, true);
    assert.equal(safe.disabled, false);
  }
  safe.checked = true;
  safe.dispatch('change');
  assert.equal(frame.classList.contains('loading-safe'), true);
  ratio.value = '';
  ratio.dispatch('change');
  assert.equal(frame.classList.contains('loading-safe'), false);
  assert.equal(frame.classList.contains('original'), true);
  assert.equal(get('image-size').hidden, false);
  assert.equal(safe.checked, false);
  ratio.value = ratio.children[1].value;
  ratio.dispatch('change');
  safe.checked = true;
  safe.dispatch('change');
  get('item-nav').children[0].dispatch('click');
  assert.equal(preview.hidden, true);
  assert.equal(frame.style.aspectRatio, '');
  assert.equal(frame.style.maxWidth, '');
  assert.equal(frame.classList.contains('loading-safe'), false);
  assert.equal(frame.classList.contains('loading-viewport'), false);
  assert.equal(get('image-size').hidden, false);
  get('item-nav').children[1].dispatch('click');
  assert.equal(preview.children[0].children[0].value, '');
  assert.equal(get('image').src, 'data:image/png;base64,Yg==');
  assert.equal(ui.requests.length, count);
  assert.equal(get('approve').disabled, false);
  get('approve').dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, { token: state.token, decision: 'APPROVED' });
});

test('跳转稿解码失败后可重试，重试保留当前预览比例', async () => {
  const ui = await panel(undefined, true);
  await open(ui, loadingReview());
  const get = ui.getNode;
  get('item-nav').children[1].dispatch('click');
  await supplyImage(ui, 'YQ==');
  const ratio = get('image-design').children[0].children[0];
  ratio.value = ratio.children[1].value;
  ratio.dispatch('change');
  get('image').dispatch('error');
  assert.equal(get('image-retry').hidden, false);
  get('image-retry').dispatch('click');
  assert.equal(ui.current().params.arguments.itemId, 'navigation-progress');
  await supplyImage(ui, 'Yg==');
  assert.equal(get('image-retry').hidden, true);
  assert.equal(get('image-frame').hidden, false);
  assert.equal(get('image-frame').style.aspectRatio, ratio.value);
  assert.equal(get('image').src, 'data:image/png;base64,Yg==');
});
