import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { createReviewReader } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { readAssetImage, setFormalImageDimensions, verifyAssetImage } from '../../skills/app-workflow-control/scripts/runtime/v4-image-preview.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

const limit = 15 * 1024 * 1024;

/** 所有换稿与异常文件只写入本用例独占的临时项目。 */
function setup(t) {
  const repo = mkdtempSync(join(tmpdir(), 'v4-image-preview-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 用实际写入的字节生成正式引用，便于区分同名文件的不同版本。 */
  function put(path, bytes) {
    writeFileSync(join(repo, path), bytes);
    return { path };
  }
  return { repo, put };
}

/** 合成两个不同颜色的连续帧，确保 GIF 编码器不会合并重复帧。 */
async function animatedGif() {
  return sharp(Buffer.from([255, 0, 0, 0, 0, 255]), { raw: { width: 1, height: 2, channels: 3, pageHeight: 1 } })
    .gif({ delay: [50, 100] }).toBuffer();
}

/** 使用未压缩的合成像素稳定跨过传输限额，同时验证透明度和 EXIF 方向。 */
async function largePng() {
  const bytes = await sharp({ create: { width: 3072, height: 1536, channels: 4, background: '#88553380' } })
    .withMetadata({ orientation: 6 }).png({ compressionLevel: 0 }).toBuffer();
  assert.ok(bytes.length > limit);
  return bytes;
}

test('普通正式图与多帧 GIF 同步原样返回，每次读取都验证当前引用', async (t) => {
  const { repo, put } = setup(t);
  const gif = await animatedGif();
  assert.equal((await sharp(gif).metadata()).pages, 2);
  const read = createReviewReader();
  for (const [type, bytes] of [['png', syntheticDesignPng('原稿', 7, 9)], ['gif', gif]]) {
    const image = put('source.' + type, bytes);
    verifyAssetImage(repo, image, '正式图', read);
    assert.deepEqual(readAssetImage(repo, image), { mimeType: 'image/' + type, data: bytes.toString('base64') });
    put(image.path, Buffer.alloc(bytes.length));
    assert.throws(() => readAssetImage(repo, image), /格式|图片|图像/);
    assert.throws(() => verifyAssetImage(repo, image, '正式图', read), /格式|图片|图像/);
  }
});

test('大图总览流式核验，送审和读取使用同一正式版本的实际尺寸及透明缩图', async (t) => {
  const { repo, put } = setup(t);
  const bytes = await largePng();
  const image = put('formal.png', bytes);
  const read = createReviewReader();
  verifyAssetImage(repo, image, '正式图', (...args) => {
    assert.equal(args[3], undefined);
    return read(...args);
  });
  const content = { manifest: { items: [{ image }, { model: {} }, { image }] }, items: [{}, {}, {}] };
  await setFormalImageDimensions(repo, content);
  const dimensions = { width: 1536, height: 3072 };
  assert.deepEqual(content.items, [{ imageDimensions: dimensions }, {}, { imageDimensions: dimensions }]);
  const result = await readAssetImage(repo, image);
  const preview = Buffer.from(result.data, 'base64');
  assert.ok(preview.length <= limit);
  assert.equal(result.mimeType, 'image/webp');
  const metadata = await sharp(preview).metadata();
  assert.equal(metadata.hasAlpha, true);
  assert.deepEqual([metadata.width, metadata.height], [1024, 2048]);
  assert.deepEqual(readdirSync(repo), [image.path]);
  // 返修仍使用原路径，下一次读图和尺寸检查均须读取最新内容。
  const revised = syntheticDesignPng('返修', 8, 12);
  const next = put(image.path, revised);
  assert.equal(readAssetImage(repo, image).data, revised.toString('base64'));
  await setFormalImageDimensions(repo, content);
  assert.deepEqual(content.items[0].imageDimensions, { width: 8, height: 12 });
  assert.equal(readAssetImage(repo, next).data, revised.toString('base64'));
});

test('超限动图不能退化为静态首帧，解码失败的大图也不能送审', async (t) => {
  const { repo, put } = setup(t);
  // 拼接填充字节只为触发大小边界，帧数仍由实际 GIF 解码器判定。
  const gif = Buffer.concat([await animatedGif(), Buffer.alloc(limit)]);
  const incomplete = (await largePng()).subarray(0, limit + 1);
  for (const [bytes, error] of [[gif, /动图超过/], [incomplete, /无法读取正式图片/]]) {
    const image = put('input', bytes);
    const content = { manifest: { items: [{ image }] }, items: [{}] };
    await assert.rejects(setFormalImageDimensions(repo, content), error);
    await assert.rejects(readAssetImage(repo, image), error);
    assert.deepEqual(content.items[0], {});
  }
});

test('外部路径、路径缺失、非位图或伪造扩展名均不能作为正式图片展示', async (t) => {
  const { repo, put } = setup(t);
  const valid = put('valid.png', syntheticDesignPng('正式图', 4, 3));
  const invalid = put('invalid.png', Buffer.from('<svg></svg>'));
  for (const image of [invalid, { ...valid, path: '../escape.png' }, {}, { ...valid, path: 'missing' }]) {
    assert.throws(() => verifyAssetImage(repo, image, '正式图'), { name: 'WorkflowError' });
    assert.throws(() => readAssetImage(repo, image), { name: 'WorkflowError' });
    await assert.rejects(setFormalImageDimensions(repo, { manifest: { items: [{ image }] }, items: [{}] }),
      { name: 'WorkflowError' });
  }
});
