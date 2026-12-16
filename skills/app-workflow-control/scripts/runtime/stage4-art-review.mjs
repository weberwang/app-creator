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
  for (const file of selected.artifacts ?? []) readReferenced(repo, file, '已确认草图依据');
  requireStyleDecision(repo, workItemPath, work, manifest.styleDecisionRef);
}

/** 合并确认只适用于本轮所有视觉取舍都已展示的最后一张游戏美术卡。 */
function canConfirmBaseline(manifest) {
  return manifest.kind === 'global-character-design'
    || (manifest.kind === 'global-style-sketches' && manifest.hasCharacters === false);
}

/** 核对每个构思的项目来源与适用画面，语义差异和视觉效果仍交由审阅者判断。 */
function validateLoadingIdeas({ loadingIdeas, recommendationReason, items }) {
  if (!Array.isArray(loadingIdeas) || loadingIdeas.length < 2 || typeof recommendationReason !== 'string' || !recommendationReason.trim()) {
    throw new WorkflowError('加载设计须提供至少两种项目创意 loadingIdeas 和推荐理由 recommendationReason');
  }
  const names = new Set();
  const actions = new Set();
  const views = items.map(({ id }) => id);
  for (const idea of loadingIdeas) {
    if (!['name', 'source', ...views].every((key) => typeof idea?.[key] === 'string' && idea[key].trim())) {
      throw new WorkflowError('每种加载创意须写明名称、项目内容来源和每个适用视图的具体表现');
    }
    // 只换名称或灵感描述不能算作另一套呈现方式。
    const name = idea.name.trim();
    const action = JSON.stringify(views.map((id) => idea[id].replace(/\s+/gu, '')));
    if (names.has(name) || actions.has(action)) throw new WorkflowError('加载创意名称和整组画面表现不能重复');
    names.add(name);
    actions.add(action);
  }
}

/** 加载显示是两个不同的使用场景，不能选一张替代另一张或沿用失效的全局方向。 */
function validateLoadingDesign(repo, workItemPath, work, manifest) {
  if (work.stack === 'nodejs' || work.workflowMode === 'light') throw new WorkflowError('加载设计仅适用于标准客户端基础工程');
  const ref = manifest.baselineDecisionRef;
  if (!ref?.path) throw new WorkflowError('加载设计须绑定已确认的全局视觉决定 baselineDecisionRef');
  let decision;
  let baseline;
  try {
    decision = JSON.parse(readReferenced(repo, ref, '全局视觉决定', 1024 * 1024).bytes);
    baseline = JSON.parse(readReferenced(repo, decision.manifestRef, '全局视觉清单', 1024 * 1024).bytes);
  } catch {
    throw new WorkflowError('加载设计引用的全局视觉决定或清单已变化，请重新核对');
  }
  const merged = baseline?.confirmVisualBaseline === true && decision.confirmVisualBaseline === true && canConfirmBaseline(baseline);
  if (baseline?.stage !== '4' || (!merged && baseline.kind !== 'global-visual-baseline') || baseline.workItemId !== work.workItemId) {
    throw new WorkflowError('加载设计须引用同一基础工程的全局视觉基线');
  }
  const binding = bindingFor(repo, workItemPath, work, decision.manifestRef, baseline);
  const slot = currentSlot(binding);
  if (!slot || !sameRef(slot.decisionRef, ref) || currentDecision(binding, slot)?.decision !== 'APPROVED') {
    throw new WorkflowError('加载设计引用的全局视觉决定未通过或已失效');
  }
  // 合并卡不另签一条基线决定。复验原卡、选稿及画法，避免草图重置后继续沿用角色稿。
  if (merged) {
    validateStage4ArtReview(repo, workItemPath, work, baseline);
    if (baseline.mode === 'select-one' && !baseline.items.some(item => item.id === decision.selectedId)) {
      throw new WorkflowError('合并确认的全局视觉基线缺少有效选稿');
    }
  }
  // 清单本身未改时也要复查已选稿件，防止原路径换图后仍按旧基线继续制作。
  for (const item of baseline.items) {
    if (decision.selectedId && item.id !== decision.selectedId) continue;
    if (item.image) imageType(readReferenced(repo, item.image, '已确认全局视觉稿', 15 * 1024 * 1024).bytes);
    for (const file of item.artifacts ?? []) readReferenced(repo, file, '全局视觉依据');
  }
  const items = manifest.items;
  if (manifest.mode !== 'all' || !items.every(({ id, image, description }) =>
    ['scene-wait', 'navigation-progress'].includes(id) && image && description?.trim())
    || new Set(items.map(({ image }) => image.sha256)).size !== items.length
    || (items.length === 1 && !(typeof manifest.omittedReason === 'string' && manifest.omittedReason.trim()))) {
    throw new WorkflowError('场景内等待层与跳转加载进度页须分项提供独立设计图及项目分析，整批确认；缺一项时须说明不适用原因');
  }
  validateLoadingIdeas(manifest);
}

/** 阶段 4 将整批实际图片和当前上游人工决定绑定到同一工作项。 */
export function validateStage4ArtReview(repo, workItemPath, work, manifest) {
  if (manifest.confirmVisualBaseline !== undefined
    && (manifest.confirmVisualBaseline !== true || manifest.stage !== '4' || !canConfirmBaseline(manifest))) {
    throw new WorkflowError('仅无首批角色的草图选稿或首批角色设定整卡可声明 confirmVisualBaseline 为 true');
  }
  if (manifest.kind === 'loading-design') return validateLoadingDesign(repo, workItemPath, work, manifest);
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
