import { fileIdentityKey, WorkflowError } from './io.mjs';

/** 布局关系可以互相约束，不参与生产依赖的拓扑排序。 */
export const DISPLAY_KINDS = new Set(['ui', 'hud', 'world']);

/** 正式组件源和读取的美术文件都参与影响评估。跨状态共用图片也能反查所有消费组。 */
export function groupSourcePaths(group) {
  return [...new Set([group.sourceRef.path, ...(group.art ?? [])
    .filter(item => item.kind === 'asset').map(item => item.assetRef.path)])];
}

/** 点明组间锚定、互斥面板、跨状态复用容器等无法从同屏关系推断的约束。 */
export function checkLayoutPeers(groups) {
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const group of groups) {
    if (group.layoutPeers === undefined) continue;
    if (!DISPLAY_KINDS.has(group.kind) || !Array.isArray(group.layoutPeers) || !group.layoutPeers.length
      || new Set(group.layoutPeers).size !== group.layoutPeers.length) {
      throw new WorkflowError('layoutPeers 仅用于显示组，须列出不重复的关联显示组 ' + group.id);
    }
    for (const id of group.layoutPeers) {
      if (id === group.id || !DISPLAY_KINDS.has(byId.get(id)?.kind)) {
        throw new WorkflowError('layoutPeers 不可引用自身、未知组或非显示组 ' + id);
      }
    }
  }
}

/** 反向索引把一个公共结构映射到多个消费者，避免按状态重复扫描整份清单。 */
function addToIndex(index, key, id) {
  if (!index.has(key)) index.set(key, new Set());
  index.get(key).add(id);
}

/** 只沿正式依赖向下游传播，局部变化不使共用骨架和其他步骤自动失效。 */
export function revisionImpact(data, ids, stopped = new Set()) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) {
    throw new WorkflowError('修改范围必须是不含重复项的非空标识数组');
  }
  const known = new Set(data.groups.map(group => group.id));
  const consumers = new Map();
  for (const group of data.groups) for (const dep of group.dependsOn) addToIndex(consumers, dep, group.id);
  const affected = new Set(ids);
  for (const id of affected) {
    if (!known.has(id)) throw new WorkflowError('未知修改组 ' + id);
    // 仍要复验这个消费者所在的状态，只有它的输出不再向下游传播。
    if (stopped.has(id)) continue;
    for (const consumer of consumers.get(id) ?? []) affected.add(consumer);
  }
  const stateIds = data.states.filter(row => row.groupIds.some(id => affected.has(id))).map(row => row.stateId);
  return { groupIds: [...affected], stateIds };
}

/** 同屏或同场景仅表示相邻。任何额外依赖、共享源或锚定关系都至少需要复验。 */
export function assertKeepGroup(group, id) {
  if (!Array.isArray(group?.relations) || !group.relations.length || !group.relations.every(kind => ['same-state', 'same-scene'].includes(kind))) {
    throw new WorkflowError('keep 仅适用于有依据的同屏或同场景旁支，请重新评估关联组 ' + id);
  }
}

/** 只把真实受牵连的邻组纳入判断。复验共同父级时不应把其余所有步骤都排入返工。 */
export function groupChangeScope(repo, data, ids, modify = [], declared = [], stopped = new Set()) {
  const byId = new Map(data.groups.map(group => [group.id, group]));
  const memberships = new Map();
  const families = new Map();
  const peers = new Map();
  for (const group of data.groups) {
    // 按关系分别编索引，同名的关卡、业务状态、目标或事件不能相互串联。
    const links = {
      'shared-source': groupSourcePaths(group).map(path => fileIdentityKey(repo, path)),
      'same-state': DISPLAY_KINDS.has(group.kind) ? group.stateIds : [],
      'same-scene': group.sceneIds ?? [], 'same-target': group.targetIds ?? [],
      'same-function': (group.feedbackEvents ?? []).map(event => event.functionId),
      // 互斥页面也可能共享条目模板。相同输入设备本身不足以说明两个组需要一起修改。
      'same-template': group.assembly === 'dynamic-container' ? group.dynamic.templates.map(row => row.templateId) : [],
    };
    for (const [kind, values] of Object.entries(links)) for (const value of values) {
      const key = kind + ':' + value;
      addToIndex(families, key, group.id);
      addToIndex(memberships, group.id, key);
    }
    for (const id of group.layoutPeers ?? []) {
      addToIndex(peers, group.id, id);
      addToIndex(peers, id, group.id);
    }
  }
  const direct = new Set(ids);
  const modifying = new Set(modify);
  for (const id of direct) {
    if (stopped.has(id) || modifying.has(id)) throw new WorkflowError('关联组重复、越界或已是直接修改组 ' + id);
  }
  const relations = new Map();
  const visited = new Set();
  const touchedStates = new Set();
  const expanded = new Map();
  for (const id of declared) {
    if (direct.has(id) || !byId.has(id)) throw new WorkflowError('补充关联组不能是直接目标或未知组 ' + id);
    addToIndex(relations, id, 'declared');
  }
  let seeds = ids;
  // 同步修改会改变原来的传播边界，向上游或相邻组扩展后，重新追踪它们的消费者。
  while (seeds.length) {
    const impact = revisionImpact(data, seeds, stopped);
    for (const state of impact.stateIds) touchedStates.add(state);
    for (const id of impact.groupIds) {
      if (visited.has(id)) continue;
      visited.add(id);
      const group = byId.get(id);
      addToIndex(relations, id, direct.has(id) ? 'direct' : seeds.includes(id) ? 'synchronize' : 'consumer');
      if (stopped.has(id)) continue;
      for (const dep of group.dependsOn) addToIndex(relations, dep, 'dependency');
      for (const peer of peers.get(id) ?? []) addToIndex(relations, peer, 'layout-peer');
      for (const key of memberships.get(id)) {
        const kind = key.slice(0, key.indexOf(':'));
        const members = families.get(key);
        if (members.size < 2) continue;
        // 大批关卡共用同一文件时只展开一次，避免对每个成员重复遍历整批。
        if (expanded.has(key)) {
          addToIndex(relations, expanded.get(key), kind);
          continue;
        }
        expanded.set(key, id);
        for (const other of members) if (other !== id) addToIndex(relations, other, kind);
      }
    }
    seeds = [...modifying].filter(id => !visited.has(id) && relations.has(id));
  }
  for (const id of modifying) if (!relations.has(id)) throw new WorkflowError('同步修改超出已发现的关联组，请列入直接修改范围 ' + id);
  const groups = data.groups.filter(group => relations.has(group.id)).map(({ id, name, kind, sourceRef, stateIds }) => ({
    id, name, kind, source: sourceRef.path, stateIds, relations: [...relations.get(id)],
  }));
  return {
    directGroupIds: ids, groupIds: groups.map(group => group.id),
    stateIds: data.states.filter(state => touchedStates.has(state.stateId)).map(state => state.stateId), groups,
  };
}
