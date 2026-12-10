import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { suggestVfxWindows } from '../skills/unity-game-3d-animation/scripts/animation-vfx-windows.mjs';

const options = { joint: 'root/arm/hand', minSpeed: 2, minDuration: 0.25, maxSampleGap: 0.25 };
const CLI = fileURLToPath(new URL('../skills/unity-game-3d-animation/scripts/animation-vfx-windows.mjs', import.meta.url));

/** 创建含速度变化、短噪点与片段末端动作的手工可核对样本。 */
function fixture() {
  return { unit: 'm', space: 'character_root', candidate: { source: 'hero.fbx', clip: 'swing',
    samples: [[0, 0], [0.125, 0.5], [0.25, 1.25], [0.375, 1.25], [0.5, 2], [0.625, 2],
      [0.75, 2.5], [1, 3.5]].map(([time, x]) => ({ time, joints: { [options.joint]: { position: [x, 0, 0] } } })) } };
}

test('建议按实际采样时间合并连续快速段并滤掉短噪点', () => {
  const { source, clip, suggestions, coverage } = suggestVfxWindows(fixture(), options);
  assert.equal(source, 'hero.fbx');
  assert.equal(clip, 'swing');
  assert.deepEqual(coverage, { startSec: 0, endSec: 1 });
  assert.deepEqual(suggestions, [
    { startSec: 0, endSec: 0.25, peakSpeed: 6, durationSec: 0.25, touchesSampleStart: true, touchesSampleEnd: false },
    { startSec: 0.625, endSec: 1, peakSpeed: 4, durationSec: 0.375, touchesSampleStart: false, touchesSampleEnd: true },
  ]);
});

test('错误的骨骼映射、时间错序和采样空洞拒绝产出建议', () => {
  const input = fixture();
  assert.throws(() => suggestVfxWindows(input, { ...options, joint: 'hand' }), /缺少骨骼/);
  assert.throws(() => suggestVfxWindows(input, { ...options, maxSampleGap: 0.2 }), /maxSampleGap/);
  input.candidate.samples[1].time = 0;
  assert.throws(() => suggestVfxWindows(input, options), /未递增/);
  assert.throws(() => suggestVfxWindows(input, { ...options, minDuration: 0 }), /大于零/);
});

test('实际命令可读取既有采样 JSON，静止区间返回空建议', t => {
  const input = fixture();
  for (const sample of input.candidate.samples) sample.joints[options.joint].position = [0, 0, 0];
  const directory = mkdtempSync(join(tmpdir(), 'workshop-vfx-test-'));
  t.after(() => {
    const actual = realpathSync(directory);
    assert.equal(dirname(actual), realpathSync(tmpdir()));
    assert.ok(basename(actual).startsWith('workshop-vfx-test-'));
    rmSync(actual, { recursive: true, force: true });
  });
  const path = join(directory, 'samples.json');
  writeFileSync(path, JSON.stringify(input));
  const execution = spawnSync(process.execPath, [CLI, '--samples', path, '--joint', options.joint, '--min-speed', '2',
    '--min-duration', '0.25', '--max-sample-gap', '0.25'], { encoding: 'utf8', windowsHide: true });
  assert.equal(execution.status, 0, execution.stderr);
  assert.deepEqual(JSON.parse(execution.stdout).suggestions, []);
});
