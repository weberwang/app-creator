import { confirmFixtureArt } from './foundation-art-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { initializeWork, transitionWork, completeUnit, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { canExploreRequirements, exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { loadProfile } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { attachFigmaBaselineFixture } from './figma-app-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { moduleCardPlanFixture, withModuleRules } from './module-rules-fixture.mjs';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { GAME_STACKS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { unitySdkAsyncPackage } from '../../skills/app-skill-runtime/unity-sdk-async.mjs';
import { readJson } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { moduleEntryCoverage } from '../../skills/app-domain-toolkit/scripts/visual/module-observations.mjs';

const qualityDimensions = ['themeFit', 'audienceFit', 'taskReadability', 'viewingComfort', 'artCompletion'];

/** 正式送审夹具通过真实入口补齐两级分析。保留已有建议和选择，初始化本身不写 V0。 */
export async function prepareExploration(repo, workItem) {
  const work = loadWork(repo, workItem);
  if (work.stageId !== 'scene-production' || !canExploreRequirements(work)) return;
  for (const scope of ['project', 'module']) {
    const args = { repo, workItem, scope, loadWork };
    const { metadata } = await exploreRequirements(args);
    const current = metadata.requirementExploration[scope];
    if (current.state === 'inherited' || current.analysis) continue;
    const analysis = scope === 'project' ? '按已确定目标先交付核心操作，再验证跨模块联动和数据恢复。'
      : work.objective + '。覆盖入口、正常结果和失败重试，验证重复操作不会重复提交。';
    const recommendation = scope === 'project' ? '建议先验证主要操作，再接入依赖模块，便于隔离故障。'
      : '建议保留操作结果和重试入口，避免中断后丢失进度。';
    const spec = await putJson(repo, 'fixtures/v0-' + work.workItemId + '-' + scope + '.json',
      { action: 'analyze', analysis, recommendation, assistantMessageRef: '夹具推荐记录 ' + work.workItemId,
        // 通用游戏夹具没有玩家数据，先验证已有操作，不能凭样例数量虚构扩量结论。
        ...(current.playDepthRequired && { liveOps: { target: 'prototype', plan: 'none', recommendation: '原型暂不开放活动',
          reason: '先确认操作反馈是否清楚', metric: '观察玩家能否自主再试一轮' }, playDepth: {
          type: 'other', boundary: 'prototype', source: 'design', choice: 'unknown', coverage: 'unknown',
          genres: ['arcade'], dimensions: {
            core: { status: 'unknown', finding: '尚未观察首次操作反馈' },
            strategy: { status: 'unknown', finding: '需要验证操作时机的取舍' },
            content: { status: 'unknown', finding: '首轮还未完成体验验证' },
            growth: { status: 'na', finding: '独立挑战没有角色培养' },
            goals: { status: 'na', finding: '本轮只验证单次完成' },
            replay: { status: 'unknown', finding: '尚无连续挑战记录' },
            monetization: { status: 'enough', finding: '基础挑战没有付费门槛' },
            retention: { status: 'unknown', finding: '尚未观察回访动机' },
          },
          baseline: '当前只覆盖首轮操作及结果', gap: '还不清楚玩家能否独立选择下一步', evidence: '仅有本批设计说明，尚未试玩',
          arc: ['识别行动目标', '选择操作时机', '根据反馈调整'], verification: '第二轮撤去提示后观察能否自主调整操作',
        } }),
        monetization: { recommendation: '沿用当前权益，不新增入口', reason: '核心任务应能按现有承诺完成' },
        flow: scope === 'project' ? ['验证核心操作', '联调依赖模块', '验证数据恢复'] : ['进入模块', '执行操作', '核对结果', '失败重试'],
        basisVersion: current.basisVersion });
    await exploreRequirements({ ...args, spec });
  }
}

/** 独立审阅卡夹具也要有完整 V0。已有方案直接复用，避免覆盖测试专门准备的输入。 */
export async function prepareReviewAnalysis(repo, workItem, work) {
  work ??= await readWork(repo, workItem);
  const target = work.visual ?? work;
  if (!target.modulePlanRef) {
    const plan = moduleCardPlanFixture('feature', '核对本批入口与实际操作');
    target.modulePlanRef = await frozenReview(repo, await putJson(repo, 'fixtures/' + work.workItemId + '-analysis.json', plan));
    await putJson(repo, workItem, work);
  }
  await prepareExploration(repo, workItem);
}

/** 构建隔离项目并通过正式 init 接口建立类型有效的 Work Item。 */
export async function createFixture({ id = 'sample', stack = 'flutter', type = 'FOUNDATION', releaseIntent, designRoute,
  designImageMethod, objective = '建立一项可验证交付' } = {}) {
  const repo = await mkdtemp(resolve(tmpdir(), 'app-workflow-'));
  // 既有场景夹具覆盖图片确认链，显式标注为纯界面；世界场景由专用夹具提供真实空间依据。
  const route = type === 'SCENE' ? designRoute ?? 'game-ui' : designRoute;
  const result = await initializeWork({ repo, args: { id, stack, type, objective,
    ...(route && { 'design-route': route }), ...(releaseIntent && { 'release-intent': releaseIntent }),
    ...(designImageMethod && { 'design-image-method': designImageMethod }) } });
  if (type === 'FOUNDATION') {
    const work = await readWork(repo, result.metadata.workItemPath);
    await putFoundationDataFixture(repo, work);
  }
  return { repo, workPath: result.metadata.workItemPath, result };
}

/** 在临时项目中写入合成阶段材料，供控制器验证路径与绑定关系。 */
export async function put(repo, path, content = '合成验证记录\n') {
  const absolute = resolve(repo, ...path.split('/'));
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content, 'utf8');
  return path;
}

/** 读取当前工作项并保存更改，便于测试只验证已记录的客观事实。 */
export async function readWork(repo, workPath) {
  return JSON.parse(await readFile(resolve(repo, ...workPath.split('/')), 'utf8'));
}

/** 通过工坊真实请求绑定合成执行记录，候选测试不实际清理或改写工程资源。 */
export async function completePackagingCheck(repo, call, platformId, revision) {
  const { requestId } = await call('request_platform_release_action', { platformId, revision, action: 'run-packaging',
    packagingTasks: ['cleanup', 'compression'] });
  const { projectId } = await call('read_platform_release_request', { platformId, requestId });
  const evidencePath = `checks/${requestId}.json`;
  await putJson(repo, evidencePath, { projectId, requestId,
    cleanup: { successfulRuns: 1, observation: '合成清理记录，已核对临时构建文件和保留项' },
    compression: { successfulRuns: 2, observation: '合成压缩记录，两轮均已生成并校验资源候选' } });
  await call('record_platform_release_action', { platformId, requestId, status: 'completed', evidencePath });
  return evidencePath;
}

/** 写出机器可读记录，自动建立项目内父目录。 */
export async function putJson(repo, path, value) {
  return put(repo, path, `${JSON.stringify(value, null, 2)}\n`);
}

/** 仅在模拟完整 Unity 基础工程的临时项目中提供必备依赖清单与解析记录。 */
export async function putUnityDependencyFixture(repo) {
  const { id, source } = unitySdkAsyncPackage;
  await putJson(repo, 'Packages/manifest.json', { dependencies: { [id]: source } });
  await putJson(repo, 'Packages/packages-lock.json', { dependencies: { [id]: { version: source, depth: 0 } } });
}

/** 提供测试用的真实空清单，由正式阶段迁移负责冻结。 */
export async function putFoundationDataFixture(repo, work, records = []) {
  const path = `${work.evidenceRoot}/global-data.json`;
  await putJson(repo, path, {
    schemaVersion: '1.0', scope: 'global', workItemId: work.workItemId, objectId: work.workItemId,
    projectId: work.projectId, stack: work.stack,
    checkedFlows: [{ id: 'fixture-flow', description: '已核对测试流程的共享数据需求。' }],
    dataLayer: { records, ...(!records.length && { noDataReason: '测试场景无需单独共享实体。' }) },
  });
  return path;
}

/** 生成五个模拟人工审阅结果及对应合成材料。 */
export async function createQualityChecks(repo, prefix, { pass = true } = {}) {
  const checks = [];
  for (const [index, dimension] of qualityDimensions.entries()) {
    const evidenceRef = `${prefix}/${index}-${dimension}.md`;
    await put(repo, evidenceRef, `${dimension} 的模拟审阅记录。\n`);
    checks.push({ dimension, status: pass ? 'PASS' : 'NOT_RUN', ...(pass ? { evidenceRef } : {}) });
  }
  return checks;
}

/** 返回绑定视觉对象与模拟人工记录消息引用的阶段确认材料。 */
export function reviewRecord({ objectId, stage, purpose, userMessageRef, targetRef, candidateId, qualityChecks }) {
  return {
    schemaVersion: '1.0', objectId, ...(candidateId ? { candidateId } : {}), stage,
    purpose, decision: 'APPROVED', userMessageRef,
    ...(targetRef ? { targetRef } : {}), ...(qualityChecks ? { qualityChecks } : {}),
  };
}

/** 将合成审阅与真实文件摘要绑定，模拟用户确认时冻结的目标和图像。 */
export async function putVisualReview(repo, path, review, workItemId, targetPath, decompositionPath, targetId = review.objectId) {
  /** 按文件真实内容冻结测试引用，确保更换来源会使审批失效。 */
  const identity = async (value) => ({ path: value });
  const target = await identity(review.targetRef);
  const referenceTarget = await identity(targetPath);
  return putJson(repo, path, { ...review, workItemId, targetId, referenceTarget,
    ...(decompositionPath ? { decompositionReviewRef: await identity(decompositionPath) } : {}) });
}

/** 对当前确认记录生成工作项中的冻结引用。 */
export async function frozenReview(repo, path) {
  return { path };
}

/** 用真实文件摘要和不同于初次确认的答复模拟立项后的共用走查。 */
export async function projectGrillingFixture(repo, workPath, decision, status = 'CLOSED') {
  const { workItemId } = await readWork(repo, workPath);
  const path = await putJson(repo, 'proposal/grilling.json', {
    schemaVersion: '1.0', workItemId, status, userMessageRef: 'user:round',
    decisions: [{ question: '首版聚焦什么？', answer: '处理待办', userMessageRef: 'user:answer' }],
  });
  return { grillingRef: await frozenReview(repo, path), grillingAfterUserMessageRef: decision.approval.userMessageRef };
}

/** 在隔离夹具中绑定显示方案与模拟人工确认，供视觉阶段合同测试使用。 */
export async function confirmDisplayPlanFixture(repo, work) {
  const prefix = `fixtures/${work.workItemId}/display-plan`;
  const planPath = `${prefix}.json`;
  // 单业务状态也可分成两个显示阶段；有独立处理状态的夹具则沿用第二个 V1 状态。
  const { entries } = await readWork(repo, work.visual.modulePlanRef.path);
  const [ready, working = ready] = entries.filter(({ kind }) => kind === 'state');
  await putJson(repo, planPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef,
    designSummary: '依据模块方案设计显示状态与布局',
    entities: [{ id: 'status', name: '状态', fields: [{ id: 'label', name: '标签', type: 'string', meaning: '当前状态' }] }],
    sketches: [{ id: 'ready', name: '准备', stateId: ready.id, state: '准备', regions: [{ label: '内容', x: 0, y: 0, width: 100, height: 100 }] },
      { id: 'working', name: '处理中', stateId: working.id, state: '处理中', regions: [{ label: '进度', x: 0, y: 0, width: 100, height: 100 }] }],
  });
  const target = await frozenReview(repo, planPath);
  const reviewPath = `${prefix}-review.json`;
  await putJson(repo, reviewPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    stage: 'V2', purpose: 'display-plan', decision: 'APPROVED',
    userMessageRef: 'test-only://display-plan', targetRef: target.path,
  });
  work.visual.displayPlanReviewRef = await frozenReview(repo, reviewPath);
  work.visual.displayPlanDraftRef = target;
  work.visual.displayPlanDraftRevision = work.revision + 1;
  return { planPath, reviewPath };
}

/** 生成含人工确认记录和冻结身份的合成全局方向，供独立模块和从零项目共用。 */
export async function prepareGlobalVisualFixture(repo, target) {
  const prefix = `fixtures/${target.workItemId}`;
  if (!target.globalVisualBaselineRef) {
    const checks = await createQualityChecks(repo, `${prefix}/quality`);
    const candidates = [];
    for (const candidateId of ['direction-a', 'direction-b', 'direction-c']) {
      const path = await put(repo, `${prefix}/${candidateId}.png`, syntheticDesignPng(candidateId));
      candidates.push({ candidateId, path, qualityChecks: candidateId === 'direction-a' ? checks : qualityDimensions.map((dimension) => ({ dimension, status: 'NOT_RUN' })) });
    }
    const chosen = await frozenReview(repo, candidates[0].path);
    const reviewPath = `${prefix}/baseline-review.json`;
    await putJson(repo, reviewPath, { ...reviewRecord({ objectId: `${target.workItemId}-baseline`, stage: 'BASELINE', purpose: 'visual-baseline', candidateId: 'direction-a', userMessageRef: 'test://baseline', targetRef: chosen.path, qualityChecks: checks }) });
    const baselinePath = `${prefix}/baseline.json`;
    await putJson(repo, baselinePath, {
      schemaVersion: '1.0', baselineId: `${target.workItemId}-baseline`, projectId: target.projectId, stack: target.stack,
      visualResearchRef: visualResearchFixture(repo, target.projectId, target.stack),
      candidates, selectedCandidateId: 'direction-a', selectionReviewRef: await frozenReview(repo, reviewPath),
    });
    target.globalVisualBaselineRef = await frozenReview(repo, baselinePath);
    if (['flutter', 'expo'].includes(target.stack) && target.workItemType !== 'SCENE') attachFigmaBaselineFixture(repo, target);
  }
  return target.globalVisualBaselineRef;
}

/** 为隔离项目建立经真实控制器完成的全局视觉来源和本轮模块方案。 */
export async function prepareFormalVisualFixture({ repo, workPath }) {
  const target = await readWork(repo, workPath);
  const prefix = `fixtures/${target.workItemId}`;
  const baselineRef = await prepareGlobalVisualFixture(repo, target);
  const foundationResult = await initializeWork({ repo, args: { id: `foundation-${target.workItemId}`, stack: target.stack, type: 'FOUNDATION', objective: '建立基础工程及全局视觉', 'project-id': target.projectId } });
  const foundationPath = foundationResult.metadata.workItemPath;
  let foundation = await readWork(repo, foundationPath);
  await putFoundationDataFixture(repo, foundation);
  const foundationRefPath = `${prefix}/foundation-visual.json`;
  const route = ['flutter', 'expo'].includes(target.stack) && target.workItemType !== 'SCENE' ? 'figma-app' : 'image';
  await putJson(repo, foundationRefPath, { schemaVersion: '1.0', foundationWorkItemPath: foundationPath, projectId: target.projectId, stack: target.stack,
    baselineDecisionRef: await confirmFixtureArt(repo, foundationPath, foundation, [baselineRef]), baselines: [{ route, ref: baselineRef }] });
  foundation.foundationVisualRef = await frozenReview(repo, foundationRefPath);
  foundation.globalState = 'REVIEW';
  foundation.gateStatus.F0 = foundation.gateStatus.F1 = foundation.gateStatus.F2 = 'PASS';
  await putJson(repo, foundationPath, foundation);
  const unitPath = target.stack === 'unity' ? `Assets/Scripts/${foundation.workItemId}.cs`
    : target.stack === 'cocos' ? 'assets/foundation.ts'
    : ['threejs', 'phaser'].includes(target.stack) ? 'src/game/foundation.ts' : 'lib/foundation.dart';
  const { packPath, units } = await bindImplementation({ repo, work: foundation, workPath: foundationPath, stage: 'foundation', unitPaths: [unitPath] });
  const pack = await readWork(repo, packPath);
  pack.systemCoverage.modules[0].designRefs.push(foundation.foundationVisualRef);
  await putJson(repo, packPath, pack);
  await transitionWork({ repo, workItem: foundationPath, to: 'IMPLEMENTING', args: {} });
  foundation = await readWork(repo, foundationPath);
  await submitPassingUnits({ repo, work: foundation, workPath: foundationPath, packPath, units });
  await completeUnit({ repo, workItem: foundationPath, resultPath: units[0].resultPath });
  foundation = await readWork(repo, foundationPath);
  await bindEvidence({ repo, work: foundation, workPath: foundationPath, packPath, stage: 'foundation' });
  for (const to of ['VALIDATING', 'PASSED', 'COMPLETE']) await transitionWork({ repo, workItem: foundationPath, to, args: {} });

  const planPath = `${prefix}/module-plan.json`;
  const plan = withModuleRules({ schemaVersion: '1.0', workItemId: target.workItemId, objectId: target.visual.objectId,
    ...(target.visual.levelAssemblyRequired ? { levelAssembly: { scope: 'assembly', assemblySource: 'editor',
      entryPath: 'assets/level.ts', representativeLevelId: 'fixture-level',
      parts: [{ partId: 'wall', kind: 'reusable', purpose: '限制通行', constraints: '保持碰撞边界' }] } } : {}),
    ...(target.workItemType === 'DISPLAY_LAYER' ? { hostId: target.visual.hostId } : {}),
    dependencies: [], entries: [['function', 'open'], ['state', 'ready'], ['step', 'enter']].map(([kind, id]) => ({
      kind, id, description: `测试 ${kind} ${id}`, acceptance: '满足约定结果', requirementId: 'fixture-requirement-1', command: 'node --version',
    })) }, { game: GAME_STACKS.includes(target.stack) });
  await putJson(repo, planPath, plan);
  target.visual.modulePlanRef = await frozenReview(repo, planPath);
  target.foundationVisualRef = await frozenReview(repo, foundationRefPath);
  target.gateStatus.F0 = target.gateStatus.F1 = 'PASS';
  await putJson(repo, workPath, target);
  return { plan, foundationPath, baselineRef, foundationRefPath, planPath };
}

/** 编辑器界面源由实施单元交付，观测阶段只回读同一路径，避免完成单元后新增未登记文件。 */
function editorFixturePaths(repo, work, data) {
  const paths = new Map();
  if (loadProfile(repo, work.stack).sharedCapabilities.includes('editor-display-authoring')) {
    for (const group of data.groups.filter(row => ['ui', 'hud'].includes(row.kind))) {
      paths.set(group.id, work.stack === 'roblox' ? 'fixture.rbxlx' : 'assets/' + group.id + '.prefab');
    }
  }
  return paths;
}

/** 建立当前阶段的唯一实施包与执行结果路径。 */
export async function bindImplementation({ repo, work, workPath, stage, commands = ['node --version'], unitPaths = ['lib/sample.dart'], resultPaths }) {
  // 完成后续作和局部修订均要保留上次执行包，不能覆盖已经冻结的来源。
  const revised = work.moduleRevision || work.moduleIncrementRef || (work.moduleChanges?.length && work.invalidatedRefs?.length);
  const packPath = `.workflow-control/implementation-packages/${work.workItemId}-${stage}${revised ? "-r" + work.revision : ""}.json`;
  const units = unitPaths.map((path, index) => ({
    unitId: `unit-${index + 1}`, sequence: index + 1,
    type: work.workItemType === 'PAGE' ? 'PAGE' : work.workItemType === 'SCENE' ? 'SCENE' : 'MODULE',
    owner: 'test-owner', paths: [path], resultPath: resultPaths?.[index] ?? `${work.evidenceRoot}/${stage}-unit-${index + 1}.json`,
    acceptanceCommands: commands,
  }));
  if (stage === 'V3' && work.productionGroupsRef && units.length) {
    const data = await readWork(repo, work.productionGroupsRef.path);
    // 多组可以共用同一场景，统一交给首个单元，避免重复声明文件所有权。
    for (const path of new Set(editorFixturePaths(repo, work, data).values())) {
      const files = work.stack === 'cocos' ? [path, path + '.meta', path.replace(/\.prefab$/, '.scene')] : [path];
      for (const file of files) if (!unitPaths.includes(file)) units[0].paths.push(file);
    }
  }
  await putJson(repo, packPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack,
    ...(work.productionScopeRef && { productionScopeRef: work.productionScopeRef, productionBatchId: work.productionBatchId,
      productionDependencies: work.productionDependencies }),
    workItemType: work.workItemType, ...(work.visual ? { visualStage: stage } : {}), executionUnits: units,
    systemCoverage: createSystemCoverage(repo, work, units),
  });
  work.implementationPackageRef = { path: packPath };
  await putJson(repo, workPath, work);
  return { packPath, units };
}

/** 按实施计划写出非空命令输出和与计划逐项一致的结果。 */
export async function submitPassingUnits({ repo, work, workPath, packPath, units, declaredPaths }) {
  const results = [];
  for (const [index, unit] of units.entries()) {
    const files = declaredPaths?.[index] ?? unit.paths;
    for (const path of files) await put(repo, path);
    // Cocos 依靠 AssetDB 和场景序列化引用确认真实消费。合成源、元数据和宿主必须一同交付。
    if (work.stack === 'cocos') for (const path of files.filter(file => file.endsWith('.prefab'))) {
      const scene = path.replace(/\.prefab$/, '.scene');
      if (!files.includes(path + '.meta') || !files.includes(scene)) continue;
      const uuid = randomUUID();
      const name = path.split('/').at(-1).replace(/\.prefab$/, '');
      await putJson(repo, path, [{ __type__: 'cc.Prefab', data: { __id__: 1 } },
        { __type__: 'cc.Node', _name: name, _children: [{ __id__: 2 }] }, { __type__: 'cc.Node', _name: 'Label' }]);
      await putJson(repo, path + '.meta', { importer: 'prefab', uuid });
      await putJson(repo, scene, [{ __type__: 'cc.Scene', _name: name, _children: [{ __id__: 1 }] },
        { __type__: 'cc.Node', _name: name, _prefab: { __id__: 2 } },
        { __type__: 'cc.PrefabInfo', asset: { __uuid__: uuid, __expectedType__: 'cc.Prefab' } }]);
    }
    const commandOutputs = [];
    for (const [commandIndex, command] of unit.acceptanceCommands.entries()) {
      const outputFile = `${work.evidenceRoot}/command-${unit.unitId}-${commandIndex + 1}.txt`;
      await put(repo, outputFile, `exitCode=0\n${command}\n`);
      commandOutputs.push({ command, exitCode: 0, outputFile });
    }
    const resultPath = unit.resultPath;
    await putJson(repo, resultPath, {
      schemaVersion: '1.0', status: 'PASS', workItemId: work.workItemId, stack: work.stack,
      implementationPackageRef: packPath, unitId: unit.unitId, sequence: unit.sequence,
      exitCode: 0, files, commandOutputs,
    });
    results.push(resultPath);
  }
  return results;
}

/** 仅用于隔离测试项目，合成独立的模块运行测量，不能作为正式项目的运行记录。 */
export function observationFixture(repo, work, data, plan, report) {
  const keys = moduleEntryCoverage(repo, data, plan);
  const first = readJson(repo, work.implementationPackageRef.path).executionUnits[0];
  const entryRef = report.entryRef ?? { path: readJson(repo, first.resultPath).files[0] };
  const sources = new Map(data.groups.map(group => [group.id, group.sourceRef]));
  return {
    schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack,
    objectId: work.visual?.objectId, hostId: work.visual?.hostId,
    implementationPackageRef: work.implementationPackageRef, productionGroupsRef: work.productionGroupsRef,
    entryRef, entryPoint: work.visual ? '从首页进入测试模块' : '调用本地模块的测试入口',
    unverified: work.visual ? ['manual-experience', 'manual-visual'] : [], sessionId: report.sessionId,
    visualRestoration: report.visualRestoration,
    observations: report.observations.map(({ outputRef, ...row }, index) => ({
      ...row, sourceRef: sources.get(row.groupId), entryKeys: keys.get(JSON.stringify([row.groupId, row.stateId])),
      startMs: index * 20, endMs: index * 20 + 10, budgetMs: 16,
    })),
  };
}

/** 由同一轮测试工程材料产生运行报告和原始记录，供手工提交与自动装配两条夹具路径复用。 */
export async function writeRuntimeFixture(repo, work, report) {
  const data = await readWork(repo, work.productionGroupsRef.path);
  const plan = await readWork(repo, data.modulePlanRef.path);
  const path = work.evidenceRoot + '/observations.json';
  const sessionId = report.engineSessionId ?? 'synthetic-' + work.revision;
  const runtime = { ...report, workItemId: work.workItemId, stack: work.stack, productionGroupsRef: work.productionGroupsRef,
    sessionId, observations: report.observations.map(row => ({ ...row, outputRef: { path } })) };
  await putJson(repo, path, observationFixture(repo, work, data, plan, runtime));
  return [
    { category: 'module-observations', path },
    { category: 'module-runtime', path: await putJson(repo, work.evidenceRoot + '/runtime.json', runtime) },
  ];
}

/** 绑定包含 profile 要求类别的合成非空证据材料。 */
export async function bindEvidence({ repo, work, workPath, packPath, stage, extraCategories = [] }) {
  const profile = loadProfile(repo, work.stack);
  const categories = [...new Set([
    ...(work.workItemType === 'FOUNDATION' && GAME_STACKS.includes(work.stack)
      ? ['architecture-structure'] : profile.evidenceRequirements.engineering),
    ...(stage === 'ASSETS' ? profile.evidenceRequirements.assetImport ?? [] : []),
    ...(stage === 'V3' && work.visual ? profile.evidenceRequirements.visual : []),
    ...extraCategories,
  ])];
  const items = [];
  for (const category of categories) {
    const path = `${work.evidenceRoot}/${stage}-${category}.txt`;
    await put(repo, path, `${category}：此固定文件只作为合同测试夹具。\n`);
    items.push({ category, status: 'PASS', path });
  }
  if (stage === 'V3' && work.productionGroupsRef) {
    const { fixtureRestoration } = await import('./target-fixture.mjs');
    const data = await readWork(repo, work.productionGroupsRef.path);
    const editorPaths = editorFixturePaths(repo, work, data);
    const observations = data.groups.flatMap(group => (group.stateIds.length ? group.stateIds : [undefined])
      .map((stateId, index) => ({ groupId: group.id, stateId, consumer: group.name,
        action: '调用' + group.name + '入口', result: group.name + '返回当前' + (stateId ?? '业务') + '数据',
        ...(group.hudRestoration && { hudNodes: [{ id: 'score', value: '99', fontSize: 18, fontFamily: 'Arial',
          color: '#ffffff', align: 'center', lineCount: 1, missingGlyphs: 0, clipped: false,
          bounds: { x: 18, y: 15, width: 22, height: 18 }, visibleBounds: { x: 18, y: 15, width: 22, height: 18 } }] }),
        ...(editorPaths.has(group.id) && { editorSources: [{ sourceRef: { path: editorPaths.get(group.id) },
          savedNodes: [group.id + '/Label'], runtimeOrigins: [{ path: group.id + '/Label' }] }] }),
        // 现有逐组观察模拟一次空态到有数据的切换，共用输入目标只在首个适用状态登记。
        ...(index === 0 && group.assembly === 'dynamic-container' && { itemCounts: [0, 2] }),
        ...(index === 0 && group.inputTargets && { inputTargets: group.inputTargets }),
        ...(group.art?.length && { art: group.art }),
        ...(index === 0 && group.feedbackEvents && {
          action: '确认进入当前关卡或界面', result: '立即显示当前内容，高亮按时消退，状态标记继续可见',
          feedbackEvents: group.feedbackEvents.map(row => row.event),
        }) })));
    // 世界环境绑定当前分组，不要求原生场景额外交付模型专项合同。
    const environment = {};
    if (work.visual?.designRoute === 'world-3d') {
      const { environmentReadbackFixture } = await import('./world3d-fixture.mjs');
      environment.engineSessionId = 'synthetic-module';
      const output = environmentReadbackFixture(work, work.productionGroupsRef, environment.engineSessionId);
      const path = await putJson(repo, work.evidenceRoot + '/environment.json', output);
      items.push({ category: 'world-environment', status: 'PASS', path });
      environment.environmentRef = await frozenReview(repo, path);
      if (!data.visualTarget?.masterRef) {
        const { syntheticDesignPng } = await import('./visual-image-fixture.mjs');
        const capture = await put(repo, work.evidenceRoot + '/world.png', syntheticDesignPng('合成机位', 64, 36));
        items.push({ category: 'world-capture', status: 'PASS', path: capture });
      }
    }
    const evidence = await writeRuntimeFixture(repo, work, {
      ...environment, observations, ...await fixtureRestoration(repo, work, data.visualTarget, items),
    });
    items.push(...evidence.map(item => ({ ...item, status: 'PASS' })));
  }
  const manifestPath = work.productionGroupsRef ? work.evidenceRoot + '/manifest.json' : `.workflow-control/evidence/${work.workItemId}/${stage}-manifest.json`;
  await putJson(repo, manifestPath, {
    schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack,
    implementationPackageRef: packPath, ...(work.visual ? { visualStage: stage } : {}), items,
  });
  work.evidenceRef = { path: manifestPath };
  work.gateStatus.F3 = 'PASS';
  await putJson(repo, workPath, work);
}

/** 在临时项目执行一个已冻结的 Flutter 单元及 evidence 门。 */
export async function runEngineeringStage(context, stage, { beforePassed } = {}) {
  let work = await readWork(context.repo, context.workPath);
  work.gateStatus.F2 = 'PASS';
  work.gateStatus.F3 = 'NOT_RUN';
  await putJson(context.repo, context.workPath, work);
  if (work.globalState === 'PROPOSAL') {
    const moved = await transitionWork({ repo: context.repo, workItem: context.workPath, to: 'REVIEW', args: {} });
    assert.equal(moved.status, 'PASS');
    work = await readWork(context.repo, context.workPath);
  }
  await putJson(context.repo, context.workPath, work);
  // 合成工程同样遵循栈内正式源码根目录，避免通过无关语言的文件冒充交付。
  const unitPaths = work.stack === 'cocos' ? ['assets/sample.ts'] : work.stack === 'nodejs' ? ['src/sample.ts']
    : ['threejs', 'phaser'].includes(work.stack) ? ['src/game/sample.ts'] : ['lib/sample.dart'];
  const { packPath, units } = await bindImplementation({ repo: context.repo, work, workPath: context.workPath, stage, unitPaths });
  const started = await transitionWork({ repo: context.repo, workItem: context.workPath, to: 'IMPLEMENTING', args: {} });
  assert.ok(started.stage.endsWith('/IMPLEMENTING'));
  work = await readWork(context.repo, context.workPath);
  await submitPassingUnits({ repo: context.repo, work, workPath: context.workPath, packPath, units });
  work = await readWork(context.repo, context.workPath);
  await completeUnit({ repo: context.repo, workItem: context.workPath, resultPath: units[0].resultPath });
  work = await readWork(context.repo, context.workPath);
  await bindEvidence({ repo: context.repo, work, workPath: context.workPath, packPath, stage });
  const validating = await transitionWork({ repo: context.repo, workItem: context.workPath, to: 'VALIDATING', args: {} });
  assert.ok(validating.stage.endsWith('/VALIDATING'));
  if (stage === 'V3' && work.productionGroupsRef) return readWork(context.repo, context.workPath);
  if (beforePassed) await beforePassed(await readWork(context.repo, context.workPath));
  const passed = await transitionWork({ repo: context.repo, workItem: context.workPath, to: 'PASSED', args: {} });
  assert.ok(passed.stage.endsWith('/PASSED'));
  return await readWork(context.repo, context.workPath);
}

/** 把 RELEASE 工作项推进到批准等待态，真实发布动作仍由人工流程执行。 */
export async function readyForRelease(fixture) {
  let work = await readWork(fixture.repo, fixture.workPath);
  // 提前声明发布目标，确保准备流程本身不要求尚未发生的批准。
  work.action = { actionId: 'store-release', effects: ['publish'], target: 'production-store' };
  work.gateStatus.F0 = 'PASS';
  work.gateStatus.F1 = 'PASS';
  work.gateStatus.F4 = 'NOT_RUN';
  await putJson(fixture.repo, fixture.workPath, work);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BASELINE', args: {} });
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PROPOSAL', args: {} });
  work = await runEngineeringStage(fixture, 'release');
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASE_APPROVAL_REQUIRED', args: {} });
  return await readWork(fixture.repo, fixture.workPath);
}

/** 记录精确绑定当前发布动作与用户消息的审批材料。 */
export function approveRelease(work) {
  work.action.approval = {
    workItemId: work.workItemId, stack: work.stack, stageId: work.stageId,
    actionId: work.action.actionId, effects: ['publish'], target: work.action.target,
    userMessageRef: 'chat://release-approval',
  };
  work.gateStatus.F4 = 'PASS';
}

