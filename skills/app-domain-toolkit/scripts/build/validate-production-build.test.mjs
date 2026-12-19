import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import test from 'node:test';
import { validateProductionBuild } from './validate-production-build.mjs';

/** 每个用例只创建并清理自己的系统临时目录，候选目录不受影响。 */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'production-build-'));
  t.after(() => {
    assert.equal(dirname(root), resolve(tmpdir()));
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

/** 保留渠道包的真实嵌套路径与二进制字节。 */
function write(root, path, bytes) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

/** 干净的 Web 与预压缩资源可通过，普通映射变量名不应误报。 */
test('接受无源码映射的真实文件与压缩副本', (t) => {
  const root = fixture(t);
  const js = 'const sourceMappingURL = "ordinary-data"; console.log(sourceMappingURL);';
  write(root, 'index.html', '<script src="assets/app.js"></script>');
  write(root, 'assets/app.js', js);
  write(root, 'assets/app.js.gz', gzipSync(js));
  write(root, 'assets/app.js.br', brotliCompressSync(Buffer.from(js)));
  assert.deepEqual(validateProductionBuild(root), { ok: true, directory: root, checkedFiles: 4, violations: [] });
});

/** hidden 映射及其压缩版本即使没有 JS 引用也必须拒绝。 */
test('拒绝渠道内的映射文件和预压缩映射', (t) => {
  const root = fixture(t);
  for (const file of ['web/app.js.map', 'worker/chunk.MAP.gz', 'vendor/engine.js.map.br']) write(root, file, '{}');
  const result = validateProductionBuild(root);
  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 3);
});

/** JS、CSS、内联映射、服务头文件以及压缩副本均检查实际内容。 */
test('拒绝源码映射注释与头部引用', (t) => {
  const root = fixture(t);
  write(root, 'app.js', '//# sourceMappingURL=app.js.map');
  write(root, 'style.css', '/*# sourceMappingURL=style.css.map */');
  write(root, 'worker.js.gz', gzipSync('//@ sourceMappingURL=data:application/json;base64,e30='));
  write(root, 'engine.js.br', brotliCompressSync(Buffer.from('//# sourceMappingURL=remote.map')));
  write(root, '_headers', '/assets/*\n  SourceMap: /hidden.map');
  assert.equal(validateProductionBuild(root).violations.length, 5);
});

/** 损坏和空候选不能被当成干净的生产输出。 */
test('拒绝无法读取的压缩候选、空目录和错误入口', (t) => {
  const root = fixture(t);
  assert.equal(validateProductionBuild(root).ok, false);
  write(root, 'broken.js.gz', 'not-gzip');
  assert.equal(validateProductionBuild(root).ok, false);
  assert.throws(() => validateProductionBuild(join(root, 'missing')));
  assert.throws(() => validateProductionBuild(join(root, 'broken.js.gz')));
});

/** 用真实命令行检查退出码，避免只验证内存里的报告。 */
function runCli(...args) {
  const cli = new URL('./validate-production-build.mjs', import.meta.url);
  const result = spawnSync(process.execPath, [fileURLToPath(cli), ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

/** CLI 的失败退出码用于阻断构建流水线，不能只有报告而返回成功。 */
test('命令行支持多目录且遇到映射返回非零', (t) => {
  const root = fixture(t);
  const clean = join(root, 'clean');
  const dirty = join(root, 'dirty');
  write(clean, 'index.html', '<main>game</main>');
  write(dirty, 'app.js.map', '{}');
  const result = runCli(clean, dirty);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).results.length, 2);
});

/** 为模拟字体与素材写入生产器定义的逐文件元数据。 */
function fontFile(path, data, type = 'font') {
  const sha256 = createHash('sha256').update(data).digest('hex');
  return { path, bytes: Buffer.byteLength(data), sha256, type, role: 'title' };
}

/** 使用包内逻辑字节作为预算，便于发现重复累计预压缩副本的问题。 */
function pack(files, textureBytes = 0) {
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  return { files, bytes, budgetBytes: bytes, textureBytes, textureBudgetBytes: null };
}

/** 首包用子集，章节包用同路径的完整字体，来源摘要用于识别改名副本。 */
function fontFixture(t) {
  const root = fixture(t);
  const site = join(root, 'web');
  const chapter = join(root, 'chapter');
  const path = 'fonts/title/font.ttf';
  const full = fontFile(path, 'full');
  const report = {
    schemaVersion: 1,
    sources: { sans: { sha256: full.sha256 } },
    packs: {
      initial: pack([fontFile(path, 'subset'), fontFile('fonts/OFL.txt', 'license', 'license')]),
      chapter1: { ...pack([full]), budgetBytes: null },
    },
  };
  write(site, path + '.gz', gzipSync('subset'));
  write(site, path + '.br', brotliCompressSync(Buffer.from('subset')));
  write(site, 'fonts/OFL.txt', 'license');
  write(chapter, path, 'full');

  /** 每次运行将当前用例的报告放在独立于所有公开目录的位置。 */
  function check(...args) {
    write(root, 'fonts.json', JSON.stringify(report));
    return runCli('--font-report', join(root, 'fonts.json'), ...args);
  }
  return { root, site, chapter, path, report, check };
}

/** 首包可以仅有传输副本，完整原字库只能随已登记的包与路径发布。 */
test('字体检查按逻辑路径累计，独立核对首包和指定分包', (t) => {
  const { site, chapter, path, check } = fontFixture(t);
  const initial = check(site);
  assert.equal(initial.status, 0, initial.stderr + initial.stdout);
  const full = check('--font-pack', 'chapter1', chapter);
  assert.equal(full.status, 0, full.stderr + full.stdout);
  const wrong = check(site, chapter);
  assert.equal(wrong.status, 1, wrong.stderr);
  const [web, other] = JSON.parse(wrong.stdout).results;
  assert.equal(web.ok, true);
  assert.ok(other.violations.some((item) => item.file === path && /原始完整字体/.test(item.reason)));
  assert.ok(other.violations.some((item) => item.file === 'fonts/OFL.txt' && /缺少/.test(item.reason)));
});

/** 原件正确时，另一个同长度的损坏副本也必须阻断流水线。 */
test('拒绝篡改的压缩副本和误带的改名资产', (t) => {
  const { site, path, check } = fontFixture(t);
  write(site, path, 'subset');
  write(site, path + '.gz', gzipSync('broken'));
  write(site, 'fonts/title/old.png', 'old');
  write(site, 'assets/source.bin.br', brotliCompressSync(Buffer.from('full')));
  write(site, 'assets/duplicate.dat', 'subset');
  const result = check(site);
  assert.equal(result.status, 1, result.stderr);
  const violations = JSON.parse(result.stdout).results[0].violations;
  const reasons = new Map(violations.map(({ file, reason }) => [file, reason]));
  assert.match(reasons.get(path + '.gz'), /SHA-256/);
  assert.match(reasons.get('fonts/title/old.png'), /未登记/);
  assert.match(reasons.get('assets/source.bin.br'), /原始完整字体/);
  assert.match(reasons.get('assets/duplicate.dat'), /重复/);
});

/** 纯系统字体仍检查其他目录中的散落字体、其他分包的改名内容与原有映射规则。 */
test('系统字体允许空清单，但拒绝未登记字体和错包文件', (t) => {
  const { root, report, check } = fontFixture(t);
  const site = join(root, 'system');
  report.packs.initial = pack([]);
  report.sources = {};
  write(site, 'app.js', 'start()');
  assert.equal(check(site).status, 0);
  const paths = ['font.ttf', 'font.OTF', 'font.WOFF', 'font.woff2', 'font.ttc', 'font.FNT'];
  for (const path of paths) write(site, 'assets/' + path + '.gz', gzipSync('unknown'));
  write(site, 'cache.bin', 'full');
  write(site, 'app.js.map', '{}');
  const result = check(site);
  assert.equal(result.status, 1, result.stderr);
  const violations = JSON.parse(result.stdout).results[0].violations;
  assert.equal(violations.filter((item) => /未登记/.test(item.reason)).length, paths.length);
  assert.ok(violations.some((item) => item.file === 'cache.bin' && /分包错误/.test(item.reason)));
  assert.ok(violations.some((item) => item.file === 'app.js.map'));
});

/** 使用带 8×4 尺寸的 IHDR 头部，确保 PNG 压缩大小和 RGBA8 内存分开核算。 */
test('核对实际包体、位图描述及纹理内存预算', (t) => {
  const { root, report, check } = fontFixture(t);
  const site = join(root, 'bitmap');
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000800000004', 'hex');
  const texture = fontFile('fonts/title/font.png', png, 'texture');
  const descriptor = fontFile('fonts/title/font.fnt', 'bitmap', 'descriptor');
  const initial = pack([texture, descriptor], 128);
  report.packs.initial = initial;
  initial.textureBudgetBytes = 128;
  write(site, texture.path + '.gz', gzipSync(png));
  write(site, descriptor.path, 'bitmap');
  assert.equal(check(site).status, 0);
  initial.budgetBytes--;
  initial.textureBudgetBytes--;
  initial.textureBytes = 4;
  const result = check(site);
  assert.equal(result.status, 1, result.stderr);
  const violations = JSON.parse(result.stdout).results[0].violations;
  assert.ok(violations.some(({ reason }) => /包超出预算/.test(reason)));
  assert.ok(violations.some(({ reason }) => /纹理超出预算/.test(reason)));
  assert.ok(violations.some(({ reason }) => /内存估算与报告不符/.test(reason)));
});

/** 非法报告与参数必须失败，尤其不能按报告提供的路径读取公开目录外的文件。 */
test('拒绝无效报告、重复路径、越界路径和不存在的分包', (t) => {
  const { site, report, check } = fontFixture(t);
  assert.equal(runCli('--font-pack', 'chapter1', site).status, 1);
  assert.equal(check('--font-pack', 'constructor', site).status, 1);
  write(site, 'private.json', JSON.stringify(report));
  assert.match(runCli('--font-report', join(site, 'private.json'), site).stderr, /公开目录之外/);
  const initial = report.packs.initial;
  initial.files.push(initial.files[0]);
  assert.match(check(site).stderr, /重复登记路径/);
  initial.files[2] = { ...initial.files[0], path: 'fonts/other/font.ttf' };
  assert.match(check(site).stderr, /重复登记同一资产/);
  initial.files.pop();
  initial.bytes++;
  assert.match(check(site).stderr, /字节总数/);
  initial.bytes--;
  initial.files[0].type = 'license';
  assert.match(check(site).stderr, /文件记录无效/);
  initial.files[0].type = 'font';
  initial.files[0].path = 'fonts/../../secret.ttf';
  assert.match(check(site).stderr, /文件记录无效/);
  report.sources.sans.sha256 = 'unknown';
  assert.match(check(site).stderr, /原始字库摘要无效/);
  report.schemaVersion = 2;
  assert.match(check(site).stderr, /格式无效/);
});
