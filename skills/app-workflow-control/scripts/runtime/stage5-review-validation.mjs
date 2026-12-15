import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { fileIdentityKey, repoPath, WorkflowError } from './io.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, digest, displayedImageHash, imageType,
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
import { validateStage4ArtReview } from './stage4-art-review.mjs';
import { assertIndependentModuleDrafts } from './visual-baseline-identity.mjs';
import { normalizeV4Animation } from './v4-frame-animation.mjs';

/** 各视觉阶段允许发起的独立审阅类型。 */
export const KINDS = {
  V1: ['module-plan', 'display-requirements', 'blockout'],
  V2: ['formal-design'],
  V3: ['decomposition', 'layout', 'native-handoff'],
  V4: ['model-breakdown', 'asset-review', 'integration-review', 'frame-animation'],
  V5: ['runtime-acceptance'],
};
/** 工程证据审阅绑定的工作项、阶段及适用范围。 */
export const EVIDENCE_STAGES = {
  '4': { kinds: ['foundation-review', 'global-visual-baseline', 'global-style-sketches', 'global-character-design', 'loading-design'], stageId: 'foundation-engineering', type: 'FOUNDATION', label: '阶段 4 · 基础工程' },
  '6': { kinds: ['cross-module-review'], stageId: 'cross-module-integration', type: 'INTEGRATION', purpose: 'feature', label: '阶段 6 · 跨模块集成' },
  '7': { kinds: ['final-acceptance'], stageId: 'global-integration-validation', type: 'INTEGRATION', purpose: 'final', label: '阶段 7 · 整体验收' },
  '8': { kinds: ['release-candidate'], stageId: 'release', type: 'RELEASE', label: '阶段 8 · 平台候选验收' },
};
/** 工程证据卡的可选类别。 */
export const EVIDENCE_KINDS = Object.values(EVIDENCE_STAGES).flatMap(({ kinds }) => kinds);
/** 基础工程可在技术验证前先行选定的视觉材料。 */
export const EVIDENCE_SELECTIONS = new Set(['global-visual-baseline', 'global-style-sketches', 'global-character-design', 'loading-design']);

/** 记录字段必须有可供用户辨认的真实内容。 */
function text(value, label, max = 1000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new WorkflowError(`${label}必须是长度不超过 ${max} 的非空文本`);
  }
  return value;
}

/** 从当前清单读取并检查 GLB，导出的其他引擎格式仍作为关联工件。 */
export function readModelBytes(repo, ref, read = readReferenced) {
  const { bytes } = read(repo, ref, 'V4 模型预览', V4_MODEL_PREVIEW_LIMIT);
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
  if (work.visual) {
    if (work.visual.stage !== stage || !['PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED'].includes(work.globalState)) {
      throw new WorkflowError('工作项未处于可审阅的当前视觉阶段');
    }
    if (kind === 'native-handoff' && !['figma-app', 'world-2d', 'world-3d'].includes(work.visual.designRoute)) {
      throw new WorkflowError('原生交接审阅只适用于 Figma 或二维、三维世界路线');
    }
  } else if (work.workItemType === 'MODULE') {
    const allowed = stage === 'V1' && kind === 'module-plan' && ['PROPOSAL', 'REVIEW'].includes(work.globalState)
      || stage === 'V5' && kind === 'runtime-acceptance' && ['IMPLEMENTING', 'VALIDATING', 'PASSED'].includes(work.globalState);
    if (!allowed) throw new WorkflowError('无视觉模块当前状态与审阅类别不匹配');
  } else {
    throw new WorkflowError('当前工作项不支持阶段 5 审阅');
  }
}

/** 校验清单身份，送审和提交时核验整批工件，预览时只重新读取当前选中的工件。 */
export function loadManifest(repo, work, manifestPath, kind, verifyFiles = true, historical = false) {
  const file = repoPath(repo, manifestPath, '阶段 5 审阅清单');
  if (!existsSync(file.absolute) || !lstatSync(file.absolute).isFile()) throw new WorkflowError('阶段 5 审阅清单不存在');
  const bytes = readFileSync(file.absolute);
  if (!bytes.length || bytes.length > 1024 * 1024) throw new WorkflowError('阶段 5 审阅清单为空或超出允许大小');
  let manifest;
  try { manifest = JSON.parse(bytes); } catch { throw new WorkflowError('阶段 5 审阅清单不是有效 JSON'); }
  return { ...validateManifest(repo, work, manifest, kind, verifyFiles, undefined, historical), ref: { path: file.relative, sha256: digest(bytes) } };
}

/** 总览复用本轮已核验的清单，只做内容校验，打开详情时才渲染正文。 */
function validateManifest(repo, work, manifest, kind, verifyFiles, reader, historical) {
  const read = reader ?? readReferenced;
  if (manifest?.schemaVersion !== '1.0' || manifest.workItemId !== work.workItemId) throw new WorkflowError('审阅清单与工作项不匹配');
  // 已通过的工作项和上游阶段仍须核对原材料，不能再次要求它们处于可开卡状态。
  if (!historical) validateWorkStage(work, manifest.stage, manifest.kind);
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
    text(item.title, '审阅项标题', 300);
    if (item.description !== undefined) text(item.description, '审阅项说明', 4000);
    if (item.imagePreview !== undefined && (manifest.kind !== 'asset-review' || item.image === undefined)) {
      throw new WorkflowError('审阅图片须在 image 中登记正式原图');
    }
    if (verifyFiles && item.image !== undefined) {
      // 缩略图仅由正式字节生成，清单夹带的独立预览不参与读取和归档。
      if (manifest.kind === 'asset-review') verifyAssetImage(repo, item.image, `审阅项 ${id} 的正式图片`, read);
      else imageType(read(repo, item.image, `审阅项 ${id} 的图片`, 15 * 1024 * 1024).bytes);
    }
    if (item.model !== undefined) {
      if (manifest.kind !== 'asset-review') throw new WorkflowError('正式模型预览须使用 V4 正式资产卡片');
      if (verifyFiles) readModelBytes(repo, item.model, read);
    }
    if (item.media !== undefined) {
      if (manifest.kind !== 'asset-review') throw new WorkflowError('音视频预览须使用 V4 正式资产卡片');
      if (verifyFiles) readV4Media(repo, item.media, read);
    }
    const artifacts = reviewArtifacts(repo, item, verifyFiles, reader);
    const children = item.children === undefined ? undefined : readReviewChildren(repo, item.children, seen, verifyFiles, reader);
    return { id, title: item.title, ...(item.description !== undefined
      ? { description: item.description, descriptionHtml: reader ? undefined : renderWorkshopMarkdown(item.description) } : {}),
      hasImage: item.image !== undefined, ...(item.model !== undefined && { hasModel: true }),
      ...(item.media !== undefined && { hasMedia: true }),
      ...(artifacts && { artifacts }), ...(children && { children }) };
  });
  // 正式稿可能随分组工件提交，送审和提交决定时都要阻止全局稿冒充模块稿。
  if (verifyFiles && manifest.kind === 'formal-design') {
    assertIndependentModuleDrafts(repo, work, manifest.items.flatMap((item) => [
      item.image, ...(item.artifacts ?? []), ...(item.children ?? []).flatMap((child) => child.artifacts ?? []),
    ]));
  }
  // 首项固定为总图，沿用卡片默认预览及提交时的工件摘要核验。
  if (manifest.kind === 'module-plan' && (manifest.mode !== 'all' || items[0].id !== 'module-design-diagram' || !items[0].hasImage
    || !items[0].artifacts?.some(({ path }) => /\.drawio$/i.test(path)))) throw new WorkflowError('V1 模块方案须整卡审阅，首项须为模块设计图（module-design-diagram），包含预览图片和 .drawio 源文件');
  // 已绑定方案时，总图必须同时交付该版本的详情，避免调参后仍展示旧方案。
  const plan = work.visual?.modulePlanRef;
  if (manifest.kind === 'module-plan' && plan && verifyFiles && !items[0].artifacts.some((ref) =>
    ref.sha256 === plan.sha256 && fileIdentityKey(repo, ref.path) === fileIdentityKey(repo, plan.path))) {
    throw new WorkflowError('模块设计图的 artifacts 须包含当前 modulePlanRef 对应的完整方案，请更新路径和摘要');
  }
  if (manifest.kind === 'model-breakdown') validateBreakdownCard(repo, work, manifest);
  const dedicatedV3 = manifest.kind === 'decomposition' || manifest.kind === 'layout';
  if (dedicatedV3 && (manifest.mode !== 'all' || !items.some((item) => item.hasImage))) {
    throw new WorkflowError('V3 拆解或布局必须分批整组审阅，并提供当前标注图');
  }
  if (manifest.kind === 'native-handoff' && (manifest.mode !== 'all'
    || !items.some((item) => item.artifacts?.length || item.children?.some(({ artifacts }) => artifacts?.length)))) {
    throw new WorkflowError('原生交接须整组确认并引用实际结构或空间规格');
  }
  manifest = resolveDecompositionImage(repo, manifest, read);
  const v3 = dedicatedV3 ? normalizeV3Review(manifest.kind, manifest.v3, work.stack) : undefined;
  if (verifyFiles && ['decomposition', 'native-handoff'].includes(manifest.kind)) assertV3Scope(repo, work, manifest, v3, reader);
  const animation = manifest.kind === 'frame-animation' ? normalizeV4Animation(manifest.animation) : undefined;
  if (manifest.kind === 'asset-review' && manifest.mode !== 'all') throw new WorkflowError('正式资产须整批逐项审阅');
  if (animation && manifest.mode !== 'all') throw new WorkflowError('一张帧动画卡片编辑并确认一个完整动作');
  if (animation && animation.target !== work.stack) throw new WorkflowError('帧动画适配器须匹配当前工作项的目标引擎');
  return { manifest, items, v3, animation, previewSources: collectPreviewSources(manifest) };
}

/** 组和网格项共用唯一标识，意见回写时可直接定位条目。 */
function readReviewItemId(item, seen) {
  const id = text(item.id, '审阅项标识', 200);
  if (seen.has(id)) throw new WorkflowError(`审阅项标识重复：${id}`);
  seen.add(id);
  return id;
}

/** 分组和子项引用同样按路径与摘要绑定正式证据。 */
function reviewArtifacts(repo, item, verifyFiles, reader) {
  if (item.artifacts !== undefined && (!Array.isArray(item.artifacts) || item.artifacts.length > 100)) {
    throw new WorkflowError('审阅项的产物引用必须是数组');
  }
  return item.artifacts?.map((ref) => {
    // 生成卡片快照时核验 Markdown 摘要后解析，逐帧和图像读取无需加载全部正文。
    const markdown = /\.(?:md|markdown)$/i.test(ref?.path ?? '');
    const { path, sha256, bytes } = verifyFiles
      ? (reader ?? readReferenced)(repo, ref, `审阅项 ${item.id} 的产物`, markdown ? 1024 * 1024 : undefined) : ref;
    if (!markdown || !verifyFiles) return { path, sha256 };
    let content;
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new WorkflowError(`审阅项 ${item.id} 的 Markdown 必须是 UTF-8`); }
    return reader ? { path, sha256 } : { path, sha256, html: renderWorkshopMarkdown(content) };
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
  if (source.manifest.stage !== 'V3' || source.manifest.reviewId !== reviewId) throw new WorkflowError('布局与拆解必须属于同一审阅范围');
  if (source.ref.sha256 !== reference.sha256) throw new WorkflowError('布局关联的拆解清单已变化，请重新确认拆解');
  const binding = bindingFor(repo, workItemPath, work, source.ref, source.manifest);
  const slot = currentSlot(binding);
  if (currentDecision(binding, slot)?.decision !== 'APPROVED') throw new WorkflowError('请先确认当前拆解，再审阅布局');
  bindV3LayoutElements(layout.nodes, source.v3.elements);
  return { decisionRef: slot.decisionRef, designSource: layoutDesignSource(source) };
}

/** 列表与阶段门共用材料核验，历史回读也必须保留展示版本和上游决定的绑定。 */
export function isCurrentReviewBatch(binding, work, slot, manifest, reader, { historical = false } = {}) {
  const { repo, workItemPath, kind, reviewId } = binding;
  if (reviewStageRoot(work, manifest.stage) !== binding.evidenceRoot || consumesReview(manifest, slot.invalidInputs ?? [])) return false;
  const { v3, manifest: resolved } = validateManifest(repo, work, manifest, kind, true, reader, historical);
  if (slot.displayedImageHash !== displayedImageHash(resolved)) return false;
  validateStage4ArtReview(repo, workItemPath, work, manifest);
  const decomposition = kind === 'layout' ? approvedDecomposition(repo, workItemPath, work, v3, reviewId, true, historical) : undefined;
  return decomposition?.decisionRef.sha256 === slot.decompositionDecisionRef?.sha256;
}
