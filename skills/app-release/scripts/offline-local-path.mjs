/** 对离线检查的本地路径逐级核对，避免跟随网络重解析点。 */
import { lstatSync } from 'node:fs';
import { parse, resolve, sep } from 'node:path';

/** 接受本地路径并拒绝 UNC、设备命名空间及任何目录重解析链接。 */
export function offlineLocalPath(input, base = process.cwd()) {
  if (typeof input !== 'string' || !input) throw new Error('必须提供本地路径');
  // 在解析与文件访问之前识别两种斜杠形式，避免 UNC 触发远端连接。
  const forbidden = (value) => /^[\\/]{2}/.test(value) || /^[\\/](?:\?\?|device)[\\/]/i.test(value);
  if (forbidden(input) || forbidden(base)) throw new Error(`离线检查拒绝网络或设备路径：${input}`);
  const absolute = resolve(base, input);
  if (forbidden(absolute)) throw new Error(`离线检查拒绝网络或设备路径：${input}`);
  const root = parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
    current = resolve(current, part);
    if (lstatSync(current).isSymbolicLink()) throw new Error(`离线检查拒绝符号链接或重解析点：${current}`);
  }
  return absolute;
}
