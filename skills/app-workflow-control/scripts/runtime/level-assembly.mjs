import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { productionIdentity, validateProductionScope } from './production-scope.mjs';

/** 检查对象和已允许字段，防止拼写错误让缺失项被忽略。 */
function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkflowError(`${label}必须是对象`);
  for (const name of Object.keys(value)) if (!allowed.includes(name)) throw new WorkflowError(`${label}包含未知字段：${name}`);
}

/** 要求实际非空的方案说明。 */
function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowError(`${label}必须为非空文字`);
}

/** 资源和正式入口不能指向项目工具、临时制作或审阅资料。 */
export function formalLevelPath(repo, path, label) {
  const value = repoPath(repo, path, label).relative;
  if (/^(?:\.agents|\.git|\.workflow-control|evidence|output\/intermediate|output\/candidates)(?:\/|$)/i.test(value)) {
    throw new WorkflowError(`${label}必须指向正式项目路径`);
  }
  return value;
}

/** 只对本次初始化的游戏世界执行装配合同，历史工作项保留其冻结合同。 */
export function requiresLevelAssembly(work) {
  return work.visual?.levelAssemblyRequired === true;
}

/** 在 V1 方案中记录玩法所需部件和真实装配入口。 */
export function validateLevelAssemblyPlan(repo, work, plan, { historical = false } = {}) {
  if (!requiresLevelAssembly(work)) return;
  const assembly = plan.levelAssembly;
  fields(assembly, ['scope', 'assemblySource', 'entryPath', 'representativeLevelId', 'parts', 'reason'], 'levelAssembly');
  if (!['assembly', 'unchanged'].includes(assembly.scope)) throw new WorkflowError('levelAssembly.scope 必须声明 assembly 或 unchanged');
  const entry = formalLevelPath(repo, assembly.entryPath, '关卡正式入口');
  const production = validateProductionScope(repo, work);
  const content = production?.batch?.levelContent;
  if (assembly.scope === 'unchanged') {
    // 后续独立场景没有本宿主的已验收入口，不能借用首关或其他装配方式的入口。
    if (production?.levelPlans.get(work.productionBatchId)?.requiresAssembly) {
      throw new WorkflowError('首关和新关卡场景须交付正式装配入口及可复用部件');
    }
    text(assembly.reason, 'levelAssembly.reason');
    if (!historical && !['V3', 'V4'].includes(work.visual.stage)) requireFile(repo, entry, '既有关卡正式入口');
    if (assembly.parts !== undefined || assembly.assemblySource !== undefined || assembly.representativeLevelId !== undefined) throw new WorkflowError('unchanged 不接受新装配字段');
    return;
  }
  if (!['editor', 'level-data', 'mixed'].includes(assembly.assemblySource)) throw new WorkflowError('levelAssembly.assemblySource 无效');
  text(assembly.representativeLevelId, 'levelAssembly.representativeLevelId');
  if (content) {
    if (!content.levelIds.includes(assembly.representativeLevelId)) throw new WorkflowError('代表关卡必须属于本批 levelIds');
    // 编辑工具是制关手段。用引擎工具导出数据时，正式入口仍按数据实际装配方式核对。
    const sources = { configured: ['level-data', 'mixed'], generated: ['level-data', 'mixed'], bespoke: ['editor', 'mixed'], mixed: ['mixed'] };
    if (!sources[content.mode].includes(assembly.assemblySource)) throw new WorkflowError('关卡装配来源与本批生产模式不一致');
  }
  if (!Array.isArray(assembly.parts) || !assembly.parts.length) throw new WorkflowError('levelAssembly.parts 必须声明实际部件');
  const ids = new Set();
  for (const part of assembly.parts) {
    fields(part, ['partId', 'kind', 'purpose', 'constraints'], '关卡部件');
    text(part.partId, 'partId'); text(part.purpose, 'purpose'); text(part.constraints, 'constraints');
    if (!['reusable', 'unique', 'decoration'].includes(part.kind) || ids.has(part.partId)) throw new WorkflowError('关卡部件类型无效或 partId 重复');
    ids.add(part.partId);
  }
}

/** V2 交接必须逐项消费 V1 部件，绑定同一冻结方案与实际素材来源。 */
export function assertLevelAssemblyHandoff(repo, work, plan, { historical = false, verifyOutputs = false } = {}) {
  if (!requiresLevelAssembly(work)) return;
  if (plan.levelAssembly.scope === 'unchanged') {
    if (work.visual.levelAssemblyRef || work.visual.levelAssemblySnapshotRef) throw new WorkflowError('装配未变化时不能绑定新的关卡装配交接');
    if (!historical) requireFile(repo, plan.levelAssembly.entryPath, '既有关卡正式入口');
    return;
  }
  const handoffPath = productionIdentity(repo, work.visual.levelAssemblyRef, 'V2 关卡装配交接');
  const handoff = readJson(repo, handoffPath, 'V2 关卡装配交接');
  fields(handoff, ['schemaVersion', 'workItemId', 'objectId', 'modulePlanRef', 'bindings', 'placements'], '关卡装配交接');
  const source = handoff.modulePlanRef;
  if (handoff.schemaVersion !== '1.0' || handoff.workItemId !== work.workItemId || handoff.objectId !== work.visual.objectId
    || !source?.path || source.sha256 !== work.visual.modulePlanRef.sha256
    || fileIdentityKey(repo, source.path) !== fileIdentityKey(repo, work.visual.modulePlanRef.path)) {
    throw new WorkflowError('关卡装配交接必须绑定同一 V1 模块方案');
  }
  productionIdentity(repo, source, '关卡装配 V1 方案');
  // HUD 局部返工保留世界交接快照，回到 V2 时也要继续校验其身份。
  if (work.visual.levelAssemblySnapshotRef || ['V3', 'V4'].includes(work.visual.stage)) {
    const snapshotPath = productionIdentity(repo, work.visual.levelAssemblySnapshotRef, 'V2 关卡交接冻结记录');
    const snapshot = readJson(repo, snapshotPath, 'V2 关卡交接冻结记录');
    if (snapshot.visualStage !== 'V2' || snapshot.levelAssemblyWorkItemId !== work.workItemId || snapshot.levelAssemblyObjectId !== work.visual.objectId
      || snapshot.levelAssemblyRef?.sha256 !== work.visual.levelAssemblyRef.sha256
      || fileIdentityKey(repo, snapshot.levelAssemblyRef?.path) !== fileIdentityKey(repo, work.visual.levelAssemblyRef.path)) {
      throw new WorkflowError('V2 关卡装配交接已变化，须返回 V2');
    }
  }
  const parts = new Set(plan.levelAssembly.parts.map(({ partId }) => partId));
  const bound = new Set();
  const assets = new Map();
  if (!Array.isArray(handoff.bindings)) throw new WorkflowError('关卡装配交接缺少 bindings');
  for (const binding of handoff.bindings) {
    fields(binding, ['partId', 'assetId', 'source', 'resourcePath', 'consumerPath'], '关卡部件绑定');
    text(binding.assetId, 'assetId');
    if (!parts.has(binding.partId) || bound.has(binding.partId)) throw new WorkflowError('关卡部件绑定未知或重复');
    if (!['reuse', 'produce', 'native'].includes(binding.source)) throw new WorkflowError('关卡部件来源无效');
    const resource = formalLevelPath(repo, binding.resourcePath, '关卡部件资源');
    formalLevelPath(repo, binding.consumerPath, '关卡部件消费者');
    const identity = { path: fileIdentityKey(repo, resource), source: binding.source };
    const previous = assets.get(binding.assetId);
    if (previous && (previous.path !== identity.path || previous.source !== identity.source)) throw new WorkflowError('同一 assetId 的资源路径和来源必须一致');
    assets.set(binding.assetId, identity);
    if (!historical && (binding.source === 'reuse' || verifyOutputs)) requireFile(repo, resource, '关卡部件资源');
    if (!historical && verifyOutputs) requireFile(repo, binding.consumerPath, '关卡部件消费者');
    bound.add(binding.partId);
  }
  if (bound.size !== parts.size) throw new WorkflowError('V2 关卡部件绑定遗漏 V1 声明部件');
  if (!historical && verifyOutputs) requireFile(repo, plan.levelAssembly.entryPath, '关卡正式入口');
  if (handoff.placements !== undefined) {
    if (!Array.isArray(handoff.placements)) throw new WorkflowError('关卡 placement 必须为数组');
    const placements = new Set();
    for (const placement of handoff.placements) {
      fields(placement, ['placementId', 'partId'], '关卡实例');
      text(placement.placementId, 'placementId');
      if (placements.has(placement.placementId) || !parts.has(placement.partId)) throw new WorkflowError('关卡实例重复或引用未知部件');
      placements.add(placement.placementId);
    }
  }
}

/** V1 至 V2 返工时使旧交接失效，历史文件保留供追溯。 */
export function invalidateLevelAssembly(work, invalidatedRefs, affectedScope) {
  if (!work.visual || !['V1', 'V2'].includes(work.visual.stage)) return;
  const scope = affectedScope.startsWith('stage:') ? affectedScope.slice('stage:'.length) : affectedScope;
  if (['implementation', 'engineering'].includes(scope) || /^hud:V[2-4]$/i.test(affectedScope)) return;
  if (!['commercial-initiation', 'requirements', 'requirements-scope', 'global-baseline', 'function'].includes(scope)
    && !/^visual(?::V[1-3])?$/i.test(affectedScope) && !affectedScope.startsWith('scene:')) return;
  for (const key of ['levelAssemblyRef', 'levelAssemblySnapshotRef']) {
    if (work.visual[key]?.path) invalidatedRefs.push({ path: work.visual[key].path, state: 'V2' });
    delete work.visual[key];
  }
}
