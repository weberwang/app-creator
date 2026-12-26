import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { commitWorkshopReset, planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { advanceGameStage } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { listProjectWorkshopReviewResults, advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { inspectProductStage } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { callStage4StyleReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { planProjectReviewReset, planStyleReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-project-reset.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { createFixture, frozenReview, projectGrillingFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { approveGdd, approveMonetization, chineseOnly, gddText, miningPlan, prdSections, prototypeHtml, scopeFixture } from './stage2-gdd-fixture.mjs';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';
import { appWorkshopTools, callAppWorkshopTool, PROJECT_WORKSHOP_UI } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { callScopedWorkshopEditor, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';

/** 只在临时项目中使用实际送审、决定和阶段推进接口，令牌不会写入用户目录。 */
async function fixture(t, stack = 'flutter', type = 'PROJECT') {
  const { repo, workPath } = await createFixture({ stack, type });
  for (const name of ['WORKSHOP_RESET_PREVIEWS_DIR', 'STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR', 'STAGE4_STYLE_REVIEW_TOKENS_DIR']) {
    const prior = process.env[name];
    process.env[name] = join(repo, name);
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  }
  t.after(() => rm(repo, { recursive: true, force: true }));
  const scope = { workItemPath: workPath };
  /** 读取持久化后的投影，检查旧决定是否真的失效。 */
  const rows = () => listProjectWorkshopReviewResults(repo, workPath, loadWork(repo, workPath));
  /** 重新送审等价的下游材料时核对原确认来源，其他情形必须实际提交。 */
  async function approve(stage, fields, choice = {}, inherited) {
    const tool = [callStage1ConceptReviewTool, callStage2ReviewTool, callStage3ReviewTool, callStage4StyleReviewTool][stage - 1];
    const name = ['stage1_concept_review', 'stage2_review', 'stage3_review', 'stage4_style_review'][stage - 1];
    const card = await tool(repo, 'show_' + name, { ...scope, ...fields });
    if (inherited) {
      assert.equal(card.decision, 'APPROVED');
      assert.equal(card.token, undefined);
      assert.equal(card.userMessageRef, inherited.userMessageRef);
      assert.deepEqual(card.inheritedFrom, inherited.cardDecisionRef);
      assert.notDeepEqual(card.decisionRef, inherited.cardDecisionRef);
      return card;
    }
    assert.equal(card.decision, 'PENDING');
    return tool(repo, 'submit_' + name, { token: card.token, decision: 'APPROVED', ...choice });
  }
  /** 通过工坊真实的预览和确认，核对计划与实际写入的卡片范围一致。 */
  async function reset(kind, expected) {
    const work = loadWork(repo, workPath);
    const before = rows();
    const selected = before.find((row) => row.kind === kind);
    const plan = planProjectReviewReset(repo, workPath, work, before, selected, '调整方案');
    assert.deepEqual(plan, planProjectReviewReset(repo, workPath, work, before, selected, '调整方案'));
    assert.deepEqual(rows(), before);
    assert.deepEqual(loadWork(repo, workPath), work);
    assert.deepEqual(before.filter(({ id }) => plan.affectedIds.includes(id)).map((row) => row.kind), expected);
    assert.equal(new Set(plan.writes.map(({ path }) => path)).size, plan.writes.length);
    const preview = await previewWorkshopReviewReset(repo, { ...scope, reviewId: selected.id, reason: '调整方案' });
    assert.deepEqual(preview.affectedReviews.map(({ id }) => id), plan.affectedIds);
    assert.ok(preview.impactPlan.rows.some(row => row.action === 'review' && row.target.includes(selected.title)));
    if (plan.nextWork !== work && plan.nextWork.transitionHistory?.at(-1)?.retainedReviewStages?.length) {
      assert.ok(preview.impactPlan.rows.some(row => row.action === 'verify'));
    }
    const result = await applyWorkshopReviewReset(repo, preview.token);
    assert.deepEqual(result.impactPlan, preview.impactPlan);
    for (const id of plan.affectedIds) assert.equal(rows().find((row) => row.id === id)?.decision, 'PENDING');
    return loadWork(repo, workPath);
  }
  /** 游戏阶段单独登记真实的游戏阶段规格文件。 */
  async function gameStage(stage, spec) {
    const work = loadWork(repo, workPath);
    const specPath = await putJson(repo, 'stages/' + stage + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack, stage, ...spec,
    });
    return advanceGameStage({ repo, workItem: workPath, specPath, loadWork });
  }
  /** 非游戏阶段只能用真实决定引用推进。 */
  const advance = (decision, extra) => advanceProjectReviewStage(repo, { ...scope, decisionRef: decision.decisionRef, ...extra });
  return { repo, workPath, scope, rows, approve, reset, gameStage, advance };
}

test('无工作项的独立项目卡按项目轮次通知，不会创建可领取任务', async (t) => {
  const { repo } = await fixture(t);
  const projectPath = join(repo, 'standalone');
  await mkdir(projectPath);
  const workItemPath = '@project';
  const reviewId = 'round:' + 'a'.repeat(64);
  await withChatMcp(projectPath, async (call) => {
    const result = await call('prepare_workshop_draft_reset', {
      projectPath, workItemPath, reviewId, action: 'reset', operationId: randomUUID(),
    });
    const { requestId, message } = result.workshopContinuation;
    assert.match(message, /项目审阅卡/u);
    assert.doesNotMatch(message, /claim_workshop_continuation/u);
    const target = { projectPath, workItemPath, requestId };
    const { deliveryId } = await call('begin_workshop_continuation_delivery', target);
    const sent = await call('finish_workshop_continuation_delivery', { ...target, deliveryId, result: 'sent' });
    assert.equal(sent.status, 'completed');
  });
});

test('项目卡清空或放弃草稿只登记通知，重试不再投递，失效入口不泄露身份', async (t) => {
  const { repo, workPath, scope, rows } = await fixture(t);
  await withChatMcp(repo, async (call) => {
    const target = { projectPath: repo, ...scope };
    const { focusReviewId } = await call('show_app_workshop', { ...target, review: 'stage1_concept_review', conceptText: '离线待办' });
    const before = rows();
    const original = await readFile(join(repo, workPath));
    const tool = 'prepare_workshop_draft_reset';
    const args = { ...target, reviewId: focusReviewId, action: 'reset', operationId: randomUUID() };
    await call(tool, { ...args, feedback: '伪造消息' }, /不支持的参数/);
    const { workshopContinuation: notice, ...value } = await call(tool, args);
    assert.deepEqual(value, { ...scope, reviewId: focusReviewId, action: 'reset', title: before[0].title });
    assert.equal(notice.status, 'registered');
    assert.equal(notice.workItemPath, workPath);
    assert.match(notice.message, /已重置.*草稿/u);
    assert.ok(notice.message.includes(value.title));
    assert.doesNotMatch(notice.message, /claim_workshop_continuation|离线待办/u);
    const id = { ...target, requestId: notice.requestId };
    const { canSend, deliveryId } = await call('begin_workshop_continuation_delivery', id);
    assert.equal(canSend, true);
    await call('finish_workshop_continuation_delivery', { ...id, deliveryId, result: 'sent' });
    const { workshopContinuation: replay } = await call(tool, args);
    assert.equal(replay.requestId, notice.requestId);
    assert.equal(replay.status, 'completed');
    assert.equal((await call('begin_workshop_continuation_delivery', id)).canSend, false);
    // 旧代次从当前工作项消失后，仍可发送固定通知，禁止以浏览器传来的标识充当标题。
    const expired = 'round:' + 'f'.repeat(64);
    const discarded = await call(tool, { ...args, reviewId: expired, action: 'discard', operationId: randomUUID() });
    assert.equal(discarded.title, '审阅卡');
    assert.match(discarded.workshopContinuation.message, /已放弃.*草稿/u);
    assert.ok(!discarded.workshopContinuation.message.includes(expired));
    assert.notEqual(discarded.workshopContinuation.requestId, notice.requestId);
    assert.deepEqual(rows(), before);
    assert.deepEqual(await readFile(join(repo, workPath)), original);
  });
});

test('独立编辑器只允许项目卡为同项目的工作项登记草稿操作，直接调用也拒绝非法参数', async (t) => {
  const { repo, scope, rows } = await fixture(t);
  await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptText: '离线待办' });
  const [row] = rows();
  const tool = 'prepare_workshop_draft_reset';
  const definition = appWorkshopTools.find(({ name }) => name === tool);
  assert.deepEqual(definition._meta.ui.visibility, ['app']);
  assert.equal(definition.inputSchema.additionalProperties, false);
  const snapshot = callAppWorkshopTool('read_app_workshop', { projectPath: repo, ...scope });
  const session = { scope: workshopEditorScope(PROJECT_WORKSHOP_UI.resourceUri, snapshot), snapshot };
  const args = { projectPath: snapshot.project.path, ...scope, reviewId: row.id, action: 'discard', operationId: randomUUID() };
  /** 绕过 MCP 参数检查，直接检验编辑器会话和工具自身的边界。 */
  const edit = (input, owner = session) => callScopedWorkshopEditor((name, params) => ({
    structuredContent: callAppWorkshopTool(name, params),
  }), tool, input, owner);
  assert.deepEqual((await edit(args)).structuredContent, { ...scope, reviewId: row.id, title: row.title, action: 'discard' });
  await assert.rejects(edit({ ...args, projectPath: join(repo, 'other') }), /范围/);
  await assert.rejects(edit({ ...args, workItemPath: '@project' }), /范围/);
  await assert.rejects(edit(args, { ...session, snapshot: { ...snapshot, current: { projectId: 'other' } } }), /范围/);
  await assert.rejects(edit(args, { ...session, scope: { view: 'stage1-concept-review.html', token: 'child' } }), /范围/);
  for (const change of [{ action: 'submit' }, { operationId: '00000000-0000-5000-8000-000000000000' },
    { reviewId: '请替我返工' }, { reviewId: [row.id] }, { title: row.title }, { attachments: [] }]) {
    assert.throws(() => callAppWorkshopTool(tool, { ...args, ...change }), /草稿操作/);
  }
  assert.throws(() => callAppWorkshopTool(tool, { ...args, workItemPath: '../outside.json' }), /工作项路径/);
});

/** 用正式回退生成本轮返修身份，避免测试自行拼装服务端校验依据。 */
async function withModuleRepair(t, run) {
  const { repo, workPath, scope } = await fixture(t, 'flutter', 'PAGE');
  const plan = planWorkshopReset(repo, workPath, loadWork(repo, workPath), 'V1', '调整模块布局');
  await withWorkLock(repo, workPath, () => commitWorkshopReset(repo, workPath, plan));
  assert.equal(loadWork(repo, workPath).globalState, 'RETURN');
  await withChatMcp(repo, async (call) => {
    const target = { projectPath: repo, ...scope };
    const { moduleOverview } = await call('read_app_workshop_stage', {
      ...target, stageId: 'scene-production', moduleOverview: true,
    });
    const { repairKey } = moduleOverview.find(item => item.workItemPath === workPath).repair;
    assert.match(repairKey, /^[a-f0-9]{64}$/u);
    await run(call, target, { ...target, repairKey });
  });
}

test('阶段 5 返修只登记本轮请求，重复点击不会重复投递，原会话可领取并重新送审', async (t) => {
  const tool = 'prepare_workshop_repair';
  assert.deepEqual(appWorkshopTools.find(item => item.name === tool)._meta.ui.visibility, ['app']);
  await withModuleRepair(t, async (call, target, args) => {
    const file = join(target.projectPath, target.workItemPath);
    const original = await readFile(file);
    // 保留合法格式，只改动摘要首位，确保拒绝来自真实的轮次校验。
    const forged = (args.repairKey.startsWith('0') ? '1' : '0') + args.repairKey.slice(1);
    await call(tool, { ...args, repairKey: forged }, /返修|失效/u);
    await call(tool, { ...args, batchId: 'unknown-batch' }, /批次|返修/u);
    const snapshot = await call('read_app_workshop', target);
    const session = { scope: workshopEditorScope(PROJECT_WORKSHOP_UI.resourceUri, snapshot), snapshot };
    /** 让独立编辑器完成授权后再调用真实服务，跨项目操作不得到达登记入口。 */
    const edit = (input, owner = session) => callScopedWorkshopEditor(async (name, params) => ({
      structuredContent: await call(name, params),
    }), tool, input, owner);
    await assert.rejects(edit({ ...args, projectPath: join(target.projectPath, 'other') }), /范围/u);
    await assert.rejects(edit(args, { ...session, snapshot: { ...snapshot, current: { projectId: 'other' } } }), /范围/u);
    const { structuredContent: result } = await edit(args);
    assert.equal(result.workItemPath, target.workItemPath);
    const request = result.workshopContinuation;
    assert.equal(request.status, 'registered');
    assert.match(request.message, /返修/u);
    assert.equal((await call(tool, args)).workshopContinuation.requestId, request.requestId);
    assert.deepEqual(await readFile(file), original);
    const id = { ...target, requestId: request.requestId };
    const { canSend, deliveryId } = await call('begin_workshop_continuation_delivery', id);
    assert.equal(canSend, true);
    await call('finish_workshop_continuation_delivery', { ...id, deliveryId, result: 'sent' });
    const { workshopContinuation: replay } = await call(tool, args);
    assert.equal(replay.requestId, request.requestId);
    assert.equal(replay.status, 'waiting');
    assert.equal((await call('begin_workshop_continuation_delivery', id)).canSend, false);
    const claim = await call('claim_workshop_continuation', { requestId: request.requestId, claimId: randomUUID() });
    assert.equal(claim.claimed, true);
    assert.equal(claim.workItemPath, target.workItemPath);
    assert.equal(claim.payload.action, 'module-repair');
    assert.equal(claim.payload.context.repairKey, args.repairKey);
    assert.match(claim.instruction, /重新送审/u);
  });
});

test('工作项已恢复时，旧返修消息不能再次启动返修', async (t) => {
  await withModuleRepair(t, async (call, { projectPath, workItemPath }, args) => {
    const { workshopContinuation: { requestId } } = await call('prepare_workshop_repair', args);
    // 保留历史退回记录，模拟另一会话先完成恢复，再收到迟到的领取请求。
    const work = loadWork(projectPath, workItemPath);
    work.globalState = work.returnRecord.returnState;
    work.returnRecord.resolvedAt = new Date().toISOString();
    await putJson(projectPath, workItemPath, work);
    await call('claim_workshop_continuation', { requestId, claimId: randomUUID() }, /返修|失效/u);
  });
});

test('单卡重置仅交接一次，Codex 可按原工作项领取并重新送审', async (t) => {
  const { repo, workPath, scope, approve, rows } = await fixture(t);
  await approve(1, { conceptText: '离线记录待办' });
  const [initial] = rows();
  await withChatMcp(repo, async (call) => {
    const target = { projectPath: repo, ...scope };
    await call('show_app_workshop', target);
    const reason = '补充断网时的同步方案';
    const preview = await call('preview_app_workshop_review_reset', { ...target, reviewId: initial.id, reason });
    assert.equal(preview.workshopContinuation, undefined);
    const args = { projectPath: repo, token: preview.token };
    const { workshopContinuation: request } = await call('apply_app_workshop_review_reset', args);
    assert.equal(request.status, 'registered');
    assert.equal(request.workItemPath, workPath);
    assert.ok(request.message.includes(initial.title) && request.message.includes(reason));
    assert.match(request.message, /claim_workshop_continuation/u);
    assert.ok(!request.message.includes(preview.token) && !request.message.includes(repo));
    const id = { ...target, requestId: request.requestId };
    const { canSend, deliveryId } = await call('begin_workshop_continuation_delivery', id);
    assert.equal(canSend, true);
    assert.equal((await call('begin_workshop_continuation_delivery', id)).canSend, false);
    await call('finish_workshop_continuation_delivery', { ...id, deliveryId, result: 'sent' });
    const replay = await call('apply_app_workshop_review_reset', args);
    assert.equal(replay.workshopContinuation.requestId, request.requestId);
    assert.equal(replay.workshopContinuation.status, 'waiting');
    const previousReview = { ...scope, requestId: request.requestId, claimId: randomUUID() };
    const claim = await call('claim_workshop_continuation', { requestId: request.requestId, claimId: previousReview.claimId });
    assert.equal(claim.workItemPath, workPath);
    assert.equal(claim.payload.action, 'review-reset');
    assert.equal(claim.payload.context.reviewId, initial.id);
    assert.match(claim.instruction, /重新送审.*不得重复执行重置/u);
    const ledger = await readFile(join(repo, 'chat-test', 'WORKSHOP_CONTINUATION_STATE_DIR', 'continuations.json'), 'utf8');
    assert.ok(!ledger.includes(reason) && !ledger.includes(preview.token));
    const next = await call('refresh_app_workshop', { ...target, previousReview, review: 'stage1_concept_review',
      conceptText: '离线待办保存在本机，恢复联网后同步。' });
    // 原工坊刷新只公开定位信息，按原请求读取正式回执核实本次送审。
    assert.ok(next.reused && next.focusReviewId);
    const ready = await call('read_workshop_continuation', id);
    assert.equal(ready.status, 'review-ready');
    assert.equal(ready.receipt.node, claim.node);
    assert.equal(rows()[0].decision, 'PENDING');
  });
});

test('从产品审阅回到同一工作项已确认的立项，阶段入口和原会话使用同一目标', async (t) => {
  const { repo, workPath, scope, approve, advance, rows } = await fixture(t);
  const concept = await approve(1, { conceptText: '离线记录待办' });
  await advance(concept, await projectGrillingFixture(repo, workPath, concept));
  const [initial] = rows();
  await withChatMcp(repo, async (call) => {
    const target = { projectPath: repo, ...scope };
    const { editorSession: editorId, focusReviewId } = await call('show_app_workshop', { ...target,
      review: 'stage2_review', kind: 'monetization', briefText: '本版免费' });
    const pending = rows().find((row) => row.kind === 'monetization');
    const preview = await call('preview_app_workshop_review_reset', { ...target, reviewId: initial.id, reason: '调整立项' });
    assert.ok(preview.review.historyId);
    for (const reviewId of [focusReviewId, pending.id]) {
      const { previousReview } = await call('open_workshop_inline_review', { ...scope, editorId, reviewId });
      assert.deepEqual(previousReview, { id: initial.id, workItemPath: workPath, stageId: initial.phaseId,
        title: initial.title, historyId: preview.review.historyId });
    }
    // 回退应在原审阅槽签发新代次，原工坊会话可直接打开并提交修改意见。
    const receipt = await call('apply_app_workshop_review_reset', { projectPath: repo, token: preview.token, reopenOnly: true });
    const notice = receipt.workshopContinuation;
    assert.equal(notice.status, 'registered');
    assert.match(notice.message, /已回退到上一步审阅/u);
    assert.ok(notice.message.includes(initial.title) && notice.message.includes('调整立项'));
    assert.doesNotMatch(notice.message, /claim_workshop_continuation/u);
    const id = { ...target, requestId: notice.requestId };
    // 换用普通重置参数重放同一令牌，不能把用户自行修改改为 Codex 返工。
    const replay = await call('apply_app_workshop_review_reset', { projectPath: repo, token: preview.token });
    assert.equal(replay.workshopContinuation.requestId, notice.requestId);
    const claim = await call('claim_workshop_continuation', { requestId: notice.requestId, claimId: randomUUID() });
    assert.equal(claim.claimed, false);
    const { deliveryId } = await call('begin_workshop_continuation_delivery', id);
    await call('finish_workshop_continuation_delivery', { ...id, deliveryId, result: 'unknown' });
    assert.equal((await call('begin_workshop_continuation_delivery', id)).canSend, false);
    const sent = await call('reconcile_workshop_continuation_delivery', { ...id, deliveryId, result: 'sent' });
    assert.equal(sent.status, 'completed');
    assert.equal((await call('begin_workshop_continuation_delivery', id)).canSend, false);
    assert.equal(receipt.reviewId, initial.id);
    const { reviews } = await call('read_app_workshop_stage', { ...target, stageId: initial.phaseId });
    const reopened = reviews.find((row) => row.id === initial.id);
    assert.equal(reopened?.decision, 'PENDING');
    assert.equal(reopened.openable, true);
    const { snapshot } = await call('open_workshop_inline_review', { ...scope, editorId, reviewId: reopened.id });
    assert.ok(snapshot.token && snapshot.reviewVersion);
    assert.equal(snapshot.reviewVersion, reopened.reviewVersion);
    assert.notEqual(snapshot.reviewVersion, initial.reviewVersion);
    assert.equal(snapshot.decision, 'PENDING');
    const feedback = '请补充离线待办的同步规则。';
    await call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_stage1_concept_review',
      arguments: { token: snapshot.token, decision: 'REJECTED', feedback } });
    const updated = rows().find((row) => row.id === initial.id);
    assert.equal(updated.decision, 'REJECTED');
    assert.equal(updated.feedback, feedback);
  });
});

test('项目完成后仅重置所选 PRD 分组及定稿，保留技术方案供复核', async (t) => {
  const { repo, workPath, rows, approve, reset, advance } = await fixture(t);
  const concept = await approve(1, { conceptText: '处理待办' });
  await advance(concept, await projectGrillingFixture(repo, workPath, concept));
  const mode = await approve(2, { kind: 'monetization', briefText: '免费' }, { selectedId: 'none', selectionDetails: chineseOnly });
  const briefPath = await put(repo, 'docs/product.md', [...prdSections.map(([kind, title]) => '## ' + title + '\n' + (kind === 'prd-release-scope' ? scopeFixture() : '具体设计')),
    '## 用户问题与产品价值\n处理待办'].join('\n\n'));
  const section = { kind: 'prd-positioning', briefPath };
  const final = { kind: 'prd-release-scope', briefPath };
  const technical = { architecturePath: await put(repo, 'docs/architecture.md', '本地存储') };
  await approve(2, section);
  const sibling = await approve(2, { kind: 'prd-user-journey', briefPath });
  const oldFinal = await approve(2, final);
  await advance(oldFinal);
  await confirmExpansion(repo, workPath);
  const oldTechnical = await approve(3, technical);
  await advance(oldTechnical);
  // 单独重审立项时，后续卡没有消费该票。复核原稿后仍使用同一份产品与技术决定。
  const baseline = await reset(undefined, [undefined]);
  const prior = baseline.transitionHistory.at(-1).baselineBeforeReset;
  await assert.rejects(advance(oldFinal), /当前轮次|阶段/);
  const checked = await approve(1, { conceptText: '处理待办' });
  await advance(checked, await projectGrillingFixture(repo, workPath, checked));
  await advance(oldFinal);
  await confirmExpansion(repo, workPath);
  await advance(oldTechnical);
  const reuse = loadWork(repo, workPath).transitionHistory.at(-1).baselineReuse;
  assert.equal(reuse.bindingHash, prior.bindingHash);
  assert.notEqual(reuse.approvalHash, prior.approvalHash);
  const work = await reset('prd-positioning', ['prd-positioning', 'prd-release-scope']);
  assert.deepEqual(rows().find(row => row.kind === 'technical-plan').reviewRef, oldTechnical.decisionRef);
  assert.equal(work.stageId, 'requirements-scope');
  assert.deepEqual([1, 2, 3].map((stage) => inspectProductStage(repo, work, stage)), [true, false, false]);
  assert.deepEqual(rows().find(({ kind }) => kind === 'monetization').reviewRef, mode.decisionRef);
  assert.deepEqual(rows().find(({ kind }) => kind === 'prd-user-journey').reviewRef, sibling.decisionRef);
  await assert.rejects(advance(oldFinal), /当前轮次/);
  await assert.rejects(approve(2, final), /前置分组/);
  await approve(2, section);
  await advance(await approve(2, final, {}, oldFinal.approval));
  await confirmExpansion(repo, workPath);
  await assert.rejects(advance(oldTechnical), /当前轮次/);
  await advance(await approve(3, technical, {}, oldTechnical.approval));
  assert.equal(loadWork(repo, workPath).globalState, 'COMPLETE');
  const back = await reset('technical-plan', ['technical-plan']);
  assert.equal(inspectProductStage(repo, back, 2), true);
  await advance(await approve(3, technical));
});

test('回退游戏 GDD 分组只联动定稿、试玩和后续待审方案，旧轮次不能放行或提交', async (t) => {
  const { repo, workPath, scope, rows, approve, reset, gameStage } = await fixture(t, 'phaser');
  const concept = await approve(1, { conceptText: '开采矿石' });
  await gameStage(1, { conceptRef: concept.approval.targetRef, approval: concept.approval, ...await projectGrillingFixture(repo, workPath, concept) });
  const monetizationReview = await approveMonetization(repo, workPath, await put(repo, 'docs/business.md', '免费'));
  const briefPath = await put(repo, 'docs/product.md', gddText());
  const gddReviews = await approveGdd(repo, workPath, briefPath);
  const loop = { kind: 'core-loop', briefText: '试玩采矿', prototypePath: await put(repo, 'prototype.html', prototypeHtml) };
  const spec = { productRef: await frozenReview(repo, briefPath), prototypeRef: await frozenReview(repo, loop.prototypePath),
    gddReviews, monetizationReview, approval: (await approve(2, loop)).approval,
    gameLoop: { start: '进场', action: '采矿', resolution: '离场', feedback: '提示', result: '结算', next: '重玩' } };
  await gameStage(2, spec);
  await confirmExpansion(repo, workPath);
  const technical = { architecturePath: await put(repo, 'docs/architecture.md', miningPlan) };
  const previous = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, ...technical });
  const work = await reset('gdd-game-loop', ['gdd-game-loop', 'gdd-release-scope', 'core-loop', 'technical-plan']);
  assert.equal(work.globalState, 'RETURN');
  assert.deepEqual(Object.keys(work.gameStageRefs), ['1']);
  assert.deepEqual(rows().find((row) => row.kind === 'gdd-positioning').reviewRef, gddReviews['gdd-positioning'].cardDecisionRef);
  await assert.rejects(gameStage(2, spec), /重新确认/);
  gddReviews['gdd-game-loop'] = (await approve(2, { kind: 'gdd-game-loop', briefPath })).approval;
  gddReviews['gdd-release-scope'] = (await approve(2, { kind: 'gdd-release-scope', briefPath }, {}, gddReviews['gdd-release-scope'])).approval;
  await gameStage(2, { ...spec, approval: (await approve(2, loop, {}, spec.approval)).approval });
  await confirmExpansion(repo, workPath);
  await assert.rejects(callStage3ReviewTool(repo, 'submit_stage3_review', { token: previous.token, decision: 'APPROVED' }), /已变化/);
  await approve(3, technical);
});

test('非游戏修订构想和关键决定共用一个最终确认，重置后保留初次构想与真实走查', async (t) => {
  const { repo, workPath, approve, reset, advance } = await fixture(t);
  const conceptPath = await put(repo, 'docs/initial.md', '活动清单');
  const initial = await approve(1, { conceptPath });
  const grilling = await projectGrillingFixture(repo, workPath, initial);
  const target = { kind: 'critical-decisions', conceptText: '## 关键决定\n断网时记录待办。\n## 修订后的构想\n离线清单，联网合并。' };
  const final = await approve(1, target);
  await assert.rejects(advance(initial, grilling), /关键决定/);
  await assert.rejects(advance(final, { ...grilling, grillingAfterUserMessageRef: final.userMessageRef }), /Grilling/);
  await advance(final, grilling);
  assert.equal(inspectProductStage(repo, loadWork(repo, workPath), 1), true);
  await reset('critical-decisions', ['critical-decisions']);
  await assert.rejects(advance(final, grilling), /当前轮次/);
  await advance(await approve(1, target), grilling);
  await put(repo, conceptPath, '新立项');
  assert.equal(inspectProductStage(repo, loadWork(repo, workPath), 1), false);
});

test('重置关键决定继续沿用立项构想，重新确认前不可复用旧走查推进，重置构想连带关键决定', async (t) => {
  const { repo, workPath, rows, approve, reset, advance } = await fixture(t);
  const concept = await approve(1, { conceptText: '活动清单' });
  const critical = { kind: 'critical-decisions', conceptText: '离线使用' };
  await approve(1, critical);
  const grilling = await projectGrillingFixture(repo, workPath, concept);
  await advance(concept, grilling);
  const mode = { kind: 'monetization', briefText: '一次付费' };
  const originalMode = await approve(2, mode, { selectedId: 'paid-download', selectionDetails: chineseOnly });
  await reset('critical-decisions', ['critical-decisions']);
  const held = rows().find(row => row.kind === 'monetization');
  assert.deepEqual(held.reviewRef, originalMode.decisionRef);
  assert.equal(held.currentDecision, false);
  assert.equal(held.sourceChanged, undefined);
  assert.deepEqual(rows()[0].reviewRef, concept.decisionRef);
  await assert.rejects(advance(concept, grilling), /关键决定/);
  const renewedCritical = await approve(1, critical);
  await advance(concept, grilling);
  const resumed = rows().find(row => row.kind === 'monetization');
  assert.equal(resumed.currentDecision, true);
  assert.deepEqual(resumed.reviewRef, originalMode.decisionRef);
  await reset(undefined, [undefined, 'critical-decisions']);
  await assert.rejects(advance(concept, grilling), /当前轮次/);
  assert.equal(rows().find((row) => row.kind === 'critical-decisions').pendingSource, undefined);
  await assert.rejects(approve(1, critical), /先重新确认立项构想/);
  const replaced = await approve(1, { conceptText: '活动清单' });
  await approve(1, critical, {}, renewedCritical.approval);
  await advance(replaced, await projectGrillingFixture(repo, workPath, replaced));
  assert.deepEqual(rows().find(row => row.kind === 'monetization').reviewRef, originalMode.decisionRef);
});

test('无界面服务重置盈利选择后仍无需确认显示语言', async (t) => {
  const { repo, workPath, scope, approve, reset, advance } = await fixture(t, 'nodejs');
  const concept = await approve(1, { conceptText: '处理同步请求' });
  await advance(concept, await projectGrillingFixture(repo, workPath, concept));
  const mode = { kind: 'monetization', briefText: '无收费服务' };
  const card = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, ...mode });
  assert.equal(card.languageOptions, undefined);
  assert.equal(card.languageDefaults, undefined);
  await assert.rejects(callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: card.token, decision: 'APPROVED', selectedId: 'none', selectionDetails: chineseOnly,
  }), /语言/);
  await approve(2, mode, { selectedId: 'none' });
  await reset('monetization', ['monetization']);
  const renewed = await approve(2, mode, { selectedId: 'none' });
  assert.equal(renewed.approval.selectionDetails, undefined);
});

test('同阶段重置拒绝的盈利选择仅切换活动表轮次，仍支持内联稿重开', async (t) => {
  const { repo, workPath, scope, rows, approve, reset, advance } = await fixture(t);
  const concept = await approve(1, { conceptText: '任务管理' });
  await advance(concept, await projectGrillingFixture(repo, workPath, concept));
  const mode = { kind: 'monetization', briefText: '商店一次付费' };
  const rejected = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, ...mode });
  await callStage2ReviewTool(repo, 'submit_stage2_review', { token: rejected.token, decision: 'REJECTED', feedback: '改免费' });
  const work = loadWork(repo, workPath);
  assert.deepEqual(await reset('monetization', ['monetization']), work);
  const pending = rows().find(({ kind }) => kind === 'monetization');
  const next = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind: mode.kind, reopenGeneration: pending.pendingSource.generation });
  assert.equal(next.reviewText, mode.briefText);
  assert.notEqual(next.token, rejected.token);
  await assert.rejects(callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: rejected.token, decision: 'APPROVED', selectedId: 'none', selectionDetails: chineseOnly,
  }), /轮次已变化/);
});

test('重置已通过的盈利模式会撤销所有引用它的分组和定稿，待审旧卡也不能再提交', async (t) => {
  const { repo, workPath, scope, approve, reset, advance } = await fixture(t);
  const concept = await approve(1, { conceptText: '拍照记录' });
  await advance(concept, await projectGrillingFixture(repo, workPath, concept));
  const mode = { kind: 'monetization', briefText: '一次付费' };
  await approve(2, mode, { selectedId: 'paid-download', selectionDetails: chineseOnly });
  /** 只换范围章，保留本轮已确认的定位和流程原文。 */
  const product = selected => [...prdSections.map(([kind, title]) => '## ' + title + '\n' + (kind === 'prd-release-scope' ? scopeFixture(selected) : '具体方案')),
    '## 用户问题与产品价值\n便捷记录'].join('\n\n');
  const briefPath = await put(repo, 'docs/prd.md', product('paid-download'));
  const positioning = { kind: 'prd-positioning', briefPath };
  const journey = { kind: 'prd-user-journey', briefPath };
  const final = { kind: 'prd-release-scope', briefPath };
  await approve(2, positioning);
  await approve(2, journey);
  const old = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, ...final });
  const initial = loadWork(repo, workPath);
  const work = await reset('monetization', ['monetization', positioning.kind, journey.kind, final.kind]);
  assert.deepEqual(work, initial);
  await assert.rejects(approve(2, positioning), /盈利模式/);
  await approve(2, mode, { selectedId: 'none', selectionDetails: chineseOnly });
  await approve(2, positioning);
  await approve(2, journey);
  // 新选择不会自动改写旧文档。仍承诺付费下载的末组须先退回，更新范围后再确认。
  await assert.rejects(approve(2, final), /付费下载.*本版暂无商业化/);
  await put(repo, briefPath, product('none'));
  // 范围与当前选择一致后再使用旧令牌，确保被拒的原因确实是旧轮次。
  await assert.rejects(callStage2ReviewTool(repo, 'submit_stage2_review', { token: old.token, decision: 'APPROVED' }), /已变化/);
  await advance(await approve(2, final));
});

test('基础工程回退前的风格槽允许单独重置，沿用原活动表目录和方案', async (t) => {
  const { repo, workPath, approve } = await fixture(t, 'phaser', 'FOUNDATION');
  const work = loadWork(repo, workPath);
  const proposalPath = await putJson(repo, 'docs/style.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    projectId: work.projectId, stack: work.stack, visualResearchRef: visualResearchFixture(repo, work.projectId, work.stack),
    recommendedId: 'pixel-art', reason: '轮廓清晰' });
  const style = await approve(4, { proposalPath }, { selectedId: 'pixel-art' });
  const baseline = await frozenReview(repo, await putJson(repo, 'docs/baseline.json', { selectionReviewRef: style.decisionRef }));
  const frozen = { ...work, evidenceRoot: work.evidenceRoot + '-return-1', foundationStyleReviewRoot: work.evidenceRoot,
    globalState: 'COMPLETE', globalVisualBaselineRef: baseline };
  await putJson(repo, workPath, frozen);
  const [row] = listProjectWorkshopReviewResults(repo, workPath, frozen);
  assert.equal(row.resettable, false);
  const [{ path, value }] = planStyleReviewReset(repo, workPath, frozen, row);
  assert.ok(path.startsWith(work.evidenceRoot + '/stage4-style-reviews/'));
  const preview = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: row.id, reason: '更新全局美术方向' });
  await applyWorkshopReviewReset(repo, preview.token);
  const returned = loadWork(repo, workPath);
  assert.deepEqual(await readWork(repo, path), value);
  assert.equal(returned.globalVisualBaselineRef, undefined);
  assert.equal(returned.globalState, 'RETURN');
  assert.equal(listProjectWorkshopReviewResults(repo, workPath, returned)[0].decision, 'PENDING');
  assert.equal((await readWork(repo, style.decisionRef.path)).decision, 'APPROVED');
});
