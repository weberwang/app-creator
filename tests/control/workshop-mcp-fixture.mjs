import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** 使用仓库真实的工坊服务，进程与临时项目一同退出。 */
export const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

/** 先取得真实总览会话，再发出依赖该会话身份的卡内调用。 */
export async function withWorkshopMcp(repo, run) {
  const child = spawn(process.execPath, [MCP], { cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_DASHBOARD_DIR: join(repo, 'workshop-dashboards'), WORKSHOP_REVIEW_TABS_DIR: process.env.WORKSHOP_REVIEW_TABS_DIR ?? join(repo, 'tabs') } });
  const exited = once(child, 'exit');
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  /** 串行匹配真实 MCP 响应，保持卡内调用顺序。 */
  async function request(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })}\n`);
    const { value } = await reader.next();
    const packet = JSON.parse(value);
    assert.equal(packet.id, id);
    assert.ifError(packet.error);
    return packet.result;
  }
  try {
    await request('initialize', { protocolVersion: '2025-11-25' });
    await run((name, args, meta) => request('tools/call', { name, arguments: args, _meta: meta }));
  } finally {
    child.stdin.end();
    assert.equal((await exited)[0], 0);
  }
}
