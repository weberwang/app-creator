import assert from 'node:assert/strict';
import { readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { currentSlot, bindingFor } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { listGenericWorkshopReviewResults, reopenStage5Review, resetGenericWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { frozenReview, put, putJson } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';

/** 真实提交原稿，在另一路径生成字节一致的副本。 */
async function approvedCopy(t) {
  const fixture = await setup(t);
  const { call, save, workPath } = fixture;
  const card = await call('show_stage5_review');
  const approved = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  await waitForReviewCleanup();
  const copy = { workItemPath: workPath, manifestPath: await save({}, 'approval/copy.json') };
  return { ...fixture, card, approved, copy };
}

test('同批副本展示和查询均沿用原决定、清单与代次，底层槽仍只认原路径', async (t) => {
  const { repo, work, workPath, manifest, manifestPath, card, approved, call, copy } = await approvedCopy(t);
  const original = await frozenReview(repo, manifestPath);
  const directory = join(repo, work.evidenceRoot, 'stage5-card-reviews');
  const before = await readdir(directory);
  const [row] = listGenericWorkshopReviewResults(repo, workPath, work);
  const shown = await call('show_stage5_review', copy);
  for (const result of [shown, call('read_stage5_review', copy), call('read_stage5_review', { ...copy, overviewOnly: true })]) {
    assert.equal(result.decision, 'APPROVED');
    assert.deepEqual(result.manifestRef, original);
    assert.deepEqual(result.decisionRef, approved.decisionRef);
    assert.equal(result.userMessageRef, approved.userMessageRef);
    assert.equal(result.reviewVersion, card.reviewVersion);
  }
  assert.deepEqual(await readdir(directory), before);
  assert.deepEqual(listGenericWorkshopReviewResults(repo, workPath, work), [row]);
  assert.equal(currentSlot(bindingFor(repo, workPath, work, await frozenReview(repo, copy.manifestPath), manifest)), null);
  await assert.rejects(reopenStage5Review(repo, { ...copy, generation: card.reviewVersion }, manifest.kind), /审阅已变化/);
  // 副本被移除后，原令牌和本次返回的令牌仍应绑定原件，工程放行继续检查原槽。
  await unlink(join(repo, copy.manifestPath));
  for (const token of [shown.token, card.token]) {
    assert.deepEqual((await call('submit_stage5_review', { token, decision: 'APPROVED' })).decisionRef, approved.decisionRef);
  }
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
});

test('原件丢失或原决定被替换时，副本必须重新送审', async (t) => {
  const { repo, manifestPath, call, copy, approved, save } = await approvedCopy(t);
  await unlink(join(repo, manifestPath));
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  await save();
  await put(repo, approved.decisionRef.path, '{}');
  assert.equal((await call('show_stage5_review', copy)).decision, 'PENDING');
});

test('附件内容、角色、工作项输入和清单字节变化不能沿用确认', async (t) => {
  const { repo, workPath, work, manifest, reportPath, call, copy, save } = await approvedCopy(t);
  const report = await readFile(join(repo, reportPath));
  await put(repo, reportPath, '材料已变化');
  await assert.rejects(call('show_stage5_review', copy), /产物内容已变化/);
  assert.equal(call('read_stage5_review', { ...copy, overviewOnly: true }).decision, 'PENDING');
  await put(repo, reportPath, report);
  await putJson(repo, workPath, { ...work, objective: '改变本轮目标' });
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  await putJson(repo, workPath, work);
  assert.equal(call('read_stage5_review', copy).decision, 'APPROVED');
  await put(repo, copy.manifestPath, JSON.stringify(manifest));
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  manifest.items[0].artifacts.find(ref => ref.path === reportPath).role = 'reference';
  await save({}, copy.manifestPath);
  assert.equal((await call('show_stage5_review', copy)).decision, 'PENDING');
});

test('重置、待审与退回决定均不能借副本恢复早先的批准', async (t) => {
  const { repo, work, workPath, call, copy, approved } = await approvedCopy(t);
  const [row] = listGenericWorkshopReviewResults(repo, workPath, work);
  await withWorkLock(repo, workPath, () => resetGenericWorkshopReview(repo, workPath, work, row));
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  const pending = await call('show_stage5_review', copy);
  assert.equal(pending.decision, 'PENDING');
  assert.notEqual(pending.reviewVersion, approved.reviewVersion);
  await call('submit_stage5_review', { token: pending.token, decision: 'REJECTED', feedback: '更新方案' });
  const next = await call('show_stage5_review');
  assert.equal(next.decision, 'PENDING');
  assert.notEqual(next.reviewVersion, pending.reviewVersion);
});
