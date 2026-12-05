import { atomicWriteJson, WorkflowError } from './io.mjs';
import { STAGES, STAGE_LABELS, VISUAL_STAGES } from './constants.mjs';
import { isGameProject, planGameProjectReturn } from './game-project.mjs';
import { planReturn, commitReturn } from './workflow-return.mjs';

/** 返回当前工作项实际支持的阶段，其他工作项各自处理自己的回退。 */
export function resetTargets(work) {
  if (!work || work.workItemType === 'RELEASE' || work.globalState === 'RETURN' || work.globalState === 'RELEASING') return [];
  if (work.visual && work.stageId === 'scene-production') {
    const index = VISUAL_STAGES.indexOf(work.visual.stage);
    return VISUAL_STAGES.slice(0, index + 1).map((id) => ({ id, label: `阶段 5 · ${id}` }));
  }
  if (isGameProject(work)) {
    const index = STAGES.indexOf(work.stageId);
    if (index < 0 || index > 2) return [];
    return STAGES.slice(0, index + 1).map((id, number) => ({ id, label: `阶段 ${number + 1} · ${STAGE_LABELS[id]}` }));
  }
  const index = STAGES.indexOf(work.stageId);
  return index < 0 ? [] : [{ id: work.stageId, label: `阶段 ${index + 1} · ${STAGE_LABELS[work.stageId]}` }];
}

/** 只计算重置后的工作项与阶段范围，预览不会改写控制记录。 */
export function planWorkshopReset(repo, workItemPath, work, targetStage, reason) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 4000) throw new WorkflowError('请填写重置原因');
  const targets = resetTargets(work);
  const targetIndex = targets.findIndex(({ id }) => id === targetStage);
  if (targetIndex < 0) throw new WorkflowError('当前工作项不能重置到所选阶段');
  const affectedStages = targets.slice(targetIndex).map(({ id }) => id);
  if (isGameProject(work)) {
    return { nextWork: planGameProjectReturn(work, STAGES.indexOf(targetStage) + 1, reason.trim()), affectedStages };
  }
  const scope = work.visual ? `visual:${targetStage}` : `stage:${targetStage}`;
  const plan = planReturn({ repo, workItem: workItemPath, work, from: work.globalState,
    args: { reason: reason.trim(), 'affected-scope': scope } });
  return { ...plan, affectedStages };
}

/** 调用方持有工作项锁并复核预览后，按原控制器合同保存结果。 */
export async function commitWorkshopReset(repo, workItemPath, plan) {
  if (isGameProject(plan.nextWork)) {
    await atomicWriteJson(repo, workItemPath, plan.nextWork);
    return;
  }
  await commitReturn(repo, workItemPath, plan);
}
