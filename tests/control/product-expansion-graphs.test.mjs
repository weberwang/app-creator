import assert from 'node:assert/strict';
import test from 'node:test';
import { expansionGraphs } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-graphs.mjs';
import { expansionPlan } from '../../skills/app-workflow-control/assets/workshop-expansion-plan.mjs';
import { expansionProposal, splitExpansion } from './product-expansion-fixture.mjs';

/** 同时检查图内连线、跨图入口和用户可见文案，内部编号只允许存在于元数据。 */
function checkGraphs(graphs) {
  const byId = new Map(graphs.map(graph => [graph.id, graph]));
  assert.equal(byId.size, graphs.length);
  for (const graph of graphs) {
    const ids = new Set(graph.nodes.map(node => node.id));
    assert.equal(ids.size, graph.nodes.length);
    const captions = [graph.title, graph.value];
    for (const node of graph.nodes) {
      if (node.open) assert.equal(byId.get(node.open)?.itemId, node.itemId);
      assert.ok([...node.label].length <= 24);
      captions.push(node.label);
      if (node.detail) captions.push(node.detail);
    }
    for (const edge of graph.edges) {
      assert.ok(ids.has(edge.from) && ids.has(edge.to), graph.id);
      assert.notEqual(edge.from, edge.to);
      assert.ok([...edge.label].length <= 12);
      captions.push(edge.label);
    }
    for (const text of captions) {
      assert.match(text, /\p{Script=Han}/u);
      assert.doesNotMatch(text, /[{}\r\n]|history|report|task-view|route-id|internal-key/u);
      assert.ok([...text].length <= 56);
    }
  }
  return byId;
}

/** 独立设置分支和去向，保留不依赖父项入选的合法设计。 */
function branchingProposal() {
  const proposal = expansionProposal();
  proposal.coreTitle = '挑战任务';
  const [root] = proposal.items;
  root.paths = [{ choice: '对照最佳', outcome: '找出薄弱环节' }, { choice: '对照上次', outcome: '看到近期进步' }];
  proposal.items.push(
    { ...root, id: 'route-id', title: '选择路线', branch: { ...root.branch, parentId: root.id },
      plans: { lean: 'reserve', standard: 'later', rich: 'optional' } },
    { ...root, id: 'skill', title: '定向训练', branch: { ...root.branch, parentId: 'route-id' },
      plans: { lean: 'optional', standard: 'optional', rich: 'required' } },
    { ...root, id: 'second', title: '自设挑战', requires: [root.id],
      relations: [{ to: 'skill', type: 'feedback', reason: '按训练目标调整挑战' }],
      plans: { lean: 'later', standard: 'optional', rich: 'required' } },
  );
  return proposal;
}

test('总览只列一级方向，逐层下钻到直接后代，选择、配套、条件和成长分别承接实际内容', () => {
  const proposal = branchingProposal();
  const { space } = splitExpansion(proposal, 'source');
  const graphs = expansionGraphs(space);
  const index = checkGraphs(graphs);
  assert.equal(graphs.filter(graph => graph.kind === 'direction').length, proposal.items.length);
  assert.ok(!graphs.some(graph => graph.kind === 'plan'));
  assert.deepEqual(index.get('overview').nodes.map(node => node.label), ['挑战任务', '结果回顾', '自设挑战']);
  const root = index.get('direction:history');
  assert.equal(root.itemId, 'history');
  assert.equal(root.nodes.find(node => node.itemId === 'route-id').open, 'direction:route-id');
  assert.ok(!root.nodes.some(node => node.itemId === 'skill'));
  assert.ok(root.nodes.some(node => node.existing && node.label === '任务系统'));
  assert.ok(root.nodes.some(node => node.existing === false && node.itemId === 'history'));
  for (const label of ['本次尝试', '用同一目标作比较', '历史结果', '按目标分组', '从单次到趋势', '形成个性化方法']) {
    assert.ok(root.nodes.some(node => node.label === label), label);
  }
  for (const path of proposal.items[0].paths) {
    const from = root.nodes.find(node => node.label === path.choice);
    const to = root.nodes.find(node => node.label === path.outcome);
    assert.equal(from.kind, 'choice');
    assert.equal(to.kind, 'result');
    assert.ok(root.edges.some(edge => edge.from === from.id && edge.to === to.id));
  }
  const next = index.get('direction:route-id');
  assert.equal(next.nodes.find(node => node.itemId === 'skill').open, 'direction:skill');
  assert.ok(index.get('direction:second').edges.some(edge => edge.label === '前置'));
});

test('同组跨系统联动保留明确回流，另一组独立成图，愿景按四阶段分别展示', () => {
  const proposal = expansionProposal(false);
  const [task, report] = proposal.systems;
  task.links = [
    { to: 'report', label: '传递结果', group: 'internal-key', choice: '保存记录', outcome: '留下进度', feedback: false },
    { to: 'report', label: '同步目标', group: 'second', choice: '同步任务', outcome: '比较目标', feedback: false },
  ];
  report.links = [{ to: 'next', label: '建议', group: 'internal-key', choice: '采纳建议', outcome: '生成练习', feedback: false }];
  proposal.systems.push({ id: 'next', title: '练习系统', existing: false, flow: ['设置练习', '加入任务'],
    links: [{ to: 'task', group: 'internal-key', label: '再次尝试', choice: '重新开始', outcome: '调整任务', feedback: true }] });
  const stages = ['选择任务', '确定目标', '组合练习', '掌握节奏'];
  proposal.visions[0].stages = stages;
  const graphs = expansionGraphs(proposal);
  const index = checkGraphs(graphs);
  assert.equal(graphs.filter(graph => graph.kind === 'interaction').length, 2);
  const group = index.get('interaction:group:internal-key');
  assert.match(group.title, /传递结果/u);
  assert.match(index.get('interaction:group:second').title, /同步目标/u);
  assert.ok(group.nodes.some(node => node.label === '练习系统'));
  assert.deepEqual(group.nodes.filter(node => node.kind === 'choice').map(node => node.label), ['保存记录', '采纳建议', '重新开始']);
  assert.deepEqual(group.nodes.filter(node => node.kind === 'result').map(node => node.label), ['留下进度', '生成练习', '调整任务']);
  assert.deepEqual(group.edges.filter(edge => edge.feedback).map(edge => edge.to), ['system:task']);
  assert.equal(graphs.filter(graph => graph.kind === 'vision').length, proposal.visions.length);
  assert.deepEqual(index.get('vision:personal').nodes.map(node => node.label), stages);
});

test('三档与我的选择共用分组，跳过未入选父项，跨组前置和反馈保留，原路径不变', () => {
  const proposal = branchingProposal();
  proposal.items.reverse();
  const { space, selection } = splitExpansion(proposal, 'source');
  selection.items.reverse();
  const graphs = expansionGraphs(space, selection);
  // 拆分夹具会补上封卷时的短标题、联动与愿景，合并后须基于同一份补全内容比较。
  assert.deepEqual(graphs, expansionGraphs({ ...space, ...selection, items: proposal.items }));
  const index = checkGraphs(graphs);
  assert.deepEqual(index.get('lean').itemIds, ['skill']);
  assert.deepEqual(index.get('standard').itemIds, ['second', 'skill', 'history']);
  assert.deepEqual(index.get('rich').itemIds, proposal.items.map(row => row.id));
  for (const plan of selection.plans) {
    const graph = index.get(plan.id);
    assert.deepEqual(graph.nodes.filter(node => node.existing).map(node => node.label), proposal.flow);
    for (const node of graph.nodes.filter(node => node.kind === 'item')) {
      assert.ok(node.itemIds.includes(node.itemId));
      assert.equal(node.open, 'direction:' + node.itemId);
    }
    assert.deepEqual(graph, expansionPlan(space, plan, new Map(selection.items.map(item => [item.id, item.plans[plan.id]]))));
  }
  const standard = index.get('standard');
  assert.deepEqual(standard.nodes.find(node => node.itemId === 'history').itemIds, ['history', 'skill']);
  assert.ok(standard.edges.some(edge => edge.label === '前置' && edge.from === 'item:history' && edge.to === 'item:second'));
  assert.ok(standard.edges.some(edge => edge.feedback && edge.from === 'item:second' && edge.to === 'item:history'));
  const empty = expansionPlan(space, selection.plans[0], new Map());
  assert.deepEqual(empty.itemIds, []);
  assert.deepEqual(empty.nodes.map(node => node.label), proposal.flow);
});

test('签署稿缺少新字段时只取原路径、分支和愿景已有内容，屏蔽长文与内部材料', () => {
  const proposal = expansionProposal();
  delete proposal.coreTitle;
  delete proposal.items[0].paths;
  proposal.items[0].value = '帮助用户调整。第二句不可见';
  proposal.items[0].title = '结果回顾（history）';
  proposal.items[0].branch.rule = '判断条件'.repeat(300);
  proposal.items[0].branch.needs = '{"internal-key":"细节"}';
  for (const vision of proposal.visions) delete vision.stages;
  for (const system of proposal.systems) system.links = system.links.map(({ to, label }) => ({ to, label }));
  const original = structuredClone(proposal);
  const graphs = expansionGraphs(proposal);
  assert.deepEqual(proposal, original);
  const index = checkGraphs(graphs);
  assert.equal(index.get('overview').nodes[0].label, proposal.flow[0]);
  const direction = index.get('direction:history');
  assert.equal(direction.title, '结果回顾');
  assert.equal(direction.value, '帮助用户调整');
  assert.equal(direction.nodes.find(node => node.kind === 'choice').label, proposal.items[0].branch.choice);
  const interactions = graphs.filter(graph => graph.kind === 'interaction');
  assert.equal(interactions.length, 1);
  assert.ok(interactions[0].edges.some(edge => edge.feedback));
  const [vision] = proposal.visions;
  assert.deepEqual(index.get('vision:' + vision.id).nodes.map(node => node.label),
    [vision.focus, vision.behavior, vision.trajectory, vision.goal]);
});

test('深分支不递归或复制整棵子树，首版只投影首个入选方向', () => {
  const proposal = expansionProposal();
  const [sample] = proposal.items;
  proposal.items = Array.from({ length: 10000 }, (_, i) => ({
    ...sample, id: 'item-' + i, branch: i ? { parentId: 'item-' + (i - 1) } : {},
    plans: { lean: 'reject', standard: 'optional', rich: 'required' },
  }));
  const graphs = expansionGraphs(proposal);
  assert.equal(graphs[0].nodes.length, 2);
  const directions = graphs.filter(graph => graph.kind === 'direction');
  assert.equal(directions.length, proposal.items.length);
  assert.ok(directions.every(graph => graph.nodes.filter(node => node.itemId).length <= 3));
  const rich = graphs.find(graph => graph.id === 'rich');
  assert.equal(rich.itemIds.length, proposal.items.length);
  assert.equal(rich.nodes.length, proposal.flow.length + 1);
});
