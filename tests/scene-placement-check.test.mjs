/** 复现占地、标高及实际地面几何读数的装配缺陷。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { checkScenePlacement } from '../skills/app-domain-toolkit/scripts/scene-placement-check.mjs';

/** 在测试中按明确的场景坐标声明一个默认占地。 */
function prop(id, centerXZ, changes = {}) {
  return { id, centerXZ, halfSizeXZ: [1, 1], yRange: [0, 2], yawDeg: 0, ...changes };
}

test('中心点未占用时仍能发现部件穿插，垂直接触时允许叠放', () => {
  const a = prop('墙体', [0, 0]);
  const b = prop('宽门', [1.7, 0]);
  const c = prop('上层', [0, 0], { yRange: [2, 4] });
  const report = checkScenePlacement({ penetrationTolerance: 0.001, placements: [a, b, c] });
  assert.equal(report.ok, false);
  assert.equal(report.overlaps.length, 1);
  assert.deepEqual(report.overlaps[0].ids, ['墙体', '宽门']);
  assert.ok(Math.abs(report.overlaps[0].horizontal - 0.3) < 1e-12);
  assert.equal(report.ground.status, 'not_measured');
});

test('按旋转后的轴区分平行错开的细长部件与实际穿插', () => {
  const angled = { halfSizeXZ: [2, 0.2], yawDeg: 45 };
  const first = prop('第一段', [0, 0], angled);
  const separate = prop('第二段', [0.4, 0.4], angled);
  const intersecting = { ...separate, yawDeg: -45 };
  assert.equal(checkScenePlacement({
    penetrationTolerance: 0.001, placements: [first, separate],
  }).ok, true);
  assert.equal(checkScenePlacement({
    penetrationTolerance: 0.001, placements: [first, intersecting],
  }).ok, false);
});

test('只允许指定的接合实例对，身份不明确的放置清单被拒绝', () => {
  const input = { penetrationTolerance: 0.001, placements: [prop('门柱', [0, 0]), prop('墙', [1.8, 0])] };
  const report = checkScenePlacement({ ...input, allowedOverlaps: [['墙', '门柱']] });
  assert.equal(report.ok, true);
  assert.equal(report.overlaps[0].allowed, true);
  assert.throws(() => checkScenePlacement({ ...input, allowedOverlaps: [['墙', '不存在']] }), /已知实例/);
  assert.throws(() => checkScenePlacement({ ...input, placements: [input.placements[0], input.placements[0]] }), /重复/);
});

test('以实际三角面接触高度识别插值误差，并保留漏测与未命中之别', () => {
  const input = { penetrationTolerance: 0.001, placements: [prop('台座', [0, 0])] };
  const sample = { id: '台座', xz: [-0.5, -0.5], footY: 0.25, groundY: 0.5 };
  const result = checkScenePlacement({ ...input, ground: { tolerance: 0.01, samples: [sample] } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.ground.issues, [{ code: 'ground_gap', id: '台座', xz: [-0.5, -0.5], error: -0.25 }]);
  const matched = checkScenePlacement({ ...input, ground: { tolerance: 0.01, samples: [{ ...sample, footY: 0.5 }] } });
  assert.equal(matched.ground.status, 'passed');
  const missed = checkScenePlacement({ ...input, ground: { tolerance: 0.01, samples: [{ ...sample, groundY: null }] } });
  assert.equal(missed.ground.issues[0].code, 'ground_miss');
  assert.throws(() => checkScenePlacement({ ...input, ground: { tolerance: 0.01, samples: [] } }), /实际采样/);
});

test('命令行对正式占地报告与输入错误保留可读取的退出结果', t => {
  const directory = mkdtempSync(join(tmpdir(), 'workshop-scene-placement-'));
  const path = join(directory, 'input.json');
  const cli = fileURLToPath(new URL('../skills/app-domain-toolkit/scripts/scene-placement-check.mjs', import.meta.url));
  writeFileSync(path, JSON.stringify({ penetrationTolerance: 0, placements: [prop('道具', [0, 0])] }));
  t.after(() => { unlinkSync(path); rmdirSync(directory); });
  const valid = spawnSync(process.execPath, [cli, path], { encoding: 'utf8' });
  assert.equal(valid.status, 0);
  assert.equal(JSON.parse(valid.stdout).placementsChecked, 1);
  writeFileSync(path, '{}');
  const invalid = spawnSync(process.execPath, [cli, path], { encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(JSON.parse(invalid.stdout).error, /placements/);
});
