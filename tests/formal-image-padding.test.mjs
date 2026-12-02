import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePngRgba, encodePngRgba } from '../skills/app-asset-workflow/scripts/png-raster.mjs';

/** 使用正式素材命令检查或裁切测试用 PNG，不创建截图。 */
function run(project, ...args) {
  const script = fileURLToPath(new URL('../skills/app-domain-toolkit/scripts/image/formal-image-padding.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--source', 'source.png', ...args], { cwd: project, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

/** 建立带半透明外边缘与透明内孔的合成 PNG，完全透明的测试用例共用此夹具。 */
async function fixture(t, { empty = false } = {}) {
  const project = await mkdtemp(join(tmpdir(), 'formal-image-padding-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const pixels = Buffer.alloc(8 * 7 * 4);
  const visible = [204, 102, 51, 128];
  if (!empty) {
    for (let y = 1; y <= 3; y += 1) {
      for (let x = 2; x <= 4; x += 1) {
        if (x === 3 && y === 2) continue;
        pixels.set(x === 2 && y === 1 ? [204, 102, 51, 1] : visible, (y * 8 + x) * 4);
      }
    }
  }
  const source = encodePngRgba(8, 7, pixels);
  await writeFile(join(project, 'source.png'), source);
  return { project, source };
}

test('检查发现外围留白，裁切保留半透明边缘和内部镂空', async (t) => {
  const { project, source } = await fixture(t);
  const rejected = run(project);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /实测 2,1,3,3，要求 0,0,0,0/);

  const trimmed = run(project, '--output', 'trimmed.png');
  assert.equal(trimmed.status, 0, trimmed.stderr);
  assert.deepEqual(JSON.parse(trimmed.stdout).crop, { left: 2, top: 1, width: 3, height: 3 });
  const image = decodePngRgba(await readFile(join(project, 'trimmed.png')));
  assert.equal(image.pixels[3], 1);
  assert.equal(image.pixels[19], 0);
  assert.equal(image.pixels.at(-1), 128);
  assert.deepEqual(await readFile(join(project, 'source.png')), source);
});

test('仅保留明确声明的非对称边距，拒绝补边和覆盖', async (t) => {
  const { project, source } = await fixture(t);
  const confirmed = run(project, '--padding', '2,1,3,3');
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.deepEqual(JSON.parse(confirmed.stdout).bounds, { x: 2, y: 1, width: 3, height: 3 });
  const trimmed = run(project, '--output', 'trimmed.png', '--padding', '1,0,2,1');
  assert.equal(trimmed.status, 0, trimmed.stderr);
  assert.deepEqual(JSON.parse(trimmed.stdout).padding, [1, 0, 2, 1]);
  assert.match(run(project, '--output', 'new.png', '--padding', '3,0,0,0').stderr, /小于规格/);
  assert.match(run(project, '--output', 'source.png').stderr, /EEXIST/);
  await assert.rejects(readFile(join(project, 'new.png')), { code: 'ENOENT' });
  assert.deepEqual(await readFile(join(project, 'source.png')), source);
});

test('空透明画布没有可交付的有效内容', async (t) => {
  const { project } = await fixture(t, { empty: true });
  const result = run(project, '--output', 'empty.png');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /没有 Alpha 大于零的有效像素/);
  await assert.rejects(readFile(join(project, 'empty.png')), { code: 'ENOENT' });
});
