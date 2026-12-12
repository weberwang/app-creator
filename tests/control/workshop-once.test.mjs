import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFixture } from './controller-fixture.mjs';

const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));
const SHOW = 'show_app_workshop';

/** 每个用例只启动一个隔离连接，让同轮、跨轮和显式重开经过同一份服务端状态。 */
async function workshop(t) {
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'once' });
  const child = spawn(process.execPath, [MCP, '--compact-tools'], {
    cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: join(repo, 'tabs'),
      STAGE1_CONCEPT_REVIEW_TOKENS_DIR: join(repo, 'tokens') },
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.stdin.end();
    const [code] = await exited;
    await rm(repo, { recursive: true, force: true });
    assert.equal(code, 0);
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let sequence = 0;
  /** 一次写入同批调用，按请求编号关联乱序响应，避免把并发开卡测试变成串行测试。 */
  async function batch(method, params) {
    const ids = new Set();
    for (const input of params) {
      ids.add(++sequence);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: sequence, method, params: input }) + '\n');
    }
    const results = [];
    while (ids.size) {
      const { value, done } = await lines.next();
      assert.equal(done, false, '工坊提前断开连接');
      const packet = JSON.parse(value);
      assert.ok(ids.delete(packet.id));
      assert.ifError(packet.error);
      results.push(packet.result);
    }
    return results;
  }
  /** 对话标识由宿主提供，不混入业务工具参数。 */
  async function call(name, args, meta) {
    return (await batch('tools/call', [{ name, arguments: args, _meta: meta }]))[0];
  }
  await batch('initialize', [{ protocolVersion: '2025-11-25' }]);
  return { target: { projectPath: repo, workItemPath: workPath }, call, batch };
}

/** 首次展示需要真实的工坊外层会话和可挂载资源。 */
function opened(result) {
  assert.ok(!result.isError, result.content[0].text);
  assert.match(result._meta.ui.resourceUri, /project-workshop\.html$/);
  assert.ok(result.structuredContent.editorSession);
  return result.structuredContent;
}

/** 同轮复用不再要求宿主挂载第二张卡片。 */
function reused(result) {
  assert.ok(!result.isError, result.content[0].text);
  assert.equal(result.structuredContent.reused, true);
  assert.equal(result._meta?.ui, undefined);
  assert.equal(result.structuredContent.editorSession, undefined);
}

test('失败不占首次展示，重复查看和换稿复用同一工坊，原卡可进入新稿', async (t) => {
  const { target, call, batch } = await workshop(t);
  const meta = { 'codex/thread-id': 'thread-a', 'codex/turn-id': 'turn-1' };
  const args = { ...target, review: 'stage1_concept_review', conceptText: '第一稿，沿山谷收集萤火。' };
  assert.equal((await call('refresh_app_workshop', target, meta)).isError, true);
  assert.equal((await call(SHOW, { ...args, manifestPath: 'wrong.json' }, meta)).isError, true);
  const first = opened(await call(SHOW, args, meta));
  /** 旧卡只读取后端登记的刷新序号，不主动触发再次开卡。 */
  async function refreshState(revision) {
    const state = await call('read_workshop_refresh', { editorId: first.editorSession, revision }, meta);
    assert.ok(!state.isError, state.content[0].text);
    return state.structuredContent;
  }
  reused(await call(SHOW, target, meta));
  assert.equal((await refreshState(0)).revision, 1);
  const conceptText = '第二稿，用萤火点亮整条山路。';
  reused(await call('refresh_app_workshop', { ...args, conceptText }, meta));
  const updated = await refreshState(1);
  assert.equal(updated.revision, 2);
  const dashboard = await call('read_app_workshop', target, meta);
  const [entry] = dashboard.structuredContent.reviewEntries;
  assert.notEqual(entry.id, first.focusReviewId);
  assert.equal(updated.focusReviewId, entry.id);
  assert.equal(updated.workItemPath, target.workItemPath);
  const current = await call('open_workshop_inline_review', {
    editorId: first.editorSession, workItemPath: target.workItemPath, reviewId: entry.id,
  }, meta);
  assert.equal(current.structuredContent?.snapshot.conceptText, conceptText, current.content[0].text);
  // 模拟已挂载卡片的长轮询，通知必须随静默刷新返回，不能重新签发外层会话。
  const results = await batch('tools/call', [
    { name: 'read_workshop_refresh', arguments: { editorId: first.editorSession, revision: 2 }, _meta: meta },
    { name: 'refresh_app_workshop', arguments: target, _meta: meta },
  ]);
  reused(results.find((item) => item.structuredContent?.reused));
  assert.ok(results.some((item) => item.structuredContent?.revision === 3));
  opened(await call(SHOW, { ...target, reopen: true }, meta));
  assert.equal((await refreshState(3)).retired, true);
  reused(await call(SHOW, target, meta));
  opened(await call(SHOW, target, { ...meta, 'codex/turn-id': 'turn-2' }));
  opened(await call(SHOW, target, { ...meta, 'codex/thread-id': 'thread-b' }));
});

test('没有宿主轮次时并发请求同一项目也只开一次，其他项目可各自首开', async (t) => {
  const { target, call, batch } = await workshop(t);
  const request = { name: SHOW, arguments: target };
  const responses = await batch('tools/call', [request, request]);
  assert.equal(responses.filter((response) => response._meta?.ui).length, 1);
  for (const response of responses) (response._meta?.ui ? opened : reused)(response);
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'other' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  opened(await call(SHOW, { projectPath: repo, workItemPath: workPath }));
  reused(await call(SHOW, target));
});
