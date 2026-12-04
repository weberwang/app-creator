import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkVisualDraft, advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callV2SketchReviewTool, SHOW_V2_SKETCH_REVIEW, v2SketchReviewTools } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-review-tools.mjs';
import { createFixture, prepareFormalVisualFixture, putJson, readWork } from './controller-fixture.mjs';

test('V2 卡片登记真实决定，草图变更和退回均阻断出稿', { timeout: 90000 }, async (t) => {
  const { repo, workPath: workItemPath } = await createFixture({ type: 'PAGE', id: 'sketch-review' });
  const tokens = await mkdtemp(join(tmpdir(), 'v2-sketch-tokens-'));
  const previous = process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
  process.env.V2_SKETCH_REVIEW_TOKENS_DIR = tokens;
  t.after(async () => {
    if (previous === undefined) delete process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
    else process.env.V2_SKETCH_REVIEW_TOKENS_DIR = previous;
    await Promise.all([rm(repo, { recursive: true, force: true }), rm(tokens, { recursive: true, force: true })]);
  });
  await prepareFormalVisualFixture({ repo, workPath: workItemPath });
  await advanceVisual({ repo, workItem: workItemPath, to: 'V2' });
  const work = await readWork(repo, workItemPath);
  const planPath = 'fixtures/display-sketch.json';
  const plan = {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef, globalVisualBaselineRef: work.globalVisualBaselineRef,
    designSummary: '显示报名表单和提交入口',
    sketches: [{ id: 'ready', name: '报名页', state: '可提交', viewport: { width: 390, height: 844 },
      regions: [{ label: '报名表单', x: 5, y: 10, width: 90, height: 65 }] }],
    entities: [{ id: 'form', name: '报名表单', fields: [{ id: 'name', name: '姓名', type: '文本', meaning: '显示填写的姓名' }] }],
  };
  await putJson(repo, planPath, plan);
  const show = () => callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  const submit = (token, decision, feedback) => callV2SketchReviewTool(repo, 'submit_v2_sketch_review',
    { token, decision, ...(feedback ? { feedback } : {}) });
  const gate = () => checkVisualDraft({ repo, workItem: workItemPath });
  assert.deepEqual(v2SketchReviewTools.find(({ name }) => name === 'submit_v2_sketch_review')._meta.ui.visibility, ['app']);
  const first = await show();
  assert.deepEqual(first.sketches, plan.sketches);
  assert.equal(first.decision, 'PENDING');
  assert.throws(gate, /人工确认/);
  await assert.rejects(submit(first.token, 'REJECTED'), /修改意见/);
  const rejected = await submit(first.token, 'REJECTED', '调整表单布局');
  assert.equal(rejected.feedback, '调整表单布局');
  assert.throws(gate, /未获用户确认/);
  await assert.rejects(submit(first.token, 'APPROVED'), /已有审阅决定/);

  // 方案更新后必须产生新轮次，旧卡片不能确认新稿。
  await putJson(repo, planPath, { ...plan, designSummary: '修改后的方案' });
  const revised = await show();
  assert.equal(revised.decision, 'PENDING');
  await assert.rejects(submit(first.token, 'APPROVED'), /变化/);
  assert.throws(gate, /人工确认/);
  const approved = await submit(revised.token, 'APPROVED');
  assert.equal(approved.decision, 'APPROVED');
  assert.equal(gate().status, 'PASS');
  const current = await readWork(repo, workItemPath);
  const receipt = JSON.parse(await readFile(join(repo, current.visual.displayPlanReviewRef.path), 'utf8'));
  assert.match(receipt.userMessageRef, /^codex-panel:/);
  await putJson(repo, planPath, { ...plan, designSummary: '再次修改' });
  assert.throws(gate, /内容已变化/);
  await assert.rejects(submit(revised.token, 'APPROVED'), /更新|变化/);
});
