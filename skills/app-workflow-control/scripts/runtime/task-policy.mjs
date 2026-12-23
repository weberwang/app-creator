import { PROTECTED_ACTIONS } from './constants.mjs';
import { needsVisualTarget } from './target-records.mjs';
import { WorkflowError } from './io.mjs';

/** 未选择轻量模式时采用普通流程，模式只控制编排成本，不授予执行权限。 */
export function workflowMode(work) {
  return work.workflowMode ?? 'standard';
}

/** 宿主控制会话模式。只从模块当前进度推导执行要求，不把它当成已开启的状态写入工程。 */
export function persistentModulePhase(work) {
  if (work?.stageId !== 'scene-production' || workflowMode(work) !== 'standard'
    || ['BLOCKED', 'RETURN', 'COMPLETE'].includes(work.globalState)) return;
  const phase = work.visual?.stage ?? work.moduleStage;
  if (['V1', 'V2', 'V3'].includes(phase)) return phase;
}

/** 只为阶段 5 的正式视觉工作项提供字体指引，返修时可独立引用，不改变推进或送审权限。 */
export function moduleFontInstruction(work) {
  if (work.stageId !== 'scene-production' || !work.visual || work.visual.designIntent === 'proposal'
    || ['BLOCKED', 'COMPLETE'].includes(work.globalState)) return '';
  return '涉及可见文字时，须按工坊字体规范 skills/app-asset-workflow/references/font-production.md#阶段交接 '
    + '复用已确认的文字样式，按本栈规则绑定字体或文字图片，从正式节点核对实际资源、缺字、回退和排版。';
}

/** 先按决定归属划分变更，防止把模块新增细节回填到已签署的上游材料。 */
export const moduleChangeBoundary = '模块内新增或修改留在阶段 5，沿用阶段 1–4 的有效决定，不回写冻结原稿。'
  + '独立道具、任务等机制优先用 new-module 新建业务模块，新增共享实体用 shared-new 随 V1 确认。'
  + '用 assess-change 的 changes 合并评估，L0 修复和 L1 细化保留方案，L2 集中确认模块差异，只有 L3 上游冲突才复核相关决定。';

/** 控制器与工坊续作沿用同一提醒，恢复时以当前阶段为准，不重复索取已生效的确认。 */
export function persistentModuleInstruction(work) {
  const phase = persistentModulePhase(work);
  if (!phase) return '';
  const start = '阶段 5 ' + phase + ' 使用 Codex 持续模式。仅开始或恢复执行时，若未开启，提示用户用 /persistent 或 ∞ 开启，同一会话只提醒一次。客户端不支持时说明限制。';
  // 仅交付设计提案的任务在 V2 结束，不能按正式模块要求自动进入工程实现。
  if (work.visual?.designIntent === 'proposal') return start + '按设计提案范围推进，交付 V2 后停止。';
  const design = needsVisualTarget(work);
  return start + moduleChangeBoundary + ({
    V1: '持续设计并送审，核对所有适用的人工确认后才能进入 V2。'
      + (design ? 'V2.1 新稿须先整批人工确认，' : '') + '随后连续推进至 V4 人工验收。',
    V2: (design ? '新设计稿须停在 V2.1 等待整批人工确认。已确认后' : '') + '按组生产并接续 V3 实现与验证，不逐组索取确认。',
    V3: '持续实现、验证、修复并复验，进入 V4 后停止自主推进，等待人工验收。',
  })[phase] + moduleFontInstruction(work);
}

/** 轻量任务必须是单个本地工程工作项，保留完整的范围门、质量门和真实执行证据。 */
export function assertWorkflowPolicy(work, pack = null) {
  const mode = workflowMode(work);
  if (!['light', 'standard'].includes(mode)) throw new WorkflowError('workflowMode 必须是 light 或 standard');
  if (mode !== 'light') return;
  if (!['FOUNDATION', 'MODULE'].includes(work.workItemType) || work.visual || work.visualBaselineRequired) {
    throw new WorkflowError('light 仅适用于无视觉生产的 FOUNDATION/MODULE 本地任务');
  }
  if (Array.isArray(work.action?.effects) && work.action.effects.some((effect) => PROTECTED_ACTIONS.has(effect))) {
    throw new WorkflowError('light 不适用于发布、设备或其他受保护外部动作');
  }
  if (pack && (pack.executionUnits.length !== 1 || pack.executionUnits.some((unit) => unit.parallelGroup || unit.dependsOn?.length))) {
    throw new WorkflowError('light 只能包含一个独立执行单元，不接受并行或跨单元依赖');
  }
}
