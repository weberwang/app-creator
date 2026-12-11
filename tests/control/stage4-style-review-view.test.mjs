import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { appWorkshopResources, PROJECT_WORKSHOP_UI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { GAME_BALANCE_UI } from '../../skills/app-workflow-control/scripts/runtime/game-balance-tools.mjs';
import { V4_ASSET_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';

/** 在隔离宿主中执行真实卡片脚本，检查消息和控件交互。 */
async function panel(view = { columns: 4, rows: 3, atlasDataUrl: 'data:image/webp;base64,AQID',
  submitTool: 'submit_stage4_style_review' }) {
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
    window: { parent, setTimeout() {}, clearTimeout() {}, addEventListener(_event, handler) { listener = handler; } },
  });
  const [shell, tabs] = await Promise.all([
    readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-review.html', import.meta.url), 'utf8'),
    readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-tabs.js', import.meta.url), 'utf8'),
  ]);
  const html = shell.replace('<!-- WORKSHOP_REVIEW_TABS -->', () => `<script>${tabs}</script>`)
    .replace('<!-- WORKSHOP_REVIEW_MARKDOWN -->', () => `<script>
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
  await deliver({ id: requests.at(-1).id, result: {} });
  return { getNode, requests, deliver, current: () => requests.at(-1),
    enableNativeHandoff() { context.window.workshopOrcaNative = true; } };
}

/** 按本地图集顺序构造完整风格预设。 */
function sample(overrides = {}) {
  return {
    title: '推荐游戏美术方向', reviewKind: 'global-style',
    projectPath: 'E:/projects/demo', workItemPath: '.work/items/foundation.json',
    reviewRef: { path: 'docs/visual-proposal.json', sha256: 'a'.repeat(64) },
    referenceResearch: { entries: [{ label: '美术参考', summary: '交互提示靠近目标', source: 'docs/reference.md' }], missing: [] },
    recommendedId: 'style-2', reason: '适合本次探索玩法，角色与机关轮廓清晰。',
    presentationLabel: '玩法界面', presentationReason: '在场景中操作。', recommendedPresentationId: 'world',
    presentations: [{ id: 'world', label: '世界交互', description: '贴近场景操作' },
      { id: 'board', label: '棋盘交互', description: '在棋盘上操作' }],
    recommendedPaletteId: 'palette-1', paletteReason: '适合当前画面。',
    palettes: [
      { id: 'palette-1', label: '柔和色', description: '柔和色彩', colors: {
        background: '#112233', surface: '#223344', text: '#ffffff', primary: '#345678', onPrimary: '#ffffff', accent: '#d0b035',
      } },
      { id: 'palette-2', label: '明快色', description: '明快色彩', colors: {
        background: '#f6f6f6', surface: '#ffffff', text: '#111111', primary: '#226699', onPrimary: '#ffffff', accent: '#bb6622',
      } },
    ],
    presets: Array.from({ length: 12 }, (_, index) => ({
      id: `style-${index}`, label: `风格 ${index}`, description: `视觉特征 ${index}`,
      column: index % 4, row: Math.floor(index / 4),
    })),
    token: 'b'.repeat(32), decision: 'PENDING', ...overrides,
  };
}

/** 使用宿主工具结果通知打开卡片。 */
async function open(instance, state = sample()) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
}

test('内置画法和配色仅可选择，旧预设操作不进入整卡，自定义配色仍可移除', async () => {
  const instance = await panel();
  const token = 'b'.repeat(32);
  const base = sample();
  const generated = { ...base.palettes[1], id: 'ai-river-blue', label: '自定义河岸蓝', styleId: 'style-2' };
  const stale = [
    { id: 'style:style-5', label: '风格 5', operation: 'delete' },
    { id: 'palette:palette-2', label: '明快色', operation: 'delete' },
  ];
  await open(instance, { ...base, palettes: [...base.palettes, generated], tabReview: { token, edits: stale } });
  assert.equal(instance.getNode('style-group').hidden, false);
  assert.equal(instance.getNode('palette-group').hidden, true);
  assert.equal(instance.getNode('style-grid').children[5].children.length, 1);
  assert.equal(instance.getNode('approve').disabled, false);

  instance.getNode('group-tabs').children[2].dispatch('click');
  assert.equal(instance.getNode('style-group').hidden, true);
  assert.equal(instance.getNode('palette-group').hidden, false);
  const paletteGrid = instance.getNode('palette-grid');
  assert.equal(paletteGrid.children[2].children.length, 1);
  paletteGrid.children[2].firstChild.firstChild.dispatch('change');
  assert.equal(instance.getNode('summary-palette').textContent, '明快色');
  assert.equal(paletteGrid.children[0].children[1].children[0].textContent, '编辑');
  paletteGrid.children[0].children[1].children[1].dispatch('click');
  assert.equal(instance.current().params.arguments.id, 'palette:ai-river-blue');
  const paletteDelete = { id: 'palette:ai-river-blue', label: '自定义河岸蓝', operation: 'delete' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [paletteDelete] } } });
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.equal(instance.current().params.arguments.feedback, '删除「自定义河岸蓝」[palette:ai-river-blue]');
});

test('展示推荐及所有图片预设，确认选择后自动交接', async () => {
  const instance = await panel();
  await open(instance);
  assert.equal(instance.getNode('research-entries').children[0].textContent, '美术参考：交互提示靠近目标');
  assert.equal(instance.requests.filter((item) => item.method === 'ui/message').length, 0);
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  assert.match(instance.getNode('reason').textContent, /探索玩法/);
  const grid = instance.getNode('style-grid');
  assert.equal(grid.children.length, 12);
  assert.equal(grid.children[2].firstChild.firstChild.checked, true);
  const picture = grid.children[6].firstChild.children[1].children[0];
  assert.equal(grid.style['--style-atlas'], 'url("data:image/webp;base64,AQID")');
  assert.equal(grid.style['--style-atlas-size'], '400% 300%');
  assert.equal(picture.style.backgroundPosition, '66.66666666666667% 50%');
  grid.children[6].firstChild.firstChild.dispatch('change');
  const palettes = instance.getNode('palette-grid');
  palettes.children[1].firstChild.firstChild.dispatch('change');
  assert.equal(grid.children[6].firstChild.firstChild.checked, true);
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage4_style_review');
  assert.equal(submitted.params.arguments.selectedId, 'style-6:world:palette-2');
  const count = instance.requests.length;
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count);
  const decisionRef = { path: 'reviews/style.json', sha256: 'c'.repeat(64) };
  await instance.deliver({ id: submitted.id, result: { structuredContent: sample({
    decision: 'APPROVED', selectedId: 'style-6', selectedPresentationId: 'world', selectedPaletteId: 'palette-2', decisionRef,
  }) } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(grid.children[6].firstChild.firstChild.disabled, true);
  assert.equal(instance.requests.length, count + 1);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /审阅《推荐游戏美术方向》已确认/);
  await instance.deliver({ id: instance.current().id, result: {} });
  assert.equal(instance.getNode('approve').hidden, true);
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
  assert.equal(instance.getNode('style-grid').children[0].firstChild.children[3].innerHTML, '<p>视觉特征</p>');
  assert.equal(instance.getNode('research-entries').children[0].children[1].innerHTML, '<p><strong>清晰</strong></p>');
});

test('Codex 审阅资源保留确认表单，项目总览继续使用预览层', async () => {
  for (const { uri, name } of appWorkshopResources) {
    // V4 正式资产的模型查看器由插件构建打包，源码测试不依赖生成文件。
    if (uri === V4_ASSET_UI.resourceUri) continue;
    const { contents: [html] } = await readAppWorkshopResource(uri, { codexPreview: true });
    if (uri === PROJECT_WORKSHOP_UI.resourceUri) {
      assert.match(html.text, /workshop-editor-preview-/, name);
      continue;
    }
    assert.doesNotMatch(html.text, /workshop-editor-preview-/, name);
    // 数值工作台是独立编辑器，保存模型与导出候选是它的实际操作。
    if (uri === GAME_BALANCE_UI.resourceUri) {
      assert.match(html.text, /id="save-model"[^>]*>保存模型/u, name);
      assert.match(html.text, /id="export"[^>]*>导出候选/u, name);
      continue;
    }
    assert.match(html.text, /<button\b(?=[^>]*\bid="(?:approve|finalize)")(?=[^>]*\btype="button")[^>]*>(?:确认|统一确认|最终确认)/, name);
  }
});

test('玩法界面按三项职责展示，配色筛选保留选中值并在最终确认提交三项', async () => {
  const instance = await panel();
  const state = sample({
    recommendedPresentationId: 'screen-hud',
    presentations: [
      { id: 'screen-hud', label: '常驻 HUD', description: '状态在屏幕边缘' },
      { id: 'world-interaction', label: '世界内线索与物件', description: '状态靠近物件' },
    ],
  });
  state.palettes[0].groupId = 'dark';
  state.palettes[1].groupId = 'light';
  await open(instance, state);
  const card = instance.getNode('presentation-options').children[0].children[1];
  assert.deepEqual(card.children[2].children.map(({ children }) => children[0].textContent), ['操作入口', '关键信息', '结果反馈']);
  assert.equal(instance.getNode('summary-presentation').textContent, '常驻 HUD');
  instance.getNode('presentation-options').children[1].firstChild.dispatch('change');
  const filter = instance.getNode('palette-filter');
  filter.value = 'light';
  filter.dispatch('change');
  const palettes = instance.getNode('palette-grid');
  assert.equal(palettes.children[0].hidden, true);
  assert.equal(palettes.children[0].firstChild.firstChild.checked, true);
  assert.equal(palettes.children[1].hidden, false);
  assert.equal(instance.getNode('palette-count').textContent, '1 套配色');
  palettes.children[1].firstChild.firstChild.dispatch('change');
  assert.equal(instance.getNode('summary-palette').textContent, '明快色');
  assert.equal(instance.getNode('summary-presentation').textContent, '世界内线索与物件');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.selectedId, 'style-2:world-interaction:palette-2');
});

test('用户主动补查才发送联网请求，失败后可以重试', async () => {
  const instance = await panel();
  instance.enableNativeHandoff();
  await open(instance);
  assert.equal(instance.getNode('style-research-action').hidden, false);
  assert.equal(instance.getNode('style-research-action').children[0], instance.getNode('research-online'));
  instance.getNode('presentation-options').children[1].firstChild.dispatch('change');
  instance.getNode('custom-style').dispatch('change');
  instance.getNode('custom-direction').value = '水彩剪纸';
  instance.getNode('custom-direction').dispatch('input');
  instance.getNode('research-online').dispatch('click');
  const first = instance.current();
  assert.equal(first.method, 'ui/message');
  assert.match(first.params.content[0].text, /卡片按需联网.*stage4-online-reference/);
  assert.match(first.params.content[0].text, /"proposalSha256":"a{64}"/);
  assert.match(first.params.content[0].text, /"presentationId":"board"/);
  assert.match(first.params.content[0].text, /"customDirection":"水彩剪纸"/);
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
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.equal(instance.current().params.arguments.feedback, '调整已选方向');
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
  const decisionRef = { path: 'reviews/style.json', sha256: 'c'.repeat(64) };
  await instance.deliver({ id: first.id, result: { structuredContent: sample({
    decision: 'REJECTED', feedback: '降低场景饱和度', decisionRef,
    reviewRef: { path: 'docs/visual-proposal.json', sha256: 'd'.repeat(64) },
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
    token: undefined, decision: 'APPROVED', selectedId: 'style-11', selectedPresentationId: 'world', selectedPaletteId: 'palette-2',
    decisionRef: { path: 'reviews/done.json', sha256: 'e'.repeat(64) },
  }));
  assert.equal(instance.getNode('style-grid').children[11].firstChild.firstChild.checked, true);
  assert.equal(instance.getNode('approve').disabled, false);
  assert.equal(instance.getNode('palette-grid').children[1].firstChild.firstChild.checked, true);
  assert.equal(instance.getNode('random-palette').disabled, true);
  instance.getNode('approve').dispatch('click');
  assert.match(instance.current().params.content[0].text, /审阅《推荐游戏美术方向》已确认/);
});

test('App 卡片使用三列图集显示九种预设并提交到对应工具', async () => {
  const view = { columns: 3, rows: 3, atlasDataUrl: 'data:image/webp;base64,BAUG',
    submitTool: 'submit_stage4_app_style_review' };
  const presets = Array.from({ length: 9 }, (_, index) => ({
    id: `app-style-${index}`, label: `App 风格 ${index}`, description: `界面特征 ${index}`,
    column: index % 3, row: Math.floor(index / 3),
    useCases: ['页面'], visual: { layout: '清楚展示内容' },
  }));
  const state = sample({ title: 'App 界面方向', recommendedId: 'app-style-2', presentationLabel: '核心任务承载方式', presets });
  const instance = await panel(view);
  await open(instance, state);
  assert.equal(instance.getNode('style-research-action').hidden, true);
  const grid = instance.getNode('style-grid');
  assert.equal(grid.children.length, 9);
  assert.equal(grid.style['--style-atlas'], 'url("data:image/webp;base64,BAUG")');
  assert.equal(grid.style['--style-atlas-size'], '300% 300%');
  assert.equal(grid.children[5].firstChild.children[1].children[0].style.backgroundPosition, '100% 50%');
  assert.equal(grid.children[8].firstChild.children[1].children[0].style.backgroundPosition, '100% 100%');
  grid.children[5].firstChild.firstChild.dispatch('change');
  instance.getNode('presentation-options').children[1].firstChild.dispatch('change');
  assert.equal(grid.children[5].firstChild.firstChild.checked, true);
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage4_app_style_review');
  assert.equal(submitted.params.arguments.selectedId, 'app-style-5:board:palette-1');
  await instance.deliver({ id: submitted.id, result: { structuredContent: {
    ...state, decision: 'APPROVED', selectedId: 'app-style-5', selectedPresentationId: 'board', selectedPaletteId: 'palette-1',
    decisionRef: { path: 'reviews/app-style.json', sha256: 'f'.repeat(64) },
  } } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /审阅《App 界面方向》已确认/);
});

test('App 卡片拒绝重复图集位置及不匹配的提交工具', async () => {
  const view = { columns: 3, rows: 3, atlasDataUrl: 'data:image/webp;base64,BAUG',
    submitTool: 'submit_stage4_app_style_review' };
  const presets = Array.from({ length: 9 }, (_, index) => ({
    id: `app-style-${index}`, label: `风格 ${index}`, description: '页面展示',
    column: index % 3, row: Math.floor(index / 3),
  }));
  presets[8].column = presets[7].column;
  const invalidLayout = await panel(view);
  await open(invalidLayout, sample({ recommendedId: 'app-style-2', presets }));
  assert.match(invalidLayout.getNode('connection').textContent, /无法读取风格方案/);
  const invalidTool = await panel({ ...view, submitTool: 'submit_stage4_style_review' });
  await open(invalidTool, sample({ recommendedId: 'app-style-2', presets }));
  assert.match(invalidTool.getNode('connection').textContent, /无法读取风格方案/);
});

test('AI 候选只在所属风格显示，切换后回到可用的推荐配色', async () => {
  const base = sample();
  const candidate = { ...base.palettes[1], id: 'ai-1', label: '新配色', styleId: 'style-6' };
  const instance = await panel();
  await open(instance, sample({ palettes: [...base.palettes, candidate],
    previewChoice: { styleId: 'style-6', paletteId: 'ai-1' } }));
  assert.equal(instance.getNode('style-grid').children[6].firstChild.firstChild.checked, true);
  assert.equal(instance.getNode('palette-grid').children.length, 3);
  assert.equal(instance.getNode('palette-grid').children[0].firstChild.firstChild.checked, true);
  assert.equal(instance.getNode('recommended-palette').textContent, '柔和色');
  instance.getNode('style-grid').children[4].firstChild.firstChild.dispatch('change');
  assert.equal(instance.getNode('palette-grid').children.length, 2);
  assert.equal(instance.getNode('palette-grid').children[0].firstChild.firstChild.checked, true);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.selectedId, 'style-4:world:palette-1');
});

test('游戏配色优先展示当前画法的新增候选，筛选与切换保留各组选项', async () => {
  const base = sample();
  base.palettes[0].groupId = 'dark';
  base.palettes[1].groupId = 'light';
  const first = { ...base.palettes[1], id: 'ai-first', styleId: 'style-2' };
  const second = { ...base.palettes[1], id: 'ai-second', styleId: 'style-2' };
  const other = { ...base.palettes[1], id: 'ai-other', styleId: 'style-3' };
  const instance = await panel();
  await open(instance, { ...base, palettes: [...base.palettes, first, second, other] });
  const grid = instance.getNode('palette-grid');
  const ids = () => grid.children.map((card) => card.firstChild.firstChild.value);
  assert.deepEqual(ids(), ['ai-first', 'ai-second', 'palette-1', 'palette-2']);
  const filter = instance.getNode('palette-filter');
  filter.value = 'light';
  filter.dispatch('change');
  assert.deepEqual(grid.children.map((card) => card.hidden), [true, true, true, false]);
  filter.value = 'custom';
  filter.dispatch('change');
  assert.deepEqual(grid.children.map((card) => card.hidden), [false, false, true, true]);
  instance.getNode('style-grid').children[3].firstChild.firstChild.dispatch('change');
  assert.deepEqual(ids(), ['ai-other', 'palette-1', 'palette-2']);
  assert.equal(filter.value, 'custom');
});

test('联网画法保留来源，可选择、生成配色并确认，重开后保持选择', async () => {
  const instance = await panel();
  const base = sample();
  const onlineStyles = [{ id: 'online-woodcut', label: '木刻探险', description: '粗刻边缘与平涂阴影',
    references: [{ label: '木刻媒介参考', url: 'https://example.org/woodcut', purpose: '借鉴刻线和边缘' }] }];
  const generated = { ...base.palettes[1], id: 'ai-woodcut', label: '木刻秋色', styleId: 'online-woodcut' };
  const state = sample({ onlineStyles, palettes: [...base.palettes, generated] });
  await open(instance, state);
  assert.equal(instance.getNode('research-online').textContent, '联网找画法与参考');
  assert.equal(instance.getNode('random-palette').textContent, '按当前画法生成配色');
  const card = instance.getNode('style-grid').children[0];
  assert.equal(card.firstChild.firstChild.value, 'online-woodcut');
  assert.equal(instance.getNode('style-grid').children[1].firstChild.firstChild.value, 'style-0');
  assert.equal(card.children[1].children[0].children[0].textContent, '木刻媒介参考');
  assert.equal(card.children[1].children[0].children[1].textContent, '：借鉴刻线和边缘');
  assert.equal(card.children[1].children[0].children[0].href, 'https://example.org/woodcut');
  let prevented = false;
  card.children[1].children[0].children[0].dispatch('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(instance.current().method, 'ui/open-link');
  assert.equal(instance.current().params.url, 'https://example.org/woodcut');
  await instance.deliver({ id: instance.current().id, result: {} });
  card.children[1].children[0].children[0].dispatch('click', { preventDefault() {} });
  await instance.deliver({ id: instance.current().id, result: { isError: true } });
  assert.match(instance.getNode('notice').textContent, /无法打开参考来源/);
  card.firstChild.firstChild.dispatch('change');
  assert.equal(instance.getNode('summary-style').textContent, '木刻探险');
  assert.equal(instance.getNode('palette-grid').children.length, 3);
  assert.equal(instance.getNode('palette-grid').children[0].firstChild.firstChild.value, 'ai-woodcut');
  instance.getNode('palette-grid').children[0].firstChild.firstChild.dispatch('change');
  instance.enableNativeHandoff();
  const link = card.children[1].children[0].children[0];
  prevented = false;
  link.dispatch('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
  instance.getNode('random-palette').dispatch('click');
  const request = instance.current();
  assert.match(request.params.content[0].text, /新增两到三套 AI 配色/);
  assert.match(request.params.content[0].text, /"styleId":"online-woodcut"/);
  await instance.deliver({ id: request.id, error: { message: '临时失败' } });
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.arguments.selectedId, 'online-woodcut:world:ai-woodcut');
  const approved = { ...state, decision: 'APPROVED', selectedId: 'online-woodcut', selectedPresentationId: 'world',
    selectedPaletteId: 'ai-woodcut', decisionRef: { path: 'reviews/online.json', sha256: 'c'.repeat(64) } };
  await instance.deliver({ id: submitted.id, result: { structuredContent: approved } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  const reopened = await panel();
  await open(reopened, { ...approved, token: undefined });
  assert.equal(reopened.getNode('style-grid').children[0].firstChild.firstChild.checked, true);
  assert.equal(reopened.getNode('summary-style').textContent, '木刻探险');
  assert.equal(reopened.getNode('palette-grid').children[0].firstChild.firstChild.checked, true);
});

test('联网画法支持推荐，拒绝危险来源和不一致的确认快照', async () => {
  const onlineStyles = [{ id: 'online-ink', label: '水墨', description: '水墨轮廓',
    references: [{ label: '来源', url: 'https://example.org/ink', purpose: '借鉴墨线' }] }];
  const recommended = sample({ onlineStyles, recommendedId: 'online-ink' });
  const instance = await panel();
  await open(instance, recommended);
  assert.equal(instance.getNode('recommended').textContent, '水墨');
  instance.getNode('approve').dispatch('click');
  const sent = instance.current();
  const changed = [{ ...onlineStyles[0], references: [{ ...onlineStyles[0].references[0], purpose: '替换了来源用途' }] }];
  await instance.deliver({ id: sent.id, result: { structuredContent: { ...recommended, onlineStyles: changed,
    decision: 'APPROVED', selectedId: 'online-ink', selectedPresentationId: 'world', selectedPaletteId: 'palette-1',
    decisionRef: { path: 'reviews/online.json', sha256: 'c'.repeat(64) } } } });
  assert.match(instance.getNode('notice').textContent, /不一致/);
  for (const url of ['javascript:alert(1)', 'https://user:pass@example.org/']) {
    const invalid = await panel();
    await open(invalid, sample({ onlineStyles: [{ ...onlineStyles[0], references: [{ ...onlineStyles[0].references[0], url }] }] }));
    assert.match(invalid.getNode('connection').textContent, /无法读取风格方案/);
  }
});

test('随机配色发送当前项目和选择，失败可重试且成功后防止重复请求', async () => {
  const instance = await panel();
  instance.enableNativeHandoff();
  await open(instance);
  instance.getNode('style-grid').children[5].firstChild.firstChild.dispatch('change');
  instance.getNode('palette-grid').children[1].firstChild.firstChild.dispatch('change');
  instance.getNode('random-palette').dispatch('click');
  const first = instance.current();
  assert.equal(first.method, 'ui/message');
  const text = first.params.content[0].text;
  assert.match(text, /app-workflow-control.*show_stage4_style_review/);
  assert.match(text, /"styleId":"style-5"/);
  assert.match(text, /"paletteId":"palette-2"/);
  assert.match(text, /"projectPath":"E:\/projects\/demo"/);
  assert.match(text, /"proposalSha256":"a{64}"/);
  assert.doesNotMatch(text, /b{32}/);
  await instance.deliver({ id: first.id, error: { message: '暂时无法连接' } });
  assert.match(instance.getNode('notice').textContent, /重试/);
  assert.equal(instance.getNode('random-palette').disabled, false);
  instance.getNode('random-palette').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: {} });
  assert.match(instance.getNode('notice').textContent, /等待更新/);
  assert.equal(instance.getNode('random-palette').disabled, true);
  const count = instance.requests.length;
  instance.getNode('random-palette').dispatch('click');
  assert.equal(instance.requests.length, count);
});

test('拒绝无效色值和跨风格已确认配色', async () => {
  const base = sample();
  const malformed = await panel();
  const invalidColors = { ...base.palettes[0], colors: { ...base.palettes[0].colors, primary: 'red' } };
  await open(malformed, sample({ palettes: [invalidColors] }));
  assert.match(malformed.getNode('connection').textContent, /无法读取风格方案/);
  const mismatch = await panel();
  const candidate = { ...base.palettes[1], styleId: 'style-6' };
  await open(mismatch, sample({ decision: 'APPROVED', selectedId: 'style-5', selectedPaletteId: 'palette-2',
    palettes: [base.palettes[0], candidate], decisionRef: { path: 'reviews/style.json', sha256: 'c'.repeat(64) } }));
  assert.match(mismatch.getNode('connection').textContent, /无法读取风格方案/);
});

test('App 随机配色使用对应审阅入口，切换风格时保留通用配色', async () => {
  const view = { columns: 3, rows: 3, atlasDataUrl: 'data:image/webp;base64,BAUG',
    submitTool: 'submit_stage4_app_style_review' };
  const presets = Array.from({ length: 9 }, (_, index) => ({
    id: `app-style-${index}`, label: `App 风格 ${index}`, description: '界面特征',
    column: index % 3, row: Math.floor(index / 3),
  }));
  const instance = await panel(view);
  instance.enableNativeHandoff();
  await open(instance, sample({ recommendedId: 'app-style-2', presentationLabel: '核心任务承载方式', presets }));
  instance.getNode('palette-grid').children[1].firstChild.firstChild.dispatch('change');
  instance.getNode('style-grid').children[5].firstChild.firstChild.dispatch('change');
  assert.equal(instance.getNode('palette-grid').children[1].firstChild.firstChild.checked, true);
  instance.getNode('random-palette').dispatch('click');
  assert.match(instance.current().params.content[0].text, /show_stage4_app_style_review/);
  assert.match(instance.current().params.content[0].text, /新增一套 AI 配色/);
  assert.equal(instance.getNode('research-online').textContent, '联网补充参考');
  assert.equal(instance.getNode('random-palette').textContent, '随机配色');
});

test('两轴独立选择并提交自定义方向，重开时回显', async () => {
  const instance = await panel();
  await open(instance);
  instance.getNode('presentation-options').children[1].firstChild.dispatch('change');
  assert.equal(instance.getNode('style-grid').children[2].firstChild.firstChild.checked, true);
  instance.getNode('custom-style').dispatch('change');
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('random-palette').disabled, true);
  instance.getNode('custom-direction').value = '  纸艺拼贴与墨色轮廓  ';
  instance.getNode('custom-direction').dispatch('input');
  assert.equal(instance.getNode('approve').disabled, false);
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.arguments.selectedId, 'custom:board:palette-1');
  assert.equal(submitted.params.arguments.selectionDetails.customDirection, '纸艺拼贴与墨色轮廓');
  const approved = sample({ decision: 'APPROVED', selectedId: 'custom', selectedPresentationId: 'board',
    selectedPaletteId: 'palette-1', selectionDetails: { customDirection: '纸艺拼贴与墨色轮廓' },
    decisionRef: { path: 'reviews/custom.json', sha256: 'c'.repeat(64) } });
  await instance.deliver({ id: submitted.id, result: { structuredContent: approved } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  const reopened = await panel();
  await open(reopened, { ...approved, token: undefined });
  assert.equal(reopened.getNode('custom-direction').value, '纸艺拼贴与墨色轮廓');
  assert.equal(reopened.getNode('presentation-options').children[1].firstChild.checked, true);
});

test('自定义方向发起随机配色时保留承载方式与原文', async () => {
  const instance = await panel();
  instance.enableNativeHandoff();
  await open(instance);
  instance.getNode('presentation-options').children[1].firstChild.dispatch('change');
  instance.getNode('custom-style').dispatch('change');
  instance.getNode('custom-direction').value = '木刻版画';
  instance.getNode('custom-direction').dispatch('input');
  instance.getNode('random-palette').dispatch('click');
  const text = instance.current().params.content[0].text;
  assert.match(text, /"presentationId":"board"/);
  assert.match(text, /"customDirection":"木刻版画"/);
});
