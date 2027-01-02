import { approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
/** 通过合成材料检验公共控制器协议；不启动引擎，也不代替用户验收。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { advanceVisual, initializeWork, inspect, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { validateWork } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { validateWorld2DDesign } from '../../skills/app-workflow-control/scripts/runtime/scene-design-contract.mjs';
import { assertBatchGraybox } from '../../skills/app-workflow-control/scripts/runtime/game-graybox.mjs';
import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';
import { bindMonetizationSource } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { reuseVisualReviews } from '../../skills/app-workflow-control/scripts/runtime/visual-reuse.mjs';
import { minimalPng, validManifest } from '../../skills/cocos-game-asset-integration/scripts/visual-manifest-test-fixtures.mjs';
import { fixtureLayoutDocument } from '../../skills/cocos-domain-contracts/scripts/v2-layout-source-test-fixtures.mjs';
import { createFixture, createQualityChecks, frozenReview, prepareFormalVisualFixture, put, putJson, putVisualReview, readWork, reviewRecord, runEngineeringStage } from './controller-fixture.mjs';
import { confirmModuleDesignFixture } from './module-design-fixture.mjs';
import { setup as setupReview } from './stage5-review-fixture.mjs';

/** 写出合成空间依据并以真实文件路径建立关联。 */
async function fixture(t) {
  const repo = await mkdtemp(resolve(tmpdir(), 'scene-design-'));
  const initialized = await initializeWork({ repo, args: { id: 'scene-design', stack: 'cocos', type: 'SCENE', 'object-id': 'main-gameplay', objective: '验证默认二维场景空间设计' } });
  const f = { repo, workPath: initialized.metadata.workItemPath };
  t.after(() => rm(f.repo, { recursive: true, force: true }));
  let work = await readWork(f.repo, f.workPath);
  assert.equal(work.visual.designRoute, 'world-2d');
  work.globalState = 'REVIEW';
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  await putJson(f.repo, f.workPath, work);

  work = await readWork(f.repo, f.workPath);
  const context = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, objectId: work.visual.objectId };
  const json = async (path, value) => { await putJson(f.repo, path, value); return frozenReview(f.repo, path); };
  const file = async (path) => { await put(f.repo, path, '仅供测试的合成材料\n'); return frozenReview(f.repo, path); };
  const scopeIds = ['entry'];
  const spatialSpecRef = await json('spec/space.json', { ...context, dimension: 2, units: 'm', scopeIds, regions: [{ id: 'entry' }], playerScale: [1, 2], viewport: { width: 1280, height: 720 } });
  const layoutRef = await file('assets/layout.ts');
  const commandEvidenceRef = await file(`${work.evidenceRoot}/layout-command.txt`);
  const checks = [];
  for (const id of ['camera', 'navigation', 'collision', 'interaction']) checks.push({ id, status: 'PASS', evidenceRef: await file(`${work.evidenceRoot}/layout-${id}.txt`) });
  const layoutRunRef = await json(`${work.evidenceRoot}/layout-run.json`, { ...context, phase: 'layout', executionMode: 'engine', engineSessionId: 'synthetic-session', startedAt: '2026-11-15T00:00:00Z', completedAt: '2026-11-15T00:01:00Z', sceneRef: layoutRef, commandEvidenceRef, checks });
  const contract = { ...context, designRoute: 'world-2d', scopeIds, spatialSpecRef, layoutRef, layoutRunRef };
  const bind = async (path = 'spec/design.json') => { work = await readWork(f.repo, f.workPath); work.visual.sceneDesignRef = await json(path, contract); await putJson(f.repo, f.workPath, work); };
  const approve = async ({ reviewOnly = false } = {}) => {
    contract.reviewRef = await json('review/scene.json', { ...context, kind: 'scene-design-review', rounds: 1, status: 'COMPLETE', basisRefs: [spatialSpecRef, layoutRef, layoutRunRef], issues: [] });
    if (!reviewOnly) contract.spaceApprovalRef = await json('review/space.json', { ...context, stage: 'V2', purpose: 'space-baseline', decision: 'APPROVED', userMessageRef: 'test-only://human-message', subjectRef: spatialSpecRef, basisRefs: [layoutRef, layoutRunRef, contract.reviewRef] });
    await bind();
  };
  return { ...f, context, contract, evidenceRoot: work.evidenceRoot, json, bind, approve };
}

/** 绑定 Cocos 原生目标、场景覆盖和模块覆盖，测试可经真实门禁冻结二维空间。 */
async function confirmSceneDesign(f) {
  const work = await readWork(f.repo, f.workPath);
  const manifest = validManifest();
  Object.assign(manifest, { visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'in-progress', workItemId: work.workItemId });
  await putJson(f.repo, manifest.scene_reconstruction_contract.layout_decomposition.layout_source.nodes_file, fixtureLayoutDocument(manifest.scene_reconstruction_contract));
  const domainPath = await putJson(f.repo, 'spec/cocos-v2.json', manifest);
  const image = await put(f.repo, 'evidence/visual/mockup.png', minimalPng(390, 844));
  const target = { targetId: 'entry', candidateId: manifest.candidateVersion, sceneId: work.visual.objectId, stateId: 'default', viewport: { width: 390, height: 844 }, scope: 'entry', referenceTarget: await frozenReview(f.repo, image) };
  const review = await putVisualReview(f.repo, 'review/entry-v2.json', reviewRecord({
    objectId: target.sceneId, candidateId: target.candidateId, stage: 'V2', purpose: 'target', targetRef: image,
    userMessageRef: 'test-only://target', qualityChecks: await createQualityChecks(f.repo, 'review/entry-quality'),
  }), work.workItemId, image, null, target.targetId);
  work.visual.targets = [{ ...target, domainEvidenceRef: { path: domainPath }, reviews: { V2: await frozenReview(f.repo, review) } }];
  work.visual.coverageRef = await f.json('spec/coverage.json', {
    workItemId: work.workItemId, sceneId: target.sceneId, status: 'CONFIRMED', userMessageRef: 'test-only://coverage', targetIds: [target.targetId], targets: [target],
  });
  await confirmModuleDesignFixture(f.repo, work, [{ targetRef: target.referenceTarget }]);
  await putJson(f.repo, f.workPath, work);
}

test('世界场景初始化后立即交接 V1 设计任务，纯界面和 App 不交接', async (t) => {
  const repo = await mkdtemp(resolve(tmpdir(), 'scene-design-dispatch-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const [id, stack, type, route, expected] of [
    ['world2d', 'cocos', 'SCENE', undefined, 'world-2d'],
    ['world3d', 'threejs', 'SCENE', 'world-3d', 'world-3d'],
    ['game-ui', 'cocos', 'SCENE', 'game-ui', undefined],
    ['app-page', 'flutter', 'PAGE', undefined, undefined],
    ['result-popup', 'cocos', 'DISPLAY_LAYER', undefined, undefined],
    ['service-module', 'nodejs', 'MODULE', undefined, undefined],
  ]) await t.test(id, async () => {
    const result = await initializeWork({ repo, args: { id, stack, type, objective: '核对 V1 设计任务分流',
      'object-id': `${id}-object`, ...(route && { 'design-route': route }),
      ...(type === 'DISPLAY_LAYER' && { 'host-id': 'game-ui-object', 'layer-type': 'modal' }) } });
    const task = expected && { stage: 'V1', workItemId: id, objectId: `${id}-object`, designRoute: expected };
    const workItem = result.metadata.workItemPath;
    const before = await readWork(repo, workItem);
    for (const output of [result, inspect({ repo, workItem }), inspect({ repo, workItem, check: true })]) {
      assert.deepEqual(output.metadata.sceneDesignTask, task);
      assert.equal(output.next.filter((step) => step.includes('场景／关卡设计')).length, expected ? 1 : 0);
      // 纯界面游戏也可能承载整局玩法，弹窗和非游戏工作项不承担首模块交付。
      assert.equal(output.next.some((step) => step.includes('#game-app-first-module')), type === 'SCENE');
      if (expected) assert.match(output.next.join(' '), /正式场景／关卡设计.*胜负条件.*场景衔接.*生成规则/);
      // 三维空间风险只在世界路线分流，二维、纯界面和非游戏路线不增加灰模前置。
      for (const hint of ['先确认机位稿再制作正式场景', '灰模', 'spatialRisk']) {
        assert.equal(output.next.some((step) => step.includes(hint)), expected === 'world-3d', hint);
      }
      assert.equal(output.next.filter((step) => step.includes('#module-composition')).length, 1);
      assert.equal(output.next.filter((step) => step.includes('#v1-review-deduplication')).length, 1);
      assert.equal(output.next.some((step) => step.includes('一套原创推荐模块方案')), ['cocos', 'threejs'].includes(stack));
      // 非视觉服务沿调用方契约推进，无需准备显示草图。
      assert.equal(output.next.filter((step) => step.includes('#v1-display-requirements')).length, type === 'MODULE' ? 0 : 1);
    }
    if (id === 'world2d') {
      // F0 尚未完成时，安全运行仍可提示在 V1 核对设计任务的适用性。
      const controller = resolve('skills/app-workflow-control/scripts/workflow-control.mjs');
      const run = spawnSync(process.execPath, [controller, 'run', '--repo', repo, '--work-item', workItem], { encoding: 'utf8', windowsHide: true });
      assert.equal(run.status, 2, run.stdout + run.stderr);
      assert.deepEqual(JSON.parse(run.stdout).metadata.sceneDesignTask, task);
    }
    assert.deepEqual(await readWork(repo, workItem), before);
  });
});

test('V1 自检只在方案首次送审前提示，其他卡片不占用方案的自检机会', async t => {
  const { repo, workPath, work, call, save } = await setupReview(t);
  // 模拟已通过范围和基线检查的正式草案，避免前置阻断掩盖审阅状态。
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  await putJson(repo, workPath, work);
  const binding = { repo, workItem: workPath };
  /** 每次重新加载工作项，验证跨会话恢复时沿用原有审阅槽。 */
  const questions = () => inspect(binding).next.filter(step => step.includes('是否完整？能否更好？'));
  const before = await readWork(repo, workPath);
  assert.equal(questions().length, 1);
  assert.deepEqual(await readWork(repo, workPath), before);
  await save({ kind: 'display-requirements', reviewId: 'display' });
  const display = await call('show_stage5_review');
  await call('submit_stage5_review', { token: display.token, decision: 'APPROVED' });
  assert.equal(questions().length, 1);
  await save({}, 'approval/module.json');
  const args = { workItemPath: workPath, manifestPath: 'approval/module.json' };
  const card = await call('show_stage5_review', args);
  assert.deepEqual(questions(), []);
  await call('submit_stage5_review', { token: card.token, decision: 'REJECTED', feedback: '补充异常恢复条件' });
  assert.deepEqual(questions(), []);
  await save({ title: '修订后的模块方案' }, args.manifestPath);
  const revised = await call('show_stage5_review', args);
  await call('submit_stage5_review', { token: revised.token, decision: 'APPROVED' });
  const approved = inspect(binding);
  assert.equal(approved.status, 'PASS', approved.blocking.join(' '));
  assert.doesNotMatch(approved.next.join(' '), /是否完整？能否更好？/);
});

test('模块拆解提示仅覆盖正式方案阶段，恢复或后续状态不重复发起', () => {
  const work = {
    stack: 'cocos', stageId: 'scene-production', workItemType: 'SCENE', workflowMode: 'standard',
    globalState: 'INTAKE', visual: { stage: 'V1', designRoute: 'world-2d' },
  };
  const hasComposition = (candidate) => response({ status: 'PASS', work: candidate }).next.some((step) => step.includes('#module-composition'));
  for (const state of ['INTAKE', 'BASELINE', 'PROPOSAL']) assert.equal(hasComposition({ ...work, globalState: state }), true);
  for (const state of ['REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED', 'BLOCKED', 'RETURN', 'COMPLETE']) {
    assert.equal(hasComposition({ ...work, globalState: state }), false);
  }
  assert.equal(hasComposition({ ...work, visual: { ...work.visual, stage: 'V2' } }), false);
  assert.equal(response({ status: 'PASS', work: { ...work, visual: { ...work.visual, stage: 'V2' } } }).next
    .some((step) => step.includes('#v1-display-requirements')), false);
  assert.equal(hasComposition({ ...work, workflowMode: 'light' }), false);
  assert.equal(hasComposition({ ...work, stageId: 'foundation-engineering', workItemType: 'FOUNDATION' }), false);
  // 接手审查中的 V1 仍按差异送审，后续阶段和轻量流程无需增加这一步。
  const review = { ...work, globalState: 'REVIEW' };
  const reviewGuidance = (candidate) => response({ status: 'PASS', work: candidate }).next
    .filter((step) => step.includes('#v1-review-deduplication'));
  assert.equal(reviewGuidance(review).length, 1);
  assert.match(reviewGuidance(review)[0], /只提交新增、实质变更或缺少有效确认的内容/);
  assert.equal(reviewGuidance({ ...review, workflowMode: 'light' }).length, 0);
  assert.equal(reviewGuidance({ ...review, visual: { ...review.visual, stage: 'V2' } }).length, 0);
});

/** 同一产品可以有不同类型的模块，盈利设计只能在本轮 V1 策划时发起。 */
test('V1 根据本轮盈利选择推演具体模块，缺少产品决定时不擅自添加商业功能', () => {
  const work = { stack: 'flutter', stageId: 'scene-production', workItemType: 'PAGE', workflowMode: 'standard',
    globalState: 'PROPOSAL', visual: { stage: 'V1' } };
  /** 只提取盈利专项，避免将其他设计步骤的措辞当成验证结果。 */
  const guidance = (candidate, status = 'PASS') => response({ status, work: candidate }).next
    .filter((step) => step.includes('#feature-monetization-impact')).join('');
  assert.match(guidance(work), /先核对本版已确认的盈利模式.*不擅自加入/u);
  for (const [id, expected] of [
    ['iap', /商品、价格.*购买确认.*发放与恢复/u], ['ads', /激励广告.*频控.*中断/u],
    ['hybrid', /内购和广告.*优先级.*叠加/u], ['paid-download', /商店完成.*资格恢复.*不在产品内再次收费/u],
  ]) {
    const productProjectRef = {};
    bindMonetizationSource(productProjectRef, id);
    const current = { ...work, productProjectRef };
    assert.match(guidance(current), expected);
    assert.match(guidance({ ...current, workItemType: 'DISPLAY_LAYER' }), /触发点.*抑制条件.*盈利功能点.*恢复及验收.*无合适机会时保留原路径/u);
    assert.equal(guidance({ ...current, workflowMode: 'light' }), '');
    assert.equal(guidance(current, 'BLOCKED'), '');
    for (const stage of ['V2', 'V3', 'V4']) assert.equal(guidance({ ...current, visual: { stage } }), '');
  }
});

test('V2 只在游戏模块准备新视觉方案时提示单套原创推荐设计', () => {
  const work = {
    stack: 'cocos', stageId: 'scene-production', workItemType: 'SCENE', workflowMode: 'standard',
    globalState: 'PROPOSAL', visual: { stage: 'V2', modulePlanRef: { path: 'module-plan.json' } },
  };
  /** 保证默认推荐只在正式游戏设计的出稿入口出现。 */
  const hasRecommendation = (candidate) => response({ status: 'PASS', work: candidate }).next
    .some((step) => step.includes('一套原创推荐视觉设计'));
  assert.equal(hasRecommendation(work), true);
  assert.match(response({ status: 'PASS', work }).next.join(' '), /阶段 4 全局稿仅作美术参考.*全部适用要素.*独立设计玩法稿.*程序化生成规则/);
  assert.match(response({ status: 'PASS', work }).next.join(' '), /composition.*低干扰区域.*constraints.*遮挡边界/);
  assert.equal(hasRecommendation({ ...work, stack: 'flutter', workItemType: 'PAGE' }), false);
  assert.equal(hasRecommendation({ ...work, visual: { ...work.visual, moduleDesignRef: { path: 'approved-design.json' } } }), false);
});

test('应用分阶段核对任务、导航、输入边界与人工体验，游戏共用组件状态规则，无界面服务不接收设计任务', () => {
  const base = { stageId: 'scene-production', workItemType: 'PAGE', workflowMode: 'standard', globalState: 'PROPOSAL' };
  /** 经控制器读取各阶段指令，排除仅在单个美术辅助函数中生效的情况。 */
  const guide = (stack, stage, changes = {}) => response({ status: 'PASS', work: {
    ...base, stack, visual: { stage, modulePlanRef: { path: 'plan.json' } }, ...changes,
  } }).next.join(' ');
  /** 项目定义和技术方案尚无页面，防止导航规划只在已有页面时出现。 */
  const projectGuide = (stack, stageId = 'requirements-scope', globalState = 'PROPOSAL') => guide(stack, undefined, {
    stageId, globalState, workItemType: 'PROJECT', visual: undefined,
  });
  /** 游戏和应用都应在同一父容器内切换状态，只有应用需要规划一级导航。 */
  function checkComponents(stack, baseline, plan, draft, implementation) {
    const container = ['禁止按状态拆分组件', 'Tabs', '父容器'];
    for (const [phase, hints, terms] of [
      ['技术方案', baseline, container], ['V1', plan, container],
      ['V2', draft, ['状态差异', '组件标识']], ['V3', implementation, ['切换', '同一父容器']],
    ]) {
      for (const term of terms) assert.ok(hints.includes(term), `${stack} ${phase}缺少「${term}」提示`);
    }
  }
  for (const stack of ['flutter', 'expo', 'taro', 'esp32']) {
    const plan = guide(stack, 'V1');
    assert.match(plan, /app-task-design.*任务频率.*权限受限.*失败与恢复/);
    const draft = guide(stack, 'V2');
    assert.match(draft, /已确认稿只核对还原与适配.*composition.*信息分组.*constraints.*输入限制/);
    assert.doesNotMatch(draft, /玩法焦点|gameStyle|游戏 App 禁用/);
    const implementation = guide(stack, 'V3', { globalState: 'IMPLEMENTING' });
    assert.match(implementation, /长内容.*键盘遮挡.*焦点顺序.*输入保留/);
    const baseline = projectGuide(stack, 'global-baseline', 'INTAKE');
    checkComponents(stack, baseline, plan, draft, implementation);
    const navigation = ['一级入口', '底部导航', '共用', '独立导航页'];
    for (const [phase, hints, terms] of [
      ['项目范围', projectGuide(stack), navigation],
      ['技术方案', baseline, ['底部导航', '唯一宿主']],
      ['页面方案', plan, navigation],
      ['页面设计', draft, ['底部导航', '复用']],
      ['页面实现', implementation, ['底部导航', '切换', '返回']],
    ]) {
      for (const term of terms) assert.ok(hints.includes(term), `${stack} ${phase}缺少「${term}」提示`);
    }
    const review = guide(stack, 'V4', { globalState: 'VALIDATING' });
    assert.match(review, /请用户按目标显示尺寸完成一次常用任务.*从中断处继续/);
    assert.doesNotMatch(review, /写进实际提示词|可绘制均匀纯色/);
  }
  assert.doesNotMatch(guide('flutter', 'V4', { visual: { stage: 'V4', designIntent: 'proposal' } }), /完成一次常用任务/);
  const visualRules = /底部导航|按状态拆分组件|组件标识|同一父容器/;
  assert.doesNotMatch(projectGuide('nodejs'), visualRules);
  assert.doesNotMatch(projectGuide('nodejs', 'global-baseline', 'INTAKE'), visualRules);
  const stages = [['V1', 'PROPOSAL'], ['V2', 'PROPOSAL'], ['V3', 'IMPLEMENTING']];
  for (const stack of ['nodejs', 'esp32']) {
    for (const [moduleStage, globalState] of stages) {
      const hints = guide(stack, moduleStage, { workItemType: 'MODULE', visual: undefined, moduleStage, globalState });
      if (moduleStage === 'V1') assert.doesNotMatch(hints, /app-task-design|同屏信息/);
      assert.doesNotMatch(hints, visualRules);
    }
  }
  for (const stack of ['cocos', 'threejs', 'unity', 'phaser', 'roblox']) {
    const baseline = projectGuide(stack, 'global-baseline', 'INTAKE');
    const scene = stages.map(([stage, globalState]) => guide(stack, stage, {
      workItemType: 'SCENE', globalState, visual: { stage, designRoute: 'game-ui' },
    }));
    checkComponents(stack, baseline, ...scene);
    // 游戏可用底部导航举例，但不能要求套用应用的一级入口和路由规划。
    for (const hints of [projectGuide(stack), baseline, ...scene]) {
      assert.doesNotMatch(hints, /一级入口|独立导航页|各标签的内容路由/);
    }
  }
});

test('游戏分组交接在 V2 分开世界与界面，运行验证覆盖状态转换', () => {
  const base = { stack: 'cocos', workItemType: 'SCENE', stageId: 'scene-production', globalState: 'PROPOSAL' };
  for (const [designRoute, owner] of [['world-2d', 'level_designer_2d'], ['world-3d', 'level_designer_3d']]) {
    const result = response({ status: 'PASS', work: { ...base, visual: { stage: 'V2', designRoute } } });
    assert.equal(result.metadata.sceneHandoff.owner, owner);
    const guide = result.next.join(' ');
    assert.match(guide, /按组整理 UI、HUD、游戏内容/);
    // 二维新稿只整批确认一次。纯三维世界仍走空间与原生场景验证，不能强加平面制图节点。
    if (designRoute === 'world-2d') assert.match(guide, /V2\.1 等待整批人工确认.*确认后推理父级/);
    else assert.doesNotMatch(guide, /等待.*确认|设计稿.*整批/);
    assert.doesNotMatch(guide, /逐张.*送审/);
  }
  const run = response({ status: 'PASS', work: { ...base, visual: { stage: 'V3', designRoute: 'game-ui' } } });
  assert.match(run.next.join(' '), /逐态验证.*转换与恢复/);
  assert.match(run.next.join(' '), /常态、普通反馈和关键事件.*连发与中断恢复/);
  const review = response({ status: 'PASS', work: { ...base, globalState: 'VALIDATING', visual: { stage: 'V4', designRoute: 'game-ui' } } });
  assert.match(review.next.join(' '), /请用户按目标显示尺寸.*连续操作.*叠加与收尾/);
  assert.doesNotMatch(review.next.join(' '), /可绘制均匀纯色|写进实际提示词/);
});

test('二维世界使用布局合同并拒绝灰模与灰模运行字段', async (t) => {
  const f = await fixture(t);
  await f.bind();
  const current = await readWork(f.repo, f.workPath);
  assert.doesNotThrow(() => validateWorld2DDesign(f.repo, current));
  for (const field of ['blockoutRef', 'blockoutRunRef']) {
    f.contract[field] = f.contract.layoutRef;
    await f.bind();
    const work = await readWork(f.repo, f.workPath);
    assert.throws(() => validateWorld2DDesign(f.repo, work), new RegExp(field));
    delete f.contract[field];
  }
});

test('二维空间版本、区域和路线错绑不能通过功能门', async (t) => {
  for (const mutation of ['path', 'scope', 'route']) {
    await t.test(mutation, async (st) => {
      const f = await fixture(st);
      if (mutation === 'path') f.contract.layoutRef.path = 'missing-layout.json';
      if (mutation === 'scope') f.contract.scopeIds = ['other'];
      if (mutation === 'route') f.contract.designRoute = 'world-3d';
      await f.bind();
      await assert.rejects(runEngineeringStage(f, 'V1'));
    });
  }
});

test('显式游戏 UI 不接受世界空间记录，也不增加空间前置', async (t) => {
  const f = await createFixture({ id: 'ui-only', stack: 'cocos', type: 'SCENE', designRoute: 'game-ui' });
  t.after(() => rm(f.repo, { recursive: true, force: true }));
  let work = await readWork(f.repo, f.workPath);
  const invalid = structuredClone(work);
  invalid.visual.sceneDesignRef = { path: 'x.json' };
  assert.throws(() => validateWork(invalid), /sceneDesignRef|场景设计|game-ui/i);
  work.globalState = 'REVIEW';
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  await putJson(f.repo, f.workPath, work);

  await prepareFormalVisualFixture(f);
  await approvePlan(f.repo, f.workPath);
});

test('二维世界与游戏 UI 不得跨路线复用视觉确认', async (t) => {
  const world = await fixture(t);
  // 来源必须位于同一项目：在同一临时目录初始化独立 UI 工作项。
  const result = await initializeWork({ repo: world.repo, args: { id: 'ui-source', stack: 'cocos', type: 'SCENE', objective: '验证跨路线复用', 'design-route': 'game-ui', 'project-id': world.context.projectId, 'object-id': world.context.objectId } });
  for (const [workItem, sourceWorkItem] of [[world.workPath, result.metadata.workItemPath], [result.metadata.workItemPath, world.workPath]]) {
    await assert.rejects(reuseVisualReviews({ repo: world.repo, workItem, sourceWorkItem, impact: 'implementation', reason: '路线不同' }), /路线|world-2d|game-ui/i);
  }
});

test('二维灰盒只跟随空间和布局变化，补充审阅记录或修改美术稿不影响确认', async t => {
  const f = await fixture(t);
  await f.bind();
  const { spatialSpecRef, layoutRef } = f.contract;
  const manifest = { stage: 'V1', kind: 'module-plan', mode: 'all', items: [{ title: '起跳段' }],
    graybox: { ...grayboxSkip, spatialSpecRef, layoutRef } };
  const decision = { ...grayboxConsent, decision: 'APPROVED', grayboxMode: 'skip', userMessageRef: 'codex-panel:12345678-1234-4321-8123-123456789abc', userText: '跳过灰盒申请：我明确同意本批跳过灰盒验证' };
  /** 每次重新读取相同关卡，只更换场景合同里的附属材料或布局。 */
  async function check() {
    const work = await readWork(f.repo, f.workPath);
    assertBatchGraybox(f.repo, work, manifest, decision);
  }
  await check();
  await f.approve();
  await check();
  // 灰盒有独立试玩证据，附加布局报告不属于试玩依据，正式场景仍要核对它。
  f.contract.layoutRunRef = await f.json(f.evidenceRoot + '/stale-run.json', { phase: 'layout' });
  await f.bind();
  await check();
  const current = await readWork(f.repo, f.workPath);
  assert.throws(() => validateWorld2DDesign(f.repo, current), /运行记录/);
  f.contract.layoutRef = await f.json('assets/changed.json', { platformGap: 4 });
  await f.bind();
  await assert.rejects(check(), /灰盒 layoutRef/);
});

test('二维场景不能用新的 MODULE 功能证据替换已冻结的 V1 方案', async (t) => {
  const f = await fixture(t);
  await prepareFormalVisualFixture(f);
  await f.approve();
  await approvePlan(f.repo, f.workPath);
  const { visual } = await readWork(f.repo, f.workPath);
  const init = await initializeWork({ repo: f.repo, args: { id: 'function-module', stack: 'cocos', type: 'MODULE', objective: '合成行为回归', 'project-id': f.context.projectId } });
  const source = { repo: f.repo, workPath: init.metadata.workItemPath };
  let moduleWork = await readWork(f.repo, source.workPath);
  moduleWork.globalState = 'REVIEW';
  moduleWork.gateStatus.F0 = moduleWork.gateStatus.F1 = 'PASS';
  await putJson(f.repo, source.workPath, moduleWork);
  await prepareImplementation(source.repo, source.workPath);
  moduleWork = await runEngineeringStage(source, 'V3');
  const casePath = `${moduleWork.evidenceRoot}/case.json`;
  await putJson(f.repo, casePath, { schemaVersion: '1.0', workItemId: moduleWork.workItemId, projectId: moduleWork.projectId, stack: moduleWork.stack, caseId: 'walk', status: 'PASS', objectIds: [f.context.objectId] });
  const manifest = JSON.parse(await readFile(resolve(f.repo, moduleWork.evidenceRef.path), 'utf8'));
  manifest.items.push({ category: 'feature-case', status: 'PASS', path: casePath });
  await putJson(f.repo, moduleWork.evidenceRef.path, manifest);
  // 业务模块的实例不能替代本场景已获批准的方案。
  const candidate = await readWork(f.repo, f.workPath);
  candidate.visual.modulePlanRef = moduleWork.modulePlanRef;
  await putJson(f.repo, f.workPath, candidate);
  await assert.rejects(advanceVisual({ repo: f.repo, workItem: f.workPath, to: 'V3' }), /方案|工作项|V1 已冻结|绑定|决定/);
  await putJson(f.repo, f.workPath, { ...candidate, visual });
  assert.deepEqual((await readWork(f.repo, f.workPath)).visual, visual);
});

test('二维方向 RETURN 保留空间审查和确认，失效的方向批准不能重新绑定', async (t) => {
  const f = await fixture(t);
  await prepareFormalVisualFixture(f);
  await f.approve();
  await approvePlan(f.repo, f.workPath);
  let work = await readWork(f.repo, f.workPath);
  const spaceRef = work.visual.sceneDesignRef;
  const directionApprovalRef = await f.json('review/target.json', { stage: 'V2', purpose: 'target', decision: 'APPROVED', userMessageRef: 'test-only://direction' });
  work.visual.targets = [{ targetId: 'entry', candidateId: 'candidate', sceneId: 'entry', stateId: 'default', viewport: { width: 1280, height: 720 }, scope: 'entry', reviews: { V2: directionApprovalRef } }];
  await putJson(f.repo, f.workPath, work);
  await transitionWork({ repo: f.repo, workItem: f.workPath, to: 'RETURN', args: { reason: '调整正式方向', 'affected-scope': 'visual:V2' } });
  work = await readWork(f.repo, f.workPath);
  assert.deepEqual(work.visual.sceneDesignRef, spaceRef);
  assert.ok(!work.invalidatedRefs.some((entry) => [f.contract.reviewRef.path, f.contract.spaceApprovalRef.path].includes(entry.path)));
  assert.ok(work.invalidatedRefs.some((entry) => entry.path === directionApprovalRef.path));
  assert.deepEqual(work.visual.targets, []);
  work.visual.targets.push({ targetId: 'entry', candidateId: 'candidate', sceneId: 'entry', stateId: 'default',
    viewport: { width: 1280, height: 720 }, scope: 'entry', reviews: { V2: directionApprovalRef } });
  assert.throws(() => validateWork(work, { repo: f.repo }), /已作废/);
});
