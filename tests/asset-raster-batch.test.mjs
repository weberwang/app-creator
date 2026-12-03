import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { encodePngRgba } from '../skills/app-asset-workflow/scripts/png-raster.mjs';

const CLI = fileURLToPath(new URL('../skills/app-domain-toolkit/scripts/image/asset-raster-batch.mjs', import.meta.url));
const VISIBLE = [255, 20, 20, 255];
const CLEAR = [255, 255, 255, 0];

/** 建立只包含此次测试输入的独立目录，确认真实位置后再清理。 */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'asset-raster-batch-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), realpathSync(tmpdir()));
    assert.ok(basename(actual).startsWith('asset-raster-batch-'));
    rmSync(actual, { recursive: true, force: true });
  });
  return root;
}

/** 用同一正式规格写入不同样本，调用方可覆盖需要验证的字段。 */
function writeAsset(root, name, pixels, options = {}) {
  const id = options.assetId ?? name;
  const task = {
    assetId: id, route: 'bitmap', consumer: '关卡图标', runtimePath: `${name}.png`,
    runtimeSize: { width: 2, height: 1 }, background: 'transparent',
    licenseAndSource: '项目绘制，见内部制作记录', ...options,
  };
  writeFileSync(join(root, `${name}.json`), JSON.stringify(task));
  writeFileSync(join(root, `${name}.png`), encodePngRgba(2, 1, Buffer.from(pixels.flat())));
}

/** 从工作的实际 CLI 获取状态码和证据报告。 */
function run(root, args) {
  const result = spawnSync(process.execPath, [CLI, '--repo', root, ...args], { encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  return { code: result.status, body: JSON.parse(result.stdout) };
}

test('批检沿用现有规格与正式文件，预览转义名称且拒绝覆盖', (t) => {
  const root = fixture(t);
  writeAsset(root, 'icon', [VISIBLE, CLEAR], {
    assetId: 'armor<script>',
    designBasis: {
      effectiveContentBounds: { x: 0, y: 0, width: 1, height: 1 },
      transparentInsets: { top: 0, right: 1, bottom: 0, left: 0 },
    },
  });
  writeAsset(root, 'badge', [VISIBLE, [0, 0, 0, 0]], { route: 'vector' });
  const args = ['--task', 'icon.json', '--task', 'badge.json', '--max-colors', 'armor<script>=1', '--preview', 'batch.html'];
  const result = run(root, args);
  assert.equal(result.code, 0);
  assert.equal(result.body.status, 'PASS');
  assert.deepEqual(result.body.assets.map((asset) => asset.status), ['PASS', 'PASS']);
  assert.equal(result.body.assets[0].palette.count, 1);
  assert.match(result.body.assets[0].runtime.sha256, /^[a-f0-9]{64}$/);
  const preview = readFileSync(join(root, 'batch.html'), 'utf8');
  assert.match(preview, /armor&lt;script&gt;/);
  assert.match(preview, /icon\.png/);
  assert.match(preview, /data:image\/png;base64,/);
  assert.doesNotMatch(preview, /<script>/);
  assert.equal(run(root, args).code, 1);
  assert.equal(readFileSync(join(root, 'batch.html'), 'utf8'), preview);
});

test('错尺寸、全透明、全不透明与超色数各自生成失败证据', (t) => {
  const root = fixture(t);
  writeAsset(root, 'size', [VISIBLE, CLEAR], { runtimeSize: { width: 3, height: 1 } });
  writeAsset(root, 'blank', [CLEAR, CLEAR]);
  writeAsset(root, 'opaque', [VISIBLE, VISIBLE]);
  writeAsset(root, 'palette', [VISIBLE, [0, 0, 0, 128]]);
  const args = ['size', 'blank', 'opaque', 'palette'].flatMap((name) => ['--task', `${name}.json`]);
  const result = run(root, [...args, '--max-colors', 'palette=1']);
  assert.equal(result.code, 1);
  assert.equal(result.body.status, 'FAIL');
  assert.match(result.body.assets[0].findings[0], /runtimeSize/);
  assert.match(result.body.assets[1].findings[0], /可见内容/);
  assert.match(result.body.assets[2].findings[0], /完全不透明/);
  assert.match(result.body.assets[3].findings[0], /可见色数/);
});

test('识别边界偏移与来源、格式不明，隐藏来源声明的内容', (t) => {
  const root = fixture(t);
  writeAsset(root, 'inset', [VISIBLE, CLEAR], {
    designBasis: { transparentInsets: { top: 0, right: 0, bottom: 0, left: 1 } },
  });
  writeAsset(root, 'unknown', [VISIBLE, CLEAR], { licenseAndSource: '待核实' });
  writeAsset(root, 'other', [VISIBLE, CLEAR], {
    runtimePath: 'https://example.test/remote.png?token=one',
    licenseAndSource: 'https://example.test/license?token=two',
  });
  const failed = run(root, ['--task', 'inset.json', '--task', 'unknown.json']);
  assert.equal(failed.code, 1);
  assert.match(failed.body.assets[0].findings[0], /透明留边/);
  const pending = run(root, ['--task', 'unknown.json', '--task', 'other.json']);
  assert.equal(pending.code, 2);
  assert.equal(pending.body.assets[0].provenance, 'UNRECORDED');
  assert.equal(pending.body.assets[1].status, 'NOT_RUN');
  assert.doesNotMatch(JSON.stringify(pending.body), /token=/);
});

test('拒绝路径逃逸、重复身份和未知预算', (t) => {
  const root = fixture(t);
  writeAsset(root, 'icon', [VISIBLE, CLEAR]);
  writeAsset(root, 'outside', [VISIBLE, CLEAR], { runtimePath: '../outside.png' });
  assert.equal(run(root, ['--task', 'outside.json']).code, 1);
  assert.equal(run(root, ['--task', 'icon.json', '--preview', '../outside.html']).code, 1);
  assert.equal(run(root, ['--task', 'icon.json', '--task', 'icon.json']).code, 1);
  assert.equal(run(root, ['--task', 'icon.json', '--max-colors', 'other=2']).code, 1);
});
