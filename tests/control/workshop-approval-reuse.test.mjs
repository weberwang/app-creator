import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';

/** 沿用的凭据来自原决定，不能附带新卡、可编辑令牌、待审回执或另一条交接。 */
function assertInherited(result, original) {
  assert.equal(result.reused, true);
  assert.equal(result.approvalSource, 'inherited');
  assert.equal(result.decision, 'APPROVED');
  assert.deepEqual(result.decisionRef, original.decisionRef);
  assert.equal(result.decisionSource, original.decisionSource);
  assert.equal(result.userMessageRef, original.userMessageRef ?? original.approval.userMessageRef);
  for (const key of ['editorSession', 'token', 'focusReviewId', 'chatNotice', 'continuationReceipt', 'workshopContinuation', 'handoffText']) {
    assert.equal(result[key], undefined, key);
  }
}

test('立项确认后跨连接送审和刷新均沿用原决定，明确重开可查看，重置后同稿仍须重新确认', async t => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const scope = { projectPath: repo, workItemPath: workPath };
  const args = { ...scope, review: 'stage1_concept_review', conceptText: '帮助家人共享待办。' };
  let original;
  await withChatMcp(repo, async (call, enqueue) => {
    const first = await call('show_app_workshop', args);
    assert.ok(first.focusReviewId);
    const { reviews: [row] } = await call('read_workshop_chat', scope);
    enqueue({ action: 'accept', content: { confirm: true } });
    original = await call('request_workshop_chat_review', { ...scope, targetId: row.targetId, intent: 'approve' });
    assert.equal(original.decisionSource, 'chat');
  });
  await withChatMcp(repo, async (call, enqueue) => {
    const inherited = await call('show_app_workshop', args);
    assertInherited(inherited, original);
    assert.deepEqual(inherited.approval, original.approval);
    // 沿用不应在本次连接中登记一个虚假的工坊窗口。
    await call('refresh_app_workshop', args, /尚未打开/);
    const reopened = await call('show_app_workshop', { ...args, reopen: true });
    assert.ok(reopened.editorSession);
    assert.equal(reopened.approvalSource, undefined);
    assertInherited(await call('refresh_app_workshop', args), original);
    const { reviews: [row] } = await call('read_workshop_chat', { ...scope, purpose: 'revise' });
    assert.equal(row.workshopContinuation.requestId, original.workshopContinuation.requestId);
    enqueue({ action: 'accept', content: { confirm: true } });
    const reset = await call('request_workshop_chat_review', { ...scope, targetId: row.targetId, intent: 'revise', feedback: '重审共享范围' });
    assert.equal(reset.reset, true);
    const fresh = await call('refresh_app_workshop', args);
    assert.ok(fresh.focusReviewId);
    assert.equal(fresh.approvalSource, undefined);
    assert.equal(fresh.decisionRef, undefined);
  }, { compact: true });
});

test('V1 原批次可沿用，旧批准不能充当待审回执，其他批次、退修、附件变化及换稿均独立核对', async t => {
  const { repo, workPath, call: panel, manifestPath, save, reportPath } = await setup(t);
  const first = await panel('show_stage5_review');
  const approved = await panel('submit_stage5_review', { token: first.token, decision: 'APPROVED' });
  const args = { projectPath: repo, workItemPath: workPath, review: 'stage5_review', manifestPath };
  const report = await readFile(join(repo, reportPath));
  const copy = await save({}, 'approval/copy.json');
  const otherPath = await save({ reviewId: 'extra' }, 'approval/extra.json');
  await withChatMcp(repo, async call => {
    const result = await call('show_app_workshop', args);
    assertInherited(result, approved);
    assert.equal(result.reviewId, 'module');
    const copied = await call('show_app_workshop', { ...args, manifestPath: copy });
    assertInherited(copied, approved);
    assert.deepEqual(copied.manifestRef, await frozenReview(repo, manifestPath));
    const other = await call('show_app_workshop', { ...args, manifestPath: otherPath });
    assert.ok(other.focusReviewId);
    assert.equal(other.approvalSource, undefined);
    const previousReview = { workItemPath: workPath, requestId: randomUUID(), claimId: randomUUID() };
    await call('refresh_app_workshop', { ...args, previousReview }, /待审卡/);
    assertInherited(await call('refresh_app_workshop', args), approved);
    const extra = await panel('show_stage5_review', { workItemPath: workPath, manifestPath: otherPath });
    await panel('submit_stage5_review', { token: extra.token, decision: 'REJECTED', feedback: '补充入口' });
    const rejected = await call('refresh_app_workshop', { ...args, manifestPath: otherPath });
    assert.equal(rejected.approvalSource, undefined);
    assert.equal(rejected.decisionRef, undefined);
    await put(repo, reportPath, '证据换版');
    await call('refresh_app_workshop', args, /变化/);
    await put(repo, reportPath, report);
    await save({ title: '修改后的方案' });
    const changed = await call('refresh_app_workshop', args);
    assert.ok(changed.focusReviewId);
    assert.equal(changed.approvalSource, undefined);
    assert.equal(panel('read_stage5_review').decision, 'PENDING');
  });
});

test('正式资产只提交文字反馈时，重复送审仍须等待确认', async t => {
  const { repo, workPath, manifestPath, call: panel, save } = await setup(t);
  const work = await readWork(repo, workPath);
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, stage: 'V2' } });
  await save({ stage: 'V2', kind: 'asset-review' });
  const { token } = await panel('show_production_asset_review');
  const feedback = await panel('submit_stage5_review', { token, decision: 'REJECTED', feedback: '更换配色' });
  assert.equal(feedback.feedbackOnly, true);
  await withChatMcp(repo, async call => {
    const card = await call('show_app_workshop', { projectPath: repo, workItemPath: workPath,
      review: 'production_asset_review', manifestPath });
    assert.ok(card.focusReviewId);
    assert.equal(card.approvalSource, undefined);
    assert.equal(panel('read_stage5_review').decision, 'PENDING');
  });
});
