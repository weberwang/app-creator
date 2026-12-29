/** 限制单张图像的像素数，避免解码时意外耗尽内存。 */
export const DEFAULT_MAX_PIXELS = 16_000_000;

/** 限制单个输入文件大小，避免读取文件时占用过多内存。 */
export const MAX_INPUT_BYTES = 128 * 1024 * 1024;

/** WebP 有损模式只尝试一个质量档，保证同一组参数可复现。 */
export const DEFAULT_WEBP_QUALITY = 82;

/** 命令行、批处理和单图入口共用编码约束，避免把质量参数静默用于其他方案。 */
export function encodingOptions({ format = 'original', quality, lossless = false }) {
  if (format !== 'original' && format !== 'webp')
    throw new Error('--format 仅支持 original 或 webp');
  if (typeof lossless !== 'boolean')
    throw new Error('--lossless 必须是布尔值');
  if (format === 'original') {
    if (quality !== undefined || lossless)
      throw new Error('--quality 和 --lossless 仅适用于 --format webp');
    return { format };
  }
  if (lossless) {
    if (quality !== undefined)
      throw new Error('--lossless 与 --quality 不能同时使用');
    return { format, lossless };
  }
  if (quality !== undefined && (!Number.isInteger(quality) || quality < 1 || quality > 100))
    throw new Error('--quality 必须是 1 到 100 的整数');
  return { format, lossless, quality: quality ?? DEFAULT_WEBP_QUALITY };
}
