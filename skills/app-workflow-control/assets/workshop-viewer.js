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

  /** 不接管浏览器缩放、输入法及可编辑控件的操作。 */
  function ignoresZoom(event) {
    return event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey
      || event.target.isContentEditable || event.target.closest('input, textarea, select, [role="textbox"]');
  }

  /** 只在图片副本上捕获鼠标，触屏继续使用浏览器原生滚动和惯性。 */
  function enablePan(dialog, viewport, content) {
    let drag;

    /** 失去捕获、关闭或缩放时丢弃旧坐标，避免下次移动跳回原处。 */
    function stopDrag(event) {
      if (!drag || (event && drag.id !== event.pointerId)) return;
      const { id } = drag;
      drag = undefined;
      content.classList.toggle('workshop-view-dragging', false);
      if (content.hasPointerCapture(id)) content.releasePointerCapture(id);
    }

    /** 在图片上捕获，避免拖到留白松开时触发视口的点击关闭。 */
    content.addEventListener('pointerdown', (event) => {
      if (!dialog.open || event.pointerType !== 'mouse' || event.button !== 0 || ignoresZoom(event)
        || (viewport.scrollWidth <= viewport.clientWidth && viewport.scrollHeight <= viewport.clientHeight)) return;
      drag = { id: event.pointerId, x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop };
      content.setPointerCapture(drag.id);
      content.classList.add('workshop-view-dragging');
      event.preventDefault();
    });
    /** 滚动容器自动把每个方向的位移限制在图片边缘。 */
    content.addEventListener('pointermove', (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      viewport.scrollLeft = drag.x - event.clientX;
      viewport.scrollTop = drag.y - event.clientY;
    });
    content.addEventListener('pointerup', stopDrag);
    content.addEventListener('pointercancel', stopDrag);
    content.addEventListener('lostpointercapture', stopDrag);
    return stopDrag;
  }

  /** 只复制已渲染的只读内容，保留原卡缩放、滚动、选项和未提交输入。 */
  function open(source, origin, title) {
    if (active || source.hidden) return;
    const image = source.localName === 'img';
    if (image && (!source.complete || !source.naturalWidth)) return;
    const diagram = source.classList.contains('workshop-visual');
    // 风格参考图是图集中的单格，布局草图和正文图解仍保留原有滚动行为。
    const interactive = image || source.classList.contains('style-image');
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
    const stopDrag = interactive && enablePan(dialog, viewport, content);
    const status = interactive && document.createElement('span');
    const minus = button('−', () => resize(scale / 1.5));
    const plus = button('＋', () => resize(scale * 1.5));
    const fit = button('适应窗口', () => resize(1));
    const close = button('关闭', () => dialog.close());
    minus.setAttribute('aria-label', '缩小');
    plus.setAttribute('aria-label', '放大');
    close.autofocus = true;

    /** 按图片内的相对位置锚定鼠标，按钮和键盘则锚定视口中心。 */
    function resize(next, pointer) {
      if (interactive) stopDrag();
      const bounds = pointer && viewport.getBoundingClientRect();
      const x = pointer ? pointer.clientX - bounds.left : viewport.clientWidth / 2;
      const y = pointer ? pointer.clientY - bounds.top : viewport.clientHeight / 2;
      const width = interactive ? content.clientWidth : viewport.scrollWidth;
      const height = interactive ? content.clientHeight : viewport.scrollHeight;
      // 窄图或横图会在一侧留白，必须扣除居中边距，否则放大越过留白时锚点会漂移。
      const u = width && (viewport.scrollLeft + x - Math.max(0, (viewport.clientWidth - width) / 2)) / width;
      const v = height && (viewport.scrollTop + y - Math.max(0, (viewport.clientHeight - height) / 2)) / height;
      scale = Math.min(12, Math.max(0.5, next));
      if (diagram) content.style.zoom = String(scale);
      else content.style.setProperty('--view-scale', String(scale));
      if (interactive) {
        status.textContent = Math.round(scale * 100) + '%';
        content.classList.toggle('workshop-view-pannable', scale > 1);
        // 到达边界时按钮会被禁用，保留对话框内的键盘焦点以便反向缩放。
        if ((scale <= 0.5 && document.activeElement === minus) || (scale >= 12 && document.activeElement === plus)) {
          viewport.focus({ preventScroll: true });
        }
      }
      minus.disabled = scale <= 0.5;
      plus.disabled = scale >= 12;
      if (!width || !height) return;
      viewport.scrollLeft = u * (interactive ? content.clientWidth : viewport.scrollWidth) - x;
      viewport.scrollTop = v * (interactive ? content.clientHeight : viewport.scrollHeight) - y;
    }

    /** 系统退出全屏时同步收起对话框，避免还要再按一次 Esc。 */
    function onFullscreenChange() {
      if (document.fullscreenElement !== surface && dialog.open) dialog.close();
    }

    bar.append(name);
    if (interactive) {
      content.classList.add('workshop-view-zoomable');
      const help = document.createElement('small');
      help.className = 'workshop-view-help';
      help.textContent = '滚轮或 + / = / − 缩放 · 双击放大或复位 · 放大后拖动平移 · 0 适应窗口';
      viewport.setAttribute('aria-label', help.textContent);
      status.className = 'workshop-view-scale';
      status.setAttribute('role', 'status');
      status.title = '相对适应窗口的缩放比例';
      status.textContent = '100%';
      bar.append(help, status);

      /** 只处理对话框内未被占用的按键，不覆盖浏览器快捷键。 */
      dialog.addEventListener('keydown', (event) => {
        if (!dialog.open || ignoresZoom(event)) return;
        if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') resize(scale * 1.5);
        else if (event.key === '-' || event.code === 'NumpadSubtract') resize(scale / 1.5);
        else if (event.key === '0') resize(1);
        else return;
        event.preventDefault();
        event.stopPropagation();
      });
      /** 统一行、页和像素滚动量，限制单次跳幅，保留触控板细粒度输入。 */
      viewport.addEventListener('wheel', (event) => {
        if (!dialog.open || ignoresZoom(event) || event.shiftKey || !event.deltaY) return;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
        const delta = Math.max(-200, Math.min(200, event.deltaY * unit));
        event.preventDefault();
        event.stopPropagation();
        resize(scale * Math.pow(1.25, -delta / 100), event);
      }, { passive: false });
      /** 双击同一图片在细节和完整构图间切换。 */
      content.addEventListener('dblclick', (event) => {
        if (!dialog.open || ignoresZoom(event) || event.button !== 0) return;
        event.preventDefault();
        resize(scale > 1 ? 1 : 2, event);
      });
    }
    bar.append(minus, plus, fit, close);
    viewport.append(content);
    surface.append(bar, viewport);
    dialog.append(surface);
    /** 事件只挂在对话框及其后代上，移除节点前主动释放拖动与全屏状态。 */
    dialog.addEventListener('close', () => {
      if (interactive) stopDrag();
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
