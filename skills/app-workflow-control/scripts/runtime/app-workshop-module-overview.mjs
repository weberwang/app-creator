import { readJson } from './io.mjs';
import { workshopLevelPlan } from './app-workshop-preview-summary.mjs';
import { listWorkshopCardReviews } from './workshop-review-results.mjs';
import { findEntityPanelToken } from './module-entity-panel-links.mjs';
import { persistentModulePhase } from './task-policy.mjs';

/** 汇总当前项目的工作项，审阅身份始终来自现有记录。 */
export function readModuleOverview(root, dashboard) {
  const current = dashboard.current;
  if (!current) return [];
  return dashboard.workItems.filter((item) => item.stageId === 'scene-production'
    && item.projectId === current.projectId).map((item) => {
    try {
      const work = readJson(root, item.path, '工作项');
      const levelPlan = workshopLevelPlan(root, work);
      const stage = item.visualStage || undefined;
      // 与阶段详情共用本轮校验结果，避免再扫描一次所有模块清单和审阅槽。
      const reviews = listWorkshopCardReviews(root, item.path, work, 'scene-production', stage)
        .filter((review) => review.decision !== 'PENDING' || !['PASSED', 'COMPLETE'].includes(item.state));
      const entries = reviews.map(({ id, historyId, title, decision, summary, feedback, kind, batchId, reviewVersion }) => {
        const openable = decision === 'PENDING' && Boolean((batchId && reviewVersion)
          || (kind === 'display-plan' && Number.isSafeInteger(work.visual?.displayPlanDraftRevision))
          || (kind === 'entity-review' && findEntityPanelToken(root, item.path, work.visual?.modulePlanRef?.path)));
        return { id, historyId, title, decision, openable, ...(kind && { kind, visualStage: stage }),
          ...(batchId && { batchId }), ...(summary && { summary: summary.slice(0, 500) }),
          ...(feedback && { feedback: feedback.slice(0, 500) }) };
      });
      // 待审与阻断信息优先，仅在当前可执行步骤提示用法，不推断客户端已开启。
      const summary = dashboard.visualStages.find(({ id }) => id === stage)?.summary || '继续当前工作项';
      const guidance = persistentModulePhase(work) ? '使用持续模式（/persistent）。' + summary : summary;
      const autonomous = stage === 'V2' || stage === 'V3';
      const nextStep = item.state === 'COMPLETE' ? '本工作项已完成'
        : autonomous ? guidance
        : entries.some(({ decision, openable }) => decision === 'PENDING' && !openable)
        ? '待审材料尚未建立可打开的审阅卡，请继续送审' : entries.some(({ decision }) => decision === 'PENDING')
        ? '等待审阅' : item.state === 'REVIEW' ? '等待送审' : guidance;
      return { workItemPath: item.path, title: item.title, state: item.state, stateLabel: item.stateLabel,
        ...(levelPlan && { levelPlan }),
        ...(stage && { visualStage: stage }), ...(item.blocking?.length && { blockedReason: item.blocking[0] }), nextStep, reviews: entries };
    } catch {
      return { workItemPath: item.path, title: item.title, state: item.state, stateLabel: item.stateLabel,
        ...(item.visualStage && { visualStage: item.visualStage }), unavailable: true, reviews: [] };
    }
  });
}
