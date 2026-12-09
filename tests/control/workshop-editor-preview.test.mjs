import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { callScopedWorkshopEditor, setWorkshopEditorSelection, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';

/** 以可控宿主消息和计时器运行实际预览脚本。 */
async function createPreview() {
  const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-editor-preview.js', import.meta.url), 'utf8');
  const requests = [];
  const events = new Map();
  const domEvents = new Map();
  const elements = [];
  let interval;
  /** 提供预览入口用到的 DOM 节点。 */
  function element(tag) {
    const listeners = new Map();
    const node = { tag, children: [], addEventListener(name, callback) { listeners.set(name, callback); },
      setAttribute() {}, append(...items) { this.children.push(...items); },
      dispatch(name) { listeners.get(name)?.(); } };
    elements.push(node);
    return node;
  }
  const parent = { postMessage(value) { requests.push(value); } };
  const window = {
    parent, setTimeout() { return 1; }, clearTimeout() {}, clearInterval() {},
    setInterval(callback) { interval = callback; return 1; },
    addEventListener(name, callback) { events.set(name, callback); },
    dispatchEvent() {},
  };
  const document = { head: { append() {} }, body: { prepend() {} }, readyState: 'complete',
    createElement: element, addEventListener(name, callback) { domEvents.set(name, callback); } };
  runInContext(script, createContext({ window, document, URL, CustomEvent: class {} }));
  /** 投递工具结果并等待微任务处理完成。 */
  async function deliver(message) {
    events.get('message')({ source: parent, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { requests, events, domEvents, elements, window, deliver, tick: () => interval() };
}

test('编辑器保留选中审阅并在确认消息送达后才回执', async () => {
  const panel = await createPreview();
  await panel.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { editorSession: 'session-one' } } });
  panel.window.workshopEditorPreview.setSelection({ stageId: 'scene-production', workItemPath: 'work/a.json', visualStage: 'V3', reviewId: 'layout' });
  panel.elements.find(({ tag, textContent }) => tag === 'button' && textContent === '打开工坊编辑器').dispatch('click');
  const open = panel.requests.at(-1);
  assert.deepEqual(JSON.parse(JSON.stringify(open.params.arguments)), {
    editorId: 'session-one', selection: { stageId: 'scene-production', workItemPath: 'work/a.json', visualStage: 'V3', reviewId: 'layout' },
  });
  await panel.deliver({ id: open.id, result: { structuredContent: { url: 'http://127.0.0.1:1234/editor' } } });
  const poll = panel.requests.at(-1);
  assert.equal(poll.params.name, 'read_workshop_editor_handoff');
  await panel.deliver({ id: poll.id, result: { structuredContent: { revision: 1, handoff: { id: 'handoff-one', text: '继续处理审阅' } } } });
  const message = panel.requests.at(-1);
  assert.equal(message.method, 'ui/message');
  assert.equal(panel.requests.filter(({ params }) => params?.arguments?.ackId).length, 0);
  await panel.deliver({ id: message.id, result: {} });
  const ack = panel.requests.at(-1);
  assert.equal(ack.params.arguments.ackId, 'handoff-one');
  await panel.deliver({ id: ack.id, error: { message: '网络中断' } });
  panel.tick();
  const retry = panel.requests.at(-1);
  await panel.deliver({ id: retry.id, result: { structuredContent: { revision: 1, handoff: { id: 'handoff-one', text: '继续处理审阅' } } } });
  assert.equal(panel.requests.filter(({ method }) => method === 'ui/message').length, 1);
  assert.equal(panel.requests.at(-1).params.arguments.ackId, 'handoff-one');
});

test('只读卡保留标签切换并拦截表单及编辑按钮', async () => {
  const panel = await createPreview();
  let prevented = false;
  /** 还原按钮与表单控件的最小选择器行为。 */
  function target(kind) {
    const button = kind === 'tab' || kind === 'edit' ? { matches: () => kind === 'tab' } : null;
    return { closest(selector) { return selector === 'button' ? button : kind === 'input' ? this : null; } };
  }
  const click = panel.domEvents.get('click');
  click({ type: 'click', target: target('tab'), preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
  assert.equal(prevented, false);
  for (const kind of ['edit', 'input']) {
    prevented = false;
    click({ type: 'click', target: target(kind), preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
    assert.equal(prevented, true);
  }
});

/** 在可查询的 DOM 节点上运行卡片脚本及真实点击处理。 */
async function createProjectView(window) {
  const file = await readFile(new URL('../../skills/app-workflow-control/assets/app-workshop.html', import.meta.url), 'utf8');
  const htmlScript = file.match(/<script>([\s\S]+)<\/script>/)[1];
  const elements = new Map();
  /** 让实际卡片脚本渲染到可查询节点，测试结构和操作入口。 */
  function element(tag) {
    return { tag, children: [], listeners: new Map(), attributes: new Map(), hidden: false, value: '', disabled: false, style: {},
      classList: { add() {}, remove() {} },
      setAttribute(name, value) { this.attributes.set(name, value); },
      addEventListener(name, callback) { this.listeners.set(name, callback); },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      get childElementCount() { return this.children.length; } };
  }
  const get = (id) => elements.get(id) ?? elements.set(id, element(id)).get(id);
  const context = createContext({ window, document: { getElementById: get, createElement: element } });
  runInContext(htmlScript, context);
  return { get, mount: context.mountProjectWorkshop, wait: () => new Promise((resolve) => setImmediate(resolve)) };
}

test('阶段 4 只显示阶段重置，当前审阅仍可查看', async () => {
  let selected;
  let editorTarget;
  let opened = false;
  const window = { workshopEditorPreview: {
    setSession() {},
    setSelection(value) { selected = value; },
    async openEditor(target) {
      editorTarget = target;
      return opened ? { opened } : { opened, message: '编辑器连接尚未就绪。' };
    },
  } };
  const { get, mount, wait } = await createProjectView(window);
  const work = { projectId: 'project', path: 'foundation.json', stageId: 'foundation-engineering', title: '工程',
    resetTargets: [{ id: 'foundation-engineering', label: '阶段 4' }] };
  /** 结果和设计稿按服务端类别区分，审阅待确认时仍提供阶段重置。 */
  async function callTool(name, params) {
    assert.equal(name, 'read_app_workshop_stage');
    assert.equal(params.workItemPath, work.path);
    return { stageId: work.stageId,
      reviews: [{ id: 'now', title: '风格', decision: 'PENDING', workItemPath: work.path, reviewPath: 'review/stage4.json', resetReason: '当前审阅尚无决定。' },
        { id: 'ready', title: '交付物', decision: 'APPROVED', resettable: true, workItemPath: work.path }],
      outputs: [{ category: 'stage4-design', kind: 'image', title: '候选', path: 'evidence/design.png', imageData: 'data:image/png;base64,AAAA' },
        { kind: 'markdown', title: '结果', path: 'evidence/report.md', html: '<p>已回读</p>' }] };
  }
  mount({ callTool, projectPath: 'project', snapshot: { current: work, selection: 'selected',
    workItems: [work], stages: [{ id: work.stageId, number: 4, label: '基础工程' }] } });
  await wait();
  assert.equal(get('workshop-preview-status').textContent, '2 项审阅');
  assert.equal(get('workshop-design-group').hidden, false);
  assert.equal(get('workshop-design-outputs').children[0].children[1].tag, 'img');
  assert.equal(get('workshop-outputs').children[0].children[1].innerHTML, '<p>已回读</p>');
  assert.equal(get('workshop-outputs').children[0].children.length, 2);
  assert.equal(get('workshop-design-outputs').children[0].children.length, 2);
  assert.equal(get('workshop-preview-content').children[0].children.length, 3);
  const stageButton = get('workshop-stage-reset');
  assert.equal(stageButton.hidden, false);
  assert.equal(stageButton.disabled, false);
  assert.equal(get('workshop-preview-content').children[0].children.some(({ tag }) => tag === 'button'), false);
  assert.match(get('workshop-preview-content').children[0].children.at(-1).textContent, /尚无决定/);
  stageButton.listeners.get('click')();
  await wait();
  assert.equal(stageButton.disabled, false);
  assert.equal(stageButton.attributes.get('aria-busy'), 'false');
  assert.match(get('workshop-notice').textContent, /尚未就绪/);
  assert.deepEqual({ ...editorTarget }, { stageId: work.stageId, workItemPath: work.path, resetMode: 'stage' });
  assert.equal(selected.stageId, work.stageId);
  get('workshop-review-tabs').children[1].listeners.get('click')();
  assert.equal(get('workshop-preview-content').children[0].children[0].textContent, '交付物');
  assert.equal(get('workshop-preview-content').children[0].children.some(({ tag }) => tag === 'button'), false);
  opened = true;
  stageButton.listeners.get('click')();
  await wait();
  assert.deepEqual({ ...editorTarget }, { stageId: work.stageId, workItemPath: work.path, resetMode: 'stage' });
  assert.match(get('workshop-notice').textContent, /填写重置原因/);
  assert.equal(get('workshop-design-outputs').children.length, 1);
});

test('视觉模块的摘要和图片随阶段切换更新，原始记录路径不进入卡片', async () => {
  const work = { projectId: 'project', path: 'work/a.json', stageId: 'scene-production', title: '模块', visualStage: 'V2' };
  const snapshot = { current: work, selection: 'selected', workItems: [work],
    editorSelection: { stageId: work.stageId, workItemPath: work.path, visualStage: work.visualStage },
    stages: [{ id: work.stageId, number: 5, label: '模块实现' }, { id: 'global-baseline', number: 3, label: '技术方案' }] };
  const { get, mount, wait } = await createProjectView({});
  /** 按所选阶段返回两种不同预览，模拟服务端已有摘要和记录。 */
  async function callTool(name, args) {
    assert.equal(name, 'read_app_workshop_stage');
    if (args.stageId !== work.stageId) return { stageId: args.stageId, reviews: [], outputs: [] };
    return { stageId: work.stageId, workItemPath: work.path, visualStage: args.visualStage, reviews: [],
      summaries: [{ title: '设计摘要', text: '<b>纯文本</b>', items: ['状态一', '状态二'] }],
      records: [{ title: '设计清单', path: 'plans/design.json' }],
      outputs: [{ kind: 'markdown', title: '说明', html: '<p>方案</p>' },
        { kind: 'image', path: 'plans/fallback.png', imageData: 'data:image/png;base64,AAAA' }] };
  }
  mount({ callTool, snapshot, projectPath: 'project' });
  await wait();
  const outputs = get('workshop-outputs');
  assert.equal(outputs.children[0].children[1].textContent, '<b>纯文本</b>');
  assert.deepEqual(outputs.children[0].children[2].children.map(({ textContent }) => textContent), ['状态一', '状态二']);
  assert.equal(outputs.children[1].children[1].tag, 'img');
  assert.equal(outputs.children[1].children[0].textContent, '设计稿');
  assert.equal(outputs.children[2].children[1].innerHTML, '<p>方案</p>');
  assert.equal(outputs.children.length, 3);
  get('workshop-stages').children[1].children[0].listeners.get('click')();
  assert.equal(outputs.children.length, 0);
  await wait();
  assert.equal(outputs.children.length, 1);
  assert.equal(outputs.children[0].textContent, '该阶段暂无可预览的结果输出。');
});

test('V2 草图按视口比例展示，含正式图时默认折叠且拒绝无效坐标', async () => {
  for (const hasImage of [false, true]) {
    const work = { projectId: 'project', path: 'work/a.json', stageId: 'scene-production', title: '模块', visualStage: 'V2' };
    const snapshot = { current: work, selection: 'selected', workItems: [work],
      editorSelection: { stageId: work.stageId, workItemPath: work.path, visualStage: work.visualStage }, stages: [
      { id: work.stageId, label: '模块实现' }, { id: 'global-baseline', label: '技术方案' },
    ] };
    const { get, mount, wait } = await createProjectView({});
    /** 展示已登记区域，异常坐标不能进入 style。 */
    async function callTool(name, args) {
      if (args.stageId !== work.stageId) return { stageId: args.stageId, reviews: [], outputs: [] };
      return { stageId: work.stageId, workItemPath: work.path, visualStage: args.visualStage, reviews: [],
        outputs: hasImage ? [{ kind: 'image', title: '正式稿', imageData: 'data:image/png;base64,AAAA' }] : [],
        summaries: [{ title: '草图摘要', sketches: [{ title: '主界面', state: '入场', viewport: { width: 360, height: 720 },
          regions: [{ label: '<img src=x>', x: 10, y: 20, width: 40, height: 30 },
            { label: '越界', x: 90, y: 0, width: 20, height: 30 },
            { label: '注入', x: '0%;color:red', y: 0, width: 10, height: 10 }] },
          { title: '默认视口', regions: [{ label: '内容', x: 0, y: 0, width: 100, height: 100 }] }] }] };
    }
    mount({ callTool, snapshot, projectPath: 'project' });
    await wait();
    const outputs = get('workshop-outputs');
    const section = outputs.children[0].children[1];
    assert.equal(section.tag, 'details');
    assert.equal(section.open, !hasImage);
    assert.equal(section.children[0].textContent, '布局草图（2）');
    const canvas = section.children[1].children[2];
    assert.equal(canvas.style.aspectRatio, '360 / 720');
    assert.equal(canvas.style.maxWidth, '240px');
    assert.equal(canvas.children.length, 1);
    assert.equal(canvas.children[0].textContent, '<img src=x>');
    assert.deepEqual(canvas.children[0].style, { left: '10%', top: '20%', width: '40%', height: '30%' });
    assert.equal(section.children[2].children[1].style.aspectRatio, '4 / 3');
    get('workshop-stages').children[1].children[0].listeners.get('click')();
    assert.equal(outputs.children.length, 0);
    await wait();
    assert.equal(outputs.children[0].textContent, '该阶段暂无可预览的结果输出。');
  }
});

test('浏览器编辑器直达匹配的重置表单，加载时不执行预览或重置', async () => {
  for (const [stageId, resetMode, expected] of [
    ['foundation-engineering', 'stage', '重置阶段'],
    ['foundation-engineering', 'review', null],
    ['global-baseline', 'review', '重置审阅'],
  ]) {
    const work = { path: 'work.json', projectId: 'project', stageId, title: '工程',
      resetTargets: [{ id: stageId, label: '当前阶段' }] };
    const snapshot = { current: work, selection: 'selected', project: { path: 'project' },
      stages: [{ id: stageId, label: '当前阶段' }], workItems: [work] };
    const review = { id: 'review', workItemPath: work.path, title: '审阅', decision: 'APPROVED', resettable: true };
    const session = { scope: workshopEditorScope('ui://app-workshop/project-workshop.html', snapshot), snapshot };
    setWorkshopEditorSelection(session, { stageId, workItemPath: work.path, resetMode, reviewId: review.id });
    const { get, mount, wait } = await createProjectView({});
    const calls = [];
    mount({ snapshot: session.snapshot, projectPath: 'project',
      callTool: async (name) => { calls.push(name); return { stageId, reviews: [review] }; } });
    await wait();
    assert.equal(get('workshop-reset-panel').hidden, !expected);
    if (expected) {
      assert.equal(get('workshop-reset-title').textContent, expected);
      assert.equal(get('workshop-reset-options').hidden, resetMode === 'review');
      assert.equal(get('workshop-reset-confirm').hidden, true);
    }
    const reviewCard = get('workshop-preview-content').children[0];
    assert.equal(reviewCard.children.some(({ tag }) => tag === 'button'), stageId !== 'foundation-engineering');
    assert.deepEqual(calls, ['read_app_workshop_stage']);
    setWorkshopEditorSelection(session, { stageId, workItemPath: 'other.json', resetMode: 'stage' });
    assert.equal(session.snapshot.editorSelection.resetMode, undefined);
  }
});

test('阶段 4 展开历史时才请求已确认设计稿，分页不改变当前预览', async () => {
  const stageId = 'foundation-engineering';
  const work = { path: 'foundation.json', projectId: 'project', stageId, title: '工程' };
  const snapshot = { current: work, selection: 'selected', workItems: [work], stages: [
    { id: stageId, label: '基础工程' }, { id: 'global-baseline', label: '制作技术方案' },
  ] };
  const { get, mount, wait } = await createProjectView({});
  const requests = [];
  /** 返回当前稿和不同历史页，检验它们经各自的入口渲染。 */
  async function callTool(name, args) {
    assert.equal(name, 'read_app_workshop_stage');
    requests.push({ ...args });
    const page = args.designHistoryPage;
    const result = { stageId: args.stageId, reviews: [], outputs: [] };
    if (args.stageId !== stageId) return result;
    result.outputs.push({ category: 'stage4-design', kind: 'image',
      title: page ? `历史第 ${page} 张` : '当前待审稿', imageData: 'data:image/png;base64,AAAA' });
    if (page) result.designHistory = { page, total: 2 };
    return result;
  }
  mount({ callTool, projectPath: 'project', snapshot });
  await wait();
  const history = get('workshop-design-history');
  const historyStatus = get('workshop-design-history-status');
  assert.equal(history.hidden, false);
  assert.equal(history.open, false);
  assert.deepEqual(requests.map(({ designHistoryPage }) => designHistoryPage), [undefined]);
  history.open = true;
  history.listeners.get('toggle')();
  await wait();
  assert.equal(historyStatus.textContent, '第 1 张，共 2 张');
  assert.equal(get('workshop-design-history-prev').disabled, true);
  get('workshop-design-history-next').listeners.get('click')();
  await wait();
  assert.equal(historyStatus.textContent, '第 2 张，共 2 张');
  assert.equal(get('workshop-design-history-next').disabled, true);
  assert.equal(get('workshop-design-history-image').children[0].children[0].textContent, '历史第 2 张');
  assert.equal(get('workshop-design-outputs').children[0].children[0].textContent, '当前待审稿');
  assert.deepEqual(requests.map(({ designHistoryPage }) => designHistoryPage), [undefined, 1, 2]);
  get('workshop-stages').children[1].children[0].listeners.get('click')();
  await wait();
  assert.equal(history.hidden, true);
  assert.equal(history.open, false);
  assert.equal(get('workshop-design-history-image').children.length, 0);
});

test('编辑器严格区分阶段和审阅的重置令牌', async () => {
  const projectPath = 'project';
  const scope = workshopEditorScope('ui://app-workshop/project-workshop.html', { project: { path: projectPath } });
  const session = { scope, revision: 0 };
  /** 用独立模拟令牌隔离浏览器会话层的授权逻辑。 */
  const dispatch = async (tool) => ({ structuredContent: tool.includes('preview') ? { token: tool } : { reset: true } });
  const edit = (name, token) => callScopedWorkshopEditor(dispatch, name, { projectPath, token }, session);
  await edit('preview_app_workshop_reset');
  await assert.rejects(edit('apply_app_workshop_review_reset', 'preview_app_workshop_reset'), /范围/);
  await edit('preview_app_workshop_review_reset');
  await assert.rejects(edit('apply_app_workshop_reset', 'preview_app_workshop_reset'), /范围/);
  await edit('apply_app_workshop_review_reset', 'preview_app_workshop_review_reset');
  await edit('preview_app_workshop_reset');
  await edit('apply_app_workshop_reset', 'preview_app_workshop_reset');
  assert.equal(session.revision, 2);
});
