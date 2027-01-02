---
name: app-product-planning
description: "为游戏、应用或服务器制定产品与服务范围，或为既有规格与功能编写有边界的增量需求和验收条件。"
---

# 产品与游戏需求

Cocos 按 `app-stack-cocos/references/resource-policy.md` 确认内容规模与生命周期。

阶段 5 按[模块深度设计](../app-domain-toolkit/references/module-design/overview.md)从粗略目标主动补全隐含机制、表现与边界，递归追踪消费者。先给出有依据的推荐方案，重大取舍集中送审。

按岗位选读[游戏策划](references/roles/game_designer.md)、[叙事设计师](references/roles/narrative_designer.md)、[产品策划](references/roles/product_planner.md)。

游戏按[特点识别](../app-domain-toolkit/references/game-characteristics.md#identify)、[玩法探索](../app-domain-toolkit/references/game-design-exploration.md#explore)选择[关卡](../app-domain-toolkit/references/game-content-playtesting.md#levels)和[音效](../app-audio/references/sfx-production.md#design)要求。客户端涉及[应用音频](../app-domain-toolkit/references/app-audio.md)或[渠道接入](../app-release/references/channel-platform-integration.md)时写清范围与限制。

独立委派时，游戏玩法、系统和数值交给 `game_designer`，应用、设备 GUI 和无界面服务的产品需求交给 `product_planner`。游戏数值按[游戏数值平衡](../app-game-balance/SKILL.md)深化，叙事、任务对白或分支可单独交给 `narrative_designer`。主代理协调决策、文件归属和验收，缺角色沿宿主流程处理。

多区域场景或多状态、多步骤用户流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)明确实际总范围、可验证路径、关键状态与步骤、异常及本批边界；只澄清影响目标、范围或体验的取舍，不按状态或步骤机械拆项。

先区分新产品探索、既有产品/GDD增量策划和用户明确要求的市场验证，再形成匹配范围的设计与验收。尊重已确认的设计事实，不默认把普通策划变成MVP商业实验。

首次设计、新增或重做核心玩法，按[玩法推导](references/task-details.md#gameplay-design)同卡给 2～3 案选一。其他设计按[默认推荐稿](../app-creator-workflow/references/workflow.md#game-recommended-design)说明依据和假设。

阶段 1–2 可按[移动产品参考](../app-creator-workflow/references/local-mobile-patterns.md#product-and-module)推荐首启体验。阶段 2 确认盈利模式，将[范围、广告形式与盈利机会](../app-domain-toolkit/references/monetization.md#product-scope)逐渠道写入 GDD 或 PRD。V1 [按模块筛选机会](../app-creator-workflow/references/domain-production.md#feature-monetization-impact)，按[点位和控件模板](../app-workflow-control/references/monetization-placements.md)落实采用项，适用时参考付费墙。复用有效资料，市场和竞品结论须有调研依据。

使用持续维护的产品规格作为版本范围依据，以需求编号关联用户／玩家路径、业务规则、依赖、状态结果和验收。规格规划了首批可用版本就按该范围实施，规划完整版本就按完整范围实施，后续版本同样以实际规划为准。需求或版本变化先更新规格与受影响的验收，再推进实现。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、格式及授权边界。

游戏先按[无文字直觉式引导](../app-domain-toolkit/references/ui-game-copy.md#表达选择)设计首轮。阶段 2 按[最小充分信息表达](../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)明确用户所需信息、操作、条件及后果。无界面服务仅核对调用方、接口、数据、任务、错误合同与验收。

首次全局视觉设计或生成方向候选前，必须按[通用分析的统一执行要求](../app-creator-workflow/references/professional-conventions.md#product-market-research)完成市场、竞品、受众与参考分析，并交接设计依据；仅制作设计稿时也须完成。已有有效结论经来源时效与本批适用性核对后直接复用，只补查缺失或变化部分；局部视觉增量沿用同一要求，不能将参考分析视为可选。市场实验仍按用户明确范围执行。

目标包含商店或游戏平台展示时，按[商店文案与展示素材制作](../app-release/references/store-marketing-assets.md#平台要求与卖点依据)复用现有调研，提前确定目标平台、语言和真实卖点，并按实际槽位起草商店文案、封面构图、截图顺序及视频分镜。正式画面在相关功能和显示稳定后采集。

## 输入

按[策划输入核对](references/task-details.md#策划输入核对)核对用户目标、既有规格、受影响范围与未决取舍。

<a id="essential-elements-and-atmosphere"></a>
## 必要元素设计与氛围设计

新产品定义、主题内容扩展或核心体验改版时，在收敛本批范围前按以下顺序发散。已有规格只推演受影响的路径，已有设计决定直接复用。

按[必要元素与氛围推演](references/task-details.md#必要元素与氛围推演)先确认完成主任务必需的对象、状态和反馈，再根据场景补充氛围细节，分别说明验证依据。

<a id="planning-creative-exploration"></a>
## 创意探索与取舍

阶段 2 定位确认后、视角和核心流程前，按[创意拓展](../app-workflow-control/references/product-expansion.md)处理用户想法或自由发挥请求，可勾选确认或跳过。已选创意写入 GDD／PRD，AI 判断哪些融入核心流程并在原型验证。

局部增量沿关键路径、相邻场景、不同角色与边界寻找可复用组合。游戏看策略深度、节奏、反馈与重复游玩，应用看任务效率、理解成本、协作与恢复。写清场景、收益、最小实现、复用能力、关键依赖、成本、风险与验证。区分事实、判断和假设，说明推荐依据。授权范围内可逆且低成本的改进可纳入当轮方案。影响范围、成本、依赖、关键规则或体验时，保留原稿对照，由主代理协调取舍。

## 共用操作步骤

按[策划与验收步骤](references/task-details.md#策划与验收步骤)选择新产品或增量模式。先写目标用户、本轮可观察结果和不做的范围，再从主路径反推依赖与异常恢复。游戏写清循环与持续游玩依据，应用写清问题与价值。改动已有规格时，列出失效假设、受影响消费者与保留的验收条件。

## 关键边界

- 既有GDD或普通功能增量不默认改写为MVP，也不自动提出商业验证实验；只有用户把市场/商业假设验证纳入范围时才设计样本和实验。
- 无证据的市场、转化和技术判断标为假设；影响实现或验收的需求缺漏、歧义与冲突，以及范围或成本的未决取舍，通过 grilling 澄清并写回产品规格。游戏数值、具体实现和技术架构由对应能力深化。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)说明目标结果、需要更新的规格路径及可观察验收。新产品、既有规格增量和市场验证分别只交付实际需要的范围、规则差异或实验判定；已有事实直接引用，普通讨论可在对话给出结论，不统一生成简报、依赖表或任务文档。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-product-planning [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
