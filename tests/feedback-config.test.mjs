/** 调参模板应能直接交接，缺失、冲突和停用通道不能静默通过。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { validateFeedback } from '../skills/app-feedback/scripts/validate-feedback.mjs';

const root = new URL('../skills/app-feedback/', import.meta.url);
const paths = ['profile','event','timeline'].map((name) => fileURLToPath(new URL('templates/feedback-' + name + '.json', root)));
const templates = paths.map((path) => JSON.parse(readFileSync(path, 'utf8')));

test('预设可单独校验，交接必须同时包含事件和时间轴', () => {
  assert.equal(validateFeedback(templates[0]).handoff, false);
  assert.equal(validateFeedback(...templates).handoff, true);
  assert.throws(() => validateFeedback(templates[0], templates[1]), /timeline/);
  const [profile, event, timeline] = structuredClone(templates);
  event.event = 'jump';
  assert.throws(() => validateFeedback(profile, event, timeline), /不一致/);
});

test('拒绝非法数值、未知参数和错误的轨道时间', () => {
  const [profile, event, timeline] = structuredClone(templates);
  assert.throws(() => validateFeedback({ ...profile, name: '长'.repeat(81) }), /80/);
  for (const patch of [{ shakePx: -1 }, { particles: 1.3 }, { scale: '1' }, { speed: Infinity }, { typo: 1 }]) {
    assert.throws(() => validateFeedback({ ...profile, params: { ...profile.params, ...patch } }));
  }
  const [stop, ...rest] = timeline.tracks;
  for (const tracks of [rest, [...rest, stop, stop], [...rest, { ...stop, durationMs: 5 }],
    [...rest, { ...stop, startMs: 240 }], [...rest, { ...stop, channel: 'audio' }]]) {
    assert.throws(() => validateFeedback(profile, event, { ...timeline, tracks }));
  }
});

test('命令行从任意工作目录读取三份交付文件，缺参数时非零退出', () => {
  const script = fileURLToPath(new URL('scripts/validate-feedback.mjs', root));
  const options = { encoding: 'utf8', windowsHide: true };
  const result = spawnSync(process.execPath, [script, ...paths], options);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).handoff, true);
  assert.equal(spawnSync(process.execPath, [script, ...paths.slice(0, 2)], options).status, 1);
});
