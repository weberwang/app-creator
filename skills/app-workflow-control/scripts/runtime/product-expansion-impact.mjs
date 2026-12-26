import { WorkflowError } from './io.mjs';

/** 产品定义和主路线是所有分支的共同依据，独立备选愿景变化仅影响相关系统。 */
function basis(space) {
  const { essence, baseline, limits, commitments, minimum, vision } = space.exploration ?? {};
  const preferred = space.visions.find(row => row.id === space.preferredVisionId);
  return { core: space.coreTitle, flow: space.flow, essence, baseline, limits, commitments, minimum, vision, preferred };
}

/** 仅沿真实消费关系传播，手动遍历以支持任意深度和业务反馈环。 */
function impactSet(previous, next, digest) {
  const changed = new Set();
  if (digest(basis(previous)) !== digest(basis(next))) return new Set(next.items.map(item => item.id));
  const systems = new Set();
  const before = new Map(previous.systems.map(row => [row.id, row]));
  for (const system of next.systems) {
    const old = before.get(system.id);
    if (!old || digest(old) !== digest(system)) {
      systems.add(system.id);
      // 只失效发生变化的联动两端，删除连接同样需要重审原消费者。
      const links = new Map();
      for (const link of [...(old?.links ?? []), ...system.links]) {
        const key = digest(link);
        if (links.has(key)) links.delete(key);
        else links.set(key, link.to);
      }
      for (const id of links.values()) systems.add(id);
    }
  }
  const visions = new Map(previous.visions.map(row => [row.id, row]));
  for (const row of next.visions) {
    const old = visions.get(row.id);
    if (!old || digest(old) !== digest(row)) {
      for (const id of [...(old?.systemIds ?? []), ...row.systemIds]) systems.add(id);
    }
  }
  const prior = new Map(previous.items.map(item => [item.id, item]));
  const parents = new Set();
  const users = new Map();
  for (const item of next.items) {
    const old = prior.get(item.id);
    if (systems.has(item.systemId) || !old || digest(old) !== digest(item)) changed.add(item.id);
    for (const key of [...item.requires, ...item.relations.map(link => link.to), item.branch.parentId].filter(Boolean)) {
      if (!users.has(key)) users.set(key, []);
      users.get(key).push(item.id);
    }
    // 子项新增或移位改变父图，不能沿父图反向重算每条未改动的兄弟分支。
    if (old?.branch.parentId !== item.branch.parentId || old?.title !== item.title) {
      for (const id of [old?.branch.parentId, item.branch.parentId].filter(Boolean)) parents.add(id);
    }
  }
  for (const key of changed) for (const id of users.get(key) ?? []) changed.add(id);
  for (const id of parents) changed.add(id);
  return changed;
}

/** 设计退回时归档上次完整审查，保留有效分支的索引和估算，不继承全案通过状态。 */
export function reopenBranches(record, merged, digest, redesign) {
  if (redesign) {
    const target = [...record.space.items, ...record.space.systems].find(row => row.id === redesign.targetId);
    if (!target || !redesign.reason.trim()) throw new WorkflowError('重新设计必须指定已有目标和修改原因');
    const update = [...merged.items, ...merged.systems].find(row => row.id === target.id);
    if (digest(update) === digest(target)) throw new WorkflowError('重新设计须修改指定目标');
    (record.redesigns ??= []).push({ ...redesign, previous: target });
  }
  const changed = impactSet(record.space, merged, digest);
  const retained = new Map((record.retained ?? []).map(row => [row.id, row]));
  if (record.audit) {
    const { prediction, audit, selection } = record;
    (record.history ??= []).push({ prediction, audit, selection });
    if (prediction) {
      const covered = new Set(record.reviewIds);
      for (const item of record.space.items) {
        if (covered.has(item.id)) retained.set(item.id, { id: item.id, digest: digest(item), spaceHash: audit.spaceHash });
      }
    }
  }
  record.retained = [...retained.values()].filter(row => !changed.has(row.id));
  const kept = new Set(record.retained.map(row => row.id));
  record.carry = (record.selection?.items ?? record.carry ?? []).filter(item => kept.has(item.id));
  for (const key of ['frozenHash', 'prediction', 'audit', 'selection', 'proposed', 'reviewIds']) delete record[key];
}
