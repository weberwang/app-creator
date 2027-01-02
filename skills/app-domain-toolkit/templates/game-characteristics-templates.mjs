/** 四个游戏栈项目文档共用的特点识别、实施与 QA 表格片段。 */
export const GAME_CHARACTERISTICS_TEMPLATE_SECTIONS = Object.freeze({
  'GDD.md': `
## 游戏特点与规则

在 GDD「核心规则与状态」确认每种独立机制及变体，复用同一编号，关联功能用英文逗号分隔，无关联写 -。

| 功能编号 | 功能名称 | 所属系统 | 核心玩法 | 玩家操作 | 关联功能 | 失败条件 | 恢复方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |

按[特点识别](../.agents/skills/app-domain-toolkit/references/game-characteristics.md#identify)只记录本次适用机制；复用已有事实和编号，不增加独立审批或记录文件。未决定的规则和验收预期标为待定。

| 实际特点 | 规则及来源 | 功能/对象 | 关键风险 | 可观察验收预期 |
| --- | --- | --- | --- | --- |

按[无文字直觉式引导](../.agents/skills/app-domain-toolkit/references/ui-game-copy.md#表达选择)描述首个安全尝试、可发现的线索、成败反馈和独立再用的机会。做[文字必要性审查](../.agents/skills/app-domain-toolkit/references/ui-game-copy.md#检查与返修)，仅记录仍需文字的缺口。临时引导按需注明触发与撤除条件。

## 关卡与内容设计

涉及关卡或内容时，按[关卡生产](../.agents/skills/app-domain-toolkit/references/game-content-playtesting.md#levels)记录当前范围，复用既有设计与编号。闯关游戏列出全版目标与依赖，先制作首关和必要的复用能力。首关全部场景经 V4 人工验收并归档后再分批扩关。按[内容分流](../.agents/skills/app-domain-toolkit/references/game-design-exploration.md#implementation-routes)在 V1 分析玩法、场景及每个新关卡，含玩法 UI 与纯数据扩关。首关约束正式关卡批次。V1 仍按首版全量玩法生成 graybox-checklist，跨模块集成每种机制、变体及关键组合，从正常入口实测完整循环。局部验证不可替代，取得工坊试玩确认或明确跳过授权后进入相关 V2。前期只记录内容需求，不逐物件拆图生图。

| 内容/关卡与目标 | 既有机制 | 难度/教学意图 | 完成/失败/检查点/恢复 | 数据来源 | 可观察验收 |
| --- | --- | --- | --- | --- | --- |
`,
  'TDD.md': `
## V1 机制验证与正式组合回归

依据 GDD 规则和[V1 专项验证](../.agents/skills/app-domain-toolkit/references/game-characteristics.md#v1)选择当前功能的实际风险；沿用现有工作项、实施单元与证据，不预填验证结果。正式组合按[变更复验](../.agents/skills/app-domain-toolkit/references/game-characteristics.md#regression)记录受影响范围。

| 特点/规则来源 | 关联工作项/实施单元 | 代码或配置入口 | V1 前置/输入与验证方式 | QA 用例引用 | 正式组合回归范围/证据 |
| --- | --- | --- | --- | --- | --- |

## 内容生产与试玩计划

涉及内容时，按[关卡生产](../.agents/skills/app-domain-toolkit/references/game-content-playtesting.md#levels)、[专项工具选择](../.agents/skills/app-domain-toolkit/references/game-content-playtesting.md#tools)和[人工试玩](../.agents/skills/app-domain-toolkit/references/game-content-playtesting.md#playtest)选择适用检查与任务，复用现有计划和证据。闯关游戏先实现首关的装配入口和必要的制关工具。用同关变式或固定种子复验，不预制后续关卡。依照 V1 确认的方案和[正式生产交接](../.agents/skills/app-domain-toolkit/references/game-design-exploration.md#production-handoff)，按风险安排首件验证并分批替换。现有机器路线的缺口按[工具合同边界](../.agents/skills/app-domain-toolkit/references/game-design-exploration.md#tooling-boundary)保留待定，不伪造工件通过。

| 内容数据/编辑器入口与消费者 | 自动检查及覆盖边界 | 人工试玩任务 | 受影响回归及证据 |
| --- | --- | --- | --- |
`,
  'qa-plan.md': `
## 游戏特点与 QA 用例映射

按[QA 用例映射](../.agents/skills/app-domain-toolkit/references/game-characteristics.md#qa)复用已有编号，仅覆盖适用机制；记录真实运行、未运行和待用户人工确认的结果。变更后的受影响范围按[回归清单](../.agents/skills/app-domain-toolkit/references/game-characteristics.md#regression)复验。

| 用例/特点及规则来源 | 前置状态/输入 | 可观察预期 | 阶段/功能对象 | 实际结果/证据 | 用户人工确认 | 变更复验范围 |
| --- | --- | --- | --- | --- | --- | --- |

## 人工试玩与调参闭环

按[文字必要性审查](../.agents/skills/app-domain-toolkit/references/ui-game-copy.md#检查与返修)记录首次行动、是否依赖说明及能否独立再用。对已设计的临时引导，复测正常操作不触发、长时间无有效操作才出现、完成或离开即撤。终验复查正式画面空间与无障碍，人工结论单列。

涉及人工试玩或调参时，按[试玩与调参](../.agents/skills/app-domain-toolkit/references/game-content-playtesting.md#playtest)复用现有记录，分别填写观察、体验反馈和调整假设；空间与必要功能验证后按[联合单次审查](../.agents/skills/app-domain-toolkit/references/game-design-exploration.md#review)交用户修改或确认，尚未取得的结论保持未确认，不自动复审。首关试玩覆盖适用的完成、失败、重试、读档和换场。首关验收后，扩关时再验证跨关解锁、进度传递和难度衔接。

| 试玩版本/条件/任务 | 客观观察及原始证据 | 体验反馈 | 调整假设/参数版本 | 复验结果 | 未确认项 |
| --- | --- | --- | --- | --- | --- |
`,
});
