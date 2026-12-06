import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createWorkshopOrcaHandoff, ORCA_SESSION_ID_PATTERN } from '../../skills/app-workflow-control/scripts/runtime/workshop-orca-handoff.mjs';

const SESSION = '3540ecf3-47c3-4876-b825-81bf5d6b3595';
const OTHER = '1f2c3b4a-47c3-4876-b825-81bf5d6b3595';
const ADDRESS = `orca_session_id:${SESSION}`;

/** 构造 Orca CLI 的结构化输出。 */
function output(value, code = 0, stream = 'stdout') {
  return { code, [stream]: JSON.stringify(value) };
}

/** 构造本机聊天绑定结果。 */
function show(sessionId = SESSION, kind = 'chat') {
  return output({ ok: true, result: { kind, orcaSessionId: sessionId, places: [
    { hostId: 'local', worktreeId: 'workspace-1' }, { hostId: 'remote', worktreeId: 'outside' },
    { hostId: 'local', worktreeId: 'workspace-1' },
  ] } });
}

/** 构造 Orca 已接收审阅交接的回执。 */
function accepted(sessionId = SESSION) {
  return output({ ok: true, result: { status: 'accepted', receipt: { orcaSessionId: sessionId, requestId: 'accepted-id' } } });
}

/** 记录 CLI 参数并逐个返回预设结果。 */
function runner(...responses) {
  const calls = [];
  return {
    calls,
    execute: async (args) => {
      calls.push(args);
      if (!responses.length) throw new Error('未预设 CLI 结果');
      return responses.shift();
    },
  };
}

test('绑定指定 Orca 聊天并只在同一会话接收后确认', async () => {
  assert.ok(new RegExp(ORCA_SESSION_ID_PATTERN).test(`orca_session_id:${SESSION.toUpperCase()}`));
  const cli = runner(show(), accepted());
  const handoff = createWorkshopOrcaHandoff({ execute: cli.execute });
  const send = await handoff.bind(`orca_session_id:${SESSION.toUpperCase()}`);
  assert.deepEqual(send.workspaceIds, ['workspace-1']);
  await send('继续处理审阅', {});
  assert.deepEqual(cli.calls, [
    ['agent', 'show', '--id', ADDRESS, '--environment', 'local', '--json'],
    ['agent', 'send', '--id', ADDRESS, '--text', '继续处理审阅', '--environment', 'local', '--json'],
  ]);
});

test('Orca 使用本机右侧插件入口打开审阅', async () => {
  const cli = runner(output({ ok: true }), output({ ok: false }, 1));
  const handoff = createWorkshopOrcaHandoff({ execute: cli.execute });
  assert.equal(await handoff.openPanel(), true);
  assert.equal(await handoff.openPanel(), false);
  assert.deepEqual(cli.calls, Array.from({ length: 2 }, () =>
    ['plugin', 'open', 'local.app-creator-workshop', '--panel', 'workshop', '--environment', 'local', '--json']));
});

test('将原聊天的工作区转换为侧栏选择器，并复核本机项目路径', async () => {
  const path = process.cwd();
  const gitId = `repo::${path}`;
  const wrongId = `repo::${tmpdir()}`;
  const folderId = 'folder:main';
  const cli = runner(
    output({ ok: true, result: { worktree: { id: gitId, hostId: 'local', path, identity: { key: 'wt2:local:demo' } } } }),
    output({ ok: true, result: { worktree: { id: wrongId, hostId: 'local', path: tmpdir() } } }),
    output({ ok: true, result: { worktree: { id: folderId, hostId: 'local', path } } }),
  );
  const handoff = createWorkshopOrcaHandoff({ execute: cli.execute });
  assert.deepEqual(await handoff.panelWorkspaces([gitId, wrongId, folderId], path), ['identity:wt2:local:demo', folderId]);
  assert.deepEqual(cli.calls.map((args) => args[3]), [`id:${gitId}`, `id:${wrongId}`, folderId]);
});

test('拒绝格式错误、终端和不匹配的聊天', async () => {
  const cli = runner(show(SESSION, 'terminal'), show(OTHER));
  const handoff = createWorkshopOrcaHandoff({ execute: cli.execute });
  await assert.rejects(handoff.bind('not-a-session'), /标识无效/);
  await assert.rejects(handoff.bind(SESSION), /无法绑定/);
  await assert.rejects(handoff.bind(SESSION), /无法绑定/);
  assert.equal(cli.calls.length, 2);
});

test('回执丢失时仅重放原请求，避免重复发送', async () => {
  const timeout = { ok: false, error: { code: 'runtime_timeout', data: { orchestrationRequestId: 'original-id' } } };
  const cli = runner(show(), output(timeout, 1, 'stderr'), accepted());
  const send = await createWorkshopOrcaHandoff({ execute: cli.execute }).bind(SESSION);
  const state = {};
  await assert.rejects(send('继续处理审阅', state), /重试交接/);
  assert.equal(state.retryRequestId, 'original-id');
  await send('继续处理审阅', state);
  assert.deepEqual(state, {});
  assert.deepEqual(cli.calls[2], [
    'agent', 'send', '--id', ADDRESS, '--text', '继续处理审阅', '--environment', 'local', '--json',
    '--retry-request', 'original-id',
  ]);
});

test('未知结果且没有重放标识时禁止再次首发', async () => {
  const unknown = { ok: false, error: { code: 'operation_unknown' } };
  const cli = runner(show(), output(unknown, 1));
  const send = await createWorkshopOrcaHandoff({ execute: cli.execute }).bind(SESSION);
  const state = {};
  await assert.rejects(send('继续处理审阅', state), /不确定/);
  await assert.rejects(send('继续处理审阅', state), /不确定/);
  assert.equal(cli.calls.length, 2);
});

test('拒绝交接可安全重试，输出异常和错误会话回执不能视为成功', async () => {
  const refusal = { ok: false, error: { code: 'agent_closed', message: '包含内部详情' } };
  const cli = runner(show(), output(refusal, 1, 'stderr'), accepted(OTHER));
  const send = await createWorkshopOrcaHandoff({ execute: cli.execute }).bind(SESSION);
  const state = {};
  await assert.rejects(send('继续处理审阅', state), (error) => !error.message.includes('内部详情'));
  assert.deepEqual(state, {});
  await assert.rejects(send('继续处理审阅', state), /不可确认/);
  assert.equal(state.uncertain, true);
  await assert.rejects(send('继续处理审阅', state), /不确定/);
  assert.equal(cli.calls.length, 3);
});

test('无结构化输出的执行结果不会盲目重复发送', async () => {
  const cli = runner(show(), { code: 1, stderr: 'timeout' });
  const send = await createWorkshopOrcaHandoff({ execute: cli.execute }).bind(SESSION);
  const state = {};
  await assert.rejects(send('继续处理审阅', state), /不可确认/);
  assert.equal(state.uncertain, true);
  await assert.rejects(send('继续处理审阅', state), /不确定/);
  assert.equal(cli.calls.length, 2);
});

test('可证明未发送的超时允许重新发送，已有重放标识则保留', async () => {
  const unsent = { ok: false, error: { code: 'runtime_timeout', data: { requestSent: false } } };
  const noEffects = { ok: false, error: { code: 'operation_unknown', data: { effectsApplied: false } } };
  const lost = { ok: false, error: { code: 'runtime_timeout', data: { orchestrationRequestId: 'first-id' } } };
  const cli = runner(show(), output(unsent, 1), output(lost, 1), output(noEffects, 1), accepted());
  const send = await createWorkshopOrcaHandoff({ execute: cli.execute }).bind(SESSION);
  const state = {};
  await assert.rejects(send('继续处理审阅', state), /重试/);
  assert.deepEqual(state, {});
  await assert.rejects(send('继续处理审阅', state), /重试/);
  assert.equal(state.retryRequestId, 'first-id');
  await assert.rejects(send('继续处理审阅', state), /重试/);
  assert.equal(state.retryRequestId, 'first-id');
  await send('继续处理审阅', state);
  assert.deepEqual(state, {});
  assert.ok(!cli.calls[2].includes('--retry-request'));
  assert.equal(cli.calls[3].at(-1), 'first-id');
  assert.equal(cli.calls[4].at(-1), 'first-id');
});

test('重放失败提供不同标识时保留最初请求，非零进程不能宣称成功', async () => {
  const lost = (id) => ({ ok: false, error: { code: 'runtime_unavailable', data: { orchestrationRequestId: id } } });
  const badExit = { ...accepted(), code: 1 };
  const cli = runner(show(), output(lost('first-id'), 1), output(lost('different-id'), 1), badExit);
  const send = await createWorkshopOrcaHandoff({ execute: cli.execute }).bind(SESSION);
  const state = {};
  await assert.rejects(send('继续处理审阅', state), /重试/);
  await assert.rejects(send('继续处理审阅', state), /重试/);
  assert.equal(state.retryRequestId, 'first-id');
  await assert.rejects(send('继续处理审阅', state), /不可确认/);
  assert.equal(state.retryRequestId, 'first-id');
  assert.equal(cli.calls[3].at(-1), 'first-id');
});
