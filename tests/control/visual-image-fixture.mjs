import { encodePngRgba } from '../../skills/app-asset-workflow/scripts/png-raster.mjs';

/** 同一进程内按标签分配不同颜色，避免同后缀的测试图片被误认为相同内容。 */
const fixtureColors = new Map();

/** 生成可实际解码的合成图；仅测试文件身份与尺寸，不代表生图或视觉验收。 */
export function syntheticDesignPng(label = 'fixture', width = 390, height = 844) {
  if (!fixtureColors.has(label)) fixtureColors.set(label, fixtureColors.size + 1);
  const color = Buffer.alloc(3);
  color.writeUIntBE(fixtureColors.get(label), 0, 3);
  const pixels = Buffer.alloc(width * height * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = color[0]; pixels[index + 1] = color[1]; pixels[index + 2] = color[2]; pixels[index + 3] = 255;
  }
  return encodePngRgba(width, height, pixels);
}

/** 构造透明通道边界测试数据。前景单独控制，便于区分空稿、遮罩和内部镂空。 */
export function loadingAlphaFixture(edge = 0, center = 255) {
  const pixels = Buffer.alloc(6 * 6 * 4);
  for (let i = 0; i < 36; i++) pixels[i * 4 + 3] = i === 14 ? center : edge;
  return encodePngRgba(6, 6, pixels);
}
