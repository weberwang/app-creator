/** 验证双端并行、状态一致性、所有权和失败时的资源清理。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebPlaytestSessions } from '../skills/app-quality-review/scripts/web-playtest.mjs';
import { runTogether, validateTogether } from '../skills/app-quality-review/scripts/web-playtest-together.mjs';

/** 创建可模拟权威道具竞争的两个独立资源。 */
function setup() {
  const world = { winner: null, claims: 0 };
  const opened = [];
  const manager = new WebPlaytestSessions({ async open() {
    const index = opened.length;
    const resource = {
      httpStatus: 200, closes: 0, reconnects: 0,
      async waitReady() {},
      async snapshot() { return { ready: true, winner: world.winner, claims: world.claims }; },
      async act() { if (world.winner === null) { world.winner = index; world.claims++; } },
      async reconnect() { this.reconnects++; },
      async close() { this.closes++; },
    };
    opened.push(resource);
    return resource;
  } });
  return { manager, opened };
}
/** 建立需要两个独立会话的测试轨迹。 */
function trace() { return { owner: '团队', candidate: 'rev', url: 'http://127.0.0.1:3000/', rounds: [
  { type: 'act', players: [{ type: 'click', selector: '#claim' }, { type: 'click', selector: '#claim' }] },
  { type: 'assert', player: 0, path: ['claims'], equals: 1 },
  { type: 'assertSame', path: ['winner'] },
  { type: 'reconnect', player: 1 },
  { type: 'assert', player: 1, path: ['claims'], equals: 1 },
] }; }

test('双玩家输入记录时间，状态一致且重连后仍只结算一次', async () => {
  const { manager, opened } = setup();
  const result = await runTogether(manager, { project: 'game', trace: trace() });
  assert.equal(result.status, 'PASS');
  assert.equal(result.rounds[0].inputs.length, 2);
  assert.ok(result.rounds[0].inputs.every(input => input.startedMs <= input.endedMs));
  assert.deepEqual(result.rounds[2].values, [0, 0]);
  assert.equal(opened[1].reconnects, 1);
  assert.deepEqual(opened.map(resource => resource.closes), [1, 1]);
});

test('断言失败时只关闭本轮的两个会话', async () => {
  const { manager, opened } = setup();
  const other = await manager.open({ owner: '团队' });
  const task = trace();
  task.rounds[1].equals = 2;
  task.rounds[1].timeoutMs = 0;
  const result = await runTogether(manager, { project: 'game', trace: task });
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(opened.map(resource => resource.closes), [0, 1, 1]);
  assert.throws(() => manager.resource('其他', other.id), /不属于/);
  await manager.close('团队', other.id);
});

test('无效输入与未知字段在启动前拒绝', () => {
  const invalid = trace();
  invalid.rounds[0].players[0] = { type: 'assert', path: ['ready'], equals: true };
  assert.throws(() => validateTogether(invalid));
  assert.throws(() => validateTogether({ ...trace(), url: 'https://example.com/' }));
  assert.throws(() => validateTogether({ ...trace(), owner: '' }));
  assert.throws(() => validateTogether({ ...trace(), extra: true }));
});

test('取消正在执行的输入时关闭本轮两个会话', async () => {
  const { manager, opened } = setup();
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  const originalOpen = manager.driver.open;
  manager.driver.open = async options => {
    const resource = await originalOpen(options);
    resource.act = () => { started(); return new Promise(() => {}); };
    return resource;
  };
  const controller = new AbortController();
  const running = runTogether(manager, { project: 'game', trace: trace(), signal: controller.signal });
  await entered;
  controller.abort(new Error('已取消'));
  const result = await running;
  assert.equal(result.status, 'FAIL');
  assert.match(result.error, /已取消/);
  assert.deepEqual(opened.map(resource => resource.closes), [1, 1]);
});
