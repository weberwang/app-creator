import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage5ReviewTool, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { continuationInstruction } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { applyWorkshopReviewReset, listWorkshopReviewResults, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { continuationCards } from './workshop-continuation-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';

/** 审阅令牌全部写入当前测试项目，避免与已运行插件共享状态。 */
async function fixture(t, type, stack) {
  const result = await createFixture({ type, stack });
  for (const name of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR', 'STAGE5_REVIEW_TOKENS_DIR',
    'WORKSHOP_CONTINUATION_STATE_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR']) {
    const previous = process.env[name];
    process.env[name] = join(result.repo, name);
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  t.after(() => rm(result.repo, { recursive: true, force: true }));
  return result;
}

/** 在同一工作项下实际登记不同批次和版本，交接入口不接受手工拼出的审阅决定。 */
async function reviewBatches(t) {
  const { repo, workPath } = await fixture(t, 'PAGE');
  const { show, decide } = await continuationCards(repo, workPath);
  /** 从真实决定取回服务端颁发的请求身份。 */
  async function submit(card, decision = 'APPROVED') {
    const result = await decide(card, decision);
    const wrapped = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: result });
    const { projectPath, workItemPath, requestId } = wrapped.structuredContent.workshopContinuation;
    return { projectPath, workItemPath, requestId, claimId: randomUUID() };
  }
  /** 按批次精确重置，保留同类的其他待办。 */
  async function reset(reviewId) {
    const rows = listWorkshopReviewResults(repo, workPath, await readWork(repo, workPath), 'scene-production', 'V1');
    const row = rows.find((item) => item.batchId === reviewId);
    const preview = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: row.id, reason: '重新核对' });
    await applyWorkshopReviewReset(repo, preview.token);
  }
  /** 模拟展示后服务端签发打开回执。 */
  async function receive(previous, card) {
    const output = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous,
      { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: card });
    return output.structuredContent.continuationReceipt;
  }
  /** 构造下一审阅节点，实际提交源图、预览与模块清单。 */
  async function moduleCard(reviewId) {
    const { item } = await createModuleDiagramFixture(repo, 'proposal/' + reviewId);
    const work = await readWork(repo, workPath);
    work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'proposal/plan.json', moduleCardPlanFixture('submit', '模块方案')));
    item.artifacts.push(work.visual.modulePlanRef);
    await putJson(repo, workPath, work);
    const manifestPath = await putJson(repo, 'proposal/' + reviewId + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'module-plan', reviewId,
      title: '模块方案', mode: 'all', items: [item],
    });
    return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
  }
  return { repo, show, submit, reset, receive, moduleCard };
}

test('单独伪造批准文件不能代替真实审阅槽', async (t) => {
  const { repo, workPath } = await fixture(t, 'PAGE');
  const path = await putJson(repo, 'proposal/fake.json', { decision: 'APPROVED' });
  await assert.rejects(attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: {
    projectPath: repo, workItemPath: workPath, decision: 'APPROVED', kind: 'display-requirements', decisionRef: await frozenReview(repo, path),
  } }), /交接依据/);
});

test('旧批准被重置、换版或附件失效后不能领取，其他活动批次仍可推进', async (t) => {
  const { repo, show, submit, reset } = await reviewBatches(t);
  const a = await submit(await show('a'));
  const b = await submit(await show('b'));
  const c = await submit(await show('c'));
  const independent = await submit(await show('d'));
  await reset('a');
  await show('b', '新版本', 'new-b');
  await rm(join(repo, 'review/c.md'));
  await put(repo, 'review/d.md', '同路径修改');
  for (const expired of [a, b, c]) {
    await assert.rejects(callWorkshopContinuation('claim_workshop_continuation', expired), /交接依据/);
    await assert.rejects(callWorkshopContinuation('begin_workshop_continuation_delivery', expired), /交接依据/);
    assert.equal(callWorkshopContinuation('read_workshop_continuation', expired).status, 'registered');
  }
  const claim = await callWorkshopContinuation('claim_workshop_continuation', independent);
  assert.equal(claim.claimed, true);
  assert.match(claim.instruction, /V1 使用 Codex 持续模式.*人工确认后才能进入 V2.*核对 source/);
  assert.match(claim.instruction, /工坊字体规范/);
});

/** 专项重开和 V4 退修不能借字体检查自动推进或跨阶段执行。 */
test('工坊退修沿用字体规范，确认归档和其他阶段重置不触发', () => {
  const work = { stageId: 'scene-production', stack: 'unity', workItemType: 'SCENE', visual: { stage: 'V4' } };
  const review = { node: 'scene-production/V4/runtime-acceptance', source: {}, intent: 'revise' };
  assert.match(continuationInstruction(review, work, {}), /工坊字体规范/);
  assert.doesNotMatch(continuationInstruction({ ...review, intent: 'advance' }, work, {}), /工坊字体规范/);
  for (const action of ['module-repair', 'stage-reset', 'review-reset']) {
    const entry = { intent: 'task', payload: { action } };
    const instruction = continuationInstruction(entry, work);
    assert.match(instruction, /重新送审.*工坊字体规范/);
    assert.doesNotMatch(instruction, /持续模式/);
    assert.doesNotMatch(continuationInstruction(entry, { ...work, stageId: 'foundation-engineering' }), /工坊字体规范/);
  }
});

test('领取后重置原批准，原凭据不能续领，也不能用其他卡签发回执', async (t) => {
  const { show, submit, reset, receive, moduleCard } = await reviewBatches(t);
  const id = await submit(await show('a'));
  const previous = await callWorkshopContinuation('claim_workshop_continuation', id);
  await reset('a');
  await assert.rejects(callWorkshopContinuation('claim_workshop_continuation', previous), /交接依据/);
  await assert.rejects(receive(previous, await moduleCard('b')), /交接依据/);
  assert.equal(callWorkshopContinuation('read_workshop_continuation', id).status, 'running');
});

test('正常批准后可打开另一节点，回执只能复用同一批次同一版本', async (t) => {
  const { show, submit, receive, moduleCard } = await reviewBatches(t);
  const id = await submit(await show('a'));
  const previous = await callWorkshopContinuation('claim_workshop_continuation', id);
  const receipt = await receive(previous, await moduleCard('b'));
  assert.deepEqual(await receive(previous, await moduleCard('b')), receipt);
  await assert.rejects(receive(previous, await moduleCard('c')), /审阅卡/);
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', receipt)).status, 'opened');
});

test('同类返修只绑定原批次的新待审版本，响应丢失后不能借旧回执打开另一批或另一版', async (t) => {
  const { show, submit, receive } = await reviewBatches(t);
  const first = await show('a');
  const id = await submit(first, 'REJECTED');
  const previous = await callWorkshopContinuation('claim_workshop_continuation', id);
  const sibling = await show('b');
  await assert.rejects(receive(previous, sibling), /审阅卡|批次/);
  await assert.rejects(receive(previous, first), /审阅卡|版本/);
  const changed = await show('a', '修订稿');
  const receipt = await receive(previous, changed);
  assert.deepEqual(await receive(previous, await show('a', '修订稿')), receipt);
  await assert.rejects(receive(previous, sibling), /审阅卡|批次/);
  await assert.rejects(receive(previous, await show('a', '再次修订', 'new-a')), /审阅卡|版本/);
  await assert.rejects(callWorkshopContinuation('ack_workshop_continuation_opened', receipt), /审阅卡|版本/);
  assert.equal(callWorkshopContinuation('read_workshop_continuation', id).status, 'review-ready');
});

test('返修被重置后仅换代次的原稿不能充当修订稿', async (t) => {
  const { show, submit, reset, receive } = await reviewBatches(t);
  const id = await submit(await show('a'), 'REJECTED');
  const previous = await callWorkshopContinuation('claim_workshop_continuation', id);
  await reset('a');
  await assert.rejects(receive(previous, await show('a')), /审阅卡|版本|交接依据/);
});

test('项目卡立项原路径修改不阻止领取，删除来源后不能续领', async (t) => {
  const { repo, workPath } = await fixture(t, 'PROJECT');
  const conceptPath = await put(repo, 'concept.md', '初始立项构想');
  const card = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { workItemPath: workPath, conceptPath });
  const result = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: card.token, decision: 'APPROVED' });
  const output = await attachWorkshopContinuation('submit_stage1_concept_review', {}, { structuredContent: result });
  const { requestId } = output.structuredContent.workshopContinuation;
  await put(repo, conceptPath, '新的立项构想');
  const claim = { requestId, claimId: randomUUID() };
  assert.equal((await callWorkshopContinuation('claim_workshop_continuation', claim)).claimed, true);
  await rm(join(repo, conceptPath));
  await assert.rejects(callWorkshopContinuation('claim_workshop_continuation', claim), /交接依据/);
});
