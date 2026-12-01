import sharp from '../../app-skill-runtime/sharp.mjs';
import { measureQuality } from './quality.mjs';
import { DEFAULT_MAX_PIXELS, MAX_INPUT_BYTES } from './limits.mjs';

/** 读取 PNG 块而非搜索字符串，避免把图像数据中的 acTL 误判为动画。 */
function isAnimatedPng(input) {
  for (let offset = 8; offset + 12 <= input.length;) {
    const length = input.readUInt32BE(offset);
    if (length > input.length - offset - 12) {
      throw new Error('PNG 数据块不完整');
    }
    const kind = input.toString('ascii', offset + 4, offset + 8);
    if (kind === 'acTL')
      return true;
    if (kind === 'IEND')
      return false;
    offset += length + 12;
  }
  return false;
}

/** PNG 使用唯一的 256 色量化方案；JPEG 和 WebP 按各自格式生成候选。 */
function candidatesFor(format, context) {
  const { reference, width, height } = context;
  /** 重建编码管线，避免某个候选的变更影响其他候选。 */
  const image = () => sharp(reference, { raw: { width, height, channels: 4 } }).withIccProfile('srgb');
  if (format === 'png') {
    return [
      {
        // 固定使用同图实测接近 TinyPNG 的调色板参数，不再尝试其他 PNG 路径。
        name: 'PNG 256 色感知量化',
        encode: () => image().png({
          palette: true, colours: 256, effort: 10, dither: 0,
          compressionLevel: 9, adaptiveFiltering: false,
        }).toBuffer(),
      },
    ];
  }
  if (format === 'jpeg') {
    return [95, 90, 85, 80, 70, 60, 50].flatMap((quality) => ['4:4:4', '4:2:0'].map((chromaSubsampling) => ({
      name: `JPEG Q${quality} ${chromaSubsampling}`,
      encode: () => image().removeAlpha().jpeg({
        quality, chromaSubsampling, mozjpeg: true,
      }).toBuffer(),
    })));
  }
  return [
    {
      name: 'WebP 无损重新编码',
      encode: () => image().webp({ lossless: true, effort: 5 }).toBuffer(),
    },
    ...[95, 90, 85, 80, 70, 60, 50].map((quality) => ({
      name: `WebP Q${quality}`,
      encode: () => image().webp({ quality, alphaQuality: 100, effort: 5 }).toBuffer(),
    })),
  ];
}

/** 同格式压缩静态图片，返回严格更小的候选中体积最小的结果。 */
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
  if ((metadata.pages ?? 1) > 1 || (format === 'png' && isAnimatedPng(input))) {
    throw new Error('暂不处理动画或多页图片，避免丢失帧');
  }
  if (metadata.depth !== 'uchar'
    || (format === 'png' && input[24] > 8)) {
    throw new Error('暂不处理高于 8 位的图片，避免降低位深');
  }
  // 先完成 EXIF 方向校正和色彩转换，再从同一份像素编码所有候选，避免重复有损压缩。
  const { data: reference, info } = await sharp(input, settings)
    .autoOrient().toColourspace('srgb').ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  let best = input;
  let strategy = '';
  let bestScore = { rmse: 0, worstBlockRmse: 0, maxAlphaError: 0 };
  const attempts = [];
  for (const candidate of candidatesFor(format, { reference,
    width: info.width, height: info.height })) {
    const data = await candidate.encode();
    // 严格小于原文件的候选才需要解码和记录误差，体积无收益时保留原图。
    if (data.length >= input.length) {
      attempts.push({ strategy: candidate.name, outputBytes: data.length, status: 'rejected-size',
        rejectionReason: '候选没有比原文件更小，未继续误差诊断' });
      continue;
    }
    const decoded = await sharp(data, settings)
      .autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (decoded.info.width !== info.width || decoded.info.height !== info.height) {
      throw new Error('编码后的图片尺寸发生意外变化');
    }
    const score = measureQuality(reference, decoded.data, info.width, info.height);
    // 误差仅供诊断；候选选择只考虑体积，不因图像误差拒绝更小的结果。
    attempts.push({ strategy: candidate.name, outputBytes: data.length, score, status: 'accepted' });
    if (data.length < best.length) {
      best = data;
      bestScore = score;
      strategy = candidate.name;
    }
  }
  if (best === input) {
    strategy = '保留原文件：所有候选均未缩小文件，详见 attempts';
  }
  return {
    data: best, format, strategy,
    status: best === input ? 'kept' : 'compressed',
    inputBytes: input.length, outputBytes: best.length, score: bestScore, attempts,
  };
}
