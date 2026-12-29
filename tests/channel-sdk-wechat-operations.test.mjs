/** 用真实微信渠道封装和局部宿主替身验证运营流程，不访问全局 wx。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** 复用环境已有的 TypeScript 编译器，缺失时明确跳过，禁止自动安装。 */
function findCompiler() {
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const script = process.platform === 'win32' ? join(entry, 'node_modules/typescript/bin/tsc') : join(entry, 'tsc');
    if (existsSync(script)) return realpathSync(script);
  }
}

const compiler = findCompiler();
const skip = compiler ? false : '缺少 TypeScript，未验证微信运营模块';
let temp;
let WechatApi;
let ops;

before(() => {
  if (!compiler) return;
  const source = fileURLToPath(new URL('../skills/app-release/assets/channel-sdks/typescript/', import.meta.url));
  temp = mkdtempSync(join(tmpdir(), 'wechat-operations-'));
  writeFileSync(join(temp, 'package.json'), '{"type":"commonjs"}');
  const result = spawnSync(process.execPath, [compiler, '--strict', '--target', 'ES2020', '--module', 'commonjs',
    '--rootDir', source, '--outDir', temp, join(source, 'wechat/operations.ts'), join(source, 'wechat/api.ts')],
  { encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const load = createRequire(join(temp, 'package.json'));
  ({ WechatApi } = load('./wechat/api.js'));
  ops = load('./wechat/operations.js');
});

after(() => {
  if (!temp) return;
  const actual = realpathSync(temp);
  assert.equal(dirname(actual), realpathSync(tmpdir()));
  assert.ok(basename(actual).startsWith('wechat-operations-'));
  rmSync(actual, { recursive: true, force: true });
});

/** 每个用例单独注入最小微信宿主，不跨用例持有监听。 */
function channel(sdk) { return new WechatApi(sdk, () => {}); }

test('分享只带白名单短名，冷启动与热启动去重，解绑后忽略迟到通知', { skip }, () => {
  const sent = [];
  const received = [];
  const removed = [];
  const launch = { query: { target: 'level_1', reward: 'gold', path: '/other' } };
  let show;
  let hide;
  const api = channel({
    shareAppMessage: (card) => sent.push(card),
    getLaunchOptionsSync: () => launch,
    onShow: (callback) => { show = callback; }, onHide: (callback) => { hide = callback; },
    offShow: (callback) => removed.push(callback), offHide: (callback) => removed.push(callback),
  });
  assert.throws(() => ops.createFriendShare(api, ['a&reward=1']), /分享目标/);
  const sharing = ops.createFriendShare(api, ['level_1', 'daily']);
  assert.equal(show, undefined);
  assert.throws(() => sharing.share('https://other'), /未配置/);
  assert.equal(sent.length, 0);
  sharing.share('daily', { title: '每日挑战', path: 'untrusted', query: 'reward=1' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].query, 'target=daily');
  assert.equal(sent[0].title, '每日挑战');
  assert.equal('path' in sent[0], false);

  const stop = sharing.listen((...args) => received.push(args));
  assert.deepEqual(received, [['level_1']]);
  show(launch);
  show({});
  show({ query: { target: '__proto__' } });
  show({ query: { target: 'daily', reward: 'fake' } });
  show(launch);
  assert.deepEqual(received, [['level_1'], ['daily']]);
  hide();
  show(launch);
  stop();
  stop();
  show({ query: { target: 'daily' } });
  assert.deepEqual(received, [['level_1'], ['daily'], ['level_1']]);
  assert.deepEqual(removed, [show, hide]);
});

test('分享监听注册中途失败仍移除已经绑定的监听', { skip }, () => {
  let listener;
  let removed;
  const sharing = ops.createFriendShare(channel({
    onShow: (callback) => { listener = callback; },
    offShow: (callback) => { removed = callback; },
  }), ['home']);
  assert.throws(() => sharing.listen(assert.fail), /onHide/);
  assert.equal(removed, listener);
  listener({ query: { target: 'home' } });
});

/** 手动控制分数回调时机，允许模拟迟到、乱序和重复通知。 */
function challenges() {
  const updates = [];
  const creations = [];
  const removed = [];
  const key = { scoreKey: 'time_trial', subScoreKey: 3 };
  let start;
  let starts = 0;
  let aborts = 0;
  const manager = {
    onChallengeStart: (listener) => { start = listener; },
    offChallengeStart: (listener) => removed.push(listener),
    update: (params) => updates.push(params),
    createChallenge: (params) => creations.push(params),
    abort: (params) => { aborts++; params.success(); },
  };
  const binding = ops.bindChallenges(channel({ getRankManager: () => manager }), key, () => { starts++; });
  return { binding, key, start, updates, creations, removed,
    get starts() { return starts; }, get aborts() { return aborts; } };
}

test('基准分上报失败可重试，重复回调、并发点击和已消费的局次不重复创建', { skip }, async () => {
  const f = challenges();
  await assert.rejects(f.binding.create('round1', NaN), /分数/);
  const failed = f.binding.create('round1', 42);
  const error = new Error('上报失败');
  f.updates[0].fail(error);
  f.updates[0].success();
  await assert.rejects(failed, error);
  const pending = f.binding.create('round1', 42);
  await assert.rejects(f.binding.create('round1', 42), /不可发起/);
  assert.equal(f.updates.length, 2);
  assert.equal(f.creations.length, 0);
  const { score, scoreKey, subScoreKey, success } = f.updates[1];
  assert.deepEqual({ score, scoreKey, subScoreKey }, { score: 42, ...f.key });
  success();
  success();
  await Promise.resolve();
  assert.equal(f.creations.length, 1);
  const create = f.creations[0];
  assert.equal(create.scoreKey, scoreKey);
  assert.equal(create.subScoreKey, subScoreKey);
  assert.equal('score' in create, false);
  create.success();
  await pending;
  await assert.rejects(f.binding.create('round1', 99), /不可发起/);
  assert.equal(f.updates.length, 2);
  f.binding.dispose();
});

test('创建已提交后即使返回失败也不自动重发，解绑使未完成的上报失效', { skip }, async () => {
  const f = challenges();
  const first = f.binding.create('a', 10);
  f.updates[0].success();
  await Promise.resolve();
  f.creations[0].fail(new Error('创建失败'));
  await assert.rejects(first, /创建失败/);
  await assert.rejects(f.binding.create('a', 10), /不可发起/);
  const next = f.binding.create('b', 20);
  f.binding.dispose();
  f.binding.dispose();
  f.updates[1].success();
  await assert.rejects(next, /取消/);
  f.start(f.key);
  assert.equal(f.starts, 0);
  assert.deepEqual(f.removed, [f.start]);
  assert.equal(f.creations.length, 1);
});

test('只响应匹配玩法的立即挑战，完成仅上报一次，退出单独调用 abort', { skip }, async () => {
  const f = challenges();
  f.start({ scoreKey: 'other', subScoreKey: 3 });
  f.start({ scoreKey: f.key.scoreKey, subScoreKey: 4 });
  assert.equal(f.starts, 0);
  f.start(f.key);
  f.start(f.key);
  assert.equal(f.starts, 1);
  await assert.rejects(f.binding.create('c', 11), /不可发起/);
  const outcome = f.binding.finish(11);
  await assert.rejects(f.binding.abort(), /结算/);
  assert.equal(f.updates[0].score, 11);
  f.updates[0].success();
  await outcome;
  await assert.rejects(f.binding.finish(11), /结算/);
  f.start(f.key);
  await f.binding.abort();
  assert.equal(f.starts, 2);
  assert.equal(f.aborts, 1);
  assert.equal(f.updates.length, 1);
  assert.equal(f.creations.length, 0);
  f.binding.dispose();
});

test('每日挑战由显式业务日与规则版本复现，拒绝无效日期和空版本', { skip }, () => {
  const seed = ops.dailyChallengeSeed('2026-12-29', 'v1');
  assert.equal(seed, 3999243412);
  assert.notEqual(seed, ops.dailyChallengeSeed('2026-12-30', 'v1'));
  assert.notEqual(seed, ops.dailyChallengeSeed('2026-12-29', 'v2'));
  assert.throws(() => ops.dailyChallengeSeed('2026-02-29', 'v1'), /业务日/);
  assert.throws(() => ops.dailyChallengeSeed('2026-12-29', '  '), /规则版本/);
});

test('只提交已选事件的允许字段，未知事件、非法值和缺失能力不干扰玩法', { skip }, () => {
  const events = { daily_start: ['level', 'score', 'mode'] };
  const calls = [];
  const report = ops.createEventReporter(channel({ reportEvent: (...args) => calls.push(args) }), events);
  assert.equal(report('other'), false);
  assert.equal(report('constructor'), false);
  assert.equal(report('daily_start', { level: 1, score: Infinity, mode: {}, userId: 'private' }), true);
  assert.deepEqual(calls, [['daily_start', { level: 1 }]]);
  assert.equal(ops.createEventReporter(channel({}), events)('daily_start'), false);
});

test('订阅仅按本次指定模板返回结果，拒绝不重试，缺失结果与接口失败分别抛错', { skip }, async () => {
  const calls = [];
  const api = channel({ requestSubscribeMessage: (params) => calls.push(params) });
  for (const decision of ['accept', 'reject', 'ban', 'filter']) {
    const outcome = ops.requestReminder(api, 'daily');
    assert.deepEqual(calls.at(-1).tmplIds, ['daily']);
    calls.at(-1).success({ daily: decision, other: 'accept' });
    assert.equal(await outcome, decision);
  }
  assert.equal(calls.length, 4);
  const missing = ops.requestReminder(api, 'daily');
  calls.at(-1).success({ other: 'accept' });
  await assert.rejects(missing, /未取得/);
  const failed = ops.requestReminder(api, 'daily');
  calls.at(-1).fail(new Error('请求失败'));
  await assert.rejects(failed, /请求失败/);
});

test('我的小程序查询保留失败，游戏圈随页面销毁，好友榜只发送开放数据域指令', { skip }, async () => {
  const calls = [];
  const api = channel({
    checkIsAddedToMyMiniProgram: (params) => params.success({ added: false }),
    createGameClubButton: () => ({ show: () => calls.push('show'), destroy: () => calls.push('destroy') }),
    getOpenDataContext: () => ({ postMessage: (message) => calls.push(message) }),
  });
  assert.equal(await ops.isAddedToMyMiniProgram(api), false);
  await assert.rejects(ops.isAddedToMyMiniProgram(channel({})), /不可用/);
  const destroy = ops.mountGameClubButton(api, { icon: 'dark', type: 'image', style: {} });
  destroy();
  destroy();
  ops.showFriendRanking(api, 'best');
  assert.deepEqual(calls, ['show', 'destroy', { type: 'showFriendRanking', scoreKey: 'best' }]);
});

test('主域只写单个最佳分数字符串，失败不冒充写入成功', { skip }, async () => {
  const writes = [];
  const api = channel({ setUserCloudStorage: (params) => writes.push(params) });
  await assert.rejects(ops.saveFriendBestScore(api, 'best', Infinity), /无效/);
  await assert.rejects(ops.saveFriendBestScore(api, '', 0), /无效/);
  const saved = ops.saveFriendBestScore(api, 'best', 12.5);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].KVDataList, [{ key: 'best', value: '12.5' }]);
  writes[0].success();
  await saved;
  const failed = ops.saveFriendBestScore(api, 'best', 13);
  writes[1].fail(new Error('写入失败'));
  await assert.rejects(failed, /写入失败/);
});

test('开放数据域按本地分数键和排序方向排榜，忽略无效数据，同分并列且不暴露标识', { skip }, async () => {
  let message;
  ops.showFriendRanking(channel({ getOpenDataContext: () => ({ postMessage: (msg) => { message = msg; } }) }), 'best');
  const data = [
    { nickname: '甲', openid: 'private', KVDataList: [{ key: 'best', value: '0' }] },
    { nickname: '乙', KVDataList: [{ key: 'other', value: '100' }, { key: 'best', value: '12.5' }] },
    { nickname: '丙', KVDataList: [{ key: 'best', value: '12.5' }] },
    null, {}, { nickname: '丁', KVDataList: [{ key: 'other', value: '99' }] },
    ...['', ' ', '0xFF', 'NaN', 'Infinity', '4s', 7].map((value) => ({ nickname: '戊', KVDataList: [{ key: 'best', value }] })),
  ];
  const reads = [];
  const api = channel({ getFriendCloudStorage: (params) => { reads.push(params.keyList); params.success({ data }); } });
  for (const bad of [null, { ...message, scoreKey: 'other' }, { ...message, type: 'other' }, { ...message, order: 'asc' }]) {
    await assert.rejects(ops.readFriendRanking(api, bad, 'best', 'desc'), /请求无效/);
  }
  assert.equal(reads.length, 0);
  assert.deepEqual(await ops.readFriendRanking(api, message, 'best', 'desc'), [
    { rank: 1, nickname: '乙', score: 12.5 }, { rank: 1, nickname: '丙', score: 12.5 },
    { rank: 3, nickname: '甲', score: 0 },
  ]);
  assert.deepEqual(await ops.readFriendRanking(api, message, 'best', 'asc'), [
    { rank: 1, nickname: '甲', score: 0 }, { rank: 2, nickname: '乙', score: 12.5 },
    { rank: 2, nickname: '丙', score: 12.5 },
  ]);
  assert.deepEqual(reads, [['best'], ['best']]);
  const denied = channel({ getFriendCloudStorage: (params) => params.fail(new Error('未授权')) });
  await assert.rejects(ops.readFriendRanking(denied, message, 'best', 'asc'), /未授权/);
});
