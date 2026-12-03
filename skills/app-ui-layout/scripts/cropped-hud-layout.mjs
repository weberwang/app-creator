import { lstatSync, readFileSync } from 'node:fs';
import { decodePngRgba } from '../../app-asset-workflow/scripts/png-raster.mjs';
import { checkedPath, parseFlags, readCheckedJson } from '../../app-domain-toolkit/scripts/verification/file-identities.mjs';
import { isDirectEntry } from '../../app-skill-runtime/direct-entry.mjs';
import { fileIdentityKey } from '../../app-workflow-control/scripts/runtime/io.mjs';

/** 判断正式资源 ID 或原生坐标空间是否已明确记录。 */
function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 图片框必须来自当前可见图片节点的有限正尺寸。 */
function hasSize(value) {
  return Number.isFinite(value?.width) && value.width > 0 && Number.isFinite(value?.height) && value.height > 0;
}

/** 从一批实测中心建立节点索引，防止遗漏或重复匹配文字和图标。 */
function readCenters(snapshot, label) {
  if (!hasText(snapshot?.context) || !Array.isArray(snapshot?.centers) || !snapshot.centers.length) {
    throw new Error(`${label}缺少采集条件或文字和图标中心`);
  }
  const byId = new Map();
  for (const center of snapshot.centers) {
    if (!hasText(center?.id) || !Number.isFinite(center.x) || !Number.isFinite(center.y) || byId.has(center.id)) {
      throw new Error(`${label}含无效或重复的中心读数`);
    }
    byId.set(center.id, center);
  }
  return byId;
}

/** 在相同布局条件下逐节点核对中心，半个布局单位用于容纳读数量化。 */
function validateCenters({ before, after }) {
  const original = readCenters(before, '调整前');
  const current = readCenters(after, '调整后');
  if (before.context !== after.context) throw new Error('调整前后须使用同一坐标空间、视口和界面状态');
  if (original.size !== current.size) throw new Error('调整前后须回读同一组文字和图标');
  for (const [id, center] of original) {
    const updated = current.get(id);
    if (!updated) throw new Error(`调整后缺少节点 ${id} 的中心读数`);
    if (Math.abs(center.x - updated.x) > 0.5 || Math.abs(center.y - updated.y) > 0.5) {
      throw new Error(`节点 ${id} 的中心从 (${center.x}, ${center.y}) 移至 (${updated.x}, ${updated.y})`);
    }
  }
  return original.size;
}

/** 用正式裁后 PNG 和真实运行回读验证资源、图片框，以及有独立前景时的中心。 */
export function validateCroppedHudLayout(croppedSize, evidence) {
  if (!hasSize(croppedSize) || !Number.isSafeInteger(croppedSize.width) || !Number.isSafeInteger(croppedSize.height)) {
    throw new Error('缺少正式裁后 PNG 尺寸');
  }
  const actual = evidence?.actual;
  if (!hasText(evidence?.expectedAssetId) || actual?.assetId !== evidence.expectedAssetId) {
    throw new Error('实际使用的图片资源或图集子帧身份与正式绑定不一致');
  }
  const { sourceSize, displaySize, preserveAspect } = actual;
  if (sourceSize?.width !== croppedSize.width || sourceSize?.height !== croppedSize.height) {
    throw new Error(`实际源帧尺寸与裁后 PNG ${croppedSize.width}×${croppedSize.height} 不一致`);
  }
  if (!hasSize(displaySize) || typeof preserveAspect !== 'boolean') throw new Error('缺少实际图片显示框或等比显示状态');
  if (preserveAspect) {
    // 比较比例而非像素与逻辑单位的绝对尺寸，以容纳引擎浮点读数。
    const sourceRatio = sourceSize.width / sourceSize.height;
    const displayRatio = displaySize.width / displaySize.height;
    if (Math.abs(displayRatio / sourceRatio - 1) > 1e-4) {
      throw new Error(`实际图片显示框 ${displaySize.width}×${displaySize.height} 与裁后源帧宽高比不一致`);
    }
  }
  let foregroundChecked = 0;
  if (evidence.foreground !== undefined) {
    if (!evidence.foreground || typeof evidence.foreground !== 'object') throw new Error('前景中心证据必须包含调整前后读数');
    foregroundChecked = validateCenters(evidence.foreground);
  }
  return { assetId: actual.assetId, sourceSize, displaySize, aspectChecked: preserveAspect, foregroundChecked };
}

/** 从项目内现有证据和裁后文件执行只读检查。 */
function main(tokens) {
  const flags = parseFlags(tokens, { single: ['image', 'evidence'] });
  const root = process.cwd();
  const image = checkedPath(root, flags.image, '裁后 PNG');
  if (!/\.png$/i.test(image.relative) || !lstatSync(image.absolute).isFile()) throw new Error('裁后图片必须是普通 PNG 文件');
  const evidence = readCheckedJson(root, flags.evidence, 'HUD 布局读数');
  // 源尺寸相同无法证明是同一张图，仍须绑定资源登记中的裁后路径。
  if (fileIdentityKey(root, evidence?.expectedImagePath) !== fileIdentityKey(root, image.relative)) {
    throw new Error('裁后 PNG 路径与正式图片绑定不一致');
  }
  const { width, height } = decodePngRgba(readFileSync(image.absolute));
  return { image: image.relative, ...validateCroppedHudLayout({ width, height }, evidence) };
}

if (isDirectEntry(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
