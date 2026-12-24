import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

/** 角色卡继承选稿，独立基线继承最后一张适用卡。只沿上游读取，避免遍历下游审阅时递归。 */
function requireArtDecision(repo, workItemPath, work, ref, forCharacters) {
  const { bytes } = readReferenced(repo, ref, '风格草图决定', 1024 * 1024);
  let decision;
  let manifest;
  try {
    decision = JSON.parse(bytes);
    manifest = JSON.parse(readReferenced(repo, decision.manifestRef, '风格草图清单', 1024 * 1024).bytes);
  } catch {
    throw new WorkflowError('风格草图决定或清单无效');
  }
  const sketches = manifest.kind === 'global-style-sketches';
  if (decision.stage !== '4' || decision.kind !== manifest.kind || decision.decision !== 'APPROVED'
    || decision.workItemId !== work.workItemId || manifest.workItemId !== work.workItemId
    || manifest.stage !== '4' || (!sketches && manifest.kind !== 'global-character-design')) {
    throw new WorkflowError('须绑定同工作项当前已确认的风格草图或角色设定');
  }
  if (forCharacters && (!sketches || manifest.hasCharacters !== true)) {
    throw new WorkflowError('角色设定须绑定包含角色的风格草图');
  }
  if (!forCharacters && !canConfirmBaseline(manifest)) {
    throw new WorkflowError('首批含角色时，全局视觉基线须引用已确认的角色设定');
  }
  const binding = bindingFor(repo, workItemPath, work, decision.manifestRef, manifest);
  const slot = currentSlot(binding);
  if (!slot || !sameRef(ref, slot.decisionRef) || currentDecision(binding, slot)?.decision !== 'APPROVED') {
    throw new WorkflowError('风格草图或角色设定决定已变化，请重新确认');
  }
  validateStage4ArtReview(repo, workItemPath, work, manifest);
  // 选稿只消费选中原图，角色卡整批确认，任一图页被替换都须重新确认。
  const selected = sketches ? manifest.items.filter(({ id }) => id === decision.selectedId) : manifest.items;
  if (!selected.length) throw new WorkflowError('风格草图选中图片缺失');
  for (const item of selected) {
    imageType(readReferenced(repo, item.image, '已确认美术原图', 15 * 1024 * 1024).bytes);
    for (const file of item.artifacts ?? []) readReferenced(repo, file, '已确认美术依据');
  }
}

/** 合并确认只适用于本轮所有视觉取舍都已展示的最后一张美术卡。 */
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

/** 同份审阅会在打开、确认和工程交接时多次校验，只缓存已解码通过的内容摘要。 */
const verifiedNavigationImages = new Set();

/** 仅检查全屏跳转合成稿的覆盖范围，不对拆分素材和场景内等待组件施加不透明要求。 */
function validateNavigationImage(repo, ref) {
  const { bytes } = readReferenced(repo, ref, '全屏跳转加载稿', 15 * 1024 * 1024);
  if (verifiedNavigationImages.has(ref.sha256)) return;
  imageType(bytes);
  const decoder = fileURLToPath(new URL('./flutter-image-inspection.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [decoder, '--loading-composite'], {
    input: bytes, encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  if (result.status !== 0 || result.error) throw new WorkflowError('全屏跳转加载稿解码失败，请检查原图和图片解码环境');
  if (!JSON.parse(result.stdout).valid) {
    throw new WorkflowError('请为全屏跳转加载稿合成独立背景，导出每帧都铺满画布的不透明完整画面。透明主体和动效请留作分层素材。');
  }
  if (verifiedNavigationImages.size >= 64) verifiedNavigationImages.delete(verifiedNavigationImages.values().next().value);
  verifiedNavigationImages.add(ref.sha256);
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
  // 两种基线都要复验风格与选稿，避免草图重置后继续沿用角色稿。
  validateStage4ArtReview(repo, workItemPath, work, baseline);
  if (merged) {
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
  const navigation = items.find(item => item.id === 'navigation-progress');
  if (navigation) validateNavigationImage(repo, navigation.image);
}

/** 阶段 4 将整批实际图片和当前上游人工决定绑定到同一工作项。 */
export function validateStage4ArtReview(repo, workItemPath, work, manifest) {
  if (manifest.confirmVisualBaseline !== undefined
    && (manifest.confirmVisualBaseline !== true || manifest.stage !== '4' || !canConfirmBaseline(manifest))) {
    throw new WorkflowError('仅无首批角色的草图选稿或首批角色设定整卡可声明 confirmVisualBaseline 为 true');
  }
  if (manifest.kind === 'loading-design') return validateLoadingDesign(repo, workItemPath, work, manifest);
  if (manifest.kind === 'global-visual-baseline') {
    // 没有风格首卡的独立来源可直接送审。进入图片选稿流程后，直接开卡也须核对前置决定。
    if (!manifest.artDecisionRef) {
      const hasStyle = listProjectWorkshopReviewResults(repo, workItemPath, work)
        .some(({ phaseId, kind }) => phaseId === 'foundation-engineering' && kind === 'global-style');
      if (!hasStyle) return;
      throw new WorkflowError('独立视觉基线须用 artDecisionRef 绑定已确认的无角色草图选稿或首批角色设定');
    }
    return requireArtDecision(repo, workItemPath, work, manifest.artDecisionRef, false);
  }
  if (!['global-style-sketches', 'global-character-design'].includes(manifest.kind)) return;
  if (work.stack === 'nodejs' || work.workflowMode === 'light') throw new WorkflowError('全局美术草图与角色设定仅适用于标准客户端基础工程');
  if (!manifest.items.every((item) => item.image)) throw new WorkflowError('全局美术审阅每项均须提供实际图片');
  if (manifest.kind === 'global-style-sketches') {
    if (manifest.mode !== 'select-one' || manifest.items.length !== 3 || typeof manifest.hasCharacters !== 'boolean'
      || new Set(manifest.items.map(({ image }) => image.sha256)).size !== 3) {
      throw new WorkflowError('风格草图须包含三张独立图片、角色适用性及单项选择');
    }
    requireStyleDecision(repo, workItemPath, work, manifest.styleDecisionRef);
  } else {
    if (manifest.mode !== 'all') throw new WorkflowError('角色设定须整批审阅');
    requireArtDecision(repo, workItemPath, work, manifest.sketchDecisionRef, true);
  }
}
