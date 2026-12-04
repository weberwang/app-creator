import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

/** 在隔离宿主中执行真实卡片脚本，检查消息和控件交互。 */
async function panel() {
  const nodes = new Map();
  const requests = [];
  let listener;

  /** 提供卡片使用的 DOM 与事件接口。 */
  function element() {
    const handlers = new Map();
    return {
      children: [], style: {}, textContent: '', value: '', hidden: false, disabled: false, checked: false,
      get firstChild() { return this.children[0]; },
      classList: { toggle() {} },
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
  const html = await readFile(new URL('../../skills/app-workflow-control/assets/stage4-style-review.html', import.meta.url), 'utf8');
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 向卡片发送宿主消息并等待异步回调。 */
  async function deliver(message, source = parent) {
    listener({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await deliver({ id: requests.at(-1).id, result: {} });
  return { getNode, requests, deliver, current: () => requests.at(-1) };
}

/** 构造包含对应官方图片路径和来源标识的完整预设。 */
function sample(overrides = {}) {
  return {
    title: '推荐游戏美术方向', reviewKind: 'global-style',
    reviewRef: { path: 'docs/visual-proposal.json', sha256: 'a'.repeat(64) },
    recommendedId: 'style-2', reason: '适合本次探索玩法，角色与机关轮廓清晰。',
    presets: Array.from({ length: 12 }, (_, index) => ({
      id: `style-${index}`, label: `风格 ${index}`, description: `视觉特征 ${index}`,
      referenceTitle: `参考作品 ${index}`,
      imageUrl: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${index}/preview.jpg`,
    })),
    token: 'b'.repeat(32), decision: 'PENDING', ...overrides,
  };
}

/** 使用宿主工具结果通知打开卡片。 */
async function open(instance, state = sample()) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } });
}

test('展示推荐及所有图片预设，用户可换选并主动确认交接', async () => {
  const instance = await panel();
  await open(instance);
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  assert.match(instance.getNode('reason').textContent, /探索玩法/);
  const grid = instance.getNode('style-grid');
  assert.equal(grid.children.length, 12);
  assert.equal(grid.children[2].firstChild.checked, true);
  const picture = grid.children[6].children[1].children[0];
  assert.equal(picture.src, sample().presets[6].imageUrl);
  assert.equal(picture.referrerPolicy, 'no-referrer');
  assert.equal(grid.children[6].children[4].textContent, '参考作品：参考作品 6');
  grid.children[6].firstChild.dispatch('change');
  assert.equal(grid.children[6].firstChild.checked, true);
  assert.equal(instance.getNode('recommended').textContent, '风格 2');
  instance.getNode('approve').dispatch('click');
  const submitted = instance.current();
  assert.equal(submitted.params.name, 'submit_stage4_style_review');
  assert.equal(submitted.params.arguments.selectedId, 'style-6');
  const count = instance.requests.length;
  instance.getNode('approve').dispatch('click');
  assert.equal(instance.requests.length, count);
  const decisionRef = { path: 'reviews/style.json', sha256: 'c'.repeat(64) };
  await instance.deliver({ id: submitted.id, result: { structuredContent: sample({
    decision: 'APPROVED', selectedId: 'style-6', decisionRef,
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
    token: undefined, decision: 'APPROVED', selectedId: 'style-11',
    decisionRef: { path: 'reviews/done.json', sha256: 'e'.repeat(64) },
  }));
  assert.equal(instance.getNode('style-grid').children[11].firstChild.checked, true);
  assert.equal(instance.getNode('approve').disabled, true);
  instance.getNode('handoff').dispatch('click');
  assert.match(instance.current().params.content[0].text, /reviews\/done.json/);
});
