import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { digest } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { renderTargetPreview } from '../../skills/app-workflow-control/scripts/runtime/target-preview.mjs';

/** 只在临时目录中使用数值已知的 RGBA 样本，不接触任何用户图稿或运行截图。 */
async function fixture(t) {
  const repo = await mkdtemp(join(tmpdir(), 'target-preview-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const pixels = Buffer.from([
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0,
    0, 0, 0, 0, 255, 0, 0, 128, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255,
  ]);
  const bytes = await sharp(pixels, { raw: { width: 3, height: 3, channels: 4 } }).png().toBuffer();
  const assetRef = { path: 'tile.png', sha256: digest(bytes) };
  await writeFile(join(repo, assetRef.path), bytes);
  const viewport = { width: 180, height: 90 };
  const safeArea = { x: 0, y: 0, ...viewport };
  const tile = { x: 2, y: 4, width: 3, height: 3 };
  const components = [
    { id: 'panel', role: 'container', bounds: safeArea },
    { id: 'tile', role: 'asset', artTarget: '图集', bounds: tile },
    { id: 'bg', role: 'solid', artTarget: '底色', bounds: safeArea },
    { id: 'other', role: 'solid', artTarget: '其他', bounds: safeArea, stateIds: ['other'] },
  ].map(item => ({ groupId: 'game', stateIds: ['start'], name: item.id, ...item }));
  const nodes = components.map(({ id, bounds }, index) => ({
    id, bounds, parentId: index ? 'panel' : null, axisAlignment: { horizontal: 'left', vertical: 'top' },
    clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '靠左上', zOrder: [0, 2, 1, 3][index],
  }));
  const groups = [{ id: 'game', art: [
    { target: '图集', kind: 'asset', assetRef },
    { target: '底色', kind: 'solid', color: '#0000ff' },
    { target: '其他', kind: 'solid', color: '#00ff00' },
  ] }];
  const assets = [{ componentId: 'tile', assetRef, transparent: true }];
  return { repo, viewport, safeArea, components, nodes, groups, stateId: 'start', assets };
}

/** 对合成夹具取固定坐标验证图像运算，不对美术效果作评分或验收。 */
async function samples(input) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return (x, y) => {
    const i = (y * info.width + x) * 4;
    return [...data.subarray(i, i + 4)];
  };
}

test('代表状态按层序和绝对布局叠放，透明区域保留底色，另附独立标注', async t => {
  const config = await fixture(t);
  const { assembled, annotation } = await renderTargetPreview(config);
  const view = await sharp(assembled).metadata();
  const panel = await sharp(annotation).metadata();
  assert.deepEqual([view.width, view.height, view.format], [180, 90, 'png']);
  assert.ok(panel.width > view.width && panel.height >= view.height && panel.format === 'png');
  const pixel = await samples(assembled);
  assert.deepEqual(pixel(2, 4), [255, 0, 0, 255]);
  assert.deepEqual(pixel(4, 4), [0, 0, 255, 255]);
  assert.ok(Math.abs(pixel(3, 5)[0] - 128) <= 1 && Math.abs(pixel(3, 5)[2] - 127) <= 1);
  assert.deepEqual(await renderTargetPreview(config), { assembled, annotation });
});

test('组合预览允许有依据的面板外角标，父级遮罩仍可阻止越界', async t => {
  const config = await fixture(t);
  const panel = { ...config.safeArea, x: 3, width: config.safeArea.width - 3 };
  config.nodes[0].bounds = config.components[0].bounds = panel;
  config.nodes[2].parentId = null;
  config.nodes[1].visualOverflow = { reason: '角标突出面板左边缘' };
  await renderTargetPreview(config);
  config.nodes[0].clipPolicy = 'mask';
  await assert.rejects(renderTargetPreview(config), /祖先.*裁切/);
});

test('普通图片不能利用拉伸把不同比例的原件压进同一外框', async t => {
  const config = await fixture(t);
  Object.assign(config.components[1].bounds, { width: 15, height: 8 });
  config.assets[0].fit = 'stretch';
  await assert.rejects(renderTargetPreview(config), /非等比拉伸/);
});

test('按指定帧和稀疏网格生成组件，不能填充数据未选中的位置', async t => {
  const config = await fixture(t);
  Object.assign(config.components[1].bounds, { width: 15, height: 8 });
  Object.assign(config.assets[0], {
    transparent: false, frame: { x: 1, y: 0, width: 1, height: 1 }, fit: 'stretch',
    grid: { columns: 3, rows: 2, gapX: 1, gapY: 1, cells: [0, 5] },
  });
  const pixel = await samples((await renderTargetPreview(config)).assembled);
  assert.deepEqual(pixel(2, 4), [0, 255, 0, 255]);
  assert.deepEqual(pixel(6, 4), [0, 0, 255, 255]);
  assert.deepEqual(pixel(10, 5), [0, 0, 255, 255]);
  assert.deepEqual(pixel(16, 11), [0, 255, 0, 255]);
});

test('九宫格固定角和透明边，沿用正式切片的尺寸边界', async t => {
  const config = await fixture(t);
  Object.assign(config.components[1].bounds, { width: 12, height: 6 });
  config.assets[0].nineSlice = { top: 1, left: 1, bottom: 1, right: 1 };
  const pixel = await samples((await renderTargetPreview(config)).assembled);
  assert.deepEqual(pixel(2, 4), [255, 0, 0, 255]);
  assert.deepEqual(pixel(3, 4), [0, 255, 0, 255]);
  assert.deepEqual(pixel(13, 4), [0, 0, 255, 255]);
  assert.deepEqual(pixel(13, 9), [255, 0, 0, 255]);
  config.assets[0].nineSlice.right = 2;
  await assert.rejects(renderTargetPreview(config), /中心/);
});

test('原生文字转义标记，字号不适配时拒绝隐式缩小', async t => {
  const config = await fixture(t);
  const item = config.components[1];
  Object.assign(item.bounds, { width: 174, height: 55 });
  item.name = '<text> & <image>';
  item.role = 'text';
  delete item.artTarget;
  config.assets = [];
  item.text = { value: '<A&B>', fontFamily: 'sans-serif', fontSize: 18, align: 'left', color: '#ffffff' };
  const first = await renderTargetPreview(config);
  item.text.align = 'right';
  const second = await renderTargetPreview(config);
  assert.notDeepEqual(first.assembled, second.assembled);
  item.bounds.width = 3;
  await assert.rejects(renderTargetPreview(config), /文字超出/);
  item.stateIds = ['other'];
  await assert.rejects(renderTargetPreview(config), /差异状态文字.*文字超出/);
});

test('路径逃逸、摘要篡改、缺失文件及组件绑定不一致均拒绝', async t => {
  const base = await fixture(t);
  for (const [change, expected] of [
    [c => { c.assets[0].assetRef.path = '../tile.png'; }, /不能包含/],
    [c => { c.assets[0].assetRef.path = 'gone.png'; }, /不存在/],
    [c => { c.assets[0].assetRef.sha256 = '0'.repeat(64); }, /内容已变化/],
    [c => { c.assets[0].assetRef = { ...c.assets[0].assetRef, path: 'other.png' }; }, /不一致/],
    [c => { c.assets = []; }, /素材记录/],
    [c => { c.assets.push(c.assets[0]); }, /素材记录/],
    [c => { c.components[1].artTarget = '底色'; }, /美术来源/],
    [c => { c.groups[0].art[1].color = 'gradient'; }, /纯色/],
    [c => { c.groups[0].art[1].pen = true; }, /纯色/],
    [c => { c.stateId = 'missing'; }, /可绘制/],
    [c => { c.components[1].bounds.x = -1; }, /越界/],
    [c => { c.nodes[1].bounds = c.safeArea; }, /不一致/],
    [c => { c.nodes[1].parentId = 'other'; }, /父级/],
    [c => { c.viewport.width = Number.MAX_SAFE_INTEGER; }, /视口/],
  ]) {
    const config = structuredClone(base);
    change(config);
    await assert.rejects(renderTargetPreview(config), expected);
  }
});

test('全透明帧、虚假透明声明、越界帧和无效网格都不能用于组合', async t => {
  const config = await fixture(t);
  for (const [field, expected] of [
    [{ frame: { x: 2, y: 0, width: 1, height: 1 } }, /全透明/],
    [{ frame: { x: 0, y: 0, width: 1, height: 1 } }, /完全不透明/],
    [{ frame: { x: 2, y: 0, width: 2, height: 1 } }, /越界/],
    [{ grid: { columns: 2, rows: 2, cells: [2, 2] } }, /索引/],
    [{ grid: { columns: 2, rows: 2, cells: [4] } }, /索引/],
    [{ grid: { columns: 4, rows: 3 } }, /网格/],
    [{ fit: 'fake' }, /fit/],
  ]) {
    await assert.rejects(renderTargetPreview({ ...config, assets: [{ ...config.assets[0], ...field }] }), expected);
  }
});

test('仅有中央镂空不能当作透明底，修改扩展名也不能让伪造的图片通过', async t => {
  const config = await fixture(t);
  const { assetRef } = config.assets[0];
  const pixels = Buffer.alloc(3 * 3 * 4, 255);
  pixels[4 * 4 + 3] = 0;
  const image = await sharp(pixels, { raw: { width: 3, height: 3, channels: 4 } }).png().toBuffer();
  for (const [bytes, reason] of [
    [image, /边缘却完全不透明/],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), /PNG/],
    [image.subarray(0, 18), /解码或合成失败/],
  ]) {
    await writeFile(join(config.repo, assetRef.path), bytes);
    assetRef.sha256 = digest(bytes);
    await assert.rejects(renderTargetPreview(config), reason);
  }
});
