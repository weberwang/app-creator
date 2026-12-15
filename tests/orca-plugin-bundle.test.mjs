import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { buildOrcaPlugin } from '../packages/orca-plugin/build.mjs';
import { createWorkshopPanel } from '../packages/orca-plugin/worker.mjs';
import { callAppWorkshopTool, PROJECT_WORKSHOP_UI } from '../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { advanceProjectReviewStage } from '../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { initializeWork } from '../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createOrcaPanelInbox } from '../skills/app-workflow-control/scripts/runtime/workshop-orca-panel-inbox.mjs';
import { projectGrillingFixture } from './control/controller-fixture.mjs';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url));

/** 逐条请求确保 MCP 完成异步打开后才关闭标准输入。 */
async function withMcpServer(server, options, callback) {
  const child = spawn(server.command, server.args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let nextId = 0;
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    const request = pending.get(message.id);
    if (request) { pending.delete(message.id); request.resolve(message); }
  });
  const exited = once(child, 'exit');
  child.on('exit', (code) => {
    for (const request of pending.values()) request.reject(new Error(`MCP 提前退出（${code}）：${stderr}`));
    pending.clear();
  });
  /** 每次请求对应独立响应，避免并发请求依赖响应顺序。 */
  function request(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolveRequest, rejectRequest) => {
      pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  try {
    await callback(request);
  } finally {
    child.stdin.end();
    const [code] = await exited;
    assert.equal(code, 0, stderr);
  }
}

/** 从构建结果回读 Orca 原生清单。 */
function readManifest(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 在只运行内联脚本的宿主中，检查打包页面的阶段切换和原有预览。 */
async function checkPanelInteraction(html) {
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/iu);
  const [, script] = html.match(/<script>([\s\S]*?)<\/script>/iu);
  /** 记录实际安装的按钮回调和面板写入，避免调用真实系统浏览器。 */
  function element(tag) {
    return {
      tag, handlers: {}, children: [], attributes: new Map(), dataset: {},
      classList: { add() {}, remove() {} },
      setAttribute(name, value) { this.attributes.set(name, value); },
      getAttribute(name) { return this.attributes.get(name); },
      before(sibling) { this.previousSibling = sibling; },
      querySelector() { return this.inputFocused ? {} : null; },
      addEventListener(event, callback) { this.handlers[event] = callback; },
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
      get childElementCount() { return this.children.length; },
    };
  }
  const nodes = new Map();
  const template = element('template');
  template.content = { cloneNode: () => element('fragment') };
  nodes.set('workshop-template', template);
  const calls = [];
  const opened = [];
  const reviewId = 'a'.repeat(64);
  let cards = [];
  let notify, stageChange;
  let workspaceHandle = 'test-workspace';
  const work = { path: '.workflow-control/work-items/launch.json', projectId: 'demo', stageId: 'commercial-initiation' };
  const snapshot = { project: { name: 'workspace' }, current: work, workItems: [work], warnings: [], visualStages: [],
    stages: [{ id: work.stageId, label: '商业立项', status: 'current' },
      { id: 'foundation-engineering', label: '基础工程', status: 'active' },
      { id: 'scene-production', label: '模块生产', status: 'active' }] };
  let currentSnapshot = snapshot;
  const design = JSON.stringify({ stageId: 'foundation-engineering', reviews: [],
    outputs: [{ kind: 'image', category: 'stage4-design', title: '风格图', imageData: 'data:image/png;base64,AAAA' }] });
  let completeDesign;
  const designTail = new Promise((resolve) => { completeDesign = resolve; });
  // 渲染器单独验证，这里检查打包侧栏是否挂载它而不是调用浏览器。
  runInNewContext(script.replace(/function mountOrcaReview\(/u, 'function bundledReviewRenderer('), {
    mountOrcaReview(container, html, rpc) {
      assert.equal(container, nodes.get('review-layout'));
      assert.equal(html, '<p>侧栏审阅</p>');
      const view = { rpc, closed: false, close() { this.closed = true; } };
      opened.push(view);
      return view;
    },
    document: {
      createElement: element,
      addEventListener() {},
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, element());
        return nodes.get(id);
      },
    },
    window: { orca: {
      on() {},
      plugin: { on(event, callback) {
        assert.equal(event, 'workshop.changed');
        notify = callback;
        return { dispose() {} };
      }, request: async (name, args, options) => {
        calls.push({ name, args });
        assert.equal(options?.timeoutMs, ['read-workshop-stage', 'read-review', 'review-rpc', 'resolve-pending-review'].includes(name) ? 90_000 : undefined);
        if (name === 'read-workshop') return { workspaceHandle, data: currentSnapshot };
        assert.equal(args.workspaceHandle, workspaceHandle);
        if (name === 'list-reviews') return { workspaceHandle, data: cards, stageChange };
        if (name === 'read-workshop-stage') {
          assert.equal(args.workItemPath, work.path);
          assert.equal(Object.hasOwn(args, 'projectPath'), false);
          if (args.moduleOverview) return { workspaceHandle, data: { stageId: args.stageId, moduleOverview: [{
            workItemPath: work.path, title: '模块', state: 'REVIEW', visualStage: 'V2',
            reviews: [{ id: 'pending-review', title: '草图', decision: 'PENDING', openable: true }],
          }] } };
          if (args.stageId === 'foundation-engineering') {
            if (args.designHistoryPage) return { workspaceHandle, data: {
              stageId: args.stageId, designHistory: { page: 1, total: 1 },
              outputs: [{ kind: 'image', title: '历史风格图', imageData: 'data:image/png;base64,BBBB' }],
            } };
            return { workspaceHandle, transferId: 'preview', count: 2, chunk: design.slice(0, 60) };
          }
          return { workspaceHandle, data: { stageId: args.stageId,
            reviews: [{ id: 'launch', title: '立项决定', workItemPath: work.path, decision: 'APPROVED' }],
            outputs: [{ kind: 'markdown', title: '立项报告', html: '<p>已确认</p>' }] } };
        }
        if (name === 'read-preview-chunk') {
          assert.equal(args.index, 1);
          assert.equal(args.transferId, 'preview');
          return designTail;
        }
        if (name === 'resolve-pending-review') {
          assert.equal(args.workItemPath, work.path);
          assert.ok(['pending-review', reviewId].includes(args.reviewId));
          return { workspaceHandle, data: { reviewId } };
        }
        assert.equal(args.reviewId, reviewId);
        if (name === 'read-review') return { workspaceHandle, data: { html: '<p>侧栏审阅</p>' } };
        assert.equal(name, 'review-rpc');
        return { workspaceHandle, data: { saved: true } };
      } },
      shell: { openExternal: async () => assert.fail('侧栏审阅不能打开浏览器') },
    } },
  });
  await nextTurn();
  assert.equal(nodes.get('project').textContent, 'workspace', nodes.get('panel-message').textContent);
  assert.equal(nodes.get('app-workshop').hidden, false);
  const entry = nodes.get('workshop-preview-content').children[0];
  assert.equal(entry.children[0].children[0].textContent, '立项决定');
  assert.equal(entry.children[1].children[0].className, 'workshop-visual workshop-visual-tree');
  assert.equal(nodes.get('workshop-outputs').children[0].children.at(-1).innerHTML, '<p>已确认</p>');
  const foundationButton = nodes.get('workshop-stages').children[1].children[0];
  foundationButton.handlers.click();
  await nextTurn();
  // 当期大图尚在传输时展开历史，当期和历史应分别完成。
  const history = nodes.get('workshop-design-history');
  history.open = true;
  history.handlers.toggle();
  await nextTurn();
  completeDesign({ chunk: design.slice(60) });
  await nextTurn();
  assert.equal(foundationButton.attributes.get('aria-pressed'), 'true');
  assert.equal(nodes.get('workshop-preview-title').textContent, '基础工程');
  assert.equal(nodes.get('workshop-design-outputs').children[0].children[1].src, 'data:image/png;base64,AAAA');
  assert.equal(nodes.get('workshop-design-history-image').children[0].children[1].src, 'data:image/png;base64,BBBB');
  nodes.get('workshop-stages').children[2].children[0].handlers.click();
  await nextTurn();
  const reviewButton = nodes.get('workshop-preview-content').children[0].children[1].children[0].children[1];
  reviewButton.handlers.click();
  await nextTurn();
  assert.equal(opened.length, 1);
  assert.ok(calls.some(({ name, args }) => name === 'read-workshop-stage' && args.moduleOverview === true));
  nodes.get('overview').handlers.click();
  await nextTurn();
  cards = [{ id: reviewId, title: '当前审阅' }];
  currentSnapshot = { ...snapshot, reviewEntries: [{ ...cards[0], workItemPath: work.path, stageId: work.stageId,
    decision: 'PENDING', openable: true, kind: 'concept' }] };
  notify({ workspaceHandle });
  await nextTurn();
  assert.equal(nodes.get('review-layout').hidden, false);
  assert.equal(nodes.get('workshop-layout').hidden, false);
  assert.equal(nodes.get('workshop-preview').hidden, true);
  assert.equal(nodes.get('workshop-preview-title').textContent, '商业立项');
  assert.equal(opened.length, 2);
  assert.equal((await opened[1].rpc('tools/call', { name: 'submit_stage1_concept_review' })).saved, true);
  cards = [];
  notify({ workspaceHandle });
  await nextTurn();
  assert.equal(opened[1].closed, false);
  assert.match(nodes.get('panel-message').textContent, /当前内容仍保留/);
  nodes.get('overview').handlers.click();
  await nextTurn();
  assert.equal(opened[1].closed, true);
  assert.equal(nodes.get('workshop-preview').hidden, false);
  assert.equal(nodes.get('workshop-layout').hidden, false);
  assert.deepEqual(calls.map(({ name }) => name).filter((name) => name !== 'list-reviews'), [
    'read-workshop', 'read-workshop-stage', 'read-workshop-stage', 'read-preview-chunk', 'read-workshop-stage',
    'read-workshop-stage', 'resolve-pending-review', 'read-review', 'read-workshop', 'read-workshop-stage',
    'read-workshop', 'read-workshop-stage', 'resolve-pending-review', 'read-review', 'review-rpc', 'read-workshop', 'read-workshop-stage',
  ]);

  // 真正的共享总览在用户输入时暂存阶段通知，失焦后只补刷一次。
  const root = nodes.get('app-workshop');
  const countReads = () => calls.filter(({ name }) => name === 'read-workshop').length;
  const before = countReads();
  root.inputFocused = true;
  stageChange = 'updated';
  notify({ workspaceHandle });
  await nextTurn();
  assert.equal(countReads(), before);
  root.inputFocused = false;
  root.handlers.focusout();
  await nextTurn();
  assert.equal(countReads(), before + 1);
  notify({ workspaceHandle });
  await nextTurn();
  assert.equal(countReads(), before + 1);

  // 模拟 Orca 回收并重新启动 worker，手动刷新须获得新句柄并重新显示阶段。
  cards = [];
  workspaceHandle = 'restarted-worker';
  nodes.get('workshop-refresh').handlers.click();
  await nextTurn();
  const stageCall = calls.findLast(({ name }) => name === 'read-workshop-stage');
  assert.equal(stageCall.args.workspaceHandle, workspaceHandle);
  assert.equal(nodes.get('workshop-preview-title').textContent, '商业立项');

  // 空项目仍能读取研发流程，不出现审阅入口或外部链接。
  currentSnapshot = { ...snapshot, current: null, workItems: [] };
  workspaceHandle = 'empty-workspace';
  nodes.get('workshop-refresh').handlers.click();
  await nextTurn();
  assert.equal(nodes.has('review-list'), false);
  assert.equal(nodes.get('workshop-layout').hidden, false);
}

test('Orca 入口仅展示当前项目已就绪的票据，重开前重新核对工作项与阶段', async () => {
  const work = { path: 'work.json', projectId: 'demo', stageId: 'global-baseline' };
  const snapshot = { project: { name: '演示' }, current: work, workItems: [work], stages: [{ id: 'global-baseline' }] };
  const ticket = { id: 'f'.repeat(64), workspaceIds: ['local'], title: '技术方案', entry: {
    stageId: 'global-baseline', projectId: work.projectId, workItemPath: work.path, kind: 'technical-plan',
    decision: 'PENDING', openable: true, token: '不可见',
  } };
  const inbox = {
    list: async () => [ticket, { ...ticket, workspaceIds: ['other'] }, { ...ticket, entry: { ...ticket.entry, projectId: 'other' } }],
    get: async () => ticket,
  };
  const host = { call: async (name) => name === 'workspace.readContext' ? { workspaceId: 'local' }
    : { workspaces: [{ id: 'local', path: 'D:/demo' }] } };
  const panel = createWorkshopPanel({ host }, async () => ({
    createOrcaPanelInbox: () => inbox, callAppWorkshopTool: async () => snapshot,
  }));
  const { workspaceHandle, data } = await panel.readWorkshop();
  assert.equal(data.focusReviewId, ticket.id);
  assert.equal(data.reviewEntries.length, 1);
  assert.equal(data.reviewEntries[0].title, ticket.title);
  assert.equal(JSON.stringify(data).includes('不可见'), false);
  const input = { workspaceHandle, reviewId: ticket.id, workItemPath: work.path };
  assert.equal((await panel.resolvePendingReview(input)).data.reviewId, ticket.id);
  await assert.rejects(panel.resolvePendingReview({ ...input, workItemPath: 'other.json' }), /已变化/);
  work.staleStageIds = ['global-baseline'];
  await assert.rejects(panel.resolvePendingReview(input), /已变化/);
  await panel.close();
});

/** 使用已启动的隔离 MCP 和真实票据验证跨阶段重审，避免额外打开面板或启动服务。 */
async function checkRecheck({ request, project, directory, sessionId, cliLog }) {
  const { metadata: { workItemPath } } = await initializeWork({ repo: project, args: {
    id: 'concept', type: 'PROJECT', stack: 'flutter', objective: '定义协作记录',
  } });
  const conceptPath = 'concept.md';
  writeFileSync(join(project, conceptPath), '个人记录。');
  const first = (await request('tools/call', { name: 'show_app_workshop', arguments: {
    projectPath: project, workItemPath, review: 'stage1_concept_review', conceptPath, orcaSessionId: sessionId,
  } })).result;
  assert.equal(first.isError, undefined, JSON.stringify(first));
  const inbox = createOrcaPanelInbox({ directory });
  const host = { call: async (method) => method === 'workspace.readContext' ? { workspaceId: 'workspace-1' }
    : { workspaces: [{ id: 'workspace-1', path: project }] } };
  const panel = createWorkshopPanel({ host }, async () => ({
    callAppWorkshopTool, PROJECT_WORKSHOP_UI, createOrcaPanelInbox: () => inbox,
  }));
  const { workspaceHandle } = await panel.readWorkshop();
  const original = first.structuredContent;
  const approved = (await panel.callReview({ workspaceHandle, reviewId: original.editorSession, method: 'tools/call',
    params: { name: 'submit_stage1_concept_review', arguments: { token: original.token, decision: 'APPROVED' } } })).data.structuredContent;
  await advanceProjectReviewStage(project, { workItemPath, decisionRef: approved.decisionRef,
    ...await projectGrillingFixture(project, workItemPath, approved) });
  writeFileSync(join(project, conceptPath), '多人协作记录。');
  await panel.readWorkshop({ workspaceHandle });
  const stage = await panel.readWorkshopStage({ workspaceHandle, workItemPath, stageId: 'commercial-initiation' });
  const row = stage.data.reviews.find(({ kind }) => kind === 'concept');
  assert.ok(row.recheck?.returnRequired);
  const input = { workspaceHandle, workItemPath, reviewId: row.id, recheckKey: row.recheck.key };
  const before = readFileSync(cliLog, 'utf8');
  const { data } = await panel.resolvePendingReview(input);
  assert.notEqual(data.reviewId, original.editorSession);
  const ticket = await inbox.get(project, data.reviewId);
  assert.equal(ticket.sessionId, sessionId);
  assert.equal(ticket.entry.decision, 'PENDING');
  assert.deepEqual(ticket.workspaceIds, ['workspace-1']);
  const { snapshot } = (await panel.callReview({ workspaceHandle, reviewId: data.reviewId, method: 'snapshot' })).data;
  assert.ok(snapshot.token);
  assert.notEqual(snapshot.token, original.token);
  assert.notEqual(snapshot.historyId, original.historyId);
  await assert.rejects(panel.resolvePendingReview(input));
  assert.equal(readFileSync(cliLog, 'utf8'), before);
  panel.close();
}

test('Orca 原生包的内联面板可交互，独立 MCP 可从其他工作区读取', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'workshop-orca-bundle-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const entry of ['packages/codex-plugin', 'packages/orca-plugin', 'skills']) {
    cpSync(join(sourceRoot, entry), join(root, entry), { recursive: true, filter: (path) => !/[\\/]node_modules$/u.test(path) });
  }
  const output = buildOrcaPlugin({ root });
  const manifest = readManifest(join(output.plugin, 'orca-plugin.json'));
  const codexManifest = readManifest(join(root, 'packages/codex-plugin/plugin.json'));
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.version, codexManifest.version);
  assert.equal(manifest.main, 'worker.mjs');
  assert.equal(manifest.contributes.panels[0].entry, 'panel.html');
  assert.deepEqual(readdirSync(output.plugin).sort(), ['orca-plugin.json', 'panel.html', 'runtime-location.mjs', 'worker.mjs']);
  const panelHtml = readFileSync(join(output.plugin, 'panel.html'), 'utf8');
  assert.match(panelHtml, /workshop-platform-release/);
  assert.match(panelHtml, /request_platform_release_action/);
  assert.match(panelHtml, /function mountWorkshopImageGeneration/);
  assert.match(panelHtml, /function mountWorkshopTracking/);
  assert.match(panelHtml, /function renderWorkshopModuleOverview/);
  assert.equal((panelHtml.match(/window\.workshopReviewVisual = /gu) || []).length, 1);
  assert.match(panelHtml, /window\.workshopReviewShell = /u);
  assert.match(panelHtml, /返回阶段详情/u);
  assert.match(panelHtml, /确认重置草稿/u);
  assert.doesNotMatch(panelHtml, /<!-- WORKSHOP_STAGE_OVERVIEW -->/);
  await checkPanelInteraction(panelHtml);
  const [server] = manifest.contributes.mcpServers;
  assert.equal(server.name, 'app-creator-workshop-orca');
  assert.equal(server.command, process.execPath);
  assert.equal(server.args[0], join(output.skills, 'app-workflow-control/scripts/module-entity-review-mcp.mjs'));
  assert.ok(existsSync(join(output.skills, 'app-workflow-control/assets/v4-model-viewer.bundle.js')));

  const project = join(root, 'workspace');
  mkdirSync(project);
  writeFileSync(join(project, 'plan.json'), JSON.stringify({
    schemaVersion: '1.0', workItemId: 'registration', objectId: 'form', purpose: '处理报名',
    dataLayer: { records: [{ id: 'registration', name: '报名记录', meaning: '记录提交情况',
      fields: [{ id: 'status', name: '状态', type: '字符串', meaning: '当前提交状态' }] }] },
  }));
  const sessionId = 'a0000000-0000-0000-0000-000000000001';
  const fixture = join(sourceRoot, 'tests/fixtures/orca-auto-open-cli.cjs').replaceAll('\\', '/');
  const cliLog = join(root, 'cli.log');
  const env = { ...process.env, ...server.env, HOME: root, USERPROFILE: root,
    NODE_OPTIONS: `--require="${fixture}"`, ORCA_CLI_COMMAND: process.execPath,
    ORCA_AGENT_SESSION_ID: 'a0000000-0000-0000-0000-000000000002',
    WORKSHOP_TEST_CLI_LOG: cliLog, WORKSHOP_TEST_PROJECT: project, V1_ENTITY_REVIEW_LINKS_DIR: join(root, 'tokens') };
  // 在隔离目录模拟 Orca CLI，验证入站票据与会话精确绑定。
  await withMcpServer(server, { cwd: output.plugin, env }, async (request) => {
    const initialize = (await request('initialize', { protocolVersion: '2025-11-25' })).result;
    assert.equal(initialize.serverInfo.version, manifest.version);
    assert.ok(initialize.instructions.includes(resolve(output.skills, 'app-creator-workflow/SKILL.md')));
    assert.match(initialize.instructions, /ORCA_AGENT_SESSION_ID/u);
    const nativeTools = (await request('tools/list')).result.tools;
    assert.equal(nativeTools.some(({ name }) => ['open_workshop_inline_review', 'call_workshop_inline_review', 'open_v1_entity_file'].includes(name)), false);
    const showTools = nativeTools.filter(({ name }) => name.startsWith('show_'));
    assert.deepEqual(showTools.map(({ name }) => name), ['show_app_workshop']);
    assert.ok(showTools[0].inputSchema.properties.review.enum.includes('v1_entity'));
    for (const tool of showTools) {
      assert.ok(tool.inputSchema.required.includes('orcaSessionId'), tool.name);
      assert.equal(tool._meta?.ui?.resourceUri, undefined, tool.name);
    }
    const missing = (await request('tools/call', { name: 'show_app_workshop', arguments: { projectPath: project } })).result;
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /orcaSessionId/u);
    const invalid = (await request('tools/call', { name: 'show_app_workshop', arguments: { projectPath: project, orcaSessionId: 'invalid' } })).result;
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /orcaSessionId/u);
    assert.equal(existsSync(cliLog), false);
    const shown = (await request('tools/call', { name: 'show_app_workshop', arguments: { projectPath: project, orcaSessionId: sessionId } })).result.structuredContent;
    assert.equal(shown.project.name, 'workspace');
    assert.match(shown.editorSession, /^[a-f0-9]{64}$/u);
    assert.deepEqual(shown.orcaPanel, { opened: true });
    const calls = readFileSync(cliLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(calls.map((args) => args[0]), ['agent', 'worktree', 'plugin']);
    assert.equal(calls[0][calls[0].indexOf('--id') + 1], `orca_session_id:${sessionId}`);
    const serverPath = join(output.skills, 'app-workflow-control/scripts/runtime/workshop-orca-panel-inbox.mjs');
    const installPath = process.platform === 'win32' ? serverPath.toLowerCase() : serverPath;
    const key = createHash('sha256').update(installPath).digest('hex').slice(0, 24);
    const ticket = JSON.parse(readFileSync(join(root, '.app-creator-workshop-orca', key, `${shown.editorSession}.json`), 'utf8'));
    assert.equal(ticket.sessionId, sessionId);
    assert.equal(ticket.projectPath, process.platform === 'win32' ? project.toLowerCase() : project);

    // MCP 的启动目录属于插件，V1 首开必须读取传入项目而且绑定该项目。
    const listed = (await request('tools/call', { name: 'list_v1_entities', arguments: {
      projectPath: project, planPath: 'plan.json', reviewPath: 'evidence/review.json',
    } })).result;
    assert.equal(listed.structuredContent.entities[0].name, '报名记录');
    const entityReply = (await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'v1_entity',
      projectPath: project, planPath: 'plan.json', reviewPath: 'evidence/review.json', orcaSessionId: sessionId,
    } })).result;
    assert.equal(entityReply.isError, undefined, JSON.stringify(entityReply));
    assert.equal(entityReply.structuredContent.entities[0].name, '报名记录');
    assert.deepEqual(entityReply.structuredContent.orcaPanel, { opened: false });
    assert.equal(entityReply.structuredContent.reused, true);
    assert.equal(readFileSync(cliLog, 'utf8').trim().split('\n').filter((line) => JSON.parse(line)[0] === 'plugin').length, 1);
    const entityTicket = readManifest(join(root, '.app-creator-workshop-orca', key, `${entityReply.structuredContent.editorSession}.json`));
    assert.equal(entityTicket.entry.kind, 'entity-review');
    assert.equal(entityTicket.entry.stageId, 'scene-production');
    assert.equal(Object.hasOwn(entityTicket.entry, 'token'), false);
    const linked = (await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'v1_entity',
      linkToken: entityReply.structuredContent.token, orcaSessionId: sessionId, reopen: true,
    } })).result;
    assert.equal(linked.structuredContent.projectPath, project);
    assert.deepEqual(linked.structuredContent.orcaPanel, { opened: true });

    // 不属于聊天的项目必须在创建审阅令牌前被拒绝。
    const other = join(root, 'other-workspace');
    mkdirSync(other);
    writeFileSync(join(other, 'plan.json'), readFileSync(join(project, 'plan.json')));
    const tokensBefore = readdirSync(join(root, 'tokens')).sort();
    const rejected = (await request('tools/call', { name: 'show_app_workshop', arguments: { review: 'v1_entity',
      projectPath: other, planPath: 'plan.json', reviewPath: 'evidence/review.json', orcaSessionId: sessionId,
    } })).result;
    assert.equal(rejected.isError, true);
    assert.match(rejected.content[0].text, /工作区/u);
    assert.deepEqual(readdirSync(join(root, 'tokens')).sort(), tokensBefore);
    await checkRecheck({ request, project, sessionId, cliLog, directory: join(root, '.app-creator-workshop-orca', key) });
  });

  // 原生服务配套的卡片入口保留链接，并将标题当作纯文本处理。
  const orcaCardScript = join(output.skills, 'app-workflow-control/scripts/show-workshop-orca-card.mjs');
  const reviewUrl = `http://127.0.0.1:43102/${'a'.repeat(64)}/`;
  const cardTitle = Buffer.from('构想 <草案> $()').toString('base64url');
  const attachment = execFileSync(process.execPath, [orcaCardScript, reviewUrl, cardTitle], {
    cwd: project, encoding: 'utf8', env: { ...process.env, ORCA_CHAT_SCRATCH_DIR: project },
  });
  const [, filename] = attachment.match(/^::orca-visual\{file="(workshop-review-[\da-f-]+\.html)" title="工坊审阅"\}/u);
  const orcaCard = readFileSync(join(project, filename), 'utf8');
  assert.match(orcaCard, /构想 &lt;草案&gt; \$\(\)/u);
  assert.ok(orcaCard.includes(`href="${reviewUrl}"`));
});
