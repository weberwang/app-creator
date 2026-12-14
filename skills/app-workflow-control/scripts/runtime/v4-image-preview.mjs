import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { imageType, readReferenced } from './stage5-review-records.mjs';

// 卡片的传输限额与正式文件的读取限额分开，避免为显示图片而覆盖原稿。
const TRANSFER_LIMIT = 15 * 1024 * 1024;
const SOURCE_LIMIT = 128 * 1024 * 1024;
const CACHE_LIMIT = 32 * 1024 * 1024;

/** 总览与提交只需摘要和格式。大文件沿用流式核验，再从同一版本读取签名。 */
export function verifyAssetImage(repo, ref, label, read = readReferenced) {
  const file = repoPath(repo, ref?.path, label).absolute;
  const before = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!before?.isFile() || before.size <= TRANSFER_LIMIT) {
    imageType(read(repo, ref, label, TRANSFER_LIMIT).bytes);
    return;
  }
  if (before.size > SOURCE_LIMIT) throw new WorkflowError(`${label}超过 128 MiB 文件上限`);
  read(repo, ref, label);
  const fd = openSync(file, 'r');
  try {
    // 核验后可能发生同名替换或等长写入，不能把新图的格式当作旧摘要的格式。
    const header = Buffer.alloc(14);
    const size = readSync(fd, header, 0, header.length, 0);
    const after = fstatSync(fd, { bigint: true });
    if (size !== header.length || before.dev !== after.dev || before.ino !== after.ino
      || before.size !== after.size || before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs) {
      throw new WorkflowError(`${label}内容已变化`);
    }
    imageType(header);
  } finally {
    closeSync(fd);
  }
}

/** 只读已经核验摘要的正式字节，尺寸解析与预览编码都不再凭路径重开文件。 */
function formalSource(repo, ref) {
  const { bytes, sha256 } = readReferenced(repo, ref, '正式图片（最大 128 MiB）', SOURCE_LIMIT);
  return { bytes, sha256, mimeType: imageType(bytes) };
}

/** 部分解码器只识别 APNG 的默认图。动画控制块必须出现在首个图像数据块之前。 */
function animatedPng(bytes) {
  for (let offset = 8; offset + 12 <= bytes.length; offset += 12 + bytes.readUInt32BE(offset)) {
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (kind === 'acTL') return true;
    if (kind === 'IDAT' || kind === 'IEND') break;
  }
  return false;
}

/** 按正式图的显示方向等比缩小，保留透明通道。高噪声图首次编码超限时降低尺寸重试。 */
async function thumbnail(image) {
  for (const size of [2048, 1536]) {
    const bytes = await image.clone().autoOrient()
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
      .webp({ lossless: true, effort: 1 }).toBuffer();
    if (bytes.length <= TRANSFER_LIMIT) return bytes;
  }
  throw new WorkflowError('无法将正式图片预览控制在 15 MiB 以内');
}

// 送审、历史归档与逐项查看会连续请求相同图像。只缓存成功的尺寸和预览，不留原始大文件。
const previews = new Map();
let previewBytes = 0;

/** 每次使用缓存前均由 formalSource 重新检查路径和实际摘要，返修换图后旧预览无法命中。 */
async function inspectImage({ bytes, sha256, mimeType }) {
  if (previews.has(sha256)) return previews.get(sha256);
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  try {
    const image = sharp(bytes, { limitInputPixels: 100_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    const { width, height } = metadata.autoOrient;
    if (!width || !height || mimeType !== `image/${metadata.format}`) {
      throw new WorkflowError('无法读取正式图片的格式和像素尺寸');
    }
    const result = { width, height };
    if (bytes.length > TRANSFER_LIMIT) {
      if (metadata.pages > 1 || (metadata.format === 'png' && animatedPng(bytes))) {
        throw new WorkflowError('正式动图超过 15 MiB，不能仅展示首帧，请缩小动图后送审');
      }
      result.preview = await thumbnail(image);
    }
    // 异步编码期间可能已有并发请求完成，避免重复记账使缓存超限。
    if (previews.has(sha256)) return previews.get(sha256);
    const size = result.preview?.length ?? 0;
    while (previews.size >= 100 || previewBytes + size > CACHE_LIMIT) {
      const [key, oldest] = previews.entries().next().value;
      previewBytes -= oldest.preview?.length ?? 0;
      previews.delete(key);
    }
    previews.set(sha256, result);
    previewBytes += size;
    return result;
  } catch (error) {
    if (error instanceof WorkflowError) throw error;
    throw new WorkflowError('无法读取正式图片的像素尺寸或生成预览，请检查文件是否完整且不超过 1 亿像素');
  }
}

/** 普通图同步返回原字节，保留 GIF 等动图的全部帧。只有超出传输上限时需要异步解码。 */
export function readAssetImage(repo, ref) {
  const source = formalSource(repo, ref);
  if (source.bytes.length <= TRANSFER_LIMIT) {
    return { mimeType: source.mimeType, data: source.bytes.toString('base64') };
  }
  return inspectImage(source).then(({ preview }) => ({ mimeType: 'image/webp', data: preview.toString('base64') }));
}

/** 送审前逐项确认可以生成预览，串行处理限制峰值内存，卡片始终标注正式图尺寸。 */
export async function setFormalImageDimensions(repo, content) {
  for (const [index, { image }] of content.manifest.items.entries()) {
    if (image === undefined) continue;
    const { width, height } = await inspectImage(formalSource(repo, image));
    content.items[index].imageDimensions = { width, height };
  }
}
