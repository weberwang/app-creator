import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const assets = new URL('../../skills/app-workflow-control/assets/', import.meta.url);
const source = (await Promise.all(['workshop-viewer.js', 'workshop-quality.js', 'workshop-quality-actions.js']
  .map(name => readFile(new URL(name, assets), 'utf8')))).join('\n;\n');
const before = 'a'.repeat(64), after = 'b'.repeat(64);
const comparison = { round: 1, target: 9, previousScore: 7, currentScore: 8.5, status: 'continue', changes: '放大 <主按钮>',
  pairs: [{ title: '<主界面>', before, after }, { title: '商店', before: 'c'.repeat(64), after: 'd'.repeat(64) }] };

/** 模拟评分面板和查看器的事件，不访问图源或创建真实窗口。 */
function element(localName) {
  const listeners = new Map();
  let text = '';
  return {
    localName, children: [], classList: { add() {} },
    /** 图片和重试控件均在普通容器中。 */
    closest() { return null; },
    /** 读取可见文字和折叠标题。 */
    get textContent() { return text + this.children.map(child => child.textContent).join(''); },
    /** 设置文本同步清除子节点。 */
    set textContent(value) { text = value; this.children = []; },
    /** 审阅内容不得拼接为标记。 */
    set innerHTML(_) { assert.fail('禁止写入 HTML'); },
    /** 保存按钮的无障碍名称。 */
    setAttribute(key, value) { this[key] = value; },
    /** 记录图片加载后挂载的查看入口。 */
    after(node) { this.next = node; },
    /** 保留真实的子节点次序。 */
    append(...children) { this.children.push(...children); },
    /** 重绘应清空原有内容和按钮。 */
    replaceChildren(...children) { text = ''; this.children = children; },
    /** 允许查看器和评分脚本分别监听同种事件。 */
    addEventListener(type, handler) { listeners.set(type, [...(listeners.get(type) ?? []), handler]); },
    /** 等待事件回调及异步图片请求结束。 */
    async dispatch(type = 'click', event = {}) {
      for (const handler of listeners.get(type) ?? []) await handler(event);
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

/** 只在当前卡片内查找，避免引用改稿前被替换的控件。 */
function find(root, tag, label) {
  const match = root.localName === tag && (!label || root.textContent === label || root['aria-label'] === label);
  return [...(match ? [root] : []), ...root.children.flatMap(node => find(node, tag, label))];
}

/** 走真实的评分请求桥，宿主只返回用例指定的结果。 */
function mount(draftImprovement, respond = assert.fail) {
  const container = element('section');
  const document = { ...element('document'), createElement: element, getElementById: () => container };
  const window = { ...element('window'), parent: {} };
  const context = { document, window };
  runInNewContext(source, context);
  const quality = { score: 7, total: 1, items: [{ id: 'menu', label: '主界面', score: 7, criteria: [] }] };
  const snapshot = { token: 'token', qualityKey: 'score', historyId: 'history', decision: 'PENDING', quality, draftImprovement };
  const calls = [];
  context.workshopQualityActions(snapshot, async (method, params) => {
    calls.push(structuredClone({ method, params }));
    if (method === 'ui/message') return respond(method, params);
    assert.equal(params.name, 'workshop_quality_action');
    return { structuredContent: await respond(params.arguments.action, params.arguments) };
  });
  return { container, calls, snapshot, document, window };
}

test('待审设计图提示自动出稿、复评与轮数，发送后可停止且不改变审阅决定', async () => {
  const draftImprovement = { maxRounds: 3 };
  const { container, calls, snapshot } = mount(draftImprovement, action => {
    if (action === 'optimize') return { message: '生成新稿', draftKey: 'draft' };
    if (action === 'cancel') return { draftImprovement };
    return {};
  });
  assert.match(container.textContent, /自动生成新稿并复评.*最多 3 轮.*人工确认/u);
  assert.equal(calls.length, 0);
  await find(container, 'button', '按评分改进')[0].dispatch();
  assert.deepEqual(calls[0].params.arguments, { token: 'token', key: 'score', action: 'optimize', ids: ['menu'], target: 9 });
  assert.equal(calls[1].params.content[0].text, '生成新稿');
  assert.doesNotMatch(container.textContent, /按评分改进/u);
  assert.match(container.textContent, /已开始的生图可能仍会完成/u);
  await find(container, 'button', '停止自动改稿')[0].dispatch();
  assert.deepEqual(calls[2].params.arguments, { token: 'token', key: 'score', action: 'cancel', draftKey: 'draft' });
  assert.match(container.textContent, /按评分改进/u);
  assert.equal(snapshot.decision, 'PENDING');
});

test('改稿投递失败时只解除对应请求，非设计卡保持原有提示和请求', async () => {
  for (const design of [true, false]) {
    const { container, calls } = mount(design ? { maxRounds: 3 } : undefined, action => {
      if (action === 'optimize') return { message: '改进', ...(design && { draftKey: 'draft' }) };
      if (action === 'ui/message') return { isError: true };
      return {};
    });
    await find(container, 'button', '按评分改进')[0].dispatch();
    assert.match(container.textContent, /改进请求发送失败/u);
    assert.equal(calls.length, design ? 3 : 2);
    if (design) assert.equal(calls[2].params.arguments.draftKey, 'draft');
    else assert.doesNotMatch(container.textContent, /自动生成|新稿|改稿|人工确认/u);
  }
});

test('投递和自动撤销都失败时保留停止入口，手动解除后才可重试', async () => {
  const { container, calls } = mount({ maxRounds: 3 }, action => {
    if (action === 'optimize') return { message: '生成新稿', draftKey: 'draft' };
    if (calls.length < 4) throw new Error('网络中断');
    return { draftImprovement: { maxRounds: 3 } };
  });
  await find(container, 'button', '按评分改进')[0].dispatch();
  assert.match(container.textContent, /发送失败，未能撤销/u);
  await find(container, 'button', '停止自动改稿')[0].dispatch();
  assert.deepEqual(calls[2].params, calls[3].params);
  assert.match(container.textContent, /按评分改进/u);
});

test('停止连续改稿后保留上次对比并更新提示', async () => {
  const { container } = mount({ maxRounds: 3, pendingKey: 'next', comparison }, () =>
    ({ draftImprovement: { maxRounds: 3, comparison: { ...comparison, status: 'stopped' } } }));
  assert.match(container.textContent, /自动继续改稿/u);
  await find(container, 'button', '停止自动改稿')[0].dispatch();
  assert.match(container.textContent, /已停止自动改稿，等待人工确认.*改稿前后对比.*重新计轮/u);
  assert.doesNotMatch(container.textContent, /自动继续改稿/u);
});

test('仅在展开对应设计图时读取前后两图，重复展开复用原图，解码后挂载全屏查看', async () => {
  const { container, calls, document } = mount({ maxRounds: 3, comparison }, (_, { assetId }) =>
    ({ dataUrl: assetId === before ? 'data:image/png;base64,YQ==' : 'data:image/webp;base64,Yg==' }));
  assert.match(container.textContent, /第 1\/3 轮.*自动继续.*选中项均分 7\.0 → 8\.5.*目标 9\.0/u);
  assert.match(container.textContent, /本轮修改 · 放大 <主按钮>/u);
  assert.equal(calls.length, 0);
  const [details] = find(container, 'details');
  for (const open of [true, false, true]) {
    details.open = open;
    await details.dispatch('toggle');
  }
  assert.deepEqual(calls.map(call => call.params.arguments),
    [before, after].map(assetId => ({ key: 'score', token: 'token', action: 'compare', assetId })));
  const images = find(container, 'img');
  assert.deepEqual(images.map(img => img.alt), ['<主界面> · 改稿前', '<主界面> · 改稿后']);
  assert.deepEqual(images.map(img => img.src), ['data:image/png;base64,YQ==', 'data:image/webp;base64,Yg==']);
  for (const image of images) {
    image.naturalWidth = 100;
    await document.dispatch('load', { target: image });
    assert.equal(image.next.textContent, '全屏查看');
  }
});

test('拒绝路径和外部图源，失败只重读所选一侧', async () => {
  const pairs = [{ title: '主图', before: '../old.png', after }];
  const { container, calls } = mount({ maxRounds: 3, comparison: { ...comparison, pairs } }, () =>
    ({ dataUrl: calls.length === 1 ? 'https://example.com/a.png' : 'data:image/png;base64,YQ==' }));
  const [details] = find(container, 'details');
  details.open = true;
  await details.dispatch('toggle');
  assert.equal(calls.length, 1);
  assert.equal(find(container, 'img').length, 0);
  await find(container, 'button', '重新加载主图 · 改稿后')[0].dispatch();
  assert.equal(find(container, 'img').length, 1);
  assert.deepEqual(calls.map(call => call.params.arguments.assetId), [after, after]);
});

test('同稿复评更新改稿状态，缺分和达标都不自动通过审阅', async () => {
  const { container, snapshot, calls, window } = mount({ maxRounds: 3, pendingKey: 'draft' });
  assert.match(container.textContent, /停止自动改稿/u);
  for (const [status, hint] of [['human', '等待人工评分'], ['limit', '已达轮数上限'], ['stalled', '评分未提升'], ['target', '已达标']]) {
    const currentScore = status === 'human' ? null : status === 'target' ? 9 : 7;
    const draftImprovement = { maxRounds: 3, comparison: { ...comparison, status, currentScore } };
    await window.dispatch('message', { source: window.parent, data: { jsonrpc: '2.0', method: 'ui/notifications/workshop-score',
      params: { historyId: 'history', qualityKey: status, quality: snapshot.quality, draftImprovement } } });
    assert.ok(container.textContent.includes(hint));
    if (currentScore === null) assert.match(container.textContent, /7\.0 → 待评分/u);
    assert.equal(snapshot.decision, 'PENDING');
  }
  assert.equal(calls.length, 0);
});
