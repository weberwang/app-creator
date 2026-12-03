import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePngRgba, encodePngRgba } from '../skills/app-asset-workflow/scripts/png-raster.mjs';

/** 使用正式命令检查或裁切合成 PNG。 */
function run(project, ...args) {
  const script = fileURLToPath(new URL('../skills/app-domain-toolkit/scripts/image/formal-image-padding.mjs', import.meta.url));
  const tokens = args.includes('--source') ? args : ['--source', 'source.png', ...args];
  const result = spawnSync(process.execPath, [script, ...tokens], { cwd: project, encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  return result;
}

/** 在独立目录里建立带指定像素的合成源图。 */
async function fixture(t, width, height, points) {
  const project = await mkdtemp(join(tmpdir(), 'formal-image-padding-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const pixels = Buffer.alloc(width * height * 4);
  for (const [x, y, alpha] of points) pixels.set([204, 102, 51, alpha], (y * width + x) * 4);
  const source = encodePngRgba(width, height, pixels);
  await writeFile(join(project, 'source.png'), source);
  return { project, source, pixels };
}

/** 逐行对照原图，包含 Alpha 为零的像素中的 RGB 值。 */
function assertRetainedPixels(output, source, sourceWidth, crop) {
  assert.equal(output.width, crop.width);
  assert.equal(output.height, crop.height);
  for (let y = 0; y < crop.height; y += 1) {
    const offset = ((crop.top + y) * sourceWidth + crop.left) * 4;
    assert.deepEqual(output.pixels.subarray(y * crop.width * 4, (y + 1) * crop.width * 4),
      source.subarray(offset, offset + crop.width * 4));
  }
}

test('默认忽略远端 Alpha 1～3，裁切框内保留抗锯齿和内部镂空的 RGBA', async (t) => {
  const points = [[0, 7, 1], [0, 0, 2], [9, 0, 3], [2, 3, 1], [6, 3, 3]];
  for (let y = 2; y <= 4; y += 1) {
    for (let x = 3; x <= 5; x += 1) points.push([x, y, x === 4 && y === 3 ? 0 : 4]);
  }
  const { project, source, pixels } = await fixture(t, 10, 8, points);
  assert.match(run(project).stderr, /实测 3,2,4,3，要求 1,1,1,1/);

  const trimmed = run(project, '--output', 'trimmed.png');
  assert.equal(trimmed.status, 0, trimmed.stderr);
  const report = JSON.parse(trimmed.stdout);
  assert.deepEqual(report, {
    source: 'source.png', output: 'trimmed.png', sourceSize: { width: 10, height: 8 }, alphaThreshold: 4,
    crop: { left: 2, top: 1, width: 5, height: 5 }, width: 5, height: 5,
    bounds: { x: 1, y: 1, width: 3, height: 3 }, padding: [1, 1, 1, 1],
  });
  assertRetainedPixels(decodePngRgba(await readFile(join(project, 'trimmed.png'))), pixels, 10, report.crop);
  assert.deepEqual(await readFile(join(project, 'source.png')), source);
});

test('柔边与阴影可通过更低阈值或非对称留边保留', async (t) => {
  const { project, pixels } = await fixture(t, 10, 8, [[4, 3, 128], [5, 3, 3], [6, 3, 2]]);
  const lower = run(project, '--output', 'lower.png', '--alpha-threshold', '2');
  assert.equal(lower.status, 0, lower.stderr);
  assert.deepEqual(JSON.parse(lower.stdout).crop, { left: 3, top: 2, width: 5, height: 3 });

  const wider = run(project, '--output', 'wider.png', '--padding', '0,1,2,0');
  assert.equal(wider.status, 0, wider.stderr);
  const { crop, padding } = JSON.parse(wider.stdout);
  assert.deepEqual(padding, [0, 1, 2, 0]);
  assertRetainedPixels(decodePngRgba(await readFile(join(project, 'wider.png'))), pixels, 10, crop);
  const inspected = run(project, '--source', 'wider.png', '--padding', '0,1,2,0');
  assert.equal(inspected.status, 0, inspected.stderr);
  assert.match(run(project, '--output', 'invalid.png', '--alpha-threshold', '0').stderr, /1～255/);
});

test('主体贴边时限制裁切框，检查模式接受夹紧后的默认留边', async (t) => {
  const { project, source } = await fixture(t, 5, 4, [[0, 0, 255], [1, 1, 255]]);
  const trimmed = run(project, '--output', 'edge.png');
  assert.equal(trimmed.status, 0, trimmed.stderr);
  const { crop, padding } = JSON.parse(trimmed.stdout);
  assert.deepEqual(crop, { left: 0, top: 0, width: 3, height: 3 });
  assert.deepEqual(padding, [0, 0, 1, 1]);
  const inspected = run(project, '--source', 'edge.png');
  assert.equal(inspected.status, 0, inspected.stderr);
  assert.deepEqual(JSON.parse(inspected.stdout).padding, padding);
  assert.match(run(project, '--output', 'source.png').stderr, /EEXIST/);
  assert.deepEqual(await readFile(join(project, 'source.png')), source);
});

test('按已标定切片独立裁切，留边不会进入相邻切片', async (t) => {
  const { project, pixels } = await fixture(t, 12, 8, [[4, 2, 255], [5, 3, 128], [7, 3, 255], [8, 3, 128]]);
  const left = run(project, '--slice', '0,0,6,8', '--output', 'left.png');
  const right = run(project, '--slice', '6,0,6,8', '--output', 'right.png');
  assert.equal(left.status, 0, left.stderr);
  assert.equal(right.status, 0, right.stderr);
  const leftReport = JSON.parse(left.stdout);
  assert.deepEqual(leftReport.slice, { left: 0, top: 0, width: 6, height: 8 });
  assert.deepEqual(leftReport.crop, { left: 3, top: 1, width: 3, height: 4 });
  assert.deepEqual(leftReport.padding, [1, 1, 0, 1]);
  assertRetainedPixels(decodePngRgba(await readFile(join(project, 'left.png'))), pixels, 12, leftReport.crop);
  assert.deepEqual(JSON.parse(right.stdout).crop, { left: 6, top: 2, width: 4, height: 3 });
  assert.match(run(project, '--slice', '6,0,7,8', '--output', 'invalid.png').stderr, /原图范围内/);
});

test('图案经低 Alpha 柔边斜向跨越切片边界时拒绝交付', async (t) => {
  const { project } = await fixture(t, 12, 8, [[2, 3, 255], [3, 3, 3], [4, 3, 2], [5, 3, 3], [6, 4, 2], [7, 4, 255]]);
  const result = run(project, '--slice', '0,0,6,8', '--output', 'connected.png');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /切片 \[0,0,6,8\] 无法完整隔离.*改用独立素材/);
  await assert.rejects(readFile(join(project, 'connected.png')), { code: 'ENOENT' });
});

test('裁切框外游离的低 Alpha 边界残点不会阻止图集隔离', async (t) => {
  const { project } = await fixture(t, 12, 8, [[2, 2, 255], [9, 2, 255], [5, 7, 1], [6, 7, 2]]);
  const result = run(project, '--slice', '0,0,6,8', '--output', 'isolated.png');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).crop, { left: 1, top: 1, width: 3, height: 3 });
});

test('分别报告完全透明和无达标像素，并且不写出成品', async (t) => {
  const empty = await fixture(t, 4, 4, []);
  const faint = await fixture(t, 4, 4, [[1, 1, 3]]);
  for (const [project, expected] of [[empty.project, /完全透明/], [faint.project, /没有达到 Alpha ≥ 4/]]) {
    const result = run(project, '--output', 'empty.png');
    assert.equal(result.status, 1);
    assert.match(result.stderr, expected);
    await assert.rejects(readFile(join(project, 'empty.png')), { code: 'ENOENT' });
  }
});
