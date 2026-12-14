import { recordWorkshopHistory } from './workshop-history.mjs';
import { workshopResourceUri } from './workshop-ui.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, digest, displayedImageHash, HASH, imageType, previewFields,
  readReferenced, readReviewSlotFiles, renewedReviewFields, reviewStageRoot, slotKey, slotPath } from './stage5-review-records.mjs';
import { validateBreakdownCard } from './v4-model-breakdown.mjs';
import { withWorkLock } from './work-lock.mjs';
import { pruneWorkshopReviewTokens, readWorkshopReviewToken, readMemoryReviewToken, saveMemoryReviewToken } from './workshop-review-tokens.mjs';
import { loadWork } from './workflow.mjs';
import { pruneSupersededReviews, reviewRoots } from './project-review-cleanup.mjs';
import { bindV3LayoutElements, normalizeV3Changes, normalizeV3Review } from './v3-review-model.mjs';
import { assertV3Scope } from './v3-scene-routing.mjs';
import { assertRevisionCanvas, decompositionImage, layoutDesignSource, resolveDecompositionImage } from './v3-review-image.mjs';
import { readAssetImage, setFormalImageDimensions, verifyAssetImage } from './v4-image-preview.mjs';
import { collectPreviewSources, verifyPreviewSources } from './review-preview-sources.mjs';
import { validateV4ModelPreview, V4_MODEL_PREVIEW_LIMIT } from './v4-model-preview.mjs';
import { readV4Media } from './v4-media-preview.mjs';
import { assertPlatformReleaseCandidate } from './platform-release-state.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { validateStage4ArtReview } from './stage4-art-review.mjs';
import { assertIndependentModuleDrafts } from './visual-baseline-identity.mjs';
import { assertGameReviewStates } from './game-visible-states.mjs';
import {
  animationCardState, exportV4Animation, loadV4Animation, normalizeV4Animation, readV4AnimationFrame, verifyV4AnimationExport,
} from './v4-frame-animation.mjs';
/** 阶段 5 的通用入口和 V3 两个独立送审入口。 */
export const STAGE5_REVIEW_SHOW = 'show_stage5_review';
const SHOW_ART = 'show_art_review';
const SHOW_EVIDENCE = 'show_workflow_evidence_review';
const READ_EVIDENCE = 'read_workflow_evidence_review';
export const STAGE5_REVIEW_UI = { resourceUri: workshopResourceUri('stage5-review.html') };
export const V3_REVIEW_UI = { resourceUri: workshopResourceUri('v3-review.html') };
export const V4_ASSET_UI = { resourceUri: workshopResourceUri('v4-asset-review.html') };
export const V4_ANIMATION_UI = { resourceUri: workshopResourceUri('v4-frame-animation.html') };
const SHOW_ASSETS = 'show_v4_asset_review';
const SHOW_ANIMATION = 'show_v4_frame_animation_review';
const V3_SHOW = {
  show_v3_decomposition_review: { kind: 'decomposition', title: '展示 V3 拆解审阅', description: '保留 V2 原图，当前拆解附件标 role 为 decomposition 自动取 source，或指定 v3.revisionImage。只拆界面项，声明 assembly 为 fixed 或 dynamic-container。世界场景仅标记 scope 为 ui 的界面，搭景交关卡设计师。全屏装饰背景标记 role 为 background。' },
  show_v3_layout_review: { kind: 'layout', title: '展示 V3 布局审阅', description: '通过已确认设计稿上的编号选择节点，编辑父级、锚点、相对位置及尺寸。全屏装饰背景固定居中，按 cover-v1 等比覆盖，禁止拉伸。' },
};
const READ = 'read_stage5_review';
const SUBMIT = 'submit_stage5_review';
const IMAGE = 'read_stage5_review_image';
const MODEL = 'read_stage5_review_model';
const MEDIA = 'read_stage5_review_media';
const FRAME = 'read_v4_animation_frame';
const EXPORT_ANIMATION = 'export_v4_animation_atlas';
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const KINDS = {
  V1: ['module-plan', 'display-requirements', 'blockout'],
  V2: ['formal-design'],
  V3: ['decomposition', 'layout', 'native-handoff'],
  V4: ['model-breakdown', 'asset-review', 'integration-review', 'frame-animation'],
  V5: ['runtime-acceptance'],
};
const EVIDENCE_STAGES = {
  '4': { kinds: ['foundation-review', 'global-visual-baseline', 'global-style-sketches', 'global-character-design', 'loading-design'], stageId: 'foundation-engineering', type: 'FOUNDATION', label: '阶段 4 · 基础工程' },
  '6': { kinds: ['cross-module-review'], stageId: 'cross-module-integration', type: 'INTEGRATION', purpose: 'feature', label: '阶段 6 · 跨模块集成' },
  '7': { kinds: ['final-acceptance'], stageId: 'global-integration-validation', type: 'INTEGRATION', purpose: 'final', label: '阶段 7 · 整体验收' },
  '8': { kinds: ['release-candidate'], stageId: 'release', type: 'RELEASE', label: '阶段 8 · 平台候选验收' },
};
const EVIDENCE_KINDS = Object.values(EVIDENCE_STAGES).flatMap(({ kinds }) => kinds);
const EVIDENCE_SELECTIONS = new Set(['global-visual-baseline', 'global-style-sketches', 'global-character-design', 'loading-design']);
const common = {
  projectPath: { type: 'string', description: '项目绝对路径，缺省使用工作目录。' },
  workItemPath: { type: 'string', description: '项目内工作项相对路径。' },
  manifestPath: { type: 'string', description: '项目内审阅清单相对路径。' },
};
const appOnly = { ui: { visibility: ['app'] } };

/** 根据展示工具固定宿主资源，读证据和卡片操作无需挂载新卡片。 */
export function stage5ReviewResource(name) {
  if (name === STAGE5_REVIEW_SHOW || name === SHOW_ART || name === SHOW_EVIDENCE) return STAGE5_REVIEW_UI;
  if (Object.hasOwn(V3_SHOW, name)) return V3_REVIEW_UI;
  if (name === SHOW_ASSETS) return V4_ASSET_UI;
  if (name === SHOW_ANIMATION) return V4_ANIMATION_UI;
}

/** 工具权限按模型查看和用户实际提交划分。 */
export const stage5ReviewTools = [
  {
    name: STAGE5_REVIEW_SHOW, title: '展示阶段 5 审阅卡片',
    description: '展示工作项当前阶段的审阅内容。V1 module-plan 首项展示模块设计图，image.sourceHashes 登记 drawio 摘要数组。V3 拆解和布局用各自的专用工具。V4 新制模型在建模前用 model-breakdown 整卡确认参考视图和部件拆解。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: STAGE5_REVIEW_UI },
  },
  {
    name: SHOW_ART, title: '审阅当前图稿',
    description: '阶段 4 审阅风格草图、角色设定、全局视觉或加载显示。全局视觉确认后，loading-design 用 baselineDecisionRef 绑定该决定，在 loadingIdeas 比较至少两种项目创意，用 recommendationReason 说明取舍，整批审阅首项的场景内等待层与跳转加载进度页。修订沿用原审阅标识。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: STAGE5_REVIEW_UI },
  },
  {
    name: SHOW_EVIDENCE, title: '展示阶段交付物与证据审阅',
    description: '展示阶段 4 基础工程和正式视觉基线、阶段 6 集成、阶段 7 整体验收或阶段 8 本地平台候选。卡片决定与工程放行证据分别登记。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: STAGE5_REVIEW_UI },
  },
  {
    name: READ_EVIDENCE, title: '读取阶段交付物与证据审阅结果',
    description: '只读取阶段 4、6、7、8 当前清单的整卡决定。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  ...Object.entries(V3_SHOW).map(([name, { title, description }]) => ({
    name, title, description,
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: V3_REVIEW_UI },
  })),
  {
    name: SHOW_ASSETS, title: '展示 V4 正式资产审阅',
    description: '按批审阅图片、模型及音视频。图片由 image 正式原图自动预览，另有模型原件时在 model.sourceHashes 登记来源摘要数组。音视频项使用 media: {path, sha256}，支持不超过 8 MiB 的 WAV、MP3、MP4 或 WebM。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: V4_ASSET_UI },
  },
  {
    name: SHOW_ANIMATION, title: '展示 V4 帧动画审阅',
    description: '从本工作项绑定的正式帧来源打开动画编辑、图集导出与确认卡片。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: V4_ANIMATION_UI },
  },
  {
    name: READ, title: '读取阶段 5 审阅结果',
    description: '只读取工作项当前审阅清单的用户决定。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: SUBMIT, title: '提交阶段 5 审阅决定',
    description: '记录用户在卡片中提交的确认或修改意见。',
    inputSchema: {
      type: 'object', properties: {
        token: { type: 'string', pattern: TOKEN.source }, decision: { enum: ['APPROVED', 'REJECTED'], type: 'string' },
        feedback: { type: 'string', maxLength: 4000 }, selectedId: { type: 'string' },
        changes: { type: 'array', items: { type: 'object' }, description: 'V3 卡片提交的结构化修改。' },
        exportRef: { type: 'object', properties: { path: { type: 'string' }, sha256: { type: 'string' } },
          required: ['path', 'sha256'], additionalProperties: false, description: 'V4 帧动画卡片返回的导出清单引用。' },
      }, required: ['token', 'decision'], additionalProperties: false,
    },
    _meta: appOnly,
  },
  {
    name: IMAGE, title: '读取审阅图片', description: '按卡片令牌读取审阅项图片或布局关联的已确认设计稿。',
    inputSchema: {
      type: 'object', properties: { token: { type: 'string', pattern: TOKEN.source }, itemId: { type: 'string' },
        source: { enum: ['approved-design'] } },
      required: ['token', 'itemId'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true }, _meta: appOnly,
  },
  ...[
    [MODEL, '读取 V4 模型预览', '按卡片令牌读取同一审阅项的本地 GLB。'],
    [MEDIA, '读取 V4 音视频预览', '只读取本轮审阅项中已核验的本地音视频。'],
  ].map(([name, title, description]) => ({
    name, title, description,
    inputSchema: {
      type: 'object', properties: { token: { type: 'string', pattern: TOKEN.source }, itemId: { type: 'string' } },
      required: ['token', 'itemId'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true }, _meta: appOnly,
  })),
  {
    name: FRAME, title: '读取 V4 动画帧', description: '读取帧动画卡片当前来源中的单帧。',
    inputSchema: {
      type: 'object', properties: { token: { type: 'string', pattern: TOKEN.source }, frameId: { type: 'string' } },
      required: ['token', 'frameId'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true }, _meta: appOnly,
  },
  {
    name: EXPORT_ANIMATION, title: '导出 V4 帧动画图集',
    description: '按卡片中的帧选取、顺序与偏移导出正式图集和对应引擎的适配器。',
    inputSchema: {
      type: 'object', properties: {
        token: { type: 'string', pattern: TOKEN.source },
        edits: { type: 'object', properties: {
          frames: { type: 'array', items: { type: 'object', properties: {
            id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' },
          }, required: ['id', 'x', 'y'], additionalProperties: false } },
          allowRotation: { type: 'boolean' },
        }, required: ['frames'], additionalProperties: false },
      }, required: ['token', 'edits'], additionalProperties: false,
    },
    _meta: appOnly,
  },
];

/** 限制项目根为已经存在的实际目录。 */
function projectRoot(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !existsSync(path) || !lstatSync(path).isDirectory()) {
    throw new WorkflowError('审阅项目必须是存在的绝对目录');
  }
  return realpathSync(path);
}

/** 记录字段必须有可供用户辨认的真实内容。 */
function text(value, label, max = 1000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new WorkflowError(`${label}必须是长度不超过 ${max} 的非空文本`);
  }
  return value;
}

/** 从当前清单读取并检查 GLB，导出的其他引擎格式仍作为关联工件。 */
function readModelBytes(repo, ref, read = readReferenced) {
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
function loadManifest(repo, work, manifestPath, kind, verifyFiles = true) {
  const file = repoPath(repo, manifestPath, '阶段 5 审阅清单');
  if (!existsSync(file.absolute) || !lstatSync(file.absolute).isFile()) throw new WorkflowError('阶段 5 审阅清单不存在');
  const bytes = readFileSync(file.absolute);
  if (!bytes.length || bytes.length > 1024 * 1024) throw new WorkflowError('阶段 5 审阅清单为空或超出允许大小');
  let manifest;
  try { manifest = JSON.parse(bytes); } catch { throw new WorkflowError('阶段 5 审阅清单不是有效 JSON'); }
  return { ...validateManifest(repo, work, manifest, kind, verifyFiles), ref: { path: file.relative, sha256: digest(bytes) } };
}

/** 总览复用本轮已核验的清单，只做内容校验，打开详情时才渲染正文。 */
function validateManifest(repo, work, manifest, kind, verifyFiles, reader) {
  const read = reader ?? readReferenced;
  if (manifest?.schemaVersion !== '1.0' || manifest.workItemId !== work.workItemId) throw new WorkflowError('审阅清单与工作项不匹配');
  validateWorkStage(work, manifest.stage, manifest.kind);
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

/** 返回审阅项投影和真实决定，令牌仅供对应卡片使用。 */
function panelState(binding, content, slot, token) {
  const decision = currentDecision(binding, slot);
  // 只在展示投影中添加 HTML，结构化修改和持久化决定仍使用原始说明。
  const v3 = content.v3?.elements ? { ...content.v3, elements: content.v3.elements.map((entry) => ({
    ...entry, ...(entry.description !== undefined && { descriptionHtml: renderWorkshopMarkdown(entry.description) }),
  })) } : content.designSource ? { ...content.v3, design: content.designSource.preview } : content.v3;
  return { ...(token ? { token } : {}), title: content.manifest.title, stage: binding.stage, kind: binding.kind, reviewId: binding.reviewId,
    projectPath: binding.repo, workItemPath: binding.workItemPath,
    ...(Object.hasOwn(EVIDENCE_STAGES, binding.stage) && { stageLabel: EVIDENCE_STAGES[binding.stage].label }),
    mode: content.manifest.mode, items: content.items, reviewVersion: slot?.generation, decision: decision?.decision ?? 'PENDING',
    ...(content.manifest.kind === 'global-style-sketches' && { hasCharacters: content.manifest.hasCharacters }),
    ...(content.manifest.kind === 'global-character-design' && { hasCharacters: true }),
    ...(content.manifest.kind === 'loading-design' && {
      loadingIdeas: content.manifest.loadingIdeas, recommendationReason: content.manifest.recommendationReason,
    }),
    ...(v3 ? { v3 } : {}),
    ...(decision?.feedback ? { feedback: decision.feedback } : {}),
    ...(decision?.selectedId ? { selectedId: decision.selectedId } : {}),
    ...(decision?.changes?.length ? { changes: decision.changes } : {}),
    ...(slot?.exported ? { exported: slot.exported } : {}),
    ...(decision?.exportRef ? { exportRef: decision.exportRef } : {}),
    ...(decision ? { userMessageRef: decision.userMessageRef, decisionRef: slot.decisionRef } : {}) };
}

/** 回读已确认的动画时仍须验证图集和适配器，避免交接过期的工件。 */
async function verifyApprovedAnimation(binding, slot, panel) {
  if (panel.decision === 'APPROVED') {
    await verifyV4AnimationExport(binding.repo, panel.exportRef, exportContext(binding, slot));
  }
  return panel;
}

/** 令牌目录的祖先不允许使用符号链接，创建前后均检查。 */
function assertTokenParents(directory) {
  let cursor = directory;
  while (true) {
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw new WorkflowError('审阅令牌目录不能经过符号链接');
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}

/** 避免令牌目录经过符号链接而被重定位。 */
function tokenDirectory(create = false) {
  const configured = process.env.STAGE5_REVIEW_TOKENS_DIR;
  if (configured !== undefined && (!configured.trim() || !isAbsolute(configured))) throw new WorkflowError('审阅令牌目录必须是绝对路径');
  const directory = resolve(configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'stage5-review', 'tokens'));
  assertTokenParents(directory);
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertTokenParents(directory);
  if (!existsSync(directory) || !lstatSync(directory).isDirectory()) throw new WorkflowError('审阅令牌目录不存在');
  return directory;
}

/** 独占创建随机令牌，完整写入前不会向宿主暴露令牌。 */
function saveBinding(binding) {
  const directory = tokenDirectory(true);
  pruneWorkshopReviewTokens(directory, 'token.json');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = randomBytes(24).toString('base64url');
    const path = join(directory, `${token}.json`);
    let descriptor;
    try {
      descriptor = openSync(path, 'wx', 0o600);
      writeFileSync(descriptor, `${JSON.stringify(binding)}\n`, 'utf8');
      closeSync(descriptor);
      return token;
    } catch (error) {
      if (descriptor !== undefined) {
        closeSync(descriptor);
        unlinkSync(path);
      }
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new WorkflowError('审阅令牌创建冲突，请重试');
}

/** 读取卡片令牌后再次校验实际工作项，不信任卡片传入的文件路径。 */
function readBinding(token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new WorkflowError('审阅令牌格式无效');
  const binding = readMemoryReviewToken(token) ?? readWorkshopReviewToken(tokenDirectory(), `${token}.json`, '审阅令牌');
  if (binding?.schemaVersion !== '1.0' || typeof binding.repo !== 'string' || !isAbsolute(binding.repo)
    || typeof binding.workItemPath !== 'string' || typeof binding.workItemId !== 'string'
    || typeof binding.evidenceRoot !== 'string' || typeof binding.reviewId !== 'string'
    || typeof binding.generation !== 'string' || !/^[0-9a-f-]{36}$/.test(binding.generation)
    || !HASH.test(binding.manifestRef?.sha256 ?? '') || typeof binding.manifestRef?.path !== 'string') {
    throw new WorkflowError('审阅令牌记录无效');
  }
  return binding;
}

/** 布局复用同一范围内已确认的拆解底图、画布和编号。 */
function approvedDecomposition(repo, workItemPath, work, layout, reviewId, verifyFiles) {
  const reference = layout.decompositionReview;
  const source = loadManifest(repo, work, reference.path, 'decomposition', verifyFiles);
  if (source.manifest.reviewId !== reviewId) throw new WorkflowError('布局与拆解必须属于同一审阅范围');
  if (source.ref.sha256 !== reference.sha256) throw new WorkflowError('布局关联的拆解清单已变化，请重新确认拆解');
  const binding = bindingFor(repo, workItemPath, work, source.ref, source.manifest);
  const slot = currentSlot(binding);
  if (currentDecision(binding, slot)?.decision !== 'APPROVED') throw new WorkflowError('请先确认当前拆解，再审阅布局');
  bindV3LayoutElements(layout.nodes, source.v3.elements);
  return { decisionRef: slot.decisionRef, designSource: layoutDesignSource(source) };
}

/** 工具传参只影响当前项目和已登记的单个工作项。 */
function loadCurrent(repo, args, kind, verifyFiles = true) {
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, '工作项路径').relative;
  const work = loadWork(root, workItemPath);
  const content = loadManifest(root, work, args.manifestPath, kind, verifyFiles);
  validateStage4ArtReview(root, workItemPath, work, content.manifest);
  const binding = bindingFor(root, workItemPath, work, content.ref, content.manifest);
  if (binding.kind === 'layout') {
    const { decisionRef, designSource } = approvedDecomposition(root, workItemPath, work, content.v3, binding.reviewId, verifyFiles);
    binding.decompositionDecisionRef = decisionRef;
    content.designSource = designSource;
    // 同一原图在节点编辑区展示一次，材料专用的其它图片继续由各自标签展示。
    if (designSource) for (const [index, item] of content.manifest.items.entries()) {
      if (item.image?.sha256 === designSource.image.sha256) content.items[index].shownInLayout = true;
    }
  }
  return { root, workItemPath, work, content, binding };
}

/** 每个批次仅首次送审冻结材料，决定和纯文字返修追加到当前版本。 */
async function archiveDelivery(binding, slot, panel, viewOnly = false) {
  const historyId = await recordWorkshopHistory(binding.repo, {
    workItemPath: binding.workItemPath, kind: binding.kind, title: panel.title, batchId: binding.reviewId,
    visualStage: /^V[1-5]$/.test(binding.stage) ? binding.stage : undefined,
    version: slot.generation, snapshot: panel, viewOnly, changes: panel.changes ?? panel.exported?.edits,
  });
  return viewOnly ? { ...panel, historyId } : panel;
}

/** 展示时锁定当前版本；切换回旧清单也必须使用新一代令牌。 */
async function show(repo, args, signal, kind, reopen = false) {
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, '工作项路径').relative;
  const open = async () => {
    signal?.throwIfAborted();
    const { binding, content, work } = loadCurrent(root, { ...args, projectPath: root }, kind);
    if (!reopen) assertGameReviewStates(root, work, content.manifest);
    if (!kind && EVIDENCE_KINDS.includes(binding.kind)) throw new WorkflowError('工程证据须使用对应阶段的审阅入口');
    if (!kind && content.v3) throw new WorkflowError('V3 拆解和布局须通过各自的专用审阅卡片展示');
    if (!kind && binding.kind === 'asset-review') throw new WorkflowError('正式图片、模型和音视频须使用 V4 正式资产卡片');
    if (!kind && content.animation) throw new WorkflowError('帧动画须使用 V4 专用审阅卡片');
    if (kind === 'asset-review') await setFormalImageDimensions(root, content);
    if (content.v3?.revised) await assertRevisionCanvas(root, content);
    const animation = content.animation ? animationCardState(await loadV4Animation(root, content.animation)) : undefined;
    let slot = currentSlot(binding);
    // 定位与打开之间可能发生重置，不能换用同名的新一轮或已作废的上游材料。
    if (reopen && (!slot || (args.generation !== undefined && slot.generation !== args.generation)
      || consumesReview(content.manifest, slot.invalidInputs ?? []))) {
      throw new WorkflowError('审阅已变化，请刷新工坊');
    }
    if (!slot) {
      // 工程、集成的人工审阅是条件门禁。清单被覆盖或删除后仍须识别已送审的当前范围。
      slot = { schemaVersion: '1.0', slotKey: slotKey(binding), generation: randomUUID(), manifestRef: binding.manifestRef,
        ...renewedReviewFields(binding, content),
        ...(['foundation-review', 'cross-module-review', 'decomposition', 'layout', 'native-handoff'].includes(binding.kind) && { reviewKind: binding.kind, reviewId: binding.reviewId }),
        ...(binding.decompositionDecisionRef && { decompositionDecisionRef: binding.decompositionDecisionRef }) };
      await atomicWriteJson(root, slotPath(binding), slot);
    }
    const panel = panelState(binding, content, slot);
    if (animation) await verifyApprovedAnimation(binding, slot, panel);
    signal?.throwIfAborted();
    const token = reopen ? saveMemoryReviewToken({ ...binding, generation: slot.generation }) : saveBinding({ ...binding, generation: slot.generation });
    const snapshot = { ...panel, token, ...(animation && { animation }) };
    return reopen ? snapshot : archiveDelivery(binding, slot, snapshot, true);
  };
  return reopen ? open() : withWorkLock(root, workItemPath, open);
}

/** 按既有审阅槽重建交互卡，仅签发进程内令牌。 */
export function reopenStage5Review(repo, args, kind, signal) {
  return show(repo, args, signal, kind, true);
}

/** 展示状态查询不创建令牌、审阅目录或工作项锁。 */
function read(repo, args, kind, verifyFiles = true) {
  const { binding, content } = loadCurrent(repo, args, kind, verifyFiles);
  const slot = currentSlot(binding);
  const panel = panelState(binding, content, slot);
  return content.animation && verifyFiles ? verifyApprovedAnimation(binding, slot, panel) : panel;
}

/** 按令牌复核工作项、清单、图像和当前登记代次。 */
function boundState(binding, verifyFiles = true) {
  const root = projectRoot(binding.repo);
  if (root !== binding.repo) throw new WorkflowError('审阅项目身份已变化');
  const { binding: current, content, work } = loadCurrent(root, { workItemPath: binding.workItemPath, manifestPath: binding.manifestRef.path },
    undefined, verifyFiles);
  if (slotKey(current) !== slotKey(binding) || current.manifestRef.sha256 !== binding.manifestRef.sha256
    || current.decompositionDecisionRef?.sha256 !== binding.decompositionDecisionRef?.sha256) {
    throw new WorkflowError('审阅内容或工作项已变化，请重新打开卡片');
  }
  const slot = currentSlot(current);
  if (!slot || slot.generation !== binding.generation) throw new WorkflowError('审阅版本已变化，请重新打开卡片');
  return { current, content, slot, work };
}

/** 列表已核验槽、清单和决定的绑定，仅补查当前工作项、实际材料及上游依赖。 */
export function isCurrentReviewBatch(binding, work, slot, manifest, reader) {
  const { repo, workItemPath, kind, reviewId } = binding;
  if (reviewStageRoot(work, manifest.stage) !== binding.evidenceRoot || consumesReview(manifest, slot.invalidInputs ?? [])) return false;
  const { v3, manifest: resolved } = validateManifest(repo, work, manifest, kind, true, reader);
  if (slot.displayedImageHash !== displayedImageHash(resolved)) return false;
  validateStage4ArtReview(repo, workItemPath, work, manifest);
  const decomposition = kind === 'layout' ? approvedDecomposition(repo, workItemPath, work, v3, reviewId, true) : undefined;
  return decomposition?.decisionRef.sha256 === slot.decompositionDecisionRef?.sha256;
}

/** 响应丢失时凭原令牌只读核对决定，重置或换稿后不能取回旧轮次。 */
export function readStage5Submission(token) {
  const { current, content, slot } = boundState(readBinding(token));
  return panelState(current, content, slot, token);
}

/** 提取冻结记录中的实际引用，跟踪其他工作项的消费者。 */
function reviewReferences(value, paths) {
  if (Array.isArray(value)) {
    for (const item of value) reviewReferences(item, paths);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' && ['path', 'targetRef', 'resultPath', 'outputFile', 'foundationWorkItemPath'].includes(key)) {
      paths.push(item);
    } else if (key === 'files' && Array.isArray(item)) {
      for (const file of item) typeof file === 'string' ? paths.push(file) : reviewReferences(file, paths);
    } else reviewReferences(item, paths);
  }
}

/** 同一轮读取共享已核验的工作项和冻结引用，避免每张卡反复解析同一文件。 */
function reviewConsumptionCache(repo, work, workItemPath, reuseReferences = false) {
  let initial;
  const references = new Map();
  return {
    /** 工作项扫描只进行一次，发生异常时仍由调用方按原规则阻断。 */
    initialRecords() {
      if (initial) return initial;
      const records = [work];
      const itemsDir = repoPath(repo, '.workflow-control/work-items').absolute;
      if (existsSync(itemsDir)) {
        const dir = lstatSync(itemsDir);
        if (!dir.isDirectory() || dir.isSymbolicLink()) return { reason: '无法核对工作项引用。' };
        const currentKey = fileIdentityKey(repo, workItemPath);
        for (const name of readdirSync(itemsDir)) {
          if (!name.endsWith('.json')) continue;
          const path = `.workflow-control/work-items/${name}`;
          if (fileIdentityKey(repo, path) === currentKey) continue;
          const file = repoPath(repo, path).absolute;
          if (!lstatSync(file).isFile() || lstatSync(file).size > 2 * 1024 * 1024) return { reason: '无法核对其他工作项。' };
          records.push(readJson(repo, path, '工作项'));
        }
      }
      initial = { records };
      return initial;
    },
    /** 缓存局限于本次列表读取，重置操作仍会重新核验真实文件。 */
    reference(path, visited) {
      const cached = references.get(path);
      if (cached) return visited.has(cached.key) ? { skipped: true } : cached;
      const target = repoPath(repo, path);
      const key = process.platform === 'win32' ? target.relative.toLowerCase() : target.relative;
      // 原始路径可能以不同写法指向同一文件，已访问时不再读取。
      if (visited.has(key)) return { skipped: true };
      const file = target.absolute;
      if (!existsSync(file) || !lstatSync(file).isFile() || lstatSync(file).size > 2 * 1024 * 1024) {
        return { key, reason: '无法完整核对冻结引用。' };
      }
      const value = { key, record: readJson(repo, target.relative, '冻结引用') };
      // 单次最多检查 500 个文件，避免跨审阅累积无界缓存。
      if (reuseReferences && references.size < 500) references.set(path, value);
      return value;
    },
  };
}

/** 冻结链使用审阅消息或决定文件时，保持原卡有效并提示从对应工作流返工。 */
function reviewConsumed(row, slots, cache) {
  if (slots.some((slot) => slot.decompositionDecisionRef?.path === row.decisionRef?.path
    && slot.decompositionDecisionRef?.sha256 === row.decisionRef?.sha256)) return '审阅已被布局卡使用。';
  try {
    const initial = cache.initialRecords();
    if (initial.reason) return initial.reason;
    const queue = [...initial.records];
    const visited = new Set();
    for (let index = 0; index < queue.length; index += 1) {
      if (index > 1000 || visited.size > 500) return '冻结引用范围超出检查上限。';
      const record = queue[index];
      const data = JSON.stringify(record);
      if ((row.userMessageRef && data.includes(row.userMessageRef))
        || (row.decisionRef?.path && data.includes(row.decisionRef.path))) return '审阅已被工作项或冻结记录使用。';
      const paths = [];
      reviewReferences(record, paths);
      for (const path of paths) {
        if (!path.toLowerCase().endsWith('.json')) continue;
        const reference = cache.reference(path, visited);
        if (reference.skipped) continue;
        visited.add(reference.key);
        if (reference.reason) return reference.reason;
        queue.push(reference.record);
      }
    }
  } catch {
    return '无法完整核对冻结引用。';
  }
  return '';
}

/** 只读取当前证据轮次，冻结的有效决定由工作项引用的独立入口展示。 */
export function listGenericWorkshopReviewResults(repo, workItemPath, work, options = {}) {
  const { visualStage } = options;
  // V2、V3 可共享目录，先对目录去重，再逐槽核对本阶段实际映射。
  const roots = visualStage ? [reviewStageRoot(work, visualStage)]
    : [...new Set([work.evidenceRoot, ...Object.values(work.reviewStageRoots ?? {})])];
  return roots.flatMap((evidenceRoot) => listReviewRoot(repo, workItemPath, work, evidenceRoot, options));
}

/** 读取已登记轮次，不能以文件名推测哪些历史决定仍然有效。 */
function listReviewRoot(repo, workItemPath, work, evidenceRoot, { phaseId: requestedPhase, visualStage, dependenciesOnly, checkBatch, pendingId }) {
  const root = projectRoot(repo);
  const canonicalWorkItem = repoPath(root, workItemPath, '工作项路径').relative;
  const rows = [];
  const allSlots = [];
  // 只有面板投影共享同一轮快照。默认列表还用于重置，每张卡都要重新核对消费链。
  const consumptionCache = requestedPhase && !dependenciesOnly ? reviewConsumptionCache(root, work, canonicalWorkItem, true) : null;
  let directory;
  try { directory = repoPath(root, `${evidenceRoot}/stage5-card-reviews`).absolute; } catch { return []; }
  if (!existsSync(directory) || !lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) return [];
  for (const name of readdirSync(directory).filter((entry) => /^[a-f0-9]{64}\.json$/.test(entry)).slice(0, 500)) {
    if (pendingId && name !== pendingId + '.json') continue;
    const path = `${evidenceRoot}/stage5-card-reviews/${name}`;
    try {
      const { slot, manifest: record } = readReviewSlotFiles(root, path);
      if (!record || reviewStageRoot(work, record.stage) !== evidenceRoot || record.workItemId !== work.workItemId || typeof record.reviewId !== 'string'
        || (Object.hasOwn(EVIDENCE_STAGES, record.stage)
          ? !EVIDENCE_STAGES[record.stage].kinds.includes(record.kind)
          : !KINDS[record.stage]?.includes(record.kind))) continue;
      const binding = { repo: root, workItemPath: canonicalWorkItem, workItemId: work.workItemId,
        evidenceRoot, stage: record.stage, kind: record.kind, reviewId: record.reviewId,
        manifestRef: slot.manifestRef, decompositionDecisionRef: slot.decompositionDecisionRef };
      if (slotKey(binding) !== name.slice(0, -5) || slot.slotKey !== name.slice(0, -5)) continue;
      const phaseId = EVIDENCE_STAGES[record.stage]?.stageId ?? 'scene-production';
      const inScope = (!requestedPhase || phaseId === requestedPhase) && (!visualStage || record.stage === visualStage);
      if (dependenciesOnly && !inScope) continue;
      if (record.kind === 'release-candidate') assertPlatformReleaseCandidate(root, work, record);
      // 决定只读一次，currentDecision 会逐项核对工作项、清单、阶段、类别、批次与代次。
      const decision = currentDecision(binding, slot);
      const row = {
        id: slot.slotKey, title: record.title || record.reviewId, phaseId, reviewVersion: slot.generation,
        ...(/^V[1-5]$/.test(record.stage) && { visualStage: record.stage }),
        kind: record.kind, reviewId: record.reviewId, decision: decision?.decision ?? 'PENDING',
        ...(typeof record.targetId === 'string' && { targetId: record.targetId }),
        ...(typeof record.assetId === 'string' && { assetId: record.assetId }),
        ...(decision?.feedback && { feedback: decision.feedback }),
        ...(decision?.selectedId && { selectedId: decision.selectedId }),
        ...(record.items && { items: record.items }),
        ...(decision && { userMessageRef: decision.userMessageRef, decisionRef: slot.decisionRef }),
        manifestRef: slot.manifestRef, workItemPath: canonicalWorkItem, evidenceRoot,
        ...(slot.decompositionDecisionRef && { decompositionDecisionRef: slot.decompositionDecisionRef }),
        fingerprint: digest(Buffer.from(JSON.stringify(slot))),
      };
      if (!dependenciesOnly) allSlots.push(slot);
      // 跨阶段槽仍参与布局消费者检查，但只对本次要展示的审阅核验重置资格。
      if (!inScope) continue;
      if (checkBatch && !checkBatch(row, binding, slot, record)) row.sourceChanged = true;
      rows.push(row);
    } catch { /* 身份、摘要或格式无效的记录不能作为真实审阅结果。 */ }
  }
  // 反向索引只需要已经核验身份的活动槽，逐卡再扫描整项目会产生平方级开销。
  if (dependenciesOnly) return rows;
  for (const row of rows) {
    let reason = '';
    if (row.decision === 'PENDING') reason = '当前审阅正在等待确认。';
    else if (work.globalState === 'PASSED' || work.globalState === 'COMPLETE') reason = '当前工作项已通过或完成。';
    else {
      try {
        const current = loadCurrent(root, { workItemPath: canonicalWorkItem, manifestPath: row.manifestRef.path });
        if (!currentSlot(current.binding) || current.binding.manifestRef.sha256 !== row.manifestRef.sha256) reason = '审阅版本已变化。';
      } catch { reason = '当前阶段无法重新打开此审阅。'; }
    }
    if (!reason) reason = reviewConsumed(row, allSlots, consumptionCache ?? reviewConsumptionCache(root, work, canonicalWorkItem));
    row.resettable = !reason;
    if (reason) row.resetReason = reason;
  }
  return rows.sort((left, right) => left.title.localeCompare(right.title, 'zh-CN') || left.id.localeCompare(right.id));
}

/** 在调用方持有工作项锁时只刷新目标审阅槽，旧令牌和图集导出不再有效。 */
export async function resetGenericWorkshopReview(repo, workItemPath, work, row) {
  const actual = loadWork(repo, workItemPath);
  if (JSON.stringify(actual) !== JSON.stringify(work)) throw new WorkflowError('工作项已变化，请重新预览');
  const current = listGenericWorkshopReviewResults(repo, workItemPath, actual)
    .find((entry) => entry.id === row?.id && entry.fingerprint === row?.fingerprint);
  if (!current) throw new WorkflowError('审阅结果已变化，请重新预览');
  if (!current.resettable) throw new WorkflowError(current.resetReason || '当前审阅无法重置');
  const path = `${current.evidenceRoot}/stage5-card-reviews/${current.id}.json`;
  const old = readJson(repo, path, '审阅槽');
  await atomicWriteJson(repo, path, { schemaVersion: old.schemaVersion, slotKey: old.slotKey,
    generation: randomUUID(), manifestRef: old.manifestRef,
    ...previewFields(old),
    ...(old.reviewKind && { reviewKind: old.reviewKind, reviewId: old.reviewId }),
    ...(old.decompositionDecisionRef && { decompositionDecisionRef: old.decompositionDecisionRef }) });
}

/** 单个决定不可覆盖，重试相同决定只返回既有记录。 */
async function submit(args, signal) {
  const binding = readBinding(args.token);
  if (!['APPROVED', 'REJECTED'].includes(args.decision)) throw new WorkflowError('审阅决定无效');
  if (args.feedback !== undefined && (typeof args.feedback !== 'string' || args.feedback.length > 4000)) throw new WorkflowError('修改意见必须为最多 4000 字的文本');
  const feedback = args.feedback?.trim();
  return withWorkLock(projectRoot(binding.repo), binding.workItemPath, async () => {
    signal?.throwIfAborted();
    const { current, content, slot, work } = boundState(binding);
    if (args.decision === 'APPROVED' && consumesReview(content.manifest, slot.invalidInputs ?? [])) {
      throw new WorkflowError('清单仍引用已重置的上游决定，请先更新依据再送审');
    }
    if (args.decision === 'APPROVED') assertGameReviewStates(binding.repo, work, content.manifest);
    if (args.exportRef !== undefined && !content.animation) throw new WorkflowError('导出确认仅适用于 V4 帧动画');
    if (!content.v3 && args.changes !== undefined) throw new WorkflowError('结构化修改仅适用于 V3 拆解和布局');
    const changes = content.v3 ? normalizeV3Changes(current.kind, content.v3, args.changes) : [];
    // 变更是对当前工件的返工指令，确认必须对应用户看到且无需修改的版本。
    if (args.decision === 'REJECTED' && !feedback && !changes.length) throw new WorkflowError('请填写修改意见或提交实际修改');
    if (args.decision === 'APPROVED' && (changes.length || feedback)) {
      throw new WorkflowError('请先提交修改，待新工件生成后确认');
    }
    const selectedId = args.selectedId;
    if (selectedId !== undefined && (typeof selectedId !== 'string' || !content.items.some((item) => item.id === selectedId))) throw new WorkflowError('所选审阅项不存在');
    if (args.decision === 'APPROVED' && content.manifest.mode === 'select-one' && !selectedId) throw new WorkflowError('请先选择一个审阅项');
    if (content.manifest.mode === 'all' && selectedId !== undefined) throw new WorkflowError('当前审阅不需要选择单个候选');
    let exportRef;
    if (content.animation && args.decision === 'APPROVED') {
      exportRef = slot.exported?.exportRef;
      if (!exportRef || args.exportRef?.path !== exportRef.path || args.exportRef?.sha256 !== exportRef.sha256) {
        throw new WorkflowError('请先导出当前帧动画图集，再确认该导出');
      }
      await verifyV4AnimationExport(current.repo, exportRef, exportContext(current, slot));
    } else if (args.exportRef !== undefined) {
      throw new WorkflowError('只有确认才可提交图集导出引用');
    }
    const existing = currentDecision(current, slot);
    if (existing) {
      if (existing.decision !== args.decision || (existing.feedback ?? '') !== (feedback ?? '')
        || (existing.selectedId ?? '') !== (selectedId ?? '')
        || existing.exportRef?.sha256 !== exportRef?.sha256
        || JSON.stringify(existing.changes ?? []) !== JSON.stringify(changes)) throw new WorkflowError('当前版本已有审阅决定，请展示新版本');
      return archiveDelivery(current, slot, panelState(current, content, slot, args.token));
    }
    // 纯文字返修保留在历史中，不生成可用于阶段放行的决定文件。
    if (current.kind === 'asset-review' && args.decision === 'REJECTED' && !changes.length && !selectedId && !exportRef) {
      return archiveDelivery(current, slot, {
        ...panelState(current, content, slot, args.token), decision: 'REJECTED', feedbackOnly: true, feedback,
      });
    }
    const record = { schemaVersion: '1.0', slotKey: slot.slotKey, generation: slot.generation,
      workItemId: current.workItemId, stage: current.stage, kind: current.kind, reviewId: current.reviewId,
      manifestRef: current.manifestRef, decision: args.decision, userMessageRef: `codex-panel:${randomUUID()}`,
      submittedAt: new Date().toISOString(),
      ...(current.kind === 'model-breakdown' && { workItemPath: current.workItemPath }),
      ...(current.decompositionDecisionRef && { decompositionDecisionRef: current.decompositionDecisionRef }),
      ...(changes.length ? { changes } : {}),
      ...(exportRef && { exportRef }),
      ...(feedback ? { feedback } : {}), ...(selectedId ? { selectedId } : {}) };
    const path = `${current.evidenceRoot}/stage5-card-reviews/${slot.slotKey}-${randomUUID()}.json`;
    await atomicWriteJson(current.repo, path, record);
    signal?.throwIfAborted();
    // 证据落盘期间源文件可能被其他工具更新，重新核对后才绑定用户决定。
    boundState(binding);
    const bytes = readFileSync(repoPath(current.repo, path).absolute);
    slot.decisionRef = { path, sha256: digest(bytes) };
    await atomicWriteJson(current.repo, slotPath(current), slot);
    const result = await archiveDelivery(current, slot, panelState(current, content, slot, args.token));
    if (args.decision === 'APPROVED') {
      try {
        // 新决定已经持久化，清理仅处理同一审阅且未被其他记录引用的旧决定。
        const work = loadWork(current.repo, current.workItemPath);
        const cleanup = pruneSupersededReviews({
          repo: current.repo,
          workItemPath: current.workItemPath,
          currentRef: slot.decisionRef,
          directoryPaths: reviewRoots(work).map((root) => `${root}/stage5-card-reviews`),
          candidateName: /^[a-f0-9]{64}-[0-9a-f-]{36}\.json$/,
          matchRecord: (record, path) => {
            const evidenceRoot = path.slice(0, path.lastIndexOf('/stage5-card-reviews/'));
            const expectedKey = slotKey({ ...current, evidenceRoot });
            return path.startsWith(`${evidenceRoot}/stage5-card-reviews/${expectedKey}-`)
              && record.schemaVersion === '1.0' && record.slotKey === expectedKey
              && record.workItemId === current.workItemId && record.stage === current.stage
              && record.kind === current.kind && record.reviewId === current.reviewId
              && ['APPROVED', 'REJECTED'].includes(record.decision)
              && /^codex-panel:[0-9a-f-]{36}$/.test(record.userMessageRef ?? '');
          },
        });
        if (cleanup.removed.length || cleanup.warnings.length) result.cleanup = cleanup;
      } catch (error) {
        // 清理失败时保留记录，不能影响已经保存的确认。
        result.cleanup = { removed: [], warnings: [`旧审阅清理未完成：${error.message}`] };
      }
    }
    return result;
  });
}

/** 图片读取只接受当前清单或已确认拆解绑定的图像引用。 */
function readImage(args) {
  const binding = readBinding(args.token);
  const { current, content } = boundState(binding, false);
  if (current.kind === 'decomposition' && args.itemId !== 'approved-v2-source') {
    throw new WorkflowError('V3 拆解卡只提供当前拆解底图');
  }
  const item = content.manifest.items.find((entry) => entry.id === args.itemId);
  const design = content.designSource;
  const image = args.source === 'approved-design'
    ? (design?.preview.itemId === args.itemId ? design.image : undefined)
    : current.kind === 'decomposition' ? decompositionImage(content.manifest) : item?.image;
  if (!image) throw new WorkflowError('当前审阅项没有图片');
  if (current.kind === 'asset-review') return readAssetImage(current.repo, image);
  if (current.kind === 'module-plan') verifyPreviewSources(current.repo, current.kind, item);
  const { bytes } = readReferenced(current.repo, image, '审阅图片', 15 * 1024 * 1024);
  return { mimeType: imageType(bytes), data: bytes.toString('base64') };
}

/** 只返回送审时绑定的本地预览模型。 */
function readModel(args) {
  const { current, content } = boundState(readBinding(args.token), false);
  const item = content.manifest.items.find((entry) => entry.id === args.itemId);
  if (!item?.model) throw new WorkflowError('当前审阅项没有模型预览');
  verifyPreviewSources(current.repo, current.kind, item);
  return { mimeType: 'model/gltf-binary', data: readModelBytes(current.repo, item.model).toString('base64') };
}

/** 只按已冻结条目读取，避免把任意本地路径交给播放器。 */
function readMedia(args) {
  const { current, content } = boundState(readBinding(args.token), false);
  const item = content.manifest.items.find((entry) => entry.id === args.itemId);
  if (!item?.media) throw new WorkflowError('当前审阅项没有音视频预览');
  const { bytes, mimeType } = readV4Media(current.repo, item.media);
  return { mimeType, data: bytes.toString('base64') };
}

/** 导出绑定当前送审版本及其令牌代次，其他工作项或旧导出不能用来确认。 */
function exportContext(binding, slot) {
  return { workItemId: binding.workItemId, manifestRef: binding.manifestRef, generation: slot.generation };
}

/** 只缓存最近一张卡片的帧解码，导出和确认时重新读取真实来源。 */
let previewAnimation;
async function readFrame(args) {
  const { current, content, slot } = boundState(readBinding(args.token), false);
  if (!content.animation) throw new WorkflowError('当前审阅项没有帧动画');
  const key = `${current.repo}:${slot.generation}`;
  if (previewAnimation?.key !== key || previewAnimation.expiresAt <= Date.now()) {
    const pending = { key, expiresAt: Date.now() + 15_000 };
    pending.workflow = loadV4Animation(current.repo, content.animation).catch((error) => {
      if (previewAnimation === pending) previewAnimation = undefined;
      throw error;
    });
    previewAnimation = pending;
    // 保留一次短期解码供相邻帧播放，过期后释放内存且再次校验来源。
    const expiry = setTimeout(() => { if (previewAnimation === pending) previewAnimation = undefined; }, 15_000);
    expiry.unref();
  }
  return readV4AnimationFrame(await previewAnimation.workflow, args.frameId);
}

/** 将正式图集与适配器一起写入同一批次目录，再登记卡片可确认的导出。 */
async function exportAnimation(args, signal) {
  const binding = readBinding(args.token);
  return withWorkLock(projectRoot(binding.repo), binding.workItemPath, async () => {
    signal?.throwIfAborted();
    const { current, content, slot } = boundState(binding);
    if (!content.animation || currentDecision(current, slot)) throw new WorkflowError('仅待审阅的帧动画能导出图集');
    const workflow = await loadV4Animation(current.repo, content.animation);
    const directory = `${current.evidenceRoot}/v4-frame-atlases`;
    await mkdir(repoPath(current.repo, directory, '帧动画导出目录').absolute, { recursive: true });
    const outputDir = `${directory}/${randomUUID()}`;
    const result = await exportV4Animation(current.repo, workflow, args.edits, outputDir, exportContext(current, slot));
    signal?.throwIfAborted();
    boundState(binding);
    // 卡片重开时回读已导出的选帧顺序，不把用户带回来源顺序。
    const exported = { ...result, edits: { frames: args.edits.frames.map(({ id, x, y }) => ({ id, x, y })),
      allowRotation: args.edits.allowRotation ?? animationCardState(workflow).rotationSupported } };
    slot.exported = exported;
    await atomicWriteJson(current.repo, slotPath(current), slot);
    return exported;
  });
}

/** 统一分派模型展示、只读查询和卡片实际操作。 */
export function callStage5ReviewTool(repo, name, args, signal) {
  if (name === STAGE5_REVIEW_SHOW) return show(repo, args, signal);
  // 局部入口只接受阶段 4 图稿，复用原审阅槽、人工决定和版本校验。
  if (name === SHOW_ART) return show(repo, args, signal, [...EVIDENCE_SELECTIONS]);
  if (name === SHOW_EVIDENCE) return show(repo, args, signal, EVIDENCE_KINDS);
  if (Object.hasOwn(V3_SHOW, name)) return show(repo, args, signal, V3_SHOW[name].kind);
  if (name === SHOW_ASSETS) return show(repo, args, signal, 'asset-review');
  if (name === SHOW_ANIMATION) return show(repo, args, signal, 'frame-animation');
  if (name === READ || name === READ_EVIDENCE) {
    return read(repo, args, name === READ_EVIDENCE ? EVIDENCE_KINDS : Object.values(KINDS).flat(), args.overviewOnly !== true);
  }
  if (name === SUBMIT) return submit(args, signal);
  if (name === IMAGE) return readImage(args);
  if (name === MODEL) return readModel(args);
  if (name === MEDIA) return readMedia(args);
  if (name === FRAME) return readFrame(args);
  if (name === EXPORT_ANIMATION) return exportAnimation(args, signal);
  throw new WorkflowError('未知阶段 5 审阅工具');
}
