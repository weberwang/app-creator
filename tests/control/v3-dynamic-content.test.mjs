import assert from 'node:assert/strict';
import test from 'node:test';
import { rm } from 'node:fs/promises';
import { assertDynamicContent, assertProductionContainers } from '../../skills/app-workflow-control/scripts/runtime/v3-dynamic-content.mjs';
import { normalizeV3Review, bindV3LayoutElements, normalizeV3Changes } from '../../skills/app-workflow-control/scripts/runtime/v3-review-model.mjs';
import { createFixture, putJson, frozenReview } from './controller-fixture.mjs';

/** 同一首关可选不同状态，模板只知道集合路径，不知道具体坐标和数量。 */
function board(samples, overrides = {}) {
  return { id: 'board', title: '棋盘', number: '1', assembly: 'dynamic-container',
    dynamic: { dataSource: 'level-registry', source: 'level-data', rule: '按格坐标生成',
      templates: [{ collection: '/cats', templateId: 'cat' }], samples, ...overrides } };
}

/** 实际卡片的规范化先于文件校验。 */
function review(...elements) {
  return normalizeV3Review('decomposition', { elements });
}

test('禁止未分类、固定项夹带实例、无来源或规则、按实例建模板及空样本清单', () => {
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
    [{ templates: [] }, /模板/], [{ samples: [] }, /1 份/],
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
  /** 所有样本引用同一冻结文件，只有状态路径不同。 */
  function check(index, patch, extra = []) {
    const samples = [0, index].map((n) => ({ ...ref, root: '/' + n }));
    const item = board(samples, patch);
    if (patch?.source === 'data') assertDynamicContent(repo, review(item, ...extra));
    else assertDynamicContent(repo, { elements: [] }, item.dynamic);
  }
  assert.doesNotThrow(() => check(0, { samples: [{ ...ref, root: '/0' }] }));
  assert.throws(() => check(0, { samples: [{ ...ref, root: '/3' }] }), /代表实例/);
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

/** 常规生产直接绑定负责数据的组，可从运行时获取集合。 */
function list(id, patch = {}) {
  return { id, kind: 'ui', assembly: 'dynamic-container', dynamic: {
    source: 'data', dataSource: 'inventory', container: '可滚动列表', rule: '复用条目并按顺序更新',
    templates: [{ collection: '/items', templateId: 'row', itemKey: 'id' }], ...patch,
  } };
}

test('V2 运行时集合不要求提前导出样本，仍检查容器、模板与稳定键', () => {
  const first = list('inventory-list');
  const template = first.dynamic.templates[0];
  const second = { ...list('quick-select'), kind: 'hud' };
  assert.doesNotThrow(() => assertProductionContainers('.', [first, second], { verifySamples: true }));
  for (const [patch, reason] of [
    [{ source: 'level-data' }, /普通数据/], [{ container: ' ' }, /展示容器/],
    [{ dataSource: '' }, /数据来源/], [{ rule: '' }, /生成规则/], [{ samples: [] }, /1 份/],
    [{ samples: [{ path: 'items.json' }] }, /SHA-256/], [{ templates: [] }, /模板/],
    [{ templates: [template, template] }, /重复/], [{ instances: [] }, /字段/],
  ]) assert.throws(() => assertProductionContainers('.', [list('broken', patch)]), reason);
  for (const itemKey of [undefined, '', 'index', '$index']) {
    const group = list('broken', { templates: [{ ...template, itemKey }] });
    assert.throws(() => assertProductionContainers('.', [group]), /itemKey/);
  }
  for (const key of ['placementId', 'instanceId', 'templateId', 'collection', 'itemKey', 'placements', 'instances', 'templates']) {
    assert.throws(() => assertProductionContainers('.', [{ ...first, [key]: 'fixed' }]), /动态实例/);
  }
  for (const change of [{ templateId: 'other' }, { itemKey: 'other' }]) {
    const group = list('other', { templates: [{ ...template, ...change }] });
    assert.throws(() => assertProductionContainers('.', [first, group]), /同类实例/);
    group.dynamic.dataSource = 'another-source';
    assert.doesNotThrow(() => assertProductionContainers('.', [first, group]));
  }
});

test('V2 冻结真实样本时检查每个集合的条目标识，允许跨样本复用和重排', async (t) => {
  const { repo } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const path = await putJson(repo, 'inventory.json', [
    { items: [], tags: [] }, { items: [{ id: 0 }, { id: 'a' }], tags: [0, 'x'] },
    { items: [{ id: 'a' }, { id: 0 }], tags: [0] }, { items: [{ id: 'a' }], tags: ['x', 'x'] },
    { items: [{ id: 'a' }], tags: [{}] }, { items: [{ id: 1 }, { id: '1' }], tags: [] },
    ...[{}, { id: ' ' }, { id: true }, { id: Number.MAX_SAFE_INTEGER + 1 }, { id: 1.5 }].map(item => ({ items: [item], tags: [] })),
  ]);
  const ref = await frozenReview(repo, path);
  const templates = [...list('demo').dynamic.templates, { collection: '/tags', templateId: 'tag', itemKey: '$value' }];
  /** 用选择的样本模拟真实的生产冻结，复读时可跳过再次读取文件。 */
  function check(indices, verifySamples = true) {
    const samples = indices.map(index => ({ ...ref, root: '/' + index }));
    assertProductionContainers(repo, [list('inventory-list', { templates, samples })], { verifySamples });
  }
  assert.doesNotThrow(() => check([0, 1, 2]));
  assert.throws(() => check([0]), /代表实例/);
  for (const index of [3, 5]) assert.throws(() => check([index]), /itemKey 重复/);
  for (const index of [4, 6, 7, 8, 9, 10]) assert.throws(() => check([index]), /非空字符串或安全整数/);
  assert.throws(() => check([11]), /样本根/);
  await putJson(repo, path, []);
  assert.throws(() => check([1]), /变化/);
  assert.doesNotThrow(() => check([1], false));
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
