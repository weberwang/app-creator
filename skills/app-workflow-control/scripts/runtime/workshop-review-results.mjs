import { realpathSync } from 'node:fs';
import { reviewRecheck } from './workshop-recheck.mjs';
import { linkHistory, resetHistory } from './workshop-history.mjs';
import { STAGE_LABELS } from './constants.mjs';
import { VERSION_REVIEW } from './game-content-status.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { readResetPreview, saveResetPreview, saveResetReceipt } from './workshop-reset-previews.mjs';
import { reviewNodes, resetRestriction } from './workshop-review-dependencies.mjs';
import { isCurrentReviewBatch } from './stage5-review-tools.mjs';
import { createReviewReader } from './stage5-review-records.mjs';
import { loadWork } from './workflow.mjs';
import { planReviewReset } from './workshop-review-plan.mjs';
import { commitReviewWrites, withReviewLocks } from './workshop-review-transaction.mjs';

/** 将各审阅存储的决定统一投影，写入位置和并发校验信息只供服务端使用。 */
function displayReview(row, workItemPath) {
  const reviewPath = row.reviewPath ?? row.reviewRef?.path ?? row.decisionRef?.path;
  const summary = row.summary || row.userText || row.items?.slice(0, 8).map(({ title }) => title).filter(Boolean).join('、');
  return {
    id: row.id, workItemPath, title: row.title, decision: row.decision, resettable: row.resettable === true,
    ...(row.decisionSource && { decisionSource: row.decisionSource }),
    ...(row.kind ? { kind: row.kind } : row.phaseId === 'commercial-initiation' ? { kind: 'concept' } : {}), ...(row.visualStage && { visualStage: row.visualStage }),
    ...(row.sourceChanged && { sourceChanged: true }),
    ...(row.reviewId && { batchId: row.reviewId }),
    // 专项表单用自己的版本恢复；只有通用审阅和可重开的项目槽需要公开代次。
    ...(row.decision === 'PENDING' && (row.pendingSource || row.manifestRef) && { reviewVersion: row.reviewVersion }),
    ...(row.decision === 'PENDING' && row.phaseId !== 'scene-production'
      && { openable: Boolean(row.pendingSource || row.manifestRef || row.kind === 'foundation-data') }),
    ...(summary ? { summary } : {}),
    ...(row.feedback ? { feedback: row.feedback } : {}),
    ...(row.selectedId ? { selectedId: row.selectedId } : {}),
    ...(row.resetReason || row.reason ? { resetReason: row.resetReason || row.reason } : {}),
    ...(reviewPath ? { reviewPath } : {}),
  };
}

/** 同一工作项的同步列表查询只加载一次栈配置，核验失败的材料仍在历史中标为失效。 */
export function batchCheck(work) {
  const reader = createReviewReader();
  let validated;
  /** 已离开当前节点的决定仍可回看，旧待审项不能继续作为当前入口。 */
  return function checkBatch(row, binding, slot, manifest) {
    // PASSED 后可以追加验收，V4 完成后还可单独确认版本范围。两者均须核验真实清单。
    if (row.phaseId !== work.stageId || ((work.visual || work.moduleStage) && row.visualStage !== (work.visual?.stage ?? work.moduleStage))
      || (work.globalState === 'COMPLETE' && row.kind !== VERSION_REVIEW)) return row.decision !== 'PENDING';
    if (row.decision !== 'PENDING' && !['PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED'].includes(work.globalState)) return true;
    try {
      validated ??= loadWork(binding.repo, binding.workItemPath);
      return isCurrentReviewBatch(binding, validated, slot, manifest, reader);
    } catch { return false; }
  };
}

/** 只显示属于当前阶段的审阅决定，模块预览可进一步收窄至同一 V 阶段。 */
export function listWorkshopReviewResults(repo, workItemPath, work, phaseId, visualStage, staleStageIds) {
  const nodes = reviewNodes(repo, workItemPath, work, { phaseId, visualStage, checkBatch: batchCheck(work) });
  const entries = stageEntries(repo, workItemPath, work, nodes, phaseId, visualStage, staleStageIds);
  return linkHistory(repo, workItemPath, phaseId, entries);
}

/** 历史列表只扫描一次工作项，跨阶段复用读取结果，前置关系仍按各阶段单独计算。 */
export function historyReviewGroups(repo, workItemPath, work, stages, staleStageIds) {
  const nodes = reviewNodes(repo, workItemPath, work, { checkBatch: batchCheck(work) });
  return stages.map((stage) => [stage, stageEntries(repo, workItemPath, work, nodes, stage, undefined, staleStageIds)]);
}

/** 跨阶段的旧记录不能参与本阶段的重新确认。 */
function stageEntries(repo, workItemPath, work, nodes, phaseId, visualStage, staleStageIds) {
  const rows = nodes.filter((row) => row.phaseId === phaseId && (!visualStage || row.visualStage === visualStage));
  const siblings = rows.filter((row) => row.recheckSource);
  return rows.map((row) => {
    const entry = displayReview(row, workItemPath);
    // 清单文件仍存在时，引用的图片、附件或上游决定也可能已被替换。历史保留失效标记。
    if (row.manifestRef && row.sourceChanged) {
      return { ...entry, sourceChanged: true, openable: false, resettable: false };
    }
    const restriction = resetRestriction(work, row);
    entry.resettable = !restriction;
    if (restriction) entry.resetReason = restriction;
    else delete entry.resetReason;
    const recheck = reviewRecheck(repo, work, workItemPath, row, siblings, staleStageIds);
    return recheck ? { ...entry, sourceChanged: true, openable: false, resettable: false, recheck } : entry;
  });
}

/** 重审提示由阶段详情单独展示，失效决定只供历史查询，不进入当前卡片。 */
export function listWorkshopCardReviews(...args) {
  return listWorkshopReviewResults(...args).filter((row) => row.recheck || !row.sourceChanged);
}

/** 阶段列表保留工作项身份，即使下游没有独立交互卡也要列出回退范围。 */
function affectedStages(items) {
  return items.flatMap((item) => {
    const stages = new Set([...item.stages, ...item.affected.map((row) => row.visualStage ?? row.phaseId)]);
    return [...stages].map((id) => ({
      id, workItemPath: item.workItemPath, workItemId: item.work.workItemId,
      label: item.work.workItemId + ' · ' + (STAGE_LABELS[id] ?? '阶段 5 · ' + id),
    }));
  });
}

/** 决定、依赖、旧稿和影响明细由服务端计算，用户只能选择当前审阅和原因。 */
export async function previewWorkshopReviewReset(projectPath, { workItemPath, reviewId, reason }) {
  const repo = realpathSync(projectPath);
  const input = { workItemPath: repoPath(repo, workItemPath, '工作项路径').relative, reviewId,
    reason: typeof reason === 'string' ? reason.trim() : '', resetAt: new Date().toISOString() };
  if (!input.reason || input.reason.length > 1000) throw new WorkflowError('请填写 1 至 1000 字的重置原因');
  const { selected, items, hash, locks, affectedReviews, retainedReviews, warnings } = planReviewReset(repo, input);
  const review = { ...displayReview(selected, input.workItemPath), resettable: true };
  delete review.resetReason;
  const token = await saveResetPreview({ repo, input, hash, locks, mode: 'review' });
  const paths = new Set(items.flatMap((item) => item.affected.map((row) => displayReview(row, item.workItemPath).reviewPath)).filter(Boolean));
  return {
    token, review, affectedStages: affectedStages(items), affectedReviews, retainedReviews,
    files: [...paths].map((path) => ({ path, category: 'workflow', action: 'keep', reason: '本次保留。新稿确认后可清理无引用的旧决定文件，历史仍可回看。' })),
    warnings,
  };
}

/** 全部关联工作项按同一顺序加锁，确认前重新计算，禁止跳过预览或使用旧范围。 */
export async function applyWorkshopReviewReset(projectPath, token, signal) {
  const repo = realpathSync(projectPath);
  const initial = readResetPreview(repo, token);
  if (initial.mode !== 'review') throw new WorkflowError('请选择具体审阅后重新预览');
  if (initial.result) return initial.result;
  if (!Array.isArray(initial.locks) || !initial.locks.includes(initial.input.workItemPath)) throw new WorkflowError('请重新预览审阅重置');
  return withReviewLocks(repo, initial.locks, async () => {
    signal?.throwIfAborted();
    const preview = readResetPreview(repo, token);
    if (preview.mode !== 'review' || preview.hash !== initial.hash) throw new WorkflowError('审阅重置预览已变化，请重新预览');
    if (preview.result) return preview.result;
    const plan = planReviewReset(repo, preview.input);
    if (plan.hash !== preview.hash || JSON.stringify(plan.locks) !== JSON.stringify(initial.locks)) {
      throw new WorkflowError('审阅决定或下游影响范围已变化，请重新预览');
    }
    signal?.throwIfAborted();
    await commitReviewWrites(repo, plan.items);
    const result = { reset: true, reviewId: plan.selected.id, removed: [], warnings: plan.warnings,
      affectedStages: affectedStages(plan.items), affectedReviews: plan.affectedReviews, retainedReviews: plan.retainedReviews };
    for (const item of plan.items) {
      try {
        await resetHistory(repo, item.workItemPath, { reviews: item.affected, reason: preview.input.reason });
      } catch (error) {
        result.warnings.push('已重置，历史状态登记失败：' + error.message);
      }
    }
    try {
      await saveResetReceipt(token, preview, result);
    } catch {
      result.warnings.push('审阅已重置，无法记录重复提交回执。');
    }
    return result;
  });
}
