import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInThisContext } from 'node:vm';
import { createWorkshopFailure } from '../../skills/app-workflow-control/scripts/runtime/workshop-failure.mjs';
import { repoPath, WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';

/** 用真实服务触发参数校验及断线返回，正文保留协议语义，诊断不接收表单或附件。 */
test('工坊工具异常只携带已注册工具、清单版本和内部调用位置', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'workshop-failure-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const manifest = new URL('../../packages/codex-plugin/plugin.json', import.meta.url);
  const { version } = JSON.parse(await readFile(manifest, 'utf8'));
  await withWorkshopMcp(repo, async call => {
    const privateKey = 'C:\\Users\\example\\private-note.txt\n    at test (file:///private.mjs:123:1)';
    const invalid = await call('show_app_workshop', { [privateKey]: '测试私密参数' });
    assert.equal(invalid.isError, true);
    assert.equal(invalid.content[0].text, '不支持的参数：' + privateKey);
    const { diagnostic } = invalid.structuredContent;
    assert.deepEqual(diagnostic, { code: 'TOOL_ERROR', tool: 'show_app_workshop', version, frames: diagnostic.frames });
    assert.ok(diagnostic.frames.length > 0 && diagnostic.frames.length <= 3);
    for (const frame of diagnostic.frames) assert.match(frame, /^module-entity-review-mcp\.mjs:[1-9]\d*$/);
    const unknown = await call('unregistered_private_tool', { name: 'show_app_workshop' });
    assert.equal(unknown.structuredContent.diagnostic.tool, undefined);
    assert.doesNotMatch(JSON.stringify(unknown.structuredContent), /private|show_app_workshop/);

    for (const name of ['submit_stage1_concept_review', 'unknown_private_action']) {
      const missing = await call('call_workshop_inline_review', { editorId: 'X'.repeat(32), name,
        arguments: { token: 'private-token', feedback: '未保存正文', attachments: [privateKey] } });
      assert.equal(missing.isError, true);
      assert.equal(missing.structuredContent.inlineSessionMissing, true);
      assert.equal(missing.content[0].text, '审阅连接已中断，本次操作未执行。');
      const detail = missing.structuredContent.diagnostic;
      assert.equal(detail.code, 'INLINE_SESSION_MISSING');
      assert.equal(detail.tool, name.startsWith('submit') ? name : 'call_workshop_inline_review');
      assert.match(detail.frames[0], /^module-entity-review-mcp\.mjs:[1-9]\d*$/);
      assert.doesNotMatch(JSON.stringify(detail), /private|未保存正文|XXXX/);
    }
  });
});

/** 伪造内部路径和行号也不能转为可信定位，错误码不能授权自动重试。 */
test('工坊拒绝伪造堆栈、私有错误码和非数字版本，保留已决定标志', () => {
  const fail = createWorkshopFailure([{ name: 'read_app_workshop' }], '3.8.7-private');
  const source = new URL('../../skills/app-workflow-control/scripts/runtime/records.mjs', import.meta.url);
  for (const code of ['PRIVATE_TOKEN_123', 'INLINE_SESSION_MISSING']) {
    const error = new WorkflowError('private', code);
    error.stack = 'WorkflowError: private\n    at injected (' + source + ':987:23)';
    assert.deepEqual(fail(error, 'private').structuredContent, { diagnostic: { code: 'TOOL_ERROR' } });
  }
  const filename = new URL('private-token.mjs', source).href;
  const virtual = runInThisContext('new Error("private")', { filename });
  assert.deepEqual(fail(virtual).structuredContent, { diagnostic: { code: 'TOOL_ERROR' } });
  const stale = fail(new WorkflowError('稿件已确认', 'REVIEW_DECIDED'), 'read_app_workshop');
  assert.deepEqual(stale.structuredContent, { stale: true, diagnostic: { code: 'REVIEW_DECIDED', tool: 'read_app_workshop' } });
  assert.deepEqual(stale.content, [{ type: 'text', text: '稿件已确认' }]);
});

/** 工坊运行时抛出的真实异常应保留源文件行号，测试调用者和注入消息不进入诊断。 */
test('工坊运行时异常按实际模块定位，诊断结束后恢复原堆栈格式化器', () => {
  const fail = createWorkshopFailure([], '1.2.3');
  const previous = Error.prepareStackTrace;
  assert.throws(() => repoPath('.', '../private'), error => {
    const { diagnostic } = fail(error).structuredContent;
    assert.equal(diagnostic.code, 'INVALID_INPUT');
    assert.equal(diagnostic.frames.length, 1);
    assert.match(diagnostic.frames[0], /^runtime\/io\.mjs:[1-9]\d*$/);
    assert.doesNotMatch(JSON.stringify(diagnostic), /private|workshop-failure/);
    return true;
  });
  assert.equal(Error.prepareStackTrace, previous);
});
