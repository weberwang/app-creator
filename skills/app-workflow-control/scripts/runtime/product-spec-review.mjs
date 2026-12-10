import { createHash } from 'node:crypto';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';

/** 末项单独确认，其余各项按章节冻结。 */
export const GDD_SECTION_TITLES = Object.freeze({
  'gdd-positioning': '产品定位与体验目标',
  'gdd-game-loop': '完整游戏循环',
  'gdd-rules': '核心规则与状态',
  'gdd-progression': '内容与进程',
  'gdd-experience': '体验表达',
  'gdd-release-scope': '首版范围与产品决定',
  'gdd-playtest-acceptance': '试玩证据与验收',
});

/** 将持续游玩设计作为整份 GDD 的最后一次确认。 */
export const GDD_FINAL_REVIEW = 'gdd-replayability';

/** 非游戏产品逐项核对用户流程、交付范围和证据。 */
export const PRD_SECTION_TITLES = Object.freeze({
  'prd-positioning': '产品定位与用户目标',
  'prd-user-journey': '完整用户流程',
  'prd-rules': '核心规则与状态',
  'prd-capabilities': '功能与依赖',
  'prd-experience': '体验表达',
  'prd-release-scope': '首版范围与产品决定',
  'prd-acceptance': '验证证据与验收',
});

/** 将用户问题与产品价值作为 PRD 的最后一次确认。 */
export const PRD_FINAL_REVIEW = 'prd-user-value';

/** 审阅类别、卡片名称和 Markdown 标题使用同一份定义。 */
export const PRODUCT_REVIEW_TITLES = Object.freeze({
  ...GDD_SECTION_TITLES, [GDD_FINAL_REVIEW]: '持续游玩设计',
  ...PRD_SECTION_TITLES, [PRD_FINAL_REVIEW]: '用户问题与产品价值',
});

/** 区分按章节冻结的审阅和绑定完整定稿的末项。 */
export function productFinalSections(kind) {
  if (kind === GDD_FINAL_REVIEW) return GDD_SECTION_TITLES;
  if (kind === PRD_FINAL_REVIEW) return PRD_SECTION_TITLES;
}

/** 章节改动只使本项失效，最后一项则绑定整个定稿。 */
export function productReviewSource(kind, text, ref) {
  const title = PRODUCT_REVIEW_TITLES[kind];
  const document = kind.startsWith('gdd-') ? 'GDD' : 'PRD';
  const lines = text.split(/\r?\n/);
  const headings = workshopMarkdownHeadingRanges(text);
  const matches = headings.filter((heading) => heading.tag === 'h2' && heading.title === title);
  if (matches.length !== 1) throw new WorkflowError(`${document} 须包含唯一的二级标题「${title}」`);
  const { start, end } = matches[0];
  const next = headings.find((heading) => heading.start > start)?.start ?? lines.length;
  if (!lines.slice(end, next).join('\n').trim()) throw new WorkflowError(`${document} 的「${title}」须填写实际内容`);
  const section = lines.slice(start, next).join('\n').trimEnd();
  if (productFinalSections(kind)) return { ref, text: section };
  return { ref: { path: ref.path, sha256: createHash('sha256').update(section).digest('hex') }, text: section };
}
