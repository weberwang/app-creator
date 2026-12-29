import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { WorkflowError } from './io.mjs';
import loadDependency from '../../../app-skill-runtime/dependencies.cjs';

/** 解码只缓存技术属性，文件状态用于进程内失效判断，不写入审批和证据。 */
const decoded = new Map();

/** 同路径覆盖或原子替换后须重新解码，避免误用上一张图的尺寸。 */
function unchanged(a, b) {
  return a && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** 复用通过检查的解码结果，始终先由调用方核对项目边界及当前引用。 */
export function inspectImageFile(path, label) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || !stat.size) throw new WorkflowError(label + '不是非空的普通文件');
  const saved = decoded.get(path);
  if (unchanged(saved?.stat, stat)) return saved.info;
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), path], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  if (result.status !== 0 || result.error) throw new WorkflowError(label + '解码失败：' + (result.error?.message ?? result.stderr));
  if (!unchanged(stat, lstatSync(path, { bigint: true }))) throw new WorkflowError(label + '在读取期间已变化');
  let info;
  try { info = Object.freeze(JSON.parse(result.stdout)); } catch { throw new WorkflowError(label + '解码结果无效'); }
  if (decoded.size >= 128) decoded.delete(decoded.keys().next().value);
  decoded.set(path, { stat, info });
  return info;
}

/** 独立进程解码正式图片，只检查文件技术属性，不判断画面或风格。 */
async function inspect() {
  const sharp = loadDependency('sharp');
  const composite = process.argv[2] === '--loading-composite';
  // 合成稿使用本次读取的字节，避免校验过程中原路径被替换。
  const image = sharp(composite ? readFileSync(0) : process.argv[2], { animated: true, limitInputPixels: 100000000 });
  const metadata = await image.metadata();
  // 检查所有解码帧的实际透明度，允许不透明的 RGBA。无透明通道也完整解码，防止损坏的数据段通过。
  if (composite && metadata.hasAlpha) image.extractChannel('alpha');
  const pixels = await image.raw().toBuffer();
  if (composite) {
    const valid = !metadata.hasAlpha || pixels.every(value => value === 255);
    process.stdout.write(JSON.stringify({ valid }));
    return;
  }
  process.stdout.write(JSON.stringify({ width: metadata.width, height: metadata.pageHeight ?? metadata.height, pages: metadata.pages ?? 1, format: metadata.format, hasAlpha: metadata.hasAlpha }));
}

if (isDirectEntry(import.meta.url)) inspect().catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });
