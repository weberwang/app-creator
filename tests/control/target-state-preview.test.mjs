import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { assembleTarget } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { assertVisualRestoration, comparisonPng, comparisonView } from '../../skills/app-workflow-control/scripts/runtime/target-comparison.mjs';
import { checkStatePreviews } from '../../skills/app-workflow-control/scripts/runtime/target-state-preview.mjs';
import { readTargetJson, saveTargetJson, saveTargetPng, targetPng } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 仅合成已知颜色的数值夹具。两态共用底色和字图，互斥的色块分别在字下及字上。 */
async function fixture(t) {
  const repo = await mkdtemp(join(tmpdir(), 'target-state-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const viewport = { width: 120, height: 80 };
  const safeArea = { x: 0, y: 0, ...viewport };
  const brief = { viewport, safeArea, stateId: 'idle' };
  const frame = { x: 50, y: 24, width: 40, height: 20 };
  const masterRef = await saveTargetPng(repo, 'main.png', syntheticDesignPng('main', 120, 80));
  const imageRef = await saveTargetPng(repo, 'part.png', syntheticDesignPng('part', 80, 40));
  const design = { masterRef, variants: [{ stateId: 'pressed', imageRef }] };
  const baseline = { measurements: { frames: [{ stateId: 'pressed', bounds: frame }] }, regions: new Map() };
  const pixels = Buffer.alloc(6 * 6 * 4, 255);
  pixels[3] = 0;
  const glyph = await sharp(pixels, { raw: { width: 6, height: 6, channels: 4 } }).png().toBuffer();
  const text = { renderMode: 'image', value: 'I', fontFamily: 'fixture', fontSize: 6,
    imageRef: await saveTargetPng(repo, 'glyph.png', glyph), color: '#ffffff' };
  const components = [
    { id: 'bg', artTarget: '底色', bounds: safeArea },
    { id: 'off', artTarget: '常态', bounds: frame, stateIds: ['idle'] },
    { id: 'label', role: 'text', text, bounds: frame },
    { id: 'on', artTarget: '前景', bounds: { x: 70, y: 28, width: 6, height: 12 }, stateIds: ['pressed'] },
  ].map(row => ({ role: 'solid', stateIds: ['idle', 'pressed'], groupId: 'group', name: row.id, ...row }));
  const nodes = components.map(({ id, bounds }, zOrder) => ({ id, bounds, zOrder, parentId: null,
    axisAlignment: { horizontal: 'left', vertical: 'top' }, sizePolicy: 'fixed', clipPolicy: 'none' }));
  const art = [['底色', '#0000ff'], ['常态', '#00ff00'], ['前景', '#ff0000']].map(([target, color]) => ({ target, color, kind: 'solid' }));
  const context = { brief, design, baseline, layout: { components, nodes }, assets: [], data: { groups: [{ id: 'group', art }] } };
  const preview = await assembleTarget(repo, 'run', context);
  const index = readTargetJson(repo, preview.statePreviewsRef, '合成夹具索引');
  return { repo, context, preview, index };
}

/** 只检查合成夹具中已知的通道值，禁止用于运行截图或用户美术。 */
async function sample(repo, ref, x, y) {
  return [...await sharp(targetPng(repo, ref, '合成夹具')).extract({ left: x, top: y, width: 1, height: 1 }).ensureAlpha().raw().toBuffer()];
}

test('差异稿等比例裁到确认区域，逐态重建显隐与遮挡，共享层只度量一次', async t => {
  const { repo, context, preview, index } = await fixture(t);
  checkStatePreviews(repo, context, preview);
  const [idle, pressed] = index.states;
  assert.deepEqual(idle.sourceRef, context.design.masterRef);
  assert.deepEqual(idle.assembledRef, preview.assembledPreviewRef);
  assert.deepEqual(pressed.bounds, context.baseline.measurements.frames[0].bounds);
  assert.deepEqual(pressed.components.map(row => row.id), ['bg', 'label', 'on']);
  assert.deepEqual(pressed.components[2].bounds, { x: 20, y: 4, width: 6, height: 12 });
  for (const ref of [pressed.sourceRef, pressed.materialRef, pressed.assembledRef]) targetPng(repo, ref, '同尺度', pressed.bounds);
  assert.deepEqual(await sample(repo, idle.materialRef, 69, 34), [0, 255, 0, 255]);
  assert.deepEqual(await sample(repo, pressed.materialRef, 19, 10), [0, 0, 255, 255]);
  assert.deepEqual(await sample(repo, pressed.assembledRef, 19, 10), [255, 255, 255, 255]);
  assert.deepEqual(await sample(repo, pressed.assembledRef, 20, 10), [255, 0, 0, 255]);
  const { samples, layers } = readTargetJson(repo, preview.layerMetricsRef, '合成夹具实测');
  assert.equal(samples.length, 4);
  assert.equal(layers.length, 6);
  const view = { id: 'state-1-material', itemId: 'state-1-material', image: pressed.materialRef, viewport: pressed.bounds };
  const comparison = { viewport: context.brief.viewport, views: [], localPreviews: [{ views: [view] }] };
  assert.equal(comparisonView(comparison, view.itemId), view);
  assert.equal(comparisonView(comparison, pressed.materialRef.path), undefined);
  assert.deepEqual(comparisonPng(repo, comparison, view), targetPng(repo, pressed.materialRef, '合成夹具'));
});

test('冻结校验拒绝漏态、换图、错位、跨轮复用和重签索引后的换稿', async t => {
  const { repo, context, preview, index } = await fixture(t);
  assert.throws(() => checkStatePreviews(repo, context, { ...preview, statePreviewsRef: undefined }), /索引路径/);
  const changed = structuredClone(context);
  changed.data.groups[0].art[0].color = '#123456';
  assert.throws(() => checkStatePreviews(repo, changed, preview), /来源及图片版本/);
  const other = await assembleTarget(repo, 'new', context);
  assert.throws(() => checkStatePreviews(repo, context, { ...preview, statePreviewsRef: other.statePreviewsRef }), /索引路径/);
  for (const change of [
    states => states.pop(),
    states => { states[1].bounds.x++; },
    states => { states[1].materialRef = states[1].assembledRef; },
  ]) {
    const data = structuredClone(index);
    change(data.states);
    const statePreviewsRef = await saveTargetJson(repo, preview.statePreviewsRef.path, data);
    assert.throws(() => checkStatePreviews(repo, context, { ...preview, statePreviewsRef }), /状态局部对照/);
  }
  const statePreviewsRef = await saveTargetJson(repo, preview.statePreviewsRef.path, index);
  await writeFile(join(repo, index.states[1].assembledRef.path), targetPng(repo, index.states[1].materialRef, '合成夹具'));
  assert.throws(() => checkStatePreviews(repo, context, { ...preview, statePreviewsRef }), /内容已变化/);
});

test('V3 不接受把无字对照图复制到运行证据目录', async t => {
  const { repo, context, preview, index } = await fixture(t);
  const target = { ...context.design, ...context.brief, ...preview,
    decompositionRef: await saveTargetJson(repo, 'components.json', { components: context.layout.components }),
    layoutRef: await saveTargetJson(repo, 'nodes.json', { nodes: context.layout.nodes }) };
  const runtimeImageRef = await saveTargetPng(repo, 'proof/result.png', targetPng(repo, index.states[0].materialRef, '无字合成夹具'));
  const work = { visual: { stage: 'V3' }, evidenceRoot: 'proof' };
  const manifest = { items: [{ path: runtimeImageRef.path, category: 'runtime-capture', status: 'PASS' }] };
  const report = { visualRestoration: { ...target, runtimeImageRef, source: 'runtime-capture' } };
  assert.throws(() => assertVisualRestoration(repo, work, { visualTarget: target }, manifest, report), /不得复制/);
});
