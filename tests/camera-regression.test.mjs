/** 验证冲击残留、采样一致性和命令行结果。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareCameraRegression } from '../skills/app-gameplay-development/scripts/camera-regression.mjs';

const script = fileURLToPath(new URL('../skills/app-gameplay-development/scripts/camera-regression.mjs', import.meta.url));

/** 构造同一时刻的基准姿态和含冲击姿态。 */
function fixture() {
  const base = { position: [1, 2, 3], quaternion: [0, 0, 0, 1], fov: 55 };
  const shaken = { position: [1.01, 2, 3], quaternion: [0, 0.01, 0, 1], fov: 55.2 };
  const identity = { revision: 'build-1', initialState: 'state-1', inputTrace: 'trace-1', timeSeconds: 3.05, frame: 183, action: 'pause' };
  return {
    tolerances: { position: 0.001, rotationRadians: 0.001, fovDegrees: 0.01 },
    baseline: { ...identity, before: base, after: base },
    impact: { ...identity, before: shaken, after: base },
  };
}

test('比较冲击中的即时清理，并正确处理四元数的符号等价', () => {
  const input = fixture();
  input.impact.after = { ...input.impact.after, quaternion: [0, 0, 0, -1] };
  const result = compareCameraRegression(input);
  assert.equal(result.status, 'PASS');
  assert.equal(result.after.rotationRadians, 0);
  assert.ok(result.before.position > input.tolerances.position);
});

test('仅停止更新会保留瞬时镜头位姿，检测为失败', () => {
  const input = fixture();
  input.impact.after = input.impact.before;
  const result = compareCameraRegression(input);
  assert.equal(result.status, 'FAIL');
  assert.ok(result.after.position > input.tolerances.position);
  assert.ok(result.after.rotationRadians > input.tolerances.rotationRadians);
  assert.ok(result.after.fovDegrees > input.tolerances.fovDegrees);
});

test('拒绝无冲击、输入和时刻不一致或无效数据', () => {
  const noImpact = fixture();
  noImpact.impact.before = noImpact.baseline.before;
  assert.throws(() => compareCameraRegression(noImpact), /未观察到/);
  for (const [field, value] of [['revision', 'other'], ['initialState', 'other'], ['inputTrace', 'other'], ['frame', 184], ['timeSeconds', 4], ['action', 'disable_feedback']]) {
    const input = fixture();
    input.impact[field] = value;
    assert.throws(() => compareCameraRegression(input), /不一致/);
  }
  const invalid = fixture();
  invalid.impact.after.quaternion = [0, 0, 0, 0];
  assert.throws(() => compareCameraRegression(invalid), /四元数|quaternion/);
  const missingTolerance = fixture();
  delete missingTolerance.tolerances.fovDegrees;
  assert.throws(() => compareCameraRegression(missingTolerance), /tolerances.fovDegrees/);
});

test('命令行用状态和退出码区分通过、残留及输入错误', t => {
  const directory = mkdtempSync(join(tmpdir(), 'camera-regression-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'take.json');
  const input = fixture();
  input.baseline.action = input.impact.action = 'disable_feedback';
  const run = () => spawnSync(process.execPath, [script, path], { encoding: 'utf8' });
  writeFileSync(path, JSON.stringify(input));
  let result = run();
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).status, 'PASS');
  input.impact.after = input.impact.before;
  writeFileSync(path, JSON.stringify(input));
  result = run();
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).status, 'FAIL');
  writeFileSync(path, '{');
  result = run();
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).status, 'ERROR');
});
