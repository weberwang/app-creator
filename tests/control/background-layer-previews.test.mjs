import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { checkBackgroundPreviews, renderBackgroundPreviews } from '../../skills/app-workflow-control/scripts/runtime/target-background-previews.mjs';
import { saveTargetPng, targetPng } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';

/** 用固定通道值构造底图和透明小块，仅验证合成运算，不读取用户图片。 */
async function sample(width, height, colors) {
  const pixels = Buffer.from(colors.flat());
  return sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** 只读程序生成的样本，使用明确的原始像素断言覆盖顺序、偏移和透明区域。 */
async function pixel(repo, row, size, x, y) {
  const input = targetPng(repo, row.imageRef, '样本', size);
  const data = await sharp(input).extract({ left: x, top: y, width: 1, height: 1 }).ensureAlpha().raw().toBuffer();
  return [...data];
}

/** 近景排在远景前面，便于检测按清单次序而非 zOrder 合成的错误。 */
async function fixture(t) {
  const repo = await mkdtemp(join(tmpdir(), 'background-layer-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const viewport = { width: 4, height: 3 }, extra = { width: 2, height: 3 };
  const stateIds = ['clear', 'play', 'pause', 'loading'];
  const bounds = { x: 0, y: 0, ...viewport };
  const background = {
    viewports: [viewport, extra], protectedRect: { x: 1, y: 0, ...extra },
    decomposition: { merged: ['天空'], reason: '静止环境', fill: '补齐云后天空' },
  };
  const production = { ...viewport, transparent: false, background };
  const components = [{ id: 'sky', stateIds, role: 'asset', production, bounds }];
  const nodes = [{ id: 'sky', bounds, zOrder: 0, background }];
  const blue = [0, 0, 255, 255], red = [255, 0, 0, 255], green = [0, 255, 0, 255], clear = [0, 0, 0, 0];
  const sky = await sample(4, 3, Array(12).fill(blue));
  const assets = [{ componentId: 'sky', transparent: false, assetRef: await saveTargetPng(repo, 'sky.png', sky) }];
  const size = { width: 2, height: 2 };
  /** 独立装饰共享位置，透明部分能露出更低的图层。 */
  async function addLayer(id, zOrder, states, colors) {
    const backgroundLayer = { baseId: 'sky', depth: id, triggers: ['state'], reason: '切换云层', fill: '补齐轮廓' };
    const bounds = { x: 1, y: 1, ...size };
    const production = { ...size, transparent: true, backgroundLayer };
    components.push({ id, stateIds: states, role: 'asset', bounds, production });
    nodes.push({ id, bounds, zOrder, backgroundLayer });
    const assetRef = await saveTargetPng(repo, id + '.png', await sample(2, 2, colors));
    assets.push({ componentId: id, transparent: true, assetRef });
  }
  await addLayer('near', 2, ['play', 'pause'], [red, clear, clear, clear]);
  await addLayer('far', 1, ['play', 'pause', 'loading'], [green, green, clear, clear]);
  // 不提供任何前景资源。误把棋盘或文字当成背景输入时，生产会失败。
  components.push({ id: 'board', stateIds: ['play'], role: 'asset', bounds }, { id: 'hud', stateIds: ['pause'], role: 'text', bounds });
  nodes.push({ id: 'board', bounds, zOrder: 3 }, { id: 'hud', bounds, zOrder: 4 });
  return { repo, layout: { components, nodes }, assets, viewport, extra, size, blue, red, green, clear };
}

test('按可见装饰集合合并状态，保留本地透明层和纯底图裁切，组合只按背景层序叠放', async t => {
  const { repo, layout, assets, viewport, extra, size, blue, red, green, clear } = await fixture(t);
  const { backgroundPreviews: crops, backgroundLayerPreviews: rows } = await renderBackgroundPreviews(repo, 'run', layout, assets);
  checkBackgroundPreviews(repo, layout, crops, rows);
  assert.deepEqual(rows.map(({ kind, componentId, stateIds }) => [kind, componentId, stateIds]), [
    ['base', 'sky', ['clear', 'play', 'pause', 'loading']],
    ['layer', 'near', ['play', 'pause']],
    ['layer', 'far', ['play', 'pause', 'loading']],
    ['composition', 'sky', ['play', 'pause']],
    ['composition', 'sky', ['loading']],
  ]);
  assert.equal(crops.length, 1);
  assert.deepEqual(await pixel(repo, crops[0], extra, 1, 1), blue);
  assert.deepEqual(await pixel(repo, rows[0], viewport, 1, 1), blue);
  assert.deepEqual(await pixel(repo, rows[1], size, 0, 0), red);
  assert.deepEqual(await pixel(repo, rows[1], size, 1, 0), clear);
  assert.deepEqual(await pixel(repo, rows[3], viewport, 0, 0), blue);
  assert.deepEqual(await pixel(repo, rows[3], viewport, 1, 1), red);
  assert.deepEqual(await pixel(repo, rows[3], viewport, 2, 1), green);
  assert.deepEqual(await pixel(repo, rows[4], viewport, 1, 1), green);
});

test('冻结回读拒绝漏项、身份错配、跨状态复用、同尺寸串图、尺寸变化和图层错绑', async t => {
  const { repo, layout, assets } = await fixture(t);
  const { backgroundPreviews, backgroundLayerPreviews: rows } = await renderBackgroundPreviews(repo, 'run', layout, assets);
  /** 每次都从原始收据复制一份，避免污染冻结布局。 */
  const check = previews => checkBackgroundPreviews(repo, layout, backgroundPreviews, previews);
  assert.throws(() => check(undefined), /数量/);
  assert.throws(() => check(rows.slice(1)), /数量/);
  for (const [field, value, reason] of [
    ['kind', 'composition', /类型/], ['componentId', 'far', /组件/],
    ['stateIds', ['play'], /状态/], ['imageRef', rows[3].imageRef, /编号/],
  ]) {
    const changed = structuredClone(rows);
    changed[0][field] = value;
    assert.throws(() => check(changed), reason);
  }
  const changed = structuredClone(rows);
  const bytes = targetPng(repo, rows[1].imageRef, '透明层');
  await writeFile(join(repo, rows[0].imageRef.path), bytes);
  assert.throws(() => check(rows), /尺寸不一致/);
  changed[0].imageRef.path = rows[1].imageRef.path;
  assert.throws(() => check(changed), /编号与图层不一致/);
});

test('无装饰时只在同状态存在前景时补底图，单图不重复输出', async t => {
  const { repo, layout, assets } = await fixture(t);
  layout.nodes.splice(1, 2);
  layout.components.splice(1, 2);
  layout.nodes[0].background.viewports.pop();
  const { backgroundLayerPreviews: rows } = await renderBackgroundPreviews(repo, 'foreground', layout, assets);
  assert.deepEqual(rows.map(row => row.kind), ['base']);
  checkBackgroundPreviews(repo, layout, undefined, rows);
  layout.components[1].stateIds = ['elsewhere'];
  layout.components[2].role = 'container';
  assert.deepEqual(await renderBackgroundPreviews(repo, 'solo', layout, assets), {});
  checkBackgroundPreviews(repo, layout);
  assert.throws(() => checkBackgroundPreviews(repo, layout, undefined, []), /数量/);
});
