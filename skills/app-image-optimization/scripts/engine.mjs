import sharp from '../../app-skill-runtime/sharp.mjs';
import { measureQuality } from './quality.mjs';
import { DEFAULT_MAX_PIXELS, MAX_INPUT_BYTES } from './limits.mjs';

/** 按 PNG 块边界读取长度，避免把压缩像素或元数据中的同名字符串认作控制块。 */
function pngChunkLength(input, name) {
  for (let offset = 8; offset + 12 <= input.length;) {
    const length = input.readUInt32BE(offset);
    if (length > input.length - offset - 12) throw new Error('PNG 数据块不完整');
    const kind = input.toString('ascii', offset + 4, offset + 8);
    if (kind === name) return length;
    if (kind === 'IEND') break;
    offset += length + 12;
  }
}

/** 所有格式共享一次量化。索引 PNG 同时作为非 PNG 格式的内存中间结果，不改变输出路径。 */
async function quantize(reference, width, height, format, settings) {
  const indexed = await sharp(reference, { raw: { width, height, channels: 4 } })
    .withIccProfile('srgb').png({
      palette: true, colours: 256, effort: 10, dither: 0,
      compressionLevel: 9, adaptiveFiltering: false,
    }).toBuffer();
  // PLTE 每三字节为一项，透明度由 tRNS 单独存储。核对真实索引色数，禁止编码器静默回退到真彩。
  const paletteColors = pngChunkLength(indexed, 'PLTE') / 3;
  if (indexed[25] !== 3 || !Number.isInteger(paletteColors) || paletteColors < 1 || paletteColors > 256) {
    throw new Error('256 色量化未生成有效索引调色板');
  }
  let data = indexed;
  if (format === 'jpeg') {
    // JPEG 只能重编码量化后的颜色，解码时可能产生额外颜色，不承诺最终像素仍在调色板内。
    data = await sharp(indexed, settings).withIccProfile('srgb').removeAlpha()
      .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
  } else if (format === 'webp') {
    // 无损写入已经量化过的像素，避免第二次有损处理。
    data = await sharp(indexed, settings).withIccProfile('srgb').webp({ lossless: true, effort: 5 }).toBuffer();
  }
  return { data, paletteColors };
}

/** 每张静态图片只生成一个同格式候选，体积未缩小时保留原始字节。 */
export async function compressImage(input, options = {}) {
  const maxPixels = options.maxPixels ?? DEFAULT_MAX_PIXELS;
  if (!Number.isSafeInteger(maxPixels) || maxPixels <= 0) {
    throw new Error('像素上限必须是正整数');
  }
  if (input.length > MAX_INPUT_BYTES)
    throw new Error('图片超过 128 MiB 文件上限');
  if (input.length === 0)
    throw new Error('图片文件为空');
  const settings = { limitInputPixels: maxPixels, failOn: 'warning' };
  const metadata = await sharp(input, settings).metadata();
  if (!['png', 'jpeg', 'webp'].includes(metadata.format)) {
    throw new Error(`暂不支持 ${metadata.format} 格式，仅支持 PNG、JPEG、WebP`);
  }
  const format = metadata.format;
  if ((metadata.pages ?? 1) > 1 || (format === 'png' && pngChunkLength(input, 'acTL') !== undefined)) {
    throw new Error('暂不处理动画或多页图片，避免丢失帧');
  }
  if (metadata.depth !== 'uchar'
    || (format === 'png' && input[24] > 8)) {
    throw new Error('暂不处理高于 8 位的图片，避免降低位深');
  }
  // 比较基准和量化输入使用同一份经过方向校正和色彩转换的像素。
  const { data: reference, info } = await sharp(input, settings)
    .autoOrient().toColourspace('srgb').ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const { data, paletteColors } = await quantize(reference, info.width, info.height, format, settings);
  const label = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' }[format];
  const strategy = label + ' 256 色感知量化';
  const attempt = { strategy, paletteColors, outputBytes: data.length };
  if (data.length >= input.length) {
    return {
      data: input, format, status: 'kept', strategy: '保留原文件：256 色量化后体积未减小',
      inputBytes: input.length, outputBytes: input.length,
      score: { rmse: 0, worstBlockRmse: 0, maxAlphaError: 0 },
      attempts: [{ ...attempt, status: 'rejected-size', rejectionReason: '候选没有比原文件更小，未继续误差诊断' }],
    };
  }
  const decoded = await sharp(data, settings)
    .autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (decoded.info.width !== info.width || decoded.info.height !== info.height) {
    throw new Error('编码后的图片尺寸发生意外变化');
  }
  // 误差按最终交付格式统计，仅供诊断，不作为替换原件的授权。
  const score = measureQuality(reference, decoded.data, info.width, info.height);
  return {
    data, format, strategy, status: 'compressed', inputBytes: input.length, outputBytes: data.length,
    score, attempts: [{ ...attempt, score, status: 'accepted' }],
  };
}
