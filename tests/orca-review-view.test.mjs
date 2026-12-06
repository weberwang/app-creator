import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { mountOrcaReview } from '../packages/orca-plugin/review-view.mjs';

/** 构造能执行内联资源脚本的隔离 DOM，用真实协议驱动审阅视图。 */
function fixture(source) {
  const elements = new Map();
  const script = { textContent: source, type: '', hasAttribute: () => false, remove() {} };
  const style = { textContent: 'body { color: CanvasText } :root { font-size: 13px }', remove() {} };
  const parsed = {
    querySelectorAll(selector) { return selector === 'script' ? [script] : selector === 'style' ? [style] : []; },
    body: { childNodes: [] },
  };
  /** 模拟只限当前卡片范围的 Shadow DOM。 */
  const root = {
    children: [], append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
    getElementById(id) { return elements.get(id); }, querySelector() {}, querySelectorAll() { return []; },
  };
  const container = { attachShadow() { this.shadowRoot = root; return root; } };
  const document = {
    createElement(tag) { return { tag, children: [], style: {}, append(...items) { this.children.push(...items); }, remove() {} }; },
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
