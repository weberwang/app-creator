import assert from 'node:assert/strict';
import test from 'node:test';
import { rm } from 'node:fs/promises';
import { assertDynamicContent } from '../../skills/app-workflow-control/scripts/runtime/v3-dynamic-content.mjs';
import { normalizeV3Review, bindV3LayoutElements, normalizeV3Changes } from '../../skills/app-workflow-control/scripts/runtime/v3-review-model.mjs';
import { createFixture, putJson, frozenReview } from './controller-fixture.mjs';

/** 同一关卡包内选两个根，模板只知道集合路径，不知道具体坐标和数量。 */
function board(samples, overrides = {}) {
  return { id: 'board', title: '棋盘', number: '1', assembly: 'dynamic-container',
    dynamic: { dataSource: 'level-registry', source: 'level-data', rule: '按格坐标生成',
      templates: [{ collection: '/cats', templateId: 'cat' }], samples, ...overrides } };
}

/** 实际卡片的规范化先于文件校验。 */
function review(...elements) {
  return normalizeV3Review('decomposition', { elements });
}

test('禁止未分类、固定项夹带实例、无来源或规则、按实例建模板及只给一关', () => {
  const sample = { path: 'data.json', sha256: 'a'.repeat(64) };
  const samples = [sample, sample];
  const fixed = { id: 'score', title: '余量', number: '2', assembly: 'fixed' };
  for (const assembly of [undefined, 'dynamic-instance', 'template']) {
    assert.throws(() => review({ ...fixed, assembly }), /assembly/);
  }
  for (const key of ['placementId', 'templateId', 'instanceId']) {
    assert.throws(() => review({ ...fixed, [key]: 'cat-1' }), /动态实例/);
  }
  assert.throws(() => review({ ...fixed, dynamic: board(samples).dynamic }), /固定项/);
  for (const [patch, reason] of [
    [{ source: 'unknown' }, /数据/], [{ dataSource: '' }, /来源/], [{ rule: ' ' }, /规则/],
    [{ templates: [] }, /模板/], [{ samples: [sample] }, /2 份/],
    [{ templates: [{ collection: '/cats', templateId: 'cat1' }, { collection: '/cats', templateId: 'cat2' }] }, /重复/],
    [{ samples: [{ ...sample, x: 1 }, sample] }, /字段/],
  ]) assert.throws(() => review(board(samples, patch)), reason);
});

test('按集合核对真实差异，忽略关卡名、属性顺序和无关数据，拒绝缺失与单实例选择', async (t) => {
  const { repo } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const path = await putJson(repo, 'levels.json', [
    { name: '甲', cats: [{ x: 1, y: 2 }] }, { name: '乙', cats: [{ y: 2, x: 1 }] },
    { cats: [{ x: 1, y: 4 }] }, { cats: [] }, { pieces: [] }, { cats: {} },
  ]);
  const ref = await frozenReview(repo, path);
  /** 所有样本引用同一冻结文件，只有选关路径不同。 */
  function check(index, patch, extra = []) {
    const samples = [0, index].map((n) => ({ ...ref, root: '/' + n }));
    const item = board(samples, patch);
    if (patch?.source === 'data') assertDynamicContent(repo, review(item, ...extra));
    else assertDynamicContent(repo, { elements: [] }, item.dynamic);
  }
  for (const index of [0, 1]) assert.throws(() => check(index), /没有实例差异/);
  for (const index of [2, 3]) assert.doesNotThrow(() => check(index));
  assert.throws(() => check(4), /同一模板/);
  assert.throws(() => check(5), /数组/);
  assert.throws(() => check(2, { templates: [{ collection: '/cats/0', templateId: 'cat' }] }), /同一模板/);
  assert.doesNotThrow(() => check(0, { source: 'data', samples: [{ ...ref, root: '/0' }] }));
  const duplicate = { ...board([{ ...ref, root: '/0' }],
    { source: 'data', templates: [{ collection: '/cats', templateId: 'other-cat' }] }), id: 'more', number: '2' };
  assert.throws(() => check(2, { source: 'data' }, [duplicate]), /同类实例/);
});

test('布局继承动态容器身份，初次绑定与改父级均不能把固定对象塞进动态层', () => {
  const sample = { path: 'a.json', sha256: 'a'.repeat(64) };
  const { elements } = review(board([sample], { source: 'data' }), { id: 'label', number: '2', title: '计数', assembly: 'fixed' });
  const canvas = { width: 400, height: 300 };
  const nodes = elements.map(({ id, title }) => ({ id, title, parentId: null, anchoredPosition: [0, 0], sizeDelta: [20, 20] }));
  const layout = normalizeV3Review('layout', { nodes, canvas, decompositionReview: sample }, 'phaser');
  bindV3LayoutElements(layout.nodes, elements);
  assert.equal(layout.nodes[0].assembly, 'dynamic-container');
  const update = { ...layout.nodes[1], action: 'layout', parentId: 'board' };
  assert.throws(() => normalizeV3Changes('layout', layout, [update]), /动态容器/);
  nodes[1].parentId = 'board';
  assert.throws(() => bindV3LayoutElements(nodes, elements), /动态容器/);
});
