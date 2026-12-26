import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { claimWorkshopContinuation, registerWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { advanceProjectReviewStage, listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { listWorkshopCardReviews } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { assertProductProjectReady, bindProductProject } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { advanceGameStage, assertGameProjectBinding, bindGameArchitecture } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { projectGrillingFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { chineseOnly, miningPlan, prototypeHtml } from './stage2-gdd-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';

/** 从真实已冻结的产品方案退回指定卡片，所有令牌、记录和测试稿均由临时项目隔离。 */
async function project(t, stack) {
  const fixture = await routeFixture(t, stack);
  const { repo, workPath, scope } = fixture;
  /** 只按工作项当前投影选择卡片，防止误取归档决定。 */
  const rows = () => listProjectWorkshopReviewResults(repo, workPath, loadWork(repo, workPath));
  /** 汇总原引用便于逐项核对，新决定必须能从原文件追溯到同一用户。 */
  const original = Object.fromEntries(rows().map(row => [row.kind, row]));
  /** 使用真实预览和确认入口触发级联，不能在测试里手工指定候选。 */
  async function reset(kind) {
    const preview = await previewWorkshopReviewReset(repo, { ...scope,
      reviewId: rows().find(row => row.kind === kind).id, reason: '复核产品定义' });
    await applyWorkshopReviewReset(repo, preview.token);
  }
  /** 盈利模式与产品分组使用各自的正式文档。 */
  const show = (kind, fields) => callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind,
    briefPath: kind === 'monetization' ? 'docs/business.md' : 'docs/product.md', ...fields });
  /** 用户明确重置的卡片即使同稿也须用新令牌提交。 */
  async function confirm(kind, selectionDetails = chineseOnly) {
    const card = await show(kind);
    assert.equal(card.decision, 'PENDING');
    return callStage2ReviewTool(repo, 'submit_stage2_review', { token: card.token, decision: 'APPROVED',
      ...(kind === 'monetization' && { selectedId: 'none', selectionDetails }) });
  }
  return { ...fixture, rows, original, reset, show, confirm };
}

test('盈利模式和语言不变时，两个分组、定稿和技术路线沿用原确认并绑定本轮决定', async t => {
  const { repo, scope, advance, original, reset, show, confirm, rows } = await project(t);
  const architecturePath = await put(repo, 'docs/architecture.md', '# 技术方案\n\n[技术路线](./routes.json)\n\n离线处理待办。');
  const goal = routeGoal();
  await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
  /** 重开必须重新校验正文、路线和 PRD，不能替换方案文件。 */
  const technical = () => callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  const { token, routeDraftVersion, selectionDetails } = await technical();
  const first = await callStage3ReviewTool(repo, 'submit_stage3_review', { token, routeDraftVersion, selectionDetails, decision: 'APPROVED' });
  const document = await readFile(join(repo, architecturePath));
  await advance(first);
  const projectWork = loadWork(repo, scope.workItemPath);
  const consumer = { workItemType: 'FOUNDATION', stack: projectWork.stack, projectId: projectWork.projectId };
  bindProductProject(repo, consumer);
  await reset('monetization');
  assert.throws(() => assertProductProjectReady(repo, consumer), /尚未完成/);
  await assert.rejects(show('prd-positioning'), /盈利模式/);
  const choice = await confirm('monetization');
  assert.notEqual(choice.userMessageRef, original.monetization.userMessageRef);
  const { requestId } = await registerWorkshopContinuation(repo, { ...scope, node: 'requirements-scope//monetization',
    source: choice.decisionRef, intent: 'advance', instruction: '同步产品方案' });
  const previousReview = { ...scope, requestId, claimId: randomUUID() };
  assert.equal((await claimWorkshopContinuation(repo, previousReview)).claimed, true);
  /** 模拟真实交接。复用当前领取凭据，不能把已批准的下游当作另一张待审卡。 */
  async function continueWith(fields) {
    // 在用户确认上游的写操作内已恢复原稿。错误领取凭据不能更换这次真实决定。
    const active = rows().find(row => row.kind === (fields.kind ?? 'technical-plan'));
    assert.equal(active.currentDecision, true);
    assert.equal(active.approvalSource, 'inherited');
    await withWorkshopMcp(repo, async raw => {
      const args = { projectPath: repo, ...scope, ...fields, previousReview };
      const wrong = await raw('show_app_workshop', { ...args, previousReview: { ...previousReview, claimId: randomUUID() } });
      assert.equal(wrong.isError, true);
      assert.match(wrong.content[0].text, /领取凭据/);
      assert.deepEqual(rows().find(row => row.kind === active.kind).reviewRef, active.reviewRef);
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await raw('show_app_workshop', args);
        assert.ok(!result.isError, result.content[0].text);
        assert.equal(result.structuredContent.approvalSource, 'inherited');
        assert.equal(result.structuredContent.requestId, requestId);
        assert.equal(result.structuredContent.continuationReceipt, undefined);
      }
    });
  }
  await continueWith({ review: 'stage2_review', kind: 'prd-positioning', briefPath: 'docs/product.md' });
  const groups = {};
  for (const kind of ['prd-positioning', 'prd-user-journey', 'prd-release-scope']) {
    const panel = await show(kind);
    assert.equal(panel.decision, 'APPROVED');
    assert.equal(panel.token, undefined);
    assert.deepEqual((await show(kind)).decisionRef, panel.decisionRef);
    const saved = await readWork(repo, panel.decisionRef.path);
    assert.equal(saved.userMessageRef, original[kind].userMessageRef);
    assert.deepEqual(saved.inheritedFrom, original[kind].reviewRef);
    assert.deepEqual(saved.basis.monetizationRef, choice.decisionRef);
    if (kind === 'prd-release-scope') assert.deepEqual(saved.basis.sectionDecisions, groups);
    groups[kind] = panel.decisionRef;
  }
  const decisionRef = groups['prd-release-scope'];
  await advanceProjectReviewStage(repo, { ...scope, decisionRef });
  await confirmExpansion(repo, scope.workItemPath);
  await continueWith({ review: 'stage3_review', architecturePath });
  const applied = await technical();
  const resumed = await claimWorkshopContinuation(repo, previousReview);
  assert.deepEqual(resumed.source, applied.decisionRef);
  assert.equal(resumed.node, 'global-baseline//technical-plan');
  assert.equal(applied.decision, 'APPROVED');
  assert.equal(applied.userMessageRef, first.userMessageRef);
  assert.deepEqual(applied.inheritedFrom, first.decisionRef);
  assert.deepEqual(applied.selectionDetails, first.selectionDetails);
  const { record } = await readWorkshopHistory({ projectPath: repo, ...scope, recordId: applied.historyId });
  assert.equal(record.approvalSource, 'inherited');
  assert.equal(record.events.at(-1).approvalSource, 'inherited');
  const current = loadWork(repo, scope.workItemPath);
  const projection = listWorkshopCardReviews(repo, scope.workItemPath, current, current.stageId);
  assert.equal(projection.find(row => row.kind === 'technical-plan').approvalSource, 'inherited');
  assert.deepEqual((await readWork(repo, applied.decisionRef.path)).basis.prdDecisionRef, decisionRef);
  assert.deepEqual(await readFile(join(repo, architecturePath)), document);
  await advance(applied);
  // 上游全链重核通过后，原生产工作项无需改写或重置。
  assert.doesNotThrow(() => assertProductProjectReady(repo, consumer));
  assert.equal(loadWork(repo, scope.workItemPath).transitionHistory.at(-1).baselineReuse.bindingHash,
    consumer.productProjectRef.sha256);
  // 再次回退时只修改候选定义，技术方案正文与产品文档均保持不变。
  await reset('prd-release-scope');
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: (await confirm('prd-release-scope')).decisionRef });
  await confirmExpansion(repo, scope.workItemPath);
  goal.recommendationReason = '新版本优先使用离线缓存';
  await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
  assert.equal((await technical()).decision, 'PENDING');
});

/** 先冻结正式技术方案并绑定基础工程，重审后用原绑定核验完整的生产门禁。 */
async function boundProject(t, stack) {
  const fixture = await project(t, stack);
  const { repo, scope, advance } = fixture;
  const architecturePath = await put(repo, 'docs/architecture.md', stack === 'phaser' ? miningPlan : '离线处理待办。');
  /** 重审时依据同一份真实技术方案回读确认结果。 */
  const technical = () => callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  const { token } = await technical();
  await advance(await callStage3ReviewTool(repo, 'submit_stage3_review', { token, decision: 'APPROVED' }));
  const consumer = { workItemType: 'FOUNDATION', stack, projectId: loadWork(repo, scope.workItemPath).projectId };
  if (stack === 'phaser') bindGameArchitecture(repo, consumer, {});
  else bindProductProject(repo, consumer);
  return { ...fixture, technical, consumer };
}

test('游戏立项原稿重新签署后沿用已复核的产品、技术与生产绑定', async t => {
  const { repo, scope, workPath, reset, consumer } = await boundProject(t, 'phaser');
  const refs = loadWork(repo, workPath).gameStageRefs;
  const spec = await readWork(repo, refs[1].path);
  await reset(undefined);
  const card = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptText: '采矿' });
  const checked = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: card.token, decision: 'APPROVED' });
  assert.notEqual(checked.userMessageRef, spec.approval.userMessageRef);
  await putJson(repo, refs[1].path, { ...spec, approval: checked.approval, ...await projectGrillingFixture(repo, workPath, checked) });
  // 阶段 2、3 直接提交原有规格文件，原卡身份和签署引用必须仍然有效。
  for (const stage of [1, 2, 3]) {
    await advanceGameStage({ repo, workItem: workPath, specPath: refs[stage].path, loadWork });
    if (stage === 2) await confirmExpansion(repo, workPath);
  }
  assert.doesNotThrow(() => assertGameProjectBinding(repo, consumer));
});

test('产品规则先改稿再重审，只有基础工程可沿用原绑定，业务模块仍需核对新版', async t => {
  const { repo, workPath, scope, show, advance, technical, consumer, reset, confirm } = await boundProject(t, 'flutter');
  const path = 'docs/product.md';
  await put(repo, path, (await readFile(join(repo, path), 'utf8')).replace('## 核心规则与状态\n具体设计', '## 核心规则与状态\n完成任务奖励 10 积分。'));
  const stale = listWorkshopCardReviews(repo, workPath, loadWork(repo, workPath), 'requirements-scope', undefined, ['requirements-scope', 'global-baseline']);
  const row = stale.find(entry => entry.kind === 'prd-user-journey');
  const pending = await show('prd-user-journey', { recheck: { id: row.id, key: row.recheck.key } });
  assert.equal(pending.decision, 'PENDING');
  await callStage2ReviewTool(repo, 'submit_stage2_review', { token: pending.token, decision: 'APPROVED' });
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: (await show('prd-release-scope')).decisionRef });
  await confirmExpansion(repo, workPath);
  const kept = await technical();
  assert.equal(kept.decision, 'APPROVED');
  await advance(kept);
  assert.doesNotThrow(() => assertProductProjectReady(repo, consumer));
  assert.throws(() => assertProductProjectReady(repo, { ...consumer, workItemType: 'MODULE' }), /重新绑定/);
  // 同一个章节开始改变公共存档时，即使技术方案还是原稿，旧基础工程也不得继续放行。
  await reset('prd-user-journey');
  await put(repo, path, (await readFile(join(repo, path), 'utf8')).replace('完成任务奖励 10 积分。', '积分写入新增的共享存档字段。'));
  await confirm('prd-user-journey');
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: (await show('prd-release-scope')).decisionRef });
  await confirmExpansion(repo, workPath);
  await advance(await technical());
  assert.throws(() => assertProductProjectReady(repo, consumer), /重新绑定/);
});

test('仅改写盈利说明时沿用生产绑定，发布和已授权动作仍需本轮批准', async t => {
  const { repo, scope, reset, confirm, show, advance, technical, consumer } = await boundProject(t, 'flutter');
  await reset('monetization');
  await put(repo, 'docs/business.md', '本版所有功能均可免费使用。');
  await confirm('monetization');
  const { decisionRef } = await show('prd-release-scope');
  await advanceProjectReviewStage(repo, { ...scope, decisionRef });
  await confirmExpansion(repo, scope.workItemPath);
  await advance(await technical());
  assert.doesNotThrow(() => assertProductProjectReady(repo, consumer));
  assert.throws(() => assertProductProjectReady(repo, { ...consumer, workItemType: 'RELEASE' }), /重新绑定/);
  assert.throws(() => assertProductProjectReady(repo, { ...consumer, action: { approval: {} } }), /重新绑定/);
  // 新稿经重审可沿用旧生产绑定，但确认后再改动文件仍会使上游失效。
  await put(repo, 'docs/business.md', '又一次未确认的改写');
  assert.throws(() => assertProductProjectReady(repo, consumer), /阶段 2/);
});

test('游戏盈利说明改写后重新提交实际规格，GDD、试玩和技术方案未变时保留原绑定', async t => {
  const { repo, workPath, reset, confirm, show, advance, technical, consumer } = await boundProject(t, 'phaser');
  const specPath = loadWork(repo, workPath).gameStageRefs[2].path;
  const spec = await readWork(repo, specPath);
  await reset('monetization');
  await put(repo, 'docs/business.md', '本版可免费游玩全部矿区。');
  spec.monetizationReview = (await confirm('monetization')).approval;
  for (const kind of Object.keys(spec.gddReviews)) spec.gddReviews[kind] = (await show(kind)).approval;
  spec.approval = (await show('core-loop', { briefPath: undefined, briefText: '试玩采矿', prototypePath: 'prototype.html' })).approval;
  await putJson(repo, specPath, spec);
  await advanceGameStage({ repo, workItem: workPath, specPath, loadWork });
  await confirmExpansion(repo, workPath);
  await advance(await technical());
  assert.doesNotThrow(() => assertGameProjectBinding(repo, consumer));
});

test('仅语言变化也会阻止正文未变的产品分组继承和原生产绑定沿用', async t => {
  const { repo, scope, reset, confirm, show, advance, technical, consumer } = await boundProject(t, 'flutter');
  await reset('monetization');
  await confirm('monetization', { languages: ['en'], defaultLanguage: 'en', allowLanguageSwitch: false });
  for (const kind of ['prd-positioning', 'prd-user-journey', 'prd-release-scope']) await confirm(kind);
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: (await show('prd-release-scope')).decisionRef });
  await confirmExpansion(repo, scope.workItemPath);
  await advance(await technical());
  assert.throws(() => assertProductProjectReady(repo, consumer), /重新绑定/);
});

for (const change of ['正文变化', '新增原型', '原依据缺失', '原批准缺失', '显式重审']) {
  test(change + '时同轮下游定稿必须重新确认', async t => {
    const { repo, reset, confirm, show, original } = await project(t);
    await reset('prd-positioning');
    const kind = 'prd-release-scope';
    const fields = {};
    if (change === '正文变化') {
      const path = 'docs/product.md';
      await put(repo, path, (await readFile(join(repo, path), 'utf8')).replace('## 验证证据与验收', '## 验证证据与验收\n新增离线验收。'));
    }
    if (change === '新增原型') fields.prototypePath = await put(repo, 'prototype.html', prototypeHtml);
    if (change === '原依据缺失') await rm(join(repo, original['prd-positioning'].reviewRef.path));
    if (change === '原批准缺失') await rm(join(repo, original[kind].reviewRef.path));
    await confirm('prd-positioning');
    if (change === '显式重审') await reset(kind);
    const pending = await show(kind, fields);
    assert.equal(pending.decision, 'PENDING');
    assert.ok(pending.token);
    assert.equal(pending.userMessageRef, undefined);
    assert.equal((await show(kind, change === '新增原型' ? fields : {})).decision, 'PENDING');
  });
}
