import { fileIdentityKey, WorkflowError } from './io.mjs';
import { formalLevelPath } from './level-assembly.mjs';
import { GAME_STACKS } from './constants.mjs';
import { assertProductionDependencies, freezeProductionDependencies, readBoundProductionScope, validateProductionScope } from './production-scope.mjs';
import { assertBatchChoice } from './game-content-status.mjs';
import { inspectProductionDependencySource } from './production-dependency-inspector.mjs';

/** 只从工作项已冻结的范围识别制关方式，普通游戏、应用和未选批次不会被要求选择编辑器。 */
export function getLevelPlan(repo, work) {
  if (!work?.productionScopeRef || !work.productionBatchId || !GAME_STACKS.includes(work.stack)) return null;
  const result = readBoundProductionScope(repo, work);
  const plan = result.levelPlans.get(work.productionBatchId);
  const deliveryPlan = result.deliveryPlans?.get(work.productionBatchId);
  if (!plan || !deliveryPlan) return plan ?? null;
  // 总览显示本项在交付范围中的位置，避免把制作顺序误读为已经验收的进度。
  const group = '交付 ' + deliveryPlan.deliveryId + '（共 ' + deliveryPlan.batchIds.length + ' 个生产批次）';
  return { ...plan, deliveryPlan, summary: group + ' · ' + plan.summary };
}

/** V1 允许登记后续范围。送审先只读复核，实际开始生产时才将首关验收来源锁定在工作项中。 */
export function assertLevelRelease(repo, work, { enteringV2 = false, plan } = {}) {
  if (!work?.productionScopeRef || !work.productionBatchId || !GAME_STACKS.includes(work.stack)) return;
  // 角色、装备和其他追加内容沿用首关的真实前置检查。初次模块仍可按原顺序并行。
  const definition = work.gameProjectRef || plan === undefined ? readBoundProductionScope(repo, work) : undefined;
  if (plan === undefined) plan = definition.levelPlans.get(work.productionBatchId);
  const rolling = definition?.contentOrigins?.has(work.productionBatchId);
  if (!rolling && (!plan || plan.kind === 'first')) return;
  if (rolling && (enteringV2 || (work.visual?.stage ?? work.moduleStage) !== 'V1')) {
    assertBatchChoice(repo, work, validateProductionScope(repo, work));
  }
  try {
    if ((work.visual?.stage ?? work.moduleStage) === 'V1' || (work.workflowMode === 'light' && !work.planningRef)) {
      // 依赖检查沿实际工作项递归核对 V4 决定和运行材料。查询、开卡均不能改写用户的工作项。
      freezeProductionDependencies(repo, enteringV2 ? work : { ...work }, inspectProductionDependencySource);
    } else {
      assertProductionDependencies(repo, work, inspectProductionDependencySource);
    }
  } catch (error) {
    const reason = plan ? '后续关卡须等首关全部场景完成 V4 人工验收并归档，且本批依赖仍有效。' : '追加内容须等前置批次完成 V4 人工验收并归档。';
    throw new WorkflowError(reason + error.message);
  }
}

/** 单宿主或一份共享目录可直接推断绑定。多场景有各自数据时逐源标明消费方，避免同编号互相顶替。 */
export function levelDataSources(repo, groups, scenes) {
  // 容器供数不能冒充关卡配置。两者共享正式文件时，用已有 sceneIds 明确声明实际装配场景。
  const uiSources = new Set(groups.filter(group => ['ui', 'hud'].includes(group.kind) && group.assembly === 'dynamic-container')
    .map(group => group.dynamic?.dataSource).filter(Boolean));
  const data = groups.filter(group => group.kind === 'data' && (group.sceneIds !== undefined || !uiSources.has(group.id)));
  const sources = new Map();
  const remaining = new Set(scenes);
  for (const group of data) {
    const path = fileIdentityKey(repo, formalLevelPath(repo, group.sourceRef?.path, '关卡数据组来源'));
    const ids = group.sceneIds === undefined && (scenes.length === 1 || data.length === 1) ? scenes : group.sceneIds;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !scenes.includes(id))) {
      throw new WorkflowError('多场景的关卡数据组须用 sceneIds 关联本批实际宿主 ' + group.id);
    }
    const consumers = sources.get(path) ?? new Set();
    for (const id of ids) {
      consumers.add(id);
      remaining.delete(id);
    }
    sources.set(path, consumers);
  }
  if (data.length && remaining.size) throw new WorkflowError('关卡数据组遗漏场景 ' + [...remaining].join('、'));
  return sources;
}

/** 从实际冻结范围生成阶段提示，数据扩关不重新进入视觉生产或自研工具选型。 */
export function levelGuidance(repo, work) {
  if (!repo || !work?.productionScopeRef || !GAME_STACKS.includes(work.stack)
    || !['scene-production', 'global-integration-validation'].includes(work.stageId)
    || ['RETURN', 'BLOCKED', 'COMPLETE'].includes(work.globalState)) return null;
  const plan = getLevelPlan(repo, work);
  if (!plan) {
    if (work.integrationPurpose !== 'final' || !readBoundProductionScope(repo, work).levelPlans.size) return null;
    return { instruction: '阶段 7 对照 GDD 核齐全部关卡批次及来源，按用例和场景汇总 levelIds，验证跨场景连续游玩、跨批解锁、进度与续玩。' };
  }
  const stage = work.visual?.stage ?? work.moduleStage;
  if (plan.kind !== 'first') {
    try { assertLevelRelease(repo, work, { plan }); }
    catch (error) {
      // 即使初始化成功或中途接手，也不能同时下发会提前制关的场景派工和生产指令。
      return { plan, pending: true, instruction: plan.summary + '。' + error.message
        + '现阶段只保留规划，不制作后续场景、配置或专属资产。可推进不依赖首关的模块。' };
    }
  }
  const guidance = {
    first: '走 V1–V4，只交付一个可玩的首关和必要的正式玩法系统、关卡生产能力。首关未验收或退修时不得创建后续关卡。',
    content: '沿用已完成 V4 的正式场景，按非视觉 MODULE 扩关，只验收本批新增内容，不重复场景生产。只改既有规则内的数据，验证全部新增关卡及相邻关卡衔接。新机制、资源或空间约束变化须另按影响范围处理。',
    scene: '沿用已验收的共用部分，新增独立场景须建立正式装配，其他变化按实际差异更新及验收。',
  };
  const step = plan.kind === 'first' ? {
    V1: '核对本版目标和难度方向，只细化首关、必要的复用机制和编辑方式，后续关卡在首批验收后滚动规划。' + plan.scenes[0].editor.reason,
    V2: '仅制作首关所需的场景、数据和共用能力，按组复用 UI、HUD 和反馈。不做对照关。',
    V3: '从正式入口验证首关的完成、失败、重试、恢复和适用的同关种子重放。核对制关工具回读。',
    V4: '请用户实际试玩首关，退修后复验。所有首关场景验收并归档后再分批制作后续关卡。',
  }[stage] : {
    V1: plan.kind === 'content' ? '用 module-plan 首项 level-content 说明增量和回归范围，无需重画方案图。'
      : '在同一份方案内说明装配来源、代表关和编辑工具取舍。' + plan.scenes[0].editor.reason,
    V2: plan.kind === 'content' ? '仅交接 data 组，批量生成或编辑数据，检查标识、引用与可玩性。'
      : '共用机制、场景和 HUD 只生产一次，关卡差异按实际来源装配。',
    V3: '从正式入口加载内容，记录分场景的关卡运行结果、适用的种子复现和工具保存回读。',
    V4: '按批展示代表关、边界组合、全量检查与未验证项，集中收集意见。复盘实际工作量与退修原因，调整下一批规模。',
  }[stage];
  const delivery = stage === 'V1' && plan.kind !== 'first'
    ? '按工作量、风险和共享能力拆批，每份新增关卡规划在增量范围填写一份 deliveryPlan，列出代表关和分组依据。' : '';
  const review = stage === 'V1' ? delivery + '本轮清单填写 productionBatchId，首项 artifacts 附 productionScopeRef 与 modulePlanRef。' : '';
  const crossing = plan.scenes.length > 1 || (plan.kind === 'first' && plan.firstSceneCount > 1) ? '按实际转移核对换场、重入与存档恢复。' : '';
  const instruction = '按 skills/app-workflow-control/references/level-batches.md 推进。' + plan.summary + '。'
    + guidance[plan.kind] + (step ?? '') + review + crossing + '用例 ' + plan.caseId + ' 须核对实际运行证据。';
  return { plan, instruction };
}
