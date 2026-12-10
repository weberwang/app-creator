/** 验证真实采样比较的数值错误、时间错位与命令行退出状态。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { compareAnimation } from '../skills/unity-game-3d-animation/scripts/animation-readback.mjs';

const script = fileURLToPath(new URL('../skills/unity-game-3d-animation/scripts/animation-readback.mjs', import.meta.url));

/** 创建可手算的三角网格和双时刻关节采样。 */
function fixture() {
  const vertices = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const sample = time => ({ time, vertices: structuredClone(vertices), joints: { root: { position: [0, time, 0], rotation: [0, 0, 0, 1] } } });
  return {
    unit: 'm', space: 'root',
    tolerances: { timeSec: 0.00001, position: 0.01, angleDegrees: 1, maxStretch: 1.1, minCompression: 0.9 },
    geometry: { triangles: [[0, 1, 2]], referenceRest: vertices, candidateRest: structuredClone(vertices) },
    reference: { source: 'source.blend', clip: 'walk', samples: [sample(0), sample(0.5)] },
    candidate: { source: 'imported.fbx', clip: 'walk', samples: [sample(0), sample(0.5)] },
  };
}

test('网格未变形且关节四元数同向时，报告边数及回读误差', () => {
  const data = fixture();
  data.candidate.samples[1].joints.root.rotation = [0, 0, 0, -1];
  const result = compareAnimation(data);
  assert.equal(result.ok, true);
  assert.equal(result.geometry.candidate.edgeCount, 3);
  assert.equal(result.geometry.candidate.stretchMax, 1);
  assert.equal(result.geometry.candidate.compressionP01, 1);
  assert.equal(result.joints.maxPositionError, 0);
  assert.equal(result.joints.maxAngleDegrees, 0);
});

test('相同非单位四元数在零角度容差下仍通过，并拒绝长度溢出', () => {
  const data = fixture();
  data.tolerances.angleDegrees = 0;
  data.reference.samples[0].joints.root.rotation = [1, 1, 1, 1];
  data.candidate.samples[0].joints.root.rotation = [1, 1, 1, 1];
  assert.equal(compareAnimation(data).joints.maxAngleDegrees, 0);
  assert.equal(compareAnimation(data).ok, true);
  data.candidate.samples[0].joints.root.rotation = [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE];
  assert.throws(() => compareAnimation(data), /四元数长度必须有限/);
});

test('同名动作中错误的轨迹及网格拉伸各自失败', () => {
  const stretched = fixture();
  stretched.candidate.samples[1].vertices[1][0] = 2;
  const deformation = compareAnimation(stretched);
  assert.equal(deformation.ok, false);
  assert.equal(deformation.geometry.candidate.stretchMax, 2);
  assert.ok(deformation.geometry.candidate.stretchP99 > 1);
  assert.match(deformation.failures.join(), /最大边长比例/);

  const drifted = fixture();
  drifted.candidate.samples[1].joints.root.position[0] = 0.02;
  const drift = compareAnimation(drifted);
  assert.equal(drift.ok, false);
  assert.equal(drift.joints.maxPositionError, 0.02);
  assert.match(drift.failures.join(), /位置偏差/);

  const rotated = fixture();
  rotated.candidate.samples[1].joints.root.rotation = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
  const rotation = compareAnimation(rotated);
  assert.ok(Math.abs(rotation.joints.maxAngleDegrees - 45) < 1e-9);
  assert.match(rotation.failures.join(), /角度偏差/);
});

test('不同 Clip、时间、拓扑索引和缺失关节被拒绝', () => {
  const variants = [
    data => { data.candidate.clip = 'run'; },
    data => { data.candidate.samples[1].time = 0.51; },
    data => { data.geometry.triangles[0][2] = 8; },
    data => { data.candidate.samples[1].joints = {}; },
    data => { delete data.tolerances.position; },
    data => { data.reference.samples[0].joints.root.rotation = [0, 0, 0, 0]; },
    data => { delete data.reference.samples[0].joints; delete data.candidate.samples[0].joints; },
    data => { data.geometry.candidateRest[1] = [0, 0, 0]; },
  ];
  for (const change of variants) {
    const data = fixture();
    change(data);
    assert.throws(() => compareAnimation(data));
  }
});

test('关节单独比较及命令行的失败退出码均可用', t => {
  const data = fixture();
  delete data.geometry;
  for (const sample of [...data.reference.samples, ...data.candidate.samples]) {
    delete sample.vertices;
    delete sample.joints.root.rotation;
  }
  assert.equal(compareAnimation(data).ok, true);
  const root = mkdtempSync(join(tmpdir(), 'animation-readback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = join(root, 'samples.json');
  data.candidate.samples[0].joints.root.position[0] = 1;
  writeFileSync(input, JSON.stringify(data));
  const run = spawnSync(process.execPath, [script, input], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).ok, false);
});

test('仅检查表面变形时覆盖所有帧并检查压缩', () => {
  const data = fixture();
  for (const sample of [...data.reference.samples, ...data.candidate.samples]) delete sample.joints;
  data.candidate.samples[1].vertices[1][0] = 0.2;
  const result = compareAnimation(data);
  assert.equal(result.ok, false);
  assert.equal(result.geometry.candidate.compressionMin, 0.2);
  assert.match(result.failures.join(), /最小边长比例/);
});
