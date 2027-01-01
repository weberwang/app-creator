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

/** 返修前记录仅复验组的独立源路径。可写范围由执行单元和分组关系约束。 */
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
    // 共享同一文件时按组保护记录。其余文件在同一轮只登记一次路径，不复制关卡或素材内容。
    if (writable.has(key)) continue;
    const identity = assessed.get(key) ?? changeFileIdentity(repo, path);
    if (!identity.exists) throw new WorkflowError('需要保留的生产源已缺失，请先评估恢复范围 ' + path);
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

/** 正式运行与验收前沿原路径检查独立源是否仍存在，不因同步编辑而作废决定。 */
export function assertRetainedSources(repo, revision) {
  if (!revision) return;
  for (const source of frozenSources(repo, revision)) {
    if (!changeFileIdentity(repo, source.path).exists) {
      throw new WorkflowError('仅复验或未授权修改的生产源缺失，须重新评估 ' + source.path);
    }
  }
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
  checkNewRelations(repo, data, editable, revision);
  for (const group of previous.groups) {
    if (!editable.has(group.id) && !isDeepStrictEqual(group, current.get(group.id))) {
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

/** 按修订前后的分组保护仅复验的独立源，共用源仍由获准修改的组负责。 */
function protectedGroupFiles(repo, work) {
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
  return protectedFiles;
}

/** 提前检查显式提示的范围，避免目录通配符误覆盖未授权组。 */
export function assertRevisionOwnership(repo, work, pack) {
  if (!work.moduleRevision) return;
  const protectedFiles = protectedGroupFiles(repo, work);
  for (const unit of pack.executionUnits) for (const owned of unit.paths ?? []) {
    const pattern = fileIdentityKey(repo, owned);
    for (const [source, id] of protectedFiles) if (pathMatch(source, pattern)) {
      throw new WorkflowError('实施单元 ' + unit.unitId + ' 不可修改未授权生产组 ' + id + '，请缩小路径或重新评估');
    }
  }
}

/** 无论是否提示过路径，都要检查实际改动和删除，防止跳过生产组授权。 */
export function assertRevisionDelivery(repo, work, unit, result) {
  if (!work.moduleRevision) return;
  const protectedFiles = protectedGroupFiles(repo, work);
  for (const path of [...result.files, ...(result.deletedFiles ?? [])]) {
    const id = protectedFiles.get(fileIdentityKey(repo, path));
    if (id) throw new WorkflowError('实施单元 ' + unit.unitId + ' 不可修改未授权生产组 ' + id + ' 的文件 ' + path);
  }
}
