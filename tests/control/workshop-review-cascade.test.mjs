import { approvePlan, moduleDecision, prepareImplementation, prepareRuntimeReview } from './module-phase-fixture.mjs';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFixture, frozenReview, putJson, readWork, prepareFormalVisualFixture, prepareReviewAnalysis } from './controller-fixture.mjs';
import { initializeWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { previewWorkshopReviewReset, applyWorkshopReviewReset, listWorkshopReviewResults, listWorkshopCardReviews } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { applyWorkshopReset, previewWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset.mjs';
import { resetTargets } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { commitReviewWrites } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-transaction.mjs';
import { readTargetSteps } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { assertStageReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';

/** 临时项目独占预览令牌，测试只通过真实工作项和审阅入口确认。 */
async function setup(t, options = {}) {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'catalog', ...options });
  for (const name of ['WORKSHOP_RESET_PREVIEWS_DIR', 'STAGE5_REVIEW_TOKENS_DIR']) {
    const old = process.env[name];
    process.env[name] = join(repo, name);
    t.after(() => {
      if (old === undefined) delete process.env[name];
      else process.env[name] = old;
    });
  }
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  /** 关联任务由正式初始化接口创建，避免手工伪造阶段结构。 */
  async function create(id, type, args = {}) {
    return (await initializeWork({ repo, args: { id, type, objective: '验证依赖重置', stack: 'flutter', ...args } })).metadata.workItemPath;
  }
  /** 选择真实投影出的决定，确保冻结后工坊仍展示入口。 */
  function preview(stage, batchId) {
    const rows = listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', stage);
    // 同级卡片的磁盘枚举顺序不代表业务批次，指定批次时只重置对应卡片。
    const target = batchId ? rows.find(row => row.batchId === batchId) : rows.find(row => row.title.includes('布局')) ?? rows[0];
    assert.equal(target.resettable, true);
    return previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: target.id, reason: '调整布局内容' });
  }
  return { repo, work, workPath, create, preview };
}

test('V4 定稿重置同时重开运行验证，先行确认的生产组保留，实际消费方失效', async (t) => {
  const { repo, workPath, create, preview } = await setup(t);
  await prepareRuntimeReview(repo, workPath);
  const decision = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ repo, workItem: workPath, to: 'PASSED', args: { decision: decision.path } });
  await transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} });
  const work = await readWork(repo, workPath);
  const first = await preview('V4');
  const linked = await create('integration', 'INTEGRATION', { 'integration-purpose': 'feature' });
  const other = await create('unrelated', 'PAGE');
  const untouched = await readFile(join(repo, other));
  const integration = await readWork(repo, linked);
  integration.globalState = 'COMPLETE';
  const input = await putJson(repo, 'inputs.json', { workItemRef: await frozenReview(repo, workPath) });
  integration.implementationPackageRef = await frozenReview(repo, input);
  await putJson(repo, linked, integration);
  await assert.rejects(applyWorkshopReviewReset(repo, first.token), /变化/);
  assert.deepEqual(loadWork(repo, workPath), work);
  const next = await preview('V4');
  assert.deepEqual(next.affectedStages.map(({ id }) => id), ['V3', 'V4', 'cross-module-integration']);
  // V4 重置只撤回运行验收，保留 V1 方案、数据审阅和 V2.1 的有效整批确认。
  assert.deepEqual(new Set(next.retainedReviews.map(({ title }) => title)), new Set(['模块方案', '数据实体审阅', 'V2.1 设计稿确认']));
  const result = await applyWorkshopReviewReset(repo, next.token);
  assert.deepEqual(await applyWorkshopReviewReset(repo, next.token), result);
  const after = loadWork(repo, workPath);
  assert.equal(after.visual.stage, 'V3');
  assert.equal(after.moduleAcceptanceRef, undefined);
  assert.equal(after.moduleRunRef, undefined);
  assert.deepEqual(after.productionGroupsRef, work.productionGroupsRef);
  assert.deepEqual(after.visual.targetProgressRef, work.visual.targetProgressRef);
  assert.equal(loadWork(repo, linked).globalState, 'RETURN');
  assert.deepEqual(await readFile(join(repo, other)), untouched);
});

test('已进入实现后重置独立 V2 批次，保留母稿原批准与收据，执行证据重新核对', async t => {
  const { repo, workPath, work } = await setup(t);
  await prepareFormalVisualFixture({ repo, workPath });
  await approvePlan(repo, workPath);
  const manifestPath = await putJson(repo, 'other.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', kind: 'formal-design', reviewId: 'bonus',
    mode: 'all', title: '附加批次', items: [{ id: 'bonus', title: '附加内容' }],
  });
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  const before = await prepareImplementation(repo, workPath);
  const { master } = readTargetSteps(repo, before);
  const rows = listWorkshopReviewResults(repo, workPath, before, 'scene-production', 'V2');
  const reviewId = rows.find(row => row.title === '附加批次').id;
  const plan = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId, reason: '仅修订附加批次' });
  assert.deepEqual(plan.affectedReviews.map(row => row.id), [reviewId]);
  await applyWorkshopReviewReset(repo, plan.token);
  const next = loadWork(repo, workPath);
  assert.deepEqual(next.visual.targetProgressRef, master.ref);
  assert.equal(next.productionGroupsRef, undefined);
  assert.equal(readTargetSteps(repo, next).layout, undefined);
  assert.ok(listWorkshopReviewResults(repo, workPath, next, 'scene-production', 'V2').some(row => row.title.includes('V2.1') && row.decision === 'APPROVED'));
});

test('V1 正式方案是母稿的必需依据，重置方案须重审母稿与本轮整体验收', async t => {
  const { repo, workPath } = await setup(t);
  const work = await prepareRuntimeReview(repo, workPath);
  await moduleDecision(repo, workPath, 'V4');
  const rows = listWorkshopReviewResults(repo, workPath, work, 'scene-production', 'V1');
  const reviewId = rows.find(row => row.kind === 'module-plan').id;
  const impact = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId, reason: '修改正式功能方案' });
  assert.deepEqual(impact.affectedReviews.map(row => row.title).sort(), ['模块方案', 'V2.1 设计稿确认', '审阅与定稿'].sort());
  await applyWorkshopReviewReset(repo, impact.token);
  const after = loadWork(repo, workPath);
  assert.equal(after.visual.stage, 'V1');
  assert.equal(after.moduleRunRef, undefined);
  assert.equal(after.visual.targetProgressRef, undefined);
});

test('已归档的 V1 原卡可重置，保持同级独立卡的原始决定与可读身份', async (t) => {
  const { repo, work, workPath, preview } = await setup(t);
  await prepareReviewAnalysis(repo, workPath, work);
  work.globalState = 'PROPOSAL';
  await putJson(repo, workPath, work);
  const cards = [];
  for (const id of ['a', 'b']) {
    const manifestPath = await putJson(repo, 'cards/' + id + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'display-requirements',
      reviewId: id, mode: 'all', title: id, items: [{ id: 'main', title: '当前设计' }],
    });
    const args = { workItemPath: workPath, manifestPath };
    const card = await callStage5ReviewTool(repo, 'show_stage5_review', args);
    const decision = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
    cards.push({ args, decision });
  }
  work.reviewStageRoots = { V1: work.evidenceRoot };
  work.evidenceRoot += '-V2-r2';
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  const pending = await preview('V1', 'a');
  assert.equal(pending.affectedReviews.length, 1);
  assert.equal(pending.affectedReviews[0].title, 'a');
  await applyWorkshopReviewReset(repo, pending.token);
  const after = loadWork(repo, workPath);
  assert.equal(after.visual.stage, 'V1');
  assert.throws(() => assertStageReviews(repo, after, 'V1'), /重置后须重新确认/);
  // 在已处理返工原因的下一轮核对两张卡实际读取的决定。
  after.returnRecord.resolvedAt = new Date().toISOString();
  await putJson(repo, workPath, { ...after, globalState: after.returnRecord.returnState });
  assert.equal(callStage5ReviewTool(repo, 'read_stage5_review', cards[0].args).decision, 'PENDING');
  assert.deepEqual(callStage5ReviewTool(repo, 'read_stage5_review', cards[1].args).decisionRef, cards[1].decision.decisionRef);
  const replacement = await readWork(repo, cards[0].args.manifestPath);
  await putJson(repo, cards[0].args.manifestPath, { ...replacement, title: '替换后的方案' });
  // 用户显式重置清除了方案引用，重新送审前必须补回生产分析，已有两级分析仍可沿用。
  await assert.rejects(callStage5ReviewTool(repo, 'show_stage5_review', cards[0].args), /V0 生产分析/);
  const revised = loadWork(repo, workPath);
  revised.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'cards/revised-plan.json',
    moduleCardPlanFixture('feature', '按调整后的布局核对入口和实际操作')));
  await putJson(repo, workPath, revised);
  const reopened = await callStage5ReviewTool(repo, 'show_stage5_review', cards[0].args);
  assert.throws(() => assertStageReviews(repo, loadWork(repo, workPath), 'V1'), /重置后须重新确认/);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: reopened.token, decision: 'APPROVED' });
  assert.doesNotThrow(() => assertStageReviews(repo, loadWork(repo, workPath), 'V1'));
});

test('同场景只重置主动打开的目标编辑卡，保留兄弟卡片和独立结果', async (t) => {
  const { repo, work, workPath } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  Object.assign(work, { globalState: 'PROPOSAL' });
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  for (const id of ['main', 'bonus']) {
    const manifestPath = await putJson(repo, id + '.json', { schemaVersion: '1.0', workItemId: work.workItemId,
      stage: 'V2', reviewId: id, targetId: id, kind: 'formal-design', title: id, mode: 'all', items: [{id, title: id}] });
    const { token } = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
    await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' });
  }
  const rows = listWorkshopReviewResults(repo, workPath, work, 'scene-production', 'V2');
  const impact = await previewWorkshopReviewReset(repo, { workItemPath: workPath,
    reviewId: rows.find(row => row.title === 'main').id, reason: '修改主页面' });
  assert.deepEqual(impact.affectedReviews.map(row => row.title), ['main']);
  assert.deepEqual(impact.retainedReviews.map(row => row.title), ['bonus']);
  await applyWorkshopReviewReset(repo, impact.token);
  assert.equal(listWorkshopReviewResults(repo, workPath, work, 'scene-production', 'V2')
    .find(row => row.title === 'bonus').decision, 'APPROVED');
});

test('V1 局部决定只沿真实引用传到 V2，同目标独立稿、另一生产批次和后续消费者保留', async t => {
  const { repo, work, workPath, preview, create } = await setup(t);
  await prepareReviewAnalysis(repo, workPath, work);
  work.globalState = 'PROPOSAL';
  await putJson(repo, workPath, work);
  /** 分别登记目标、资产与生产批次，显式决定引用可以跨越这些边界。 */
  async function approve(id, kind, fields, inputs = []) {
    const manifestPath = await putJson(repo, id + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: work.visual.stage, kind,
      reviewId: id, mode: 'all', title: id, ...fields, items: [{ id: 'main', title: id, artifacts: inputs }],
    });
    const tool = kind === 'asset-review' ? 'show_production_asset_review' : 'show_stage5_review';
    const { token } = await callStage5ReviewTool(repo, tool, { workItemPath: workPath, manifestPath });
    return (await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' })).decisionRef;
  }
  const source = await approve('local', 'display-requirements', { targetId: 'panel' });
  work.reviewStageRoots = { V1: work.evidenceRoot };
  work.evidenceRoot += '-V2-r2';
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  const fields = { assetId: 'icon', targetId: 'hud', productionBatchId: 'one' };
  await approve('used', 'asset-review', fields, [source]);
  await approve('attached', 'integration-review', fields);
  const independent = await approve('other-batch', 'integration-review', { ...fields, productionBatchId: 'two' });
  await approve('own-design', 'formal-design', { targetId: 'panel' });
  const consumer = await create('downstream', 'PAGE');
  const bound = await readWork(repo, consumer);
  bound.visual.modulePlanRef = independent;
  await putJson(repo, consumer, bound);
  const impact = await preview('V1');
  assert.deepEqual(impact.affectedReviews.map(row => row.title).sort(), ['attached', 'local', 'used']);
  assert.deepEqual(impact.retainedReviews.map(row => row.title).sort(), ['other-batch', 'own-design']);
  await applyWorkshopReviewReset(repo, impact.token);
  assert.deepEqual(await readWork(repo, consumer), bound);
  const after = listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', 'V2');
  assert.deepEqual(after.filter(row => row.decision === 'APPROVED').map(row => row.title).sort(), ['other-batch', 'own-design']);
});

test('未冻结跨模块决定只重置直接消费卡，旧历史和同一输入不影响独立卡', async (t) => {
  const { repo, work, workPath, create, preview } = await setup(t);
  const target = await create('chapter', 'PAGE');
  await prepareReviewAnalysis(repo, workPath, work);
  await prepareReviewAnalysis(repo, target);
  const shared = await frozenReview(repo, await putJson(repo, 'shared.json', { name: '共用输入' }));
  /** 真实审阅槽的批次身份在预览和重新提交时保持一致。 */
  async function card(path, id, artifacts) {
    const current = await readWork(repo, path);
    await putJson(repo, path, { ...current, globalState: 'PROPOSAL' });
    const manifestPath = await putJson(repo, id + '.json', {
      schemaVersion: '1.0', workItemId: current.workItemId, stage: 'V1', kind: 'display-requirements',
      reviewId: id, title: id, mode: 'all', items: [{ id: 'main', title: '显示需求', artifacts }],
    });
    const args = { workItemPath: path, manifestPath };
    const { token } = await callStage5ReviewTool(repo, 'show_stage5_review', args);
    const result = await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' });
    return { args, result };
  }
  const source = await card(workPath, 'source', [shared]);
  const used = await card(target, 'used', [source.result.decisionRef, shared]);
  const sibling = await card(target, 'sibling', [shared]);
  work.globalState = 'PROPOSAL';
  work.invalidatedRefs = [{ path: source.result.decisionRef.path, state: 'V1' }];
  await putJson(repo, workPath, work);
  const before = await readFile(join(repo, target));
  const plan = await preview('V1');
  assert.deepEqual(plan.affectedReviews.map(({ title }) => title), ['source', 'used']);
  assert.deepEqual(plan.retainedReviews.map(({ title }) => title), ['sibling']);
  await applyWorkshopReviewReset(repo, plan.token);
  assert.deepEqual(await readFile(join(repo, target)), before);
  assert.deepEqual(loadWork(repo, workPath), work);
  assert.equal(callStage5ReviewTool(repo, 'read_stage5_review', used.args).decision, 'PENDING');
  assert.equal(callStage5ReviewTool(repo, 'read_stage5_review', sibling.args).decision, 'APPROVED');
  const outdated = await callStage5ReviewTool(repo, 'show_stage5_review', used.args);
  /** 旧清单依然有待审槽，但其依据被重置，只有更新依据后才可重新进入卡片。 */
  const visible = () => listWorkshopCardReviews(repo, target, loadWork(repo, target), 'scene-production', 'V1')
    .map((row) => row.title).sort();
  assert.deepEqual(visible(), ['sibling']);
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: outdated.token, decision: 'APPROVED' }), /已重置的上游决定/);
  const fresh = await card(workPath, 'source', [shared]);
  const updated = await card(target, 'used', [fresh.result.decisionRef, shared]);
  assert.equal(updated.result.decision, 'APPROVED');
  assert.deepEqual(visible(), ['sibling', 'used']);
});

test('跨模块更新决定引用时同一选择可沿用，改选后即使接入稿不变也需确认', async (t) => {
  const { repo, workPath, create, preview } = await setup(t);
  const target = await create('target', 'PAGE');
  for (const path of [workPath, target]) {
    await putJson(repo, path, { ...await readWork(repo, path), globalState: 'PROPOSAL' });
    await prepareReviewAnalysis(repo, path);
  }
  /** 使用同一份候选清单，单独改变用户实际选项。 */
  async function select(selectedId) {
    const manifestPath = await putJson(repo, 'options.json', { schemaVersion: '1.0', workItemId: loadWork(repo, workPath).workItemId, stage: 'V1',
      kind: 'display-requirements', reviewId: 'options', mode: 'select-one', title: '取舍',
      items: [{ id: 'a', title: '目录' }, { id: 'b', title: '卡片' }] });
    const { token, decision } = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
    assert.equal(decision, 'PENDING');
    return (await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED', selectedId })).decisionRef;
  }
  /** 仅替换上游引用，不改变本模块批次和正文。 */
  async function open(ref) {
    const manifestPath = await putJson(repo, 'use.json', { schemaVersion: '1.0', workItemId: loadWork(repo, target).workItemId, stage: 'V1',
      kind: 'display-requirements', reviewId: 'target', mode: 'all', title: '消费方',
      items: [{ id: 'main', title: '接入', artifacts: [ref] }] });
    return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: target, manifestPath });
  }
  const { token } = await open(await select('a'));
  const original = await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' });
  await applyWorkshopReviewReset(repo, (await preview('V1')).token);
  const renewed = await select('a');
  const args = { workItemPath: target, manifestPath: 'use.json' };
  const untouched = await readFile(join(repo, target));
  const inherited = await callStage5ReviewTool(repo, 'show_stage5_review', args);
  assert.deepEqual((await readWork(repo, args.manifestPath)).items[0].artifacts, [renewed]);
  assert.deepEqual(await readFile(join(repo, target)), untouched);
  assert.equal(inherited.decision, 'APPROVED');
  assert.deepEqual(inherited.inheritedFrom, original.decisionRef);
  await applyWorkshopReviewReset(repo, (await preview('V1')).token);
  const changed = await select('b');
  const stale = await callStage5ReviewTool(repo, 'show_stage5_review', args);
  assert.equal(stale.decision, 'PENDING');
  assert.deepEqual((await readWork(repo, args.manifestPath)).items[0].artifacts, [renewed]);
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: stale.token, decision: 'APPROVED' }), /已重置的上游决定/);
  assert.equal((await open(changed)).decision, 'PENDING');
});

test('V2 通过已确认输出逐步传到 UV、贴图和接入，同名输入不牵连独立资产', async (t) => {
  const { repo, work, workPath } = await setup(t);
  work.visual.stage = 'V2';
  work.globalState = 'PROPOSAL';
  await putJson(repo, workPath, work);
  const shared = await frozenReview(repo, await putJson(repo, 'spec.json', { type: '共用规格' }));
  /** 每一步的批准决定作为下一张卡实际消费的工件，批次名称不参与依赖判定。 */
  async function asset(assetId, id, prior, kind = 'asset-review') {
    const manifestPath = await putJson(repo, id + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', assetId, kind,
      reviewId: id, mode: 'all', title: id, items: [{ id: 'main', title: id, artifacts: [shared, prior].filter(Boolean) }],
    });
    const tool = kind === 'asset-review' ? 'show_production_asset_review' : 'show_stage5_review';
    const { token } = await callStage5ReviewTool(repo, tool, { workItemPath: workPath, manifestPath });
    return (await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' })).decisionRef;
  }
  const mesh = await asset('barrel', 'raw');
  const uv = await asset('barrel', 'uv', mesh);
  const pbr = await asset('barrel', 'pbr', uv);
  const integration = await asset('barrel', 'import', pbr, 'integration-review');
  const tree = await asset('tree', 'tree-model');
  await asset('tree', 'tree-import', tree, 'integration-review');
  /** 始终从磁盘重读当前工作项，以观察重置后仍有效的生产材料。 */
  const list = () => listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', 'V2');
  const reviewId = list().find(({ title }) => title === 'raw').id;
  const impact = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId, reason: '调整原始低模' });
  assert.deepEqual(impact.affectedReviews.map((row) => row.title).sort(), ['import', 'pbr', 'raw', 'uv']);
  await applyWorkshopReviewReset(repo, impact.token);
  assert.deepEqual(list().filter((row) => row.decision === 'APPROVED').map((row) => row.title).sort(), ['tree-import', 'tree-model']);
  // 同一资产的网格重新通过后，只有更新为当前决定的后续清单才可沿用；每一步仍须有本轮决定。
  let current = await asset('barrel', 'raw');
  assert.notDeepEqual(current, mesh);
  for (const [id, original] of [['uv', uv], ['pbr', pbr], ['import', integration]]) {
    const args = { workItemPath: workPath, manifestPath: id + '.json' };
    const tool = id === 'import' ? 'show_stage5_review' : 'show_production_asset_review';
    // 只读时不替换旧票，实际送审才逐级接续已验证的决定。
    const before = await readFile(join(repo, args.manifestPath));
    assert.equal(list().find(row => row.title === id).decision, 'PENDING');
    assert.deepEqual(await readFile(join(repo, args.manifestPath)), before);
    const inherited = await callStage5ReviewTool(repo, tool, args);
    assert.deepEqual((await readWork(repo, args.manifestPath)).items[0].artifacts, [shared, current]);
    assert.equal(inherited.decision, 'APPROVED', id);
    assert.deepEqual(inherited.inheritedFrom, original);
    assert.equal(inherited.userMessageRef, (await readWork(repo, original.path)).userMessageRef);
    current = inherited.decisionRef;
    assert.notDeepEqual(current, original);
  }
  assert.doesNotThrow(() => assertStageReviews(repo, loadWork(repo, workPath), 'V2'));
});

test('阶段 4、6、7 验收按批次单独撤销，重新确认前不能复用旧通过结果', async (t) => {
  const { repo, create } = await setup(t);
  for (const [stage, kind, purpose] of [['4', 'foundation-review'], ['6', 'cross-module-review', 'feature'], ['7', 'final-acceptance', 'final']]) {
    const workItemPath = await create('delivery-' + stage, purpose ? 'INTEGRATION' : 'FOUNDATION',
      purpose ? { 'integration-purpose': purpose } : {});
    const work = { ...await readWork(repo, workItemPath), globalState: 'VALIDATING' };
    await putJson(repo, workItemPath, work);
    for (const reviewId of ['one', 'two']) {
      const manifestPath = await putJson(repo, stage + '-' + reviewId + '.json', {
        schemaVersion: '1.0', workItemId: work.workItemId, stage, kind, reviewId, mode: 'all', title: reviewId,
        items: [{ id: 'result', title: '工程回读' }],
      });
      const { token } = await callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath, manifestPath });
      await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' });
    }
    const list = () => listWorkshopReviewResults(repo, workItemPath, loadWork(repo, workItemPath), work.stageId);
    const row = list().find(({ title }) => title === 'one');
    assert.equal(row.resettable, true);
    const { token } = await previewWorkshopReviewReset(repo, { workItemPath, reviewId: row.id, reason: '重新核对第一批' });
    await applyWorkshopReviewReset(repo, token);
    assert.deepEqual(Object.fromEntries(list().map((item) => [item.title, item.decision])), { one: 'PENDING', two: 'APPROVED' });
    assert.equal(loadWork(repo, workItemPath).globalState, 'VALIDATING');
    assert.throws(() => assertStageReviews(repo, loadWork(repo, workItemPath), stage), /重置后须重新确认/);
  }
});

test('三维场景与常驻 HUD 都可自主生产，无人工审阅槽时不生成待审清单', async (t) => {
  const { repo, work, workPath } = await setup(t, { type: 'SCENE', stack: 'unity', designRoute: 'world-3d' });
  work.visual.stage = 'V2';
  work.visual.hud = { scopeIds: ['status'], targets: [{ targetId: 'status' }] };
  work.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'groups.json', { workItemId: work.workItemId,
    groups: [{ id: 'world', name: '主场景', kind: 'world' }, { id: 'status', name: '状态栏', kind: 'hud' }] }));
  await putJson(repo, workPath, work);
  assert.deepEqual(listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', 'V2'), []);
});

test('阶段 8 允许重新准备，不允许撤销发布中、发布中断或已发布的事实', async (t) => {
  const { repo, create } = await setup(t);
  const path = await create('candidate', 'RELEASE', { 'release-intent': 'prepare' });
  const work = loadWork(repo, path);
  const preview = await previewWorkshopReset(repo, { workItemPath: path, targetStage: 'release', reason: '重新导出' });
  assert.equal((await applyWorkshopReset(repo, preview.token)).reset, true);
  assert.equal(loadWork(repo, path).globalState, 'RETURN');
  const published = { ...work, releaseIntent: 'publish', globalState: 'COMPLETE' };
  assert.deepEqual(resetTargets(published), []);
  assert.deepEqual(resetTargets({ ...published, globalState: 'RELEASING' }), []);
  assert.deepEqual(resetTargets({ ...published, globalState: 'BLOCKED', blockedRecord: { returnState: 'RELEASING' } }), []);
});

test('批次中途写入失败时还原先前文件的原始字节', async (t) => {
  const { repo, workPath } = await setup(t);
  const before = await readFile(join(repo, workPath));
  // BigInt 在第二次实际序列化时抛错，确保已经写入的第一份记录确实经历还原。
  const writes = [{ path: workPath, value: { changed: true } }, { path: 'blocked.json', value: { bad: 1n } }];
  await assert.rejects(commitReviewWrites(repo, [{ writes }]), /BigInt/);
  assert.deepEqual(await readFile(join(repo, workPath)), before);
});
