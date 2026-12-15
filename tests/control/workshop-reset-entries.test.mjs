import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { put, readWork } from './controller-fixture.mjs';

const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));
const stage = 'requirements-scope';

/** 全程共用一个 stdio 连接，重启服务会丢失待测的会话内入口。 */
async function connect(t, root) {
  const child = spawn(process.execPath, [MCP, '--compact-tools'], {
    cwd: root, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: join(root, 'tabs'),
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
  const before = await readWork(repo, workItemPath);
  const { token } = await call('preview_app_workshop_reset', { ...target, targetStage: stage, reason: '重新确定收费方式' });
  const receipt = await call('apply_app_workshop_reset', { projectPath: repo, token });
  assert.equal(receipt.reset, true);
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
  const next = await call('refresh_app_workshop', { ...target, ...review });
  assert.notEqual(next.focusReviewId, old.reviewId);
  const opened = await call('open_workshop_inline_review', { editorId, workItemPath, reviewId: next.focusReviewId });
  assert.equal(opened.snapshot.decision, 'PENDING');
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
