import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { WORK_ITEM_TYPES } from './constants.mjs';
import { groupSourcePaths } from './change-groups.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { inspectGenerationFile } from './generation-files.mjs';
import { fileIdentityKey, pathMatch, readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { sameSharedBaseline } from './module-shared-data.mjs';

/** 直接指向工程文件的计划可以先于文件创建。尚未创建与空文件不能共用摘要。 */
export function changeFileIdentity(repo, path) {
  const file = repoPath(repo, path, '待评估文件');
  const stat = lstatSync(file.absolute, { throwIfNoEntry: false });
  if (!stat) return { path: file.relative, sha256: null };
  if (!stat.isFile()) throw new WorkflowError('待评估路径必须指向普通文件 ' + path);
  if (!stat.size) return { path: file.relative, sha256: createHash('sha256').digest('hex') };
  // 关卡、场景和素材可能很大，复用分块读取，使用实际字节而非时间戳判断预览是否过期。
  return inspectGenerationFile(repo, path, { maxBytes: Number.MAX_SAFE_INTEGER });
}

/** 工作项显式依赖的来源，包括当前批次、功能来源和复用的视觉对象。 */
function dependencies(repo, work) {
  const refs = [
    ...(work.productionDependencies ?? []).map(item => item.workItemRef?.path),
    ...(work.visual?.functionDependencies ?? []).map(item => dependencyPath(repo, item.workItemRef?.path)),
    work.visual?.reuse?.sourceWorkItemRef?.path, work.finalIntegrationRef?.path,
  ];
  if (work.integrationScopeRef?.path) {
    const scope = readJson(repo, productionIdentity(repo, work.integrationScopeRef, '最终集成来源'));
    for (const row of [...scope.objects ?? [], ...scope.systemSources ?? [], ...scope.productionSources ?? []]) {
      refs.push(row.workItemRef?.path);
    }
  }
  return refs.filter(Boolean);
}

/** 工程计划冻结后可按文件回查实际执行单元和模块，纯预览不预设每个项目都有生产组。 */
export function engineeringScope(repo, work, keys) {
  if (!work.implementationPackageRef?.path) return {};
  const pack = readJson(repo, work.implementationPackageRef.path, '影响评估的实施包');
  if (pack.workItemId !== work.workItemId || !Array.isArray(pack.executionUnits)) throw new WorkflowError('影响评估的实施包不属于当前工作项');
  const units = pack.executionUnits.filter(unit => unit.paths.some(path => {
    const pattern = fileIdentityKey(repo, path);
    return [...keys].some(key => pathMatch(key, pattern));
  }));
  const unitIds = new Set(units.map(unit => unit.unitId));
  const modules = pack.systemCoverage?.modules ?? [];
  const direct = new Set(modules.filter(row => row.implementationUnitIds.some(id => unitIds.has(id))).map(row => row.moduleId));
  const affected = new Set(direct);
  // 系统模块声明顺序不等于依赖顺序。只有依赖到已变化模块的消费者才继续向下传播。
  for (const id of affected) for (const row of modules) if (row.dependsOn.includes(id)) affected.add(row.moduleId);
  const suppliers = new Set(modules.filter(row => affected.has(row.moduleId)).flatMap(row => row.dependsOn));
  return {
    unitIds: [...unitIds],
    modules: modules.filter(row => affected.has(row.moduleId) || suppliers.has(row.moduleId)).map(row => ({
      moduleId: row.moduleId, relation: direct.has(row.moduleId) ? 'direct' : affected.has(row.moduleId) ? 'consumer' : 'dependency',
      verifications: row.verifications,
    })),
    displayUnit: pack.executionUnits.some(unit => ['PAGE', 'DISPLAY_LAYER', 'SCENE'].includes(unit.type)
      && (unitIds.has(unit.unitId) || modules.some(row => affected.has(row.moduleId) && row.implementationUnitIds.includes(unit.unitId)))),
  };
}

/** 查找锚定、嵌套和共享宿主关系，不把未挂载的其他页面算入本轮。 */
function objectLinks(a, b) {
  const links = [];
  if (a?.hostId && a.hostId === b?.objectId) links.push('host');
  if (a?.objectId && a.objectId === b?.hostId) links.push('child-layer');
  if (a?.hostId && a.hostId === b?.hostId) links.push('same-host');
  if (a?.objectId && a.objectId === b?.objectId) links.push('same-object');
  return links;
}

/** 纳入既有路径和冻结生产清单，不把栈的默认根目录当作已消费的每个文件。 */
function bindSharedSources(repo, node, keys, expansion) {
  const { work, links } = node;
  const shared = (work.allowedPaths ?? []).some(file => {
    const pattern = fileIdentityKey(repo, file);
    return keys.has(pattern) || (!expansion && work.planningRef && [...keys].some(source => pathMatch(source, pattern)));
  });
  if (shared) links.add('shared-source');
  if (!work.productionGroupsRef?.path || !keys.size) return;
  const groups = readJson(repo, productionIdentity(repo, work.productionGroupsRef, '关联生产分组'));
  if (groups.workItemId !== work.workItemId || !Array.isArray(groups.groups)) throw new WorkflowError('关联生产分组与工作项不一致 ' + node.path);
  node.groupIds = groups.groups.filter(group =>
    groupSourcePaths(group).some(path => keys.has(fileIdentityKey(repo, path)))).map(group => group.id);
  if (node.groupIds.length) links.add('shared-source');
}

/** 标准目录按项目和技术栈筛选，显式跨栈或非标准路径也要校验项目归属。 */
function peerCatalog(repo, self, work, inputs, declared) {
  const catalog = new Map(projectWorkItems(repo, work, WORK_ITEM_TYPES).map(entry => [fileIdentityKey(repo, entry.path), entry]));
  catalog.delete(self);
  for (const path of [...inputs, ...declared]) {
    const key = fileIdentityKey(repo, path);
    if (key === self) throw new WorkflowError('关联工作项不能指向自身');
    if (catalog.has(key)) continue;
    const other = readJson(repo, path, '关联工作项');
    if (other?.projectId !== work.projectId || !other.workItemId || !WORK_ITEM_TYPES.includes(other.workItemType)) {
      throw new WorkflowError('关联工作项须属于同一项目 ' + path);
    }
    catalog.set(key, { path: repoPath(repo, path).relative, work: other });
  }
  return catalog;
}

/** 按真实路径反向索引。未建立关系的旁支允许独立修复，命中候选再报告其失效引用。 */
function indexPeers(repo, work, catalog, keys, sources, explicit, route) {
  const consumers = new Map();
  for (const [key, node] of catalog) {
    node.links = new Set(objectLinks(work.visual, node.work.visual));
    if (explicit.has(key)) node.links.add('declared');
    if (sources.has(key)) node.links.add('dependency');
    try {
      node.inputs = dependencies(repo, node.work).map(path => fileIdentityKey(repo, path));
      for (const source of node.inputs) {
        if (!consumers.has(source)) consumers.set(source, new Set());
        consumers.get(source).add(key);
      }
      bindSharedSources(repo, node, keys, route?.newModule);
    } catch (error) {
      node.inputError = error;
    }
  }
  return consumers;
}

/** 工作项可能相互引用，使用去重队列传播。仅候选确需修改时再检查其上游和同级显示对象。 */
function expandPeers(self, catalog, consumers, actions, incremental) {
  const pending = new Set([self]);
  /** 关联项成为实际同步目标时继续追查，不允许仅凭填写 modify 扩大修改授权。 */
  function link(key, kind) {
    const peer = catalog.get(key);
    if (!peer) return;
    peer.links.add(kind);
    // 普通预览沿未判断的消费链保守追踪。结构化增量在直接消费者处等待逐项判断。
    if (actions.get(key) === 'modify' || (!actions.has(key) && !incremental && kind === 'consumer')) pending.add(key);
  }
  for (const [key, node] of catalog) if (node.links.size && actions.get(key) === 'modify') pending.add(key);
  for (const parent of pending) {
    for (const key of consumers.get(parent) ?? []) link(key, 'consumer');
    if (parent === self || actions.get(parent) !== 'modify') continue;
    const node = catalog.get(parent);
    for (const source of node.inputs ?? []) link(source, 'dependency');
    if (node.work.visual) for (const [key, peer] of catalog) {
      if (key === parent) continue;
      // 同宿主的其他旁支仍可独立判断，不能把真实嵌套或同一对象降格成普通邻层。
      for (const kind of objectLinks(node.work.visual, peer.work.visual)) link(key, kind === 'same-host' ? kind : 'linked-layer');
    }
  }
}

/** 搜索同项目工作项。预览只读依赖，其他工作项仍须各自登记与实施。 */
export function relatedChanges(repo, workItem, work, keys, declared, actions = new Map(), route) {
  const self = fileIdentityKey(repo, workItem);
  const inputs = dependencies(repo, work);
  const catalog = peerCatalog(repo, self, work, inputs, declared);
  /** 按文件身份去重以排除 Windows 大小写别名。 */
  const identities = paths => new Set(paths.map(path => fileIdentityKey(repo, path)));
  const sources = identities(inputs), explicit = identities(declared);
  if (route && route.action !== 'assess-only') for (const [key, node] of catalog) {
    // 显式依赖（含跨栈）仍须核对，旧版项目的同名对象不自动参与本轮。
    if (!sources.has(key) && !explicit.has(key) && !sameSharedBaseline(repo, work, node.work)) catalog.delete(key);
  }
  const consumers = indexPeers(repo, work, catalog, keys, sources, explicit, route);
  expandPeers(self, catalog, consumers, actions, Boolean(route && route.action !== 'assess-only'));
  const result = [];
  for (const { path, work: other, links, groupIds, inputError } of catalog.values()) {
    if (!links.size) continue;
    if (inputError) throw inputError;
    result.push({
      workItemPath: path, workItemId: other.workItemId, workItemType: other.workItemType, stack: other.stack,
      ...(other.visual && { objectId: other.visual.objectId }), relations: [...links], groupIds: groupIds ?? [],
      sha256: createHash('sha256').update(JSON.stringify(other)).digest('hex'),
    });
  }
  return result.sort((a, b) => a.workItemPath.localeCompare(b.workItemPath, 'en'));
}
