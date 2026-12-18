import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTargetLayout, validateRuntimeLayout, validateTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-layout.mjs';
import { checkBackgroundOptions } from '../../skills/app-workflow-control/scripts/runtime/target-preview-assets.mjs';

/** 主稿为晴天，两个独立层只在雨天出现。装饰与底图的生产组不同。 */
function scene() {
  const viewport = { width: 300, height: 400 };
  const background = { protectedRect: { x: 0, y: 50, ...viewport }, viewports: [{ width: 300, height: 500 }],
    decomposition: { merged: ['天空', '山峰'], reason: '两层静止且一同裁切', fill: '补齐云后的远山' } };
  const bounds = { x: 260, y: 350, width: 40, height: 50 };
  const components = [{ id: 'sky', groupId: 'scene', role: 'asset', stateIds: ['sun', 'rain'],
    bounds: { x: 0, y: 0, ...viewport }, production: { width: 300, height: 500, transparent: false, background } }];
  for (const [id, depth] of [['cloud', 'far'], ['tree', 'near']]) {
    components.push({ id, role: 'asset', stateIds: ['rain'], groupId: 'weather', bounds,
      production: { width: 40, height: 50, transparent: true, backgroundLayer: {
        baseId: 'sky', depth, triggers: id === 'cloud' ? ['motion', 'state'] : ['anchor'], reason: '雨天独立变化', fill: '补足轮廓',
      } } });
  }
  const decisions = components.map(({ id }, index) => ({
    id, parentId: null, root: 'viewport', zOrder: index, clipPolicy: 'none', responsiveRule: '对齐屏幕',
    ...(index ? { sizePolicy: 'fixed', overlaps: components.slice(0, index).map(item => item.id),
      axisAlignment: { horizontal: 'right', vertical: 'bottom' } }
      : { sizePolicy: 'fit', axisAlignment: { horizontal: 'center', vertical: 'center' } }),
  }));
  return { stack: 'phaser', viewport, safeArea: { x: 0, y: 15, width: 300, height: 365 }, components, decisions };
}

test('底图记录合并与补全，独立层冻结依据并拒绝伪造', () => {
  const input = scene();
  const { nodes } = buildTargetLayout(input);
  assert.equal(nodes[0].background.decomposition.fill, '补齐云后的远山');
  assert.equal(nodes[1].backgroundLayer.depth, 'far');
  validateTargetLayout({ ...input, nodes });
  nodes[1].backgroundLayer.fill = '改动';
  assert.throws(() => validateTargetLayout({ ...input, nodes }), /重算/);
});

test('底图和单独装饰不能重复生产，缺少合并或遮挡依据不能拆图', () => {
  const input = scene();
  const base = input.components[0].production.background;
  for (const delta of [{ merged: [] }, { merged: ['海', '海'] }, { reason: ' ' }, { fill: '' }]) {
    const copy = structuredClone(input);
    Object.assign(copy.components[0].production.background.decomposition, delta);
    assert.throws(() => buildTargetLayout(copy), /合并内容/);
  }
  base.decomposition.merged.push('tree');
  assert.throws(() => buildTargetLayout(input), /重复列入/);
  delete base.decomposition;
  assert.throws(() => buildTargetLayout(input), /拆分独立装饰/);
  input.components.splice(1);
  input.decisions.splice(1);
  assert.doesNotThrow(() => buildTargetLayout(input));
});

test('缺少图层归属、状态、独立依据、原始尺寸或层序错误均被拒绝', () => {
  for (const delta of [{ depth: 'world' }, { triggers: ['interactive'] }, { triggers: [] }, { triggers: ['reuse', 'reuse'] },
    { fill: '' }, { reason: '' }, { baseId: 'tree' }, { receiveInput: true }]) {
    const input = scene();
    Object.assign(input.components[1].production.backgroundLayer, delta);
    assert.throws(() => buildTargetLayout(input), /独立背景层/);
  }
  const input = scene();
  input.components[0].stateIds = ['sun'];
  assert.throws(() => buildTargetLayout(input), /覆盖全部使用状态/);
  input.components[0].stateIds.push('rain');
  input.components[2].production.backgroundLayer.depth = 'far';
  input.components[1].production.backgroundLayer.depth = 'near';
  assert.throws(() => buildTargetLayout(input), /远近景顺序/);
  input.components[2].production.width++;
  assert.throws(() => buildTargetLayout(input), /原尺寸/);
  const production = input.components[1].production;
  for (const delta of [{ fit: 'stretch' }, { fit: 'cover' }, { transparent: false }, { grid: {} }, { nineSlice: {} }]) {
    assert.throws(() => checkBackgroundOptions({ transparent: true, ...delta }, production, '远云'), /透明原尺寸/);
  }
});

test('V3 核验差异态全部画幅、贴边位置和位移，不让代表态遮蔽独立层问题', () => {
  const input = scene();
  const { nodes } = buildTargetLayout(input);
  const runtimeNodes = [{ id: 'sky', parentId: null, zOrder: 0, bounds: input.components[0].bounds }];
  const samples = nodes.slice(1).flatMap(node => nodes[0].background.viewports.map(viewport => ({
    id: node.id, viewport, baseId: 'sky', zOrder: node.zOrder, parentId: null, receivesInput: false,
    bounds: { ...node.bounds, y: viewport.height - 50 },
    ...(node.id === 'cloud' && { motion: [{ timeMs: 0, x: 260, y: 350 }, { timeMs: 40, x: 245, y: 350 }] }),
  })));
  /** 模拟正式报告传入的逐组观察，不使用运行截图。 */
  const verify = rows => validateRuntimeLayout({ ...input, nodes, runtimeNodes, stateId: 'sun',
    observations: [{ groupId: 'weather', stateId: 'rain', backgroundLayers: rows }] });
  verify(samples);
  assert.throws(() => verify(samples.slice(1)), /缺少独立背景层/);
  assert.throws(() => verify([...samples, samples[0]]), /重复/);
  for (const delta of [{ zOrder: 2 }, { parentId: 'sky' }, { receivesInput: true }, { baseId: 'other' },
    { bounds: samples[0].bounds }, { motion: undefined }, { motion: [{ x: 0, y: 0, timeMs: 0 }, { x: 0, y: 0, timeMs: 50 }] }]) {
    const rows = structuredClone(samples);
    Object.assign(rows[1], delta);
    assert.throws(() => verify(rows), /层序|背景停靠|motion/);
  }
});
