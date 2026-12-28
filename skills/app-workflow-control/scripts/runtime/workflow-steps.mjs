import { needsGraybox } from './game-graybox.mjs';
import { TRANSITIONS } from './constants.mjs';
import { canFreezeIncrement, engineeringIncrement } from './module-increment.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { needsVisualTarget } from './target-records.mjs';
import { moduleFontInstruction } from './task-policy.mjs';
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
  // 返工只能走原恢复点，影响评估并入同一条指令，避免状态页把它显示为另一条恢复路径。
  const impact = returning ? '修改前先评估影响范围，核对同步修改与仅复验的部分。涉及显示时检查宿主、布局、尺寸、位置、输入、适配和外观。增改正式显示物体须先出设计稿并确认，游戏 V1 灰盒占位可直接调整。'
    + moduleFontInstruction(work) : '';
  return note + impact + assessment + '解决' + (returning ? '返工' : '阻断') + '原因后提供 --return-resolution 并恢复 ' + record.returnState;
}

/** 显示变更在生产前确认设计，原样沿用的对象不重复送审。 */
export function visualHandoff(work, repo) {
  const stage = work.visual?.stage ?? work.moduleStage;
  if (!stage) return;
  if (repo && stage === 'V4' && work.globalState === 'VALIDATING' && engineeringIncrement(repo, work)) {
    return '本轮增量复用有效设计。执行 transition --to PASSED 核验工程结果，无需生成 V4 人工决定。';
  }
  if (work.globalState === 'VALIDATING') {
    if (stage === 'V3') return '核对运行验证后执行 visual-stage --to V4，交付实际体验。';
    if (stage === 'V4') return '在工坊输出当前版本的 runtime-acceptance 审阅卡，等待用户确认。有修改先执行 assess-change --spec 评估本轮 changes，按分流结果执行 revise-module --spec，确认后执行 transition --to PASSED --decision <决定路径>。';
  }
  if (!['PROPOSAL', 'REVIEW'].includes(work.globalState)) return;
  if (stage === 'V1' && isDesignProposal(work)) return '完成 V0 需求与生产分析，绑定 visual.modulePlanRef，核对视觉调研后执行 visual-stage --to V2，仅交付设计提案。';
  if (repo && stage === 'V1' && canFreezeIncrement(repo, work)) return '完成本批 V0，补齐本批增量方案和验收，执行 visual-stage --to V2 自动冻结，不附人工决定。';
  if (stage === 'V1' && needsGraybox(repo, work)) return '完成 V0 和完整方案后执行 graybox-checklist，跨模块集成并实测首版完整循环，补齐全部缺口后用 module-plan 送审。只有明确试玩通过或授权跳过才执行 visual-stage --to V2 --decision <决定路径>。';
  if (stage === 'V1') return '完成 V0 后在工坊输出 module-plan 审阅卡，等待用户确认模块方案后执行 visual-stage --to V2 --decision <决定路径>。';
  if (stage === 'V2') return isDesignProposal(work)
    ? '确认设计提案后执行 transition --to COMPLETE，交付 V2 提案。'
    : needsVisualTarget(work)
      ? 'V2.1 完整效果图及必要差异稿须整批人工确认，确认后依次完成 V2.2 拆解与布局推理、V2.3 独立素材、V2.4 组合预览、V2.5 冻结，仅用冻结分组执行 visual-stage --to V3。'
      : work.visual?.designRoute === 'world-3d'
        ? '先提交覆盖本轮范围的三维机位设计稿 worldViews，用户确认后制作并用 visual-stage --to V3 --groups <生产分组路径> 交接。'
        : '无显示变化时完成组件分组后执行 visual-stage --to V3 --groups <生产分组路径>。新增或修改显示物体须先在所属显示工作项出设计稿。';
}

/** 工程实施只在 V3 进入，V4 复用同一轮机器证据，不得直接越过最终审阅。 */
export function assertApplicableTransition(work, to) {
  const stage = work.visual?.stage ?? work.moduleStage;
  if (stage && work.globalState !== 'BLOCKED' && stage !== 'V3' && ['IMPLEMENTING', 'VALIDATING'].includes(to)) {
    throw new WorkflowError('正式实施包仅在 V3 执行与验证，V1 灰盒在方案阶段制作并实测，请按 visual-stage 相邻推进');
  }
  if (stage && stage !== 'V4' && !isDesignProposal(work) && ['PASSED', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'COMPLETE'].includes(to)) {
    throw new WorkflowError('模块通过、集成或最终关闭前必须到达 V4 审阅与定稿');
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
