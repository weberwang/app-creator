import { isDeepStrictEqual } from 'node:util';
import { STAGES, VERSION } from './constants.mjs';
import { inspectStageHistory } from './app-workshop-state.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { equivalentDecisionBasis } from './review-equivalence.mjs';
import { loadWork } from './workflow.mjs';

/** 仅为有明确决定引用的下游留存候选。整阶段回退、直接撤回和再次重置都不能复活旧票。 */
export function planProjectInheritance(slot, row, selected, work) {
  delete slot.inheritanceCandidate;
  if (selected?.phaseId !== STAGES[1] || selected.id === row.id || selected.decision !== 'APPROVED'
    || selected.sourceChanged || row.sourceChanged || row.decision !== 'APPROVED' || !slot.decisionRef) return;
  // 游戏技术方案只登记阶段规格摘要，无法从摘要证明新旧规格等价。
  if (row.phaseId === STAGES[1] ? !(slot.basis?.monetizationRef || slot.basis?.gddDecisionRef || slot.basis?.positioningRef)
    : row.phaseId !== STAGES[2] || !slot.basis?.prdDecisionRef) return;
  slot.inheritanceCandidate = { decisionRef: slot.decisionRef, generation: slot.generation, revision: projectReviewRevision(work) };
}

/** 只允许本次重置后的产品轮次及紧随其后的技术轮次，后续整阶段重审不会继承遗留候选。 */
export function projectInheritanceSource(target, previous) {
  const candidate = previous?.inheritanceCandidate;
  const { root, variant } = target;
  if (!candidate?.decisionRef || !previous.reviewReset || previous.decisionRef || previous.schemaVersion !== VERSION
    || typeof candidate.generation !== 'string' || !Number.isSafeInteger(candidate.revision)
    || previous.workItemId !== target.workItemId || previous.projectId !== target.projectId || previous.stack !== target.stack
    || !isDeepStrictEqual(previous.reviewRef, target.ref) || !isDeepStrictEqual(previous.prototypeRef, target.prototypeRef)
    || previous.drawioHash !== target.drawioHash) return;
  const technical = variant.kind === 'technical-plan';
  if (technical ? !variant.basis?.prdDecisionRef : !(variant.basis?.monetizationRef || variant.basis?.gddDecisionRef || variant.basis?.positioningRef)) return;
  // 被撤销的上游必须有本轮新决定，不能把仍指向旧票的依据当作已经复核。
  if (target.revision !== candidate.revision + Number(technical) || isDeepStrictEqual(previous.basis, variant.basis)
    || inspectStageHistory(root, loadWork(root, target.workItemPath)).staleStageIds?.length
    || !equivalentDecisionBasis(root, previous.basis, variant.basis)) return;
  return { ...previous, decisionRef: candidate.decisionRef, generation: candidate.generation };
}
