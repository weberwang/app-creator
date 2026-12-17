import { workshopResourceUri } from './workshop-ui.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GAME_STACKS, VERSION } from './constants.mjs';
import { assertGameStyle } from './module-art.mjs';
import { WorkflowError } from './io.mjs';
import { callProjectReviewTool, readProjectReviewSubmission } from './project-review-card.mjs';
import { projectReviewTools } from './project-review-schema.mjs';
import { FOUNDATION_STYLE_REVIEW_DIRECTORY } from './project-review-storage.mjs';
import { prepareStage4Palettes } from './stage4-palette-presets.mjs';
import { previewVisualResearch, validateVisualResearch } from './visual-research.mjs';
import { loadWork } from './workflow.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';

/** 游戏和非游戏 App 共用卡片界面，分别绑定各自的工具和本地图集。 */
export const SHOW_STAGE4_STYLE_REVIEW = 'show_stage4_style_review';
export const STAGE4_STYLE_REVIEW_UI = { resourceUri: workshopResourceUri('stage4-style-review.html') };
export const SHOW_STAGE4_APP_STYLE_REVIEW = 'show_stage4_app_style_review';
export const STAGE4_APP_STYLE_REVIEW_UI = { resourceUri: workshopResourceUri('stage4-app-style-review.html') };

/** 引用随插件分发的图集，用户审阅时可离线使用。 */
function readReferenceAtlas(path) {
  const bytes = readFileSync(path);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
    throw new WorkflowError('风格参考图集不是有效的 WebP 文件');
  }
  return bytes;
}

/** 预设顺序对应本地图集格子，目录或图片变化时重新确认。 */
function readCatalog({ catalog, atlas, columns, rows }) {
  const source = readFileSync(catalog);
  const data = JSON.parse(source);
  if (data?.schemaVersion !== VERSION || !Array.isArray(data.presets) || data.presets.length !== columns * rows
    || data.presets.some((item) => !/^[a-z]+(?:-[a-z]+|-[0-9]+d)*$/.test(item?.id ?? '')
      || typeof item.label !== 'string' || !item.label.trim() || typeof item.description !== 'string' || !item.description.trim())
    || new Set(data.presets.map(({ id }) => id)).size !== data.presets.length) {
    throw new WorkflowError('阶段 4 风格预设或图片引用无效');
  }
  const presets = data.presets.map(({ id, label, description, useCases, visual }, index) => ({
    id, label, description, column: index % columns, row: Math.floor(index / columns),
    ...(useCases ? { useCases, visual } : {}),
  }));
  const sha256 = createHash('sha256').update(source).update(readReferenceAtlas(atlas)).digest('hex');
  return { presets, sha256 };
}

/** 承载方式目录参与审阅依据绑定，目录变更后必须重新确认。 */
function readPresentations(kind) {
  const source = readFileSync(new URL('../../assets/stage4-presentation-presets.json', import.meta.url));
  const data = JSON.parse(source);
  const presentations = data?.[kind];
  if (data?.schemaVersion !== VERSION || !Array.isArray(presentations) || !presentations.length
    || presentations.some((item) => !/^[a-z]+(?:-[a-z]+)*$/.test(item?.id ?? '')
      || typeof item.label !== 'string' || !item.label.trim()
      || typeof item.description !== 'string' || !item.description.trim())
    || new Set(presentations.map(({ id }) => id)).size !== presentations.length) {
    throw new WorkflowError('阶段 4 承载方式预设无效');
  }
  return { presentations, sha256: createHash('sha256').update(source).digest('hex') };
}

/** 将联网参考限定在游戏方案中，并保留用户可核对的来源与借鉴用途。 */
function prepareOnlineStyles(kind, entries) {
  if (entries === undefined) return [];
  if (kind !== 'game' || !Array.isArray(entries)) throw new WorkflowError('联网画法候选仅适用于游戏方案且须为数组');
  const styles = entries.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || typeof entry.id !== 'string' || !/^online-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id) || entry.id.length > 64
      || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 40
      || typeof entry.description !== 'string' || !entry.description.trim() || entry.description.length > 600
      || !Array.isArray(entry.references) || entry.references.length < 1 || entry.references.length > 3) {
      throw new WorkflowError('联网画法须有合法 ID、名称、描述和一至三个参考来源');
    }
    assertGameStyle(entry.label);
    const references = entry.references.map((reference) => {
      if (!reference || typeof reference !== 'object' || Array.isArray(reference)
        || typeof reference.label !== 'string' || !reference.label.trim() || reference.label.length > 100
        || typeof reference.purpose !== 'string' || !reference.purpose.trim() || reference.purpose.length > 200
        || typeof reference.url !== 'string' || !reference.url.trim()) {
        throw new WorkflowError('联网画法参考须包含名称、链接和借鉴用途');
      }
      let parsed;
      try { parsed = new URL(reference.url); } catch { throw new WorkflowError('联网画法参考链接无效'); }
      // 外部链接只允许无凭据的 HTTP 地址，避免卡片交互打开其他协议。
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw new WorkflowError('联网画法参考链接须为不含凭据的 HTTP 或 HTTPS 地址');
      }
      return { label: reference.label.trim(), url: parsed.href, purpose: reference.purpose.trim() };
    });
    return { id: entry.id, label: entry.label.trim(), description: entry.description.trim(), references };
  });
  if (new Set(styles.map(({ id }) => id)).size !== styles.length) throw new WorkflowError('联网画法 ID 重复');
  return styles;
}

/** 自定义方向由用户在卡片确认，记录原文供出稿和重读使用。 */
function normalizeSelectionDetails(value, { decision, selectedId, variant }) {
  // 预览允许调研草稿有缺项，批准时仍须完成现有的四项依据。
  if (decision === 'APPROVED' && variant.referenceResearch.missing.length) {
    throw new WorkflowError(`请先补齐调研依据：${variant.referenceResearch.missing.join('、')}`);
  }
  const isCustom = decision === 'APPROVED' && selectedId?.split(':')[0] === 'custom';
  if (!isCustom) {
    if (value !== undefined) throw new WorkflowError('仅自定义方向确认接受补充内容');
    return undefined;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== 1 || typeof value.customDirection !== 'string'
    || !value.customDirection.trim() || value.customDirection.length > 2000) {
    throw new WorkflowError('自定义方向须填写不超过 2000 字的内容');
  }
  return { customDirection: value.customDirection.trim() };
}

/** 校验与当前基础工程关联的项目调研和预设推荐方案。 */
function prepareProposal({ root, work, text }, config) {
  let proposal;
  try { proposal = JSON.parse(text); } catch { throw new WorkflowError('全局视觉风格方案必须是有效的 JSON'); }
  if (proposal?.schemaVersion !== VERSION || proposal.workItemId !== work.workItemId
    || proposal.projectId !== work.projectId || proposal.stack !== work.stack) {
    throw new WorkflowError('全局视觉风格方案与当前基础工程身份不一致');
  }
  const referenceResearch = previewVisualResearch(root, proposal);
  // 草稿完整时直接校验本次绑定的方案，避免读取另一版本的调研依据。
  if (!referenceResearch.missing.length) validateVisualResearch(root, proposal);
  const { presets, sha256 } = readCatalog(config);
  const onlineStyles = prepareOnlineStyles(config.kind, proposal.onlineStyles);
  const { recommendedId, reason, recommendedPresentationId, presentationReason, customDirection } = proposal;
  if (recommendedId !== 'custom' && ![...presets, ...onlineStyles].some(({ id }) => id === recommendedId)) {
    throw new WorkflowError('推荐的视觉风格必须选自预设目录、联网画法或自定义方向');
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 4000) {
    throw new WorkflowError('须提供本次选择该风格的项目理由，最多 4000 字');
  }
  if ((customDirection !== undefined && (typeof customDirection !== 'string' || !customDirection.trim() || customDirection.length > 2000))
    || (recommendedId === 'custom' && customDirection === undefined)) {
    throw new WorkflowError('推荐的自定义方向须填写不超过 2000 字的内容');
  }
  const shared = { recommendedId, reason, presets, onlineStyles, referenceResearch,
    ...(customDirection === undefined ? {} : { customDirectionDraft: customDirection.trim() }) };
  const basis = { catalogSha256: sha256, gameProjectSha256: work.gameProjectRef?.sha256 ?? null };
  const styles = [...presets, ...onlineStyles, { id: 'custom', label: '自定义方向' }];
  // 游戏先锁定画法。避免把未审阅的色板或界面方案通过原始 JSON 带进草图生成依据。
  if (config.kind === 'game') {
    // 自定义说明允许列出避用的参考。只拦截明确命名的正向画法，不扫描整段设计理由。
    if (recommendedId === 'custom') assertGameStyle(customDirection.trim().split(/[，。；,;\n]/u)[0]
      .replace(/(?:禁用|禁止|避免|不要|不用|拒绝|非)\s*SaaS/giu, '排除后台风'));
    const excluded = ['recommendedPresentationId', 'presentationReason', 'recommendedPaletteId', 'paletteReason',
      'generatedPalettes', 'previewChoice'];
    if (excluded.some((key) => Object.hasOwn(proposal, key))) {
      throw new WorkflowError('游戏画法方案只提交画法与理由，请移除承载方式、配色和预览选择，选稿后再确定配色、光影和氛围');
    }
    return { ...shared, options: styles, optionLabel: '游戏画法', basis };
  }
  const { presentations, sha256: presentationCatalogSha256 } = readPresentations(config.kind);
  if (!presentations.some(({ id }) => id === recommendedPresentationId)) {
    throw new WorkflowError('推荐的承载方式必须选自当前类型预设');
  }
  if (typeof presentationReason !== 'string' || !presentationReason.trim() || presentationReason.length > 4000) {
    throw new WorkflowError('须提供本次承载方式的项目理由，最多 4000 字');
  }
  if (proposal.previewChoice?.presentationId !== undefined
    && !presentations.some(({ id }) => id === proposal.previewChoice.presentationId)) {
    throw new WorkflowError('预览承载方式必须选自当前类型预设');
  }
  const { paletteCatalogSha256, ...paletteReview } = prepareStage4Palettes(config.kind, styles, proposal);
  // 一个审阅决定固定三项选择，避免不同轮次的单轴结果被拼接。
  const options = styles.flatMap((style) => presentations.flatMap((presentation) => paletteReview.palettes
    .filter(({ styleId }) => !styleId || styleId === style.id)
    .map((palette) => ({ id: `${style.id}:${presentation.id}:${palette.id}`,
      label: `${style.label} / ${presentation.label} / ${palette.label}` }))));
  return { ...shared, presentations, recommendedPresentationId, presentationReason, presentationLabel: '核心任务承载方式',
    options, ...paletteReview, basis: { ...basis, paletteCatalogSha256, presentationCatalogSha256 } };
}

/** 游戏只允许确认本次推荐的画法，改选时先反馈再送审。 */
function validateGameSubmission({ decision, selectedId, selectionDetails, variant }) {
  if (decision !== 'APPROVED') return;
  if (selectedId !== variant.recommendedId || (variant.recommendedId === 'custom'
    && selectionDetails?.customDirection !== variant.customDirectionDraft)) {
    throw new WorkflowError('确认内容须与当前推荐画法一致，请提交修改意见后调整方案');
  }
}

/** 阶段 4 的两类工作共用决定、冻结和返修规则。 */
const common = {
  stage: 4,
  title: '阶段 4 全局视觉方向',
  description: '审阅视觉风格、核心任务承载方式和配色。可选择选项、填写自定义方向或提交修改意见。',
  fields: { proposalPath: { type: 'string', description: '当前全局视觉方向方案 JSON 的项目相对路径。' } },
  required: ['proposalPath'],
  options: true,
  selectionDetails: {
    schema: { type: 'object', additionalProperties: false, required: ['customDirection'],
      properties: { customDirection: { type: 'string', minLength: 1, maxLength: 2000 } } },
    normalize: normalizeSelectionDetails,
    /** 确认内容与用户实际输入一起绑定到审阅记录。 */
    describe: ({ customDirection }) => `自定义方向：${customDirection}`,
  },
  fileField: 'proposalPath',
  refField: 'reviewRef',
  directory: FOUNDATION_STYLE_REVIEW_DIRECTORY,
  /** 独立工程任务可继续实施，工程回退改变证据根时才重新登记。 */
  reviewRevision: () => 0,
  /** 划分阶段 4 的全局视觉审阅轮次。 */
  variant: () => ({ kind: 'global-style', label: '全局视觉方向方案', optionLabel: '全局视觉方向组合',
    staleScope: '视觉方案、选项预设或审阅轮次' }),
  /** 卡片展示推荐、可选预设以及发起新配色请求所需的项目定位信息。 */
  present: ({ root, workItemPath, ref, variant }) => ({ reviewKind: variant.kind, reviewRef: ref, projectPath: root, workItemPath,
    recommendedId: variant.recommendedId, reason: variant.reason, reasonHtml: renderWorkshopMarkdown(variant.reason),
    presets: variant.presets.map((item) => ({ ...item, descriptionHtml: renderWorkshopMarkdown(item.description) })),
    ...(variant.onlineStyles.length ? { onlineStyles: variant.onlineStyles } : {}),
    referenceResearch: { ...variant.referenceResearch, entries: variant.referenceResearch.entries.map((item) => ({
      ...item, summaryHtml: renderWorkshopMarkdown(item.summary),
    })) },
    ...(variant.presentations && {
      presentationLabel: variant.presentationLabel,
      presentations: variant.presentations.map((item) => ({ ...item, descriptionHtml: renderWorkshopMarkdown(item.description) })),
      recommendedPresentationId: variant.recommendedPresentationId, presentationReason: variant.presentationReason,
      presentationReasonHtml: renderWorkshopMarkdown(variant.presentationReason),
      palettes: variant.palettes.map((item) => ({ ...item, descriptionHtml: renderWorkshopMarkdown(item.description) })),
      recommendedPaletteId: variant.recommendedPaletteId, paletteReason: variant.paletteReason,
      paletteReasonHtml: renderWorkshopMarkdown(variant.paletteReason),
    }),
    ...(variant.customDirectionDraft ? { customDirectionDraft: variant.customDirectionDraft } : {}),
    ...(variant.previewChoice ? { previewChoice: variant.previewChoice } : {}) }),
};

/** 每类预设绑定独立的工具、图集与令牌，避免跨技术栈提交审阅。 */
function styleConfig({ kind, stacks, columns, show, read, submit, ui, tokenDirectory, tokenEnv, stageError }) {
  const config = { ...common, kind, show, read, submit, ui, tokenDirectory, tokenEnv, stageError, columns, rows: 3,
    ...(kind === 'game' && {
      description: '已有参考时直接传 proposalPath。需用户明确来源时才省略 proposalPath，让用户选择关键词搜索或按文档推理。收到选择后再传 proposalPath 只审阅游戏画法。确认后在同一场景探索三种不同的配色、光影和氛围组合。',
      /** 前置选择只用于卡片交接，不签发可提交风格确认的审阅凭据。 */
      beforeProposal: (projectPath, workItemPath) => ({
        projectPath, workItemPath, title: '确认画法 · 参考来源', reviewKind: 'global-style', styleSourceChoice: true,
        decision: 'PENDING', token: randomBytes(24).toString('hex'),
      }),
    }),
    ...(kind === 'game' && { validateSubmission: validateGameSubmission }),
    catalog: new URL(`../../assets/${kind}-style-presets.json`, import.meta.url),
    atlas: new URL(`../../assets/${kind}-style-references.webp`, import.meta.url),
    /** 只有对应技术栈的基础工程能发起本类审阅。 */
    acceptsWork: (work) => work.workItemType === 'FOUNDATION' && stacks.includes(work.stack),
    /** 选择依据绑定当前工作项实际采用的预设目录。 */
    prepare: (context) => prepareProposal(context, config),
  };
  return config;
}

/** 图集按游戏与有界面的非游戏客户端划分，无界面服务沿原工程流程。 */
const configs = [
  styleConfig({
    kind: 'game', stacks: GAME_STACKS, columns: 4, show: SHOW_STAGE4_STYLE_REVIEW, read: 'read_stage4_style_review',
    submit: 'submit_stage4_style_review', ui: STAGE4_STYLE_REVIEW_UI, tokenDirectory: 'stage4-style-review',
    tokenEnv: 'STAGE4_STYLE_REVIEW_TOKENS_DIR', stageError: '当前工作项不处于游戏基础工程的全局视觉阶段',
  }),
  styleConfig({
    kind: 'app', stacks: ['flutter', 'expo', 'esp32', 'taro'], columns: 3, show: SHOW_STAGE4_APP_STYLE_REVIEW,
    read: 'read_stage4_app_style_review', submit: 'submit_stage4_app_style_review', ui: STAGE4_APP_STYLE_REVIEW_UI,
    tokenDirectory: 'stage4-app-style-review', tokenEnv: 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR',
    stageError: '当前工作项不处于非游戏 App 基础工程的全局视觉阶段',
  }),
];

/** 注册展示、只读查询和用户提交工具。 */
export const stage4StyleReviewTools = configs.flatMap(projectReviewTools);

/** 由服务端绑定的卡片区分游戏与应用，恢复结果沿用正常提交的三项选择格式。 */
export function readStage4Submission(token, uri) {
  const config = configs.find(({ ui }) => ui.resourceUri === uri);
  if (!config) throw new WorkflowError('当前卡片不是阶段 4 风格审阅');
  return presentSelection(readProjectReviewSubmission(config, token));
}

/** 展示工具返回对应的资源地址，读写工具只返回决定数据。 */
export function stage4StyleReviewResource(name) {
  return configs.find(({ show }) => show === name)?.ui;
}

/** 每张卡片只嵌入适用的本地图集，客户端沿用相同的网格视图。 */
export function readStage4StyleReviewView(uri) {
  const config = configs.find(({ ui }) => ui.resourceUri === uri);
  if (!config) return null;
  const { atlas, columns, rows, submit } = config;
  return { columns, rows, submitTool: submit, atlasDataUrl: `data:image/webp;base64,${readReferenceAtlas(atlas).toString('base64')}` };
}

/** 复用前序阶段的用户决定、文件身份和轮次检查。 */
export function callStage4StyleReviewTool(repo, name, args, signal) {
  const config = configs.find(({ show, read, submit }) => [show, read, submit].includes(name));
  if (!config) throw new WorkflowError('未知的阶段 4 风格审阅工具');
  const result = callProjectReviewTool(config, repo, name, args, signal);
  return result instanceof Promise ? result.then(presentSelection) : presentSelection(result);
}

/** 游戏直接传递画法 ID，非游戏应用再拆分已确认的三项选择。 */
function presentSelection(result) {
  if (!result.selectedId || !result.presentations) return result;
  const [selectedId, selectedPresentationId, selectedPaletteId] = result.selectedId.split(':');
  return { ...result, selectedId, selectedPresentationId, selectedPaletteId };
}

/** 出稿门禁提供方案数据，卡片渲染专用的 HTML 不进入后续制作契约。 */
function selectedPreset(options, selectedId) {
  const selected = options.find(({ id }) => id === selectedId);
  if (!selected) return undefined;
  const { descriptionHtml, ...preset } = selected;
  return preset;
}

/** 首张全局视觉稿或预览出稿前，核对当前方案与真实卡片决定。 */
export function checkStage4StyleDraft({ repo, workItem, proposalPath }) {
  const work = loadWork(repo, workItem);
  const config = configs.find(({ acceptsWork }) => acceptsWork(work));
  if (!config) throw new WorkflowError('当前基础工程没有全局视觉风格审阅');
  const review = callStage4StyleReviewTool(repo, config.read, { workItemPath: workItem, proposalPath });
  if (review.decision !== 'APPROVED') {
    throw new WorkflowError(config.kind === 'game' ? '当前画法未获确认，请先打开阶段 4 审阅卡片'
      : '当前风格、承载方式和配色未获确认，请先打开阶段 4 审阅卡片');
  }
  return { status: 'PASS', changed: false,
    metadata: { style: review.selectedId === 'custom'
      ? { id: 'custom', label: '自定义方向', description: review.selectionDetails.customDirection }
      : selectedPreset([...review.presets, ...(review.onlineStyles ?? [])], review.selectedId),
    ...(config.kind === 'app' && {
      presentation: selectedPreset(review.presentations, review.selectedPresentationId),
      palette: selectedPreset(review.palettes, review.selectedPaletteId),
    }),
    proposalRef: review.reviewRef, decisionRef: review.decisionRef } };
}
