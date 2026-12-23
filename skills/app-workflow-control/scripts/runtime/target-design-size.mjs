import { checkGenerationSize } from '../../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { WorkflowError } from './io.mjs';
import { requireEqual, targetPng } from './target-records.mjs';

/** 只接受已通过 PNG 结构、摘要和像素上限检查的原稿字节。设备与直接设计不能被生图声明降级。 */
export function designMappingFromPng(bytes, brief, inputs, label) {
  const actual = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  const issues = [];
  const mapping = checkGenerationSize(inputs, actual, issues, {
    viewport: brief.viewport, exact: brief.sizePolicy === 'exact' || brief.method === 'figma-direct',
  });
  if (issues.length || !mapping) throw new WorkflowError(label + ' 视口尺寸校验失败：' + issues.join('；'));
  return mapping;
}

/** 复用、扩关和 V4 读图仍须核实原件与已经确认的映射，不能仅凭清单中的宽高放行。 */
export function verifiedMasterPng(repo, ref, label, target) {
  const bytes = targetPng(repo, ref, label);
  const mapping = designMappingFromPng(bytes, target, undefined, label);
  requireEqual(target.designMapping, mapping, label + ' 已确认的视口映射');
  return bytes;
}
