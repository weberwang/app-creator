import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFixture } from './controller-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';

/** 对正常调用保留工坊原始报错，方便定位失败步骤。 */
function success(result) {
  assert.ok(!result.isError, result.content?.[0]?.text);
  return result.structuredContent;
}

test('工坊拒绝 MCP 重启请求，宿主重启进程后原卡能读回同一份待审稿', { timeout: 30000 }, async t => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'restart' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const options = { compact: true, env: {
    WORKSHOP_REVIEW_TABS_DIR: join(repo, 'tabs'), STAGE1_CONCEPT_REVIEW_TOKENS_DIR: join(repo, 'tokens'),
    WORKSHOP_CONTINUATION_STATE_DIR: join(repo, 'continuations'),
  } };
  const meta = { threadId: 'restart' };
  const target = { projectPath: repo, workItemPath: workPath };
  const input = { ...target, review: 'stage1_concept_review', conceptText: '雨夜巡逻，寻找遗失的地图。' };
  let poll, open, reconnectKey;
  await withWorkshopMcp(repo, async call => {
    const rejected = await call('restart_workshop_service', {}, meta);
    assert.equal(rejected.isError, true);
    assert.match(rejected.content[0].text, /未知工具：restart_workshop_service/);
    const shown = success(await call('show_app_workshop', input, meta));
    const card = { ...target, editorId: shown.editorSession };
    poll = { ...card, revision: shown.refreshRevision };
    open = { ...card, reviewId: shown.focusReviewId };
    const before = success(await call('open_workshop_inline_review', open, meta)).snapshot;
    reconnectKey = before.reconnectKey;
    assert.ok(reconnectKey);
    assert.equal(before.decision, 'PENDING');
    assert.deepEqual(success(await call('read_workshop_refresh', poll, meta)), { revision: poll.revision, changed: false });
  }, options);

  // 夹具等待上一进程退出。新进程仅凭原卡参数和落盘材料恢复，不能重新送审。
  await withWorkshopMcp(repo, async call => {
    const resumed = success(await call('read_workshop_refresh', poll, meta));
    assert.deepEqual(resumed, { revision: poll.revision + 1, changed: true, reconnected: true });
    const after = success(await call('open_workshop_inline_review', open, meta)).snapshot;
    assert.equal(after.reconnectKey, reconnectKey);
    assert.equal(after.decision, 'PENDING');
    assert.equal(after.conceptText, input.conceptText);
    assert.deepEqual(success(await call('read_workshop_refresh', { ...poll, revision: resumed.revision }, meta)),
      { revision: resumed.revision, changed: false });
  }, options);
});
