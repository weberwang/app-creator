import { isDesignProposal } from './figma-app-contract.mjs';
import { assertDisplayResponsibilities } from './display-responsibility.mjs';
import { assertExperienceReady, previewExperience } from './artifacts.mjs';
import { workshopDeliverySummary } from './workshop-delivery-summary.mjs';
import { assertProductionIntegrity } from './production-integrity.mjs';
import { CONTENT_REVIEW, GAME_STACKS, VERSION_REVIEW } from './constants.mjs';
import { assertIncrementPlan, assertIncrementVerification } from './module-increment.mjs';
import { moduleReviewChoices } from './project-review-choices.mjs';
import { assertGrayboxAnswer, grayboxChoices } from './game-graybox.mjs';
import { MAX_VISUAL_MANIFEST, workshopFeedbackPlan, workshopLevelPlan, workshopRevisionImpact, workshopUIPlan } from './app-workshop-preview-summary.mjs';
import { assertLevelRelease, getLevelPlan } from './level-production.mjs';
import { bindWorkSource, getWorkSource } from './work-source.mjs';
import { matchesProductionSource, readBoundProductionScope } from './production-scope.mjs';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, displayedImagePath, imageType,
  readReferenced, reviewStageRoot } from './stage5-review-records.mjs';
import { validateBreakdownCard } from './v4-model-breakdown.mjs';
import { bindV3LayoutElements, normalizeV3Review } from './v3-review-model.mjs';
import { assertV3Scope } from './v3-scene-routing.mjs';
import { layoutDesignSource, resolveDecompositionImage } from './v3-review-image.mjs';
import { verifyAssetImage } from './v4-image-preview.mjs';
import { collectPreviewSources } from './review-preview-sources.mjs';
import { validateV4ModelPreview, V4_MODEL_PREVIEW_LIMIT } from './v4-model-preview.mjs';
import { readV4Media } from './v4-media-preview.mjs';
import { assertPlatformReleaseCandidate } from './platform-release-state.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { stage4ArtChoices, validateStage4ArtReview } from './stage4-art-review.mjs';
import { assertModuleArtReady, validateModuleArtReview } from './module-art-direction.mjs';
import { visualSettings, visualNote } from './visual-settings.mjs';
import { tuningRecommendations } from './visual-tuning.mjs';
import { assertIndependentModuleDrafts } from './visual-baseline-identity.mjs';
import { normalizeV4Animation } from './v4-frame-animation.mjs';
import { assertTargetCard, isTargetReview } from './target-review.mjs';
import { reviewGameScope, reviewModuleContent } from './game-content-review.mjs';
import { gameAcceptance } from './game-final-acceptance.mjs';
import { reviewCollections } from './content-production.mjs';
import { sameContentRef } from './game-content-status.mjs';
import { assertCombinedEntityReceipt, combinedEntityPlan } from './module-entity-combined.mjs';
import { assertEnvironmentReview } from './world3d-environment.mjs';

/** 各视觉阶段允许发起的独立审阅类型。 */
export const KINDS = {
  V1: ['module-plan', 'display-requirements', 'blockout', CONTENT_REVIEW],
  V2: ['module-art-design', 'formal-design', 'decomposition', 'layout', 'native-handoff', 'model-breakdown', 'asset-review', 'integration-review', 'frame-animation'],
  V3: [],
  V4: ['runtime-acceptance', VERSION_REVIEW],
};
/** 工程证据审阅绑定的工作项、阶段及适用范围。 */
export const EVIDENCE_STAGES = {
  '4': { kinds: ['foundation-review', 'global-visual-baseline', 'global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design', 'loading-design'], stageId: 'foundation-engineering', type: 'FOUNDATION', label: '阶段 4 · 基础工程' },
  '6': { kinds: ['cross-module-review'], stageId: 'cross-module-integration', type: 'INTEGRATION', purpose: 'feature', label: '阶段 6 · 跨模块集成' },
  '7': { kinds: ['final-acceptance'], stageId: 'global-integration-validation', type: 'INTEGRATION', purpose: 'final', label: '阶段 7 · 整体验收' },
  '8': { kinds: ['release-candidate'], stageId: 'release', type: 'RELEASE', label: '阶段 8 · 平台候选验收' },
};
/** 工程证据卡的可选类别。 */
export const EVIDENCE_KINDS = Object.values(EVIDENCE_STAGES).flatMap(({ kinds }) => kinds);
/** 基础工程可在技术验证前先行选定的视觉材料。 */
export const EVIDENCE_SELECTIONS = new Set(['global-visual-baseline', 'global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design', 'loading-design']);

/** 记录字段必须有可供用户辨认的真实内容。 */
function text(value, label, max = 1000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new WorkflowError(`${label}必须是长度不超过 ${max} 的非空文本`);
  }
  return value;
}

/** 从当前清单读取并检查 GLB，导出的其他引擎格式仍作为关联工件。 */
export function readModelBytes(repo, ref, read = readReferenced) {
  const { bytes } = read(repo, ref, 'V2 模型预览', V4_MODEL_PREVIEW_LIMIT);
  validateV4ModelPreview(bytes);
  return bytes;
}

/** 根据真实工作项状态判断当前阶段是否允许人工审阅。 */
function validateWorkStage(work, stage, kind) {
  if (Object.hasOwn(EVIDENCE_STAGES, stage)) {
    const evidence = EVIDENCE_STAGES[stage];
    // 代表稿须先人工选择，基础工程验证可在其后独立完成。
    const states = EVIDENCE_SELECTIONS.has(kind)
      ? ['PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED'] : ['VALIDATING', 'PASSED'];
    if (!evidence.kinds.includes(kind) || work.stageId !== evidence.stageId || work.workItemType !== evidence.type
      || (evidence.purpose && work.integrationPurpose !== evidence.purpose)
      || !states.includes(work.globalState)) {
      throw new WorkflowError('当前工作项、阶段或工程验证状态与证据审阅不匹配');
    }
    return;
  }
  if (work.stageId !== 'scene-production' || !Object.hasOwn(KINDS, stage) || !KINDS[stage].includes(kind)) {
    throw new WorkflowError('审阅阶段或类别与阶段 5 不匹配');
  }
  if (stage === 'V2' && !work.visual) throw new WorkflowError('无视觉模块不支持视觉生产材料编辑');
  if (kind === 'native-handoff' && !['figma-app', 'world-2d', 'world-3d'].includes(work.visual.designRoute)) {
    throw new WorkflowError('原生交接审阅只适用于 Figma 或二维、三维世界路线');
  }
  const current = work.visual?.stage ?? work.moduleStage;
  const states = kind === VERSION_REVIEW ? ['COMPLETE'] : stage === 'V4' ? ['VALIDATING'] : ['PROPOSAL', 'REVIEW'];
  if ((!work.visual && work.workItemType !== 'MODULE') || current !== stage || !states.includes(work.globalState)) {
    throw new WorkflowError('当前模块未处于可审阅的阶段或状态');
  }
}

/** 试玩指引随本版清单冻结。把已有工程观察与待用户判断的感受分开，避免自动生成通过结论。 */
function playtestGuide(work, playtest) {
  if (playtest === undefined) return;
  if (!GAME_STACKS.includes(work.stack) || !Array.isArray(playtest?.focus) || !playtest.focus.length || playtest.focus.length > 3) {
    throw new WorkflowError('游戏 V4 的 playtest 须提供 1～3 个试玩重点');
  }
  const entry = text(playtest.entry, '游戏 V4 试玩入口');
  const observed = text(playtest.observed, '游戏 V4 工程核对结果');
  const focus = playtest.focus.map(item => text(item, '游戏 V4 试玩重点', 300).trim());
  if (new Set(focus).size !== focus.length) throw new WorkflowError('V4 试玩重点不能重复');
  return ['### 正式试玩', '试玩入口 · ' + entry, '工程核对 · ' + observed, '请实际体验后确认，或直接描述想调整的地方。',
    focus.map(item => '- ' + item).join('\n')].join('\n\n');
}

/** 当前工程证据可能只有路径，卡片仍须提供其实际路径，以便在提交和推进时重新验签。 */
function assertRuntimeInputs(repo, work, manifest, read, first) {
  read(repo, work.moduleRunRef, 'V4 运行冻结记录');
  if (manifest.mode !== 'all') throw new WorkflowError('V4 必须整卡审阅本次运行结果');
  const guide = playtestGuide(work, manifest.playtest);
  for (const field of ['evidenceRef', 'productionGroupsRef']) {
    const expected = work[field], actual = manifest[field];
    if (!actual?.path || !expected?.path || fileIdentityKey(repo, actual.path) !== fileIdentityKey(repo, expected.path)
    ) {
      throw new WorkflowError('V4 须绑定当前 ' + field + ' 的路径');
    }
    // 只向游戏的正式审阅卡追加本轮试玩提示。大清单仍流式验签，不因预览上限阻断验收。
    const preview = first && field === 'productionGroupsRef' && GAME_STACKS.includes(work.stack);
    const size = preview && lstatSync(repoPath(repo, actual.path, '生产分组').absolute, { throwIfNoEntry: false })?.size;
    const { bytes } = read(repo, actual, 'V4 ' + field, size && size <= MAX_VISUAL_MANIFEST ? MAX_VISUAL_MANIFEST : undefined);
    if (first && field === 'productionGroupsRef') appendReviewNotes(repo, work, first, bytes, guide);
  }
  if (work.visual?.designRoute === 'world-3d') {
    const note = assertEnvironmentReview(repo, work, manifest);
    if (first) {
      first.description = [first.description, note].filter(Boolean).join('\n\n');
      first.descriptionHtml = renderWorkshopMarkdown(first.description);
    }
  }
}

/** 修改和试玩提示只出现在原卡说明中，不改变原清单、选择项或用户决定。 */
function appendReviewNotes(repo, work, first, bytes, guide) {
  const impact = workshopRevisionImpact(repo, work);
  const level = GAME_STACKS.includes(work.stack) && workshopLevelPlan(repo, work);
  const feedback = bytes && workshopFeedbackPlan(repo, work, 'V4', bytes);
  const ui = workshopUIPlan(repo, work);
  if (!impact && !level && !feedback && !ui && !guide) return;
  const notes = [];
  if (impact) notes.push(impact.title + ' · ' + impact.text, impact.items.map(item => '- ' + item).join('\n'));
  if (level) notes.push('本批关卡计划 · ' + level);
  if (ui) notes.push(ui.title + ' · ' + ui.text);
  if (feedback) {
    first.feedbackPlan = feedback;
    notes.push('试玩关注点 · 对照生产方案感受响应和强弱', feedback.items.map(item => '- ' + item).join('\n'));
  }
  first.description = [guide, first.description, ...notes].filter(Boolean).join('\n\n');
  first.descriptionHtml = renderWorkshopMarkdown(first.description);
}

/** 阶段放行只认当前槽的批次、决定、工作项和实际版本，已撤回的批准文件不能再次使用。 */
export function assertModuleDecision(repo, work, stage, kind, decisionRef) {
  if (!((stage === 'V1' && kind === 'module-plan') || (stage === 'V2' && kind === 'formal-design')
      || (stage === 'V4' && kind === 'runtime-acceptance'))) {
    throw new WorkflowError('模块决定仅适用于 V1 方案、V2.1 设计稿或 V4 验收');
  }
  const workItemPath = getWorkSource(work);
  if (!workItemPath) throw new WorkflowError('模块审阅须从实际工作项核对');
  if (!decisionRef && stage === 'V1' && work.moduleIncrementRef) return assertIncrementPlan(repo, work);
  if (!decisionRef && stage === 'V4' && work.moduleVerificationRef) return assertIncrementVerification(repo, work);
  const { decision, manifest } = moduleApproval(repo, work, workItemPath, stage, kind, decisionRef);
  const { choices } = validateManifest(repo, work, manifest, kind, true, undefined, { historical: true, approvedPlan: stage === 'V1' });
  if (stage === 'V1') {
    assertGrayboxAnswer(choices, decision);
    assertCombinedEntityReceipt(repo, combinedEntityPlan(repo, work), decision);
  }
  return decision;
}

/** 先核实当前槽、正式方案和真实提交，再决定是否还需读取展示材料。 */
function moduleApproval(repo, work, workItemPath, stage, kind, decisionRef) {
  const record = JSON.parse(readReferenced(repo, decisionRef, '模块审阅决定', 1024 * 1024).bytes);
  const { ref, manifest } = readManifest(repo, work, record.manifestRef?.path);
  if (stage !== manifest?.stage || manifest.kind !== kind || manifest.workItemId !== work.workItemId
      || (stage === 'V1' && !(work.visual?.modulePlanRef ?? work.modulePlanRef))
      || (stage === 'V2' && !isTargetReview(manifest))) {
    throw new WorkflowError('审阅阶段或当前模块方案无效');
  }
  const binding = bindingFor(repo, workItemPath, work, ref, manifest);
  const slot = currentSlot(binding);
  const decision = currentDecision(binding, slot);
  // 宿主在提交时单独登记本轮选择。仅拼接旧审批路径或伪造格式正确的消息编号，不能产生新授权。
  if (!approvedSubmission(slot, decision, manifest, decisionRef) || consumesReview(manifest, slot.invalidInputs ?? [])) {
    throw new WorkflowError(stage + ' 需要当前版本的人工确认');
  }
  return { decision, manifest, slot };
}

/** 不能单凭历史查询标记或清单自填状态豁免首次送审材料。 */
function approvedSubmission(slot, decision, manifest, decisionRef) {
  return decision?.decision === 'APPROVED' && decision.reviewId === manifest.reviewId
    && slot.decisionRef.path === decisionRef.path && slot.reviewStage === manifest.stage
    && slot.reviewKind === manifest.kind && slot.reviewId === manifest.reviewId
    && Number.isFinite(Date.parse(slot.submission?.submittedAt));
}

/** 工程差异只可排除批准槽原先登记的首图和图源，不能从后来改写的附件列表扩大范围。 */
export function approvedPlanIllustrations(repo, work) {
  const path = getWorkSource(work);
  if (!path || !work.modulePlanDecisionRef || work.moduleIncrementRef) return [];
  try {
    const { slot, manifest } = moduleApproval(repo, work, path, 'V1', 'module-plan', work.modulePlanDecisionRef);
    if (manifest.schemaVersion !== '1.0' || manifest.mode !== 'all' || manifest.items?.[0]?.id !== 'module-design-diagram'
      || !manifest.items[0].artifacts?.some(ref => sameContentRef(repo, ref, work.visual?.modulePlanRef ?? work.modulePlanRef))
      || slot.grayboxMode === 'partial') return [];
    const entries = Object.entries(slot.previewSources ?? {});
    if (entries.length !== 1) return [];
    const [[image, sources]] = entries;
    const diagrams = JSON.parse(sources);
    if (!/\.(?:png|jpe?g|webp|gif)$/iu.test(image) || !Array.isArray(diagrams) || !diagrams.length
      || diagrams.some(source => !/\.drawio$/iu.test(source))) return [];
    return [image, ...diagrams].map(file => repoPath(repo, file, 'V1 模块示意图').relative);
  } catch {
    // 槽已失效或路径无法核实时保留全部工程差异，正式放行仍由阶段门报告具体原因。
    return [];
  }
}

/** 读取原始清单和目标卡身份，校验批准与首次送审复用同一份输入。 */
function readManifest(repo, work, manifestPath) {
  const file = repoPath(repo, manifestPath, '阶段 5 审阅清单');
  if (!existsSync(file.absolute) || !lstatSync(file.absolute).isFile()) throw new WorkflowError('阶段 5 审阅清单不存在');
  const bytes = readFileSync(file.absolute);
  if (!bytes.length || bytes.length > 1024 * 1024) throw new WorkflowError('阶段 5 审阅清单为空或超出允许大小');
  let manifest;
  try { manifest = JSON.parse(bytes); } catch { throw new WorkflowError('阶段 5 审阅清单不是有效 JSON'); }
  const ref = { path: file.relative };
  assertTargetCard(repo, work, ref, manifest);
  return { ref, manifest };
}

/** 校验清单身份，送审和提交时核验整批工件，预览时只重新读取当前选中的工件。 */
export function loadManifest(repo, work, manifestPath, kind, verifyFiles = true, historical = false, preview = false) {
  const { ref, manifest } = readManifest(repo, work, manifestPath);
  let approvedPlan = false;
  // 只有只读查询可以沿用原槽的批准。副本、已重置版本和新送审仍须提供完整展示材料。
  if (preview && manifest?.stage === 'V1' && manifest.kind === 'module-plan' && getWorkSource(work)) {
    const binding = bindingFor(repo, getWorkSource(work), work, ref, manifest);
    const slot = currentSlot(binding);
    approvedPlan = approvedSubmission(slot, currentDecision(binding, slot), manifest, slot?.decisionRef)
      && !consumesReview(manifest, slot.invalidInputs ?? []);
  }
  return { ...validateManifest(repo, work, manifest, kind, verifyFiles, undefined, { historical, approvedPlan }), ref };
}

/** 解析清单只负责生成投影。工坊开卡、继续和提交必须另外回读本轮实际生产依据。 */
export function loadReviewForWorkshop(repo, work, path, kind, verifyFiles = true, preview = false) {
  const content = loadManifest(repo, work, path, kind, verifyFiles, false, preview);
  if (['V2', 'V3', 'V4'].includes(content.manifest.stage)) {
    assertProductionIntegrity(repo, work);
    if (!isDesignProposal(work)) assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
  }
  if (content.manifest.kind === 'runtime-acceptance' && verifyFiles) {
    // 预览标记只由服务端读路径提供，审批与新送审不接受客户端降级校验。
    const { experience, deliveryWarning } = preview === true
      ? previewExperience(repo, work) : { experience: assertExperienceReady(repo, work) };
    if (deliveryWarning) content.deliveryWarning = deliveryWarning;
    content.items[0].deliverySummary = workshopDeliverySummary(repo, work, experience);
  } else if (verifyFiles && EVIDENCE_KINDS.includes(content.manifest.kind) && !EVIDENCE_SELECTIONS.has(content.manifest.kind)) {
    // 只投影到审阅副本，清单不能借自填的摘要替代本轮工程证据。
    content.items[0].deliverySummary = workshopDeliverySummary(repo, work);
  }
  return content;
}

/** 只有原批次覆盖全部对象、步骤、转移与路径时才复用方案图。来源必须是实际依赖且已由用户验收。 */
function assertContentDelta(repo, work, manifest, first, includesRef) {
  const result = readBoundProductionScope(repo, work);
  const batch = result?.batch;
  if (!batch || batch.levelContent || manifest.mode !== 'all' || manifest.productionBatchId !== batch.batchId
    || !includesRef(work.productionScopeRef) || !first.description?.trim()
    || !(work.visual?.modulePlanRef ?? work.modulePlanRef)) {
    throw new WorkflowError('content-delta 须绑定本批范围、完整方案，并说明内容变化和回归范围');
  }
  for (const dependency of work.productionDependencies ?? []) {
    const base = result.batches.get(dependency.batchId);
    if (base.levelContent || !['objectIds', 'stepIds', 'transitionIds', 'pathIds'].every(key =>
      (batch[key] ?? []).every(id => base[key]?.includes(id)))) continue;
    const path = dependency.workItemRef.path;
    const source = bindWorkSource(readJson(repo, path, '复用方案来源'), path);
    if (source.globalState !== 'COMPLETE' || (source.visual?.stage ?? source.moduleStage) !== 'V4'
      || source.projectId !== work.projectId || source.stack !== work.stack || source.workItemType !== work.workItemType
      || ['gameProjectRef', 'productProjectRef'].some(key => (source[key] || work[key]) && !sameContentRef(repo, source[key], work[key]))
      || source.visual?.objectId !== work.visual?.objectId || source.visual?.designRoute !== work.visual?.designRoute
      || source.productionBatchId !== base.batchId || !matchesProductionSource(repo, work, source, result)
      || !source.moduleAcceptanceRef || !includesRef(source.moduleAcceptanceRef)) continue;
    assertModuleDecision(repo, source, 'V4', 'runtime-acceptance', source.moduleAcceptanceRef);
    return;
  }
  throw new WorkflowError('content-delta 缺少同一对象且覆盖当前行为的前置 V4 验收决定，新增机制请提交模块设计图');
}

/** 纯内容增量沿用已验收的设计，新增操作和机制仍需完整方案图。 */
function assertPlanCard(repo, work, manifest, first, verifyFiles, reader, { historical, approvedPlan }) {
  const level = getLevelPlan(repo, work);
  const content = level?.kind === 'content';
  const plan = work.visual?.modulePlanRef ?? work.modulePlanRef;
  // 在签发新决定前核实屏幕对象，不向用户提交必然无法冻结的范围。
  if (!historical && verifyFiles && plan?.path && work.visual) {
    assertDisplayResponsibilities(work, JSON.parse(readReferenced(repo, plan, 'V1 模块方案', 16 * 1024 * 1024).bytes));
  }
  /** 送审及提交时同时核对路径，防止同名批次更换范围或工具后沿用旧批准。 */
  const includesRef = expected => first.artifacts?.some(ref =>
    fileIdentityKey(repo, ref.path) === fileIdentityKey(repo, expected.path));
  const delta = first.id === 'content-delta';
  if (delta) {
    assertContentDelta(repo, work, manifest, first, includesRef);
  } else if (content) {
    if (manifest.mode !== 'all' || first.id !== 'level-content' || !first.description?.trim()) {
      throw new WorkflowError('纯扩关须整卡审阅，首项 level-content 说明关卡差异和回归范围，无需重画模块设计图');
    }
  } else if (manifest.mode !== 'all' || first.id !== 'module-design-diagram'
    || (!approvedPlan && (!first.hasImage || !first.artifacts?.some(({ path }) => /\.drawio$/i.test(path))))) {
    throw new WorkflowError('V1 模块方案须整卡审阅，首项须为模块设计图（module-design-diagram），包含预览图片和 .drawio 源文件');
  }
  const contentBatch = reviewModuleContent(repo, work, manifest, first, { reader, historical });
  // 普通生产批次也能承载跨系统玩法，不要求用关卡或内容批次冒充它。
  if (!level && !delta && !contentBatch && manifest.graybox && work.productionScopeRef) {
    if (manifest.productionBatchId !== work.productionBatchId || !includesRef(work.productionScopeRef)) {
      throw new WorkflowError('灰盒方案须随首项绑定当前生产总范围和批次');
    }
  } else if (level || (!delta && !contentBatch && manifest.productionBatchId !== undefined)) {
    if (!level || manifest.productionBatchId !== level.batchId || !includesRef(work.productionScopeRef)) {
      throw new WorkflowError('关卡方案须登记本批 productionBatchId 并在首项 artifacts 绑定当前 productionScopeRef');
    }
    // 摘要只投影到展示副本，保持原清单字节和用户决定绑定的输入不变。
    first.description = [level.summary, first.description].filter(Boolean).join('\n\n');
    if (!reader) first.descriptionHtml = renderWorkshopMarkdown(first.description);
  }
  // 仅在当前送审卡附上摘要，归档重放不再额外读取或覆盖旧方案说明。
  if (!reader && !historical && plan && includesRef(plan)) {
    // 按 V1 已绑定的原件列出设定范围，避免卡片和实际生产清单不一致。
    const art = readJson(repo, plan.path).artDirection;
    if (Array.isArray(art) && art.length) {
      const rows = art.map(row => [row.assetId, row.difference ? '换版' : row.source ? '复用' : '新制', row.usage].join(' · '));
      first.description = [first.description, '专项美术设定', ...rows].filter(Boolean).join('\n\n');
      first.descriptionHtml = renderWorkshopMarkdown(first.description);
    }
    const feedback = workshopFeedbackPlan(repo, work, 'V1');
    if (feedback) first.feedbackPlan = feedback;
    const ui = workshopUIPlan(repo, work);
    if (ui) {
      first.description = [first.description, ui.title + ' · ' + ui.text].filter(Boolean).join('\n\n');
      first.descriptionHtml = renderWorkshopMarkdown(first.description);
    }
  }
  if (plan && verifyFiles && !includesRef(plan)) {
    throw new WorkflowError((delta ? '增量说明' : content ? '扩关说明' : '模块设计图') + '的 artifacts 须包含当前 modulePlanRef 对应的完整方案，请更新路径');
  }
}

/** 总览复用本轮已核验的清单，只做内容校验，打开详情时才渲染正文。 */
function validateManifest(repo, work, manifest, kind, verifyFiles, reader, { historical, approvedPlan }) {
  const read = reader ?? readReferenced;
  // V1 获批后只解除展示图和随卡附件的文件依赖。方案、范围、灰盒及实体仍由各自的原件合同核验。
  const verifyDisplay = verifyFiles && !approvedPlan;
  if (manifest?.schemaVersion !== '1.0' || manifest.workItemId !== work.workItemId) throw new WorkflowError('审阅清单与工作项不匹配');
  // 已通过的工作项和上游阶段仍须核对原材料，不能再次要求它们处于可开卡状态。
  if (!historical) {
    validateWorkStage(work, manifest.stage, manifest.kind);
  }
  if (kind && ![kind].flat().includes(manifest.kind)) throw new WorkflowError('审阅清单类别与卡片入口不匹配');
  text(manifest.reviewId, '审阅标识', 200);
  text(manifest.title, '审阅标题', 300);
  if (!['all', 'select-one'].includes(manifest.mode) || !Array.isArray(manifest.items)
    || !manifest.items.length || manifest.items.length > 100) throw new WorkflowError('审阅清单必须提供有效模式和 1 至 100 个审阅项');
  if (manifest.kind === 'release-candidate') assertPlatformReleaseCandidate(repo, work, manifest);
  if (EVIDENCE_KINDS.includes(manifest.kind) && !EVIDENCE_SELECTIONS.has(manifest.kind) && manifest.mode !== 'all') {
    throw new WorkflowError('工程证据须整卡审阅');
  }
  const seen = new Set();
  const items = manifest.items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new WorkflowError('审阅项格式无效');
    const id = readReviewItemId(item, seen);
    const settings = visualSettings(repo, work, manifest, item);
    text(item.title, '审阅项标题', 300);
    if (item.description !== undefined) text(item.description, '审阅项说明', 4000);
    if (item.imagePreview !== undefined && (manifest.kind !== 'asset-review' || item.image === undefined)) {
      throw new WorkflowError('审阅图片须在 image 中登记正式原图');
    }
    if (verifyDisplay && item.image !== undefined) {
      // 缩略图仅由正式字节生成，清单夹带的独立预览不参与读取和归档。
      if (manifest.kind === 'asset-review') verifyAssetImage(repo, item.image, `审阅项 ${id} 的正式图片`, read);
      else imageType(read(repo, item.image, `审阅项 ${id} 的图片`, (isTargetReview(manifest) ? 16 : 15) * 1024 * 1024).bytes);
    }
    if (item.model !== undefined) {
      if (manifest.kind !== 'asset-review') throw new WorkflowError('正式模型预览须使用 V2 正式资产卡片');
      if (verifyFiles) readModelBytes(repo, item.model, read);
    }
    if (item.media !== undefined) {
      if (manifest.kind !== 'asset-review') throw new WorkflowError('音视频预览须使用 V2 正式资产卡片');
      if (verifyFiles) readV4Media(repo, item.media, read);
    }
    const artifacts = reviewArtifacts(repo, item, verifyDisplay, reader);
    const children = item.children === undefined ? undefined : readReviewChildren(repo, item.children, seen, verifyDisplay, reader);
    return { id, title: item.title, ...(item.description !== undefined
      ? { description: item.description, descriptionHtml: reader ? undefined : renderWorkshopMarkdown(item.description) } : {}),
      hasImage: item.image !== undefined, ...(item.image?.path && { imagePath: item.image.path }), ...(item.model !== undefined && { hasModel: true }),
      ...(['global-ui-standards', 'global-visual-baseline'].includes(manifest.kind) && item.controlIds
        && { controlIds: item.controlIds, ...(item.category && { category: item.category }) }),
      ...(item.tuningRef && { tuned: true }),
      ...(settings.length && { visualNotes: settings.map(visualNote) }),
      ...(item.tuningRecommendations !== undefined && { tuningRecommendations: tuningRecommendations(item.tuningRecommendations) }),
      ...(isTargetReview(manifest) && id === 'master' && { designMapping: item.designMapping }),
      ...(item.media !== undefined && { hasMedia: true }),
      ...(artifacts && { artifacts }), ...(children && { children }) };
  });
  // 正式稿可能随分组工件提交，送审和提交决定时都要阻止全局稿冒充模块稿。
  if (verifyFiles && manifest.kind === 'formal-design') {
    assertIndependentModuleDrafts(repo, work, manifest.items.flatMap((item) => [
      item.image, ...(item.artifacts ?? []), ...(item.children ?? []).flatMap((child) => child.artifacts ?? []),
    ]));
  }
  // 专项设定属于 V2 前置。历史只回看原稿，不能在新版上重演旧版的设计选择。
  if (!historical && manifest.stage === 'V2') {
    if (manifest.kind === 'module-art-design') validateModuleArtReview(repo, work, manifest, items);
    else if (work.visual?.modulePlanRef) assertModuleArtReady(repo, work);
  }
  let choices = !reader && (stage4ArtChoices(manifest) ?? moduleReviewChoices(manifest, items));
  if (manifest.kind === 'module-plan') assertPlanCard(repo, work, manifest, items[0], verifyFiles, reader, { historical, approvedPlan });
  // V2 首次开卡时分组可能尚未冻结。只在当前卡的展示副本补充已有的正式分组。
  if (!reader && !historical && manifest.kind === 'formal-design') {
    const feedback = workshopFeedbackPlan(repo, work, 'V2');
    if (feedback) items[0].feedbackPlan = feedback;
  }
  // 已归档的决定仍可只读查阅。新送审或提交时，后续关卡必须已有可复核的首关验收。
  if (!historical && work.stageId === 'scene-production') assertLevelRelease(repo, work);
  choices = grayboxChoices(repo, work, manifest, choices, reader);
  if (manifest.kind === 'runtime-acceptance') {
    assertRuntimeInputs(repo, work, manifest, read, reader || historical ? undefined : items[0]);
  }
  reviewGameScope(repo, work, manifest, items, { reader, historical });
  reviewCollections(repo, work, manifest, items[0], !reader && !historical);
  // 在已有内容验签的入口传入比较器，避免评分和进度查询反向加载整条生产依赖。
  const finalAcceptance = gameAcceptance(repo, work, manifest, items, {
    read, display: !reader && !historical, sameRef: (a, b) => sameContentRef(repo, a, b),
  });
  if (manifest.kind === 'model-breakdown') validateBreakdownCard(repo, work, manifest);
  const layoutReview = manifest.kind === 'decomposition' || manifest.kind === 'layout';
  if (layoutReview && (manifest.mode !== 'all' || !items.some((item) => item.hasImage))) {
    throw new WorkflowError('V2 拆解或布局必须分批整组审阅，并提供当前标注图');
  }
  if (manifest.kind === 'native-handoff' && (manifest.mode !== 'all'
    || !items.some((item) => item.artifacts?.length || item.children?.some(({ artifacts }) => artifacts?.length)))) {
    throw new WorkflowError('原生交接须整组确认并引用实际结构或空间规格');
  }
  manifest = resolveDecompositionImage(repo, manifest, read);
  const v3 = layoutReview ? normalizeV3Review(manifest.kind, manifest.v3, work.stack) : undefined;
  // 在确认拆解时锁定模态职责，布局再从这份清单继承，不能只在面板上声明遮挡。
  if (manifest.kind === 'decomposition' && work.visual?.layerType === 'modal'
      && !v3.elements.some(element => element.dialogBackdrop === 'modal')) {
    throw new WorkflowError('模态弹窗拆解必须包含全屏弹窗蒙版，标记 dialogBackdrop 为 modal');
  }
  if (verifyFiles && ['decomposition', 'native-handoff'].includes(manifest.kind)) assertV3Scope(repo, work, manifest, v3, reader);
  const animation = manifest.kind === 'frame-animation' ? normalizeV4Animation(manifest.animation) : undefined;
  if (manifest.kind === 'asset-review' && manifest.mode !== 'all') throw new WorkflowError('正式资产须整批逐项审阅');
  if (animation && manifest.mode !== 'all') throw new WorkflowError('一张帧动画卡片编辑并确认一个完整动作');
  if (animation && animation.target !== work.stack) throw new WorkflowError('帧动画适配器须匹配当前工作项的目标引擎');
  return { manifest, items, v3, animation, ...(choices && { choices }), ...(finalAcceptance && { finalAcceptance }),
    previewSources: collectPreviewSources(manifest) };
}

/** 组和网格项共用唯一标识，意见回写时可直接定位条目。 */
function readReviewItemId(item, seen) {
  const id = text(item.id, '审阅项标识', 200);
  if (seen.has(id)) throw new WorkflowError(`审阅项标识重复：${id}`);
  seen.add(id);
  return id;
}

/** 分组和子项引用同样按路径绑定正式证据。 */
function reviewArtifacts(repo, item, verifyFiles, reader) {
  if (item.artifacts !== undefined && (!Array.isArray(item.artifacts) || item.artifacts.length > 100)) {
    throw new WorkflowError('审阅项的产物引用必须是数组');
  }
  return item.artifacts?.map((ref) => {
    // 生成卡片快照时回读 Markdown 正文，逐帧和图像读取无需加载全部正文。
    const markdown = /\.(?:md|markdown)$/i.test(ref?.path ?? '');
    const { path, bytes } = verifyFiles
      ? (reader ?? readReferenced)(repo, ref, `审阅项 ${item.id} 的产物`, markdown ? 1024 * 1024 : undefined) : ref;
    if (!markdown || !verifyFiles) return { path };
    let content;
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new WorkflowError(`审阅项 ${item.id} 的 Markdown 必须是 UTF-8`); }
    return reader ? { path } : { path, html: renderWorkshopMarkdown(content) };
  });
}

/** 父标签下的网格承载独立证据和意见，一层子项对应实际分组。 */
function readReviewChildren(repo, children, seen, verifyFiles, reader) {
  if (!Array.isArray(children) || !children.length || children.length > 100) throw new WorkflowError('分组必须提供 1 至 100 个子项');
  return children.map((child) => {
    if (!child || typeof child !== 'object' || Array.isArray(child) || child.children !== undefined) {
      throw new WorkflowError('审阅分组子项格式无效');
    }
    const id = readReviewItemId(child, seen);
    const title = text(child.title, '审阅子项标题', 300);
    const description = child.description === undefined ? '' : text(child.description, '审阅子项说明', 4000);
    const artifacts = reviewArtifacts(repo, child, verifyFiles, reader);
    return { id, title, description, descriptionHtml: reader ? undefined : renderWorkshopMarkdown(description), ...(artifacts && { artifacts }) };
  });
}

/** 布局复用同一范围内已确认的拆解底图、画布和编号。 */
export function approvedDecomposition(repo, workItemPath, work, layout, reviewId, verifyFiles, historical = false) {
  const reference = layout.decompositionReview;
  const source = loadManifest(repo, work, reference.path, 'decomposition', verifyFiles, historical);
  if (source.manifest.stage !== 'V2' || source.manifest.reviewId !== reviewId) throw new WorkflowError('布局与拆解必须属于同一审阅范围');
  const binding = bindingFor(repo, workItemPath, work, source.ref, source.manifest);
  const slot = currentSlot(binding);
  // 两个编辑器都可按需打开，只有人工明确退回时才拒绝沿用该拆解。
  if (currentDecision(binding, slot)?.decision === 'REJECTED') throw new WorkflowError('当前拆解已退回，请先修改材料');
  bindV3LayoutElements(layout.nodes, source.v3.elements);
  return { decisionRef: slot?.decisionRef, designSource: layoutDesignSource(source) };
}

/** 列表与阶段门共用材料核验，历史回读也必须保留展示版本和上游决定的绑定。 */
export function isCurrentReviewBatch(binding, work, slot, manifest, reader, { historical = false } = {}) {
  const { repo, workItemPath, kind, reviewId } = binding;
  if (reviewStageRoot(work, manifest.stage) !== binding.evidenceRoot || consumesReview(manifest, slot.invalidInputs ?? [])) return false;
  // 历史快照经 JSON 读回后没有路径绑定。V0 玩法选择和专项美术都要按原槽路径查找，不能串用同名工作项。
  if (['module-plan', 'module-art-design'].includes(kind) && !getWorkSource(work)) work = bindWorkSource({ ...work }, workItemPath);
  assertTargetCard(repo, work, binding.manifestRef, manifest);
  let approvedPlan = false;
  if (kind === 'module-plan' && slot.decisionRef) {
    const active = currentSlot(binding);
    const decision = currentDecision(binding, active);
    if (!decision || active.generation !== slot.generation) return false;
    if (decision.decision === 'APPROVED') {
      if (!approvedSubmission(active, decision, manifest, slot.decisionRef)) return false;
      // 局部授权可回看但不能由此进入 V2。
      if (manifest.graybox && (decision.inheritedFrom || decision.grayboxMode !== manifest.graybox.mode)) return false;
      approvedPlan = true;
    }
  }
  const { v3, manifest: resolved, finalAcceptance } = validateManifest(repo, work, manifest, kind, true, reader, { historical, approvedPlan });
  // 有阻断项的待审卡仍可打开和退回，但绝不能拿它的决定放行或发布。
  if (finalAcceptance && !finalAcceptance.canApprove && slot.decisionRef && currentDecision(binding, slot)?.decision === 'APPROVED') return false;
  if (slot.displayedImagePath !== displayedImagePath(resolved)) return false;
  validateStage4ArtReview(repo, workItemPath, work, manifest);
  const decomposition = kind === 'layout' ? approvedDecomposition(repo, workItemPath, work, v3, reviewId, true, historical) : undefined;
  return decomposition?.decisionRef?.path === slot.decompositionDecisionRef?.path;
}
