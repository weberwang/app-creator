import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-expansion-canvas.js', import.meta.url), 'utf8');

/** 在同一条路径覆盖分叉、汇合和回流，额外保留一个无连线的设计。 */
function example(kind = 'direction') {
  return {
    id: 'private:graph', kind, title: '回顾方向',
    nodes: [
      { id: 'private:start', label: '完成任务', kind: 'core', existing: true },
      { id: 'private:left', label: '回顾路线', kind: 'choice', open: 'private:child',
        itemId: 'private:item', scope: 'required', selected: true, recommended: true, delta: 'add' },
      { id: 'private:right', label: '跳过回顾', kind: 'action', scope: 'later', delta: 'remove' },
      { id: 'private:end', label: '继续挑战', kind: 'result', scope: 'reserve', delta: 'change' },
      { id: 'private:other', label: '保存回放', kind: 'support', scope: 'reject', invalid: true, detail: 'private:source' },
    ],
    edges: [
      { from: 'private:start', to: 'private:left', label: '查看' },
      { from: 'private:start', to: 'private:right', label: '跳过' },
      { from: 'private:left', to: 'private:end', label: '回顾完毕' },
      { from: 'private:right', to: 'private:end', label: '直接前往' },
      { from: 'private:end', to: 'private:start', label: '再次尝试', feedback: true },
    ],
  };
}

/** 只模拟卡片使用的事件、布局值和焦点，最小模式与工坊编辑器测试一致。 */
function mount(graph, minimal = false) {
  const window = {}, document = { createElement: element };
  const events = [];
  /** 记录节点和事件以复验重排后操作；不读取图像或实际宿主。 */
  function element(tag) {
    const listeners = new Map();
    const item = {
      tag, children: [],
      /** 保留可访问属性。 */
      setAttribute(name, value) { this[name] = value; },
      /** 追加子节点。 */
      append(...items) { this.children.push(...items); },
      /** 替换整棵图。 */
      replaceChildren(...items) { this.children = items; },
      /** 注册单个事件。 */
      addEventListener(type, callback) { listeners.set(type, callback); },
      /** 记录快捷键、滚轮和鼠标事件是否被接管。 */
      emit(type = 'click', data = {}) {
        const event = { target: this, pointerId: 1, button: 0, pointerType: 'mouse', ...data,
          /** 标记原生事件已被接管。 */
          preventDefault() { this.defaultPrevented = true; } };
        listeners.get(type)(event);
        return Boolean(event.defaultPrevented);
      },
    };
    if (!minimal) Object.assign(item, {
      style: {}, scrollLeft: 0, scrollTop: 0, clientWidth: 0, clientHeight: 0,
      /** 忽略非按钮元素。 */
      closest(selector) { return selector === tag ? item : null; },
      /** 聚焦后才能接管滚轮。 */
      focus() { document.activeElement = this; },
      /** 限定鼠标拖动归属。 */
      setPointerCapture(id) { this.capture = id; },
      /** 模拟浏览器指针捕获状态。 */
      hasPointerCapture(id) { return this.capture === id; },
      /** 释放本次拖动。 */
      releasePointerCapture() { this.capture = undefined; },
      /** 相对视口有偏移时校验指针锚点。 */
      getBoundingClientRect() { return { left: 10, top: 30 }; },
    });
    return item;
  }
  if (!minimal) document.createElementNS = (namespace, tag) => Object.assign(element(tag), { namespace });
  runInNewContext(script, { window, document });
  const root = window.createExpansionCanvas({ graph,
    onSelect: node => events.push(['select', node]), onOpen: node => events.push(['open', node]) });
  /** 只从活动树读取，避免把折叠前的节点计入结果。 */
  function nodes(item = root) { return [item, ...item.children.flatMap(nodes)]; }
  /** 查询组件内的固定角色。 */
  function all(name) { return nodes().filter(item => item.className === 'expansion-canvas-' + name); }
  /** 按无障碍名称查询唯一按钮。 */
  function control(name) {
    const buttons = nodes().filter(item => item.tag === 'button' && item['aria-label'] === name);
    assert.equal(buttons.length, 1, name);
    return buttons[0];
  }
  return { root, all, nodes, control, events, document };
}

test('无 SVG 和布局接口时节点仍可打开或查阅，全部状态可读且不展示内部字段', () => {
  const graph = example();
  const { root, events, control, all } = mount(graph, true);
  assert.equal(root['aria-label'], graph.title);
  assert.equal(all('node').length, 5);
  control('打开回顾路线').emit();
  control('查看回顾路线详情').emit();
  control('查看完成任务详情').emit();
  assert.deepEqual(events, [['open', graph.nodes[1]], ['select', graph.nodes[1]], ['select', graph.nodes[0]]]);
  assert.doesNotMatch(JSON.stringify(root), /private:/);
  const states = all('badges').map(item => item.textContent).join(' ');
  for (const label of ['已有', '新增', '推荐', '已选', '首版必做', '后续版本', '仅预留', '不采用', '增加', '移除', '调整', '待重评']) {
    assert.ok(states.includes(label), label);
  }
  assert.equal(all('condition').find(item => item.textContent === '查看')['aria-label'], '完成任务 → 回顾路线 · 查看');
  assert.equal(mount({ title: '空图', nodes: [], edges: [] }, true).all('empty').length, 1);
});

test('树与流程按不同方向分层，跨层连线绕开中间卡片，显式与未标记回路均可结束布局', () => {
  for (const kind of ['overview', 'direction', 'interaction', 'vision', 'plan']) {
    const graph = example(kind);
    graph.edges.push({ from: 'private:start', to: 'private:end', label: '直达' },
      { from: 'private:left', to: 'private:left', label: '再看一次' });
    const original = structuredClone(graph);
    const { all, nodes } = mount(graph);
    assert.deepEqual(graph, original);
    const svg = nodes().find(item => item.tag === 'svg');
    assert.equal(svg.namespace, 'http://www.w3.org/2000/svg');
    assert.equal(svg.children.filter(group => group.class === 'is-feedback').length, 2);
    assert.equal(svg.children.filter(group => group.children.length === 2).length, graph.edges.length);
    assert.equal(all('condition').length, graph.edges.length);
    assert.equal(new Set(all('condition').map(item => item.style.left + ',' + item.style.top)).size, graph.edges.length);
    for (const path of nodes().filter(item => item.tag === 'path')) assert.doesNotMatch(path.d, /undefined|NaN|Infinity/);
    const cards = new Map(all('card').map(item => [item.children[0].textContent, item.style]));
    const axis = kind === 'overview' ? 'left' : 'top';
    assert.ok(parseFloat(cards.get('完成任务')[axis]) < parseFloat(cards.get('回顾路线')[axis]));
    assert.equal(cards.get('回顾路线')[axis], cards.get('跳过回顾')[axis]);
    assert.ok(parseFloat(cards.get('跳过回顾')[axis]) < parseFloat(cards.get('继续挑战')[axis]));
    assert.equal(new Set([...cards.values()].map(item => item.left + ',' + item.top)).size, 5);
    for (const box of cards.values()) {
      assert.ok(parseFloat(box.left) + parseFloat(box.width) <= Number(svg.width));
      assert.ok(parseFloat(box.top) + parseFloat(box.height) <= Number(svg.height));
    }
  }
});

test('只折叠本支，其他入口可达的汇合点仍保留，展开和焦点恢复不触发选择', () => {
  const { all, control, events, document } = mount(example());
  control('收起回顾路线分支').emit();
  assert.equal(control('展开回顾路线分支')['aria-expanded'], 'false');
  assert.equal(document.activeElement, control('展开回顾路线分支'));
  assert.equal(all('node').length, 5);
  assert.equal(all('condition').some(item => item.textContent === '回顾完毕'), false);
  control('收起跳过回顾分支').emit();
  assert.equal(all('node').length, 4);
  assert.equal(all('condition').some(item => item.textContent === '再次尝试'), false);
  control('收起完成任务分支').emit();
  assert.deepEqual(all('node').map(item => item.textContent), ['完成任务', '保存回放']);
  control('展开完成任务分支').emit();
  assert.equal(all('node').length, 4);
  control('展开全部分支').emit();
  assert.equal(all('node').length, 5);
  assert.equal(all('condition').length, 5);
  assert.deepEqual(events, []);
});

test('窄视口可适应全图，滚轮只在聚焦后锚定指针，拖动能取消并保留浏览器快捷键', () => {
  const { root, all, control } = mount(example());
  const [viewport] = all('viewport'), [sheet] = all('sheet');
  Object.assign(viewport, { clientWidth: 300, clientHeight: 260 });
  const point = { clientX: 120, clientY: 140, deltaY: -100 };
  assert.equal(viewport.emit('wheel', point), false);
  assert.equal(viewport.emit('pointerdown', { ...point, pointerType: 'touch' }), false);
  assert.equal(viewport.emit('pointerdown', { ...point, target: control('打开回顾路线') }), false);
  assert.equal(viewport.emit('pointerdown', point), true);
  viewport.emit('pointermove', { clientX: 80, clientY: 100 });
  viewport.emit('pointercancel');
  viewport.emit('pointermove', { clientX: 10, clientY: 10 });
  assert.deepEqual([viewport.scrollLeft, viewport.scrollTop, viewport.capture], [40, 40, undefined]);
  assert.equal(viewport.emit('wheel', { ...point, ctrlKey: true }), false);
  assert.equal(viewport.emit('wheel', point), true);
  assert.equal(all('scale')[0].textContent, '125%');
  assert.deepEqual([viewport.scrollLeft, viewport.scrollTop], [77.5, 77.5]);
  assert.equal(root.emit('keydown', { key: '+', metaKey: true }), false);
  assert.equal(root.emit('keydown', { key: '-' }), true);
  assert.equal(all('scale')[0].textContent, '100%');
  control('放大画布').emit();
  assert.equal(all('scale')[0].textContent, '125%');
  assert.equal(root.emit('keydown', { key: '0' }), true);
  assert.ok(parseFloat(sheet.style.width) <= 300 && parseFloat(sheet.style.height) <= 260);
  for (let i = 0; i < 15; i++) root.emit('keydown', { key: '+' });
  assert.equal(control('放大画布').disabled, true);
  control('适应画布').emit();
  assert.equal(control('放大画布').disabled, false);
});
