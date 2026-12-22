import { isDeepStrictEqual } from 'node:util';
import { STAGES, VERSION } from './constants.mjs';
import { inspectStageHistory } from './app-workshop-state.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { sameReviewMaterials } from './review-equivalence.mjs';
import { productFinalSections } from './product-spec-review.mjs';
import { loadWork } from './workflow.mjs';

/** 仅为有明确决定引用的下游留存候选。整阶段回退、直接撤回和再次重置都不能复活旧票。 */
export function planProjectInheritance(slot, row, selected, work) {
  delete slot.inheritanceCandidate;
  if (!selected || selected.id === row.id || selected.decision !== 'APPROVED' || row.decision !== 'APPROVED'
    || row.recheckSource?.materialChanged || !slot.decisionRef
    || !(row.kind === 'critical-decisions' || [STAGES[1], STAGES[2]].includes(row.phaseId))) return;
  const distance = STAGES.indexOf(row.phaseId) - STAGES.indexOf(selected.phaseId);
  slot.inheritanceCandidate = { decisionRef: slot.decisionRef, generation: slot.generation,
    revision: projectReviewRevision(work) + distance };
}

/** 定稿展示的是末组章节，阶段记录冻结的却是整份文档。其他组换稿时只更新后者。 */
export function sameProjectContent(kind, previous, ref, sectionSha256) {
  if (isDeepStrictEqual(previous.reviewRef, ref)) return true;
  return Boolean(productFinalSections(kind) && previous.reviewRef?.path === ref?.path
    && sectionSha256 && previous.basis?.sectionSha256 === sectionSha256);
}

/** 只允许本轮仍有效的批准和联动回退留下的候选，不向更早版本查找同名卡片。 */
export function projectInheritanceSource(target, previous) {
  const { root, variant } = target;
  if (previous?.schemaVersion !== VERSION || !(variant.kind === 'critical-decisions' || [2, 3].includes(target.stage))
    || previous.workItemId !== target.workItemId || previous.projectId !== target.projectId || previous.stack !== target.stack
    || !(target.stage === 1 ? isDeepStrictEqual(previous.conceptRef, target.ref)
      : sameProjectContent(variant.kind, previous, target.ref, variant.basis?.sectionSha256))
    || !isDeepStrictEqual(previous.prototypeRef, target.prototypeRef)
    || previous.drawioHash !== target.drawioHash) return;
  const work = loadWork(root, target.workItemPath);
  const candidate = previous.inheritanceCandidate;
  let source = previous;
  if (!previous.decisionRef) {
    if (!previous.reviewReset || !candidate?.decisionRef || typeof candidate.generation !== 'string'
      || target.revision !== candidate.revision) return;
    source = { ...previous, decisionRef: candidate.decisionRef, generation: candidate.generation };
  } else if (previous.revision !== target.revision) {
    const renewal = work.transitionHistory?.findLast(row => row.resetProductStages?.includes(work.stageId));
    if (!renewal?.recheckStage || !(previous.revision < renewal.revision)
      || target.revision !== renewal.revision + target.stage - 1 - STAGES.indexOf(renewal.recheckStage)) return;
  }
  if (inspectStageHistory(root, work).staleStageIds?.length || !sameReviewMaterials(target, previous.basis)) return;
  return source;
}

/** 只从服务端活动表重建送审参数。候选不满足时保留原状态，不能为缺失或变更稿自动开卡。 */
export async function restoreUnchangedReviews(root, workItemPath, work, rows, restore, signal) {
  const stage = STAGES.indexOf(work.stageId) + 1;
  if (work.workItemType !== 'PROJECT' || ![1, 2, 3].includes(stage) || work.globalState === 'COMPLETE') return;
  const candidates = rows.filter(row => row.phaseId === work.stageId && (row.decision === 'APPROVED' || row.inheritanceCandidate)
    && !row.currentDecision && !row.recheckSource.unavailable && !row.recheckSource.materialChanged);
  if (!candidates.length) return;
  // 只在写操作中按依赖顺序复核。复用原入口的正文、附件、路线及版本校验，不从只读查询写回。
  const config = stage === 1 ? (await import('./stage1-concept-review-tools.mjs')).stage1ReviewConfig
    : stage === 2 ? (await import('./stage2-review-tools.mjs')).stage2ReviewConfig
    : (await import('./stage3-review-tools.mjs')).stage3ReviewConfig;
  for (const { kind, recheckSource: { path, prototypePath } } of candidates) {
    signal?.throwIfAborted();
    const args = { kind, [config.fileField]: path, prototypePath };
    await restore(config, root, workItemPath, args, signal);
  }
}
