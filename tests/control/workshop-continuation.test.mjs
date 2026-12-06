import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createFixture, put } from './controller-fixture.mjs';
import {
  ackWorkshopContinuationOpened, beginWorkshopContinuationDelivery, claimWorkshopContinuation,
  finishWorkshopContinuationDelivery, readWorkshopContinuation, recordWorkshopContinuation,
  reconcileWorkshopContinuationDelivery, registerWorkshopContinuation,
} from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';

/** 创建可验证的工作项与具体审阅决定文件。 */
async function fixture() {
  const { repo, workPath } = await createFixture();
  const path = 'evidence/review-decision.json';
  await put(repo, path, '{"decision":"APPROVED"}\n');
  const sha256 = createHash('sha256').update(await readFile(resolve(repo, path))).digest('hex');
  const details = { workItemPath: workPath, node: 'V3/layout', intent: 'approve', source: { path, sha256 }, instruction: '读取已确认的 V3 布局并按门禁准备 V4。' };
  return { repo, workPath, details };
}

test('同一真实决定跨入口登记为一次请求，持久化重载后保留发送状态', async () => {
  const { repo, workPath, details } = await fixture();
  const first = await registerWorkshopContinuation(repo, details);
  const repeated = await registerWorkshopContinuation(repo, details);
  assert.equal(first.requestId, repeated.requestId);
  assert.equal(first.status, 'registered');
  assert.match(first.message, /claim_workshop_continuation/);
  const identity = { workItemPath: workPath, requestId: first.requestId };
  const delivery = await beginWorkshopContinuationDelivery(repo, identity);
  assert.equal(delivery.canSend, true);
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
  const sent = await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: delivery.deliveryId, result: 'sent' });
  assert.equal(sent.status, 'waiting');
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: delivery.deliveryId, result: 'sent' })).status, 'waiting');
  const reloaded = await import('../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs?reload');
  assert.equal(reloaded.readWorkshopContinuation(repo, identity).status, 'waiting');
});

test('未知发送状态不会再次发送，领取后可安全接收迟到回执', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const started = await beginWorkshopContinuationDelivery(repo, identity);
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: started.deliveryId, result: 'unknown' })).status, 'delivery-unknown');
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
  const claim = await claimWorkshopContinuation(repo, identity);
  assert.equal(claim.claimed, true);
  assert.equal(claim.source.sha256, details.source.sha256);
  assert.equal((await claimWorkshopContinuation(repo, identity)).claimed, false);
  assert.equal((await claimWorkshopContinuation(repo, { ...identity, claimId: claim.claimId })).claimed, true);
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: started.deliveryId, result: 'sent' })).status, 'running');
});

test('新卡必须经过登记证据校验和真实打开回执', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const claim = await claimWorkshopContinuation(repo, identity);
  const args = { ...identity, claimId: claim.claimId, status: 'review-ready', receipt: { reviewId: 'next-review' } };
  await assert.rejects(recordWorkshopContinuation(repo, args), /尚未核实/);
  assert.equal(readWorkshopContinuation(repo, identity).status, 'running');
  const ready = await recordWorkshopContinuation(repo, args, { verifyReceipt: ({ receipt }) => receipt.reviewId === 'next-review' });
  assert.equal(ready.status, 'review-ready');
  await assert.rejects(ackWorkshopContinuationOpened(repo, identity), /尚未核实/);
  const opened = await ackWorkshopContinuationOpened(repo, { ...identity, receiptId: 'sample' }, {
    verifyOpened: ({ receipt, receiptId }) => receipt.reviewId === 'next-review' && receiptId === 'sample',
  });
  assert.equal(opened.status, 'opened');
});

test('阻断提供真实缺项并允许用户重试，原来源变化时拒绝继续', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const claim = await claimWorkshopContinuation(repo, identity);
  await assert.rejects(recordWorkshopContinuation(repo, { ...identity, claimId: claim.claimId, status: 'blocked' }), /缺项/);
  const blocked = await recordWorkshopContinuation(repo, { ...identity, claimId: claim.claimId, status: 'blocked', detail: '等待用户确认原型' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.detail, '等待用户确认原型');
  await writeFile(resolve(repo, details.source.path), '{"decision":"REJECTED"}\n');
  await assert.rejects(beginWorkshopContinuationDelivery(repo, identity), /依据已变化/);
  assert.equal(readWorkshopContinuation(repo, identity).status, 'blocked');
});

test('一次确定失败可重新发送，新发送凭据不能由旧发送方结算', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const first = await beginWorkshopContinuationDelivery(repo, identity);
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: first.deliveryId, result: 'failed' })).status, 'registered');
  const second = await beginWorkshopContinuationDelivery(repo, identity);
  assert.notEqual(second.deliveryId, first.deliveryId);
  await assert.rejects(finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: first.deliveryId, result: 'sent' }), /凭据无效/);
});

test('两个窗口同时抢占时只有一个发送所有者', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const results = await Promise.allSettled([
    beginWorkshopContinuationDelivery(repo, identity),
    beginWorkshopContinuationDelivery(repo, identity),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled' && result.value.canSend).length, 1);
  for (const result of results.filter((item) => item.status === 'rejected')) assert.equal(result.reason.code, 'BUSY');
  assert.equal(readWorkshopContinuation(repo, identity).status, 'delivering');
});

test('发送途中关闭窗口后可领取，或凭可信回执恢复失败状态', async () => {
  const { repo, workPath, details } = await fixture();
  const first = await registerWorkshopContinuation(repo, details);
  const firstIdentity = { workItemPath: workPath, requestId: first.requestId };
  await beginWorkshopContinuationDelivery(repo, firstIdentity);
  assert.equal((await claimWorkshopContinuation(repo, firstIdentity)).status, 'running');

  const second = await registerWorkshopContinuation(repo, { ...details, node: 'V3/decomposition' });
  const identity = { workItemPath: workPath, requestId: second.requestId };
  const delivery = await beginWorkshopContinuationDelivery(repo, identity);
  await assert.rejects(reconcileWorkshopContinuationDelivery(repo, identity), /缺少可核实/);
  const unknown = await reconcileWorkshopContinuationDelivery(repo, identity, { verifyDelivery: () => 'unknown' });
  assert.equal(unknown.status, 'delivery-unknown');
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
  const recovered = await reconcileWorkshopContinuationDelivery(repo, identity, {
    verifyDelivery: ({ deliveryId }) => deliveryId === delivery.deliveryId ? 'failed' : 'unknown',
  });
  assert.equal(recovered.status, 'registered');
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, true);
});
