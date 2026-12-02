import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { decodePngRgba } from '../../../app-asset-workflow/scripts/png-raster.mjs';
import { checkedPath, parseFlags } from '../verification/file-identities.mjs';
import { inspectTransparencyPixels } from './transparent-raster.mjs';

/** 按左、上、右、下解释已冻结的像素边距，未声明时四边均为零。 */
function readPadding(value = '0,0,0,0') {
  const parts = value.split(',');
  const padding = parts.map(Number);
  if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part)) || !padding.every(Number.isSafeInteger)) {
    throw new Error('--padding 必须为左,上,右,下四个非负整数像素');
  }
  return padding;
}

/** 从实际 PNG 计算透明外缘，内部镂空和任何非零 Alpha 都不会被判作留边。 */
function inspectFormalImagePadding(bytes) {
  const image = decodePngRgba(bytes);
  const { visible_pixels, bounds } = inspectTransparencyPixels(image);
  if (!visible_pixels) throw new Error('正式图片没有 Alpha 大于零的有效像素');
  return {
    width: image.width,
    height: image.height,
    bounds,
    padding: [bounds.x, bounds.y, image.width - bounds.x - bounds.width, image.height - bounds.y - bounds.height],
  };
}

/** 检查单张成品，或从直接生图的处理件裁出新的 PNG，保留全部有效像素及原始文件。 */
async function main(tokens) {
  const flags = parseFlags(tokens, { single: ['source', 'output', 'padding'] });
  const root = process.cwd();
  const source = checkedPath(root, flags.source, 'PNG 源图');
  if (!/\.png$/i.test(source.relative) || !lstatSync(source.absolute).isFile()) throw new Error('源图必须是普通 PNG 文件');
  const bytes = readFileSync(source.absolute);
  const result = inspectFormalImagePadding(bytes);
  const padding = readPadding(flags.padding);
  const excess = result.padding.map((pixels, side) => pixels - padding[side]);
  if (excess.some((pixels) => pixels < 0)) {
    throw new Error(`透明边距小于规格，实测 ${result.padding.join(',')}，要求 ${padding.join(',')}`);
  }
  if (!flags.output) {
    if (excess.some(Boolean)) throw new Error(`存在多余的全透明留边，实测 ${result.padding.join(',')}，要求 ${padding.join(',')}`);
    return { source: source.relative, ...result };
  }

  const output = checkedPath(root, flags.output, 'PNG 输出');
  if (!/\.png$/i.test(output.relative)) throw new Error('输出必须使用 PNG 扩展名');
  const [left, top, right, bottom] = excess;
  const crop = { left, top, width: result.width - left - right, height: result.height - top - bottom };
  let outputBytes = bytes;
  if (excess.some(Boolean)) {
    // 只移除完全透明的外行和外列，保持原有像素比例与 ICC 色彩配置。
    const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
    outputBytes = await sharp(bytes).extract(crop).keepIccProfile().png().toBuffer();
  }
  const inspectedOutput = inspectFormalImagePadding(outputBytes);
  if (inspectedOutput.padding.some((value, side) => value !== padding[side])) throw new Error('裁切后的透明边距与规格不一致');
  checkedPath(root, output.relative, 'PNG 输出');
  writeFileSync(output.absolute, outputBytes, { flag: 'wx' });
  return { source: source.relative, output: output.relative, crop, ...inspectedOutput };
}

if (isDirectEntry(import.meta.url)) {
  main(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
