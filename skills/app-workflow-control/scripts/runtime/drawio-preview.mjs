/** V1 设计图可附带方案和报告，只有 drawio 参与预览来源的比对。 */
export function drawioSources(item) {
  return (item.artifacts ?? []).filter((ref) => /\.drawio$/iu.test(ref?.path));
}
