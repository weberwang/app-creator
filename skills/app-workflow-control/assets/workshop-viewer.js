(() => {
  'use strict';

  let active;
  let inlineReview = false;
  let request;
  let context = {};
  let expanded = false;
  let owned = false;
  let switching = false;

  /** 复用卡片的 RPC 编号与宿主身份校验，不另开工具或读取图片。 */
  function connect(rawRequest, hostContext, nested) {
    request = rawRequest;
    context = hostContext || {};
    inlineReview = nested;
  }

  /** 只恢复本次查看切换的宿主模式。快速关闭时等进入回执落定，再按最新意图退出。 */
  async function expandHost(open) {
    expanded = open;
    if (inlineReview) {
      window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-viewer', params: { open } }, '*');
      return;
    }
    if (switching || !request) return;
    const mode = open ? 'fullscreen' : 'inline';
    if (!context.availableDisplayModes?.includes(mode) || (open ? context.displayMode === mode : !owned)) return;
    switching = true;
    try {
      const result = await request('ui/request-display-mode', { mode });
      context.displayMode = result?.mode;
      owned = result?.mode === 'fullscreen';
    } catch {
      // 宿主可以拒绝切换，卡内模态视图仍可直接阅读和关闭。
    } finally {
      switching = false;
      if (open !== expanded) void expandHost(expanded);
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
    if (event.data.method === 'ui/notifications/workshop-hidden') active?.close();
    if (event.data.method === 'ui/notifications/host-context-changed') {
      context = { ...context, ...event.data.params };
      if (context.displayMode !== 'fullscreen') owned = false;
    }
  });

  /** 全屏按钮不参与表单提交，也不会触发父级的选稿操作。 */
  function button(label, action) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', (event) => {
      event.stopPropagation();
      action();
    });
    return control;
  }

  /** 使用当前图源，复用同一图片节点的审阅标签切换后不会指向上一稿。 */
  function trigger(source, title) {
    const control = button('全屏查看', () => open(source, control, title));
    control.className = 'workshop-view-trigger';
    control.setAttribute('aria-haspopup', 'dialog');
    return control;
  }

  /** 浏览器不允许直接将 dialog 全屏化，实际申请的是内部容器。 */
  async function expand(dialog, surface) {
    if (document.fullscreenEnabled && !document.fullscreenElement && surface.requestFullscreen) {
      try {
        await surface.requestFullscreen();
        if (!dialog.open && document.fullscreenElement === surface) await document.exitFullscreen();
        return;
      } catch {
        // 嵌套沙箱可能拒绝浏览器全屏，改由工坊外层扩展当前卡片。
      }
    }
    if (dialog.open) void expandHost(true);
  }

  /** 只复制已渲染的只读内容，保留原卡缩放、滚动、选项和未提交输入。 */
  function open(source, origin, title) {
    if (active || source.hidden) return;
    const image = source.localName === 'img';
    if (image && (!source.complete || !source.naturalWidth)) return;
    const diagram = source.classList.contains('workshop-visual');
    const dialog = document.createElement('dialog');
    dialog.className = 'workshop-viewer';
    const surface = document.createElement('div');
    surface.className = 'workshop-view-surface';
    const bar = document.createElement('div');
    bar.className = 'workshop-view-bar';
    const name = document.createElement('strong');
    name.textContent = title || source.alt || source.getAttribute('aria-label') || '图片预览';
    dialog.setAttribute('aria-label', name.textContent);
    const viewport = document.createElement('div');
    viewport.className = 'workshop-view-viewport';
    viewport.tabIndex = 0;
    const content = source.cloneNode(true);
    content.removeAttribute('id');
    content.removeAttribute('aria-hidden');
    if (diagram) content.querySelector('.workshop-view-trigger')?.remove();
    if (image) {
      content.removeAttribute('style');
      content.loading = 'eager';
      content.draggable = false;
    }
    if (!diagram) {
      // 设计稿、精灵图中的单格和布局草图均按自身比例适配，独立于卡片的最大高度。
      const ratio = image ? source.naturalWidth / source.naturalHeight : source.offsetWidth / source.offsetHeight;
      content.style.maxWidth = 'none';
      content.style.setProperty('--view-ratio', String(ratio));
      content.classList.add('workshop-view-picture');
    }
    let scale = 1;
    const minus = button('−', () => resize(scale / 1.5));
    const plus = button('＋', () => resize(scale * 1.5));
    const fit = button('适应窗口', () => resize(1));
    const close = button('关闭', () => dialog.close());
    minus.setAttribute('aria-label', '缩小');
    plus.setAttribute('aria-label', '放大');
    close.autofocus = true;

    /** 以当前可见区域的中心为基准缩放，超出部分可用触摸、滚轮和方向键平移。 */
    function resize(next) {
      const x = (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth;
      const y = (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight;
      scale = Math.min(12, Math.max(0.5, next));
      if (diagram) content.style.zoom = String(scale);
      else content.style.setProperty('--view-scale', String(scale));
      minus.disabled = scale <= 0.5;
      plus.disabled = scale >= 12;
      viewport.scrollLeft = x * viewport.scrollWidth - viewport.clientWidth / 2;
      viewport.scrollTop = y * viewport.scrollHeight - viewport.clientHeight / 2;
    }

    /** 系统退出全屏时同步收起对话框，避免还要再按一次 Esc。 */
    function onFullscreenChange() {
      if (document.fullscreenElement !== surface && dialog.open) dialog.close();
    }

    bar.append(name, minus, plus, fit, close);
    viewport.append(content);
    surface.append(bar, viewport);
    dialog.append(surface);
    dialog.addEventListener('close', () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement === surface) void document.exitFullscreen().catch(() => {});
      if (expanded) void expandHost(false);
      dialog.remove();
      active = undefined;
      if (origin.isConnected) origin.focus({ preventScroll: true });
    });
    viewport.addEventListener('click', (event) => {
      if (event.target === viewport) dialog.close();
    });
    document.body.append(dialog);
    active = dialog;
    dialog.showModal();
    document.addEventListener('fullscreenchange', onFullscreenChange);
    void expand(dialog, surface);
  }

  // 图片会随分页、重试与同批交稿异步出现。只为解码成功的卡内图片挂载一次入口。
  const triggers = new WeakMap();
  document.addEventListener?.('load', ({ target }) => {
    if (target.localName !== 'img' || !target.naturalWidth || target.closest('button, dialog, a')) return;
    const existing = triggers.get(target);
    if (existing) {
      existing.hidden = false;
      return;
    }
    const control = trigger(target);
    const frame = target.closest('.image-frame, .comparison-window, #layout-design-frame, #preview');
    const actions = target.id === 'diagram-image' ? 'diagram-size' : target.id === 'image' && frame?.id === 'image-frame' ? 'image-size' : '';
    const anchor = (actions && document.getElementById(actions)) || frame || target;
    anchor.after(control);
    triggers.set(target, control);
    // 拖动动画帧和选择节点仍归原编辑器处理。
    if (!target.closest('#preview, .image-surface, #layout-design-frame')) {
      target.classList.add('workshop-view-clickable');
      target.addEventListener('click', () => open(target, control));
    }
  }, true);
  document.addEventListener?.('error', ({ target }) => {
    const control = triggers.get(target);
    if (control) control.hidden = true;
  }, true);

  window.workshopViewer = { trigger, open, connect, expandHost };
})();
