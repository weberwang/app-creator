import { isDeepStrictEqual } from 'node:util';
import { decisionKey } from './reference-keys.mjs';
import { recordWorkshopHistory } from './workshop-history.mjs';
import { grayboxPanel } from './game-graybox.mjs';
import { checkedReviewChoices, choiceAnswersSchema } from './project-review-choices.mjs';
import { deliveryImageBinding, deliveryPanel, deliveryReceipts, openDeliveryReview, submitDelivery } from './delivery-review.mjs';
import { currentReviewDecisionSource, guardExistingChatDecision, newReviewDecisionIdentity, reviewDecisionSource } from './workshop-review-decision.mjs';
import { workshopResourceUri } from './workshop-ui.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, withInspectionPaths, WorkflowError } from './io.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, imageType, originalManifestRef, previewFields,
  recordSubmission, readReferenced, readReviewSlotFiles, registerReviewSlot, reviewStageRoot, slotKey, slotPath } from './stage5-review-records.mjs';
import { isTargetReview } from './target-review.mjs';
import { inheritManifest, reviewInput } from './stage5-review-inheritance.mjs';
import { approvedDecomposition, assertModuleDecision, EVIDENCE_KINDS, EVIDENCE_SELECTIONS, EVIDENCE_STAGES, KINDS, loadReviewForWorkshop, readModelBytes } from './stage5-review-validation.mjs';
import { verifyFoundation } from './artifacts.mjs';
import { assertProjectReady } from './product-stage-gates.mjs';
import { withWorkLock } from './work-lock.mjs';
import { pruneWorkshopReviewTokens, readWorkshopReviewToken, readMemoryReviewToken, saveMemoryReviewToken } from './workshop-review-tokens.mjs';
import { loadWork } from './workflow.mjs';
import { withProductionDependencyInspection } from './production-dependency-inspector.mjs';
import { markReviewPhase, scheduleReviewCleanup } from './review-submission.mjs';
import { reviewRoots } from './project-review-cleanup.mjs';
import { normalizeV3Changes } from './v3-review-model.mjs';
import { assertRevisionCanvas, decompositionImage } from './v3-review-image.mjs';
import { readAssetImage, setFormalImageDimensions } from './v4-image-preview.mjs';
import { verifyPreviewSources } from './review-preview-sources.mjs';
import { readV4Media } from './v4-media-preview.mjs';
import { assertPlatformReleaseCandidate } from './platform-release-state.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { workshopModuleChanges } from './app-workshop-preview-summary.mjs';
import { validateStage4ArtReview } from './stage4-art-review.mjs';
import { assertGameReviewStates } from './game-visible-states.mjs';
import { assertFeedbackPlan } from './module-feedback.mjs';
import { assertProductionAnalysis } from './production-analysis.mjs';
import { assertRequirementExploration, canExploreRequirements } from './requirement-exploration.mjs';
import { GAME_STACKS } from './constants.mjs';
import { assertUIPlan } from './module-ui.mjs';
import { assertModuleArtPlan } from './module-art-direction.mjs';
import { checkDraftSubmission } from './workshop-draft-improvement.mjs';
import { checkAcceptanceQuality } from './game-final-acceptance.mjs';
import { attachVisualStandards } from './visual-standards.mjs';
import { saveVisualTuning, visualTuningTool, artPanelFields } from './visual-tuning.mjs';
import { assertPlacementPeers, assertPlacementPlan } from './module-placements.mjs';
import { productionIdentity, validateProductionScope } from './production-scope.mjs';
import { comparisonPanel, comparisonPng, comparisonView, readTargetComparison } from './target-comparison.mjs';
import { readTargetSteps, targetPng } from './target-records.mjs';
import { targetContext } from './target-gate.mjs';
import { assertFrozenModulePlan } from './module-stages.mjs';
import { appendCombinedEntityItems, assertCombinedEntityReceipt, combinedEntityPlan, combinedEntityReceipt, rememberCombinedReview, withModuleEntityLock } from './module-entity-combined.mjs';
import { animationCardState, exportV4Animation, loadV4Animation, readV4AnimationFrame, verifyV4AnimationExport } from './v4-frame-animation.mjs';
/** 阶段 5 的通用入口和 V2 两个独立送审入口。 */
export const STAGE5_REVIEW_SHOW = 'show_stage5_review';
const SHOW_ART = 'show_art_review';
const SHOW_EVIDENCE = 'show_workflow_evidence_review';
const READ_EVIDENCE = 'read_workflow_evidence_review';
export const STAGE5_REVIEW_UI = { resourceUri: workshopResourceUri('stage5-review.html') };
export const V3_REVIEW_UI = { resourceUri: workshopResourceUri('v3-review.html') };
export const V4_ASSET_UI = { resourceUri: workshopResourceUri('v4-asset-review.html') };
export const V4_ANIMATION_UI = { resourceUri: workshopResourceUri('v4-frame-animation.html') };
const SHOW_ASSETS = 'show_production_asset_review';
const SHOW_ANIMATION = 'show_production_frame_animation_review';
const V3_SHOW = {
  show_production_decomposition_review: { kind: 'decomposition', title: '展示 V2 拆解审阅', description: '保留 V2 原图，当前拆解附件标 role 为 decomposition 自动取 source，或指定 v3.revisionImage。只拆界面项，声明 assembly 为 fixed 或 dynamic-container。世界场景仅标记 scope 为 ui 的界面，搭景交关卡设计师。全屏装饰背景标记 role 为 background。弹窗蒙版单列为 fixed 项，用 dialogBackdrop 标记 modal 或 non-modal，填写 bounds 时须覆盖完整画布。' },
  show_production_layout_review: { kind: 'layout', title: '展示 V2 布局审阅', description: '通过已确认设计稿上的编号选择节点，编辑父级、锚点、相对位置及尺寸。全屏装饰背景固定居中，按 cover-v1 等比覆盖，禁止拉伸。弹窗蒙版继承拆解的 dialogBackdrop，直接设 parentId 为 null 或挂在全屏固定根节点下。蒙版和外层均须双轴拉伸，anchorMin 为 [0,0]，anchorMax 为 [1,1]，sizeDelta、位置与旋转为零，缩放为一。' },
};
const READ = 'read_stage5_review';
const SUBMIT = 'submit_stage5_review';
const IMAGE = 'read_stage5_review_image';
const MODEL = 'read_stage5_review_model';
const MEDIA = 'read_stage5_review_media';
const FRAME = 'read_production_animation_frame';
const EXPORT_ANIMATION = 'export_production_animation_atlas';
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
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
  visualTuningTool,
  {
    name: STAGE5_REVIEW_SHOW, title: '展示阶段 5 审阅卡片',
    description: 'V1 module-plan 合并审阅模块设计、适用实体字段和本批范围，首项展示模块设计图并附 drawio 源文件。正式游戏须先运行 graybox-checklist，在 module-plan 顶层提交 graybox。默认 play 实现首版全部玩法并提供同版连续试玩轨迹和自动化报告。partial 仅局部验证，skip 说明依据、风险、未验与补验计划，独立人工授权。内容批次绑定 productionBatchId 和范围附件。首批 V4 归档后滚动追加。跨模块增量用 content-plan 统一确认，纯扩关用 level-content，同一前置 V4 覆盖全部行为的内容增量可用 content-delta。仅新增对象图用 formal-design 的 content-design 图集集中确认。按需先用 module-art-design 整卡确认 V2.0 专项设定，再将 artReferences 交给 V2.1。V2.1 界面主稿用交稿返回的 reviewManifestRef.path 作 manifestPath，formal-design 整批人工确认后自主拆解、生产与冻结。V3 自主验证。V4 runtime-acceptance 用 evidenceRef、productionGroupsRef 整卡验收。可附 productionScopeRef 和 closeVersion 一并收尾，事后可用 version-scope 确认。',
    inputSchema: { type: 'object', properties: { ...common,
      deliveryManifests: { type: 'array', minItems: 1, description: '同一冻结范围、同一 reviewGroup 或关卡交付计划内的其他同阶段工作项。逐项保留确认或退修，不重复主项。',
        items: { type: 'object', required: ['workItemPath', 'manifestPath'], additionalProperties: false,
          properties: { workItemPath: common.workItemPath, manifestPath: common.manifestPath } } },
    }, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: STAGE5_REVIEW_UI },
  },
  {
    name: SHOW_ART, title: '审阅当前图稿',
    description: '阶段 4 先 global-style-sketches 三选一，再 global-art-boards 专项设定（仅 UI 三选一，不含公共规范）。选定后按 global-ui-standards.md 实读所选原稿，独立送审 global-ui-standards，必要时再用 global-character-design。最后 global-visual-baseline 合成稿绑定 uiStandardsDecisionRef，无 UI 时记录专项省略依据。全局视觉确认后，loading-design 用 baselineDecisionRef 绑定该决定，在 loadingIdeas 比较至少两种加载创意，用 recommendationReason 说明取舍，mode 为 all，整批审阅首项的适用加载稿与一份独立 Toast 方案。scene-wait 展示宿主中的紧凑等待组件，navigation-progress 提交含独立背景的不透明完整画面稿，说明主体和进度的适配。两类稿件均不为本地加载设计重试，仅远程数据或资源加载失败且可安全重试时按需提供。toast 必须有独立图片与说明，展示安全区上半区水平居中的非阻塞提示，说明缓动淡入、停留、上飘淡出的时长与曲线，以及长文案和并发排布，不参与 loadingIdeas。修订沿用原审阅标识。',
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
    name: SHOW_ASSETS, title: '展示 V2 正式资产审阅',
    description: '按批审阅图片、模型及音视频。图片由 image 正式原图自动预览，另有模型原件时在附件登记源路径。音视频项使用 media: {path}，支持不超过 8 MiB 的 WAV、MP3、MP4 或 WebM。',
    inputSchema: { type: 'object', properties: common, required: ['workItemPath', 'manifestPath'], additionalProperties: false },
    _meta: { ui: V4_ASSET_UI },
  },
  {
    name: SHOW_ANIMATION, title: '展示 V2 帧动画审阅',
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
        choiceAnswers: choiceAnswersSchema,
        deliveryDecisions: { type: 'array', items: { type: 'object', required: ['key', 'decision'], additionalProperties: false,
          properties: { key: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' }, choiceAnswers: choiceAnswersSchema,
            decision: { type: 'string', enum: ['APPROVED', 'REJECTED'] }, feedback: { type: 'string', maxLength: 4000 } } } },
        changes: { type: 'array', items: { type: 'object' }, description: 'V2 卡片提交的结构化修改。' },
        exportRef: { type: 'object', properties: { path: { type: 'string' } },
          required: ['path'], additionalProperties: false, description: 'V2 帧动画卡片返回的导出清单引用。' },
      }, required: ['token', 'decision'], additionalProperties: false,
    },
    _meta: appOnly,
  },
  {
    name: IMAGE, title: '读取审阅图片', description: '按卡片令牌读取审阅项图片、布局关联的已确认设计稿或当前 V4 对照图。',
    inputSchema: {
      type: 'object', properties: { token: { type: 'string', pattern: TOKEN.source }, itemId: { type: 'string' },
        deliveryKey: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' }, source: { enum: ['approved-design', 'comparison', 'selected-ui'] } },
      required: ['token', 'itemId'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true }, _meta: appOnly,
  },
  ...[
    [MODEL, '读取 V2 模型预览', '按卡片令牌读取同一审阅项的本地 GLB。'],
    [MEDIA, '读取 V2 音视频预览', '只读取本轮审阅项中已核验的本地音视频。'],
  ].map(([name, title, description]) => ({
    name, title, description,
    inputSchema: {
      type: 'object', properties: { token: { type: 'string', pattern: TOKEN.source }, itemId: { type: 'string' } },
      required: ['token', 'itemId'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true }, _meta: appOnly,
  })),
  {
    name: FRAME, title: '读取 V2 动画帧', description: '读取帧动画卡片当前来源中的单帧。',
    inputSchema: {
      type: 'object', properties: { token: { type: 'string', pattern: TOKEN.source }, frameId: { type: 'string' } },
      required: ['token', 'frameId'], additionalProperties: false,
    },
    annotations: { readOnlyHint: true }, _meta: appOnly,
  },
  {
    name: EXPORT_ANIMATION, title: '导出 V2 帧动画图集',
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

/** 原卡重连用 Object.assign 更新投影，V4 解除警示时也要显式覆盖旧值。 */
function panelState(binding, content, slot, token) {
  const decision = currentDecision(binding, slot);
  const { choiceAnswers } = checkedReviewChoices(content.choices, decision?.decision, decision?.choiceAnswers);
  // 完整回读和幂等重试与阶段推进复用同一校验，避免展示已失效的实体确认。
  if (decision?.decision === 'APPROVED' && Object.hasOwn(content, 'entityData')) {
    assertCombinedEntityReceipt(binding.repo, content.entityData, decision);
  }
  // 只在展示投影中添加 HTML，结构化修改和持久化决定仍使用原始说明。
  const v3 = content.v3?.elements ? { ...content.v3, elements: content.v3.elements.map((entry) => ({
    ...entry, ...(entry.description !== undefined && { descriptionHtml: renderWorkshopMarkdown(entry.description) }),
  })) } : content.designSource ? { ...content.v3, design: content.designSource.preview } : content.v3;
  return { ...(token ? { token } : {}), title: content.manifest.title, stage: binding.stage, kind: binding.kind, reviewId: binding.reviewId,
    projectPath: binding.repo, workItemPath: binding.workItemPath,
    // 集中审阅的每个成员单独绑定，阶段 4 等共用卡不把工程工作项标作模块。
    ...(/^V[1-4]$/.test(binding.stage) && { workItemId: binding.workItemId }),
    ...(Object.hasOwn(EVIDENCE_STAGES, binding.stage) && { stageLabel: EVIDENCE_STAGES[binding.stage].label }),
    mode: content.manifest.mode, items: content.items, reviewVersion: slot?.generation, decision: decision?.decision ?? 'PENDING',
    ...(binding.stage === 'V4' && { deliveryWarning: content.deliveryWarning }),
    ...(content.choices?.graybox && { graybox: grayboxPanel(content.choices, decision) }),
    ...(content.finalAcceptance && { finalAcceptance: content.finalAcceptance }),
    ...(!decision && content.moduleChangeSummary && { moduleChangeSummary: content.moduleChangeSummary }),
    ...(content.choices && { choiceGroups: content.choices.groups }), ...(choiceAnswers && { choiceAnswers }),
    ...(content.appArt && { appArt: true }),
    ...artPanelFields(content.manifest, slot, decision),
    ...(content.manifest.closeVersion && { closeVersion: true }),
    ...(content.manifest.kind === 'loading-design' && {
      loadingIdeas: content.manifest.loadingIdeas, recommendationReason: content.manifest.recommendationReason,
    }),
    ...(v3 ? { v3 } : {}),
    ...(content.comparison && { comparison: comparisonPanel(content.comparison) }),
    ...(decision?.feedback ? { feedback: decision.feedback } : {}),
    ...(decision?.selectedId ? { selectedId: decision.selectedId } : {}),
    ...(decision?.entityReview && { entityReview: decision.entityReview }),
    ...(decision?.changes?.length ? { changes: decision.changes } : {}),
    ...(slot?.exported ? { exported: slot.exported } : {}),
    ...(decision?.exportRef ? { exportRef: decision.exportRef } : {}),
    ...(decision?.inheritedFrom && { inheritedFrom: decision.inheritedFrom, manifestRef: binding.manifestRef }),
    ...(decision && { userMessageRef: decision.userMessageRef, decisionRef: slot.decisionRef,
      decisionSource: reviewDecisionSource(decision.userMessageRef) }) };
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
    || typeof binding.manifestRef?.path !== 'string') {
    throw new WorkflowError('审阅令牌记录无效');
  }
  return binding;
}

/** 仅只读入口显式开启原稿预览，不能从工具参数读取预览权限。 */
function loadCurrent(repo, args, kind, verifyFiles = true, preview = false) {
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, '工作项路径').relative;
  const work = loadWork(root, workItemPath);
  const content = loadReviewForWorkshop(root, work, args.manifestPath, kind, verifyFiles, preview);
  validateStage4ArtReview(root, workItemPath, work, content.manifest);
  // 展示用语取自工作项，清单不能自行切换应用和游戏的审阅提示。
  if (['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design', 'global-visual-baseline'].includes(content.manifest.kind)) {
    content.appArt = !GAME_STACKS.includes(work.stack);
  }
  const binding = bindingFor(root, workItemPath, work, content.ref, content.manifest);
  // 只在三个模块审阅节点汇总一次，拆解和素材等专项卡沿用其各自的正文。
  if (['module-plan', 'formal-design', 'runtime-acceptance'].includes(binding.kind)) {
    content.moduleChangeSummary = workshopModuleChanges(work, binding.stage, root);
  }
  if (binding.kind === 'module-plan' && verifyFiles) {
    // 只有确实展示过的实体才能随模块批准。令牌同时绑定原材料，防止草稿开卡后补绑实体。
    content.entityData = combinedEntityPlan(root, work, content.items[0].artifacts);
    if (content.entityData) {
      binding.entityPlanRef = content.entityData.ref;
      appendCombinedEntityItems(content.items, content.entityData);
    }
  }
  if (binding.kind === 'runtime-acceptance') {
    // 即使客户端只取单张图片也须重新验签，不接受清单自行提供的三视图或历史豁免。
    content.comparison = readTargetComparison(root, work);
    if (content.comparison) {
      const shown = new Set(content.comparison.views.map(({ image }) => image.path));
      // 同一截图可能已在清单登记。保留条目说明和其他状态图，只显示、归档一次相同字节。
      for (const [index, item] of content.manifest.items.entries()) {
        if (item.image && shown.has(item.image.path)) content.items[index].hasImage = false;
      }
    }
  }
  if (binding.kind === 'layout') {
    const { decisionRef, designSource } = approvedDecomposition(root, workItemPath, work, content.v3, binding.reviewId, verifyFiles);
    binding.decompositionDecisionRef = decisionRef;
    content.designSource = designSource;
    // 同一原图在节点编辑区展示一次，材料专用的其它图片继续由各自标签展示。
    if (designSource) for (const [index, item] of content.manifest.items.entries()) {
      if (item.image?.path === designSource.image.path) content.items[index].shownInLayout = true;
    }
  }
  return { root, workItemPath, work, content, binding };
}

/** 每个批次仅首次送审冻结材料，决定和纯文字返修追加到当前版本。 */
async function archiveDelivery(binding, slot, panel, viewOnly = false, inheritedVersion, draft) {
  const historyId = await recordWorkshopHistory(binding.repo, {
    workItemPath: binding.workItemPath, kind: binding.kind, title: panel.title, batchId: binding.reviewId,
    visualStage: /^V[1-4]$/.test(binding.stage) ? binding.stage : undefined,
    version: slot.generation, snapshot: panel, viewOnly, inheritedVersion, draft, changes: panel.choiceAnswers ?? panel.changes ?? panel.exported?.edits,
  });
  return viewOnly ? { ...panel, historyId } : panel;
}

/** 只在正式送审和批准时复核工程依赖，允许在上游失效后查阅原稿或退回。 */
function assertSubmissionReady(repo, work, manifest) {
  if (manifest.stage === 'V1') assertProjectReady(repo, work, verifyFoundation);
  if (isTargetReview(manifest)) {
    // 待审期间关卡配置、美术基线或交稿来源可能改版。打开与批准都核对原稿的生产依据。
    assertModuleDecision(repo, work, 'V1', 'module-plan', work.modulePlanDecisionRef);
    targetContext(repo, work, assertFrozenModulePlan(repo, work), readTargetSteps(repo, work, 'layout'));
  }
  const moduleCard = manifest.kind === 'module-plan';
  const ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
  let plan;
  // 显示需求、灰模和内容批次也可先于模块整卡提交，所有正式 V1 入口共用 V0 检查。
  if (manifest.stage === 'V1' && canExploreRequirements(work)) {
    assertRequirementExploration(repo, work);
    if (!ref) throw new WorkflowError('V0 生产分析未完成，送审 V1 前须绑定当前 modulePlanRef');
    plan = readJson(repo, productionIdentity(repo, ref, 'V1 模块方案'));
    assertProductionAnalysis(plan, repo, work);
  }
  const visualDraft = work.visual && ['display-requirements', 'formal-design'].includes(manifest.kind);
  // 公共加载稿和应用显示稿只检查实际展示的标签，无需为它们额外读取游戏方案。
  if (manifest.kind === 'loading-design' || (visualDraft && !GAME_STACKS.includes(work.stack))) {
    return assertGameReviewStates(repo, work, manifest);
  }
  if (!moduleCard && !visualDraft) return;
  // 提前检查已声明的容器和输入，避免用户批准后才发现无法进入 V2。草稿不提前要求实体审批。
  plan ??= ref && readJson(repo, productionIdentity(repo, ref, 'V1 模块方案'));
  if (moduleCard && ref) {
    assertUIPlan(plan, Boolean(work.visual));
    assertModuleArtPlan(repo, work, plan);
    assertPlacementPlan(work, plan, repo);
    assertFeedbackPlan(work, plan, { repo });
    if (plan.placements?.length || plan.controls?.some(row => row.semantic?.sharedKey)) {
      assertPlacementPeers(repo, work, plan, validateProductionScope(repo, work));
    }
    if (!canExploreRequirements(work)) assertProductionAnalysis(plan, repo, work);
  }
  assertGameReviewStates(repo, work, manifest, plan?.entries);
}

/** 运行验收、版本、发布和控制器交稿均有独立的来源身份，继续要求精确路径。 */
function canReuseManifest(binding) {
  return ['V1', 'V2', '4', '6', '7'].includes(binding.stage) && !isTargetReview(binding);
}

/** 展示和查询都回到原清单验签。副本只用于查找，后续令牌和引用仍指向原件。 */
function resolveManifest(state, allowReuse = true) {
  const { binding, work } = state;
  const exact = currentSlot(binding);
  const requested = { ...state, slot: exact };
  if (exact || !allowReuse || !canReuseManifest(binding)) return requested;
  const ref = originalManifestRef(binding);
  if (!ref) return requested;
  try {
    // 总览查询可能跳过附件读取，复用时仍须完整核验原清单、组内附件、图源及上游决定。
    const original = loadCurrent(binding.repo, { workItemPath: binding.workItemPath, manifestPath: ref.path }, binding.kind);
    const current = original.binding;
    if (current.manifestRef.path !== ref.path || !isDeepStrictEqual(state.content.manifest, original.content.manifest)
      || slotKey(current) !== slotKey(binding)) return requested;
    const slot = currentSlot(current);
    if (!slot || slot.resetStage || slot.invalidInputs?.length || slot.displayedImagePath !== current.displayedImagePath
      || slot.decompositionDecisionRef?.path !== current.decompositionDecisionRef?.path) return requested;
    const decision = currentDecision(current, slot);
    if (decision?.decision !== 'APPROVED' || decision.reviewId !== binding.reviewId || decision.deliverySubmissionId
      || !isDeepStrictEqual(decision.reviewInput, reviewInput(work)) || !isDeepStrictEqual(decision.reviewInput, reviewInput(original.work))
      || decision.decompositionDecisionRef?.path !== current.decompositionDecisionRef?.path) return requested;
    assertSubmissionReady(binding.repo, original.work, original.content.manifest);
    if (binding.kind === 'module-plan') assertCombinedEntityReceipt(binding.repo, original.content.entityData, decision);
    return { ...original, slot, manifestRef: current.manifestRef };
  } catch (error) {
    // 原件或批准依据失效时，副本走原有新稿流程。新清单自身的校验错误在本函数外抛出。
    if (!(error instanceof WorkflowError)) throw error;
    return requested;
  }
}

/** 展示时锁定当前版本；切换回旧清单也必须使用新一代令牌。 */
async function show(repo, args, signal, kind, reopen = false, grading) {
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, '工作项路径').relative;
  /** 仅显式整组登记时收窄到调用方列出的已验证工作项。 */
  const open = async (requestedPaths) => {
    signal?.throwIfAborted();
    // 只在各段同步核对中复用目录解析，不让预览、锁等待或写入前的路径结果跨越异步边界。
    const requested = withInspectionPaths(() => loadCurrent(root, { ...args, projectPath: root }, kind, true, reopen));
    let { content, work } = requested;
    checkAcceptanceQuality(content.finalAcceptance, grading);
    if (!reopen) withInspectionPaths(() => assertSubmissionReady(root, work, content.manifest));
    if (!kind && EVIDENCE_KINDS.includes(requested.binding.kind)) throw new WorkflowError('工程证据须使用对应阶段的审阅入口');
    if (!kind && content.v3) throw new WorkflowError('V2 拆解和布局须通过各自的专用审阅卡片展示');
    if (!kind && requested.binding.kind === 'asset-review') throw new WorkflowError('正式图片、模型和音视频须使用 V2 正式资产卡片');
    if (!kind && content.animation) throw new WorkflowError('帧动画须使用 V2 专用审阅卡片');
    if (kind === 'asset-review') await setFormalImageDimensions(root, content);
    if (content.v3?.revised) await assertRevisionCanvas(root, content);
    const animation = content.animation ? animationCardState(await loadV4Animation(root, content.animation)) : undefined;
    // 异步预览准备完成后再读取槽，避免重开过程中漏掉重置。保留已计算好图片尺寸的展示副本。
    const resolved = withInspectionPaths(() => resolveManifest(requested, !reopen && !requestedPaths));
    let { binding, slot } = resolved;
    // 明确重送退回稿时轮换代次，即使使用同一路径。只读重开和批准重放沿用原决定。
    if (!reopen && slot?.decisionRef && currentDecision(binding, slot)?.decision === 'REJECTED') slot = undefined;
    // 在切换原审阅槽之前核验评分和图件。只读重开不接受交稿参数。
    const draft = !reopen && await checkDraftSubmission(root, workItemPath, content.manifest, { grading, generation: slot?.generation });
    // 定位与打开之间可能发生重置，不能换用同名的新一轮或已作废的上游材料。
    if (reopen && (!slot || (args.generation !== undefined && slot.generation !== args.generation)
      || consumesReview(content.manifest, slot.invalidInputs ?? []))) {
      throw new WorkflowError('审阅已变化，请刷新工坊');
    }
    // 查询、重开和集中提交都不得触发继承。新清单还须读取原槽，核对是否仅换了上游决定。
    let inherited;
    if (!reopen && !requestedPaths && canReuseManifest(binding) && (!slot || slot.inheritanceCandidate)) {
      inherited = await inheritManifest(requested, { load: loadCurrent, ready: assertSubmissionReady }, signal);
      if (inherited) slot = inherited.slot;
      // 原清单已在锁内接续到本轮决定，令牌、预览及归档均使用重新验签后的版本。
      if (inherited?.renewed) {
        ({ binding, content } = inherited.renewed);
        if (kind === 'asset-review') await setFormalImageDimensions(root, content);
      }
    }
    if (!slot) slot = await registerReviewSlot(binding, content);
    const panel = panelState(binding, content, slot);
    if (animation) await verifyApprovedAnimation(binding, slot, panel);
    // 成员在签发令牌之前确定。历史只归档本项材料，防止把相邻场景的证据记到当前项。
    const delivery = withInspectionPaths(() => deliveryPanel({ binding, content, slot, work }, {
      load: loadCurrent, list: listGenericWorkshopReviewResults, ready: assertSubmissionReady, panel: panelState,
    }, requestedPaths));
    signal?.throwIfAborted();
    const token = reopen ? saveMemoryReviewToken({ ...binding, generation: slot.generation }) : saveBinding({ ...binding, generation: slot.generation });
    const snapshot = { ...panel, token, ...(animation && { animation }), ...(resolved.manifestRef && { manifestRef: resolved.manifestRef }) };
    const result = reopen ? snapshot : await archiveDelivery(binding, slot, snapshot, true, inherited?.inheritedVersion, draft);
    return delivery ? { ...result, delivery } : result;
  };
  if (!reopen && args.deliveryManifests !== undefined) {
    return openDeliveryReview(root, args, { load: loadCurrent, ready: assertSubmissionReady }, open);
  }
  return reopen ? open() : withWorkLock(root, workItemPath, () => open());
}

/** 按既有审阅槽重建交互卡，仅签发进程内令牌。 */
export function reopenStage5Review(repo, args, kind, signal) {
  return show(repo, args, signal, kind, true);
}

/** 只读查询不创建令牌或锁，真实路径仅在本轮同步校验内复用。 */
function read(repo, args, kind, verifyFiles = true) {
  const { binding, content, slot, manifestRef } = withInspectionPaths(() => resolveManifest(loadCurrent(repo, args, kind, verifyFiles, true)));
  const panel = panelState(binding, content, slot);
  if (manifestRef) panel.manifestRef = manifestRef;
  return content.animation && (verifyFiles || manifestRef) ? verifyApprovedAnimation(binding, slot, panel) : panel;
}

/** 按令牌复核工作项、清单、图像和当前登记代次。 */
function boundState(binding, verifyFiles = true, preview = false) {
  const root = projectRoot(binding.repo);
  if (root !== binding.repo) throw new WorkflowError('审阅项目身份已变化');
  const { binding: current, content, work } = loadCurrent(root, { workItemPath: binding.workItemPath, manifestPath: binding.manifestRef.path },
    undefined, verifyFiles, preview);
  if (current.workItemId !== binding.workItemId || current.evidenceRoot !== binding.evidenceRoot || current.closeVersion !== binding.closeVersion
    || current.grayboxMode !== binding.grayboxMode || slotKey(current) !== slotKey(binding) || current.manifestRef.path !== binding.manifestRef.path
    || (verifyFiles && current.entityPlanRef?.path !== binding.entityPlanRef?.path)
   ) {
    throw new WorkflowError('审阅内容或工作项已变化，请重新打开卡片');
  }
  const slot = currentSlot(current);
  if (!slot || slot.generation !== binding.generation) throw new WorkflowError('审阅版本已变化，请重新打开卡片');
  return { current, content, slot, work };
}

export { isCurrentReviewBatch } from './stage5-review-validation.mjs';

/** 仅在一次回读内复用真实路径，仍须凭原令牌核对当前稿件和代次。 */
export function readStage5Submission(token) {
  const binding = readBinding(token);
  const { current, content, slot } = withInspectionPaths(() => boundState(binding, true, true));
  const deliveryResults = deliveryReceipts(binding, boundState);
  return { ...panelState(current, content, slot, token), ...(deliveryResults && { deliveryResults }) };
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
  if (row.decisionRef?.path && slots.some(slot => slot.decompositionDecisionRef?.path === row.decisionRef.path)) return '审阅已被布局卡使用。';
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
  // 多个阶段可共享目录，先对目录去重，再逐槽核对本阶段实际映射。
  const roots = visualStage ? [reviewStageRoot(work, visualStage)]
    : [...new Set([work.evidenceRoot, ...Object.values(work.reviewStageRoots ?? {})])];
  // 仅列表批量检查共享依赖结果，下一轮读取及提交均从磁盘重新核验。
  const list = () => roots.flatMap((evidenceRoot) => listReviewRoot(repo, workItemPath, work, evidenceRoot, options));
  return options.checkBatch ? withProductionDependencyInspection(list) : list();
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
  for (const name of readdirSync(directory).filter((entry) => /^(?!.*-[a-f0-9-]{36}\.json$)[A-Za-z0-9_-]+\.json$/.test(entry)).slice(0, 500)) {
    if (pendingId && name !== pendingId + '.json') continue;
    const path = `${evidenceRoot}/stage5-card-reviews/${name}`;
    try {
      const { slot, manifest: record } = readReviewSlotFiles(root, path);
      if (!record || reviewStageRoot(work, record.stage) !== evidenceRoot || record.workItemId !== work.workItemId || typeof record.reviewId !== 'string'
        || (Object.hasOwn(EVIDENCE_STAGES, record.stage)
          ? !EVIDENCE_STAGES[record.stage].kinds.includes(record.kind)
          : !KINDS[record.stage]?.includes(record.kind))) continue;
      const binding = { ...bindingFor(root, canonicalWorkItem, work, slot.manifestRef, record),
        decompositionDecisionRef: slot.decompositionDecisionRef };
      if (slot.moduleChangeKey !== binding.moduleChangeKey) continue;
      if (record.stage === 'V4' && slot.moduleRunRef?.path !== work.moduleRunRef?.path) continue;
      if (record.kind === 'version-scope' && (!work.moduleAcceptanceRef || slot.versionAcceptanceRef?.path !== work.moduleAcceptanceRef.path)) continue;
      if (slotKey(binding) !== name.slice(0, -5) || slot.slotKey !== name.slice(0, -5)) continue;
      const phaseId = EVIDENCE_STAGES[record.stage]?.stageId ?? 'scene-production';
      const inScope = (!requestedPhase || phaseId === requestedPhase) && (!visualStage || record.stage === visualStage);
      if (dependenciesOnly && !inScope) continue;
      if (record.kind === 'release-candidate') assertPlatformReleaseCandidate(root, work, record);
      // 决定只读一次，currentDecision 会逐项核对工作项、清单、阶段、类别、批次与代次。
      const decision = currentDecision(binding, slot);
      const row = {
        id: slot.slotKey, title: record.title || record.reviewId, phaseId, reviewVersion: slot.generation,
        ...(/^V[1-4]$/.test(record.stage) && { visualStage: record.stage }),
        kind: record.kind, reviewId: record.reviewId, decision: decision?.decision ?? 'PENDING',
        ...(typeof record.targetId === 'string' && { targetId: record.targetId }),
        ...(typeof record.assetId === 'string' && { assetId: record.assetId }),
        ...(decision?.feedback && { feedback: decision.feedback }),
        ...(decision?.selectedId && { selectedId: decision.selectedId }),
        ...(record.items && { items: record.items }),
        ...(decision?.inheritedFrom && { approvalSource: 'inherited' }),
        ...(decision && { userMessageRef: decision.userMessageRef, decisionRef: slot.decisionRef,
          decisionSource: reviewDecisionSource(decision.userMessageRef), choiceAnswers: decision.choiceAnswers }),
        manifestRef: slot.manifestRef, workItemPath: canonicalWorkItem, evidenceRoot,
        ...(slot.decompositionDecisionRef && { decompositionDecisionRef: slot.decompositionDecisionRef }),
        decisionKey: decisionKey(slot),
      };
      if (!dependenciesOnly) allSlots.push(slot);
      // 跨阶段槽仍参与布局消费者检查，但只对本次要展示的审阅核验重置资格。
      if (!inScope) continue;
      if (checkBatch && !checkBatch(row, binding, slot, record)) row.sourceChanged = true;
      rows.push(row);
    } catch { /* 身份或格式无效的记录不能作为真实审阅结果。 */ }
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
        if (!currentSlot(current.binding)) reason = '审阅版本已变化。';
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
    .find((entry) => entry.id === row?.id && entry.decisionKey === row?.decisionKey);
  if (!current) throw new WorkflowError('审阅结果已变化，请重新预览');
  if (!current.resettable) throw new WorkflowError(current.resetReason || '当前审阅无法重置');
  const path = `${current.evidenceRoot}/stage5-card-reviews/${current.id}.json`;
  const old = readJson(repo, path, '审阅槽');
  await atomicWriteJson(repo, path, { schemaVersion: old.schemaVersion, slotKey: old.slotKey,
    generation: randomUUID(), manifestRef: old.manifestRef,
    ...previewFields(old),
    ...(old.moduleChangeKey && { moduleChangeKey: old.moduleChangeKey }),
    ...(old.moduleRunRef && { moduleRunRef: old.moduleRunRef }),
    ...(old.versionAcceptanceRef && { versionAcceptanceRef: old.versionAcceptanceRef }),
    reviewStage: old.reviewStage, reviewKind: old.reviewKind, reviewId: old.reviewId, resetStage: old.reviewStage,
    ...(old.invalidInputs?.length && { invalidInputs: old.invalidInputs }),
    ...(old.decompositionDecisionRef && { decompositionDecisionRef: old.decompositionDecisionRef }) });
}

/** 单卡和集中提交共用同一套验签、退修和实体校验，预检期间不写入任何决定。 */
async function prepareSubmission(binding, args, signal, state) {
  if (!['APPROVED', 'REJECTED'].includes(args.decision)) throw new WorkflowError('审阅决定无效');
  if (args.feedback !== undefined && (typeof args.feedback !== 'string' || args.feedback.length > 4000)) throw new WorkflowError('修改意见必须为最多 4000 字的文本');
  const feedback = args.feedback?.trim();
  signal?.throwIfAborted();
  const { current, content, slot, work } = state;
  const { choiceAnswers, summary } = checkedReviewChoices(content.choices, args.decision, args.choiceAnswers);
  if (args.decision === 'APPROVED' && consumesReview(content.manifest, slot.invalidInputs ?? [])) {
    throw new WorkflowError('清单仍引用已重置的上游决定，请先更新依据再送审');
  }
  if (args.decision === 'APPROVED') {
    if (content.finalAcceptance?.canApprove === false) throw new WorkflowError('阶段 7 尚有失败、待验证或未覆盖的用例，请修复并复验后重新送审');
    assertSubmissionReady(binding.repo, work, content.manifest);
    // 所有可批准的方案都要有真实引用，含非标准工作项。
    if (current.kind === 'module-plan' && !(work.visual?.modulePlanRef ?? work.modulePlanRef)) {
      throw new WorkflowError('确认 V1 前须绑定当前 modulePlanRef');
    }
  }
  if (args.exportRef !== undefined && !content.animation) throw new WorkflowError('导出确认仅适用于 V2 帧动画');
  if (!content.v3 && args.changes !== undefined) throw new WorkflowError('结构化修改仅适用于 V2 拆解和布局');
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
    if (!exportRef || args.exportRef?.path !== exportRef.path) {
      throw new WorkflowError('请先导出当前帧动画图集，再确认该导出');
    }
    await verifyV4AnimationExport(current.repo, exportRef, exportContext(current, slot));
  } else if (args.exportRef !== undefined) {
    throw new WorkflowError('只有确认才可提交图集导出引用');
  }
  const existing = currentDecision(current, slot);
  if (existing) {
    guardExistingChatDecision();
    if (existing.decision !== args.decision || (existing.feedback ?? '') !== (feedback ?? '')
      || (existing.selectedId ?? '') !== (selectedId ?? '')
      || JSON.stringify(existing.choiceAnswers) !== JSON.stringify(choiceAnswers)

      || existing.exportRef?.path !== exportRef?.path
      || JSON.stringify(existing.changes ?? []) !== JSON.stringify(changes)) throw new WorkflowError('当前版本已有审阅决定，请展示新版本', 'REVIEW_DECIDED');
    return { panel: panelState(current, content, slot, args.token) };
  }
  // 纯文字返修保留在历史中，不生成可用于阶段放行的决定文件。
  if (current.kind === 'asset-review' && args.decision === 'REJECTED' && !changes.length && !selectedId && !exportRef) {
    return { panel: {
      ...panelState(current, content, slot, args.token), decision: 'REJECTED', feedbackOnly: true, feedback,
      decisionSource: currentReviewDecisionSource(),
    } };
  }
  const record = { schemaVersion: '1.0', slotKey: slot.slotKey, generation: slot.generation,
    workItemId: current.workItemId, stage: current.stage, kind: current.kind, reviewId: current.reviewId,
    manifestRef: current.manifestRef, decision: args.decision, ...newReviewDecisionIdentity(),
    ...(current.moduleChangeKey && { moduleChangeKey: current.moduleChangeKey }),
    ...(current.obligations && { obligations: current.obligations }),
    ...(choiceAnswers && { choiceAnswers, userText: summary }),
    ...(current.closeVersion && { closeVersion: true }), ...(current.grayboxMode && { grayboxMode: current.grayboxMode }),
    submittedAt: new Date().toISOString(),
    ...(args.decision === 'APPROVED' && canReuseManifest(current) && { reviewInput: reviewInput(work) }),
    ...(current.moduleRunRef && { moduleRunRef: current.moduleRunRef }),
    ...(current.versionAcceptanceRef && { versionAcceptanceRef: current.versionAcceptanceRef }),
    ...(current.kind === 'model-breakdown' && { workItemPath: current.workItemPath }),
    ...(current.decompositionDecisionRef && { decompositionDecisionRef: current.decompositionDecisionRef }),
    ...(changes.length ? { changes } : {}),
    ...(exportRef && { exportRef }),
    ...(feedback ? { feedback } : {}), ...(selectedId ? { selectedId } : {}) };
  const path = `${current.evidenceRoot}/stage5-card-reviews/${slot.slotKey}-${randomUUID()}.json`;
  if (current.kind === 'module-plan' && record.decision === 'APPROVED')
    record.entityReview = combinedEntityReceipt(current.repo, content.entityData, record);
  await attachVisualStandards(state, record);
  markReviewPhase('validateMs');
  return { path, record };
}

/** 只接纳展示过的成员。聊天确认始终仅作用于用户在表单内看到的单项。 */
async function submit(args, signal) {
  const binding = readBinding(args.token);
  if (args.deliveryDecisions !== undefined || (binding.delivery && currentReviewDecisionSource() !== 'chat')) {
    if (currentReviewDecisionSource() === 'chat') throw new WorkflowError('集中审阅须在交付卡逐项确认');
    return submitDelivery(binding, args, signal, {
      read: boundState, prepare: prepareSubmission, panel: panelState, archive: archiveDelivery,
    });
  }
  /** 单个决定不可覆盖，重试相同决定只返回既有记录。 */
  async function commit() {
    const state = boundState(binding);
    const { current, content, slot, work } = state;
    const { path, record, panel } = await prepareSubmission(binding, args, signal, state);
    // 人工退修（包括不写决定的纯文字反馈）终止这次候选，不能在上游确认后自动覆盖用户的新意见。
    if (slot.inheritanceCandidate && (record || panel?.feedbackOnly)) {
      delete slot.inheritanceCandidate;
      if (panel?.feedbackOnly) await atomicWriteJson(current.repo, slotPath(current), slot);
    }
    if (panel) return archiveDelivery(current, slot, panel);
    await atomicWriteJson(current.repo, path, record);
    signal?.throwIfAborted();
    // 证据落盘期间源文件可能被其他工具更新，重新核对后才绑定用户决定。
    boundState(binding);
    recordSubmission(slot, path, record);
    await atomicWriteJson(current.repo, slotPath(current), slot);
    if (content.entityData) await rememberCombinedReview(current, content.entityData, record);
    markReviewPhase('saveMs');
    const result = await archiveDelivery(current, slot, panelState(current, content, slot, args.token));
    markReviewPhase('historyMs');
    // 模块方案还持有实体锁，只登记原审阅身份，不在两层锁内扫描工程。
    if (args.decision === 'APPROVED') scheduleReviewCleanup({ family: 'delivery', repo: current.repo,
      workItemPath: current.workItemPath, workItemId: current.workItemId, currentRef: slot.decisionRef,
      location: { path: slotPath(current) }, roots: reviewRoots(work), stage: current.stage, kind: current.kind, reviewId: current.reviewId });
    return result;
  }
  return withWorkLock(projectRoot(binding.repo), binding.workItemPath, () => binding.kind === 'module-plan'
    ? withModuleEntityLock(binding.repo, binding.workItemId, commit) : commit());
}

/** 图片读取只接受当前清单、已确认拆解或运行冻结记录绑定的图像引用。 */
function readImage(args) {
  const binding = deliveryImageBinding(readBinding(args.token), args.deliveryKey);
  const { current, content } = boundState(binding, false);
  if (current.kind === 'decomposition' && args.itemId !== 'approved-v2-source') {
    throw new WorkflowError('V2 拆解卡只提供当前拆解底图');
  }
  const item = content.manifest.items.find((entry) => entry.id === args.itemId);
  let image;
  if (args.source === 'comparison') {
    if (Object.keys(args).some(key => !['token', 'itemId', 'source', 'deliveryKey'].includes(key))) {
      throw new WorkflowError('验收对照图仅允许指定当前卡片的视图标识');
    }
    const view = comparisonView(content.comparison, args.itemId);
    if (!view) throw new WorkflowError('当前审阅项没有图片');
    // 与冻结生产时使用同一 PNG 尺寸和字节上限，防止可冻结的设计稿无法在卡片查看。
    const bytes = comparisonPng(current.repo, content.comparison, view);
    return { mimeType: 'image/png', data: bytes.toString('base64') };
  } else if (args.source === 'approved-design') {
    image = content.designSource?.preview.itemId === args.itemId ? content.designSource.image : undefined;
  } else if (args.source === 'selected-ui' && item && ['global-ui-standards', 'global-visual-baseline'].includes(current.kind)) image = content.manifest.uiReference?.image;
  else if (args.source === undefined) {
    image = current.kind === 'decomposition' ? decompositionImage(content.manifest) : item?.image;
  }
  if (!image) throw new WorkflowError('当前审阅项没有图片');
  if (isTargetReview(current)) return { mimeType: 'image/png', data: targetPng(current.repo, image, 'V2.1 设计稿').toString('base64') };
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
export function callStage5ReviewTool(repo, name, args, signal, grading) {
  if (name === visualTuningTool.name) return saveVisualTuning(readBinding(args.token), args, boundState, signal);
  if (name === STAGE5_REVIEW_SHOW) return show(repo, args, signal, undefined, false, grading);
  // 局部入口只接受阶段 4 图稿，复用原审阅槽、人工决定和版本校验。
  if (name === SHOW_ART) return show(repo, args, signal, [...EVIDENCE_SELECTIONS], false, grading);
  if (name === SHOW_EVIDENCE) return show(repo, args, signal, EVIDENCE_KINDS, false, grading);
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
