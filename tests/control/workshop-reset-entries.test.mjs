import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { frozenReview, put, readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';

const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));
const stage = 'requirements-scope';

/** 全程共用一个 stdio 连接，重启服务会丢失待测的会话内入口。 */
async function connect(t, root) {
  const child = spawn(process.execPath, [MCP, '--compact-tools'], {
    cwd: root, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: join(root, 'tabs'),
      WORKSHOP_CONTINUATION_STATE_DIR: join(root, 'continuations'),
      STAGE2_REVIEW_TOKENS_DIR: join(root, 'tokens'), WORKSHOP_RESET_PREVIEWS_DIR: join(root, 'previews') },
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.stdin.end();
    const [code] = await exited;
    await rm(root, { recursive: true, force: true });
    assert.equal(code, 0);
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  /** 串行提交真实宿主请求，校验每个响应对应的请求编号。 */
  async function request(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const line = await lines.next();
    assert.equal(line.done, false);
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.ifError(reply.error);
    return reply.result;
  }
  await request('initialize', { protocolVersion: '2025-11-25' });
  return async (name, args, expectError = false) => {
    const result = await request('tools/call', { name, arguments: args });
    assert.equal(Boolean(result.isError), Boolean(expectError), result.content[0].text);
    if (expectError) assert.match(result.content[0].text, expectError);
    return result.structuredContent;
  };
}

test('阶段 2 原地重置后，同连接的旧待审入口失效，重送可用且其他项目不受影响', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'reset-entries-'));
  const call = await connect(t, repo);
  /** 从产品规划阶段初始化，模拟重置前后阶段号和全局状态都没有变化的情形。 */
  async function project(id) {
    const { metadata } = await initializeWork({ repo, args: {
      id, type: 'PROJECT', stack: 'flutter', stage, 'project-id': id, objective: '验证盈利模式审阅',
    } });
    return { projectPath: repo, workItemPath: metadata.workItemPath };
  }
  const target = await project('target');
  const other = await project('other');
  const review = { review: 'stage2_review', kind: 'monetization', briefText: '一次付费后使用全部功能。' };
  const first = await call('show_app_workshop', { ...target, ...review });
  const sibling = await call('show_app_workshop', { ...other, ...review });
  const { workItemPath } = target;
  const editorId = first.editorSession;
  const old = { editorId, workItemPath, reviewId: first.focusReviewId };
  const pending = first.reviewEntries.find((entry) => entry.id === old.reviewId);
  assert.ok(pending.openable && pending.historyId);
  const original = await call('open_workshop_inline_review', old);
  assert.equal(original.previousReview, undefined);
  const before = await readWork(repo, workItemPath);
  const { token } = await call('preview_app_workshop_reset', { ...target, targetStage: stage, reason: '重新确定收费方式' });
  const receipt = await call('apply_app_workshop_reset', { projectPath: repo, token });
  assert.equal(receipt.reset, true);
  const request = receipt.workshopContinuation;
  assert.equal(request.workItemPath, workItemPath);
  assert.match(request.message, /已重置阶段「产品定义与版本规划」.*重新确定收费方式.*claim_workshop_continuation/su);
  assert.ok(!request.message.includes(token) && !request.message.includes(repo));
  const id = { ...target, requestId: request.requestId };
  const { deliveryId } = await call('begin_workshop_continuation_delivery', id);
  await call('finish_workshop_continuation_delivery', { ...id, deliveryId, result: 'sent' });
  // 刷新或重复确认只回读原结果，不新建任务，也不再向宿主发消息。
  const replay = await call('apply_app_workshop_reset', { projectPath: repo, token });
  assert.equal(replay.workshopContinuation.requestId, request.requestId);
  assert.equal(replay.workshopContinuation.status, 'waiting');
  assert.equal((await call('begin_workshop_continuation_delivery', id)).canSend, false);
  const claimId = randomUUID();
  const claim = await call('claim_workshop_continuation', { requestId: request.requestId, claimId });
  assert.equal(claim.payload.action, 'stage-reset');
  assert.equal(claim.payload.context.targetStage, stage);
  assert.equal(claim.payload.context.revision, String(receipt.revision));
  assert.match(claim.instruction, /按重置原因修订.*不得重复重置/u);
  const after = await readWork(repo, workItemPath);
  assert.deepEqual([after.stageId, after.globalState, after.revision], [stage, 'INTAKE', before.revision + 1]);
  const refreshed = await call('read_app_workshop', target);
  assert.deepEqual(refreshed.reviewEntries.filter((entry) => entry.workItemPath === workItemPath), []);
  await call('open_workshop_inline_review', old, /审阅已变化/);
  assert.equal(receipt.revision, after.revision);
  const { record } = await call('read_workshop_history', { ...target, recordId: pending.historyId });
  assert.equal(record.status, 'RESET');
  assert.equal(record.events.at(-1).feedback, '重新确定收费方式');
  // 即使用户还停留在已打开的旧子卡，也不能用旧令牌批准新一轮。
  await call('call_workshop_inline_review', { editorId: original.snapshot.editorSession, name: 'submit_stage2_review',
    arguments: { token: original.snapshot.token, decision: 'REJECTED', feedback: '这条旧意见不能写入' } }, /已变化/);
  assert.equal((await readWork(repo, workItemPath)).revision, after.revision);
  const siblingCard = await call('read_app_workshop', other);
  assert.ok(siblingCard.reviewEntries.some((entry) => entry.id === sibling.focusReviewId && entry.openable));
  const previousReview = { workItemPath, requestId: request.requestId, claimId };
  const next = await call('refresh_app_workshop', { ...target, ...review, previousReview });
  assert.equal((await call('read_workshop_continuation', id)).status, 'review-ready');
  assert.notEqual(next.focusReviewId, old.reviewId);
  const opened = await call('open_workshop_inline_review', { editorId, workItemPath, reviewId: next.focusReviewId });
  assert.equal(opened.snapshot.decision, 'PENDING');
  // 连续重置同一阶段，已被下一轮取代的请求不得再发起返工。
  const requests = [];
  for (const reason of ['重排价格', '补充购买条件']) {
    const preview = await call('preview_app_workshop_reset', { ...target, targetStage: stage, reason });
    const result = await call('apply_app_workshop_reset', { projectPath: repo, token: preview.token });
    requests.push(result.workshopContinuation.requestId);
  }
  assert.notEqual(requests[0], requests[1]);
  await call('claim_workshop_continuation', { requestId: requests[0], claimId: randomUUID() }, /工作项已换版/);
});

test('同名批次按实际确认时间回退，重连和重置后重新核对轮次与材料', async (t) => {
  const { repo, workPath: workItemPath, call: panel, save, manifestPath } = await setup(t);
  const scope = { projectPath: repo, workItemPath };
  /** 先送审的批次后确认，区分送审时间、标题和决定时间。 */
  async function display(reviewId) {
    const path = await put(repo, 'approval/' + reviewId + '.txt', '显示规则');
    const source = await save({ kind: 'display-requirements', reviewId, title: '显示需求',
      items: [{ id: 'main', title: '内容', artifacts: [await frozenReview(repo, path)] }] }, 'approval/' + reviewId + '.json');
    const args = { workItemPath, manifestPath: source };
    return { ...await panel('show_stage5_review', args), path, args };
  }
  const first = await display('first');
  const second = await display('second');
  const rejected = await display('rejected');
  for (const { token } of [second, first]) await panel('submit_stage5_review', { token, decision: 'APPROVED' });
  await panel('submit_stage5_review', { token: rejected.token, decision: 'REJECTED', feedback: '调整说明' });
  let reviewId;
  let target;
  await withChatMcp(repo, async (call) => {
    const dashboard = await call('show_app_workshop', { ...scope, review: 'stage5_review', manifestPath });
    reviewId = dashboard.focusReviewId;
    const opened = await call('open_workshop_inline_review', { editorId: dashboard.editorSession, workItemPath, reviewId });
    target = opened.previousReview;
    assert.match(target?.id ?? '', /^[a-f0-9]{64}$/);
    assert.deepEqual(target, { id: target.id, workItemPath, title: '显示需求', stageId: 'scene-production',
      visualStage: 'V1', batchId: 'first', historyId: first.historyId });
  });
  // 换连接后原来的子会话已失效，按同一代次从工作项重建，不应缓存第一次开卡的目标。
  await withChatMcp(repo, async (call) => {
    const { editorSession: editorId } = await call('show_app_workshop', scope);
    /** 反复打开同一张待审卡，验证每次都按当前有效决定定位。 */
    const previous = async () => (await call('open_workshop_inline_review', { editorId, workItemPath, reviewId })).previousReview;
    assert.deepEqual(await previous(), target);
    const request = { ...scope, reviewId: target.id, reason: '修改显示规则' };
    const preview = await call('preview_app_workshop_review_reset', request);
    assert.equal(preview.review.historyId, target.historyId);
    assert.equal(preview.review.batchId, 'first');
    await call('apply_app_workshop_review_reset', { projectPath: repo, token: preview.token });
    assert.equal((await previous()).historyId, second.historyId);
    const again = await panel('show_stage5_review', first.args);
    await panel('submit_stage5_review', { token: again.token, decision: 'APPROVED' });
    assert.notEqual(again.historyId, first.historyId);
    assert.equal((await previous()).historyId, again.historyId);
    assert.equal((await call('preview_app_workshop_review_reset', request)).review.historyId, again.historyId);
    await put(repo, first.path, '已修改');
    assert.equal((await previous()).historyId, second.historyId);
    await put(repo, second.path, '已修改');
    assert.equal(await previous(), undefined);
  });
});

test('同一工坊内重新审阅当前材料，旧入口失效，新卡可直接提交意见', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'recheck-inline-'));
  const call = await connect(t, repo);
  const { metadata: { workItemPath } } = await initializeWork({ repo, args: {
    id: 'recheck', type: 'PROJECT', stack: 'flutter', stage, objective: '重新审阅收费方案',
  } });
  const target = { projectPath: repo, workItemPath };
  const briefPath = await put(repo, 'docs/pricing.md', '付费下载。');
  const dashboard = await call('show_app_workshop', { ...target, review: 'stage2_review', kind: 'monetization', briefPath });
  const editorId = dashboard.editorSession;
  const old = { editorId, workItemPath, reviewId: dashboard.focusReviewId };
  const prior = await call('open_workshop_inline_review', old);
  await put(repo, briefPath, '本版不收费。');
  // 旧会话从总览退出，阶段内仍可针对新材料发起重审。
  assert.deepEqual((await call('read_app_workshop', target)).reviewEntries, []);
  const { reviews } = await call('read_app_workshop_stage', { ...target, stageId: stage });
  const row = reviews.find((item) => item.kind === 'monetization');
  assert.ok(row.recheck.key);
  assert.equal(row.openable, false);
  await call('open_workshop_inline_review', old, /已变化/);
  const request = { editorId, workItemPath, reviewId: row.id, recheckKey: row.recheck.key };
  const { snapshot, resumeReviewId } = await call('open_workshop_inline_review', request);
  assert.notEqual(snapshot.token, prior.snapshot.token);
  assert.equal(snapshot.reviewText, '本版不收费。');
  await call('open_workshop_inline_review', request, /已变化/);
  // 从阶段返回再打开和连接中断后自动回读都只能恢复本次稿件，不能沿用旧稿或再次产生重审。
  const [entry] = (await call('read_app_workshop', target)).reviewEntries;
  assert.equal(entry.id, row.id);
  assert.notEqual(prior.snapshot.reconnectKey, snapshot.reconnectKey);
  assert.match(resumeReviewId, /^round:/u);
  for (const reviewId of [entry.id, resumeReviewId]) {
    const resumed = await call('open_workshop_inline_review', { editorId, workItemPath, reviewId });
    assert.equal(resumed.snapshot.reconnectKey, snapshot.reconnectKey);
    assert.equal(resumed.snapshot.reviewVersion, snapshot.reviewVersion);
  }
  await call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_stage2_review',
    arguments: { token: snapshot.token, decision: 'REJECTED', feedback: '请补充后续成本说明。' } });
  const updated = await call('read_app_workshop_stage', { ...target, stageId: stage });
  assert.equal(updated.reviews.find((item) => item.id === row.id).decision, 'REJECTED');
  assert.deepEqual((await call('read_app_workshop', target)).reviewEntries.map((entry) => entry.decision), ['REJECTED']);
});
