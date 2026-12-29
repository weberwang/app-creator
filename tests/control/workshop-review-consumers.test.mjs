import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { findReviewConsumers, workItemConsumers } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-consumers.mjs';
import { callStage5ReviewTool, listGenericWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareReviewV2 } from './stage5-review-fixture.mjs';
import { createFixture, frozenReview, prepareReviewAnalysis, putJson, readWork } from './controller-fixture.mjs';

/** 使用正式工作项及真实文件摘要搭建依赖，每项测试只读自己的临时项目。 */
async function setup(t, type = 'FOUNDATION') {
  const { repo, workPath } = await createFixture({ type, id: 'source' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  /** 生成依赖合同并冻结当前内容。 */
  async function record(path, value) {
    return frozenReview(repo, await putJson(repo, path, value));
  }
  /** 页面从 V4 回溯，上游项目、集成与非视觉模块沿正式阶段编号。 */
  async function item(id, kind, links, extra = {}) {
    const { metadata: { workItemPath } } = await initializeWork({ repo,
      args: { id, type: kind, stack: 'flutter', objective: '核对真实工作项依赖', ...extra } });
    const work = await readWork(repo, workItemPath);
    if (work.visual) Object.assign(work.visual, { stage: 'V4', ...links.visual });
    return record(workItemPath, { ...work, ...links, ...(work.visual && { visual: work.visual }) });
  }
  /** 同一组材料在预览和确认之间重新计算，确保没有落盘操作或失效缓存。 */
  function find(refs) {
    return findReviewConsumers(repo, workPath, loadWork(repo, workPath), refs)
      .map(({ work, targetStage }) => [work.workItemId, targetStage]);
  }
  return { repo, workPath, record, item, find };
}

test('同一轮重置按路径复用文件身份，跨模块和不同路径的依赖仍独立判断', async t => {
  const { repo, record, item, find } = await setup(t);
  const source = await record('shared.json', { revision: 1 });
  const wrong = await record('different.json', { revision: 1 });
  const plan = await record('many.json', { records: [wrong, ...Array(500).fill(source)] });
  await item('one', 'PAGE', { visual: { modulePlanRef: plan } });
  await item('two', 'PAGE', { visual: { modulePlanRef: plan } });
  await item('other', 'PAGE', { visual: { modulePlanRef: wrong } });
  const original = fs.existsSync;
  let checks = 0;
  // 数同一文件的磁盘探测次数，避免用机器速度判断是否发生重复扫描。
  fs.existsSync = function countSharedChecks(path) {
    if (path === join(repo, source.path)) checks++;
    return original(path);
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(find([source]), [['one', 'V1'], ['two', 'V1']]);
    assert.ok(checks > 0 && checks < 20, '重复检查共享文件 ' + checks + ' 次');
    const first = checks;
    assert.deepEqual(find([wrong]), [['one', 'V1'], ['other', 'V1'], ['two', 'V1']]);
    assert.ok(checks > first, '下一次核对应重新读取磁盘');
  } finally {
    fs.existsSync = original;
    syncBuiltinESMExports();
  }
});

test('已归档的修改依据与仅复验的工作项不成为当前审阅的实际依赖', async t => {
  const { workPath, record, item, find } = await setup(t);
  const source = await record('old-source.json', { kind: 'old' });
  const archiveRef = await record('archive.json', { work: { modulePlanRef: source } });
  const past = { archiveRef, assessment: { relatedWorkItems: [{ workItemPath: workPath, action: 'verify' }] } };
  const plan = await record('plan.json', { older: { moduleRevision: past } });
  await item('unrelated', 'PAGE', { visual: { modulePlanRef: plan } });
  assert.deepEqual(find([source]), []);
});

test('同一基础工程的全局数据实体和美术基线分别按首次真实消费阶段回退', async (t) => {
  const { repo, workPath, record, item, find } = await setup(t);
  const foundation = loadWork(repo, workPath);
  const globalDataRef = await frozenReview(repo, foundation.evidenceRoot + '/global-data.json');
  const selectionReviewRef = await record('selection.json', { userMessageRef: 'chosen-visual' });
  const globalVisualBaselineRef = await record('style.json', { selectionReviewRef });
  const foundationVisualRef = await record('foundation.json', {
    foundationWorkItemPath: workPath, baselines: [{ route: 'figma-app', ref: globalVisualBaselineRef }],
  });
  await putJson(repo, workPath, { ...foundation, globalDataRef, foundationVisualRef });
  const modulePlanRef = await record('plan.json', {
    dataLayer: { globalData: { foundationWorkItemPath: workPath, records: [{ id: 'level' }] } },
  });
  await item('both', 'PAGE', { foundationVisualRef, globalVisualBaselineRef, visual: { modulePlanRef } });
  await item('visual', 'PAGE', { foundationVisualRef, globalVisualBaselineRef });
  await item('data', 'PAGE', { visual: { modulePlanRef } });
  await item('unrelated', 'PAGE', {});
  await item('other-project', 'PAGE', { foundationVisualRef }, { 'project-id': 'elsewhere' });
  assert.deepEqual(find([globalDataRef, { path: workPath }]), [['both', 'V1'], ['data', 'V1']]);
  assert.deepEqual(find([foundationVisualRef]), [['both', 'V2'], ['visual', 'V2']]);
  assert.deepEqual(find([{ userMessageRef: 'chosen-visual' }]), [['both', 'V2'], ['visual', 'V2']]);
  assert.deepEqual(find([foundationVisualRef, globalDataRef]), [['both', 'V1'], ['data', 'V1'], ['visual', 'V2']]);
  assert.deepEqual(loadWork(repo, workPath).globalDataRef, globalDataRef);
});

test('实体预览按来源、实体和字段过滤，未知字段只命中同一实体，显式整卡撤销保留完整范围', async t => {
  const { repo, workPath, record, item, find } = await setup(t);
  const foundation = loadWork(repo, workPath);
  const globalDataRef = await frozenReview(repo, foundation.evidenceRoot + '/global-data.json');
  await putJson(repo, workPath, { ...foundation, globalDataRef });
  for (const [id, entity, fields] of [['shop', 'wallet', ['coins']], ['lobby', 'wallet', ['gems']],
    ['dynamic', 'wallet'], ['settings', 'settings', ['volume']]]) {
    const modulePlanRef = await record(id + '.json', { dataLayer: { globalData: {
      foundationWorkItemPath: workPath, records: [{ id: entity, fields }],
    } } });
    await item(id, 'PAGE', { visual: { modulePlanRef } });
  }
  assert.deepEqual(find([{ ...globalDataRef, entityId: 'wallet', fields: ['coins'] }]), [['dynamic', 'V1'], ['shop', 'V1']]);
  assert.deepEqual(find([{ ...globalDataRef, entityId: 'settings' }]), [['settings', 'V1']]);
  assert.equal(find([globalDataRef]).length, 4);
});

test('冻结决定按工作项、执行包和最终集成引用传递，跨多条路径只返回一次且上游在前', async (t) => {
  const { repo, workPath, record, item, find } = await setup(t, 'MODULE');
  const decision = await record('review.json', { userMessageRef: 'registered' });
  const scope = await record('scope.json', { schemaVersion: '1.0', scopeId: 'version', projectId: 'default-project', stack: 'flutter',
    versionVisual: { workItemPaths: [workPath] }, objects: [{ objectId: 'same-scope', workItemType: 'PAGE' }],
    states: [{ stateId: 'ready', objectId: 'same-scope', description: '首屏' }],
    steps: [{ stepId: 'begin', objectIds: ['same-scope'], stateIds: ['ready'], precondition: '已打开',
      action: '点击', expectedResult: '进入', caseId: 'start' }], transitions: [],
    batches: [{ batchId: 'first', objectIds: ['same-scope'], stepIds: ['begin'], transitionIds: [] },
      { batchId: 'second', objectIds: ['same-scope'], stepIds: ['begin'], transitionIds: [], dependsOn: ['first'] }],
  });
  const source = await frozenReview(repo, workPath);
  const implementationPackageRef = await record('integrated.json', { covered: true });
  const feature = await item('z-feature', 'INTEGRATION', {
    productionScopeRef: scope, productionBatchId: 'second',
    productionDependencies: [{ batchId: 'first', workItemRef: source }], implementationPackageRef,
  });
  const second = await item('y-module', 'PAGE', { visual: { functionDependencies: [{ workItemRef: feature }] } });
  await item('same-scope', 'PAGE', { productionScopeRef: scope, productionBatchId: 'first' });
  const integrationScopeRef = await record('final.json', {
    objects: [{ workItemRef: second }], systemCoverageMappings: [{ sourcePackageRef: implementationPackageRef }],
  });
  const finalIntegrationRef = await item('b-final', 'INTEGRATION', { integrationScopeRef, productionScopeRef: scope },
    { 'integration-purpose': 'final' });
  await item('a-release', 'RELEASE', { finalIntegrationRef }, { 'release-intent': 'publish' });
  assert.deepEqual(find([decision]), []);
  assert.deepEqual(find([source]), [
    ['z-feature', 'cross-module-integration'], ['y-module', 'V1'],
    ['b-final', 'global-integration-validation'], ['a-release', 'release'],
  ]);
  // 只撤销集成执行包时，引用其工作项身份的页面仍有效，最终验收直接用了该包。
  const byPackage = findReviewConsumers(repo, feature.path, loadWork(repo, feature.path), [implementationPackageRef]);
  assert.deepEqual(byPackage.map(({ work, targetStage }) => [work.workItemId, targetStage]),
    [['b-final', 'global-integration-validation'], ['a-release', 'release']]);
});

test('沿用同路径编辑后的引用，忽略已失效、退回和历史决定', async (t) => {
  const { repo, record, item, find } = await setup(t, 'MODULE');
  const decision = await record('decision.json', { userMessageRef: 'old-approval' });
  const invalidated = await record('invalidated.json', { ref: decision });
  const design = await record('design.json', { source: invalidated });
  const stale = await record('stale.json', { value: 'old' });
  await putJson(repo, stale.path, { staleDecision: decision });
  await item('skipped', 'PAGE', {
    returnRecord: { reason: '返工', affectedScope: 'visual:V3', returnState: 'REVIEW', invalidatedRefs: [decision], resolvedAt: 1 },
    transitionHistory: [{ reviewRef: decision }], invalidatedRefs: [invalidated], visual: { moduleDesignRef: design, modulePlanRef: stale },
  });
  const original = await record('cycle.json', { next: { path: 'cycle.json' }, ref: decision });
  await item('active', 'PAGE', { productionGroupsRef: original });
  assert.deepEqual(find([decision]), [['active', 'V2'], ['skipped', 'V1']]);
  assert.deepEqual(find([{ path: 'other.json' }]), []);
  assert.deepEqual(find([]), []);
  await putJson(repo, original.path, { unrelated: true });
  assert.deepEqual(find([decision]), [['skipped', 'V1']]);
  await putJson(repo, stale.path, { unrelated: true });
  assert.deepEqual(find([decision]), []);
});

test('仅在源工作项实际变更时追踪工作项身份，忽略旧版绑定和独立旁支的缺失材料', async (t) => {
  const { repo, workPath, item, find } = await setup(t, 'MODULE');
  const source = await frozenReview(repo, workPath);
  await item('live', 'PAGE', { visual: { functionDependencies: [{ workItemRef: source }] } });
  await item('stale', 'PAGE', { visual: { functionDependencies: [{ workItemRef: { path: 'elsewhere.json' } }] } });
  await item('independent', 'MODULE', { productionScopeRef: { path: 'missing.json' }, productionBatchId: 'first' });
  assert.deepEqual(find([{ path: 'some-card.json' }]), []);
  assert.deepEqual(find([{ path: workPath }]), [['live', 'V1']]);
});

test('签发方路径不等于整项冻结，删除仍检查来源，已用实体与最终范围仍须重验', async t => {
  const { repo, workPath, record, item, find } = await setup(t, 'MODULE');
  const catalog = await record('catalog.json', { workItemPath: workPath, workItemId: 'source' });
  const design = await item('design', 'PAGE', { visual: { moduleDesignRef: catalog } });
  const modulePlanRef = await record('module.json', { dataLayer: { moduleData: [
    { id: 'level', workItemPath: workPath },
  ] } });
  await item('consumer', 'PAGE', { visual: { modulePlanRef } });
  const integrationScopeRef = await record('scope.json', { versionVisual: { workItemPaths: [workPath] } });
  await item('final', 'INTEGRATION', { integrationScopeRef }, { 'integration-purpose': 'final' });
  assert.deepEqual(find([{ path: workPath }]), [['consumer', 'V1'], ['final', 'global-integration-validation']]);
  assert.deepEqual(find([catalog]), [['design', 'V2']]);
  const files = new Map([workPath, design.path].map(path => [path, { work: loadWork(repo, path) }]));
  assert.deepEqual([...workItemConsumers(repo, files).get(workPath)], [design.path]);
});

test('项目基线单独待核，直接引用决定、冻结文件和已授权操作仍然联动', async (t) => {
  const { repo, item } = await setup(t, 'MODULE');
  const page = await item('bound', 'PAGE', {}, { 'design-image-method': 'host-tool' });
  const project = await item('project', 'PROJECT', {});
  await putJson(repo, page.path, { ...loadWork(repo, page.path), productProjectRef: { path: project.path } });
  const origin = loadWork(repo, project.path);
  const source = { path: project.path };
  const bound = loadWork(repo, page.path);
  // 计划内的同一项目绑定也随工作项保留，不能因路径重复而误回退。
  const retained = [];
  /** 每次检查都从当前磁盘独立收集实际保留项。 */
  const check = async (fields, refs = []) => {
    await putJson(repo, page.path, { ...bound, ...fields });
    retained.length = 0;
    return findReviewConsumers(repo, project.path, origin, [source, ...refs], [], retained).map(({ work }) => work.workItemId);
  };
  const plan = await putJson(repo, 'module.json', { productProjectRef: bound.productProjectRef });
  assert.deepEqual(await check({ visual: { ...bound.visual, modulePlanRef: await frozenReview(repo, plan) } }), []);
  assert.equal(retained.length, 1);
  assert.deepEqual(retained[0], { workItemId: 'bound', workItemPath: page.path, stage: 'V4', reason: retained[0].reason });
  assert.match(retained[0].reason, /项目生产基线/);
  const decision = await frozenReview(repo, await putJson(repo, 'choice.json', { decision: 'APPROVED' }));
  assert.deepEqual(await check({ modulePlanDecisionRef: decision }, [decision]), ['bound']);
  assert.deepEqual(retained, []);
  assert.deepEqual(await check({ implementationPackageRef: project }), ['bound']);
  assert.deepEqual(await check({ action: { actionId: 'sync', effects: ['external-write'], target: 'sandbox', approval: { userMessageRef: 'user:approved' } } }), ['bound']);
});

test('未冻结清单只重置实际使用决定的卡片，沿活动决定传递且不波及共享输入的兄弟', async (t) => {
  const { repo, item, workPath, record } = await setup(t, 'MODULE');
  const prior = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (prior === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = prior;
  });
  const sourceDecision = await record('source-review.json', { userMessageRef: 'source-approval' });
  const shared = await record('common.json', { general: '共享功能说明' });
  const first = await item('chapter', 'PAGE', { globalState: 'PROPOSAL', visual: { stage: 'V1' } });
  await prepareReviewV2(repo, first.path);
  const next = await item('next', 'PAGE', { globalState: 'PROPOSAL', visual: { stage: 'V1' } });
  await prepareReviewAnalysis(repo, next.path);
  /** 用真实送审和决定文件建立跨卡引用，避免直接拼写活动槽。 */
  async function card(workItemPath, reviewId, artifacts, kind, submit = false) {
    const work = loadWork(repo, workItemPath);
    const manifestPath = await putJson(repo, reviewId + '.json', { schemaVersion: '1.0', workItemId: work.workItemId,
      stage: work.visual.stage, kind, reviewId, title: reviewId, mode: 'all', items: [{ id: 'view', title: '页面', artifacts }] });
    const name = kind === 'asset-review' ? 'show_production_asset_review' : 'show_stage5_review';
    const { token } = await callStage5ReviewTool(repo, name, { workItemPath, manifestPath });
    if (submit) await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' });
    return listGenericWorkshopReviewResults(repo, workItemPath, work, { dependenciesOnly: true }).find((row) => row.reviewId === reviewId);
  }
  const reviewed = await card(first.path, 'linked', [sourceDecision, shared], 'asset-review', true);
  const sibling = await card(first.path, 'sibling', [shared], 'asset-review', true);
  await item('independent', 'PAGE', { visual: { moduleDesignReviewRef: sibling.decisionRef } });
  // 接入验收按流程消费正式资产，后续页面只绑定此验收决定，不直接引用原资产决定。
  const integration = await card(first.path, 'integration', [shared], 'integration-review', true);
  const pending = await card(next.path, 'pending', [integration.decisionRef], 'display-requirements');
  const inspect = () => findReviewConsumers(repo, workPath, loadWork(repo, workPath), [sourceDecision])
    .map(({ work, targetStage, reviewIds }) => [work.workItemId, targetStage, reviewIds]);
  assert.deepEqual(inspect(), [['chapter', 'V2', [reviewed.id]], ['next', 'V1', [pending.id]]]);
  const frozen = await record('frozen.json', { approved: reviewed.decisionRef });
  await putJson(repo, first.path, { ...loadWork(repo, first.path), planningRef: frozen });
  assert.deepEqual(inspect(), [['chapter', 'V2', undefined], ['next', 'V1', [pending.id]]]);
  const [rewound] = findReviewConsumers(repo, workPath, loadWork(repo, workPath), [sourceDecision]);
  assert.deepEqual(rewound.rewindReviewIds, [reviewed.id]);
  // 冻结执行包直接引用源决定时，不能将该项的回退范围缩小为一张卡。
  const implementationPackageRef = await record('package.json', { sourceDecision });
  await putJson(repo, first.path, { ...loadWork(repo, first.path), implementationPackageRef });
  const all = findReviewConsumers(repo, workPath, loadWork(repo, workPath), [sourceDecision]);
  assert.equal(all[0].rewindReviewIds, undefined);
  assert.ok(all.some(({ work }) => work.workItemId === 'independent'));
});
