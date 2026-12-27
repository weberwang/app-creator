import { stageRecheckNotice } from './workshop-recheck.mjs';
import { readProductionAnalysis } from './production-analysis.mjs';
import { requirementExploration } from './requirement-exploration.mjs';
import { v0ReviewRecord } from './v0-review.mjs';
import { realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { currentRequirements } from './current-requirements.mjs';
import { loadWork } from './workflow.mjs';
import { verifyFoundation } from './artifacts.mjs';
import { extname } from 'node:path';
import { TextDecoder } from 'node:util';
import { GAME_STACKS, STAGES, VISUAL_STAGES } from './constants.mjs';
import { fileIdentityKey, readJson, readReference, WorkflowError } from './io.mjs';
import { currentFoundation, inspectStageHistory, platformReleaseContext, readStageDirectory } from './app-workshop-state.mjs';
import { workshopImageSelection } from './workshop-image-targets.mjs';
import { previewWorkshopImages } from './workshop-image-generation.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { listWorkshopCardReviews } from './workshop-review-results.mjs';
import { summarizeReviewQuality } from './workshop-quality-overview.mjs';
import { readOutputQuality } from './workshop-output-quality.mjs';
import { MAX_VISUAL_MANIFEST, summarizeWorkshopManifest, workshopFeedbackPlan, workshopLevelPlan,
  workshopRevisionImpact, workshopUIPlan } from './app-workshop-preview-summary.mjs';
import { workshopPreviewImage } from './app-workshop-preview-images.mjs';
import { platformDirectory, readPlatformRelease } from './platform-release-state.mjs';
import { moduleRepair, readModulePage } from './app-workshop-module-overview.mjs';
import { readDeletionReview } from './workshop-item-deletion.mjs';
import { readV4Media } from './v4-media-preview.mjs';
import { visualWorkshopOutputs } from './target-workshop.mjs';

/** 限制单个输出和整次传输，避免大文件占满工坊消息。 */
const MAX_READ = 8 * 1024 * 1024;
// 与视觉生产合同的图片上限一致，仍按原预算逐张生成缩略图。
const MAX_VISUAL_IMAGE = 16 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_TEXT = 48 * 1024;
const MAX_VISUAL_TEXT = 8 * 1024;
const MAX_SUMMARIES = 384 * 1024;
const MAX_TOTAL = 4 * 1024 * 1024;
const MAX_OUTPUTS = 30;
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown']);
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** 根据图片字节核对声明的类型，避免把其他文件作为图片传给页面。 */
function matchesImage(extension, bytes) {
  if (extension === '.png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (extension === '.jpg' || extension === '.jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return extension === '.webp' && bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
}

/** 只解析关联当前工作项的 JSON 清单，避免跨对象引用成为当前阶段输出。 */
function manifestFor(file, work, stage, limit = MAX_TEXT) {
  if (!file.bytes || !file.path.toLowerCase().endsWith('.json') || file.bytes.length > limit) return null;
  try {
    const data = JSON.parse(file.bytes.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if ((data.workItemId !== undefined && work.workItemId !== undefined && data.workItemId !== work.workItemId)
      || (data.objectId !== undefined && data.objectId !== work.visual?.objectId)
      || (data.projectId !== undefined && data.projectId !== work.projectId)
      || (data.stack !== undefined && data.stack !== work.stack)) return false;
    if (stage !== undefined && data.stage !== stage) return null;
    return data;
  } catch {
    return null;
  }
}

/** 目录已按修改时间倒序。按滚动 72 小时划界，最早一项过期时通知前端重读缓存。 */
function recentWork(items) {
  const duration = 72 * 60 * 60 * 1000;
  const cutoff = Date.now() - duration;
  const end = items.findIndex(item => item.updatedAt < cutoff);
  const recentCount = end < 0 ? items.length : end;
  return { recentCount, ...(recentCount && { recentUntil: items[recentCount - 1].updatedAt + duration }) };
}

/** 节点只读取当前项目工作项中已登记的阶段产物。 */
export function readAppWorkshopStage(repo, { stageId, workItemPath, visualStage, designHistoryPage, moduleOverview,
  view, offset = 0, limit: requestedLimit, focusPath, ownerPath, platformId, selectedMode, attachmentId, ...other } = {}) {
  const limit = requestedLimit === undefined ? (view === 'summary' ? 1 : 10) : requestedLimit;
  // 显式分页、指定工作项和单独查看附件均可访问三天前的记录。
  const recent = view === 'summary' && !offset && requestedLimit === undefined && !focusPath;
  if (!STAGES.includes(stageId)) throw new WorkflowError('阶段标识无效');
  if (Object.keys(other).length) throw new WorkflowError('只接受当前目录内的工作项路径');
  if (moduleOverview !== undefined && (moduleOverview !== true || stageId !== 'scene-production'
    || visualStage !== undefined || designHistoryPage !== undefined)) throw new WorkflowError('工作项概览只能用于阶段 5');
  if (visualStage !== undefined && (stageId !== 'scene-production' || !workItemPath || !['V0', ...VISUAL_STAGES].includes(visualStage))) {
    throw new WorkflowError('模块预览须指定阶段 5 的工作项和 V1–V4 或 V0 生产分析');
  }
  if (designHistoryPage !== undefined && (stageId !== 'foundation-engineering'
    || !Number.isSafeInteger(designHistoryPage) || designHistoryPage < 1 || visualStage !== undefined)) {
    throw new WorkflowError('历史设计稿须指定阶段 4 及从 1 开始的页码');
  }
  const root = realpathSync(repo);
  const phase = STAGES.indexOf(stageId) + 1;
  const collectingHistory = designHistoryPage !== undefined;
  const pagedWork = phase <= 4 && !collectingHistory && (view === 'summary' || view === 'attachment');
  if ((view !== undefined && !['summary', 'detail', 'deletion', 'attachment'].includes(view))
    || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 30
    || (view === 'deletion' && !moduleOverview) || (focusPath && !moduleOverview && !pagedWork)
    || (selectedMode !== undefined && (!platformId || !['debug', 'release'].includes(selectedMode)))
    || (ownerPath && (platformId || !STAGES.slice(5, 8).includes(stageId))) || (platformId && stageId !== 'release')
    || (view === 'attachment' ? !/^[a-f0-9]{64}$/.test(attachmentId ?? '') : attachmentId !== undefined)) {
    throw new WorkflowError('阶段分页或目标范围无效');
  }
  // 先按轻量目录选中工作项，再核对其项目历史，避免在分页前读取其他项目的审阅材料。
  const dashboard = readStageDirectory(root, { workItemPath, stageId: pagedWork ? undefined : stageId, moduleOverview });
  const phased = view === 'summary' || view === 'detail' || view === 'attachment';
  const scoped = dashboard.workItems.filter(row => row.projectId === dashboard.current?.projectId
    && row.stageId === stageId && (moduleOverview || row.stack === dashboard.current.stack));
  if (ownerPath && !scoped.some(row => row.path === ownerPath)) throw new WorkflowError('所选记录不属于当前阶段和项目');
  // 集成、整体验收、平台接入只在选中具体批次后展开证据。
  if (phased && STAGES.slice(5, 8).includes(stageId) && !ownerPath && !platformId) {
    if (view !== 'summary') throw new WorkflowError('请先选择阶段内的记录或平台');
    const window = recent ? recentWork(scoped) : undefined;
    const size = window ? Math.min(30, window.recentCount) : limit;
    const start = recent ? 0 : Math.min(offset, Math.max(0, Math.floor((scoped.length - 1) / limit) * limit));
    const stages = scoped.slice(start, start + size).map(({ path, id, title, stateLabel }) => ({ path, id, title, stateLabel }));
    return { stageId, outputs: [], reviews: [], unavailableCount: 0,
      stagePage: { offset: start, limit: size, total: scoped.length, items: stages, ...window,
        ...(stageId === 'release' && { platforms: platformDirectory(root, platformReleaseContext(dashboard)) }) } };
  }
  if (moduleOverview) {
    if (view === 'deletion') return { stageId, deletionReview: dashboard.current && readDeletionReview(root, dashboard.current.projectId) };
    const window = recent ? recentWork(scoped) : undefined;
    // 没有近期工作时保留历史总数，但不提前打开旧工作项的方案和审阅材料。
    if (window?.recentCount === 0) return { stageId, moduleOverview: [],
      modulePage: { offset: 0, limit: 0, total: scoped.length, ...window } };
    const { moduleOverview: modules, modulePage } = readModulePage(root, dashboard,
      { offset, limit: window ? Math.min(30, window.recentCount) : limit, focusPath });
    // 不能用当前页的平均分冒充整个项目。清理建议的全局依赖扫描只在主动查看时进行。
    const complete = modules.length === modulePage.total;
    const quality = complete && summarizeReviewQuality(modules.flatMap((item) => item.reviews));
    const outputQuality = complete && summarizeReviewQuality(modules.map(({ workItemPath, outputQuality }) => ({ workItemPath, quality: outputQuality })));
    const deletionReview = !phased && modules.length && readDeletionReview(root, dashboard.current.projectId);
    return { stageId, moduleOverview: modules, modulePage: { ...modulePage, ...window }, ...(deletionReview && { deletionReview }),
      ...(quality && { quality }), ...(outputQuality && { outputQuality }) };
  }
  /** 产出按本阶段的实际工作项逐条展示。整合阶段可能同时有多个工作项，改进时须绑定原路径。 */
  function stageQuality(reviews, owners) {
    const quality = summarizeReviewQuality(reviews);
    const outputQualities = [];
    let bytes = 0;
    let truncated = false;
    for (const { workItemPath, work } of owners) {
      if (work.stageId !== stageId || (work.visual?.stage ?? work.moduleStage ?? undefined) !== visualStage) continue;
      const output = readOutputQuality(root, workItemPath, stageId, visualStage);
      if (!output) continue;
      bytes += Buffer.byteLength(JSON.stringify(output));
      if (bytes > MAX_SUMMARIES || outputQualities.length >= MAX_OUTPUTS) {
        truncated = true;
        break;
      }
      outputQualities.push({ workItemPath, title: work.objective, quality: output });
    }
    // 只传部分产出时不把局部均分显示为整阶段得分。
    const outputQuality = !truncated && summarizeReviewQuality(outputQualities);
    return { ...(quality && { quality }), ...(outputQuality && { outputQuality }),
      ...(outputQualities.length && { outputQualities }), ...(truncated && { outputQualityTruncated: true }) };
  }
  if (stageId === 'release') {
    const owners = dashboard.workItems.filter((item) => (!phased || item.path === ownerPath) && item.type === 'RELEASE'
      && item.projectId === dashboard.current?.projectId && item.stack === dashboard.current?.stack)
      .flatMap((item) => {
        try {
          const work = readJson(root, item.path, '发布工作项');
          if (work.projectId !== item.projectId || work.workItemId !== item.id) return [];
          const reviews = listWorkshopCardReviews(root, item.path, work, stageId);
          return [{ workItemPath: item.path, work, reviews }];
        }
        catch { return []; }
      });
    const reviews = owners.flatMap((owner) => owner.reviews);
    return { stageId, outputs: [], reviews, ...stageQuality(reviews, owners), unavailableCount: 0,
      ...(!phased || platformId ? { platformRelease: readPlatformRelease(root, platformReleaseContext(dashboard), platformId, selectedMode) } : {}) };
  }
  const current = dashboard.current;
  if (!current) return { stageId, outputs: [], reviews: [], unavailableCount: 0,
    ...(designHistoryPage !== undefined && { designHistory: { page: 1, total: 0 } }) };
  // 轻量模块也有 V0，但不能据此开放并不存在的 V1 至 V4。
  if (visualStage && (current.stageId !== 'scene-production' || (visualStage !== 'V0' && !current.visualStage))) {
    throw new WorkflowError('当前工作项没有模块阶段');
  }
  const identity = stageId === 'scene-production' ? { workItemPath: current.path, ...(visualStage && { visualStage }) } : {};
  const projectItems = dashboard.workItems.filter(item => item.projectId === current.projectId && item.stack === current.stack);
  const foundationItems = phase === 4 ? scoped.filter(item => item.type === 'FOUNDATION') : [];
  // 产品工作项跨前三个阶段复用。历史图集仍由当前基础工程排重，独立于工作项分页。
  const candidates = phase <= 3 ? projectItems.filter(item => item.type === 'PROJECT' || item.stageId === stageId) : foundationItems;
  // 前四阶段的正文与附件必须逐项绑定，首个响应只告知需自动补齐的数量。
  const window = pagedWork && recent && candidates.length ? recentWork(candidates) : undefined;
  if (window?.recentCount === 0) return { stageId, outputs: [], reviews: [], unavailableCount: 0,
    workPage: { offset: 0, limit: 0, total: candidates.length, items: [], ...window } };
  const focus = focusPath ? candidates.findIndex(item => item.path === focusPath) : -1;
  if (focusPath && focus < 0) throw new WorkflowError('所选工作项不属于当前阶段和项目');
  const start = focus >= 0 ? focus : Math.min(offset, Math.max(0, candidates.length - 1));
  const selected = pagedWork ? candidates[start] : undefined;
  if (selected) {
    const { path, title, id } = selected;
    identity.workPage = { offset: start, limit: 1, total: candidates.length, items: [{ path, title, id }], ...window };
  }
  const foundation = phase === 4 && pagedWork ? selected : currentFoundation(foundationItems, current);
  // V0 对话与生产分析各自读取，不借用当前阶段的审批、重置或图片生产动作。
  if (visualStage === 'V0') {
    const work = readJson(root, current.path, '工作项');
    if (fileIdentityKey(root, current.path) !== fileIdentityKey(root, workItemPath)
      || work.workItemId !== current.id || work.projectId !== current.projectId || work.stageId !== stageId
      || work.workItemType !== current.type) throw new WorkflowError('当前工作项没有可读取的 V0 生产分析');
    const exploration = requirementExploration(root, work, current.path, { resolvePlan: true });
    const productionAnalysis = readProductionAnalysis(root, work, { workItemPath: current.path, exploration });
    if (!productionAnalysis) throw new WorkflowError('当前工作项没有可读取的 V0 生产分析');
    // 人工确认到控制器推进之间，决定可能只在审阅记录中，不能再向已确认方案发出改进请求。
    if (productionAnalysis.editable && productionAnalysis.quality
      && listWorkshopCardReviews(root, current.path, work, stageId, 'V1')
        .some(row => row.kind === 'module-plan' && row.decision === 'APPROVED')) productionAnalysis.editable = false;
    const review = v0ReviewRecord(root, current, work, exploration);
    return { stageId, ...identity, productionAnalysis, ...(exploration && { requirementExploration: exploration }),
      outputs: [], records: [], summaries: [], reviews: review ? [review] : [], unavailableCount: 0 };
  }
  const evidence = ['cross-module-integration', 'global-integration-validation'].includes(stageId);
  const showModuleArtifacts = Boolean((phased && evidence) || visualStage || (stageId === 'scene-production' && current.stageId === stageId && !current.visualStage));
  const outputs = [];
  const records = [];
  const summaries = [];
  const pendingImages = [];
  const attemptedRefs = new Set();
  const seen = new Set();
  const historyDesigns = [];
  // 阶段详情只声明可查询范围。用户展开后再由图片工具核验目标、读取候选预览。
  const imageScope = !collectingHistory && !attachmentId && phased && workshopImageSelection(dashboard, stageId, visualStage);
  const imageGeneration = collectingHistory || phased || evidence ? undefined : previewWorkshopImages(root, dashboard, stageId, visualStage);
  // 历史轮次不能携带另一份基础工程的出稿入口。
  const imageState = imageScope && (!pagedWork || imageScope.workItemPath === selected?.path)
    ? { imageScope } : imageGeneration ? { imageGeneration } : {};
  let unavailableCount = 0;
  // 同一卡片的候选预览也计入总消息预算。
  let total = imageGeneration ? Buffer.byteLength(JSON.stringify(imageGeneration), 'utf8') : 0;
  let summaryBytes = 0;
  let readCount = 0;
  /** 独立限制摘要传输量，超额时仍保留原始记录的位置。 */
  function addSummary(summary, first = false) {
    if (!summary || summaries.length >= MAX_OUTPUTS) return;
    const size = Buffer.byteLength(JSON.stringify(summary), 'utf8');
    if (summaryBytes + size > MAX_SUMMARIES) { unavailableCount += 1; return; }
    summaryBytes += size;
    if (first) summaries.unshift(summary);
    else summaries.push(summary);
  }
  // 尚未进入的阶段不能展示未来或其他模块的材料。
  if (visualStage && VISUAL_STAGES.indexOf(visualStage) > VISUAL_STAGES.indexOf(current.visualStage)) {
    return { stageId, ...identity, outputs, reviews: [], unavailableCount };
  }

  /** 只从冻结清单读取小型 JSON，复用统一的项目边界、摘要和失效检查。 */
  function frozenManifest(ref, invalidated, work, limit = MAX_TEXT) {
    if (!ref || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '') || readCount++ >= MAX_OUTPUTS * 3) return null;
    const file = readReference(root, ref, invalidated);
    return file ? manifestFor(file, work, undefined, limit) : null;
  }

  /** 图片预览遵守统一摘要、文件类型和消息大小限制。 */
  function addFoundationImage(ref, title, invalidated) {
    if (collectingHistory || phased) {
      const key = fileIdentityKey(root, ref.path);
      if (invalidated.has(key) || seen.has(key) || !IMAGE_TYPES[extname(ref.path).toLowerCase()]) return;
      if (collectingHistory) {
        seen.add(key);
        historyDesigns.push({ ref, invalidated, path: ref.path });
        return;
      }
      if (deferOutput(ref, title, 'image', 'stage4-design')) return;
    }
    const file = readReference(root, ref, invalidated);
    if (!file) return;
    const extension = extname(file.path).toLowerCase();
    const size = 4 * Math.ceil(file.bytes.length / 3);
    const key = fileIdentityKey(root, file.path);
    if (!IMAGE_TYPES[extension] || !matchesImage(extension, file.bytes) || seen.has(key)
      || file.bytes.length > MAX_IMAGE || size > MAX_TOTAL) return;
    seen.add(key);
    if (total + size > MAX_TOTAL || outputs.length >= MAX_OUTPUTS) return;
    total += size;
    outputs.push({ title, path: file.path, kind: 'image', category: 'stage4-design', imageData: `data:${IMAGE_TYPES[extension]};base64,${file.bytes.toString('base64')}` });
  }

  /** 用同一生成记录关联待审代表稿和通过摘要核验的方向说明。 */
  function addPendingFoundationDesign(work, invalidated, workItemPath) {
    const candidate = frozenManifest(work.foundationDesignPreviewRef, invalidated, work);
    if (!candidate || candidate.schemaVersion !== '1.0' || candidate.workItemId !== work.workItemId
      || candidate.stage !== 'foundation-engineering' || candidate.purpose !== 'representative-visual-direction'
      || candidate.status !== 'PENDING_USER_REVIEW' || !candidate.imageRef?.path
      || !/^[a-f0-9]{64}$/.test(candidate.imageRef.sha256 ?? '')) return;
    if (candidate.workItemPath && candidate.workItemPath !== workItemPath) return;
    addFoundationImage(candidate.imageRef, '全局视觉代表稿（待人工确认）', invalidated);
    if (/^[a-f0-9]{64}$/.test(candidate.directionRef?.sha256 ?? '')) return candidate.directionRef;
  }

  /** 从视觉基线与用户决定的同一冻结版本取得已选择的图片。 */
  function addSelectedBaseline(ref, invalidated, work) {
    const baseline = frozenManifest(ref, invalidated, work);
    if (!baseline || baseline.projectId !== work.projectId || baseline.stack !== work.stack
      || baseline.designRoute === 'world-3d' || !baseline.baselineId || !baseline.selectedCandidateId) return;
    const candidates = Array.isArray(baseline.candidates) ? baseline.candidates : [];
    const selected = baseline.designRoute === 'figma-app' && baseline.combination?.candidateId === baseline.selectedCandidateId
      ? [baseline.combination] : candidates.filter((candidate) => candidate?.candidateId === baseline.selectedCandidateId);
    if (selected.length !== 1 || typeof selected[0].path !== 'string') return;
    // 选择确认属于视觉基线，允许其来源工作项不同，并核对基线对象身份。
    const reviewContext = { ...work, workItemId: undefined, visual: { objectId: baseline.baselineId } };
    const review = frozenManifest(baseline.selectionReviewRef, invalidated, reviewContext);
    if (review?.decision !== 'APPROVED' || review.stage !== 'BASELINE' || review.purpose !== 'visual-baseline'
      || review.candidateId !== baseline.selectedCandidateId || review.objectId !== baseline.baselineId
      || typeof review.userMessageRef !== 'string' || !review.userMessageRef.trim()
      || typeof review.targetRef !== 'string' || !/^[a-f0-9]{64}$/.test(review.targetSha256 ?? '')) return;
    try {
      if (fileIdentityKey(root, review.targetRef) !== fileIdentityKey(root, selected[0].path)) return;
    } catch { return; }
    addFoundationImage({ path: review.targetRef, sha256: review.targetSha256 }, '全局视觉设计稿（已确认）', invalidated);
  }

  /** 第四阶段的基础工程可能通过冻结清单引用不同路线的全局基线。 */
  function addFoundationDesigns(work, invalidated) {
    if (work.globalVisualBaselineRef) addSelectedBaseline(work.globalVisualBaselineRef, invalidated, work);
    const manifest = frozenManifest(work.foundationVisualRef, invalidated, work);
    if (!manifest || !Array.isArray(manifest.baselines)) return;
    for (const baseline of manifest.baselines.slice(0, MAX_OUTPUTS)) {
      if (['image', 'figma-app'].includes(baseline?.route)) addSelectedBaseline(baseline.ref, invalidated, work);
    }
  }

  // 客户端只回传不透明编号。每次展开从当前工作项重建允许列表，绝不按浏览器提供的路径打开文件。
  let requestedOutput;
  const deferred = new Set();
  /** 匹配前不读取大文件，单项请求只返回选中的输出。 */
  function deferOutput(ref, title, kind, category) {
    const path = typeof ref === 'string' ? ref : ref.path;
    const id = createHash('sha256').update(JSON.stringify([stageId, current.projectId, ownerPath || selected?.path || current.path,
      visualStage, path, ref.sha256, kind])).digest('hex');
    if (deferred.has(id)) return true;
    deferred.add(id);
    if (attachmentId === id) {
      requestedOutput = path;
      return false;
    }
    if (!attachmentId && outputs.length < MAX_OUTPUTS) outputs.push({ kind, category, title, attachmentId: id });
    return true;
  }

  /** 读取已登记文件，模块预览包括 JSON、Markdown 及经核验的图片。 */
  function add(ref, title, invalidated, work, phase, leaf = false) {
    const path = typeof ref === 'string' ? ref : ref?.path;
    if (typeof path !== 'string') return null;
    const extension = extname(path).toLowerCase();
    const image = Boolean(showModuleArtifacts && IMAGE_TYPES[extension]);
    const media = phased && evidence && ['.mp4', '.webm', '.mp3', '.wav'].includes(extension);
    const text = MARKDOWN_EXTENSIONS.has(extension) || (phased && evidence && ['.txt', '.log'].includes(extension));
    if (!text && extension !== '.json' && !image && !media) return null;
    // 验收项下的独立 JSON 证据与媒体均为叶子，列目录时无需读取或展开它们。
    if (phased && (image || text || media || (leaf && evidence))) {
      let key;
      try { key = fileIdentityKey(root, path); } catch { unavailableCount += 1; return null; }
      if (invalidated.has(key) || deferOutput(ref, title, image ? 'image' : media ? 'media' : 'markdown')) return null;
    }
    if (visualStage) {
      if (typeof ref === 'object' && ref.sha256 !== undefined
        && (typeof ref.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256))) {
        unavailableCount += 1;
        return null;
      }
      // 只对同一路径与摘要的重复引用去重，不同摘要仍需核验。
      const attempt = JSON.stringify([path, typeof ref === 'object' ? ref.sha256 : undefined]);
      if (attemptedRefs.has(attempt)) return null;
      attemptedRefs.add(attempt);
    }
    if (readCount++ >= MAX_OUTPUTS * 3 || (!visualStage && outputs.length >= MAX_OUTPUTS)) {
      unavailableCount += 1;
      return null;
    }
    const file = readReference(root, ref, invalidated, visualStage && image ? MAX_VISUAL_IMAGE : MAX_READ);
    if (!file) { unavailableCount += 1; return null; }
    // 清单是结构化输入，允许比正文预览更大的文件，但仍限制解析和传输范围。
    if (media) {
      // readReference 已完成项目边界、失效清单与摘要核验，复用原字节检查音视频容器。
      const { mimeType } = readV4Media(root, ref, () => file);
      if (4 * Math.ceil(file.bytes.length / 3) > MAX_TOTAL) throw new WorkflowError('音视频超过工坊单条预览限制');
      outputs.push({ title, path: file.path, kind: 'media', dataUrl: 'data:' + mimeType + ';base64,' + file.bytes.toString('base64') });
      return null;
    }
    const manifest = manifestFor(file, work, phase, visualStage || evidence ? MAX_VISUAL_MANIFEST : MAX_TEXT);
    if (manifest === false || (phase !== undefined && !manifest)) { unavailableCount += 1; return null; }
    const key = fileIdentityKey(root, file.path);
    if (seen.has(key)) return null;
    // 非视觉预览沿用先登记身份再检查内容的原有去重顺序。
    if (!visualStage) seen.add(key);
    if (visualStage && extension === '.json') {
      if (!manifest) { unavailableCount += 1; return null; }
      seen.add(key);
      if (records.length < MAX_OUTPUTS) records.push({ title, path: file.path });
      const summary = summarizeWorkshopManifest(visualStage, title, manifest);
      addSummary(summary);
      return manifest;
    }
    if (visualStage && outputs.length >= MAX_OUTPUTS) { unavailableCount += 1; return null; }
    if (image) {
      if (!matchesImage(extension, file.bytes)) { unavailableCount += 1; return null; }
      if (visualStage) {
        // 仅保存已校验的引用，解码前重新读取并校验，避免并发积累原图。
        seen.add(key);
        const output = { title, path: file.path, kind: 'image' };
        outputs.push(output);
        pendingImages.push({ output, ref, invalidated });
        return null;
      }
      const size = 4 * Math.ceil(file.bytes.length / 3);
      if (file.bytes.length > MAX_IMAGE || total + size > MAX_TOTAL) {
        unavailableCount += 1;
        return null;
      }
      outputs.push({ title, path: file.path, kind: 'image', imageData: `data:${IMAGE_TYPES[extension]};base64,${file.bytes.toString('base64')}` });
      total += size;
      return null;
    }
    if (visualStage) seen.add(key);
    if (extension === '.json' && (!showModuleArtifacts || !manifest)) return manifest;
    // 证据清单可用于查找子项，但正文与具体证据必须按用户选择单独传输。
    if (phased && !leaf && extension === '.json' && deferOutput(ref, title, 'markdown')) return manifest;
    let limit = Math.min(visualStage ? MAX_VISUAL_TEXT : MAX_TEXT, file.bytes.length);
    do {
      const truncated = limit < file.bytes.length;
      let decoded;
      try {
        // 截断时允许末尾残缺的 UTF-8 字符，避免错误替换前面的正文。
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes.subarray(0, limit), { stream: truncated });
      } catch {
        unavailableCount += 1;
        return null;
      }
      // JSON 也属于实际登记产物，按代码文本安全渲染，不能执行其中的 HTML 或链接。
      const html = renderWorkshopMarkdown(['.json', '.log', '.txt'].includes(extension) ? decoded.split('\n').map((line) => `    ${line}`).join('\n') : decoded);
      const size = Buffer.byteLength(html, 'utf8');
      if (total + size <= MAX_TOTAL) {
        outputs.push({ title, path: file.path, kind: 'markdown', html, truncated });
        total += size;
        return manifest;
      }
      // HTML 转义和标记会膨胀，缩短源内容后重新渲染以保持有效结构。
      limit = Math.floor(limit / 2);
    } while (limit > 0);
    unavailableCount += 1;
    return manifest;
  }

  /** 阶段记录只展开受合同约束的明确字段。 */
  function addChildren(manifest, work, invalidated) {
    for (const [name, title] of [
      ['conceptRef', '玩法题材构想'], ['productRef', '产品定义'], ['prototypeRef', '核心循环原型'],
      ['architectureRef', '技术架构'], ['referenceTarget', '参考目标'],
      ['designRef', '设计稿'], ['targetRef', '审阅目标'],
    ]) {
      const ref = manifest[name];
      if (!ref) continue;
      const target = name === 'targetRef' && typeof ref === 'string' && manifest.targetSha256
        ? { path: ref, sha256: manifest.targetSha256 } : ref;
      add(target, title, invalidated, work);
    }
    if (phased && evidence && Array.isArray(manifest.cases)) {
      // 只展示已登记的覆盖关系，实际验收仍须按正式流程重新验证对象和每份证据。
      const cases = manifest.cases.slice(0, MAX_OUTPUTS).filter(row => row?.caseId);
      if (cases.length) addSummary({ title: '验收范围', text: '共 ' + manifest.cases.length + ' 项',
        items: cases.map(row => [row.caseId, ...(Array.isArray(row.objectIds) ? row.objectIds : [])].join(' · ').slice(0, 480)) });
      for (const row of cases) {
        if (row.evidenceRef?.sha256) add(row.evidenceRef, '验收证据 · ' + row.caseId, invalidated, work, undefined, true);
      }
    }
    for (const item of Array.isArray(manifest.items) ? manifest.items.slice(0, MAX_OUTPUTS * 3) : []) {
      if (item?.path) add(item, item.category || item.title || '执行证据', invalidated, work, undefined, evidence);
    }
    for (const entry of Array.isArray(manifest.entries) ? manifest.entries.slice(0, MAX_OUTPUTS * 3) : []) {
      if (entry?.targetRef) add(entry.targetRef, entry.id || '设计目标', invalidated, work);
      if (entry?.designRef) add(entry.designRef, entry.id || '设计稿', invalidated, work);
      if (visualStage && entry?.outputRef) add(entry.outputRef, entry.id || '制作产物', invalidated, work);
      if (visualStage) for (const target of Array.isArray(entry?.additionalTargets) ? entry.additionalTargets.slice(0, MAX_OUTPUTS) : []) {
        if (target?.targetRef) add(target.targetRef, entry.id || '补充设计目标', invalidated, work);
      }
    }
    for (const baseline of Array.isArray(manifest.baselines) ? manifest.baselines.slice(0, MAX_OUTPUTS) : []) {
      if (baseline?.ref) add(baseline.ref, '视觉基线', invalidated, work);
    }
    for (const target of Array.isArray(manifest.approvedTargetRefs) ? manifest.approvedTargetRefs.slice(0, MAX_OUTPUTS) : []) {
      if (target) add(target, '已确认目标', invalidated, work);
    }
    if (visualStage === 'V2') for (const group of Array.isArray(manifest.groups) ? manifest.groups.slice(0, MAX_OUTPUTS) : []) {
      if (group?.sourceRef?.sha256) add(group.sourceRef, group.name || group.id || '组件组', invalidated, work);
    }
    if (visualStage === 'V2') for (const asset of Array.isArray(manifest.assets) ? manifest.assets.slice(0, MAX_OUTPUTS) : []) {
      if (asset?.assetType === 'image' && typeof asset.output === 'string') {
        const ref = { path: asset.output, ...(asset.outputSha256 && { sha256: asset.outputSha256 }) };
        add(ref, asset.assetId || '正式资源', invalidated, work);
      }
    }
    if (['V3', 'V4'].includes(visualStage)) for (const evidence of Array.isArray(manifest.evidence) ? manifest.evidence.slice(0, MAX_OUTPUTS * 3) : []) {
      // 冻结运行记录的证据必须绑定摘要，不能将裸路径作为已确认材料。
      if (typeof evidence?.sha256 === 'string' && /^[a-f0-9]{64}$/.test(evidence.sha256)) {
        add(evidence, '运行证据', invalidated, work);
      }
    }
    if (['V3', 'V4'].includes(visualStage) && work.stack === 'flutter'
      && typeof manifest.comparisonRef?.sha256 === 'string' && /^[a-f0-9]{64}$/.test(manifest.comparisonRef.sha256)) {
      // 记录可能先作为其他证据出现；显示去重后仍需重新核验内容并展开截图。
      const comparison = add(manifest.comparisonRef, '运行对照记录', invalidated, work)
        || frozenManifest(manifest.comparisonRef, invalidated, work, MAX_VISUAL_MANIFEST);
      // 仅从同一工作项、对象及候选版本的冻结对照记录读取实际运行截图。
      if (comparison?.schemaVersion !== '1.0' || comparison.workItemId !== work.workItemId
        || comparison.objectId !== work.visual?.objectId || comparison.candidateId !== work.visual?.candidateId
        || (comparison.stack !== undefined && comparison.stack !== work.stack)
        || (work.workItemType === 'DISPLAY_LAYER'
          && (comparison.hostId !== work.visual.hostId || comparison.layerType !== work.visual.layerType))) return;
      for (const item of Array.isArray(comparison.cases) ? comparison.cases.slice(0, MAX_OUTPUTS) : []) {
        const runtime = item?.runtimeRef;
        const target = item?.targetRef;
        if (typeof runtime?.path !== 'string' || !IMAGE_TYPES[extname(runtime.path).toLowerCase()] || typeof target?.path !== 'string'
          || typeof runtime.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(runtime.sha256)
          || typeof target.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(target.sha256)) continue;
        try {
          if (fileIdentityKey(root, runtime.path) === fileIdentityKey(root, target.path)) continue;
        } catch { continue; }
        const condition = typeof item.conditionId === 'string' ? item.conditionId.trim().slice(0, 120) : '';
        add(runtime, condition ? `运行截图 · ${condition}` : '运行截图', invalidated, work);
      }
    }
  }

  // 只读当前版差异，不改写原卡、签名或文档。历史图集及无业务增量的项目无需生成正文。
  if (!collectingHistory && !attachmentId && phase >= 1 && phase <= 5) {
    for (const item of projectItems) {
      if (!item.hasModuleChanges || item.stageId !== 'scene-production' || item.stack !== current.stack || (phase === 5 && item.path !== current.path)) continue;
      try {
        const candidate = readJson(root, item.path, '模块变更来源');
        if (!candidate.moduleChanges?.length || candidate.projectId !== current.projectId || candidate.stack !== current.stack) continue;
        // 同一阶段有多份项目稿时，只有明确引用本页原稿的变更才能归入当前工作项。
        if (phase <= 3 && identity.workPage?.total > 1 && (candidate.productProjectRef ?? candidate.gameProjectRef)?.path !== selected.path) continue;
        const { metadata } = currentRequirements(root, item.path, loadWork, verifyFoundation);
        if (phase === 4 && foundation && metadata.baseline.foundation?.path !== foundation.path) continue;
        const rows = Object.values(metadata.workingDocuments).flat().filter(row => {
          if (phase === 5) return row.workItemPath === item.path;
          const target = { goal: 1, architecture: 3, foundation: 3, fix: 3, detail: 3,
            'global-data': 4, 'shared-add': 4, 'shared-new': 4, 'private-data': 4, design: 5, groups: 5 };
          return (target[row.kind] ?? 2) === phase;
        });
        if (rows.length) {
          const pending = rows.filter(row => row.status === 'pending').length;
          addSummary({ title: '当前版变更', text: `已交付 ${rows.length - pending} 项，待验证 ${pending} 项。原审阅记录保留。`,
            items: rows.slice(0, 40).map(row => [row.status === 'pending' ? '待验证' : '已交付', row.object, row.after].join(' · ').slice(0, 480)) }, true);
        }
        break;
      } catch {
        // 某份材料暂时不可读时仍展示其余历史结果，不将未核实的数据当作当前版。
        unavailableCount += 1;
      }
    }
  }
  const scopedItems = pagedWork ? candidates.slice(start, start + 1) : phase <= 3 ? candidates
    : phase === 4 ? (foundation ? [foundation] : [])
    : phase === 5 ? [current] : scoped.filter(item => !ownerPath || item.path === ownerPath);
  const workItems = [];
  for (const item of scopedItems) {
    let work;
    try { work = readJson(root, item.path, '工作项'); } catch { unavailableCount += 1; continue; }
    if (work?.workItemId !== item.id || work.projectId !== item.projectId || work.stageId !== item.stageId
      || work.stack !== item.stack || work.workItemType !== item.type) {
      unavailableCount += 1;
      continue;
    }
    const invalidated = new Set();
    for (const ref of Array.isArray(work.invalidatedRefs) ? work.invalidatedRefs : []) {
      try { invalidated.add(fileIdentityKey(root, ref.path)); } catch { /* 忽略无效失效记录。 */ }
    }
    const staleStageIds = pagedWork && phase <= 3 && !attachmentId ? inspectStageHistory(root, work).staleStageIds : item.staleStageIds;
    workItems.push({ work, invalidated, workItemPath: item.path, staleStageIds, waiting: item.waitingRecheckStages });
  }
  if (collectingHistory) {
    // 先排除当前基础工程已经展示的正式稿，再读取其他已完成的基础工程。
    for (const { work, invalidated } of workItems) addFoundationDesigns(work, invalidated);
    historyDesigns.length = 0;
    for (const item of foundationItems) {
      if (item.path === foundation?.path || item.state !== 'COMPLETE') continue;
      let work;
      try { work = readJson(root, item.path, '工作项'); } catch { unavailableCount += 1; continue; }
      if (work?.workItemId !== item.id || work.projectId !== item.projectId || work.stack !== workItems[0]?.work.stack
        || work.workItemType !== 'FOUNDATION' || work.stageId !== stageId || work.globalState !== 'COMPLETE') continue;
      const invalidated = new Set();
      for (const ref of Array.isArray(work.invalidatedRefs) ? work.invalidatedRefs : []) {
        try { invalidated.add(fileIdentityKey(root, ref.path)); } catch { /* 无效的失效记录不参与预览。 */ }
      }
      addFoundationDesigns(work, invalidated);
    }
    // 当前页换稿或丢失时从候选中剔除，补上相邻的一张，不预读其余历史大图。
    let page = Math.max(1, Math.min(designHistoryPage, historyDesigns.length));
    while (historyDesigns.length) {
      const chosen = historyDesigns[page - 1];
      // 读取时再次核验摘要，避免分页扫描后源文件变化。
      const file = readReference(root, chosen.ref, chosen.invalidated);
      const extension = file && extname(file.path).toLowerCase();
      if (file && IMAGE_TYPES[extension] && matchesImage(extension, file.bytes) && file.bytes.length <= MAX_IMAGE) {
        outputs.push({ title: '历史确认设计稿', path: file.path, kind: 'image', category: 'stage4-design',
          imageData: `data:${IMAGE_TYPES[extension]};base64,${file.bytes.toString('base64')}` });
        break;
      }
      unavailableCount += 1;
      historyDesigns.splice(page - 1, 1);
      page = Math.max(1, Math.min(page, historyDesigns.length));
    }
    return { stageId, outputs, reviews: [], unavailableCount, designHistory: { page, total: historyDesigns.length } };
  }
  // 在文本之前收集视觉稿，避免文档占满预览预算而遗漏主要交付物。
  if (stageId === 'foundation-engineering') {
    for (const { work, invalidated, workItemPath } of workItems) {
      if (work.workItemType !== 'FOUNDATION') continue;
      const direction = addPendingFoundationDesign(work, invalidated, workItemPath);
      addFoundationDesigns(work, invalidated);
      if (direction) add(direction, '全局视觉方向说明', invalidated, work);
    }
  }
  for (const { work, invalidated } of workItems) {
    if (work.workItemType === 'PROJECT' && phase <= 3 && work.gameStageRefs?.[phase]) {
      const manifest = add(work.gameStageRefs[phase], `阶段 ${phase} 记录`, invalidated, work, phase);
      if (manifest) addChildren(manifest, work, invalidated);
    }
    if (work.stageId !== stageId) continue;
    if (stageId === 'scene-production') {
      const levelPlan = workshopLevelPlan(root, work);
      if (levelPlan) addSummary({ title: '关卡计划', text: levelPlan });
    }
    if (visualStage) {
      // 两类模块共用阶段详情。V1 只展示原方案，不混入后续修订的计划。
      if (visualStage !== 'V1') addSummary(workshopRevisionImpact(root, work));
      const visual = work.visual || {};
      const refs = {
        V1: [[visual.modulePlanRef ?? work.modulePlanRef, '模块方案'], [visual.functionBaselineRef, '功能基线'],
          [visual.sceneDesignRef, '场景设计'], [work.modulePlanDecisionRef, '模块方案确认']],
        V2: [[work.productionGroupsRef, '生产分组'], [visual.displayPlanDraftRef, '显示设计方案'],
          [visual.moduleDesignRef, '模块设计清单'], [visual.levelAssemblyRef, '关卡制作交接'],
          [visual.levelAssemblySnapshotRef, '关卡交接记录'], [work.assetReviewRef, '生产资源']],
        V3: [[work.planningRef, '实施计划'], [work.implementationPackageRef, '实施包'],
          [work.evidenceRef, '验收证据清单'], [visual.domainEvidenceRef, '领域运行记录'],
          [work.moduleRunRef ?? visual.moduleRuntimeRef, '模块运行记录'], [visual.integrationEvidenceRef, '模块集成证据']],
        V4: [[work.moduleAcceptanceRef, '定稿决定'], [visual.domainEvidenceRef, '领域运行记录'], [work.moduleRunRef ?? visual.moduleRuntimeRef, '模块运行记录'],
          [work.evidenceRef, '验收证据清单'], [visual.integrationEvidenceRef, '模块集成证据']],
      };
      if (visualStage === 'V2' && visual.stage === 'V2') refs.V2.push([visual.domainEvidenceRef, '领域设计记录']);
      const targets = [...(Array.isArray(visual.targets) ? visual.targets : []),
        ...(Array.isArray(visual.hud?.targets) ? visual.hud.targets : [])].slice(0, MAX_OUTPUTS * 3);
      for (const target of targets) {
        if (!target || typeof target !== 'object') continue;
        if (visualStage === 'V2') refs.V2.push([target.referenceTarget, target.targetId || '场景设计目标']);
        if (visualStage === 'V2') refs.V2.push([target.assetReviewRef, target.targetId || '场景资源']);
      }
      const manifests = [];
      let feedbackSource = null;
      if (visualStage === 'V2' && visual.targetProgressRef) {
        // 优先展示主稿和组合结果。收据或交稿发生变化时，不能用旧版本预览掩盖当前缺件。
        try {
          if (invalidated.has(fileIdentityKey(root, visual.targetProgressRef.path))) throw new WorkflowError('已撤销的视觉生产收据');
          refs.V2.unshift(...visualWorkshopOutputs(root, work));
        } catch { unavailableCount += 1; }
      }
      for (const [ref, title] of refs[visualStage]) {
        if (!ref) continue;
        const manifest = add(ref, title, invalidated, work);
        if (ref === work.productionGroupsRef || ref === visual.modulePlanRef) feedbackSource = manifest;
        if (manifest) manifests.push(manifest);
      }
      addSummary(workshopUIPlan(root, work));
      // V1、V2 复用本阶段材料，后续阶段只读冻结分组，避免将其列为运行或验收记录。
      if (GAME_STACKS.includes(work.stack)) {
        if (visualStage === 'V3' || visualStage === 'V4') {
          feedbackSource = frozenManifest(work.productionGroupsRef, invalidated, work, MAX_VISUAL_MANIFEST);
        }
        addSummary(workshopFeedbackPlan(root, work, visualStage, feedbackSource));
      }
      // 顶层引用优先登记，避免运行记录提前占用证据清单而漏掉清单下的材料。
      for (const manifest of manifests) addChildren(manifest, work, invalidated);
      if (visualStage === 'V1' && !summaries.some(({ title }) => title === '模块方案')) {
        // 历史模块方案可能失效，但工作项目标仍是当前范围的可读来源。
        const summary = summarizeWorkshopManifest('V1', '模块范围', { purpose: work.objective });
        addSummary(summary, true);
      }
      continue;
    }
    for (const [ref, title] of [
      [work.planningRef, '实施计划'], [work.implementationPackageRef, '实施包'],
      [stageId === 'foundation-engineering' && work.globalVisualBaselineRef, '全局视觉基线'],
      [stageId === 'foundation-engineering' && work.foundationVisualRef, '基础视觉冻结清单'],
      [work.evidenceRef, '验收证据清单'], [work.integrationScopeRef, '集成范围'],
      [work.integrationEvidenceRef, '集成验收证据'],
      [work.assetReviewRef, '资源审阅记录'], [work.visual?.moduleRuntimeRef, '模块运行记录'],
      [work.visual?.modulePlanRef, '模块方案'], [work.visual?.moduleDesignRef, '模块设计清单'],
      [work.visual?.displayPlanDraftRef, '显示设计方案'], [work.visual?.domainEvidenceRef, '领域设计记录'],
      ...Object.entries(work.visual?.reviews ?? {}).map(([stage, review]) => [review, `${stage} 审阅记录`]),
    ]) {
      if (!ref) continue;
      const manifest = add(ref, title, invalidated, work);
      if (manifest) addChildren(manifest, work, invalidated);
    }
    for (const target of Array.isArray(work.visual?.targets) ? work.visual.targets.slice(0, MAX_OUTPUTS * 3) : []) {
      if (target?.referenceTarget) add(target.referenceTarget, target.targetId || '场景目标', invalidated, work);
    }
  }
  if (attachmentId) {
    const output = outputs.find(row => row.path === requestedOutput);
    if (!output) throw new WorkflowError('当前阶段已无此附件或内容已变化，请刷新后重试');
    if (output.kind !== 'image' || output.imageData) return { stageId, attachmentId, output };
    const pending = pendingImages.find(row => row.output === output);
    if (!pending) throw new WorkflowError('当前图片无法预览');
    const file = readReference(root, pending.ref, pending.invalidated, MAX_VISUAL_IMAGE);
    if (!file || !matchesImage(extname(file.path).toLowerCase(), file.bytes)) throw new WorkflowError('图片引用已变化');
    return workshopPreviewImage(file.bytes).then(imageData => {
      if (!imageData || Buffer.byteLength(imageData) > MAX_TOTAL) throw new WorkflowError('图片超过预览限制');
      return { stageId, attachmentId, output: { ...output, imageData } };
    });
  }
  let recheckNotice;
  const reviews = workItems.flatMap(({ work, workItemPath, staleStageIds, waiting }) => {
    const rows = listWorkshopCardReviews(root, workItemPath, work, stageId, visualStage, staleStageIds);
    // 阶段 5 的详情只读取选中工作项，沿用本轮材料与审阅结果。
    if (stageId === 'scene-production') {
      const repair = moduleRepair(current, work, visualStage, rows);
      if (repair) identity.repair = repair;
    }
    if (!rows.some((row) => row.recheck)) {
      recheckNotice ??= stageRecheckNotice(work, stageId, staleStageIds, waiting);
    }
    return rows;
  });
  const ratings = stageQuality(reviews, workItems);
  if (visualStage) {
    // 缩略图逐个压缩，限制图片解码时的并发内存，并维持全响应字节上限。
    return (async () => {
      for (const { output, ref, invalidated } of pendingImages) {
        try {
          const file = readReference(root, ref, invalidated, MAX_VISUAL_IMAGE);
          if (!file || !matchesImage(extname(file.path).toLowerCase(), file.bytes)) throw new Error('图片引用已变化');
          const imageData = await workshopPreviewImage(file.bytes);
          if (!imageData || total + Buffer.byteLength(imageData) > MAX_TOTAL) throw new Error('预览超过消息上限');
          output.imageData = imageData;
          total += Buffer.byteLength(imageData);
        } catch {
          outputs.splice(outputs.indexOf(output), 1);
          unavailableCount += 1;
        }
      }
      return { stageId, ...identity, ...imageState, ...ratings, outputs, records, summaries, reviews, unavailableCount };
    })();
  }
  return { stageId, ...identity, ...imageState, ...ratings, outputs, reviews, ...(summaries.length && { summaries }),
    ...(recheckNotice && { recheckNotice }), unavailableCount };
}
