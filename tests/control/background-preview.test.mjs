import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { assetLayer } from '../../skills/app-workflow-control/scripts/runtime/target-preview-assets.mjs';
import { assembleTarget, saveTargetAssets } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { saveTargetBytes, saveTargetJson, targetPng } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';

/** 只用已知数值测试裁切运算。图集两侧透明，帧内红绿通道分别递增，用于定位源坐标。 */
async function atlas(alpha = 255) {
  const pixels = Buffer.alloc(8 * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 6; x++) {
      pixels.set([x * 40, y * 40, 0, x === 1 && y === 1 ? alpha : 255], (y * 8 + 1 + x) * 4);
    }
  }
  return sharp(pixels, { raw: { width: 8, height: 4, channels: 4 } }).png().toBuffer();
}

/** 读取合成样本指定位置的数值，不读取用户素材或截图。 */
async function pixel(input, x, y) {
  const bytes = await sharp(input).extract({ left: x, top: y, width: 1, height: 1 }).ensureAlpha().raw().toBuffer();
  return [...bytes];
}

/** 主稿只露出最右三列，附加画幅同时触发两倍缩放与半像素偏移。 */
function plan() {
  const viewport = { width: 3, height: 4 }, other = { width: 5, height: 8 };
  const frame = { x: 1, y: 0, width: 6, height: 4 };
  const production = {
    method: 'direct-image-generation', width: 6, height: 4, transparent: false,
    background: {
      sourceFocus: { x: 0.75, y: 0.5 }, protectedRect: { x: 4, y: 1, width: 1, height: 1 },
      viewports: [viewport, other],
    },
  };
  return { viewport, other, production, frame };
}

/** 构造真实登记和装配入口所需的最小文件链，任务先于合成素材落盘。 */
async function fixture(t, alpha) {
  const repo = await mkdtemp(join(tmpdir(), 'background-preview-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { viewport, production, frame } = plan();
  const work = { workItemId: 'scene' };
  const bounds = { x: 0, y: 0, ...viewport };
  const brief = { viewport, safeArea: bounds, stateId: 'play' };
  const component = { id: 'sky', groupId: 'scene', name: '天空', stateIds: ['play'], bounds, production,
    role: 'asset', artTarget: '天空' };
  const node = { id: 'sky', bounds, root: 'viewport', parentId: null, zOrder: 0, sizePolicy: 'fit', clipPolicy: 'none',
    axisAlignment: { horizontal: 'center', vertical: 'center' }, background: production.background };
  const masterRef = await saveTargetBytes(repo, 'master.png', await atlas(0));
  const region = { imageRef: masterRef, bounds };
  const task = { componentId: 'sky', name: '天空', groupId: 'scene', artTarget: '天空', masterRef, region, production };
  const layout = { components: [component], nodes: [node], tasks: [task] };
  const tasksRef = await saveTargetJson(repo, 'tasks.json', { tasks: layout.tasks });
  const assetRef = await saveTargetBytes(repo, 'atlas.png', await atlas(alpha));
  const data = { groups: [{ id: 'scene', art: [{ kind: 'asset', target: '天空', assetRef }] }] };
  const recordRef = await saveTargetJson(repo, 'record.json', { kind: 'asset-production', ...work, componentId: 'sky',
    method: production.method, prompt: '天空底图', assetRef, tasksRef, masterRef, region });
  const assets = [{ componentId: 'sky', assetRef, recordRef, frame, transparent: false }];
  return { repo, brief, data, layout, assets, work, tasksRef };
}

test('登记选帧后按冻结焦点装配，主画幅和附加画幅共用同一裁切规则', async t => {
  const context = await fixture(t);
  const { repo, work, data, layout, tasksRef, assets, brief } = context;
  await saveTargetAssets(repo, work, 'run', data, layout, tasksRef, { assets }, brief.stateId);
  const { assembledPreviewRef, backgroundPreviews } = await assembleTarget(repo, 'run', context);
  const main = targetPng(repo, assembledPreviewRef, '主画幅', brief.viewport);
  assert.deepEqual(await pixel(main, 0, 0), [120, 0, 0, 255]);
  assert.deepEqual(await pixel(main, 2, 3), [200, 120, 0, 255]);
  assert.equal(backgroundPreviews.length, 1);
  const extra = targetPng(repo, backgroundPreviews[0].imageRef, '附加画幅', plan().other);
  assert.deepEqual(await pixel(extra, 1, 1), [140, 10, 0, 255]);
  assert.deepEqual(await pixel(extra, 4, 7), [200, 120, 0, 255]);
});

test('即使半透明像素在视口裁切区外，代表态和差异态均在 V2.3 登记时拦截', async t => {
  const { repo, work, data, layout, tasksRef, assets } = await fixture(t, 254);
  for (const state of ['play', 'other']) {
    await assert.rejects(saveTargetAssets(repo, work, 'run', data, layout, tasksRef, { assets }, state), /完全不透明/);
  }
});

test('16 位底图在降位前区分完全不透明与仅差一个单位的透明度', async () => {
  const viewport = { width: 1, height: 1 };
  const production = { ...viewport, transparent: false, background: { protectedRect: { x: 0, y: 0, ...viewport }, viewports: [viewport] } };
  /** 直接构建高精度帧，避免 8 位输入转换时丢失末位。 */
  async function render(alpha) {
    const bytes = await sharp(new Uint16Array([1, 2, 3, alpha]), { raw: { ...viewport, channels: 4 } })
      .toColourspace('rgb16').png().toBuffer();
    return assetLayer(sharp, () => ({ bytes }), '', { transparent: false }, viewport, '高精度底图', production);
  }
  await render(65535);
  await assert.rejects(render(65534), /完全不透明/);
});

test('背景只允许 cover 或省略 fit，普通素材保留原有装配策略', async () => {
  const { production, frame, viewport } = plan();
  const bytes = await atlas();
  /** 素材清单夹带的焦点既不能改写冻结值，也不能让普通素材变为背景。 */
  const layer = (options, frozen) => assetLayer(sharp, () => ({ bytes }), '', {
    frame, transparent: false, background: { sourceFocus: { x: 0, y: 0 } }, ...options,
  }, viewport, '测试底图', frozen);
  assert.deepEqual(await pixel(await layer({ fit: 'cover' }, production), 0, 0), [120, 0, 0, 255]);
  assert.equal((await pixel(await layer({}), 0, 0))[3], 0);
  for (const options of [{ fit: 'contain' }, { fit: 'stretch' }, { grid: { columns: 1, rows: 1 } },
    { nineSlice: {} }, { transparent: true }]) {
    await assert.rejects(layer(options, production), /不透明单图/);
  }
  await assert.rejects(layer({ frame: { ...frame, width: 5 } }, production), /制作尺寸/);
  await assert.rejects(layer({ frame: { ...frame, x: 3 } }, production), /越界/);
});

test('长条灰度图只按视口取样，目标落点和边缘像素在小数窗口中保持有效', async () => {
  const viewport = { width: 96, height: 64 };
  const pixels = Buffer.alloc(32000, 85);
  pixels[31999] = 185;
  const bytes = await sharp(pixels, { raw: { width: 32000, height: 1, channels: 1 } }).toColourspace('b-w').png().toBuffer();
  const production = { width: 32000, height: 1, transparent: false, background: {
    sourceFocus: { x: 1, y: 0.5 }, targetPoint: { x: 1, y: 0.5 }, viewports: [viewport],
    protectedRect: { x: 31999, y: 0, width: 1, height: 1 },
  } };
  // 全图放大将超过一亿像素，实际仅需读取末端一个半源像素。
  const result = await assetLayer(sharp, () => ({ bytes }), '', { transparent: false }, viewport, '灰度底图', production);
  assert.deepEqual(await pixel(result, 0, 0), [86, 86, 86, 255]);
  assert.deepEqual(await pixel(result, 95, 63), [185, 185, 185, 255]);
});
