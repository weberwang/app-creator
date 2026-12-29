import { decodePngRgba } from '../../../app-asset-workflow/scripts/png-raster.mjs';
import { WorkflowError } from './io.mjs';
import { validPngStructure } from './target-records.mjs';
import { layerFontFile, textOrigin } from './target-layer-metrics.mjs';
import { checkBox } from './target-preview-assets.mjs';
import { bitmapPositions, parseBitmapFont } from './target-text-bitmap.mjs';

/** 正式资源与排版分开登记，清单不能借对象展开覆盖字号、文案或其他拆解决策。 */
const RESOURCE_FIELDS = {
  native: ['fontRef'],
  image: ['imageRef', 'density', 'imageBaseline', 'variants'],
  bitmap: ['atlasRef', 'descriptorRef'],
};

/** 色值同时供纯色底板、文字及效果使用，透明度为零不能充当可见内容。 */
export function checkColor(color, label) {
  if (typeof color !== 'string' || !/^#[a-f\d]{6}(?:[a-f\d]{2})?$/iu.test(color) || color.slice(7) === '00') {
    throw new WorkflowError(label + ' 须为可见的 #RRGGBB 或 #RRGGBBAA 纯色');
  }
}

/** 约束 Pango 参数和设计单位，禁止借无效样式触发排版器静默回退。 */
function checkStyle(text, box, label) {
  const { value, fontSize, fontFamily, color, align = 'center', renderMode = 'native', dynamic,
    fontWeight = 400, letterSpacing = 0, lineHeight = fontSize, baseline, stroke, shadow } = text ?? {};
  checkColor(color, label);
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value)
    || typeof fontFamily !== 'string' || !fontFamily.trim() || !/^[\p{L}\p{N} .,_-]{1,128}$/u.test(fontFamily)
    || !Number.isFinite(fontSize) || fontSize < 1 || fontSize > 1024 || !['left', 'center', 'right'].includes(align)
    || typeof renderMode !== 'string' || !Object.hasOwn(RESOURCE_FIELDS, renderMode) || (dynamic !== undefined && typeof dynamic !== 'boolean')
    || !Number.isSafeInteger(fontWeight) || fontWeight < 1 || fontWeight > 1000
    || !Number.isFinite(letterSpacing) || Math.abs(letterSpacing) > 1024
    || !Number.isFinite(lineHeight) || lineHeight < 1 || lineHeight > 16384
    || (baseline !== undefined && (!Number.isFinite(baseline) || baseline < 0 || baseline > box.height))) {
    throw new WorkflowError(label + ' 文案、渲染方式、字体、字号、字重、字距、行高、基线或对齐参数无效');
  }
  if (text.maxLines !== undefined && value.split(/\r?\n/u).length > text.maxLines) {
    throw new WorkflowError(label + ' 代表文案超出最大行数');
  }
  if (stroke !== undefined) {
    checkColor(stroke?.color, label + ' 描边');
    if (!Number.isFinite(stroke.width) || stroke.width < 0 || stroke.width > 1024) throw new WorkflowError(label + ' 描边宽度无效');
  }
  if (shadow !== undefined) {
    checkColor(shadow?.color, label + ' 阴影');
    if (![shadow.x, shadow.y, shadow.blur].every(n => Number.isFinite(n) && Math.abs(n) <= 16384) || shadow.blur < 0) {
      throw new WorkflowError(label + ' 阴影偏移或模糊半径无效');
    }
  }
}

/** 对齐项目字体生产器的单页 4096 上限，先查字节与尺寸，再解码透明度和字形帧。 */
function readTexture(repo, read, ref, label, includeCrop = false) {
  const { bytes, path } = read(repo, ref, label, 64 * 1024 * 1024);
  if (!validPngStructure(bytes) || bytes.readUInt32BE(16) > 4096 || bytes.readUInt32BE(20) > 4096) {
    throw new WorkflowError(label + ' 须为不超过 4096 × 4096 的单页 PNG');
  }
  try {
    return { bytes, path, ...decodePngRgba(bytes, { includeCrop }) };
  } catch (error) {
    throw new WorkflowError(label + ' PNG 无效 ' + error.message);
  }
}

/** 检查已交付独立源的透明通道，包含空白的字形即使有步进也不能计为已覆盖。 */
function visibleFrame({ width, pixels }, frame) {
  for (let y = frame.y; y < frame.y + frame.height; y++) {
    const end = (y * width + frame.x + frame.width) * 4;
    for (let i = (y * width + frame.x) * 4 + 3; i < end; i += 4) if (pixels[i]) return true;
  }
  return false;
}

/** 只检查四周，中央有镂空的实底按钮不能作为独立透明文字图片。 */
function transparentEdge({ pixels, width, height }) {
  const stride = width * 4;
  for (let x = 3; x < stride; x += 4) {
    if (pixels[x] < 255 || pixels[(height - 1) * stride + x] < 255) return true;
  }
  for (let y = 0; y < pixels.length; y += stride) {
    if (pixels[y + 3] < 255 || pixels[y + stride - 1] < 255) return true;
  }
  return false;
}

/** 字图只按生产密度还原，不按布局框拉伸；显式基线需有图内基线度量。 */
function imagePlacement(repo, read, text, row, box, label) {
  const { density = 1, baseline } = text;
  const { imageRef, imageBaseline } = row;
  const image = readTexture(repo, read, imageRef, label + ' 文字图片');
  const width = Math.round(image.width / density), height = Math.round(image.height / density);
  if (!Number.isFinite(density) || density < 1
    || (baseline !== undefined && imageBaseline === undefined)
    || (imageBaseline !== undefined && (!Number.isFinite(imageBaseline) || imageBaseline < 0 || imageBaseline > height))) {
    throw new WorkflowError(label + ' 字图密度或图内基线无效');
  }
  const { left, top } = textOrigin(box, width, height, text.align);
  const y = baseline === undefined ? top : box.y + Math.round(baseline - imageBaseline);
  checkBox({ x: left, y, width, height }, box, label + ' 字图');
  if (!visibleFrame(image, { x: 0, y: 0, width: image.width, height: image.height }) || !transparentEdge(image)) {
    throw new WorkflowError(label + ' 字图须为可见的透明底 PNG');
  }
  return { bytes: image.bytes, left: left - box.x, top: y - box.y, width, height };
}

/** V2.3 和 V2.4 均从实际资源重读，位图检查全部语言及边界值，预览按代表文案落位。 */
export function readTextResource(repo, read, text, box, label) {
  checkStyle(text, box, label);
  if (text.sourceRef !== undefined) read(repo, text.sourceRef, label + ' 文字来源', 64 * 1024 * 1024);
  if (text.licenseRef !== undefined) read(repo, text.licenseRef, label + ' 文字许可', 1024 * 1024);
  const cases = text.cases ?? [];
  if (text.renderMode === 'image') {
    if (text.dynamic) throw new WorkflowError(label + ' 动态文案不能使用固定字图');
    const variants = text.variants ?? [];
    if (!Array.isArray(variants) || variants.length !== cases.length || new Set(variants.map(row => row?.caseId)).size !== cases.length) {
      throw new WorkflowError(label + ' 字图变体必须逐一对应文字用例');
    }
    const values = new Map([[text.imageRef?.path, text.value]]);
    const expected = new Map(cases.map(entry => [entry.id, entry]));
    for (const variant of variants) {
      const entry = expected.get(variant?.caseId);
      const imagePath = variant?.imageRef?.path;
      if (!entry || variant.value !== entry.value || (values.has(imagePath) && values.get(imagePath) !== entry.value)) {
        throw new WorkflowError(label + ' 字图变体与用例文案不一致');
      }
      values.set(imagePath, entry.value);
      imagePlacement(repo, read, text, variant, box, label + ' ' + entry.id);
    }
    return imagePlacement(repo, read, text, text, box, label);
  }
  if (text.renderMode === 'bitmap') {
    const atlas = readTexture(repo, read, text.atlasRef, label + ' 字形图集', true);
    const descriptor = read(repo, text.descriptorRef, label + ' 字形度量', 4 * 1024 * 1024);
    const font = parseBitmapFont(descriptor.bytes, descriptor.path, atlas.path, atlas, label);
    const used = new Set();
    let pixels = 0;
    for (const { value } of [text, ...cases]) {
      for (const char of value.replaceAll(/\r?\n/gu, '')) {
        if (used.has(char)) continue;
        used.add(char);
        const glyph = font.chars.get(char.codePointAt(0));
        // 限制重叠字形反复引用同一大帧时的扫描量。
        if (glyph) pixels += glyph.width * glyph.height;
        if (pixels > 4096 * 4096) throw new WorkflowError(label + ' 字形总面积超出单页图集上限');
        if (!glyph || (!/\s/u.test(char) && !visibleFrame(atlas, glyph))) throw new WorkflowError(label + ' 位图字体缺字或字形为空 ' + char);
      }
    }
    return { atlas, positions: bitmapPositions(font, text, box, label) };
  }
  return { fontfile: layerFontFile(repo, read, text, label) };
}

/** 仅三种游戏栈的固定文案强制使用位图，原生字体或系统排版由 V3 另核实际命中。 */
export function bindTextResource(repo, read, stack, component, row) {
  const { id, bounds, text } = component;
  const { renderMode = 'native', dynamic } = text;
  const allowed = RESOURCE_FIELDS[renderMode];
  if (typeof renderMode !== 'string' || !Object.hasOwn(RESOURCE_FIELDS, renderMode)
    || (renderMode === 'native' && dynamic !== true && ['cocos', 'phaser', 'threejs'].includes(stack))) {
    throw new WorkflowError(id + ' 文字渲染方式无效，Cocos、Phaser、Three.js 静态文字须使用位图字体或独立字图');
  }
  const refs = ['sourceRef', 'licenseRef'];
  if ([...refs, ...Object.values(RESOURCE_FIELDS).flat()].some(key => Object.hasOwn(text, key))) {
    throw new WorkflowError(id + ' 正式文字资源须在 V2.3 的 fonts 登记');
  }
  if (!row && renderMode === 'native') {
    checkStyle(text, bounds, id);
    return component;
  }
  const { componentId, value, ...resource } = row ?? {};
  if (!row || !resource[allowed[0]] || Object.keys(resource).some(key => !allowed.includes(key) && !refs.includes(key))
    || (renderMode === 'image' ? value !== text.value : value !== undefined)) {
    throw new WorkflowError(id + ' 正式文字资源缺失或与渲染方式、文案不一致');
  }
  const bound = { ...text, ...resource };
  readTextResource(repo, read, bound, bounds, id);
  return { ...component, text: bound };
}
