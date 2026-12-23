import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { panel } from './project-review-view-harness.mjs';

const source = await readFile(new URL('../../skills/app-workflow-control/assets/workshop-viewer.js', import.meta.url), 'utf8');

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
