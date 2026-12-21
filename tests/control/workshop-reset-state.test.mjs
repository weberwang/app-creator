import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { verifyModuleRepair } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-module-overview.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { listGenericWorkshopReviewResults, resetGenericWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { commitWorkshopReset, planWorkshopReset, resetTargets } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';

/** 同时核对概览和按需详情，防止两个入口对当前返修范围判断不同。 */
async function moduleViews(repo, workItemPath, visualStage) {
  const args = { stageId: 'scene-production', workItemPath };
  const { moduleOverview } = readAppWorkshopStage(repo, { ...args, moduleOverview: true });
  const overview = moduleOverview.find((item) => item.workItemPath === workItemPath);
  const detail = await readAppWorkshopStage(repo, { ...args, visualStage });
  assert.deepEqual(detail.repair, overview.repair);
  if (overview.repair) {
    const { repairKey } = overview.repair;
    assert.match(repairKey, /^[a-f0-9]{64}$/);
    assert.deepEqual(verifyModuleRepair(repo, workItemPath, loadWork(repo, workItemPath), repairKey), overview.repair);
  }
  return { overview, detail };
}

test('视觉工作项从所选阶段开始回退，预览不改写文件且保留上游引用', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.globalState = 'IMPLEMENTING';
  work.visual.stage = 'V4';
  const ref = (path) => ({ path, sha256: 'a'.repeat(64) });
  work.productionGroupsRef = ref('review/v2.json');
  work.moduleRunRef = ref('review/runtime.json');
  await putJson(repo, workPath, work);
  await putJson(repo, `${work.evidenceRoot}/execution-state.json`, { active: true });
  await put(repo, 'review/v2.json', '上游记录');
  const original = await readFile(join(repo, workPath), 'utf8');
  const plan = planWorkshopReset(repo, workPath, loadWork(repo, workPath), 'V3', '调整布局');
  assert.deepEqual(plan.affectedStages, ['V3', 'V4']);
  assert.equal(plan.nextWork.globalState, 'RETURN');
  assert.equal(plan.nextWork.visual.stage, 'V3');
  assert.equal(plan.nextWork.productionGroupsRef.path, 'review/v2.json');
  assert.equal(plan.nextWork.moduleRunRef, undefined);
  assert.notEqual(plan.nextWork.evidenceRoot, work.evidenceRoot);
  assert.equal(await readFile(join(repo, workPath), 'utf8'), original);
  await withWorkLock(repo, workPath, () => commitWorkshopReset(repo, workPath, plan));
  assert.equal(loadWork(repo, workPath).visual.stage, 'V3');
  assert.equal(JSON.parse(await readFile(join(repo, plan.archive.path), 'utf8')).active, true);
  assert.equal(await readFile(join(repo, 'review/v2.json'), 'utf8'), '上游记录');
  const { overview } = await moduleViews(repo, workPath, 'V3');
  assert.deepEqual(overview.repair, { repairKey: overview.repair.repairKey, workItemId: work.workItemId, title: work.objective,
    visualStage: 'V3', reason: '调整布局', returnState: 'REVIEW' });
  const previous = await readAppWorkshopStage(repo, { stageId: work.stageId, workItemPath: workPath, visualStage: 'V2' });
  assert.equal(previous.repair, undefined);
});

test('阶段 5 以本轮 RETURN 提供 V1、非视觉模块与轻量工作项的恢复入口', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const module = await initializeWork({ repo, args: { id: 'api', stack: 'nodejs', type: 'MODULE', objective: '接口' } });
  const light = await initializeWork({ repo, args: { id: 'fix', stack: 'nodejs', type: 'MODULE', mode: 'light', objective: '修复' } });
  for (const [path, visualStage] of [[workPath, 'V1'], [module.metadata.workItemPath, 'V1'], [light.metadata.workItemPath, undefined]]) {
    const work = loadWork(repo, path);
    const reason = '调整' + work.objective;
    const plan = planWorkshopReset(repo, path, work, visualStage ?? work.stageId, reason);
    await withWorkLock(repo, path, () => commitWorkshopReset(repo, path, plan));
    const { overview } = await moduleViews(repo, path, visualStage);
    const { repairKey } = overview.repair;
    assert.deepEqual(overview.repair, { repairKey, workItemId: work.workItemId, title: work.objective,
      ...(visualStage && { visualStage }), reason, returnState: 'PROPOSAL' });
    const returning = loadWork(repo, path);
    assert.throws(() => verifyModuleRepair(repo, path, returning, repairKey, 'module'), WorkflowError);
    assert.throws(() => verifyModuleRepair(repo, path, returning, '0'.repeat(64)), WorkflowError);
    assert.throws(() => verifyModuleRepair(repo, 'other.json', returning, repairKey), WorkflowError);
    await putJson(repo, path, { ...returning, returnRecord: { ...returning.returnRecord, reason: '已改为调整交互' } });
    assert.throws(() => verifyModuleRepair(repo, path, loadWork(repo, path), repairKey), WorkflowError);
    await putJson(repo, path, { ...returning, revision: returning.revision + 1 });
    assert.throws(() => verifyModuleRepair(repo, path, loadWork(repo, path), repairKey), WorkflowError);
    // 工作项恢复后仍保留原记录以便追溯，不能继续提示用户返修。
    const resumed = loadWork(repo, path);
    resumed.globalState = resumed.returnRecord.returnState;
    resumed.returnRecord.resolvedAt = new Date().toISOString();
    await putJson(repo, path, resumed);
    assert.equal((await moduleViews(repo, path, visualStage)).overview.repair, undefined);
  }
});

test('阶段 5 仅当前有效拒绝显示返修，原意见留在审阅中', async (t) => {
  const { repo, workPath, work, reportPath, call } = await setup(t);
  const card = await call('show_stage5_review');
  assert.equal((await moduleViews(repo, workPath, 'V1')).overview.repair, undefined);
  const feedback = '补充失败分支';
  const rejected = await call('submit_stage5_review', { token: card.token, decision: 'REJECTED', feedback });
  const { overview, detail } = await moduleViews(repo, workPath, 'V1');
  const { repairKey } = overview.repair;
  assert.deepEqual(overview.repair, { repairKey, workItemId: work.workItemId, title: work.objective, visualStage: 'V1' });
  /** 每次读取最新的工作项和审阅，模拟两次独立请求之间的变更。 */
  const verify = (batchId) => verifyModuleRepair(repo, workPath, loadWork(repo, workPath), repairKey, batchId);
  assert.deepEqual(verify('module'), overview.repair);
  assert.throws(() => verify('other'), WorkflowError);
  for (const view of [overview, detail]) assert.equal(view.reviews.find((row) => row.decision === 'REJECTED').feedback, feedback);
  for (const globalState of ['BLOCKED', 'COMPLETE']) {
    await putJson(repo, workPath, { ...work, globalState });
    assert.equal((await moduleViews(repo, workPath, 'V1')).overview.repair, undefined);
  }
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, stage: 'V2' } });
  assert.equal((await moduleViews(repo, workPath, 'V2')).overview.repair, undefined);
  const previous = await readAppWorkshopStage(repo, { stageId: work.stageId, workItemPath: workPath, visualStage: 'V1' });
  assert.equal(previous.repair, undefined);
  await putJson(repo, workPath, { ...work, invalidatedRefs: [{ path: rejected.decisionRef.path, state: 'V1' }] });
  assert.equal((await moduleViews(repo, workPath, 'V1')).overview.repair, undefined);
  await putJson(repo, workPath, work);
  const original = await readFile(join(repo, reportPath));
  await put(repo, reportPath, '已更换原送审附件');
  assert.equal((await moduleViews(repo, workPath, 'V1')).overview.repair, undefined);
  assert.throws(() => verify('module'), WorkflowError);
  // 恢复附件后只重置原审阅槽，文件仍在也不能把旧决定当作新的返修依据。
  await put(repo, reportPath, original);
  const [row] = listGenericWorkshopReviewResults(repo, workPath, work);
  await withWorkLock(repo, workPath, () => resetGenericWorkshopReview(repo, workPath, work, row));
  assert.equal((await moduleViews(repo, workPath, 'V1')).overview.repair, undefined);
  assert.throws(() => verify('module'), WorkflowError);
  // 同一批次、相同意见再次被拒绝时，也只接受本次决定签发的返修消息。
  const nextCard = await call('show_stage5_review');
  await call('submit_stage5_review', { token: nextCard.token, decision: 'REJECTED', feedback });
  const next = await moduleViews(repo, workPath, 'V1');
  assert.notEqual(next.overview.repair.repairKey, repairKey);
  assert.throws(() => verify('module'), WorkflowError);
});

test('目标阶段限定在当前工作项，禁止发布和未来阶段，返工时可以重新预览', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = loadWork(repo, workPath);
  assert.deepEqual(resetTargets(work).map(({ id }) => id), ['foundation-engineering']);
  assert.deepEqual(resetTargets({ ...work, workItemType: 'RELEASE' }), []);
  assert.deepEqual(resetTargets({ ...work, globalState: 'RETURN' }).map(({ id }) => id), ['foundation-engineering']);
  assert.throws(() => planWorkshopReset(repo, workPath, work, 'V5', '重新设计'), /不能重置/);
  const plan = planWorkshopReset(repo, workPath, work, 'foundation-engineering', '重做基础工程');
  await withWorkLock(repo, workPath, () => commitWorkshopReset(repo, workPath, plan));
  assert.equal(loadWork(repo, workPath).returnRecord.affectedScope, 'stage:foundation-engineering');
  assert.equal(readAppWorkshopStage(repo, { stageId: work.stageId, workItemPath: workPath }).repair, undefined);
});
