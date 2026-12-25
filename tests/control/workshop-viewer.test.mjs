import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { panel } from './project-review-view-harness.mjs';

const source = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-viewer.js', import.meta.url), 'utf8');

/** 复用卡片节点，另为缩放用例模拟坐标事件、鼠标捕获和有边界的滚动视口。 */
async function zoomViewer(kind = 'img') {
  const ui = await panel();
  const seed = ui.getNode('viewer-seed');
  /** 记录对话框各层的监听器，区分查看器快捷键和页面原生行为。 */
  function element(localName) {
    const handlers = new Map();
    return Object.assign(seed.cloneNode(), {
      localName,
      /** 只模拟当前用例需要的可编辑元素。 */
      closest() { return null; },
      /** 复制样式前保留一套独立的事件与指针状态。 */
      cloneNode() { return element(localName); },
      /** 图解副本中没有额外的查看按钮。 */
      querySelector() { return null; },
      /** 记录监听器归属。 */
      addEventListener(type, handler) { handlers.set(type, handler); },
      /** 返回事件是否被拦截，供未处理快捷键的断言使用。 */
      dispatch(type, data = {}) {
        const event = { target: this, button: 0, pointerType: 'mouse', pointerId: 1, ...data,
          /** 记录是否阻止默认行为。 */
          preventDefault() { this.defaultPrevented = true; },
          /** 模拟对话框内终止冒泡。 */
          stopPropagation() { this.stopped = true; } };
        handlers.get(type)?.(event);
        return Boolean(event.defaultPrevented);
      },
      /** 捕获后的移动事件会继续发给图片。 */
      setPointerCapture(id) { this.captured = id; },
      /** 取消事件和关闭都应释放捕获。 */
      hasPointerCapture(id) { return this.captured === id; },
      /** 释放后不再处理原拖动。 */
      releasePointerCapture() { this.captured = undefined; },
    });
  }
  const window = element('window');
  const document = Object.assign(element('document'), { body: element('body'), createElement: element,
    /** 文档级全屏监听器不参与本用例。 */
    removeEventListener() {} });
  runInNewContext(source, { window, document });
  const original = Object.assign(element(kind), { complete: true, naturalWidth: 400, naturalHeight: 200,
    offsetWidth: 400, offsetHeight: 200, alt: '设计稿' });
  /** 用类名区分图解和图集单格。 */
  original.classList.contains = name => name === kind;
  window.workshopViewer.open(original, {});
  const dialog = document.body.firstChild;
  const [bar, viewport] = dialog.firstChild.children;
  const picture = viewport.firstChild;
  // 宽图在 400 × 300 的视口上下各留白 50 像素，视口本身不从屏幕原点开始。
  Object.assign(viewport, { clientWidth: 400, clientHeight: 300,
    /** 保留视口偏移，区分屏幕坐标和滚动容器坐标。 */
    getBoundingClientRect() { return { left: 10, top: 20 }; } });
  /** 按当前 CSS 倍率模拟布局。 */
  const scale = () => Number(picture.style['--view-scale'] || 1);
  for (const [dimension, direction, size] of [['Width', 'Left', 400], ['Height', 'Top', 200]]) {
    const client = 'client' + dimension;
    let position = 0;
    // 图片宽高随倍率变化，滚动范围至少覆盖整个视口。
    Object.defineProperty(picture, client, { get: () => size * scale() });
    Object.defineProperty(viewport, 'scroll' + dimension, { get: () => Math.max(viewport[client], picture[client]) });
    Object.defineProperty(viewport, 'scroll' + direction, {
      /** 浏览器对未溢出的方向始终返回零。 */
      get() { return position; },
      /** 模拟浏览器原生滚动边界。 */
      set(value) { position = Math.max(0, Math.min(picture[client] - viewport[client], value)); },
    });
  }
  return { dialog, bar, viewport, picture, scale };
}

test('图片以光标下的像素为中心缩放，越过居中留白后仍锚定，双击可复位', async () => {
  const { viewport, picture, scale } = await zoomViewer();
  const point = { clientX: 110, clientY: 150 };
  assert.equal(viewport.dispatch('wheel', { ...point, deltaY: -100 }), true);
  assert.equal(scale(), 1.25);
  assert.equal(viewport.scrollLeft, 25);
  assert.equal(viewport.scrollTop, 0);
  assert.equal(viewport.dispatch('wheel', { ...point, deltaY: 100 }), true);
  assert.equal(scale(), 1);
  assert.equal(picture.dispatch('dblclick', point), true);
  assert.equal(scale(), 2);
  assert.equal(viewport.scrollLeft, 100);
  assert.equal(viewport.scrollTop, 30);
  picture.dispatch('dblclick', point);
  assert.equal(scale(), 1);
  assert.equal(viewport.scrollLeft + viewport.scrollTop, 0);
});

test('图片快捷键、倍率提示与按钮共用上下限，保留编辑和浏览器快捷键', async () => {
  const { dialog, bar, viewport, scale } = await zoomViewer();
  const status = bar.children.find(node => node.role === 'status');
  assert.equal(status.textContent, '100%');
  for (const event of [{ key: '+', ctrlKey: true }, { key: '-', metaKey: true }, { key: '=', isComposing: true },
    { key: '+', target: { isContentEditable: true } }, { key: '=', target: { closest: () => true } }, { key: 'Escape' }]) {
    assert.equal(dialog.dispatch('keydown', event), false);
  }
  assert.equal(viewport.dispatch('wheel', { deltaY: 100, ctrlKey: true }), false);
  assert.equal(viewport.dispatch('wheel', { deltaY: 100, shiftKey: true }), false);
  assert.equal(scale(), 1);
  for (const event of [{ key: '+' }, { key: '=' }, { code: 'NumpadAdd' }]) {
    assert.equal(dialog.dispatch('keydown', event), true);
    assert.equal(status.textContent, '150%');
    assert.equal(viewport.scrollLeft, 100);
    assert.equal(dialog.dispatch('keydown', { key: '0' }), true);
    assert.equal(scale(), 1);
  }
  for (let index = 0; index < 10; index++) dialog.dispatch('keydown', { key: '+' });
  assert.equal(scale(), 12);
  assert.equal(bar.children.find(node => node.textContent === '＋').disabled, true);
  dialog.dispatch('keydown', { code: 'NumpadSubtract' });
  assert.equal(scale(), 8);
  for (let index = 0; index < 10; index++) dialog.dispatch('keydown', { key: '-' });
  assert.equal(scale(), 0.5);
  assert.equal(bar.children.find(node => node.textContent === '−').disabled, true);
  bar.children.find(node => node.textContent === '适应窗口').dispatch('click');
  assert.equal(status.textContent, '100%');
});

test('放大后仅鼠标主键拖动，取消或关闭时释放捕获并停止处理图片事件', async () => {
  const { dialog, viewport, picture, scale } = await zoomViewer('style-image');
  const start = { clientX: 210, clientY: 170 };
  assert.equal(picture.dispatch('pointerdown', start), false);
  picture.dispatch('dblclick', start);
  assert.equal(picture.dispatch('pointerdown', { ...start, pointerType: 'touch' }), false);
  assert.equal(picture.dispatch('pointerdown', { ...start, button: 2 }), false);
  assert.equal(picture.dispatch('pointerdown', start), true);
  picture.dispatch('pointermove', { clientX: 140, clientY: 140 });
  assert.equal(viewport.scrollLeft, 270);
  assert.equal(viewport.scrollTop, 80);
  picture.dispatch('pointercancel');
  picture.dispatch('pointermove', start);
  assert.equal(viewport.scrollLeft, 270);
  assert.equal(picture.captured, undefined);
  picture.dispatch('pointerdown', start);
  dialog.close();
  assert.equal(picture.captured, undefined);
  assert.equal(viewport.dispatch('wheel', { deltaY: 100 }), false);
  assert.equal(dialog.dispatch('keydown', { key: '0' }), false);
  assert.equal(scale(), 2);
});

test('图解和布局草图仍由按钮缩放，鼠标滚动和键盘不被接管', async () => {
  for (const type of ['workshop-visual', 'div']) {
    const { dialog, bar, viewport, picture } = await zoomViewer(type);
    assert.equal(viewport.dispatch('wheel', { deltaY: -100 }), false);
    assert.equal(dialog.dispatch('keydown', { key: '+' }), false);
    assert.equal(picture.dispatch('dblclick'), false);
    bar.children.find(node => node.textContent === '＋').dispatch('click');
    assert.equal(type === 'div' ? picture.style['--view-scale'] : picture.style.zoom, '1.5');
  }
});

test('异步设计稿复用入口，解码失败后收起，重试按当前图源查看且不触发业务请求', async () => {
  const ui = await panel();
  const count = ui.requests.length;
  const image = ui.getNode('image');
  Object.assign(image, { id: 'image', localName: 'img', alt: '主稿', complete: true, naturalWidth: 400,
    naturalHeight: 300, src: 'data:image/png;base64,AAAA', closest: () => null });
  ui.imageEvent('load', image);
  const control = image.nextElementSibling;
  assert.equal(control.textContent, '全屏查看');
  ui.imageEvent('error', image);
  assert.equal(control.hidden, true);
  image.src = 'data:image/png;base64,BBBB';
  ui.imageEvent('load', image);
  assert.equal(image.nextElementSibling, control);
  assert.equal(control.hidden, false);
  control.dispatch('click');
  const dialog = ui.getNode('body').children.at(-1);
  const [bar, viewport] = dialog.firstChild.children;
  assert.equal(dialog.open, true);
  assert.equal(viewport.firstChild.src, image.src);
  assert.notEqual(viewport.firstChild, image);
  bar.children.find(node => node.textContent === '＋').dispatch('click');
  assert.equal(viewport.firstChild.style['--view-scale'], '1.5');
  assert.equal(image.style['--view-scale'], undefined);
  dialog.close();
  assert.equal(dialog.removed, true);
  assert.equal(ui.requests.length, count);
});

test('仅在宿主允许时请求全屏，提前关闭会恢复原模式，已有全屏不会被退出', async () => {
  const window = { addEventListener() {} };
  runInNewContext(source, { window, document: {} });
  const { connect, expandHost } = window.workshopViewer;
  const modes = [];
  /** 延迟一轮返回，模拟进入全屏尚未收到回执时关闭。 */
  async function request(method, { mode }) {
    assert.equal(method, 'ui/request-display-mode');
    modes.push(mode);
    return { mode };
  }
  connect(request, {});
  await expandHost(true);
  await expandHost(false);
  const availableDisplayModes = ['inline', 'fullscreen'];
  connect(request, { availableDisplayModes, displayMode: 'fullscreen' });
  await expandHost(true);
  await expandHost(false);
  assert.deepEqual(modes, []);
  connect(request, { availableDisplayModes, displayMode: 'inline' });
  await Promise.all([expandHost(true), expandHost(false)]);
  assert.deepEqual(modes, ['fullscreen', 'inline']);
});
