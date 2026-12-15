import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { mountOrcaReview } from '../packages/orca-plugin/review-view.mjs';

/** 构造能执行内联资源脚本的隔离 DOM，用真实协议驱动审阅视图。 */
function fixture(source, extraScripts = []) {
  const elements = new Map();
  const script = { textContent: source, type: '', hasAttribute: () => false, remove() {} };
  const style = { textContent: 'body { color: CanvasText } :root { font-size: 13px }', remove() {} };
  const parsed = {
    querySelectorAll(selector) { return selector === 'script' ? [...extraScripts, script] : selector === 'style' ? [style] : []; },
    body: { childNodes: [] },
  };
  /** 模拟只限当前卡片范围的 Shadow DOM。 */
  const root = {
    children: [], append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
    getElementById(id) { return elements.get(id); }, querySelector() {}, querySelectorAll() { return []; },
  };
  const container = { append(surface) { this.surface = surface; } };
  const document = {
    createElement(tag) {
      return { tag, children: [], style: {}, attachShadow() { return root; },
        append(...items) { this.children.push(...items); }, remove() { this.removed = true; } };
    },
    importNode(node) { return node; },
    head: { append(node) { runInNewContext(node.textContent, context); } },
  };
  const window = {
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: (callback) => setTimeout(() => callback(Date.now()), 1),
    cancelAnimationFrame: clearTimeout,
    addEventListener() {}, removeEventListener() {},
  };
  const context = { window, document };
  return { container, root, window, document, DOMParser: class { parseFromString() { return parsed; } } };
}

test('侧栏审阅复用卡片协议并在关闭时拒绝迟到回执', async (t) => {
  const source = `
    window.addEventListener('message', ({ source, data }) => {
      if (source !== window.parent) throw new Error('错误的消息来源');
      if (data.id === 1) window.parent.postMessage({ jsonrpc:'2.0', method:'ui/notifications/initialized' });
      if (data.method === 'ui/notifications/tool-result') {
        window.received = data.params.structuredContent.title;
        window.parent.postMessage({ jsonrpc:'2.0', id:2, method:'tools/call', params:{name:'submit_test',arguments:{}} });
      }
      if (data.id === 2) window.received = data.result.structuredContent.decision;
    });
    window.parent.postMessage({ jsonrpc:'2.0', id:1, method:'ui/initialize', params:{} });`;
  const env = fixture(source);
  const before = { document: globalThis.document, window: globalThis.window, DOMParser: globalThis.DOMParser };
  Object.assign(globalThis, { document: env.document, window: env.window, DOMParser: env.DOMParser });
  t.after(() => Object.assign(globalThis, before));
  const calls = [];
  let complete;
  const result = new Promise((resolve) => { complete = resolve; });
  const controller = mountOrcaReview(env.container, '<html></html>', async (method, params) => {
    calls.push({ method, params });
    if (method === 'snapshot') return { snapshot: { title: '当前审阅' } };
    return result;
  });
  await nextTurn();
  assert.deepEqual(calls.map(({ method }) => method), ['snapshot', 'tools/call']);
  assert.equal(calls[1].params.name, 'submit_test');
  assert.match(env.root.children[0].textContent, /\.workshop-review-body/);
  controller.close();
  complete({ structuredContent: { decision: 'APPROVED' } });
  await nextTurn();
  assert.equal(env.root.children.length, 0);
  assert.equal(Object.keys(env.window).some((key) => key.startsWith('__workshopReview_')), false);
});

test('侧栏审阅拒绝加载外部脚本', (t) => {
  const env = fixture('');
  env.DOMParser = class { parseFromString() { return { querySelectorAll: () => [{ hasAttribute: () => true }] }; } };
  const before = globalThis.DOMParser;
  globalThis.DOMParser = env.DOMParser;
  t.after(() => { globalThis.DOMParser = before; });
  assert.throws(() => mountOrcaReview(env.container, '', async () => ({})), /不支持的脚本/);
});

test('返回暂存独立根并停止媒体，隐藏视图没有工具访问权，恢复后不重放', async (t) => {
  const source = `
    window.addEventListener('message', ({data}) => {
      if (data.method === 'ui/notifications/workshop-hidden') document.body.paused = true;
    });
    document.body.read = () => window.parent.postMessage({
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'read_test', arguments: {}}
    });`;
  const env = fixture(source);
  const before = { document: globalThis.document, window: globalThis.window, DOMParser: globalThis.DOMParser };
  Object.assign(globalThis, { document: env.document, window: env.window, DOMParser: env.DOMParser });
  t.after(() => Object.assign(globalThis, before));
  let paused = 0;
  env.root.querySelectorAll = (selector) => selector === 'audio,video' ? [{ pause() { paused++; } }] : [];
  const calls = [];
  const view = mountOrcaReview(env.container, '<html></html>', async (method) => {
    calls.push(method);
    return {};
  });
  const body = env.root.children[1];
  body.value = '未提交的意见';
  await body.read();
  view.suspend();
  assert.equal(env.container.surface.hidden, true);
  assert.equal(body.paused, true);
  assert.equal(paused, 1);
  await body.read();
  assert.deepEqual(calls, ['tools/call']);
  view.resume();
  assert.equal(env.container.surface.hidden, false);
  assert.equal(env.root.children[1].value, '未提交的意见');
  assert.deepEqual(calls, ['tools/call']);
  await body.read();
  assert.deepEqual(calls, ['tools/call', 'tools/call']);
  view.close();
  assert.equal(env.container.surface.removed, true);
});

test('模型库只加载一次，每张卡片独立挂起、恢复和释放自己的查看器', (t) => {
  // 带打包标记的脚本若被重复执行，测试会直接报错。
  const embedded = { textContent: "throw Error('不应重复装载侧栏已有的查看器');", type: '',
    hasAttribute: (name) => name === 'data-workshop-model-viewer', remove() {} };
  const env = fixture("window.createV4ModelViewer('model-canvas');", [embedded]);
  const before = { document: globalThis.document, window: globalThis.window, DOMParser: globalThis.DOMParser };
  Object.assign(globalThis, { document: env.document, window: env.window, DOMParser: env.DOMParser });
  t.after(() => Object.assign(globalThis, before));
  const callbacks = new Map();
  let sequence = 0;
  let renders = 0;
  let disposed = 0;
  env.window.requestAnimationFrame = (callback) => { callbacks.set(++sequence, callback); return sequence; };
  env.window.cancelAnimationFrame = (id) => callbacks.delete(id);
  /** 单步推进宿主的帧队列，挂起期间不应调用模型绘制。 */
  function tick() {
    const ready = [...callbacks.values()];
    callbacks.clear();
    for (const callback of ready) callback(0);
  }
  /** 复用宿主创建入口，同时要求绘制使用卡片作用域内的调度器。 */
  env.window.createV4ModelViewer = (canvas, scheduler) => {
    assert.equal(canvas, 'model-canvas');
    assert.notEqual(scheduler, env.window);
    /** 递归请求下一帧，验证返回原卡后只有一条渲染循环。 */
    function draw() { renders++; scheduler.requestAnimationFrame(draw); }
    scheduler.requestAnimationFrame(draw);
    return {
      /** 同一张卡即使多次关闭也只释放一次当前模型。 */
      dispose() { disposed++; },
    };
  };
  const view = mountOrcaReview(env.container, '<html></html>', () => assert.fail('不需要调用工具'));
  tick();
  assert.equal(renders, 1);
  view.suspend();
  tick();
  assert.equal(renders, 1);
  assert.equal(callbacks.size, 0);
  view.resume();
  tick();
  assert.equal(renders, 2);
  assert.equal(callbacks.size, 1);
  view.close();
  view.close();
  assert.equal(disposed, 1);
  assert.equal(callbacks.size, 0);
});

test('独立的审阅视图没有宿主模型库时加载随卡的内联查看器', (t) => {
  // 没有宿主库时，只有随卡脚本能够提供独立工厂。
  const embedded = { textContent: 'window.createV4ModelViewer = () => ({dispose() {}});', type: '',
    hasAttribute: (name) => name === 'data-workshop-model-viewer', remove() {} };
  const env = fixture("window.createV4ModelViewer('model-canvas');", [embedded]);
  const before = { document: globalThis.document, window: globalThis.window, DOMParser: globalThis.DOMParser };
  Object.assign(globalThis, { document: env.document, window: env.window, DOMParser: env.DOMParser });
  t.after(() => Object.assign(globalThis, before));
  const view = mountOrcaReview(env.container, '<html></html>', () => assert.fail('不需要调用工具'));
  assert.equal(env.window.createV4ModelViewer, undefined);
  view.close();
});
