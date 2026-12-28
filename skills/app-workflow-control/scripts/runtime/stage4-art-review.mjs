import { checkCandidates, checkUIManifest, selectedUI, uiRecipe, UI_IDS, UI_STANDARDS } from './global-ui-standards.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkedReviewChoices } from './project-review-choices.mjs';
import { WorkflowError } from './io.mjs';
import { verifyTuningReference } from './visual-tuning.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, imageType, readReferenced } from './stage5-review-records.mjs';
import { checkStage4StyleDraft } from './stage4-style-review-tools.mjs';

/** 比较两个已冻结文件的路径与摘要，避免跨版本拼接审阅决定。 */
function sameRef(first, second) {
  return first?.path === second?.path && first?.sha256 === second?.sha256;
}

/** 仅接受当前工作项实际确认的风格方案作为草图依据。 */
function requireStyleDecision(repo, workItemPath, work, ref) {
  const approved = listProjectWorkshopReviewResults(repo, workItemPath, work)
    .find(({ phaseId, kind, decision }) => phaseId === 'foundation-engineering' && kind === 'global-style' && decision === 'APPROVED');
  if (!approved?.reviewRef || !sameRef(ref, approved.reviewRef)) throw new WorkflowError('风格草图须绑定当前已确认的全局风格方案');
  const { bytes } = readReferenced(repo, ref, '全局风格决定', 1024 * 1024);
  const decision = JSON.parse(bytes);
  const checked = checkStage4StyleDraft({ repo, workItem: workItemPath, proposalPath: decision.targetRef?.path });
  if (!sameRef(ref, checked.metadata.decisionRef)) throw new WorkflowError('全局风格决定已变化');
}

/** 每种专项按项目需要独立启用，角色示范只表达设计语言。 */
const BOARD_IDS = new Set(['environment', 'materials', 'character-style', ...UI_IDS, 'effects']);

/** 从已展示图页的标题直接生成三选一控件，不能另传与图片无关的选项。 */
export function stage4ArtChoices(manifest) {
  if (manifest.kind !== 'global-art-boards') return;
  const candidates = UI_IDS.map(id => manifest.items.find(item => item.id === id));
  if (!candidates.some(Boolean)) return;
  if (!candidates.every(item => item?.title?.trim()) || new Set(candidates.map(item => item.title.trim())).size !== 3) {
    throw new WorkflowError('UI 方案须同时提供 ui-a、ui-b、ui-c 三张独立图片和各不相同的标题');
  }
  const options = candidates.map(({ title }, index) => ({ id: 'o' + (index + 1), label: title.trim() }));
  return { groups: [{ id: 'q1', title: '选择 UI 方案', multiple: false, options }] };
}

/** 沿已确认的上游卡逐级复核，供定稿、加载和阶段 5 复用提前制作的角色时共同调用。 */
export function requireArtDecision(repo, workItemPath, work, ref, expectedKind) {
  const label = expectedKind === 'global-visual-baseline' ? '全局视觉' : '上游美术';
  const kinds = [expectedKind].flat();
  const { bytes } = readReferenced(repo, ref, label + '决定', 1024 * 1024);
  let decision;
  let manifest;
  try {
    decision = JSON.parse(bytes);
    manifest = JSON.parse(readReferenced(repo, decision.manifestRef, label + '清单', 1024 * 1024).bytes);
  } catch {
    throw new WorkflowError(label + '决定或清单已变化，请重新核对');
  }
  if (decision.stage !== '4' || manifest?.stage !== '4' || decision.kind !== manifest.kind || decision.decision !== 'APPROVED'
    || decision.workItemId !== work.workItemId || manifest.workItemId !== work.workItemId
    || decision.reviewId !== manifest.reviewId || !kinds.includes(manifest.kind)) {
    throw new WorkflowError('须绑定同工作项已确认的上游美术决定：' + kinds.join(' 或 '));
  }
  const binding = bindingFor(repo, workItemPath, work, decision.manifestRef, manifest);
  const slot = currentSlot(binding);
  if (!slot || consumesReview(manifest, slot.invalidInputs ?? []) || !sameRef(ref, slot.decisionRef) || currentDecision(binding, slot)?.decision !== 'APPROVED') {
    throw new WorkflowError('上游美术决定已失效，请重新确认');
  }
  // 合成和冻结前复核实际签发的规范文档，避免模块交接时才发现缺失或替换。
  if (manifest.kind === UI_STANDARDS) {
    for (const key of ['artRef', 'technicalRef', 'settingsRef']) readReferenced(repo, decision.visualStandard?.[key], '公共 UI 规范附件');
  }
  const sourceImages = validateStage4ArtReview(repo, workItemPath, work, manifest) ?? new Set();
  // 复用专项决定时连同 UI 选项核验，避免将整卡批准误当成默认选择第一张。
  if (manifest.kind === 'global-art-boards') {
    const { summary } = checkedReviewChoices(stage4ArtChoices(manifest), decision.decision, decision.choiceAnswers);
    if (decision.userText !== summary) throw new WorkflowError('专项设定中的 UI 选稿与确认记录不一致');
  }
  const selected = manifest.mode === 'select-one' ? manifest.items.filter(({ id }) => id === decision.selectedId) : manifest.items;
  if (!selected.length) throw new WorkflowError('全局美术选中图片缺失');
  for (const item of selected) {
    if (item.tuningRef) verifyTuningReference(repo, work, item, manifest);
    if (item.image) imageType(readReferenced(repo, item.image, '已确认美术原图', 15 * 1024 * 1024).bytes);
    for (const entry of [item, ...(item.children ?? [])]) {
      for (const file of entry.artifacts ?? []) readReferenced(repo, file, '已确认美术依据');
    }
  }
  // 未选草图不作为正式依据，但也不能改名后冒充新制的专项图或合成稿。
  for (const item of manifest.items) if (item.image) sourceImages.add(item.image.sha256);
  return { decision, manifest, sourceImages };
}

/** 可选项目说明会原样投影到审阅卡，拒绝空白、非文本或过长的说明。 */
function hasExplanation(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;
}

/** 无 UI 的项目只说明原因，不能用一两张局部示意图代替独立的 UI 比选。 */
function validateArtBoards(manifest, sketch, chosenStyle) {
  if (manifest.uiReference || manifest.uiStandardsDecisionRef || manifest.items.some(item => item.id === 'controls-icons' || item.category || item.generationRef
    || (!UI_IDS.includes(item.id) && (item.controlIds || item.features || item.comparison))
    || item.visualSettings?.some(row => row.kind === 'controls'))) {
    throw new WorkflowError('请先确认 UI 方向，公共控件只能在独立 global-ui-standards 卡制作确认');
  }
  if (manifest.mode !== 'all' || manifest.items.some(item => !BOARD_IDS.has(item.id) || !hasExplanation(item.description))
    || new Set(manifest.items.map(({ image }) => image.sha256)).size !== manifest.items.length) {
    throw new WorkflowError('专项设定须整卡审阅，每个适用专项须使用指定标识，提供独立图片和说明');
  }
  if (stage4ArtChoices(manifest)) {
    if (!hasExplanation(manifest.uiContext) || manifest.uiOmittedReason !== undefined) {
      throw new WorkflowError('UI 三选一须用 uiContext 说明三图共同的场景或核心任务，不得同时声明省略原因');
    }
    checkCandidates(manifest, chosenStyle);
  } else if (!hasExplanation(manifest.uiOmittedReason) || /^(无|不适用|跳过|无界面|无UI|N\/A)$/iu.test(manifest.uiOmittedReason.trim()) || manifest.uiContext !== undefined) {
    throw new WorkflowError('无 UI 比选时须用 uiOmittedReason 说明不适用原因');
  }
  if (manifest.earlyCharacterReason !== undefined && !hasExplanation(manifest.earlyCharacterReason)) {
    throw new WorkflowError('确需提前设计核心角色时须用 earlyCharacterReason 说明具体用途');
  }
  if (!sketch.hasCharacters && (manifest.earlyCharacterReason || manifest.items.some(item => item.id === 'character-style'))) {
    throw new WorkflowError('角色风格示范和提前角色设定须绑定包含角色的风格草图');
  }
}

/** 仅按适用的加载视图比较创意，独立提交的 Toast 不参与备选方向的去重。 */
function validateLoadingIdeas({ loadingIdeas, recommendationReason }, views) {
  if (!Array.isArray(loadingIdeas) || loadingIdeas.length < 2 || typeof recommendationReason !== 'string' || !recommendationReason.trim()) {
    throw new WorkflowError('加载设计须提供至少两种项目创意 loadingIdeas 和推荐理由 recommendationReason');
  }
  const names = new Set();
  const actions = new Set();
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

/** 同卡确认适用的加载视图和一份 Toast 方案，二者共用已确认的全局视觉依据。 */
function validateLoadingDesign(repo, workItemPath, work, manifest) {
  if (work.stack === 'nodejs' || work.workflowMode === 'light') throw new WorkflowError('加载设计仅适用于标准客户端基础工程');
  const ref = manifest.baselineDecisionRef;
  if (!ref?.path) throw new WorkflowError('加载设计须绑定已确认的全局视觉决定 baselineDecisionRef');
  requireArtDecision(repo, workItemPath, work, ref, 'global-visual-baseline');
  const { items, omittedReason } = manifest;
  if (manifest.mode !== 'all' || items.filter(({ id }) => id === 'toast').length !== 1) {
    throw new WorkflowError('加载设计须与一份 Toast 方案（id 为 toast）同卡整批确认');
  }
  // Toast 不计入加载场景数，不能用它补足缺失的等待层或跳转页。
  const views = items.map(({ id }) => id).filter(id => id !== 'toast');
  if (!views.length || views.some(id => !['scene-wait', 'navigation-progress'].includes(id))) {
    throw new WorkflowError('须至少提供一个加载视图，仅可使用 scene-wait 或 navigation-progress');
  }
  if (views.length === 1 && !(typeof omittedReason === 'string' && omittedReason.trim())) {
    throw new WorkflowError('只提供一个加载视图时须用 omittedReason 说明另一视图的不适用原因');
  }
  if (items.some(({ image, description }) => !image || !hasExplanation(description))
    || new Set(items.map(({ image }) => image.sha256)).size !== items.length) {
    throw new WorkflowError('加载视图和 Toast 方案须分项提供独立设计图及项目说明');
  }
  validateLoadingIdeas(manifest, views);
  const navigation = items.find(item => item.id === 'navigation-progress');
  if (navigation) validateNavigationImage(repo, navigation.image);
}

/** 标准图片路线逐级绑定同一工作项的决定，向下游传递原图摘要以防占位图充当定稿。 */
export function validateStage4ArtReview(repo, workItemPath, work, manifest) {
  if (manifest.confirmVisualBaseline !== undefined) {
    throw new WorkflowError('不得用 confirmVisualBaseline 合并确认，请在专项设定通过后单独送审完整画面合成稿');
  }
  if (manifest.kind === 'loading-design') return validateLoadingDesign(repo, workItemPath, work, manifest);
  if (!['global-style-sketches', 'global-art-boards', UI_STANDARDS, 'global-character-design', 'global-visual-baseline'].includes(manifest.kind)) return;
  if (manifest.kind === 'global-visual-baseline' && !manifest.artDecisionRef) {
    // 所有正式图形路线都须验证来源，编辑器导出稿不能绕过风格、选型和规范确认。
    throw new WorkflowError('完整画面合成稿须用 artDecisionRef 绑定已确认的专项设定或提前角色设定');
  }
  if (work.stack === 'nodejs' || work.workflowMode === 'light') throw new WorkflowError('全局美术设定仅适用于标准客户端基础工程');
  if (!manifest.items.every(item => item.image)) throw new WorkflowError('全局美术审阅每项均须提供实际图片');
  if (manifest.kind === 'global-style-sketches') {
    if (manifest.mode !== 'select-one' || manifest.items.length !== 3 || typeof manifest.hasCharacters !== 'boolean'
      || new Set(manifest.items.map(({ image }) => image.sha256)).size !== 3) {
      throw new WorkflowError('风格草图须包含三张独立图片、角色适用性及单项选择');
    }
    return requireStyleDecision(repo, workItemPath, work, manifest.styleDecisionRef);
  }
  const boards = manifest.kind === 'global-art-boards';
  const characters = manifest.kind === 'global-character-design';
  const standards = manifest.kind === UI_STANDARDS;
  const expected = boards ? 'global-style-sketches' : (characters || standards)
    ? 'global-art-boards' : ['global-art-boards', 'global-character-design'];
  const parentRef = boards ? manifest.sketchDecisionRef : manifest.artDecisionRef;
  const source = requireArtDecision(repo, workItemPath, work, parentRef, expected);
  const { manifest: parent, sourceImages } = source;
  if (manifest.items.some(item => sourceImages.has(item.image.sha256))) {
    throw new WorkflowError('专项、公共规范、提前角色和完整画面合成稿须提供独立新稿，不能复用上游原图');
  }
  if (boards) {
    validateArtBoards(manifest, parent, parent.items.find(item => item.id === source.decision.selectedId).image);
    return sourceImages;
  }
  if (manifest.mode !== 'all') throw new WorkflowError('公共 UI 规范、提前角色和完整画面合成稿须整批审阅');
  if (characters) {
    if (!parent.earlyCharacterReason) throw new WorkflowError('专项设定未确认提前制作理由，正式角色请在阶段 5 V2.0 设计');
    return sourceImages;
  }
  if (!standards && parent.kind === 'global-art-boards' && parent.earlyCharacterReason) {
    throw new WorkflowError('专项设定已声明提前角色需求，合成稿须绑定已确认的提前角色设定');
  }
  const early = parent.kind === 'global-character-design' ? source : undefined;
  const boardRef = early ? parent.artDecisionRef : parentRef;
  const board = early ? requireArtDecision(repo, workItemPath, work, boardRef, 'global-art-boards') : source;
  if (!selectedUI(board)) {
    if (standards || manifest.uiReference || manifest.uiStandardsDecisionRef
      || manifest.items.some(item => UI_IDS.includes(item.id) || item.controlIds || item.id === 'controls-icons')) throw new WorkflowError('无 UI 的专项决定不能附加公共控件');
    return sourceImages;
  }
  let approved;
  if (standards && manifest.uiStandardsDecisionRef) throw new WorkflowError('公共规范不能预先指定确认决定');
  if (!standards) {
    if (!manifest.uiStandardsDecisionRef) throw new WorkflowError('须先确认公共 UI 规范，合成稿须提供 uiStandardsDecisionRef');
    approved = requireArtDecision(repo, workItemPath, work, manifest.uiStandardsDecisionRef, UI_STANDARDS);
    if (!sameRef(approved.manifest.artDecisionRef, boardRef)) throw new WorkflowError('公共 UI 规范未绑定当前专项选择');
    for (const hash of approved.sourceImages) sourceImages.add(hash);
    if (manifest.items.some(item => sourceImages.has(item.image.sha256))) throw new WorkflowError('不能将公共规范原图充当合成稿');
  }
  checkUIManifest(repo, work, manifest, uiRecipe(board, approved, early));
  return sourceImages;
}
