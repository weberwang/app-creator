import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage5ReviewTool, listGenericWorkshopReviewResults, reopenStage5Review } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { assertBreakdownApproval } from '../../skills/app-workflow-control/scripts/runtime/v4-model-breakdown.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

test('V2 使用冻结规格展示拆解、退回单件、重审并绑定实际决定，视图损坏后阻断', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'SCENE', stack: 'unity', designRoute: 'world-3d' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  work.visual.stage = 'V2';
  const modelSpecRef = await frozenReview(repo, await putJson(repo, 'model.json',
    { modelingRoutes: [{assetId: 'building-a', route: 'blender'}] }));
  work.visual.domainEvidenceRef = await frozenReview(repo, await putJson(repo, 'domain.json', {
    workItemId: work.workItemId, objectId: work.visual.objectId, stack: work.stack, stage: 'V2', modelSpecRef }));
  await putJson(repo, workPath, work);
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  // 建模前允许先看参考图，限当前规格声明的外部网格。
  const image = await frozenReview(repo, await put(repo, 'front.png', syntheticDesignPng('参考', 16, 16)));
  const draft = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', kind: 'model-breakdown',
    reviewId: 'building-a', mode: 'all', title: '建筑主体拆解', items: [
      { id: 'parts', title: '部件拆解图', image, artifacts: [modelSpecRef], children: [
        { id: 'body', title: '房体', description: '底面中心为原点。' },
        { id: 'door', title: '门板', description: '保留门洞。' },
      ] }, { id: 'views', title: '正面与侧面', image }] };
  const args = { workItemPath: workPath, manifestPath: 'reviews/new-parts.json' };
  /** 每轮保留同一资产标识，按变化后的字节开启新审阅。 */
  const show = async (manifest) => {
    await putJson(repo, args.manifestPath, manifest);
    return callStage5ReviewTool(repo, 'show_stage5_review', args);
  };
  const [first, view] = draft.items;
  for (const [patch, expected] of [
    [{ mode: 'select-one' }, /整卡/],
    [{ reviewId: 'unknown' }, /assetId/],
    [{ items: [first] }, /参考视图/],
    [{ items: [{ ...first, image: undefined }, view] }, /拆解图/],
    [{ items: [{ ...first, children: undefined }, view] }, /部件/],
    [{ items: [{ ...first, artifacts: [] }, view] }, /V2 模型规格/],
    [{ items: [{ ...first, children: [first.children[0], first.children[0]] }, view] }, /重复/],
  ]) await assert.rejects(show({ ...draft, ...patch }), expected);
  const opened = await show(draft);
  assert.equal(opened.decision, 'PENDING');
  assert.deepEqual(opened.items[0].children.map(({ id }) => id), ['body', 'door']);
  assert.ok(opened.items.every(({ hasImage }) => hasImage));
  assert.equal((await reopenStage5Review(repo, args)).decision, 'PENDING');
  const rejected = await callStage5ReviewTool(repo, 'submit_stage5_review', {
    token: opened.token, decision: 'REJECTED', feedback: '门板需要右侧铰链',
  });
  assert.equal(callStage5ReviewTool(repo, 'read_stage5_review', args).feedback, '门板需要右侧铰链');
  first.children[1].description = '单独制作，门板右侧铰链接房体。';
  const revised = await show(draft);
  assert.equal(revised.decision, 'PENDING');
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: opened.token, decision: 'APPROVED' }), /变化/);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: revised.token, decision: 'APPROVED' });
  const result = callStage5ReviewTool(repo, 'read_stage5_review', args);
  assert.equal(result.decision, 'APPROVED');
  /** 用户选择主动审阅时，已退回的模型意见不能覆盖新版本。 */
  const check = breakdownDecisionRef => assertBreakdownApproval(repo, work,
    { assetId: draft.reviewId, breakdownDecisionRef }, modelSpecRef, work.evidenceRoot);
  assert.throws(() => check(rejected.decisionRef), /主体拆解|变化/);
  check(result.decisionRef);
  assert.ok(listGenericWorkshopReviewResults(repo, workPath, work).some(row => row.kind === draft.kind && row.decision === 'APPROVED'));
  await writeFile(join(repo, view.image.path), '损坏的参考视图');
  assert.throws(() => callStage5ReviewTool(repo, 'read_stage5_review', args), /审阅图片必须是 PNG/);
  assert.throws(() => check(result.decisionRef), /审阅图片必须是 PNG/);
});
