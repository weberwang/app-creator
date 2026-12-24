import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { readAppWorkshop } from './app-workshop-state.mjs';
import { VISUAL_STAGES } from './constants.mjs';
import { dependencyPath } from './feature-dependencies.mjs';
import { affectedEntityUse } from './entity-difference.mjs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { listGenericWorkshopReviewResults } from './stage5-review-tools.mjs';
import { loadWork } from './workflow.mjs';
import { affectedNodes, nodeRefs, reviewNodes } from './workshop-review-dependencies.mjs';

/** 历史和失效记录只用于追溯，不能把它们变成下一轮的输入。 */
const HISTORY = new Set(['transitionHistory', 'invalidatedRefs', 'returnRecord', 'blockedRecord', 'history', 'archive', 'moduleRevision', 'moduleChanges']);
/** 依赖按首次实际使用的环节归属，不能将全局画风的变化扩大到模块功能。 */
const VISUAL_INPUTS = new Map([
  ['V1', ['gameProjectRef', 'productProjectRef', 'productionDependencies', 'functionDependencies',
    'modulePlanRef', 'moduleIncrementRef', 'modulePlanDecisionRef', 'functionBaselineRef', 'spaceApprovalRef', 'blockoutRunRef']],
  ['V2', ['foundationVisualRef', 'globalVisualBaselineRef', 'visualResearchRef', 'displayPlanDraftRef',
    'displayPlanReviewRef', 'moduleDesignRef', 'moduleDesignReviewRef', 'versionDesignSnapshotRef',
    'targetProgressRef', 'designDecisionRef', 'reviewManifestRef',
    'coverageRef', 'sceneDesignRef', 'directionApprovalRef', 'productionGroupsRef', 'V2',
    'levelAssemblyRef', 'levelAssemblySnapshotRef', 'modelProductionBasisRef', 'modelSpecRef',
    'assetReviewRef', 'modelBaselineRef', 'sampleRef']],
  ['V3', ['moduleRuntimeRef', 'moduleRunRef', 'moduleVerificationRef', 'integrationEvidenceRef', 'formalRunRef', 'implementationPackageRef', 'evidenceRef']],
  ['V4', ['moduleAcceptanceRef']],
].flatMap(([stage, names]) => names.map((name) => [name, stage])));

/** 路径以控制器的项目内身份比较，跨模块功能依赖允许等效的相对写法。 */
function referenceKey(repo, path) {
  if (typeof path !== 'string' || !path) return;
  try {
    return fileIdentityKey(repo, /\\|(?:^|\/)\.{1,2}\//.test(path) ? dependencyPath(repo, path) : path);
  } catch { return undefined; }
}

/** 每次预览独立读盘。只展开仍匹配冻结摘要的 JSON，不把旧路径下的新内容当作旧依据。 */
function referenceReader(repo) {
  const cache = new Map();
  const identities = new Map();
  let bytesRead = 0;
  /** 同一份清单会在多个模块和批次引用相同文件。只复用本轮索引键，不能合并不同摘要、阶段或消费者。 */
  function keyFor(path) {
    if (identities.has(path)) return identities.get(path);
    const key = referenceKey(repo, path);
    if (key) identities.set(path, key);
    return key;
  }
  /** 打开文件前仍通过 repoPath 核对项目边界，逐条检查冻结摘要。 */
  function read(key, sha256) {
    if (!key) throw new WorkflowError('审阅清单路径无效，请核对当前工作项。');
    if (!key.endsWith('.json') || key.startsWith('.workflow-control/review-history/')) return;
    if (!cache.has(key)) {
      const file = repoPath(repo, key).absolute;
      const stat = existsSync(file) && lstatSync(file);
      if (!stat || !stat.isFile()) return;
      bytesRead += stat.size;
      if (cache.size >= 4000 || bytesRead > 128 * 1024 * 1024) {
        throw new WorkflowError('审阅依赖超出核对范围，请先整理当前工作项的有效引用。');
      }
      const bytes = readFileSync(file);
      let record;
      try { record = JSON.parse(bytes.toString('utf8')); } catch { /* 非结构化材料不能推导更深的依赖。 */ }
      cache.set(key, { record, digest: createHash('sha256').update(bytes).digest('hex') });
    }
    const entry = cache.get(key);
    if (!sha256 || sha256 === entry.digest) return entry.record;
  }
  return { keyFor, read };
}

/** 为一个工作项登记活动依赖。遇到另一个工作项时只连边，绝不展开对方的全部输入。 */
function indexConsumer(repo, node, workKeys, { keyFor, read }, register) {
  const { work } = node;
  const closed = new Set(Array.isArray(work.invalidatedRefs) ? work.invalidatedRefs.map((ref) => keyFor(ref?.path)) : []);
  const visited = new Set();
  const activeDecisions = new Map();
  const pending = [{ value: work, stage: work.visual?.stage ?? work.moduleStage ?? work.stageId }];
  const final = work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final';
  // 未冻结的活动卡只核对其真实清单和明确引用。共享另一张卡的输入不构成上下游关系。
  for (const row of node.frozenOnly ? [] : listGenericWorkshopReviewResults(repo, node.workItemPath, work, { dependenciesOnly: true })) {
    const stage = work.visual || work.moduleStage ? row.visualStage : work.stageId;
    const manifest = read(keyFor(row.manifestRef.path), row.manifestRef.sha256);
    if (row.decisionRef) activeDecisions.set(keyFor(row.decisionRef.path), row.decisionRef.sha256);
    pending.push({ value: manifest, stage, row });
    if (row.decompositionDecisionRef) pending.push({ value: row.decompositionDecisionRef, stage, row });
  }

  /** 外部工作项、全局数据合同和普通材料分别登记，避免同一个基础工程的两个领域互相传播。 */
  function link(path, stage, sha256, row, kind, entity) {
    const key = keyFor(path);
    if (!key || closed.has(key)) return;
    if (workKeys.has(key) || key.startsWith('.workflow-control/work-items/')) {
      // 文件清单、输出目录中的路径可能只是索引。完整冻结文件、正式工作项引用和受保护操作仍逐项核对。
      if (!kind && !sha256 && !node.deletion && !final && work.workItemType !== 'RELEASE' && !work.action?.approval) return;
      if (workKeys.has(key) && key !== node.key) register((kind ?? 'file') + ':' + key, { node, stage, sha256, row, entity });
      return;
    }
    register('ref:' + key, { node, stage, sha256, row });
    if (row) return;
    // 本项冻结了活动卡时，其清单已经按卡建边。再沿决定读回清单会把同一输入误报成整项的直接依赖。
    if (!node.deletion && activeDecisions.has(key) && (!sha256 || sha256 === activeDecisions.get(key))) return;
    const identity = JSON.stringify([key, sha256, stage]);
    if (visited.has(identity)) return;
    visited.add(identity);
    const record = read(key, sha256);
    if (record && (!record.projectId || record.projectId === work.projectId)
      && (!record.stack || record.stack === work.stack)) pending.push({ value: record, stage });
  }

  // 明确使用队列，防止相互引用的冻结清单形成无限递归。
  for (let i = 0; i < pending.length; i++) {
    const { value, stage, row, field } = pending[i];
    if (!value || typeof value !== 'object') continue;
    if (typeof value.path === 'string') {
      // 功能依赖和未冻结的生产依赖允许只登记工作项路径。
      const typed = field === 'workItemRef' || field === 'sourceWorkItemRef';
      link(value.path, stage, value.sha256, row, typed ? 'file' : undefined);
    }
    for (const [name, item] of Object.entries(value)) {
      if (HISTORY.has(name) || item == null) continue;
      if (name === 'userMessageRef' && typeof item === 'string') register('message:' + item, { node, stage, row });
      if (name === 'foundationWorkItemPath') {
        // 全局数据仅以来源工作项和已用实体登记；视觉引用则沿各模块实际采用的清单和基线核对。
        if (Array.isArray(value.records)) {
          for (const record of value.records) link(item, work.visual || work.moduleStage ? 'V1' : stage, undefined, row, 'data', record);
        }
        continue;
      }
      // 共用的生产范围会列出全部模块，只有最终验收要求这些对象全部交付。
      if (name === 'workItemPaths' && final && Array.isArray(item)) {
        for (const path of item) link(path, stage, undefined, row);
      }
      if (name === 'workItemPath') {
        // 清单上的工作项路径通常只标识签发方。共享实体按来源的实际验收生效，删除时还须保留全部路径关系。
        if (field === 'moduleData') link(item, stage, undefined, row, 'file', value);
        else link(item, stage, undefined, row);
        continue;
      }
      if (typeof item === 'string' && (['targetRef', 'resultPath', 'outputFile'].includes(name)
        || (name.endsWith('Ref') && item.endsWith('.json')))) link(item, stage, undefined, row);
      if (name === 'files' && Array.isArray(item)) {
        for (const path of item) if (typeof path === 'string') link(path, stage, undefined, row);
      }
      if (typeof item !== 'object') continue;
      // 项目引用冻结的是生产基线，重审中的工作项文件变化不代表生产输入已变。只延后同一绑定，决定、阶段稿及完整文件依赖仍单独追踪。
      if (node.projectKey && (name === 'gameProjectRef' || name === 'productProjectRef')
        && work.workItemType !== 'RELEASE' && !work.action?.approval && keyFor(item.path) === node.projectKey
        && keyFor(work[name]?.path) === node.projectKey && /^[a-f0-9]{64}$/.test(item.sha256) && item.sha256 === work[name].sha256) {
        node.checkBaseline = true;
        continue;
      }
      // 视觉复用已经逐项登记继承的批准，来源后续运行验收变化不影响继承的旧设计。
      if (!node.deletion && name === 'sourceWorkItemRef' && Array.isArray(value.inheritedReviews)) continue;
      const next = (work.visual || work.moduleStage) && !row ? VISUAL_INPUTS.get(name) ?? stage : stage;
      pending.push({ value: item, stage: next, row, field: Array.isArray(value) ? field : name });
    }
  }
}

/** 删除会使来源路径消失，已继承的稿件和挂载在宿主上的显示层也要核对。 */
export function workItemConsumers(repo, files) {
  const nodes = [...files].filter(([, entry]) => entry.work).map(([workItemPath, { work }]) => ({
    workItemPath, work, key: fileIdentityKey(repo, workItemPath), deletion: true,
  }));
  const keys = new Map(nodes.map(node => [node.key, node.workItemPath]));
  const consumers = new Map(nodes.map(node => [node.workItemPath, new Set()]));
  const reader = referenceReader(repo);
  for (const node of nodes) {
    indexConsumer(repo, node, keys, reader, identity => {
      if (!identity.startsWith('file:') && !identity.startsWith('data:')) return;
      consumers.get(keys.get(identity.slice(5)))?.add(node.workItemPath);
    });
    const host = node.work.visual?.hostId;
    if (!host) continue;
    for (const source of nodes) {
      if (source !== node && source.work.projectId === node.work.projectId && source.work.stack === node.work.stack
        && (source.work.visual?.objectId === host || source.work.workItemId === host)) {
        consumers.get(source.workItemPath).add(node.workItemPath);
      }
    }
  }
  return consumers;
}

/** 本项仅查当前冻结依据。跨项依赖由反向索引单独处理，历史引用不能迫使源工作项返工。 */
export function isReviewFrozen(repo, workItemPath, work, rows) {
  const refs = rows.flatMap(nodeRefs);
  if (!refs.length) return false;
  const key = fileIdentityKey(repo, workItemPath);
  const targets = new Map(refs.map((ref) => ['ref:' + referenceKey(repo, ref.path), ref.sha256]));
  for (const ref of refs) if (ref.userMessageRef) targets.set('message:' + ref.userMessageRef, undefined);
  let found = false;
  indexConsumer(repo, { work, workItemPath, key, frozenOnly: true }, new Set([key]), referenceReader(repo), (identity, edge) => {
    const expected = targets.get(identity);
    if (targets.has(identity) && (!expected || !edge.sha256 || expected === edge.sha256)) found = true;
  });
  return found;
}

/** 与重置执行共用同项下游规则，只传播失效的签发决定，不把卡片清单的共同输入误判为依赖。 */
function decisionOutputs(repo, node, row) {
  const { work, workItemPath, targetStage } = node;
  node.cards ??= reviewNodes(repo, workItemPath, work, { dependenciesOnly: true });
  if (row) {
    const root = node.cards.find((item) => item.id === row.id && item.fingerprint === row.fingerprint);
    if (!root) throw new WorkflowError('审阅清单已变化，请重新预览。');
    return affectedNodes(repo, node.cards, root).flatMap(nodeRefs);
  }
  if (!node.wholeItem) {
    // 命中了具体卡片，即使已执行也只传播这些卡的失效决定。V4 必须重新核对本轮运行证据。
    const roots = node.cards.filter(card => node.reviewIds.has(card.id) || card.visualStage === 'V4');
    node.rewindReviewIds = roots.map(card => card.id).sort();
    return [...new Set(roots.flatMap(root => affectedNodes(repo, node.cards, root)))].flatMap(nodeRefs);
  }
  return node.cards.filter((item) => (!work.visual && !work.moduleStage) || VISUAL_STAGES.indexOf(item.visualStage) >= VISUAL_STAGES.indexOf(targetStage))
    .flatMap(nodeRefs);
}

/** 工作项回退后，固定了其执行包或验收输出的集成任务也需要重验，普通输入不得反向传播。 */
function affectedOutputs(repo, node) {
  const { work, targetStage: stage } = node;
  const refs = [work.implementationPackageRef, work.evidenceRef, work.integrationEvidenceRef, work.moduleRunRef,
    work.moduleVerificationRef, work.moduleAcceptanceRef, work.visual?.moduleRuntimeRef];
  if (stage === 'V1') refs.push(work.visual?.functionBaselineRef, work.moduleIncrementRef, work.modulePlanDecisionRef);
  if (stage === 'V1' || stage === 'V2') refs.push(work.visual?.targetProgressRef, work.visual?.versionDesignSnapshotRef, work.productionGroupsRef);
  if (work.workItemType === 'FOUNDATION') refs.push(work.foundationVisualRef, work.globalVisualBaselineRef, work.globalDataRef);
  return refs.filter(Boolean).concat(decisionOutputs(repo, node));
}

/** 仅当前环节的活动卡可以单独撤销；已进入执行的非视觉模块也须重新登记方案。 */
function mustRewind(work, row, stage) {
  if (!row || ((work.visual || work.moduleStage) && stage !== (work.visual?.stage ?? work.moduleStage))) return true;
  if (['PASSED', 'COMPLETE', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING'].includes(work.globalState)) return true;
  return !work.visual && row.kind === 'module-plan' && !['PROPOSAL', 'REVIEW'].includes(work.globalState);
}

/** 先返回前置工作项，存在多条路径时取最早实际消费阶段，每项只回退一次。 */
function orderedConsumers(repo, nodes, origin) {
  const ordered = [];
  const visited = new Set([origin]);
  /** 互相引用的记录也只能处理一次，稳定顺序用于同一预览的再次核验。 */
  function add(node) {
    if (visited.has(node)) return;
    visited.add(node);
    for (const parent of node.parents) add(parent);
    const { workItemPath, targetStage, reason } = node;
    // 无关工作项的独立生产范围即使暂时缺失，也不应阻止本次重置。命中后必须完整验证。
    const work = loadWork(repo, workItemPath);
    if (work.projectId !== origin.work.projectId || work.stack !== origin.work.stack || JSON.stringify(work) !== JSON.stringify(node.work)) {
      throw new WorkflowError('工作项引用已变化，请重新预览。');
    }
    ordered.push({ workItemPath, work, targetStage, reason, ...(!node.rollback && { reviewIds: [...node.reviewIds].sort() }),
      ...(node.rewindReviewIds && !node.wholeItem && { rewindReviewIds: node.rewindReviewIds }) });
  }
  for (const node of nodes) if (node.targetStage) add(node);
  return ordered;
}

/** 从选定决定、消息及本次实际失效的材料出发，沿当前项目的真实消费链计算重置范围。 */
export function findReviewConsumers(repo, workItemPath, work, refs, warnings = [], retained = []) {
  if (!refs.length) return [];
  const origin = { key: fileIdentityKey(repo, workItemPath), work, workItemPath };
  const items = readAppWorkshop(repo, { workItemPath }).workItems
    .filter((item) => item.projectId === work.projectId && item.stack === work.stack && item.type !== 'PROJECT')
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const nodes = items.filter(({ path }) => fileIdentityKey(repo, path) !== origin.key)
    .map(({ path }) => ({ key: fileIdentityKey(repo, path), workItemPath: path, work: readJson(repo, path), parents: new Set() }));
  const keys = new Set([origin.key, ...nodes.map(({ key }) => key)]);
  const index = new Map();
  const reader = referenceReader(repo);
  /** 反向索引只在本次预览复用，确认时重新从工作项生成。 */
  function register(key, edge) {
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(edge);
  }
  for (const node of nodes) {
    if (work.workItemType === 'PROJECT') node.projectKey = origin.key;
    indexConsumer(repo, node, keys, reader, register);
  }

  const pending = [{ parent: origin, active: refs, rollback: refs.some((ref) => !ref?.entityId && referenceKey(repo, ref?.path) === origin.key) }];
  for (let i = 0; i < pending.length; i++) {
    const { parent, active, rollback } = pending[i];
    /** 更早的命中需要继续传递新增失效项；重复命中和引用环不重复入队。 */
    function propagate(key, sha256, change) {
      for (const edge of index.get(key) ?? []) {
        const { node, stage, row } = edge;
        // 单实体预览只沿同源且字段相交的消费关系传播；显式撤销整卡仍覆盖该卡所有引用。
        if (change?.entityId && (!edge.entity || !affectedEntityUse(change, edge.entity))) continue;
        // 本项的同层卡片已由 affectedNodes 覆盖，不能再次将它们加入跨项队列。
        if ((node === parent && (rollback || row)) || (sha256 && edge.sha256 && sha256 !== edge.sha256)) continue;
        if (parent !== node) node.parents.add(parent);
        const targetStage = (node.work.visual || node.work.moduleStage) && VISUAL_STAGES.indexOf(stage) > VISUAL_STAGES.indexOf((node.work.visual?.stage ?? node.work.moduleStage))
          ? (node.work.visual?.stage ?? node.work.moduleStage) : stage;
        const earlier = !node.targetStage || VISUAL_STAGES.indexOf(node.targetStage) > VISUAL_STAGES.indexOf(targetStage);
        if (earlier) {
          node.targetStage = targetStage;
          node.reason = '依赖工作项「' + parent.work.workItemId + '」的当前审阅或交付结果。';
        }
        const added = row && !node.reviewIds?.has(row.id);
        if (added) (node.reviewIds ??= new Set()).add(row.id);
        // 本项冻结了刚撤销的卡时，仍能确定撤卡根。外部输入直接命中整项或执行包则扩大为整项回退。
        const expand = !node.wholeItem && ((!row && parent !== node) || (row && !['V1', 'V2'].includes(row.visualStage)));
        if (expand) node.wholeItem = true;
        if (node.rollback || mustRewind(node.work, row, stage)) {
          if (!node.rollback || earlier || expand || (added && !node.wholeItem)) {
            pending.push({ parent: node, active: affectedOutputs(repo, node), rollback: true });
          }
          node.rollback = true;
        } else if (added) {
          // 继续跟踪本卡决定的消费者，若发现同工作项冻结引用，则升级为阶段回退。
          pending.push({ parent: node, active: decisionOutputs(repo, node, row) });
        }
      }
    }
    // 未改写来源工作项的单卡重置只传播所选决定；已回退的消费者则必然变更工作项身份。
    if (rollback && index.has('file:' + parent.key)) {
      // PROJECT 使用产品决定的组合摘要。其余工作项按当前文件摘要排除已经脱离本轮的旧批次。
      const digest = parent.work.workItemType === 'PROJECT' ? undefined
        : createHash('sha256').update(readFileSync(repoPath(repo, parent.workItemPath).absolute)).digest('hex');
      propagate('file:' + parent.key, digest);
    }
    for (const ref of active) {
      if (ref?.userMessageRef) propagate('message:' + ref.userMessageRef);
      const key = referenceKey(repo, ref?.path);
      if (!key) continue;
      if (!ref.entityId) propagate('ref:' + key, ref.sha256);
      else if (key === parent.key) propagate('file:' + parent.key, undefined, ref);
      if (parent.work.globalDataRef && key === referenceKey(repo, parent.work.globalDataRef.path)
        && (!ref.sha256 || ref.sha256 === parent.work.globalDataRef.sha256)) {
        propagate('data:' + parent.key, undefined, ref);
      }
    }
  }
  // 同一任务同时消费具体审阅时按真实依赖回退，不能把它列为保留项。
  const held = nodes.filter(node => node.checkBaseline && !node.targetStage);
  for (const { work, workItemPath } of held) {
    retained.push({ workItemId: work.workItemId, workItemPath, stage: work.visual?.stage ?? work.moduleStage ?? work.stageId,
      reason: '仅绑定项目生产基线，未直接使用本次撤销的决定或交付结果。重审后核对生产依据。' });
  }
  if (held.length) warnings.push('保留工作项「' + held.map(node => node.work.workItemId).join('」、「') + '」的进度和绑定。项目重审完成后核对生产依据，未变可直接继续。');
  return orderedConsumers(repo, nodes, origin);
}
