import { GAME_STACKS, GATES, STACKS, STAGES, VERSION, VISUAL_STAGES, WORK_ITEM_TYPES, WORK_STAGES, TRANSITIONS, workCategory } from './constants.mjs';
import { readFileSync } from 'node:fs';
export { pathMatch } from './io.mjs';
import { pathMatch, repoPath, fileIdentityKey, stackProfileLocation, WorkflowError } from './io.mjs';
import { assertWorkflowPolicy } from './task-policy.mjs';
import { readRevisionImpact } from './change-assessment.mjs';
import { validateModuleChanges } from './module-change-history.mjs';
import { readBoundProductionScope } from './production-scope.mjs';
import { isFigmaApp, isDesignProposal } from './figma-app-contract.mjs';
import { validateWorldHudShape } from './world3d-hud.mjs';

/** 明确允许的 Work Item 字段，错误字段名应尽早中断。 */
const WORK_FIELDS = new Set([
  'schemaVersion', 'workItemId', 'projectId', 'stack', 'workItemType', 'stageId',
  'globalState', 'objective', 'allowedPaths', 'forbiddenPaths', 'gateStatus', 'revision',
  'implementationPackageRef', 'evidenceRef', 'globalVisualBaselineRef', 'assetReviewRef', 'foundationVisualRef', 'foundationDesignPreviewRef', 'globalDataRef',
  'foundationStyleReviewRoot', 'reviewStageRoots',
  'moduleStage', 'modulePlanRef', 'modulePlanDecisionRef', 'moduleAcceptanceRef', 'productionGroupsRef', 'moduleRevision', 'moduleRunRef', 'moduleChanges',
  'moduleIncrementRef', 'moduleVerificationRef',
  'grillingRef', 'visual', 'visualBaselineRequired', 'evidenceRoot', 'action',
  'returnRecord', 'blockedRecord', 'invalidatedRefs', 'transitionHistory', 'category',
  'workflowMode', 'releaseIntent', 'planningRef', 'integrationPurpose', 'integrationScopeRef', 'integrationEvidenceRef',
  'productionScopeRef', 'productionBatchId', 'productionDependencies', 'imageRoutesRef',
  'gameStageRefs', 'gameReturnReason', 'gameProjectRef', 'gameMount', 'gameGrillingRef',
  'productProjectRef', 'finalIntegrationRef',
]);

/** 确认值为非空字符串，错误中保留可定位字段名。 */
export function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowError(`${field}必须为非空字符串`);
}

/** 确认输入为唯一允许的枚举值。 */
export function requireOneOf(value, options, field) {
  if (!options.includes(value)) throw new WorkflowError(`${field} 值无效：${value}`);
}

/** 游戏阶段证据和显示挂载仅可出现在适用项目及其后续工作项。 */
function validateGameFields(work, repo) {
  const game = GAME_STACKS.includes(work.stack);
  const project = game && work.workItemType === 'PROJECT';
  const refs = work.gameStageRefs;
  if (project) {
    const completed = work.globalState === 'COMPLETE';
    const stageIndex = STAGES.indexOf(work.stageId);
    const expected = Array.from({ length: completed ? 3 : stageIndex }, (_, index) => String(index + 1));
    if (!refs || typeof refs !== 'object' || Array.isArray(refs) ||
        Object.keys(refs).join(',') !== expected.join(',') || (completed && stageIndex !== 2) ||
        !['INTAKE', 'BLOCKED', 'RETURN', 'COMPLETE'].includes(work.globalState)) {
      throw new WorkflowError('游戏 PROJECT 须保存阶段 1–3 的证据引用');
    }
    for (const ref of Object.values(refs)) {
      requireText(ref?.path, 'gameStageRefs.path');
      if (!/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError('gameStageRefs 须包含 SHA-256');
      if (repo) repoPath(repo, ref.path, '游戏阶段记录');
    }
  } else if (refs !== undefined || work.gameReturnReason !== undefined) throw new WorkflowError('只有游戏 PROJECT 可声明产品阶段记录');
  if (project && work.globalState === 'RETURN') requireText(work.gameReturnReason, 'gameReturnReason');
  // 回退后的各阶段须持续重新确认，直到第三阶段结束才清除本轮原因。
  else if (work.gameReturnReason !== undefined) {
    if (!project || work.globalState === 'COMPLETE') throw new WorkflowError('只有未完成的游戏 PROJECT 可记录 gameReturnReason');
    requireText(work.gameReturnReason, 'gameReturnReason');
  }
  if (work.gameProjectRef !== undefined && (!game || project || !/^[a-f0-9]{64}$/.test(work.gameProjectRef?.sha256 ?? ''))) {
    throw new WorkflowError('游戏架构须引用阶段 3 的冻结身份');
  }
  if (work.gameMount !== undefined) {
    if (!work.gameProjectRef) throw new WorkflowError('挂载点须绑定游戏项目方案');
    const allowed = work.workItemType === 'SCENE' ? ['content', 'hud'] : work.workItemType === 'DISPLAY_LAYER' ? ['popups', 'toasts'] : [];
    requireOneOf(work.gameMount, allowed, 'gameMount');
  } else if (work.gameProjectRef && work.visual) {
    throw new WorkflowError('游戏视觉工作项必须绑定模板挂载点');
  }
  if (work.gameGrillingRef !== undefined && (!game || !work.visual ||
      (work.gameGrillingRef !== null && !/^[a-f0-9]{64}$/.test(work.gameGrillingRef.sha256 ?? '')))) {
    throw new WorkflowError('游戏 Grilling 冻结记录必须属于可见模块并绑定摘要');
  }
}

/** 验证并加载技术 profile；控制器只消费通用字段。 */
export function loadProfile(repo, stack) {
  requireOneOf(stack, STACKS, 'stack');
  const location = stackProfileLocation(repo, stack);
  let profile;
  try { profile = JSON.parse(readFileSync(location.absolute, 'utf8')); }
  catch (error) { throw new WorkflowError(`无法读取 ${stack} 技术 profile：${error.message}`, 'PROFILE_INVALID'); }
  requireText(profile.id, 'profile.id');
  if (profile.id !== stack) throw new WorkflowError(`profile.id 与工作栈不匹配：${profile.id}`);
  requireText(profile.displayName, 'profile.displayName');
  if (!Array.isArray(profile.detectAny) || !profile.detectAny.length || profile.detectAny.some((item) => typeof item !== 'string' || !item)) {
    throw new WorkflowError('profile.detectAny 必须包含检测规则');
  }
  for (const field of ['frameworkPolicy', 'nativeRules']) {
    if (!Array.isArray(profile[field]) || !profile[field].length || profile[field].some((item) => typeof item !== 'string' || !item.trim())) {
      throw new WorkflowError(`技术 profile 必须包含可读的 ${field}`);
    }
  }
  const requirements = profile.evidenceRequirements;
  for (const kind of ['engineering', 'visual']) {
    if (!Array.isArray(requirements?.[kind]) || requirements[kind].some((item) => typeof item !== 'string' || !item)) {
      throw new WorkflowError(`profile.evidenceRequirements.${kind} 必须为字符串数组`);
    }
  }
  if (requirements.assetImport !== undefined && (!Array.isArray(requirements.assetImport) || requirements.assetImport.some((item) => typeof item !== 'string' || !item))) {
    throw new WorkflowError('profile.evidenceRequirements.assetImport 必须为字符串数组');
  }
  if (!Array.isArray(profile.runtimeRoots) || !profile.runtimeRoots.length) {
    throw new WorkflowError('profile.runtimeRoots 必须包含允许写入的项目相对目录');
  }
  for (const root of profile.runtimeRoots) repoPath(repo, root, 'profile.runtimeRoots');
  return profile;
}

/** 校验视觉对象的身份、类型与目前工作阶段。 */
function validateVisual(work) {
  if (!['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType)) {
    if (work.visual !== undefined) throw new WorkflowError('只有 SCENE/PAGE/DISPLAY_LAYER 可以绑定 visual');
    return;
  }
  if (!work.visual || typeof work.visual !== 'object') throw new WorkflowError('SCENE/PAGE/DISPLAY_LAYER 必须定义 visual 身份');
  const route = work.visual.designRoute;
  if (work.visual.targetProgressRef !== undefined && (work.visual.stage === 'V1' || route === 'world-3d'
      || isDesignProposal(work) || !work.visual.targetProgressRef?.path
      || !/^[a-f0-9]{64}$/.test(work.visual.targetProgressRef.sha256 ?? ''))) {
    throw new WorkflowError('targetProgressRef 仅用于 V2 起正式二维模块，须绑定路径及 SHA-256');
  }
  const world3d = route === 'world-3d';
  const gameScene = work.workItemType === 'SCENE' && ['unity', 'cocos', 'phaser', 'threejs', 'roblox'].includes(work.stack);
  // 单独挂到 HUD 的工作项只交付界面。与游戏世界一同交付的 HUD 留在内容场景内分组。
  if (work.gameMount === 'hud' && route !== 'game-ui') throw new WorkflowError('独立 HUD 须使用 game-ui 路线，世界场景挂到 content');
  if (work.workItemType === 'SCENE' && (!gameScene || !['world-2d', 'world-3d', 'game-ui'].includes(route))) throw new WorkflowError('游戏 SCENE 必须明确 world-2d、world-3d 或 game-ui 设计路线');
  if (!gameScene && route !== undefined && (route !== 'figma-app' || !isFigmaApp(work))) throw new WorkflowError('Figma 设计路线仅用于非游戏 App PAGE/DISPLAY_LAYER；世界和游戏界面路线仅用于游戏 SCENE');
  if (work.visual.designIntent !== undefined && (gameScene ? work.visual.designIntent !== 'implementation' : !isFigmaApp(work) || !['implementation', 'proposal'].includes(work.visual.designIntent))) throw new WorkflowError('designIntent 仅允许 Figma App 的 implementation/proposal 或游戏 SCENE 的 implementation');
  if (work.visual.designSource !== undefined) {
    if (!isFigmaApp(work) || !['imagegen', 'figma-direct'].includes(work.visual.designSource?.kind)) throw new WorkflowError('designSource 仅允许 Figma App 的有效设计来源');
    if (work.visual.designSource.kind === 'figma-direct' && (!work.visual.designSource.userMessageRef?.trim() || !work.visual.designSource.scope?.trim())) throw new WorkflowError('其他设计路线必须记录真实用户指令及范围');
  }
  if (isDesignProposal(work) && (!['V1', 'V2'].includes(work.visual.stage) || ['IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASING'].includes(work.globalState))) throw new WorkflowError('仅设计提案不得推进正式实现或冒充 V3 工程完成');
  if (work.visual.stageModel !== 'module-four-phase-v1') throw new WorkflowError('视觉阶段缺少 module-four-phase-v1 语义标记，旧工作项不能按新阶段解释');
  requireText(work.visual.objectId, 'visual.objectId');
  requireOneOf(work.visual.stage, VISUAL_STAGES, 'visual.stage');
  if (world3d) {
    // 3D 世界使用自身冻结领域合同，不接受空数组之外的图片目标或旧确认来源。
    if (work.visual.targets !== undefined && (!Array.isArray(work.visual.targets) || work.visual.targets.length)) throw new WorkflowError('world-3d 不能绑定图片目标');
    if (work.visual.reviews !== undefined && (!work.visual.reviews || typeof work.visual.reviews !== 'object' || Array.isArray(work.visual.reviews) || Object.keys(work.visual.reviews).length)) throw new WorkflowError('world-3d 不能绑定图片目标确认');
    if (work.visual.coverageRef !== undefined || work.visual.integrationEvidenceRef !== undefined || work.visual.reuse !== undefined) throw new WorkflowError('world-3d 不能绑定图片覆盖、衔接或复用记录');

  } else if (work.workItemType === 'SCENE') {
    // 场景统一使用目标数组，避免单图字段形成第二份相互冲突的真源。
    if (!Array.isArray(work.visual.targets)) throw new WorkflowError('SCENE 必须提供目标数组');
    if (work.visual.candidateId !== undefined || work.visual.reviews !== undefined || work.assetReviewRef?.path) throw new WorkflowError('SCENE 禁止使用单目标候选、确认或资源评审字段');
    const identities = new Set();
    for (const target of work.visual.targets) {
      if (!target || typeof target !== 'object' || Array.isArray(target)) throw new WorkflowError('SCENE 视觉目标必须为对象');
      requireText(target?.targetId, 'visual.targets.targetId');
      if (identities.has(target.targetId)) throw new WorkflowError('SCENE 目标 ID 必须唯一');
      identities.add(target.targetId);
    }
  } else if (work.visual.targets !== undefined || work.visual.coverageRef !== undefined || work.visual.integrationEvidenceRef !== undefined) {
    throw new WorkflowError('只有 SCENE 可绑定多目标清单');
  }
  if (work.visual.candidateId !== undefined) requireText(work.visual.candidateId, 'visual.candidateId');
  if (work.visual.functionDependencies !== undefined && !Array.isArray(work.visual.functionDependencies)) throw new WorkflowError('visual.functionDependencies 必须为数组');
  if (work.visual.functionBaselineRef !== undefined && (!work.visual.functionBaselineRef?.path || !/^[a-f0-9]{64}$/.test(work.visual.functionBaselineRef.sha256 ?? ''))) throw new WorkflowError('功能基线引用必须包含路径和 SHA-256');
  if (work.visual.levelAssemblyRequired !== undefined && (work.visual.levelAssemblyRequired !== true || work.workItemType !== 'SCENE' || !['world-2d', 'world-3d'].includes(route))) throw new WorkflowError('关卡装配仅适用于游戏世界 SCENE');
  if (!work.visual.levelAssemblyRequired && (work.visual.levelAssemblyRef || work.visual.levelAssemblySnapshotRef)) throw new WorkflowError('关卡装配引用必须绑定已声明的关卡装配方案');
  for (const name of ['modulePlanRef', 'displayPlanDraftRef', 'displayPlanReviewRef', 'moduleDesignRef', 'moduleDesignReviewRef', 'moduleRuntimeRef', 'versionDesignSnapshotRef', 'visualResearchRef', 'levelAssemblyRef', 'levelAssemblySnapshotRef']) if (work.visual[name] !== undefined && (!work.visual[name]?.path || !/^[a-f0-9]{64}$/.test(work.visual[name].sha256 ?? ''))) throw new WorkflowError(`${name} 必须绑定路径和 SHA-256`);
  if (work.visual.displayPlanDraftRef && (!Number.isSafeInteger(work.visual.displayPlanDraftRevision) || work.visual.displayPlanDraftRevision < 1)) throw new WorkflowError('V2 当前草图必须绑定登记修订号');
  if (work.visual.sceneDesignRef !== undefined && (route !== 'world-2d' || !work.visual.sceneDesignRef?.path || !/^[a-f0-9]{64}$/.test(work.visual.sceneDesignRef.sha256 ?? ''))) throw new WorkflowError('场景设计引用仅用于 world-2d，且必须绑定路径和 SHA-256');
  if (work.visual.modelBaselineRef !== undefined && (!world3d || !work.visual.modelBaselineRef?.path || !/^[a-f0-9]{64}$/.test(work.visual.modelBaselineRef.sha256 ?? ''))) throw new WorkflowError('模型基线仅用于 world-3d，且必须绑定路径和 SHA-256');
  if (work.visual.modelProductionBasisRef !== undefined && (!world3d || !work.visual.modelProductionBasisRef?.path || !/^[a-f0-9]{64}$/.test(work.visual.modelProductionBasisRef.sha256 ?? ''))) throw new WorkflowError('模型生产基线仅用于 world-3d，且必须绑定路径和 SHA-256');
  if (work.visual.domainEvidenceRef != null && (!work.visual.domainEvidenceRef.path || !/^[a-f0-9]{64}$/.test(work.visual.domainEvidenceRef.sha256 ?? ''))) throw new WorkflowError('单目标领域证据必须包含路径和 SHA-256');
  if (work.workItemType === 'SCENE' && !world3d && work.visual.domainEvidenceRef != null) throw new WorkflowError('SCENE 领域证据必须分别绑定各视觉目标');
  if (work.visual.reuse !== undefined) {
    const reuse = work.visual.reuse;
    if (!reuse || typeof reuse !== 'object' || Array.isArray(reuse)) throw new WorkflowError('visual.reuse 必须是复用来源记录');
    for (const name of Object.keys(reuse)) if (!['sourceWorkItemRef', 'impact', 'reason', 'inheritedReviews', 'targetIds'].includes(name)) throw new WorkflowError(`visual.reuse 包含未知字段：${name}`);
    requireText(reuse.sourceWorkItemRef?.path, 'visual.reuse.sourceWorkItemRef.path');
    requireOneOf(reuse.impact, ['implementation', 'layout', 'assets', 'target'], 'visual.reuse.impact');
    requireText(reuse.reason, 'visual.reuse.reason');
    if (!Array.isArray(reuse.inheritedReviews) || new Set(reuse.inheritedReviews).size !== reuse.inheritedReviews.length || reuse.inheritedReviews.some((name) => !['V2', 'LAYOUTDecomposition', 'LAYOUTLayout'].includes(name))) throw new WorkflowError('visual.reuse.inheritedReviews 只能包含唯一的目标、拆解及布局确认');
    if (reuse.targetIds !== undefined && (work.workItemType !== 'SCENE' || reuse.impact === 'target' || !Array.isArray(reuse.targetIds) || !reuse.targetIds.length || new Set(reuse.targetIds).size !== reuse.targetIds.length || reuse.targetIds.some((id) => typeof id !== 'string' || !id.trim()))) {
      throw new WorkflowError('visual.reuse.targetIds 仅允许场景继承非空、唯一的来源目标');
    }
  }
  if (work.stageId !== 'scene-production') throw new WorkflowError('SCENE/PAGE/DISPLAY_LAYER 必须处于 scene-production');
  if (work.workItemType === 'DISPLAY_LAYER') {
    requireText(work.visual.hostId, 'visual.hostId');
    requireOneOf(work.visual.layerType, ['modal', 'popup', 'drawer', 'toast'], 'visual.layerType');
  } else if (work.visual.hostId !== undefined || work.visual.layerType !== undefined) {
    throw new WorkflowError('只有 DISPLAY_LAYER 可以绑定宿主及层类型');
  }
}

/** 校验工作项外形及跨字段不变量。 */
export function validateWork(work, { repo, requireProfile = true } = {}) {
  if (!work || typeof work !== 'object' || Array.isArray(work)) throw new WorkflowError('Work Item 必须为 JSON 对象');
  for (const field of Object.keys(work)) if (!WORK_FIELDS.has(field)) throw new WorkflowError(`Work Item 包含未知字段：${field}`);
  if (work.schemaVersion !== VERSION) throw new WorkflowError(`Work Item.schemaVersion 必须为 ${VERSION}`);
  for (const field of ['workItemId', 'projectId', 'objective']) requireText(work[field], `Work Item.${field}`);
  requireOneOf(work.stack, STACKS, 'Work Item.stack');
  requireOneOf(work.workItemType, WORK_ITEM_TYPES, 'Work Item.workItemType');
  // 视觉类型必须对应实际可用的领域入口，避免工作项到 V2 才发现无法推进。
  if (work.stack === 'nodejs' && ['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType)) throw new WorkflowError('Node.js 服务端领域合同不支持 SCENE/PAGE/DISPLAY_LAYER');
  if (work.workItemType === 'PAGE' && !['flutter', 'expo', 'esp32', 'taro'].includes(work.stack)) throw new WorkflowError('PAGE 领域合同仅支持 Flutter、Expo、ESP32 或 Taro；游戏显示对象应使用真实 SCENE 或 DISPLAY_LAYER');
  if (work.workItemType === 'SCENE' && ['flutter', 'expo', 'esp32', 'taro'].includes(work.stack)) throw new WorkflowError('Flutter、Expo、ESP32 和 Taro 不支持 SCENE 领域合同；应用显示对象应使用 PAGE 或 DISPLAY_LAYER');
  if (work.workItemType === 'INTEGRATION') {
    requireOneOf(work.integrationPurpose, ['feature', 'final'], 'Work Item.integrationPurpose');
    if (work.integrationPurpose === 'feature' && (work.integrationScopeRef !== undefined || work.integrationEvidenceRef !== undefined)) throw new WorkflowError('早期功能集成不能声明最终集成范围或证据');
    if (work.integrationPurpose === 'final' && work.stageId !== 'global-integration-validation') throw new WorkflowError('最终集成必须处于 global-integration-validation');
    if (work.integrationPurpose === 'feature' && work.stageId !== 'cross-module-integration') throw new WorkflowError('功能集成必须处于 cross-module-integration');
    if (work.integrationEvidenceRef !== undefined && (!work.integrationEvidenceRef?.path || !/^[a-f0-9]{64}$/.test(work.integrationEvidenceRef.sha256 ?? ''))) throw new WorkflowError('最终集成证据必须包含路径和 SHA-256');
    if (work.integrationScopeRef !== undefined && (!work.integrationScopeRef?.path || !/^[a-f0-9]{64}$/.test(work.integrationScopeRef.sha256 ?? ''))) throw new WorkflowError('最终集成范围必须包含路径和 SHA-256');
  } else if (work.integrationPurpose !== undefined || work.integrationScopeRef !== undefined || work.integrationEvidenceRef !== undefined) throw new WorkflowError('只有 INTEGRATION 可以声明集成用途和证据');
  requireOneOf(work.stageId, WORK_STAGES, 'Work Item.stageId');
  if (work.workItemType === 'PROJECT' && !['commercial-initiation', 'requirements-scope', 'global-baseline'].includes(work.stageId)) throw new WorkflowError('PROJECT 只能处于立项、产品规划或技术方案阶段');
  if (work.workItemType === 'FOUNDATION' && work.stageId !== 'foundation-engineering') throw new WorkflowError('FOUNDATION 必须处于基础工程阶段');
  if (work.workItemType === 'MODULE' && work.stageId !== 'scene-production') throw new WorkflowError('MODULE 必须处于模块实现阶段');
  if (work.workItemType !== 'RELEASE' && work.stageId === 'release') throw new WorkflowError('只有 RELEASE 可以处于 release 阶段');
  requireOneOf(work.globalState, Object.keys(TRANSITIONS), 'Work Item.globalState');
  assertWorkflowPolicy(work);
  if (work.workItemType === 'RELEASE') {
    requireOneOf(work.releaseIntent, ['prepare', 'publish'], 'Work Item.releaseIntent');
    if (work.stageId !== 'release') throw new WorkflowError('RELEASE 必须处于 release 阶段');
    if (work.releaseIntent === 'prepare' && work.action?.effects?.includes('publish')) throw new WorkflowError('发布准备工作项不能声明 publish 动作');
  } else if (work.releaseIntent !== undefined) throw new WorkflowError('只有 RELEASE 可以声明 releaseIntent');
  if (!Number.isSafeInteger(work.revision) || work.revision < 0) throw new WorkflowError('Work Item.revision 必须为不小于 0 的整数');
  validatePathList(work.allowedPaths, 'Work Item.allowedPaths');
  validatePathList(work.forbiddenPaths, 'Work Item.forbiddenPaths');
  if (!work.gateStatus || typeof work.gateStatus !== 'object') throw new WorkflowError('Work Item.gateStatus 必须记录 F0–F4');
  for (const gate of GATES) requireOneOf(work.gateStatus[gate], ['PASS', 'FAIL', 'NOT_RUN'], `gateStatus.${gate}`);
  validateGameFields(work, repo);
  // 生产基线和发布依据必须固定为单一版本，不能仅凭同名路径放行。
  for (const field of ['productProjectRef', 'finalIntegrationRef']) {
    const ref = work[field];
    if (ref === undefined) continue;
    const applicable = field === 'productProjectRef' ? !GAME_STACKS.includes(work.stack) && work.workItemType !== 'PROJECT'
      : work.workItemType === 'RELEASE' && work.releaseIntent === 'publish';
    if (!applicable || !/^[a-f0-9]{64}$/.test(ref?.sha256 ?? '') || Object.keys(ref).some((key) => !['path', 'sha256'].includes(key))) {
      throw new WorkflowError(`${field} 必须适用于当前任务且绑定有效 SHA-256`);
    }
    requireText(ref.path, field);
    if (repo) repoPath(repo, ref.path, field);
  }
  for (const name of ['implementationPackageRef', 'evidenceRef', 'globalVisualBaselineRef', 'assetReviewRef', 'grillingRef', 'planningRef', 'foundationVisualRef', 'foundationDesignPreviewRef', 'imageRoutesRef', 'gameProjectRef', 'gameGrillingRef', 'globalDataRef']) {
    const ref = work[name];
    if (ref !== undefined && ref !== null) {
      if (typeof ref !== 'object' || Array.isArray(ref)) throw new WorkflowError(`Work Item.${name} 必须为含 path 的对象或 null`);
      requireText(ref.path, `Work Item.${name}.path`);
      if (repo) repoPath(repo, ref.path, `Work Item.${name}.path`);
    }
  }
  if (typeof work.visualBaselineRequired !== 'boolean') throw new WorkflowError('Work Item.visualBaselineRequired 必须显式为布尔值');
  if (work.globalVisualBaselineRef && !/^[a-f0-9]{64}$/.test(work.globalVisualBaselineRef.sha256 ?? '')) throw new WorkflowError('Work Item.globalVisualBaselineRef 必须绑定 SHA-256');
  if (work.foundationVisualRef && !/^[a-f0-9]{64}$/.test(work.foundationVisualRef.sha256 ?? '')) throw new WorkflowError('Work Item.foundationVisualRef 必须绑定 SHA-256');
  if (work.globalDataRef !== undefined && (work.workItemType !== 'FOUNDATION' || work.workflowMode === 'light'
    || !/^[a-f0-9]{64}$/.test(work.globalDataRef?.sha256 ?? ''))) {
    throw new WorkflowError('Work Item.globalDataRef 仅用于正式阶段 4 基础工程，须绑定 SHA-256');
  }
  if (work.reviewStageRoots !== undefined) {
    const roots = work.reviewStageRoots;
    if (!roots || typeof roots !== 'object' || Array.isArray(roots)) throw new WorkflowError('审阅目录映射必须为对象');
    // 只允许真实轮次的祖先目录，不能用任意目录替换当前审阅依据。
    for (const [stage, root] of Object.entries(roots)) {
      if (![...VISUAL_STAGES, '4', '6', '7', '8'].includes(stage) || typeof root !== 'string' || !root
        || !work.evidenceRoot?.startsWith(root) || !/^(?:-V[23]-r\d+|-return-\d+)*$/.test(work.evidenceRoot.slice(root.length))) {
        throw new WorkflowError('审阅目录必须绑定当前工作项的有效证据轮次');
      }
      if (repo) repoPath(repo, root, '审阅证据目录');
    }
  }
  if (work.foundationStyleReviewRoot !== undefined) {
    if (work.workItemType !== 'FOUNDATION') throw new WorkflowError('foundationStyleReviewRoot 仅用于阶段 4 基础工程');
    requireText(work.foundationStyleReviewRoot, 'Work Item.foundationStyleReviewRoot');
    if (repo) repoPath(repo, work.foundationStyleReviewRoot, '阶段 4 风格审阅目录');
  }
  if (work.foundationDesignPreviewRef && (work.workItemType !== 'FOUNDATION' || work.stageId !== 'foundation-engineering'
    || !/^[a-f0-9]{64}$/.test(work.foundationDesignPreviewRef.sha256 ?? ''))) {
    throw new WorkflowError('Work Item.foundationDesignPreviewRef 仅用于阶段 4 基础工程，须绑定 SHA-256');
  }
  if (work.imageRoutesRef !== undefined && !/^[a-f0-9]{64}$/.test(work.imageRoutesRef?.sha256 ?? '')) throw new WorkflowError('Work Item.imageRoutesRef 必须绑定 SHA-256');
  if (work.planningRef && !/^[a-f0-9]{64}$/.test(work.planningRef.sha256 ?? '')) throw new WorkflowError('Work Item.planningRef 必须绑定冻结计划的 SHA-256');
  // 可见对象的视觉方向必须经确认，不能通过修改工作项标志跳过阶段门。
  if (work.visual && !work.visualBaselineRequired) throw new WorkflowError('视觉工作项必须启用 visualBaselineRequired');
  if (repo) {
    if (typeof work.evidenceRoot !== 'string') throw new WorkflowError('Work Item.evidenceRoot 必须绑定当前证据目录');
    repoPath(repo, work.evidenceRoot, 'Work Item.evidenceRoot');
    readRevisionImpact(repo, work);
    validateModuleChanges(repo, work);
    if (work.visual?.reuse) repoPath(repo, work.visual.reuse.sourceWorkItemRef.path, '视觉复用来源');
  }
  if (work.action && typeof work.action !== 'object') throw new WorkflowError('Work Item.action 必须为对象');
  if (work.action && (!Array.isArray(work.action.effects) || work.action.effects.some((item) => typeof item !== 'string'))) {
    throw new WorkflowError('Work Item.action.effects 必须为字符串数组');
  }
  if (work.action) {
    requireText(work.action.actionId, 'Work Item.action.actionId');
    if (work.action.effects.some((effect) => ['external-write', 'device', 'sign', 'upload', 'publish', 'payment', 'destructive'].includes(effect))) requireText(work.action.target, 'Work Item.action.target');
  }
  if (work.action && work.action.effects.some((item) => !['local-write', 'local-delete', 'external-write', 'device', 'sign', 'upload', 'publish', 'payment', 'destructive'].includes(item))) {
    throw new WorkflowError('Work Item.action.effects 含未知动作类型');
  }
  validateVisual(work);
  if (work.workflowMode !== undefined) requireOneOf(work.workflowMode, ['standard', 'light'], 'workflowMode');
  const business = work.workItemType === 'MODULE' && work.workflowMode !== 'light';
  if (business) requireOneOf(work.moduleStage, VISUAL_STAGES, 'moduleStage');
  else if (work.moduleStage !== undefined || work.modulePlanRef !== undefined) throw new WorkflowError('仅正式非视觉模块使用 moduleStage 和 modulePlanRef');
  for (const key of ['modulePlanRef', 'modulePlanDecisionRef', 'moduleAcceptanceRef', 'moduleIncrementRef', 'moduleVerificationRef', 'productionGroupsRef', 'moduleRunRef']) {
    const ref = work[key];
    if (ref === undefined) continue;
    if (!(business || work.visual) || !ref?.path || !/^[0-9a-f]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError(key + ' 需要模块身份、路径及摘要');
    if (repo) repoPath(repo, ref.path, key);
  }
  validateWorldHudShape(work, { repo });
  if (work.visual?.reviews !== undefined) {
    for (const [name, ref] of Object.entries(work.visual.reviews)) {
      requireOneOf(name, ['V2', 'LAYOUTDecomposition', 'LAYOUTLayout', 'ASSETS', 'V3'], 'visual.reviews key');
      if (ref === null) continue;
      if (!ref || typeof ref.path !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError(`visual.reviews.${name} 必须绑定人工记录路径及 SHA-256`);
      if (repo) repoPath(repo, ref.path, `visual.reviews.${name}.path`);
    }
  }
  if (work.invalidatedRefs !== undefined && (!Array.isArray(work.invalidatedRefs) || work.invalidatedRefs.some((item) => typeof item?.path !== 'string'))) {
    throw new WorkflowError('Work Item.invalidatedRefs 必须由路径引用组成');
  }
  for (const field of ['implementationPackageRef', 'evidenceRef', 'assetReviewRef', 'globalVisualBaselineRef', 'foundationDesignPreviewRef', 'planningRef', 'moduleRunRef', 'moduleAcceptanceRef', 'modulePlanDecisionRef', 'productionGroupsRef']) {
    if (work[field]?.path && work.invalidatedRefs?.some((item) => item.path === work[field].path)) {
      throw new WorkflowError(`${field} 重新绑定了 RETURN 已作废引用`);
    }
  }
  for (const [name, ref] of Object.entries(work.visual?.reviews ?? {})) {
    if (ref?.path && work.invalidatedRefs?.some((item) => item.path === ref.path)) {
      throw new WorkflowError(`visual.reviews.${name} 重新绑定了 RETURN 已作废引用`);
    }
  }
  for (const target of work.visual?.targets ?? []) {
    if (target.assetReviewRef && !/^[a-f0-9]{64}$/.test(target.assetReviewRef.sha256 ?? '')) throw new WorkflowError(`visual.targets.${target.targetId}.assetReviewRef 必须绑定 SHA-256`);
    for (const [name, ref] of Object.entries(target.reviews ?? {})) {
      if (ref !== null && (!ref || typeof ref.path !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? ''))) throw new WorkflowError(`visual.targets.${target.targetId}.reviews.${name} 必须绑定人工记录路径及 SHA-256`);
    }
    for (const ref of [target.referenceTarget, target.domainEvidenceRef, target.assetReviewRef, ...Object.values(target.reviews ?? {})]) {
      if (ref?.path && repo) repoPath(repo, ref.path, 'visual.targets 引用');
      if (ref?.path && work.invalidatedRefs?.some((item) => item.path === ref.path)) throw new WorkflowError(`视觉目标重新绑定已作废引用：${ref.path}`);
    }
  }
  for (const ref of [work.visual?.targetProgressRef, work.visual?.coverageRef, work.visual?.integrationEvidenceRef, work.visual?.functionBaselineRef, work.visual?.modulePlanRef, work.visual?.displayPlanDraftRef, work.visual?.displayPlanReviewRef, work.visual?.moduleDesignRef, work.visual?.moduleDesignReviewRef, work.visual?.moduleRuntimeRef, work.visual?.versionDesignSnapshotRef, work.visual?.modelBaselineRef, work.visual?.modelProductionBasisRef, work.visual?.sceneDesignRef, work.visual?.domainEvidenceRef, work.visual?.visualResearchRef, work.visual?.levelAssemblyRef, work.visual?.levelAssemblySnapshotRef]) {
    if (ref && !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError('visual 场景证据引用必须绑定 SHA-256');
    if (ref?.path && repo) repoPath(repo, ref.path, 'visual 场景证据引用');
    if (ref?.path && work.invalidatedRefs?.some((item) => item.path === ref.path)) throw new WorkflowError('visual 重新绑定了 RETURN 已作废引用');
    if (ref?.path && work.invalidatedRefs?.some((item) => repo ? fileIdentityKey(repo, item.path) === fileIdentityKey(repo, ref.path) : item.path === ref.path)) throw new WorkflowError(`视觉清单重新绑定已作废引用：${ref.path}`);
  }
  if (work.assetReviewRef && !/^[a-f0-9]{64}$/.test(work.assetReviewRef.sha256 ?? '')) throw new WorkflowError('assetReviewRef 必须绑定 SHA-256');
  if (work.transitionHistory !== undefined && !Array.isArray(work.transitionHistory)) throw new WorkflowError('Work Item.transitionHistory 必须为数组');
  if (work.returnRecord !== undefined) {
    if (!work.returnRecord || typeof work.returnRecord !== 'object' || typeof work.returnRecord.reason !== 'string' ||
        typeof work.returnRecord.affectedScope !== 'string' || !['BASELINE', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING'].includes(work.returnRecord.returnState) ||
        !Array.isArray(work.returnRecord.invalidatedRefs)) throw new WorkflowError('Work Item.returnRecord 必须记录原因、范围、推导恢复点和失效引用');
    if (repo && typeof work.returnRecord.evidenceRoot === 'string') repoPath(repo, work.returnRecord.evidenceRoot, 'returnRecord.evidenceRoot');
    if (work.globalState === 'RETURN' && work.returnRecord.resolvedAt !== null) throw new WorkflowError('RETURN 状态的恢复记录必须尚未解决');
    if (work.globalState !== 'RETURN' && work.returnRecord.resolvedAt === null) throw new WorkflowError('未解决的 RETURN 不能通过 BLOCKED/其他状态绕过');
  }
  if (work.globalState === 'RETURN' && !work.returnRecord && !work.gameReturnReason) throw new WorkflowError('RETURN 状态缺少 affected-scope 恢复记录');
  if (work.globalState === 'BLOCKED' && (!work.blockedRecord || work.blockedRecord.resolvedAt !== null)) throw new WorkflowError('BLOCKED 状态必须记录尚未解决的阻断入口');
  if (work.blockedRecord !== undefined && work.blockedRecord !== null) {
    if (typeof work.blockedRecord.reason !== 'string' || !['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING'].includes(work.blockedRecord.returnState)) {
      throw new WorkflowError('Work Item.blockedRecord 无效');
    }
    if (work.globalState !== 'BLOCKED' && work.blockedRecord.resolvedAt === null) throw new WorkflowError('未解决的 BLOCKED 不能由其他状态绕过');
  }
  if (work.grillingRef && work.grillingRef.path === undefined) throw new WorkflowError('待决拷问必须绑定文件记录');
  if (work.productionScopeRef !== undefined) {
    const ref = work.productionScopeRef;
    if (!ref || typeof ref !== 'object' || Array.isArray(ref) || Object.keys(ref).some((key) => !['path', 'sha256'].includes(key)) || typeof ref.path !== 'string' || !ref.path.trim() || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError('productionScopeRef 必须绑定实际路径与 SHA-256');
    if (!['MODULE', 'SCENE', 'PAGE', 'DISPLAY_LAYER', 'INTEGRATION'].includes(work.workItemType)) throw new WorkflowError('生产范围仅用于功能、显示对象及集成工作项');
    // 最终集成消费总范围，其他工作项只能代表其中一个明确的生产批次。
    if (work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final') {
      if (work.productionBatchId !== undefined || work.productionDependencies !== undefined) throw new WorkflowError('最终集成不能缩为单个 productionBatchId 或批次依赖');
    } else requireText(work.productionBatchId, 'productionBatchId');
    if (repo) readBoundProductionScope(repo, work);
  } else if (work.productionBatchId !== undefined || work.productionDependencies !== undefined) throw new WorkflowError('生产批次与依赖必须同时绑定 productionScopeRef');
  if (requireProfile && repo) loadProfile(repo, work.stack);
  return work;
}

/** 验证资源路径数组及标准化结果。 */
export function validatePathList(paths, label) {
  if (!Array.isArray(paths)) throw new WorkflowError(`${label} 必须为数组`);
  for (const path of paths) requireText(path, label);
}

/** 检查路径声明同时符合工作范围、排除规则和技术栈允许目录。 */
export function assertOwnedPath(repo, work, profile, value) {
  const normalized = repoPath(repo, value, '实施路径').relative;
  const allowed = work.allowedPaths.some((pattern) => pathMatch(normalized, pattern));
  const forbidden = work.forbiddenPaths.some((pattern) => pathMatch(normalized, pattern));
  if (!allowed) throw new WorkflowError(`实施路径不在 allowedPaths：${normalized}`, 'PATH_OUT_OF_SCOPE');
  if (forbidden) throw new WorkflowError(`实施路径命中 forbiddenPaths：${normalized}`, 'FORBIDDEN_PATH');
  // profile.runtimeRoots 仅作为初始化默认范围；明确授权的其他路径由 Work Item 控制。
  return normalized;
}

/** 判断类型是否需要视觉目标和阶段确认。 */
export function needsVisual(work) { return ['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType); }

/** 为用户交付输出计算统一类别标签。 */
export function categoryOf(work) { return workCategory(work.workItemType); }
