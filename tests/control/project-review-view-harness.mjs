import { createContext, runInContext } from 'node:vm';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { createCardClient } from './workshop-card-client-fixture.mjs';

/** 在隔离宿主中运行实际卡片脚本，记录用户触发的消息。 */
export async function panel(uri = 'ui://app-workshop/v5/stage1-concept-review.html', { inline = false } = {}) {
  const nodes = new Map();
  const requests = [];
  const listeners = new Map();
  const timers = new Map();
  const documentEvents = new Map();

  /** 为页面使用的事件及状态提供最小 DOM。 */
  function element(tagName) {
    const handlers = new Map();
    return {
      hidden: false, value: '', disabled: false, checked: false, textContent: '', children: [], tagName,
      get firstChild() { return this.children[0]; },
      localName: tagName, classList: { toggle() {}, add() {}, contains() { return false; } },
      style: { setProperty(name, value) { this[name] = value; } },
      /** 图片解码结果由用例提供，复制预览时不复用原节点。 */
      cloneNode() { return Object.assign(element(tagName), { src: this.src }); },
      /** 在普通图片后记录相邻的查看入口，便于检查重复加载。 */
      after(node) { this.nextElementSibling = node; },
      /** 模拟原生模态框的打开和关闭事件。 */
      showModal() { this.open = true; },
      close() { this.open = false; this.dispatch('close'); },
      remove() { this.removed = true; },
      setAttribute(name, value) { this[name] = value; },
      /** 移除 style 属性仅清空行内规则，浏览器仍保留可写的 style 对象。 */
      removeAttribute(name) { if (name !== 'style') delete this[name]; },
      /** 提交栏把下一步提示插入到原有审阅状态之前。 */
      before(node) { this.previousElementSibling = node; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      dispatch(name) { handlers.get(name)?.({ preventDefault() {}, stopPropagation() {} }); },
    };
  }

  /** 按标识返回同一元素，模拟真实页面。 */
  function getNode(id) {
    if (!nodes.has(id)) {
      const node = element();
      node.hidden = id === 'review';
      nodes.set(id, node);
    }
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: getNode, createElement: element, body: getNode('body'),
      addEventListener(name, handler) { documentEvents.set(name, handler); },
      removeEventListener(name) { documentEvents.delete(name); } },
    window: { parent, setInterval() {}, clearInterval() {},
      /** 只在用例主动推进时触发请求超时，正常回执仍按原计时器撤销。 */
      setTimeout(callback, ms) { timers.set(callback, ms); return callback; },
      clearTimeout(callback) { timers.delete(callback); },
      addEventListener(event, handler) { listeners.set(event, handler); } },
  });
  const { contents: [{ text: html }] } = await readAppWorkshopResource(uri, { sharedCardClient: inline });
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 模拟宿主响应并等待异步处理完成。 */
  async function deliver(message, source = parent) {
    listeners.get('message')({ source, data: { jsonrpc: '2.0', ...message } });
    await new Promise((resolve) => setImmediate(resolve));
  }

  await deliver({ id: requests.at(-1).id, result: inline ? { hostCapabilities: { workshopDelivery: true } } : {} });
  return { getNode, requests, deliver, current: () => requests.at(-1),
    /** 触发浏览器捕获阶段的图片加载与解码失败事件。 */
    imageEvent: (name, target) => documentEvents.get(name)({ target }),
    /** 仅触发当前在途工具调用的一分钟计时，不提前触发交接回执。 */
    async expireRequest() {
      const callbacks = [...timers].filter(([, ms]) => ms === 60000);
      if (callbacks.length !== 1) throw new Error('当前必须只有一个在途的宿主请求');
      const [[expire]] = callbacks;
      timers.delete(expire);
      expire();
      await new Promise((resolve) => setImmediate(resolve));
    },
    /** 模拟已装载的 Codex 卡片交接组件。 */
    enableCardClient() { context.window.workshopCardClient = createCardClient(); },
    /** 转交独立编辑器返回的版本。 */
    updateEditor(state) { listeners.get('workshop-editor-updated')({ detail: state }); } };
}

/** 提供带真实身份结构的构想审阅状态。 */
export function sample(overrides = {}) {
  return {
    title: '玩法与题材构想', conceptText: '探索森林\n<script>保留原文</script>',
    conceptRef: { path: 'concept.md', sha256: 'a'.repeat(64) },
    token: 'b'.repeat(32), decision: 'PENDING', ...overrides,
  };
}

/** 通过宿主通知打开指定审阅状态。 */
export async function open(instance, state = sample(), source) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } }, source);
}
