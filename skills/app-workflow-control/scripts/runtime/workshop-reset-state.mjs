import { atomicWriteJson, WorkflowError } from './io.mjs';
import { STAGES, STAGE_LABELS, VISUAL_STAGES } from './constants.mjs';
import { isGameProject, planGameProjectReturn } from './game-project.mjs';
import { currentProductReview } from './product-stage-gates.mjs';
import { captureProjectBaseline } from './project-baseline-reuse.mjs';
import { planReturn, commitReturn } from './workflow-return.mjs';
import { reopenChanges } from './module-change-history.mjs';

/** 平台导出和准备允许重新验证，实际发布开始后不得回滚外部事实。 */
export function releaseResetBlocked(work) {
  return work.globalState === 'RELEASING' || work.blockedRecord?.returnState === 'RELEASING'
    || (work.workItemType === 'RELEASE' && (work.stageId !== 'release'
      || (work.releaseIntent === 'publish' && work.globalState === 'COMPLETE')));
}

/** 返回当前工作项实际支持的阶段，其他工作项各自处理自己的回退。 */
export function resetTargets(work) {
  if (!work || releaseResetBlocked(work)) return [];
  if ((work.visual || work.moduleStage) && work.stageId === 'scene-production') {
    const index = VISUAL_STAGES.indexOf(work.visual?.stage ?? work.moduleStage);
    return VISUAL_STAGES.slice(0, index + 1).map((id) => ({ id, label: `阶段 5 · ${id}` }));
  }
  if (work.workItemType === 'PROJECT') {
    const index = STAGES.indexOf(work.stageId);
    if (index < 0 || index > 2) return [];
    // 非游戏项目可从指定阶段开始，不能把未登记的上游阶段列为重置目标。
    return STAGES.slice(0, index + 1)
      .filter((id) => isGameProject(work) || id === work.stageId || currentProductReview(work, id))
      .map((id) => ({ id, label: `阶段 ${STAGES.indexOf(id) + 1} · ${STAGE_LABELS[id]}` }));
  }
  const index = STAGES.indexOf(work.stageId);
  return index < 0 ? [] : [{ id: work.stageId, label: `阶段 ${index + 1} · ${STAGE_LABELS[work.stageId]}` }];
}

/** 只计算重置后的工作项与阶段范围，预览不会改写控制记录。 */
export function planWorkshopReset(repo, workItemPath, work, targetStage, reason, { hud = false } = {}) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 4000) throw new WorkflowError('请填写重置原因');
  const targets = resetTargets(work);
  const targetIndex = targets.findIndex(({ id }) => id === targetStage);
  if (targetIndex < 0) throw new WorkflowError('当前工作项不能重置到所选阶段');
  // 重置定稿会清空本轮执行证据，必须将 V3 验证一起纳入回退范围。
  const affectedStages = targets.slice(targetStage === 'V4' ? targetIndex - 1 : targetIndex).map(({ id }) => id);
  if (isGameProject(work)) {
    return { nextWork: planGameProjectReturn(repo, work, STAGES.indexOf(targetStage) + 1, reason.trim()), affectedStages };
  }
  if (work.workItemType === 'PROJECT') {
    // 项目卡片以工作项版本区分轮次。追加失效范围，保留原确认记录供追溯。
    const nextWork = structuredClone(work);
    delete nextWork.blockedRecord;
    delete nextWork.returnRecord;
    nextWork.stageId = targetStage;
    nextWork.globalState = 'INTAKE';
    nextWork.revision += 1;
    nextWork.transitionHistory ??= [];
    nextWork.transitionHistory.push({ from: work.globalState, to: 'INTAKE', revision: nextWork.revision,
      resetProductStages: affectedStages, reason: reason.trim(), baselineBeforeReset: captureProjectBaseline(repo, work) });
    return { nextWork, affectedStages };
  }
  const scope = hud ? 'hud:' + targetStage : work.visual || work.moduleStage ? `visual:${targetStage}` : `stage:${targetStage}`;
  const plan = planReturn({ repo, workItem: workItemPath, work, from: work.globalState,
    args: { reason: reason.trim(), 'affected-scope': scope } });
  reopenChanges(plan.nextWork, work);
  return { ...plan, affectedStages };
}

/** 调用方持有工作项锁并复核预览后，按原控制器合同保存结果。 */
export async function commitWorkshopReset(repo, workItemPath, plan) {
  if (plan.nextWork.workItemType === 'PROJECT') {
    await atomicWriteJson(repo, workItemPath, plan.nextWork);
    return;
  }
  await commitReturn(repo, workItemPath, plan);
}
