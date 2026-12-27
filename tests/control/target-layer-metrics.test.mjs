import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { assembleTarget, bindTargetFonts } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { checkTargetLayerMetrics } from '../../skills/app-workflow-control/scripts/runtime/target-layer-metrics.mjs';
import { regionKey } from '../../skills/app-workflow-control/scripts/runtime/target-measurements.mjs';
import { saveTargetBytes, saveTargetJson } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';

/** 使用独立合成的图集和通用字体，所有断言只针对图层几何，不读取运行截图。 */
async function fixture(t) {
  const repo = await mkdtemp(join(tmpdir(), 'target-layer-metrics-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const viewport = { width: 240, height: 120 };
  const safeArea = { x: 0, y: 0, ...viewport };
  const brief = { stateId: 'idle', viewport, safeArea };
  const design = { variants: [{ stateId: 'selected' }] };
  const pixels = Buffer.alloc(7 * 3 * 4);
  // 帧内左侧亮点将被 cover 裁掉，首个保留像素只有 1/255 的不透明度。
  for (const [x, y, alpha] of [[1, 0, 255], [2, 1, 1], [3, 2, 128], [6, 0, 255]]) {
    pixels.set([255, 255, 255, alpha], (y * 7 + x) * 4);
  }
  const bytes = await sharp(pixels, { raw: { width: 7, height: 3, channels: 4 } }).png().toBuffer();
  const assetRef = await saveTargetBytes(repo, 'atlas.png', bytes);
  const assets = [{ componentId: 'icon', assetRef, frame: { x: 1, y: 0, width: 5, height: 3 },
    fit: 'cover', transparent: true }];
  const data = { groups: [{ id: 'card', art: [
    { kind: 'solid', target: '底色', color: '#112233' }, { kind: 'asset', target: '图标', assetRef },
  ] }] };
  const text = { value: 'Ag', fontFamily: 'sans-serif', fontSize: 24, color: '#ffffff' };
  const bounds = { x: 20, y: 32, width: 190, height: 63 };
  const components = [
    { id: 'root', role: 'container', bounds: safeArea },
    { id: 'base', role: 'solid', artTarget: '底色', bounds: safeArea },
    { id: 'icon', role: 'asset', artTarget: '图标', bounds: { x: 13, y: 7, width: 3, height: 3 },
      visibleBounds: { x: 13, y: 7, width: 3, height: 3 }, stateIds: ['selected'] },
    { id: 'left', role: 'text', bounds, text: { ...text, align: 'left' }, stateIds: ['idle'] },
    { id: 'right', role: 'text', bounds, text: { ...text, align: 'right' }, stateIds: ['selected'] },
  ].map(item => ({ groupId: 'card', stateIds: ['idle', 'selected', 'unillustrated'], ...item }));
  const nodes = components.map(({ id, bounds }, zOrder) => ({
    id, bounds, parentId: zOrder ? 'root' : null, axisAlignment: { horizontal: 'left', vertical: 'top' },
    zOrder, clipPolicy: 'none', sizePolicy: 'fixed',
  }));
  return { repo, brief, design, layout: { components, nodes }, data, assets };
}

test('按选帧、裁切和实际偏移测量差异层，保留低透明度边界，共享层只测量一次', async t => {
  const context = await fixture(t);
  const preview = await assembleTarget(context.repo, 'run', context);
  const { layers, samples } = checkTargetLayerMetrics(context.repo, context, preview);
  assert.equal(samples.length, 4);
  assert.deepEqual(layers.map(row => [row.id, row.stateId]), [
    ['base', 'idle'], ['base', 'selected'], ['icon', 'selected'], ['left', 'idle'], ['right', 'selected'],
  ]);
  assert.deepEqual(layers.find(row => row.id === 'icon').visibleBounds, { x: 13, y: 8, width: 2, height: 2 });
});

test('按原稿声明的主体阈值复算投影，保留外部柔边而不计入主体宽度', async t => {
  const context = await fixture(t);
  context.baseline = { regions: new Map([[regionKey('selected', 'icon'), { subjectBounds: {}, subjectAlpha: 100 }]]) };
  const preview = await assembleTarget(context.repo, 'run', context);
  const { layers } = checkTargetLayerMetrics(context.repo, context, preview);
  const icon = layers.find(row => row.id === 'icon');
  assert.deepEqual(icon.visibleBounds, { x: 13, y: 8, width: 2, height: 2 });
  assert.deepEqual(icon.subjectBounds, { x: 14, y: 9, width: 1, height: 1 });
});

test('字体交付在 V2.3 核对文字归属、实际摘要和文件类型', async t => {
  const { layout, repo, assets } = await fixture(t);
  const fontRef = assets[0].assetRef;
  assert.throws(() => bindTargetFonts(repo, {}, layout, [{ componentId: 'icon', fontRef }]), /文字组件/);
  assert.throws(() => bindTargetFonts(repo, {}, layout, [{ componentId: 'left', fontRef }]), /字体文件格式/);
  assert.throws(() => bindTargetFonts(repo, {}, layout, [{ componentId: 'left', fontRef: { ...fontRef, sha256: '0'.repeat(64) } }]));
  assert.equal(layout.components.find(row => row.id === 'left').text.fontRef, undefined);
});

test('文字使用真实墨迹及排版起点，不依赖特定字库的精确字宽或把系统字体当成已核验', async t => {
  const context = await fixture(t);
  const preview = await assembleTarget(context.repo, 'run', context);
  const { layers, samples } = checkTargetLayerMetrics(context.repo, context, preview);
  const left = layers.find(row => row.id === 'left'), right = layers.find(row => row.id === 'right');
  const { bounds } = context.layout.components.find(row => row.id === 'left');
  const raster = samples.find(sample => sample.id === 'left');
  const width = Buffer.from(raster.columns, 'base64').length;
  assert.ok(left.visibleBounds.width > 0 && left.visibleBounds.width < bounds.width);
  assert.ok(left.visibleBounds.y > bounds.y && left.visibleBounds.height < bounds.height);
  assert.deepEqual(right.visibleBounds, { ...left.visibleBounds, x: left.visibleBounds.x + bounds.width - width });
  assert.equal(right.fontSize, 24);
  assert.equal(right.fontVerified, false);
  assert.match(right.fontWarning, /系统字体/);
});

test('冻结复查拒绝串用预览、换版输入、漏层及重签摘要后的虚报墨迹和图层偏移', async t => {
  const context = await fixture(t);
  const { repo } = context;
  const preview = await assembleTarget(repo, 'run', context);
  const metrics = checkTargetLayerMetrics(repo, context, preview);
  assert.throws(() => checkTargetLayerMetrics(repo, context, { ...preview, layerMetricsRef: undefined }), /图层实测证据/);
  const switched = structuredClone(preview);
  switched.assembledPreviewRef.sha256 = '0'.repeat(64);
  assert.throws(() => checkTargetLayerMetrics(repo, context, switched), /图层实测证据/);
  const changed = structuredClone(context);
  changed.assets[0].fit = 'contain';
  assert.throws(() => checkTargetLayerMetrics(repo, changed, preview), /图层实测证据/);
  for (const tamper of [
    value => { value.layers.pop(); },
    value => { value.layers.find(row => row.id === 'left').visibleBounds.x++; },
    value => { value.samples.find(row => row.id === 'right').left--; },
    value => { value.samples.find(row => row.id === 'icon').columns = 'AAAA'; },
    value => { value.samples.push(value.samples[0]); },
  ]) {
    const value = structuredClone(metrics);
    tamper(value);
    const layerMetricsRef = await saveTargetJson(repo, preview.layerMetricsRef.path, value);
    assert.throws(() => checkTargetLayerMetrics(repo, context, { ...preview, layerMetricsRef }), /图层/);
  }
});

test('排版不接受失效摘要或冒充字体的资源', async t => {
  const context = await fixture(t);
  const component = context.layout.components.find(row => row.id === 'left');
  component.text.fontRef = { ...context.assets[0].assetRef, sha256: '0'.repeat(64) };
  await assert.rejects(assembleTarget(context.repo, 'run', context), /字体文件内容已变化/);
  component.text.fontRef = context.assets[0].assetRef;
  await assert.rejects(assembleTarget(context.repo, 'run', context), /字体文件格式无效/);
});
