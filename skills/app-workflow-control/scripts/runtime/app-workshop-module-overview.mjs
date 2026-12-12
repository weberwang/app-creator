import { readJson } from './io.mjs';
import { callStage5ReviewTool, listGenericWorkshopReviewResults } from './stage5-review-tools.mjs';
import { listWorkshopReviewResults } from './workshop-review-results.mjs';
import { listSpecialWorkshopReviewResults } from './workshop-special-review-results.mjs';
import { findEntityPanelToken } from './module-entity-panel-links.mjs';

/** 汇总当前项目的工作项，审阅身份始终来自现有记录。 */
export function readModuleOverview(root, dashboard) {
  const current = dashboard.current;
  if (!current) return [];
  return dashboard.workItems.filter((item) => item.stageId === 'scene-production'
    && item.projectId === current.projectId).map((item) => {
    try {
      const work = readJson(root, item.path, '工作项');
      const stage = item.visualStage || undefined;
      const generic = listGenericWorkshopReviewResults(root, item.path, work, { phaseId: 'scene-production', visualStage: stage });
      const special = listSpecialWorkshopReviewResults(root, item.path, work);
      const reviews = listWorkshopReviewResults(root, item.path, work, 'scene-production', stage).filter((review) => {
        if (review.decision !== 'PENDING') return true;
        if (['PASSED', 'COMPLETE'].includes(item.state)) return false;
        const row = generic.find(({ id }) => id === review.id);
        if (!row) return true;
        try {
          // 重读清单会验证当前 V 节点及 V3 布局依赖，避免展示已经失效的待审卡。
          const currentReview = callStage5ReviewTool(root, 'read_stage5_review', {
            projectPath: root, workItemPath: item.path, manifestPath: row.manifestRef.path, overviewOnly: true,
          });
          return currentReview?.decision === 'PENDING' && typeof currentReview.reviewVersion === 'string';
        } catch { return false; }
      });
      const entries = reviews.map(({ id, historyId, title, decision, summary, feedback }) => {
        const raw = generic.find((row) => row.id === id) || special.find((row) => row.id === id);
        const openable = decision === 'PENDING' && Boolean(raw && (generic.includes(raw)
          || (raw.kind === 'display-plan' && Number.isSafeInteger(work.visual?.displayPlanDraftRevision))
          || (raw.kind === 'entity-review' && findEntityPanelToken(root, item.path, work.visual?.modulePlanRef?.path))));
        return { id, historyId, title, decision, openable, ...(raw?.kind && { kind: raw.kind, visualStage: stage }),
          ...(raw?.reviewId && { batchId: raw.reviewId }), ...(summary && { summary: summary.slice(0, 500) }),
          ...(feedback && { feedback: feedback.slice(0, 500) }) };
      });
      const stageDetail = dashboard.visualStages.find(({ id }) => id === stage);
      const nextStep = item.state === 'COMPLETE' ? '本工作项已完成' : entries.some(({ decision, openable }) => decision === 'PENDING' && !openable)
        ? '待审材料尚未建立可打开的审阅卡，请继续送审' : entries.some(({ decision }) => decision === 'PENDING')
        ? '等待审阅' : item.state === 'REVIEW' ? '等待送审' : stageDetail?.summary || '继续当前工作项';
      return { workItemPath: item.path, title: item.title, state: item.state, stateLabel: item.stateLabel,
        ...(stage && { visualStage: stage }), ...(item.blocking?.length && { blockedReason: item.blocking[0] }), nextStep, reviews: entries };
    } catch {
      return { workItemPath: item.path, title: item.title, state: item.state, stateLabel: item.stateLabel,
        ...(item.visualStage && { visualStage: item.visualStage }), unavailable: true, reviews: [] };
    }
  });
}
