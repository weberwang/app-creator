import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GAME_STACKS, VERSION } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { callProjectReviewTool, projectReviewTools } from './project-review-card.mjs';
import { validateVisualResearch } from './visual-research.mjs';

/** 阶段 4 风格审阅卡片的工具入口和资源地址。 */
export const SHOW_STAGE4_STYLE_REVIEW = 'show_stage4_style_review';
export const STAGE4_STYLE_REVIEW_UI = { resourceUri: 'ui://app-workshop/stage4-style-review.html' };
const READ = 'read_stage4_style_review';
const COLUMNS = 4;
const ROWS = 3;
const CATALOG = new URL('../../assets/game-style-presets.json', import.meta.url);
/** 只允许卡片读取官方商店的静态图片来源。 */
export const STAGE4_STYLE_IMAGE_ORIGIN = 'https://shared.akamai.steamstatic.com';

/** 参考图的应用编号须与其官方作品页一致。 */
function validReference(item) {
  const app = /^https:\/\/store\.steampowered\.com\/app\/(\d+)\/$/.exec(item.referenceUrl ?? '');
  const image = URL.parse(item.imageUrl ?? '');
  return Boolean(app && image?.origin === STAGE4_STYLE_IMAGE_ORIGIN
    && image.pathname.startsWith(`/store_item_assets/steam/apps/${app[1]}/`)
    && /\.jpg$/i.test(image.pathname) && typeof item.referenceTitle === 'string' && item.referenceTitle.trim());
}

/** 预设及其图片地址一起随目录冻结，目录更新时重新确认。 */
function readCatalog() {
  const source = readFileSync(CATALOG);
  const data = JSON.parse(source);
  if (data?.schemaVersion !== VERSION || !Array.isArray(data.presets) || data.presets.length !== COLUMNS * ROWS
    || data.presets.some((item) => !/^[a-z]+(?:-[a-z]+|-[0-9]+d)*$/.test(item?.id ?? '')
      || typeof item.label !== 'string' || !item.label.trim() || typeof item.description !== 'string' || !item.description.trim()
      || !validReference(item))
    || new Set(data.presets.map(({ id }) => id)).size !== data.presets.length) {
    throw new WorkflowError('阶段 4 游戏风格预设或图片引用无效');
  }
  const presets = data.presets.map(({ id, label, description, referenceTitle, referenceUrl, imageUrl }) => ({
    id, label, description, referenceTitle, referenceUrl, imageUrl,
  }));
  const sha256 = createHash('sha256').update(source).digest('hex');
  return { presets, sha256 };
}

/** 校验与当前基础工程关联的项目调研和预设推荐方案。 */
function prepareProposal({ root, work, text }) {
  let proposal;
  try { proposal = JSON.parse(text); } catch { throw new WorkflowError('全局视觉风格方案必须是有效的 JSON'); }
  if (proposal?.schemaVersion !== VERSION || proposal.workItemId !== work.workItemId
    || proposal.projectId !== work.projectId || proposal.stack !== work.stack) {
    throw new WorkflowError('全局视觉风格方案与当前基础工程身份不一致');
  }
  validateVisualResearch(root, proposal);
  const { presets, sha256 } = readCatalog();
  const { recommendedId, reason } = proposal;
  if (!presets.some(({ id }) => id === recommendedId)) throw new WorkflowError('推荐的视觉风格必须选自预设目录');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 4000) {
    throw new WorkflowError('须提供本次选择该风格的项目理由，最多 4000 字');
  }
  return { recommendedId, reason, options: presets,
    basis: { catalogSha256: sha256, gameProjectSha256: work.gameProjectRef?.sha256 ?? null } };
}

/** 阶段 4 沿用现有工作项和审阅证据，工程状态推进时保留同一批风格决定。 */
const config = {
  stage: 4,
  title: '阶段 4 全局视觉风格',
  description: '展示本次推荐风格和理由，并将全部预设及对应参考图片交用户审阅。',
  show: SHOW_STAGE4_STYLE_REVIEW,
  read: READ,
  submit: 'submit_stage4_style_review',
  ui: STAGE4_STYLE_REVIEW_UI,
  fields: { proposalPath: { type: 'string', description: '当前风格方案 JSON 的项目相对路径。' } },
  required: ['proposalPath'],
  options: true,
  fileField: 'proposalPath',
  refField: 'reviewRef',
  directory: 'stage4-style-reviews',
  tokenDirectory: 'stage4-style-review',
  tokenEnv: 'STAGE4_STYLE_REVIEW_TOKENS_DIR',
  stageError: '当前工作项不处于游戏基础工程的全局视觉阶段',
  /** 只在游戏基础工程中审阅本版全局风格。 */
  acceptsWork: (work) => work.workItemType === 'FOUNDATION' && GAME_STACKS.includes(work.stack),
  /** 独立工程任务可继续实施，工程回退改变证据根时才重新登记。 */
  reviewRevision: () => 0,
  /** 划分阶段 4 的全局视觉审阅轮次。 */
  variant: () => ({ kind: 'global-style', label: '全局视觉风格方案', optionLabel: '全局视觉风格',
    staleScope: '视觉方案、风格预设或审阅轮次' }),
  prepare: prepareProposal,
  /** 卡片展示推荐理由和十二个可选预设，并标注对应的参考作品。 */
  present: ({ ref, variant }) => ({ reviewKind: variant.kind, reviewRef: ref, recommendedId: variant.recommendedId,
    reason: variant.reason, presets: variant.options }),
};

/** 注册展示、只读查询和用户提交工具。 */
export const stage4StyleReviewTools = projectReviewTools(config);

/** 复用前序阶段的用户决定、文件身份和轮次检查。 */
export function callStage4StyleReviewTool(repo, name, args, signal) {
  return callProjectReviewTool(config, repo, name, args, signal);
}

/** 首张全局视觉稿或预览出稿前，核对当前方案与真实卡片决定。 */
export function checkStage4StyleDraft({ repo, workItem, proposalPath }) {
  const review = callStage4StyleReviewTool(repo, READ, { workItemPath: workItem, proposalPath });
  if (review.decision !== 'APPROVED') throw new WorkflowError('当前全局视觉风格未获确认，请先打开阶段 4 风格审阅卡片');
  return { status: 'PASS', changed: false,
    metadata: { style: review.presets.find(({ id }) => id === review.selectedId), proposalRef: review.reviewRef, decisionRef: review.decisionRef } };
}
