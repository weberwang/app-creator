import { WorkflowError } from './io.mjs';

/** 同一次变更按六个方面判断，避免把只换文案、颜色、素材或动效的变化当作纯实现。 */
export const DISPLAY_CHECKS = Object.freeze(['layout', 'size', 'position', 'input', 'adaptation', 'appearance']);

/** 仅调整不可见的命中规则可沿用原图。可见反馈变化另列 appearance。 */
export function changesDisplay(assessment) {
  return Boolean(assessment?.display?.adjust.some(key => key !== 'input'));
}

/** 工程计划、分组修订共用一份显示评估。两组清单互斥、合起来须覆盖全部检查项。 */
export function assertDisplayAssessment(assessment, required) {
  const display = assessment?.display;
  const reason = assessment?.noDisplayReason;
  if (display === undefined) {
    if (required) throw new WorkflowError('涉及显示或宿主，须先在 display 评估布局、尺寸、位置、输入、适配和可见内容与外观');
    if (typeof reason !== 'string' || !reason.trim()) throw new WorkflowError('无显示影响时须用 noDisplayReason 说明依据');
    return;
  }
  if (reason !== undefined) throw new WorkflowError('display 与 noDisplayReason 不能同时声明');
  if (!display || typeof display !== 'object' || Array.isArray(display)
    || Object.keys(display).some(key => !['adjust', 'verify', 'reason'].includes(key))
    || !Array.isArray(display.adjust) || !Array.isArray(display.verify)
    || typeof display.reason !== 'string' || !display.reason.trim()) {
    throw new WorkflowError('display 须列明需调整的 adjust、保持并复验的 verify 和依据 reason');
  }
  const entries = [...display.adjust, ...display.verify];
  const checks = new Set(entries);
  if (entries.length !== DISPLAY_CHECKS.length || !DISPLAY_CHECKS.every(key => checks.has(key))) {
    throw new WorkflowError('display.adjust 与 display.verify 必须不重复地覆盖 ' + DISPLAY_CHECKS.join('、'));
  }
}
