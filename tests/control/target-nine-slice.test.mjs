import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-layout.mjs';
import { checkSliceAsset, validateSliceObservations } from '../../skills/app-workflow-control/scripts/runtime/target-nine-slice.mjs';

/** 同一底板在两种状态下复用，稀疏网格的余数落在末格。 */
function fixture() {
  const border = { left: 63, right: 63, top: 5, bottom: 5 };
  const sourceSize = { width: 152, height: 105 };
  const slicePolicy = { shape: 'capsule', border, maxStretch: { x: 2, y: 1 } };
  const bounds = { x: 0, y: 0, width: 533, height: 105 };
  const component = { id: 'skin', role: 'asset', groupId: 'hud', stateIds: ['idle', 'active'], bounds,
    production: { ...sourceSize, slicePolicy, transparent: true } };
  const row = { componentId: component.id, nineSlice: border, grid: { rows: 1, columns: 3, cells: [0, 2] } };
  const restoration = { stateId: 'idle', runtimeNodes: [{ id: component.id, bounds }] };
  const observations = component.stateIds.map(stateId => ({ stateId, groupId: 'hud',
    nineSlices: row.grid.cells.map(cell => ({ id: 'skin', cell, scale: 1, transformScaleX: 1, transformScaleY: 1,
      sourceSize, border, displaySize: { width: cell === 0 ? 177 : 178, height: 105 } })) }));
  return { component, row, observations, restoration };
}

test('V2.2 真实九块合同拒绝隐式三切片，V2.3 按最宽格检查素材上限及切片漂移', () => {
  const { component, row } = fixture();
  const { production, bounds } = component;
  const viewport = { width: 640, height: 200 };
  const decisions = [{ id: 'skin', parentId: null, zOrder: 0, axisAlignment: { horizontal: 'left', vertical: 'top' },
    clipPolicy: 'none', responsiveRule: '固定高度', sizePolicy: 'fixed' }];
  const build = stack => buildTargetLayout({ stack, components: [component], decisions, viewport, safeArea: { x: 0, y: 0, ...viewport } });
  build('cocos');
  const check = () => checkSliceAsset(row, production, bounds, '底板');
  check();
  production.slicePolicy.maxStretch.x = 1.99;
  assert.throws(check, /中心 x 轴/);
  row.nineSlice = { ...row.nineSlice, left: 64 };
  assert.throws(check, /不一致/);
  Object.assign(production.slicePolicy.border, { top: 0, bottom: 0 });
  for (const stack of ['cocos', 'phaser', 'threejs']) assert.throws(() => build(stack), /三切片/);
  delete production.slicePolicy;
  assert.throws(check, /slicePolicy/);
});

test('V3 逐组、逐状态、逐单元验证实际源帧和显示框，拒绝丢失、重复或缩放', () => {
  const { component, row, observations, restoration } = fixture();
  const check = () => validateSliceObservations([component], [row], observations, restoration);
  check();
  const samples = observations[1].nineSlices;
  const sample = samples.pop();
  assert.throws(check, /缺少九宫格实测/);
  samples.push(samples[0]);
  assert.throws(check, /重复/);
  for (const [change, reason] of [
    [{ sourceSize: { width: 151, height: 105 } }, /源帧/], [{ border: {} }, /切片/],
    [{ scale: '1' }, /像素倍率/], [{ transformScaleY: 0.5 }, /合成变换/],
    [{ displaySize: { width: 177, height: 105 } }, /尺寸不一致/],
    [{ displaySize: { width: 179, height: 105 } }, /中心 x 轴/],
    [{ displaySize: { width: 178, height: 110 } }, /等高/],
  ]) {
    samples[1] = { ...sample, ...change };
    assert.throws(check, reason);
  }
});
