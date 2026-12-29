import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { advanceProjectReviewStage, listProjectWorkshopReviewResults, resetProjectWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { previewWorkshopReset, applyWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset.mjs';
import { createFixture, projectGrillingFixture, put } from './controller-fixture.mjs';

/** 暂停与恢复均走工作流入口，所有令牌和审阅资料仅写入当前隔离项目。 */
async function project(t) {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(async () => {
    // 保留测试中的并发暂停和恢复，只在销毁临时项目之前等待读盘任务退出。
    await waitForReviewCleanup();
    await rm(repo, { recursive: true, force: true });
  });
  for (const name of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR']) {
    const previous = process.env[name];
    process.env[name] = join(repo, name);
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const scope = { workItemPath: workPath };
  const concept = { conceptText: '目标用户与使用场景' };
  return {
    repo, workPath, scope,
    /** 用工坊入口的公开轮次比对控制器的实际工作项修订号。 */
    round: () => readAppWorkshop(repo, scope).current.reviewRound,
    /** 用工作项记录验证每次迁移后的状态可读。 */
    work: () => loadWork(repo, workPath),
    /** 等待用户确认期间仍允许提交原卡。 */
    pause: () => transitionWork({ repo, workItem: workPath, to: 'BLOCKED', args: { reason: '等待用户确认' } }),
    /** 解除阻断只恢复原状态。 */
    resume: () => transitionWork({ repo, workItem: workPath, to: 'INTAKE', args: { 'return-resolution': '用户已答复' } }),
    /** 在同一项目中切换构想和可选关键决定卡。 */
    show: (args = concept) => callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, ...args }),
    /** 按当前令牌批准，避免直接伪造决定引用。 */
    approve: ({ token }) => callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token, decision: 'APPROVED' }),
    /** 将走查答复绑定到用户实际确认的立项版本。 */
    advance: async (decision) => advanceProjectReviewStage(repo, { ...scope, decisionRef: decision.decisionRef,
      ...await projectGrillingFixture(repo, workPath, decision) }),
  };
}

test('非游戏项目在等待期间确认，反复原路恢复保留审阅轮次且不能在阻断中推进', async (t) => {
  const p = await project(t);
  const initial = p.round();
  const revision = p.work().revision;
  const card = await p.show();
  await p.pause();
  const decision = await p.approve(card);
  for (let index = 0; index < 2; index += 1) {
    if (index) await p.pause();
    assert.equal(p.work().revision, revision + 2 * index + 1);
    assert.equal(p.round(), initial);
    await assert.rejects(p.advance(decision), /尚不能推进/);
    assert.equal(p.work().globalState, 'BLOCKED');
    await p.resume();
    assert.equal(p.work().revision, revision + 2 * index + 2);
    assert.equal(p.round(), initial);
    assert.deepEqual((await p.show()).decisionRef, decision.decisionRef);
  }
  assert.equal((await p.advance(decision)).stageId, 'requirements-scope');
  assert.notEqual(p.round(), initial);
});

test('暂停期间改稿沿用原确认，同一状态的阶段重置也不能复活批准', async (t) => {
  const p = await project(t);
  const conceptPath = await put(p.repo, 'concept.md', '初稿');
  const approval = await p.approve(await p.show({ conceptPath }));
  await p.pause();
  await put(p.repo, conceptPath, '修订稿');
  await p.resume();
  const revised = await p.show({ conceptPath });
  assert.equal(revised.decision, 'APPROVED');
  assert.equal(revised.conceptText, '修订稿');
  assert.deepEqual(revised.decisionRef, approval.decisionRef);
  const latest = approval;
  const previousRound = p.round();
  await p.pause();
  const preview = await previewWorkshopReset(p.repo, { ...p.scope, targetStage: p.work().stageId, reason: '重新审阅同一阶段' });
  await applyWorkshopReset(p.repo, preview.token);
  assert.notEqual(p.round(), previousRound);
  await assert.rejects(p.advance(latest), /当前轮次/);
  assert.equal((await p.show({ conceptPath })).decision, 'PENDING');
});

test('解除等待不能跳过本轮重置的关键决定，原待审卡仍能提交', async (t) => {
  const p = await project(t);
  const approval = await p.approve(await p.show());
  const critical = { kind: 'critical-decisions', conceptText: '首版范围' };
  await p.approve(await p.show(critical));
  const work = p.work();
  const row = listProjectWorkshopReviewResults(p.repo, p.workPath, work).find(({ kind }) => kind === critical.kind);
  await withWorkLock(p.repo, p.workPath, () => resetProjectWorkshopReview(p.repo, p.workPath, work, row));
  const renewed = await p.show(critical);
  await p.pause();
  await p.resume();
  await assert.rejects(p.advance(approval), /关键决定已重置/);
  await p.approve(renewed);
  assert.equal((await p.advance(approval)).stageId, 'requirements-scope');
});
