/** 验证微信渠道具名接口及业务结果，不加载真实宿主或发送商业请求。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateWechatBindings } from '../skills/app-release/scripts/generate-wechat-bindings.mjs';

const source = fileURLToPath(new URL('../skills/app-release/assets/channel-sdks/typescript/wechat/', import.meta.url));
const manifest = JSON.parse(readFileSync(join(source, 'surface.json'), 'utf8'));

/** 只使用现有 TypeScript 编译器，不在测试中安装工具或修改依赖。 */
function findCompiler() {
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const script = process.platform === 'win32' ? join(entry, 'node_modules/typescript/bin/tsc') : join(entry, 'tsc');
    if (existsSync(script)) return realpathSync(script);
  }
  return undefined;
}

const compiler = findCompiler();
const skip = compiler ? false : '缺少 TypeScript，微信渠道实现尚未验证';
let temp;
let WechatApi;
let generated;

before(() => {
  if (!compiler) return;
  temp = mkdtempSync(join(tmpdir(), 'channel-wechat-named-'));
  writeFileSync(join(temp, 'package.json'), '{"type":"commonjs"}');
  const files = readdirSync(source).filter((name) => name.endsWith('.ts')).map((name) => join(source, name));
  // 微信和其他渠道共用上一级的全屏展示互斥逻辑。
  const result = spawnSync(process.execPath, [compiler, '--strict', '--target', 'ES2020', '--module', 'commonjs', '--rootDir', dirname(source), '--outDir', temp, ...files], { encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const load = createRequire(join(temp, 'package.json'));
  ({ WechatApi } = load('./wechat/api.js'));
  generated = load('./wechat/platform.generated.js');
});

after(() => {
  if (!temp) return;
  const actual = realpathSync(temp);
  assert.equal(dirname(actual), realpathSync(tmpdir()));
  assert.ok(basename(actual).startsWith('channel-wechat-named-'));
  rmSync(actual, { recursive: true, force: true });
});

test('渠道快照可重复生成，专属根方法均直接调用实际同名 SDK 方法', { skip }, () => {
  assert.equal(generateWechatBindings({ check: true }).Runtime, manifest.included.length);
  let ready = true;
  const calls = [];
  const returned = {};
  const sdk = Object.fromEntries(manifest.included.map(({ name }) => [name, function(...args) { assert.equal(this, sdk); calls.push({ name, args }); return returned; }]));
  const api = new WechatApi(sdk, () => { if (!ready) throw new Error('released'); });
  for (const { name } of manifest.included) {
    const argument = { marker: name };
    const callback = () => {};
    assert.equal(typeof api[name], 'function', name);
    api[name](argument, callback);
    assert.equal(calls.at(-1).name, name);
    assert.deepEqual(calls.at(-1).args, [argument, callback]);
  }
  for (const name of ['call', 'get', 'handle', 'request', 'downloadFile', 'createInnerAudioContext', 'createCanvas', 'getSharedCanvas', 'getGameLogManager', 'getMiniReportManager', 'getScenePerformanceManager', 'onTouchStart', 'getSystemInfoSync', 'cloud']) assert.equal(name in api, false, name);
  ready = false;
  for (const { name } of manifest.included) assert.throws(() => api[name](), /released/);
});

test('广告、平台按钮和开放数据对象逐项具名封装，保留接收者和回调身份', { skip }, () => {
  for (const [name, methods] of Object.entries(manifest.objectMethods)) {
    if (name === 'Runtime') continue;
    const calls = [];
    const expected = Promise.resolve('platform-result');
    const sdk = Object.fromEntries(methods.map((method) => [method, function(...args) { assert.equal(this, sdk); calls.push([method, args]); return expected; }]));
    const api = new generated[`Wechat${name}Api`](sdk, () => {});
    for (const method of methods) {
      const callback = () => {};
      assert.equal(api[method](callback), expected);
      assert.deepEqual(calls.at(-1), [method, [callback]]);
    }
    if (name === 'OpenDataContext') assert.equal('canvas' in api, false, '开放数据仅提供渠道通信，不包装基础渲染');
  }
});

test('登录只返回临时 code，失败、空 code 和同步异常不冒充认证成功', { skip }, async () => {
  for (const [action, status] of [
    [(options) => options.success({ code: 'temporary-code' }), 'code_acquired'],
    [(options) => options.success({ code: '' }), 'error'],
    [(options) => options.fail({ errMsg: 'login:fail' }), 'error'],
    [() => { throw new Error('host-error'); }, 'error'],
  ]) {
    const api = new WechatApi({ login: action }, () => {});
    const result = await api.loginCredential(500);
    assert.equal(result.status, status);
    if (status === 'code_acquired') assert.equal(result.code, 'temporary-code');
  }
});

/** 创建可控激励广告，保留原始监听以复现迟到或重复通知。 */
function rewardedFixture(interstitial) {
  let close;
  let error;
  let destroyed = 0;
  let shown = 0;
  let loads = 0;
  let ready = true;
  const options = { adUnitId: 'test-only' };
  const ad = {
    onClose(callback) { close = callback; }, offClose(callback) { assert.equal(callback, close); },
    onError(callback) { error = callback; }, offError(callback) { assert.equal(callback, error); },
    load() { loads++; return Promise.resolve(); }, show() { shown++; return Promise.resolve(); },
    destroy() { destroyed++; },
  };
  const api = new WechatApi({ createRewardedVideoAd: () => ad, createInterstitialAd: () => interstitial },
    () => { if (!ready) throw new Error('released'); });
  return { api, ad, options, close: (value) => close(value), error: (value) => error(value),
    preload: () => api.preloadRewardedAd(options), trigger: () => api.showRewardedAd(options),
    release() { ready = false; api.releaseRewardedAds(); },
    get destroyed() { return destroyed; }, get shown() { return shown; }, get loads() { return loads; } };
}

test('微信插页和激励双向互斥，展示成功仍占位，关闭、失败或销毁后才释放', { skip }, async () => {
  let close;
  let error;
  let shows = 0;
  const ad = {
    onClose(fn) { close = fn; }, offClose() {}, onError(fn) { error = fn; }, offError() {},
    async show() { shows++; }, destroy() {},
  };
  const f = rewardedFixture(ad);
  const interstitial = f.api.createInterstitialAd({ adUnitId: 'interstitial' });
  await interstitial.show();
  await f.preload();
  assert.equal(f.trigger().status, 'busy');
  assert.equal(f.shown, 0);
  const oldClose = close;
  close();
  const reward = f.trigger();
  assert.equal(reward.status, 'started');
  oldClose();
  await assert.rejects(interstitial.show(), /全屏广告/);
  assert.equal(shows, 1);
  f.close({ isEnded: false });
  assert.equal((await reward.outcome).status, 'dismissed');
  await interstitial.show();
  error();
  const direct = f.api.createRewardedVideoAd(f.options);
  await direct.show();
  await assert.rejects(interstitial.show(), /全屏广告/);
  direct.destroy();
  ad.show = async () => { throw new Error('无法展示'); };
  await assert.rejects(interstitial.show(), /无法展示/);
  await f.preload();
  assert.equal(f.trigger().status, 'started');
  f.close({ isEnded: true });
});

test('空缓存和加载中均同步拒绝，迟到加载只更新缓存，下一次主动点击才展示', { skip }, async () => {
  const f = rewardedFixture();
  assert.deepEqual(f.trigger(), { status: 'not-ready' });
  assert.equal(f.loads, 0);
  const first = f.preload();
  const second = f.preload();
  assert.equal(f.loads, 1);
  assert.deepEqual(f.trigger(), { status: 'not-ready' });
  await Promise.all([first, second]);
  assert.equal(f.shown, 0);
  assert.deepEqual(f.api.showRewardedAd({ adUnitId: 'other' }), { status: 'not-ready' });
  assert.deepEqual(f.api.showRewardedAd({ ...f.options, multiton: true }), { status: 'not-ready' });
  await assert.rejects(f.api.preloadRewardedAd({ ...f.options, disableFallbackSharePage: true }), /配置/);
  const attempt = f.trigger();
  assert.equal(attempt.status, 'started');
  assert.equal(f.shown, 1);
  assert.equal(f.loads, 1);
  assert.deepEqual(f.trigger(), { status: 'busy' });
  await assert.rejects(f.preload(), /展示/);
  f.close({ isEnded: true });
  assert.deepEqual(await attempt.outcome, { status: 'completed' });
  assert.deepEqual(f.trigger(), { status: 'not-ready' });
  assert.equal(f.shown, 1);
  assert.equal(f.loads, 1);
  assert.deepEqual(new WechatApi({}, () => {}).showRewardedAd(f.options), { status: 'unsupported' });
});

test('激励完成、提前关闭、未知关闭与错误分别结算，重复回调只清理一次', { skip }, async () => {
  for (const [result, expected] of [[{ isEnded: true }, 'completed'], [{ isEnded: false }, 'dismissed'], [undefined, 'error']]) {
    const f = rewardedFixture();
    await f.preload();
    const attempt = f.trigger();
    assert.equal(attempt.status, 'started');
    f.close(result);
    f.close({ isEnded: true });
    f.error({ errCode: 1004 });
    assert.equal((await attempt.outcome).status, expected);
    assert.equal(f.destroyed, 1);
  }
  const f = rewardedFixture();
  await f.preload();
  const attempt = f.trigger();
  f.error({ errCode: 1004 });
  f.close({ isEnded: true });
  assert.equal((await attempt.outcome).status, 'error');
});

test('预加载失败、展示抛错或拒绝后释放缓存，不在点击时重新加载', { skip }, async () => {
  const f = rewardedFixture();
  const error = new Error('unavailable');
  f.ad.load = () => Promise.reject(error);
  await assert.rejects(f.preload(), error);
  assert.deepEqual(f.trigger(), { status: 'not-ready' });
  f.ad.load = () => Promise.resolve();
  await f.preload();
  f.ad.show = () => { throw error; };
  assert.deepEqual(f.trigger(), { status: 'error', error });
  assert.deepEqual(f.trigger(), { status: 'not-ready' });
  await f.preload();
  f.ad.show = () => Promise.reject(error);
  const attempt = f.trigger();
  assert.equal(attempt.status, 'started');
  assert.deepEqual(await attempt.outcome, { status: 'error', error });
  assert.equal(f.destroyed, 3);
});

test('释放缓存或渠道后不开始展示，已受理的可信迟到完成仍能结算', { skip }, async () => {
  const before = rewardedFixture();
  await before.preload();
  before.release();
  assert.deepEqual(before.trigger(), { status: 'not-ready' });
  assert.equal(before.destroyed, 1);
  assert.equal(before.shown, 0);
  const f = rewardedFixture();
  await f.preload();
  const attempt = f.trigger();
  f.release();
  assert.equal(f.destroyed, 0);
  f.close({ isEnded: true });
  assert.equal((await attempt.outcome).status, 'completed');
  assert.equal(f.destroyed, 1);
});

test('签名支付原串不变，客户端成功明确要求后端验证，失败不发货', { skip }, async () => {
  const signData = '{ "order": "server-signed", "amount": 1 }';
  let pending;
  const api = new WechatApi({ requestMidasPaymentGameItem(options) { assert.equal(options.signData, signData); pending = options; } }, () => {});
  const operation = api.payGameItem({ signData, paySig: 'test-signature', signature: 'test-session-signature' });
  pending.success({ errMsg: 'ok' });
  pending.fail({ errCode: 1 });
  assert.deepEqual(await operation, { status: 'client_completed', requiresVerification: true, receipt: { errMsg: 'ok' } });
  const cancelled = api.payGameItem({ signData, paySig: 'test-signature', signature: 'test-session-signature' });
  pending.fail({ errCode: 1 });
  assert.equal((await cancelled).status, 'cancelled');
  assert.equal((await api.payGameItem({ signData: {}, paySig: '', signature: '' })).status, 'error');
});

test('虚拟支付具体方法保留参数与回调；宿主缺失时明确不支持', { skip }, async () => {
  let options;
  const api = new WechatApi({ requestVirtualPayment(value) { options = value; } }, () => {});
  const request = { mode: 'project-approved-mode', paySig: 'test', signature: 'test', signData: '{ "signed": true }' };
  const callback = () => {};
  api.requestVirtualPayment({ ...request, success: callback });
  assert.equal(options.success, callback);
  const pending = api.payVirtual(request);
  assert.equal(options.signData, request.signData);
  options.success({ errMsg: 'ok' });
  assert.equal((await pending).requiresVerification, true);
  assert.equal((await new WechatApi({}, () => {}).payVirtual(request)).status, 'unsupported');
});
