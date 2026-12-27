import { existsSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { sharedConsumerDetails } from './entity-difference.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { needsGraybox } from './game-graybox.mjs';

/** 按决定的实际归属推导级别，不用文件数量、是否新增或是否跨模块猜测。 */
const types = new Map([
  ['fix', ['L0', 'V3']], ['detail', ['L1', 'V3']], ['private-data', ['L1', 'V3']],
  ['design', ['L1', 'V2']], ['groups', ['L1', 'V2']],
  ['feature', ['L2', 'V1']], ['decision', ['L2', 'V1']], ['shared-add', ['L2', 'V1']],
  ['new-module', ['L2', 'V1']], ['shared-new', ['L2', 'V1']],
  ['content', ['L1', 'V1']],
  ['goal', ['L3', 1]], ['product', ['L3', 2]], ['architecture', ['L3', 3]],
  ['global-data', ['L3', 4]], ['global-visual', ['L3', 4]], ['foundation', ['L3', 4]],
]);

/** 仅接受可被展示和追溯的原始事实，禁止直接填写级别或审批状态。 */
function parseChange(work, row, reason) {
  const fields = ['id', 'kind', 'object', 'source', 'before', 'after', 'consumers', 'verification', 'entityId', 'fields', 'resolution', 'functionIds'];
  if (!row || (!types.has(row.kind) && row.kind !== 'withdraw') || Object.keys(row).some(key => !fields.includes(key))) {
    throw new WorkflowError('模块变化含未知 kind 或字段');
  }
  for (const field of ['id', 'object', 'source', 'before', 'after']) {
    if (typeof row[field] !== 'string' || !row[field].trim() || row[field] !== row[field].trim()) {
      throw new WorkflowError('模块变化须提供非空且无首尾空格的 ' + field);
    }
  }
  if (row.before === row.after) throw new WorkflowError('原决定与变更内容相同，无需重复登记');
  const shared = ['shared-add', 'shared-new', 'global-data'].includes(row.kind);
  if (shared ? typeof row.entityId !== 'string' || !row.entityId.trim() || row.entityId !== row.entityId.trim() : row.entityId !== undefined) {
    throw new WorkflowError('共享实体变更须提供 entityId，仅此类变化使用该字段');
  }
  const consumers = row.consumers ?? [];
  // 功能归属可选。无法定位的事实留在模块层，不能将空列表误判为全模块变化。
  if (row.functionIds !== undefined && (!Array.isArray(row.functionIds) || !row.functionIds.length
    || row.functionIds.some(id => typeof id !== 'string' || !id.trim() || id !== id.trim())
    || new Set(row.functionIds).size !== row.functionIds.length)) throw new WorkflowError('functionIds 须列出不重复的功能编号');
  if (row.fields !== undefined && (!shared || !Array.isArray(row.fields) || !row.fields.length
    || row.fields.some(field => typeof field !== 'string' || !field.trim() || field !== field.trim())
    || new Set(row.fields).size !== row.fields.length)) throw new WorkflowError('共享实体 fields 必须列出不重复的字段标识');
  // 已明确的要求可同步上游文档。视觉基线和受保护操作仍由原门禁核验。
  if (row.resolution !== undefined && (row.resolution !== 'sync-only' ||
    !['goal', 'product', 'architecture', 'global-data', 'foundation'].includes(row.kind)
    || /^(?:待定|待确认|未知|无|TODO|TBD)$/iu.test(row.source))) throw new WorkflowError('同步上游文档须提供已明确的变更来源');
  for (const list of [consumers, row.verification]) {
    if (!Array.isArray(list) || list.some(value => typeof value !== 'string' || !value.trim()) || new Set(list).size !== list.length) {
      throw new WorkflowError('consumers 和 verification 必须为不重复的文本清单');
    }
  }
  if (!row.verification.length || (shared && !consumers.length)) throw new WorkflowError('须列明复验方式，共享实体还须列明实际消费者');
  const prior = work.moduleChanges?.findLast(item => item.object === row.object && ['pending', 'effective'].includes(item.status));
  if (row.kind === 'withdraw') {
    if (prior?.status !== 'pending' || row.before !== prior.after || row.after !== prior.before) throw new WorkflowError('撤回须精确还原待处理内容');
    return { ...row, consumers, reason, level: prior.level, phase: prior.phase };
  }
  let [level, target] = types.get(row.kind);
  if (row.resolution === 'sync-only' && work.stageId === 'scene-production') {
    level = 'L2';
    target = row.kind === 'global-data' ? 'V1' : 'V3';
  }
  if (prior && row.kind === 'new-module') throw new WorkflowError('已有对象不能登记为独立新模块');
  if (level !== 'L3' && prior && (row.kind === 'shared-new' || prior.kind === 'shared-new')
    && (prior.status === 'effective' || prior.kind !== row.kind || prior.entityId !== row.entityId)) {
    throw new WorkflowError('不能改用新增声明替换已有共享定义，契约冲突须按 global-data 评估');
  }
  if (level !== 'L3' && prior && (prior.after !== row.before || (prior.phase !== target && prior.kind !== row.kind))) {
    throw new WorkflowError('同一对象须接续上版内容和决定归属，独立的实现或设计请细分对象 ' + row.object);
  }
  return { ...row, consumers, reason, level, ...(level === 'L3' ? { upstream: target } : { phase: target }) };
}

/** 同一实体的已登记引用必须纳入影响评估。跨栈或动态消费者仍由计划显式补充。 */
export function sharedConsumers(repo, workItem, work, rows) {
  return [...new Set(sharedConsumerDetails(repo, workItem, work, rows).map(row => row.workItemPath))];
}

/** 独立业务机制只从新工作项起步。不得复用原有组、审批字段或调用方指定的输出路径。 */
export function expansionTarget(repo, work, spec) {
  const target = spec.newModule;
  const declarations = Array.isArray(spec.changes) ? spec.changes.filter(row => row?.kind === 'new-module') : [];
  if (!declarations.length && target === undefined) return;
  if (declarations.length !== 1 || !target || typeof target.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(target.id)
    || typeof target.objective !== 'string' || !target.objective.trim() || Object.keys(target).some(key => !['id', 'objective'].includes(key))) {
    throw new WorkflowError('独立机制须有一条 new-module 和 newModule 的 id、objective');
  }
  const path = '.workflow-control/work-items/' + target.id + '.json';
  if (target.id === work.workItemId || existsSync(repoPath(repo, path).absolute)
    || projectWorkItems(repo, work, ['MODULE', 'PAGE', 'DISPLAY_LAYER', 'SCENE']).some(item => item.work.workItemId === target.id)) {
    throw new WorkflowError('新模块已存在，拒绝覆盖 ' + target.id);
  }
  return { id: target.id, objective: target.objective.trim(), workItemPath: path };
}

/** 只把需要改变的原决定列入审阅。多项变化从最早受影响的本地环节一次恢复。 */
export function moduleChangeRoute(work, spec, directGroupIds, target, repo) {
  if (spec.changes === undefined) return;
  const current = work.visual?.stage ?? work.moduleStage;
  const readOnly = work.stageId !== 'scene-production';
  if (readOnly ? target : !current || work.workflowMode === 'light' || work.visual?.designIntent === 'proposal') {
    throw new WorkflowError('模块增量只适用于阶段 5 的正式工作项');
  }
  if (!Array.isArray(spec.changes) || !spec.changes.length) throw new WorkflowError('changes 须列出本轮实际变化');
  const rows = spec.changes.map(row => parseChange(work, row, spec.reason));
  // 玩法与内容决定实质变化时回到 V1，不能按普通业务增量直接进入实现。
  const refreshExperience = !readOnly && !target && needsGraybox(repo, work);
  if (spec.refreshPlan !== undefined && typeof spec.refreshPlan !== 'boolean') throw new WorkflowError('refreshPlan 须为布尔值');
  if (current > 'V1' && !target) for (const row of rows) {
    if (row.upstream || row.kind === 'withdraw') continue;
    if ((spec.refreshPlan || refreshExperience) && ['feature', 'decision', 'product', 'architecture'].includes(row.kind)) row.phase = 'V1';
    else if (['feature', 'decision'].includes(row.kind)) row.phase = 'V3';
  }
  const ids = new Set(work.moduleChanges?.map(row => row.id));
  const objects = new Set();
  for (const row of rows) {
    if (ids.has(row.id) || objects.has(row.object)) throw new WorkflowError('变化 id 不能重复，同一对象的变化应合并提交');
    ids.add(row.id);
    objects.add(row.object);
  }
  const upstream = [...new Set(rows.filter(row => row.upstream).map(row => row.upstream))].sort();
  const phase = rows.map(row => row.phase).filter(Boolean).sort()[0];
  const scope = phase === 'V3' ? 'implementation' : phase === 'V2' ? 'production' : undefined;
  if (spec.scope !== undefined && spec.scope !== scope) throw new WorkflowError('scope 与本轮最早受影响的模块阶段不一致');
  const level = rows.map(row => row.level).sort().at(-1);
  // 非模块阶段只定位差异归属，禁止借助预览创建模块、改写审批或绕过发布门。
  if (readOnly) return { action: 'assess-only', level, phase, upstream, rows };
  const contentOnly = rows.every(row => row.kind === 'content');
  // 同类内容沿用实际批次与首批验收门，不能以变更登记替代新增批次。
  let action = 'merge';
  if (upstream.length) action = 'review-upstream';
  else if (target) {
    if (directGroupIds.length || rows.some(row => !['new-module', 'shared-new'].includes(row.kind) && !row.resolution)) {
      throw new WorkflowError('独立机制只可附带新增共享定义，原模块修改或同类内容须拆开评估');
    }
    return { level, action: 'new-module', phase, upstream, rows, newModule: target };
  } else if (contentOnly && current !== 'V1') action = 'content-delta';
  else if (['COMPLETE', 'PASSED'].includes(work.globalState)) action = 'new-batch';
  else if (current === 'V4' && work.globalState === 'VALIDATING' && directGroupIds.length
    && scope && !rows.some(row => row.kind === 'groups')) action = 'revise';
  else if (current > phase || (current === phase && (work.planningRef || work.implementationPackageRef
    || (current === 'V2' && work.visual?.targetProgressRef) || ['IMPLEMENTING', 'VALIDATING'].includes(work.globalState)))) action = 'return';
  if (action === 'return' && phase !== 'V2' && work.globalState !== 'IMPLEMENTING') action = 'continue';
  return { level, action, phase, scope, upstream, rows };
}

/** 分流提示不产生人工决定，也不自动修改关联工作项。 */
export function changeInstruction(route, graybox = false) {
  const { action, upstream, level, phase } = route;
  if (action === 'assess-only') return '仅评估影响。' + (upstream.length ? '核对阶段 ' + upstream.join('、') + ' 的实际冲突。' : '在所属模块核对 ' + phase + ' 的实际变化。') + '保留无关决定，按原入口复验交付与授权。';
  if (action === 'review-upstream') return 'L3 仅复核阶段 ' + upstream.join('、') + ' 中冲突的决定和实际依赖。先拆出独立变化，勿重置其余阶段。';
  if (action === 'content-delta') return '按 content-delta 和实际生产批次交付同类内容，仍须核对前置验收。';
  if (action === 'new-module') return '用 revise-module 登记独立业务模块，补全 V1 方案直接推进，保留原模块进度及验收。';
  if (graybox && phase === 'V1' && ['continue', 'new-batch'].includes(action)) {
    return '用 revise-module 更新本批 V1 方案。游戏场景与内容批次须重新确认受影响的灰盒体验或明确批准跳过，未变部分沿用原决定。';
  }
  if (action === 'continue' || action === 'new-batch') return '用 revise-module 续做本模块 ' + phase + ' 增量。沿用原决定并同步当前版文档，只确认实际变化的视觉设计。';
  return level + ' 从 ' + phase + ' 处理。核对 assessment 后用 revise-module 登记本批差异，'
    + ({ merge: '沿当前进度推进。', revise: '仅返修已评估的组。', return: '只回退本模块的受影响环节。' })[action];
}
