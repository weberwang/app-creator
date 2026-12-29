import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { inspectProductStage } from '../../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { pendingReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/workshop-pending-review.mjs';
import { createFixture, projectGrillingFixture, put, readWork } from './controller-fixture.mjs';
import { approveMonetization, chineseOnly, prdSections, prototypeHtml, scopeFixture } from './stage2-gdd-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';

/** 三个阶段都通过正式工具提交，便于校验重审后实际冻结的决定和历史。 */
const stages = ['commercial-initiation', 'requirements-scope', 'global-baseline'];
const tools = [callStage1ConceptReviewTool, callStage2ReviewTool, callStage3ReviewTool];
const groups = ['prd-positioning', 'prd-user-journey', 'prd-release-scope'];

/** 创建已确认立项的临时项目，隔离所有令牌并复用工坊的重审入口。 */
async function project(t) {
  const { repo, workPath: workItemPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const key of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR']) {
    const previous = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const scope = { projectPath: repo, workItemPath };
  const session = { scope: { view: 'project-workshop.html', projectPath: repo },
    snapshot: { current: await readWork(repo, workItemPath) } };
  /** 仅读取工坊展示给用户的审阅标识和操作状态。 */
  async function review(stage, kind) {
    const { reviews } = await readAppWorkshopStage(repo, { workItemPath, stageId: stages[stage - 1] });
    const row = reviews.find((item) => item.kind === kind);
    assert.ok(row, '缺少阶段审阅项 ' + kind);
    return row;
  }
  /** 模拟宿主分派，参数和令牌均由真实阶段工具校验。 */
  async function dispatch(name, args, signal) {
    const tool = tools[Number(name.match(/^show_stage([123])/)[1]) - 1];
    return { structuredContent: await tool(repo, name, args, signal), _meta: { ui: { resourceUri: name } } };
  }
  /** 重审请求不传文件路径、原文或旧决定。 */
  async function reopen(row, recheckKey = row.recheck.key, owner = session) {
    const { snapshot } = await pendingReviewSnapshot(owner, { ...scope, reviewId: row.id, recheckKey }, undefined, dispatch);
    assert.equal(snapshot.decision, 'PENDING');
    assert.ok(snapshot.token);
    assert.notEqual(snapshot.historyId, row.historyId);
    return snapshot;
  }
  /** 从实际卡片提交测试决定，不直接改动项目状态。 */
  async function approve(stage, card, selectedId) {
    const name = ['submit_stage1_concept_review', 'submit_stage2_review', 'submit_stage3_review'][stage - 1];
    return tools[stage - 1](repo, name, { token: card.token, decision: 'APPROVED',
      ...(selectedId && { selectedId }), ...(card.reviewKind === 'monetization' && { selectionDetails: chineseOnly }) });
  }
  const conceptPath = await put(repo, 'concept.md', '用户处理待办。');
  const concept = await approve(1, await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptPath }));
  await advanceProjectReviewStage(repo, { workItemPath, decisionRef: concept.decisionRef,
    ...await projectGrillingFixture(repo, workItemPath, concept) });
  return { repo, workItemPath, scope, session, review, reopen, approve, conceptPath };
}

test('同路径编辑沿用原审批，材料缺失时仍拒绝伪造的重审入口', async t => {
  const { repo, workItemPath, review, reopen, conceptPath } = await project(t);
  const before = await readWork(repo, workItemPath);
  const original = await review(1, 'concept');
  await put(repo, conceptPath, '用户协作处理待办。');
  const changed = await review(1, 'concept');
  assert.equal(changed.decision, 'APPROVED');
  assert.equal(changed.historyId, original.historyId);
  assert.equal(changed.recheck, undefined);
  await assert.rejects(reopen(changed, 'wrong-entry'), WorkflowError);
  await rm(join(repo, conceptPath));
  assert.equal(inspectProductStage(repo, before, 1), false);
  await assert.rejects(reopen(changed, 'wrong-entry'), WorkflowError);
  assert.deepEqual(await readWork(repo, workItemPath), before);
});

test('已打开的待审卡在上游文案编辑后仍能提交', async t => {
  const { repo, scope, review, approve, conceptPath } = await project(t);
  const card = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind: 'monetization', briefText: '付费下载。' });
  await put(repo, conceptPath, '调整后的立项。');
  assert.equal((await review(2, 'monetization')).recheck, undefined);
  assert.equal((await approve(2, card, 'paid-download')).decision, 'APPROVED');
});

test('同路径更新盈利说明时继续引用原卡片和原决定', async t => {
  const { repo, workItemPath, scope, review } = await project(t);
  const briefPath = await put(repo, 'business.md', '下载前一次付费。');
  await approveMonetization(repo, workItemPath, briefPath, 'paid-download');
  const original = await review(2, 'monetization');
  await put(repo, briefPath, '付费下载后可以免费更新。');
  const current = await review(2, 'monetization');
  assert.equal(current.recheck, undefined);
  assert.equal(current.historyId, original.historyId);
  const card = await callStage2ReviewTool(repo, 'read_stage2_review', { ...scope, kind: 'monetization', briefPath });
  assert.match(card.reviewText, /免费更新/);
  assert.equal(card.decision, 'APPROVED');
});

/** 通过正式审阅和推进流程冻结非游戏项目，保留原确认用于核对沿用来源。 */
async function completedProject(t) {
  const fixture = await project(t);
  const { repo, workItemPath, scope, approve } = fixture;
  const business = await put(repo, 'business.md', '下载前一次付费。');
  await approveMonetization(repo, workItemPath, business, 'paid-download');
  await put(repo, 'flow.drawio', '<mxfile><diagram>流程</diagram></mxfile>');
  await put(repo, 'flow.png', syntheticDesignPng('流程', 6, 6));
  const diagram = '\n\n[审阅图源文件](flow.drawio)\n[审阅图预览](flow.png)';
  const chapters = prdSections.map(([kind, title]) => '## ' + title + '\n\n具体方案。' + (kind === 'prd-user-journey' ? diagram
    : kind === 'prd-release-scope' ? '\n\n' + scopeFixture('paid-download') : ''));
  const brief = [...chapters, '## 用户问题与产品价值\n\n处理待办。'].join('\n\n');
  const briefPath = await put(repo, 'requirements.md', brief);
  const prototypePath = await put(repo, 'prototype.html', prototypeHtml);
  const approvals = {};
  for (const kind of groups) {
    const final = kind === groups.at(-1);
    const card = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind, briefPath, ...(final && { prototypePath }) });
    approvals[kind] = await approve(2, card);
    if (kind === 'prd-positioning') await confirmExpansion(repo, workItemPath);
    if (final) await advanceProjectReviewStage(repo, { workItemPath, decisionRef: approvals[kind].decisionRef });
  }
  const architecturePath = await put(repo, 'architecture.md', '接口与状态。' + diagram);
  const technical = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  const original = await approve(3, technical);
  await advanceProjectReviewStage(repo, { workItemPath, decisionRef: original.decisionRef });
  assert.equal((await readWork(repo, workItemPath)).globalState, 'COMPLETE');
  return { ...fixture, business, brief, briefPath, approvals, original };
}

test('完成后只改盈利说明，PRD、原型及技术方案沿用原决定，历史仍展示原稿', async t => {
  const { repo, workItemPath, scope, review, business, approvals, original } = await completedProject(t);
  const previous = await review(2, 'monetization');
  await put(repo, business, '首次下载时付费，以后免费更新。');
  const { record } = await readWorkshopHistory({ ...scope, recordId: previous.historyId });
  assert.equal(record.decision, 'APPROVED');
  assert.equal(record.current, true);
  assert.equal(record.content.reviewText, '下载前一次付费。');
  assert.deepEqual(record.content.selectionDetails, chineseOnly);
  for (const kind of groups) assert.equal((await review(2, kind)).reviewPath, approvals[kind].decisionRef.path);
  assert.equal((await review(3, 'technical-plan')).reviewPath, original.decisionRef.path);
  const completed = await readWork(repo, workItemPath);
  assert.equal(completed.globalState, 'COMPLETE');
  assert.equal(inspectProductStage(repo, completed, 3), true);
});

for (const changeFinal of [false, true]) {
  test(changeFinal ? '定位和验收同时编辑后仍沿用同路径决定' : '只改 PRD 定位时所有分组继续沿用原决定', async t => {
    const { repo, workItemPath, brief, briefPath, review, approvals } = await completedProject(t);
    let updated = brief.replace('处理待办。', '按优先级处理待办。');
    if (changeFinal) updated = updated.replace('## 验证证据与验收\n\n具体方案。', '## 验证证据与验收\n\n验证优先级排序。');
    await put(repo, briefPath, updated);
    for (const kind of groups) {
      const current = await review(2, kind);
      assert.equal(current.decision, 'APPROVED');
      assert.equal(current.reviewPath, approvals[kind].decisionRef.path);
      assert.equal(current.recheck, undefined);
    }
    assert.deepEqual(readAppWorkshop(repo, { workItemPath }).current.completedStageIds, stages);
    const saved = await readWork(repo, approvals[groups[2]].decisionRef.path);
    assert.deepEqual(saved.reviewRef, { path: briefPath });
    assert.deepEqual(saved.targetRef, approvals[groups[2]].prototypeRef);
  });
}
