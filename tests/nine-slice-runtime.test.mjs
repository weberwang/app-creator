import assert from 'node:assert/strict';
import test from 'node:test';
import policy from '../skills/app-ui-layout/scripts/nine-slice-runtime.cjs';

const { validateNineSliceRuntime } = policy;

/** 不对称边距覆盖两轴和紧凑小图放大边界情况。 */
function sample(overrides = {}) {
  return { scale: 1, sourceSize: { width: 12, height: 14 }, border: { left: 2, right: 7, top: 3, bottom: 8 }, displaySize: { width: 20, height: 30 }, ...overrides };
}

test('九宫格专用倍率须为严格的数字 1', () => {
  assert.deepEqual(validateNineSliceRuntime(sample()), []);
  for (const scale of [undefined, '1', 0, 1 - Number.EPSILON, 1 + Number.EPSILON, Infinity]) {
    assert.match(validateNineSliceRuntime(sample({ scale })).join('\n'), /严格等于数字 1/);
  }
  const noDedicatedScale = sample();
  delete noDedicatedScale.scale;
  assert.deepEqual(validateNineSliceRuntime(noDedicatedScale), []);
});

test('源帧和实际显示框的可拉伸中心均须两轴为正且禁止大图缩小', () => {
  assert.deepEqual(validateNineSliceRuntime(sample({ sourceSize: { width: 10, height: 12 }, displaySize: { width: 10.25, height: 12.25 } })), []);
  assert.match(validateNineSliceRuntime(sample({ displaySize: { width: 9, height: 15 } })).join('\n'), /显示框.*正宽高/);
  assert.match(validateNineSliceRuntime(sample({ displaySize: { width: 15, height: 11 } })).join('\n'), /显示框.*正宽高/);
  assert.match(validateNineSliceRuntime(sample({ sourceSize: { width: 9, height: 15 } })).join('\n'), /源帧.*正宽高/);
  assert.match(validateNineSliceRuntime(sample({ displaySize: { width: 11.5, height: 14 } })).join('\n'), /不得大于显示框/);
  assert.match(validateNineSliceRuntime(sample({ displaySize: { width: 12, height: 13.5 } })).join('\n'), /不得大于显示框/);
  assert.match(validateNineSliceRuntime(sample({ displaySize: undefined })).join('\n'), /实际正宽高/);
});

test('300×160 原稿的五种目标不能直接共用 95 像素端帽', () => {
  const sourceSize = { width: 300, height: 160 };
  const border = { left: 95, right: 95, top: 0, bottom: 0 };
  for (const [width, height] of [[630, 159], [335, 125], [178, 105], [190, 112], [744, 35]]) {
    const errors = validateNineSliceRuntime({ sourceSize, border, displaySize: { width, height } }).join('\n');
    assert.match(errors, /保持源帧高度/);
    assert.equal(errors.includes('显示框必须为可拉伸中心'), width <= 190);
  }
  assert.match(validateNineSliceRuntime(sample({ border: { left: 0, right: 0, top: 0, bottom: 0 } })).join(''), /全为零/);
  assert.match(validateNineSliceRuntime(sample({ border: { left: 0, right: 0, top: 3, bottom: 3 } })).join(''), /保持源帧宽度/);
});

test('拉伸上限按中心段计算，不按整图宽度计算，等高胶囊和双轴面板分别检查', () => {
  const sourceSize = { width: 300, height: 160 };
  const border = { left: 95, right: 95, top: 8, bottom: 8 };
  const slicePolicy = { shape: 'capsule', maxStretch: { x: 4, y: 1 } };
  const check = (width, height) => validateNineSliceRuntime({ sourceSize, border, slicePolicy, displaySize: { width, height } });
  assert.deepEqual(check(630, 160), []);
  assert.match(check(631, 160).join(''), /中心 x 轴拉伸/);
  assert.match(check(630, 161).join(''), /等高/);
  slicePolicy.shape = 'frame';
  slicePolicy.maxStretch.y = 2;
  assert.deepEqual(check(630, 304), []);
  assert.match(check(630, 305).join(''), /中心 y 轴拉伸/);
  for (const x of [undefined, 0.5, '4', Infinity]) {
    slicePolicy.maxStretch.x = x;
    assert.match(check(630, 160).join(''), /maxStretch/);
  }
});
