import { repairStep } from './target-repair.mjs';
import { STAGES } from './constants.mjs';
import { v0ReviewRecord } from './v0-review.mjs';
import { WorkflowError } from './io.mjs';
import { inspectStageHistory } from './app-workshop-state.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { needsDisplayPlanReview } from './display-plan-review.mjs';
import { bindingFor, slotKey } from './stage5-review-records.mjs';
import { isCurrentReviewBatch, listGenericWorkshopReviewResults } from './stage5-review-tools.mjs';
import { historyDigest, historyRows, historyScope } from './workshop-history-store.mjs';
import { readTargetJson } from './target-records.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';

/** 决定文件保留历史副本，必须与活动槽登记的路径和摘要同时相符。 */
function matches(ref, expected) {
  return ref?.path === expected.path && ref.sha256 === expected.sha256;
}

/** 只重验指定批次。推进后的原卡已不能再送审，但仍须核验原稿、全部附件及上游。 */
function batch({ repo, workItemPath, work }, id, historical) {
  const [row] = listGenericWorkshopReviewResults(repo, workItemPath, work, {
    pendingId: id, dependenciesOnly: true,
    checkBatch: (_, binding, slot, manifest) => isCurrentReviewBatch(binding, work, slot, manifest, undefined, { historical }),
  });
  return row && !row.sourceChanged ? row : undefined;
}

/** 项目卡既有按章节的决定，也有已被后续阶段合法消费的批准。 */
function projectRow({ repo, workItemPath, work }, node) {
  const [phase, , kind] = node.split('/');
  const history = inspectStageHistory(repo, work);
  if (history.staleStageIds?.length) return;
  const row = listProjectWorkshopReviewResults(repo, workItemPath, work)
    .find((item) => item.phaseId === phase && (item.kind ?? 'concept') === kind);
  if (!row || row.sourceChanged) return;
  if (row.currentDecision === false && row.decision !== 'PENDING' && !history.completedStageIds.includes(phase)) return;
  return row;
}

/** 新稿会替换旧槽，历史仅作撤销检查，不能单独用作决定或新稿的凭据。 */
function originalRevisionSource({ repo, workItemPath }, record) {
  const revision = historyDigest(record.generation);
  const rows = historyRows(historyScope(repo, workItemPath));
  const old = rows.find((item) => item.revision === revision && item.kind === (record.kind ?? 'concept')
    && item.batchId === record.reviewId);
  return old?.status === record.decision && !old.current
    && !rows.slice(0, rows.indexOf(old)).some((item) => item.family === old.family && item.decision !== 'PENDING');
}

/** V4 的设计偏差需要先交新稿。仅生产范围的正式返修可以从终审退到 V2.1。 */
export function isDesignRevision(entry, node, work) {
  return entry.intent === 'revise' && entry.node === 'scene-production/V4/runtime-acceptance'
    && node === 'scene-production/V2/formal-design' && work.visual?.stage === 'V2' && work.moduleRevision?.scope === 'production'
    && !repairStep(work);
}

/** 决定领取、原凭据续领及完成回执都必须引用当前批次，返修回执则核对实际替换它的新版本。 */
export function assertContinuationDecision(current, entry, record, receipt) {
  const { work, repo } = current;
  const revise = entry.intent === 'revise' && receipt;
  // 同步路线与普通返修都只能回到同一张卡。前者不能作为推进决定，其他阶段也不能伪造此状态。
  const routeSync = record?.decision === 'ROUTES_SELECTED' && record.stage === 3 && record.kind === 'technical-plan'
    && record.routeSyncRequired?.length && record.selectionDetails?.technicalRoutes?.length;
  /** 返修时区分新稿不符与原决定失效，避免误以为需要重发通知。 */
  const invalid = () => new WorkflowError(revise ? '返修审阅卡须为原批次的有效新版本' : '交接依据已失效，请核对当前审阅卡');
  if (record?.schemaVersion !== '1.0' || !isReviewDecisionIdentity(record)
    || record.workItemId !== work.workItemId || !['revise', 'advance'].includes(entry.intent)
    || (entry.intent === 'revise' ? record.decision !== 'REJECTED' && !routeSync : record.decision !== 'APPROVED')
    || work.invalidatedRefs?.some((ref) => ref.path === entry.source.path)) throw invalid();
  if (revise && isDesignRevision(entry, receipt.node, work)) {
    // 原 V4 槽已随返修归档。必须同时验证退回依据和本工作项的新待审卡，不能跨轮次借用旧反馈。
    const before = readTargetJson(repo, work.moduleRevision.archiveRef, 'V4 设计返修归档').work;
    const prior = batch({ ...current, work: before }, record.slotKey, true);
    if (receipt.workItemPath !== entry.workItemPath || receipt.reviewId !== 'visual-target' || !receipt.reviewVersion
        || before.workItemId !== work.workItemId || prior?.kind !== 'runtime-acceptance' || prior.decision !== 'REJECTED'
        || prior.reviewVersion !== record.generation || !matches(prior.decisionRef, entry.source)) throw invalid();
    return assertPendingContinuationTarget(current, receipt);
  }
  if (revise && (receipt.workItemPath !== entry.workItemPath || receipt.node !== entry.node
    || !receipt.reviewVersion || receipt.reviewVersion === record.generation)) throw invalid();
  if (record.slotKey) {
    // 局部修订会换执行证据目录，V4 新卡以同一业务批次和新目录定位，原退回决定仍按旧摘要复核。
    const runtimeRevision = revise && record.stage === 'V4' && record.kind === 'runtime-acceptance';
    const activeKey = runtimeRevision ? slotKey(bindingFor(repo, current.workItemPath, work, undefined, record)) : record.slotKey;
    const row = batch(current, activeKey, entry.intent === 'advance');
    if (!row || row.kind !== record.kind || row.reviewId !== record.reviewId || row.phaseId !== work.stageId
      || entry.node !== [row.phaseId, row.visualStage ?? '', row.kind].join('/')) throw invalid();
    if (revise) {
      if (receipt.reviewId !== row.reviewId || receipt.reviewVersion !== row.reviewVersion || row.decision !== 'PENDING'
        || row.manifestRef.sha256 === record.manifestRef.sha256 || !originalRevisionSource(current, record)) throw invalid();
    } else if (row.reviewVersion !== record.generation || !matches(row.decisionRef, entry.source)) throw invalid();
    return;
  }
  if (record.purpose === 'display-plan') {
    const visual = work.visual;
    if (!visual || visual.objectId !== record.objectId || !needsDisplayPlanReview(repo, work)) throw invalid();
    if (revise) {
      if (visual.displayPlanReviewRef || visual.displayPlanDraftRevision !== receipt.reviewVersion
        || visual.displayPlanDraftRef.sha256 === record.targetSha256) throw invalid();
    } else if (!matches(visual.displayPlanReviewRef, entry.source) || visual.displayPlanDraftRef.sha256 !== record.targetSha256) throw invalid();
    return;
  }
  const row = projectRow(current, entry.node);
  if (!row || row.phaseId !== STAGES[record.stage - 1] || row.kind !== record.kind) throw invalid();
  if (revise) {
    if (row.pendingSource?.generation !== receipt.reviewVersion || !originalRevisionSource(current, record)) throw invalid();
  } else if (!matches(row.reviewRef, entry.source)) throw invalid();
}

/** 回执只能打开服务端原来展示的那一版，防止待打开期间换稿或重置后复用。 */
export function assertPendingContinuationTarget(current, receipt) {
  if (!receipt?.reviewVersion) return;
  const { repo, workItemPath, work } = current;
  const [phase, visual, kind] = receipt.node.split('/');
  /** 打开时只接受签发该回执时的确切版本。 */
  const invalid = () => new WorkflowError('下一张审阅卡已变化，请重新核对批次和版本');
  if (work.stageId !== phase) throw invalid();
  // 基础工程可直接交接到 V0。只有同一版未决建议能接收回执，不能当成 V1 方案审阅。
  if (visual === 'V0' && kind === 'requirement-exploration') {
    const item = { path: workItemPath, projectId: work.projectId, id: work.workItemId, stageId: phase, state: work.globalState };
    const row = v0ReviewRecord(repo, item, work);
    if (row?.reviewVersion !== receipt.reviewVersion) throw invalid();
    return row;
  }
  if (receipt.reviewId) {
    const binding = bindingFor(repo, workItemPath, work, undefined, {
      stage: visual || String(STAGES.indexOf(phase) + 1), kind, reviewId: receipt.reviewId,
    });
    const row = batch(current, slotKey(binding), false);
    if (row?.decision !== 'PENDING' || row.reviewVersion !== receipt.reviewVersion) throw invalid();
    // 平台导出还需从这一版清单核对原始请求，复用已验证的槽，避免读取另一批候选。
    return row;
  } else if (kind === 'sketch') {
    if (work.visual?.displayPlanDraftRevision !== receipt.reviewVersion || work.visual.displayPlanReviewRef
      || !needsDisplayPlanReview(repo, work)) throw invalid();
  } else if (projectRow(current, receipt.node)?.pendingSource?.generation !== receipt.reviewVersion) throw invalid();
}
