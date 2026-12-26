import { WorkflowError } from './io.mjs';

/** 使用固定节点名和受限标签，编辑者提供的文字不能改变图结构或插入 Mermaid 指令。 */
function label(text) {
  return text.replace(/[^\p{L}\p{N} .，、。：？（）_-]/gu, char => '#' + char.codePointAt(0) + ';');
}

/** 设计编号要能跨阶段引用，不能把显示名或数组位置当作永久身份。 */
export function designKey(value, name) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,79}$/u.test(value)) {
    throw new WorkflowError(name + ' 须为稳定编号，仅使用文字、数字、点、短横线和下划线');
  }
  return value;
}

/** 系统间只连明确声明的业务传递关系，允许分支、汇合和反馈循环。 */
export function validateSystems(systems, { fields, text, flow }) {
  if (!Array.isArray(systems) || !systems.length) throw new WorkflowError('须提供产品系统及各自流程');
  const ids = new Set();
  for (const system of systems) {
    fields(system, ['id', 'title', 'existing', 'flow', 'links']);
    const id = designKey(system.id, '系统 ID');
    if (ids.has(id) || typeof system.existing !== 'boolean') throw new WorkflowError('系统 ID 不能重复，须区分已有和拟新增系统');
    ids.add(id);
    if (/[\r\n\u2028\u2029]/u.test(text(system.title, '系统名称', 160))) throw new WorkflowError('系统名称须为单行');
    flow(system.flow);
  }
  const connected = new Set();
  for (const system of systems) {
    if (!Array.isArray(system.links)) throw new WorkflowError('系统联动 links 须为数组');
    const links = new Set();
    for (const link of system.links) {
      fields(link, ['to', 'label', 'group', 'choice', 'outcome', 'feedback']);
      const reason = text(link.label, '系统传递内容', 160);
      if (!ids.has(link.to) || link.to === system.id || /[\r\n\u2028\u2029]/u.test(reason)) {
        throw new WorkflowError('系统联动须指向另一个存在的系统，并说明传递内容');
      }
      const key = JSON.stringify([link.to, reason, link.group, link.choice, link.outcome]);
      if (links.has(key)) throw new WorkflowError('系统间相同的关系只需标明一次');
      links.add(key);
      connected.add(system.id);
      connected.add(link.to);
    }
  }
  if (ids.size > 1 && connected.size !== ids.size) throw new WorkflowError('请说明每个系统与其他系统的联动关系');
  return ids;
}

/** 从选择中重建系统图。被舍弃的新增系统及相关连线不能进入下游，改写后旧流程须重新核对。 */
export function selectedSystems(systems, choices, planning = true) {
  const keys = planning ? ['required', 'optional', 'reserve', 'later'] : ['required', 'optional'];
  const selected = new Map();
  const changed = new Set();
  for (const key of keys) {
    for (const row of choices[key]) {
      if (!selected.has(row.systemId)) selected.set(row.systemId, key);
      if (row.redesign) changed.add(row.systemId);
    }
  }
  const kept = systems.filter(system => system.existing || selected.has(system.id));
  const ids = new Set(kept.map(system => system.id));
  return kept.map(system => ({
    id: system.id, title: system.title, existing: system.existing,
    scope: system.existing ? 'existing' : selected.get(system.id),
    flow: changed.has(system.id) ? [] : system.flow,
    links: changed.has(system.id) ? [] : system.links.filter(link => ids.has(link.to) && !changed.has(link.to)),
  }));
}

/** 主流程和各系统操作路径是顺序步骤，跨系统联动则使用有向图。 */
function steps(nodes) {
  return 'flowchart LR\n  ' + nodes.map((step, i) => 'N' + i + '["' + label(step) + '"]').join(' --> ');
}

/** 卡片、文档及对话用相同的节点和边。机器编号不直接拼接到 Mermaid 语法中。 */
export function systemDiagrams(systems, flow) {
  const indexes = new Map(systems.map(({ id }, i) => [id, 'S' + i]));
  const lines = ['flowchart LR'];
  for (const system of systems) {
    const suffix = ({ existing: '已有', required: '首版必做', optional: '首版可选', later: '后续', reserve: '只预留' })[system.scope]
      ?? (system.existing ? '已有' : '候选');
    lines.push('  ' + indexes.get(system.id) + '["' + label(system.title) + ' · ' + suffix + '"]');
  }
  for (const system of systems) {
    for (const link of system.links) lines.push('  ' + indexes.get(system.id) + ' -->|"' + label(link.label) + '"| ' + indexes.get(link.to));
  }
  return { ...(flow && { journey: steps(flow) }), relations: systems.length ? lines.join('\n') : '',
    systems: systems.map(system => ({ id: system.id, title: system.title, diagram: system.flow.length ? steps(system.flow) : '' })) };
}

/** 选择视图额外画出具体设计与前置关系，纯扩量或复用旧系统时也能看到首版差异。 */
export function designDiagram(systems, items) {
  const lines = [systemDiagrams(systems).relations];
  const owners = new Map(systems.map(({ id }, index) => [id, 'S' + index]));
  const nodes = new Map(items.map(({ id }, index) => [id, 'D' + index]));
  const types = { optional: '可选联动', alternative: '替代', exclusive: '互斥', feedback: '反馈循环' };
  for (const item of items) {
    const suffix = item.redesign ? '待重评' : item.scope === 'required' ? '必做' : item.scope === 'optional' ? '可选' : '候选';
    lines.push('  ' + owners.get(item.systemId) + ' -.-> ' + nodes.get(item.id) + '["' + label(item.title) + ' · ' + suffix + '"]');
    for (const dependency of item.requires ?? []) {
      if (nodes.has(dependency)) lines.push('  ' + nodes.get(dependency) + ' -->|必需| ' + nodes.get(item.id));
    }
    for (const relation of item.relations ?? []) {
      if (nodes.has(relation.to)) lines.push('  ' + nodes.get(item.id) + ' -. ' + types[relation.type] + ' .-> ' + nodes.get(relation.to));
    }
  }
  return lines.join('\n');
}

/** 递归树与开发依赖图分开。同一要素可以产生多个分支，节点编号不拼接用户输入。 */
export function explorationTree(items) {
  const ids = new Map(items.map(({ id }, i) => [id, 'B' + i]));
  const roots = new Map();
  const lines = ['flowchart TD'];
  for (const item of items) {
    const { element, parentId } = item.branch;
    if (!ids.has(parentId) && !roots.has(element)) {
      roots.set(element, 'E' + roots.size);
      lines.push('  ' + roots.get(element) + '["' + label(element) + '"]');
    }
    lines.push('  ' + (ids.get(parentId) ?? roots.get(element)) + ' --> ' + ids.get(item.id) + '["' + label(item.title) + '"]');
  }
  return items.length ? lines.join('\n') : '';
}

/** 当前文档使用已确认的系统图，并标出需要按用户改写重新设计的路径。 */
export function diagramSections(scope, planning) {
  const diagrams = systemDiagrams(selectedSystems(scope.systems, scope, planning));
  const lines = [];
  if (diagrams.relations) lines.push('### 系统联动', '~~~mermaid\n' + diagrams.relations + '\n~~~');
  for (const { id, title, diagram } of diagrams.systems) {
    lines.push('#### ' + id + ' · ' + title, diagram ? '~~~mermaid\n' + diagram + '\n~~~' : '按确认后的改写重新核对流程。');
  }
  return lines;
}
