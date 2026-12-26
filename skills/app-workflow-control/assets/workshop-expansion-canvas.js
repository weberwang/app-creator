/** 阶段 2.5 的图只负责呈现和导航，取舍与改写由外层编辑器维护。 */
(() => {
  'use strict';

  /** 节点尺寸同时用于 HTML 卡片、连线端点和缩放边界。 */
  const width = 196, height = 94, padding = 22;
  const scopes = { required: '首版必做', optional: '首版可选', later: '后续版本', reserve: '仅预留', reject: '不采用' };
  const changes = { add: '＋增加', remove: '−移除', change: '调整' };

  /** 只写入可读文本，不拼接来自提案的标记、选择器或图形路径。 */
  function element(tag, name, text = '') {
    const item = document.createElement(tag);
    item.className = 'expansion-canvas' + (name ? '-' + name : '');
    item.textContent = text;
    return item;
  }

  /** 名称相同的操作仍可通过无障碍标签区分所属节点。 */
  function button(name, text, label, action) {
    const control = element('button', name, text);
    control.type = 'button';
    control.title = label;
    control.setAttribute('aria-label', label);
    control.addEventListener('click', action);
    return control;
  }

  /** 无排版引擎的宿主仍可读取节点、连线及操作。 */
  function style(item, properties) {
    if (item.style) Object.assign(item.style, properties);
  }

  /** 显式反馈边不参与分层，未标注的环仅切断指向当前祖先的边。 */
  function connect(graph) {
    const index = new Map();
    for (const node of graph.nodes) {
      index.set(node.id, { node, incoming: [], outgoing: [], rank: 0, before: [], after: [] });
    }
    const feedback = [];
    for (const edge of graph.edges) {
      const from = index.get(edge.from), to = index.get(edge.to);
      if (!from || !to) continue;
      const link = { from, to, label: edge.label || '' };
      if (edge.feedback) feedback.push(link);
      else {
        from.outgoing.push(link);
        to.incoming.push(link);
      }
    }
    const vertices = [...index.values()];
    // 先从自然入口遍历，避免把乱序输入中汇入已完成分支的边当成反馈。
    for (const start of [...vertices.filter(item => !item.incoming.length), ...vertices]) {
      if (start.visited) continue;
      const stack = [start];
      while (stack.length) {
        const current = stack.at(-1);
        current.cursor ??= 0;
        const link = current.outgoing[current.cursor++];
        if (!link) {
          current.visited = true;
          stack.pop();
        } else if (!link.to.visited) {
          if (link.to.cursor === undefined) stack.push(link.to);
          else {
            link.back = true;
            feedback.push(link);
          }
        }
      }
    }
    for (const item of vertices) {
      item.incoming = item.incoming.filter(link => !link.back);
      item.outgoing = item.outgoing.filter(link => !link.back);
    }
    return { vertices, feedback };
  }

  /** 按最长路径确定层级。折叠只截断本支，其他入口可达的汇合点仍保留。 */
  function layers(graph, folded) {
    const { vertices, feedback } = connect(graph);
    const queue = [];
    for (const item of vertices) {
      item.pending = item.incoming.length;
      item.visible = !item.pending;
      if (item.visible) queue.push(item);
    }
    const rows = [], links = [];
    for (const item of queue) {
      if (item.visible) (rows[item.rank] ??= []).push(item);
      for (const link of item.outgoing) {
        const child = link.to;
        if (item.visible && !folded.has(item.node.id)) {
          child.visible = true;
          child.rank = Math.max(child.rank, item.rank + 1);
          links.push(link);
        }
        if (--child.pending === 0) queue.push(child);
      }
    }
    // 跨层边在每个中间层占一个空位，避免越过真实节点；只在第一段标条件。
    const gaps = rows.map(() => []);
    for (const link of links) {
      let from = link.from;
      for (let rank = from.rank + 1; rank <= link.to.rank; rank++) {
        const end = rank === link.to.rank;
        const to = end ? link.to : { rank, before: [], after: [] };
        if (!end) rows[rank].push(to);
        gaps[rank - 1].push({ from, to, link: from === link.from ? link : null });
        from.after.push(to);
        to.before.push(from);
        from = to;
      }
    }
    return { rows, gaps, loops: feedback.filter(link => link.from.visible && link.to.visible) };
  }

  /** 双向按邻层重心稳定排序，让同源分支相邻、汇合点靠近其入口。 */
  function order(rows) {
    const count = rows.reduce((max, row) => Math.max(max, row.length), 0);
    /** 短行先居中，只有经过邻行排序后才确定槽位。 */
    function place(row) {
      row.forEach((item, i) => { item.slot = (count - row.length) / 2 + i; });
    }
    rows.forEach(place);
    for (const direction of ['before', 'after', 'before']) {
      for (const row of direction === 'before' ? rows : rows.slice().reverse()) {
        for (const item of row) {
          const neighbors = item[direction];
          item.center = neighbors.length ? neighbors.reduce((sum, other) => sum + other.slot, 0) / neighbors.length : item.slot;
        }
        row.sort((a, b) => a.center - b.center);
        place(row);
      }
    }
    return count;
  }

  /** 短标签只占一行，长条件预留两行，避免单条长文拉开整幅图。 */
  function labelSize(text) {
    const length = [...text].length;
    return { width: Math.min(166, length * 13 + 18), height: length > 11 ? 42 : 24 };
  }

  /** 分叉条件贴近终点，汇合条件贴近起点；同端有多个条件时各占独立的行。 */
  function bands(segments, horizontal) {
    const leading = new Map(), trailing = new Map();
    let step = 0;
    for (const segment of segments) {
      if (!segment.link?.label) continue;
      segment.merge = segment.to.before.length > 1;
      const side = segment.merge ? leading : trailing;
      const end = segment.merge ? segment.from : segment.to;
      segment.band = side.get(end) || 0;
      side.set(end, segment.band + 1);
      const size = labelSize(segment.link.label);
      step = Math.max(step, horizontal ? size.width : size.height);
    }
    const before = Math.max(0, ...leading.values()), after = Math.max(0, ...trailing.values());
    return { before: before * step, after: after * step, step };
  }

  /** 树从左到右，流程自上而下。用深度和横向槽位计算后统一映射到屏幕坐标。 */
  function layout(graph, folded) {
    const { rows, gaps, loops } = layers(graph, folded);
    const horizontal = graph.kind === 'overview';
    const depth = horizontal ? width : height, breadth = horizontal ? height : width;
    const stride = breadth + 24;
    const span = order(rows) * stride - 24;
    // 计算层间曲线前必须先确定后续层的横坐标，目标可能是跨层边的空位。
    for (const row of rows) {
      for (const item of row) item.lane = padding + breadth / 2 + item.slot * stride;
    }
    /** 统一转置节点和路径，避免两种布局的箭头偏移。 */
    function point(d, s) { return horizontal ? [d, s] : [s, d]; }
    const cards = [], lines = [], labels = [];
    /** 所有条件保留完整起止名称，读屏时无须依赖颜色及箭头方向。 */
    function condition(link, d, s, feedback = false) {
      labels.push({ link, feedback, position: point(d, s) });
    }
    let cursor = padding + (loops.length ? 22 : 0);
    for (const [rank, row] of rows.entries()) {
      for (const item of row) {
        item.start = cursor;
        if (item.node) cards.push({ item, position: point(cursor, item.lane - breadth / 2) });
        else lines.push({ path: 'M' + point(cursor, item.lane) + 'L' + point(cursor + depth, item.lane) });
      }
      const gap = gaps[rank], { before, after, step } = bands(gap, horizontal);
      const start = cursor + depth;
      const offset = loops.length ? 25 : 14;
      const bend = start + offset + before;
      const turn = gap.some(part => part.from.lane !== part.to.lane) ? 46 : 10;
      const end = bend + turn + after + offset;
      for (const { from, to, link, merge, band } of gap) {
        const mid = bend + turn / 2;
        const path = 'M' + point(start, from.lane) + 'L' + point(bend, from.lane)
          + 'C' + point(mid, from.lane) + ' ' + point(mid, to.lane) + ' ' + point(bend + turn, to.lane)
          + 'L' + point(end, to.lane);
        lines.push({ path, tip: to.node && point(end, to.lane) });
        if (link?.label) {
          const distance = offset + (band + .5) * step;
          condition(link, merge ? start + distance : end - distance, merge ? from.lane : to.lane);
        }
      }
      cursor = rank === rows.length - 1 ? start : end;
    }
    // 回路始终走图外，首层和尾层同样留足转弯空间，自环也能看清方向。
    let outer = span + padding;
    for (const link of loops) {
      const { from, to, label } = link;
      const size = labelSize(label || '反馈');
      const gutter = (horizontal ? size.height : size.width) / 2 + 15;
      const side = outer + gutter;
      const a = from.start + depth, b = to.start, x = from.lane + breadth / 4, y = to.lane + breadth / 4;
      const path = 'M' + point(a, x) + 'L' + point(a + 15, x) + 'L' + point(a + 15, side)
        + 'L' + point(b - 15, side) + 'L' + point(b - 15, y) + 'L' + point(b, y);
      lines.push({ path, feedback: true, tip: point(b, y) });
      condition(link, (a + b) / 2, side, true);
      outer += gutter * 2;
    }
    const [w, h] = point(cursor + padding + (loops.length ? 22 : 0), outer + padding);
    return { cards, lines, labels, w, h, horizontal };
  }

  /** SVG 仅绘制线条。箭头使用独立路径，多个画布无需共享或生成标记标识。 */
  function drawLines(scene) {
    /** 非浏览器环境依旧保留可遍历的连线结构。 */
    function shape(tag, attributes) {
      const item = document.createElementNS?.('http://www.w3.org/2000/svg', tag) || document.createElement(tag);
      for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, String(value));
      return item;
    }
    const svg = shape('svg', { width: scene.w, height: scene.h, 'aria-hidden': true });
    for (const { path, feedback, tip } of scene.lines) {
      const group = shape('g', { class: feedback ? 'is-feedback' : 'is-forward' });
      group.append(shape('path', { d: path, fill: 'none', stroke: 'currentColor' }));
      if (tip) {
        const arrow = scene.horizontal ? 'l-9,-4v8z' : 'l-4,-9h8z';
        group.append(shape('path', { d: 'M' + tip + arrow, fill: 'currentColor' }));
      }
      svg.append(group);
    }
    return svg;
  }

  /** 颜色之外再保留文字差异，不将详情、内部标识或源码写到画布。 */
  function badges(node) {
    const state = [];
    if (node.existing === true || node.kind === 'existing') state.push('已有');
    else if (node.existing === false || node.itemId) state.push('新增');
    if (node.recommended) state.push('推荐');
    if (node.selected) state.push('已选');
    if (Object.hasOwn(scopes, node.scope)) state.push(scopes[node.scope]);
    if (Object.hasOwn(changes, node.delta)) state.push(changes[node.delta]);
    if (node.invalid) state.push('待重评');
    return state;
  }

  /** 可下钻节点分开提供进入和查看详情操作；未下钻节点直接查看详情。 */
  function card({ item, position }, folded, toggle, open, select) {
    const { node } = item, [left, top] = position;
    const box = element('div', 'card');
    const status = badges(node);
    const detail = '查看' + node.label + '详情';
    const main = button('node', node.label, node.open ? '打开' + node.label : detail,
      () => node.open ? open(node) : select(node, box));
    style(box, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    if (node.kind === 'core' || node.kind === 'choice') box.setAttribute('data-kind', node.kind);
    if (node.selected) box.setAttribute('data-selected', 'true');
    if (node.invalid) box.setAttribute('data-invalid', 'true');
    if (Object.hasOwn(scopes, node.scope)) box.setAttribute('data-scope', node.scope);
    if (Object.hasOwn(changes, node.delta)) box.setAttribute('data-delta', node.delta);
    box.append(main);
    const tools = element('div', 'tools');
    if (node.open) {
      main.setAttribute('data-opens', 'true');
      tools.append(button('details', '详情', detail, () => select(node, box)));
    }
    let fold;
    if (item.outgoing.length) {
      const closed = folded.has(node.id);
      fold = button('fold', closed ? '＋' : '−', (closed ? '展开' : '收起') + node.label + '分支', () => toggle(node));
      fold.setAttribute('aria-expanded', String(!closed));
      tools.append(fold);
    }
    if (node.open || fold) box.append(tools);
    if (status.length) box.append(element('span', 'badges', status.join(' · ')));
    return { box, fold };
  }

  /** 鼠标可从空白区拖动画布。触屏和触控板沿用浏览器原生滚动及惯性。 */
  function pan(viewport) {
    let drag;
    /** 指针移出视口后仍可结束本次拖动，取消也不会留下旧坐标。 */
    function release(event) {
      if (!drag || drag.id !== event.pointerId) return;
      drag = null;
      viewport.setAttribute('data-dragging', 'false');
      if (viewport.hasPointerCapture?.(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    }
    viewport.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest?.('button')) return;
      drag = { id: event.pointerId, x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop };
      viewport.setPointerCapture?.(drag.id);
      viewport.setAttribute('data-dragging', 'true');
      viewport.focus?.({ preventScroll: true });
      event.preventDefault();
    });
    viewport.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      viewport.scrollLeft = drag.x - event.clientX;
      viewport.scrollTop = drag.y - event.clientY;
    });
    for (const type of ['pointercancel', 'pointerup', 'lostpointercapture']) viewport.addEventListener(type, release);
  }

  /** 相同投影可多处独立挂载，缩放、折叠和当前查看位置不跨项目共享。 */
  window.createExpansionCanvas = function createExpansionCanvas({ graph, onSelect, onOpen }) {
    const root = element('div', '');
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', graph.title);
    if (!graph.nodes.length) {
      root.append(element('p', 'empty', '当前范围内暂无节点'));
      return root;
    }
    const viewport = element('div', 'viewport'), sheet = element('div', 'sheet'), stage = element('div', 'stage');
    const bar = element('div', 'bar'), status = element('span', 'scale');
    const folded = new Set();
    let scene, active, current, scale = 1, mode = 'initial';
    const minus = button('zoom', '−', '缩小画布', () => zoom(scale / 1.25));
    const plus = button('zoom', '＋', '放大画布', () => zoom(scale * 1.25));
    const fit = button('fit', '适应画布', '适应画布', () => resize('fit'));
    const reset = button('reset', '展开全部', '展开全部分支', () => {
      folded.clear();
      render();
      viewport.focus?.();
    });
    status.setAttribute('role', 'status');
    bar.append(minus, status, plus, fit, reset, element('span', 'hint', '拖动空白处平移 · 聚焦后滚轮或 + / − 缩放 · 0 适应'));
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label', graph.title + '，方向键平移，加减键缩放，按 0 适应画布');
    sheet.append(stage);
    viewport.append(sheet);
    root.append(bar, viewport);

    /** 滚轮锚定指针，按键锚定视口中心。缩放前扣除小图居中产生的空白。 */
    function zoom(next, nextMode = 'manual', pointer) {
      const w = viewport.clientWidth || 0, h = viewport.clientHeight || 0;
      const bounds = pointer && viewport.getBoundingClientRect();
      const x = pointer ? pointer.clientX - bounds.left : w / 2;
      const y = pointer ? pointer.clientY - bounds.top : h / 2;
      const u = ((viewport.scrollLeft || 0) + x - Math.max(0, (w - scene.w * scale) / 2)) / scale;
      const v = ((viewport.scrollTop || 0) + y - Math.max(0, (h - scene.h * scale) / 2)) / scale;
      const minimum = w && h ? Math.min(.25, w / scene.w, h / scene.h) : .25;
      mode = nextMode;
      scale = Math.min(3, Math.max(minimum, next));
      style(sheet, { width: scene.w * scale + 'px', height: scene.h * scale + 'px' });
      style(stage, { transform: 'scale(' + scale + ')' });
      status.textContent = Math.round(scale * 1000) / 10 + '%';
      minus.disabled = scale <= minimum;
      plus.disabled = scale >= 3;
      if (!w || !h) return;
      if (mode === 'manual') {
        viewport.scrollLeft = Math.max(0, u * scale - x);
        viewport.scrollTop = Math.max(0, v * scale - y);
      } else {
        // 大图优先保证入口可读，完整鸟瞰由“适应画布”显式触发。
        const [x, y] = scene.cards[0].position;
        viewport.scrollLeft = Math.max(0, (x + width / 2) * scale - w / 2);
        viewport.scrollTop = Math.max(0, (y + height / 2) * scale - h / 2);
      }
    }

    /** 初次布局设定可读下限；主动适应后随宿主大小变化保持全图可见。 */
    function resize(nextMode) {
      const w = viewport.clientWidth, h = viewport.clientHeight;
      const ratio = w && h ? Math.min(1, w / scene.w, h / scene.h) : 1;
      zoom(nextMode === 'initial' ? Math.max(.8, ratio) : ratio, nextMode);
    }

    /** 当前查阅项与方案已选状态相互独立。 */
    function select(node, box) {
      active?.setAttribute('data-current', 'false');
      current = node;
      active = box;
      active.setAttribute('data-current', 'true');
      return onSelect(node);
    }

    /** 局部折叠后将键盘焦点还给新生成的同一分支控件。 */
    function toggle(node) {
      if (folded.has(node.id)) folded.delete(node.id);
      else folded.add(node.id);
      render(node);
    }

    /** 每次重排只重建视口内的图形，保留工具栏、事件和用户的手动缩放。 */
    function render(origin) {
      scene = layout(graph, folded);
      style(stage, { width: scene.w + 'px', height: scene.h + 'px' });
      stage.replaceChildren(drawLines(scene));
      reset.hidden = !folded.size;
      active = undefined;
      let restore;
      for (const { link, position: [x, y], feedback } of scene.labels) {
        const label = link.label || '反馈';
        const name = link.from.node.label + ' → ' + link.to.node.label + ' · ' + label;
        const text = element('span', 'condition', label);
        text.title = name;
        text.setAttribute('aria-label', name);
        if (feedback) text.setAttribute('data-feedback', 'true');
        style(text, { left: x + 'px', top: y + 'px', width: labelSize(label).width + 'px' });
        stage.append(text);
      }
      for (const entry of scene.cards) {
        const { box, fold } = card(entry, folded, toggle, onOpen, select);
        if (entry.item.node === origin) restore = fold;
        if (entry.item.node === current) {
          active = box;
          active.setAttribute('data-current', 'true');
        }
        stage.append(box);
      }
      if (mode === 'manual') zoom(scale);
      else resize(mode);
      restore?.focus?.();
    }

    /** 方向键沿用可滚动视口的原生行为，只接管本图的无修饰缩放键。 */
    root.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.key === '+' || event.key === '=') zoom(scale * 1.25);
      else if (event.key === '-') zoom(scale / 1.25);
      else if (event.key === '0') resize('fit');
      else return;
      event.preventDefault();
    });
    /** 只有主动聚焦空白视口才接管滚轮，保留页面滚动和浏览器缩放快捷键。 */
    viewport.addEventListener('wheel', event => {
      if (document.activeElement !== viewport || !event.deltaY || event.ctrlKey || event.metaKey
        || event.altKey || event.shiftKey || event.defaultPrevented) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      const delta = Math.max(-200, Math.min(200, event.deltaY * unit));
      event.preventDefault();
      zoom(scale * Math.pow(1.25, -delta / 100), 'manual', event);
    }, { passive: false });
    pan(viewport);
    render();
    if (window.ResizeObserver) {
      const observer = new window.ResizeObserver(() => {
        if (!viewport.isConnected) observer.disconnect();
        else if (mode !== 'manual') resize(mode);
      });
      observer.observe(viewport);
    }
    return root;
  };
})();
