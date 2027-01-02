import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { isReviewDecisionIdentity, newReviewDecisionIdentity, withChatReviewDecision } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-decision.mjs';
import { readWorkshopHistory, resetHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { listWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';

test('异步的聊天提交不会改变并发卡片、失败后的请求或同一轮的其他决定', async () => {
  const pending = withChatReviewDecision(async () => {
    await setImmediate();
    return newReviewDecisionIdentity();
  });
  const panel = newReviewDecisionIdentity();
  const chat = await pending;
  assert.equal(panel.decisionSource, 'panel');
  assert.match(panel.userMessageRef, /^codex-panel:/);
  assert.equal(chat.decisionSource, 'chat');
  assert.match(chat.userMessageRef, /^codex-elicitation:/);
  assert.ok(isReviewDecisionIdentity(chat) && isReviewDecisionIdentity(panel));
  assert.notEqual(withChatReviewDecision(newReviewDecisionIdentity).userMessageRef, chat.userMessageRef);
  await assert.rejects(withChatReviewDecision(async () => { throw new Error('提交中断'); }), /提交中断/);
  assert.equal(newReviewDecisionIdentity().decisionSource, 'panel');
});

test('正式决定拒绝伪造来源、缺失聊天标记和非标准引用，原卡片引用可直接核对', () => {
  const panel = newReviewDecisionIdentity();
  const chat = withChatReviewDecision(newReviewDecisionIdentity);
  const agent = withChatReviewDecision(newReviewDecisionIdentity, true);
  assert.equal(agent.decisionSource, 'agent');
  assert.ok(isReviewDecisionIdentity(agent));
  assert.ok(isReviewDecisionIdentity({ userMessageRef: panel.userMessageRef }));
  for (const invalid of [
    { ...agent, decisionSource: 'chat' }, { userMessageRef: agent.userMessageRef }, { ...agent, userMessageRef: 'codex-agent:fake' },
    null, {}, { ...panel, decisionSource: 'chat' }, { ...chat, decisionSource: 'panel' },
    { userMessageRef: chat.userMessageRef }, { ...panel, decisionSource: null },
    { ...panel, userMessageRef: [panel.userMessageRef] }, { ...chat, userMessageRef: chat.userMessageRef + ' ' },
    { ...panel, userMessageRef: 'codex-panel:' + '-'.repeat(36) },
    { ...chat, userMessageRef: 'codex-elicitation:00000000-0000-0000-0000-000000000000' },
  ]) assert.equal(isReviewDecisionIdentity(invalid), false);
});

test('聊天决定由原卡片回读与重试，保留同一版本、渠道和历史，不暴露消息引用', async (t) => {
  const { repo, workPath, work, call } = await setup(t);
  const card = await call('show_stage5_review');
  const input = { token: card.token, decision: 'REJECTED', feedback: '补充失败分支' };
  const decided = await withChatReviewDecision(() => call('submit_stage5_review', input));
  const saved = await readWork(repo, decided.decisionRef.path);
  assert.equal(saved.generation, card.reviewVersion);
  assert.equal(saved.decisionSource, 'chat');
  assert.ok(isReviewDecisionIdentity(saved));
  // 即使内容相同，后到的聊天在锁内也只能报告既有决定，原卡仍能正常回读。
  await assert.rejects(withChatReviewDecision(() => call('submit_stage5_review', input)), { code: 'REVIEW_DECIDED' });
  for (const result of [call('read_stage5_review'), await call('submit_stage5_review', input)]) {
    assert.equal(result.decisionSource, 'chat');
    assert.equal(result.userMessageRef, saved.userMessageRef);
    assert.deepEqual(result.decisionRef, decided.decisionRef);
  }
  await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /已有审阅决定/);
  const [row] = listWorkshopReviewResults(repo, workPath, work, work.stageId, 'V1');
  assert.equal(row.decisionSource, 'chat');
  assert.equal(row.userMessageRef, undefined);
  await resetHistory(repo, workPath, { stages: ['V1'], reason: '重新确认' });
  const { record } = await readWorkshopHistory({ projectPath: repo, workItemPath: workPath, recordId: card.historyId });
  assert.equal(record.decisionSource, 'chat');
  assert.deepEqual(record.events.map((event) => event.decisionSource), [undefined, 'chat', 'panel']);
  assert.ok(!JSON.stringify(record).includes(saved.userMessageRef));
});

test('资产文字返修仅归档渠道，卡片参数无法指定后续正式确认的身份', async (t) => {
  const { repo, workPath, call, save } = await setup(t, { stage: 'V2' });
  await save({ stage: 'V2', kind: 'asset-review' });
  const card = await call('show_production_asset_review');
  const feedback = await withChatReviewDecision(() => call('submit_stage5_review', {
    token: card.token, decision: 'REJECTED', feedback: '调整外轮廓',
  }));
  assert.equal(feedback.feedbackOnly, true);
  assert.equal(feedback.decisionRef, undefined);
  assert.equal(feedback.userMessageRef, undefined);
  assert.equal(call('read_stage5_review').decision, 'PENDING');
  const forged = withChatReviewDecision(newReviewDecisionIdentity);
  const approved = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED', ...forged });
  assert.equal(approved.decisionSource, 'panel');
  assert.notEqual(approved.userMessageRef, forged.userMessageRef);
  await withChatReviewDecision(() => resetHistory(repo, workPath, { stages: ['V2'], reason: '复查新稿' }));
  const { record } = await readWorkshopHistory({ projectPath: repo, workItemPath: workPath, recordId: card.historyId });
  assert.equal(record.decisionSource, 'panel');
  assert.deepEqual(record.events.map((event) => event.decisionSource), [undefined, 'chat', 'panel', 'chat']);
});
