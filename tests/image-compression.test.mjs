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
      data[offset + 3] = Math.round(x * 255 / (width - 1));
    }
  }
  return data;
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

test('安装副本递归压缩三种格式并记录单项失败，源文件保持原样', async (t) => {
  const { root, cli } = installedProject(t);
  const input = join(root, 'input');
  const nested = join(input, 'nested');
  const output = join(root, 'candidates');
  const reportPath = join(root, 'report.json');
  mkdirSync(nested, { recursive: true });

  const raw = pixels(128, 96);
  const options = { raw: { width: 128, height: 96, channels: 4 } };
  const fixtures = new Map([
    ['gradient.png', await sharp(raw, options).png({ compressionLevel: 0 }).toBuffer()],
    ['photo.jpg', await sharp(raw, options).removeAlpha().withMetadata({ orientation: 6 })
      .jpeg({ quality: 100 }).toBuffer()],
    ['nested/image.webp', await sharp(raw, options).webp({ lossless: true }).toBuffer()],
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
    assert.ok(item.attempts.length > 0);
    assert.equal(typeof item.score.rmse, 'number');
    if (item.status === 'compressed') {
      const accepted = item.attempts.filter((attempt) => attempt.status === 'accepted');
      assert.ok(accepted.length > 0);
      assert.equal(item.outputBytes, Math.min(...accepted.map((attempt) => attempt.outputBytes)));
    }
    if (name === 'gradient.png') {
      assert.equal(item.status, 'compressed');
      assert.equal(item.attempts.length, 1);
      assert.equal(metadata.isPalette, true);
      assert.equal(metadata.hasAlpha, true);
    }
    if (name === 'tiny.png') {
      assert.equal(item.status, 'kept');
      assert.deepEqual(candidate, original);
    }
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
