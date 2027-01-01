import { lstatSync } from 'node:fs';
import { WORK_ITEM_TYPES } from './constants.mjs';
import { groupSourcePaths } from './change-groups.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { fileIdentityKey, pathMatch, readJson, repoPath, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { sameSharedBaseline } from './module-shared-data.mjs';
import { collectSystemCoverageReferences, currentDocumentSources, isDocumentPath, readCoverageSource, readUnitDelivery } from './system-coverage.mjs';

/** 按已读取的工作流记录反查引用链。只给出定位线索，不能据此改写历史或扩大实施范围。 */
export function recordReferenceLocations(repo, paths, records) {
  const pending = new Set(paths.map(path => fileIdentityKey(repo, path)));
  const owners = new Map();
  const sources = new Map();
  for (const [path, record] of records) {
    const owner = fileIdentityKey(repo, path);
    if (owners.has(owner)) continue;
    owners.set(owner, repoPath(repo, path).relative);
    // 只匹配结构化路径，不从说明、审批原文或日志中猜测文件，更不打开字段指向的任意文件。
    const queue = [{ value: record, field: '', key: '' }];
    for (const { value, field, key } of queue) {
      if (value && typeof value === 'object') {
        for (const [name, child] of Object.entries(value)) {
          const token = name.replaceAll('~', '~0').replaceAll('/', '~1');
          queue.push({ value: child, field: field + '/' + token, key: Array.isArray(value) ? key : name });
        }
      } else if (typeof value === 'string' && /^(?:paths?|files|deletedFiles|outputFile|.*(?:Paths?|Refs?))$/.test(key)) {
        // 待改路径与记录路径已通过项目边界检查。这里只在内存中比较相对路径，路径别名不重复展开。
        const normalized = value.replace(/\/{2,}/g, '/');
        const source = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
        if (!sources.has(source)) sources.set(source, []);
        sources.get(source).push({ owner, field, sourcePath: value });
      }
    }
  }
  const locations = [];
  // 同一文件可以被多处引用，每个字段都要列出；环形依赖只展开一次。
  for (const source of pending) {
    for (const { owner, field, sourcePath } of sources.get(source) ?? []) {
      locations.push({ path: owners.get(owner), field, sourcePath });
      pending.add(owner);
    }
  }
  return locations;
}

/** 直接指向工程文件的计划可以先于文件创建。区分尚未创建的路径与已有的空文件。 */
export function changeFileIdentity(repo, path) {
  const file = repoPath(repo, path, '待评估文件');
  const stat = lstatSync(file.absolute, { throwIfNoEntry: false });
  if (!stat) return { path: file.relative, exists: false };
  if (!stat.isFile()) throw new WorkflowError('待评估路径必须指向普通文件 ' + path);
  return { path: file.relative, exists: true };
}

/** 工作项显式依赖的来源，包括当前批次、功能来源和复用的视觉对象。 */
function dependencies(repo, work, records) {
  const refs = [
    ...(work.productionDependencies ?? []).map(item => item.workItemRef?.path),
    ...(work.visual?.functionDependencies ?? []).map(item => dependencyPath(repo, item.workItemRef?.path)),
    work.visual?.reuse?.sourceWorkItemRef?.path, work.finalIntegrationRef?.path,
  ];
  if (work.integrationScopeRef?.path) {
    const scope = readJson(repo, productionIdentity(repo, work.integrationScopeRef, '最终集成来源'));
    records?.set(work.integrationScopeRef.path, scope);
    for (const row of [...scope.objects ?? [], ...scope.systemSources ?? [], ...scope.productionSources ?? []]) {
      refs.push(row.workItemRef?.path);
    }
  }
  return refs.filter(Boolean);
}

/** 已交付时只按实际变更追踪影响；尚未实施时可参考路径提示，但不能据此取得文件权限。 */
function unitSources(repo, work, unit, records) {
  const result = readUnitDelivery(repo, work, unit, { optional: true, records });
  return result ? [...result.files, ...(result.deletedFiles ?? [])] : unit.paths ?? [];
}

/** 工程计划冻结后可按文件回查实际执行单元和模块，纯预览不预设每个项目都有生产组。 */
export function engineeringScope(repo, work, keys, records, changedKeys = keys) {
  if (!work.implementationPackageRef?.path) return {};
  const pack = readJson(repo, work.implementationPackageRef.path, '影响评估的实施包');
  if (pack.workItemId !== work.workItemId || !Array.isArray(pack.executionUnits)) throw new WorkflowError('影响评估的实施包不属于当前工作项');
  records?.set(work.implementationPackageRef.path, pack);
  const pathsByUnit = new Map(pack.executionUnits.map(unit => [unit.unitId, unitSources(repo, work, unit, records)]));
  const unitIds = new Set(), modified = new Set();
  // 自动反查得到的使用方参与回归，不把它的源码误记为直接修改。显式计划沿用原有的范围判定。
  for (const [unitId, paths] of pathsByUnit) {
    for (const path of paths) {
      const pattern = fileIdentityKey(repo, path);
      for (const key of keys) {
        if (!pathMatch(key, pattern)) continue;
        unitIds.add(unitId);
        if (changedKeys.has(key)) modified.add(unitId);
      }
      if (modified.has(unitId)) break;
    }
  }
  const modules = pack.systemCoverage?.modules ?? [];
  const documents = currentDocumentSources(repo, pack.systemCoverage).filter(row => keys.has(fileIdentityKey(repo, row.path)));
  for (const { path } of documents) readCoverageSource(repo, { path }, '待改规则文档');
  const direct = new Set(modules.filter(row => row.implementationUnitIds.some(id => modified.has(id))).map(row => row.moduleId));
  // 规则通常位于实施单元的写入范围之外，须从需求和设计声明反查实现及下游。
  for (const document of documents) for (const id of document.moduleIds) direct.add(id);
  if (documents.length) for (const row of modules) {
    if (direct.has(row.moduleId)) for (const id of row.implementationUnitIds) unitIds.add(id);
  }
  const seeds = modules.filter(row => direct.has(row.moduleId) || row.implementationUnitIds.some(id => unitIds.has(id)));
  const { affected, suppliers } = affectedModules(modules, seeds.map(row => row.moduleId));
  return {
    ...(documents.length && { documents }),
    unitIds: [...unitIds],
    modules: modules.filter(row => affected.has(row.moduleId) || suppliers.has(row.moduleId)).map(row => ({
      moduleId: row.moduleId, relation: direct.has(row.moduleId) ? 'direct' : affected.has(row.moduleId) ? 'consumer' : 'dependency',
      ...(documents.length && { paths: pack.executionUnits.filter(unit => row.implementationUnitIds.includes(unit.unitId)).flatMap(unit => pathsByUnit.get(unit.unitId)) }),
      verifications: row.verifications,
    })),
    displayUnit: pack.executionUnits.some(unit => ['PAGE', 'DISPLAY_LAYER', 'SCENE'].includes(unit.type)
      && (unitIds.has(unit.unitId) || modules.some(row => affected.has(row.moduleId) && row.implementationUnitIds.includes(unit.unitId)))),
  };
}

/** 工程影响预览与实际交付共用模块依赖闭包，不能只验证修改代码所在的单元。 */
function affectedModules(modules, direct) {
  const affected = new Set(direct);
  // Set 迭代会访问新加入的消费者，不依赖模块声明顺序，也不重复访问环上的节点。
  for (const id of affected) for (const row of modules) if (row.dependsOn.includes(id)) affected.add(row.moduleId);
  const suppliers = new Set(modules.filter(row => affected.has(row.moduleId)).flatMap(row => row.dependsOn));
  return { affected, suppliers };
}

/** 归属不确定时扩大到本轮全部实施与复用模块，不代替执行命令。 */
export function deliveryVerification(pack, unit, delivery) {
  const modules = pack.systemCoverage.modules.filter(row => ['implement', 'reuse'].includes(row.status));
  const direct = modules.filter(row => row.implementationUnitIds.includes(unit.unitId)).map(row => row.moduleId);
  const { affected, suppliers } = affectedModules(modules, direct);
  const expanded = Boolean(delivery.unattributedFiles?.length);
  const targets = modules.filter(row => expanded || affected.has(row.moduleId) || suppliers.has(row.moduleId));
  return { expanded, moduleIds: targets.map(row => row.moduleId),
    commands: [...new Set(targets.flatMap(row => row.verifications.map(check => check.command)))] };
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

/** 交付记录和生产清单才能说明文件关系，项目默认允许目录不能推导出共享消费。 */
function bindSharedSources(repo, node, keys, expansion, records, pack) {
  const { work, links } = node;
  const shared = (work.allowedPaths ?? []).some(path => keys.has(fileIdentityKey(repo, path)))
    || (pack?.executionUnits ?? []).some(unit => unitSources(repo, work, unit, records).some(file => {
      const pattern = fileIdentityKey(repo, file);
      return keys.has(pattern) || (!expansion && [...keys].some(source => pathMatch(source, pattern)));
    }));
  if (shared) links.add('shared-source');
  if (!work.productionGroupsRef?.path || !keys.size) return;
  const groups = readJson(repo, productionIdentity(repo, work.productionGroupsRef, '关联生产分组'));
  if (groups.workItemId !== work.workItemId || !Array.isArray(groups.groups)) throw new WorkflowError('关联生产分组与工作项不一致 ' + node.path);
  records?.set(work.productionGroupsRef.path, groups);
  node.groupIds = groups.groups.filter(group =>
    groupSourcePaths(group).some(path => keys.has(fileIdentityKey(repo, path)))).map(group => group.id);
  if (node.groupIds.length) links.add('shared-source');
}

/** 共享文档可能在另一工作项被当作签署依据，须先指出冲突，不能建议覆盖该文件。 */
function bindSharedDocuments(repo, node, keys, pack) {
  if (!pack || !keys.size) return;
  const matched = new Set(collectSystemCoverageReferences(pack).map(path => fileIdentityKey(repo, path)).filter(key => keys.has(key)));
  if (!matched.size) return;
  const documents = currentDocumentSources(repo, pack.systemCoverage).filter(row => matched.delete(fileIdentityKey(repo, row.path)));
  if (matched.size) node.links.add('frozen-document');
  if (documents.length) {
    node.links.add('shared-document');
    node.documents = documents;
  }
  if (pack.workItemId !== node.work.workItemId) throw new WorkflowError('关联实施包与工作项不一致 ' + node.path);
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
function indexPeers(repo, work, catalog, keys, sources, explicit, route, records) {
  const consumers = new Map();
  const documentKeys = new Set([...keys].filter(isDocumentPath));
  for (const [key, node] of catalog) {
    records?.set(node.path, node.work);
    node.links = new Set(objectLinks(work.visual, node.work.visual));
    if (explicit.has(key)) node.links.add('declared');
    if (sources.has(key)) node.links.add('dependency');
    try {
      node.inputs = dependencies(repo, node.work, records).map(path => fileIdentityKey(repo, path));
      for (const source of node.inputs) {
        if (!consumers.has(source)) consumers.set(source, new Set());
        consumers.get(source).add(key);
      }
      const path = node.work.implementationPackageRef?.path;
      const pack = path && (keys.size || records) ? readJson(repo, path, '关联工作项的实施包') : undefined;
      if (pack && pack.workItemId === node.work.workItemId) records?.set(path, pack);
      bindSharedSources(repo, node, keys, route?.newModule, records, pack);
      bindSharedDocuments(repo, node, documentKeys, pack);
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
export function relatedChanges(repo, workItem, work, keys, declared, actions = new Map(), route, records) {
  const self = fileIdentityKey(repo, workItem);
  const inputs = dependencies(repo, work, records);
  const catalog = peerCatalog(repo, self, work, inputs, declared);
  /** 按文件身份去重以排除 Windows 大小写别名。 */
  const identities = paths => new Set(paths.map(path => fileIdentityKey(repo, path)));
  const sources = identities(inputs), explicit = identities(declared);
  if (route && route.action !== 'assess-only') for (const [key, node] of catalog) {
    // 显式依赖（含跨栈）仍须核对，旧版项目的同名对象不自动参与本轮。
    if (!sources.has(key) && !explicit.has(key) && !sameSharedBaseline(repo, work, node.work)) catalog.delete(key);
  }
  const consumers = indexPeers(repo, work, catalog, keys, sources, explicit, route, records);
  expandPeers(self, catalog, consumers, actions, Boolean(route && route.action !== 'assess-only'));
  const result = [];
  for (const { path, work: other, links, groupIds, inputError, documents } of catalog.values()) {
    if (!links.size) continue;
    if (inputError) throw inputError;
    result.push({
      workItemPath: path, workItemId: other.workItemId, workItemType: other.workItemType, stack: other.stack,
      ...(other.visual && { objectId: other.visual.objectId }), relations: [...links], groupIds: groupIds ?? [],
      ...(documents && { documents }),
      revision: other.revision ?? 0,
    });
  }
  return result.sort((a, b) => a.workItemPath.localeCompare(b.workItemPath, 'en'));
}
