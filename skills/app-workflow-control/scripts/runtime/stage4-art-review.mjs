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

/** 校验当前工作项的审阅决定及其仍处于活动状态的清单。 */
function requireArtDecision(repo, workItemPath, work, ref, kind, label) {
  const { bytes } = readReferenced(repo, ref, `${label}决定`, 1024 * 1024);
  let decision;
  let manifest;
  try {
    decision = JSON.parse(bytes);
    manifest = JSON.parse(readReferenced(repo, decision.manifestRef, `${label}清单`, 1024 * 1024).bytes);
  } catch {
    throw new WorkflowError(`${label}决定或清单无效`);
  }
  if (decision.stage !== '4' || decision.kind !== kind || decision.decision !== 'APPROVED'
    || decision.workItemId !== work.workItemId || manifest.workItemId !== work.workItemId
    || manifest.stage !== '4' || manifest.kind !== kind) {
    throw new WorkflowError(`${label}须绑定当前已确认的同工作项审阅`);
  }
  const binding = bindingFor(repo, workItemPath, work, decision.manifestRef, manifest);
  const slot = currentSlot(binding);
  if (!slot || !sameRef(ref, slot.decisionRef) || currentDecision(binding, slot)?.selectedId !== decision.selectedId) {
    throw new WorkflowError(`${label}决定已变化，请重新确认`);
  }
  return { decision, manifest };
}

/** 精修稿继承已确认的草图和角色适用性。 */
function requireSketchDecision(repo, workItemPath, work, ref) {
  const { decision, manifest: sketch } = requireArtDecision(repo, workItemPath, work, ref, 'global-style-sketches', '风格草图');
  const selected = sketch.items?.find(({ id }) => id === decision.selectedId);
  if (!selected?.image) throw new WorkflowError('风格草图选中图片缺失');
  // 精修设计直接继承选中草图，源图替换必须使后续确认失效。
  imageType(readReferenced(repo, selected.image, '已确认风格草图', 15 * 1024 * 1024).bytes);
  requireStyleDecision(repo, workItemPath, work, sketch.styleDecisionRef);
  return sketch;
}

/** 角色稿继承精修稿，并逐级复核原草图和风格决定。 */
function requireRefinementDecision(repo, workItemPath, work, ref) {
  const { manifest } = requireArtDecision(repo, workItemPath, work, ref, 'global-style-refinement', '风格精修');
  if (manifest.hasCharacters !== true) throw new WorkflowError('角色设定须绑定包含角色的已确认风格精修稿');
  validateRefinement(repo, workItemPath, work, manifest);
  imageType(readReferenced(repo, manifest.items[0].image, '已确认风格精修稿', 15 * 1024 * 1024).bytes);
}

/** 精修稿必须是新图片，并沿用草图声明的角色适用性。 */
function validateRefinement(repo, workItemPath, work, manifest) {
  const sketch = requireSketchDecision(repo, workItemPath, work, manifest.sketchDecisionRef);
  if (manifest.mode !== 'all' || manifest.items.length !== 1 || typeof manifest.hasCharacters !== 'boolean'
    || manifest.hasCharacters !== sketch.hasCharacters) throw new WorkflowError('风格精修须提供一张图片并沿用草图的角色适用性');
  const image = manifest.items[0]?.image;
  if (!image || sketch.items.some((item) => sameRef(image, item.image) || image.sha256 === item.image?.sha256)) {
    throw new WorkflowError('风格精修须使用区别于三张草图的新图片');
  }
}

/** 游戏阶段 4 将整批实际图片和当前上游人工决定绑定到同一工作项。 */
export function validateStage4ArtReview(repo, workItemPath, work, manifest) {
  if (!['global-style-sketches', 'global-style-refinement', 'global-character-design'].includes(manifest.kind)) return;
  if (!GAME_STACKS.includes(work.stack)) throw new WorkflowError('全局美术草图与角色设定仅适用于游戏');
  if (!manifest.items.every((item) => item.image)) throw new WorkflowError('全局美术审阅每项均须提供实际图片');
  if (manifest.kind === 'global-style-sketches') {
    if (manifest.mode !== 'select-one' || manifest.items.length !== 3 || typeof manifest.hasCharacters !== 'boolean'
      || new Set(manifest.items.map(({ image }) => image.sha256)).size !== 3) {
      throw new WorkflowError('风格草图须包含三张独立图片、角色适用性及单项选择');
    }
    requireStyleDecision(repo, workItemPath, work, manifest.styleDecisionRef);
  } else if (manifest.kind === 'global-style-refinement') {
    validateRefinement(repo, workItemPath, work, manifest);
  } else {
    if (manifest.mode !== 'all') throw new WorkflowError('角色设定须整批审阅');
    requireRefinementDecision(repo, workItemPath, work, manifest.refinementDecisionRef);
  }
}
