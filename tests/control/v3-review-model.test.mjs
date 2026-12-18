import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bindV3LayoutElements, normalizeV3Changes, normalizeV3Review } from '../../skills/app-workflow-control/scripts/runtime/v3-review-model.mjs';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';

/** 建立含两个根节点和嵌套节点的有效布局。 */
function layoutFixture() {
  /** 创建使用固定锚点的节点。 */
  function node(id, parentId, sizeDelta = [100, 80]) {
    return {
      id, title: id, parentId, anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5],
      pivot: [0.5, 0.5], anchoredPosition: [0, 0], sizeDelta,
    };
  }
  return {
    decompositionReview: { path: 'evidence/decomposition.json', sha256: 'a'.repeat(64) },
    canvas: { width: 400, height: 300 },
    nodes: [node('a', null, [200, 100]), node('b', 'a'), node('c', null)],
  };
}

/** 将当前节点转换成用户提交的完整布局操作。 */
function change(node, values = {}) {
  const { title, ...position } = node;
  return { ...position, action: 'layout', ...values };
}

test('全屏背景只允许居中等比覆盖，弹窗蒙版双轴拉伸，普通底板可单轴拉伸', () => {
  const value = layoutFixture();
  const background = { ...value.nodes[2], role: 'background', localScale: [1.5, 1.5, 1] };
  const mask = { ...value.nodes[0], title: '弹窗背景蒙版', anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [0, 0] };
  const skin = { ...value.nodes[1], title: '按钮背景', role: 'button', anchorMin: [0, 0.5], anchorMax: [1, 0.5] };
  value.nodes = [mask, skin, background];
  const review = normalizeV3Review('layout', value, 'phaser');
  assert.equal(review.nodes[0].dialogBackdrop, 'modal');
  assert.equal(review.nodes[1].dialogBackdrop, undefined);
  assert.deepEqual(review.nodes[0].anchorMax, [1, 1]);
  assert.deepEqual(review.nodes[1].anchorMin, [0, 0.5]);
  assert.equal(normalizeV3Changes('layout', review, [change(background, { sizeDelta: [400, 300] })]).length, 1);
  assert.throws(() => normalizeV3Review('layout', { ...value, nodes: [background, { ...skin, parentId: background.id }] }, 'phaser'), /前景不能/);
  assert.throws(() => normalizeV3Review('layout', { ...value, nodes: [mask, { ...background, parentId: mask.id }] }, 'phaser'), /独立挂在视口根/);
  for (const invalid of [
    { anchorMin: [0, 0.5], anchorMax: [1, 0.5] }, { anchorMin: [0.5, 0], anchorMax: [0.5, 1] },
    { anchorMin: [0, 0], anchorMax: [1, 1] }, { pivot: [0, 0] }, { anchoredPosition: [0, 10] },
    { localScale: [1, 2, 1] }, { sizeDelta: [0, 0] },
  ]) {
    assert.throws(() => normalizeV3Review('layout', { ...value, nodes: [{ ...background, ...invalid }] }, 'phaser'), /背景节点/);
    assert.throws(() => normalizeV3Changes('layout', review, [change(background, invalid)]), /背景节点/);
  }
});

/** 显式全屏外层、蒙版和独立底板分别用于模拟改挂与父级编辑。 */
function dialogFixture() {
  const value = layoutFixture();
  const stretch = { anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [0, 0] };
  Object.assign(value.nodes[0], stretch, { assembly: 'fixed' });
  Object.assign(value.nodes[1], stretch, { role: 'dialog-backdrop' });
  value.nodes[2].title = '弹窗底板';
  return value;
}

test('拆解的蒙版模式随编号绑定到布局，改名、角色冲突或误标动态容器不能绕过校验', () => {
  const value = dialogFixture();
  const entries = value.nodes.map(({ id }, i) => ({ id, title: id, number: String(i), assembly: 'fixed' }));
  const mask = entries[1];
  mask.dialogBackdrop = 'non-modal';
  const { elements } = normalizeV3Review('decomposition', { elements: entries });
  assert.equal(elements[1].dialogBackdrop, 'non-modal');
  for (const invalid of [{ role: 'background' }, { assembly: 'dynamic-container' }, { dialogBackdrop: 'foo' }]) {
    assert.throws(() => normalizeV3Review('decomposition', { elements: [{ ...mask, ...invalid }] }), /弹窗蒙版/);
    assert.throws(() => normalizeV3Review('layout', {
      ...value, nodes: [{ ...value.nodes[1], parentId: null, dialogBackdrop: 'modal', ...invalid }],
    }), /弹窗蒙版/);
  }
  delete value.nodes[1].role;
  const { nodes } = normalizeV3Review('layout', value);
  bindV3LayoutElements(nodes, elements);
  assert.equal(nodes[1].dialogBackdrop, 'non-modal');
  assert.equal(nodes[2].dialogBackdrop, undefined);
  assert.throws(() => bindV3LayoutElements(layoutFixture().nodes, elements), /弹窗蒙版/);
  assert.throws(() => bindV3LayoutElements(layoutFixture().nodes.map((node) =>
    node.id === 'b' ? { ...node, role: 'background' } : node), elements), /弹窗蒙版/);
  assert.throws(() => normalizeV3Changes('layout', { ...value, nodes }, [
    change(nodes[0], { sizeDelta: [-1, 0] }),
  ]), /弹窗蒙版/);
});

test('蒙版拆解可省略区域，给定或编辑时须覆盖完整原图', () => {
  const canvas = { width: 400, height: 300 };
  const item = { id: 'shade', number: '01', title: '遮挡层', role: 'dialog-backdrop', assembly: 'fixed' };
  const full = { x: 0, y: 0, ...canvas };
  const partial = { ...full, y: 1, height: 299 };
  const review = normalizeV3Review('decomposition', { canvas, elements: [{ ...item, bounds: full }] });
  assert.equal(review.elements[0].dialogBackdrop, 'modal');
  assert.throws(() => normalizeV3Review('decomposition', { canvas, elements: [{ ...item, bounds: partial }] }), /弹窗蒙版/);
  assert.throws(() => normalizeV3Changes('decomposition', review, [
    { id: item.id, action: 'edit', bounds: partial },
  ]), /弹窗蒙版/);
  assert.equal(normalizeV3Review('decomposition', {
    elements: [{ ...item, role: undefined, id: 'dialog-mask' }],
  }).elements[0].dialogBackdrop, 'modal');
});

test('初稿和变更均校验蒙版与外层的全屏锚点、位置、变换及挂载层级', () => {
  const value = dialogFixture();
  const review = normalizeV3Review('layout', value, 'unity');
  const [outer, mask, panel] = value.nodes;
  assert.equal(review.nodes[1].dialogBackdrop, 'modal');
  for (const target of [outer, mask]) {
    for (const invalid of [
      { anchorMin: [0, 0.1] }, { anchorMax: [0.9, 1] },
      { anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5], sizeDelta: [400, 300] },
      { anchoredPosition: [0, 1] }, { anchoredPositionZ: -1 }, { sizeDelta: [2, 0] },
      { localEulerAngles: [0, 0, 1] }, { localScale: [1, 1.1, 1] }, { parentId: panel.id },
    ]) {
      const nodes = value.nodes.map((node) => node === target ? { ...node, ...invalid } : node);
      assert.throws(() => normalizeV3Review('layout', { ...value, nodes }), /弹窗蒙版/);
      assert.throws(() => normalizeV3Changes('layout', review, [change(target, invalid)]), /弹窗蒙版/);
    }
  }
  assert.throws(() => normalizeV3Review('layout', {
    ...value, nodes: [{ ...outer, assembly: 'dynamic-container' }, mask],
  }), /弹窗蒙版/);
  // 同次改挂到根层后，旧父级恢复普通尺寸不影响覆盖。
  assert.equal(normalizeV3Changes('layout', review, [
    change(outer, { sizeDelta: [-30, -20] }), change(mask, { parentId: null }),
  ]).length, 2);
});

test('标签草稿按绑定的蒙版身份复核拆解区域和保存或撤销后的父级变更', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-backdrop-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const token = 'd'.repeat(32);
  const v3 = normalizeV3Review('layout', dialogFixture(), 'unity');
  const [outer, mask] = v3.nodes;
  const sourceToken = 'e'.repeat(32);
  const source = normalizeV3Review('decomposition', { canvas: v3.canvas, elements: [
    { id: mask.id, number: '01', title: mask.title, assembly: 'fixed', dialogBackdrop: 'modal',
      bounds: { x: 0, y: 0, ...v3.canvas } },
  ] });
  await attachWorkshopReviewTabs({ token: sourceToken, kind: 'decomposition', decision: 'PENDING', v3: source }, ['decomposition']);
  await assert.rejects(saveWorkshopReviewTab({ token: sourceToken, id: mask.id, operation: 'edit', description: '缩小',
    change: { id: mask.id, action: 'edit', bounds: { x: 0, y: 0, width: 300, height: 200 } },
  }), /弹窗蒙版/);
  const snapshot = { token, kind: 'layout', decision: 'PENDING', v3 };
  await attachWorkshopReviewTabs(snapshot, ['layout']);
  /** 草稿仅提交变换，蒙版职责始终以服务端绑定为准。 */
  function edit(node, values) {
    const { dialogBackdrop, ...position } = node;
    return { token, id: 'layout:' + node.id, operation: 'edit', description: '调整布局', change: change(position, values) };
  }
  const resize = edit(outer, { sizeDelta: [-20, -10] });
  await assert.rejects(saveWorkshopReviewTab(edit(mask, { anchoredPosition: [0, 1] })), /弹窗蒙版/);
  await assert.rejects(saveWorkshopReviewTab(resize), /弹窗蒙版/);
  await saveWorkshopReviewTab(edit(mask, { parentId: null }));
  await saveWorkshopReviewTab(resize);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'layout:b', operation: 'clear' }), /弹窗蒙版/);
  const reopened = await attachWorkshopReviewTabs(snapshot, ['layout']);
  assert.equal(reopened.tabReview.edits.length, 2);
});

test('拆解编号唯一且修改逐项绑定元素，忽略无关字段', () => {
  const review = { elements: [
    { id: 'heading', number: '01', assembly: 'fixed', title: '标题', description: '顶部', extra: '忽略' },
    { id: 'badge', number: '02', assembly: 'fixed', title: '角标' },
  ] };
  assert.deepEqual(normalizeV3Review('decomposition', review).elements[0],
    { id: 'heading', number: '01', assembly: 'fixed', title: '标题', description: '顶部' });
  assert.deepEqual(normalizeV3Changes('decomposition', review, [
    { id: 'heading', action: 'edit', description: '改为居中', ignored: true },
    { id: 'badge', action: 'delete' },
  ]), [{ id: 'heading', action: 'edit', description: '改为居中' }, { id: 'badge', action: 'delete' }]);
  assert.deepEqual(normalizeV3Changes('decomposition', review), []);
  assert.throws(() => normalizeV3Review('decomposition', {
    elements: [review.elements[0], { ...review.elements[1], number: '01' }],
  }), /拆解编号重复/);
  assert.throws(() => normalizeV3Changes('decomposition', review, [{ id: 'unknown', action: 'delete' }]), /不存在/);
  assert.throws(() => normalizeV3Changes('decomposition', review, [
    { id: 'badge', action: 'delete' }, { id: 'badge', action: 'delete' },
  ]), /重复/);
  assert.deepEqual(normalizeV3Changes('decomposition', review, [
    { id: 'heading', action: 'edit', description: '  ' },
  ]), [{ id: 'heading', action: 'edit', description: '' }]);
});

test('删完最后一项后可送审有说明的空拆解范围与空布局', () => {
  assert.throws(() => normalizeV3Review('decomposition', { elements: [] }), /空拆解说明/);
  assert.deepEqual(normalizeV3Review('decomposition', { elements: [], noElementsReason: '仅保留背景画布' }),
    { elements: [], noElementsReason: '仅保留背景画布' });
  assert.deepEqual(normalizeV3Review('layout', {
    decompositionReview: { path: 'decomposition.json', sha256: 'a'.repeat(64) },
    canvas: { width: 400, height: 300 }, nodes: [],
  }).nodes, []);
});

test('拆解区域按原图画布校验，并可单独或与说明一起修改', () => {
  const review = { canvas: { width: 400, height: 300 }, elements: [
    { id: 'one', number: '01', assembly: 'fixed', title: '标题', bounds: { x: 10, y: 20, width: 100, height: 30 } },
    { id: 'two', number: '02', assembly: 'fixed', title: '角标' },
  ] };
  const changedBounds = { x: 0, y: 1.5, width: 400, height: 298.5 };
  assert.deepEqual(normalizeV3Changes('decomposition', review, [
    { id: 'one', action: 'edit', bounds: changedBounds, description: '调整区域' },
  ]), [{ id: 'one', action: 'edit', bounds: changedBounds, description: '调整区域' }]);
  assert.deepEqual(normalizeV3Changes('decomposition', review, [
    { id: 'one', action: 'edit', bounds: changedBounds },
  ]), [{ id: 'one', action: 'edit', bounds: changedBounds }]);
  assert.throws(() => normalizeV3Review('decomposition', { elements: review.elements }), /画布尺寸/);
  for (const invalid of [
    { x: -1, y: 0, width: 10, height: 10 }, { x: 1, y: 0, width: 400, height: 10 },
    { x: 0, y: 0, width: 0, height: 10 }, { x: 0, y: Infinity, width: 2, height: 10 },
  ]) {
    assert.throws(() => normalizeV3Changes('decomposition', review, [
      { id: 'one', action: 'edit', bounds: invalid },
    ]), /拆解区域/);
  }
  assert.throws(() => normalizeV3Changes('decomposition', review, [
    { id: 'two', action: 'edit', bounds: changedBounds },
  ]), /没有可调整/);
  assert.throws(() => normalizeV3Changes('decomposition', review, [{ id: 'one', action: 'edit' }]), /说明或区域/);
});

test('修改内容字节超限时在写入收据前拒绝', () => {
  const elements = Array.from({ length: 100 }, (_, index) => ({
    id: String(index), number: String(index), assembly: 'fixed', title: '条目',
  }));
  const changes = elements.map(({ id }) => ({ id, action: 'edit', description: '字'.repeat(4000) }));
  assert.throws(() => normalizeV3Changes('decomposition', { elements }, changes), /修改内容超出允许大小/);
});

test('拖放修改父级与拉伸尺寸按更新后的父级共同校验', () => {
  const review = layoutFixture();
  const changes = [
    change(review.nodes[1], { parentId: 'c', anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [-20, -10] }),
    change(review.nodes[2], { sizeDelta: [120, 90] }),
  ];
  assert.deepEqual(normalizeV3Changes('layout', review, changes), changes);
  assert.deepEqual(normalizeV3Changes('layout', review, []), []);
  assert.throws(() => normalizeV3Changes('layout', review, [
    change(review.nodes[1], { parentId: 'missing' }),
  ]), /父节点不存在/);
  assert.throws(() => normalizeV3Changes('layout', review, [
    change(review.nodes[0], { parentId: 'b' }),
  ]), /不能成环/);
  assert.throws(() => normalizeV3Changes('layout', review, [
    change(review.nodes[1], { anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [-200, -100] }),
  ]), /实际尺寸必须为正/);
});

test('锚点、枢轴、尺寸、坐标和拆解决定均要求有效', () => {
  const review = layoutFixture();
  for (const [values, pattern] of [
    [{ anchorMin: [0.8, 0], anchorMax: [0.2, 1] }, /锚点最小值/],
    [{ pivot: [0, 1.1] }, /枢轴/],
    [{ anchoredPosition: [NaN, 0] }, /锚定位置/],
    [{ sizeDelta: [0, 10] }, /实际尺寸/],
    [{ parentId: 'a' }, /不能成环/],
  ]) {
    const nodes = [{ ...review.nodes[0], ...values }, ...review.nodes.slice(1)];
    assert.throws(() => normalizeV3Review('layout', { ...review, nodes }), pattern);
  }
  assert.throws(() => normalizeV3Review('layout', {
    ...review, decompositionReview: { path: 'a', sha256: 'bad' },
  }), /SHA-256/);
  assert.throws(() => normalizeV3Changes('layout', review, [
    change(review.nodes[0]), change(review.nodes[0]),
  ]), /重复/);
  assert.throws(() => normalizeV3Review('other', {}), /类型无效/);
});


test('Unity 布局缺省使用中心锚点与完整 RectTransform 三维默认值', () => {
  const source = layoutFixture();
  const center = { ...source.nodes[0] };
  delete center.anchorMin;
  delete center.anchorMax;
  delete center.pivot;
  const review = normalizeV3Review('layout', { ...source, nodes: [center] }, 'unity');
  assert.equal(review.engine, 'unity');
  assert.deepEqual(review.nodes[0].anchorMin, [0.5, 0.5]);
  assert.deepEqual(review.nodes[0].anchorMax, [0.5, 0.5]);
  assert.deepEqual(review.nodes[0].pivot, [0.5, 0.5]);
  assert.equal(review.nodes[0].anchoredPositionZ, 0);
  assert.deepEqual(review.nodes[0].localEulerAngles, [0, 0, 0]);
  assert.deepEqual(review.nodes[0].localScale, [1, 1, 1]);
  assert.throws(() => normalizeV3Review('layout', {
    ...source, nodes: [{ ...center, anchorMin: [0, 1] }],
  }, 'unity'), /同时提供/);
  const positioned = normalizeV3Review('layout', {
    ...source, nodes: [{ ...source.nodes[0], anchorMin: [0, 1], anchorMax: [0, 1], pivot: [1, 0] }],
  }, 'unity');
  assert.deepEqual(positioned.nodes[0].anchorMin, [0, 1]);
  assert.deepEqual(positioned.nodes[0].pivot, [1, 0]);
});

test('Unity 变换修改保留三维值并验证数值和完整维度', () => {
  const source = layoutFixture();
  source.nodes[0] = { ...source.nodes[0], anchoredPositionZ: 12,
    localEulerAngles: [10, -30, 45], localScale: [-1, 0.5, 2] };
  const review = normalizeV3Review('layout', source, 'unity');
  const request = change(source.nodes[0], { anchoredPosition: [4, 5] });
  delete request.anchoredPositionZ;
  delete request.localEulerAngles;
  delete request.localScale;
  const [result] = normalizeV3Changes('layout', review, [request]);
  assert.equal(result.anchoredPositionZ, 12);
  assert.deepEqual(result.localEulerAngles, [10, -30, 45]);
  assert.deepEqual(result.localScale, [-1, 0.5, 2]);
  const [updated] = normalizeV3Changes('layout', review, [{
    ...request, anchoredPositionZ: -4, localEulerAngles: [0, 1, 2], localScale: [2, 3, 4],
  }]);
  assert.equal(updated.anchoredPositionZ, -4);
  assert.deepEqual(updated.localEulerAngles, [0, 1, 2]);
  assert.deepEqual(updated.localScale, [2, 3, 4]);
  for (const values of [
    { anchoredPositionZ: Infinity }, { anchoredPositionZ: null },
    { localEulerAngles: [0, NaN, 0] }, { localEulerAngles: null },
    { localScale: [1, 1] }, { localScale: [1, 1, Infinity] },
  ]) {
    assert.throws(() => normalizeV3Changes('layout', review, [{ ...request, ...values }]), WorkflowError);
  }
});

test('所有引擎按同一布局合同保留字段，并保留已给出的中心以外锚点', () => {
  for (const engine of ['flutter', 'unity', 'cocos', 'phaser', 'threejs', 'roblox', 'expo', 'esp32']) {
    const source = layoutFixture();
    const center = { ...source.nodes[0], anchoredPositionZ: -2,
      localEulerAngles: [5, 6, 7], localScale: [2, 3, 4] };
    delete center.anchorMin;
    delete center.anchorMax;
    delete center.pivot;
    const review = normalizeV3Review('layout', { ...source, nodes: [center] }, engine);
    assert.equal(review.engine, engine);
    assert.deepEqual(review.nodes[0].anchorMin, [0.5, 0.5]);
    assert.deepEqual(review.nodes[0].anchorMax, [0.5, 0.5]);
    assert.deepEqual(review.nodes[0].pivot, [0.5, 0.5]);
    assert.equal(review.nodes[0].anchoredPositionZ, -2);
    assert.deepEqual(review.nodes[0].localEulerAngles, [5, 6, 7]);
    assert.deepEqual(review.nodes[0].localScale, [2, 3, 4]);
    const request = { id: 'a', action: 'layout', parentId: null, anchoredPosition: [1, 2], sizeDelta: [100, 80] };
    const [result] = normalizeV3Changes('layout', review, [request]);
    assert.equal(result.anchoredPositionZ, -2);
    assert.deepEqual(result.localEulerAngles, [5, 6, 7]);
    assert.deepEqual(result.localScale, [2, 3, 4]);
    assert.throws(() => normalizeV3Review('layout', {
      ...source, nodes: [{ ...center, anchorMin: [0, 1] }],
    }, engine), /同时提供/);
  }
  const old = normalizeV3Review('layout', layoutFixture());
  assert.equal(Object.hasOwn(old.nodes[0], 'localScale'), false);
});
