import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { claimWorkshopContinuation, registerWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { advanceProjectReviewStage, listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { listWorkshopCardReviews } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { assertProductProjectReady, bindProductProject } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { reviewRecheck } from '../../skills/app-workflow-control/scripts/runtime/workshop-recheck.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { put, putJson, readWork } from './controller-fixture.mjs';
import { chineseOnly, prototypeHtml } from './stage2-gdd-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';

/** 从真实已冻结的 PRD 退回指定卡片，所有令牌、记录和测试稿均由临时项目隔离。 */
async function project(t) {
  const fixture = await routeFixture(t);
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
    await withWorkshopMcp(repo, async raw => {
      const args = { projectPath: repo, ...scope, ...fields, previousReview };
      const wrong = await raw('show_app_workshop', { ...args, previousReview: { ...previousReview, claimId: randomUUID() } });
      assert.equal(wrong.isError, true);
      assert.match(wrong.content[0].text, /领取凭据/);
      assert.ok(!rows().find(row => row.kind === (fields.kind ?? 'technical-plan'))?.currentDecision);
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
  goal.recommendationReason = '新版本优先使用离线缓存';
  await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
  assert.equal((await technical()).decision, 'PENDING');
});

test('仅语言变化也会阻止正文未变的产品分组继承', async t => {
  const { reset, confirm, show } = await project(t);
  await reset('monetization');
  await confirm('monetization', { languages: ['en'], defaultLanguage: 'en', allowLanguageSwitch: false });
  for (const kind of ['prd-positioning', 'prd-user-journey']) assert.equal((await show(kind)).decision, 'PENDING');
});

for (const change of ['正文变化', '新增原型', '原依据缺失', '原批准缺失', '显式重审']) {
  test(change + '时同轮下游定稿必须重新确认', async t => {
    const { repo, workPath, reset, confirm, show, original, rows } = await project(t);
    await reset('prd-positioning');
    await confirm('prd-positioning');
    const kind = 'prd-release-scope';
    const fields = {};
    if (change === '正文变化') {
      const path = 'docs/product.md';
      await put(repo, path, (await readFile(join(repo, path), 'utf8')).replace('## 验证证据与验收', '## 验证证据与验收\n新增离线验收。'));
    }
    if (change === '新增原型') fields.prototypePath = await put(repo, 'prototype.html', prototypeHtml);
    if (change === '原依据缺失') await rm(join(repo, original['prd-positioning'].reviewRef.path));
    if (change === '原批准缺失') await rm(join(repo, original[kind].reviewRef.path));
    if (change === '显式重审') {
      const siblings = rows().filter(row => row.phaseId === 'requirements-scope');
      const selected = siblings.find(row => row.kind === kind);
      const { key } = reviewRecheck(repo, loadWork(repo, workPath), workPath, selected, siblings);
      assert.ok(key);
      fields.recheck = { id: selected.id, key };
    }
    const pending = await show(kind, fields);
    assert.equal(pending.decision, 'PENDING');
    assert.ok(pending.token);
    assert.equal(pending.userMessageRef, undefined);
    assert.equal((await show(kind, change === '新增原型' ? fields : {})).decision, 'PENDING');
  });
}
