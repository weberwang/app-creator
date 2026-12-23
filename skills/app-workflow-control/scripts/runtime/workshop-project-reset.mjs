import { retainedReviewStages } from './project-review-revision.mjs';
import { STAGES } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { GDD_FINAL_REVIEW, productFinalSections } from './product-spec-review.mjs';
import { currentProductReview } from './product-stage-gates.mjs';
import { planProjectSlotWrites } from './project-review-card.mjs';
import { planWorkshopReset } from './workshop-reset-state.mjs';

/** 只沿正式依赖传播，产品文档中同级独立分组不互相作废。 */
function dependsOnReview(row, selected) {
  if (row.id === selected.id) return true;
  const stage = STAGES.indexOf(row.phaseId);
  const target = STAGES.indexOf(selected.phaseId);
  if (stage !== target) {
    // 跨阶段先保留有效确认，进入对应阶段时核对正文、技术路线、全局实体和新的前置依据。待审令牌仍随旧轮次失效。
    if (row.decision === 'APPROVED' && !row.sourceChanged) return false;
    return stage > target && stage <= 2;
  }
  if (stage === 0) return !selected.kind && row.kind === 'critical-decisions';
  if (stage !== 1) return false;
  if (selected.kind === 'monetization') return true;
  // 视角位于定位和玩法之间。调整镜头不撤销产品定位与盈利选择。
  if (selected.kind === 'gdd-positioning' && !selected.cameraExemption
    && ['game-camera', 'gdd-game-loop'].includes(row.kind)) return true;
  if (selected.kind === 'game-camera') return ['gdd-game-loop', GDD_FINAL_REVIEW, 'core-loop'].includes(row.kind);
  // 核心循环依赖 GDD 定稿，定稿又引用全部前置分组的真实决定。
  const final = row.kind === 'core-loop' ? GDD_FINAL_REVIEW : row.kind;
  return final === selected.kind || Object.hasOwn(productFinalSections(final) ?? {}, selected.kind);
}

/** 计划单个项目审阅的回退和活动表更新，写入和历史登记统一由确认流程负责。 */
export function planProjectReviewReset(repo, workItemPath, work, rows, selected, reason) {
  const current = rows.find(({ id }) => id === selected?.id);
  if (work.workItemType !== 'PROJECT' || !current || current.fingerprint !== selected.fingerprint
    || !STAGES.slice(0, 3).includes(current.phaseId) || !['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(current.decision)) {
    throw new WorkflowError('当前项目审阅没有可重置的决定，请刷新工坊');
  }
  const affectedIds = rows.filter((row) => dependsOnReview(row, current)).map(({ id }) => id);
  let nextWork = work;
  if (work.stageId !== current.phaseId || work.globalState === 'COMPLETE') {
    const plan = planWorkshopReset(repo, workItemPath, work, current.phaseId, reason);
    nextWork = plan.nextWork;
    // 返回已完成的阶段时复用重审入口保留后续稿件，并等待新的上游依据后才允许重新提交。
    nextWork.transitionHistory ??= [];
    // 已完成的游戏项目回退时已写入本轮基线，复用该条记录，避免第二条回退遮住原依据。
    if (nextWork.globalState === 'RETURN' && nextWork.transitionHistory.at(-1)?.revision !== nextWork.revision) {
      nextWork.transitionHistory.push({ from: work.globalState, to: 'RETURN', revision: nextWork.revision, reason });
    }
    const transition = nextWork.transitionHistory.at(-1);
    transition.recheckStage = current.phaseId;
    transition.resetProductStages = plan.affectedStages.filter((id) => currentProductReview(work, id)
      || work.gameStageRefs?.[STAGES.indexOf(id) + 1] || rows.some((row) => row.phaseId === id));
    transition.retainedReviewStages = retainedReviewStages(transition, rows);
  }
  const writes = planProjectSlotWrites(repo, workItemPath, work, rows, new Set(affectedIds),
    nextWork === work ? undefined : nextWork, current);
  return { nextWork, affectedIds, writes };
}

/** 沿用回退前的风格目录，只清除全局风格决定，后续视觉稿和冻结引用由依赖计划处理。 */
export function planStyleReviewReset(repo, workItemPath, work, selected) {
  if (work.workItemType !== 'FOUNDATION' || selected?.kind !== 'global-style' || selected.phaseId !== STAGES[3]) {
    throw new WorkflowError('请选择当前基础工程的全局风格审阅');
  }
  return planProjectSlotWrites(repo, workItemPath, work, [selected], new Set([selected.id]));
}
