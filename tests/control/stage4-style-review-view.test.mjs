import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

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
      children: [], textContent: '', value: '', hidden: false, disabled: false, checked: false,
      style: { setProperty(name, value) { this[name] = value; } },
      get firstChild() { return this.children[0]; },
      classList: { toggle() {}, add() {} },
      setAttribute(name, value) { this[name] = value; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      dispatch(name) { handlers.get(name)?.(); },
    };
  }

  /** 按标识复用固定元素。 */
  function getNode(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: getNode, createElement: element },
    window: { parent, setTimeout() {}, clearTimeout() {}, addEventListener(_event, handler) { listener = handler; } },
  });
  const [shell, tabs] = await Promise.all([
    readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-review.html', import.meta.url), 'utf8'),
    readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-tabs.js', import.meta.url), 'utf8'),
  ]);
  const html = shell.replace('<!-- WORKSHOP_REVIEW_TABS -->', () => `<script>${tabs}</script>`)
    .replace('/* STAGE4_STYLE_VIEW */ null', JSON.stringify(view));
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 向卡片发送宿主消息并等待异步回调。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await deliver({ id: requests.at(-1).id, result: {} });
  return { getNode, requests, deliver, current: () => requests.at(-1) };
}

/** 按本地图集顺序构造完整风格预设。 */
function sample(overrides = {}) {
  return {
    title: '推荐游戏美术方向', reviewKind: 'global-style',
    projectPath: 'E:/projects/demo', workItemPath: '.work/items/foundation.json',
    reviewRef: { path: 'docs/visual-proposal.json', sha256: 'a'.repeat(64) },
    recommendedId: 'style-2', reason: '适合本次探索玩法，角色与机关轮廓清晰。',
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

test('风格和配色标签分别保存操作，统一提交时保留两组意见', async () => {
  const instance = await panel();
  const token = 'b'.repeat(32);
  await open(instance, sample({ tabReview: { token, edits: [] } }));
  const actions = instance.getNode('style-tab-actions');
  instance.getNode('style-tabs').children[5].dispatch('click');
  assert.equal(instance.getNode('style-grid').children[5].hidden, false);
  assert.equal(instance.getNode('style-grid').children[2].hidden, true);
  actions.children[0].children[1].dispatch('click');
  assert.equal(instance.current().params.arguments.id, 'style:style-5');
  const styleDelete = { id: 'style:style-5', label: '风格 5', operation: 'delete' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [styleDelete] } } });

  instance.getNode('palette-tabs').children[1].dispatch('click');
  actions.children[0].children[1].dispatch('click');
  assert.equal(instance.current().params.arguments.id, 'palette:palette-2');
  const paletteDelete = { id: 'palette:palette-2', label: '明快色', operation: 'delete' };
  await instance.deliver({ id: instance.current().id, result: { structuredContent: { token, edits: [styleDelete, paletteDelete] } } });
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.decision, 'REJECTED');
  assert.match(instance.current().params.arguments.feedback, /删除「风格 5」\[style:style-5\]/);
  assert.match(instance.current().params.arguments.feedback, /删除「明快色」\[palette:palette-2\]/);
});

test('展示推荐及所有图片预设，用户可换选并主动确认交接', async () => {
  const instance = await panel();
  await open(instance);
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  assert.match(instance.getNode('reason').textContent, /探索玩法/);
  const grid = instance.getNode('style-grid');
  assert.equal(grid.children.length, 12);
  assert.equal(grid.children[2].firstChild.checked, true);
  const picture = grid.children[6].children[1].children[0];
  assert.equal(grid.style['--style-atlas'], 'url("data:image/webp;base64,AQID")');
  assert.equal(grid.style['--style-atlas-size'], '400% 300%');
  assert.equal(picture.style.backgroundPosition, '66.66666666666667% 50%');
  grid.children[6].firstChild.dispatch('change');
  const palettes = instance.getNode('palette-grid');
  palettes.children[1].firstChild.dispatch('change');
  assert.equal(grid.children[6].firstChild.checked, true);
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage4_style_review');
  assert.equal(submitted.params.arguments.selectedId, 'style-6:palette-2');
  const count = instance.requests.length;
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count);
  const decisionRef = { path: 'reviews/style.json', sha256: 'c'.repeat(64) };
  await instance.deliver({ id: submitted.id, result: { structuredContent: sample({
    decision: 'APPROVED', selectedId: 'style-6', selectedPaletteId: 'palette-2', decisionRef,
  }) } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  assert.equal(grid.children[6].firstChild.disabled, true);
  assert.equal(instance.requests.length, count);
  instance.getNode('handoff').dispatch('click');
  assert.equal(instance.current().method, 'ui/message');
  assert.match(instance.current().params.content[0].text, /阶段 4.*reviews\/style.json/);
});

test('拒绝空意见，错绑旧方案结果后保留输入并允许重试', async () => {
  const instance = await panel();
  await open(instance);
  instance.getNode('reject').dispatch('click');
  assert.match(instance.getNode('notice').textContent, /填写修改说明/);
  instance.getNode('feedback').value = '降低场景饱和度';
  instance.getNode('reject').dispatch('click');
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
  assert.equal(instance.getNode('reject').disabled, false);
  instance.getNode('reject').dispatch('click');
  const second = instance.current();
  await instance.deliver({ id: second.id, result: { structuredContent: sample({
    decision: 'REJECTED', feedback: '降低场景饱和度', decisionRef,
  }) } });
  assert.match(instance.getNode('status').textContent, /等待调整/);
  assert.equal(instance.getNode('handoff').hidden, false);
});

test('无令牌重开已确认卡片，并保持已选风格', async () => {
  const instance = await panel();
  await open(instance, sample({
    token: undefined, decision: 'APPROVED', selectedId: 'style-11', selectedPaletteId: 'palette-2',
    decisionRef: { path: 'reviews/done.json', sha256: 'e'.repeat(64) },
  }));
  assert.equal(instance.getNode('style-grid').children[11].firstChild.checked, true);
  assert.equal(instance.getNode('approve').disabled, true);
  assert.equal(instance.getNode('palette-grid').children[1].firstChild.checked, true);
  assert.equal(instance.getNode('random-palette').disabled, true);
  instance.getNode('handoff').dispatch('click');
  assert.match(instance.current().params.content[0].text, /reviews\/done.json/);
});

test('App 卡片使用三列图集显示九种预设并提交到对应工具', async () => {
  const view = { columns: 3, rows: 3, atlasDataUrl: 'data:image/webp;base64,BAUG',
    submitTool: 'submit_stage4_app_style_review' };
  const presets = Array.from({ length: 9 }, (_, index) => ({
    id: `app-style-${index}`, label: `App 风格 ${index}`, description: `界面特征 ${index}`,
    column: index % 3, row: Math.floor(index / 3),
    useCases: ['页面'], visual: { layout: '清楚展示内容' },
  }));
  const state = sample({ title: 'App 界面方向', recommendedId: 'app-style-2', presets });
  const instance = await panel(view);
  await open(instance, state);
  const grid = instance.getNode('style-grid');
  assert.equal(grid.children.length, 9);
  assert.equal(grid.style['--style-atlas'], 'url("data:image/webp;base64,BAUG")');
  assert.equal(grid.style['--style-atlas-size'], '300% 300%');
  assert.equal(grid.children[5].children[1].children[0].style.backgroundPosition, '100% 50%');
  assert.equal(grid.children[8].children[1].children[0].style.backgroundPosition, '100% 100%');
  grid.children[5].firstChild.dispatch('change');
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage4_app_style_review');
  assert.equal(submitted.params.arguments.selectedId, 'app-style-5:palette-1');
  await instance.deliver({ id: submitted.id, result: { structuredContent: {
    ...state, decision: 'APPROVED', selectedId: 'app-style-5', selectedPaletteId: 'palette-1',
    decisionRef: { path: 'reviews/app-style.json', sha256: 'f'.repeat(64) },
  } } });
  assert.match(instance.getNode('status').textContent, /已确认/);
  instance.getNode('handoff').dispatch('click');
  assert.match(instance.current().params.content[0].text, /reviews\/app-style.json/);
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
  assert.equal(instance.getNode('style-grid').children[6].firstChild.checked, true);
  assert.equal(instance.getNode('palette-grid').children.length, 3);
  assert.equal(instance.getNode('palette-grid').children[2].firstChild.checked, true);
  assert.equal(instance.getNode('recommended-palette').textContent, '柔和色');
  instance.getNode('style-grid').children[4].firstChild.dispatch('change');
  assert.equal(instance.getNode('palette-grid').children.length, 2);
  assert.equal(instance.getNode('palette-grid').children[0].firstChild.checked, true);
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.current().params.arguments.selectedId, 'style-4:palette-1');
});

test('随机配色发送当前项目和选择，失败可重试且成功后防止重复请求', async () => {
  const instance = await panel();
  await open(instance);
  instance.getNode('style-grid').children[5].firstChild.dispatch('change');
  instance.getNode('palette-grid').children[1].firstChild.dispatch('change');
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
  await open(instance, sample({ recommendedId: 'app-style-2', presets }));
  instance.getNode('palette-grid').children[1].firstChild.dispatch('change');
  instance.getNode('style-grid').children[5].firstChild.dispatch('change');
  assert.equal(instance.getNode('palette-grid').children[1].firstChild.checked, true);
  instance.getNode('random-palette').dispatch('click');
  assert.match(instance.current().params.content[0].text, /show_stage4_app_style_review/);
});
