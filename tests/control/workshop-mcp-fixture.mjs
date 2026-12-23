import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** 使用仓库真实的工坊服务，进程与临时项目一同退出。 */
export const MCP = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', import.meta.url));

/** 先取得真实总览会话，再发出依赖该会话身份的卡内调用。 */
export async function withWorkshopMcp(repo, run, { compact = false, onForm, capabilities = onForm ? { elicitation: { form: {} } } : {}, env = {} } = {}) {
  // 紧凑模式走插件的实际守护入口，验证原生表单、取消和审阅回执都能双向转发。
  const entry = compact ? fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workshop-service.mjs', import.meta.url)) : MCP;
  const child = spawn(process.execPath, [entry], { cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_DASHBOARD_DIR: join(repo, 'workshop-dashboards'),
      WORKSHOP_REVIEW_TABS_DIR: process.env.WORKSHOP_REVIEW_TABS_DIR ?? join(repo, 'tabs'), ...env } });
  const exited = once(child, 'exit');
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  /** 保留本次编号，表单等待期间允许第二次工具调用模拟其他卡片并发提交。 */
  async function request(method, params) {
    const requestId = ++id;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    while (true) {
      const { value } = await reader.next();
      const packet = JSON.parse(value);
      if (packet.method === 'elicitation/create') {
        assert.ok(onForm, '未预期的聊天表单');
        let cancelled = false;
        /** 取消外层调用后仍回传迟到的答复，验证服务端解绑的是这一次表单。 */
        function cancel() {
          cancelled = true;
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } }) + '\n');
        }
        const result = await onForm(packet.params, cancel);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: packet.id, result }) + '\n');
        if (cancelled) {
          const notification = JSON.parse((await reader.next()).value);
          assert.equal(notification.method, 'notifications/cancelled');
          assert.equal(notification.params.requestId, packet.id);
          return;
        }
        continue;
      }
      assert.equal(packet.id, requestId);
      assert.ifError(packet.error);
      return packet.result;
    }
  }
  try {
    await request('initialize', { protocolVersion: '2025-11-25', capabilities });
    await run((name, args, meta) => request('tools/call', { name, arguments: args, _meta: meta }));
  } finally {
    child.stdin.end();
    assert.equal((await exited)[0], 0);
  }
}

/** 为每个临时项目隔离表单、令牌、续作和预览。所有批准均经真实的服务端发起请求。 */
export async function withChatMcp(repo, run, { compact = false, capabilities } = {}) {
  const answers = [];
  const dirs = ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR',
    'STAGE4_STYLE_REVIEW_TOKENS_DIR', 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR', 'STAGE5_REVIEW_TOKENS_DIR',
    'V2_SKETCH_REVIEW_TOKENS_DIR', 'WORKSHOP_REVIEW_TABS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR',
    'WORKSHOP_CONTINUATION_STATE_DIR', 'V1_ENTITY_REVIEW_LINKS_DIR'];
  const env = Object.fromEntries(dirs.map((key) => [key, join(repo, 'chat-test', key)]));
  /** 意外求签即失败，避免把重复调用误算成幂等。 */
  async function onForm(form, cancel) {
    assert.equal(form.mode, 'form');
    assert.equal(form.requestedSchema.properties.confirm.default, false);
    const answer = answers.shift();
    assert.ok(answer, '不应请求另一份表单 · ' + form.message);
    return typeof answer === 'function' ? answer(form, cancel) : answer;
  }
  await withWorkshopMcp(repo, async (raw) => {
    /** MCP 业务异常由用例显式声明，正常结果只取结构化内容。 */
    async function call(name, args, error) {
      const result = compact && name === 'read_workshop_chat'
        ? await raw('read_workshop', { query: name, ...args }) : await raw(name, args);
      // MCP 取消后不再返回原请求的业务响应。
      if (!result && !error) return;
      assert.equal(Boolean(result.isError), Boolean(error), result.content?.[0]?.text);
      if (error) assert.match(result.content[0].text, error);
      return result.structuredContent;
    }
    await run(call, (answer) => answers.push(answer));
    assert.equal(answers.length, 0, '预期的表单未出现');
  }, { compact, capabilities, env, onForm });
}
