import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { initializeWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation, prepareWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { allowWorkshopEditorHandoff } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { completePackagingCheck, frozenReview, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';

test('平台候选卡绑定当前导出、构建证据和同项目工作项', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'release-card-'));
  const prior = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const priorState = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  const previews = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(repo, 'previews');
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = join(repo, 'handoffs');
  t.after(async () => {
    if (previews === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previews;
    if (prior === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = prior;
    if (priorState === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR;
    else process.env.WORKSHOP_CONTINUATION_STATE_DIR = priorState;
    await rm(repo, { recursive: true, force: true });
  });
  const workItemPath = (await initializeWork({ repo, args: { id: 'release', type: 'RELEASE', stack: 'flutter', objective: '平台准备' } })).metadata.workItemPath;
  const call = (name, args = {}) => callAppWorkshopTool(name, { projectPath: repo, workItemPath, ...args });
  const platformId = 'youtube-playables';
  const current = async () => (await call('read_app_workshop_stage', { stageId: 'release' })).platformRelease.platforms.find(({ id }) => id === platformId);
  await writeFile(join(repo, 'thumbnail.png'), syntheticDesignPng('缩略图', 32, 32));
  await writeFile(join(repo, 'sdk.txt'), 'SDK 配置');
  await writeFile(join(repo, 'build.txt'), '构建证据');
  await mkdir(join(repo, 'dist'));
  await writeFile(join(repo, 'dist/candidate.zip'), Buffer.from('504b03040000', 'hex'));
  let state = await current();
  // 一键任务经聊天领取，失败回到同一平台的重试入口，不能凭回执解除导出限制。
  const context = { projectPath: repo, workItemPath, platformId };
  const run = { ...context, revision: state.revision, action: 'run-packaging', packagingTasks: ['cleanup', 'compression'] };
  const task = await call('request_platform_release_action', run);
  const response = await attachWorkshopContinuation('request_platform_release_action', run, { structuredContent: task });
  const continuation = response.structuredContent.workshopContinuation;
  assert.match(continuation.message, /执行缺少记录的清理或压缩/u);
  const execution = { requestId: continuation.requestId, claimId: randomUUID(), workItemPath };
  const claimed = await callWorkshopContinuation('claim_workshop_continuation', { projectPath: repo, ...execution });
  assert.deepEqual(call('read_platform_release_request', claimed.payload).request.packagingTasks, run.packagingTasks);
  await call('record_platform_release_action', { ...claimed.payload, status: 'failed', detail: '资源尚未就绪' });
  const failed = await attachWorkshopContinuationReceipt(repo, 'show_app_workshop', context, execution,
    { _meta: { ui: { resourceUri: 'ui://app-workshop/v5/project-workshop.html' } }, structuredContent: await call('show_app_workshop') });
  assert.equal(failed.structuredContent.editorSelection.platformRequestId, task.requestId);
  await callWorkshopContinuation('ack_workshop_continuation_opened', failed.structuredContent.continuationReceipt);
  state = await current();
  assert.ok(state.readiness.debug.missing.includes('项目清理缺少成功记录'));
  await completePackagingCheck(repo, call, platformId, state.revision);
  state = await current();
  for (const material of state.materials.filter(({ required }) => required)) {
    await call('save_platform_release', { platformId, revision: state.revision, section: 'material', itemId: material.id,
      value: material.kind === 'image' ? 'thumbnail.png' : '示例资料' });
    state = await current();
  }
  for (const [itemId, value] of [['output-directory', 'dist'], ['web-entry', 'index.html']]) {
    await call('save_platform_release', { platformId, revision: state.revision, section: 'field', mode: 'debug', itemId, value });
    state = await current();
  }
  const sdk = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'check-sdk' });
  const sdkResponse = await attachWorkshopContinuation('request_platform_release_action', { ...context, action: 'check-sdk' }, { structuredContent: sdk });
  const { requestId, message } = sdkResponse.structuredContent.workshopContinuation;
  assert.match(message, /检查平台 SDK/u);
  // 重开总览时从后端待办恢复同一交接，不重复创建 SDK 任务，回填后不再接受原文。
  const originalMessage = (await current()).requests.find(({ id }) => id === sdk.requestId).message;
  const session = { snapshot: await call('show_app_workshop'), scope: { view: 'project-workshop.html', projectPath: repo } };
  const retry = await prepareWorkshopContinuation(session, originalMessage, allowWorkshopEditorHandoff);
  assert.equal(retry.requestId, requestId);
  assert.doesNotMatch(retry.message, /read_platform_release_request|projectPath/);
  assert.doesNotMatch(message, /\.workflow-control|projectPath|\.json/u);
  await assert.rejects(access(join(repo, '.workflow-control', 'workshop-continuations', 'inputs')), { code: 'ENOENT' });
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId, claimId: randomUUID() });
  assert.deepEqual(claim.payload, { platformId, requestId: sdk.requestId });
  const priorReview = { workItemPath, requestId, claimId: claim.claimId };
  const showPreparationResult = async () => attachWorkshopContinuationReceipt(repo, 'show_app_workshop', context, priorReview,
    { _meta: { ui: { resourceUri: 'ui://app-workshop/v5/project-workshop.html' } }, structuredContent: await call('show_app_workshop') });
  await assert.rejects(showPreparationResult, /先回填/u);
  await call('record_platform_release_action', { platformId, requestId: sdk.requestId, status: 'completed',
    sdks: state.sdks.map(({ id, required }) => ({ id, enabled: Boolean(required), evidencePath: 'sdk.txt' })) });
  const preparation = (await showPreparationResult()).structuredContent;
  await assert.rejects(prepareWorkshopContinuation(session, originalMessage, allowWorkshopEditorHandoff), /尚不能登记/);
  assert.deepEqual(preparation.editorSelection, { stageId: 'release', platformId, platformRequestId: sdk.requestId });
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', preparation.continuationReceipt)).status, 'opened');
  state = await current();
  // 平台标签可从模块总览打开。任务属于原模块，实际候选必须交给同项目的 RELEASE 工作项。
  const modulePath = (await initializeWork({ repo, args: { id: 'home', type: 'PAGE', stack: 'flutter', objective: '首页' } })).metadata.workItemPath;
  const exportArgs = { projectPath: repo, workItemPath: modulePath, platformId, revision: state.revision, action: 'export', mode: 'debug' };
  const pending = await call('request_platform_release_action', exportArgs);
  const exported = await attachWorkshopContinuation('request_platform_release_action', exportArgs, { structuredContent: pending });
  const fromExport = { requestId: exported.structuredContent.workshopContinuation.requestId, workItemPath: modulePath, claimId: randomUUID() };
  await callWorkshopContinuation('claim_workshop_continuation', { projectPath: repo, ...fromExport });
  const work = { ...await readWork(repo, workItemPath), globalState: 'PROPOSAL' };
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  await putJson(repo, workItemPath, work);
  let manifestPath = 'review/candidate.json';
  const output = await frozenReview(repo, 'dist/candidate.zip');
  const evidence = await frozenReview(repo, 'build.txt');
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: '8', kind: 'release-candidate',
    reviewId: 'youtube-debug', title: '平台候选', mode: 'all', platformCandidate: { platformId, requestId: pending.requestId, mode: 'debug' },
    items: [{ id: 'candidate', title: '构建候选', artifacts: [output, evidence] }] };
  const save = () => putJson(repo, manifestPath, manifest);
  const show = () => callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath, manifestPath });
  // 在真实发布准备的验证态送审，卡片决定不能由已通过的本地检查替代。
  await runEngineeringStage({ repo, workPath: workItemPath }, 'release', { beforePassed: async () => {
    await save();
    await assert.rejects(show(), /已完成导出/u);
    await call('record_platform_release_action', { workItemPath: modulePath, platformId, requestId: pending.requestId, status: 'completed',
      path: 'dist/candidate.zip', evidencePath: 'build.txt' });
    manifest.items[0].artifacts = [output];
    await save();
    await assert.rejects(show(), /工程证据/u);
    manifest.items[0].artifacts = [output, evidence];
    await save();
    const first = await show();
    /** 实际导出只能关联自身候选，不能借用准备任务的交接。 */
    const receive = (source) => attachWorkshopContinuationReceipt(repo, 'show_workflow_evidence_review', {}, source,
      { _meta: { ui: { resourceUri: 'ui://test/candidate' } }, structuredContent: first });
    const otherArgs = { ...exportArgs, workItemPath, revision: (await current()).revision };
    const other = await call('request_platform_release_action', otherArgs);
    const otherOutput = await attachWorkshopContinuation('request_platform_release_action', otherArgs, { structuredContent: other });
    const otherClaim = { requestId: otherOutput.structuredContent.workshopContinuation.requestId, workItemPath, claimId: randomUUID() };
    await callWorkshopContinuation('claim_workshop_continuation', { projectPath: repo, ...otherClaim });
    await assert.rejects(receive(otherClaim), /尚未核实下一张/);
    const received = await receive(fromExport);
    assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', received.structuredContent.continuationReceipt)).status, 'opened');
    await callStage5ReviewTool(repo, 'submit_stage5_review', { token: first.token, decision: 'REJECTED', feedback: '请修订候选' });
    await assert.rejects(transitionWork({ repo, workItem: workItemPath, to: 'PASSED', args: {} }), /平台候选.*已退回/u);
    assert.equal(loadWork(repo, workItemPath).globalState, 'VALIDATING');
    manifest.items[0].title = '修订后的构建候选';
    await save();
    const card = await show();
    assert.equal(card.kind, 'release-candidate');
    const overview = await call('read_app_workshop_stage', { stageId: 'release' });
    assert.equal(overview.reviews.find(({ title }) => title === '平台候选')?.decision, 'PENDING');
    await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
    const selected = (await call('read_app_workshop_stage', { stageId: 'release' })).reviews.find(({ title }) => title === '平台候选');
    assert.equal(selected.resettable, true);
    const preview = await call('preview_app_workshop_review_reset', { reviewId: selected.id, reason: '复核导出候选' });
    await call('apply_app_workshop_review_reset', { token: preview.token });
    const reset = await show();
    assert.equal(reset.decision, 'PENDING');
    assert.throws(() => assertEngineeringReviews(repo, loadWork(repo, workItemPath)), /重置后须重新确认/u);
    assert.deepEqual(await current(), overview.platformRelease.platforms.find(({ id }) => id === platformId));
    await callStage5ReviewTool(repo, 'submit_stage5_review', { token: reset.token, decision: 'APPROVED' });
  } });
  // 另一张独立的待审卡即使与已批准批次使用相同产物，也必须单独核准。
  manifestPath = 'review/extra.json';
  manifest.reviewId = 'extra';
  manifest.title = '补充核验构建候选';
  await save();
  const card = await show();
  const extra = await call('read_app_workshop_stage', { stageId: 'release' });
  assert.equal(extra.reviews.find(({ batchId }) => batchId === 'extra')?.decision, 'PENDING');
  await assert.rejects(transitionWork({ repo, workItem: workItemPath, to: 'COMPLETE', args: {} }), /待用户确认/u);
  const approved = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  const handoff = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: approved });
  const previous = { workItemPath, requestId: handoff.structuredContent.workshopContinuation.requestId, claimId: randomUUID() };
  await callWorkshopContinuation('claim_workshop_continuation', { projectPath: repo, ...previous });
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workItemPath)));
  // 复用本地模拟产物另送一批，聊天批准只能解除该批审阅，不能改变平台操作或工作项授权。
  manifestPath = 'review/chat.json';
  manifest.reviewId = 'chat';
  manifest.title = '聊天核对本地候选';
  await save();
  // 同一发布工作项可连续交接不同候选，打开下一批不会代替用户批准。
  const next = await attachWorkshopContinuationReceipt(repo, 'show_workflow_evidence_review', {}, previous,
    { _meta: { ui: { resourceUri: 'ui://test/candidate' } }, structuredContent: await show() });
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', next.structuredContent.continuationReceipt)).status, 'opened');
  const before = await current();
  const original = await readWork(repo, workItemPath);
  assert.throws(() => assertEngineeringReviews(repo, loadWork(repo, workItemPath)), /待用户确认/u);
  await withChatMcp(repo, async (chat, enqueue) => {
    const scope = { projectPath: repo, workItemPath };
    const { reviews } = await chat('read_workshop_chat', scope);
    const target = reviews.find((row) => row.kind === 'release-candidate' && row.batchId === 'chat' && row.pending);
    assert.ok(target);
    enqueue((form) => {
      assert.match(form.message, /仅审阅本地平台候选.*不授权导出、上传或发布/u);
      return { action: 'accept', content: { confirm: true } };
    });
    const result = await chat('request_workshop_chat_review', { ...scope, targetId: target.targetId, intent: 'approve' });
    assert.equal(result.decision, 'APPROVED');
    assert.equal(result.decisionSource, 'chat');
    assert.deepEqual((await show()).decisionRef, result.decisionRef);
    // 本地候选已签字也不能经工坊自动沿用成发布授权。
    const opened = await chat('show_app_workshop', { ...scope, review: 'workflow_evidence_review', manifestPath });
    assert.ok(opened.editorSession);
    assert.equal(opened.approvalSource, undefined);
  });
  assert.deepEqual(await current(), before);
  const after = await readWork(repo, workItemPath);
  assert.deepEqual(after.action, original.action);
  assert.equal(after.globalState, original.globalState);
  assert.equal(after.gateStatus.F4, original.gateStatus.F4);
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workItemPath)));
  await writeFile(join(repo, 'dist/candidate.zip'), Buffer.from('504b03040100', 'hex'));
  await assert.rejects(show(), /失效/u);
  assert.throws(() => assertEngineeringReviews(repo, loadWork(repo, workItemPath)), /失效/u);
  assert.equal((await call('read_app_workshop_stage', { stageId: 'release' })).reviews.length, 0);
  assert.equal((await readFile(join(repo, 'build.txt'), 'utf8')), '构建证据');
});
