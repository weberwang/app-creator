import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createFixture } from './controller-fixture.mjs';

const service = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workshop-service.mjs', import.meta.url));
const restart = 'restart_workshop_service';

/** 仅在测试子进程中注入故障。每代 Worker 留下一条启动记录，守护入口和业务代码均无需测试开关。 */
const preload = `
  import { appendFileSync, existsSync, unlinkSync } from 'node:fs';
  import { isMainThread, parentPort, threadId } from 'node:worker_threads';
  if (!isMainThread) {
    appendFileSync('worker-starts', threadId + '\\n');
    // 在业务模块加载前退出，验证仅收到 Worker 的 online 事件不能算重启成功。
    if (existsSync('fail-start')) {
      unlinkSync('fail-start');
      process.exit(1);
    }
    /** 初始化后才监听业务消息，避免在工坊注册处理器之前意外消费握手。 */
    function recordCall(message) {
      if (message?.method === 'tools/call') appendFileSync('deliveries', message.params.name + '\\n');
    }
    /** 先消费信号再退出或阻塞，避免新一代重复触发相同故障。 */
    function injectFault() {
      if (existsSync('crash')) {
        unlinkSync('crash');
        process.exit(1);
      }
      if (!existsSync('stall')) return;
      unlinkSync('stall');
      if (!existsSync('blocked')) parentPort.on('message', recordCall);
      const gate = new Int32Array(new SharedArrayBuffer(4));
      const deadline = Date.now() + 8000;
      appendFileSync('blocked', '1');
      // 只阻塞测试 Worker，收到外层拒绝回执后由测试放行。超时兜底防止失败时挂住。
      while (!existsSync('release') && Date.now() < deadline) Atomics.wait(gate, 0, 0, 20);
    }
    setInterval(injectFault, 20).unref();
  }
`;

/** 只开一条 stdio 连接，重启前后宿主、原卡及项目路径均保持不变。 */
async function connect(t) {
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'restart' });
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), service], {
    cwd: repo, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, WORKSHOP_REVIEW_TABS_DIR: join(repo, 'tabs'), WORKSHOP_DASHBOARD_DIR: join(repo, 'dashboards'),
      STAGE1_CONCEPT_REVIEW_TOKENS_DIR: join(repo, 'tokens'), WORKSHOP_CONTINUATION_STATE_DIR: join(repo, 'continuations') },
  });
  const exited = once(child, 'exit');
  /** 即使服务没有按预期响应，也要释放测试进程和临时项目。 */
  t.after(async () => {
    const timer = setTimeout(() => child.kill(), 5000);
    try {
      child.stdin.end();
      assert.equal((await exited)[0], 0);
    } finally {
      clearTimeout(timer);
      await rm(repo, { recursive: true, force: true });
    }
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  /** 同批请求一次写入，按编号收齐所有回执，允许并发重启乱序完成。 */
  async function batch(method, inputs, onReply) {
    const requests = inputs.map(params => ({ jsonrpc: '2.0', id: ++id, method, params }));
    const pending = new Set(requests.map(request => request.id));
    child.stdin.write(requests.map(request => JSON.stringify(request) + '\n').join(''));
    const results = new Map();
    while (pending.size) {
      const { value, done } = await lines.next();
      assert.equal(done, false, '守护入口意外关闭了宿主连接');
      const packet = JSON.parse(value);
      assert.ok(pending.delete(packet.id), '收到重复或非本批次的响应');
      assert.ifError(packet.error);
      results.set(packet.id, packet.result);
      await onReply?.(packet.id - requests[0].id);
    }
    return requests.map(request => results.get(request.id));
  }
  /** 模拟原卡使用固定的宿主对话标识发起工具调用。 */
  async function call(name, args) {
    return (await batch('tools/call', [{ name, arguments: args, _meta: { threadId: 'restart' } }]))[0];
  }
  /** 独立统计实际启动次数，不能仅依赖重启工具自报的 restarted 字段。 */
  async function starts() {
    return (await readFile(join(repo, 'worker-starts'), 'utf8')).trim().split('\n').length;
  }
  await batch('initialize', [{ protocolVersion: '2025-11-25', capabilities: {} }]);
  return { target: { projectPath: repo, workItemPath: workPath }, call, batch, starts };
}

/** 对正常调用保留工坊原始报错，方便定位失败步骤。 */
function success(result) {
  assert.ok(!result.isError, result.content?.[0]?.text);
  return result.structuredContent;
}

/** 用只读轮询等待进程间故障信号生效，不依赖固定的启动或退出耗时。 */
async function disconnect(call, poll) {
  await writeFile(join(poll.projectPath, 'crash'), '');
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await call('read_workshop_refresh', poll);
    if (result.isError) {
      assert.match(result.content[0].text, /工坊服务连接已中断/);
      return;
    }
    await delay(25);
  }
  assert.fail('Worker 未按预期中断');
}

test('工坊重启仅向卡片开放，健康探测保留会话，异常后并发重启只恢复一次原卡', { timeout: 30000 }, async t => {
  const { target, call, batch, starts } = await connect(t);
  const [{ tools }] = await batch('tools/list', [{}]);
  const definitions = tools.filter(tool => tool.name === restart);
  assert.equal(definitions.length, 1);
  assert.deepEqual(definitions[0]._meta.ui.visibility, ['app']);
  assert.equal(definitions[0].inputSchema.additionalProperties, false);
  const input = { ...target, review: 'stage1_concept_review', conceptText: '雨夜巡逻，寻找遗失的地图。' };
  const shown = success(await call('show_app_workshop', input));
  const card = { ...target, editorId: shown.editorSession };
  const poll = { ...card, revision: shown.refreshRevision };
  const open = { ...card, reviewId: shown.focusReviewId };
  const before = success(await call('open_workshop_inline_review', open)).snapshot;
  assert.ok(before.reconnectKey);
  assert.equal(before.decision, 'PENDING');
  assert.deepEqual(success(await call(restart, {})), { ready: true, restarted: false });
  assert.deepEqual(success(await call('read_workshop_refresh', poll)), { revision: poll.revision, changed: false });
  assert.equal(await starts(), 1);

  await disconnect(call, poll);
  assert.deepEqual(await batch('ping', [{}]), [{}]);
  const [offline] = await batch('tools/list', [{}]);
  assert.deepEqual(offline.tools.filter(tool => tool.name === restart), definitions);
  for (const args of [{ command: 'ignored' }, { projectPath: target.projectPath }, [], null]) {
    assert.equal((await call(restart, args)).isError, true);
  }
  // 断连时的换稿必须明确失败。若守护入口排队重放，恢复后原稿会被替换。
  const blocked = await call('show_app_workshop', { ...input, conceptText: '断连期间的替换稿。' });
  assert.equal(blocked.isError, true);
  assert.match(blocked.content[0].text, /工坊服务连接已中断/);
  assert.equal(await starts(), 1);

  // 第一轮故意让新 Worker 在初始化前退出，确保失败可重试且不会误报就绪。
  await writeFile(join(target.projectPath, 'fail-start'), '');
  const failed = await call(restart, {});
  assert.equal(failed.isError, true);
  assert.notEqual(failed.structuredContent?.ready, true);
  assert.equal(await starts(), 2);
  const clicks = await batch('tools/call', Array.from({ length: 3 }, () => ({ name: restart, arguments: {} })));
  const statuses = clicks.map(success);
  assert.ok(statuses.every(status => status.ready === true && typeof status.restarted === 'boolean'));
  assert.ok(statuses.some(status => status.restarted));
  assert.equal(await starts(), 3);

  const resumed = success(await call('read_workshop_refresh', poll));
  assert.deepEqual(resumed, { revision: poll.revision + 1, changed: true, reconnected: true });
  const after = success(await call('open_workshop_inline_review', open)).snapshot;
  assert.equal(after.reconnectKey, before.reconnectKey);
  assert.equal(after.decision, 'PENDING');
  assert.equal(after.conceptText, input.conceptText);
  assert.deepEqual(success(await call(restart, {})), { ready: true, restarted: false });
  assert.deepEqual(success(await call('read_workshop_refresh', { ...card, revision: resumed.revision })),
    { revision: resumed.revision, changed: false });
  assert.equal(await starts(), 3);
});

/** 确认 Worker 已进入同步阻塞后再发请求，避免业务先完成导致测不到超时保护。 */
async function stall(repo, round) {
  await rm(join(repo, 'release'), { force: true });
  await writeFile(join(repo, 'stall'), '');
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      if ((await readFile(join(repo, 'blocked'), 'utf8')).length === round) return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(20);
  }
  assert.fail('测试 Worker 未进入阻塞状态');
}

test('工坊卡死时保护未结束的送审，只有只读刷新挂起时允许替换线程', { timeout: 35000 }, async t => {
  const { target, call, batch, starts } = await connect(t);
  const repo = target.projectPath;
  const click = { name: restart, arguments: {} };
  const show = { name: 'show_app_workshop', arguments: {
    ...target, review: 'stage1_concept_review', conceptText: '等待原线程完成的审阅。'
  }, _meta: { threadId: 'restart' } };
  await stall(repo, 1);
  /** 只有重启请求收到答复才放行写操作，无需猜测守护层健康检查的耗时。 */
  async function releaseAfterRestart(index) {
    if (index === 1) await writeFile(join(repo, 'release'), '');
  }
  const [shown, denied] = await batch('tools/call', [show, click], releaseAfterRestart);
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /仍有操作未完成/);
  assert.equal(await starts(), 1);
  const card = success(shown);
  const poll = { ...target, editorId: card.editorSession, revision: card.refreshRevision };
  assert.deepEqual(success(await call('read_workshop_refresh', poll)), { revision: poll.revision, changed: false });
  assert.equal(await readFile(join(repo, 'deliveries'), 'utf8'), 'show_app_workshop\nread_workshop_refresh\n');

  await stall(repo, 2);
  const [interrupted, recovered] = await batch('tools/call', [
    { name: 'read_workshop_refresh', arguments: poll, _meta: show._meta }, click,
  ]);
  assert.equal(interrupted.isError, true);
  assert.match(interrupted.content[0].text, /工坊服务连接已中断/);
  assert.deepEqual(success(recovered), { ready: true, restarted: true });
  assert.equal(await starts(), 2);
  assert.deepEqual(success(await call('read_workshop_refresh', poll)),
    { revision: poll.revision + 1, changed: true, reconnected: true });
});
