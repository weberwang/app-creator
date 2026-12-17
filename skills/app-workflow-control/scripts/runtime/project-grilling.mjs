import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { STAGES, VERSION } from './constants.mjs';
import { fileIdentityKey, repoPath, requireFile, WorkflowError } from './io.mjs';
import { checkedInlineText, readReviewSlot, reviewLocation } from './project-review-storage.mjs';
import { assertProjectReviewDiagram } from './project-review-diagram.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { getWorkSource } from './work-source.mjs';

/** 走查没有补充决定时省略终卡。已送审、已重置或存在修订时必须核实真实签署，防止只交初稿绕过。 */
function assertCriticalDecision(repo, work, approval, finalApproval) {
  const path = getWorkSource(work);
  if (!path || work.stageId !== STAGES[0]) return;
  const key = createHash('sha256').update(fileIdentityKey(repo, path)).digest('hex');
  const slot = readReviewSlot(repo, reviewLocation(`${work.evidenceRoot}/stage1-concept-reviews`, key, 1, 'critical-decisions'));
  if (!slot || slot.revision !== projectReviewRevision(work)) {
    if (finalApproval) throw new WorkflowError('须重新确认当前阶段的审阅卡');
    return;
  }
  const invalid = () => new WorkflowError(slot.reviewReset ? '立项关键决定已重置，须重新确认后再推进'
    : '须重新确认当前阶段的审阅卡，立项关键决定和修订后的构想须一起确认');
  if (!slot.decisionRef?.path) throw invalid();
  const bytes = readFileSync(repoPath(repo, slot.decisionRef.path).absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== slot.decisionRef.sha256) throw invalid();
  const record = JSON.parse(bytes);
  if (record.basis?.initialDecisionRef?.path !== approval?.cardDecisionRef?.path
    || record.basis?.initialDecisionRef?.sha256 !== approval?.cardDecisionRef?.sha256
    || Boolean(record.basis?.revisedConcept) !== Boolean(finalApproval)
    || (finalApproval && (finalApproval.cardDecisionRef?.path !== slot.decisionRef.path
      || finalApproval.cardDecisionRef?.sha256 !== slot.decisionRef.sha256))
    || record.generation !== slot.generation || record.decision !== 'APPROVED' || record.kind !== 'critical-decisions'
    || record.stage !== 1 || record.workItemId !== work.workItemId || record.projectId !== work.projectId
    || record.stack !== work.stack || record.targetRef?.sha256 !== slot.conceptRef?.sha256
    || record.targetRef?.path !== slot.conceptRef?.path || !isReviewDecisionIdentity(record)) throw invalid();
  assertProjectReviewDiagram(repo, record.basis?.reviewDiagram);
  if (slot.conceptRef.inline) checkedInlineText(slot.conceptRef, record.inlineText);
  else if (createHash('sha256').update(readFileSync(repoPath(repo, slot.conceptRef.path).absolute)).digest('hex') !== slot.conceptRef.sha256) throw invalid();
}

/** 游戏与应用共用立项走查，初次批准、后续答复和实际记录须分别可核对。 */
export function assertProjectGrilling(repo, work, { grillingRef, grillingAfterUserMessageRef, approval, finalApproval }) {
  assertCriticalDecision(repo, work, approval, finalApproval);
  const confirmed = approval?.userMessageRef;
  if (!confirmed || grillingAfterUserMessageRef !== confirmed || !grillingRef?.path
    || !/^[a-f0-9]{64}$/.test(grillingRef.sha256 ?? '')) {
    throw new WorkflowError('阶段 1 必须在人工确认后完成一次 Grilling，并保存真实答复');
  }
  const path = requireFile(repo, grillingRef.path, '阶段 1 Grilling');
  // 工作项已有走查时，不能另交一份关闭记录绕过仍未解决的问题。
  if (work.grillingRef?.path && (repoPath(repo, work.grillingRef.path).relative !== path
    || (work.grillingRef.sha256 && work.grillingRef.sha256 !== grillingRef.sha256))) {
    throw new WorkflowError('阶段 1 Grilling 与工作项登记的走查不一致');
  }
  const bytes = readFileSync(repoPath(repo, path).absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== grillingRef.sha256) {
    throw new WorkflowError('阶段 1 Grilling 内容为空或与已记录 SHA-256 不符');
  }
  let record;
  try { record = JSON.parse(bytes.toString('utf8')); }
  catch { throw new WorkflowError('阶段 1 Grilling 不是有效 JSON'); }
  if (record?.schemaVersion !== VERSION || record.workItemId !== work.workItemId || record.status !== 'CLOSED'
    || !record.userMessageRef?.trim?.() || record.userMessageRef === confirmed
    || !Array.isArray(record.decisions) || !record.decisions.length
    || record.decisions.some((item) => !item?.question?.trim?.() || !item.answer?.trim?.()
      || !item.userMessageRef?.trim?.() || item.userMessageRef === confirmed)) {
    throw new WorkflowError('阶段 1 必须在人工确认后完成一次 Grilling，并保存真实答复');
  }
}
