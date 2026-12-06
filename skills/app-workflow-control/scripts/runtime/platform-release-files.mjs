import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { extname } from 'node:path';
import { repoPath, WorkflowError } from './io.mjs';

const READ_CHUNK = 256 * 1024;
const IMAGE_LIMIT = 32 * 1024 * 1024;
const INLINE_LIMIT = 64 * 1024;

/** 只引用项目内普通文件。大包逐块摘要，并拒绝读取中途发生变化的文件。 */
export function releaseFile(repo, path, { format = false } = {}) {
  const target = repoPath(repo, path, '项目文件');
  const info = lstatSync(target.absolute, { throwIfNoEntry: false });
  if (!info?.isFile() || !info.size) throw new WorkflowError('文件不存在、为空或不是普通文件');
  const descriptor = openSync(target.absolute, 'r');
  try {
    const opened = fstatSync(descriptor);
    if (!sameFile(info, opened)) throw new WorkflowError('文件已变化，请重新回填');
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(READ_CHUNK);
    let offset = 0;
    while (offset < info.size) {
      const length = readSync(descriptor, chunk, 0, Math.min(info.size - offset, chunk.length), offset);
      if (!length) throw new WorkflowError('读取期间文件已变化');
      const bytes = chunk.subarray(0, length);
      if (offset === 0 && format) checkArtifactFormat(bytes, target.relative);
      hash.update(bytes);
      offset += length;
    }
    if (!sameFile(info, fstatSync(descriptor))) throw new WorkflowError('读取期间文件已变化');
    return { path: target.relative, sha256: hash.digest('hex'), bytes: info.size, modified: info.mtimeMs, changed: info.ctimeMs };
  } finally {
    closeSync(descriptor);
  }
}

/** 核对打开的文件身份及当前版本，避免路径重绑或读到一半被重写。 */
function sameFile(left, right) {
  return left.ino === right.ino && left.dev === right.dev && left.size === right.size
    && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

/** 只核对支持类型的实际文件标识。完整渠道结构和可运行性仍由本栈回读。 */
function checkArtifactFormat(bytes, path) {
  const extension = extname(path).slice(1).toLowerCase();
  const header = bytes.subarray(0, 4);
  const valid = ['zip', 'aab', 'apk', 'ipa'].includes(extension) ? header.equals(Buffer.from('504b0304', 'hex'))
    : extension === 'exe' ? bytes.subarray(0, 2).toString() === 'MZ'
      : extension === 'pkg' ? header.toString() === 'xar!'
        : extension === 'x86_64' && header.equals(Buffer.from('7f454c46', 'hex'));
  if (!valid) throw new WorkflowError('导出文件的实际格式与扩展名不匹配');
}

/** 解码图片后生成小预览，实际来源与材料有效性始终绑定原件摘要。 */
export async function releaseImage(repo, path) {
  const ref = releaseFile(repo, path);
  if (ref.bytes > IMAGE_LIMIT) throw new WorkflowError('图片超过平台卡片可读取的大小');
  const file = repoPath(repo, ref.path).absolute;
  const source = readFileSync(file);
  if (createHash('sha256').update(source).digest('hex') !== ref.sha256) throw new WorkflowError('文件已变化，请重新回填');
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  try {
    const image = sharp(source, { limitInputPixels: 40_000_000, failOn: 'error' });
    const { format } = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('unsupported');
    const thumb = await image.rotate().resize({ width: 420, height: 420, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 65 }).toBuffer();
    const preview = source.length <= INLINE_LIMIT ? `data:image/${format};base64,${source.toString('base64')}`
      : thumb.length <= INLINE_LIMIT ? `data:image/webp;base64,${thumb.toString('base64')}` : '';
    return { ...ref, ...(preview && { preview }) };
  } catch { throw new WorkflowError('图片无法解码或格式不受支持，请提供有效 PNG、JPEG 或 WebP'); }
}

/** 常规浏览检查实际文件状态，关键导出和结果确认可重新验证内容摘要。 */
export function releaseFileCurrent(repo, ref, verifyHash = false) {
  try {
    const info = lstatSync(repoPath(repo, ref.path).absolute);
    return info.isFile() && info.size === ref.bytes && info.mtimeMs === ref.modified && info.ctimeMs === ref.changed
      && (!verifyHash || releaseFile(repo, ref.path).sha256 === ref.sha256);
  } catch { return false; }
}
