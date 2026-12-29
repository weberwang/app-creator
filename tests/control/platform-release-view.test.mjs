import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { PLATFORM_RELEASE_CATALOG } from '../../skills/app-workflow-control/scripts/runtime/platform-release-catalog.mjs';
import { WECHAT_GENRES, WECHAT_OPERATIONS, recommendWechatOperations, wechatOperationsPlan } from '../../skills/app-workflow-control/scripts/runtime/wechat-operations.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { attachWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';

/** 用最小 DOM 运行真实卡片脚本，核对标签切换与动作参数。 */
async function fixture({ withIcon = false, withCover = false, respond, connected = true, deliver } = {}) {
  const document = new EventTarget();
  /** 模拟卡片需要的节点、属性及交互事件。 */
  function element(tag) {
    const handlers = {};
    return { tag, children: [], isConnected: true, append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; }, setAttribute(name, value) { this[name] = value; },
      addEventListener(name, fn) { handlers[name] = fn; }, click() { if (!this.disabled) handlers.click?.(); }, focus() {},
      /** 按真实表单事件更新草稿并触发提交。 */
      dispatch(name) { handlers[name]?.({ preventDefault() {} }); },
      contains(node) { return !!find((child) => child === node, [this]); },
      matches() { return tag === 'input'; },
      getRootNode() { return document; } };
  }
  let container = element('main');
  /** 按树的顺序查找当前实际渲染出的控件。 */
  function find(predicate, items = [container]) {
    for (const item of items) {
      if (predicate(item)) return item;
      const child = find(predicate, item.children);
      if (child) return child;
    }
  }
  const source = (await Promise.all(['workshop-card-actions.js', 'workshop-platform-release.js'].map((name) =>
    readFile(new URL(`../../skills/app-workflow-control/assets/${name}`, import.meta.url), 'utf8')))).join('\n');
  const calls = [];
  const messages = [];
  const clipboard = [];
  const window = Object.assign(new EventTarget(), {
    // 只允许一次性释放下载地址，不能为待办设置读取计时器。
    setTimeout(fn, delay) { assert.equal(delay, 1000); fn(); },
    atob(value) { return Buffer.from(value, 'base64').toString('latin1'); },
    navigator: { clipboard: { async writeText(value) { clipboard.push(value); } } } });
  const downloads = [];
  /** 构造用于切换模式的最小字段集。 */
  const mode = (label) => ({ label, fields: [], artifactExtensions: ['zip'] });
  /** 每个平台独立提供签名条件，便于验证切换时刷新门禁。 */
  const platform = (id, label, ready) => ({ id, label, supported: true, revision: 7, engineSplash: true,
    materials: [...(withIcon ? [{ id: 'app-icon', label: 'App 图标', kind: 'image', generate: true }] : []),
      ...(withCover ? [{ id: 'cover', label: '商店封面', kind: 'image', generate: true },
        { id: 'screenshots', label: '截图', kind: 'image' }] : [])],
    sdks: [], modes: { debug: mode('Debug'), release: mode('Release') },
    readiness: { debug: { ready: true, missing: [] }, release: { ready, missing: ready ? [] : ['签名证书'] } },
    requests: [], values: {} });
  const data = { stack: 'unity', workItemPath: 'work/release.json',
    packaging: { ready: true, cleanup: 1, compression: 1 },
    platforms: [platform('steam', 'Steam', true), platform('app-store', 'App Store', false)] };
  const mount = runInNewContext(`${source}\nmountPlatformRelease`, {
    window, Blob, Uint8Array,
    URL: { createObjectURL() { return 'blob:materials'; }, revokeObjectURL() {} },
    document: Object.assign(document, { createElement(tag) {
      const result = element(tag);
      if (tag === 'a') {
        result.click = () => downloads.push({ href: result.href, name: result.download });
        result.remove = () => {};
      }
      return result;
    }, body: element('body'), getElementById: (id) => find((node) => node.id === id) }),
  });
  const options = { container, data, projectPath: '/current/project', callTool: async (name, args) => {
    calls.push({ name, args: JSON.parse(JSON.stringify(args)) });
    return respond ? respond(name, args, data) : { message: '回填已登记请求' };
  }, sendMessage: connected ? async (message) => { messages.push(message); await deliver?.(message); } : undefined };
  let dispose = mount(options);
  return { find, calls, messages, downloads, clipboard, data, window, document,
    /** 模拟标签重新可见并获得焦点，两个事件可能间隔一次完整读取。 */
    async refreshPending() {
      window.dispatchEvent(new Event('blur'));
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setImmediate(resolve));
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setImmediate(resolve));
    },
    /** 模拟重开卡片，从最新后台快照恢复界面。 */
    reopen(platformRelease) {
      dispose();
      assert.equal(getEventListeners(window, 'focus').length, 0);
      assert.equal(getEventListeners(window, 'blur').length, 0);
      assert.equal(getEventListeners(document, 'visibilitychange').length, 0);
      container = element('main');
      dispose = mount({ ...options, container, data: platformRelease });
    } };
}

test('阶段 8 平台与模式切换更新导出门禁，并把选中的范围交接给聊天', async () => {
  const { find, calls, messages } = await fixture();
  /** 根据按钮可见名称寻找当前操作。 */
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  assert.equal(button('导出候选').disabled, false);
  button('App Store').click();
  assert.equal(button('导出候选').disabled, true);
  assert.ok(find((node) => node.textContent?.includes('签名证书')));
  assert.ok(find((node) => node.textContent?.includes('默认关闭引擎启动页')));
  button('Debug').click();
  assert.ok(!find((node) => node.textContent?.includes('默认关闭引擎启动页')));
  assert.equal(button('导出候选').disabled, false);
  button('导出候选').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ name: 'request_platform_release_action', args: {
    projectPath: '/current/project', platformId: 'app-store', revision: 7,
    workItemPath: 'work/release.json', action: 'export', mode: 'debug',
  } }]);
  assert.deepEqual(messages, ['回填已登记请求']);
});

test('微信运营多选与推荐保留为本地草稿，显式保存后才能回填对应能力的核对记录', async () => {
  let snapshot;
  const { find, calls, data, reopen, refreshPending } = await fixture({
    /** 模拟工具返回权威方案与记录，重新读取时只推进版本。 */
    respond(_name, args) {
      const platform = snapshot.platforms[1];
      const operations = platform.wechatOperations;
      const next = { ...operations };
      if (args.section === 'wechat-operations') {
        next.plan = wechatOperationsPlan(JSON.parse(args.value));
        next.source = 'platform';
        next.checks = next.plan.steps.map(({ id, label }) => ({ id, label, status: 'missing' }));
      } else if (args.section === 'wechat-evidence') {
        next.checks = operations.checks.map(check => check.id === args.itemId ? { ...check, status: 'ready', value: args.value } : check);
      }
      snapshot = { ...snapshot, platforms: [snapshot.platforms[0], { ...platform, revision: platform.revision + 1, wechatOperations: next }] };
      return { stageId: 'release', platformRelease: snapshot };
    },
  });
  const wechatOperations = { projectId: 'game', genres: WECHAT_GENRES, catalog: WECHAT_OPERATIONS,
    recommendations: Object.fromEntries(WECHAT_GENRES.map(({ id }) => [id, recommendWechatOperations(id)])),
    source: 'none', plan: null, checks: [] };
  const steam = { ...data.platforms[0], wechatOperations };
  const wechat = { ...steam, id: 'wechat-minigame', label: '微信小游戏', requests: [{ id: 'sdk', action: 'check-sdk', status: 'pending' }] };
  snapshot = { ...data, platforms: [steam, wechat] };
  reopen(snapshot);
  /** 界面重绘后必须从当前节点重新定位控件。 */
  const button = label => find(node => node.tag === 'button' && node.textContent === label);
  /** 仅匹配运营多选项，避开其他表单输入。 */
  const box = id => find(node => node.type === 'checkbox' && node.value === id);
  assert.equal(button('保存运营方案'), undefined);
  button('微信小游戏').click();
  const panel = find(node => node.tag === 'details' && node.children[0]?.textContent === '微信小游戏运营');
  assert.equal(panel.open, false);
  panel.open = true;
  panel.dispatch('toggle');
  assert.equal(button('保存运营方案').disabled, true);
  const genre = find(node => node.tag === 'select');
  genre.value = 'puzzle';
  genre.dispatch('change');
  assert.equal(box('share').checked, false);
  assert.ok(find(node => node.tag === 'small' && !node.hidden));
  button('采用推荐').click();
  assert.equal(box('share').checked, true);
  assert.equal(box('analytics').checked, false);
  box('analytics').checked = true;
  box('analytics').dispatch('change');
  assert.equal(calls.length, 0);
  await refreshPending();
  assert.equal(box('analytics').checked, true);
  assert.equal(find(node => node.tag === 'details' && node.children[0]?.textContent === '微信小游戏运营').open, true);
  button('保存运营方案').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.at(-1), { name: 'save_platform_release', args: { projectPath: '/current/project',
    workItemPath: data.workItemPath, revision: 8, platformId: wechat.id, section: 'wechat-operations', itemId: 'plan',
    value: JSON.stringify({ genre: 'puzzle', selected: ['share', 'favorite', 'analytics', 'materials'] }) } });
  assert.ok(find(node => node.textContent?.includes('share_click')));
  assert.ok(find(node => node.textContent?.includes('公告草稿')));
  const editor = find(node => node.tag === 'details' && node.children[0]?.textContent?.endsWith('（share）'));
  const input = find(node => node.tag === 'input', [editor]);
  input.value = ' evidence/share.json ';
  input.dispatch('input');
  find(node => node.tag === 'form', [editor]).dispatch('submit');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.at(-1).args, { projectPath: '/current/project', workItemPath: data.workItemPath, revision: 9,
    platformId: wechat.id, section: 'wechat-evidence', itemId: 'share', value: 'evidence/share.json' });
  assert.ok(find(node => node.textContent === '已登记本地核对记录'));
  button('暂不接入').click();
  assert.equal(calls.length, 3);
  button('保存运营方案').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(calls.at(-1).args.value), { genre: 'puzzle', selected: [] });
  assert.equal(button('保存证据'), undefined);
  const inherited = { ...wechatOperations, source: 'gdd', plan: wechatOperationsPlan({ genre: 'puzzle', selected: ['share'] }),
    checks: [{ id: 'share', label: '好友分享', status: 'stale' }] };
  reopen({ ...snapshot, platforms: [{ ...wechat, wechatOperations: inherited }] });
  assert.ok(find(node => node.textContent?.startsWith('阶段 2 已确认')));
  assert.ok(find(node => node.textContent?.includes('版本范围、成长与验收')));
  assert.ok(find(node => node.textContent === '待重新核对'));
  assert.equal(box('share').checked, true);
  assert.equal(button('采用推荐').disabled, true);
  assert.equal(box('share').disabled, true);
  assert.equal(find(node => node.tag === 'select').disabled, true);
  assert.equal(button('保存运营方案').disabled, true);
  assert.equal(button('保存证据').disabled, false);
  reopen({ ...snapshot, platforms: [{ ...wechat, supported: false, wechatOperations: { ...inherited, source: 'platform' } }] });
  assert.equal(box('share').disabled, true);
  assert.equal(button('保存证据').disabled, true);
});

/** 用成功次数构造项目缺项，同时保留各平台、各模式自己的构建条件。 */
function withPackaging(data, cleanup, compression) {
  const missing = [];
  if (!cleanup) missing.push('项目清理缺少成功记录');
  if (!compression) missing.push('资源压缩缺少成功记录');
  return { ...data, packaging: { ready: !missing.length, cleanup, compression },
    platforms: data.platforms.map((platform) => ({ ...platform,
      readiness: Object.fromEntries(Object.entries(platform.readiness).map(([mode, state]) => [mode, {
        ready: state.ready && !missing.length, missing: [...state.missing, ...missing],
      }])) })) };
}

test('一键执行清理和压缩，跨平台阻止重复请求，部分成功后只重试缺项', async () => {
  let snapshot;
  const { find, calls, data, messages, reopen, refreshPending } = await fixture({
    /** 返回登记后的快照，模拟后台回填时只更新发起平台的版本。 */
    respond(name) {
      if (name === 'read_app_workshop_stage') return { stageId: 'release', platformRelease: snapshot };
      const request = snapshot.platforms[0].requests.at(-1);
      return { platformRelease: snapshot, requestId: request.id, message: request.message };
    },
  });
  /** 每次切换标签或收到回填后重新定位按钮。 */
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  const action = '一键执行清理和压缩';
  const incomplete = withPackaging(data, 0, 0);
  /** 保留之前的失败记录，以核对新请求和成功回填会取代旧提示。 */
  function update(revision, requests, state = incomplete) {
    const [steam, appStore] = state.platforms;
    snapshot = { ...state, platforms: [{ ...steam, revision, requests }, appStore] };
  }
  reopen({ ...incomplete, platforms: [{ ...incomplete.platforms[0], supported: false }] });
  assert.equal(button(action).disabled, true);
  button(action).click();
  assert.equal(calls.length, 0);
  reopen(incomplete);
  const build = find((node) => node.tag === 'section' && node.children[0]?.textContent === '构建与导出');
  assert.ok(build.contains(button(action)));
  assert.ok(find((node) => node.textContent === '项目清理缺少成功记录，资源压缩缺少成功记录，暂不能导出候选。', [build]));
  assert.ok(find((node) => node.textContent === '只执行缺少成功记录的任务，保留原件。', [build]));
  assert.equal(find((node) => node.textContent?.startsWith('待准备：')), undefined);
  assert.equal(button('导出候选').disabled, true);
  assert.equal(button('导出物料').disabled, false);
  const pending = { id: 'first', action: 'run-packaging', packagingTasks: ['cleanup', 'compression'],
    status: 'pending', message: '执行项目清理和资源压缩' };
  update(8, [pending]);
  const first = button(action);
  first.click();
  first.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ name: 'request_platform_release_action', args: {
    projectPath: '/current/project', workItemPath: 'work/release.json', platformId: 'steam', revision: 7,
    action: 'run-packaging', packagingTasks: ['cleanup', 'compression'],
  } }]);
  assert.deepEqual(messages, [pending.message]);
  assert.ok(find((node) => node.textContent === '执行清理和压缩 · 处理中'));
  assert.equal(button(action).disabled, true);
  reopen(snapshot);
  button('重发执行清理和压缩请求').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages, [pending.message, pending.message]);
  button('App Store').click();
  assert.ok(find((node) => node.textContent === '待准备：签名证书'));
  button('Debug').click();
  assert.ok(find((node) => node.textContent === 'Steam 正在执行清理和压缩。'));
  assert.equal(button(action).disabled, true);
  button(action).click();
  assert.equal(calls.length, 1);
  const failed = { ...pending, status: 'failed', detail: '资源压缩失败' };
  const partial = withPackaging(data, 2, 0);
  update(9, [failed], partial);
  await refreshPending();
  button('Steam').click();
  assert.ok(find((node) => node.textContent === failed.detail));
  assert.equal(button(action), undefined);
  assert.ok(find((node) => node.textContent === '资源压缩缺少成功记录，暂不能导出候选。'));
  assert.equal(button('一键执行压缩').disabled, false);
  assert.equal(button('导出候选').disabled, true);
  const retry = { ...pending, id: 'second', packagingTasks: ['compression'], message: '执行资源压缩' };
  update(10, [failed, retry], partial);
  button('一键执行压缩').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.at(-1).args, { projectPath: '/current/project', workItemPath: 'work/release.json',
    platformId: 'steam', revision: 9, action: 'run-packaging', packagingTasks: ['compression'] });
  assert.equal(messages.at(-1), retry.message);
  assert.ok(find((node) => node.textContent === 'Steam 正在执行压缩。'));
  assert.ok(find((node) => node.textContent === '执行清理和压缩 · 失败 · 资源压缩失败'));
  assert.equal(find((node) => node.textContent === failed.detail), undefined);
  button('App Store').click();
  update(11, [failed, { ...retry, status: 'completed' }], withPackaging(data, 2, 1));
  await refreshPending();
  assert.ok(find((node) => node.textContent === '项目清理成功 2 次 · 资源压缩成功 1 次'));
  assert.equal(find((node) => node.textContent?.startsWith('一键执行')), undefined);
  assert.equal(find((node) => node.textContent?.includes('暂不能导出候选')), undefined);
  assert.equal(button('导出候选').disabled, false);
  button('Release').click();
  assert.equal(button('导出候选').disabled, true);
  assert.ok(find((node) => node.textContent?.includes('签名证书')));
  button('Steam').click();
  assert.equal(button('导出候选').disabled, false);
  assert.equal(find((node) => node.textContent?.startsWith('一键执行')), undefined);
  assert.ok(find((node) => node.textContent === '执行压缩 · 已完成'));
});

test('已有压缩记录时只提示并提交项目清理，重开后可恢复单项请求', async () => {
  const { data, reopen, calls, find } = await fixture();
  const partial = withPackaging(data, 0, 1);
  reopen(partial);
  assert.ok(find((node) => node.textContent === '项目清理缺少成功记录，暂不能导出候选。'));
  assert.equal(find((node) => node.textContent?.includes('资源压缩缺少成功记录')), undefined);
  find((node) => node.textContent === '一键执行清理').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls[0].args, { projectPath: '/current/project', workItemPath: 'work/release.json',
    platformId: 'steam', revision: 7, action: 'run-packaging', packagingTasks: ['cleanup'] });
  partial.platforms[0].requests = [{ id: 'cleanup', action: 'run-packaging', packagingTasks: ['cleanup'],
    status: 'pending', message: '执行项目清理' }];
  reopen(partial);
  assert.ok(find((node) => node.textContent === '重发执行清理请求'));
  assert.ok(find((node) => node.textContent === '复制执行清理请求'));
});

test('App Store 预检按钮独立于构建条件，并显示报告及失败重试', async () => {
  const { find, calls, clipboard, data, reopen } = await fixture();
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  assert.equal(button('运行提审预检'), undefined);
  button('App Store').click();
  assert.equal(button('导出候选').disabled, true);
  assert.equal(button('运行提审预检').disabled, false);
  button('运行提审预检').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[0].args.action, 'check-app-store-preflight');
  const platform = data.platforms[1];
  platform.requests = [{ id: 'pending', action: 'check-app-store-preflight', status: 'pending', message: '继续预检' }];
  reopen(data);
  button('App Store').click();
  assert.equal(button('预检进行中…').disabled, true);
  platform.requests = [{ id: 'completed', action: 'check-app-store-preflight', status: 'completed',
    evidence: '.workflow-control/platform-release/preflight/report.json', detail: '严重 1 项，高 0 项，提示 0 项' }];
  reopen(data);
  button('App Store').click();
  assert.ok(find((node) => node.textContent === '严重 1 项，高 0 项，提示 0 项'));
  button('复制预检报告位置').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(clipboard, ['.workflow-control/platform-release/preflight/report.json']);
  platform.requests = [{ id: 'failed', action: 'check-app-store-preflight', status: 'failed', detail: 'Python 不可用' }];
  reopen(data);
  button('App Store').click();
  assert.ok(find((node) => node.textContent === 'Python 不可用'));
  assert.equal(button('运行提审预检').disabled, false);
  platform.supported = false;
  reopen(data);
  button('App Store').click();
  assert.equal(button('运行提审预检').disabled, true);
});

test('阶段 8 展示实际目录中的全部平台，无工作项也能浏览各平台资料', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'workshop-platform-view-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const state = await callAppWorkshopTool('read_app_workshop_stage', { projectPath: repo, stageId: 'release' });
  const view = await fixture();
  view.reopen(state.platformRelease);
  const tabs = view.find((node) => node['aria-label'] === '接入平台').children;
  assert.deepEqual(Array.from(tabs, (tab) => tab.textContent), PLATFORM_RELEASE_CATALOG.map(({ label }) => label));
  for (const { id } of PLATFORM_RELEASE_CATALOG) {
    view.find((node) => node.id === `platform-release-tab-${id}`).click();
    assert.equal(view.find((node) => node.id === 'platform-release-tab')['aria-labelledby'], `platform-release-tab-${id}`);
    assert.equal(view.find((node) => node.textContent === '导出候选').disabled, true);
    assert.equal(view.find((node) => node.textContent === '一键执行清理和压缩').disabled, true);
  }
});

test('商店封面按钮只请求对应图片，截图没有生成入口', async () => {
  const { find, calls } = await fixture({ withCover: true });
  const button = find((node) => node.tag === 'button' && node.textContent === '生成商店封面');
  assert.ok(button);
  assert.equal(find((node) => node.tag === 'button' && node.textContent === '生成截图'), undefined);
  button.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[0].args.action, 'generate-image');
  assert.equal(calls[0].args.itemId, 'cover');
});

test('平台待办在编辑期间和断线后暂停读取，解除断线不会重放操作', async () => {
  const { data, calls, reopen, find, document, window, refreshPending } = await fixture({
    withIcon: true, respond() { throw new Error('Transport closed'); },
  });
  await refreshPending();
  assert.equal(calls.length, 0);
  data.platforms[0].requests = [{ id: 'one', action: 'generate-icon', status: 'pending' }];
  reopen(data);
  document.activeElement = find((node) => node.tag === 'input');
  document.activeElement.value = '正在输入的路径';
  await refreshPending();
  assert.equal(calls.length, 0);
  document.activeElement = null;
  await refreshPending();
  await refreshPending();
  assert.equal(calls.length, 1);
  assert.equal(find((node) => node.tag === 'input').value, '正在输入的路径');
  window.workshopCardActions.setDisconnected(false);
  assert.equal(calls.length, 1);
  await refreshPending();
  assert.deepEqual(calls.map(({ name }) => name), ['read_app_workshop_stage', 'read_app_workshop_stage']);
});

test('图标卡片返回前台后回填首次结果，等待重新生成时保留当前预览', async () => {
  const first = 'data:image/png;base64,AAAA';
  const second = 'data:image/png;base64,BBBB';
  let requests = 0;
  let revision = 7;
  let saved;
  let pending;
  const { find, calls, messages, refreshPending } = await fixture({ withIcon: true, respond(name, args, data) {
    const platforms = data.platforms.map((platform) => platform.id === 'steam' ? { ...platform, revision,
      requests: pending ? [pending] : [], values: { materials: { 'app-icon': saved } } } : platform);
    const platformRelease = { ...data, platforms };
    const target = platforms[0];
    if (name === 'read_app_workshop_stage') return { stageId: 'release', platformRelease };
    assert.equal(args.platformId, 'steam');
    assert.equal(args.action, 'generate-icon');
    assert.equal(args.revision, revision);
    pending = { id: `icon-${++requests}`, action: args.action, status: 'pending' };
    target.revision = ++revision;
    target.requests = [pending];
    return { platformRelease, requestId: pending.id, message: pending.id };
  } });
  /** 按当前可见名称定位待验证的卡片按钮。 */
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  /** 获取图标材料项中的实际预览元素。 */
  const image = () => find((node) => node.tag === 'img' && node.alt === 'App 图标预览');
  button('生成图标').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(button('图标生成中…').disabled);
  button('图标生成中…').click();
  assert.equal(calls.length, 1);
  pending = { ...pending, status: 'completed' };
  saved = { value: 'icon-1.png', status: 'ready', preview: first };
  revision++;
  await refreshPending();
  assert.deepEqual(calls[1], { name: 'read_app_workshop_stage', args: {
    projectPath: '/current/project', stageId: 'release', workItemPath: 'work/release.json',
  } });
  assert.equal(image().src, first);
  button('重新生成图标').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(button('图标重新生成中…').disabled);
  assert.equal(image().src, first);
  button('App Store').click();
  pending = { ...pending, status: 'completed' };
  saved = { value: 'icon-2.png', status: 'ready', preview: second };
  revision++;
  await refreshPending();
  assert.equal(image(), undefined);
  button('Steam').click();
  assert.equal(image().src, second);
  assert.equal(button('重新生成图标').disabled, false);
  assert.deepEqual(messages, ['icon-1', 'icon-2']);
});

test('聊天发送失败后重开卡片仅手动重发原平台待办，防止连点和重复登记', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'platform-retry-'));
  const previous = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = join(repo, 'handoffs');
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR;
    else process.env.WORKSHOP_CONTINUATION_STATE_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const { metadata } = await initializeWork({ repo, args: {
    id: 'retry', type: 'RELEASE', stack: 'unity', objective: '恢复平台待办',
  } });
  const scope = { projectPath: repo, workItemPath: metadata.workItemPath };
  /** 重开时只取工具重新读取的快照，避免复用首次发送的本地记录。 */
  const read = async () => (await callAppWorkshopTool('read_app_workshop_stage', { ...scope, stageId: 'release' })).platformRelease;
  const before = await read();
  const args = { ...scope, platformId: 'steam', action: 'generate-icon', revision: 0 };
  const registered = await callAppWorkshopTool('request_platform_release_action', args);
  const { structuredContent } = await attachWorkshopContinuation('request_platform_release_action', args, { structuredContent: registered });
  let reject = true;
  const { find, calls, messages, clipboard, reopen } = await fixture({
    respond: () => structuredContent,
    /** 模拟聊天拒收，避免发出实际消息。 */
    deliver() { if (reject) throw new Error('聊天未接收'); },
  });
  /** 仅在当前容器查找操作，避免误用重开前的按钮。 */
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  reopen(before);
  button('生成图标').click();
  await new Promise((resolve) => setImmediate(resolve));
  button('复制生成图标请求').click();
  await new Promise((resolve) => setImmediate(resolve));
  const snapshot = await read();
  const [pending] = snapshot.platforms.find(({ id }) => id === 'steam').requests;
  assert.match(pending.message, /调用 read_platform_release_request.*record_platform_release_action/u);
  assert.ok(pending.message.includes(pending.id));
  assert.notEqual(structuredContent.message, pending.message);
  assert.deepEqual(clipboard, [structuredContent.message]);
  reopen(snapshot);
  assert.deepEqual(messages, [structuredContent.message]);
  const retry = button('重发生成图标请求');
  assert.ok(retry);
  retry.click();
  retry.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages, [structuredContent.message, pending.message]);
  button('复制生成图标请求').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(clipboard, [structuredContent.message, pending.message]);
  reject = false;
  button('重发生成图标请求').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages, [structuredContent.message, pending.message, pending.message]);
  assert.equal(button('重发生成图标请求'), undefined);
  assert.equal(button('复制生成图标请求'), undefined);
  assert.ok(find((node) => node.textContent === '已通知当前聊天。'));
  assert.deepEqual(calls.map(({ name }) => name), ['request_platform_release_action']);
});

test('未绑定聊天时保留可复制的图标请求，失败回填后可重新生成', async () => {
  let completed = false;
  let stage;
  const { find, clipboard, refreshPending, reopen } = await fixture({ withIcon: true, connected: false, respond(name, args, data) {
    const request = { id: 'icon-1', action: 'generate-icon', status: completed ? 'failed' : 'pending',
      ...(completed ? { detail: '图片生成失败' } : { message: '继续图标生成' }) };
    const [steam, appStore] = data.platforms;
    const platformRelease = { ...data, platforms: [{ ...steam, revision: completed ? 9 : 8, requests: [request] }, appStore] };
    stage = platformRelease;
    return name === 'read_app_workshop_stage' ? { stageId: 'release', platformRelease }
      : { platformRelease, requestId: request.id, message: '继续图标生成' };
  } });
  /** 定位平台标签和材料操作按钮。 */
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  /** 从当前平台中读取复制入口。 */
  const copy = () => button('复制生成图标请求');
  button('生成图标').click();
  await new Promise((resolve) => setImmediate(resolve));
  copy().click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(clipboard, ['继续图标生成']);
  button('App Store').click();
  assert.equal(copy(), undefined);
  button('Steam').click();
  assert.ok(copy());
  reopen(stage);
  assert.ok(copy());
  completed = true;
  await refreshPending();
  assert.equal(copy(), undefined);
  assert.equal(button('重新生成图标').disabled, false);
  assert.ok(find((node) => node.textContent === '图片生成失败'));
});

test('缺少清理和压缩记录时仍可导出物料，失败时保留旧物料包并支持下载', async () => {
  let revision = 7;
  let requests = [];
  const { find, calls, downloads, refreshPending, data, reopen } = await fixture({ connected: false, respond(name, args) {
    if (name === 'read_platform_materials_archive') return { name: 'materials.zip', mimeType: 'application/zip', data: 'UEs=' };
    const [steam, appStore] = incomplete.platforms;
    const platformRelease = { ...incomplete, platforms: [steam, { ...appStore, revision, requests }] };
    if (name === 'read_app_workshop_stage') return { stageId: 'release', platformRelease };
    assert.equal(args.action, 'export-materials');
    assert.equal(args.mode, undefined);
    const request = { id: `materials-${revision}`, action: 'export-materials', status: 'pending', message: '准备平台物料' };
    requests = [...requests, request];
    platformRelease.platforms[1].revision = ++revision;
    platformRelease.platforms[1].requests = requests;
    return { platformRelease, requestId: request.id, message: request.message };
  } });
  const incomplete = withPackaging(data, 0, 0);
  reopen(incomplete);
  /** 在当前标签页定位操作按钮。 */
  const button = (label) => find((node) => node.tag === 'button' && node.textContent === label);
  button('App Store').click();
  button('Debug').click();
  assert.equal(button('一键执行清理和压缩').disabled, false);
  assert.equal(button('导出候选').disabled, true);
  assert.equal(button('导出物料').disabled, false);
  button('导出物料').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls[0].args, { projectPath: '/current/project', workItemPath: 'work/release.json',
    platformId: 'app-store', revision: 7, action: 'export-materials' });
  assert.equal(button('物料导出中…').disabled, true);
  assert.ok(button('复制导出物料请求'));
  requests = [{ ...requests[0], status: 'completed', output: 'release/materials.zip', downloadable: true }];
  revision++;
  await refreshPending();
  assert.ok(find((node) => node.textContent === '物料包已生成'));
  assert.equal(find((node) => node.textContent?.includes('release/materials.zip')), undefined);
  button('下载物料包').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(downloads, [{ href: 'blob:materials', name: 'materials.zip' }]);
  assert.deepEqual(calls.at(-1), { name: 'read_platform_materials_archive', args: {
    projectPath: '/current/project', workItemPath: 'work/release.json', platformId: 'app-store', requestId: 'materials-7',
  } });
  button('重新导出物料').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(find((node) => node.textContent === '物料包已生成'));
  requests = [requests[0], { ...requests[1], status: 'failed', detail: '物料导出失败' }];
  revision++;
  await refreshPending();
  assert.ok(find((node) => node.textContent === '物料导出失败'));
  assert.ok(button('下载物料包'));
  assert.equal(button('重新导出物料').disabled, false);
});

test('大物料包只通过复制操作提供位置，执行记录和 SDK 不显示路径', async () => {
  const { find, clipboard, data, reopen } = await fixture({ withIcon: true });
  const platform = data.platforms[0];
  platform.sdks = [{ id: 'sdk', label: 'SDK', required: false, defaultEnabled: false }];
  platform.values.sdks = { sdk: { configured: true, enabled: true, status: 'ready', evidence: 'private/sdk.json' } };
  platform.values.materials = { 'app-icon': { value: 'private/icon.png', status: 'ready' } };
  platform.requests = [{ id: 'big', action: 'export-materials', status: 'completed',
    output: 'private/materials.zip', downloadable: false, detail: '输出 private/materials.zip' },
  { id: 'build', action: 'export', mode: 'release', status: 'completed', output: 'private/game.apk' }];
  reopen(data);
  const fileEditor = find((node) => node.tag === 'details' && node.children[0]?.textContent === '更换App 图标');
  assert.notEqual(fileEditor.open, true);
  assert.equal(find((node) => node.tag === 'input', [fileEditor]).value, 'private/icon.png');
  assert.equal(find((node) => node.textContent?.includes('private/')), undefined);
  assert.equal(find((node) => node.textContent === '下载物料包'), undefined);
  find((node) => node.textContent === '复制物料包位置').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(clipboard, ['private/materials.zip']);
  find((node) => node.textContent === '复制候选位置').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(clipboard, ['private/materials.zip', 'private/game.apk']);
  assert.equal(find((node) => node.textContent?.includes('private/')), undefined);
  assert.ok(find((node) => node.textContent === '候选位置已复制。'));
});
