import { ideaSection } from './product-idea-document.mjs';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';
import { gameContentInventory } from './game-content-plan.mjs';
import { readMonetizationScope } from './monetization-scope.mjs';
import { gameDisplay } from './stage2-languages.mjs';

/** 阶段 2 明确产品承诺和机会取舍，具体交互留给负责模块。 */
const monetizationScope = {
  iap: '内购明确免费体验与消耗品、永久功能或订阅等增值权益的边界，保障已购权益。',
  ads: '广告明确不受广告阻断的核心体验，区分初期模拟与后续真实接入。',
  hybrid: '混合模式区分内购和广告的价值范围，明确免费体验及已购权益保障、能否合用和去广告的覆盖范围。承诺移除全部广告时也要说明自愿激励的替代权益。',
  'paid-download': '付费下载明确商店购买覆盖的使用范围和换设备后的核验来源，已购内容不重复收费。',
  none: '本版暂无商业化，确认免费路径可达承诺结果，兑现既有权益，不增加收费或广告依赖。',
};

/** 供审阅回读与续作共用，按正式选择出题，不从推荐文案猜测用户决定。 */
export function monetizationDesignInstruction(selectedId, languages) {
  if (!Object.hasOwn(monetizationScope, selectedId)) throw new WorkflowError('缺少有效的盈利模式决定');
  return '阶段 2 在 GDD 或 PRD 记录本版盈利模式、适用范围和体验保障。' + monetizationScope[selectedId]
    + '按 skills/app-domain-toolkit/references/monetization.md#product-scope 在「首版范围与产品决定」逐渠道填写本版模式与免费或已购承诺。'
    + (['ads', 'hybrid'].includes(selectedId) ? '含广告的渠道分别评估激励视频、插页和 Banner 横幅，标明本版模拟、本版真实接入、暂缓或不适用及依据。暂缓写复核条件，不要求全部启用。' : '')
    + (selectedId === 'none' ? '免填盈利机会清单，不得采用盈利机会。'
      : '逐渠道沿用户流程主动评估盈利机会，清单写明机会编号、用户场景、额外价值、形式和取舍依据。'
        + '采用时写负责模块的稳定标识（视觉 objectId 或非视觉 workItemId），暂缓写复核条件，没有合适机会时写不适用及原因。'
        + (['ads', 'hybrid'].includes(selectedId) ? '每种启用的广告形式至少对应一个采用的机会。' : '')
        + '入口细节留到阶段 5 V1，由负责模块按机会编号设计触发点和盈利功能点。')
    + (languages?.orientation ? `游戏屏幕朝向与设计分辨率已确认（${gameDisplay(languages.orientation).label}），将该设置写入 GDD 和技术方案，原型和后续出图沿用该方向。` : '')
    + (languages ? `将已确认的项目设置 ${JSON.stringify(languages)} 写入项目配置及「首版范围与产品决定」，逐语言核对文案、字体和布局。`
      + `按设备语言初始化，未匹配时使用 ${languages.defaultLanguage}。`
      + (languages.allowLanguageSwitch
        ? '在设置中加入语言切换，缺少设置入口时补齐。列出跟随系统及各支持语言，切换即时生效，重启优先恢复有效手选，改回跟随系统时清除偏好。纳入功能设计、模块计划和验收。'
        : '仅自动匹配，不读取手动偏好，不添加语言切换入口。') : '');
}

/** 只读末组的范围章，验收说明、内容规模与其他章节的示例不能替代本版决定。 */
export function productMonetizationScope(kind, text, selectedId) {
  const [section] = sectionTexts(kind, text, ['首版范围与产品决定']);
  return readMonetizationScope(section, selectedId);
}

/** 每组共用一次人工决定，标题列表规定卡片展示顺序及使用的原始章节。 */
const reviewGroups = {
  'gdd-positioning': ['产品方案', ['产品定位与体验目标', '体验表达']],
  'gdd-game-loop': ['核心玩法与流程', ['完整游戏循环', '核心规则与状态']],
  'gdd-release-scope': ['版本范围、成长与验收', ['内容与进程', '持续游玩设计', '首版范围与产品决定', '试玩证据与验收']],
  'prd-positioning': ['产品方案', ['产品定位与用户目标', '用户问题与产品价值', '体验表达']],
  'prd-user-journey': ['用户流程与功能设计', ['完整用户流程', '核心规则与状态', '功能与依赖']],
  'prd-release-scope': ['交付范围与验收', ['首版范围与产品决定', '验证证据与验收']],
};

/** 游戏与非游戏各有一个冻结整份产品文档的最终分组。 */
export const GDD_FINAL_REVIEW = 'gdd-release-scope';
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
    // 盈利范围下可按渠道写三级小节，完整范围仍由下一个同级章划界。
    const next = headings.find(heading => heading.start > start
      && (title !== '首版范围与产品决定' || ['h1', 'h2'].includes(heading.tag)))?.start ?? lines.length;
    if (!lines.slice(end, next).join('\n').trim()) throw new WorkflowError(`${document} 的「${title}」须填写实际内容`);
    return lines.slice(start, next).join('\n').trimEnd();
  });
}

/** 基础工程只排除模块内部规则和成长细节。保留所有其他章节、范围、技术依赖和正式内容清单。 */
export function foundationProductFacts(kind, text) {
  const game = kind === GDD_FINAL_REVIEW;
  const local = new Set(game ? ['核心规则与状态', '内容与进程', '持续游玩设计'] : ['核心规则与状态']);
  const lines = text.split(/\r?\n/);
  const headings = workshopMarkdownHeadingRanges(text, true);
  // 只移除明确分组的正文。保留子标题及未分类章节，避免把公共能力清单误作局部参数。
  for (let index = headings.length - 1; index >= 0; index--) {
    const entry = headings[index];
    if (entry.tag !== 'h2' || !local.has(entry.title)) continue;
    const end = headings[index + 1]?.start ?? lines.length;
    // 公共契约有时也写在玩法章节。显式提及接入、共享数据或工程契约时保留整段，连同后续字段表一起比较。
    const body = lines.slice(entry.end, end).join('\n');
    if (/支付|内购|广告接入|存档|共享数据|全局实体|全局数据|数据结构|数据库|公共接口|公共服务|基础工程|全局视觉|架构|\b(?:SDK|API|IAP|schema)\b/iu.test(body)) continue;
    lines.splice(entry.end, end - entry.end);
  }
  const inventory = game ? [...productReviewSource(kind, text).inventory] : undefined;
  return { document: lines.join('\n'), inventory };
}

/** 只有定位卡明确展示的固定平面说明可免除相机选择。只接纳正文首行，避免示例、引用和代码块意外豁免。 */
export function gameCameraExemption(text) {
  const [section] = sectionTexts('gdd-positioning', text, ['体验表达']);
  const first = section.split(/\r?\n/).slice(1).find(line => line.trim());
  const reason = first?.match(/^视角豁免：固定平面｜(.+)$/u)?.[1].trim();
  if (first?.startsWith('视角豁免') && (!reason || /^(?:无|待定|暂无|不适用|[-—]+)$/u.test(reason))) {
    throw new WorkflowError('固定平面游戏请在「体验表达」正文首行写明「视角豁免：固定平面｜具体原因」');
  }
  return reason;
}

/** 新送审始终按章节标题提取各组，末组关联完整路径。 */
export function productReviewSource(kind, text, ref) {
  const titles = reviewGroups[kind][1];
  const sections = sectionTexts(kind, text, titles);
  // 创意与核心规则同组展示、签署和复验。定位只覆盖原章节，后续加入创意不会撤销定位。
  if (kind === 'gdd-game-loop' || kind === 'prd-user-journey') {
    const ideas = ideaSection(text);
    if (ideas) sections.push(ideas);
  }
  // 只解析合并卡中「内容与进程」的表格，避免把验收示例误作本版承诺。
  const inventory = kind === GDD_FINAL_REVIEW ? gameContentInventory(sections[titles.indexOf('内容与进程')]) : undefined;
  const groupRef = ref;
  return { ref: groupRef, text: sections.join('\n\n'), inventory };
}
