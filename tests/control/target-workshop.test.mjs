import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { createReviewIndex, localPendingReview } from '../../skills/app-workflow-control/scripts/runtime/workshop-entry.mjs';
import { callStage5ReviewTool, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { bindReviewQuality, qualityAction, reassessReviewQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { visualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-command.mjs';
import { assertVisualRestoration, comparisonPng } from '../../skills/app-workflow-control/scripts/runtime/target-comparison.mjs';
import { loadProfile } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { advanceVisual, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { approvePlan } from './module-phase-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { encodePngRgba } from '../../skills/app-asset-workflow/scripts/png-raster.mjs';
import { fixtureRestoration, reviewTarget } from './target-fixture.mjs';
import { prepareGenerationPrompt } from '../../skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { controlCopy } from '../../skills/app-domain-toolkit/scripts/visual/control-copy.mjs';

/** 由真实 V1 入口批准两个共用布局的状态，生产中只向工坊派发一套主稿。 */
async function workshopFixture(t, descriptions = {}, configurePlan, { type = 'PAGE', stack = 'flutter' } = {}) {
  const { repo, workPath } = await createFixture({ type, stack, id: 'workshop-target', designImageMethod: 'host-tool' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { plan, planPath } = await prepareFormalVisualFixture({ repo, workPath });
  const ready = plan.entries.find(entry => entry.kind === 'state');
  if (descriptions.ready) ready.description = descriptions.ready;
  plan.entries.push({ ...ready, id: 'loading', description: descriptions.loading ?? '提交中' });
  configurePlan?.(plan, ready);
  await putJson(repo, planPath, withModuleRules(plan));
  const pending = await readWork(repo, workPath);
  pending.visual.modulePlanRef = await frozenReview(repo, planPath);
  await putJson(repo, workPath, pending);
  await approvePlan(repo, workPath);
  const work = await readWork(repo, workPath);
  const scope = { projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage: 'V2' };
  /** 经过正式工坊分发，避免直接调用辅助函数而错过绑定或并发错误。 */
  const call = async (name, args = {}) => callAppWorkshopTool(name, { ...scope, ...args });
  /** 模拟真实作者提交分步资料，保留 CLI 全部校验。 */
  const run = async (step, input, groups) => {
    const spec = input && await putJson(repo, 'spec/' + step + '.json', input);
    const result = await visualTarget({ repo, workItem: workPath, step, spec, groups });
    return result.metadata;
  };
  return { repo, workPath, work, call, run };
}

/** 用同一份真实文件引用回填工坊和正式记录，避免把手写路径当成生图附件。 */
async function completeAsset(repo, call, requestId, path, target) {
  const sourceRef = await frozenReview(repo, path);
  const referenceRefs = target.references.map(row => row.imageRef);
  const prompt = target.editPrompt;
  const generationTaskPath = await putJson(repo, 'spec/' + requestId + '.json', {
    imageRef: sourceRef, prompt, referenceRefs, generationInputs: { references: target.references },
  });
  await call('record_workshop_image', { requestId, path, status: 'completed', generationTaskPath });
  return { sourceRef, referenceRefs, prompt };
}

/** 合成数据是测试文件，仅检查图像类型、路径，不对内容作视觉判断。 */
async function seedBrief(run, scope = 'page', stateId = 'ready', sizePolicy) {
  const viewport = { width: 320, height: 480 };
  return run('brief', {
    mode: 'new', scope, stateId, sizePolicy, viewport, safeArea: { x: 0, y: 0, ...viewport },
    composition: '完整页面，状态变化只替换内容', constraints: '内容在安全区居中',
  });
}

/** 两种合成主稿都按高度缩小一半，略窄的主稿在视口两侧各留两个逻辑单位。 */
function assertDesignMapping(mapping, width) {
  assert.deepEqual(mapping.sourceSize, { width, height: 960 });
  assert.deepEqual(mapping.viewport, { width: 320, height: 480 });
  assert.equal(mapping.status, width === 640 ? 'pass' : 'warn');
  assert.equal(mapping.scale, 0.5);
  assert.equal(mapping.offsetX, width === 640 ? 0 : 2);
  assert.equal(mapping.offsetY, 0);
}

/** 用项目内独立令牌打开真实审阅卡，核对主稿的映射随交稿结果原样传递。 */
async function openMappedReview(t, repo, workPath, master) {
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'stage5-tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', {
    workItemPath: workPath, manifestPath: master.reviewManifestRef.path,
  });
  assert.deepEqual(card.items.find(item => item.id === 'master').designMapping, master.designMapping);
  return card;
}

/** 用同一份素材列表生成导入证据与显示组，跨状态共用的素材只登记一次。 */
async function workshopGroups(repo, work, stateIds, art) {
  const { workItemId, stack } = work;
  const productionEvidence = [];
  for (const category of loadProfile(repo, stack).evidenceRequirements.assetImport) {
    const report = await putJson(repo, 'art/' + category + '.json', {
      category, workItemId, stack, groupIds: ['main'], outputs: art.map(item => item.assetRef),
    });
    productionEvidence.push({ category, ...await frozenReview(repo, report) });
  }
  return putJson(repo, 'spec/groups.json', {
    schemaVersion: '1.0', workItemId, modulePlanRef: work.visual.modulePlanRef, productionEvidence,
    groups: [{ id: 'main', name: '主体', kind: 'ui', stateIds, dependsOn: [], art,
      sourceRef: await frozenReview(repo, await put(repo, 'lib/main.dart')) }],
    states: stateIds.map(stateId => ({ stateId, groupIds: ['main'] })),
  });
}

test('游戏底图从制作简报、额外画幅预览一直绑定到 V3 各状态的实测', async t => {
  const { repo, workPath, work, call, run } = await workshopFixture(t, {}, undefined, { stack: 'cocos', type: 'SCENE' });
  const { briefRef } = await seedBrief(run, 'scene');
  const brief = await readWork(repo, briefRef.path);
  const imageRef = await frozenReview(repo, await put(repo, 'art/master.png', syntheticDesignPng('full', 640, 960)));
  const master = await run('master', { kind: 'visual-master', briefRef, requestId: brief.requestId, method: brief.method,
    measurements: { source: 'annotation', regions: [
      { id: 'forest', role: 'asset', stateId: 'ready', bounds: { x: 0, y: 0, width: 640, height: 960 } },
      { id: 'branch', role: 'asset', stateId: 'ready', bounds: { x: 608, y: 928, width: 32, height: 32 },
        visibleBounds: { x: 608, y: 930, width: 2, height: 2 } },
    ] },
    stateId: 'ready', objectId: work.visual.objectId, workItemId: work.workItemId, imageRef, prompt: '山谷场景' });
  assertDesignMapping(master.designMapping, 640);
  await reviewTarget({ repo, workItem: workPath }, master);
  assert.match(inspect({ repo, workItem: workPath }).next.join(' '), /background-decomposition.*background-adaptation.*production\.backgroundLayer/);
  const stateIds = ['ready', 'loading'];
  const production = { method: 'direct-image-generation', width: 400, height: 600, transparent: false,
    material: '纸雕', lighting: '柔光', state: '晴天', background: {
      protectedRect: { x: 40, y: 60, width: 320, height: 480 }, viewports: [{ width: 320, height: 600 }],
      decomposition: { merged: ['山峰', '天际线'], reason: '静止同向裁切', fill: '补齐枝叶后的山谷' },
    } };
  const branch = { method: production.method, width: 16, height: 16, transparent: true, material: '纸雕', lighting: '柔光',
    state: '晴天', backgroundLayer: { baseId: 'forest', depth: 'near', triggers: ['anchor'], reason: '靠右下', fill: '补足叶片轮廓' } };
  // 满屏背景显式覆盖视口，独立花枝仅标注双倍像素主稿中的右下角区域。
  const referenceBounds = { x: 608, y: 928, width: 32, height: 32 };
  const layout = await run('layout', {
    components: [{ id: 'forest', name: '背景', groupId: 'main', role: 'asset', artTarget: '远山',
      elementIds: ['open'], bounds: { x: 0, y: 0, ...brief.viewport }, stateIds, production },
    { id: 'branch', name: '花枝', groupId: 'main', role: 'asset', artTarget: '右侧花枝',
      elementIds: ['open'], referenceBounds, stateIds, production: branch }],
    decisions: [{ id: 'forest', parentId: null, root: 'viewport', axisAlignment: { horizontal: 'center', vertical: 'center' },
      zOrder: 0, clipPolicy: 'none', sizePolicy: 'fit', responsiveRule: '保护远山' },
    { id: 'branch', parentId: null, root: 'viewport', axisAlignment: { horizontal: 'right', vertical: 'bottom' },
      overlaps: ['forest'], zOrder: 1, clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '右下贴边' }],
  });
  const { nodes } = await readWork(repo, layout.layoutRef.path);
  assert.deepEqual(nodes.find(node => node.id === 'branch').bounds, { x: 304, y: 464, width: 16, height: 16 });
  const assets = [], art = [];
  for (const task of (await readWork(repo, layout.tasksRef.path)).tasks) {
    const { componentId, artTarget } = task;
    const { imageGeneration } = await call('read_workshop_images');
    const targetId = imageGeneration.targets.find(row => row.label === task.name).id;
    const { requestId } = await call('request_workshop_image', { revision: imageGeneration.revision, targetId });
    const { target, promptInstructions } = await call('read_workshop_image_request', { requestId });
    assert.deepEqual(target.region.bounds, componentId === 'forest' ? { x: 0, y: 0, width: 640, height: 960 } : referenceBounds);
    // 冻结后的背景层只还原参考区域，不能重新安排整屏焦点。
    assert.doesNotMatch(promptInstructions, /玩法焦点、关键轮廓|可变文字、独立运动/);
    if (componentId === 'forest') assert.match(promptInstructions, /40、40、60、60.*出血.*补齐枝叶后的山谷.*右侧花枝不得重复画入/);
    else assert.match(promptInstructions, /独立近景.*透明边缘.*补足叶片轮廓/);
    // 用一个不透明像素和透明外沿验证独立图层的真实 Alpha 约束。
    const bytes = componentId === 'forest' ? syntheticDesignPng('forest', 400, 600)
      : encodePngRgba(16, 16, Buffer.alloc(16 * 16 * 4).fill(255, 64, 68));
    const path = await put(repo, 'art/' + requestId + '.png', bytes);
    const receipt = await completeAsset(repo, call, requestId, path, target);
    const assetRef = await frozenReview(repo, path);
    const recordRef = await frozenReview(repo, await putJson(repo, 'art/' + componentId + '.json', {
      kind: 'asset-production', workItemId: work.workItemId, componentId, tasksRef: layout.tasksRef,
      method: production.method, masterRef: master.masterRef, region: target.region, assetRef, ...receipt,
    }));
    assets.push({ componentId, assetRef, recordRef, transparent: task.production.transparent });
    art.push({ target: artTarget, kind: 'asset', assetRef });
  }
  const groups = await workshopGroups(repo, work, stateIds, art);
  const data = await readWork(repo, groups);
  data.gameStyle = '剪纸冒险';
  data.groups[0].feedbackEvents = [{ event: 'enter', functionId: 'open', gameFeel: '立即切换', juice: '高亮',
    fallback: '文字', level: 'L1', channels: ['visual'], timing: '进入时高亮', stop: '退出时停止' }];
  await putJson(repo, groups, data);
  await run('assets', { assets }, groups);
  const preview = await run('preview');
  assert.equal(preview.backgroundPreviews.length, 1);
  assert.deepEqual(preview.backgroundLayerPreviews.map(row => row.kind), ['base', 'layer', 'composition']);
  const { productionGroupsRef } = await run('freeze');
  await advanceVisual({ repo, workItem: workPath, to: 'V3', groups: productionGroupsRef.path });
  const stage = await call('read_app_workshop_stage');
  assert.ok(stage.outputs.some(item => item.path === preview.backgroundPreviews[0].imageRef.path));
  for (const { imageRef } of preview.backgroundLayerPreviews) assert.ok(stage.outputs.some(item => item.path === imageRef.path));
  const current = await readWork(repo, workPath);
  const plan = await readWork(repo, productionGroupsRef.path);
  assert.deepEqual(plan.visualTarget.designMapping, master.designMapping);
  assert.deepEqual(await readFile(join(repo, plan.visualTarget.masterRef.path)), await readFile(join(repo, imageRef.path)));
  const items = [];
  const report = await fixtureRestoration(repo, current, plan.visualTarget, items);
  report.observations = stateIds.map(stateId => ({ groupId: 'main', stateId, art, backgrounds: [
    { id: 'forest', viewport: brief.viewport, sourceSize: { width: 400, height: 600 }, receivesInput: false,
      bounds: { x: 0, y: 0, width: 320, height: 480 } },
    { id: 'forest', viewport: { width: 320, height: 600 }, sourceSize: { width: 400, height: 600 }, receivesInput: false,
      bounds: { x: -40, y: 0, width: 400, height: 600 } },
  ], backgroundLayers: [480, 600].map(height => ({ id: 'branch', baseId: 'forest', parentId: null, receivesInput: false,
    viewport: { width: 320, height }, zOrder: 1, bounds: { x: 304, y: height - 16, width: 16, height: 16 } })) }));
  const comparison = assertVisualRestoration(repo, current, plan, { items }, report);
  assert.deepEqual(comparison.designMapping, master.designMapping);
  const branchSample = report.visualRestoration.runtimeNodes.find(node => node.id === 'branch');
  const actual = branchSample.visibleBounds;
  branchSample.visibleBounds = branchSample.bounds;
  assert.throws(() => assertVisualRestoration(repo, current, plan, { items }, report), /branch.*可见区域/);
  branchSample.visibleBounds = actual;
  // 只读合成 PNG 的文件头核对尺寸。原稿保留双倍像素，组合与运行证据严格使用逻辑视口。
  assert.deepEqual(comparison.views.map(view => {
    const bytes = comparisonPng(repo, comparison, view);
    return [view.id, bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }), [['master', 640, 960], ['assembled', 320, 480], ['runtime', 320, 480]]);
  const [original, ...outputs] = comparison.views;
  const altered = { ...comparison, designMapping: { ...comparison.designMapping, offsetX: 1 } };
  assert.throws(() => comparisonPng(repo, altered, original), /视口映射.*不一致/);
  for (const output of outputs) {
    assert.throws(() => comparisonPng(repo, comparison, { ...output, image: original.image }), /目标视口尺寸不一致/);
    assert.throws(() => comparisonPng(repo, comparison, { ...original, image: output.image }), /视口映射.*不一致/);
  }
  const last = report.observations[1].backgroundLayers.pop();
  assert.throws(() => assertVisualRestoration(repo, current, plan, { items }, report), /缺少独立背景层实测.*loading/);
  report.observations[1].backgroundLayers.push(last);
  report.observations[1].backgrounds.pop();
  assert.throws(() => assertVisualRestoration(repo, current, plan, { items }, report), /缺少背景画幅.*loading/);
  // 额外画幅尺寸错误时不得继续展示旧链的预览。
  await put(repo, preview.backgroundPreviews[0].imageRef.path, syntheticDesignPng('stale', 250, 333));
  const stale = await call('read_app_workshop_stage');
  assert.ok(stale.unavailableCount > 0);
  assert.ok(stale.outputs.every(item => item.path !== preview.backgroundPreviews[0].imageRef.path));
});

/** 游戏与应用使用同一金币方案，只有待领取状态提供激励入口。 */
function coinPlan(plan, ready) {
  plan.entries.push({ ...ready, id: 'more', kind: 'element', description: '结算操作' });
  plan.monetization = { mode: 'ads', basis: '增量需求允许主动获得额外金币' };
  // 游戏与应用共用同一项收益增强机会，等待态仅反馈发放进度。
  plan.monetizationAssessment = { decision: 'adopted', opportunities: [{
    type: '收益增强', scenario: '结算后主动领取双倍金币', decision: 'adopted',
    value: '保留基础收益，完整观看后补发等额金币', opportunityId: 'coin-bonus', placementId: 'coin.extra',
  }] };
  plan.placements = [{ id: 'coin.extra', format: 'rewarded', functionId: 'open', channel: '本版 Web',
    delivery: 'simulated', stateId: 'ready', visibleWhen: '已显示基础金币', eligibility: '未发放且无挂起请求',
    frequency: { event: '有效入账', scope: '任务', reset: '新任务', limit: 1 },
    conflicts: '本轮不再触发插页', fallback: '取消或超时仍可继续', exceptionCase: '无填充时可免费领取',
    benefit: { id: 'coin', type: '金币', operation: 'multiply', value: 2, unit: '枚', duration: '本局', owner: '账本', dedupeKey: '本局结算号' } }];
  plan.controls = [{ id: 'more', placementId: 'coin.extra', stateId: 'ready', baseVisible: true,
    semantic: { action: 'claim', object: 'coin' }, presentation: { icons: ['激励广告'], visibleText: ['x{value}'], stateFeedback: 'press' },
    accessibleName: '观看广告，领取{multiplier}金币' },
  { id: 'more', stateId: 'loading', condition: 'ordinary', semantic: { action: 'show', object: 'submission' },
    presentation: { icons: [], visibleText: ['提交中'], stateFeedback: 'none' }, accessibleName: '提交中，请稍候', interactive: false }];
}

/** 重签同一游戏的代表态，防止等待状态借用待领取状态的激励提示。 */
test('游戏主稿只对当前可点的激励入口强调收益感、挽回感与操作吸引力', async t => {
  // 已领态保留同一广告点位及倍率，只撤销点击能力，单独验证交互条件。
  const { repo, call, run } = await workshopFixture(t, {}, (plan, ready) => {
    coinPlan(plan, ready);
    // 只在待领取时保留第二个可执行入口，等待态和已领态沿用同一只读控件。
    plan.entries.push({ ...ready, id: 'next', kind: 'element', description: '继续关卡' });
    plan.controls.push({ id: 'next', stateId: 'ready', semantic: { action: 'advance', object: 'next' },
      presentation: { icons: ['arrow'], visibleText: [], stateFeedback: 'press' }, accessibleName: '下一关' });
    plan.entries.push({ ...ready, id: 'claimed', description: '已领取双倍金币' });
    plan.controls.push({ ...plan.controls[0], stateId: 'claimed', interactive: false });
  }, { stack: 'cocos', type: 'SCENE' });
  for (const stateId of ['ready', 'loading', 'claimed']) {
    const { briefRef } = await seedBrief(run, 'scene', stateId);
    const brief = await readWork(repo, briefRef.path);
    const { imageGeneration } = await call('read_workshop_images');
    const { requestId } = await call('request_workshop_image', { revision: imageGeneration.revision, targetId: imageGeneration.targets[0].id });
    const { target, promptInstructions } = await call('read_workshop_image_request', { requestId });
    assert.equal(target.stateId, stateId);
    assert.deepEqual(target.controlSpecs, brief.controlSpecs.filter(spec => spec.stateId === stateId));
    assert.match(promptInstructions, /玩法焦点、关键轮廓和低干扰区域.*按材质控制反光，克制常驻高光.*可变文字、独立运动/);
    assert.match(promptInstructions, /必须先读 .*game-art-direction\.md#game-ui-highlights.*用户.*审阅高光、材质和主次操作/);
    assert.doesNotMatch(promptInstructions, /同屏信息|避免层层套卡/);
    assert.equal(promptInstructions.includes('只读状态保留清晰读数'), stateId !== 'ready');
    assert.equal(promptInstructions.includes('等价选项保持同级'), stateId === 'ready');
    // 倍率文案从权益数值推导，核对实际可见原文，避免把表现提示写入控件。
    assert.deepEqual(target.controlSpecs.flatMap(spec => controlCopy(spec, []).visibleText), stateId === 'loading' ? ['提交中'] : ['x2']);
    if (stateId === 'ready') {
      assert.match(promptInstructions, /收益感/);
      assert.match(promptInstructions, /挽回感/);
      assert.match(promptInstructions, /操作吸引力/);
    } else {
      assert.doesNotMatch(promptInstructions, /收益感|挽回感|操作吸引力/);
    }
  }
});

/** 切换代表态时只看当前控件，应用只读反馈不借用其他状态的交互。 */
test('应用主稿使用当态控件，等待态只交付只读反馈', async t => {
  const { repo, workPath, call, run } = await workshopFixture(t, {}, coinPlan);
  const binding = { repo, workItem: workPath };
  await seedBrief(run, 'page', 'loading');
  assert.match(inspect(binding).next.join(' '), /同屏信息.*实际提示词/);
  const { imageGeneration } = await call('read_workshop_images');
  const { requestId } = await call('request_workshop_image', { revision: imageGeneration.revision, targetId: imageGeneration.targets[0].id });
  const { promptInstructions } = await call('read_workshop_image_request', { requestId });
  assert.match(promptInstructions, /同屏信息.*只读状态保留清晰读数/);
  assert.doesNotMatch(promptInstructions, /收益感|等价选项保持同级/);
});

/** 在真实 V1 冻结、工坊制图、交稿及打开审阅的连续路径上校验同一份控件约定。 */
test('工坊按状态派发控件，主稿与差异稿分别核对，未独立出图也不能借用主稿', async t => {
  const { repo, workPath, work, call, run } = await workshopFixture(t, {}, coinPlan);
  const { briefRef, requestId } = await seedBrief(run);
  const brief = await readWork(repo, briefRef.path);
  const { imageGeneration } = await call('read_workshop_images');
  const request = await call('request_workshop_image', { revision: imageGeneration.revision, targetId: imageGeneration.targets[0].id });
  const { target, promptInstructions } = await call('read_workshop_image_request', { requestId: request.requestId });
  assert.deepEqual(target.controlSpecs, [brief.controlSpecs[0]]);
  assert.match(promptInstructions, /controlSpecs.*stateControls/);
  assert.match(promptInstructions, /同屏信息.*避免层层套卡/);
  assert.doesNotMatch(promptInstructions, /game-ui-highlights/);
  assert.match(promptInstructions, /generationInputs\.output.*aspectRatio.*imageRef\.path.*--check-result.*实际文件的像素尺寸与比例/);
  assert.doesNotMatch(promptInstructions, /只读状态保留清晰读数/);
  assert.doesNotMatch(promptInstructions, /玩法焦点、关键轮廓|可变文字、独立运动/);
  assert.doesNotMatch(promptInstructions, /收益感|挽回感|操作吸引力/);
  assert.doesNotMatch(JSON.stringify(target.controlSpecs), /账本|提交中|本局结算号/);
  /** 交稿中的每个独立状态分别携带自己的真实提示词和清单。 */
  async function source(stateId, text, label, fields) {
    // 差异稿只画局部，不能用主稿视口替代它的实际画幅。
    const output = stateId === 'ready' ? { ...brief.viewport, sizePolicy: 'design' } : { width: 160, height: 160 };
    const generationInputs = { stateId, artifact: { kind: '页面', purpose: '结算' }, mode: 'explore', output,
      controlSpecs: brief.controlSpecs.filter(spec => spec.stateId === stateId), requiredVisibleText: [label],
      sections: [{ id: 'more', origin: 'fact', text, ...fields, visibleTextIndexes: [0] }] };
    const png = stateId === 'ready' ? syntheticDesignPng(stateId, 640, 960) : syntheticDesignPng(stateId, output.width, output.height);
    const imageRef = await frozenReview(repo, await put(repo, 'art/' + request.requestId + '-' + stateId + '.png', png));
    return { imageRef, stateId, generationInputs, observedVisibleText: [label], prompt: prepareGenerationPrompt(generationInputs).prompt };
  }
  const master = { kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId, requestId,
    measurements: { source: 'annotation', frames: [{ stateId: 'loading', bounds: { x: 80, y: 160, width: 160, height: 160 } }],
      regions: ['ready', 'loading'].map(stateId => ({ id: 'more', role: 'text', stateId, value: stateId === 'ready' ? 'x2' : '提交中',
        bounds: { x: 40, y: 64, width: 80, height: 32 } })) },
    method: 'host-tool', briefRef, ...await source('ready', '激励广告图标紧邻倍率。', 'x2',
      { placementId: 'coin.extra', iconMeaning: '激励广告', benefitType: '金币', accessibleName: '观看广告，领取双倍金币' }) };
  const loading = { difference: '收起入口，只保留提交反馈',
    ...await source('loading', '等待反馈居中。', '提交中', { accessibleName: '提交中，请稍候' }) };
  // 回填出错时保留原请求，补齐同一张图的实际文字后才允许完成。
  assert.match(promptInstructions, /--check-stdin.*--check-result.*generationTaskPath/);
  const completion = { requestId: request.requestId, status: 'completed', path: master.imageRef.path };
  await assert.rejects(call('record_workshop_image', completion), /generationTaskPath/);
  /** 用不同的生成记录重复提交同一待办，检查原图、状态和实际文字的绑定。 */
  async function submitCandidate(task) {
    const generationTaskPath = await putJson(repo, 'spec/candidate.json', task);
    return call('record_workshop_image', { ...completion, generationTaskPath });
  }
  await assert.rejects(submitCandidate(loading), /imageRef/);
  await assert.rejects(submitCandidate({ ...loading, imageRef: master.imageRef }), /controlSpecs/);
  await assert.rejects(submitCandidate({ ...master, observedVisibleText: undefined }), /observedVisibleText/);
  await assert.rejects(submitCandidate({ ...master, observedVisibleText: ['看广告翻倍'] }), /observedVisibleText/);
  /** 同步更新提示词，确保拒收依据是交付文件本身与声明不符。 */
  function withOutput(row, output) {
    const generationInputs = { ...row.generationInputs, output };
    return { ...row, generationInputs, prompt: prepareGenerationPrompt(generationInputs).prompt };
  }
  const wrongSize = withOutput(master, { ...brief.viewport, sizePolicy: 'exact' });
  await assert.rejects(submitCandidate(wrongSize), /成稿实际尺寸 640×960，期望 320×480/);
  await assert.rejects(submitCandidate(withOutput(master, { aspectRatio: '9:16' })), /不符合输出比例 9:16/);
  await submitCandidate(master);
  await assert.rejects(run('master', { ...wrongSize, variants: [loading] }), /ready.*成稿实际尺寸 640×960，期望 320×480/);
  // 同为正方形也必须核对局部交付的实际像素，不能继承完整主稿的宽容策略。
  const oversized = withOutput(loading, { width: 320, height: 320 });
  await assert.rejects(run('master', { ...master, variants: [oversized] }), /loading.*成稿实际尺寸 160×160，期望 320×320/);
  await assert.rejects(run('master', master), /more.*loading.*stateControls/);
  const wrong = structuredClone(loading);
  wrong.generationInputs.requiredVisibleText = ['x2'];
  wrong.prompt = prepareGenerationPrompt(wrong.generationInputs).prompt;
  await assert.rejects(run('master', { ...master, variants: [wrong] }), /loading.*more.*x2.*期望.*提交中/);
  await assert.rejects(run('master', { ...master, variants: [loading], prompt: master.prompt.replace('x2', 'x3') }), /提示词.*预期.*x2/);
  await assert.rejects(run('master', { ...master, variants: [loading], generationInputs: undefined }), /ready.*generationInputs.*more/);
  const delivered = await run('master', { ...master, variants: [loading] });
  assertDesignMapping(delivered.designMapping, 640);
  const card = await openMappedReview(t, repo, workPath, delivered);
  assert.equal(card.items.length, 2);
  assert.deepEqual(await readFile(join(repo, delivered.masterRef.path)), await readFile(join(repo, master.imageRef.path)));
  const stateControls = [{ stateId: 'loading', controls: [{ id: 'more', visibleText: ['提交中'], accessibleName: '提交中，请稍候' }] }];
  await assert.rejects(run('master', { ...master, stateControls }), /loading.*差异设计稿/);
});

test('V2.1 评分改稿只替换差异图，达标后仍需人工确认整卡', async t => {
  const { repo, workPath, work, run } = await workshopFixture(t);
  const { briefRef, requestId } = await seedBrief(run);
  /** 使用不同的合成字节标识版本，评分为预设数据，不评价画面。 */
  const image = async name => frozenReview(repo, await put(repo, 'art/' + name + '.png', syntheticDesignPng(name, 320, 480)));
  const source = { kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    measurements: { source: 'annotation', regions: ['ready', 'loading'].map(stateId =>
      ({ id: 'main', role: 'solid', stateId, bounds: { x: 0, y: 0, width: 320, height: 480 } })) },
    requestId, method: 'host-tool', stateId: 'ready', briefRef, prompt: '代表态', imageRef: await image('main'),
    variants: [{ stateId: 'loading', difference: '只改变提交区域', imageRef: await image('loading') }] };
  const master = await run('master', source);
  const card = await openMappedReview(t, repo, workPath, master);
  /** 保持评分对象和量表一致，只改变五个维度的分数及依据。 */
  const quality = score => ({ items: [{ id: 'variant-1', label: '差异', rubric: 'ui',
    criteria: Array.from({ length: 5 }, () => ({ score, reason: score === 1 ? '提交中按钮待调整' : '提交中按钮已调整' })) }] });
  await bindReviewQuality(card, quality(1));
  const { structuredContent: { draftKey } } = await qualityAction({ scope: { token: card.token }, snapshot: card },
    { token: card.token, key: card.qualityKey, action: 'optimize', ids: ['variant-1'], target: 9 });
  assert.ok(draftKey);
  // 同稿提分和同图换稿都不能消耗改稿机会，原卡应继续待审。
  await assert.rejects(reassessReviewQuality(repo, workPath, { ...quality(2), reassessKey: card.qualityKey }), /同稿|改稿/);
  await assert.rejects(run('master', { ...source, draftKey }), /差异|图像|图片|换图|改稿/);
  const reopened = await callStage5ReviewTool(repo, 'show_stage5_review', {
    workItemPath: workPath, manifestPath: master.reviewManifestRef.path,
  });
  assert.equal(reopened.decision, 'PENDING');
  assert.equal(reopened.historyId, card.historyId);
  await bindReviewQuality(reopened);
  assert.equal(reopened.quality.score, 5);
  source.variants[0].imageRef = await image('revised');
  const revised = await run('master', { ...source, draftKey });
  assert.deepEqual(await readFile(join(repo, revised.masterRef.path)), await readFile(join(repo, master.masterRef.path)));
  const newCard = await callStage5ReviewTool(repo, 'show_stage5_review', {
    workItemPath: workPath, manifestPath: revised.reviewManifestRef.path,
  }, undefined, { ...quality(2), draftKey, draftChanges: '修改提交中按钮颜色', target: 9 });
  await bindReviewQuality(newCard);
  assert.equal(newCard.draftImprovement.comparison.pairs.length, 1);
  assert.equal(newCard.draftImprovement.comparison.status, 'target');
  assert.equal(newCard.decision, 'PENDING');
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review',
    { token: card.token, decision: 'APPROVED' }), /本轮|变化/);
  await assert.rejects(run('layout', {}), /人工确认/);
});

test('V2.1 主稿与差异稿整批等待人工确认，重连可打开，换稿和重签简报使旧决定及令牌失效', async t => {
  const { repo, workPath, work, run } = await workshopFixture(t);
  const binding = { repo, workItem: workPath };
  for (const key of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const old = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const { briefRef, requestId } = await seedBrief(run);
  /** 两张图独立生成测试字节，内容只用于区分文件身份。 */
  const image = async name => frozenReview(repo, await put(repo, 'art/' + name + '.png', syntheticDesignPng(name, 320, 480)));
  const source = { kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    measurements: { source: 'annotation', regions: ['ready', 'loading'].map(stateId =>
      ({ id: 'main', role: 'solid', stateId, bounds: { x: 0, y: 0, width: 320, height: 480 } })) },
    requestId, method: 'host-tool', stateId: 'ready', briefRef, prompt: '代表态', imageRef: await image('main'),
    variants: [{ stateId: 'loading', difference: '只改变提交区域', imageRef: await image('loading') }] };
  const master = await run('master', source);
  const pending = inspect(binding);
  assert.equal(pending.metadata.visualTarget.next, 'review');
  assert.match(pending.metadata.progress, /设计稿待确认/);
  assert.match(pending.next.join(' '), /stage5_review.*等待用户整批确认/);
  assert.doesNotMatch(pending.next.join(' '), /visual-target --step (?:review|layout)|visual-stage --to V3/);
  const dashboard = createReviewIndex().decorate(readAppWorkshop(repo, { workItemPath: workPath }));
  const item = dashboard.workItems.find(row => row.path === workPath);
  assert.equal(item.stateLabel, '设计稿待确认');
  const [entry] = dashboard.reviewEntries.filter(row => row.batchId === 'visual-target');
  assert.equal(entry?.openable, true);
  assert.deepEqual(localPendingReview(repo, item, loadWork(repo, workPath), entry.id).manifestRef, master.reviewManifestRef);
  const args = { workItemPath: workPath, manifestPath: master.reviewManifestRef.path };
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', args);
  assert.deepEqual(card.items.map(row => [row.id, row.hasImage]), [['master', true], ['variant-1', true]]);
  assert.match(card.items[1].title, /提交中/);
  assert.equal(card.mode, 'all');
  const approval = { token: card.token, decision: 'APPROVED' };
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { ...approval, selectedId: 'master' }), /不需要选择/);
  const forged = await readWork(repo, args.manifestPath);
  forged.items.pop();
  const copy = await putJson(repo, 'cards/partial.json', forged);
  await assert.rejects(callStage5ReviewTool(repo, 'show_stage5_review', { ...args, manifestPath: copy }), /当前|本轮/);
  const rejection = await callStage5ReviewTool(repo, 'submit_stage5_review', {
    token: card.token, decision: 'REJECTED', feedback: '只改提交中的画面',
  });
  const returned = inspect(binding);
  const rejected = returned.metadata.visualTarget;
  assert.match(returned.next.join(' '), /定位受阻步骤/);
  assert.equal(rejected.feedback, '只改提交中的画面');
  assert.equal(rejected.next, 'master');
  await assert.rejects(run('layout', {}), /已退回/);
  const handoff = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: rejection });
  const { projectPath, workItemPath, requestId: id } = handoff.structuredContent.workshopContinuation;
  const previous = { projectPath, workItemPath, requestId: id, claimId: randomUUID() };
  const claim = await callWorkshopContinuation('claim_workshop_continuation', previous);
  assert.match(claim.instruction, /评估.*整卡送审/);
  assert.match(claim.instruction, /定位受阻步骤/);
  source.variants[0].imageRef = await image('revised');
  const revised = await run('master', source);
  assert.deepEqual(await readFile(join(repo, revised.masterRef.path)), await readFile(join(repo, master.masterRef.path)));
  assert.equal(revised.visualTarget.decision, 'PENDING');
  assert.equal(localPendingReview(repo, item, loadWork(repo, workPath), entry.id), undefined);
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', approval), /本轮|变化/);
  assert.throws(() => callStage5ReviewTool(repo, 'read_stage5_review_image', { token: card.token, itemId: 'master' }), /本轮|变化/);
  const newCard = await callStage5ReviewTool(repo, 'show_stage5_review', { ...args, manifestPath: revised.reviewManifestRef.path });
  const receipt = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: newCard });
  assert.equal(receipt.structuredContent.continuationReceipt.requestId, id);
  // 用户已打开卡片后，无论换掉的是局部图还是交稿记录，都不能签发批准。
  for (const ref of [revised.variants[0].imageRef, revised.recordRef]) {
    const original = await readFile(join(repo, ref.path));
    await put(repo, ref.path, '另一个版本');
    await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: newCard.token, decision: 'APPROVED' }), /图片|PNG|JSON|格式/);
    await put(repo, ref.path, original);
  }
  const approved = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: newCard.token, decision: 'APPROVED' });
  const afterApproval = inspect(binding);
  assert.deepEqual(afterApproval.metadata.visualTarget.designDecisionRef, approved.decisionRef);
  assert.match(afterApproval.next.join(' '), /asset-layering.*独立复用.*运行时调整/);
  const continuation = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: approved });
  const nextClaim = await callWorkshopContinuation('claim_workshop_continuation', {
    projectPath, workItemPath, claimId: randomUUID(), requestId: continuation.structuredContent.workshopContinuation.requestId,
  });
  assert.match(nextClaim.instruction, /asset-layering.*独立复用.*运行时调整/);
  const renewed = await run('master', source);
  assert.equal(renewed.nextStep, 'review');
  await assert.rejects(run('layout', {}), /人工确认/);
  await seedBrief(run);
  await assert.rejects(callStage5ReviewTool(repo, 'show_stage5_review', { ...args, manifestPath: renewed.reviewManifestRef.path }), /本轮/);
});

/** 严格简报在回填与直接交稿两条路径上都必须执行像素约束。 */
test('工坊显式要求精确尺寸时，同画幅双倍像素主稿也不能回填或交稿', async t => {
  const { repo, work, call, run } = await workshopFixture(t);
  const { briefRef, requestId } = await seedBrief(run, 'page', 'ready', 'exact');
  const brief = await readWork(repo, briefRef.path);
  assert.equal(brief.sizePolicy, 'exact');
  const { imageGeneration } = await call('read_workshop_images');
  const request = await call('request_workshop_image', { revision: imageGeneration.revision, targetId: imageGeneration.targets[0].id });
  const path = await put(repo, 'art/' + request.requestId + '.png', syntheticDesignPng('double', 640, 960));
  const completion = { requestId: request.requestId, path, status: 'completed' };
  await assert.rejects(call('record_workshop_image', completion), /视口尺寸|像素/);
  const source = { kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    measurements: { source: 'annotation', regions: [{ id: 'paper', role: 'asset', stateId: brief.stateId,
      bounds: { x: 0, y: 0, width: 320, height: 480 } }] },
    requestId, method: brief.method, stateId: brief.stateId, briefRef, prompt: '纸张背景，内容区居中' };
  await assert.rejects(run('master', { ...source, imageRef: await frozenReview(repo, path) }), /视口尺寸|像素/);
  // 使用原请求重试，排除因任务本身无效而误报拒收。
  await put(repo, path, syntheticDesignPng('exact', 320, 480));
  await call('record_workshop_image', completion);
  assert.ok((await run('master', { ...source, imageRef: await frozenReview(repo, path) })).reviewManifestRef);
});

/** 回填和交稿独立拦截超差图，允许的轻微偏差须随原图完整传递到生产分组。 */
test('工坊拒绝过期或画幅错误的主稿，轻微偏差保留原稿送审并冻结，独立素材按视口拆解', { timeout: 180000 }, async t => {
  const { repo, workPath, work, call, run } = await workshopFixture(t);
  assert.equal((await call('read_workshop_images')).imageGeneration.targets.length, 0);
  await seedBrief(run);
  /** 每次向当前唯一目标派发一次任务，素材回填与主稿回填沿用相同入口。 */
  async function request(step) {
    const { imageGeneration } = await call('read_app_workshop_stage');
    assert.equal(imageGeneration.targets.length, 1);
    const [job] = imageGeneration.targets;
    assert.equal(job.productionStep, step);
    const { requestId, message } = await call('request_workshop_image', { targetId: job.id, revision: imageGeneration.revision });
    assert.match(message, step === 'master' ? /交稿.*等待用户整批确认/ : /V4 集中人工验收/);
    assert.doesNotMatch(message, /等待人工审阅/);
    return call('read_workshop_image_request', { requestId });
  }
  const expired = await request('master');
  const brief = await seedBrief(run);
  await assert.rejects(call('read_workshop_image_request', { requestId: expired.requestId }), /变化/);
  const { requestId, target, promptInstructions } = await request('master');
  assert.equal(target.designRequestId, brief.requestId);
  assert.deepEqual(target.briefRef, brief.briefRef);
  assert.deepEqual(target.styleBaselineRef, work.globalVisualBaselineRef);
  assert.equal(target.stateId, 'ready');
  assert.match(promptInstructions, /完整高保真效果图/);
  const imagePath = 'art/' + requestId + '.png';
  const completion = { requestId, path: imagePath, status: 'completed' };
  const source = {
    kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    requestId: target.designRequestId, method: target.method, stateId: target.stateId, briefRef: target.briefRef,
    measurements: { source: 'annotation', regions: [{ id: 'paper', role: 'asset', stateId: 'ready',
      bounds: { x: 60, y: 96, width: 512, height: 768 } }] },
    prompt: '纸张背景，内容区居中',
  };
  // 312×480 仍然是竖屏，比例偏差 2.5%；横屏反转另测，避免只校验方向。
  for (const [width, height] of [[312, 480], [480, 320]]) {
    await put(repo, imagePath, syntheticDesignPng('wrong', width, height));
    await assert.rejects(call('record_workshop_image', completion), /视口尺寸|比例|方向/);
    await assert.rejects(run('master', { ...source, imageRef: await frozenReview(repo, imagePath) }), /视口尺寸|比例|方向/);
  }
  await put(repo, imagePath, syntheticDesignPng('master', 632, 960));
  const imageRef = await frozenReview(repo, imagePath);
  await call('record_workshop_image', completion);
  const master = await run('master', { ...source, imageRef });
  assertDesignMapping(master.designMapping, 632);
  assert.deepEqual(await readFile(join(repo, master.masterRef.path)), await readFile(join(repo, imageRef.path)));
  const view = await call('read_app_workshop_stage');
  assert.equal(view.imageGeneration, undefined);
  const overlay = (await readWork(repo, master.measurementsRef.path)).overlays[0].imageRef.path;
  assert.deepEqual(view.outputs.map(row => row.path), [master.masterRef.path, overlay]);
  await assert.rejects(run('layout', {}), /人工确认/);
  const card = await openMappedReview(t, repo, workPath, master);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  const bounds = { x: 32, y: 48, width: 256, height: 384 };
  const production = { method: 'direct-image-generation', width: 256, height: 384, transparent: false,
    material: '纸张', lighting: '左上光', state: '默认' };
  const stateIds = ['ready', 'loading'];
  const layout = await run('layout', {
    components: [{ id: 'paper', name: '背景纸', groupId: 'main', role: 'asset', artTarget: '纸面',
      elementIds: ['open'], bounds, stateIds, production }],
    decisions: [{ id: 'paper', parentId: null, axisAlignment: { horizontal: 'center', vertical: 'center' },
      zOrder: 0, clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '安全区居中' }],
  });
  const { nodes } = await readWork(repo, layout.layoutRef.path);
  assert.deepEqual(nodes.find(node => node.id === 'paper').bounds, bounds);
  const asset = await request('assets');
  assert.deepEqual(asset.target.tasksRef, layout.tasksRef);
  assert.deepEqual(asset.target.masterRef, master.masterRef);
  // 原稿标注直接提供像素区域。映射到设计视口后，横向另有两个单位的居中留白。
  assert.deepEqual(asset.target.region.bounds, { x: 60, y: 96, width: 512, height: 768 });
  const { referenceEdit, ...planned } = asset.target.production;
  assert.deepEqual(planned, production);
  assert.equal(referenceEdit.aspectRatio, 2 / 3);
  assert.deepEqual(asset.target.references.map(row => row.id), ['master', 'crop']);
  assert.ok(asset.promptInstructions.includes(asset.target.editPrompt));
  assert.match(asset.promptInstructions, /禁止仅凭文字/);
  assert.doesNotMatch(asset.promptInstructions, /同屏信息|避免层层套卡|定位受阻步骤/);
  const path = await put(repo, 'art/' + asset.requestId + '.png', syntheticDesignPng('paper', 256, 384));
  const submit = { requestId: asset.requestId, path, status: 'completed' };
  await assert.rejects(call('record_workshop_image', submit), /generationTaskPath/);
  const assetRef = await frozenReview(repo, path);
  const swappedTask = await putJson(repo, 'art/swapped-task.json', {
    imageRef: assetRef, referenceRefs: asset.target.references.map(row => row.imageRef).reverse(), prompt: asset.target.editPrompt,
  });
  await assert.rejects(call('record_workshop_image', { ...submit, generationTaskPath: swappedTask }), /参考附件及顺序/);
  const receipt = await completeAsset(repo, call, asset.requestId, path, asset.target);
  const { workItemId } = work;
  const recordRef = await frozenReview(repo, await putJson(repo, 'art/record.json', {
    kind: 'asset-production', workItemId, componentId: 'paper', tasksRef: layout.tasksRef,
    method: 'direct-image-generation', masterRef: master.masterRef, region: asset.target.region, assetRef, ...receipt,
  }));
  const groups = await workshopGroups(repo, work, stateIds, [{ target: '纸面', kind: 'asset', assetRef }]);
  const swapped = await frozenReview(repo, await putJson(repo, 'art/swapped.json', {
    ...await readWork(repo, recordRef.path), method: 'artist-export',
  }));
  await assert.rejects(run('assets', { assets: [
    { componentId: 'paper', assetRef, recordRef: swapped, transparent: false },
  ] }, groups), /V2.2 制作方式/);
  await run('assets', { assets: [{ componentId: 'paper', assetRef, recordRef, transparent: false }] }, groups);
  const preview = await run('preview');
  const freeze = await run('freeze');
  const { visualTarget: frozen } = await readWork(repo, freeze.productionGroupsRef.path);
  assert.deepEqual(frozen.designMapping, master.designMapping);
  assert.deepEqual(frozen.viewport, master.designMapping.viewport);
  assert.deepEqual(await readFile(join(repo, frozen.masterRef.path)), await readFile(join(repo, imageRef.path)));
  const before = await call('read_app_workshop_stage');
  assert.equal(before.imageGeneration, undefined);
  const expected = [master.masterRef.path, preview.assembledPreviewRef.path, preview.annotationRef.path, overlay];
  assert.deepEqual(before.outputs.map(row => row.path), expected);
  assert.equal(before.records.filter(row => row.path === freeze.productionGroupsRef.path).length, 1);
  await advanceVisual({ repo, workItem: workPath, to: 'V3', groups: freeze.productionGroupsRef.path });
  const after = await call('read_app_workshop_stage');
  assert.deepEqual(after.outputs.map(row => row.path), expected);
  await put(repo, master.masterRef.path, syntheticDesignPng('modified', 320, 480));
  const stale = await call('read_app_workshop_stage');
  assert.ok(stale.unavailableCount > 0);
  assert.ok(stale.outputs.every(row => !expected.includes(row.path)));
});

/** 同一按钮只有底板和状态前景两层。道具数量为前景的实时文字，不能向工坊派发数量位图。 */
function buttonLayout() {
  const shared = ['ready', 'loading'];
  const face = { x: 28, y: 40, width: 120, height: 100 };
  const symbol = { x: 64, y: 48, width: 48, height: 48 };
  const common = { groupId: 'main', elementIds: ['open'], stateIds: shared };
  /** 互斥的锁和道具图标共用位置，但参考图必须来自各自出现的状态。 */
  function asset(id, name, bounds, stateIds = shared) {
    return { ...common, id, name, bounds, stateIds, role: 'asset', artTarget: name,
      production: { method: 'direct-image-generation', width: bounds.width, height: bounds.height,
        transparent: false, material: '立体塑料', lighting: '左上光', state: stateIds.join('、') } };
  }
  const components = [
    { ...common, id: 'item', name: '道具按钮', role: 'container', bounds: face,
      layering: { reuseIds: ['base'], runtimeIds: ['lock', 'icon', 'count'], reason: '复用底板，解锁后换图标并显示数量' } },
    asset('base', '道具底板', face),
    asset('lock', '锁图标', symbol, ['ready']),
    { ...asset('icon', '道具图标', symbol, ['loading']), referenceStateId: 'loading' },
    { ...common, id: 'count', name: '剩余数量', role: 'text', stateIds: ['loading'], referenceStateId: 'loading',
      text: { value: '12', fontFamily: 'Arial', fontSize: 14, color: '#FFFFFF', dynamic: true },
      bounds: { x: 56, y: 102, width: 64, height: 30 } },
    { ...asset('settings', '设置按钮', { x: 204, y: 40, width: 80, height: 80 }),
      layering: { reuseIds: [], runtimeIds: [], reason: '底板和齿轮没有独立用途，按下时整组缩放' } },
  ];
  const decisions = components.map(({ id }) => {
    const foreground = ['lock', 'icon', 'count'].includes(id);
    return { id, parentId: ['item', 'settings'].includes(id) ? null : 'item',
      zOrder: foreground ? 1 : 0, ...(foreground && { overlaps: ['base'] }),
      axisAlignment: { horizontal: 'center', vertical: 'center' },
      clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '保持图标与按钮相对位置' };
  });
  return { components, decisions };
}

/** 使用同一份可达状态，分别核对仅有锁定主稿和另有解锁差异稿的任务。 */
async function prepareButtons(t, withVariant) {
  const fixture = await workshopFixture(t, { ready: '道具未解锁', loading: '已解锁并显示数量' });
  const { repo, workPath, work, run } = fixture;
  const { briefRef, requestId } = await seedBrief(run);
  /** 只检查设计稿身份、状态和派发记录，不判断图像内容。 */
  const image = async id => frozenReview(repo, await put(repo, 'art/' + id + '.png', syntheticDesignPng(id, 320, 480)));
  const master = await run('master', { kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    measurements: { source: 'annotation', regions: [
      { id: 'base', stateId: 'ready', role: 'asset', bounds: { x: 28, y: 40, width: 120, height: 100 } },
      { id: 'settings', stateId: 'ready', role: 'asset', bounds: { x: 204, y: 40, width: 80, height: 80 } },
      { id: 'lock', stateId: 'ready', role: 'asset', bounds: { x: 64, y: 48, width: 48, height: 48 } },
      ...withVariant ? [
        { id: 'icon', stateId: 'loading', role: 'asset', bounds: { x: 64, y: 48, width: 48, height: 48 } },
        { id: 'count', stateId: 'loading', role: 'text', value: '12', pendingReason: '合成数字需要核对实际墨迹',
          bounds: { x: 56, y: 102, width: 64, height: 30 } },
      ] : [],
    ] },
    requestId, method: 'host-tool', stateId: 'ready', briefRef, prompt: '锁定的道具与设置齿轮', imageRef: await image('locked'),
    variants: withVariant ? [{ stateId: 'loading', difference: '解锁后显示道具图标和数量', imageRef: await image('unlocked') }] : [] });
  await reviewTarget({ repo, workItem: workPath }, master);
  const layout = buttonLayout();
  if (!withVariant) {
    for (const component of layout.components) delete component.referenceStateId;
    await assert.rejects(run('layout', layout), /icon.*不可见.*差异设计稿/);
    return fixture;
  } else {
    // 差异稿中没有绑定按钮规格的独立文字也要核对。
    const draft = structuredClone(layout);
    draft.components.find(item => item.id === 'count').text.value = '12（模拟数据）';
    await assert.rejects(run('layout', draft), /count.*正式方案文案/);
  }
  const { tasksRef } = await run('layout', layout);
  const { tasks } = await readWork(repo, tasksRef.path);
  assert.deepEqual(tasks.map(task => task.componentId).sort(), ['base', 'icon', 'lock', 'settings']);
  return { ...fixture, master, tasksRef, tasks };
}

test('只有锁定主稿时不得派发解锁图标或数量，须先补差异稿', async t => {
  const { call } = await prepareButtons(t, false);
  const { imageGeneration } = await call('read_workshop_images');
  assert.deepEqual(imageGeneration.targets, []);
});

test('按状态共用底板并切换前景，无独立用途的固定组合只派发一张整图', { timeout: 180000 }, async t => {
  const { repo, workPath, work, call, run, master, tasksRef, tasks } = await prepareButtons(t, true);
  const binding = { repo, workItem: workPath };
  assert.deepEqual(tasks.find(task => task.componentId === 'icon').region.imageRef, master.variants[0].imageRef);
  const assets = [], art = [];
  for (const task of tasks) {
    const { componentId, production, layering, region, artTarget } = task;
    const whole = componentId === 'settings';
    assert.equal(layering.mode, whole ? 'whole' : 'layer');
    assert.equal(layering.ownerId, whole ? 'settings' : 'item');
    assert.equal(layering.reuse, componentId === 'base');
    assert.equal(layering.runtime, componentId === 'lock' || componentId === 'icon');
    const { imageGeneration } = await call('read_workshop_images');
    assert.equal(imageGeneration.targets.length, 4);
    const job = imageGeneration.targets.find(item => item.label === task.name);
    const request = await call('request_workshop_image', { revision: imageGeneration.revision, targetId: job.id });
    const { target, promptInstructions } = await call('read_workshop_image_request', { requestId: request.requestId });
    assert.deepEqual(target.layering, layering);
    assert.equal(target.componentId, componentId);
    if (whole) assert.match(promptInstructions, /整图/);
    else {
      assert.match(promptInstructions, /补全/);
      assert.match(promptInstructions, /运行时/);
      assert.doesNotMatch(promptInstructions, /参考状态中不可见/);
    }
    const path = await put(repo, 'art/' + request.requestId + '.png', syntheticDesignPng(componentId, production.width, production.height));
    assert.deepEqual(target.references, task.references);
    if (componentId === 'icon') {
      assert.deepEqual(task.references.map(row => row.id), ['master', 'variant', 'locator', 'crop']);
      assert.deepEqual(task.references[1].imageRef, master.variants[0].imageRef);
    }
    const receipt = await completeAsset(repo, call, request.requestId, path, target);
    const assetRef = await frozenReview(repo, path);
    const recordRef = await frozenReview(repo, await putJson(repo, 'art/' + componentId + '.json', {
      kind: 'asset-production', workItemId: work.workItemId, componentId, tasksRef, method: production.method,
      masterRef: master.masterRef, region, assetRef, ...receipt,
    }));
    assets.push({ componentId, assetRef, recordRef, transparent: production.transparent });
    art.push({ target: artTarget, kind: 'asset', assetRef });
  }
  const groups = await workshopGroups(repo, work, ['ready', 'loading'], art);
  await run('assets', { assets }, groups);
  await run('preview');
  const { productionGroupsRef } = await run('freeze');
  await advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path });
  const current = loadWork(repo, workPath);
  const plan = await readWork(repo, productionGroupsRef.path);
  const items = [];
  const report = await fixtureRestoration(repo, current, plan.visualTarget, items);
  report.observations = [
    { groupId: 'main', stateId: 'ready', art: art.filter(item => item.target !== '道具图标') },
    { groupId: 'main', stateId: 'loading', art: art.filter(item => item.target !== '锁图标') },
  ];
  /** 覆盖齐全仍可能在解锁后残留锁图标，验收时还须反查本态不应消费的前景。 */
  const verify = () => assertVisualRestoration(repo, current, plan, { items }, report);
  assert.deepEqual(verify().components.map(item => item.id), ['item', 'base', 'lock', 'settings']);
  report.observations[0].controls = [{ id: 'open' }];
  assert.doesNotThrow(verify);
  report.observations.push({ groupId: 'elsewhere', stateId: 'ready', controls: [{ id: 'open' }] });
  assert.throws(verify, /控件 open.*elsewhere.*V2.2/);
  report.observations.pop();
  report.observations[1].art.push(art.find(item => item.target === '锁图标'));
  assert.throws(verify, /不应显示/);
});
