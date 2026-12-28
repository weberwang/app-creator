import { assertFirstLevelPath, describeLevelBatch, followsFirstLevel } from './level-authoring.mjs';
import { createHash } from 'node:crypto';
import { GAME_STACKS } from './constants.mjs';
import { currentGameContentPlan } from './game-project.mjs';
import { checkGameContentScope } from './game-content-plan.mjs';
import { gameContentProgress, matchesProductionSource, sameContentRef } from './game-content-status.mjs';
import { isWorld3D, world3dScopeIds } from './world3d-contract.mjs';
import { readFileSync } from 'node:fs';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
export { matchesProductionSource };

/** 核对引用的实际文件和字节身份；范围或证据变化必须重新冻结。 */
export function productionIdentity(repo, ref, label) {
  if (!ref || typeof ref.path !== 'string' || typeof ref.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256)) throw new WorkflowError(`${label}必须提供项目路径和小写 SHA-256`);
  const path = requireFile(repo, ref.path, label);
  const bytes = readFileSync(repoPath(repo, path, label).absolute);
  if (!bytes.length || createHash('sha256').update(bytes).digest('hex') !== ref.sha256) throw new WorkflowError(`${label}内容已变化或为空，必须重新冻结`);
  return path;
}

/** 要求身份及规则为非空文字，不接受占位的空对象。 */
function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowError(`${label}必须为非空字符串`);
}

/** 拒绝拼写错误的额外字段，避免遗漏范围被当作已核对。 */
function fields(value, allowed, label) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new WorkflowError(`${label}包含不支持字段：${key}`);
}

/** 校验非空且不重复的标识数组；允许空数组时显式指定。 */
function ids(value, label, { empty = false } = {}) {
  if (!Array.isArray(value) || (!empty && !value.length) || value.some((item) => typeof item !== 'string' || !item.trim()) || new Set(value).size !== value.length) throw new WorkflowError(`${label}必须是${empty ? '' : '非空'}且无重复的标识数组`);
  return value;
}

/** 按唯一标识建立索引，禁止用重复对象覆盖原有定义。 */
function index(items, key, label, { empty = false } = {}) {
  if (!Array.isArray(items) || (!empty && !items.length)) throw new WorkflowError(`${label}必须为${empty ? '' : '非空'}数组`);
  const result = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new WorkflowError(`${label}条目必须是对象`);
    text(item[key], `${label}.${key}`);
    if (result.has(item[key])) throw new WorkflowError(`${label}.${key}不得重复：${item[key]}`);
    result.set(item[key], item);
  }
  return result;
}

/** 首关按整个版本的逻辑关卡计数。可以经过多个实际场景，但不能让每个场景各交一关。 */
function validateLevelBatches(definition) {
  const { scope, objects, batches, steps, transitions, paths } = definition;
  const firstByScene = new Map();
  let firstId;
  const assigned = new Set();
  const plans = new Map();
  for (const batch of batches.values()) {
    const content = batch.levelContent;
    if (content === undefined) continue;
    const label = `关卡批次 ${batch.batchId}`;
    if (!GAME_STACKS.includes(scope.stack) || batch.objectIds.some(id => objects.get(id).workItemType !== 'SCENE')
      || (content?.kind !== 'content' && batch.objectIds.length !== 1)) {
      throw new WorkflowError(`${label} 须绑定游戏玩法场景，首关或场景制作只负责一个宿主`);
    }
    if (!content || typeof content !== 'object' || Array.isArray(content)) throw new WorkflowError(`${label}.levelContent 必须是对象`);
    fields(content, ['kind', 'mode', 'levelIds', 'caseId', 'editor'], label);
    if (!['first', 'scene', 'content'].includes(content.kind)) throw new WorkflowError(`${label} 的 kind 无效`);
    if (!['configured', 'generated', 'bespoke', 'mixed'].includes(content.mode)
      || (content.kind === 'content' && content.mode === 'bespoke')) throw new WorkflowError(`${label} 的生产模式与交付类型不符`);
    // 允许跨批复用同一条试玩路径，具体交付范围由关卡编号区分。
    const hasCase = batch.stepIds.some((id) => steps.get(id).caseId === content.caseId)
      || batch.transitionIds.some((id) => transitions.get(id).caseId === content.caseId)
      || batch.pathIds?.some((id) => paths.get(id).caseId === content.caseId);
    if (!hasCase) throw new WorkflowError(`${label}.caseId 未关联本批实际行为`);
    for (const id of ids(content.levelIds, `${label}.levelIds`)) {
      // 关卡身份限定在场景内。多场景任务只登记一次编号，逐个宿主检查是否重复交付。
      for (const scene of batch.objectIds) {
        const key = JSON.stringify([scene, id]);
        if (assigned.has(key)) throw new WorkflowError(`${label} 重复分配关卡 ${scene}/${id}`);
        assigned.add(key);
      }
    }
    if (content.kind === 'first') {
      const [scene] = batch.objectIds;
      if (content.levelIds.length !== 1 || (firstId !== undefined && content.levelIds[0] !== firstId)) {
        throw new WorkflowError('首关只能有一个关卡编号，所有首关场景须使用同一编号');
      }
      firstId = content.levelIds[0];
      firstByScene.set(scene, batch);
    }
  }
  if (!assigned.size) return plans;
  if (!firstByScene.size) throw new WorkflowError('关卡范围须先登记一个正式首关');
  for (const batch of batches.values()) {
    if (!batch.levelContent) continue;
    // 从依赖关系判断宿主是否已有正式制作来源，不按清单的排列顺序猜测关卡先后。
    const dependencies = new Set(batch.dependsOn);
    for (const id of dependencies) {
      for (const parent of batches.get(id).dependsOn ?? []) dependencies.add(parent);
    }
    plans.set(batch.batchId, describeLevelBatch(definition, batch, firstByScene.size, dependencies));
    if (!followsFirstLevel(batch)) continue;
    if (batch.levelContent.levelIds.includes(firstId)) throw new WorkflowError('后续关卡批次不得重复分配首关编号');
    // 间接依赖可以经后续正式场景或数据批次传递，不能只验收当前宿主而漏掉首关其余房间。
    for (const first of firstByScene.values()) {
      if (!dependencies.has(first.batchId)) throw new WorkflowError(`后续关卡批次 ${batch.batchId} 须依赖全部首关场景，缺少 ${first.batchId}`);
    }
  }
  assertFirstLevelPath(definition, firstByScene);
  return plans;
}

/** 纯数据扩关只能复用已交付的场景，首关和新增视觉均按 SCENE 制作与验收。 */
function validateLevelWork(batch, work) {
  if (!batch.levelContent) return;
  if (batch.levelContent.kind === 'content') {
    if (work.workItemType !== 'MODULE' || work.visual) throw new WorkflowError('纯关卡内容批次须使用非视觉 MODULE');
  } else if (work.workItemType !== 'SCENE' || work.visual?.objectId !== batch.objectIds[0]
    || work.visual.designIntent === 'proposal' || work.gameMount === 'hud') {
    throw new WorkflowError('首关和新增关卡场景须使用正式玩法 SCENE');
  }
}

/** 严格识别总范围及其业务状态、步骤、转移与开发批次关系。 */
export function validateProductionDefinition(scope, work) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope) || scope.schemaVersion !== '1.0') throw new WorkflowError('生产总范围版本无效');
  fields(scope, ['schemaVersion', 'scopeId', 'projectId', 'stack', 'objects', 'regions', 'states', 'steps', 'transitions', 'paths', 'batches', 'versionVisual'], '生产总范围');
  for (const key of ['scopeId', 'projectId', 'stack']) text(scope[key], `生产总范围.${key}`);
  if (scope.projectId !== work.projectId || scope.stack !== work.stack) throw new WorkflowError('生产总范围与工作项的项目或技术栈不匹配');
  if (scope.versionVisual !== undefined) {
    const visual = scope.versionVisual;
    if (!visual || typeof visual !== 'object' || Array.isArray(visual)) throw new WorkflowError('版本视觉范围必须是对象');
    fields(visual, ['workItemPaths'], '版本视觉范围');
    ids(visual.workItemPaths, '版本视觉范围.workItemPaths');
    for (const path of visual.workItemPaths) {
      if (typeof path !== 'string' || !path.trim() || path.includes('\\') || path.includes('\0') || path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..')) throw new WorkflowError('版本视觉路径必须是规范的项目相对路径');
    }
  }
  const objects = index(scope.objects, 'objectId', '生产对象');
  const regions = index(scope.regions ?? [], 'regionId', '生产区域', { empty: true });
  const states = index(scope.states, 'stateId', '业务状态');
  const steps = index(scope.steps, 'stepId', '业务步骤', { empty: true });
  const transitions = index(scope.transitions, 'transitionId', '状态转移', { empty: true });
  const paths = index(scope.paths ?? [], 'pathId', '业务路径', { empty: true });
  const batches = index(scope.batches, 'batchId', '生产批次');
  if (!steps.size && !transitions.size) throw new WorkflowError('生产总范围至少需要一个业务步骤或状态转移');

  for (const object of objects.values()) {
    fields(object, ['objectId', 'workItemType', 'targetIds', 'hostId', 'layerType'], `生产对象 ${object.objectId}`);
    if (!['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(object.workItemType)) throw new WorkflowError(`生产对象 ${object.objectId} 的类型无效`);
    if (object.workItemType === 'SCENE') ids(object.targetIds, `生产对象 ${object.objectId}.targetIds`);
    else if (object.targetIds !== undefined) throw new WorkflowError(`生产对象 ${object.objectId} 只有 SCENE 可声明多目标`);
    if (object.workItemType === 'DISPLAY_LAYER') {
      text(object.hostId, `生产对象 ${object.objectId}.hostId`);
      if (!['modal', 'popup', 'drawer', 'toast'].includes(object.layerType)) throw new WorkflowError(`生产对象 ${object.objectId} 的显示层类型无效`);
    } else if (object.hostId !== undefined || object.layerType !== undefined) throw new WorkflowError(`生产对象 ${object.objectId} 只有 DISPLAY_LAYER 可声明宿主和类型`);
  }
  for (const region of regions.values()) {
    fields(region, ['regionId', 'objectId', 'description'], `生产区域 ${region.regionId}`);
    if (!objects.has(region.objectId)) throw new WorkflowError(`生产区域 ${region.regionId} 引用了未知对象`);
    text(region.description, `生产区域 ${region.regionId}.description`);
  }
  const coveredRegions = new Set();
  for (const state of states.values()) {
    fields(state, ['stateId', 'objectId', 'description', 'regionIds'], `业务状态 ${state.stateId}`);
    if (!objects.has(state.objectId)) throw new WorkflowError(`业务状态 ${state.stateId} 引用了未知对象`);
    text(state.description, `业务状态 ${state.stateId}.description`);
    if (state.regionIds !== undefined) {
      ids(state.regionIds, `业务状态 ${state.stateId}.regionIds`, { empty: true });
      if (state.regionIds.some((id) => !regions.has(id) || regions.get(id).objectId !== state.objectId)) throw new WorkflowError(`业务状态 ${state.stateId} 引用了未知或不属于当前对象的区域`);
      state.regionIds.forEach((id) => coveredRegions.add(id));
    }
  }
  // 区域一旦列入总范围，必须与有业务覆盖的状态关联，避免被静默遗漏。
  for (const id of regions.keys()) if (!coveredRegions.has(id)) throw new WorkflowError(`生产区域 ${id} 未被任何业务状态覆盖`);
  const coveredStates = new Set();
  for (const step of steps.values()) {
    fields(step, ['stepId', 'objectIds', 'stateIds', 'precondition', 'action', 'expectedResult', 'caseId'], `业务步骤 ${step.stepId}`);
    ids(step.objectIds, `业务步骤 ${step.stepId}.objectIds`);
    ids(step.stateIds, `业务步骤 ${step.stepId}.stateIds`);
    if (step.objectIds.some((id) => !objects.has(id)) || step.stateIds.some((id) => !states.has(id) || !step.objectIds.includes(states.get(id).objectId))) throw new WorkflowError(`业务步骤 ${step.stepId} 引用了未知对象或不属于该对象的状态`);
    for (const key of ['precondition', 'action', 'expectedResult', 'caseId']) text(step[key], `业务步骤 ${step.stepId}.${key}`);
    step.stateIds.forEach((id) => coveredStates.add(id));
  }
  for (const transition of transitions.values()) {
    fields(transition, ['transitionId', 'fromStateId', 'toStateId', 'trigger', 'expectedResult', 'caseId'], `状态转移 ${transition.transitionId}`);
    if (!states.has(transition.fromStateId) || !states.has(transition.toStateId)) throw new WorkflowError(`状态转移 ${transition.transitionId} 引用了未知状态`);
    for (const key of ['trigger', 'expectedResult', 'caseId']) text(transition[key], `状态转移 ${transition.transitionId}.${key}`);
    coveredStates.add(transition.fromStateId); coveredStates.add(transition.toStateId);
  }
  for (const id of states.keys()) if (!coveredStates.has(id)) throw new WorkflowError(`业务状态 ${id} 未被任何步骤或转移覆盖`);
  for (const path of paths.values()) {
    fields(path, ['pathId', 'stepIds', 'caseId'], `业务路径 ${path.pathId}`);
    text(path.caseId, `业务路径 ${path.pathId}.caseId`);
    // 步骤重复可表达重试或回环；有序列表本身是需要验证的业务事实。
    if (!Array.isArray(path.stepIds) || !path.stepIds.length || path.stepIds.some((id) => typeof id !== 'string' || !steps.has(id))) throw new WorkflowError(`业务路径 ${path.pathId} 包含未知或空步骤`);
  }

  const seenObjects = new Set(); const seenSteps = new Set(); const seenTransitions = new Set(); const seenPaths = new Set();
  for (const batch of batches.values()) {
    fields(batch, ['batchId', 'objectIds', 'stepIds', 'transitionIds', 'pathIds', 'dependsOn', 'levelContent', 'contentIds', 'contentPlan', 'reviewGroup', 'collections'], `生产批次 ${batch.batchId}`);
    // 生产依赖与送审分组分别声明，关卡已有交付计划，不能借另一分组绕开它。
    if (batch.reviewGroup !== undefined) {
      text(batch.reviewGroup, 'reviewGroup');
      if (batch.levelContent || batch.reviewGroup !== batch.reviewGroup.trim() || batch.reviewGroup.length > 100) {
        throw new WorkflowError('reviewGroup 只适用于普通生产批次，最多 100 字且不得带首尾空白');
      }
    }
    if (batch.contentPlan !== undefined && (!work.gameProjectRef || !batch.contentIds)) {
      throw new WorkflowError('增量 contentPlan 必须绑定游戏项目和实际 contentIds');
    }
    if (batch.contentIds !== undefined) {
      if (!work.gameProjectRef) throw new WorkflowError('contentIds 仅用于已绑定阶段 3 技术方案的游戏批次');
      ids(batch.contentIds, `生产批次 ${batch.batchId}.contentIds`);
    }
    ids(batch.objectIds, `生产批次 ${batch.batchId}.objectIds`);
    ids(batch.stepIds, `生产批次 ${batch.batchId}.stepIds`, { empty: true });
    ids(batch.transitionIds, `生产批次 ${batch.batchId}.transitionIds`, { empty: true });
    if (!batch.stepIds.length && !batch.transitionIds.length) throw new WorkflowError(`生产批次 ${batch.batchId} 未声明业务步骤或转移`);
    if (batch.objectIds.some((id) => !objects.has(id))) throw new WorkflowError(`生产批次 ${batch.batchId} 引用了未知对象`);
    for (const id of batch.stepIds) {
      const step = steps.get(id);
      if (!step || step.objectIds.some((objectId) => !batch.objectIds.includes(objectId))) throw new WorkflowError(`生产批次 ${batch.batchId} 的步骤 ${id} 未绑定完整对象`);
      seenSteps.add(id);
    }
    for (const id of batch.transitionIds) {
      const transition = transitions.get(id);
      if (!transition || [states.get(transition.fromStateId).objectId, states.get(transition.toStateId).objectId].some((objectId) => !batch.objectIds.includes(objectId))) throw new WorkflowError(`生产批次 ${batch.batchId} 的状态转移 ${id} 未绑定完整对象`);
      seenTransitions.add(id);
    }
    if (batch.pathIds !== undefined) {
      ids(batch.pathIds, `生产批次 ${batch.batchId}.pathIds`, { empty: true });
      for (const id of batch.pathIds) {
        const path = paths.get(id);
        if (!path || path.stepIds.some((stepId) => !batch.stepIds.includes(stepId))) throw new WorkflowError(`生产批次 ${batch.batchId} 的业务路径 ${id} 未绑定完整步骤`);
        seenPaths.add(id);
      }
    }
    batch.objectIds.forEach((id) => seenObjects.add(id));
    if (batch.dependsOn !== undefined) {
      ids(batch.dependsOn, `生产批次 ${batch.batchId}.dependsOn`, { empty: true });
      if (batch.dependsOn.some((id) => !batches.has(id) || id === batch.batchId)) throw new WorkflowError(`生产批次 ${batch.batchId} 引用了未知或自身依赖`);
    }
  }
  for (const id of objects.keys()) if (!seenObjects.has(id)) throw new WorkflowError(`生产对象 ${id} 未列入任何批次`);
  for (const id of steps.keys()) if (!seenSteps.has(id)) throw new WorkflowError(`业务步骤 ${id} 未列入任何批次`);
  for (const id of transitions.keys()) if (!seenTransitions.has(id)) throw new WorkflowError(`状态转移 ${id} 未列入任何批次`);
  for (const id of paths.keys()) if (!seenPaths.has(id)) throw new WorkflowError(`业务路径 ${id} 未列入任何批次`);
  const visited = new Set(); const visiting = new Set();
  /** 批次依赖描述开发顺序；循环会使执行永远无法收敛。 */
  function visit(id) {
    if (visiting.has(id)) throw new WorkflowError(`生产批次依赖存在循环：${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of batches.get(id).dependsOn ?? []) visit(dependency);
    visiting.delete(id); visited.add(id);
  }
  for (const id of batches.keys()) visit(id);
  const result = { scope, objects, regions, states, steps, transitions, paths, batches };
  if (scope.batches.some(batch => batch.collections !== undefined)) {
    if (work.gameProjectRef) throw new WorkflowError('已登记游戏须沿用内容扩展规划，不得另填 collections');
    Object.assign(result, collectStaticContent(result));
  }
  result.levelPlans = validateLevelBatches(result);
  return result;
}

/** 将各批静态内容映射到真实验收用例。数量只代表纳入范围，不能推断为已验收或用户已确认完整。 */
function collectStaticContent({ batches, steps, transitions, paths }) {
  const contentPlan = new Map(), categories = new Map(), assigned = new Set();
  for (const batch of batches.values()) {
    if (batch.collections === undefined) continue;
    const rows = index(batch.collections, 'category', '静态内容集合');
    const validCases = new Set([...batch.stepIds.map(id => steps.get(id).caseId),
      ...batch.transitionIds.map(id => transitions.get(id).caseId), ...(batch.pathIds ?? []).map(id => paths.get(id).caseId)]);
    const cases = new Map();
    for (const [category, row] of rows) {
      fields(row, ['category', 'minimum', 'mode', 'source', 'itemIds', 'caseId'], '静态内容集合');
      text(row.source, '内容来源');
      text(row.caseId, '内容验收用例');
      if (!validCases.has(row.caseId)) throw new WorkflowError(`集合 ${category} 未绑定本批验收用例`);
      if (!['fixed', 'expandable'].includes(row.mode) || !Number.isSafeInteger(row.minimum) || row.minimum < 0) {
        throw new WorkflowError('内容集合须指定 fixed 或 expandable，最低数量须为非负整数');
      }
      const total = categories.get(category) ?? { category, mode: row.mode, minimum: row.minimum, count: 0 };
      if (total.mode !== row.mode || total.minimum !== row.minimum) throw new WorkflowError(`集合 ${category} 的跨批规模或扩充方式冲突`);
      const covered = cases.get(row.caseId) ?? new Set();
      for (const id of ids(row.itemIds, '内容编号')) {
        if (assigned.has(id)) throw new WorkflowError(`内容编号重复分配：${id}`);
        assigned.add(id);
        total.count++;
        covered.add(id);
      }
      cases.set(row.caseId, covered);
      categories.set(category, total);
    }
    contentPlan.set(batch.batchId, { cases });
  }
  return { contentPlan, collections: [...categories.values()] };
}

/** 正式场景在首关验收后才细化时，可追加本批对象与行为，原版已经确认的条目始终只读。 */
const sceneSections = ['objects', 'regions', 'states', 'steps', 'transitions', 'paths'];

/** 同名对象、状态或批次由合并后的全范围校验拒绝，不能通过扩关悄悄改写旧场景。 */
function appendSceneSections(scope, layer) {
  const result = { ...scope };
  for (const key of sceneSections) {
    if (layer[key] === undefined) continue;
    if (!Array.isArray(layer[key]) || (['objects', 'states'].includes(key) && !layer[key].length)) {
      throw new WorkflowError('扩关范围的 ' + key + ' 须为有效数组');
    }
    result[key] = [...(scope[key] ?? []), ...layer[key]];
  }
  if (layer.versionVisual !== undefined) {
    // 只有已登记整版视觉来源的工程需要补路径，不能用增量在旧版上开启另一套工作项清单。
    if (!scope.versionVisual || !layer.versionVisual || typeof layer.versionVisual !== 'object') {
      throw new WorkflowError('扩关只能向已有版本视觉范围追加来源');
    }
    fields(layer.versionVisual, ['workItemPaths'], '扩关视觉范围');
    const added = ids(layer.versionVisual.workItemPaths, '扩关视觉来源');
    result.versionVisual = { workItemPaths: [...scope.versionVisual.workItemPaths, ...added] };
  }
  return result;
}

/** 增量文件决定交付边界，不能手填批次列表把前批验收或别组的关卡纳入本轮。 */
function validateDeliveryPlan({ deliveryPlan: plan, batches }, deliveryIds) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new WorkflowError('deliveryPlan 必须是对象');
  fields(plan, ['deliveryId', 'productionType', 'workload', 'risk', 'sharedCapabilities', 'newCapabilities',
    'groupingReason', 'representativeLevels'], 'deliveryPlan');
  text(plan.deliveryId, 'deliveryId');
  if (!/^[\p{L}\p{N}_][\p{L}\p{N}_.:-]*$/u.test(plan.deliveryId)) throw new WorkflowError('deliveryId 编号无效');
  if (deliveryIds.has(plan.deliveryId)) throw new WorkflowError(`交付批次 deliveryId 重复：${plan.deliveryId}`);
  deliveryIds.add(plan.deliveryId);
  text(plan.groupingReason, 'groupingReason');
  if (!['data', 'light-mechanism', 'assembly', 'bespoke', 'complex'].includes(plan.productionType)) {
    throw new WorkflowError('交付批次 productionType 无效');
  }
  if (!['low', 'medium', 'high'].includes(plan.risk)) throw new WorkflowError('交付批次 risk 无效');
  // 各项只描述工作量，不从总分推断固定关数或覆盖人工拆批判断。
  const dimensions = ['mechanics', 'layout', 'assets', 'scene', 'feedback', 'engineering', 'verification'];
  if (!plan.workload || typeof plan.workload !== 'object' || Array.isArray(plan.workload)) throw new WorkflowError('workload 必须是对象');
  fields(plan.workload, dimensions, 'workload');
  for (const key of dimensions) {
    const value = plan.workload[key];
    if (!Number.isInteger(value) || value < 0 || value > 3) throw new WorkflowError(`workload.${key} 须为 0 至 3 的整数`);
  }
  const shared = new Set(ids(plan.sharedCapabilities, 'sharedCapabilities', { empty: true }));
  const added = ids(plan.newCapabilities, 'newCapabilities', { empty: true });
  if (added.some(id => shared.has(id))) throw new WorkflowError('同一能力不能同时列为复用和新增');
  const data = batches.every(batch => batch.levelContent?.kind === 'content');
  if (data !== (plan.productionType === 'data')) throw new WorkflowError('纯数据交付类型须与本轮实际生产批次一致');
  if (data && added.length) throw new WorkflowError('纯数据交付批次不能新增能力');
  const levels = new Set(batches.flatMap(batch => batch.levelContent?.levelIds ?? []));
  if (ids(plan.representativeLevels, 'representativeLevels').some(id => !levels.has(id))) {
    throw new WorkflowError('交付计划代表关必须属于本轮增量关卡');
  }
  return { ...plan, batchIds: batches.map(batch => batch.batchId) };
}

/** 沿原摘要读取冻结范围。纯数据扩关只加批次，后续玩法和独立场景可增补对象与行为。 */
function readProductionDefinition(repo, work, path) {
  let scope = readJson(repo, path, '生产总范围');
  /** 两种增量必须沿相同的摘要链读取，不能通过混用字段截断上一版。 */
  const extendsScope = value => value?.extendsLevelScopeRef !== undefined || value?.extendsContentScopeRef !== undefined;
  if (!extendsScope(scope)) return validateProductionDefinition(scope, work);
  const layers = [];
  const seen = new Set([fileIdentityKey(repo, path)]);
  let current = work.productionScopeRef;
  while (extendsScope(scope)) {
    const content = scope.extendsContentScopeRef !== undefined;
    const refKey = content ? 'extendsContentScopeRef' : 'extendsLevelScopeRef';
    const parent = scope[refKey];
    if (content && !work.gameProjectRef) throw new WorkflowError('内容追加须绑定已确认的游戏项目');
    if (scope.schemaVersion !== '1.0' || !Array.isArray(scope.batches) || !scope.batches.length
      || scope.batches.some(batch => !content && !followsFirstLevel(batch))) {
      throw new WorkflowError('扩关范围只允许追加后续关卡场景或纯数据批次');
    }
    if (content && scope.batches.some(batch => !batch?.contentPlan || batch.levelContent?.kind === 'first')) {
      throw new WorkflowError('内容追加须逐批提供 contentPlan，不能重新分配首关');
    }
    const hasScene = scope.batches.some(batch => batch.levelContent?.kind === 'scene' || (content && !batch.levelContent));
    fields(scope, ['schemaVersion', refKey, 'batches', 'deliveryPlan', ...(hasScene ? [...sceneSections, 'versionVisual'] : [])], '增量范围');
    if (!parent || typeof parent !== 'object' || Array.isArray(parent)) throw new WorkflowError('扩关范围缺少上版范围引用');
    fields(parent, ['path', 'sha256'], '上版范围引用');
    const key = fileIdentityKey(repo, parent.path);
    if (seen.has(key)) throw new WorkflowError('扩关范围引用形成循环');
    seen.add(key);
    const previous = productionIdentity(repo, parent, '扩关的上版冻结范围');
    layers.push({ parent, scope, hasScene, current });
    current = parent;
    scope = readJson(repo, previous, '扩关的上版冻结范围');
  }
  const base = validateProductionDefinition(scope, work);
  const batches = [...base.batches.values()];
  const positions = new Map(batches.map((batch, index) => [batch.batchId, index]));
  const origins = new Map();
  const contentOrigins = new Map();
  for (const layer of layers.reverse()) {
    origins.set(fileIdentityKey(repo, layer.parent.path), { ref: layer.parent, count: batches.length });
    if (layer.hasScene) {
      // 先封闭上一层，禁止早期批次借用以后才追加的步骤或场景。连续数据扩关仍只合并一次。
      if (batches.length !== base.batches.size) validateProductionDefinition({ ...scope, batches }, work);
      scope = appendSceneSections(scope, layer.scope);
    }
    for (const batch of layer.scope.batches) {
      positions.set(batch.batchId, batches.length);
      batches.push(batch);
      if (work.gameProjectRef) contentOrigins.set(batch.batchId, layer.current);
    }
    // 同一层允许前后引用，但不能依赖将来的生产批次。
    for (const batch of layer.scope.batches) {
      if (!Array.isArray(batch.dependsOn) || batch.dependsOn.some(id => !positions.has(id))) {
        throw new WorkflowError('扩关批次须依赖当时已登记的正式来源');
      }
    }
  }
  const definition = validateProductionDefinition({ ...scope, batches }, work);
  const deliveryIds = new Set();
  const deliveryPlans = new Map();
  for (const layer of layers) {
    if (layer.scope.deliveryPlan === undefined) continue;
    const delivery = validateDeliveryPlan(layer.scope, deliveryIds);
    for (const id of delivery.batchIds) deliveryPlans.set(id, delivery);
  }
  // 同一关可以拆成多个宿主，但不能分布在不同交付范围，导致分组进度重复计算。
  if (deliveryPlans.size) {
    const owners = new Map();
    for (const batch of batches) {
      const delivery = deliveryPlans.get(batch.batchId);
      for (const id of batch.levelContent?.levelIds ?? []) {
        if (owners.has(id) && owners.get(id) !== delivery) throw new WorkflowError(`关卡 ${id} 重复分配到不同交付范围`);
        owners.set(id, delivery);
      }
    }
  }
  const currentDelivery = layers.at(-1).scope.deliveryPlan;
  return { ...definition, levelOrigins: origins, batchPositions: positions, contentOrigins, deliveryPlans, currentDelivery };
}

/** 绑定、生产和验收时对照已确认的内容计划，扩关各层合并后再检查整版。 */
export function validateProductionScope(repo, work) {
  const result = readBoundProductionScope(repo, work);
  if (result?.collections) {
    for (const row of result.collections) {
      if (row.mode === 'fixed' && row.count > row.minimum) throw new WorkflowError(`集合 ${row.category} 超过固定规模`);
      if (!result.batch && row.count < row.minimum) throw new WorkflowError(`集合 ${row.category} 未达到最低交付数量 ${row.count}/${row.minimum}`);
    }
  }
  if (result && work.gameProjectRef) {
    const plan = currentGameContentPlan(repo, work);
    Object.assign(result, checkGameContentScope(result, plan, !result.batch));
    if (!result.batch && !gameContentProgress(repo, work, result, { closing: true }).frozen) {
      throw new WorkflowError('最终集成前须由用户在末批 V4 或 version-scope 卡确认本版交付范围');
    }
  }
  return result;
}

/** 纯数据扩关和游戏内容都按实际批次确认，避免因交付物没有场景文件漏掉试玩。 */
export function isGameContentBatch(batch) {
  return Boolean(batch?.levelContent || batch?.contentIds);
}

/** 加载、诊断和重绑须能读取旧范围，项目回退后仍检查其文件摘要及内部结构。 */
export function readBoundProductionScope(repo, work) {
  if (!work?.productionScopeRef) return null;
  const path = productionIdentity(repo, work.productionScopeRef, '生产总范围');
  const result = readProductionDefinition(repo, work, path);
  const final = work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final';
  if (final) {
    if (work.productionBatchId !== undefined) throw new WorkflowError('最终集成不能指定单个生产批次');
    if (work.productionDependencies !== undefined) throw new WorkflowError('最终集成不能声明单批次生产依赖');
    return { ...result, batch: null };
  }
  text(work.productionBatchId, 'productionBatchId');
  const batch = result.batches.get(work.productionBatchId);
  if (!batch) throw new WorkflowError('工作项绑定了未知生产批次');
  // 轻量模式没有 V1 人工确认入口。纯数据扩关同样须在制作前确认本批体验。
  if (work.workflowMode === 'light' && GAME_STACKS.includes(work.stack) && isGameContentBatch(batch)) {
    throw new WorkflowError('游戏关卡和内容批次须使用标准模式，在 V1 人工确认灰盒体验或跳过申请');
  }
  if (result.deliveryPlans?.get(work.productionBatchId)?.deliveryId !== result.currentDelivery?.deliveryId) {
    throw new WorkflowError('工作项须绑定本批所属的原交付增量范围');
  }
  validateLevelWork(batch, work);
  const expectedDependencies = batch.dependsOn ?? [];
  const dependencies = work.productionDependencies === undefined ? [] : work.productionDependencies;
  if (!Array.isArray(dependencies) || dependencies.length !== expectedDependencies.length || new Set(dependencies.map((item) => item?.batchId)).size !== expectedDependencies.length) throw new WorkflowError('生产批次依赖必须逐项绑定来源工作项');
  for (const dependency of dependencies) {
    if (!expectedDependencies.includes(dependency?.batchId)) throw new WorkflowError('生产依赖批次不在当前范围中');
    repoPath(repo, dependency.workItemRef?.path, '生产依赖工作项');
    if (dependency.workItemRef.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(dependency.workItemRef.sha256)) throw new WorkflowError('生产依赖摘要必须为小写 SHA-256');
  }
  if (work.visual) {
    const object = result.objects.get(work.visual.objectId);
    if (!object || object.workItemType !== work.workItemType || !batch.objectIds.includes(object.objectId)) throw new WorkflowError('工作项视觉对象或类型不在当前生产批次');
    if (object.workItemType === 'DISPLAY_LAYER' && (work.visual.hostId !== object.hostId || work.visual.layerType !== object.layerType)) throw new WorkflowError('工作项显示层宿主或类型与生产总范围不一致');
    if (object.workItemType === 'SCENE' && (work.visual.targets ?? []).some((target) => !object.targetIds.includes(target.targetId))) throw new WorkflowError('工作项场景目标超出生产总范围');
    if (isWorld3D(work) && work.visual.domainEvidenceRef?.path && world3dScopeIds(repo, work).some((id) => !object.targetIds.includes(id))) throw new WorkflowError('3D 场景空间覆盖超出生产总范围');
  }
  return { ...result, batch };
}

/** 集中审阅只取当前工作项实际绑定的交付计划，整版集成和未规划范围没有单组身份。 */
export function deliveryForWork(repo, work, { includeReviewGroups = false } = {}) {
  if (!work?.productionScopeRef || !work.productionBatchId) return;
  const result = readBoundProductionScope(repo, work);
  const delivery = result.deliveryPlans?.get(work.productionBatchId);
  // 普通审阅组只供工坊展示，不参与关卡计划校验、生产排程和验收计数。
  const group = result.batch?.reviewGroup;
  if (!delivery && includeReviewGroups && group) {
    const peers = [...result.batches.values()].filter(batch => batch.reviewGroup === group
      && !result.deliveryPlans?.has(batch.batchId));
    return {
      deliveryId: group, batchIds: peers.map(batch => batch.batchId), representativeLevels: [],
      levelIdsByBatch: Object.fromEntries(peers.map(batch => [batch.batchId, []])),
      contentIdsByBatch: Object.fromEntries(peers.map(batch => [batch.batchId,
        batch.contentIds ?? batch.collections?.flatMap(row => row.itemIds) ?? batch.objectIds])),
    };
  }
  if (!delivery) return;
  const levelIdsByBatch = Object.fromEntries(delivery.batchIds.map(id => [id, result.batches.get(id).levelContent?.levelIds ?? []]));
  return { ...delivery, levelIdsByBatch };
}

/** 从真实项目内范围文件生成引用并立即检查批次，不生成虚构通过结果。 */
export function bindProductionScope(repo, work, { scopePath, batchId, dependenciesPath } = {}) {
  if (!scopePath) {
    // 最终验收会逐项比对源工作项的范围摘要，首次登记正式对象时即可发现缺失。
    const final = work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final';
    const formal = work.visual && work.visual.designIntent !== 'proposal';
    if (work.stack !== 'nodejs' && (work.gameProjectRef || work.productProjectRef) && (formal || final)) {
      throw new WorkflowError(final ? '已登记项目的最终集成必须绑定生产总范围 --production-scope'
        : '正式视觉对象必须绑定生产总范围 --production-scope 和当前批次 --production-batch');
    }
    if (batchId !== undefined || dependenciesPath !== undefined) throw new WorkflowError('指定生产批次或依赖时必须提供生产总范围');
    return work;
  }
  const path = requireFile(repo, scopePath, '生产总范围');
  const bytes = readFileSync(repoPath(repo, path).absolute);
  work.productionScopeRef = { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  if (batchId !== undefined) work.productionBatchId = batchId;
  if (dependenciesPath !== undefined) work.productionDependencies = readJson(repo, dependenciesPath, '生产依赖声明');
  validateProductionScope(repo, work);
  return work;
}

/** 灰盒协作与整版视觉规划各自限定阶段，追加内容和后续关卡仍须依赖已验收来源。 */
function dependencyPlanning(result, work) {
  if (result.contentOrigins?.has(result.batch.batchId) || followsFirstLevel(result.batch)) return {};
  const stage = work.visual?.stage ?? work.moduleStage;
  const firstFreeze = stage === 'V3' && !work.planningRef && !work.implementationPackageRef;
  const game = (GAME_STACKS.includes(work.stack) || work.gameProjectRef || work.gameMount === 'content') && work.stageId === 'scene-production'
    && work.workflowMode !== 'light' && work.visual?.designIntent !== 'proposal';
  const visual = result.scope.versionVisual && work.visual;
  return {
    graybox: game && stage === 'V1',
    earlyVisual: visual && ['V1', 'V2'].includes(stage),
    refreshGame: game && (stage === 'V1' || firstFreeze),
    refreshVisual: visual && (['V1', 'V2'].includes(stage) || firstFreeze),
  };
}

/** 冻结依赖来源的当前版本，灰盒阶段的临时摘要不能充当正式生产凭据。 */
export function freezeProductionDependencies(repo, work, inspectSource) {
  const result = validateProductionScope(repo, work);
  if (!result?.batch || !work.productionDependencies?.length) return work;
  const { refreshGame, refreshVisual } = dependencyPlanning(result, work);
  work.productionDependencies = work.productionDependencies.map((dependency) => {
    const path = requireFile(repo, dependency.workItemRef.path, '生产依赖工作项');
    const sha256 = createHash('sha256').update(readFileSync(repoPath(repo, path).absolute)).digest('hex');
    // 协作成员可继续推进，首次冻结 V3 实施包时必须重新检查其最新正式完成材料。
    if (dependency.workItemRef.sha256 && dependency.workItemRef.sha256 !== sha256
      && !refreshGame && !(refreshVisual && readJson(repo, path, '生产依赖工作项')?.visual)) {
      throw new WorkflowError(`生产依赖 ${dependency.batchId} 已变化，须重新确认依赖`);
    }
    return { batchId: dependency.batchId, workItemRef: { path, sha256 } };
  });
  assertProductionDependencies(repo, work, inspectSource);
  return work;
}

/** 持续核对已冻结的前置批次身份和完成状态，不把历史结果当作当前版本通过。 */
export function assertProductionDependencies(repo, work, inspectSource) {
  const result = validateProductionScope(repo, work);
  if (!result?.batch || !work.productionDependencies?.length) return;
  if (typeof inspectSource !== 'function') throw new WorkflowError('生产依赖必须提供实际完成材料检查器');
  const { graybox, earlyVisual } = dependencyPlanning(result, work);
  const seen = new Set([work.workItemId]);
  for (const dependency of work.productionDependencies) {
    const path = graybox || earlyVisual ? requireFile(repo, dependency.workItemRef.path, '生产依赖工作项')
      : productionIdentity(repo, dependency.workItemRef, `生产依赖 ${dependency.batchId}`);
    const source = readJson(repo, path, '生产依赖工作项');
    text(source?.workItemId, '生产依赖工作项 ID');
    if (seen.has(source.workItemId)) throw new WorkflowError(`生产依赖 ${dependency.batchId} 不能重复引用同一工作项或自身`);
    seen.add(source.workItemId);
    if (graybox) {
      // 只放宽本版协作成员的完工顺序。项目、技术方案、批次及其实际对象仍以冻结范围为准。
      const participant = source.stageId === 'scene-production' && (source.visual || source.workItemType === 'MODULE');
      const feature = source.workItemType === 'INTEGRATION' && source.integrationPurpose === 'feature' && source.stageId === 'cross-module-integration';
      if ((!participant && !feature) || source.visual?.designIntent === 'proposal' || source.projectId !== work.projectId
        || source.stack !== work.stack || source.productionBatchId !== dependency.batchId
        || !sameContentRef(repo, source.productionScopeRef, work.productionScopeRef)
        || ((work.gameProjectRef || source.gameProjectRef) && !sameContentRef(repo, source.gameProjectRef, work.gameProjectRef))) {
        throw new WorkflowError(`灰盒生产依赖 ${dependency.batchId} 的工作项、项目、技术方案、范围或批次不匹配`);
      }
      readBoundProductionScope(repo, source);
      continue;
    }
    validateLevelWork(result.batches.get(dependency.batchId), source);
    // 整版 V1/V2 同步完成前不能等待视觉前批 V4，业务前置依旧严格检查。
    if (earlyVisual && source.visual) {
      if (source.projectId !== work.projectId || source.stack !== work.stack || source.productionBatchId !== dependency.batchId || source.productionScopeRef?.sha256 !== work.productionScopeRef.sha256 || repoPath(repo, source.productionScopeRef?.path, '生产依赖总范围').relative !== repoPath(repo, work.productionScopeRef.path).relative) throw new WorkflowError(`生产依赖 ${dependency.batchId} 的视觉来源身份不匹配`);
      continue;
    }
    productionIdentity(repo, dependency.workItemRef, `生产依赖 ${dependency.batchId}`);
    if (result.contentOrigins?.has(result.batch.batchId) && (source.gameProjectRef?.sha256 !== work.gameProjectRef.sha256 ||
        source.gameProjectRef?.path !== work.gameProjectRef.path || (source.workItemType === 'MODULE' && source.moduleStage !== 'V4'))) {
      throw new WorkflowError('追加内容须依赖同一游戏技术方案下已完成 V4 的正式来源');
    }
    if (source.globalState !== 'COMPLETE' || source.projectId !== work.projectId || source.stack !== work.stack || source.productionBatchId !== dependency.batchId) throw new WorkflowError(`生产依赖 ${dependency.batchId} 必须绑定当前项目中已完成的前置批次`);
    if (!matchesProductionSource(repo, work, source, result)) throw new WorkflowError(`生产依赖 ${dependency.batchId} 未绑定同一冻结总范围`);
    const sourceBatch = result.batches.get(dependency.batchId);
    if (source.visual) {
      // 多对象批次需要整批功能来源，单个页面完成不能证明跨对象链路。
      if (sourceBatch.objectIds.length !== 1 || source.visual.objectId !== sourceBatch.objectIds[0] || source.workItemType !== result.objects.get(source.visual.objectId)?.workItemType) throw new WorkflowError(`生产依赖 ${dependency.batchId} 的单个视觉对象不能代表整个批次`);
      // 设计提案可在 V2 完成，但没有生产执行与运行证据，不能充当后批的已完成前置。
      if (source.visual.designIntent === 'proposal' || source.visual.stage !== 'V4') throw new WorkflowError(`生产依赖 ${dependency.batchId} 的视觉来源必须完成实际 V4，不能采用仅设计提案`);
    } else if (source.workItemType !== 'MODULE' && !(source.workItemType === 'INTEGRATION' && source.integrationPurpose === 'feature')) {
      throw new WorkflowError(`生产依赖 ${dependency.batchId} 必须使用模块或功能集成作为批次汇总`);
    }
    const checked = inspectSource(repo, source, path);
    if (!checked || typeof checked.then === 'function' || checked.status !== 'PASS' || (Array.isArray(checked.blocking) && checked.blocking.length)) throw new WorkflowError(`生产依赖 ${dependency.batchId} 的历史完成材料未通过检查`);
  }
}

/** 检查实施包冻结的范围与批次仍匹配工作项；文件内容也须保持不变。 */
export function validateProductionPackage(repo, work, pack) {
  if (!work?.productionScopeRef) {
    if (pack.productionScopeRef !== undefined || pack.productionBatchId !== undefined || pack.productionDependencies !== undefined) throw new WorkflowError('实施包生产范围未绑定当前工作项');
    return;
  }
  validateProductionScope(repo, work);
  const expected = work.productionScopeRef; const actual = pack.productionScopeRef;
  /** Windows 同一文件的大小写写法不能制造不同范围身份。 */
  const key = (path) => { const value = repoPath(repo, path).relative; return process.platform === 'win32' ? value.toLowerCase() : value; };
  if (!actual?.path || actual.sha256 !== expected.sha256 || key(actual.path) !== key(expected.path) || pack.productionBatchId !== work.productionBatchId) throw new WorkflowError('实施包生产范围或批次与工作项不一致');
  /** 按批次身份规范化，数组顺序变化不改变依赖来源。 */
  const normalize = (items) => (items ?? []).map((item) => {
    if (!/^[a-f0-9]{64}$/.test(item?.workItemRef?.sha256 ?? '')) throw new WorkflowError('实施包生产依赖缺少已冻结的 SHA-256');
    return { batchId: item.batchId, path: key(item.workItemRef.path), sha256: item.workItemRef.sha256 };
  }).sort((a, b) => a.batchId.localeCompare(b.batchId));
  if (!Array.isArray(pack.productionDependencies ?? []) || JSON.stringify(normalize(pack.productionDependencies)) !== JSON.stringify(normalize(work.productionDependencies))) throw new WorkflowError('实施包生产依赖与工作项不一致');
}
