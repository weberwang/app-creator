import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeV3Changes, normalizeV3Review } from '../../skills/app-workflow-control/scripts/runtime/v3-review-model.mjs';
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

test('拆解编号唯一且修改逐项绑定元素，忽略无关字段', () => {
  const review = { elements: [
    { id: 'heading', number: '01', title: '标题', description: '顶部', extra: '忽略' },
    { id: 'badge', number: '02', title: '角标' },
  ] };
  assert.deepEqual(normalizeV3Review('decomposition', review).elements[0],
    { id: 'heading', number: '01', title: '标题', description: '顶部' });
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
    { id: 'one', number: '01', title: '标题', bounds: { x: 10, y: 20, width: 100, height: 30 } },
    { id: 'two', number: '02', title: '角标' },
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
    id: String(index), number: String(index), title: '条目',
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
