import { callStage2ReviewTool, SHOW_STAGE2_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { confirmExpansion, confirmIdeas } from './product-expansion-fixture.mjs';

/** 阶段 2 的每项确认都对应产品文档中的实际章节。 */
const gddSections = [
  ['gdd-positioning', '产品定位与体验目标'],
  ['gdd-game-loop', '完整游戏循环'],
  ['gdd-rules', '核心规则与状态'],
  ['gdd-progression', '内容与进程'],
  ['gdd-experience', '体验表达'],
  ['gdd-release-scope', '首版范围与产品决定'],
  ['gdd-playtest-acceptance', '试玩证据与验收'],
  ['gdd-release-scope', '持续游玩设计'],
];

/** 测试固定预期三组，避免按运行时代码动态生成分组掩盖遗漏。 */
export const gddGroups = ['gdd-positioning', 'gdd-game-loop', 'gdd-release-scope'];

/** 推荐理由写在正文中，两个候选只描述玩家要做的不同操作。 */
export const miningQuestion = [
  '推荐逐次采矿，每次点击都能看到入库数量变化，新玩家更容易学会操作。',
  '', '### 单选：核心玩法 · 采矿', '- 逐次采矿，点击一次采一块矿石（推荐）', '- 蓄力开采，按住后找准时机松开',
].join('\n');

/** 采矿原型按次计数，模拟用户明确选择与该原型对应的玩法。 */
export const miningChoice = { choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] };

/** 显式模拟用户确认单语，避免用服务端推荐项替代用户选择。 */
export const chineseOnly = { languages: ['zh-CN'], defaultLanguage: 'zh-CN', allowLanguageSwitch: false };
/** 游戏测试显式选择横屏，非游戏继续只提交语言。 */
export const landscapeGame = { ...chineseOnly, orientation: 'landscape' };

/** 非游戏 PRD 八章仍须齐全，确认时按三个分组处理。 */
export const prdSections = [
  ['prd-positioning', '产品定位与用户目标'], ['prd-user-journey', '完整用户流程'],
  ['prd-rules', '核心规则与状态'], ['prd-capabilities', '功能与依赖'],
  ['prd-experience', '体验表达'], ['prd-release-scope', '首版范围与产品决定'],
  ['prd-acceptance', '验证证据与验收'],
];

/** 自包含的可操作原型，覆盖行动、结算与重开。 */
export const prototypeHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>采矿原型</title></head>
<body><p id="status">准备出发</p><button id="mine">采矿</button><button id="settle">结算</button><button id="restart">重开</button>
<script>
let count = 0;
document.getElementById('mine').onclick = () => { count += 1; document.getElementById('status').textContent = '已采矿 ' + count; };
document.getElementById('settle').onclick = () => { document.getElementById('status').textContent = '结算 ' + count; };
document.getElementById('restart').onclick = () => { count = 0; document.getElementById('status').textContent = '准备出发'; };
</script></body></html>`;

/** 产品定稿按本轮用户选择填写。广告案例只启用一种，另两种保留有依据的决定。 */
export function scopeFixture(mode = 'none') {
  const rows = {
    none: '本版暂无商业化 | 全程免费完成主任务，已有权益继续有效',
    iap: '内购 | 基础结果免费可取，已购额外额度继续有效',
    'paid-download': '付费下载 | 商店已购用户可完成全部任务，重装后恢复资格',
    ads: '广告 | 基础结果免费可取，未观看时仍能继续',
    hybrid: '混合 | 免费保存，广告和购买各提供额外额度，不重复抵扣',
  };
  /** 机会编号和负责模块与模块方案测试使用同一事实。 */
  const extra = '| 首版 Web | extra | 完成任务取回结果后 | 一次额外额度 | 激励视频 | 采用 | result | 主动领取不影响基础结果 | |';
  const opportunities = {
    ads: extra,
    hybrid: extra,
    iap: '| 首版 Web | quota | 基础额度用完后 | 追加任务额度 | 内购 | 采用 | result | 满足额外需求，基础结果可取 | |',
    'paid-download': '| 首版 Web | access | 购买后重新安装 | 恢复全部任务使用权 | 付费下载 | 采用 | access | 商店核验已购资格，避免重复购买 | |',
  };
  return ['| 版本与渠道 | 本版模式 | 免费或已购承诺 |', '| --- | --- | --- |', `| 首版 Web | ${rows[mode]} |`,
    ...(['ads', 'hybrid'].includes(mode) ? [
      '', '| 版本与渠道 | 形式 | 处理状态 | 选择依据与不打断的任务 | 复核条件或对应模块 |',
      '| --- | --- | --- | --- | --- |',
      '| 首版 Web | 激励视频 | 本版模拟 | 结果可取后主动选择 | 结算 |',
      '| 首版 Web | 插页 | 暂缓 | 连续操作期间没有间隙 | 新增独立任务结束页后复核 |',
      '| 首版 Web | Banner 横幅 | 不适用 | 没有独立展示空间 | - |',
    ] : []),
    ...(mode !== 'none' ? [
      '', '| 版本与渠道 | 机会编号 | 用户场景 | 额外价值 | 形式 | 处理决定 | 负责模块 | 取舍依据 | 复核条件 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |', opportunities[mode],
    ] : [])].join('\n');
}

/** 构造包含全部必要章节的产品定义。 */
export function gddText(changed = '', mode = 'none') {
  return ['# 产品定义', ...gddSections.flatMap(([kind, title]) => [
    '', `## ${title}`, ...(title === '体验表达' ? ['视角豁免：固定平面｜仅点击固定采矿面板，无场景移动。'] : []),
    kind === 'gdd-rules' && changed ? changed : `${title}的具体方案。`,
    ...(kind === 'gdd-positioning' ? ['', miningQuestion] : []),
    ...(title === '首版范围与产品决定' ? ['', scopeFixture(mode)] : []),
    ...(kind === 'gdd-progression' ? ['', '| 内容类别 | 本版规模 | 解锁条件 |', '| --- | --- | --- |', '| 矿区 | 至少2 | 首个默认开放，采矿后解锁第二个 |'] : []),
  ])].join('\n');
}

/** 首批只锁定第一个矿区，其他内容由玩家验收首批后再规划。 */
export const miningPlan = [
  '## 模块规划', '采矿模块负责矿区开采，首版优先制作。', '',
  '## 内容扩展规划', '| 负责模块 | 内容类别 | 首批内容编号 | 扩展方式 | 首批验收用例 |',
  '| --- | --- | --- | --- | --- |',
  '| 采矿模块 | 矿区 | mine1 | 配置 | collect |',
].join('\n');

/** 通过真实卡片按顺序获取各组独立的用户确认。 */
export async function approveGdd(repo, workItemPath, briefPath, ideas) {
  const work = loadWork(repo, workItemPath);
  if (!listProjectWorkshopReviewResults(repo, workItemPath, work)
    .some((row) => row.kind === 'monetization' && row.monetizationCurrent)) {
    await approveMonetization(repo, workItemPath, 'docs/monetization.md');
  }
  const approvals = {};
  for (const kind of gddGroups) {
    if (kind === 'gdd-game-loop') {
      if (ideas?.length) await confirmIdeas(repo, workItemPath, ideas);
      else await confirmExpansion(repo, workItemPath);
    }
    const card = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath, kind, briefPath });
    // 同一路径原地修订后沿用有效决定，已确认卡不再提交令牌。
    if (card.decision === 'APPROVED') {
      approvals[kind] = card.approval;
      continue;
    }
    const result = await callStage2ReviewTool(repo, 'submit_stage2_review', {
      token: card.token, decision: 'APPROVED', ...(kind === 'gdd-positioning' && miningChoice),
    });
    approvals[kind] = result.approval;
  }
  return approvals;
}

/** 为阶段推进建立真实的盈利模式决定，默认选择本版暂无商业化。 */
export async function approveMonetization(repo, workItemPath, briefPath, selectedId = 'none') {
  const card = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath, kind: 'monetization', briefPath });
  if (card.decision === 'APPROVED' && card.selectedId === selectedId) return card.approval;
  return (await callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: card.token, decision: 'APPROVED', selectedId, ...(card.languageOptions && { selectionDetails: card.displayOptions ? landscapeGame : chineseOnly }),
  })).approval;
}
