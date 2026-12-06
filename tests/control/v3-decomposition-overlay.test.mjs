import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

/** 模拟标注层使用的 DOM 接口，记录节点身份、属性与点击事件。 */
function makeElement() {
  const handlers = new Map();
  const attributes = new Map();
  const classes = new Set();
  return {
    children: [], style: {}, hidden: false, parent: null,
    classList: {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } },
    remove() { this.parent.children = this.parent.children.filter((item) => item !== this); this.parent = null; },
    setAttribute(name, value) { attributes.set(name, value); },
    getAttribute(name) { return attributes.get(name); },
    addEventListener(name, fn) { handlers.set(name, fn); },
    click() { handlers.get('click')?.(); },
  };
}

/** 运行与插件相同的浏览器脚本入口。 */
async function createOverlay() {
  const source = await readFile(new URL('../../skills/app-workflow-control/assets/v3-decomposition-overlay.js', import.meta.url), 'utf8');
  const context = createContext({ document: { createElement: makeElement } });
  runInContext(source, context);
  const root = makeElement();
  const selected = [];
  const overlay = context.createV3DecompositionOverlay({ root, onSelect: (id) => selected.push(id) });
  return { root, selected, overlay };
}

test('按原图百分比生成编号并同步选择，刷新保留按钮身份', async () => {
  const { root, selected, overlay } = await createOverlay();
  const canvas = { width: 1000, height: 2000 };
  const entries = [
    { id: 'box', number: '1', title: '金币', bounds: { x: 100, y: 200, width: 300, height: 400 } },
    { id: 'other', number: '2', title: '钥匙', bounds: { x: 100, y: 200, width: 120, height: 100 } },
  ];
  overlay.render({ canvas, entries, selectedId: 'box', visible: true });
  assert.equal(root.hidden, false);
  const [bounds, marker, otherBounds, otherMarker] = root.children;
  assert.equal(bounds.className, 'v3-source-bounds');
  assert.equal(bounds.style.left, '10%');
  assert.equal(bounds.style.top, '10%');
  assert.equal(bounds.style.width, '30%');
  assert.equal(bounds.style.height, '20%');
  assert.equal(bounds.style.pointerEvents, 'none');
  assert.equal(marker.type, 'button');
  assert.equal(marker.className, 'v3-source-marker');
  assert.equal(marker.getAttribute('aria-label'), '1 金币');
  assert.equal(marker.getAttribute('aria-pressed'), 'true');
  assert.equal(marker.getAttribute('data-workshop-preview-control'), '');
  assert.equal(marker.style.pointerEvents, 'auto');
  assert.equal(otherBounds.style.left, bounds.style.left);
  assert.notEqual(otherMarker.style.transform, marker.style.transform);
  otherMarker.click();
  assert.deepEqual(selected, ['other']);
  overlay.render({ canvas, entries, selectedId: 'other', visible: true });
  assert.equal(root.children[1], marker);
  assert.equal(root.children[3], otherMarker);
  assert.equal(marker.getAttribute('aria-pressed'), 'false');
  assert.equal(otherMarker.getAttribute('aria-pressed'), 'true');
  assert.equal(otherMarker.classList.contains('selected'), true);
});

test('隐藏和删除条目后不留可操作标记', async () => {
  const { root, overlay } = await createOverlay();
  const canvas = { width: 100, height: 200 };
  const entry = { id: 'x', number: '9', title: '设置', bounds: { x: 98, y: 195, width: 2, height: 5 } };
  overlay.render({ canvas, entries: [entry], selectedId: null, visible: true });
  assert.equal(root.children[1].style.transform, 'translate(-26px, -26px)');
  overlay.render({ canvas, entries: [{ ...entry, deleted: true }], selectedId: null, visible: true });
  assert.equal(root.children.length, 0);
  overlay.render({ canvas, entries: [entry], selectedId: null, visible: false });
  assert.equal(root.hidden, true);
  overlay.render({ canvas: { width: 0, height: 1 }, entries: [entry], selectedId: null, visible: true });
  assert.equal(root.hidden, true);
});
