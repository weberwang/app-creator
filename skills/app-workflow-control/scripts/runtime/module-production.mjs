import { isDeepStrictEqual } from 'node:util';
import { assertProductionIntegrity, assertGroupCapabilities } from './production-integrity.mjs';
import { moduleEntryCoverage } from '../../../app-domain-toolkit/scripts/visual/module-observations.mjs';
import { changeImpactPlan } from './impact-plan.mjs';
import { assertRetainedSources, assertRevisionGroups, retainedSources } from './change-boundary.mjs';
import { confirmRevisionImpact } from './change-assessment.mjs';
import { registerChanges } from './module-change-history.mjs';
import { checkLayoutPeers } from './change-groups.mjs';
export { revisionImpact } from './change-groups.mjs';
import { assertGameFeedback } from './module-feedback.mjs';
import { assertModuleGlobalData } from './foundation-data.mjs';
import { assertUIPlan, assertUIProduction } from './module-ui.mjs';
import { assertProductionAnalysis } from './production-analysis.mjs';
import { assertPlacementPeers, assertPlacementPlan, plannedControls } from './module-placements.mjs';
import { assertCompactControls } from './compact-controls.mjs';
import { atomicWriteJson, readJson, WorkflowError } from './io.mjs';
import { productionIdentity, validateProductionScope } from './production-scope.mjs';
import { levelDataSources } from './level-production.mjs';
import { readModulePlan, samePlanRef } from './module-plan.mjs';
import { requireOneOf, requireText, validateWork } from './validation.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { assertNativeModule } from '../../../app-domain-toolkit/scripts/visual/module-contract.mjs';
import { assertVisualTarget } from './target-gate.mjs';
import { checkWorldHudFidelity } from './target-hud.mjs';
import { repairPlan, repairStep, rewindTarget } from './target-repair.mjs';
import { invalidateSingleDomainEvidence } from './visual-domain-invalidation.mjs';
import { assertModuleVisualDesign } from './module-visual-design.mjs';
import { isWorld3D, world3dScopeIds } from './world3d-contract.mjs';
import { assertEnvironmentPlan } from './world3d-environment.mjs';

/** 视觉对象和正式业务模块共享阶段，但不为服务端虚构显示对象。 */
export function currentModuleStage(work) {
  return work.visual?.stage ?? work.moduleStage;
}

/** 进入审阅后沿用已验证的 V3 实施包，绝不把审阅当成新一轮执行。 */
export function executionStage(work) {
  return work.visual?.stage === 'V4' ? 'V3' : work.visual?.stage;
}

/** 单独校验非视觉方案，复用同一份需求到验收命令的映射。 */
export function modulePlan(repo, work, options) {
  if (work.visual) return readModulePlan(repo, work, options);
  const plan = readJson(repo, productionIdentity(repo, work.modulePlanRef, 'V1 业务方案'), 'V1 业务方案');
  if (plan?.schemaVersion !== '1.0' || plan.workItemId !== work.workItemId || !Array.isArray(plan.entries)
    || !plan.entries.some(row => row?.kind === 'function')) throw new WorkflowError('V1 业务方案需绑定当前工作项并声明功能');
  const keys = new Set();
  for (const row of plan.entries) {
    requireOneOf(row?.kind, ['function', 'state', 'step', 'transition'], '业务条目类型');
    for (const field of ['id', 'requirementId', 'command']) requireText(row[field], '业务条目 ' + field);
    const key = row.kind + ':' + row.id;
    if (keys.has(key)) throw new WorkflowError('V1 业务条目重复 ' + key);
    keys.add(key);
  }
  assertUIPlan(plan, false);
  assertPlacementPlan(work, plan, repo);
  if (!options?.historical) assertPlacementPeers(repo, work, plan);
  if (!options?.historical) assertModuleGlobalData(repo, work, plan);
  if (work.moduleStage === 'V1') assertProductionAnalysis(plan, repo, work);
  return plan;
}

/** 空集合仅用于无业务状态的逻辑组、无依赖的叶节点。 */
function uniqueIds(ids, label, nonempty = false) {
  if (!Array.isArray(ids) || (nonempty && !ids.length) || new Set(ids).size !== ids.length) {
    throw new WorkflowError(label + ' 必须是不含重复项的标识数组');
  }
  for (const id of ids) requireText(id, label);
  return new Set(ids);
}

/** 按组件依赖分批，生产顺序不依赖清单排列，状态只负责组合。 */
export function productionBatches(groups) {
  const waiting = new Map(groups.map(group => [group.id, uniqueIds(group.dependsOn, group.id + ' 依赖')]));
  const batches = [];
  while (waiting.size) {
    const ready = [...waiting].filter(([, deps]) => !deps.size).map(([id]) => id);
    if (!ready.length) throw new WorkflowError('生产组依赖不存在或形成循环 ' + [...waiting.keys()].join('、'));
    for (const id of ready) waiting.delete(id);
    for (const deps of waiting.values()) for (const id of ready) deps.delete(id);
    batches.push(ready);
  }
  return batches;
}

/** 核对双向覆盖，防止复用主体时漏掉局部变体、互斥状态或隐藏依赖。 */
export function checkGroupCoverage(plan, data) {
  if (!Array.isArray(data?.groups) || !Array.isArray(data?.states)) throw new WorkflowError('缺少 groups 或 states');
  const groupIds = uniqueIds(data.groups.map(row => row?.id), '生产组', true);
  const states = uniqueIds(data.states.map(row => row?.stateId), '状态');
  const expected = plan.entries.filter(row => row.kind === 'state').map(row => row.id);
  if (states.size !== expected.length || expected.some(id => !states.has(id))) throw new WorkflowError('状态清单必须逐项覆盖 V1 状态');
  const usages = new Map([...groupIds].map(id => [id, new Set()]));
  for (const state of data.states) {
    for (const id of uniqueIds(state.groupIds, state.stateId + ' 组件组', true)) {
      if (!groupIds.has(id)) throw new WorkflowError('状态引用未知生产组 ' + id);
      usages.get(id).add(state.stateId);
    }
  }
  for (const group of data.groups) {
    requireText(group.name, '生产组名称');
    requireOneOf(group.kind, ['ui', 'hud', 'world', 'asset', 'logic', 'data', 'service'], '生产组类型');
    const actual = uniqueIds(group.stateIds, group.id + ' 状态', ['ui', 'hud', 'world'].includes(group.kind));
    const mapped = usages.get(group.id);
    if (actual.size !== mapped.size || group.stateIds.some(id => !mapped.has(id))) throw new WorkflowError('状态与组双向引用不一致 ' + group.id);
    if (!Array.isArray(group.variants ?? [])) throw new WorkflowError('局部变体必须为数组');
    const variations = group.variants ?? [];
    uniqueIds(variations.map(row => row?.stateId), '局部变体');
    for (const variant of variations) {
      if (!actual.has(variant.stateId)) throw new WorkflowError('变体超出组的适用状态 ' + group.id);
      requireText(variant.difference, '变体差异');
    }
    requireText(group.sourceRef?.path, '生产组来源');
    if (!group.sourceRef?.path) throw new WorkflowError('生产组来源缺少路径 ' + group.id);
  }
  checkLayoutPeers(data.groups);
  return productionBatches(data.groups);
}

/** 依据实际宿主区分界面、常驻 HUD 和玩法内容，防止仅登记逻辑组就跳过显示生产。 */
export function assertGroupDomains(work, data) {
  const kinds = new Set(data.groups.map(group => group.kind));
  if (!work.visual) {
    if (['ui', 'hud', 'world'].some(kind => kinds.has(kind))) throw new WorkflowError('非视觉模块不能代替界面、HUD 或游戏世界工作项');
    return;
  }
  const world = ['world-2d', 'world-3d'].includes(work.visual.designRoute);
  if (world && !kinds.has('world')) throw new WorkflowError('游戏场景须单独登记 world 生产组');
  if (work.visual.designRoute === 'world-3d' && kinds.has('hud') && !work.visual.hud?.scopeIds?.length) {
    throw new WorkflowError('V2 发现未在 V1 声明的常驻 HUD，须先核对宿主范围');
  }
  if (!world && kinds.has('world')) throw new WorkflowError('纯界面不应重复登记 world 生产组，请复用宿主场景');
  if ((work.gameMount === 'hud' || work.visual.hud?.scopeIds?.length) && !kinds.has('hud')) {
    throw new WorkflowError('已声明 HUD，须独立登记 hud 生产组');
  }
  if (!world && !kinds.has('ui') && !kinds.has('hud')) throw new WorkflowError('显示模块须有 ui 或 hud 生产组');
}

/** 生产组承接关卡数据源和场景目标，复用范围内的扩关只能改变数据。 */
export function validateScopedGroups(repo, work, data) {
  const production = validateProductionScope(repo, work);
  const content = production?.batch?.levelContent;
  if (content?.kind === 'content' && data.groups.some(group => group.kind !== 'data')) {
    throw new WorkflowError('纯扩关只接受关卡 data 组，机制或资源变化须交由正式制作批次');
  }
  const declared = production?.objects.get(work.visual?.objectId)?.targetIds;
  const missing = new Set(declared);
  // 一个生产组可负责一组场景目标，不再为每个变式强制出一张图。
  for (const group of data.groups) {
    if (group.sceneIds !== undefined && (!content || group.kind !== 'data')) {
      throw new WorkflowError('只有关卡 data 组可声明消费场景 sceneIds');
    }
    if (group.targetIds === undefined) continue;
    if (!declared || !['ui', 'world', 'hud'].includes(group.kind)) throw new WorkflowError('只有正式场景的显示组可绑定 targetIds');
    for (const id of uniqueIds(group.targetIds, group.id + ' 目标', true)) {
      missing.delete(id);
      if (!declared.includes(id)) throw new WorkflowError('生产组目标超出场景范围 ' + id);
    }
  }
  if (missing.size) {
    // 同一目标可以由正式组或已装配的专项空间承担，不能借另一个场景的组填补。
    const targets = isWorld3D(work) && work.visual.domainEvidenceRef ? world3dScopeIds(repo, work)
      : (work.visual?.targets ?? []).map(target => target.targetId);
    for (const id of targets) missing.delete(id);
    if (missing.size) throw new WorkflowError('V2 当前对象缺少场景目标 ' + [...missing].join('、'));
  }
  if (content) {
    const sources = levelDataSources(repo, data.groups, production.batch.objectIds);
    if (!sources.size && content.mode !== 'bespoke') {
      throw new WorkflowError('数据装配的关卡须登记正式关卡 data 组，若与界面共用数据请用 sceneIds 声明消费场景');
    }
  }
}

/** 复核冻结的审批身份与分组版本。正式源码在 V3 可继续编辑，原始生产清单不可静默替换。 */
export function readProduction(repo, work, { producing = false, historical = false } = {}) {
  assertProductionIntegrity(repo, work);
  assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
  const plan = modulePlan(repo, work, { historical });
  const data = readJson(repo, productionIdentity(repo, work.productionGroupsRef, 'V2 生产分组'), 'V2 生产分组');
  const batches = validateProductionData(repo, work, plan, data, { producing, historical });
  assertVisualTarget(repo, work, plan, data, { historical });
  return { data, batches, plan };
}

/** V2.3 入库与 V2.5 交接执行相同的生产组检查，未冻结底稿不直接用于工程。 */
export function validateProductionData(repo, work, plan, data, { producing = false, historical = false } = {}) {
  if (data?.schemaVersion !== '1.0' || data.workItemId !== work.workItemId
    || !samePlanRef(repo, data.modulePlanRef, work.visual?.modulePlanRef ?? work.modulePlanRef)) {
    throw new WorkflowError('生产组未绑定当前工作项和已确认的 V1 方案');
  }
  const batches = checkGroupCoverage(plan, data);
  assertGroupDomains(work, data);
  assertGroupCapabilities(work, plan, data, repo);
  if (work.visual?.designRoute === 'world-3d') {
    // 三维仅免于二维拆图。正式分组交接和实施回读都要核对机位稿及对应的用户确认。
    assertModuleVisualDesign(repo, work, plan);
    assertEnvironmentPlan(data.environmentPlan);
    checkWorldHudFidelity(repo, work, data);
  }
  validateScopedGroups(repo, work, data);
  assertGameFeedback(work, plan, data, { repo, historical });
  assertUIProduction(repo, plan, data, { producing });
  assertCompactControls(plannedControls(plan), data);
  if (producing) assertRevisionGroups(repo, work.moduleRevision, data);
  // V2.3 的底稿还没有完整拆解引用。冻结和后续回读均按成品推导，不允许用分组自选采样。
  if (data.visualTarget || !work.visual || work.visual.designRoute === 'world-3d' || !producing) {
    moduleEntryCoverage(repo, data, plan);
  }
  if (!historical) assertNativeModule(repo, work, 'V2', data);
  return batches;
}

/** 验证机器运行结果，人工决定仅用于正式定稿。 */
export function verifyModuleRun(repo, work, manifest, options) {
  const { data, plan } = readProduction(repo, work, options);
  // 历史批次允许后继任务更新源码，复核当前候选时仍需遵守本轮修改边界。
  if (!options?.historical) assertRetainedSources(repo, work.moduleRevision);
  const experience = assertNativeModule(repo, work, 'V3', data, manifest, plan, options);
  // 验收期间必须持续对应同一次观测，不能把原决定套用到替换后的会话或缩小后的范围。
  if (currentModuleStage(work) === 'V4' && (!experience ||
    !isDeepStrictEqual(readJson(repo, work.moduleRunRef.path, 'V3 运行冻结记录').experience, experience))) {
    throw new WorkflowError('V4 体验入口、运行会话或覆盖范围与 V3 冻结记录不一致');
  }
  if (currentModuleStage(work) === 'V4' && !options?.awaitingReview) {
    assertModuleDecision(repo, work, 'V4', 'runtime-acceptance', work.moduleAcceptanceRef);
  }
  return experience;
}

/** 在工作项锁内开启局部修订。归档旧执行轮次，保留原决定和反馈供再次审阅。 */
export async function reviseModuleLocked(repo, workItem, work, spec, confirmed) {
  const repair = repairPlan(work, spec);
  if (!repair && (currentModuleStage(work) !== 'V4' || work.globalState !== 'VALIDATING')) throw new WorkflowError('仅 V4 待审阅时可发起局部修改');
  requireOneOf(repair?.scope ?? spec?.scope, ['implementation', 'production'], '修订范围');
  requireText(spec.reason, '修改意见');
  if (repair && ['PASSED', 'COMPLETE'].includes(work.globalState)) {
    assertModuleDecision(repo, work, 'V4', 'runtime-acceptance', work.moduleAcceptanceRef);
  }
  const data = confirmed?.data ?? readProduction(repo, work).data;
  const { impact, preview } = confirmed ?? confirmRevisionImpact(repo, workItem, work, spec, data);
  preview.impactPlan ??= changeImpactPlan(repo, work, preview, spec);
  if (preview.route && preview.route.action !== 'revise') throw new WorkflowError('局部修订不能代替模块方案或上游决定');
  const stage = impact.scope === 'production' ? 'V2' : 'V3';
  const from = work.globalState + '/' + currentModuleStage(work);
  const revision = work.revision + 1;
  const archive = work.evidenceRoot + '/revision-' + revision + '.json';
  // 归档实际来源、完整判断和上一轮工作项。后续复验仍以修改前的依据为准。
  const retained = retainedSources(repo, data, impact, preview);
  await atomicWriteJson(repo, archive, { work, preview, impact, retainedSources: retained });
  work.moduleRevision = { ...impact, archiveRef: { path: archive } };
  const first = repairStep(work);
  if (repair) {
    // 原稿仍在，作废范围从实际返修点开始。运行采集、验收和交付门则每次都要重走。
    rewindTarget(repo, work, impact);
    const domain = { layout: 'LAYOUT', assets: 'ASSETS', preview: 'V3' }[first] ?? stage;
    invalidateSingleDomainEvidence(repo, work, work.invalidatedRefs ??= [], domain);
    for (const key of ['moduleRuntimeRef', ...(stage === 'V2' ? ['versionDesignSnapshotRef', 'levelAssemblySnapshotRef'] : [])]) {
      const ref = work.visual[key];
      if (ref?.path) work.invalidatedRefs.push({ path: ref.path, state: key === 'moduleRuntimeRef' ? 'V3' : 'V2' });
    }
    work.gateStatus.F4 = 'NOT_RUN';
  }
  if (work.visual) {
    work.visual.stage = stage;
    delete work.visual.moduleRuntimeRef;
    if (stage === 'V2') {
      if (!first && work.visual.targetProgressRef) {
        (work.invalidatedRefs ??= []).push({ path: work.visual.targetProgressRef.path, state: 'V2' });
        delete work.visual.targetProgressRef;
      }
      delete work.visual.versionDesignSnapshotRef;
      delete work.visual.levelAssemblySnapshotRef;
      // 生产返修不能把上轮三维设计与签署原封不动地带入新轮次。
      delete work.visual.moduleDesignRef;
      delete work.visual.moduleDesignReviewRef;
    }
  } else work.moduleStage = stage;
  // 新一轮不能把旧包识别成待恢复的中断写入，也不能再次采用历史运行结论。
  const superseded = ['planningRef', 'implementationPackageRef', 'evidenceRef', 'moduleRunRef', 'moduleAcceptanceRef', 'moduleVerificationRef'];
  if (stage === 'V2') superseded.push('productionGroupsRef');
  for (const key of superseded) {
    if (work[key]?.path) (work.invalidatedRefs ??= []).push({ path: work[key].path, state: 'V4' });
  }
  if (stage === 'V2') delete work.productionGroupsRef;
  if (work.reviewStageRoots) {
    for (const phase of stage === 'V2' && !first ? ['V2', 'V3'] : ['V3']) delete work.reviewStageRoots[phase];
  }
  delete work.moduleRunRef;
  delete work.moduleAcceptanceRef;
  delete work.moduleVerificationRef;
  if (work.reviewStageRoots) delete work.reviewStageRoots.V4;
  work.planningRef = work.implementationPackageRef = work.evidenceRef = null;
  work.evidenceRoot += '-return-' + revision;
  work.gateStatus.F2 = work.gateStatus.F3 = 'NOT_RUN';
  work.globalState = 'PROPOSAL';
  work.revision = revision;
  (work.transitionHistory ??= []).push({ from, to: 'PROPOSAL/' + stage, revision,
    ...(repair && { repairRef: work.moduleRevision.archiveRef }) });
  if (preview.route) registerChanges(work, preview, work.moduleRevision.archiveRef);
  validateWork(work, { repo });
  await atomicWriteJson(repo, workItem, work);
  return { impact, impactPlan: preview.impactPlan, ...(repair && { nextStep: repair.nextStep }) };
}
