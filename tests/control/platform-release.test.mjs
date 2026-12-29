import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { completePackagingCheck } from './controller-fixture.mjs';
import { assertPlatformReleaseCandidate } from '../../skills/app-workflow-control/scripts/runtime/platform-release-state.mjs';
import { assertPublishSplash } from '../../skills/app-workflow-control/scripts/runtime/release-engine-splash.mjs';

/** 临时项目的 PlayerSettings 只保留与启动页相关的真实序列化字段。 */
async function unitySplash(repo, show, logo = false, guid = '1'.repeat(32)) {
  const settingsPath = 'ProjectSettings/ProjectSettings.asset';
  await mkdir(join(repo, 'ProjectSettings'), { recursive: true });
  await writeFile(join(repo, settingsPath), [
    'PlayerSettings:', '  m_ShowUnitySplashScreen: ' + Number(show), '  m_ShowUnitySplashLogo: ' + Number(logo),
    '  m_SplashScreenLogos:', '  - logo: {fileID: 21300000, guid: ' + guid + ', type: 3}', '    duration: 2',
  ].join('\n'));
  return settingsPath;
}

/** 为每项测试提供隔离的本地项目及真实控制器工作项。 */
async function fixture(t, stack = 'unity') {
  const repo = await mkdtemp(join(tmpdir(), 'platform-release-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const initialized = await initializeWork({ repo, args: {
    id: 'candidate', type: 'RELEASE', stack, objective: '平台候选准备',
  } });
  return { repo, workItemPath: initialized.metadata.workItemPath };
}

/** 所有操作均通过和工坊相同的工具入口执行。 */
function api(repo, workItemPath) {
  return (name, args = {}) => callAppWorkshopTool(name, { projectPath: repo, workItemPath, ...args });
}

/** 读取指定平台的最新修订，避免测试隐藏并发冲突。 */
async function current(call, platformId) {
  const result = await call('read_app_workshop_stage', { stageId: 'release' });
  return result.platformRelease.platforms.find(({ id }) => id === platformId);
}

test('微信运营方案按项目保存，核对证据不跨能力，已选草稿随物料交付', async t => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'wechat-minigame';
  const data = await current(call, platformId);
  assert.equal(data.wechatOperations.plan, null);
  assert.equal((await current(call, 'douyin-minigame')).wechatOperations, undefined);
  /** 通过正式工具保存，仅在写入成功时推进修订号。 */
  let revision = data.revision;
  async function save(section, itemId, value) {
    const result = await call('save_platform_release', { platformId, section, itemId, revision, value });
    const current = result.platformRelease.platforms[0];
    revision = current.revision;
    return current;
  }
  const value = JSON.stringify({ genre: 'arcade', selected: ['materials', 'share'] });
  await assert.rejects(call('save_platform_release', { platformId: 'douyin-minigame', section: 'wechat-operations',
    itemId: 'plan', value, revision }), /仅适用于/);
  await assert.rejects(save('wechat-operations', 'plan', '{'), /JSON/);
  const saved = await save('wechat-operations', 'plan', value);
  assert.deepEqual(saved.wechatOperations.plan.selected, ['share', 'materials']);
  assert.equal(saved.wechatOperations.checks.length, 2);
  assert.ok(saved.readiness.release.missing.includes('微信运营需要开启分享与社交 SDK'));
  assert.ok(!saved.readiness.debug.missing.some(label => label.includes('微信运营')));
  const path = 'ops.json';
  const report = { projectId: data.wechatOperations.projectId, operation: 'share', verified: true, observation: '核对分享入口和无效关卡回退' };
  await writeFile(join(repo, path), JSON.stringify(report));
  await assert.rejects(save('wechat-evidence', 'club', path), /已选/);
  await assert.rejects(save('wechat-evidence', 'materials', path), /当前项目和能力/);
  await assert.rejects(save('wechat-evidence', 'share', '../ops.json'), /不能包含/);
  const checked = await save('wechat-evidence', 'share', path);
  assert.equal(checked.wechatOperations.checks[0].status, 'ready');
  await writeFile(join(repo, path), '{}');
  assert.equal((await current(call, platformId)).wechatOperations.checks[0].status, 'stale');
  const { requestId } = await call('request_platform_release_action', { platformId, revision, action: 'export-materials' });
  const task = await call('read_platform_release_request', { platformId, requestId });
  assert.ok(task.wechatDrafts.some(text => text.includes('分享文案')));
  assert.doesNotMatch(JSON.stringify(task.platform), /ops\.json/);
  const result = await call('record_platform_release_action', { platformId, requestId, status: 'completed',
    materials: { fields: [{ id: 'listing-title', value: '采矿日记' }] } });
  const output = result.platformRelease.platforms[0];
  const entries = zipEntries(await readFile(join(repo, output.requests.at(-1).output)));
  assert.match(entries.get('填写稿.txt').toString('utf8'), /微信运营草稿[\s\S]+分享文案/);
  revision = output.revision;
  const skipped = await save('wechat-operations', 'plan', '{"genre":"arcade","selected":[]}');
  assert.deepEqual(skipped.wechatOperations.checks, []);
  assert.ok(!skipped.readiness.release.missing.some(label => label.includes('微信运营')));
});

test('微信正式导出复核已选能力，证据修改与正式 AppID 更换均撤销放行', async t => {
  const { repo, workItemPath } = await fixture(t, 'cocos');
  const call = api(repo, workItemPath);
  const platformId = 'wechat-minigame';
  await completePackagingCheck(repo, call, platformId, 0);
  /** 每次从平台重新读取修订，覆盖正式用户端保存路径。 */
  async function act(name, args) {
    return call(name, { ...args, platformId, revision: (await current(call, platformId)).revision });
  }
  const app = { section: 'field', mode: 'release', itemId: 'wechat-app-id' };
  await act('save_platform_release', { ...app, value: 'test-app-a' });
  await act('save_platform_release', { ...app, itemId: 'output-directory', value: 'dist' });
  await act('save_platform_release', { section: 'wechat-operations', itemId: 'plan', value: '{"genre":"arcade","selected":["daily"]}' });
  const sdk = await act('request_platform_release_action', { action: 'check-sdk' });
  const state = await current(call, platformId);
  await writeFile(join(repo, 'sdk.txt'), '核对当前项目的小游戏适配器');
  const sdks = state.sdks.map(({ id, required }) => ({ id, enabled: required, evidencePath: 'sdk.txt' }));
  await call('record_platform_release_action', { platformId, requestId: sdk.requestId, status: 'completed', sdks });
  const request = { action: 'export', mode: 'release' };
  await assert.rejects(act('request_platform_release_action', request), /每日挑战/);
  const evidence = { section: 'wechat-evidence', itemId: 'daily', value: 'daily.json' };
  await writeFile(join(repo, evidence.value), JSON.stringify({ projectId: state.wechatOperations.projectId,
    operation: 'daily', verified: true, observation: '合成数据检查跨日切换，验证断线重试和普通开局' }));
  await act('save_platform_release', evidence);
  const { requestId } = await act('request_platform_release_action', request);
  await writeFile(join(repo, evidence.value), '{}');
  assert.throws(() => call('read_platform_release_request', { platformId, requestId }), /失效/);
  const stale = await current(call, platformId);
  assert.equal(stale.requests.find(entry => entry.id === requestId).status, 'stale');
  await act('save_platform_release', { ...app, value: 'test-app-b' });
  assert.equal((await current(call, platformId)).wechatOperations.checks[0].status, 'missing');
});

test('打包前清理与压缩必须各成功至少一次，跨平台和模式复用，报告失效后阻止旧请求', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'itchio';
  /** 使用没有预设 SDK 的平台，确保缺少打包前检查是唯一阻断项。 */
  async function act(name, args) {
    return call(name, { platformId, revision: (await current(call, platformId)).revision, ...args });
  }
  for (const mode of ['debug', 'release']) {
    const fields = { 'output-directory': 'dist', 'target-host': 'Windows' };
    if (mode === 'release') Object.assign(fields, { 'itch-project': 'game', 'itch-channel': 'win' });
    for (const [itemId, value] of Object.entries(fields)) {
      await act('save_platform_release', { section: 'field', mode, itemId, value });
    }
    await assert.rejects(act('request_platform_release_action', { action: 'export', mode }), /项目清理缺少成功记录、资源压缩缺少成功记录/u);
  }
  const check = { action: 'run-packaging', packagingTasks: ['cleanup', 'compression'] };
  await assert.rejects(act('request_platform_release_action', { ...check, mode: 'debug' }), /不接受构建模式/u);
  const { requestId } = await act('request_platform_release_action', check);
  assert.equal((await act('request_platform_release_action', check)).requestId, requestId);
  await assert.rejects(call('request_platform_release_action', { ...check, platformId: 'steam', revision: 0 }), /itch.io/u);
  const { projectId, packagingInstructions } = await call('read_platform_release_request', { platformId, requestId });
  assert.match(packagingInstructions, /successfulRuns/u);
  const evidencePath = 'check.json';
  /** 每次只替换一个条件，确保不能凭缺项、零次、空说明或其他项目记录通过。 */
  async function submit(overrides) {
    const row = { successfulRuns: 1, observation: '合成执行记录' };
    await writeFile(join(repo, evidencePath), JSON.stringify({ projectId, requestId, cleanup: row, compression: row, ...overrides }));
    return call('record_platform_release_action', { platformId, requestId, status: 'completed', evidencePath });
  }
  await assert.rejects(submit({ projectId: 'unrelated' }), /当前项目/u);
  await assert.rejects(submit({ requestId: 'other' }), /请求/u);
  await assert.rejects(submit({ cleanup: undefined }), /项目清理/u);
  await assert.rejects(submit({ compression: { successfulRuns: 0, observation: '已跳过' } }), /资源压缩/u);
  await assert.rejects(submit({ cleanup: { successfulRuns: 1, observation: '  ' } }), /项目清理/u);
  await call('record_platform_release_action', { platformId, requestId, status: 'failed', detail: '缺少实际记录' });
  assert.equal((await current(call, platformId)).readiness.debug.ready, false);

  const path = await completePackagingCheck(repo, call, 'steam', 0);
  const state = (await call('read_app_workshop_stage', { stageId: 'release' })).platformRelease;
  assert.equal(state.packaging.cleanup, 1);
  assert.equal(state.packaging.compression, 2);
  await assert.rejects(act('request_platform_release_action', check), /无需重复/u);
  const pending = [];
  for (const mode of ['debug', 'release']) {
    const result = await act('request_platform_release_action', { action: 'export', mode });
    pending.push({ platformId, requestId: result.requestId });
  }
  await writeFile(join(repo, path), '{}');
  // 只读请求同步校验，写入则在异步项目锁内再次核对。
  assert.throws(() => call('read_platform_release_request', pending[0]), /打包前检查/u);
  await assert.rejects(call('record_platform_release_action', { ...pending[1], status: 'completed' }), /打包前检查/u);
  const changed = await current(call, platformId);
  assert.equal(changed.readiness.release.ready, false);
  assert.equal(changed.requests.find(({ id }) => id === pending[0].requestId).status, 'stale');
  await completePackagingCheck(repo, call, platformId, changed.revision);
  assert.equal((await current(call, platformId)).readiness.release.ready, true);
  assert.throws(() => call('read_platform_release_request', pending[0]), /重新发起/u);
});

test('一键执行绑定卡片缺项，部分失败后只重试失败项，独立证据失效只撤销对应记录', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'itchio';
  /** 模拟卡片提交用户看到的缺项，服务器再次检查实际范围。 */
  async function run(packagingTasks) {
    return call('request_platform_release_action', { platformId, revision: (await current(call, platformId)).revision,
      action: 'run-packaging', packagingTasks });
  }
  /** 每个请求单独写入测试证据，避免重试改动已成功项的依据。 */
  async function record(requestId, status, results) {
    const { projectId } = call('read_platform_release_request', { platformId, requestId });
    const evidencePath = `${requestId}.json`;
    await writeFile(join(repo, evidencePath), JSON.stringify({ projectId, requestId, ...results }));
    return call('record_platform_release_action', { platformId, requestId, status, evidencePath,
      ...(status === 'failed' && { detail: '压缩工具不可用' }) });
  }
  const both = ['cleanup', 'compression'];
  const cleanup = { successfulRuns: 1, observation: '合成清理已执行，无可移除项' };
  const compression = { successfulRuns: 1, observation: '合成压缩候选已生成' };
  await assert.rejects(run(['cleanup']), /范围与当前缺项/u);
  const first = await run(both);
  assert.match(first.message, /一键执行项目清理和资源压缩/u);
  const partial = await record(first.requestId, 'failed', { cleanup });
  assert.deepEqual(partial.platformRelease.packaging, { ready: false, cleanup: 1, compression: 0 });
  const state = await current(call, platformId);
  assert.deepEqual(state.requests.at(-1).packagingTasks, both);
  assert.ok(state.readiness.debug.missing.includes('资源压缩缺少成功记录'));
  assert.ok(!state.readiness.debug.missing.includes('项目清理缺少成功记录'));
  await assert.rejects(run(both), /范围与当前缺项/u);
  const retry = await run(['compression']);
  assert.match(retry.message, /一键执行资源压缩/u);
  const loaded = call('read_platform_release_request', { platformId, requestId: retry.requestId });
  assert.deepEqual(loaded.request.packagingTasks, ['compression']);
  assert.match(loaded.packagingInstructions, /实际执行/u);
  assert.match(loaded.packagingInstructions, /app-image-optimization.*一次 256 色感知量化.*原格式编码/u);
  assert.match(loaded.packagingInstructions, /仅在用户明确指定 WebP.*允许.*--format webp/u);
  await assert.rejects(record(retry.requestId, 'completed', { cleanup, compression }), /不在本次执行范围/u);
  const completed = await record(retry.requestId, 'completed', { compression });
  assert.deepEqual(completed.platformRelease.packaging, { ready: true, cleanup: 1, compression: 1 });
  await writeFile(join(repo, `${first.requestId}.json`), '{}');
  const recheck = await run(['cleanup']);
  assert.deepEqual(recheck.platformRelease.packaging, { ready: false, cleanup: 0, compression: 1 });
  assert.match(recheck.message, /一键执行项目清理/u);
  // 展示单项后另一项也失效，不能静默扩大这次点击授权的执行范围。
  await writeFile(join(repo, `${retry.requestId}.json`), '{}');
  assert.throws(() => call('read_platform_release_request', { platformId, requestId: recheck.requestId }), /重新发起/u);
  await assert.rejects(run(['cleanup']), /范围与当前缺项/u);
  assert.notEqual((await run(both)).requestId, first.requestId);
});

test('正式 APK 上传包检查隐私阻塞、实际调用、隐藏依赖和最终签名包，Debug 不受影响', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'taptap';
  await completePackagingCheck(repo, call, platformId, 0);
  /** 按当前卡片版本执行，避免测试绕过并发检查。 */
  async function act(name, args) {
    const state = await current(call, platformId);
    return call(name, { platformId, revision: state.revision, ...args });
  }
  for (const mode of ['debug', 'release']) {
    for (const [itemId, value] of [['output-directory', 'dist'], ['target-host', 'Android']]) {
      await act('save_platform_release', { section: 'field', mode, itemId, value });
    }
  }
  await act('save_platform_release', { section: 'field', mode: 'release', itemId: 'taptap-app-id', value: 'demo' });
  await act('save_platform_release', { section: 'sdk', itemId: 'taptap-login', enabled: true });
  const sdk = await act('request_platform_release_action', { action: 'check-sdk' });
  const state = await current(call, platformId);
  await writeFile(join(repo, 'sdk.txt'), '核对开关');
  const sdks = state.sdks.map(({ id }) => ({ id, enabled: id === 'taptap-login', evidencePath: 'sdk.txt' }));
  await call('record_platform_release_action', { platformId, requestId: sdk.requestId, status: 'completed', sdks });
  assert.equal((await current(call, platformId)).readiness.debug.ready, true);
  await assert.rejects(act('request_platform_release_action', { action: 'export', mode: 'release' }), /SDK 隐私/);
  const retry = await act('request_platform_release_action', { action: 'check-sdk' });
  const row = { id: 'taptap-login', initialization: 'pass', usage: 'pass', coldStart: 'pass', denied: 'pass',
    revoked: 'pass', undecided: 'pass', autoStart: 'pass', observation: '模拟同意后初始化一次，首次登录回调已返回' };
  const common = { platformId, mode: 'release', inventoryChecked: true };
  /** 已有 SDK 报告同时承载隐私检查，无需第二份材料。 */
  async function check(rows) {
    const evidencePath = 'sdk.json';
    await writeFile(join(repo, evidencePath), JSON.stringify({ sdkPrivacy: { ...common, requestId: retry.requestId, sdks: rows } }));
    return call('record_platform_release_action', { platformId, requestId: retry.requestId, status: 'completed', sdks, evidencePath });
  }
  await assert.rejects(check([]), /遗漏/);
  for (const key of ['initialization', 'usage', 'coldStart', 'denied', 'revoked', 'undecided', 'autoStart']) {
    await assert.rejects(check([{ ...row, [key]: 'blocked' }]), /未通过 SDK 隐私/);
  }
  await check([row, { ...row, id: 'indirect' }]);
  const { requestId } = await act('request_platform_release_action', { action: 'export', mode: 'release' });
  const loaded = await call('read_platform_release_request', { platformId, requestId });
  assert.match(loaded.privacyInstructions, /初始化与实际调用/);
  const path = 'dist/game.apk';
  const settingsPath = await unitySplash(repo, false);
  const bytes = Buffer.from('504b03040000', 'hex');
  await mkdir(join(repo, 'dist'));
  await writeFile(join(repo, path), bytes);
  /** 离线模拟包摘要和回填协议，不执行签名或真实 SDK 调用。 */
  async function finish(overrides) {
    const evidencePath = 'build.json';
    const sdkPrivacy = { ...common, requestId, sdkIds: ['taptap-login', 'indirect'], signatureChecked: true,
      autoStartChecked: true, packagePath: path, ...overrides };
    const engineSplash = { stack: 'unity', platformId, requestId, mode: 'disabled', packagePath: path, settingsPath };
    await writeFile(join(repo, evidencePath), JSON.stringify({ sdkPrivacy, engineSplash }));
    return call('record_platform_release_action', { platformId, requestId, status: 'completed', path, evidencePath });
  }
  await assert.rejects(finish({ sdkIds: ['taptap-login'] }), /清单/);
  await assert.rejects(finish({ packagePath: 'other.apk' }), /正式上传包路径/);
  await assert.rejects(finish({ autoStartChecked: false }), /自动启动/);
  await finish({});
  await writeFile(join(repo, 'sdk.json'), '{}');
  const changed = await current(call, platformId);
  assert.equal(changed.readiness.release.ready, false);
  assert.equal(changed.requests.find((entry) => entry.id === requestId).status, 'stale');
});

test('无预设 SDK 的 Android 渠道仍须核实实际依赖，重新检查失败后撤销旧结论', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'itchio';
  await call('save_platform_release', { platformId, revision: 0, section: 'field', mode: 'release',
    itemId: 'target-host', value: 'Android' });
  const state = await current(call, platformId);
  assert.equal(state.signedRelease, true);
  assert.equal(state.readiness.release.missing.some((value) => value.includes('SDK 隐私')), true);
  const { requestId } = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'check-sdk' });
  const evidencePath = 'check.json';
  const sdkPrivacy = { requestId, platformId, mode: 'release', sdks: [], inventoryChecked: false };
  const result = { platformId, requestId, sdks: [], status: 'completed', evidencePath };
  await writeFile(join(repo, evidencePath), JSON.stringify({ sdkPrivacy }));
  await assert.rejects(call('record_platform_release_action', result), /实际依赖清单/);
  sdkPrivacy.inventoryChecked = true;
  await writeFile(join(repo, evidencePath), JSON.stringify({ sdkPrivacy }));
  await call('record_platform_release_action', result);
  const checked = await current(call, platformId);
  assert.equal(checked.readiness.release.missing.some((value) => value.includes('SDK 隐私')), false);
  const retry = await call('request_platform_release_action', { platformId, revision: checked.revision, action: 'check-sdk' });
  await call('record_platform_release_action', { platformId, requestId: retry.requestId, status: 'failed', detail: '工程依赖已变化' });
  assert.equal((await current(call, platformId)).readiness.release.missing.some((value) => value.includes('SDK 隐私')), true);
});

test('App Store 预检独立于发布资料，核对报告身份并允许失败后重试', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'app-store';
  let state = await current(call, platformId);
  assert.equal(state.readiness.release.ready, false);
  await assert.rejects(call('request_platform_release_action', { platformId: 'google-play', revision: 0,
    action: 'check-app-store-preflight' }), /仅适用于 App Store/u);
  await assert.rejects(call('request_platform_release_action', { platformId, revision: state.revision,
    action: 'check-app-store-preflight', mode: 'release' }), /不接受构建模式/u);
  const { requestId, message } = await call('request_platform_release_action', { platformId, revision: state.revision,
    action: 'check-app-store-preflight' });
  assert.match(message, /app-store-preflight\.md/u);
  state = await current(call, platformId);
  await call('save_platform_release', { platformId, revision: state.revision, section: 'material', itemId: 'listing-title', value: '测试游戏' });
  assert.equal((await call('read_platform_release_request', { platformId, requestId })).request.status, 'pending');
  const evidencePath = `.workflow-control/platform-release/preflight/${requestId}.json`;
  await mkdir(join(repo, '.workflow-control/platform-release/preflight'), { recursive: true });
  const report = { schemaVersion: '1.0', requestId, tool: { name: 'app-store-preflight', version: '1.0.0' },
    scannerExitCode: 2, summary: { critical: 1, high: 2, warn: 3 }, findings: [], manualChecks: [] };
  await writeFile(join(repo, evidencePath), JSON.stringify({ ...report, requestId: 'other' }));
  await assert.rejects(call('record_platform_release_action', { platformId, requestId, status: 'completed', evidencePath }), /不属于本次请求/u);
  await assert.rejects(call('record_platform_release_action', { platformId, requestId, status: 'completed', evidencePath: 'other.json' }), /本次请求/u);
  await writeFile(join(repo, evidencePath), JSON.stringify(report));
  const result = await call('record_platform_release_action', { platformId, requestId, status: 'completed', evidencePath, detail: '全部通过' });
  let record = result.platformRelease.platforms.find(({ id }) => id === platformId).requests.find(({ id }) => id === requestId);
  assert.equal(record.status, 'completed');
  assert.equal(record.evidence, evidencePath);
  assert.match(record.detail, /严重 1 项，高 2 项，提示 3 项/u);
  await writeFile(join(repo, evidencePath), '已更改');
  state = await current(call, platformId);
  record = state.requests.find(({ id }) => id === requestId);
  assert.equal(record.status, 'stale');
  const retry = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'check-app-store-preflight' });
  await call('record_platform_release_action', { platformId, requestId: retry.requestId, status: 'failed', detail: 'Python 不可用' });
  state = await current(call, platformId);
  assert.equal(state.requests.find(({ id }) => id === retry.requestId).detail, 'Python 不可用');
  const next = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'check-app-store-preflight' });
  assert.notEqual(next.requestId, retry.requestId);
});

test('未支持 App Store 的技术栈不能发起提审预检', async (t) => {
  const { repo, workItemPath } = await fixture(t, 'phaser');
  const call = api(repo, workItemPath);
  await assert.rejects(call('request_platform_release_action', { platformId: 'app-store', revision: 0,
    action: 'check-app-store-preflight' }), /技术栈/u);
});

/** 独立读取 ZIP 中的存储条目，实际核对可解包内容及 UTF-8 文件名。 */
function zipEntries(zip) {
  const entries = new Map();
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    assert.equal(zip.readUInt16LE(offset + 8), 0);
    const length = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
    entries.set(name, zip.subarray(start, start + length));
    offset = start + length;
  }
  assert.equal(zip.readUInt32LE(offset), 0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  return entries;
}

test('平台物料 ZIP 含填写稿、真实素材和待补项，独立于构建凭据和 SDK', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'google-play';
  const icon = syntheticDesignPng('商店图标', 512, 512);
  await writeFile(join(repo, 'icon.png'), icon);
  await writeFile(join(repo, 'cover.png'), syntheticDesignPng('无效尺寸的精选大图', 64, 64));
  await writeFile(join(repo, 'screen.png'), syntheticDesignPng('测试截图', 512, 900));
  await writeFile(join(repo, 'signing.jks'), '本地签名测试资料');
  let state = await current(call, platformId);
  await call('save_platform_release', { platformId, revision: state.revision, section: 'material', itemId: 'app-icon', value: 'icon.png' });
  state = await current(call, platformId);
  await call('save_platform_release', { platformId, revision: state.revision, section: 'field', mode: 'release',
    itemId: 'keystore-password', value: 'WORKSHOP_PRIVATE_SIGNING' });
  state = await current(call, platformId);
  assert.equal(state.readiness.release.ready, false);
  const { requestId, message } = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'export-materials' });
  assert.match(message, /自动打包 ZIP/u);
  const task = await call('read_platform_release_request', { platformId, requestId });
  assert.equal(task.contract.fields.find(({ id }) => id === 'short-description').maxLength, 80);
  assert.equal(task.contract.uploads.find(({ id }) => id === 'screenshots').min, 2);
  assert.doesNotMatch(JSON.stringify(task), /WORKSHOP_PRIVATE_SIGNING|keystore/u);
  await assert.rejects(call('record_platform_release_action', { platformId, requestId, status: 'completed',
    materials: { uploads: [{ id: 'keystore', paths: ['signing.jks'] }] } }), /未知/u);
  const result = await call('record_platform_release_action', { platformId, requestId, status: 'completed', materials: {
    fields: [{ id: 'listing-title', value: '球场练习' }, { id: 'description', value: '瞄准篮筐，出手完成投篮练习。' },
      { id: 'short-description', value: '长'.repeat(81) }, { id: 'release-notes', value: '比赛模式（Mock）' }],
    uploads: [{ id: 'cover', paths: ['cover.png'] }, { id: 'screenshots', paths: ['screen.png', 'screen.png'] }],
    missing: [{ label: '平板截图', reason: '待核对目标设备' }],
  } });
  state = result.platformRelease.platforms.find(({ id }) => id === platformId);
  const record = state.requests.find(({ id }) => id === requestId);
  assert.equal(record.status, 'completed');
  assert.equal(record.downloadable, true);
  assert.match(record.detail, /待补/u);
  assert.equal(state.values.materials['listing-title'].value, '球场练习');
  assert.equal(state.readiness.release.ready, false);
  const data = await call('read_platform_materials_archive', { platformId, requestId });
  const archive = await readFile(join(repo, record.output));
  assert.deepEqual(Buffer.from(data.data, 'base64'), archive);
  const entries = zipEntries(archive);
  assert.match(entries.get('填写稿.txt').toString('utf8'), /球场练习[\s\S]*瞄准篮筐/u);
  assert.doesNotMatch(entries.get('填写稿.txt').toString('utf8'), /Mock/);
  assert.match(entries.get('待补项.txt').toString('utf8'), /版本更新说明.*正式方案/);
  const manifest = JSON.parse(entries.get('物料清单.json'));
  assert.equal(manifest.platformId, platformId);
  assert.deepEqual(manifest.uploads.map(({ id }) => id), ['app-icon', 'screenshots']);
  assert.deepEqual(entries.get(manifest.uploads[0].path), icon);
  assert.match(entries.get('待补项.txt').toString('utf8'), /简短介绍[\s\S]*精选大图[\s\S]*截图/u);
  assert.doesNotMatch(JSON.stringify(manifest), /WORKSHOP_PRIVATE_SIGNING|signing\.jks|icon\.png/u);
  await assert.rejects(async () => call('read_platform_materials_archive', { platformId: 'app-store', requestId }), /不可直接下载/u);
  await writeFile(join(repo, record.output), '已被替换');
  await assert.rejects(async () => call('read_platform_materials_archive', { platformId, requestId }), /不可直接下载/u);
});

test('空项目可浏览九个平台和按模式区分的构建字段', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'platform-empty-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const result = await callAppWorkshopTool('read_app_workshop_stage', { projectPath: repo, stageId: 'release' });
  assert.equal(result.platformRelease.platforms.length, 9);
  const google = result.platformRelease.platforms.find(({ id }) => id === 'google-play');
  assert.ok(google.modes.release.fields.some(({ id, kind }) => id === 'keystore-password' && kind === 'secret'));
  assert.ok(!google.modes.debug.fields.some(({ id }) => id === 'keystore-password'));
  assert.equal(google.readiness.release.ready, false);
});

test('平台材料回填、模式隔离与过期修订保护', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'google-play';
  const png = syntheticDesignPng('图标', 32, 32);
  await writeFile(join(repo, 'icon.png'), png);
  let state = await current(call, platformId);
  const revision = state.revision;
  await call('save_platform_release', { platformId, revision, section: 'material', itemId: 'app-icon', value: 'icon.png' });
  state = await current(call, platformId);
  assert.equal(state.values.materials['app-icon'].status, 'ready');
  assert.match(state.values.materials['app-icon'].preview, /^data:image\/png;base64,/u);
  await assert.rejects(call('save_platform_release', { platformId, revision, section: 'field', mode: 'debug',
    itemId: 'package-name', value: 'com.example.game' }), /更新|刷新/u);
  await assert.rejects(call('save_platform_release', { platformId, revision: state.revision, section: 'material',
    itemId: 'app-icon', value: '../outside.png' }), /项目|路径/u);
  await call('save_platform_release', { platformId, revision: state.revision, section: 'field', mode: 'debug',
    itemId: 'package-name', value: 'com.example.game' });
  state = await current(call, platformId);
  assert.equal(state.values.modes.debug['package-name'].value, 'com.example.game');
  assert.equal(state.values.modes.release['package-name'].status, 'missing');
  await assert.rejects(call('save_platform_release', { platformId, revision: state.revision, section: 'field',
    mode: 'release', itemId: 'keystore-password', value: 'raw password!' }), /环境变量/u);
  await assert.rejects(call('request_platform_release_action', { platformId, revision: state.revision,
    action: 'export', mode: 'release' }), /尚未准备/u);
  await writeFile(join(repo, 'icon.png'), syntheticDesignPng('变更', 32, 32));
  state = await current(call, platformId);
  assert.equal(state.values.materials['app-icon'].status, 'stale');
});

test('检查 SDK 与导出均绑定真实证据和当前平台资料', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'youtube-playables';
  await completePackagingCheck(repo, call, platformId, 0);
  const file = async (name, contents) => writeFile(join(repo, name), contents);
  await file('thumbnail.png', syntheticDesignPng('缩略图', 32, 32));
  await file('sdk.txt', '工程 SDK 配置及启用检查');
  // 完整 ZIP 包含一个 index.html，可用于核对真实包体标识和入口。
  const archive = Buffer.from('UEsDBBQAAAAAAKyMhl1I7LmHDwAAAA8AAAAKAAAAaW5kZXguaHRtbDwhZG9jdHlwZSBodG1sPlBLAQIUABQAAAAAAKyMhl1I7LmHDwAAAA8AAAAKAAAAAAAAAAAAAACAAQAAAABpbmRleC5odG1sUEsFBgAAAAABAAEAOAAAADcAAAAAAA==', 'base64');
  await mkdir(join(repo, 'dist'));
  await file('dist/candidate.zip', archive);
  await file('build.txt', '本地构建证据');
  let state = await current(call, platformId);
  for (const material of state.materials.filter(({ required }) => required)) {
    const value = material.kind === 'image' ? 'thumbnail.png' : '示例资料';
    await call('save_platform_release', { platformId, revision: state.revision, section: 'material', itemId: material.id, value });
    state = await current(call, platformId);
  }
  for (const [itemId, value] of [['output-directory', 'dist'], ['web-entry', 'index.html']]) {
    await call('save_platform_release', { platformId, revision: state.revision, section: 'field', mode: 'debug', itemId, value });
    state = await current(call, platformId);
  }
  const request = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'check-sdk' });
  const sdkResults = state.sdks.map(({ id, required }) => ({ id, enabled: Boolean(required), evidencePath: 'sdk.txt' }));
  sdkResults[0].enabled = false;
  await call('record_platform_release_action', { platformId, requestId: request.requestId, status: 'completed', sdks: sdkResults });
  state = await current(call, platformId);
  assert.equal(state.values.sdks['playables-sdk'].status, 'mismatch');
  assert.equal(state.readiness.debug.ready, false);
  const retry = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'check-sdk' });
  sdkResults[0].enabled = true;
  await call('record_platform_release_action', { platformId, requestId: retry.requestId, status: 'completed', sdks: sdkResults });
  state = await current(call, platformId);
  assert.equal(state.readiness.debug.ready, true, JSON.stringify(state.readiness.debug.missing));
  const exportRequest = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'export', mode: 'debug' });
  const loaded = await call('read_platform_release_request', { platformId, requestId: exportRequest.requestId });
  assert.equal(loaded.request.mode, 'debug');
  await assert.rejects(call('record_platform_release_action', { platformId, requestId: exportRequest.requestId,
    status: 'completed', path: '../candidate.zip', evidencePath: 'build.txt' }), /路径|项目/u);
  await file('candidate.zip', archive);
  await assert.rejects(call('record_platform_release_action', { platformId, requestId: exportRequest.requestId,
    status: 'completed', path: 'candidate.zip', evidencePath: 'build.txt' }), /导出目录/u);
  await call('record_platform_release_action', { platformId, requestId: exportRequest.requestId,
    status: 'completed', path: 'dist/candidate.zip', evidencePath: 'build.txt' });
  state = await current(call, platformId);
  assert.equal(state.requests.find(({ id }) => id === exportRequest.requestId).output, 'dist/candidate.zip');
  assert.deepEqual(await readFile(join(repo, 'dist/candidate.zip')), archive);
  // 普通候选同样绑定导出时的输入。仅修改配置时旧文件仍在，不能据此继续提供候选位置。
  await call('save_platform_release', { platformId, revision: state.revision, section: 'field', mode: 'debug',
    itemId: 'output-directory', value: 'new-dist' });
  state = await current(call, platformId);
  const previous = state.requests.find(({ id }) => id === exportRequest.requestId);
  assert.equal(previous.status, 'stale');
  assert.equal(previous.output, undefined);
  assert.equal(state.requests.find(({ id }) => id === retry.requestId).status, 'completed');
});

test('材料更新后不能把旧请求结果回填到新版本', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'steam';
  await writeFile(join(repo, 'icon.png'), syntheticDesignPng('图标', 32, 32));
  let state = await current(call, platformId);
  const request = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'generate-icon' });
  state = await current(call, platformId);
  await call('save_platform_release', { platformId, revision: state.revision, section: 'material', itemId: 'app-icon', value: 'icon.png' });
  await assert.rejects(call('record_platform_release_action', { platformId, requestId: request.requestId,
    status: 'completed', path: 'icon.png' }), /变化|重新发起/u);
});

test('同平台不同图片独立生成并回填，不允许将截图交给生成入口', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'youtube-playables';
  await writeFile(join(repo, 'landscape.png'), syntheticDesignPng('横版', 32, 32));
  await writeFile(join(repo, 'portrait.png'), syntheticDesignPng('竖版', 32, 32));
  let state = await current(call, platformId);
  const landscape = await call('request_platform_release_action', { platformId, revision: state.revision,
    action: 'generate-image', itemId: 'thumbnail-landscape' });
  state = await current(call, platformId);
  const portrait = await call('request_platform_release_action', { platformId, revision: state.revision,
    action: 'generate-image', itemId: 'thumbnail-portrait' });
  assert.notEqual(landscape.requestId, portrait.requestId);
  await call('record_platform_release_action', { platformId, requestId: landscape.requestId, status: 'completed', path: 'landscape.png' });
  assert.equal((await call('read_platform_release_request', { platformId, requestId: portrait.requestId })).request.itemId, 'thumbnail-portrait');
  await assert.rejects(call('record_platform_release_action', { platformId, requestId: portrait.requestId,
    status: 'completed', path: 'landscape.png' }), /另存为新文件/u);
  await call('record_platform_release_action', { platformId, requestId: portrait.requestId, status: 'completed', path: 'portrait.png' });
  state = await current(call, platformId);
  assert.equal(state.values.materials['thumbnail-landscape'].value, 'landscape.png');
  assert.equal(state.values.materials['thumbnail-portrait'].value, 'portrait.png');
  await assert.rejects(call('request_platform_release_action', { platformId: 'google-play',
    revision: (await current(call, 'google-play')).revision, action: 'generate-image', itemId: 'screenshots' }), /不支持/u);
});

test('图标与启动页生成请求回填对应材料和实际配置证据', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'steam';
  await writeFile(join(repo, 'icon.png'), syntheticDesignPng('图标', 32, 32));
  await mkdir(join(repo, 'Assets'));
  const imagePath = 'Assets/startup.png';
  await writeFile(join(repo, imagePath), syntheticDesignPng('启动页', 32, 32));
  await writeFile(join(repo, imagePath + '.meta'), 'guid: ' + '1'.repeat(32));
  await writeFile(join(repo, 'startup-config.txt'), '正式引擎启动页引用 startup.png');
  let state = await current(call, platformId);
  const icon = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'generate-icon' });
  const pending = await call('read_platform_release_request', { platformId, requestId: icon.requestId });
  assert.equal(pending.request.action, 'generate-icon');
  assert.equal(pending.platform.requests.find(({ id }) => id === icon.requestId).message, icon.message);
  await call('record_platform_release_action', { platformId, requestId: icon.requestId, status: 'completed', path: 'icon.png' });
  state = await current(call, platformId);
  assert.equal(state.values.materials['app-icon'].value, 'icon.png');
  const startup = await call('request_platform_release_action', { platformId, revision: state.revision, action: 'generate-startup' });
  await assert.rejects(call('record_platform_release_action', { platformId, requestId: startup.requestId,
    status: 'completed', path: imagePath }));
  const args = { platformId, requestId: startup.requestId, status: 'completed', path: imagePath, evidencePath: 'startup-config.txt' };
  await assert.rejects(call('record_platform_release_action', args), /引擎启动页/);
  const engineSplash = { stack: 'unity', platformId, requestId: startup.requestId, imagePath,
    mode: 'custom', settingsPath: await unitySplash(repo, true, true) };
  await writeFile(join(repo, args.evidencePath), JSON.stringify({ engineSplash }));
  await assert.rejects(call('record_platform_release_action', args), /Unity Logo/);
  await unitySplash(repo, true, false, '2'.repeat(32));
  await assert.rejects(call('record_platform_release_action', args), /GUID/);
  await unitySplash(repo, true);
  await call('record_platform_release_action', args);
  state = await current(call, platformId);
  assert.equal(state.values.materials['startup-image'].value, imagePath);
  assert.equal(state.requests.find(({ id }) => id === startup.requestId).status, 'completed');
  await writeFile(join(repo, 'startup-config.txt'), '启动配置更新，尚未核对实际生效图片');
  const previous = (await current(call, platformId)).values.materials['startup-image'];
  assert.equal(previous.status, 'stale');
  assert.match(previous.preview, /^data:image\//u);
});

for (const stack of ['unity', 'cocos', 'phaser']) {
  test(stack + ' 正式导出按引擎核对启动配置，失效后不再提供旧候选', async t => {
    const { repo, workItemPath } = await fixture(t, stack);
    const call = api(repo, workItemPath);
    const platformId = 'itchio';
    const work = JSON.parse(await readFile(join(repo, workItemPath), 'utf8'));
    await completePackagingCheck(repo, call, platformId, 0);
    /** 从工坊读取每次修订，避免测试直接改写控制器状态。 */
    async function act(name, args) {
      return call(name, { platformId, revision: (await current(call, platformId)).revision, ...args });
    }
    for (const [itemId, value] of Object.entries({ 'output-directory': 'dist', 'target-host': 'HTML',
      'itch-project': 'demo', 'itch-channel': 'web' })) {
      await act('save_platform_release', { section: 'field', mode: 'release', itemId, value });
    }
    const { requestId } = await act('request_platform_release_action', { action: 'export', mode: 'release' });
    const pending = await call('read_platform_release_request', { platformId, requestId });
    const path = 'dist/game.zip', evidencePath = 'build.json';
    await mkdir(join(repo, 'dist'));
    await writeFile(join(repo, path), Buffer.from('504b03040000', 'hex'));
    const args = { platformId, requestId, status: 'completed', path, evidencePath };
    await writeFile(join(repo, evidencePath), '{}');
    if (stack === 'phaser') {
      assert.equal(pending.engineSplashInstructions, undefined);
      await call('record_platform_release_action', args);
      return;
    }
    assert.match(pending.engineSplashInstructions, /默认关闭/);
    await assert.rejects(call('record_platform_release_action', args), /engineSplash/);
    const settingsPath = stack === 'unity' ? await unitySplash(repo, true, true) : 'dist/settings.json';
    const engineSplash = { stack, requestId, platformId, packagePath: path, settingsPath, mode: 'disabled' };
    /** Creator 夹具只模拟导出设置，不调用编辑器或执行正式构建。 */
    async function saveCreator(logo) {
      await writeFile(join(repo, settingsPath), JSON.stringify({ splashScreen: { totalTime: 800, background: { type: 'color' }, logo } }));
    }
    if (stack === 'cocos') await saveCreator({ type: 'default' });
    await writeFile(join(repo, evidencePath), JSON.stringify({ engineSplash }));
    await assert.rejects(call('record_platform_release_action', args), /启动页|默认标识/);
    if (stack === 'unity') await unitySplash(repo, false, true);
    else await saveCreator({ type: 'none' });
    await writeFile(join(repo, evidencePath), JSON.stringify({ engineSplash: { ...engineSplash, packagePath: 'dist/old.zip' } }));
    await assert.rejects(call('record_platform_release_action', args), /engineSplash/);
    await writeFile(join(repo, evidencePath), JSON.stringify({ engineSplash }));
    await call('record_platform_release_action', args);
    const manifest = { platformCandidate: { platformId, requestId, mode: 'release' },
      items: [{ artifacts: [{ path }, { path: evidencePath }] }] };
    assertPlatformReleaseCandidate(repo, work, manifest);
    if (stack === 'unity') await unitySplash(repo, true, true);
    else await saveCreator({ type: 'default' });
    assert.throws(() => assertPlatformReleaseCandidate(repo, work, manifest), /启动页/);
    const latest = (await current(call, platformId)).requests.find(row => row.id === requestId);
    assert.equal(latest.status, 'stale');
    assert.equal(latest.output, undefined);
  });
}

test('Cocos 直接发布必须匹配本轮定制图，默认标识、伪造图片和错绑目标都不能通过', async t => {
  const { repo } = await fixture(t, 'cocos');
  const work = { workItemId: 'candidate', workItemType: 'RELEASE', releaseIntent: 'publish', stack: 'cocos', action: { target: '渠道' } };
  const manifest = { items: [{ category: 'engine-splash', status: 'PASS', path: 'check.json' }] };
  const engineSplash = { workItemId: work.workItemId, stack: work.stack, target: work.action.target, mode: 'custom',
    settingsPath: 'settings.json', imagePath: 'brand.png', packagePath: 'game.zip' };
  const image = syntheticDesignPng('品牌', 32, 32);
  await writeFile(join(repo, 'game.zip'), Buffer.from('504b03040000', 'hex'));
  await writeFile(join(repo, 'brand.png'), image);
  await writeFile(join(repo, 'check.json'), JSON.stringify({ engineSplash }));
  assert.throws(() => assertPublishSplash(repo, work, { items: [] }), /engine-splash/);
  const logo = { type: 'custom', base64: 'data:image/png;base64,' + image.toString('base64') };
  await writeFile(join(repo, 'settings.json'), JSON.stringify({ splashScreen: { logo, background: { type: 'color' }, totalTime: 800 } }));
  assertPublishSplash(repo, work, manifest);
  assert.throws(() => assertPublishSplash(repo, { ...work, action: { target: '其他平台' } }, manifest), /发布工作项/);
  await writeFile(join(repo, 'brand.png'), syntheticDesignPng('另一张', 32, 32));
  assert.throws(() => assertPublishSplash(repo, work, manifest), /自定义启动图/);
  assertPublishSplash(repo, { ...work, releaseIntent: 'prepare' }, { items: [] });
});

test('同平台重新生成图标时，失败保留旧图，成功后换成新文件', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'steam';
  await writeFile(join(repo, 'old-icon.png'), syntheticDesignPng('原图', 32, 32));
  await writeFile(join(repo, 'new-icon.png'), syntheticDesignPng('新图', 32, 32));
  /** 使用当前版本提交一次图标生成。 */
  const generate = async () => call('request_platform_release_action', { platformId, action: 'generate-icon',
    revision: (await current(call, platformId)).revision });
  const first = await generate();
  await call('record_platform_release_action', { platformId, requestId: first.requestId,
    status: 'completed', path: 'old-icon.png' });
  const failed = await generate();
  assert.notEqual(failed.requestId, first.requestId);
  assert.match(failed.message, /保留已回填的原图文件/u);
  assert.equal((await current(call, platformId)).values.materials['app-icon'].value, 'old-icon.png');
  await assert.rejects(call('record_platform_release_action', { platformId, requestId: failed.requestId,
    status: 'completed', path: 'old-icon.png' }), /另存为新文件/u);
  await call('record_platform_release_action', { platformId, requestId: failed.requestId,
    status: 'failed', detail: '图片生成失败' });
  const state = await current(call, platformId);
  assert.equal(state.values.materials['app-icon'].status, 'ready');
  assert.equal(state.values.materials['app-icon'].value, 'old-icon.png');
  const second = await generate();
  await call('record_platform_release_action', { platformId, requestId: second.requestId,
    status: 'completed', path: 'new-icon.png' });
  const updated = (await current(call, platformId)).values.materials['app-icon'];
  assert.equal(updated.value, 'new-icon.png');
  assert.match(updated.preview, /^data:image\//u);
});

test('App Store 手动签名要求证书、密码引用和描述文件', async (t) => {
  const { repo, workItemPath } = await fixture(t);
  const call = api(repo, workItemPath);
  const platformId = 'app-store';
  let state = await current(call, platformId);
  await call('save_platform_release', { platformId, revision: state.revision, section: 'field', mode: 'release',
    itemId: 'signing-method', value: '手动' });
  state = await current(call, platformId);
  assert.ok(state.readiness.release.missing.some((text) => text.includes('签名证书')));
  assert.ok(state.readiness.release.missing.some((text) => text.includes('证书密码')));
  assert.ok(state.readiness.release.missing.some((text) => text.includes('描述文件')));
});
