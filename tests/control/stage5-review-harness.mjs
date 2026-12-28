import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 建立隔离的宿主和最小 DOM，用实际卡片脚本验证消息行为。 */
export async function panel(viewerFactory, codexPreview = false, decodeImage) {
  const nodes = new Map();
  const requests = [];
  const windowEvents = new Map();
  let listener;
  let capture;

  /** 为卡片使用的 DOM 操作提供测试对象。 */
  function element(tag) {
    const handlers = new Map();
    const attributes = new Map();
    const classes = new Set();
    return {
      // 测试只模拟浏览器解码完成或失败的信号，不检查真实图片。
      ...(tag === 'img' && decodeImage ? { decode() { return decodeImage(this.src); } } : {}),
      children: [], hidden: false, value: '', disabled: false, checked: false, style: {},
      classList: { add(name) { classes.add(name); }, toggle(name, active) { if (active) classes.add(name); else classes.delete(name); }, contains: (name) => classes.has(name) },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name); },
      removeAttribute(name) { delete this[name]; attributes.delete(name); },
      append(...children) { this.children.push(...children); },
      // 引导和原状态并存，重复更新不能把错误信息替换掉。
      before(node) { this.previousElementSibling = node; },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      /** 换稿时固定按钮会解绑旧处理器，模拟浏览器的按引用移除。 */
      removeEventListener(name, callback) { if (handlers.get(name) === callback) handlers.delete(name); },
      dispatch(name) { handlers.get(name)?.({ preventDefault() {} }); },
    };
  }

  /** 固定元素在同一页面中按标识复用。 */
  function getNode(id) {
    if (!nodes.has(id)) {
      const node = element(id === 'image' ? 'img' : undefined);
      // 模拟 HTML 初始 hidden 属性，使消息来源验证覆盖真实挂载前状态。
      node.hidden = ['review', 'image-frame', 'image-actions', 'image-retry', 'selection-label', 'handoff', 'comparison'].includes(id);
      nodes.set(id, node);
    }
    return nodes.get(id);
  }

  const parent = { postMessage(message) { requests.push(message); } };
  const context = createContext({
    document: { getElementById: getNode, createElement: element },
    window: { parent, createV4ModelViewer: viewerFactory, setTimeout() {}, clearTimeout() {},
      addEventListener(event, handler, capturing) {
        if (event === 'message' && capturing) capture = handler;
        else if (event === 'message') listener = handler;
        else windowEvents.set(event, handler);
      } },
  });
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/stage5-review.html', import.meta.url), 'utf8');
  const helper = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-tabs.js', import.meta.url), 'utf8');
  const comparison = await readFile(new URL('../../skills/app-workflow-control/assets/stage5-comparison.js', import.meta.url), 'utf8');
  const markdown = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-review-markdown.html', import.meta.url), 'utf8');
  const toast = await readFile(new URL('../../skills/app-workflow-control/assets/stage4-toast.html', import.meta.url), 'utf8');
  const progress = await readFile(new URL('../../skills/app-workflow-control/assets/stage4-art-progress.html', import.meta.url), 'utf8');
  const art = await readFile(new URL('../../skills/app-workflow-control/assets/stage4-art-review.html', import.meta.url), 'utf8');
  const html = source.replace('<!-- WORKSHOP_REVIEW_TABS -->', `<script>${helper}</script>`)
    .replace('<!-- WORKSHOP_STAGE5_COMPARISON -->', () => `<script>${comparison}</script>`)
    .replace('<!-- STAGE4_TOAST -->', () => toast)
    .replace('<!-- STAGE4_ART_PROGRESS -->', progress)
    .replace('<!-- STAGE4_ART_REVIEW -->', () => art)
    .replace('<!-- WORKSHOP_REVIEW_MARKDOWN -->', markdown);
  const options = codexPreview === 'inline' ? { sharedCardClient: true } : { codexPreview };
  const page = codexPreview ? (await readAppWorkshopResource('ui://app-workshop/v5/stage5-review.html', options)).contents[0].text : html;
  for (const [, script] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) runInContext(script, context);

  /** 等待消息回调和 Promise 结果完成。 */
  async function deliver(message, source = parent) {
    const event = { source, data: { jsonrpc: '2.0', ...message } };
    capture?.(event);
    listener(event);
    await new Promise((resolve) => setImmediate(resolve));
  }

  await deliver({ id: requests.at(-1).id, result: {} });
  return { getNode, requests, deliver, current: () => requests.at(-1),
    dispatchWindow: (type, value) => windowEvents.get(type)?.(value) };
}

/** 构造包含多张候选的审阅快照。 */
export function sample(overrides = {}) {
  return {
    token: 'a'.repeat(32), title: '首页设计审阅', stage: 'V2', kind: 'formal-design', mode: 'select-one',
    decision: 'PENDING', items: [
      { id: 'one', title: '方案一', description: '主要显示报名表单', hasImage: true, artifacts: [{ path: 'design/a.png', sha256: 'b'.repeat(64) }] },
      { id: 'two', title: '方案二', description: '主要显示活动信息', hasImage: true },
    ],
    ...overrides,
  };
}

/** 把展示工具的结果作为真实宿主通知发送。 */
export async function open(instance, state = sample(), source) {
  await instance.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: state } }, source);
}
