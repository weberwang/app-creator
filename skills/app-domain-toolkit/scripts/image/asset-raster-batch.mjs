import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { decodePngRgba, encodePngRgba } from '../../../app-asset-workflow/scripts/png-raster.mjs';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { isExternal, readAssetTasks } from '../verification/asset-files.mjs';
import { checkedPath, inspectFile, parseFlags } from '../verification/file-identities.mjs';
import { inspectTransparencyPixels } from './transparent-raster.mjs';

/** 报告只用于技术检查、来源记录盘点与辅助人工预览。 */
const LIMITATIONS = [
  '仅检查所列正式 PNG 和素材规格，不验证许可有效性、引擎导入或实际显示。',
  '缩略预览供用户对照，渲染比例、像素画效果及拼缝仍按正式宿主人工检查。',
];
const BOUND_KEYS = ['x', 'y', 'width', 'height'];
const INSET_KEYS = ['top', 'right', 'bottom', 'left'];

/** 仅在指定像素画上检查可见 RGBA 色数，超过限制即停，忽略全透明底色。 */
function checkPalette(pixels, limit) {
  const colors = new Set();
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3] === 0) continue;
    colors.add(pixels.readUInt32BE(offset));
    if (colors.size > limit) return { limit, exceeds: true, atLeast: colors.size };
  }
  return { limit, exceeds: false, count: colors.size };
}

/** 用一致的零基像素坐标核对已声明的几何范围。 */
function matchesPixels(expected, actual, keys) {
  return keys.every((key) => Number.isSafeInteger(expected?.[key]) && expected[key] === actual[key]);
}

/** 从正式文件字节计算指标，项目声明的来源文本只记录有无，避免泄露外部凭证。 */
function inspectRaster(repo, { task, taskPath }, limit, includePreview) {
  const { assetId, route, runtimePath, runtimeSize, background, designBasis, licenseAndSource } = task;
  const reportedSource = typeof licenseAndSource === 'string' ? licenseAndSource.trim() : '';
  const provenance = reportedSource && !['待核实', '未知'].includes(reportedSource)
    ? 'DECLARED'
    : 'UNRECORDED';
  const entry = { assetId, taskPath, provenance, status: 'NOT_RUN', findings: [] };
  if (!['bitmap', 'vector'].includes(route) || typeof runtimePath !== 'string' || !runtimePath.trim()
    || isExternal(runtimePath) || extname(runtimePath).toLowerCase() !== '.png') {
    entry.findings.push('当前规格缺少适用的本地正式 PNG，转交对应资源路线检查。');
    return { entry };
  }

  try {
    const identity = inspectFile(repo, runtimePath, '正式 PNG');
    const input = readFileSync(checkedPath(repo, runtimePath, '正式 PNG').absolute);
    if (createHash('sha256').update(input).digest('hex') !== identity.sha256) {
      throw new Error('正式 PNG 在检查期间发生变化');
    }
    const image = decodePngRgba(input);
    const { width, height } = image;
    const alpha = inspectTransparencyPixels(image, { alphaThreshold: 4 });
    const { bounds } = alpha;
    const insets = {
      top: bounds.y,
      right: width - bounds.x - bounds.width,
      bottom: height - bounds.y - bounds.height,
      left: bounds.x,
    };
    const failures = [];
    const gaps = [];
    if (!Number.isSafeInteger(runtimeSize?.width) || !Number.isSafeInteger(runtimeSize?.height)
      || runtimeSize.width <= 0 || runtimeSize.height <= 0) gaps.push('缺少已确定的正式位图尺寸');
    else if (!matchesPixels(runtimeSize, { width, height }, ['width', 'height'])) failures.push('实际尺寸与 runtimeSize 不一致');
    if (bounds.width === 0 || bounds.height === 0) failures.push('PNG 内没有达到可见内容阈值的像素');
    if (background === 'transparent' && alpha.transparent_pixels === 0) failures.push('应透明的 PNG 完全不透明');
    if (!['transparent', 'retained'].includes(background)) gaps.push('缺少已确定的背景方式');
    if (provenance === 'UNRECORDED') gaps.push('素材来源或许可依据待核实');
    if (designBasis?.effectiveContentBounds != null && !matchesPixels(designBasis.effectiveContentBounds, bounds, BOUND_KEYS)) {
      failures.push('实际可见边界与素材规格不一致');
    }
    if (designBasis?.transparentInsets != null && !matchesPixels(designBasis.transparentInsets, insets, INSET_KEYS)) {
      failures.push('实际透明留边与素材规格不一致');
    }
    const palette = limit === undefined ? null : checkPalette(image.pixels, limit);
    if (palette?.exceeds) failures.push('可见色数超过指定上限');
    Object.assign(entry, {
      runtime: identity, actualSize: { width, height }, alpha, insets, palette,
      status: failures.length ? 'FAIL' : gaps.length ? 'NOT_RUN' : 'PASS',
      findings: [...failures, ...gaps],
    });
    return { entry, preview: includePreview ? makeThumbnail(image) : null };
  } catch (error) {
    entry.status = 'FAIL';
    entry.findings.push(error.message);
    return { entry };
  }
}

/** 大图按最近邻降低预览体积，小图以整数倍放大，保留原图用于实际验收。 */
function makeThumbnail({ width, height, pixels }) {
  const edge = Math.max(width, height);
  const scale = edge > 192 ? 192 / edge : Math.max(1, Math.floor(192 / edge));
  const viewWidth = Math.max(1, Math.floor(width * scale));
  const viewHeight = Math.max(1, Math.floor(height * scale));
  const output = Buffer.alloc(viewWidth * viewHeight * 4);
  for (let y = 0; y < viewHeight; y += 1) {
    for (let x = 0; x < viewWidth; x += 1) {
      const source = (Math.floor(y * height / viewHeight) * width + Math.floor(x * width / viewWidth)) * 4;
      pixels.copy(output, (y * viewWidth + x) * 4, source, source + 4);
    }
  }
  return encodePngRgba(viewWidth, viewHeight, output).toString('base64');
}

/** 预览仅包含静态文本和本次解码后重新编码的 PNG，不使用外链或脚本。 */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

/** 写入显式指定的新 HTML 文件，避免覆盖源、正式图片和已有检查结果。 */
function writePreview(repo, path, entries) {
  const target = checkedPath(repo, path, '批次预览');
  if (extname(target.relative).toLowerCase() !== '.html') throw new Error('批次预览必须是 HTML 文件');
  const cards = entries.map(({ entry, preview }) => {
    const label = entry.runtime ? basename(entry.runtime.path) : entry.assetId;
    const image = preview ? `<img src="data:image/png;base64,${preview}" alt="">` : '';
    return `<article><figure>${image}</figure><strong>${escapeHtml(label)}</strong><p>${escapeHtml(entry.assetId)} · ${entry.status}</p></article>`;
  });
  writeFileSync(target.absolute, `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>素材批次预览</title>
<style>
body { font: 15px system-ui; margin: 24px; background: #f1f3f5; color: #24282d; }
main { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 12px; }
article { padding: 10px; background: white; overflow-wrap: anywhere; }
figure { margin: 0 0 10px; min-height: 192px; display: grid; place-items: center; background: repeating-conic-gradient(#ececec 0 25%, #bfc1c4 0 50%) 0 / 16px 16px; }
img { max-width: 100%; image-rendering: pixelated; }
p { margin: 5px 0; }
</style>
<h1>素材批次预览</h1><p>对照文件和缩略图。请在目标引擎和实际尺寸下确认显示效果。</p>
<main>${cards.join('\n')}</main></html>`, { flag: 'wx' });
  return target.relative;
}

/** 读入已选素材规格与逐素材色数预算，按失败优先汇总成可采集的结构化证据。 */
export function inspectAssetRasterBatch(repo, taskPaths, { limits = [], previewPath } = {}) {
  const tasks = readAssetTasks(repo, taskPaths);
  const budgets = new Map();
  for (const option of limits) {
    const match = /^(.+)=(\d+)$/.exec(option);
    const value = Number(match?.[2]);
    if (!match || !tasks.has(match[1]) || budgets.has(match[1]) || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error('--max-colors 必须使用已登记且不重复的 assetId=正整数');
    }
    budgets.set(match[1], value);
  }
  const entries = Array.from(tasks, ([assetId, record]) => inspectRaster(repo, record, budgets.get(assetId), Boolean(previewPath)));
  const assets = entries.map(({ entry }) => entry);
  const statuses = new Set(assets.map(({ status }) => status));
  const status = statuses.has('FAIL') ? 'FAIL' : statuses.has('NOT_RUN') ? 'NOT_RUN' : 'PASS';
  const preview = previewPath ? writePreview(repo, previewPath, entries) : null;
  return { schemaVersion: 'asset-raster-batch-v1', status, assets, preview, limitations: LIMITATIONS };
}

/** 将批检实际结果输出到标准输出，预览只在显式指定时写入。 */
function main(tokens) {
  try {
    const flags = parseFlags(tokens, { single: ['repo', 'preview'], repeat: ['task', 'max-colors'] });
    if (!flags.repo) throw new Error('必须提供 --repo');
    const report = inspectAssetRasterBatch(resolve(flags.repo), flags.task, {
      limits: flags['max-colors'], previewPath: flags.preview,
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.status === 'PASS' ? 0 : report.status === 'FAIL' ? 1 : 2;
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ schemaVersion: 'asset-raster-batch-v1', status: 'FAIL', error: error.message, limitations: LIMITATIONS }, null, 2)}\n`);
    return 1;
  }
}

if (isDirectEntry(import.meta.url)) process.exitCode = main(process.argv.slice(2));
