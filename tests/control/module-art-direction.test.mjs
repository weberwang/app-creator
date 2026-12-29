import assert from 'node:assert/strict';
import test from 'node:test';
import { rm } from 'node:fs/promises';
import { assertModuleArtPlan, listProjectArt, moduleArtStatus } from '../../skills/app-workflow-control/scripts/runtime/module-art-direction.mjs';
import { advanceVisual, initializeWork, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { visualWorkshopTargets } from '../../skills/app-workflow-control/scripts/runtime/target-workshop.mjs';
import { listWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { visualStandardsFor } from '../../skills/app-workflow-control/scripts/runtime/visual-standards.mjs';
import { readProduction } from '../../skills/app-workflow-control/scripts/runtime/module-production.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { approvePlan } from './module-phase-fixture.mjs';
import { withModuleEntityReview } from './module-rules-fixture.mjs';
import { fixtureLayout, reviewTarget, targetBrief, targetStep } from './target-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 两个模块共享同一名角色，场景建筑只在首个模块中出现。 */
const hero = { assetId: 'pilot', category: 'character', usage: '玩家驾驶员的操作形象' };
const tower = { assetId: 'tower', category: 'building', usage: '标识终点的灯塔' };

/** 在原有正式模块夹具中登记本次玩法需要的设定，使用真实 V1 方案决定进入 V2。 */
async function fixture(t, artDirection) {
  const context = await createFixture({ type: 'PAGE', designImageMethod: 'host-tool' });
  const { repo, workPath: workItem } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { plan, planPath } = await prepareFormalVisualFixture(context);
  const work = await readWork(repo, workItem);
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, planPath, { ...plan, artDirection }));
  await putJson(repo, workItem, work);
  await approvePlan(repo, workItem);
  return { repo, workItem, plan, work: loadWork(repo, workItem) };
}

/** 新模块直接沿用同一基础工程与产品方向，只替换自身方案和来源。 */
async function peerPage({ repo, work: original, plan }, id, artDirection) {
  const { metadata } = await initializeWork({ repo, args: { type: 'PAGE', id, objective: '新页面使用驾驶员',
    stack: original.stack, 'project-id': original.projectId } });
  const workItem = metadata.workItemPath;
  const work = await readWork(repo, workItem);
  work.globalVisualBaselineRef = original.globalVisualBaselineRef;
  work.foundationVisualRef = original.foundationVisualRef;
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'fixtures/' + id + '/plan.json', withModuleEntityReview({
    ...plan, workItemId: work.workItemId, objectId: work.visual.objectId, artDirection,
  })));
  await putJson(repo, workItem, work);
  await approvePlan(repo, workItem);
  return { repo, workItem, work: loadWork(repo, workItem) };
}

/** 文件仅使用隔离测试的合成字节，人工批准走正式审阅工具和当前槽。 */
async function artCard({ repo, work }, rows) {
  const items = [];
  for (const { assetId, usage } of rows) {
    const file = work.evidenceRoot + '/' + assetId + '.png';
    const image = await frozenReview(repo, await put(repo, file, syntheticDesignPng(file, 320, 480)));
    items.push({ id: assetId, title: assetId, description: usage, image });
  }
  return { schemaVersion: '1.0', stage: 'V2', kind: 'module-art-design', reviewId: 'module-art-design',
    workItemId: work.workItemId, mode: 'all', title: '专项设定', modulePlanRef: work.visual.modulePlanRef,
    globalVisualBaselineRef: work.globalVisualBaselineRef, items };
}

/** 将不同版本写入独立文件，防止送审失败破坏原始材料。 */
async function reviewArt(binding, card, id = 'art', feedback) {
  const path = await putJson(binding.repo, binding.work.evidenceRoot + '/' + id + '.json', card);
  return reviewTarget(binding, { reviewManifestRef: { path } }, feedback);
}

test('V2.0 只审实际增量，退回、漏项、替换依据或复用阶段四原图均不能开始 V2.1', async t => {
  const binding = await fixture(t, [hero, tower]);
  const { repo, work } = binding;
  assert.deepEqual(moduleArtStatus(repo, work).items, [hero, tower]);
  const status = inspect({ repo, workItem: binding.workItem });
  assert.equal(status.metadata.moduleArt.pending, true);
  assert.match(status.next[0], /V2.0.*module-art-design/);
  await assert.rejects(targetBrief(binding), /V2.0/);
  const card = await artCard(binding, [hero, tower]);
  await assert.rejects(reviewArt(binding, { ...card, items: card.items.slice(0, 1) }), /整批/);
  await assert.rejects(reviewArt(binding, { ...card, mode: 'select-one' }), /整批/);
  await assert.rejects(reviewArt(binding, { ...card, modulePlanRef: card.globalVisualBaselineRef }), /模块方案/);
  const global = await readWork(repo, work.globalVisualBaselineRef.path);
  const image = await frozenReview(repo, global.candidates[0].path);
  await assert.rejects(reviewArt(binding, { ...card, items: [{ ...card.items[0], image }, card.items[1]] }), /阶段 4/);
  await reviewArt(binding, card, 'returned', '修改灯塔比例');
  assert.equal(moduleArtStatus(repo, work).pending, true);
  await assert.rejects(targetBrief(binding), /V2.0/);
});

test('已批设定有序进入简报、工坊任务、交稿及冻结读回，原图损坏后停止复用', async t => {
  const binding = await fixture(t, [hero, tower]);
  const { repo, work, workItem, plan } = binding;
  const card = await artCard(binding, [tower, hero]);
  const { decisionRef } = await reviewArt(binding, card);
  // 模拟历史快照没有内存路径的情况，确保已签发的设定卡仍能被追溯。
  const reviews = listWorkshopReviewResults(repo, workItem, await readWork(repo, workItem), 'scene-production', 'V2', [], { historical: true });
  const approved = reviews.find(row => row.kind === 'module-art-design');
  assert.equal(approved?.decision, 'APPROVED');
  assert.ok(!approved.sourceChanged);
  const master = await targetBrief(binding);
  const brief = await readWork(repo, master.briefRef.path);
  const expected = [hero, tower].map((row, index) => ({ ...row, workItemPath: workItem, decisionRef, imageRef: card.items[1 - index].image }));
  assert.deepEqual(brief.artReferences, expected);
  if (brief.method !== 'figma-direct') {
    const [task] = visualWorkshopTargets(repo, loadWork(repo, workItem), { designImageMethod: brief.method });
    assert.deepEqual(task.artReferences, expected);
    assert.deepEqual(task.basis.slice(-2), expected.map(row => row.imageRef));
  }
  await assert.rejects(targetStep(binding, 'master', master), /artReferences/);
  master.artReferences = expected;
  master.tuningRecommendations = [{ title: '柔和光影', reason: '保留边缘识别', params: { contrast: -8 } }];
  await assert.rejects(targetStep(binding, 'master', { ...master, imageRef: expected[0].imageRef }), /不能代替/);
  const ready = await targetStep(binding, 'master', master);
  assert.deepEqual((await readWork(repo, ready.reviewManifestRef.path)).artReferences, expected);
  assert.deepEqual((await readWork(repo, ready.reviewManifestRef.path)).items[0].tuningRecommendations, master.tuningRecommendations);
  await reviewTarget(binding, ready);
  const data = { schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual.modulePlanRef,
    groups: [{ id: 'main', name: '主体', kind: 'ui', stateIds: ['ready'], dependsOn: [],
      art: [{ target: '底色', kind: 'solid', color: '#1C3640' }], sourceRef: await frozenReview(repo, await put(repo, 'lib/panel.dart')) }],
    states: [{ stateId: 'ready', groupIds: ['main'] }], noAssetsReason: '仅原生控件' };
  await targetStep(binding, 'layout', fixtureLayout(plan, data));
  await targetStep(binding, 'assets', { assets: [] }, await putJson(repo, 'groups.json', data));
  await targetStep(binding, 'preview');
  const { productionGroupsRef } = await targetStep(binding, 'freeze');
  await advanceVisual({ repo, workItem, to: 'V3', groups: productionGroupsRef.path });
  const frozen = loadWork(repo, workItem);
  assert.doesNotThrow(() => readProduction(repo, frozen));
  await put(repo, expected[1].imageRef.path, '已被替换');
  assert.throws(() => readProduction(repo, frozen), /审阅图片必须是 PNG/);
});

test('同项目按范围继承规范，未引用的对象、仅原模块参数和异项目不外流', async t => {
  const binding = await fixture(t, [hero]);
  const { repo, workItem } = binding;
  const card = await artCard(binding, [hero]);
  card.items[0].visualSettings = [
    { kind: 'structure', scope: 'object', description: '驾驶员保留圆形护目镜' },
    { kind: 'model', scope: 'similar', values: { fov: 42 } },
    { kind: 'controls', scope: 'project', values: { corners: 16 } },
    { kind: 'effect', scope: 'module', values: { particles: 4 } },
  ];
  const { decisionRef } = await reviewArt(binding, card);
  const source = { workItemPath: workItem, decisionRef, imageRef: card.items[0].image };
  const peer = await peerPage(binding, 'pilot-view', [{ ...hero, source }]);
  const standards = visualStandardsFor(repo, peer.work, { category: 'model' });
  assert.deepEqual(standards.map(row => row.kind), ['model', 'controls']);
  const brief = await readWork(repo, (await targetBrief(peer)).briefRef.path);
  assert.deepEqual(brief.visualStandards.map(row => row.kind), ['structure', 'controls']);
  assert.equal(visualStandardsFor(repo, { ...peer.work, projectId: 'another-project' }), undefined);
});

test('跨模块直接复用无需再审，换版只确认差异且覆盖全部已知消费者', async t => {
  const binding = await fixture(t, [hero]);
  const { repo, work, workItem } = binding;
  const card = await artCard(binding, [hero]);
  const { decisionRef } = await reviewArt(binding, card);
  const source = { workItemPath: workItem, decisionRef, imageRef: card.items[0].image };
  const consumer = await peerPage(binding, 'consumer', [{ ...hero, source }]);
  const status = moduleArtStatus(repo, consumer.work);
  assert.equal(status.pending, false);
  assert.deepEqual(listProjectArt(repo, consumer.work), [{ ...hero, source, consumers: [consumer.work.workItemId, work.workItemId].sort() }]);
  await assert.rejects(reviewArt(binding, { ...card, title: '绕过换版直接重发' }, 'replacement'), /其他模块消费/);
  assert.deepEqual(status.references, [{ ...hero, ...source }]);
  assert.deepEqual((await readWork(repo, (await targetBrief(consumer)).briefRef.path)).artReferences, status.references);
  await assert.rejects(reviewArt(consumer, await artCard(consumer, [hero])), /仅确认/);
  const candidate = { ...consumer.work, workItemId: 'changed', visual: { ...consumer.work.visual, stage: 'V1' } };
  /** 只调整 V1 方案输入，分别验证跨项目、伪造签署、错图、重绘与漏报。 */
  const check = row => assertModuleArtPlan(repo, candidate, { artDirection: [row] });
  assert.throws(() => check(hero), /已由.*确认/);
  assert.throws(() => check({ ...hero, source: { ...source, decisionRef: source.imageRef } }), /批准/);
  assert.throws(() => check({ ...hero, source: { ...source, imageRef: decisionRef } }), /原图/);
  assert.throws(() => check({ ...hero, category: 'ui', source }), /类别/);
  assert.throws(() => assertModuleArtPlan(repo, { ...candidate, projectId: 'different' },
    { artDirection: [{ ...hero, source }] }), /同一项目/);
  const change = { ...hero, source, difference: '增加冬季飞行服', impact: [{ workItemId: work.workItemId, action: '保留原版' }] };
  assert.throws(() => check(change), /遗漏消费者.*consumer/);
  change.impact.push({ workItemId: consumer.work.workItemId, action: '本轮仍用基础造型' });
  const revised = await peerPage(binding, 'winter', [change]);
  const revision = await artCard(revised, [change]);
  await assert.rejects(reviewArt(revised, { ...revision, items: [{ ...revision.items[0], image: source.imageRef }] }), /已确认原图/);
  const approved = await reviewArt(revised, revision, 'revised');
  assert.match(approved.items[0].description, /冬季飞行服.*[\s\S]*consumer/);
  assert.deepEqual(moduleArtStatus(repo, revised.work).references[0].decisionRef, approved.decisionRef);
  assert.deepEqual(moduleArtStatus(repo, consumer.work).references[0].decisionRef, decisionRef);
  assert.equal(listProjectArt(repo, consumer.work).length, 2);
  await put(repo, source.imageRef.path, '原始设定已改变');
  assert.throws(() => moduleArtStatus(repo, consumer.work), /审阅图片必须是 PNG/);
});

test('无专项无需新增确认，声明必须具备唯一资产标识和实际用途', () => {
  const work = { visual: { stage: 'V2', modulePlanRef: {} } };
  assert.equal(moduleArtStatus('', work, {}), undefined);
  assert.equal(moduleArtStatus('', work, { artDirection: [] }), undefined);
  assert.throws(() => assertModuleArtPlan('', work, { artDirection: [hero, hero] }), /唯一/);
  assert.throws(() => assertModuleArtPlan('', work, { artDirection: [{ ...hero, usage: '' }] }), /用途/);
  assert.throws(() => assertModuleArtPlan('', {}, { artDirection: [hero] }), /显示模块/);
  assert.throws(() => listProjectArt('', work), /foundationVisualRef/);
});
