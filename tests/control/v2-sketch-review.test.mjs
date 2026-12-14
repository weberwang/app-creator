import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { checkVisualDraft, advanceVisual, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callV2SketchReviewTool, reopenV2SketchReview, SHOW_V2_SKETCH_REVIEW, v2SketchReviewTools } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-review-tools.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 在正式冻结前补入第二个业务状态，以区分草图标识、显示标签和来源状态。 */
async function prepareFormReview(repo, workPath) {
  const { plan, planPath } = await prepareFormalVisualFixture({ repo, workPath });
  const ready = plan.entries.find(({ kind }) => kind === 'state');
  plan.entries.push({ ...ready, id: 'submitting', description: '已提交并等待响应' });
  await putJson(repo, planPath, withModuleRules(plan));
  const work = await readWork(repo, workPath);
  work.visual.modulePlanRef = await frozenReview(repo, planPath);
  await putJson(repo, workPath, work);
  await advanceVisual({ repo, workItem: workPath, to: 'V2' });
  return readWork(repo, workPath);
}

test('V2 拒绝未冻结的来源、错误的状态绑定和隐藏图稿，不改写工作项或签发令牌', { timeout: 90000 }, async (t) => {
  const { repo, workPath: workItemPath } = await createFixture({ type: 'PAGE', id: 'sketch-source' });
  const tokens = await mkdtemp(join(tmpdir(), 'v2-source-tokens-'));
  const previous = process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
  process.env.V2_SKETCH_REVIEW_TOKENS_DIR = tokens;
  t.after(async () => {
    if (previous === undefined) delete process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
    else process.env.V2_SKETCH_REVIEW_TOKENS_DIR = previous;
    await Promise.all([rm(repo, { recursive: true, force: true }), rm(tokens, { recursive: true, force: true })]);
  });
  const work = await prepareFormReview(repo, workItemPath);
  const { modulePlanRef } = work.visual;
  const region = { label: '表单', x: 5, y: 5, width: 90, height: 90 };
  const sketch = { id: 'form', name: '报名页', stateId: 'ready', state: '可提交', regions: [region] };
  const planPath = 'fixtures/form-sketch.json';
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, modulePlanRef,
    designSummary: '操作区置于表单下方', sketches: [sketch], entities: [], noDisplayEntitiesReason: '复用已有配置' };
  /** 每次只改变一个输入，检查无效送审不能创建新轮次。 */
  async function reject(fields, pattern, expected = work) {
    await putJson(repo, planPath, { ...plan, ...fields });
    await assert.rejects(callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath }), pattern);
    assert.deepEqual(await readWork(repo, workItemPath), expected);
    assert.deepEqual(await readdir(tokens), []);
  }

  const unfrozen = structuredClone(work);
  delete unfrozen.visual.functionBaselineRef;
  await putJson(repo, workItemPath, unfrozen);
  await reject({}, /V1 模块方案冻结记录/, unfrozen);
  // 工作项与草图同时改绑也不能绕过 V1 的归属、条目和冻结记录检查。
  const modulePlan = await readWork(repo, modulePlanRef.path);
  for (const [fields, pattern] of [
    [{ workItemId: 'other' }, /V1 模块方案未绑定/],
    [{ objectId: 'other' }, /V1 模块方案未绑定/],
    [{ entries: [] }, /V1 模块方案必须登记/],
    [{ purpose: '替换原版' }, /模块方案已变化/],
  ]) {
    const rebound = structuredClone(work);
    const path = await putJson(repo, 'fixtures/other-module.json', { ...modulePlan, ...fields });
    rebound.visual.modulePlanRef = await frozenReview(repo, path);
    await putJson(repo, workItemPath, rebound);
    await reject({ modulePlanRef: rebound.visual.modulePlanRef }, pattern, rebound);
  }
  await putJson(repo, workItemPath, work);
  await reject({ modulePlanRef: work.globalVisualBaselineRef }, /V1 模块方案/);
  // open 与 enter 属于同一份 V1 方案，但分别是功能与步骤，不能借作状态。
  for (const stateId of [undefined, 'unknown', 'ready ', 'open', 'enter']) {
    await reject({ sketches: [{ ...sketch, stateId }] }, /stateId/);
  }
  await reject({ sketches: [sketch, { ...sketch, id: 'waiting', stateId: 'submitting' }] }, /stateId/);
  await reject({}, /遗漏 V1 状态：submitting/);
  const waiting = { stateId: 'submitting', state: '提交中', difference: '提交按钮禁用并显示进度' };
  for (const [variants, pattern] of [
    [[], /variants/], [[{ ...waiting, stateId: 'open' }], /stateId/],
    [[{ ...waiting, state: ' 可提交 ' }], /同一显示标签/],
    [[{ ...waiting, stateId: 'ready' }], /重复登记状态/], [[waiting, waiting], /重复登记状态/],
    [[{ ...waiting, difference: ' ' }], /difference/], [[{ ...waiting, difference: 'art.png' }], /移除图片/],
    [[{ ...waiting, regions: [region] }], /不允许字段/],
  ]) await reject({ sketches: [{ ...sketch, variants }] }, pattern);

  const baseline = await readWork(repo, work.globalVisualBaselineRef.path);
  const image = baseline.candidates.find(({ candidateId }) => candidateId === baseline.selectedCandidateId).path;
  await reject({ globalVisualBaselineRef: work.globalVisualBaselineRef }, /V1 模块方案/);
  await reject({ designRef: await frozenReview(repo, image) }, /V1 模块方案/);
  await reject({ sketches: [{ ...sketch, image }] }, /V1 模块方案/);
  await reject({ sketches: [{ ...sketch, regions: [{ ...region, background: image }] }] }, /V1 模块方案/);
  for (const source of [image, 'layout.PNG?rev=1', 'form.fig', 'form.pen', 'https://www.figma.com/design/abc/form', work.globalVisualBaselineRef.path]) {
    await reject({ referenceNotes: [{ label: '表单规则', summary: '核对提交顺序', source }] }, /V1 模块方案/);
  }

  // 以不同业务状态的合法草图证明上述反例并非因夹具缺失而失败。
  await putJson(repo, planPath, { ...plan, sketches: [sketch, { ...sketch, id: 'waiting', stateId: 'submitting', state: '提交中' }] });
  const card = await callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  assert.equal(card.decision, 'PENDING');
  const current = await readWork(repo, workItemPath);
  await putJson(repo, modulePlanRef.path, { ...modulePlan, purpose: '修改冻结后的方案' });
  assert.throws(() => reopenV2SketchReview(repo, workItemPath), /V1 模块方案.*变化/);
  await assert.rejects(callV2SketchReviewTool(repo, 'submit_v2_sketch_review', {
    token: card.token, decision: 'REJECTED', feedback: '调整表单布局',
  }), /V1 模块方案.*变化/);
  assert.deepEqual(await readWork(repo, workItemPath), current);
});

test('待机与局部加载共用一稿，多状态仍须确认，历史保留差异且仅派发一个生图任务', { timeout: 90000 }, async (t) => {
  const { repo, workPath: workItemPath } = await createFixture({
    stack: 'cocos', type: 'SCENE', id: 'shared-states', designImageMethod: 'host-tool',
  });
  const previous = process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
  process.env.V2_SKETCH_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.V2_SKETCH_REVIEW_TOKENS_DIR;
    else process.env.V2_SKETCH_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await prepareFormReview(repo, workItemPath);
  const planPath = 'fixtures/shared-sketch.json';
  const variants = [{ stateId: 'submitting', state: '加载中', difference: '点击开始后原按钮禁用，显示进度，完成时进场' }];
  const sketch = { id: 'entry', name: '入口', stateId: 'ready', state: '待机', variants,
    regions: [{ label: '开始按钮', x: 20, y: 60, width: 60, height: 10 }] };
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef, designSummary: '复用开始按钮区域', sketches: [sketch],
    entities: [], noDisplayEntitiesReason: '沿用关卡配置' };
  const show = () => callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  const gate = () => checkVisualDraft({ repo, workItem: workItemPath });
  const scope = { projectPath: repo, workItemPath, stageId: 'scene-production', visualStage: 'V2' };
  // 工程故障不能借差异项混入正常状态。
  await putJson(repo, planPath, { ...plan, sketches: [{ ...sketch, variants: [{ ...variants[0], difference: '资源缺失' }] }] });
  await assert.rejects(show(), /工程故障/);
  await putJson(repo, planPath, plan);
  const card = await show();
  assert.equal(card.decision, 'PENDING');
  assert.deepEqual(card.sketches, [sketch]);
  assert.throws(gate, /人工确认/);
  const pending = await callAppWorkshopTool('read_app_workshop_stage', scope);
  assert.equal(pending.reviews.find(({ kind }) => kind === 'display-plan')?.decision, 'PENDING');
  const summary = pending.summaries.find((item) => item.sketches?.length);
  assert.equal(summary.sketches.length, 1);
  assert.deepEqual(summary.items, [`加载中 · ${variants[0].difference}`]);
  await callV2SketchReviewTool(repo, 'submit_v2_sketch_review', { token: card.token, decision: 'APPROVED' });
  assert.equal(gate().status, 'PASS');
  const { record } = await callAppWorkshopTool('read_workshop_history', { projectPath: repo, workItemPath, recordId: card.historyId });
  assert.deepEqual(record.content.sketches, [sketch]);
  const { imageGeneration } = await callAppWorkshopTool('read_app_workshop_stage', scope);
  assert.deepEqual(imageGeneration.targets.map(({ id }) => id), ['sketch:entry']);
  const { requestId } = await callAppWorkshopTool('request_workshop_image', { ...scope,
    targetId: 'sketch:entry', revision: imageGeneration.revision });
  const job = await callAppWorkshopTool('read_workshop_image_request', { ...scope, requestId });
  assert.deepEqual(job.target.variants, variants);
  assert.match(job.promptInstructions, /只绘制主状态/);
  variants[0].difference = '点击开始后显示可取消的加载进度';
  await putJson(repo, planPath, plan);
  assert.throws(gate, /草图已变化/);
  assert.equal((await show()).decision, 'PENDING');
});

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
  const work = await prepareFormReview(repo, workItemPath);
  const planPath = 'fixtures/display-sketch.json';
  const plan = {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef,
    designSummary: '显示报名表单和提交入口',
    referenceNotes: [{ label: '表单任务', summary: '输入与提交反馈在同一区域', source: 'docs/reference.md' }],
    sketches: [{ id: 'ready', name: '报名页', stateId: 'ready', state: '可提交', viewport: { width: 390, height: 844 },
      regions: [{ label: '报名表单', x: 5, y: 10, width: 90, height: 65 }] },
    { id: 'loading', name: '提交中', stateId: 'submitting', state: '提交中', regions: [{ label: '进度', x: 20, y: 20, width: 60, height: 20 }] }],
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
  assert.deepEqual(approved.cleanup?.removed, [rejected.decisionRef.path]);
  await assert.rejects(readFile(join(repo, rejected.decisionRef.path)), { code: 'ENOENT' });
  const archived = await callAppWorkshopTool('read_workshop_history', {
    projectPath: repo, workItemPath, recordId: first.historyId,
  });
  assert.equal(archived.record.feedback, '调整表单布局');
  assert.equal(archived.record.decision, 'REJECTED');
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
  assert.equal(job.target.stateId, 'submitting');
  assert.deepEqual(job.target.sources, [current.visual.modulePlanRef, current.visual.displayPlanDraftRef, current.visual.displayPlanReviewRef]);
  assert.deepEqual(job.target.styleBaselineRef, current.globalVisualBaselineRef);
  assert.match(job.promptInstructions, /V1 模块方案/);
  assert.match(job.promptInstructions, /不得将全局场景图/);
  assert.match(job.promptInstructions, /阶段 4.*仅作全局美术参考.*V1 全部适用要素.*独立设计/);
  assert.doesNotMatch(job.promptInstructions, /致命错误/);
  assert.match(job.promptInstructions, /优先用图形.*数值、位置和次数.*画面无文字/);
  assert.match(job.promptInstructions, /图标已表意.*图注.*按钮底板.*内边距/u);
  const sketchReview = reviews.find(({ title }) => title === '多状态草图审阅');
  assert.equal(sketchReview.decision, 'APPROVED');
  // 生成请求随重置失效，另建持久的下游材料来验证共享收据仍受保护。
  await putJson(repo, 'fixtures/art-source.json', { sourceRef: current.visual.displayPlanReviewRef });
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

  // 正式稿返工沿用草图原收据，单独回退草图时必须能先恢复到可送审状态。
  const bound = await readWork(repo, workItemPath);
  for (const kind of ['design', 'display-plan']) {
    const before = await readWork(repo, workItemPath);
    // 每轮换稿使用新路径，不能将已作废的设计稿引用重新绑回原位。
    const prefix = 'fixtures/design-' + kind;
    before.visual.moduleDesignRef = await frozenReview(repo, await putJson(repo, prefix + '.json', { design: kind }));
    before.visual.moduleDesignReviewRef = await frozenReview(repo, await putJson(repo, prefix + '-confirmed.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, stage: 'V2',
      subjectRef: before.visual.moduleDesignRef, decision: 'APPROVED', userMessageRef: 'chat:' + kind,
    }));
    await putJson(repo, workItemPath, before);
    const page = await callAppWorkshopTool('read_app_workshop_stage', scope);
    const row = page.reviews.find((item) => kind === 'design' ? item.title === '模块设计稿审阅' : item.kind === kind);
    const preview = await callAppWorkshopTool('preview_app_workshop_review_reset', {
      projectPath: repo, workItemPath, reviewId: row.id, reason: '调整本轮交付',
    });
    await callAppWorkshopTool('apply_app_workshop_review_reset', { projectPath: repo, token: preview.token });
    const returned = await readWork(repo, workItemPath);
    assert.equal(returned.globalState, 'RETURN');
    assert.deepEqual(returned.visual.displayPlanReviewRef, kind === 'design' ? bound.visual.displayPlanReviewRef : undefined);
    returned.gateStatus.F2 = 'PASS';
    await putJson(repo, workItemPath, returned);
    await transitionWork({ repo, workItem: workItemPath, to: 'REVIEW', args: { 'return-resolution': '完成返工材料核对' } });
    const check = await show();
    assert.equal(check.decision, kind === 'design' ? 'APPROVED' : 'PENDING');
    if (kind === 'display-plan') {
      const replacement = await submit(check.token, 'APPROVED');
      // 本轮的作废清单不构成消费者。仍被生成请求引用的更早收据继续保留。
      assert.ok(replacement.cleanup?.removed.includes(bound.visual.displayPlanReviewRef.path));
      await readFile(join(repo, current.visual.displayPlanReviewRef.path));
    }
  }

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
    modulePlanRef: work.visual.modulePlanRef,
    designSummary: '按格位排列可变数量的关卡入口', entities: [], noDisplayEntitiesReason: '已有配置提供关卡数量',
    sketches: [{ id: 'ready', name: '关卡选择', stateId: 'ready', state: '准备', regions: [{ label: '关卡列表', x: 5, y: 5, width: 90, height: 90 }] }],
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
  // 单状态免审时不伪造确认来源，全局方向只通过独立的风格引用传递。
  assert.equal(request.target.stateId, 'ready');
  assert.deepEqual(request.target.sources, [work.visual.modulePlanRef, work.visual.displayPlanDraftRef]);
  assert.deepEqual(request.target.styleBaselineRef, work.globalVisualBaselineRef);
  assert.match(request.promptInstructions, /V1 模块方案/);
  assert.match(request.promptInstructions, /不得将全局场景图/);
  assert.match(request.promptInstructions, /固定布局.*程序化生成.*数量、位置和边界.*当前状态/);
  assert.match(request.promptInstructions, /实际可达.*失败结算.*致命错误.*不列入多状态方案或出稿/);
  assert.match(request.promptInstructions, /图标已表意.*图注.*按钮底板.*内边距/u);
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
  const sketch = { id: 'ready', name: '初始状态', stateId: 'ready', state: '可提交', regions: [{ label: '表单', x: 5, y: 5, width: 90, height: 90 }] };
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef,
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
  // 增加可见标签，即使仍来自同一 V1 状态，也要重新进行多状态审阅。
  await putJson(repo, planPath, { ...plan, sketches: [...plan.sketches, { ...sketch, id: 'failure', state: '失败' }] });
  assert.throws(() => checkVisualDraft({ repo, workItem: workItemPath }), /草图已变化/);
  const updated = await callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath });
  assert.equal(updated.decision, 'PENDING');
  assert.throws(() => checkVisualDraft({ repo, workItem: workItemPath }), /人工确认/);
  await putJson(repo, planPath, { ...plan, referenceNotes: [{ label: '<img>', summary: '' }] });
  await assert.rejects(callV2SketchReviewTool(repo, SHOW_V2_SKETCH_REVIEW, { workItemPath, planPath }), /参考说明/);
});
