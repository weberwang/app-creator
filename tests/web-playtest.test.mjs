/** 覆盖会话归属、取消清理和实际轨迹断言。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PlaywrightDriver, runTrace, validateTrace, WebPlaytestSessions,
} from '../skills/app-quality-review/scripts/web-playtest.mjs';

/** 创建供会话管理器使用的受控浏览器资源。 */
function fakeResource() {
  let state = { ready: true, phase: 'start', score: 0 };
  return {
    httpStatus: 200,
    diagnostics: { pageErrors: [], failedRequests: [], httpErrors: [] },
    closes: 0,
    async waitReady() {},
    async snapshot() { return structuredClone(state); },
    async act(step) {
      if (step.type === 'key') state = { ...state, phase: 'playing' };
      if (step.type === 'click') state = { ...state, phase: 'finished', score: 1 };
    },
    async close() { this.closes++; },
  };
}

/** 创建一条进入、操作、结果与重试的可复验轨迹。 */
function trace() {
  return {
    owner: '测试者', candidate: 'rev-1', url: 'http://127.0.0.1:3010/',
    steps: [
      { type: 'assert', path: ['phase'], equals: 'start' },
      { type: 'key', key: 'Enter' },
      { type: 'assert', path: ['phase'], equals: 'playing' },
      { type: 'click', selector: '#finish' },
      { type: 'assert', path: ['score'], equals: 1 },
    ],
  };
}

test('重放正式状态快照，并将可触发的错误断言报告为失败', async () => {
  const resources = [];
  const manager = new WebPlaytestSessions({ async open() {
    const resource = fakeResource();
    resources.push(resource);
    return resource;
  } });
  const first = await runTrace(manager, { project: 'game', trace: trace() });
  assert.equal(first.status, 'PASS');
  assert.equal(first.httpStatus, 200);
  assert.equal(first.ready, true);
  assert.equal(first.steps[1].snapshot.phase, 'playing');
  assert.equal(resources[0].closes, 1);
  const bad = trace();
  bad.steps.at(-1).equals = 2;
  const second = await runTrace(manager, { project: 'game', trace: bad });
  assert.equal(second.status, 'FAIL');
  assert.equal(second.steps.at(-1).actual, 1);
  assert.equal(resources[1].closes, 1);
});

test('运行前拒绝无断言、外网、凭据和超时无界的轨迹', () => {
  for (const change of [
    { url: 'https://example.com/' }, { url: 'http://user:pass@localhost/' },
    { url: 'http://127.0.0.1:3010/?token=secret' }, { cdpUrl: 'ws://outside.example/' },
    { readyTimeoutMs: 0 }, { steps: [{ type: 'wait', ms: 1 }] },
    { cdpUrl: 'http://127.0.0.1:9222', channel: 'msedge' }, { channel: 'arbitrary' },
  ]) assert.throws(() => validateTrace({ ...trace(), ...change }));
  assert.equal(validateTrace({ ...trace(), channel: 'msedge' }).channel, 'msedge');
});

test('会话拒绝其他所有者，清理只关闭自己打开的对象', async () => {
  const resources = [];
  const manager = new WebPlaytestSessions({ async open() {
    const resource = fakeResource();
    resources.push(resource);
    return resource;
  } });
  const mine = await manager.open({ owner: '甲' });
  const theirs = await manager.open({ owner: '乙' });
  await assert.rejects(manager.close('甲', theirs.id), /不属于/);
  await manager.cleanup('甲');
  assert.equal(resources[0].closes, 1);
  assert.equal(resources[1].closes, 0);
  assert.equal(manager.resource('乙', theirs.id), resources[1]);
  await manager.cleanup('乙');
  assert.equal(resources[1].closes, 1);
  await assert.rejects(manager.close('甲', mine.id), /不属于/);
});

test('清理等待正在打开的会话，并关闭随后到达的资源', async () => {
  let finish;
  const resource = fakeResource();
  const manager = new WebPlaytestSessions({
    open: () => new Promise(resolve => { finish = resolve; }),
  });
  const opening = manager.open({ owner: '甲' });
  const cleanup = manager.cleanup('甲');
  finish(resource);
  await assert.rejects(opening, /已被清理/);
  await cleanup;
  assert.equal(resource.closes, 1);
  assert.equal(manager.sessions.size, 0);
});

test('取消等待中的打开操作后回收晚到的资源', async () => {
  let finish;
  const resource = fakeResource();
  const manager = new WebPlaytestSessions({ open: () => new Promise(resolve => { finish = resolve; }) });
  const controller = new AbortController();
  const opening = manager.open({ owner: '甲' }, controller.signal);
  controller.abort(new Error('已取消'));
  finish(resource);
  await assert.rejects(opening, /已取消/);
  assert.equal(resource.closes, 1);
  assert.equal(manager.sessions.size, 0);
});

test('取消进行中的输入时立即关闭上下文并保留取消结果', async () => {
  const resource = fakeResource();
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  resource.act = () => { started(); return new Promise(() => {}); };
  const manager = new WebPlaytestSessions({ async open() { return resource; } });
  const controller = new AbortController();
  const running = runTrace(manager, { project: 'game', trace: trace(), signal: controller.signal });
  await entered;
  controller.abort(new Error('用户取消'));
  const result = await running;
  assert.equal(result.status, 'FAIL');
  assert.match(result.error, /用户取消/);
  assert.equal(resource.closes, 1);
  assert.equal(manager.sessions.size, 0);
});

/** 构造支持路由检查与状态采样的 Playwright 替身。 */
function fakeChromium({ status = 200, ready = true } = {}) {
  const events = {};
  const keyboard = { async press() {} };
  let handler;
  let browserCloses = 0;
  let contextCloses = 0;
  let launchOptions;
  const page = {
    keyboard,
    on(name, fn) { events[name] = fn; },
    mainFrame() { return this.frame; },
    frame: {},
    async goto() { return { status: () => status }; },
    async waitForFunction() { if (!ready) throw new Error('游戏就绪超时'); },
    async evaluate() { return { ready: true, phase: 'start' }; },
    locator() { return { async click() {} }; },
    async waitForTimeout() {},
  };
  page.frame.page = () => page;
  const context = {
    async route(_glob, fn) { handler = fn; },
    async newPage() { return page; },
    async close() { contextCloses++; },
  };
  const browser = { async newContext() { return context; }, async close() { browserCloses++; } };
  return {
    chromium: {
      async connectOverCDP() { return browser; },
      async launch(options) { launchOptions = options; return browser; },
    },
    events, page,
    handler: () => handler,
    browserCloses: () => browserCloses,
    contextCloses: () => contextCloses,
    launchOptions: () => launchOptions,
  };
}

test('共享 CDP 只关闭新建上下文，顶层跳转限制在本次预览', async () => {
  const fake = fakeChromium();
  const manager = new WebPlaytestSessions(new PlaywrightDriver(fake.chromium));
  const opened = await manager.open({
    owner: '甲', url: 'http://localhost:3010/', cdpUrl: 'http://localhost:9222', readyTimeoutMs: 1000,
  });
  let decision;
  const route = url => ({
    request: () => ({ isNavigationRequest: () => true, frame: () => fake.page.frame, url: () => url }),
    async abort() { decision = 'blocked'; },
    async continue() { decision = 'allowed'; },
  });
  await fake.handler()(route('https://example.com'));
  assert.equal(decision, 'blocked');
  await fake.handler()(route('http://localhost:3010/play'));
  assert.equal(decision, 'allowed');
  await manager.close('甲', opened.id);
  assert.equal(fake.contextCloses(), 1);
  assert.equal(fake.browserCloses(), 0);
});

test('单独记录资源的 HTTP 错误与请求传输失败，并去除查询参数', async () => {
  const fake = fakeChromium();
  const manager = new WebPlaytestSessions(new PlaywrightDriver(fake.chromium));
  const opened = await manager.open({ owner: '甲', url: 'http://localhost:3010/', readyTimeoutMs: 1000 });
  fake.events.response({ status: () => 500, url: () => 'http://localhost:3010/game.js?private=1' });
  fake.events.response({ status: () => 200, url: () => 'http://localhost:3010/good.js' });
  fake.events.requestfailed({
    url: () => 'http://localhost:3010/lost.png?private=1',
    failure: () => ({ errorText: 'net::ERR_CONNECTION_RESET' }),
  });
  const diagnostics = manager.resource('甲', opened.id).diagnostics;
  assert.deepEqual(diagnostics.httpErrors, [{ url: 'http://localhost:3010/game.js', status: 500 }]);
  assert.deepEqual(diagnostics.failedRequests, [{ url: 'http://localhost:3010/lost.png', error: 'net::ERR_CONNECTION_RESET' }]);
  await manager.cleanup('甲');
});

test('外部清理使输入失败时仍返回原始错误和会话诊断', async () => {
  const resource = fakeResource();
  let rejectInput;
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  resource.act = () => new Promise((_, reject) => { rejectInput = reject; started(); });
  const manager = new WebPlaytestSessions({ async open() { return resource; } });
  const running = runTrace(manager, { project: 'game', trace: trace() });
  await entered;
  await manager.cleanup('测试者');
  rejectInput(new Error('浏览器上下文已关闭'));
  const report = await running;
  assert.equal(report.status, 'FAIL');
  assert.match(report.error, /浏览器上下文已关闭/);
  assert.deepEqual(report.diagnostics, resource.diagnostics);
});

test('HTTP 响应与游戏就绪分开记录，并在任一失败后关闭自有浏览器', async () => {
  for (const [status, ready, expected] of [[503, true, /503/], [200, false, /就绪超时/]]) {
    const fake = fakeChromium({ status, ready });
    const result = await runTrace(new WebPlaytestSessions(new PlaywrightDriver(fake.chromium)), {
      project: 'game', trace: { ...trace(), channel: 'msedge' },
    });
    assert.equal(result.status, 'FAIL');
    assert.equal(result.httpStatus, status);
    assert.equal(result.ready, false);
    assert.match(result.error, expected);
    assert.deepEqual(fake.launchOptions(), { headless: true, channel: 'msedge' });
    assert.equal(fake.contextCloses(), 1);
    assert.equal(fake.browserCloses(), 1);
  }
});
