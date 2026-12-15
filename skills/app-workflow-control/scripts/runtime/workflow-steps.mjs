import { TRANSITIONS } from './constants.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { WorkflowError } from './io.mjs';

/** 恢复指引与实际迁移使用同一组前置门，不能提示跳过被清除的事实。 */
export function transitionGates(to) {
  // 工坊可在 INTAKE 提前重置，恢复到方案或审阅时也要补齐尚未经过的上游门。
  return { BASELINE: ['F0'], PROPOSAL: ['F0', 'F1'], REVIEW: ['F0', 'F1', 'F2'] }[to] ?? [];
}

/** 绑定只在新轮次冻结计划前更新。执行中和已有发布事实的任务不允许直接替换上游。 */
export function canRebindUpstream(work) {
  return work.workItemType !== 'PROJECT' && work.releaseIntent !== 'prepare'
    && ['INTAKE', 'RETURN'].includes(work.globalState) && !work.planningRef && !work.implementationPackageRef && !work.evidenceRef;
}

/** 同一提示供状态检查与命令拒绝使用，实际发布的状态只能沿用原回执。 */
export function rebindInstruction(work) {
  if (work.releaseIntent === 'publish' && (['RELEASING', 'COMPLETE'].includes(work.globalState) || work.blockedRecord?.returnState === 'RELEASING')) {
    return '已开始或已完成的发布不得重绑，请核对原动作和平台回执';
  }
  return canRebindUpstream(work) ? '确认上游已完成后执行 rebind-upstream --reason，重新核对 F0–F2'
    : '请先在工坊重置受影响的工作项，再在冻结新计划前执行 rebind-upstream --reason';
}

/** 阻断和返工各自只有一个合法恢复点，不展示共享状态图中的其他分支。 */
export function recoveryInstruction(work) {
  const returning = work.globalState === 'RETURN';
  const record = returning ? work.returnRecord : work.blockedRecord;
  const missing = returning ? transitionGates(record.returnState).filter((gate) => work.gateStatus[gate] !== 'PASS') : [];
  const assessment = missing.length ? '先用 reassess --spec 补交 ' + missing.join('、') + ' 的复核结论，再' : '';
  const note = record.returnState === 'RELEASING' ? '先核实平台是否已执行原动作及原回执，不得重复发布。' : '';
  return note + assessment + '解决' + (returning ? '返工' : '阻断') + '原因后提供 --return-resolution 并恢复 ' + record.returnState;
}

/** 视觉设计使用相邻阶段推进。V4 验收通过后仍有独立的 V5 运行闭环。 */
export function visualHandoff(work) {
  const stage = work.visual?.stage;
  if (!stage) return;
  if (work.globalState === 'PASSED' && stage === 'V4') return '复核资源验收后执行 visual-stage --to V5，进入运行实现与验收。';
  if (!['PROPOSAL', 'REVIEW'].includes(work.globalState) && !(stage === 'V1' && work.globalState === 'PASSED')) return;
  if (stage === 'V1') return '确认模块方案和适用的实体审阅后执行 visual-stage --to V2。';
  if (stage === 'V2') return isDesignProposal(work)
    ? '确认设计提案后执行 transition --to COMPLETE，交付 V2 提案。'
    : '送审并确认 V2 模块稿后执行 visual-stage --to V3。';
  if (stage === 'V3') return '完成 V3 拆解与布局的适用审阅后执行 visual-stage --to V4。';
}

/** 将共用状态图收窄到本工作项的真实动作，供迁移与只读指引同时使用。 */
export function assertApplicableTransition(work, to) {
  const stage = work.visual?.stage;
  if (['V2', 'V3'].includes(stage) && ['IMPLEMENTING', 'VALIDATING'].includes(to)) {
    throw new WorkflowError('V2/V3 完成设计与拆解，请按 visual-stage 相邻推进');
  }
  if (stage && stage !== 'V5' && !isDesignProposal(work) && ['INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'COMPLETE'].includes(to)) {
    throw new WorkflowError('集成或最终关闭前，可见 PAGE/SCENE/DISPLAY_LAYER 必须到达 V5');
  }
  if (['RELEASE_APPROVAL_REQUIRED', 'RELEASING'].includes(to) && (work.workItemType !== 'RELEASE' || work.releaseIntent !== 'publish')) {
    throw new WorkflowError('只有实际发布工作项可以进入发布批准或发布中状态');
  }
}

/** 仅列出当前可用的普通迁移。执行、发布和恢复需要专项指引。 */
export function nextTransitions(work, activeBatch) {
  return (TRANSITIONS[work.globalState] ?? []).filter((to) => {
    if (['IMPLEMENTING', 'RELEASING', 'RETURN', 'BLOCKED'].includes(to)) return false;
    if (to === 'VALIDATING' && (work.globalState !== 'IMPLEMENTING' || activeBatch?.length)) return false;
    if (work.releaseIntent === 'publish' && to === 'COMPLETE' && work.globalState !== 'RELEASING') return false;
    try { assertApplicableTransition(work, to); }
    catch (error) { if (error instanceof WorkflowError) return false; throw error; }
    return true;
  });
}
