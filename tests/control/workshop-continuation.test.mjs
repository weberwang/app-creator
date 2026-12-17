import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createFixture } from './controller-fixture.mjs';
import { continuationCards } from './workshop-continuation-fixture.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { callWorkshopContinuation, isWorkshopContinuationTool } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import {
  ackWorkshopContinuationOpened, beginWorkshopContinuationDelivery, claimWorkshopContinuation,
  finishWorkshopContinuationDelivery, readWorkshopContinuation, recordWorkshopContinuation,
  reconcileWorkshopContinuationDelivery, registerWorkshopContinuation, workshopContinuationTools,
} from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';

let stateDirectory;
const previousStateDirectory = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
const previousTokenDirectory = process.env.STAGE5_REVIEW_TOKENS_DIR;

// 每次测试只操作自己的本机账本，不接触已安装插件的待办。
before(async () => {
  stateDirectory = await mkdtemp(join(tmpdir(), 'workshop-continuations-'));
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = stateDirectory;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(stateDirectory, 'tokens');
});
after(async () => {
  if (previousStateDirectory === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  else process.env.WORKSHOP_CONTINUATION_STATE_DIR = previousStateDirectory;
  if (previousTokenDirectory === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
  else process.env.STAGE5_REVIEW_TOKENS_DIR = previousTokenDirectory;
  await rm(stateDirectory, { recursive: true, force: true });
});

/** 创建可验证的工作项与具体审阅决定文件。 */
async function fixture() {
  const { repo, workPath } = await createFixture({ type: 'PAGE', objective: '对比三视图修改纹理' });
  const { show, decide } = await continuationCards(repo, workPath);
  /** 同类不同批次分别签发唯一决定，测试不靠拼接节点制造另一笔请求。 */
  async function batch(reviewId) {
    const { decisionRef } = await decide(await show(reviewId));
    return { workItemPath: workPath, node: 'scene-production/V1/display-requirements', intent: 'advance', source: decisionRef,
      summary: '审阅意见：对比三视图修改纹理。', instruction: '读取已确认的显示需求。' };
  }
  return { repo, workPath, details: await batch('first'), batch };
}

test('交接账本按实际 UTF-8 字节数检查上限，超限结算前原记录仍可读取', async (t) => {
  const { repo, workPath, details } = await fixture();
  const isolated = join(stateDirectory, 'capacity');
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = isolated;
  t.after(async () => {
    process.env.WORKSHOP_CONTINUATION_STATE_DIR = stateDirectory;
    await rm(repo, { recursive: true, force: true });
  });
  const entry = await registerWorkshopContinuation(repo, details);
  const file = join(isolated, 'continuations.json');
  const state = JSON.parse(await readFile(file, 'utf8'));
  // 用多字节详情和数组缩进构造恰好达到上限的账本，紧凑 JSON 仍有超过 4 KiB 余量。
  const limit = 8 * 1024 * 1024;
  state.padding = Array(3000).fill('验收');
  state.tail = '';
  const serialize = () => `${JSON.stringify(state, null, 2)}\n`;
  state.tail = 'x'.repeat(limit - Buffer.byteLength(serialize()));
  const before = serialize();
  assert.equal(Buffer.byteLength(before), limit);
  await writeFile(file, before);
  const identity = { workItemPath: workPath, requestId: entry.requestId };
  await assert.rejects(beginWorkshopContinuationDelivery(repo, identity), /账本超过大小上限/);
  assert.equal(await readFile(file, 'utf8'), before);
  assert.equal(readWorkshopContinuation(repo, identity).status, 'registered');
});

test('同一真实决定跨入口登记为一次请求，持久化重载后保留发送状态', async () => {
  const { repo, workPath, details } = await fixture();
  const first = await registerWorkshopContinuation(repo, details);
  const repeated = await registerWorkshopContinuation(repo, details);
  assert.equal(first.requestId, repeated.requestId);
  assert.equal(first.status, 'registered');
  assert.match(first.message, /claim_workshop_continuation/);
  assert.match(first.message, /对比三视图修改纹理/);
  assert.ok(first.message.includes(first.requestId));
  assert.ok(!first.message.includes(repo));
  assert.ok(!first.message.includes(details.source.path));
  assert.ok(!first.message.includes(workPath));
  const persisted = JSON.parse(await readFile(join(stateDirectory, 'continuations.json'), 'utf8'));
  const active = persisted.requests.find(({ id }) => id === first.requestId);
  for (const name of ['summary', 'instruction', 'instructionHash']) assert.equal(active[name], undefined);
  assert.doesNotMatch(JSON.stringify(active), /对比三视图修改纹理|读取已确认的显示需求/u);
  const identity = { workItemPath: workPath, requestId: first.requestId };
  const delivery = await beginWorkshopContinuationDelivery(repo, identity);
  assert.equal(delivery.canSend, true);
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
  const sent = await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: delivery.deliveryId, result: 'sent' });
  assert.equal(sent.status, 'waiting');
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: delivery.deliveryId, result: 'sent' })).status, 'waiting');
  const reloaded = await import('../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs?reload');
  const restored = reloaded.readWorkshopContinuation(repo, identity);
  assert.equal(restored.status, 'waiting');
  assert.match(restored.message, /对比三视图修改纹理/u);
});

test('未知发送状态不会再次发送，领取后可安全接收迟到回执', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const started = await beginWorkshopContinuationDelivery(repo, identity);
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: started.deliveryId, result: 'unknown' })).status, 'delivery-unknown');
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
  const claim = await claimWorkshopContinuation(undefined, { requestId, claimId: randomUUID() });
  assert.equal(claim.claimed, true);
  assert.equal(claim.projectPath, repo);
  assert.equal(claim.workItemPath, workPath);
  assert.equal(claim.source.sha256, details.source.sha256);
  await assert.rejects(claimWorkshopContinuation(repo, identity), /凭据/);
  assert.equal((await claimWorkshopContinuation(repo, { ...identity, claimId: claim.claimId })).claimed, true);
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: started.deliveryId, result: 'sent' })).status, 'running');
});

test('宿主须持有本次发送凭据和确定结果才能恢复未知投递，旧凭据不能覆盖新发送', async () => {
  const operation = 'reconcile_workshop_continuation_delivery';
  assert.equal(isWorkshopContinuationTool(operation), true);
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { projectPath: repo, workItemPath: workPath, requestId };
  /** 模拟宿主送达结果暂时未知，原凭据由宿主独占。 */
  async function uncertain() {
    const { deliveryId } = await callWorkshopContinuation('begin_workshop_continuation_delivery', identity);
    const result = await callWorkshopContinuation('finish_workshop_continuation_delivery', { ...identity, deliveryId, result: 'unknown' });
    assert.equal(result.status, 'delivery-unknown');
    assert.equal(result.deliveryId, undefined);
    return { ...identity, deliveryId };
  }
  const first = await uncertain();
  await assert.rejects(callWorkshopContinuation(operation, { ...identity, result: 'failed' }), /凭据/);
  await assert.rejects(callWorkshopContinuation(operation, { ...first, result: 'unknown' }), /结果/);
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
  assert.equal((await callWorkshopContinuation(operation, { ...first, result: 'failed' })).status, 'registered');
  const second = await uncertain();
  await assert.rejects(callWorkshopContinuation(operation, { ...first, result: 'failed' }), /凭据/);
  assert.equal((await callWorkshopContinuation(operation, { ...second, result: 'sent' })).status, 'waiting');
  assert.equal((await callWorkshopContinuation(operation, { ...second, result: 'sent' })).status, 'waiting');
  await assert.rejects(callWorkshopContinuation(operation, { ...second, result: 'failed' }), /状态/);
  assert.equal((await beginWorkshopContinuationDelivery(repo, identity)).canSend, false);
});

test('首次领取响应丢失时凭预存 UUID 恢复，查询和其他领取者不能取得原凭据', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const claimId = randomUUID();
  const claim = 'claim_workshop_continuation';
  const schema = workshopContinuationTools.find(({ name }) => name === claim).inputSchema;
  assert.deepEqual(schema.required, ['requestId', 'claimId']);
  await assert.rejects(callWorkshopContinuation(claim, { requestId }), /凭据/);
  assert.equal(readWorkshopContinuation(repo, { workItemPath: workPath, requestId }).status, 'registered');
  await assert.rejects(callWorkshopContinuation(claim, { requestId, claimId: 'short' }), /凭据/);
  await assert.rejects(callWorkshopContinuation(claim, { requestId, claimId: requestId }), /凭据/);
  await callWorkshopContinuation(claim, { requestId, claimId });
  const reloaded = await import('../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs?claim-retry');
  const recovered = await reloaded.claimWorkshopContinuation(undefined, { requestId, claimId });
  assert.equal(recovered.claimed, true);
  assert.equal(recovered.claimId, claimId);
  assert.deepEqual(recovered.source, details.source);
  const identity = { projectPath: repo, workItemPath: workPath, requestId };
  await assert.rejects(callWorkshopContinuation(claim, { requestId }), /凭据/);
  const other = await callWorkshopContinuation(claim, { requestId, claimId: randomUUID() });
  assert.equal(other.claimed, false);
  assert.equal(other.claimId, undefined);
  assert.equal(callWorkshopContinuation('read_workshop_continuation', identity).claimId, undefined);
  await recordWorkshopContinuation(repo, { ...identity, claimId, status: 'blocked', detail: '等待新版本' });
  await beginWorkshopContinuationDelivery(repo, identity);
  await assert.rejects(callWorkshopContinuation(claim, { requestId, claimId }), /凭据/);
  assert.equal((await callWorkshopContinuation(claim, { requestId, claimId: randomUUID() })).claimed, true);
});

test('新卡必须经过登记证据校验和真实打开回执', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const claim = await claimWorkshopContinuation(repo, { ...identity, claimId: randomUUID() });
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
  const state = JSON.parse(await readFile(join(stateDirectory, 'continuations.json'), 'utf8'));
  const item = state.requests.find(({ id }) => id === requestId);
  for (const name of ['source', 'payload', 'summary', 'instruction']) assert.equal(item[name], undefined);
  assert.equal((await registerWorkshopContinuation(repo, details)).requestId, requestId);
});

test('一次性请求只保留可恢复的结构化输入，凭请求编号和预存凭据领取', async () => {
  const { repo, workPath } = await fixture();
  const details = { workItemPath: workPath, node: '4/style', intent: 'task', dedupeKey: 'same-entity',
    payload: { action: 'stage4-online-reference', context: { proposalPath: 'proposal/style.json', proposalSha256: 'a'.repeat(64), styleId: 'nature' } },
    summary: '补充自然风格参考。', instruction: '读取当前风格选项并继续。' };
  const first = await registerWorkshopContinuation(repo, details);
  const repeated = await registerWorkshopContinuation(repo, { ...details,
    payload: { ...details.payload, context: { ...details.payload.context, styleId: 'second' } }, instruction: '读取另一个访问令牌。' });
  assert.equal(repeated.requestId, first.requestId);
  const stateBeforeClaim = JSON.parse(await readFile(join(stateDirectory, 'continuations.json'), 'utf8'));
  const active = stateBeforeClaim.requests.find(({ id }) => id === first.requestId);
  assert.equal(active.summary, undefined);
  assert.equal(active.instruction, undefined);
  const reloaded = await import('../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs?payload-reload');
  assert.match(reloaded.readWorkshopContinuation(repo, { workItemPath: workPath, requestId: first.requestId }).message, /补充阶段 4 参考/u);
  const claim = await reloaded.claimWorkshopContinuation(undefined, { requestId: first.requestId, claimId: randomUUID() });
  assert.deepEqual(claim.payload, details.payload);
  assert.match(claim.instruction, /补充阶段 4 参考/u);
  assert.equal(claim.source, undefined);
  assert.equal((await claimWorkshopContinuation(undefined, { requestId: first.requestId, claimId: claim.claimId })).claimed, true);
  const args = { workItemPath: workPath, requestId: first.requestId, claimId: claim.claimId, status: 'completed', receipt: { completed: true } };
  await recordWorkshopContinuation(repo, args, { verifyReceipt: ({ entry }) => entry.payload.action === 'stage4-online-reference' });
  const state = JSON.parse(await readFile(join(stateDirectory, 'continuations.json'), 'utf8'));
  const item = state.requests.find(({ id }) => id === first.requestId);
  assert.equal(item.payload, undefined);
  assert.equal(item.instruction, undefined);
  assert.equal(item.summary, undefined);
  assert.equal((await registerWorkshopContinuation(repo, details)).requestId, first.requestId);
});

test('一次性续作禁止将对话或生成的指令正文写入账本', async () => {
  const { repo, workPath } = await fixture();
  const details = { workItemPath: workPath, node: '4/style', intent: 'task', instruction: '继续执行' };
  await assert.rejects(registerWorkshopContinuation(repo, { ...details, payload: { instruction: '仅传递一次的原始对话' } }), /不能包含对话或指令正文/);
  await assert.rejects(registerWorkshopContinuation(repo, { ...details, payload: { action: 'stage4-palette', context: {
    proposalPath: 'style.json', proposalSha256: 'a'.repeat(64),
  } } }), /专项续作参数无效/);
  await assert.rejects(registerWorkshopContinuation(repo, { ...details, payload: { message: '请继续', action: 'stage4-online-reference' } }), /专项续作参数无效/);
  await assert.rejects(registerWorkshopContinuation(repo, { ...details, payload: { action: 'stage4-online-reference', context: {
    proposalPath: 'style.json', proposalSha256: 'a'.repeat(64), instruction: '原始完整交接消息',
  } } }), /专项续作参数无效/);
});

test('交接锁在路径核验过程中释放时，重新取得锁后只登记一次', async (t) => {
  const { repo, details } = await fixture();
  t.after(() => rm(repo, { recursive: true, force: true }));
  const exists = fs.existsSync;
  const lock = join(stateDirectory, 'continuations.lock');
  let released = false;
  /** 模拟检查时文件尚在，随后对同一路径的真实解析遇到文件已被移除。 */
  fs.existsSync = function checkLock(path) {
    if (!released && path === lock) {
      released = true;
      return true;
    }
    return exists(path);
  };
  syncBuiltinESMExports();
  try {
    const result = await registerWorkshopContinuation(repo, details);
    assert.equal(released, true);
    const state = JSON.parse(await readFile(join(stateDirectory, 'continuations.json'), 'utf8'));
    assert.equal(state.requests.filter((row) => row.id === result.requestId).length, 1);
  } finally {
    fs.existsSync = exists;
    syncBuiltinESMExports();
  }
});

test('不同进程共享单一账本且只有一个发送者', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const moduleUrl = pathToFileURL(resolve('skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs')).href;
  const script = `import { beginWorkshopContinuationDelivery } from ${JSON.stringify(moduleUrl)};\n`
    + `const result = await beginWorkshopContinuationDelivery(process.argv[1], {workItemPath:process.argv[2],requestId:process.argv[3]});\n`
    + 'process.stdout.write(JSON.stringify(result));';
  /** 独立进程使用同一状态目录竞争实际文件锁。 */
  function compete() {
    return new Promise((resolveRun, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, repo, workPath, requestId], {
        env: process.env, windowsHide: true,
      });
      let output = '';
      let error = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { error += chunk; });
      child.on('error', reject);
      child.on('close', (code) => code === 0 ? resolveRun(JSON.parse(output)) : reject(new Error(error)));
    });
  }
  const results = await Promise.all([compete(), compete()]);
  assert.equal(results.filter(({ canSend }) => canSend).length, 1);
  assert.equal(readWorkshopContinuation(repo, { workItemPath: workPath, requestId }).status, 'delivering');
});

test('结束的临时防重记录到期后不妨碍新的审阅', async () => {
  const { repo, workPath, details } = await fixture();
  const first = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId: first.requestId };
  const claim = await claimWorkshopContinuation(repo, { ...identity, claimId: randomUUID() });
  await recordWorkshopContinuation(repo, { ...identity, claimId: claim.claimId, status: 'completed', receipt: {} }, { verifyReceipt: () => true });
  const path = join(stateDirectory, 'continuations.json');
  const state = JSON.parse(await readFile(path, 'utf8'));
  state.requests.find(({ id }) => id === first.requestId).terminalAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  await writeFile(path, JSON.stringify(state));
  assert.notEqual((await registerWorkshopContinuation(repo, details)).requestId, first.requestId);
  const updated = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(updated.requests.some(({ id }) => id === first.requestId), false);
});

test('阻断提供真实缺项并允许用户重试，原来源变化时拒绝继续', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const claim = await claimWorkshopContinuation(repo, { ...identity, claimId: randomUUID() });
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
  assert.equal((await finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: first.deliveryId, result: 'failed' })).status, 'registered');
  const second = await beginWorkshopContinuationDelivery(repo, identity);
  assert.notEqual(second.deliveryId, first.deliveryId);
  await assert.rejects(finishWorkshopContinuationDelivery(repo, { ...identity, deliveryId: first.deliveryId, result: 'sent' }), /凭据无效/);
});

test('等待被占用的工作项时，其他项目仍可登记续作且两笔记录均保留', async (t) => {
  const first = await fixture();
  const second = await fixture();
  t.after(() => Promise.all([first, second].map(({ repo }) => rm(repo, { recursive: true, force: true }))));
  const { requestId } = await registerWorkshopContinuation(first.repo, first.details);
  let delivery;
  let other;
  await withWorkLock(first.repo, first.workPath, async () => {
    delivery = beginWorkshopContinuationDelivery(first.repo, { workItemPath: first.workPath, requestId });
    other = await registerWorkshopContinuation(second.repo, second.details);
  });
  assert.equal((await delivery).canSend, true);
  assert.equal(readWorkshopContinuation(second.repo, { workItemPath: second.workPath, requestId: other.requestId }).status, 'registered');
});

test('两个窗口同时抢占时只有一个发送所有者', async () => {
  const { repo, workPath, details } = await fixture();
  const { requestId } = await registerWorkshopContinuation(repo, details);
  const identity = { workItemPath: workPath, requestId };
  const results = await Promise.all([
    beginWorkshopContinuationDelivery(repo, identity),
    beginWorkshopContinuationDelivery(repo, identity),
  ]);
  assert.deepEqual(results.map((result) => result.canSend), [true, false]);
  assert.equal(readWorkshopContinuation(repo, identity).status, 'delivering');
});

test('发送途中关闭窗口后可领取，或凭可信回执恢复失败状态', async () => {
  const { repo, workPath, details, batch } = await fixture();
  const first = await registerWorkshopContinuation(repo, details);
  const firstIdentity = { workItemPath: workPath, requestId: first.requestId };
  await beginWorkshopContinuationDelivery(repo, firstIdentity);
  assert.equal((await claimWorkshopContinuation(repo, { ...firstIdentity, claimId: randomUUID() })).status, 'running');

  const second = await registerWorkshopContinuation(repo, await batch('second'));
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
