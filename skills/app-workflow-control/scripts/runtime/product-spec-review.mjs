import { createHash } from 'node:crypto';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';

/** 每组共用一次人工决定，标题列表规定卡片展示顺序及参与摘要的原始章节。 */
const reviewGroups = {
  'gdd-positioning': ['产品方案', ['产品定位与体验目标', '体验表达']],
  'gdd-game-loop': ['核心玩法与流程', ['完整游戏循环', '核心规则与状态']],
  'gdd-release-scope': ['交付范围与验收', ['首版范围与产品决定', '试玩证据与验收']],
  'gdd-replayability': ['成长与持续游玩', ['内容与进程', '持续游玩设计']],
  'prd-positioning': ['产品方案', ['产品定位与用户目标', '用户问题与产品价值', '体验表达']],
  'prd-user-journey': ['用户流程与功能设计', ['完整用户流程', '核心规则与状态', '功能与依赖']],
  'prd-release-scope': ['交付范围与验收', ['首版范围与产品决定', '验证证据与验收']],
};

/** 游戏与非游戏各有一个冻结整份产品文档的最终分组。 */
export const GDD_FINAL_REVIEW = 'gdd-replayability';
export const PRD_FINAL_REVIEW = 'prd-release-scope';
export const PRODUCT_REVIEW_TITLES = Object.freeze(Object.fromEntries(
  Object.entries(reviewGroups).map(([kind, [title]]) => [kind, title]),
));

/** 最后一组只引用本项目类型的前置决定，顺序与活动表投影一致。 */
export function productFinalSections(kind) {
  if (kind !== GDD_FINAL_REVIEW && kind !== PRD_FINAL_REVIEW) return;
  return Object.fromEntries(Object.entries(PRODUCT_REVIEW_TITLES)
    .filter(([key]) => key.startsWith(kind.slice(0, 4)) && key !== kind));
}

/** 按原始 Markdown 二级标题定位正文，不让重复、缺失或空的章节随其他成员一起过审。 */
export function productReviewSource(kind, text, ref) {
  const document = kind.startsWith('gdd-') ? 'GDD' : 'PRD';
  const lines = text.split(/\r?\n/);
  const headings = workshopMarkdownHeadingRanges(text);
  const sections = reviewGroups[kind][1].map((title) => {
    const matches = headings.filter((heading) => heading.tag === 'h2' && heading.title === title);
    if (matches.length !== 1) throw new WorkflowError(`${document} 须包含唯一的二级标题「${title}」`);
    const { start, end } = matches[0];
    const next = headings.find((heading) => heading.start > start)?.start ?? lines.length;
    if (!lines.slice(end, next).join('\n').trim()) throw new WorkflowError(`${document} 的「${title}」须填写实际内容`);
    return lines.slice(start, next).join('\n').trimEnd();
  });
  // 分组摘要包含各章边界，其他组独立改稿时不用重审本组。末组仍绑定全文字节。
  const groupRef = productFinalSections(kind) ? ref
    : { path: ref.path, sha256: createHash('sha256').update(JSON.stringify(sections)).digest('hex') };
  return { ref: groupRef, text: sections.join('\n\n') };
}
