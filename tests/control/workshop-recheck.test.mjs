import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

test('阶段重审拒绝错误凭据和已丢失的材料，不提前回退工作项', async (t) => {
  const { repo, workItemPath, session, review, reopen, conceptPath } = await project(t);
  const before = await readWork(repo, workItemPath);
  await put(repo, conceptPath, '用户协作处理待办。');
  const changed = await review(1, 'concept');
  assert.equal(changed.recheck.returnRequired, true);
  assert.ok(changed.recheck.key);
  const other = { ...session, snapshot: { current: { projectId: 'other-project' } } };
  await assert.rejects(reopen(changed, changed.recheck.key, other), WorkflowError);
  await assert.rejects(reopen(changed, 'f'.repeat(64)), WorkflowError);
  await rm(join(repo, conceptPath));
  const missing = await review(1, 'concept');
  assert.ok(missing.recheck.message);
  assert.equal(missing.recheck.key, undefined);
  await assert.rejects(reopen(changed), WorkflowError);
  assert.deepEqual(await readWork(repo, workItemPath), before);
});

test('已打开的待审卡也必须在提交确认前复查上游', async (t) => {
  const { repo, scope, review, approve, conceptPath } = await project(t);
  const card = await callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, kind: 'monetization', briefText: '付费下载。' });
  await put(repo, conceptPath, '调整后的立项。');
  const blocked = await review(2, 'monetization');
  assert.equal(blocked.recheck.upstreamStageId, stages[0]);
  assert.equal(blocked.openable, false);
  await assert.rejects(approve(2, card, 'paid-download'), /上游/);
});

test('当前阶段直接重审保持工作项不变，并在提交时再次核验依据', async (t) => {
  const { repo, workItemPath, review, reopen, approve } = await project(t);
  const path = await put(repo, 'business.md', '下载前一次付费。');
  await approveMonetization(repo, workItemPath, path, 'paid-download');
  const before = await readWork(repo, workItemPath);
  await put(repo, path, '按次付费。');
  const stale = await review(2, 'monetization');
  assert.ok(stale.recheck?.key);
  assert.ok(!stale.recheck.returnRequired);
  const card = await reopen(stale);
  assert.equal(card.reviewText, '按次付费。');
  assert.deepEqual(await readWork(repo, workItemPath), before);
  // 用户阅读期间材料再次变化，此前打开的卡片不能批准更新后的版本。
  await put(repo, path, '本版免费。');
  await assert.rejects(approve(2, card, 'paid-download'), WorkflowError);
  assert.ok((await review(2, 'monetization')).recheck?.key);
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
  /** 沿用必须已经落盘，只读查询不能代替自动恢复触发送审。 */
  function readGroup(kind) {
    return callStage2ReviewTool(repo, 'read_stage2_review', { ...scope, kind, briefPath,
      ...(kind === groups.at(-1) && { prototypePath }) });
  }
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
  return { ...fixture, business, brief, briefPath, architecturePath, approvals, readGroup, original };
}

/** 沿用会生成绑定新依据的决定，但不能伪造新的用户确认。 */
function assertInherited(current, previous) {
  assert.equal(current.decision, 'APPROVED');
  assert.equal(current.token, undefined);
  assert.ok(previous.userMessageRef);
  assert.equal(current.userMessageRef, previous.userMessageRef);
  assert.deepEqual(current.inheritedFrom, previous.decisionRef);
  assert.notDeepEqual(current.decisionRef, previous.decisionRef);
}

test('完成后只改盈利说明，模式和语言不变时自动沿用 PRD、原型及技术方案，旧决定不能再次放行', async (t) => {
  const { repo, workItemPath, scope, review, reopen, approve, business, architecturePath, approvals, readGroup, original }
    = await completedProject(t);

  // 唯一的内容变化发生在上游，后续材料均未改动。
  await put(repo, business, '首次下载时付费，以后免费更新。');
  const blocked = await review(3, 'technical-plan');
  assert.equal(blocked.recheck.upstreamStageId, stages[1]);
  assert.equal(blocked.recheck.key, undefined);
  const stale = await review(2, 'monetization');
  assert.equal(stale.recheck.returnRequired, true);
  assert.ok(stale.recheck.key);
  const renewed = await reopen(stale);
  assert.match(renewed.reviewText, /免费更新/);
  await assert.rejects(reopen(stale), WorkflowError);
  assert.equal((await review(2, 'monetization')).decision, 'PENDING');
  assert.equal(readAppWorkshop(repo, { workItemPath }).stages[2].status, 'pending');
  assert.equal((await review(3, 'technical-plan')).decision, 'APPROVED');
  assert.equal((await review(2, groups[0])).recheck.upstreamReviewId, stale.id);
  const choice = await approve(2, renewed, 'paid-download');
  const { record } = await readWorkshopHistory({ ...scope, recordId: stale.historyId });
  assert.equal(record.decision, 'APPROVED');
  assert.equal(record.current, false);
  assert.equal(record.content.reviewText, '下载前一次付费。');
  assert.deepEqual(record.content.selectionDetails, chineseOnly);
  await assert.rejects(advanceProjectReviewStage(repo, { workItemPath, decisionRef: approvals[groups[2]].decisionRef }), WorkflowError);
  const sections = {};
  for (const kind of groups) {
    const card = await readGroup(kind);
    assertInherited(card, approvals[kind]);
    const saved = await readWork(repo, card.decisionRef.path);
    assert.deepEqual(saved.basis.monetizationRef, choice.decisionRef);
    if (kind === groups.at(-1)) {
      assert.deepEqual(card.prototypeRef, approvals[kind].prototypeRef);
      assert.deepEqual(saved.basis.sectionDecisions, sections);
    }
    sections[kind] = card.decisionRef;
  }
  const decisionRef = sections[groups[2]];
  await advanceProjectReviewStage(repo, { workItemPath, decisionRef });
  assert.equal(readAppWorkshop(repo, { workItemPath }).stages[2].status, 'current');
  await assert.rejects(advanceProjectReviewStage(repo, { workItemPath, decisionRef: original.decisionRef }), WorkflowError);
  const replacement = await callStage3ReviewTool(repo, 'read_stage3_review', { ...scope, architecturePath });
  assertInherited(replacement, original);
  assert.deepEqual(replacement.reviewRef, original.reviewRef);
  assert.deepEqual((await readWork(repo, replacement.decisionRef.path)).basis.prdDecisionRef, decisionRef);
  await advanceProjectReviewStage(repo, { workItemPath, decisionRef: replacement.decisionRef });
  const completed = await readWork(repo, workItemPath);
  assert.equal(completed.globalState, 'COMPLETE');
  assert.equal(inspectProductStage(repo, completed, 3), true);
});

for (const changeFinal of [false, true]) {
  test(changeFinal ? '定位和验收同时变化时，定稿仍须人工确认' : '只改 PRD 定位时，未变的流程和定稿免审并绑定新全文', async (t) => {
    const { repo, workItemPath, brief, briefPath, review, reopen, approve, approvals, readGroup } = await completedProject(t);
    const [position, journey, final] = groups;
    let updated = brief.replace('处理待办。', '按优先级处理待办。');
    if (changeFinal) updated = updated.replace('## 验证证据与验收\n\n具体方案。', '## 验证证据与验收\n\n验证优先级排序。');
    await put(repo, briefPath, updated);
    const card = await reopen(await review(2, position));
    assert.match(card.reviewText, /按优先级处理待办/);
    const confirmed = await approve(2, card);
    assert.notEqual(confirmed.userMessageRef, approvals[position].userMessageRef);
    await confirmExpansion(repo, workItemPath);
    const unchanged = await readGroup(journey);
    assert.equal(unchanged.decision, 'APPROVED');
    assert.equal(unchanged.userMessageRef, approvals[journey].userMessageRef);
    let frozen;
    if (changeFinal) {
      const pending = await reopen(await review(2, final));
      assert.match(pending.reviewText, /验证优先级排序/);
      frozen = await approve(2, pending);
      assert.notEqual(frozen.userMessageRef, approvals[final].userMessageRef);
      assert.equal(frozen.inheritedFrom, undefined);
    } else {
      frozen = await readGroup(final);
      assertInherited(frozen, approvals[final]);
    }
    // 定稿只展示末组章节，但签署的文件摘要和前置决定必须覆盖本轮完整 PRD。
    const saved = await readWork(repo, frozen.decisionRef.path);
    assert.deepEqual(saved.reviewRef, { path: briefPath, sha256: createHash('sha256').update(updated).digest('hex') });
    assert.deepEqual(saved.targetRef, approvals[final].prototypeRef);
    assert.deepEqual(saved.basis.sectionDecisions, { [position]: confirmed.decisionRef, [journey]: unchanged.decisionRef });
  });
}
