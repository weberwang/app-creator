import { WorkflowError } from './io.mjs';
import { validateAppNineSlicePlan } from './app-nine-slice.mjs';
import { imageType } from './stage5-review-records.mjs';

/** 为单张位图的解码、画布与标注限制资源，防止畸形源文件或重复参数放大内存用量。 */
export const PIXEL_LIMIT = 40_000_000;
/** 重复只复用单元图片，不允许海量格子占用合成队列。 */
const CELL_LIMIT = 4096;

/** 所有像素框都沿用设计坐标左上原点，禁止库自动取整或默认裁掉超界部分。 */
export function checkBox(box, outer, label) {
  if (![box?.x, box?.y, box?.width, box?.height].every(Number.isSafeInteger)
    || box.width < 1 || box.height < 1 || box.x < outer.x || box.y < outer.y
    || box.x + box.width > outer.x + outer.width || box.y + box.height > outer.y + outer.height) {
    throw new WorkflowError(label + ' 需使用整数像素、正宽高且不能越界');
  }
}

/** 创建透明底板，只用于按素材原有透明通道叠加，不能在这里生成美术。 */
export function canvas(sharp, { width, height }) {
  return sharp({ create: { width, height, channels: 4, background: '#00000000' } });
}

/** 按真实网格分配不能整除的余数像素，不允许重复位置、越界索引或零像素格子。 */
function targetCells(grid, { width, height }, label) {
  if (grid === undefined) return [{ width, height, top: 0, left: 0 }];
  const { rows, columns, gapX = 0, gapY = 0, cells } = grid ?? {};
  const count = rows * columns;
  const w = width - (columns - 1) * gapX;
  const h = height - (rows - 1) * gapY;
  if (![rows, columns, gapX, gapY].every(Number.isSafeInteger) || rows < 1 || columns < 1
    || count > CELL_LIMIT || gapX < 0 || gapY < 0 || w < columns || h < rows) {
    throw new WorkflowError(label + ' 网格行列、间距或单元尺寸无效，最多 4096 格');
  }
  if (cells !== undefined && (!Array.isArray(cells) || !cells.length || cells.length > count
    || cells.some(i => !Number.isSafeInteger(i) || i < 0 || i >= count) || new Set(cells).size !== cells.length)) {
    throw new WorkflowError(label + ' 网格 cells 索引为空、重复或越界');
  }
  return (cells ?? Array.from({ length: count }, (_, i) => i)).map(i => {
    const col = i % columns, row = Math.floor(i / columns);
    const x = Math.floor(w * col / columns), y = Math.floor(h * row / rows);
    return {
      width: Math.floor(w * (col + 1) / columns) - x, height: Math.floor(h * (row + 1) / rows) - y,
      left: x + col * gapX, top: y + row * gapY,
    };
  });
}

/** 使用与正式 UI 相同的九宫格规则，只伸展边和中心；边宽为零时跳过对应切片。 */
async function stretchSlices(sharp, input, sourceSize, minimumSize, border, sourcePath, label) {
  validateAppNineSlicePlan({ sourceSize, minimumSize, border, sourcePath }, sourcePath, label);
  const { left, right, top, bottom } = border;
  const sx = [0, left, sourceSize.width - right, sourceSize.width];
  const sy = [0, top, sourceSize.height - bottom, sourceSize.height];
  const dx = [0, left, minimumSize.width - right, minimumSize.width];
  const dy = [0, top, minimumSize.height - bottom, minimumSize.height];
  const overlays = [];
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      const width = sx[x + 1] - sx[x], height = sy[y + 1] - sy[y];
      if (!width || !height) continue;
      const tile = await sharp(input).extract({ left: sx[x], top: sy[y], width, height })
        .resize(dx[x + 1] - dx[x], dy[y + 1] - dy[y], { fit: 'fill' }).png().toBuffer();
      overlays.push({ input: tile, left: dx[x], top: dy[y] });
    }
  }
  return canvas(sharp, minimumSize).composite(overlays).png().toBuffer();
}

/** 检查像素的透明通道，不做图像相似度判断。全透明帧或被 cover 完全裁掉的内容不能用于组合。 */
async function checkAlpha(sharp, input, transparent, label) {
  const { data: alpha, info: { width } } = await sharp(input).ensureAlpha().extractChannel('alpha')
    .raw().toBuffer({ resolveWithObject: true });
  if (!alpha.some(value => value > 0)) throw new WorkflowError(label + ' 为空白全透明图');
  // 仅检查边缘通道的硬条件。中央镂空的实底图不能作为透明背景，毛边等观感仍由 V4 确认。
  if (transparent && !alpha.some((value, i) => value < 255
    && (i < width || i >= alpha.length - width || i % width === 0 || i % width === width - 1))) {
    throw new WorkflowError(label + ' 要求透明背景，源帧边缘却完全不透明');
  }
}

/** 只接受已验摘要的位图字节，不接受 SVG 代码、远程 URL 或命令。选帧和透明校验先于缩放补边。 */
async function readFrame(sharp, bytes, { frame, transparent }, label) {
  imageType(bytes);
  const image = sharp(bytes, { limitInputPixels: PIXEL_LIMIT, failOn: 'error' });
  const { width, height } = await image.metadata();
  const source = { x: 0, y: 0, width, height };
  if (frame !== undefined) {
    checkBox(frame, source, label + ' 原图帧框');
    image.extract({ left: frame.x, top: frame.y, width: frame.width, height: frame.height });
  }
  const input = await image.ensureAlpha().png().toBuffer();
  await checkAlpha(sharp, input, transparent, label);
  return { input, source: frame ?? source };
}

/** 重复网格按实际单元尺寸缓存，一份素材最多产生四种余数分配尺寸。 */
export async function assetLayer(sharp, read, repo, row, box, label) {
  const { assetRef, fit = 'contain', grid, nineSlice, transparent } = row;
  if (!['contain', 'cover', 'stretch'].includes(fit) || (nineSlice !== undefined && row.fit !== undefined)
    || (transparent !== undefined && typeof transparent !== 'boolean')) {
    throw new WorkflowError(label + ' fit 或 transparent 无效，九宫格不能同时指定 fit');
  }
  const cells = targetCells(grid, box, label);
  const { bytes } = read(repo, assetRef, label, 64 * 1024 * 1024);
  const { input, source } = await readFrame(sharp, bytes, row, label);
  const cache = new Map(), overlays = [];
  for (const { left, top, width, height } of cells) {
    const key = width + 'x' + height;
    if (!cache.has(key)) {
      const scaled = nineSlice !== undefined
        ? await stretchSlices(sharp, input, source, { width, height }, nineSlice, assetRef.path, label)
        : await sharp(input).resize(width, height, { fit: fit === 'stretch' ? 'fill' : fit, background: '#00000000' }).png().toBuffer();
      await checkAlpha(sharp, scaled, false, label + ' 缩放结果');
      cache.set(key, scaled);
    }
    overlays.push({ input: cache.get(key), left, top });
  }
  if (grid === undefined) return overlays[0].input;
  return canvas(sharp, box).composite(overlays).png().toBuffer();
}
