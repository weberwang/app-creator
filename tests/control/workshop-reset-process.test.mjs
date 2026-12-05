import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFixture, putJson, readWork } from './controller-fixture.mjs';

const MCP = process.env.WORKSHOP_TEST_MCP
  ?? fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

/** 每次请求都启动独立的 MCP 进程，覆盖 Codex 重连后的真实工具分发。 */
function resetCall(repo, name, args) {
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: { projectPath: repo, ...args } } },
  ];
  const completed = spawnSync(process.execPath, [MCP], {
    cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, WORKSHOP_RESET_PREVIEWS_DIR: join(repo, 'test-plugin-data', 'reset-previews') },
    input: `${requests.map((request) => JSON.stringify(request)).join('\n')}\n`,
  });
  assert.equal(completed.status, 0, completed.error?.message || completed.stderr);
  const reply = completed.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line)).find(({ id }) => id === 2);
  assert.ok(reply);
  assert.ifError(reply.error);
  assert.ok(!reply.result?.isError, reply.result?.content?.[0]?.text);
  return reply.result.structuredContent;
}

test('重置预览可跨 MCP 重连确认，返工模块仍可改选更早的 V 阶段', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'reset-reconnect' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.visual.stage = 'V5';
  work.globalState = 'REVIEW';
  await putJson(repo, workPath, work);
  const previewTool = 'preview_app_workshop_reset';
  const applyTool = 'apply_app_workshop_reset';
  const inputs = { workItemPath: workPath, reason: '重新审阅当前模块' };

  const initial = resetCall(repo, previewTool, { ...inputs, targetStage: 'V3' });
  assert.deepEqual(initial.affectedStages.map(({ id }) => id), ['V3', 'V4', 'V5']);
  const confirmed = resetCall(repo, applyTool, { token: initial.token });
  assert.equal(confirmed.targetStage, 'V3');
  const returned = await readWork(repo, workPath);
  assert.equal(returned.visual.stage, 'V3');
  assert.equal(returned.globalState, 'RETURN');
  const dashboard = resetCall(repo, 'read_app_workshop', { workItemPath: workPath });
  assert.deepEqual(dashboard.current.resetTargets.map(({ id }) => id), ['V1', 'V2', 'V3']);
  assert.deepEqual(resetCall(repo, applyTool, { token: initial.token }), confirmed);
  assert.equal((await readWork(repo, workPath)).revision, returned.revision);

  const earlier = resetCall(repo, previewTool, { ...inputs, targetStage: 'V2' });
  assert.deepEqual(earlier.affectedStages.map(({ id }) => id), ['V2', 'V3']);
  assert.equal(resetCall(repo, applyTool, { token: earlier.token }).targetStage, 'V2');
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V2');
});
