import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveAssembly } from '../skills/app-3d-modeling/scripts/part-assembly.mjs';

/** 按绝对容差检查装配后的坐标。 */
function near(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, axis) => assert.ok(Math.abs(value - expected[axis]) < 1e-9, `${actual} != ${expected}`));
}

/** 构造可复用的有效单件输入。 */
function box(id, extra = {}) {
  return { id, bounds: { min: [0, 0, 0], max: [1, 1, 1] }, ...extra };
}

test('旋转后的目标按世界包围盒接合并随尺寸重新求解', () => {
  const input = { units: 'm', parts: [
    box('top', { attach: { to: 'base', axis: 'y', gap: 0.2 } }),
    box('base', { bounds: { min: [-1, -0.5, -0.25], max: [1, 0.5, 0.25] }, rotation: [0, 0, 90] }),
  ] };
  let report = resolveAssembly(input);
  assert.equal(report.ok, true);
  near(report.parts[0].worldBounds.min, [0, 1.2, 0]);
  input.parts[1].bounds.max[0] = 2;
  report = resolveAssembly(input);
  near(report.parts[0].worldBounds.min, [0, 2.2, 0]);
});

test('旋转父级的局部位置与世界位置保持一致，支持从下方接合', () => {
  const report = resolveAssembly({ units: 'm', parts: [
    box('parent', { bounds: { min: [0, 0, 0], max: [2, 1, 1] }, position: [10, 0, 0], rotation: [0, 0, 90] }),
    box('child', { parent: 'parent', attach: { to: 'parent', axis: 'x', my: 'min', their: 'max' } }),
    box('below', { attach: { to: 'parent', axis: 'y', my: 'max', their: 'min', gap: 0.25 } }),
  ] });
  const [, child, below] = report.parts;
  near(child.worldPosition, [11, 0, 0]);
  near(child.localPosition, [0, -1, 0]);
  near(child.worldBounds.min, [10, 0, 0]);
  assert.ok(Math.abs(below.worldBounds.max[1] + 0.25) < 1e-9);
  assert.equal(child.parent, 'parent');
});

test('按声明汇总尺寸和预算问题，未声明预算时不推断', () => {
  const report = resolveAssembly({ units: 'm', parts: [
    box('thin', { bounds: { min: [0, 0, 0], max: [1, 1, 0.01] }, minThickness: 0.02, triangles: 21, triangleBudget: 20 }),
    box('unchecked', { triangles: 100000 }),
  ] });
  assert.equal(report.ok, false);
  assert.equal(report.failures.length, 2);
  assert.match(report.failures[0], /最薄尺寸/);
  assert.match(report.failures[1], /超过预算/);
});

test('拒绝重复、缺失、循环、无效数值及不支持的变换', () => {
  for (const [parts, message] of [
    [[box('a'), box('a')], /重复/],
    [[box('a', { parent: 'missing' })], /不存在/],
    [[box('a', { parent: 'b' }), box('b', { attach: { to: 'a', axis: 'y' } })], /循环/],
    [[box('a', { rotation: [0, NaN, 0] })], /有限/],
    [[box('a', { scale: [2, 1, 1] })], /不支持/],
    [[box('a', { triangleBudget: 20 })], /缺少 triangles/],
    [[box('a', { attach: { to: 'b', axis: 'n' } }), box('b')], /attach 无效/],
  ]) assert.throws(() => resolveAssembly({ units: 'm', parts }), message);
});

test('命令行可读入规格并向标准输出交付报告，失败有非零退出码', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'part-assembly-'));
  const inputPath = join(directory, 'assembly.json');
  const script = resolve('skills/app-3d-modeling/scripts/part-assembly.mjs');
  try {
    await writeFile(inputPath, JSON.stringify({ units: 'm', parts: [box('a')] }));
    const success = spawnSync(process.execPath, [script, inputPath], { encoding: 'utf8' });
    assert.equal(success.status, 0, success.stderr);
    assert.equal(JSON.parse(success.stdout).parts[0].id, 'a');
    await writeFile(inputPath, JSON.stringify({ units: 'm', parts: [box('a', { triangles: 2, triangleBudget: 1 })] }));
    const failure = spawnSync(process.execPath, [script, inputPath], { encoding: 'utf8' });
    assert.equal(failure.status, 1);
    assert.equal(JSON.parse(failure.stdout).ok, false);
    assert.match(await readFile(inputPath, 'utf8'), /triangleBudget/);
  } finally {
    await rm(inputPath, { force: true });
    await rmdir(directory);
  }
});
