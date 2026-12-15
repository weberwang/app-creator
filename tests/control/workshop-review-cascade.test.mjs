import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFixture, frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { previewWorkshopReviewReset, applyWorkshopReviewReset, listWorkshopReviewResults, listWorkshopCardReviews } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { applyWorkshopReset, previewWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset.mjs';
import { resetTargets } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { commitReviewWrites } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-transaction.mjs';
import { assertStageReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';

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
  /** 只冻结本项目本模块的正式决定。 */
  async function frozen(stage, purpose, targetId) {
    return frozenReview(repo, await putJson(repo, 'reviews/' + (targetId ?? '') + purpose + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, stage, purpose,
      targetId, decision: 'APPROVED', userMessageRef: 'chat:' + (targetId ?? '') + purpose,
    }));
  }
  /** 关联任务由正式初始化接口创建，避免手工伪造阶段结构。 */
  async function create(id, type, args = {}) {
    return (await initializeWork({ repo, args: { id, type, objective: '验证依赖重置', stack: 'flutter', ...args } })).metadata.workItemPath;
  }
  /** 选择真实投影出的决定，确保冻结后工坊仍展示入口。 */
  function preview(stage) {
    const rows = listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', stage);
    const target = rows.find((row) => row.title.includes('布局')) ?? rows[0];
    assert.equal(target.resettable, true);
    return previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: target.id, reason: '调整布局内容' });
  }
  return { repo, work, workPath, create, frozen, preview };
}

test('V3 布局回退使 V4、V5 和实际消费方失效，保留拆解和无关任务，确认前重算影响', async (t) => {
  const { repo, work, workPath, create, frozen, preview } = await setup(t);
  work.globalState = 'COMPLETE';
  work.visual.stage = 'V5';
  work.visual.reviews = {
    V3Decomposition: await frozen('V3', 'decomposition'), V3Layout: await frozen('V3', 'layout'),
    V4: await frozen('V4', 'imported-assets'), V5: await frozen('V5', 'runtime-acceptance'),
  };
  await putJson(repo, workPath, work);
  const first = await preview('V3');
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
  const next = await preview('V3');
  assert.deepEqual(next.affectedStages.map(({ id }) => id), ['V3', 'V4', 'V5', 'cross-module-integration']);
  assert.deepEqual(next.retainedReviews.map(({ title }) => title), ['拆解审阅']);
  const result = await applyWorkshopReviewReset(repo, next.token);
  assert.deepEqual(await applyWorkshopReviewReset(repo, next.token), result);
  const after = loadWork(repo, workPath);
  assert.equal(after.visual.stage, 'V3');
  assert.deepEqual(after.visual.reviews, { V3Decomposition: work.visual.reviews.V3Decomposition });
  assert.equal(after.invalidatedRefs.some(({ path }) => path === work.visual.reviews.V3Decomposition.path), false);
  assert.equal(loadWork(repo, linked).globalState, 'RETURN');
  assert.deepEqual(await readFile(join(repo, other)), untouched);
});

test('已归档的 V1 原卡可重置，保持同级独立卡的原始决定与可读身份', async (t) => {
  const { repo, work, workPath, preview } = await setup(t);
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
  const pending = await preview('V1');
  assert.equal(pending.affectedReviews.length, 1);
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
  const reopened = await callStage5ReviewTool(repo, 'show_stage5_review', cards[0].args);
  assert.throws(() => assertStageReviews(repo, loadWork(repo, workPath), 'V1'), /重置后须重新确认/);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: reopened.token, decision: 'APPROVED' });
  assert.doesNotThrow(() => assertStageReviews(repo, loadWork(repo, workPath), 'V1'));
});

test('同场景只重置选中目标的布局和下游，另一目标的整组决定保持有效', async (t) => {
  const { repo, work, workPath, frozen, preview } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  work.visual.stage = 'V5';
  work.visual.targets = [];
  for (const targetId of ['main', 'bonus']) {
    work.visual.targets.push({ targetId, reviews: {
      V3Decomposition: await frozen('V3', 'decomposition', targetId),
      V3Layout: await frozen('V3', 'layout', targetId),
      V4: await frozen('V4', 'imported-assets', targetId),
      V5: await frozen('V5', 'runtime-acceptance', targetId),
    } });
  }
  await putJson(repo, workPath, work);
  const impact = await preview('V3');
  assert.equal(impact.affectedReviews.length, 3);
  assert.equal(impact.retainedReviews.length, 5);
  assert.ok(impact.affectedReviews.every(({ title }) => title.startsWith('main')));
  await applyWorkshopReviewReset(repo, impact.token);
  const after = loadWork(repo, workPath);
  assert.deepEqual(after.visual.targets[1], work.visual.targets[1]);
  assert.equal(after.invalidatedRefs.some(({ path }) => path.includes('bonus')), false);
});

test('未冻结跨模块决定只重置直接消费卡，旧历史和同一输入不影响独立卡', async (t) => {
  const { repo, work, workPath, create, preview } = await setup(t);
  const target = await create('chapter', 'PAGE');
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

test('V4 通过已确认输出逐步传到 UV、贴图和接入，同名输入不牵连独立资产', async (t) => {
  const { repo, work, workPath } = await setup(t);
  work.visual.stage = 'V4';
  work.globalState = 'PROPOSAL';
  await putJson(repo, workPath, work);
  const shared = await frozenReview(repo, await putJson(repo, 'spec.json', { type: '共用规格' }));
  /** 每一步的批准决定作为下一张卡实际消费的工件，批次名称不参与依赖判定。 */
  async function asset(assetId, id, prior, kind = 'asset-review') {
    const manifestPath = await putJson(repo, id + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V4', assetId, kind,
      reviewId: id, mode: 'all', title: id, items: [{ id: 'main', title: id, artifacts: [shared, prior].filter(Boolean) }],
    });
    const tool = kind === 'asset-review' ? 'show_v4_asset_review' : 'show_stage5_review';
    const { token } = await callStage5ReviewTool(repo, tool, { workItemPath: workPath, manifestPath });
    return (await callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision: 'APPROVED' })).decisionRef;
  }
  const mesh = await asset('barrel', 'raw');
  const uv = await asset('barrel', 'uv', mesh);
  const pbr = await asset('barrel', 'pbr', uv);
  await asset('barrel', 'import', pbr, 'integration-review');
  const tree = await asset('tree', 'tree-model');
  await asset('tree', 'tree-import', tree, 'integration-review');
  const list = () => listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', 'V4');
  const reviewId = list().find(({ title }) => title === 'raw').id;
  const impact = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId, reason: '调整原始低模' });
  assert.deepEqual(impact.affectedReviews.map((row) => row.title).sort(), ['import', 'pbr', 'raw', 'uv']);
  await applyWorkshopReviewReset(repo, impact.token);
  assert.deepEqual(list().filter((row) => row.decision === 'APPROVED').map((row) => row.title).sort(), ['tree-import', 'tree-model']);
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

test('三维场景定向重置 HUD 布局保留世界模型，重置场景视觉方向保留空间确认', async (t) => {
  const { repo, work, workPath, preview, frozen } = await setup(t, { type: 'SCENE', stack: 'unity', designRoute: 'world-3d' });
  /** 冻结实际空间、方向及其人工确认，绑定当前场景身份。 */
  const record = async (name, value) => frozenReview(repo, await putJson(repo, 'world/' + name + '.json', {
    schemaVersion: '1.0', projectId: work.projectId, workItemId: work.workItemId, objectId: work.visual.objectId,
    stack: work.stack, candidateId: 'world', ...value,
  }));
  const spatialSpecRef = await record('space', {});
  const directionRef = await record('direction', {});
  const reviewRef = await record('review', {});
  const spaceApprovalRef = await record('space-approval', { stage: 'V2', purpose: 'space-baseline',
    subjectRef: spatialSpecRef, basisRefs: [reviewRef], decision: 'APPROVED', userMessageRef: 'chat:space' });
  const directionApprovalRef = await record('direction-approval', { stage: 'V2', purpose: 'visual-direction',
    subjectRef: directionRef, basisRefs: [spaceApprovalRef], decision: 'APPROVED', userMessageRef: 'chat:direction' });
  Object.assign(work.visual, { stage: 'V5', candidateId: 'world', modelBaselineRef: await record('model', {}),
    domainEvidenceRef: await record('contract', { stage: 'V5', spatialSpecRef, directionRef, reviewRef, spaceApprovalRef, directionApprovalRef }),
    hud: { scopeIds: ['status'], targets: [{ targetId: 'status', reviews: { V3Layout: await frozen('V3', 'layout', 'status') } }] } });
  await putJson(repo, workPath, work);
  const rows = listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', 'V2');
  assert.deepEqual(rows.map((row) => row.title), ['空间方案确认', '场景视觉方向']);
  const direction = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: rows[1].id, reason: '调整方向' });
  assert.ok(direction.retainedReviews.some((row) => row.id === rows[0].id));
  const layout = await preview('V3');
  await applyWorkshopReviewReset(repo, layout.token);
  const returned = loadWork(repo, workPath);
  assert.equal(returned.returnRecord.affectedScope, 'hud:V3');
  assert.deepEqual(returned.visual.modelBaselineRef, work.visual.modelBaselineRef);
  assert.equal(returned.visual.hud.targets[0].reviews.V3Layout, undefined);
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
