import { posix } from 'node:path';
import { WorkflowError } from './io.mjs';
import { canvas, checkBox, PIXEL_LIMIT } from './target-preview-assets.mjs';
import { textOrigin } from './target-layer-metrics.mjs';

/** 仅读取 font_output.py 使用的单页 BMFont 文本格式；坐标、偏移和步进均以原图像素计。 */
export function parseBitmapFont(bytes, descriptorPath, atlasPath, atlas, label) {
  const fields = new Map(), chars = new Map(), kernings = new Map();
  /** BMFont 允许带引号的字族名，拒绝重复字段，避免不同读取器选到不同数值。 */
  function attributes(line) {
    const row = Object.create(null);
    const pair = /\s+(\w+)=("[^"]*"|[^\s"]+)/gyu;
    pair.lastIndex = line.indexOf(' ');
    while (pair.lastIndex < line.length) {
      const match = pair.exec(line);
      if (!match || Object.hasOwn(row, match[1])) throw new WorkflowError(label + ' BMFont 字段无效或重复');
      const [, key, value] = match;
      row[key] = value.startsWith('"') ? value.slice(1, -1) : /^-?\d+$/u.test(value) ? Number(value) : value;
    }
    return row;
  }
  for (const raw of bytes.toString('utf8').split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line) continue;
    const name = line.split(/\s/u, 1)[0], row = attributes(line);
    if (name === 'char') {
      const { id, x, y, width, height, xoffset, yoffset, xadvance, page } = row;
      if (!Number.isSafeInteger(id) || id < 0 || id > 0x10ffff || chars.has(id) || page !== 0
        || ![x, y, width, height, xoffset, yoffset, xadvance].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 16384)
        || xadvance < 0 || width < 0 || height < 0 || x < 0 || y < 0
        || x + width > atlas.width || y + height > atlas.height
        || ((!width || !height) && (width !== height || !/\s/u.test(String.fromCodePoint(id))))) {
        throw new WorkflowError(label + ' BMFont 字形重复、越界或度量无效');
      }
      chars.set(id, row);
    } else if (name === 'kerning') {
      const { first, second, amount } = row;
      const key = first + ':' + second;
      if (!chars.has(first) || !chars.has(second) || kernings.has(key) || !Number.isSafeInteger(amount) || Math.abs(amount) > 16384) {
        throw new WorkflowError(label + ' BMFont 字偶距离无效');
      }
      kernings.set(key, amount);
    } else {
      if (!['info', 'common', 'page', 'chars', 'kernings'].includes(name) || fields.has(name)) {
        throw new WorkflowError(label + ' BMFont 描述文件无效或存在多页');
      }
      fields.set(name, row);
    }
  }
  const { size } = fields.get('info') ?? {};
  const { lineHeight, base, scaleW, scaleH, pages, packed } = fields.get('common') ?? {};
  const page = fields.get('page');
  if (![size, lineHeight, base].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384)
    || base > lineHeight || pages !== 1 || (packed !== undefined && packed !== 0)
    || scaleW !== atlas.width || scaleH !== atlas.height || page?.id !== 0
    || posix.dirname(descriptorPath) !== posix.dirname(atlasPath) || page.file !== posix.basename(atlasPath)
    || !chars.size || fields.get('chars')?.count !== chars.size || (fields.get('kernings')?.count ?? 0) !== kernings.size) {
    throw new WorkflowError(label + ' BMFont 须与同目录单页图集、尺寸和字形数量一致');
  }
  return { size, lineHeight, base, chars, kernings };
}

/** 位图按码点取帧，空格只推进笔位。保留小数步进至实际落点，避免高密度字库累计舍入误差。 */
export function bitmapPositions(font, text, box, label) {
  const scale = text.fontSize / font.size;
  const lines = text.value.split(/\r?\n/u);
  const lineHeight = text.lineHeight ?? font.lineHeight * scale;
  const baseline = text.baseline ?? Math.floor((box.height - lineHeight * lines.length) / 2) + font.base * scale;
  const positions = [];
  let pixels = 0;
  for (const [index, line] of lines.entries()) {
    let pen = 0, previous, min = 0, max = 0;
    const start = positions.length;
    for (const char of line) {
      const code = char.codePointAt(0), glyph = font.chars.get(code);
      if (!glyph) throw new WorkflowError(label + ' 位图字体缺字 ' + char);
      if (previous !== undefined) pen += (text.letterSpacing ?? 0) + (font.kernings.get(previous + ':' + code) ?? 0) * scale;
      if (glyph.width) {
        const left = Math.round(pen + glyph.xoffset * scale);
        const top = Math.round(baseline + index * lineHeight + (glyph.yoffset - font.base) * scale);
        const width = Math.max(1, Math.round(glyph.width * scale)), height = Math.max(1, Math.round(glyph.height * scale));
        positions.push({ glyph, left, top, width, height });
        pixels += width * height;
        min = Math.min(min, left);
        max = Math.max(max, left + width);
      }
      pen += glyph.xadvance * scale;
      previous = code;
    }
    // 负边距和描边留白也需要空间，禁止让合成器默默剪掉越界字形。
    const width = Math.max(max, Math.round(pen)) - min;
    if (width > box.width || pixels > PIXEL_LIMIT) throw new WorkflowError(label + ' 位图文字超出布局或像素上限');
    const shift = textOrigin(box, width, 0, text.align).left - box.x - min;
    for (const item of positions.slice(start)) {
      item.left += shift;
      checkBox({ x: item.left, y: item.top, width: item.width, height: item.height }, { ...box, x: 0, y: 0 }, label + ' 位图字形');
    }
  }
  if (!positions.length) throw new WorkflowError(label + ' 位图文字没有可见字形');
  return positions;
}

/** 图集已有设计着色和烘焙效果，保持原色。仅按目标字号缩放，同一字形不重复编码。 */
export async function bitmapLayer(sharp, { atlas, positions }, box) {
  const cache = new Map(), layers = [];
  for (const { glyph, left, top, width, height } of positions) {
    if (!cache.has(glyph.id)) {
      const frame = atlas.encodeCrop({ left: glyph.x, top: glyph.y, width: glyph.width, height: glyph.height });
      const input = await sharp(frame).resize(width, height, { fit: 'fill' }).png().toBuffer();
      cache.set(glyph.id, input);
    }
    layers.push({ input: cache.get(glyph.id), left, top });
  }
  return { input: await canvas(sharp, box).composite(layers).png().toBuffer(), left: box.x, top: box.y };
}
