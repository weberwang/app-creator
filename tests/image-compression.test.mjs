/** 验证安装后的图片压缩工具使用实际输入生成可追溯的独立候选。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import sharp from 'sharp';
import YAML from 'yaml';
import { installSkills, STACKS } from '../packages/installer/install-project-skills.mjs';

/** 创建独立临时目录，并仅清理当前用例创建的目录。 */
function temporaryDirectory(t) {
  const temporaryRoot = realpathSync(tmpdir());
  const root = mkdtempSync(join(temporaryRoot, 'image-compression-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), temporaryRoot);
    assert.ok(basename(actual).startsWith('image-compression-'));
    rmSync(actual, { recursive: true, force: true });
  });
  return root;
}

/** 创建隔离项目，依赖复用本机已安装的 Sharp，压缩代码从安装副本执行。 */
function installedProject(t) {
  const root = temporaryDirectory(t);
  installSkills({ projectRoot: root, stacks: ['cocos'] });
  const skills = join(root, '.agents', 'skills');
  symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)),
    join(skills, 'app-skill-runtime', 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  return { root, cli: join(skills, 'app-image-optimization', 'scripts', 'compress.mjs') };
}

/** 生成固定渐变与透明度，确保测试结果不受随机数影响。 */
function pixels(width, height) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = Math.round(x * 255 / (width - 1));
      data[offset + 1] = Math.round(y * 255 / (height - 1));
      data[offset + 2] = (x * 3 + y * 5) % 256;
      // 留出整片全透明区域，避免量化时仅一列透明像素被并入相邻的半透明色。
      data[offset + 3] = x < width / 8 ? 0 : Math.round(x * 255 / (width - 1));
    }
  }
  return data;
}

/** 按 PNG 数据块边界读取实际调色板，避免把压缩数据中的同名字节误当作块头。 */
function paletteSize(png) {
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    assert.ok(offset + 12 + length <= png.length);
    if (png.toString('ascii', offset + 4, offset + 8) === 'PLTE') {
      assert.equal(length % 3, 0);
      return length / 3;
    }
    offset += 12 + length;
  }
  assert.fail('索引 PNG 缺少调色板');
}

/** JPEG 有损编码可能增加解码色数，用先量化再编码的基准验证实际输入路径。 */
async function quantizedJpeg(original, paletteColors) {
  const { data, info } = await sharp(original).autoOrient().toColourspace('srgb').ensureAlpha()
    .raw().toBuffer({ resolveWithObject: true });
  const palette = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .withIccProfile('srgb').png({
      palette: true, colours: 256, effort: 10, dither: 0, compressionLevel: 9, adaptiveFiltering: false,
    }).toBuffer();
  assert.equal(paletteSize(palette), paletteColors);
  return sharp(palette).withIccProfile('srgb').removeAlpha()
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
}

/** 以安装目录中的命令入口执行，不启用服务或外部依赖安装。 */
function run(cli, cwd, args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  return result;
}

test('普通目录通过通用命令入口压缩图片', async (t) => {
  const root = temporaryDirectory(t);
  const packageRoot = fileURLToPath(new URL('..', import.meta.url));
  const packageInfo = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(typeof packageInfo.bin['image-compress'], 'string');
  const cli = resolve(packageRoot, packageInfo.bin['image-compress']);
  const original = await sharp(pixels(128, 96), {
    raw: { width: 128, height: 96, channels: 4 },
  }).png({ compressionLevel: 0 }).toBuffer();
  const source = join(root, 'plain.png');
  const output = join(root, 'candidates');
  const reportPath = join(root, 'report.json');
  writeFileSync(source, original);

  const result = run(cli, root, ['plain.png', '--output', output, '--report', reportPath]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.files[0].status, 'compressed');
  assert.equal(report.files[0].inputPath, source);
  assert.deepEqual(readFileSync(source), original);
  const candidate = await sharp(readFileSync(join(output, 'plain.png'))).metadata();
  assert.equal(candidate.format, 'png');
  assert.equal(candidate.width, 128);
  assert.equal(candidate.height, 96);
  assert.equal(candidate.isPalette, true);
  assert.equal(report.files[0].attempts.length, 1);
  assert.match(report.files[0].attempts[0].strategy, /256 色感知量化/);
});

test('所有技术栈单独安装时都包含公共图片压缩能力', async (t) => {
  const root = temporaryDirectory(t);
  for (const stack of STACKS) {
    await t.test(stack, () => {
      const project = join(root, stack);
      mkdirSync(project);
      installSkills({ projectRoot: project, stacks: [stack] });
      const skill = join(project, '.agents', 'skills', 'app-image-optimization');
      assert.ok(existsSync(join(skill, 'SKILL.md')), `${stack} 缺少图片优化入口`);
      assert.ok(existsSync(join(skill, 'scripts', 'compress.mjs')), `${stack} 缺少图片压缩工具`);
      const metadata = YAML.parse(readFileSync(join(skill, 'agents', 'openai.yaml'), 'utf8'));
      assert.notEqual(metadata.policy?.allow_implicit_invocation, false, `${stack} 禁用了自然语言发现`);
      assert.ok(existsSync(join(project, '.agents', 'skills', 'app-domain-toolkit', 'references', 'image-optimization.md')),
        `${stack} 缺少图片优化公共说明`);
    });
  }
});

test('安装副本递归单次量化三种格式并保留原格式、源文件和单项失败记录', async (t) => {
  const { root, cli } = installedProject(t);
  const input = join(root, 'input');
  const nested = join(input, 'nested');
  const output = join(root, 'candidates');
  const reportPath = join(root, 'report.json');
  mkdirSync(nested, { recursive: true });

  const raw = pixels(128, 96);
  const options = { raw: { width: 128, height: 96, channels: 4 } };
  // 可移除的元数据让高压缩率的渐变源图也稳定产生更小候选，另用微型图覆盖无收益分支。
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/">${' '.repeat(32768)}</x:xmpmeta>`;
  const fixtures = new Map([
    ['gradient.png', await sharp(raw, options).png({ compressionLevel: 0 }).toBuffer()],
    ['photo.jpg', await sharp(raw, options).removeAlpha().withMetadata({ orientation: 6 })
      .withXmp(xmp).jpeg({ quality: 100 }).toBuffer()],
    ['nested/image.webp', await sharp(raw, options).withXmp(xmp).webp({ lossless: true }).toBuffer()],
    ['tiny.png', await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).png().toBuffer()],
    ['bad.png', Buffer.from('这不是图片')],
  ]);
  for (const [name, data] of fixtures) writeFileSync(join(input, name), data);

  const result = run(cli, root, [input, '--recursive', '--output', output, '--report', reportPath]);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.summary.failed, 1);
  assert.equal(report.files.length, fixtures.size);

  for (const [name, original] of fixtures) {
    const source = join(input, name);
    const item = report.files.find((entry) => entry.inputPath === source);
    assert.ok(item, `缺少 ${name} 的处理记录`);
    assert.deepEqual(readFileSync(source), original);
    if (name === 'bad.png') {
      assert.equal(item.status, 'failed');
      continue;
    }
    const candidate = readFileSync(join(output, name));
    const metadata = await sharp(candidate).metadata();
    const originalMetadata = await sharp(original).metadata();
    const displayedOriginal = await sharp(original).autoOrient().raw().toBuffer({ resolveWithObject: true });
    const displayedCandidate = await sharp(candidate).autoOrient().raw().toBuffer({ resolveWithObject: true });
    assert.equal(metadata.format, originalMetadata.format);
    assert.equal(displayedCandidate.info.width, displayedOriginal.info.width);
    assert.equal(displayedCandidate.info.height, displayedOriginal.info.height);
    assert.equal(item.inputBytes, original.length);
    assert.equal(item.outputBytes, candidate.length);
    assert.ok(item.outputBytes <= item.inputBytes);
    assert.equal(item.attempts.length, 1);
    const [attempt] = item.attempts;
    assert.match(attempt.strategy, /256 色感知量化/);
    assert.ok(Number.isInteger(attempt.paletteColors) && attempt.paletteColors >= 1 && attempt.paletteColors <= 256);
    assert.equal(typeof item.score.rmse, 'number');
    if (name === 'tiny.png') {
      assert.equal(item.status, 'kept');
      assert.equal(attempt.status, 'rejected-size');
      assert.ok(attempt.outputBytes >= item.inputBytes);
      assert.deepEqual(candidate, original);
      continue;
    }
    assert.equal(item.status, 'compressed', name);
    assert.equal(attempt.status, 'accepted');
    assert.equal(item.outputBytes, attempt.outputBytes);
    assert.ok(item.outputBytes < item.inputBytes);
    if (name === 'photo.jpg') {
      assert.deepEqual(candidate, await quantizedJpeg(original, attempt.paletteColors));
      continue;
    }
    if (name === 'gradient.png') {
      assert.equal(metadata.isPalette, true);
      assert.equal(paletteSize(candidate), attempt.paletteColors);
    }
    // PNG 与无损 WebP 均应保留透明及半透明像素，按 RGBA 计数以纳入透明度差异。
    assert.equal(metadata.hasAlpha, true);
    assert.equal(displayedCandidate.info.channels, 4);
    const colors = new Set();
    const alpha = new Set();
    for (let offset = 0; offset < displayedCandidate.data.length; offset += 4) {
      colors.add(displayedCandidate.data.readUInt32BE(offset));
      alpha.add(displayedCandidate.data[offset + 3]);
    }
    assert.ok(colors.size <= attempt.paletteColors);
    assert.ok(alpha.has(0));
    assert.ok([...alpha].some((value) => value > 0 && value < 255));
  }
});

test('拒绝将候选写入输入目录或覆盖已有候选', async (t) => {
  const { root, cli } = installedProject(t);
  const input = join(root, 'input');
  const output = join(root, 'candidates');
  mkdirSync(input);
  mkdirSync(output);
  const original = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
  const source = join(input, 'image.png');
  const existing = join(output, 'image.png');
  const protectedBytes = Buffer.from('已有候选');
  writeFileSync(source, original);
  writeFileSync(existing, protectedBytes);

  const successfulOutput = join(root, 'successful-candidates');
  const successfulReport = join(root, 'successful-report.json');
  const success = run(cli, root, [source, '--output', successfulOutput, '--report', successfulReport]);
  assert.equal(success.status, 0, success.stderr || success.stdout);
  const report = JSON.parse(readFileSync(successfulReport, 'utf8'));
  assert.equal(report.summary.failed, 0);
  assert.equal(report.files.length, 1);
  assert.ok(['compressed', 'kept'].includes(report.files[0].status));
  assert.equal((await sharp(readFileSync(join(successfulOutput, 'image.png'))).metadata()).format, 'png');
  assert.deepEqual(readFileSync(source), original);

  const inPlaceOption = run(cli, root, [source, '--in-place']);
  assert.equal(inPlaceOption.status, 2, inPlaceOption.stderr || inPlaceOption.stdout);
  assert.deepEqual(readFileSync(source), original);

  const inPlace = run(cli, root, [input, '--output', input]);
  assert.equal(inPlace.status, 1, inPlace.stderr || inPlace.stdout);
  assert.deepEqual(readFileSync(source), original);
  const conflict = run(cli, root, [source, '--output', output]);
  assert.equal(conflict.status, 1, conflict.stderr || conflict.stdout);
  assert.deepEqual(readFileSync(source), original);
  assert.deepEqual(readFileSync(existing), protectedBytes);
});
