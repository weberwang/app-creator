import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { decodePngRgba } from '../../../app-asset-workflow/scripts/png-raster.mjs';
import { checkedPath, parseFlags } from '../verification/file-identities.mjs';
import { inspectTransparencyPixels } from './transparent-raster.mjs';

/** 读取严格的逗号分隔像素值，避免小数、负数和溢出坐标。 */
function readPixelTuple(value, label) {
  const parts = value.split(',');
  const pixels = parts.map(Number);
  if (parts.length !== 4 || parts.some((part, index) => !/^\d+$/.test(part) || !Number.isSafeInteger(pixels[index]))) {
    throw new Error(`${label}必须为四个逗号分隔的非负整数像素`);
  }
  return pixels;
}

/** 读取当前资源用于定位主体的 8 位 Alpha 阈值。 */
function readAlphaThreshold(value = '4') {
  const threshold = Number(value);
  if (!/^\d+$/.test(value) || threshold < 1 || threshold > 255) throw new Error('--alpha-threshold 必须为 1～255 的整数');
  return threshold;
}

/** 将已标定的切片解析为原图坐标，整图与切片共用裁切逻辑。 */
function readRegion(value, image) {
  if (value === undefined) return { left: 0, top: 0, width: image.width, height: image.height };
  const [left, top, width, height] = readPixelTuple(value, '--slice 左,上,宽,高');
  if (!width || !height || left + width > image.width || top + height > image.height) {
    throw new Error(`切片 ${value} 必须是原图范围内的正尺寸矩形`);
  }
  return { left, top, width, height };
}

/** 读取原图 Alpha，越过画布的邻域视为空。 */
function alphaAt(image, x, y) {
  if (x < 0 || x >= image.width || y < 0 || y >= image.height) return 0;
  return image.pixels[(y * image.width + x) * 4 + 3];
}

/** 判断边缘像素是否与边界外的正交或斜对角像素相连。 */
function touchesOutside(image, x, y, dx, dy) {
  if (!alphaAt(image, x, y)) return false;
  for (let shift = -1; shift <= 1; shift += 1) {
    if (alphaAt(image, x + dx + shift * dy, y + dy + shift * dx)) return true;
  }
  return false;
}

/** 扫描切片周长，找出与切片外侧邻点相连的内部像素索引。 */
function findSliceCrossings(image, { left, top, width, height }) {
  const right = left + width - 1;
  const bottom = top + height - 1;
  const crossings = [];
  for (let y = top; y <= bottom; y += 1) {
    const row = (y - top) * width;
    if (touchesOutside(image, left, y, -1, 0)) crossings.push(row);
    if (touchesOutside(image, right, y, 1, 0)) crossings.push(row + width - 1);
  }
  for (let x = left; x <= right; x += 1) {
    if (touchesOutside(image, x, top, 0, -1)) crossings.push(x - left);
    if (touchesOutside(image, x, bottom, 0, 1)) crossings.push((height - 1) * width + x - left);
  }
  return crossings;
}

/** 从跨界点沿非零 Alpha 回溯，忽略完全游离在裁切框外的残点。 */
function cropConnectsAcrossSlice(image, region, crop) {
  const pending = findSliceCrossings(image, region);
  if (!pending.length) return false;
  const { left, top, width, height } = region;
  const visited = new Uint8Array(width * height);
  for (const index of pending) visited[index] = 1;
  while (pending.length) {
    const index = pending.pop();
    const x = index % width;
    const y = Math.floor(index / width);
    if (x + left >= crop.left && x + left < crop.left + crop.width
      && y + top >= crop.top && y + top < crop.top + crop.height) return true;

    // 柔边也可能跨界，连通性使用非零 Alpha，并允许斜对角邻接。
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
        const neighbor = ny * width + nx;
        if (visited[neighbor] || !alphaAt(image, nx + left, ny + top)) continue;
        visited[neighbor] = 1;
        pending.push(neighbor);
      }
    }
  }
  return false;
}

/** 计算矩形的四边到主体边界的实际距离，顺序为左、上、右、下。 */
function measurePadding(bounds, { left, top, width, height }) {
  return [bounds.x - left, bounds.y - top, left + width - bounds.x - bounds.width, top + height - bounds.y - bounds.height];
}

/** 仅在原图或切片的现有空间内加留边，不合成补边像素。 */
function createCrop(bounds, available, padding) {
  const [left, top, right, bottom] = available.map((pixels, index) => Math.min(pixels, padding[index]));
  return { left: bounds.x - left, top: bounds.y - top, width: bounds.width + left + right, height: bounds.height + top + bottom };
}

/** 检查正式 PNG 留边，或将整图及指定切片按实际像素裁出为单独文件。 */
function main(tokens) {
  const flags = parseFlags(tokens, { single: ['source', 'output', 'padding', 'alpha-threshold', 'slice'] });
  if (flags.slice && !flags.output) throw new Error('--slice 需要指定单独的 --output PNG');
  const root = process.cwd();
  const source = checkedPath(root, flags.source, 'PNG 源图');
  if (!/\.png$/i.test(source.relative) || !lstatSync(source.absolute).isFile()) throw new Error('源图必须是普通 PNG 文件');
  const bytes = readFileSync(source.absolute);
  const image = decodePngRgba(bytes, { includeCrop: Boolean(flags.output) });
  const alphaThreshold = readAlphaThreshold(flags['alpha-threshold']);
  const padding = readPixelTuple(flags.padding ?? '1,1,1,1', '--padding 左,上,右,下');
  const region = readRegion(flags.slice, image);
  const { width, height } = image;
  const label = flags.slice ? `切片 [${flags.slice}] ` : '源图';
  const { visible_pixels, bounds } = inspectTransparencyPixels(image, { alphaThreshold, region });
  if (!visible_pixels) throw new Error(`${label}完全透明，没有有效主体`);
  if (!bounds.width) throw new Error(`${label}没有达到 Alpha ≥ ${alphaThreshold} 的像素`);

  const available = measurePadding(bounds, region);
  const report = { source: source.relative, sourceSize: { width, height }, alphaThreshold };
  if (!flags.output) {
    // 默认留边可能在源图边缘被夹紧。显式传入成品规格时，按实测四边距离逐边核对。
    if (available.some((pixels, side) => pixels > padding[side])) {
      throw new Error(`存在多余的透明留边或低 Alpha 残点，实测 ${available.join(',')}，要求 ${padding.join(',')}`);
    }
    if (flags.padding && available.some((pixels, side) => pixels < padding[side])) {
      throw new Error(`透明边距小于规格，实测 ${available.join(',')}，要求 ${padding.join(',')}`);
    }
    return { ...report, width, height, bounds, padding: available };
  }

  const crop = createCrop(bounds, available, padding);
  if (flags.slice && cropConnectsAcrossSlice(image, region, crop)) {
    throw new Error(`${label}无法完整隔离，图案在切片边界相连，请改用独立素材`);
  }
  const output = checkedPath(root, flags.output, 'PNG 输出');
  if (!/\.png$/i.test(output.relative)) throw new Error('输出必须使用 PNG 扩展名');
  const outputBytes = crop.width === width && crop.height === height ? bytes : image.encodeCrop(crop);
  checkedPath(root, output.relative, 'PNG 输出');
  writeFileSync(output.absolute, outputBytes, { flag: 'wx' });
  return {
    ...report,
    output: output.relative,
    ...(flags.slice ? { slice: region } : {}),
    crop,
    width: crop.width,
    height: crop.height,
    bounds: { ...bounds, x: bounds.x - crop.left, y: bounds.y - crop.top },
    padding: measurePadding(bounds, crop),
  };
}

if (isDirectEntry(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
