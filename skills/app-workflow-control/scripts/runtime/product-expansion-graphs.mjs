import { expansionPlan, graphCaption, relationLabel } from '../../assets/workshop-expansion-plan.mjs';

/** 用户可沿真实分支逐层进入设计。当前设计本身只打开详情，避免再次进入同一图。 */
function designNode(item, current = false) {
  return { id: 'item:' + item.id, itemId: item.id, label: graphCaption(item.title, '拓展方向'),
    kind: current ? 'item' : 'direction', existing: false, ...(!current && { open: 'direction:' + item.id }) };
}

/** 复用同一系统的标识，原路径与拟新增内容由明确的已有标志区分。 */
function systemNode(system) {
  return { id: 'system:' + system.id, label: graphCaption(system.title, '业务系统'),
    kind: system.existing ? 'existing' : 'system', existing: system.existing };
}

/** 总览保持产品核心与一级方向两层，衍生设计只出现在所属方向图。 */
function overviewGraph(space, roots) {
  const core = { id: 'core', label: graphCaption(space.coreTitle ?? space.flow[0], '核心体验'), kind: 'core' };
  const directions = roots.map(item => designNode(item));
  return { id: 'overview', kind: 'overview', title: '产品拓展总览',
    value: graphCaption(space.exploration.vision, '从核心体验探索不同发展方向', 56),
    nodes: [core, ...directions], edges: directions.map(node => ({ from: core.id, to: node.id, label: '拓展' })) };
}

/** 有独立选择时逐条保留各自的结果。已签署的单一路径沿原有输入和产出展示。 */
function addPaths(item, center, nodes, edges) {
  const { branch } = item;
  const paths = item.paths ?? [{ choice: branch.choice, outcome: branch.output ?? item.value }];
  for (const [i, path] of paths.entries()) {
    const choice = 'choice:' + i;
    const result = 'result:' + i;
    nodes.push({ id: choice, kind: path.choice ? 'choice' : 'action',
      label: graphCaption(path.choice ?? item.design, '使用新功能') });
    nodes.push({ id: result, kind: 'result', label: graphCaption(path.outcome, '体验变化') });
    edges.push({ from: center, to: choice, label: path.choice ? '选择' : '操作' },
      { from: choice, to: result, label: '得到' });
  }
  // 成长可以独立于某一次选择，不把某个分支的即时结果强行套在其他分支上。
  if (branch.growth) {
    nodes.push({ id: 'growth', kind: 'stage', label: graphCaption(branch.growth, '成长路径') });
    edges.push({ from: center, to: 'growth', label: '进阶' });
    if (branch.potential) {
      nodes.push({ id: 'potential', kind: 'result', label: graphCaption(branch.potential, '长期成果') });
      edges.push({ from: 'growth', to: 'potential', label: '逐步实现' });
    }
  }
}

/** 每张图只索引直接相邻的设计。分支上下游、必需前置和业务关联分别标注。 */
function directionGraph(item, children, index) {
  const { branch } = item;
  const center = designNode(item, true);
  const nodes = [];
  const edges = [];
  const owner = index.systems.get(item.systemId);
  const upstream = owner.existing ? owner : index.inputs.get(owner.id)?.source;
  // 一个系统可以有大量交接关系，方向图只引出已有入口，完整传递过程在联动图中独立展开。
  const entry = upstream ? systemNode(upstream) : { id: 'flow:0', kind: 'existing', existing: true,
    label: graphCaption(index.flow[0], '原有路径') };
  nodes.push(entry, center);
  const origin = owner.existing ? (item.kind === 'scale' ? '扩充' : '扩展') : '新增';
  const input = branch.input ?? index.inputs.get(owner.id)?.link.label;
  if (input) {
    nodes.push({ id: 'input', kind: 'action', label: graphCaption(input, '上游输入') });
    edges.push({ from: entry.id, to: 'input', label: '提供' }, { from: 'input', to: center.id, label: origin });
  } else edges.push({ from: entry.id, to: center.id, label: origin });
  for (const [id, text, label] of [['rule', branch.rule ?? item.rules, '条件'], ['resources', branch.resources, '配套']]) {
    if (!text) continue;
    nodes.push({ id, kind: 'support', label: graphCaption(text, label) });
    edges.push({ from: id, to: center.id, label });
  }
  addPaths(item, center.id, nodes, edges);
  if (branch.needs) {
    nodes.push({ id: 'needs', kind: 'support', label: graphCaption(branch.needs, '衍生需求') });
    edges.push({ from: center.id, to: 'needs', label: '还需要' });
  }
  const seen = new Set([item.id]);
  /** 不同语义可能指向同一个设计，节点只放一次，边保留各自含义。 */
  function adjacent(id, label, incoming = false, feedback = false) {
    if (!index.items.has(id)) return;
    if (!seen.has(id)) {
      nodes.push(designNode(index.items.get(id)));
      seen.add(id);
    }
    const other = 'item:' + id;
    edges.push({ from: incoming ? other : center.id, to: incoming ? center.id : other, label, ...(feedback && { feedback }) });
  }
  if (branch.parentId) adjacent(branch.parentId, '衍生', true);
  for (const child of children) adjacent(child.id, '拓展');
  for (const id of item.requires) adjacent(id, '前置', true);
  for (const { type, to } of item.relations) adjacent(to, relationLabel(type), false, type === 'feedback');
  return { id: 'direction:' + item.id, itemId: item.id, kind: 'direction', title: center.label,
    value: graphCaption(item.value, '探索新的选择与结果', 56), nodes, edges };
}

/** 同一组业务交接单独成图。没有分组的签署稿按无序系统对收拢往返关系。 */
function interactionGraph(id, links) {
  const systems = new Map();
  const nodes = [];
  const edges = [];
  const sent = new Set();
  for (const [i, { source, target, link }] of links.entries()) {
    for (const system of [source, target]) {
      if (!systems.has(system.id)) {
        const node = systemNode(system);
        systems.set(system.id, node);
        nodes.push(node);
      }
    }
    const from = systems.get(source.id).id;
    const to = systems.get(target.id).id;
    const feedback = link.feedback ?? sent.has(to + ':' + from);
    sent.add(from + ':' + to);
    const label = graphCaption(link.label, '传递', 12);
    if (!link.choice && !link.outcome) {
      edges.push({ from, to, label, ...(feedback && { feedback }) });
      continue;
    }
    const choice = 'choice:' + i;
    const result = 'result:' + i;
    nodes.push({ id: choice, kind: 'choice', label: graphCaption(link.choice, '选择操作') },
      { id: result, kind: 'result', label: graphCaption(link.outcome, '获得结果') });
    edges.push({ from, to: choice, label }, { from: choice, to: result, label: '得到' },
      { from: result, to, label: feedback ? '反馈' : '传入', ...(feedback && { feedback }) });
  }
  const { source, target, link } = links.find(row => !row.link.feedback) ?? links[0];
  const first = systems.get(source.id).label;
  const second = systems.get(target.id).label;
  // 同一对系统可能有多组交接，先呈现具体业务，避免菜单里出现一串完全相同的系统名。
  const subject = graphCaption(link.label, '系统联动', 10);
  const title = graphCaption(subject + ' · ' + first + '与' + second + (systems.size > 2 ? '等' : ''), '系统联动');
  const action = graphCaption(link.choice ?? link.label, '传递结果');
  const outcome = graphCaption(link.outcome ?? target.flow.at(-1), '继续操作');
  return { id, kind: 'interaction', title, value: action + '，' + outcome, nodes, edges };
}

/** 四个阶段表达从初次进入到长期目标的变化，不展开愿景所含的整张系统网。 */
function visionGraph(vision) {
  const stages = vision.stages ?? [vision.focus, vision.behavior, vision.trajectory, vision.goal];
  const labels = ['起步', '发展', '扩张', '成熟'];
  const nodes = stages.map((text, i) => ({ id: 'stage:' + i, kind: 'stage', label: graphCaption(text, labels[i]),
    detail: labels[i] }));
  const edges = nodes.slice(1).map((node, i) => ({ from: nodes[i].id, to: node.id, label: node.detail }));
  return { id: 'vision:' + vision.id, kind: 'vision', title: graphCaption(vision.title, '产品愿景'),
    value: graphCaption(vision.value, '从初次体验走向长期目标', 56), nodes, edges };
}

/** 设计空间只投影探索图。裁剪获准后才读取分档，既可接收独立裁剪稿也可读取已合并提案。 */
export function expansionGraphs(space, selection = space) {
  const items = new Map(space.items.map(item => [item.id, item]));
  const systems = new Map(space.systems.map(system => [system.id, system]));
  const children = new Map();
  const inputs = new Map();
  const interactions = new Map();
  for (const item of space.items) {
    const parent = item.branch.parentId;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(item);
  }
  for (const source of space.systems) {
    for (const link of source.links) {
      const target = systems.get(link.to);
      if (!target) continue;
      const row = { source, target, link };
      if (source.existing && !target.existing && !inputs.has(target.id)) inputs.set(target.id, row);
      const key = link.group ? 'group:' + link.group : 'pair:' + [source.id, target.id].sort().join(':');
      if (!interactions.has(key)) interactions.set(key, []);
      interactions.get(key).push(row);
    }
  }
  const index = { items, systems, inputs, flow: space.flow };
  const graphs = [overviewGraph(space, children.get(undefined) ?? [])];
  for (const item of space.items) graphs.push(directionGraph(item, children.get(item.id) ?? [], index));
  for (const [key, rows] of interactions) graphs.push(interactionGraph('interaction:' + key, rows));
  for (const vision of space.visions) graphs.push(visionGraph(vision));
  for (const plan of selection?.plans ?? []) {
    const scopes = new Map(selection.items.map(item => [item.id, item.plans[plan.id]]));
    graphs.push(expansionPlan(space, plan, scopes));
  }
  return graphs;
}
