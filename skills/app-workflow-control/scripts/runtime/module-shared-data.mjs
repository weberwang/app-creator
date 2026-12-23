import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { assertFrozenFoundationData, assertSharedRecord, needsFoundationData } from './foundation-data.mjs';
import { assertGameProjectBinding } from './game-project.mjs';
import { moduleReviewEntities } from './module-entity-review.mjs';
import { assertFrozenModulePlan, assertModuleRuntime } from './module-stages.mjs';
import { assertProductProjectReady } from './product-stage-gates.mjs';
import { productionIdentity } from './production-scope.mjs';
import { sameFoundationProject } from './project-baseline-reuse.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { validateWork } from './validation.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';

/** 只有正式生产工作项才能提供阶段 5 的共享定义。 */
const moduleTypes = ['MODULE', 'PAGE', 'DISPLAY_LAYER', 'SCENE'];

/** 同一项目和栈内仍可能有不同的已批准方案，独立增量只能与同样未绑定基线的模块共享。 */
export function sameSharedBaseline(repo, work, source) {
  // 只有阶段 4 的实体允许按基础工程绑定复用，模块之间仍须逐项核对完整生产版本。
  if (source?.workItemType === 'FOUNDATION' && moduleTypes.includes(work.workItemType)) {
    return sameFoundationProject(repo, source, work);
  }
  return work.projectId === source?.projectId && work.stack === source?.stack
    && ['gameProjectRef', 'productProjectRef'].every(key => {
      const left = work[key], right = source[key];
      return (!left && !right) || Boolean(left?.path && right?.path && left.sha256 && left.sha256 === right.sha256
        && fileIdentityKey(repo, left.path) === fileIdentityKey(repo, right.path));
    });
}

/** 待审定义也保留名称，只有撤回或被取代后才允许重新登记。 */
function declarations(work) {
  if (work.moduleChanges === undefined) return [];
  if (!Array.isArray(work.moduleChanges)) throw new WorkflowError('模块增量记录无效', 'GLOBAL_DATA_REQUIRED');
  return work.moduleChanges.filter(row => row?.kind === 'shared-new' && ['pending', 'effective'].includes(row.status));
}

/** 登记和冻结时都要查重，避免两个工作项分别批准同名定义，或覆盖未直接引用的阶段 4 实体。 */
export function assertNewSharedIds(repo, work, ids, { creating = false } = {}) {
  const names = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || !id.trim() || id !== id.trim() || names.has(id)) {
      throw new WorkflowError(`新增共享实体 ID 缺失、重复或带空格：${id}`, 'GLOBAL_DATA_REQUIRED');
    }
    names.add(id);
  }
  if (!names.size) return;
  const self = getWorkSource(work);
  const sources = projectWorkItems(repo, work, ['FOUNDATION', ...moduleTypes]);
  // 自定义目录无法被全项目查重和需求汇总发现，不能作为共享实体的权威来源。
  const registered = creating ? self === `.workflow-control/work-items/${work.workItemId}.json`
    : self && sources.some(({ path }) => fileIdentityKey(repo, path) === fileIdentityKey(repo, self));
  if (!registered) {
    throw new WorkflowError('新增共享实体的工作项须登记在 .workflow-control/work-items 目录', 'GLOBAL_DATA_REQUIRED');
  }
  for (const { path, work: other } of sources) {
    if (fileIdentityKey(repo, path) === fileIdentityKey(repo, self) || !sameSharedBaseline(repo, work, other)) continue;
    if (needsFoundationData(other) && other.globalDataRef) {
      const { plan } = assertFrozenFoundationData(repo, other);
      const duplicate = plan.dataLayer.records.find(record => names.has(record.id));
      if (duplicate) throw new WorkflowError(`共享实体 ${duplicate.id} 已由阶段 4 定义，请沿用冻结引用`, 'GLOBAL_DATA_REQUIRED');
    } else {
      const duplicate = declarations(other).find(row => names.has(row.entityId));
      if (duplicate) throw new WorkflowError(`共享实体 ${duplicate.entityId} 已由模块 ${path} 登记`, 'GLOBAL_DATA_REQUIRED');
    }
  }
}

/** 定义必须在该方案内可追踪到验收条目；变更行只能声明共享范围，不能独立充当契约。 */
function sharedDefinitions(repo, work, plan, rows) {
  assertNewSharedIds(repo, work, rows.map(row => row.entityId));
  const layer = plan.dataLayer;
  if (!Array.isArray(layer?.records) || layer.noDataReason !== undefined) {
    throw new WorkflowError('新增共享实体须在 V1 dataLayer.records 提供完整定义', 'GLOBAL_DATA_REQUIRED');
  }
  const records = rows.map(({ entityId, consumers }) => {
    const matches = layer.records.filter(record => typeof record?.id === 'string' && record.id.trim() === entityId);
    if (matches.length !== 1 || matches[0].id !== entityId) {
      throw new WorkflowError(`新增共享实体 ${entityId} 须有唯一、同名的 V1 定义`, 'GLOBAL_DATA_REQUIRED');
    }
    const [record] = matches;
    assertSharedRecord(record);
    const { kind, id } = record.verification ?? {};
    if (!kind || !id || !plan.entries?.some(entry => entry.kind === kind && entry.id === id)) {
      throw new WorkflowError(`共享实体 ${entityId} 缺少已登记的 V1 验收条目`, 'GLOBAL_DATA_REQUIRED');
    }
    const registered = new Set(consumers.map(value => value.trim()));
    if (registered.size !== consumers.length || registered.size !== record.consumers.length
      || record.consumers.some(value => !registered.has(value.trim()))) {
      throw new WorkflowError(`共享实体 ${entityId} 的消费者与变更登记不一致`, 'GLOBAL_DATA_REQUIRED');
    }
    return record;
  });
  // 纯逻辑模块的合并审阅以工作项 ID 代替显示对象，摘要必须与审阅工具完全相同。
  const entities = moduleReviewEntities({ ...plan, objectId: plan.objectId ?? work.workItemId });
  const accepted = new Map();
  return records.map((record, index) => {
    const { id } = record;
    const { sha256 } = entities.get('record:' + id);
    const { status, acceptanceRef } = rows[index];
    // 后续功能即使重新通过 V1，也不能静默替换已共享的契约。一个验收批次只读一次原始冻结记录。
    if (status === 'effective') {
      const key = JSON.stringify(acceptanceRef);
      if (!accepted.has(key)) {
        const decision = readJson(repo, productionIdentity(repo, acceptanceRef, '共享实体首次验收'));
        const frozen = readJson(repo, productionIdentity(repo, decision.moduleRunRef, '共享实体首次验收冻结记录'));
        if (frozen.workItemId !== work.workItemId) throw new WorkflowError('共享实体首次验收来源不一致', 'GLOBAL_DATA_REQUIRED');
        accepted.set(key, new Map((frozen.sharedDefinitions ?? []).map(item => [item.id, item.sha256])));
      }
      if (accepted.get(key).get(id) !== sha256) {
        throw new WorkflowError(`共享实体 ${id} 与首次验收定义不一致，请按 global-data 复核冲突`, 'GLOBAL_DATA_REQUIRED');
      }
    }
    return { id, sha256, record };
  });
}

/** 运行冻结只记录实际声明的共享实体，不能把模块私有记录或消费方的引用纳入发布范围。 */
export function sharedDefinitionHashes(repo, work) {
  const rows = declarations(work);
  if (!rows.length) return;
  const ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
  const plan = readJson(repo, productionIdentity(repo, ref, 'V1 共享实体方案'));
  return sharedDefinitions(repo, work, plan, rows).map(({ id, sha256 }) => ({ id, sha256 }));
}

/** 仅发布已通过本轮人工验收且原始冻结依据仍有效的定义。历史复核不递归加载来源的下游依赖。 */
export function publishedModuleEntities(repo, work) {
  const rows = declarations(work).filter(row => row.status === 'effective');
  if (!rows.length || work.stageId !== 'scene-production' || !moduleTypes.includes(work.workItemType)
    || work.workflowMode === 'light' || work.visual?.designIntent === 'proposal'
    || (work.visual?.stage ?? work.moduleStage) !== 'V4' || !['PASSED', 'INTEGRATING', 'COMPLETE'].includes(work.globalState)) return [];
  validateWork(work, { repo });
  assertGameProjectBinding(repo, work);
  assertProductProjectReady(repo, work);
  assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
  assertModuleRuntime(repo, work, { historical: true });
  assertModuleDecision(repo, work, 'V4', 'runtime-acceptance', work.moduleAcceptanceRef);
  const plan = work.visual ? assertFrozenModulePlan(repo, work, undefined, { historical: true })
    : readJson(repo, productionIdentity(repo, work.modulePlanRef, 'V1 业务方案'), 'V1 业务方案');
  return sharedDefinitions(repo, work, plan, rows);
}

/** 同一来源只复核一次，引用只绑定该项的实体摘要，不把相邻实体的变化传播给本模块。 */
export function assertModuleSharedData(repo, work, plan) {
  const rows = declarations(work);
  const { moduleData, records, globalData } = plan.dataLayer ?? {};
  const used = new Set();
  if (rows.length) sharedDefinitions(repo, work, plan, rows);
  if (moduleData === undefined) return used;
  if (!Array.isArray(moduleData) || !moduleData.length) {
    throw new WorkflowError('V1 dataLayer.moduleData 须为非空数组，无引用时省略', 'GLOBAL_DATA_REQUIRED');
  }
  const sources = new Map();
  for (const ref of moduleData) {
    const { id, workItemPath, sha256 } = ref ?? {};
    if (typeof id !== 'string' || !id || id !== id.trim() || used.has(id)
      || typeof workItemPath !== 'string' || !workItemPath.trim()
      || Object.keys(ref).some(key => !['workItemPath', 'id', 'sha256'].includes(key))) {
      throw new WorkflowError('V1 模块共享引用须提供来源、唯一实体 ID 和实体摘要', 'GLOBAL_DATA_REQUIRED');
    }
    if ((Array.isArray(records) && records.some(record => typeof record?.id === 'string' && record.id.trim() === id))
      || (Array.isArray(globalData?.records) && globalData.records.some(record => record?.id === id))) {
      throw new WorkflowError(`共享引用 ${id} 与本地定义或全局引用冲突`, 'GLOBAL_DATA_REQUIRED');
    }
    const path = fileIdentityKey(repo, workItemPath);
    if (!sources.has(path)) {
      const source = bindWorkSource(readJson(repo, workItemPath, '阶段 5 共享实体来源'), workItemPath);
      if (source?.workItemId === work.workItemId || (getWorkSource(work) && fileIdentityKey(repo, getWorkSource(work)) === path)) {
        throw new WorkflowError('模块不能引用自身共享实体', 'GLOBAL_DATA_REQUIRED');
      }
      if (!sameSharedBaseline(repo, work, source)) {
        throw new WorkflowError('共享实体来源须为同项目、同技术栈且同一基线的模块', 'GLOBAL_DATA_REQUIRED');
      }
      sources.set(path, new Map(publishedModuleEntities(repo, source).map(entity => [entity.id, entity.sha256])));
    }
    const expected = sources.get(path).get(id);
    if (!expected) throw new WorkflowError(`共享实体 ${id} 尚未通过来源模块 V4 验收或未生效`, 'GLOBAL_DATA_REQUIRED');
    if (sha256 !== expected) throw new WorkflowError(`共享实体 ${id} 与来源模块冻结摘要不一致`, 'GLOBAL_DATA_REQUIRED');
    used.add(id);
  }
  return used;
}
