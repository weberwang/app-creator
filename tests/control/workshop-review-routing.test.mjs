import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { callStage5ReviewTool, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation, prepareWorkshopContinuation, restoreWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { allowWorkshopEditorHandoff } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';

/** 审阅令牌全部写入当前测试项目，避免与已运行插件共享状态。 */
async function fixture(t, type) {
  const result = await createFixture({ type });
  for (const name of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR', 'STAGE5_REVIEW_TOKENS_DIR',
    'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const previous = process.env[name];
    process.env[name] = join(result.repo, name);
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  t.after(() => rm(result.repo, { recursive: true, force: true }));
  return result;
}

test('非游戏项目逐项确认 PRD，用户价值审阅通过后才冻结定稿', async (t) => {
  const { repo, workPath } = await fixture(t, 'PROJECT');
  const conceptPath = await put(repo, 'proposal/concept.md', '目标用户与关键使用场景');
  const sections = new Map([
    ['prd-positioning', ['产品定位与用户目标', '项目负责人希望及时知道待确认的变更。']],
    ['prd-user-journey', ['完整用户流程', '变更进入待办，负责人查看差异并作出决定。']],
    ['prd-rules', ['核心规则与状态', '申请从待确认进入同意或退回。']],
    ['prd-capabilities', ['功能与依赖', '复用已有变更记录展示受影响的字段。']],
    ['prd-experience', ['体验表达', '待办中优先显示需要负责人处理的记录。']],
    ['prd-release-scope', ['首版范围与产品决定', '首版支持单负责人处理。']],
    ['prd-acceptance', ['验证证据与验收', '给定一条待确认申请，可直接查看差异并处理。']],
  ]);
  const finalKind = 'prd-user-value';
  const document = [...sections.values(), ['用户问题与产品价值', '在待办直接展示变更差异，负责人可以在同一次操作完成判断，无需逐条查记录。']]
    .map(([title, paragraph]) => `## ${title}\n\n${paragraph}`).join('\n\n');
  const briefPath = await put(repo, 'proposal/requirements.md', document);
  const architecturePath = await put(repo, 'proposal/architecture.md', '接口与模块状态所有权');
  const scope = { workItemPath: workPath };
  const concept = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptPath });
  const decision = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: concept.token, decision: 'APPROVED' });
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: { ...decision.decisionRef, sha256: '0'.repeat(64) } }), /审阅决定/);
  assert.equal((await advanceProjectReviewStage(repo, { ...scope, decisionRef: decision.decisionRef })).stageId, 'requirements-scope');
  assert.equal((await advanceProjectReviewStage(repo, { ...scope, decisionRef: decision.decisionRef })).changed, false);
  /** 各项通过插件应用卡提交，防止测试直接伪造批准凭据。 */
  const show = (kind) => callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, briefPath, kind });
  /** 使用对应章节当前轮次令牌登记决定。 */
  const approve = (snapshot) => callStage2ReviewTool(repo, 'submit_stage2_review', { token: snapshot.token, decision: 'APPROVED' });
  await assert.rejects(show(finalKind), /前七项/);
  await assert.rejects(show('gdd-positioning'), /PRD/);
  for (const [kind, [title]] of sections) {
    const snapshot = await show(kind);
    assert.equal(snapshot.reviewLabel, title);
    const reviewed = await approve(snapshot);
    await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: reviewed.decisionRef }), /审阅决定/);
  }
  const final = await show(finalKind);
  assert.match(final.reviewText, /负责人可以在同一次操作完成判断/u);
  const rejected = await callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: final.token, decision: 'REJECTED', feedback: '一起讨论如何让负责人判断哪些记录值得优先处理',
  });
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: rejected.decisionRef }), /审阅决定/);
  const revision = `${document}\n待办还应显示变更影响，负责人能按影响选择先处理哪条。`;
  await put(repo, briefPath, revision);
  const scopeDecision = await approve(await show(finalKind));
  await put(repo, briefPath, `${revision}\n此临时补充尚未确认。`);
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: scopeDecision.decisionRef }), /审阅决定/);
  await put(repo, briefPath, revision);
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: scopeDecision.decisionRef });
  const technical = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  assert.equal(technical.templateVersion, undefined);
  const techDecision = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: technical.token, decision: 'APPROVED' });
  await put(repo, briefPath, `${revision}\n新范围待讨论。`);
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: techDecision.decisionRef }), /已确认的 PRD 内容已变化/);
  await put(repo, briefPath, revision);
  assert.equal((await advanceProjectReviewStage(repo, { ...scope, decisionRef: techDecision.decisionRef })).state, 'COMPLETE');
  assert.deepEqual(readAppWorkshop(repo, scope).current.completedStageIds, ['commercial-initiation', 'requirements-scope', 'global-baseline']);
});

test('正式基线选稿返修沿用同一节点，下一卡确认打开后才结束等待', async (t) => {
  const { repo, workPath } = await fixture(t, 'FOUNDATION');
  const work = await readWork(repo, workPath);
  await putJson(repo, workPath, { ...work, globalState: 'PROPOSAL' });
  const draft = await put(repo, 'proposal/target.md', '当前全局代表稿说明');
  const manifestPath = 'proposal/baseline.json';
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: '4', kind: 'global-visual-baseline',
    reviewId: 'foundation', title: '正式全局视觉基线', mode: 'select-one',
    items: [{ id: 'selected', title: '当前代表方案', artifacts: [await frozenReview(repo, draft)] }] };
  const args = { workItemPath: workPath, manifestPath };
  await putJson(repo, manifestPath, manifest);
  const shown = await callStage5ReviewTool(repo, 'show_workflow_evidence_review', args);
  const submitted = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: shown.token, decision: 'REJECTED', feedback: '调整视觉层级' });
  const wrapped = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: submitted });
  const { projectPath, workItemPath, requestId, message } = wrapped.structuredContent.workshopContinuation;
  assert.match(message, /正式全局视觉基线.*需要修改/u);
  assert.match(message, /调整视觉层级/u);
  assert.doesNotMatch(message, /\.workflow-control|\.json|projectPath|\$app-creator-workshop/u);
  const restoredFromEditor = await prepareWorkshopContinuation({ snapshot: submitted, scope: { view: 'stage5-review.html' } },
    wrapped.structuredContent.handoffText, () => true);
  assert.equal(restoredFromEditor.requestId, requestId);
  const restored = restoreWorkshopContinuation('show_workflow_evidence_review', { structuredContent: submitted });
  assert.equal(restored.structuredContent.workshopContinuation.requestId, requestId);
  const id = { projectPath, workItemPath, requestId };
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId });
  assert.equal(claim.intent, 'revise');
  assert.deepEqual(claim.source, submitted.decisionRef);
  await putJson(repo, manifestPath, { ...manifest, title: '已修改的全局视觉基线' });
  const revision = await callStage5ReviewTool(repo, 'show_workflow_evidence_review', args);
  const previous = { workItemPath, requestId, claimId: claim.claimId };
  const response = await attachWorkshopContinuationReceipt(repo, 'show_workflow_evidence_review', args, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: revision });
  const receipt = response.structuredContent.continuationReceipt;
  assert.equal((await callWorkshopContinuation('read_workshop_continuation', id)).status, 'review-ready');
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', receipt)).status, 'opened');
});

test('纯返修无账本，风格专项只保存授权的执行参数', async (t) => {
  const { repo, workPath } = await fixture(t, 'FOUNDATION');
  const output = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: {
    projectPath: repo, workItemPath: workPath, title: '球员材质', decision: 'REJECTED', feedbackOnly: true, feedback: '调整纹理',
  } });
  assert.match(output.structuredContent.handoffText, /调整纹理.*重新送审/su);
  const ledger = join(process.env.WORKSHOP_CONTINUATION_STATE_DIR, 'continuations.json');
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });
  const proposal = { path: 'proposal/styles.json', sha256: 'a'.repeat(64) };
  const snapshot = { projectPath: repo, workItemPath: workPath, reviewRef: proposal, decision: 'PENDING' };
  const selection = JSON.stringify({ action: 'stage4-online-reference', projectPath: repo, workItemPath: workPath,
    proposalPath: proposal.path, proposalSha256: proposal.sha256, styleId: 'current-style' });
  const text = `$app-creator-workshop:app-workflow-control 请按「卡片按需联网」处理 stage4-online-reference，只查当前方案缺口和相关参考，将结果更新后重新展示同阶段审阅卡，不自动确认或出稿。当前选择 ${selection}`;
  const scope = { view: 'stage4-style-review.html', projectPath: repo };
  const record = await prepareWorkshopContinuation({ scope, snapshot }, text, allowWorkshopEditorHandoff);
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId: record.requestId });
  assert.deepEqual(claim.payload, { action: 'stage4-online-reference', context: {
    proposalPath: proposal.path, proposalSha256: proposal.sha256, styleId: 'current-style',
  } });
  assert.doesNotMatch(await readFile(ledger, 'utf8'), /当前选择|调整纹理|"instruction"|"summary"/u);
});

test('Figma 原生交接可引用结构证据整组送审', async (t) => {
  const { repo, workPath } = await fixture(t, 'PAGE');
  const work = await readWork(repo, workPath);
  await putJson(repo, workPath, { ...work, globalState: 'PROPOSAL', visual: { ...work.visual, stage: 'V3' } });
  const structure = await put(repo, 'proposal/figma-handoff.md', '组件与原生布局交接');
  const manifestPath = 'proposal/handoff.json';
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V3', kind: 'native-handoff',
    reviewId: 'native-structure', title: '原生交接', mode: 'all', items: [{ id: 'structure', title: '组件结构' }] };
  const show = () => callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
  await putJson(repo, manifestPath, manifest);
  await assert.rejects(show(), /引用实际结构/);
  manifest.items[0].artifacts = [await frozenReview(repo, structure)];
  await putJson(repo, manifestPath, manifest);
  assert.equal((await show()).kind, 'native-handoff');
});
