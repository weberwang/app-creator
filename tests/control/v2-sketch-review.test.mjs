import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { checkVisualDraft, advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callV2SketchReviewTool, SHOW_V2_SKETCH_REVIEW, v2SketchReviewTools } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-review-tools.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

test('V2 卡片登记真实决定，草图变更和退回均阻断出稿', { timeout: 90000 }, async (t) => {
  const { repo, workPath: workItemPath } = await createFixture({ type: 'PAGE', id: 'sketch-review', designImageMethod: 'host-tool' });
  const tokens = await mkdtemp(join(tmpdir(), 'v2-sketch-tokens-'));
  const previous = process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
  const previousReset = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.V2_SKETCH_REVIEW_TOKENS_DIR = tokens;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(tokens, 'resets');
  t.after(async () => {
    if (previous === undefined) delete process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
    else process.env.V2_SKETCH_REVIEW_TOKENS_DIR = previous;
    if (previousReset === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previousReset;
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
    referenceNotes: [{ label: '表单任务', summary: '输入与提交反馈在同一区域', source: 'docs/reference.md' }],
    sketches: [{ id: 'ready', name: '报名页', state: '可提交', viewport: { width: 390, height: 844 },
      regions: [{ label: '报名表单', x: 5, y: 10, width: 90, height: 65 }] },
    { id: 'loading', name: '提交中', state: '提交中', regions: [{ label: '进度', x: 20, y: 20, width: 60, height: 20 }] }],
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
  assert.deepEqual(first.referenceResearch.entries.map(({ summaryHtml, ...entry }) => entry), plan.referenceNotes);
  assert.match(first.referenceResearch.entries[0].summaryHtml, /<p>输入与提交反馈在同一区域<\/p>/);
  assert.equal(first.researchContext.projectPath, repo);
  assert.equal(first.researchContext.workItemPath, workItemPath);
  assert.equal(first.researchContext.planRef.path, planPath);
  assert.match(first.researchContext.planRef.sha256, /^[a-f0-9]{64}$/);
  assert.equal(first.researchContext.reviewVersion, first.reviewVersion);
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
  assert.equal(approved.continuation.workItemPath, workItemPath);
  assert.deepEqual(approved.continuation.decisionRef, current.visual.displayPlanReviewRef);
  assert.deepEqual(approved.researchContext, revised.researchContext);
  const receipt = JSON.parse(await readFile(join(repo, current.visual.displayPlanReviewRef.path), 'utf8'));
  assert.match(receipt.userMessageRef, /^codex-panel:/);

  const scope = { projectPath: repo, workItemPath, stageId: 'scene-production', visualStage: 'V2' };
  const { reviews, imageGeneration } = await callAppWorkshopTool('read_app_workshop_stage', scope);
  assert.deepEqual(imageGeneration.targets.map(({ id }) => id), ['sketch:ready', 'sketch:loading']);
  const generation = await callAppWorkshopTool('request_workshop_image', { ...scope,
    targetId: 'sketch:loading', revision: imageGeneration.revision });
  const job = await callAppWorkshopTool('read_workshop_image_request', { ...scope, requestId: generation.requestId });
  assert.equal(job.target.sketchId, 'loading');
  assert.match(job.promptInstructions, /阶段 4.*仅作全局美术参考.*V1 全部适用要素.*独立设计/);
  assert.doesNotMatch(job.promptInstructions, /致命错误/);
  assert.match(job.promptInstructions, /优先用图形.*数值、位置和次数.*画面无文字/);
  const sketchReview = reviews.find(({ title }) => title === '多状态草图审阅');
  assert.equal(sketchReview.decision, 'APPROVED');
  const reset = await callAppWorkshopTool('preview_app_workshop_review_reset', {
    projectPath: repo, workItemPath, reviewId: sketchReview.id, reason: '重新审阅多状态草图',
  });
  await callAppWorkshopTool('apply_app_workshop_review_reset', { projectPath: repo, token: reset.token });
  const resetWork = await readWork(repo, workItemPath);
  assert.equal(resetWork.visual.stage, 'V2');
  assert.deepEqual(resetWork.visual.displayPlanDraftRef, current.visual.displayPlanDraftRef);
  assert.equal(resetWork.visual.displayPlanReviewRef, undefined);
  assert.equal(JSON.parse(await readFile(join(repo, current.visual.displayPlanReviewRef.path), 'utf8')).decision, 'APPROVED');
  assert.throws(gate, /人工确认/);
  await assert.rejects(async () => callAppWorkshopTool('read_workshop_image_request', { ...scope, requestId: generation.requestId }), /人工确认/u);
  await assert.rejects(submit(revised.token, 'APPROVED'), /变化/);
  const reopened = await show();
  assert.equal(reopened.decision, 'PENDING');
  assert.equal((await submit(reopened.token, 'APPROVED')).decision, 'APPROVED');

  await putJson(repo, planPath, { ...plan, designSummary: '再次修改' });
  assert.throws(gate, /草图已变化/);
  await assert.rejects(submit(reopened.token, 'APPROVED'), /更新|变化/);
});

test('游戏 V2 仅将全局稿作为美术参考，拒收改名副本并允许独立模块稿继续修订', { timeout: 90000 }, async (t) => {
  const fixture = await createFixture({ type: 'SCENE', stack: 'cocos', id: 'module-draft', designImageMethod: 'host-tool' });
  const { repo, workPath: workItemPath } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  await prepareFormalVisualFixture(fixture);
  await advanceVisual({ repo, workItem: workItemPath, to: 'V2' });
  const work = await readWork(repo, workItemPath);
  const baseline = await readWork(repo, work.globalVisualBaselineRef.path);
  const chosen = baseline.candidates.find(({ candidateId }) => candidateId === baseline.selectedCandidateId);
  // 模拟单草图工作项误把全局稿登记为上一版，仍应允许独立出稿。
  work.visual.referenceTarget = await frozenReview(repo, chosen.path);
  const planPath = await putJson(repo, 'fixtures/game-sketch.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef, globalVisualBaselineRef: work.globalVisualBaselineRef,
    designSummary: '按格位排列可变数量的关卡入口', entities: [], noDisplayEntitiesReason: '已有配置提供关卡数量',
    sketches: [{ id: 'ready', name: '关卡选择', state: '准备', regions: [{ label: '关卡列表', x: 5, y: 5, width: 90, height: 90 }] }],
  });
  work.visual.displayPlanDraftRef = await frozenReview(repo, planPath);
  work.visual.displayPlanDraftRevision = work.revision + 1;
  await putJson(repo, workItemPath, work);
  const scope = { projectPath: repo, workItemPath, stageId: 'scene-production', visualStage: 'V2' };
  /** 通过工坊同一请求检查回填失败后的重试与下一轮旧稿。 */
  const call = (name, args) => callAppWorkshopTool(name, { ...scope, ...args });
  const targetId = 'sketch:ready';
  const { requestId, imageGeneration } = await call('request_workshop_image', { targetId, revision: 0 });
  assert.equal(imageGeneration.targets[0].output, undefined);
  const request = await call('read_workshop_image_request', { requestId });
  assert.equal(request.previousPath, undefined);
  assert.equal(request.target.previous, undefined);
  assert.ok(request.target.sources.some(({ path }) => path === work.globalVisualBaselineRef.path));
  assert.match(request.promptInstructions, /固定布局.*程序化生成.*数量、位置和边界.*当前状态/);
  assert.match(request.promptInstructions, /实际可达.*失败结算.*致命错误.*不列入多状态方案或出稿/);
  const path = await put(repo, `draft-${requestId}.png`, await readFile(join(repo, chosen.path)));
  await assert.rejects(call('record_workshop_image', { requestId, path, status: 'completed' }), /全局美术参考/);
  await put(repo, path, syntheticDesignPng('独立关卡选择稿'));
  const saved = await call('record_workshop_image', { requestId, path, status: 'completed' });
  assert.equal(saved.imageGeneration.targets[0].output.path, path);
  const retry = await call('request_workshop_image', { targetId, revision: saved.imageGeneration.revision });
  assert.equal((await call('read_workshop_image_request', { requestId: retry.requestId })).previousPath, path);
  await put(repo, path, await readFile(join(repo, chosen.path)));
  assert.equal((await call('read_workshop_image_request', { requestId: retry.requestId })).previousPath, undefined);
});

test('单一显示状态无需人工审阅，相同状态的多张草图仍计为一个状态', { timeout: 90000 }, async (t) => {
  const { repo, workPath: workItemPath } = await createFixture({ type: 'PAGE', id: 'single-display-state' });
  const tokens = await mkdtemp(join(tmpdir(), 'v2-single-state-tokens-'));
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
  const planPath = 'fixtures/single-state-sketch.json';
  const sketch = { id: 'ready', name: '初始状态', state: '可提交', regions: [{ label: '表单', x: 5, y: 5, width: 90, height: 90 }] };
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef, globalVisualBaselineRef: work.globalVisualBaselineRef,
    designSummary: '展示表单', sketches: [sketch, { ...sketch, id: 'ready-detail', name: '同状态细节' }],
    entities: [], noDisplayEntitiesReason: '复用现有数据' };
  await putJson(repo, planPath, plan);
  const shown = await callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  assert.equal(shown.decision, 'NOT_REQUIRED');
  assert.deepEqual(shown.referenceResearch.entries, []);
  assert.equal(shown.researchContext.planRef.path, planPath);
  assert.equal(checkVisualDraft({ repo, workItem: workItemPath }).status, 'PASS');
  await assert.rejects(callV2SketchReviewTool(repo, 'submit_v2_sketch_review', { token: shown.token, decision: 'APPROVED' }), /无需审阅/);
  const rejected = await callV2SketchReviewTool(repo, 'submit_v2_sketch_review', {
    token: shown.token, decision: 'REJECTED', feedback: '调整单状态方案',
  });
  assert.equal(rejected.decision, 'REJECTED');
  assert.ok(rejected.decisionRef.path);
  assert.throws(() => checkVisualDraft({ repo, workItem: workItemPath }), /确认|修改|审阅/);
  await putJson(repo, planPath, { ...plan, sketches: [...plan.sketches, { ...sketch, id: 'failure', state: '失败' }] });
  assert.throws(() => checkVisualDraft({ repo, workItem: workItemPath }), /草图已变化/);
  const updated = await callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  assert.equal(updated.decision, 'PENDING');
  assert.throws(() => checkVisualDraft({ repo, workItem: workItemPath }), /人工确认/);
  await putJson(repo, planPath, { ...plan, referenceNotes: [{ label: '<img>', summary: '' }] });
  await assert.rejects(callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath }), /参考说明/);
});
