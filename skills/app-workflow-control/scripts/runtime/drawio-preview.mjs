import { createHash } from 'node:crypto';

/** V1 设计图可附带方案和报告，只有 drawio 参与预览来源的比对。 */
export function drawioSources(item) {
  return (item.artifacts ?? []).filter((ref) => /\.drawio$/iu.test(ref?.path));
}

/** 只忽略文末 XML 空白字节，不解码文本，也不改动标签、正文和内部换行。 */
export function drawioContentHash(bytes, prefix) {
  let end = bytes.length;
  while (end && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[end - 1])) end -= 1;
  // 流式读取遇到整块空白时沿用上次结果。随后若还有正文，完整前缀会将这些空白重新计入。
  if (!end) return;
  return (prefix?.copy() ?? createHash('sha256')).update(bytes.subarray(0, end)).digest('hex');
}
