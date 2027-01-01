import assert from 'node:assert/strict';
import { createCardClient } from './workshop-card-client-fixture.mjs';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { appWorkshopResources, PROJECT_WORKSHOP_UI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { GAME_BALANCE_UI } from '../../skills/app-workflow-control/scripts/runtime/game-balance-tools.mjs';
import { V4_ASSET_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';

/** 在隔离宿主中执行真实卡片脚本，检查消息和控件交互。 */
async function panel(view = { columns: 4, rows: 3, atlasDataUrl: 'data:image/webp;base64,AQID',
  submitTool: 'submit_stage4_style_review' }, host = {}) {
  const nodes = new Map();
  const requests = [];
  let listener;

  /** 提供卡片使用的 DOM 与事件接口。 */
  function element() {
    const handlers = new Map();
    return {
      children: [], textContent: '', value: '', hidden: false, disabled: false, checked: false, dataset: {},
      style: { setProperty(name, value) { this[name] = value; } },
      get firstChild() { return this.children[0]; },
      classList: { toggle() {}, add() {} },
      setAttribute(name, value) { this[name] = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      dispatch(name, event) { handlers.get(name)?.(event); },
    };
  }

  /** 按标识复用固定元素。 */
  function getNode(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    URL, document: { getElementById: getNode, createElement: element },
    window: { parent, setTimeout() {}, clearTimeout() {}, setInterval() {}, addEventListener(_event, handler) { listener = handler; } },
  });
  // 内嵌测试执行正式共用客户端，独立卡仍直接与模拟宿主通信。
  if (host.hostCapabilities?.workshopDelivery) {
    runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/workshop-card-client.js', import.meta.url), 'utf8'), context);
  }
  // 让卡片运行共享图解代码，核对送审内容与当前选中项的实际绑定。
  runInContext(await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-visual.js', import.meta.url), 'utf8'), context);
  const [shell, progress, source] = await Promise.all([
    readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-review.html', import.meta.url), 'utf8'),
    readFile(new URL('../../skills/app-workflow-control/assets/stage4-art-progress.html', import.meta.url), 'utf8'),
    readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-source.html', import.meta.url), 'utf8'),
  ]);
  const html = shell
    .replace('<!-- STAGE4_ART_PROGRESS -->', () => progress)
    .replace('<!-- STAGE4_STYLE_SOURCE -->', () => source)
    .replace('<!-- WORKSHOP_REVIEW_MARKDOWN -->', () => `<script>
      /** 与宿主一致，只有已渲染的 Markdown 写入 HTML。 */
      function renderWorkshopReviewMarkdown(node, html, fallback) {
        if (typeof html === 'string') node.innerHTML = html;
        else node.textContent = fallback || '';
      }
    </script>`)
    .replace('/* STAGE4_STYLE_VIEW */ null', JSON.stringify(view));
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 向卡片发送宿主消息并等待异步回调。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await deliver({ id: requests.at(-1).id, result: host });
  return { getNode, requests, deliver, current: () => requests.at(-1),
    /** 模拟已挂载的 Codex 卡片交接组件。 */
    enableCardClient() { context.window.workshopCardClient = createCardClient(); } };
}

/** 按本地图集顺序构造完整风格预设。 */
function sample(overrides = {}) {
  return {
    title: '推荐游戏美术方向', reviewKind: 'global-style',
    projectPath: 'E:/projects/demo', workItemPath: '.work/items/foundation.json',
    reviewRef: { path: 'docs/visual-proposal.json' },
    referenceResearch: { entries: [{ label: '美术参考', summary: '交互提示靠近目标', source: 'docs/reference.md' }], missing: [] },
    recommendedId: 'style-2', reason: '适合本次探索玩法，角色与机关轮廓清晰。',
    presets: Array.from({ length: 12 }, (_, index) => ({
      id: `style-${index}`, label: `风格 ${index}`, description: `视觉特征 ${index}`,
      column: index % 4, row: Math.floor(index / 4),
    })),
    token: 'b'.repeat(32), decision: 'PENDING', ...overrides,
  };
}

/** App 审阅入口使用三列图集，快照仅下发实际推荐项。 */
const appView = { columns: 3, rows: 3, atlasDataUrl: 'data:image/webp;base64,BAUG',
  submitTool: 'submit_stage4_app_style_review' };

/** 推荐第六格以检查缩略图取自原始行列，而非当前数组下标。 */
function appSample(overrides = {}) {
  return sample({
    title: 'App 界面方向', recommendedId: 'app-style-5', reason: '突出任务状态。',
    presets: [{ id: 'app-style-5', label: '轻量风格', description: '减少装饰', column: 2, row: 1 }],
    recommendedPresentationId: 'task-form-list', presentationReason: '方便连续填写。',
    presentations: [{ id: 'task-form-list', label: '任务表单与列表', description: '围绕条目组织任务。' }],
    ...overrides,
  });
}

/** 使用宿主工具结果通知打开卡片。 */
async function open(instance, state = sample()) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
}

test('游戏风格方案前可搜索关键词或选择文档推理，搜索失败可重试', async () => {
  const instance = await panel();
  instance.enableCardClient();
  const source = { reviewKind: 'global-style', styleSourceChoice: true, token: 'b'.repeat(32),
    projectPath: 'E:/projects/demo', workItemPath: '.work/items/foundation.json', decision: 'PENDING' };
  instance.getNode('style-source-search').textContent = '搜索参考';
  instance.getNode('style-source-infer').textContent = '根据文档推理';
  await open(instance, source);
  assert.equal(instance.getNode('style-source').hidden, false);
  const branches = instance.getNode('style-source-map').children[0].children[1].children;
  assert.deepEqual(branches.map((branch) => branch.children[0].children[0].textContent), ['搜索参考', '根据文档推理']);
  instance.getNode('style-source-search').dispatch('click');
  assert.match(instance.getNode('style-source-status').textContent, /请输入/);
  instance.getNode('style-source-keywords').value = '  童话森林 手绘  ';
  instance.getNode('style-source-search').dispatch('click');
  const failed = instance.current();
  assert.equal(failed.method, 'ui/message');
  const prefix = '$app-creator-workshop:app-workflow-control 请按用户选择确定游戏画面风格。当前选择 ';
  assert.deepEqual(JSON.parse(failed.params.content[0].text.slice(prefix.length)), {
    action: 'stage4-style-source', projectPath: source.projectPath, workItemPath: source.workItemPath, keywords: '童话森林 手绘',
  });
  await instance.deliver({ id: failed.id, error: { message: '连接中断' } });
  assert.match(instance.getNode('style-source-status').textContent, /重试/);
  assert.equal(instance.getNode('style-source-search').disabled, false);
  instance.getNode('style-source-infer').dispatch('click');
  const infer = instance.current();
  assert.equal(JSON.parse(infer.params.content[0].text.slice(prefix.length)).keywords, '');
  await instance.deliver({ id: infer.id, result: {} });
  assert.equal(instance.getNode('style-source-infer').disabled, true);
  await open(instance, sample());
  assert.equal(instance.getNode('style-source').hidden, true);
  assert.equal(instance.getNode('review').hidden, false);
});

test('非游戏卡拒绝风格来源选择快照', async () => {
  const instance = await panel(appView);
  await open(instance, { reviewKind: 'global-style', styleSourceChoice: true, token: 'x',
    projectPath: 'E:/demo', workItemPath: 'foundation.json', decision: 'PENDING' });
  assert.equal(instance.getNode('style-source').hidden, true);
  assert.match(instance.getNode('connection').textContent, /无法读取风格方案/);
});

test('游戏仅展示和确认画法，不依赖界面或配色字段', async () => {
  const shell = await readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-review.html', import.meta.url), 'utf8');
  assert.match(shell, /\.style-image\s*\{[^}]*width:\s*min\(220px,\s*100%\)/);
  const instance = await panel();
  const state = sample();
  state.gameDisplay = { orientation: 'portrait', width: 1080, height: 1920, fitAxis: 'width', label: '竖屏 · 1080×1920 · 按宽适配' };
  await open(instance, state);
  assert.equal(instance.getNode('recommendation-title').textContent, '推荐画法');
  assert.match(instance.getNode('next-step').textContent, /阶段 2.*竖屏 · 1080×1920 · 按宽适配/);
  assert.match(instance.getNode('next-step').textContent, /相同的场景、物件和布局.*形体、边缘、明暗和配色/);
  assert.equal(instance.getNode('presentation-group').hidden, true);
  assert.equal(instance.getNode('style-map').hidden, true);
  const progress = instance.getNode('stage4-art-progress');
  assert.equal(progress.hidden, false);
  assert.deepEqual(progress.children[1].children.map((item) => item.children[0].textContent),
    ['确认画法', '比较三种美术方向', '专项美术设定', '合成画面定稿']);
  assert.equal(progress.children[1].children[0].children[1].textContent, '进行中');
  assert.equal(progress.children[1].children[2].children[1].textContent, '待进行');
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  assert.equal(instance.getNode('style-image').style.backgroundPosition, '66.66666666666667% 0%');
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage4_style_review');
  assert.equal(submitted.params.arguments.selectedId, 'style-2');
  await instance.deliver({ id: submitted.id, result: { structuredContent: {
    ...state, decision: 'APPROVED', selectedId: 'style-2',
    decisionRef: { path: 'reviews/style.json' },
  } } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(instance.current().method, 'ui/message');
});

test('游戏自定义风格直接展示方案原文并绑定确认', async () => {
  const instance = await panel();
  const state = sample({ recommendedId: 'custom', customDirectionDraft: '纸艺拼贴与墨色轮廓' });
  await open(instance, state);
  assert.equal(instance.getNode('recommended').textContent, '自定义方向');
  assert.equal(instance.getNode('style-description').textContent, '纸艺拼贴与墨色轮廓');
  const graph = instance.getNode('style-map');
  assert.equal(graph.hidden, false);
  assert.equal(graph.children[0].children[1].children[0].children[0].children[1].textContent, state.customDirectionDraft);
  const current = graph.children[0];
  instance.getNode('feedback').dispatch('input');
  assert.equal(graph.children[0], current, '输入意见不重建图解');
  assert.equal(instance.getNode('style-image').hidden, true);
  assert.equal(instance.getNode('approve').disabled, false);
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  const sent = instance.current().params.arguments;
  assert.equal(sent.selectedId, 'custom');
  assert.equal(sent.selectionDetails.customDirection, '纸艺拼贴与墨色轮廓');
});

test('推荐说明、预设说明和调研摘要显示安全渲染的 Markdown', async () => {
  const instance = await panel();
  const base = sample();
  const research = { entries: [{ label: '美术参考', summary: '**清晰**',
    summaryHtml: '<p><strong>清晰</strong></p>', source: 'docs/reference.md' }], missing: [] };
  await open(instance, { ...base, reason: '**轮廓**', reasonHtml: '<p><strong>轮廓</strong></p>',
    presets: base.presets.map((item) => ({ ...item, descriptionHtml: '<p>视觉特征</p>' })),
    referenceResearch: research });
  assert.equal(instance.getNode('reason').innerHTML, '<p><strong>轮廓</strong></p>');
  assert.equal(instance.getNode('style-description').innerHTML, '<p>视觉特征</p>');
  assert.equal(instance.getNode('research-entries').children[0].children[1].innerHTML, '<p><strong>清晰</strong></p>');
});

test('Codex 审阅资源保留确认表单，项目总览提供卡内审阅入口', async () => {
  for (const { uri, name } of appWorkshopResources) {
    // V4 正式资产的模型查看器由插件构建打包，源码测试不依赖生成文件。
    if (uri === V4_ASSET_UI.resourceUri) continue;
    const { contents: [html] } = await readAppWorkshopResource(uri, { codexPreview: true });
    if (uri === PROJECT_WORKSHOP_UI.resourceUri) {
      assert.match(html.text, /function mountWorkshopInlineReview/, name);
      continue;
    }
    assert.doesNotMatch(html.text, /function mountWorkshopInlineReview/, name);
    // V0 按有待决建议的范围生成独立按钮，不能提供绕过逐项选择的整卡批准。
    if (uri.endsWith('/v0-review.html')) {
      assert.match(html.text, /确认' \+ label \+ '建议/);
      assert.match(html.text, /submit_v0_review/);
      continue;
    }
    // 数值工作台是独立编辑器，保存模型与导出候选是它的实际操作。
    if (uri === GAME_BALANCE_UI.resourceUri) {
      assert.match(html.text, /id="save-model"[^>]*>保存模型/u, name);
      assert.match(html.text, /id="export"[^>]*>导出候选/u, name);
      continue;
    }
    assert.match(html.text, /<button\b(?=[^>]*\bid="(?:approve|finalize)")(?=[^>]*\btype="button")[^>]*>(?:确认|统一确认|最终确认)/, name);
  }
});

test('用户主动补查才发送联网请求，失败后可以重试', async () => {
  const instance = await panel();
  instance.enableCardClient();
  await open(instance);
  assert.equal(instance.getNode('research-online').disabled, false);
  instance.getNode('research-online').dispatch('click');
  const first = instance.current();
  assert.equal(first.method, 'ui/message');
  assert.match(first.params.content[0].text, /卡片按需联网.*stage4-online-reference/);
  assert.ok(first.params.content[0].text.includes('docs/visual-proposal.json'));
  assert.doesNotMatch(first.params.content[0].text, /"(?:presentationId|paletteId)"/);
  assert.match(first.params.content[0].text, /"styleId":"style-2"/);
  assert.doesNotMatch(first.params.content[0].text, /b{32}/);
  await instance.deliver({ id: first.id, error: { message: '暂时无法连接' } });
  assert.match(instance.getNode('notice').textContent, /重试/);
  assert.equal(instance.getNode('research-online').disabled, false);
  instance.getNode('research-online').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: {} });
  assert.match(instance.getNode('notice').textContent, /等待更新后的卡片/);
  assert.equal(instance.getNode('research-online').disabled, true);
  assert.equal(instance.getNode('approve').disabled, true);
  const count = instance.requests.length;
  instance.getNode('research-online').dispatch('click');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count);
});

test('本地资料有缺口时可请求补查或提交修改意见', async () => {
  const instance = await panel();
  const referenceResearch = { entries: [{ label: '已有依据', summary: '<img src=x>', source: 'docs/local.md' }], missing: ['受众', '美术参考'] };
  await open(instance, sample({ referenceResearch }));
  assert.equal(instance.getNode('research-entries').children[0].textContent, '已有依据：<img src=x>');
  assert.match(instance.getNode('research-missing').textContent, /受众、美术参考/);
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('research-online').disabled, false);
  const count = instance.requests.length;
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count);
  instance.getNode('feedback').value = '调整已选方向';
  instance.getNode('feedback').dispatch('input');
  assert.equal(instance.getNode('approve').disabled, false);
  assert.equal(instance.getNode('approve').textContent, '确认审阅');
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.equal(instance.current().params.arguments.feedback, '调整已选方向');
});

test('风格卡回执丢失后只交接同轮相同意见，拒绝错绑的修改说明', async () => {
  for (const mismatch of [{}, { feedback: '另一份意见' }, { reviewVersion: 'other' }]) {
    const ui = await panel(undefined, { hostCapabilities: { workshopDelivery: true } });
    const state = sample({ reviewVersion: 'style-round', reconnectKey: 'style-review', editorSession: 'child' });
    await open(ui, state);
    const note = ui.getNode('feedback');
    note.value = '降低场景饱和度';
    note.dispatch('input');
    ui.getNode('approve').dispatch('click');
    const submission = ui.current();
    await ui.deliver({ id: submission.id, error: { message: '连接超时' } });
    const read = ui.current();
    assert.equal(read.params.name, 'read_project_review_submission');
    const saved = { ...state, ...submission.params.arguments, decisionSource: 'panel',
      decisionRef: { path: 'reviews/style.json' },
      workshopContinuation: { projectPath: state.projectPath, workItemPath: state.workItemPath, requestId: 'original' }, ...mismatch };
    await ui.deliver({ id: read.id, result: { structuredContent: saved } });
    assert.equal(ui.requests.filter((call) => call.params?.name === 'submit_stage4_style_review').length, 1);
    if (Object.keys(mismatch).length) {
      assert.equal(ui.current(), read);
      assert.equal(note.value, '降低场景饱和度');
    } else {
      assert.equal(ui.current().method, 'workshop/deliver');
      assert.equal(ui.current().params.target.requestId, 'original');
    }
  }
});

test('错绑旧方案结果后保留输入并允许重试', async () => {
  const instance = await panel();
  await open(instance);
  instance.getNode('feedback').value = '降低场景饱和度';
  instance.getNode('feedback').dispatch('input');
  instance.getNode('approve').dispatch('click');
  const first = instance.current();
  assert.equal(first.params.arguments.decision, 'REJECTED');
  assert.equal(first.params.arguments.feedback, '降低场景饱和度');
  assert.equal(first.params.arguments.selectedId, undefined);
  const decisionRef = { path: 'reviews/style.json' };
  await instance.deliver({ id: first.id, result: { structuredContent: sample({
    decision: 'REJECTED', feedback: '降低场景饱和度', decisionRef,
    reviewRef: { path: 'docs/other-proposal.json' },
  }) } });
  assert.match(instance.getNode('notice').textContent, /不一致/);
  assert.equal(instance.getNode('feedback').value, '降低场景饱和度');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: { structuredContent: sample({
    decision: 'REJECTED', feedback: '降低场景饱和度', decisionRef,
  }) } });
  assert.match(instance.getNode('status').textContent, /等待调整/);
  assert.equal(instance.current().method, 'ui/message');
  await instance.deliver({ id: instance.current().id, error: { message: '交接失败' } });
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
});

test('无令牌重开已确认卡片，并保持已选风格', async () => {
  const instance = await panel();
  await open(instance, sample({
    token: undefined, decision: 'APPROVED', recommendedId: 'style-11', selectedId: 'style-11',
    decisionRef: { path: 'reviews/done.json' },
  }));
  assert.equal(instance.getNode('recommended').textContent, '风格 11');
  assert.equal(instance.getNode('approve').disabled, false);
  assert.equal(instance.getNode('research-online').disabled, true);
  instance.getNode('approve').dispatch('click');
  assert.match(instance.current().params.content[0].text, /审阅《推荐游戏美术方向》已确认/);
});

test('App 只展示一项推荐及界面策略，按原始图集坐标显示并仅确认一次', async () => {
  const shell = await readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-review.html', import.meta.url), 'utf8');
  assert.doesNotMatch(shell, /style-grid|presentation-options|palette|随机配色|custom-style|custom-direction|type="radio"|<select\b/i);
  assert.match(shell, /id="research-online"[^>]*>联网补充参考/);
  assert.deepEqual([...shell.matchAll(/<textarea id="([^"]+)"/g)].map((match) => match[1]), ['feedback']);
  const state = appSample();
  const instance = await panel(appView);
  await open(instance, state);
  const progress = instance.getNode('stage4-art-progress');
  assert.equal(progress.hidden, false);
  assert.deepEqual(progress.children[1].children.map((item) => item.children[0].textContent),
    ['确认视觉方向', '比较三张代表页草图', '专项美术设定', '合成画面定稿']);
  assert.equal(instance.getNode('recommendation-title').textContent, '推荐视觉风格');
  assert.equal(instance.getNode('recommended').textContent, state.presets[0].label);
  assert.equal(instance.getNode('reason').textContent, state.reason);
  assert.equal(instance.getNode('style-description').textContent, state.presets[0].description);
  const image = instance.getNode('style-image');
  assert.equal(image.hidden, false);
  assert.equal(image.style.backgroundImage, 'url("data:image/webp;base64,BAUG")');
  assert.equal(image.style.backgroundSize, '300% 300%');
  assert.equal(image.style.backgroundPosition, '100% 50%');
  assert.equal(instance.getNode('presentation-group').hidden, false);
  assert.equal(instance.getNode('recommended-presentation').textContent, state.presentations[0].label);
  assert.equal(instance.getNode('presentation-description').textContent, state.presentations[0].description);
  assert.equal(instance.getNode('presentation-reason').textContent, state.presentationReason);
  assert.equal(instance.getNode('presentation-map').children[0].children[1].children.length, 3);
  assert.match(instance.getNode('next-step').textContent, /三张完整页面草图.*配色、光影和氛围/);
  const approve = instance.getNode('approve');
  assert.equal(approve.textContent, '确认视觉方向');
  approve.dispatch('click');
  const submitted = instance.current();
  approve.dispatch('click');
  assert.equal(instance.current(), submitted);
  assert.equal(submitted.params.name, appView.submitTool);
  assert.deepEqual({ ...submitted.params.arguments }, { token: state.token, decision: 'APPROVED', selectedId: state.recommendedId });
  await instance.deliver({ id: submitted.id, result: { structuredContent: {
    ...state, ...submitted.params.arguments, decisionRef: { path: 'reviews/app-style.json' },
  } } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  const notice = instance.current();
  assert.equal(notice.method, 'ui/message');
  assert.match(notice.params.content[0].text, /审阅《App 界面方向》已确认/);
  await instance.deliver({ id: notice.id, result: {} });
  approve.dispatch('click');
  assert.equal(instance.current(), notice);
  assert.equal(approve.hidden, true);
});

test('App 拒绝无效图集、额外候选、缺失策略、自定义空白或错配工具', async () => {
  const { presets, presentations } = appSample();
  for (const fields of [
    { presets: [{ ...presets[0], column: 3 }] }, { presets: [{ ...presets[0], row: -1 }] },
    { presets: [...presets, { ...presets[0], id: 'other', row: 0 }] }, { presets: [] },
    { presentations: [] }, { presentations: [...presentations, { ...presentations[0], id: 'other' }] },
    { recommendedPresentationId: 'other' }, { presentationReason: ' ' }, { recommendedId: 'other' },
    { recommendedId: 'custom', presets: [], customDirectionDraft: ' ' },
    { recommendedId: 'custom', customDirectionDraft: '方向' },
  ]) {
    const invalid = await panel(appView);
    await open(invalid, appSample(fields));
    assert.match(invalid.getNode('connection').textContent, /无法读取风格方案/, JSON.stringify(fields));
  }
  const invalidTool = await panel({ ...appView, submitTool: 'submit_stage4_style_review' });
  await open(invalidTool, appSample());
  assert.match(invalidTool.getNode('connection').textContent, /无法读取风格方案/);
});

test('联网画法支持推荐，拒绝危险来源和不一致的确认快照', async () => {
  const onlineStyles = [{ id: 'online-ink', label: '水墨', description: '水墨轮廓',
    references: [{ label: '来源', url: 'https://example.org/ink', purpose: '借鉴墨线' }] }];
  const recommended = sample({ onlineStyles, recommendedId: 'online-ink' });
  const instance = await panel();
  await open(instance, recommended);
  assert.equal(instance.getNode('recommended').textContent, '水墨');
  const source = instance.getNode('style-references').children[0];
  assert.equal(source.children[0].textContent, '来源');
  assert.equal(source.children[0].href, 'https://example.org/ink');
  assert.equal(source.children[1].textContent, '：借鉴墨线');
  let prevented = false;
  source.children[0].dispatch('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  const openLink = instance.current();
  assert.equal(openLink.method, 'ui/open-link');
  assert.equal(openLink.params.url, 'https://example.org/ink');
  await instance.deliver({ id: openLink.id, result: {} });
  instance.getNode('approve').dispatch('click');
  const sent = instance.current();
  const changed = [{ ...onlineStyles[0], references: [{ ...onlineStyles[0].references[0], purpose: '替换了来源用途' }] }];
  await instance.deliver({ id: sent.id, result: { structuredContent: { ...recommended, onlineStyles: changed,
    decision: 'APPROVED', selectedId: 'online-ink',
    decisionRef: { path: 'reviews/online.json' } } } });
  assert.match(instance.getNode('notice').textContent, /不一致/);
  for (const url of ['javascript:alert(1)', 'https://user:pass@example.org/']) {
    const invalid = await panel();
    await open(invalid, sample({ onlineStyles: [{ ...onlineStyles[0], references: [{ ...onlineStyles[0].references[0], url }] }] }));
    assert.match(invalid.getNode('connection').textContent, /无法读取风格方案/);
  }
});

test('本机编辑器使用浏览器打开风格参考', async () => {
  const instance = await panel(undefined, { hostInfo: { name: 'App 制作工坊' } });
  const onlineStyles = [{ id: 'online-ink', label: '水墨', description: '水墨轮廓',
    references: [{ label: '来源', url: 'https://example.org/ink', purpose: '借鉴墨线' }] }];
  await open(instance, sample({ onlineStyles, recommendedId: 'online-ink' }));
  const count = instance.requests.length;
  let prevented = false;
  instance.getNode('style-references').children[0].children[0].dispatch('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(instance.requests.length, count);
});

test('App 只提交已展示的自定义原文，拒绝方向、策略或标识被替换的回执', async () => {
  const state = appSample({ recommendedId: 'custom', presets: [], customDirectionDraft: '纸艺拼贴\n保留清晰文字' });
  const instance = await panel(appView);
  await open(instance, state);
  assert.equal(instance.getNode('style-image').hidden, true);
  assert.equal(instance.getNode('style-description').textContent, state.customDirectionDraft);
  const decisionRef = { path: 'reviews/app-style.json' };
  for (const changed of [
    { selectedId: 'other' }, { presentationReason: '另一份依据' },
    { selectionDetails: { customDirection: '另一份描述' } },
    { customDirectionDraft: '替换原文', selectionDetails: { customDirection: '替换原文' } },
  ]) {
    instance.getNode('approve').dispatch('click');
    const sent = instance.current();
    assert.equal(sent.params.arguments.selectedId, 'custom');
    assert.equal(sent.params.arguments.selectionDetails.customDirection, state.customDirectionDraft);
    await instance.deliver({ id: sent.id, result: { structuredContent: { ...state, ...sent.params.arguments, decisionRef, ...changed } } });
    assert.match(instance.getNode('notice').textContent, /不一致/);
    assert.equal(instance.current(), sent);
  }
  instance.getNode('approve').dispatch('click');
  const sent = instance.current();
  await instance.deliver({ id: sent.id, result: { structuredContent: { ...state, ...sent.params.arguments, decisionRef } } });
  assert.equal(instance.current().method, 'ui/message');
});

test('App 调研有缺口时允许反馈，退回只发送意见且不并发补查', async () => {
  const instance = await panel(appView);
  instance.enableCardClient();
  const state = appSample({ referenceResearch: { entries: [], missing: ['受众'] } });
  await open(instance, state);
  assert.equal(instance.getNode('research').open, true);
  assert.equal(instance.getNode('approve').disabled, true);
  const note = instance.getNode('feedback');
  note.value = '  突出提交入口  ';
  note.dispatch('input');
  assert.equal(instance.getNode('approve').textContent, '提交修改意见');
  assert.equal(instance.getNode('approve').disabled, false);
  assert.equal(instance.getNode('research-online').disabled, true);
  const count = instance.requests.length;
  instance.getNode('research-online').dispatch('click');
  assert.equal(instance.requests.length, count);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.name, appView.submitTool);
  assert.deepEqual({ ...instance.current().params.arguments }, { token: state.token, decision: 'REJECTED', feedback: '突出提交入口' });
});

test('App 补查只携带当前推荐和方案引用，不发送界面策略、配色或令牌', async () => {
  for (const state of [appSample(), appSample({ recommendedId: 'custom', presets: [], customDirectionDraft: '纸艺拼贴' })]) {
    const instance = await panel(appView);
    instance.enableCardClient();
    await open(instance, state);
    instance.getNode('research-online').dispatch('click');
    const sent = instance.current();
    assert.equal(sent.method, 'ui/message');
    const text = sent.params.content[0].text;
    assert.match(text, /卡片按需联网.*stage4-online-reference/);
    assert.deepEqual(JSON.parse(text.slice(text.indexOf('{'))), {
      action: 'stage4-online-reference', projectPath: state.projectPath, workItemPath: state.workItemPath,
      proposalPath: state.reviewRef.path, styleId: state.recommendedId,
      ...(state.customDirectionDraft ? { customDirection: state.customDirectionDraft } : {}),
    });
    await instance.deliver({ id: sent.id, result: {} });
    instance.getNode('research-online').dispatch('click');
    instance.getNode('approve').dispatch('click');
    assert.equal(instance.current(), sent);
  }
});
