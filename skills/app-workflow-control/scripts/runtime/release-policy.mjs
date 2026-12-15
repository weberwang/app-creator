import { createHash } from 'node:crypto';
import { WorkflowError } from './io.mjs';

/** 暂停时固定动作、批准与准备材料的身份。平台回执可随后追加到原证据清单。 */
export function releaseIdentity(work) {
  const { action, finalIntegrationRef, implementationPackageRef, evidenceRef } = work;
  const approval = action?.approval;
  return createHash('sha256').update(JSON.stringify([
    work.projectId, work.workItemId, work.stack, work.stageId, work.releaseIntent,
    action?.actionId, action?.target, action?.effects, approval?.userMessageRef,
    finalIntegrationRef?.path, finalIntegrationRef?.sha256, work.evidenceRoot, evidenceRef?.path, implementationPackageRef?.path,
  ])).digest('hex');
}

/** 限制 RELEASE 意图与全局状态的组合，不改变共享迁移图。 */
export function assertReleaseTransition(work, { from, to, recoveryState } = {}) {
  if (work?.workItemType !== 'RELEASE') return to;
  if (!['prepare', 'publish'].includes(work.releaseIntent)) {
    throw new WorkflowError('RELEASE 工作项必须明确 releaseIntent=prepare|publish');
  }

  const requestedFrom = from ?? work.globalState;
  const effectiveFrom = requestedFrom === 'BLOCKED'
    ? recoveryState ?? work.blockedRecord?.returnState
    : requestedFrom;

  if (effectiveFrom === 'RELEASING') {
    if (to === 'RETURN') throw new WorkflowError('实际发布已经开始，暂停期间也不能通过 RETURN 回滚发布状态');
    if (requestedFrom === 'BLOCKED' && to === 'RELEASING' && work.blockedRecord?.releaseIdentity !== releaseIdentity(work)) {
      throw new WorkflowError('暂停期间发布动作、批准或证据来源已变化，请核实原发布记录');
    }
  }

  if (work.releaseIntent === 'prepare') {
    if (work.action?.effects?.includes('publish')) {
      throw new WorkflowError('releaseIntent=prepare 禁止包含 publish 动作');
    }
    if (['RELEASE_APPROVAL_REQUIRED', 'RELEASING'].includes(effectiveFrom) ||
        to === 'RELEASE_APPROVAL_REQUIRED' || to === 'RELEASING') {
      throw new WorkflowError('releaseIntent=prepare 不允许进入发布批准或发布中状态');
    }
    if (to === 'COMPLETE' && !['PASSED', 'INTEGRATING'].includes(effectiveFrom)) {
      throw new WorkflowError('准备完成只能从 PASSED 或 INTEGRATING 关闭');
    }
    return to;
  }

  if (to === 'COMPLETE' && effectiveFrom !== 'RELEASING') {
    throw new WorkflowError('releaseIntent=publish 只能从 RELEASING 进入 COMPLETE');
  }
  return to;
}
