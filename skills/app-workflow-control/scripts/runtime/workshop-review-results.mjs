import { reviewRecheck } from './workshop-recheck.mjs';
import { linkHistory, resetHistory } from './workshop-history.mjs';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { STAGE_LABELS } from './constants.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { listProjectWorkshopReviewResults, resetProjectWorkshopReview } from './project-review-card.mjs';
import { listGenericWorkshopReviewResults, resetGenericWorkshopReview } from './stage5-review-tools.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { readResetPreview, saveResetPreview, saveResetReceipt } from './workshop-reset-previews.mjs';
import { listSpecialWorkshopReviewResults, resetSpecialWorkshopReview } from './workshop-special-review-results.mjs';

const reviewSources = [
  [listProjectWorkshopReviewResults, resetProjectWorkshopReview],
  [listGenericWorkshopReviewResults, resetGenericWorkshopReview],
  [listSpecialWorkshopReviewResults, resetSpecialWorkshopReview],
];

/** 将各审阅存储的决定统一投影，写入位置和并发校验信息只供服务端使用。 */
function displayReview(row, workItemPath) {
  const reviewPath = row.reviewPath ?? row.reviewRef?.path ?? row.decisionRef?.path;
  const summary = row.summary || row.userText || row.items?.slice(0, 8).map(({ title }) => title).filter(Boolean).join('、');
  return {
    id: row.id, workItemPath, title: row.title, decision: row.decision, resettable: row.resettable === true,
    ...(row.kind ? { kind: row.kind } : row.phaseId === 'commercial-initiation' ? { kind: 'concept' } : {}), ...(row.visualStage && { visualStage: row.visualStage }),
    ...(row.sourceChanged && { sourceChanged: true }),
    ...(row.reviewId && { batchId: row.reviewId }),
    ...(row.decision === 'PENDING' && (row.pendingSource || row.reviewVersion)
      && { reviewVersion: row.pendingSource?.generation ?? row.reviewVersion }),
    ...(row.decision === 'PENDING' && row.phaseId !== 'scene-production'
      && { openable: Boolean(row.pendingSource || row.manifestRef || row.kind === 'foundation-data') }),
    ...(summary ? { summary } : {}),
    ...(row.feedback ? { feedback: row.feedback } : {}),
    ...(row.selectedId ? { selectedId: row.selectedId } : {}),
    ...(row.resetReason || row.reason ? { resetReason: row.resetReason || row.reason } : {}),
    ...(reviewPath ? { reviewPath } : {}),
  };
}

/** 只显示属于当前阶段的审阅决定，模块预览可进一步收窄至同一 V 阶段。 */
export function listWorkshopReviewResults(repo, workItemPath, work, phaseId, visualStage, staleStageIds) {
  // 通用审阅的重置资格需要读取冻结链，先限定范围避免为其他阶段重复检查。
  const rows = reviewSources.flatMap(([list]) => list === listGenericWorkshopReviewResults
    ? list(repo, workItemPath, work, { phaseId, visualStage }) : list(repo, workItemPath, work))
    .filter((row) => row.phaseId === phaseId && (!visualStage || row.visualStage === visualStage));
  // 同一人工决定若已由交互卡显示，工作项中的冻结引用不再重复生成卡片。
  const panelDecisions = new Set(rows.filter((row) => !row.frozen && row.userMessageRef)
    .map((row) => `${row.visualStage}:${row.userMessageRef}`));
  const siblings = rows.filter((row) => row.recheckSource);
  const entries = rows.filter((row) => !row.frozen || !panelDecisions.has(`${row.visualStage}:${row.userMessageRef}`))
    .map((row) => {
      const entry = displayReview(row, workItemPath);
      const recheck = reviewRecheck(repo, work, workItemPath, row, siblings, staleStageIds);
      // 已失效的待审卡不能再按旧代次打开，历史入口仍保留原决定。
      return recheck ? { ...entry, sourceChanged: true, openable: false, resettable: false, recheck } : entry;
    });
  return linkHistory(repo, workItemPath, phaseId, entries);
}

/** 从真实工作项和审阅存储重新定位目标，客户端只提供列表中的审阅标识。 */
function findReview(repo, { workItemPath, reviewId }) {
  const work = loadWork(repo, workItemPath);
  for (const [list, reset] of reviewSources) {
    const row = list(repo, workItemPath, work).find(({ id }) => id === reviewId);
    if (!row) continue;
    if (!row.resettable) throw new WorkflowError(row.resetReason || row.reason || '此审阅当前不可重置');
    const hash = createHash('sha256').update(JSON.stringify(row)).digest('hex');
    return { row, work, reset, hash };
  }
  throw new WorkflowError('指定审阅已变化，请刷新工坊后重新预览');
}

/** 预览只绑定一张审阅卡，项目文件与其他审阅结果不参与清理。 */
export async function previewWorkshopReviewReset(projectPath, { workItemPath, reviewId, reason }) {
  const repo = realpathSync(projectPath);
  const input = { workItemPath: repoPath(repo, workItemPath, '工作项路径').relative, reviewId, reason: reason?.trim() };
  if (!input.reason || input.reason.length > 1000) throw new WorkflowError('请填写 1 至 1000 字的重置原因');
  const { row, hash } = findReview(repo, input);
  const review = displayReview(row, input.workItemPath);
  const token = await saveResetPreview({ repo, input, hash, mode: 'review' });
  return {
    token, review,
    affectedStages: [{ id: row.visualStage ?? row.phaseId, label: row.visualStage ? `阶段 5 · ${row.visualStage}` : STAGE_LABELS[row.phaseId] }],
    files: review.reviewPath ? [{ path: review.reviewPath, category: 'workflow', action: 'keep', reason: '原审阅记录保留，当前决定重新进入待审。' }] : [],
    warnings: [],
  };
}

/** 复用预览令牌和工作项锁，确保旧卡无法确认已经变化的审阅。 */
export async function applyWorkshopReviewReset(projectPath, token, signal) {
  const repo = realpathSync(projectPath);
  const initial = readResetPreview(repo, token);
  if (initial.mode !== 'review') throw new WorkflowError('请选择具体审阅后重新预览');
  return withWorkLock(repo, initial.input.workItemPath, async () => {
    signal?.throwIfAborted();
    const preview = readResetPreview(repo, token);
    if (preview.mode !== 'review' || preview.input.workItemPath !== initial.input.workItemPath
      || preview.hash !== initial.hash) throw new WorkflowError('审阅重置预览已变化，请重新预览');
    if (preview.result) return preview.result;
    const { row, work, reset, hash } = findReview(repo, preview.input);
    if (hash !== preview.hash) throw new WorkflowError('审阅决定已变化，请重新预览');
    await reset(repo, preview.input.workItemPath, work, row, preview.input.reason);
    const result = { reset: true, reviewId: row.id, removed: [], warnings: [] };
    try {
      await resetHistory(repo, preview.input.workItemPath, { row, reason: preview.input.reason });
    } catch (error) {
      result.warnings.push('已重置，历史状态登记失败：' + error.message);
    }
    try {
      await saveResetReceipt(token, preview, result);
    } catch {
      result.warnings.push('审阅已重置，无法记录重复提交回执。');
    }
    return result;
  });
}
