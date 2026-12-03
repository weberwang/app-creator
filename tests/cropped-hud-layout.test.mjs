import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { encodePngRgba } from '../skills/app-asset-workflow/scripts/png-raster.mjs';
import { validateCroppedHudLayout } from '../skills/app-ui-layout/scripts/cropped-hud-layout.mjs';

/** 构造实际读数形状，特意使用与资源像素不同的布局单位。 */
function capture() {
  const assetId = 'hud#score-panel';
  const context = 'viewport-portrait/normal/hud-root';
  const centers = [{ id: 'score', x: 180, y: 45 }, { id: 'coin', x: 135, y: 45 }];
  return {
    expectedAssetId: assetId,
    expectedImagePath: 'panel.png',
    actual: { assetId, sourceSize: { width: 12, height: 6 }, displaySize: { width: 6, height: 3 }, preserveAspect: true },
    foreground: { before: { context, centers }, after: { context, centers: structuredClone(centers).reverse() } },
  };
}

test('核对实际子帧、等比图片框与调整前后不变的文字和图标中心', () => {
  const evidence = capture();
  const result = validateCroppedHudLayout({ width: 12, height: 6 }, evidence);
  assert.equal(result.aspectChecked, true);
  assert.equal(result.foregroundChecked, 2);
  assert.equal(result.assetId, evidence.expectedAssetId);
});

test('资源身份、导入源帧或等比显示框不正确时拒绝验收', () => {
  const evidence = capture();
  const croppedSize = { width: 12, height: 6 };
  evidence.actual.assetId = 'hud#other-picture';
  assert.throws(() => validateCroppedHudLayout(croppedSize, evidence), /子帧身份/);
  evidence.actual = capture().actual;
  evidence.actual.sourceSize.width = 13;
  assert.throws(() => validateCroppedHudLayout(croppedSize, evidence), /实际源帧尺寸/);
  evidence.actual = capture().actual;
  evidence.actual.displaySize.width = 8;
  assert.throws(() => validateCroppedHudLayout(croppedSize, evidence), /显示框.*宽高比/);
  evidence.actual.preserveAspect = false;
  assert.equal(validateCroppedHudLayout(croppedSize, evidence).aspectChecked, false);
});

test('比较前景中心时拒绝坐标条件变化、节点遗漏和实际偏移', () => {
  const evidence = capture();
  const croppedSize = { width: 12, height: 6 };
  evidence.foreground.after.context = 'viewport-landscape/normal/hud-root';
  assert.throws(() => validateCroppedHudLayout(croppedSize, evidence), /同一坐标空间/);
  evidence.foreground.after = capture().foreground.after;
  evidence.foreground.after.centers[0].id = 'unrelated';
  assert.throws(() => validateCroppedHudLayout(croppedSize, evidence), /缺少节点 coin/);
  evidence.foreground.after = capture().foreground.after;
  evidence.foreground.after.centers[0].x += 2;
  assert.throws(() => validateCroppedHudLayout(croppedSize, evidence), /节点 coin 的中心/);
});

test('命令绑定正式裁后 PNG，拒绝同尺寸错图或变更后的尺寸', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cropped-hud-layout-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../skills/app-ui-layout/scripts/cropped-hud-layout.mjs', import.meta.url));
  const image = join(root, 'panel.png');
  await writeFile(image, encodePngRgba(12, 6, Buffer.alloc(12 * 6 * 4, 255)));
  await writeFile(join(root, 'other.png'), encodePngRgba(12, 6, Buffer.alloc(12 * 6 * 4, 128)));
  await writeFile(join(root, 'layout.json'), JSON.stringify(capture()));
  /** 调用安装后也可直接执行的真实命令入口。 */
  function report(source = 'panel.png') {
    const result = spawnSync(process.execPath, [script, '--image', source, '--evidence', 'layout.json'], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.error) throw result.error;
    return result;
  }
  const checked = report();
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(JSON.parse(checked.stdout).foregroundChecked, 2);
  const unrelated = report('other.png');
  assert.equal(unrelated.status, 1);
  assert.match(unrelated.stderr, /PNG 路径与正式图片绑定不一致/);
  await writeFile(image, encodePngRgba(12, 7, Buffer.alloc(12 * 7 * 4, 255)));
  const rejected = report();
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /与裁后 PNG 12×7 不一致/);
});
