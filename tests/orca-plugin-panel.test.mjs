import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createWorkshopPanel } from '../packages/orca-plugin/worker.mjs';
import { callScopedWorkshopEditor, workshopEditorScope } from '../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';

/** 隔离 Orca 宿主和工坊运行时，验证面板传递的项目身份。 */
function fixture({ hostId = 'local', workspacePath = 'D:/project', contextIds = ['workspace-1'], withContext = true } = {}) {
  const calls = [];
  const requests = [];
  const reviewRequests = [];
  const renewals = [];
  let contextCalls = 0;
  const orca = {
    host: {
      /** 工作区切换时按指定顺序返回 Orca 的上下文。 */
      async call(method) {
        calls.push(method);
        if (method === 'workspace.readContext') {
          const id = contextIds[Math.min(contextCalls++, contextIds.length - 1)];
          return withContext ? { workspaceId: id, branch: 'main', displayName: '项目', terminals: [] } : null;
        }
        if (method === 'workspace.list') {
          return { workspaces: [
            { id: 'workspace-1', path: workspacePath, hostId },
            { id: 'workspace-2', path: 'D:/other', hostId: 'local' },
          ], truncated: false };
        }
        throw new Error('意外的宿主方法');
      },
    },
  };
  const snapshot = {
    project: { name: '项目甲', path: 'D:/project' },
    current: { title: '实现注册', stateLabel: '审阅中', visualStage: 'V1' },
    workItems: [{ id: 'registration', path: '.workflow-control/work-items/registration.json' }],
    stages: [{ id: 'scene-production', label: '模块生产', status: 'current' }],
    visualStages: [{ id: 'V1' }, { id: 'V2' }],
    selection: 'selected',
    warnings: [],
  };
  const stage = {
    stageId: 'scene-production', workItemPath: '.workflow-control/work-items/registration.json', visualStage: 'V2',
    // 近 4 MiB 的原图编码后超过单次宿主消息上限，需完整往返。
    outputs: [{ kind: 'image', imageData: `data:image/png;base64,${'a'.repeat(5 * 1024 * 1024)}` }],
    reviews: [{ id: 'review-1', title: '草图' }],
  };
  const review = { id: 'a'.repeat(64), title: '草图审阅', workspaceIds: ['workspace-1'], uri: 'ui://app-workshop/v3/v2-sketch-review.html' };
  const foreign = { ...review, id: 'b'.repeat(64), workspaceIds: ['workspace-2'] };
  const reviewSnapshot = { title: review.title, projectPath: 'D:/project', workItemPath: '.workflow-control/work-items/registration.json',
    reviewVersion: 3, decision: 'PENDING', researchContext: { planRef: { path: 'plan.json', sha256: 'a'.repeat(64) } } };
  const runtime = {
    PROJECT_WORKSHOP_UI: { resourceUri: 'ui://app-workshop/v3/project-workshop.html' },
    /** 记录输入，确认只读取当前工作区。 */
    async callAppWorkshopTool(name, args) {
      requests.push({ name, args });
      if (name === 'preview_app_workshop_reset') return { token: 'reset-token' };
      if (name === 'apply_app_workshop_reset') return { reset: true };
      if (name === 'read_app_workshop_stage' && args.moduleOverview) return { stageId: args.stageId, moduleOverview: [{ workItemPath: reviewSnapshot.workItemPath }] };
      return name === 'read_app_workshop_stage' ? stage : snapshot;
    },
    async pendingReviewSnapshot(_session, args) {
      if (args.reviewId !== 'review-1' || args.workItemPath !== reviewSnapshot.workItemPath) throw new Error('该审阅已变化');
      return { uri: review.uri, snapshot: { ...reviewSnapshot } };
    },
    readAppWorkshopResource: async () => ({ contents: [{ text: '<p>草图审阅</p>' }] }),
    callScopedWorkshopEditor,
    workshopEditorScope,
    /** 隔离负责保存和交接的 MCP 会话，验证 worker 的真实授权行为。 */
    createOrcaPanelInbox() {
      return {
        async list() { return [review, foreign]; },
        async get(path, id) { return path === 'D:/project' && [review, foreign].find((item) => item.id === id); },
        async renew(...args) { renewals.push(args); },
        async request(record, method, params) {
          reviewRequests.push({ record, method, params });
          return method === 'snapshot' ? { snapshot: { ...reviewSnapshot } } : {};
        },
      };
    },
  };
  return { orca, calls, requests, snapshot, stage, runtime, review, foreign, reviewRequests, reviewSnapshot, renewals };
}

test('面板读取当前本机项目，重置确认只能使用本工作区取得的令牌', async () => {
  const setup = fixture();
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const data = await panel.readWorkshop();
  assert.match(data.workspaceHandle, /^[a-f0-9-]{36}$/);
  assert.equal(Object.hasOwn(data, 'workspaceId'), false);
  assert.equal(data.data.project.name, '项目甲');
  assert.equal(data.data.workItems.length, 1);
  assert.equal(data.data.current.stateLabel, '审阅中');
  assert.deepEqual(data.data.stages, [{ id: 'scene-production', label: '模块生产', status: 'current' }]);
  assert.deepEqual(data.data.visualStages, [{ id: 'V1' }, { id: 'V2' }]);
  assert.deepEqual(data.data.project, { name: '项目甲' });
  assert.equal(Object.hasOwn(data, 'path'), false);
  const next = await panel.readWorkshop({ workspaceHandle: data.workspaceHandle, workItemPath: 'module.json' });
  assert.equal(next.workspaceHandle, data.workspaceHandle);
  const input = { workspaceHandle: data.workspaceHandle, args: { token: 'reset-token', projectPath: 'D:/foreign' } };
  await assert.rejects(panel.editWorkshop({ ...input, name: 'apply_app_workshop_reset' }), /超出/);
  await panel.editWorkshop({ ...input, name: 'preview_app_workshop_reset' });
  assert.deepEqual((await panel.editWorkshop({ ...input, name: 'apply_app_workshop_reset' })).data, { reset: true });
  assert.deepEqual(setup.requests.map(({ name }) => name), ['read_app_workshop', 'read_app_workshop', 'preview_app_workshop_reset', 'apply_app_workshop_reset']);
  assert.ok(setup.requests.every(({ args }) => args.projectPath === 'D:/project'));
  assert.equal(setup.requests[1].args.workItemPath, 'module.json');
  await panel.close();
});

test('侧栏只展示当前工作区的审阅，由对应会话处理确认与回传', async () => {
  const setup = fixture();
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop();
  const input = { workspaceHandle, reviewId: setup.review.id };
  const listed = await panel.readReviews(input);
  assert.deepEqual(listed.data, [{ id: setup.review.id, title: setup.review.title }]);
  await panel.readReviews({ workspaceHandle, activeReviewId: setup.review.id });
  await panel.readReviews({ workspaceHandle, activeReviewId: setup.foreign.id });
  assert.deepEqual(setup.renewals, [['D:/project', setup.review.id, 'workspace-1']]);
  assert.deepEqual((await panel.readReview(input)).data, { html: '<p>草图审阅</p>' });
  assert.deepEqual((await panel.callReview({ ...input, method: 'snapshot', params: {} })).data, { snapshot: setup.reviewSnapshot });
  const confirm = { name: 'submit_production_sketch_review', arguments: { token: 'fixture' } };
  await panel.callReview({ ...input, method: 'tools/call', params: confirm });
  await panel.callReview({ ...input, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: '继续' }] } });
  const foreign = { workspaceHandle, reviewId: setup.foreign.id };
  await assert.rejects(panel.readReview(foreign), /原聊天/);
  await assert.rejects(panel.callReview({ ...foreign, method: 'tools/call', params: confirm }), /原聊天/);
  assert.deepEqual(setup.renewals, Array(5).fill(['D:/project', setup.review.id, 'workspace-1']));
  assert.deepEqual(setup.reviewRequests.map(({ record, method }) => [record.id, method]),
    ['snapshot', 'tools/call', 'ui/message'].map((method) => [setup.review.id, method]));
});

test('阶段五概览透传并只定位当前项目与审阅轮次的原对话', async () => {
  const setup = fixture();
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop();
  const workItemPath = setup.reviewSnapshot.workItemPath;
  const view = await panel.readWorkshopStage({ workspaceHandle, stageId: 'scene-production', moduleOverview: true });
  assert.deepEqual(view.data.moduleOverview, [{ workItemPath }]);
  assert.equal(setup.requests.at(-1).args.moduleOverview, true);
  const input = { workspaceHandle, workItemPath, reviewId: 'review-1' };
  assert.equal((await panel.resolvePendingReview(input)).data.reviewId, setup.review.id);
  setup.reviewSnapshot.reviewVersion += 1;
  setup.runtime.pendingReviewSnapshot = async () => ({ uri: setup.review.uri, snapshot: { ...setup.reviewSnapshot, reviewVersion: 3 } });
  await assert.rejects(panel.resolvePendingReview(input), /原聊天重新发起/);
  await assert.rejects(panel.resolvePendingReview({ ...input, workspaceHandle: 'other' }), /刷新当前项目/);
});

test('大图预览分片可完整重组并按当前工作区隔离', async () => {
  const setup = fixture();
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop();
  const args = { workspaceHandle, stageId: 'scene-production', workItemPath: '.workflow-control/work-items/registration.json', visualStage: 'V2', designHistoryPage: 2 };
  const result = await panel.readWorkshopStage(args);
  assert.equal(result.workspaceHandle, workspaceHandle);
  assert.ok(result.count > 1);
  assert.ok(result.count <= 32);
  assert.match(result.transferId, /^[a-f0-9-]{36}$/u);
  assert.deepEqual(setup.requests.at(-1), { name: 'read_app_workshop_stage', args: {
    projectPath: 'D:/project', stageId: args.stageId, workItemPath: args.workItemPath, visualStage: args.visualStage, designHistoryPage: 2,
  } });
  let json = result.chunk;
  for (let index = 1; index < result.count; index += 1) {
    const response = await panel.readPreviewChunk({ workspaceHandle, transferId: result.transferId, index });
    assert.ok(Buffer.byteLength(JSON.stringify(response), 'utf8') < 1024 * 1024);
    json += response.chunk;
  }
  assert.deepEqual(JSON.parse(json), setup.stage);
  await assert.rejects(panel.readPreviewChunk({ workspaceHandle: 'other', transferId: result.transferId, index: 1 }), /刷新当前项目/);
  await assert.rejects(panel.readPreviewChunk({ workspaceHandle, transferId: result.transferId, index: result.count }), /分片序号无效/);
  await assert.rejects(panel.readWorkshopStage({ ...args, workspaceHandle: 'other' }), /刷新当前项目/);
  await panel.close();
});

test('读取分片前工作区发生切换时拒绝旧预览', async () => {
  const setup = fixture({ contextIds: ['workspace-1', 'workspace-1', 'workspace-1', 'workspace-1', 'workspace-1', 'workspace-1', 'workspace-2'] });
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop();
  const { transferId } = await panel.readWorkshopStage({ workspaceHandle, stageId: 'scene-production' });
  await assert.rejects(panel.readPreviewChunk({ workspaceHandle, transferId, index: 1 }), /已切换/);
  await panel.close();
});

test('无项目、远程项目和切换中的项目不能打开本机工坊', async () => {
  for (const [options, message] of [
    [{ withContext: false }, /打开项目/],
    [{ hostId: 'ssh:example' }, /项目所在的本机/],
    [{ workspacePath: '\\\\wsl.localhost\\Ubuntu\\project' }, /项目所在的本机/],
    [{ workspacePath: '\\\\wsl$\\Ubuntu\\project' }, /项目所在的本机/],
    [{ workspacePath: '//wsl.localhost/Ubuntu/project' }, /项目所在的本机/],
    [{ contextIds: ['workspace-1', 'workspace-2'] }, /已切换/],
  ]) {
    const setup = fixture(options);
    const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
    await assert.rejects(panel.readWorkshop(), message);
  }
  const setup = fixture();
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  await panel.readWorkshop();
  await assert.rejects(panel.readReviews({ workspaceHandle: 'workspace-1' }), /刷新当前项目/);
});

test('切换后旧句柄失效，新的面板响应不会泄露工作区 ID', async () => {
  const setup = fixture({ contextIds: ['workspace-1', 'workspace-1', 'workspace-1', 'workspace-2'] });
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const first = await panel.readWorkshop();
  await assert.rejects(panel.readReviews({ workspaceHandle: first.workspaceHandle }), /已切换/);
  const second = await panel.readWorkshop();
  assert.notEqual(first.workspaceHandle, second.workspaceHandle);
  assert.equal(JSON.stringify(second).includes('workspace-2'), false);
  await assert.rejects(panel.readReviews({ workspaceHandle: first.workspaceHandle }), /刷新当前项目/);
});

test('Orca 总览新票据只刷新现有面板一次，不变成审阅入口', async () => {
  const setup = fixture();
  const uri = setup.runtime.PROJECT_WORKSHOP_UI.resourceUri;
  const tickets = [{ ...setup.review, uri }];
  setup.runtime.createOrcaPanelInbox = () => ({ list: async () => tickets });
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop();
  const input = { workspaceHandle };
  assert.deepEqual((await panel.readReviews(input)).data, []);
  const id = 'c'.repeat(64);
  tickets.unshift({ ...setup.review, uri, id });
  assert.deepEqual((await panel.readReviews(input)).data, [{ id, refreshOnly: true }]);
  await panel.readWorkshop(input);
  assert.deepEqual((await panel.readReviews(input)).data, []);
  await panel.close();
});

test('首次加载和恢复可见时补查阶段变化，摘要和项目路径只在 worker 内使用', async () => {
  const setup = fixture();
  let stamp = setup.snapshot.stageStamp = 'D:/project/first';
  setup.runtime.createOrcaPanelInbox = () => ({ list: async () => [] });
  const stamps = [];
  setup.runtime.readWorkshopStageStamp = (dashboard) => { stamps.push(dashboard); return stamp; };
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle, data } = await panel.readWorkshop();
  assert.equal(data.stageStamp, undefined);
  const input = { workspaceHandle, projectPath: 'D:/foreign' };
  assert.equal((await panel.readReviews(input)).stageChange, undefined);
  stamp = 'D:/project/second';
  const changed = await panel.readReviews(input);
  assert.deepEqual(changed.data, []);
  assert.match(changed.stageChange, /^[a-f0-9-]{36}$/u);
  assert.equal(JSON.stringify(changed).includes('D:/'), false);
  assert.equal((await panel.readReviews(input)).stageChange, changed.stageChange);
  stamp = 'D:/project/third';
  assert.notEqual((await panel.readReviews(input)).stageChange, changed.stageChange);
  assert.equal(setup.requests.length, 1);
  assert.ok(stamps.every((dashboard) => dashboard === setup.snapshot));
  await assert.rejects(panel.readReviews({ workspaceHandle: 'foreign' }), /刷新当前项目/);
  assert.equal(stamps.length, 4);
  setup.snapshot.stageStamp = stamp;
  await panel.readWorkshop({ workspaceHandle });
  assert.equal((await panel.readReviews(input)).stageChange, undefined);
  await panel.close();
});

test('worker 去重推送阶段和收件变化，切换项目或关闭面板后不再投递', async () => {
  const contextIds = ['workspace-1'];
  const setup = fixture({ contextIds });
  const events = [], stages = [], inboxes = [], stopped = [], tickets = [];
  let stamp = setup.snapshot.stageStamp = 'first';
  setup.orca.panels = { post(...args) { events.push(args); } };
  setup.runtime.readWorkshopStageStamp = () => stamp;
  setup.runtime.watchWorkshopStages = (dashboard, notify) => {
    assert.equal(dashboard, setup.snapshot);
    stages.push(notify);
    return () => stopped.push('stage');
  };
  setup.runtime.createOrcaPanelInbox = () => ({ list: async () => tickets, async watch(notify) {
    inboxes.push(notify);
    return () => stopped.push('inbox');
  } });
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const first = { panel: { id: 'sidebar' } }, second = { panel: { id: 'another' } };
  const { workspaceHandle } = await panel.readWorkshop({}, first);
  await panel.readWorkshop({ workspaceHandle }, first);
  assert.equal(stages.length, 1);
  assert.equal(inboxes.length, 1);
  stages[0]();
  await Promise.resolve();
  assert.deepEqual(events, []);
  stamp = 'second';
  stages[0]();
  await Promise.resolve();
  stages[0]();
  await Promise.resolve();
  assert.deepEqual(events, [['workshop.changed', { workspaceHandle }, { panel: 'sidebar' }]]);
  // 另一面板先刷新也不能吞掉原面板尚未处理的阶段和总览票据。
  tickets.push({ ...setup.review, uri: setup.runtime.PROJECT_WORKSHOP_UI.resourceUri });
  setup.snapshot.stageStamp = stamp;
  await panel.readWorkshop({}, second);
  const oldView = await panel.readReviews({ workspaceHandle }, first);
  assert.ok(oldView.stageChange);
  assert.deepEqual(oldView.data, [{ id: setup.review.id, refreshOnly: true }]);
  const newView = await panel.readReviews({ workspaceHandle }, second);
  assert.equal(newView.stageChange, undefined);
  assert.deepEqual(newView.data, []);
  panel.closeWorkshop({ workspaceHandle }, first);
  assert.deepEqual(stopped, []);
  inboxes[0]();
  inboxes[0]();
  await Promise.resolve();
  assert.deepEqual(events.slice(1), [['workshop.changed', { workspaceHandle }, { panel: 'another' }]]);
  contextIds[0] = 'workspace-2';
  const next = await panel.readWorkshop({}, second);
  assert.notEqual(next.workspaceHandle, workspaceHandle);
  assert.deepEqual(stopped, ['stage', 'inbox']);
  stamp = 'third';
  stages[0]();
  inboxes[0]();
  await Promise.resolve();
  assert.equal(events.length, 2);
  panel.closeWorkshop({ workspaceHandle }, second);
  assert.equal(stopped.length, 2);
  inboxes[1]();
  panel.closeWorkshop({ workspaceHandle: next.workspaceHandle }, second);
  await Promise.resolve();
  assert.equal(events.length, 2);
  assert.deepEqual(stopped, ['stage', 'inbox', 'stage', 'inbox']);
  await panel.readWorkshop({}, second);
  panel.close();
  assert.deepEqual(stopped.slice(4), ['stage', 'inbox']);
});

test('异步订阅就绪后检查遗漏的写入，关闭中的面板不遗留监听', async () => {
  const setup = fixture();
  let stamp = setup.snapshot.stageStamp = 'first';
  const posted = [], stopped = [];
  const controller = new AbortController();
  const context = { panel: { id: 'sidebar' }, signal: controller.signal };
  setup.orca.panels = { post(...args) { posted.push(args); } };
  setup.runtime.readWorkshopStageStamp = () => stamp;
  setup.runtime.watchWorkshopStages = () => () => stopped.push('stage');
  setup.runtime.createOrcaPanelInbox = () => ({ list: async () => [], async watch() {
    if (stamp === 'first') stamp = 'second';
    else controller.abort();
    return () => stopped.push('inbox');
  } });
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop({}, context);
  assert.equal(posted.length, 1);
  assert.ok((await panel.readReviews({ workspaceHandle }, context)).stageChange);
  panel.closeWorkshop({ workspaceHandle }, context);
  setup.snapshot.stageStamp = stamp;
  await assert.rejects(panel.readWorkshop({}, context), { name: 'AbortError' });
  assert.deepEqual(stopped, ['stage', 'inbox', 'stage', 'inbox']);
  panel.close();
});

test('侧栏阶段变化只刷新原总览一次，优先送审并保留已打开的子卡', async () => {
  const script = await readFile(new URL('../packages/orca-plugin/panel.mjs', import.meta.url), 'utf8');
  const nodes = new Map();
  const refreshes = [];
  let notify, callTool, stageChange, reviewRpc;
  let reads = 0;
  const cleanup = [];
  let cards = [];
  /** 驱动正式侧栏脚本按钮和通知，测试不打开 Orca。 */
  function getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {
      addEventListener(type, handler) { this[type] = handler; },
      replaceChildren() {}, content: { cloneNode() { return {}; } },
    });
    return nodes.get(id);
  }
  /** 阶段通知与票据分片独立传递，确保列表分片时仍能刷新。 */
  async function request(name, input) {
    if (name === 'read-workshop') return { workspaceHandle: 'handle', data: { project: { name: '项目' } } };
    if (name === 'list-reviews') {
      reads += 1;
      return { workspaceHandle: 'handle', stageChange, transferId: 'list', count: 2, chunk: '[' };
    }
    if (name === 'read-preview-chunk') return { chunk: JSON.stringify(cards).slice(1) };
    if (name === 'resolve-pending-review') return { data: { reviewId: 'review' } };
    if (name === 'read-review') return { data: { html: '子卡' } };
    if (name === 'review-rpc' && input.method === 'ui/message') return { data: { isError: input.params.failed } };
    if (name === 'close-workshop') { cleanup.push(input.workspaceHandle); return {}; }
    throw new Error('意外消息：' + name);
  }
  const target = { addEventListener(type, callback) { this[type] = callback; },
    removeEventListener(type, callback) { assert.equal(this[type], callback); cleanup.push(type); } };
  const document = { getElementById, ...target };
  const window = { ...target, orca: { on(event) { return { dispose() { cleanup.push(event); } }; }, plugin: { request, on(event, callback) {
    assert.equal(event, 'workshop.changed');
    notify = callback;
    return { dispose() { cleanup.push(event); } };
  } } }, setInterval() { assert.fail('侧栏不能定时轮询'); },
    refreshWorkshopEditorPreview(...args) { refreshes.push(args); } };
  runInNewContext(script, {
    window, document,
    mountProjectWorkshop(view) { callTool = view.callTool; },
    mountOrcaReview(_root, _html, rpc) { reviewRpc = rpc; return { close() {} }; },
  });
  /** 模拟同一批宿主通知，等待分片和刷新回调完成。 */
  async function announce() {
    notify({ workspaceHandle: 'handle' });
    notify({ workspaceHandle: 'handle' });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(refreshes, []);
  assert.equal(reads, 1);
  stageChange = 'first';
  notify({ workspaceHandle: 'foreign' });
  await Promise.resolve();
  document.hidden = true;
  await announce();
  assert.equal(reads, 1);
  document.hidden = false;
  document.visibilitychange();
  window.focus();
  await new Promise((resolve) => setImmediate(resolve));
  await announce();
  assert.equal(reads, 3);
  assert.deepEqual(refreshes, [[undefined, true]]);
  cards = [{ id: 'review', title: '送审' }];
  stageChange = 'second';
  await announce();
  assert.deepEqual(refreshes.at(-1), ['review']);
  const child = window.mountWorkshopInlineReview();
  await callTool('open_workshop_pending_review', { reviewId: 'review' });
  assert.equal(child.active, true);
  stageChange = 'third';
  await announce();
  assert.equal(refreshes.length, 2);
  assert.equal(getElementById('review-layout').hidden, false);
  assert.match(getElementById('panel-message').textContent, /返回后刷新/);
  getElementById('overview').click();
  assert.deepEqual(refreshes, [[undefined, true], ['review'], []]);
  assert.equal(child.active, false);
  // 从阶段导航离开时只加载详情，无需等待下一次通知即可补齐总览。
  await callTool('open_workshop_pending_review', { reviewId: 'review' });
  stageChange = 'fourth';
  await announce();
  assert.equal(child.leave(), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(refreshes.slice(3), [[undefined, true]]);
  // 交接失败不能丢稿，成功后无需再点返回，后到的阶段变化也不能覆盖新票据。
  await callTool('open_workshop_pending_review', { reviewId: 'review' });
  cards.unshift({ id: 'updated', title: '新稿' });
  await announce();
  stageChange = 'fifth';
  await announce();
  await reviewRpc('ui/message', { failed: true });
  assert.equal(child.active, true);
  await reviewRpc('ui/message', { failed: false });
  assert.equal(child.active, false);
  assert.deepEqual(refreshes.slice(4), [['updated']]);
  window.beforeunload();
  assert.deepEqual(cleanup, ['workshop.changed', 'workspace.changed', 'visibilitychange', 'focus', 'handle']);
});

test('同阶段重置后原票据不能再进入 Orca 侧栏或被直接打开', async () => {
  const setup = fixture();
  const work = setup.snapshot.workItems[0];
  setup.snapshot.current.projectId = 'demo';
  Object.assign(work, { projectId: 'demo', stageId: setup.stage.stageId, reviewRound: 'before' });
  setup.review.entry = { projectId: work.projectId, workItemPath: work.path, stageId: work.stageId,
    reviewRound: 'before', decision: 'PENDING', openable: true };
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle, data } = await panel.readWorkshop();
  const input = { workspaceHandle, reviewId: setup.review.id };
  assert.equal(data.reviewEntries.length, 1);
  work.reviewRound = 'after';
  const updated = await panel.readWorkshop({ workspaceHandle });
  assert.deepEqual(updated.data.reviewEntries, []);
  assert.deepEqual((await panel.readReviews(input)).data, []);
  await assert.rejects(panel.readReview(input), /失效/);
  await panel.close();
});

test('Orca 重审拒绝跨项目、伪造票据和子卡直接调用，写入超时不会转发到另一个聊天', async () => {
  const setup = fixture();
  const work = setup.snapshot.workItems[0];
  setup.snapshot.current.projectId = 'demo';
  Object.assign(work, { projectId: 'demo', stageId: 'commercial-initiation', reviewRound: 'before' });
  const other = { ...work, path: 'other.json', projectId: 'other' };
  setup.snapshot.workItems.push(other);
  setup.review.entry = { projectId: 'other', workItemPath: work.path, reviewRound: work.reviewRound };
  const inbox = setup.runtime.createOrcaPanelInbox();
  const tickets = [setup.review, setup.foreign];
  inbox.list = async () => tickets;
  setup.runtime.createOrcaPanelInbox = () => inbox;
  const panel = createWorkshopPanel(setup.orca, async () => setup.runtime);
  const { workspaceHandle } = await panel.readWorkshop();
  const input = { workspaceHandle, workItemPath: work.path, reviewId: 'project:' + 'e'.repeat(64), recheckKey: 'a'.repeat(64) };
  await assert.rejects(panel.resolvePendingReview({ ...input, workItemPath: other.path }), /身份无效/);
  await assert.rejects(panel.resolvePendingReview({ ...input, recheckKey: '' }), /身份无效/);
  await assert.rejects(panel.resolvePendingReview({ ...input, reviewId: setup.review.id }), /身份无效/);
  await assert.rejects(panel.resolvePendingReview(input), /没有可用/);
  assert.deepEqual(setup.reviewRequests, []);
  setup.review.entry.projectId = 'demo';
  tickets.push({ ...setup.review, id: 'c'.repeat(64) });
  await assert.rejects(panel.callReview({ workspaceHandle, reviewId: setup.review.id, method: 'tools/call',
    params: { name: 'recheck_workshop_pending_review', arguments: input } }), /项目总览/);
  const writes = [];
  /** 原会话已收到请求但回执丢失，不能在其他会话重复写入。 */
  inbox.request = async (ticket, method, params) => {
    if (method === 'snapshot') return { snapshot: setup.reviewSnapshot };
    writes.push({ ticket, params });
    throw new Error('回执超时');
  };
  await assert.rejects(panel.resolvePendingReview({ ...input, sourceId: 'foreign', projectPath: 'D:/foreign' }), /回执超时/);
  assert.deepEqual(writes, [{ ticket: setup.review, params: { name: 'recheck_workshop_pending_review',
    arguments: { sourceId: setup.review.id, workspaceId: 'workspace-1', workItemPath: work.path,
      reviewId: input.reviewId, recheckKey: input.recheckKey } } }]);
  panel.close();
});

test('Orca 仅恢复同一项目、同一票据和同一版本的草稿，确认清空后重读而不重放提交', async () => {
  const panel = await readFile(new URL('../packages/orca-plugin/panel.mjs', import.meta.url), 'utf8');
  const toolbar = await readFile(new URL('../skills/app-workflow-control/assets/workshop-review-shell.js', import.meta.url), 'utf8');
  const nodes = new Map();
  const created = [];
  const views = [];
  const requests = [];
  const events = {};
  let handle = 'project1';
  let version = 'v1';
  let callTool, child;
  /** 只提供面板操作和焦点所需的 DOM，不连接真实侧栏。 */
  function element() {
    const item = { children: [], content: { cloneNode() { return {}; } },
      setAttribute(key, value) { this[key] = value; },
      before(node) { this.beforeNode = node; }, append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      addEventListener(key, callback) { this[key] = callback; },
    };
    created.push(item);
    return item;
  }
  /** 模拟工作区重新签发相同标题的卡片，每次实际请求都必须重新核对范围。 */
  async function request(name, args) {
    requests.push([name, args?.method]);
    if (name === 'read-workshop') return { workspaceHandle: handle, data: { project: { name: '商店' } } };
    if (name === 'list-reviews') return { data: [{ id: 'pay' }] };
    if (name === 'resolve-pending-review') return { data: { reviewId: 'pay' } };
    if (name === 'read-review') return { data: { html: '<div>付款</div>' } };
    if (name === 'review-rpc' && args.method === 'snapshot') {
      return { data: { snapshot: { decision: 'PENDING', token: 'token', reviewVersion: version } } };
    }
    if (name === 'review-rpc' && args.method === 'tools/call' && args.params?.name === 'preview_game_balance') {
      return { data: { structuredContent: { candidate: {} } } };
    }
    throw new Error('不应执行写入或重放消息');
  }
  /** 重复查询同一元素保留挂载时注册的动作。 */
  const get = (id) => nodes.get(id) ?? nodes.set(id, element()).get(id);
  /** 记录工作区和稿件切换通知。 */
  const on = (name, callback) => { events[name] = callback; return { dispose() {} }; };
  const window = { orca: { on, plugin: { request, on } } };
  const document = { getElementById: get, createElement: element };
  runInNewContext(toolbar + '\n' + panel, {
    document, window,
    /** 用真实挂载参数建立父视图回调。 */
    mountProjectWorkshop(args) { callTool = args.callTool; child = window.mountWorkshopInlineReview({ onClose() {} }); },
    /** 每次真正重建时才读取原稿，恢复由面板重新核验后控制。 */
    async mountOrcaReview(_root, _html, rpc) {
      const view = { rpc, suspend() { this.hidden = true; }, resume() { this.hidden = false; }, close() { this.closed = true; } };
      views.push(view);
      await rpc('snapshot', {});
      return view;
    },
  });
  /** 等待面板读取与消息队列完成本轮处理。 */
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  /** 从工作项列表进入同一个标题，确保返回目的地随真实入口改变。 */
  async function enter() {
    child.prepare({ location: '模块制作 · 商店 · V4', back: '返回工作项概览' });
    await callTool('open_workshop_pending_review', { reviewId: 'pay' });
    assert.equal(get('overview').textContent, '返回工作项概览');
  }
  await enter();
  const first = views[0];
  get('review-layout').input();
  get('overview').click();
  assert.equal(first.hidden, true);
  await assert.rejects(first.rpc('snapshot', {}), /已切换/u);
  await enter();
  assert.equal(views.length, 1);
  assert.equal(first.hidden, false);
  get('overview').click();
  version = 'v2';
  await enter();
  assert.equal(first.closed, true);
  assert.equal(views.length, 2);
  get('review-layout').input();
  /** 根据可见名称定位统一操作栏中的按钮。 */
  const button = (text) => created.find((node) => node.textContent === text);
  // 预览只计算模型，不应让同一份尚未保存的本地输入失去重置入口。
  await views[1].rpc('tools/call', { name: 'preview_game_balance' });
  assert.equal(button('重置草稿').hidden, false);
  button('重置草稿').click();
  await button('确认重置草稿').click();
  assert.equal(views[1].closed, true);
  assert.equal(views.length, 3);
  get('review-layout').input();
  get('overview').click();
  handle = 'project2';
  events['workspace.changed']();
  await tick();
  assert.equal(views[2].closed, true);
  await enter();
  assert.equal(views.length, 4);
  assert.deepEqual(requests.filter(([, method]) => method === 'tools/call' || method === 'ui/message'),
    [['review-rpc', 'tools/call']]);
});
