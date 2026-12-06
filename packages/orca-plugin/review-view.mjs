/** 启动桥只存在于单次内联脚本执行期间，计数器避免依赖宿主安全上下文。 */
let orcaReviewNextBinding = 0;

/** 将已打包的审阅视图挂入侧栏，并通过工坊会话转发 MCP Apps 消息。 */
export function mountOrcaReview(container, html, rpc) {
  if (!container || typeof html !== 'string' || typeof rpc !== 'function') throw new TypeError('审阅视图参数无效');
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const scripts = [...parsed.querySelectorAll('script')];
  // 工坊资源由插件打包生成，只允许执行资源中原有的内联经典脚本。
  if (scripts.some((script) => script.hasAttribute('src') || (script.type && script.type !== 'text/javascript'))) {
    throw new Error('审阅资源包含不支持的脚本');
  }
  const source = scripts.map((script) => script.textContent).join('\n;\n');
  for (const script of scripts) script.remove();
  const root = container.shadowRoot || container.attachShadow({ mode: 'open' });
  root.replaceChildren();
  const style = document.createElement('style');
  // 已有页面以 body/:root 定义组件主题，映射到隔离区域后仍跟随 Orca 主题。
  const styles = [...parsed.querySelectorAll('style')];
  style.textContent = ':host{display:block;color:var(--orca-foreground,CanvasText);color-scheme:inherit}'
    + styles.map((item) => item.textContent
      .replace(/(^|[\s,{])(?:html|:root)(?=[\s,{.#:[>])/g, '$1:host')
      .replace(/(^|[\s,{])body(?=[\s,{.#:[>])/g, '$1.workshop-review-body')
      .replace(/\bCanvasText\b/g, 'var(--orca-foreground,CanvasText)')
      .replace(/\bCanvas\b/g, 'var(--orca-background,Canvas)')).join('\n');
  for (const item of styles) item.remove();
  const body = document.createElement('div');
  body.className = 'workshop-review-body';
  for (const child of [...parsed.body.childNodes]) body.append(document.importNode(child, true));
  root.append(style, body);
  const listeners = new Map();
  const realListeners = [];
  const timeouts = new Set();
  const intervals = new Set();
  const frames = new Set();
  const viewers = new Set();
  let closed = false;
  let initialized = false;

  /** 所有来自宿主的消息只投递给当前挂载视图。 */
  function deliver(message) {
    if (closed) return;
    for (const callback of listeners.get('message') ?? []) callback({ source: parent, data: message });
  }

  /** 模拟卡片宿主，所有敏感操作均由 worker 的会话范围校验。 */
  const parent = { async postMessage(message) {
    if (closed || message?.jsonrpc !== '2.0') return;
    if (message.method === 'ui/notifications/initialized') {
      if (initialized) return;
      initialized = true;
      try {
        const { snapshot } = await rpc('snapshot', {});
        deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: snapshot } });
      } catch (error) {
        initialized = false;
        if (!closed) {
          const notice = document.createElement('p');
          notice.setAttribute('role', 'alert');
          notice.textContent = error.message || '审阅内容读取失败，请重新打开审阅。';
          body.prepend(notice);
        }
      }
      return;
    }
    if (message.id === undefined) return;
    try {
      let result;
      if (message.method === 'ui/initialize') {
        result = { protocolVersion: '2026-01-26', hostCapabilities: {}, hostInfo: { name: 'App 制作工坊', version: '1.0' } };
      } else if (message.method === 'tools/call' || message.method === 'ui/message') {
        result = await rpc(message.method, message.params);
      } else throw new Error('当前操作不可用');
      deliver({ jsonrpc: '2.0', id: message.id, result });
    } catch (error) {
      deliver({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: error.message || '操作失败' } });
    }
  } };

  /** 把卡片查询和事件限制在当前 Shadow DOM。 */
  const scopedDocument = new Proxy(document, {
    get(target, key) {
      if (key === 'getElementById') return (id) => root.getElementById(id);
      if (key === 'querySelector' || key === 'querySelectorAll') return root[key].bind(root);
      if (key === 'body' || key === 'documentElement') return body;
      if (key === 'head') return root;
      if (key === 'readyState') return 'complete';
      if (key === 'addEventListener' || key === 'removeEventListener') return body[key].bind(body);
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const overrides = {
    parent,
    addEventListener(name, callback, options) {
      if (name === 'message' || name === 'workshop-editor-updated') {
        const entries = listeners.get(name) ?? new Set();
        entries.add(callback);
        listeners.set(name, entries);
      } else {
        window.addEventListener(name, callback, options);
        realListeners.push([name, callback, options]);
      }
    },
    removeEventListener(name, callback, options) {
      listeners.get(name)?.delete(callback);
      window.removeEventListener(name, callback, options);
    },
    dispatchEvent(event) {
      for (const callback of listeners.get(event.type) ?? []) callback(event);
      return true;
    },
    setTimeout(callback, delay, ...args) {
      const id = window.setTimeout(() => { timeouts.delete(id); if (!closed) callback(...args); }, delay);
      timeouts.add(id);
      return id;
    },
    clearTimeout(id) { timeouts.delete(id); window.clearTimeout(id); },
    setInterval(callback, delay, ...args) {
      const id = window.setInterval(() => { if (!closed) callback(...args); }, delay);
      intervals.add(id);
      return id;
    },
    clearInterval(id) { intervals.delete(id); window.clearInterval(id); },
    requestAnimationFrame(callback) {
      const id = window.requestAnimationFrame((time) => { frames.delete(id); if (!closed) callback(time); });
      frames.add(id);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); window.cancelAnimationFrame(id); },
  };
  const scopedWindow = new Proxy(Object.create(null), {
    get(_target, key) {
      if (Object.hasOwn(overrides, key)) return overrides[key];
      const value = Reflect.get(window, key, window);
      return typeof value === 'function' ? value.bind(window) : value;
    },
    set(_target, key, value) {
      if (key === 'createV4ModelViewer' && typeof value === 'function') {
        // 模型控件持有 GPU 资源，关闭侧栏或切换卡片时主动释放。
        overrides[key] = (...args) => {
          const viewer = value(...args);
          const dispose = viewer.dispose.bind(viewer);
          viewers.add(viewer);
          viewer.dispose = () => {
            if (!viewers.delete(viewer)) return;
            dispose();
          };
          return viewer;
        };
      } else overrides[key] = value;
      return true;
    },
  });
  // 只短暂暴露当前作用域供脚本启动，项目数据始终通过结构化消息注入。
  const binding = `__workshopReview_${++orcaReviewNextBinding}`;
  window[binding] = { document: scopedDocument, window: scopedWindow };
  const runner = document.createElement('script');
  runner.textContent = `((document, window) => {\n${source}\n})(window[${JSON.stringify(binding)}].document, window[${JSON.stringify(binding)}].window);`;
  document.head.append(runner);
  runner.remove();
  delete window[binding];

  return {
    /** 停止卡片异步回调并清理该次挂载的监听器。 */
    close() {
      if (closed) return;
      closed = true;
      for (const id of timeouts) window.clearTimeout(id);
      for (const id of intervals) window.clearInterval(id);
      for (const id of frames) window.cancelAnimationFrame(id);
      for (const [name, callback, options] of realListeners) window.removeEventListener(name, callback, options);
      for (const viewer of viewers) viewer.dispose();
      listeners.clear();
      root.replaceChildren();
    },
  };
}
