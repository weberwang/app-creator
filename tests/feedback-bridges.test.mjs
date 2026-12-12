/** 用真实桥接器验证 A/B 会话、清理和参数快照。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { FeedbackBridge } from '../skills/app-feedback/templates/bridges/feedback-bridge.mjs';

/** 生成带有完整字段的可校验预设。 */
function profile(name, scale) {
  return JSON.stringify({ name, event: 'hit', level: 2,
    params: { hitStopMs: 40, shakePx: 4, shakeHz: 20, decayMs: 180, scale,
      particles: 10, speed: 120, lifeMs: 250, easing: 'easeOut', volume: 0.5,
      pitch: 1, haptic: 0.3, combo: 1.2 },
    enabled: { hitStop: true, shake: true, scale: true, particles: true, audio: false, haptic: false } });
}

test('同输入切换 A/B，取消在途表现并能恢复基线', () => {
  const received = [];
  const cleaned = [];
  const bridge = new FeedbackBridge(profile('A', 1), profile('B', 1.2), (preset, input) => {
    received.push({ name: preset.name, scale: preset.params.scale, input });
    preset.params.scale = 9;
    return () => cleaned.push(preset.name);
  });
  const input = { id: 'same-input' };
  const cancelA = bridge.fire(input);
  bridge.select('B');
  cancelA();
  assert.deepEqual(cleaned, ['A']);
  bridge.fire(input);
  assert.equal(bridge.current().params.scale, 1.2);
  bridge.rollback();
  assert.deepEqual(cleaned, ['A', 'B']);
  bridge.fire(input);
  bridge.destroy();
  bridge.destroy();
  assert.deepEqual(cleaned, ['A', 'B', 'A']);
  assert.deepEqual(received.map(({ name, scale }) => [name, scale]), [['A', 1], ['B', 1.2], ['A', 1]]);
  assert.ok(received.every((entry) => entry.input === input));
  assert.throws(() => bridge.fire(input), /已销毁/);
});

test('清理失败时继续清理全部效果且不错误切换预设', () => {
  let calls = 0;
  const bridge = new FeedbackBridge(profile('A', 1), profile('B', 1.2), () => () => {
    calls += 1;
    if (calls === 1) throw new Error('清理失败');
  });
  bridge.fire({});
  bridge.fire({});
  assert.throws(() => bridge.select('B'), AggregateError);
  assert.equal(calls, 2);
  assert.equal(bridge.current().name, 'A');
  assert.throws(() => bridge.select('C'), /必须为 A 或 B/);
  bridge.destroy();
});

test('效果自然完成后释放句柄，后续切换不会重复清理', () => {
  let cleanups = 0;
  const bridge = new FeedbackBridge(profile('A', 1), profile('B', 1.2), () => () => { cleanups += 1; });
  const finish = bridge.fire({});
  finish();
  finish();
  bridge.select('B');
  bridge.destroy();
  assert.equal(cleanups, 1);
});

test('构造及消费契约错误不会被忽略', () => {
  assert.throws(() => new FeedbackBridge('{', '{}', () => () => {}), SyntaxError);
  assert.throws(() => new FeedbackBridge('{}', '{}', null), /缺少反馈消费者/);
  const different = JSON.parse(profile('B', 1));
  different.event = 'pickup';
  assert.throws(() => new FeedbackBridge(profile('A', 1), JSON.stringify(different), () => () => {}), /事件必须一致/);
  const bridge = new FeedbackBridge(profile('A', 1), profile('B', 1), () => undefined);
  assert.throws(() => bridge.fire({}), /必须返回清理函数/);
  bridge.destroy();
});
