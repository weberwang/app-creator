import { createHash } from 'node:crypto';
import { readJson } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { readEntityReviewReset } from './entity-review-reset.mjs';
import { assertFinalizedModuleEntityReview } from './module-entity-review.mjs';
import { hasPendingEntityRequests } from './module-entity-combined.mjs';
import { needsFoundationData, readFoundationData } from './foundation-data.mjs';
import { isReviewDecisionIdentity, reviewDecisionSource } from './workshop-review-decision.mjs';
import { needsSketchReview } from './v2-sketch-labels.mjs';
import { inspectEntityReview } from './module-entity-review-store.mjs';

/** 标识符属于卡片，同批次的新决定通过指纹区分。 */
function specialRow(workItemPath, options) {
  const id = createHash('sha256').update(JSON.stringify([workItemPath, options.kind])).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify([options.decision, options.source])).digest('hex');
  return { id, workItemPath, phaseId: 'scene-production', fingerprint, ...options };
}

/** 专项结果必须仍绑定当前模块，且以工作项登记的实际文件摘要为准。 */
function boundRecord(repo, work, ref, label, requireObject = true) {
  if (!ref) return null;
  try {
    const path = productionIdentity(repo, ref, label);
    const record = readJson(repo, path, label);
    return record.workItemId === work.workItemId && (!requireObject || record.objectId === work.visual.objectId) ? record : null;
  } catch {
    return null;
  }
}

/** 阶段 4 只展示本轮实际清单和有效决定，冻结后以同一个引用供各模块读取。 */
function foundationDataReview(repo, workItemPath, work) {
  let contract;
  try { contract = readFoundationData(repo, work); } catch { return []; }
  const { plan, ref, reviewPath } = contract;
  const { records, noDataReason } = plan.dataLayer;
  let decision = 'PENDING';
  try {
    readFoundationData(repo, work, { requireApproved: true });
    decision = plan.entityReview ? 'APPROVED' : 'NOT_REQUIRED';
  } catch { /* 有无效回执的草案仍需继续审阅。 */ }
  const resettable = decision === 'APPROVED' && !work.globalDataRef && ['PROPOSAL', 'REVIEW'].includes(work.globalState);
  // 封存会改变文件字节；待审时则复用表单校验过重置标记的版本。
  let reviewVersion;
  if (decision === 'APPROVED') reviewVersion = plan.entityReview.finalizationPlanSha256;
  else if (decision === 'PENDING') {
    try { reviewVersion = inspectEntityReview(repo, { planPath: ref.path, reviewPath }).planSha256; }
    catch { /* 无法读取时不签发可用于继续提交的版本。 */ }
  }
  return [specialRow(workItemPath, {
    kind: 'foundation-data', phaseId: 'foundation-engineering', title: '全局数据实体审阅', decision, resettable,
    reviewVersion, ...(decision === 'APPROVED' && { decisionSource: reviewDecisionSource(plan.entityReview.finalizationDecisionRef) }),
    source: ref, reviewPath: plan.entityReview ? reviewPath : ref.path,
    summary: records.length ? records.map(({ name, id }) => name || id).join('、') : noDataReason,
    resetReason: decision === 'APPROVED' && !resettable ? '全局数据已经作为实施依据冻结。' : undefined,
  })];
}

/** 草图审阅和实体终审各有自己的登记合同，分别显示实际决定。 */
export function listSpecialWorkshopReviewResults(repo, workItemPath, work, { includePendingSketch = false, visualStage } = {}) {
  if (needsFoundationData(work)) return foundationDataReview(repo, workItemPath, work);
  if (work.stageId !== 'scene-production' || !work.visual) return [];
  const visual = work.visual;
  const rows = [];
  // 阶段详情只核对本标签的专项审阅；依赖检查未指定标签时仍恢复全部决定。
  const plan = !visualStage || visualStage === 'V1' ? boundRecord(repo, work, visual.modulePlanRef, '模块方案') : undefined;
  // 普通实体随 V1 模块同卡批准和重置。只有独立审阅记录才拥有第二个决定。
  if (plan?.entityReview || (plan && hasPendingEntityRequests(repo, plan))) {
    let sealed = false;
    try {
      assertFinalizedModuleEntityReview(plan);
      sealed = Boolean(plan.entityReview?.finalizationDecisionRef) && !readEntityReviewReset(repo, plan);
    } catch { /* 未封存或摘要对不上，不视为有效确认。 */ }
    const resettable = sealed && visual.stage === 'V1' && ['PROPOSAL', 'REVIEW', 'RETURN', 'BLOCKED'].includes(work.globalState);
    rows.push(specialRow(workItemPath, {
      kind: 'entity-review', visualStage: 'V1', title: '数据实体审阅', decision: sealed ? 'APPROVED' : 'PENDING',
      ...(sealed && { decisionSource: reviewDecisionSource(plan.entityReview.finalizationDecisionRef),
        reviewVersion: plan.entityReview.finalizationPlanSha256 }),
      ...(!plan.entityReview && { reviewVersion: visual.modulePlanRef.sha256 }),
      resettable, resetReason: sealed && !resettable ? '此实体决定已进入后续模块阶段。' : undefined,
      source: visual.modulePlanRef, reviewPath: visual.modulePlanRef.path,
      summary: `数据实体 ${Array.isArray(plan.dataLayer?.records) ? plan.dataLayer.records.length : 0} 项`,
    }));
  }
  if (visualStage && visualStage !== 'V2') return rows;
  const draft = boundRecord(repo, work, visual.displayPlanDraftRef, 'V2 草图');
  if (draft || visual.displayPlanReviewRef) {
    const record = boundRecord(repo, work, visual.displayPlanReviewRef, 'V2 草图审阅');
    const decision = record?.stage === 'V2' && record.purpose === 'display-plan' && isReviewDecisionIdentity(record)
      && ['APPROVED', 'REJECTED'].includes(record.decision) ? record.decision : 'PENDING';
    // 只有显式定位待审稿时才返回已登记的多状态草图；损坏的决定不能回退成可提交状态。
    if (decision !== 'PENDING' || (includePendingSketch && !visual.displayPlanReviewRef && visual.stage === 'V2'
      && Number.isSafeInteger(visual.displayPlanDraftRevision) && needsSketchReview(draft))) {
      const resettable = decision !== 'PENDING' && visual.stage === 'V2'
        && ['PROPOSAL', 'REVIEW'].includes(work.globalState) && !visual.moduleDesignReviewRef;
      rows.push(specialRow(workItemPath, {
        kind: 'display-plan', visualStage: 'V2', title: '多状态草图审阅', decision, resettable,
        reviewVersion: visual.displayPlanDraftRevision,
        ...(record && { decisionSource: reviewDecisionSource(record.userMessageRef) }),
        resetReason: decision !== 'PENDING' && !resettable ? '草图决定已交给下一环或工作项当前不能重新送审。' : undefined,
        source: visual.displayPlanReviewRef ?? visual.displayPlanDraftRef, reviewPath: visual.displayPlanReviewRef?.path,
        feedback: decision === 'REJECTED' ? record.feedback : undefined,
      }));
    }
  }
  return rows;
}
