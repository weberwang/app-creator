import { existsSync } from 'node:fs';
import { GAME_STACKS, GATES, STAGES, VERSION } from './constants.mjs';
import { atomicWriteJson, repoPath, WorkflowError } from './io.mjs';
import { loadProfile, requireOneOf, requireText, validateWork } from './validation.mjs';
import { withWorkLock } from './work-lock.mjs';
import { archivedWorkPath, assertActiveWorkPath } from './work-source.mjs';
import { response } from './responses.mjs';
import { bindProductionScope } from './production-scope.mjs';
import { probeDesignCodex, withInitializedImageRoutes } from './image-route-policy.mjs';
import { bindGameArchitecture } from './game-project.mjs';
import { bindProductProject } from './product-stage-gates.mjs';
import { bindReleaseIntegration } from './release-integration.mjs';
import { registeredProjects } from './project-presence.mjs';

/** 创建不覆盖已有文件的最小 Work Item 与固定目录布局。 */
export async function initializeWork({ repo, args, workflowEntry = false, probeCodex = probeDesignCodex, prepare }) {
  requireText(args?.id, '--id');
  validateDesignOptions(args);
  const workPath = args['work-item'] ?? `.workflow-control/work-items/${args.id}.json`;
  /** 同名工作项始终在自身锁内创建。 */
  const create = () => withWorkLock(repo, workPath, () => initializeWorkLocked({ repo, args, workflowEntry, probeCodex, prepare }));
  // 不同 ID 的并发立项也要串行复核唯一性，防止两个草稿同时阻塞后续生产。
  return args.type === 'PROJECT' ? withWorkLock(repo, '.workflow-control/project-registration', create) : create();
}

/** 在创建锁和目录前拒绝不适用于当前对象的设计路线及用途。 */
function validateDesignOptions(args) {
  const stack = args.stack;
  const type = args.type ?? 'FOUNDATION';
  const route = args['design-route'];
  const intent = args['design-intent'];
  const designSource = args['design-source'];
  const appVisual = ['flutter', 'expo', 'esp32', 'taro'].includes(stack) && ['PAGE', 'DISPLAY_LAYER'].includes(type);
  const gameScene = ['unity', 'cocos', 'phaser', 'threejs', 'roblox'].includes(stack) && type === 'SCENE';
  if (designSource !== undefined || args['design-source-message'] !== undefined || args['design-source-scope'] !== undefined) {
    if (!appVisual || (stack === 'esp32' && route !== 'figma-app')) throw new WorkflowError('设计来源仅适用于 Figma App 路线');
    requireOneOf(designSource ?? 'imagegen', ['imagegen', 'figma-direct'], '--design-source');
    if (designSource === 'figma-direct') {
      requireText(args['design-source-message'], '--design-source-message');
      requireText(args['design-source-scope'], '--design-source-scope');
    } else if (args['design-source-message'] !== undefined || args['design-source-scope'] !== undefined) throw new WorkflowError('仅明确选择其他路线时记录来源指令及范围');
  }
  if (route !== undefined) {
    requireOneOf(route, ['figma-app', 'world-2d', 'world-3d', 'game-ui'], '--design-route');
    if (['world-2d', 'world-3d', 'game-ui'].includes(route) && !gameScene) throw new WorkflowError(`${route} 设计路线仅适用于游戏 SCENE`);
    if (route === 'figma-app' && !appVisual) throw new WorkflowError('设计路线和用途仅适用于非游戏 App 页面与显示层');
  }
  if (intent !== undefined) {
    if (gameScene) {
      if (intent !== 'implementation') throw new WorkflowError('游戏场景设计路线只支持 implementation，不支持仅设计提案');
    } else if (!appVisual) throw new WorkflowError('设计路线和用途仅适用于非游戏 App 页面与显示层');
    else requireOneOf(intent, ['implementation', 'proposal'], '--design-intent');
  }
}

/** 在已取得 Work Item 排他锁后执行初始化，避免同名并发创建竞争。 */
async function initializeWorkLocked({ repo, args, workflowEntry, probeCodex, prepare }) {
  const id = args.id;
  const stack = args.stack;
  const type = args.type ?? 'FOUNDATION';
  const mode = args.mode ?? 'standard';
  const objective = args.objective;
  requireText(id, '--id');
  requireText(objective, '--objective');
  requireOneOf(type, ['PROJECT', 'FOUNDATION', 'MODULE', 'SCENE', 'PAGE', 'DISPLAY_LAYER', 'INTEGRATION', 'RELEASE'], '--type');
  const profile = loadProfile(repo, stack);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id)) throw new WorkflowError('--id 只能包含字母、数字、点、下划线和短横线');
  const workPath = args['work-item'] ?? `.workflow-control/work-items/${id}.json`;
  const workTarget = repoPath(repo, workPath, 'Work Item 输出路径');
  assertActiveWorkPath(workTarget.relative);
  // 项目发现与生产校验只能看到标准目录，禁止将项目登记在扫描范围之外。
  if (type === 'PROJECT' && workTarget.relative !== `.workflow-control/work-items/${id}.json`) {
    throw new WorkflowError('PROJECT 必须保存在默认工作项目录并以工作项 ID 命名');
  }
  if (existsSync(workTarget.absolute)) throw new WorkflowError(`拒绝覆盖现有 Work Item：${workPath}`, 'ALREADY_EXISTS');
  // 默认的证据和审阅索引按 ID 组织。删除后复用 ID 会把被删除项的材料误作新项的依据。
  if (existsSync(repoPath(repo, archivedWorkPath(id)).absolute)) {
    throw new WorkflowError('此工作项 ID 已有删除存档，请换用新 ID 或恢复原记录', 'ALREADY_EXISTS');
  }
  const visualType = ['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(type);
  // 独立 HUD 共享玩法场景的世界与关卡，不能因 SCENE 的默认值再次触发世界制作。
  const sceneRoute = args['design-route'] ?? (args['mount-layer'] === 'hud' ? 'game-ui' : 'world-2d');
  const integrationPurpose = type === 'INTEGRATION' ? (args['integration-purpose'] ?? 'feature') : undefined;
  if (integrationPurpose !== undefined) requireOneOf(integrationPurpose, ['feature', 'final'], '--integration-purpose');
  if (type !== 'INTEGRATION' && args['integration-purpose'] !== undefined) throw new WorkflowError('只有 INTEGRATION 可以使用 --integration-purpose');
  if (args.stage !== undefined) {
    if (type !== 'PROJECT') throw new WorkflowError('只有 PROJECT 可以指定产品规划阶段');
    if (args.stage === STAGES[2] && !GAME_STACKS.includes(stack)) throw new WorkflowError('技术方案须以已确认的 PRD 为依据，请从 requirements-scope 开始');
    requireOneOf(args.stage, GAME_STACKS.includes(stack) ? [STAGES[0]] : STAGES.slice(0, 2), '--stage');
  }
  if (visualType && type === 'DISPLAY_LAYER') {
    requireText(args['host-id'], '--host-id');
    requireOneOf(args['layer-type'], ['modal', 'popup', 'drawer', 'toast'], '--layer-type');
  }
  const work = {
    schemaVersion: VERSION,
    workItemId: id,
    projectId: args['project-id'] ?? 'default-project',
    stack,
    workItemType: type,
    stageId: type === 'PROJECT' ? (args.stage ?? 'commercial-initiation') : type === 'INTEGRATION' ? (integrationPurpose === 'final' ? 'global-integration-validation' : 'cross-module-integration') : type === 'RELEASE' ? 'release' : type === 'FOUNDATION' ? 'foundation-engineering' : 'scene-production',
    globalState: mode === 'light' ? 'REVIEW' : 'INTAKE',
    workflowMode: mode,
    ...(type === 'MODULE' && mode === 'standard' ? { moduleStage: 'V1' } : {}),
    ...(type === 'RELEASE' ? { releaseIntent: args['release-intent'] ?? 'prepare' } : {}),
    ...(type === 'INTEGRATION' ? { integrationPurpose } : {}),
    objective,
    // 技术栈根目录用于发现文件。默认允许项目内常规实现，显式权限和受保护路径另行核对。
    allowedPaths: ['**'],
    forbiddenPaths: ['node_modules/**', '**/.git/**', '**/Library/**', '**/Temp/**'],
    gateStatus: Object.fromEntries(GATES.map((gate) => [gate, 'NOT_RUN'])),
    revision: 0,
    ...(type === 'PROJECT' && GAME_STACKS.includes(stack) ? { gameStageRefs: {} } : {}),
    implementationPackageRef: null,
    planningRef: null,
    evidenceRef: null,
    globalVisualBaselineRef: null,
    assetReviewRef: null,
    grillingRef: null,
    visualBaselineRequired: visualType,
    evidenceRoot: `.workflow-control/evidence/${id}`,
    ...(visualType ? { visual: {
      objectId: args['object-id'] ?? id,
      stageModel: 'module-four-phase-v1',
      stage: 'V1',
      ...(type === 'SCENE'
        ? { designRoute: sceneRoute, ...(sceneRoute !== 'game-ui' ? { levelAssemblyRequired: true } : {}),
            ...(args['design-intent'] !== undefined ? { designIntent: args['design-intent'] } : {}) }
        : ['flutter', 'expo', 'taro'].includes(stack) || args['design-route'] || args['design-intent']
          ? { designRoute: args['design-route'] ?? 'figma-app', designIntent: args['design-intent'] ?? 'implementation', designSource: args['design-source'] === 'figma-direct' ? { kind: 'figma-direct', userMessageRef: args['design-source-message'], scope: args['design-source-scope'] } : { kind: 'imagegen' } } : {}),
      ...(type === 'DISPLAY_LAYER' ? { hostId: args['host-id'], layerType: args['layer-type'] } : {}),
      ...(type === 'SCENE' ? (sceneRoute === 'world-3d' ? {} : { targets: [] }) : { reviews: {} }),
    } } : {}),
  };
  bindGameArchitecture(repo, work, { source: args['game-project'], mount: args['mount-layer'] });
  // 平台候选允许单独登记，实际执行仍受工作流及发布门禁约束。
  if (type === 'PROJECT' && !GAME_STACKS.includes(stack) && registeredProjects(repo, work).length) {
    throw new WorkflowError('同项目同技术栈已有 PROJECT，请继续已有工作项');
  }
  if (type !== 'RELEASE' || work.releaseIntent !== 'prepare') bindProductProject(repo, work);
  bindReleaseIntegration(repo, work, args['final-integration']);
  if (type !== 'RELEASE' && args['release-intent'] !== undefined) throw new WorkflowError('只有 RELEASE 可以使用 --release-intent');
  for (const key of ['production-scope', 'production-batch', 'production-dependencies']) if (args[key] !== undefined) requireText(args[key], `--${key}`);
  bindProductionScope(repo, work, { scopePath: args['production-scope'], batchId: args['production-batch'], dependenciesPath: args['production-dependencies'] });
  validateWork(work, { repo });
  return withInitializedImageRoutes(repo, work, args, { workflowEntry, workPath, probeCodex }, async (imageRoutes) => {
    // 新机制的首批差异和初始状态必须一起发布，不能先留下没有待审记录的空工作项。
    if (prepare) {
      await prepare(work, workPath);
      validateWork(work, { repo });
    }
    await atomicWriteJson(repo, workPath, work);
    return response({ repo, status: 'PASS', work, changed: true, metadata: { workItemPath: workPath, stackProfile: profile.displayName, ...(imageRoutes ? { imageRoutes } : {}) } });
  });
}
