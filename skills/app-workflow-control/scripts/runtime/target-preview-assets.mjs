import { WorkflowError } from './io.mjs';
import { validateNineSliceRuntime } from './app-nine-slice.mjs';
import { imageType } from './stage5-review-records.mjs';
import { backgroundTransform } from './target-background.mjs';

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
export function targetCells(grid, { width, height }, label) {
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
      left: x + col * gapX, top: y + row * gapY, cell: i,
    };
  });
}

/** 使用与正式 UI 相同的九宫格规则，只伸展边和中心；边宽为零时跳过对应切片。 */
async function stretchSlices(sharp, input, sourceSize, minimumSize, border, slicePolicy, label) {
  const issues = validateNineSliceRuntime({ sourceSize, border, displaySize: minimumSize, slicePolicy }, label);
  if (issues.length) throw new WorkflowError(issues.join('；'));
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
async function readFrame(sharp, bytes, { frame }, label) {
  imageType(bytes);
  const image = sharp(bytes, { limitInputPixels: PIXEL_LIMIT, failOn: 'error' });
  const metadata = await image.metadata();
  const { width, height } = metadata;
  const source = { x: 0, y: 0, width, height };
  if (frame !== undefined) {
    checkBox(frame, source, label + ' 原图帧框');
    image.extract({ left: frame.x, top: frame.y, width: frame.width, height: frame.height });
  }
  return { image, source: frame ?? source, metadata };
}

/** 在登记、回读与预览时使用同一个约束，禁止素材清单改写拆解时冻结的背景策略。 */
export function checkBackgroundOptions(row, production, label) {
  if (production?.backgroundLayer !== undefined && (production.transparent !== true || row.transparent !== true
      || row.grid !== undefined || row.nineSlice !== undefined || (row.fit !== undefined && row.fit !== 'contain'))) {
    throw new WorkflowError(label + ' 独立背景层只允许透明原尺寸单帧，禁止裁切、拉伸、网格和九宫格');
  }
  if (production?.background === undefined) return;
  if (production.transparent !== false || row.transparent !== false || (row.fit !== undefined && row.fit !== 'cover')
      || row.grid !== undefined || row.nineSlice !== undefined) {
    throw new WorkflowError(label + ' 满幅背景须为不透明单图，仅允许 cover，禁止网格和九宫格');
  }
}

/** 源帧边缘的半个像素仍属于该帧，按像素中心反算并钳制，避免混入相邻图集或透明边。 */
function sampleAxis(length, extent, offset, scale, stride) {
  return Array.from({ length }, (_, i) => {
    const at = Math.min(extent - 1, Math.max(0, (i + 0.5 - offset) / scale - 0.5));
    const start = Math.floor(at);
    return { a: start * stride, b: Math.min(start + 1, extent - 1) * stride, weight: at - start };
  });
}

/** 灰度等源帧统一转成 sRGB，直接复用解码后的通道检查整帧，不能只检查可见窗口。 */
async function backgroundPixels({ image, source, metadata }, production, label) {
  if (source.width !== production.width || source.height !== production.height || metadata.pages > 1) {
    throw new WorkflowError(label + ' 满幅背景须为与制作尺寸一致的单张静态源帧');
  }
  const error = label + ' 满幅背景源帧须完全不透明';
  if (metadata.hasAlpha && metadata.depth === 'ushort') {
    // 仅 16 位透明图额外读取原始精度的通道，防止近乎不透明的像素在降位时被放行。
    const alpha = await image.clone().toColourspace('rgb16').extractChannel('alpha').raw({ depth: 'ushort' }).toBuffer();
    if (alpha.some(value => value !== 255)) throw new WorkflowError(error);
    image.removeAlpha();
  }
  const { data, info: { channels } } = await image.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  if (channels === 4) {
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 255) throw new WorkflowError(error);
    }
  }
  return { pixels: data, channels };
}

/** 只为可见视口分配目标缓冲区，超长源图按 cover 放大后可能远超解码预算。 */
async function backgroundLayer(sharp, frame, viewport, production, label) {
  const { source } = frame;
  const { pixels, channels } = await backgroundPixels(frame, production, label);
  const { width, height } = viewport;
  const { x, y, scale } = backgroundTransform(source, viewport, production.background);
  const crop = { left: -x / scale, top: -y / scale, width: width / scale, height: height / scale };
  // 整像素窗口直接由 Sharp 先裁后缩。分数窗口若先取整会改变焦点或使横纵倍率不同。
  if (Object.values(crop).every(Number.isInteger)) {
    return sharp(pixels, { raw: { width: source.width, height: source.height, channels } })
      .removeAlpha().extract(crop).resize(width, height, { fit: 'cover' }).png().toBuffer();
  }
  const columns = sampleAxis(width, source.width, x, scale, channels);
  const rows = sampleAxis(height, source.height, y, scale, channels * source.width);
  const output = Buffer.alloc(width * height * 3);
  let index = 0;
  for (const row of rows) {
    for (const col of columns) {
      for (let c = 0; c < 3; c++) {
        const left = col.a + c, right = col.b + c;
        const top = pixels[row.a + left] * (1 - col.weight) + pixels[row.a + right] * col.weight;
        const bottom = pixels[row.b + left] * (1 - col.weight) + pixels[row.b + right] * col.weight;
        output[index++] = Math.round(top * (1 - row.weight) + bottom * row.weight);
      }
    }
  }
  return sharp(output, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

/** 重复网格按实际单元尺寸缓存，一份素材最多产生四种余数分配尺寸。 */
export async function assetLayer(sharp, read, repo, row, box, label, production) {
  checkBackgroundOptions(row, production, label);
  const { assetRef, fit = 'contain', grid, nineSlice, transparent } = row;
  if (!['contain', 'cover', 'stretch'].includes(fit) || (nineSlice !== undefined && row.fit !== undefined)
    || (transparent !== undefined && typeof transparent !== 'boolean')) {
    throw new WorkflowError(label + ' fit 或 transparent 无效，九宫格不能同时指定 fit');
  }
  const cells = targetCells(grid, box, label);
  const { bytes } = read(repo, assetRef, label, 64 * 1024 * 1024);
  const frame = await readFrame(sharp, bytes, row, label);
  if (production?.background !== undefined) return backgroundLayer(sharp, frame, box, production, label);
  const { image, source } = frame;
  // 普通独立图片不允许靠拉伸把不同宽高比的制作源硬塞进布局框。网格和九宫格另有单元规则。
  if (fit === 'stretch' && !grid && source.width * box.height !== source.height * box.width) {
    throw new WorkflowError(label + ' 普通图片不能非等比拉伸，请修正源帧或使用等比适配');
  }
  const input = await image.ensureAlpha().png().toBuffer();
  await checkAlpha(sharp, input, transparent, label);
  if (production?.backgroundLayer !== undefined) {
    // 只允许图集内选帧，不把整张图集或多帧动画误当成可独立装配的装饰。
    if (frame.metadata.pages > 1 || source.width !== production.width || source.height !== production.height
        || source.width !== box.width || source.height !== box.height) {
      throw new WorkflowError(label + ' 独立背景层应使用与正式显示框同尺寸的单帧');
    }
    return input;
  }
  const cache = new Map(), overlays = [];
  for (const { left, top, width, height } of cells) {
    const key = width + 'x' + height;
    if (!cache.has(key)) {
      const scaled = nineSlice !== undefined
        ? await stretchSlices(sharp, input, source, { width, height }, nineSlice, production?.slicePolicy, label)
        : await sharp(input).resize(width, height, { fit: fit === 'stretch' ? 'fill' : fit, background: '#00000000' }).png().toBuffer();
      await checkAlpha(sharp, scaled, false, label + ' 缩放结果');
      cache.set(key, scaled);
    }
    overlays.push({ input: cache.get(key), left, top });
  }
  if (grid === undefined) return overlays[0].input;
  return canvas(sharp, box).composite(overlays).png().toBuffer();
}
