import { isDeepStrictEqual } from 'node:util';
import { revisionEditIds } from './change-assessment.mjs';
import { assertKeepGroup, groupChangeScope, groupSourcePaths } from './change-groups.mjs';
import { changeFileIdentity } from './change-peers.mjs';
import { fileIdentityKey, pathMatch, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';

/** 归档清单只按原身份读取。生产变化不得替换被标记为仅复验的组和原有状态组合。 */
function originalGroups(repo, revision) {
  return readJson(repo, productionIdentity(repo, revision.previousGroupsRef, '原生产分组'), '原生产分组');
}

/** 返修前留住未授权修改的正式源。V3 实施可能已更新 V2 源码，必须以本轮调整前的实际字节为准。 */
export function retainedSources(repo, data, impact, preview) {
  const editable = revisionEditIds(impact);
  const sources = new Map();
  const writable = new Set();
  for (const group of data.groups) for (const path of groupSourcePaths(group)) {
    const key = fileIdentityKey(repo, path);
    if (editable.has(group.id)) writable.add(key);
    else sources.set(key, path);
  }
  const assessed = new Map(preview.files.map(file => [fileIdentityKey(repo, file.path), file]));
  const retained = [];
  for (const [key, path] of sources) {
    // 共享同一文件时按组保护记录。其余文件在同一轮只取一次摘要，不复制关卡或素材内容。
    if (writable.has(key)) continue;
    const identity = assessed.get(key) ?? changeFileIdentity(repo, path);
    if (!identity.sha256) throw new WorkflowError('需要保留的生产源已缺失，请先评估恢复范围 ' + path);
    retained.push(identity);
  }
  return retained;
}

/** 只从本轮已冻结的修改归档提取保护清单，避免以当前文件反向补算基线。 */
function frozenSources(repo, revision) {
  const snapshot = readJson(repo, productionIdentity(repo, revision.archiveRef, '修改影响归档'));
  if (!Array.isArray(snapshot.retainedSources)) throw new WorkflowError('修改影响归档缺少保留源文件清单');
  return snapshot.retainedSources;
}

/** 正式运行与验收前复查独立源，捕获绕过单元路径直接落盘的额外改动。 */
export function assertRetainedSources(repo, revision) {
  if (!revision) return;
  for (const source of frozenSources(repo, revision)) {
    if (changeFileIdentity(repo, source.path).sha256 !== source.sha256) {
      throw new WorkflowError('仅复验或未授权修改的生产源发生变化，须重新评估 ' + source.path);
    }
  }
}

/** 同文件中有多个组件时，修改其中一个会更新文件摘要，不应迫使其他组件也重做。 */
function unchangedGroup(repo, before, after, editableSources, retained) {
  if (!after) return false;
  const key = fileIdentityKey(repo, before.sourceRef.path);
  if (retained.has(key) && retained.get(key) !== after.sourceRef.sha256) return false;
  if (isDeepStrictEqual(before, after)) return true;
  if (!editableSources.has(key) && !retained.has(key)) return false;
  // 仅接受共享文件或上轮合法实施导致的摘要刷新，标识、路径、依赖、布局、局部变体和反馈责任均须保持。
  const ref = { ...before.sourceRef, sha256: after.sourceRef.sha256 };
  return isDeepStrictEqual({ ...before, sourceRef: ref }, after);
}

/** 新的同屏、父子、锚定及共用源关系也要事先评估，避免原有依赖图漏掉新增约束。 */
function checkNewRelations(repo, data, editIds, revision) {
  const assessed = new Set(revision.groupIds);
  const kept = new Set(revision.assessment.decisions.filter(row => row.action === 'keep').flatMap(row => row.groupIds));
  // 只从可写组重查直接关系。已复验的消费者不再扩散，原先的旁支若变成实际依赖则须重评。
  const stopped = new Set(revision.groupIds.filter(id => !editIds.has(id)));
  const { groups } = groupChangeScope(repo, data, [...editIds], [], [], stopped);
  for (const group of groups) {
    if (!assessed.has(group.id)) throw new WorkflowError('新增关联组尚未评估 ' + group.id);
    if (kept.has(group.id)) assertKeepGroup(group, group.id);
  }
  const sources = new Set(data.groups.filter(group => editIds.has(group.id)).map(group => fileIdentityKey(repo, group.sourceRef.path)));
  return sources;
}

/** 生产返修只允许改直接目标与确需联动的组，其他组仍复用原清单和相对顺序。 */
export function assertRevisionGroups(repo, revision, data) {
  if (revision?.scope !== 'production') return;
  const previous = originalGroups(repo, revision);
  // 画风属于整个模块，局部修订不能绕过其他显示组的影响评估。
  if (previous.gameStyle !== data.gameStyle) throw new WorkflowError('变更游戏整体画风须重新评估全部显示组，通过 RETURN 回到 V2');
  const editable = revisionEditIds(revision);
  const current = new Map(data.groups.map(group => [group.id, group]));
  const original = new Set(previous.groups.map(group => group.id));
  for (const id of current.keys()) if (!original.has(id)) throw new WorkflowError('新增组超出局部返修范围 ' + id + '，请通过 RETURN 回到 V2');
  for (const id of original) if (!current.has(id)) throw new WorkflowError('局部返修须保留原组标识 ' + id);
  const sources = checkNewRelations(repo, data, editable, revision);
  const retained = new Map(frozenSources(repo, revision).map(file => [fileIdentityKey(repo, file.path), file.sha256]));
  for (const group of previous.groups) {
    if (!editable.has(group.id) && !unchangedGroup(repo, group, current.get(group.id), sources, retained)) {
      throw new WorkflowError('修改超出本轮生产组范围 ' + group.id);
    }
  }
  const states = new Map(data.states.map(state => [state.stateId, state]));
  /** 重排未修改组件也会影响叠放及焦点顺序，不能以只改状态表绕过判定。 */
  const retainedOrder = state => state.groupIds.filter(id => !editable.has(id));
  for (const state of previous.states) {
    const next = states.get(state.stateId);
    if (!next || !isDeepStrictEqual(retainedOrder(state), retainedOrder(next))) throw new WorkflowError('修改超出本轮状态组合范围 ' + state.stateId);
  }
}

/** 冻结实施单元之前检查可写路径，不允许仅复验的独立源通过目录通配符被一并修改。 */
export function assertRevisionOwnership(repo, work, pack) {
  if (!work.moduleRevision) return;
  const editable = revisionEditIds(work.moduleRevision);
  const previous = originalGroups(repo, work.moduleRevision);
  const current = readJson(repo, productionIdentity(repo, work.productionGroupsRef, '本轮生产分组'));
  const groups = [...previous.groups, ...current.groups];
  const writable = new Set(groups.filter(group => editable.has(group.id)).flatMap(groupSourcePaths).map(path => fileIdentityKey(repo, path)));
  const protectedFiles = new Map();
  for (const group of groups) for (const path of groupSourcePaths(group)) {
    const source = fileIdentityKey(repo, path);
    if (!writable.has(source)) protectedFiles.set(source, group.id);
  }
  for (const unit of pack.executionUnits) for (const owned of unit.paths) {
    const pattern = fileIdentityKey(repo, owned);
    for (const [source, id] of protectedFiles) if (pathMatch(source, pattern)) {
      throw new WorkflowError('实施单元 ' + unit.unitId + ' 不可修改未授权生产组 ' + id + '，请缩小路径或重新评估');
    }
  }
}
