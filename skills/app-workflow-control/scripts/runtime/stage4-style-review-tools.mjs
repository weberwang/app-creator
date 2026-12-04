import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GAME_STACKS, VERSION } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { callProjectReviewTool, projectReviewTools } from './project-review-card.mjs';
import { prepareStage4Palettes } from './stage4-palette-presets.mjs';
import { validateVisualResearch } from './visual-research.mjs';
import { loadWork } from './workflow.mjs';

/** 游戏和非游戏 App 共用卡片界面，分别绑定各自的工具和本地图集。 */
export const SHOW_STAGE4_STYLE_REVIEW = 'show_stage4_style_review';
export const STAGE4_STYLE_REVIEW_UI = { resourceUri: 'ui://app-workshop/stage4-style-review.html' };
export const SHOW_STAGE4_APP_STYLE_REVIEW = 'show_stage4_app_style_review';
export const STAGE4_APP_STYLE_REVIEW_UI = { resourceUri: 'ui://app-workshop/stage4-app-style-review.html' };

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

/** 校验与当前基础工程关联的项目调研和预设推荐方案。 */
function prepareProposal({ root, work, text }, config) {
  let proposal;
  try { proposal = JSON.parse(text); } catch { throw new WorkflowError('全局视觉风格方案必须是有效的 JSON'); }
  if (proposal?.schemaVersion !== VERSION || proposal.workItemId !== work.workItemId
    || proposal.projectId !== work.projectId || proposal.stack !== work.stack) {
    throw new WorkflowError('全局视觉风格方案与当前基础工程身份不一致');
  }
  validateVisualResearch(root, proposal);
  const { presets, sha256 } = readCatalog(config);
  const { recommendedId, reason } = proposal;
  if (!presets.some(({ id }) => id === recommendedId)) throw new WorkflowError('推荐的视觉风格必须选自预设目录');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 4000) {
    throw new WorkflowError('须提供本次选择该风格的项目理由，最多 4000 字');
  }
  const { paletteCatalogSha256, ...paletteReview } = prepareStage4Palettes(config.kind, presets, proposal);
  // 按一次确认登记风格与配色组合，沿用现有审阅锁和单次结案约束。
  const options = presets.flatMap((style) => paletteReview.palettes
    .filter(({ styleId }) => !styleId || styleId === style.id)
    .map((palette) => ({ id: `${style.id}:${palette.id}`, label: `${style.label} / ${palette.label}` })));
  return { recommendedId, reason, presets, options, ...paletteReview,
    basis: { catalogSha256: sha256, paletteCatalogSha256, gameProjectSha256: work.gameProjectRef?.sha256 ?? null } };
}

/** 阶段 4 的两类工作共用决定、冻结和返修规则。 */
const common = {
  stage: 4,
  title: '阶段 4 全局视觉风格与配色',
  description: '展示推荐的风格与配色、理由、预设和参考预览，供用户选择并确认。',
  fields: { proposalPath: { type: 'string', description: '当前风格与配色方案 JSON 的项目相对路径。' } },
  required: ['proposalPath'],
  options: true,
  fileField: 'proposalPath',
  refField: 'reviewRef',
  directory: 'stage4-style-reviews',
  /** 独立工程任务可继续实施，工程回退改变证据根时才重新登记。 */
  reviewRevision: () => 0,
  /** 划分阶段 4 的全局视觉审阅轮次。 */
  variant: () => ({ kind: 'global-style', label: '全局视觉风格与配色方案', optionLabel: '全局视觉风格与配色组合',
    staleScope: '视觉方案、风格及配色预设或审阅轮次' }),
  /** 卡片展示推荐、可选预设以及发起新配色请求所需的项目定位信息。 */
  present: ({ root, workItemPath, ref, variant }) => ({ reviewKind: variant.kind, reviewRef: ref, projectPath: root, workItemPath,
    recommendedId: variant.recommendedId, reason: variant.reason, presets: variant.presets, palettes: variant.palettes,
    recommendedPaletteId: variant.recommendedPaletteId, paletteReason: variant.paletteReason,
    ...(variant.previewChoice ? { previewChoice: variant.previewChoice } : {}) }),
};

/** 每类预设绑定独立的工具、图集与令牌，避免跨技术栈提交审阅。 */
function styleConfig({ kind, stacks, columns, show, read, submit, ui, tokenDirectory, tokenEnv, stageError }) {
  const config = { ...common, kind, show, read, submit, ui, tokenDirectory, tokenEnv, stageError, columns, rows: 3,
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
    kind: 'app', stacks: ['flutter', 'expo', 'esp32'], columns: 3, show: SHOW_STAGE4_APP_STYLE_REVIEW,
    read: 'read_stage4_app_style_review', submit: 'submit_stage4_app_style_review', ui: STAGE4_APP_STYLE_REVIEW_UI,
    tokenDirectory: 'stage4-app-style-review', tokenEnv: 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR',
    stageError: '当前工作项不处于非游戏 App 基础工程的全局视觉阶段',
  }),
];

/** 注册展示、只读查询和用户提交工具。 */
export const stage4StyleReviewTools = configs.flatMap(projectReviewTools);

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

/** 卡片和出稿门禁分别消费已选风格与配色，确认记录仍绑定原子组合。 */
function presentSelection(result) {
  if (!result.selectedId) return result;
  const [selectedId, selectedPaletteId] = result.selectedId.split(':');
  return { ...result, selectedId, selectedPaletteId };
}

/** 首张全局视觉稿或预览出稿前，核对当前方案与真实卡片决定。 */
export function checkStage4StyleDraft({ repo, workItem, proposalPath }) {
  const work = loadWork(repo, workItem);
  const config = configs.find(({ acceptsWork }) => acceptsWork(work));
  if (!config) throw new WorkflowError('当前基础工程没有全局视觉风格审阅');
  const review = callStage4StyleReviewTool(repo, config.read, { workItemPath: workItem, proposalPath });
  if (review.decision !== 'APPROVED') throw new WorkflowError('当前全局视觉风格与配色未获确认，请先打开阶段 4 审阅卡片');
  return { status: 'PASS', changed: false,
    metadata: { style: review.presets.find(({ id }) => id === review.selectedId),
      palette: review.palettes.find(({ id }) => id === review.selectedPaletteId), proposalRef: review.reviewRef, decisionRef: review.decisionRef } };
}
