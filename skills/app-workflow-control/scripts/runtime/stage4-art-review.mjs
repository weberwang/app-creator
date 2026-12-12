import { GAME_STACKS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { bindingFor, currentDecision, currentSlot, imageType, readReferenced } from './stage5-review-records.mjs';
import { checkStage4StyleDraft } from './stage4-style-review-tools.mjs';

/** 比较两个已冻结文件的路径与摘要，避免跨版本拼接审阅决定。 */
function sameRef(first, second) {
  return first?.path === second?.path && first?.sha256 === second?.sha256;
}

/** 仅接受当前工作项实际确认的风格方案作为草图依据。 */
function requireStyleDecision(repo, workItemPath, work, ref) {
  const approved = listProjectWorkshopReviewResults(repo, workItemPath, work)
    .find(({ phaseId, decision }) => phaseId === 'foundation-engineering' && decision === 'APPROVED');
  if (!approved?.reviewRef || !sameRef(ref, approved.reviewRef)) throw new WorkflowError('风格草图须绑定当前已确认的全局风格方案');
  const { bytes } = readReferenced(repo, ref, '全局风格决定', 1024 * 1024);
  const decision = JSON.parse(bytes);
  const checked = checkStage4StyleDraft({ repo, workItem: workItemPath, proposalPath: decision.targetRef?.path });
  if (!sameRef(ref, checked.metadata.decisionRef)) throw new WorkflowError('全局风格决定已变化');
}

/** 角色设定直接继承当前工作项最终选中的草图及其风格依据。 */
function requireSketchDecision(repo, workItemPath, work, ref) {
  const { bytes } = readReferenced(repo, ref, '风格草图决定', 1024 * 1024);
  let decision;
  let manifest;
  try {
    decision = JSON.parse(bytes);
    manifest = JSON.parse(readReferenced(repo, decision.manifestRef, '风格草图清单', 1024 * 1024).bytes);
  } catch {
    throw new WorkflowError('风格草图决定或清单无效');
  }
  if (decision.stage !== '4' || decision.kind !== 'global-style-sketches' || decision.decision !== 'APPROVED'
    || decision.workItemId !== work.workItemId || manifest.workItemId !== work.workItemId
    || manifest.stage !== '4' || manifest.kind !== 'global-style-sketches' || manifest.hasCharacters !== true) {
    throw new WorkflowError('角色设定须绑定同工作项当前已确认且包含角色的风格草图');
  }
  const binding = bindingFor(repo, workItemPath, work, decision.manifestRef, manifest);
  const slot = currentSlot(binding);
  if (!slot || !sameRef(ref, slot.decisionRef) || currentDecision(binding, slot)?.selectedId !== decision.selectedId) {
    throw new WorkflowError('风格草图决定已变化，请重新确认');
  }
  const selected = manifest.items?.find(({ id }) => id === decision.selectedId);
  if (!selected?.image) throw new WorkflowError('风格草图选中图片缺失');
  // 即便清单未变，替换选中原图也必须使角色设定的确认失效。
  imageType(readReferenced(repo, selected.image, '已确认风格草图', 15 * 1024 * 1024).bytes);
  requireStyleDecision(repo, workItemPath, work, manifest.styleDecisionRef);
}

/** 游戏阶段 4 将整批实际图片和当前上游人工决定绑定到同一工作项。 */
export function validateStage4ArtReview(repo, workItemPath, work, manifest) {
  if (!['global-style-sketches', 'global-character-design'].includes(manifest.kind)) return;
  if (!GAME_STACKS.includes(work.stack)) throw new WorkflowError('全局美术草图与角色设定仅适用于游戏');
  if (!manifest.items.every((item) => item.image)) throw new WorkflowError('全局美术审阅每项均须提供实际图片');
  if (manifest.kind === 'global-style-sketches') {
    if (manifest.mode !== 'select-one' || manifest.items.length !== 3 || typeof manifest.hasCharacters !== 'boolean'
      || new Set(manifest.items.map(({ image }) => image.sha256)).size !== 3) {
      throw new WorkflowError('风格草图须包含三张独立图片、角色适用性及单项选择');
    }
    requireStyleDecision(repo, workItemPath, work, manifest.styleDecisionRef);
  } else {
    if (manifest.mode !== 'all') throw new WorkflowError('角色设定须整批审阅');
    requireSketchDecision(repo, workItemPath, work, manifest.sketchDecisionRef);
  }
}
