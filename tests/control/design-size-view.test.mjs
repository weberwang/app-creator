import assert from 'node:assert/strict';
import test from 'node:test';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 主稿按宽度放大两倍，上下各留出 80 个视口单位。 */
const mapping = {
  sourceSize: { width: 200, height: 320 }, viewport: { width: 400, height: 800 },
  fit: 'contain', scale: 2, offsetX: 0, offsetY: 80, aspectError: .25, status: 'warn', lowResolution: true,
};

/** 用模拟图片和解码信号驱动卡片，不读取真实画面。 */
async function supplyImages(ui) {
  for (const request of ui.requests.filter(entry => entry.params?.name === 'read_stage5_review_image')) {
    await ui.deliver({ id: request.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'YQ==' }] } });
  }
}

test('V2.1 原稿与目标视口切换只影响主稿，尺寸和清晰度提示不增加审批', async () => {
  const ui = await panel(undefined, 'inline', async () => {});
  const state = sample({ reviewId: 'visual-target', mode: 'all', items: [
    { id: 'master', title: '完整设计稿', hasImage: true, designMapping: mapping },
    { id: 'variant-1', title: '差异稿', hasImage: true },
  ] });
  await open(ui, state);
  await supplyImages(ui);
  const get = ui.getNode;
  const preview = get('image-design');
  const frame = get('image-frame');
  const [summary, modes, ratio, resolution] = preview.children;
  assert.match(summary.textContent, /原稿 200 × 320 px.*目标视口 400 × 800 px.*偏差 25\.00%/);
  assert.match(ratio.textContent, /超过 0\.5%/);
  assert.match(resolution.textContent, /分辨率偏低/);
  const [raw, target, hint] = modes.children;
  assert.match(hint.textContent, /留白.*无需补画/);
  assert.equal(frame.style.aspectRatio, '0.5');
  assert.equal(frame.classList.contains('design-viewport'), true);
  assert.equal(get('image-size').hidden, true);
  // 缩略图只作加载预览，不能覆盖原始文件尺寸。
  Object.assign(get('image'), { naturalWidth: 100, naturalHeight: 160 });
  get('image').dispatch('load');
  assert.equal(get('image-dimensions').textContent, '预览 100 × 160 px');
  const count = ui.requests.length;
  raw.dispatch('click');
  assert.equal(raw.getAttribute('aria-pressed'), 'true');
  assert.equal(frame.style.aspectRatio, '');
  assert.equal(get('image-size').hidden, false);
  target.dispatch('click');
  assert.equal(target.getAttribute('aria-pressed'), 'true');
  assert.equal(frame.style.aspectRatio, '0.5');
  assert.equal(ui.requests.length, count);
  get('item-nav').children[1].dispatch('click');
  assert.equal(preview.hidden, true);
  assert.equal(frame.style.aspectRatio, '');
  assert.equal(frame.classList.contains('design-viewport'), false);
  assert.equal(get('image-size').hidden, false);
  assert.equal(ui.requests.length, count + 1);
  assert.equal(get('approve').disabled, true);
  await supplyImages(ui);
  assert.equal(get('approve').disabled, false);
  get('approve').dispatch('click');
  assert.deepEqual({ ...ui.current().params.arguments }, { token: state.token, decision: 'APPROVED' });
});

test('V4 组件框与联动滚动都使用视口坐标，切换原稿只移除主稿留白', async () => {
  const ui = await panel(undefined, true);
  const comparison = {
    stateId: 'play', viewport: mapping.viewport, designMapping: mapping,
    views: ['master', 'assembled', 'runtime'].map(id => ({ id, label: id })),
    components: [{ id: 'score', name: '得分', groupId: 'hud', bounds: { x: 160, y: 240, width: 80, height: 80 } }],
  };
  await open(ui, sample({ stage: 'V4', kind: 'runtime-acceptance', mode: 'all', comparison,
    items: [{ id: 'play', title: '操作' }] }));
  await supplyImages(ui);
  const get = ui.getNode;
  const frames = get('comparison-panes').children.map(figure => figure.children[1]);
  const sheets = frames.map(frame => frame.children[0]);
  for (const sheet of sheets) sheet.children[0].dispatch('load');
  for (const frame of frames) Object.assign(frame, { clientWidth: 100, clientHeight: 200, scrollWidth: 400, scrollHeight: 800 });
  const [summary, modes] = get('comparison-design').children;
  assert.match(summary.textContent, /200 × 320.*400 × 800/);
  get('comparison-component').value = 'score';
  get('comparison-component').dispatch('change');
  assert.ok(sheets.every(sheet => sheet.style.aspectRatio === '0.5' && sheet.children[1].style.top === '30%'));
  const count = ui.requests.length;
  modes.children[0].dispatch('click');
  assert.deepEqual(sheets.map(sheet => sheet.style.aspectRatio), ['0.625', '0.5', '0.5']);
  assert.deepEqual(sheets.map(sheet => sheet.children[1].style.top), ['25%', '30%', '30%']);
  assert.deepEqual(sheets.map(sheet => sheet.children[1].style.height), ['12.5%', '10%', '10%']);
  // 主稿滚到自身高度的四分之三处，对应目标视口中 80 + 640 × 0.75 的位置。
  frames[0].scrollTop = 500;
  frames[0].dispatch('scroll');
  assert.deepEqual(frames.map(frame => frame.scrollTop), [500, 460, 460]);
  modes.children[1].dispatch('click');
  assert.ok(sheets.every(sheet => sheet.children[1].style.top === '30%'));
  assert.equal(frames[0].scrollTop, 460);
  assert.equal(get('feedback').value, '');
  assert.equal(ui.requests.length, count);
  assert.equal(get('approve').disabled, false);
});

test('V4 换稿后保留一套对照控件，旧稿迟到或解码失败不影响当前三图', async () => {
  const ui = await panel(undefined, 'inline');
  const state = sample({ stage: 'V4', kind: 'runtime-acceptance', mode: 'all', reviewVersion: 'old',
    items: [{ id: 'play', title: '操作' }], comparison: { stateId: 'play', viewport: mapping.viewport,
      views: ['master', 'assembled', 'runtime'].map(id => ({ id, label: id })), components: [] } });
  await open(ui, state);
  const oldImage = ui.getNode('comparison-panes').children[0].children[1].children[0].children[0];
  const old = ui.current();
  ui.dispatchWindow('workshop-editor-updated', { detail: { ...state, reviewVersion: 'new' } });
  const panes = ui.getNode('comparison-panes').children;
  assert.equal(panes.length, 3);
  assert.equal(ui.getNode('comparison-modes').children.length, 4);
  const requests = ui.requests.filter(entry => entry.params?.name === 'read_stage5_review_image');
  assert.equal(requests.length, 6);
  for (const request of requests.slice(3)) {
    await ui.deliver({ id: request.id, result: { content: [{ type: 'image', mimeType: 'image/png', data: 'YQ==' }] } });
  }
  for (const pane of panes) pane.children[1].children[0].children[0].dispatch('load');
  await ui.deliver({ id: old.id, error: { message: '旧稿读取失败' } });
  oldImage.dispatch('error');
  assert.equal(ui.getNode('comparison-retry').hidden, true);
  assert.equal(ui.getNode('approve').disabled, false);
});

test('集中审阅按附项自身映射显示尺寸，比例刚好 0.5% 时只提示清晰度', async () => {
  const ui = await panel(undefined, 'inline', async () => {});
  const designMapping = { ...mapping, sourceSize: { width: 201, height: 400 }, aspectError: .005, status: 'pass',
    scale: 400 / 201, offsetY: 400 - 200 * (400 / 201) };
  const item = { id: 'master', title: '主稿', hasImage: true };
  const common = { stage: 'V2', kind: 'formal-design', reviewId: 'visual-target', mode: 'all' };
  const peer = { ...common, key: 'b'.repeat(64), batchId: 'B', levelIds: ['L2'], title: '第二关', decision: 'PENDING',
    items: [{ ...item, designMapping }] };
  await open(ui, sample({ ...common, items: [item], delivery: {
    deliveryId: 'levels', batchIds: ['A', 'B'], batchId: 'A', levelIds: ['L1'], representativeLevels: [], peers: [peer],
  } }));
  await supplyImages(ui);
  const entries = ui.getNode('delivery-peers').children[0].children;
  const design = entries.find(node => node.children.some(child => child.className === 'design-modes'));
  assert.equal(design.hidden, true);
  entries.find(node => node.textContent === '查看图片').dispatch('click');
  await supplyImages(ui);
  assert.equal(design.hidden, false);
  assert.match(design.children[0].textContent, /201 × 400.*0\.50%/);
  assert.deepEqual(design.children.filter(node => node.className === 'design-warning').map(node => node.textContent),
    ['原稿分辨率偏低，放大后可能不够清晰。']);
  assert.equal(ui.getNode('image-design').hidden, true);
  assert.equal(ui.getNode('approve').disabled, false);
});
