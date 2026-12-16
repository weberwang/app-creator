import { callStage2ReviewTool, SHOW_STAGE2_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { listProjectWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';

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

/** 构造包含全部必要章节的产品定义。 */
export function gddText(changed = '') {
  return ['# 产品定义', ...gddSections.flatMap(([kind, title]) => [
    '', `## ${title}`, kind === 'gdd-rules' && changed ? changed : `${title}的具体方案。`,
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
export async function approveGdd(repo, workItemPath, briefPath) {
  const work = loadWork(repo, workItemPath);
  if (!listProjectWorkshopReviewResults(repo, workItemPath, work)
    .some((row) => row.kind === 'monetization' && row.monetizationCurrent)) {
    await approveMonetization(repo, workItemPath, 'docs/monetization.md');
  }
  const approvals = {};
  for (const kind of gddGroups) {
    const card = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath, kind, briefPath });
    const result = await callStage2ReviewTool(repo, 'submit_stage2_review', { token: card.token, decision: 'APPROVED' });
    approvals[kind] = result.approval;
  }
  return approvals;
}

/** 为阶段推进建立真实的盈利模式决定，默认选择本版暂无商业化。 */
export async function approveMonetization(repo, workItemPath, briefPath, selectedId = 'none') {
  const card = await callStage2ReviewTool(repo, SHOW_STAGE2_REVIEW, { workItemPath, kind: 'monetization', briefPath });
  if (card.decision === 'APPROVED' && card.selectedId === selectedId) return card.approval;
  return (await callStage2ReviewTool(repo, 'submit_stage2_review', { token: card.token, decision: 'APPROVED', selectedId })).approval;
}
