import { createHash } from 'node:crypto';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';

/** 阶段 2 只确定本版承诺，避免在具体模块设计前固定收费流程。 */
const monetizationScope = {
  iap: '内购明确免费体验与增值权益的边界，保障已购权益。',
  ads: '广告明确不受广告阻断的核心体验，区分初期模拟与后续真实接入。',
  hybrid: '混合模式区分内购和广告的价值范围，明确免费体验及已购权益保障。',
  'paid-download': '付费下载明确商店购买覆盖的使用范围，已购内容不重复收费。',
  none: '本版暂无商业化，确认免费路径可达承诺结果，不增加收费或广告依赖。',
};

/** 供审阅回读与续作共用，按正式选择出题，不从推荐文案猜测用户决定。 */
export function monetizationDesignInstruction(selectedId) {
  if (!Object.hasOwn(monetizationScope, selectedId)) throw new WorkflowError('缺少有效的盈利模式决定');
  return '阶段 2 只在 GDD 或 PRD 记录本版盈利模式、适用范围和体验保障。' + monetizationScope[selectedId]
    + (selectedId === 'none' ? '' : '具体触发点和盈利功能点留到阶段 5 V1 结合各模块设计。');
}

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

/** 两种已冻结记录共用标题和正文边界检查，任何缺失、重复或空章均拒绝。 */
function sectionTexts(kind, text, titles) {
  const document = kind.startsWith('gdd-') ? 'GDD' : 'PRD';
  const lines = text.split(/\r?\n/);
  const headings = workshopMarkdownHeadingRanges(text);
  return titles.map((title) => {
    const matches = headings.filter((heading) => heading.tag === 'h2' && heading.title === title);
    if (matches.length !== 1) throw new WorkflowError(`${document} 须包含唯一的二级标题「${title}」`);
    const { start, end } = matches[0];
    const next = headings.find((heading) => heading.start > start)?.start ?? lines.length;
    if (!lines.slice(end, next).join('\n').trim()) throw new WorkflowError(`${document} 的「${title}」须填写实际内容`);
    return lines.slice(start, next).join('\n').trimEnd();
  });
}

/** 迁移时仅复核已封存的逐章决定，保留章节原字节与末项全文绑定，不签发新决定。 */
export function frozenChapterRef(kind, title, text, ref) {
  const [section] = sectionTexts(kind, text, [title]);
  return kind === GDD_FINAL_REVIEW ? ref : { path: ref.path, sha256: createHash('sha256').update(section).digest('hex') };
}

/** 新送审始终按分组摘要绑定各章边界，末组绑定全文字节。 */
export function productReviewSource(kind, text, ref) {
  const sections = sectionTexts(kind, text, reviewGroups[kind][1]);
  const groupRef = productFinalSections(kind) ? ref
    : { path: ref.path, sha256: createHash('sha256').update(JSON.stringify(sections)).digest('hex') };
  return { ref: groupRef, text: sections.join('\n\n') };
}
