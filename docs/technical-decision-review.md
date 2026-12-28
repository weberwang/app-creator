# 技术判定规则逐项审查

2026-12-12 对照[规则清单](technical-decision-rules.md)、工作流规范、专项说明和控制器源码核对 167 条，**24 条修正，45 条补充，98 条保留**。初审后按现行控制器将 B03 从保留改为修正，补入付费下载。全部条目均已关联插件内的判定规则。

- **修正**　按原文执行可能选错路径、误判是否放行或增加无依据的限制。
- **补充**　主判断成立，建议注明适用范围、例外、必要字段或复核方式。
- **保留**　当前材料支持主判断。示例用于解释选择，不新增必填要求。

末列跳转到具体判定，涉及控制器的条目可继续查看对应实现。静态核对不能证明运行时已通过，也不代替项目中的用户确认。

## 优先核对

1. [D02、D15、D16 数据实体](#audit-d)　能读到余额的缓存未必拥有写入权。只有共享引用时本地定义可为空。属性约束、更新规则与影响按需分别填写。
2. [F07 功能组合](#audit-f)　同一流程内互斥功能也要说明裁决，否则两两覆盖检查会失败。
3. [G07 正式稿](#audit-g)　草图审阅通过只允许继续出稿，正式稿另行确认。
4. [H05–H07 三维拆解](#audit-h)　分件反馈、整卡批准。几何制作前等批准，控制器在 V2 验收复查。两处职责要分开。
5. [K01 渠道选择](#audit-k) 与 [P01 发布准备](#audit-p)　全不选只针对可选能力。准备与发布的前置条件分别核对。

## 分组结果

| 分组 | 保留 | 补充 | 修正 | 修正的编号 |
| --- | ---: | ---: | ---: | --- |
| [A 入口、范围与工作项](#audit-a) | 6 | 2 | 0 | 无 |
| [B 阶段 1–2 · 立项、需求与可验证范围](#audit-b) | 6 | 4 | 1 | B03 |
| [C 阶段 3 · 架构、技术选型与模块边界](#audit-c) | 5 | 1 | 2 | C01、C02 |
| [D 数据实体、属性与状态归属](#audit-d) | 10 | 7 | 3 | D02、D15、D16 |
| [E 阶段 4 · 基础工程与全局视觉](#audit-e) | 3 | 3 | 2 | E02、E04 |
| [F 阶段 5 · V1 功能、流程与依赖](#audit-f) | 9 | 3 | 2 | F02、F07 |
| [G 阶段 5 · V2–V4 视觉、布局与素材](#audit-g) | 15 | 3 | 2 | G07、G16 |
| [H 阶段 5 · 三维场景、主体拆解与部件制作](#audit-h) | 6 | 1 | 4 | H05、H06、H07、H10 |
| [I 跨阶段 · 客户端启动、加载、弹层与反馈](#audit-i) | 6 | 1 | 2 | I04、I07 |
| [J 跨阶段 · 玩法、关卡、动画与资源专项](#audit-j) | 8 | 3 | 0 | 无 |
| [K 跨阶段 · 渠道、广告与 SDK](#audit-k) | 4 | 2 | 1 | K01 |
| [L 实施计划、执行批次与证据](#audit-l) | 7 | 1 | 2 | L02、L04 |
| [M 阶段 6–7 · 跨模块与最终集成](#audit-m) | 7 | 1 | 0 | 无 |
| [N 返工、复用与阶段重置](#audit-n) | 2 | 2 | 1 | N02 |
| [O 技术栈识别与平台差异](#audit-o) | 2 | 8 | 0 | 无 |
| [P 阶段 8 · 发布准备与实际发布](#audit-p) | 2 | 3 | 2 | P01、P05 |

<a id="audit-d"></a>

## D 数据实体、属性与状态归属

[对照清单 D 组](technical-decision-rules.md#rules-d)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| D01 | 发现一个业务名词 | 保留 | 正常路径找写入方，异常路径检查恢复与重复生效。名词本身不构成建模理由。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#entity-identification) |
| D02 | 已有权威记录能在所需时点提供事实 | 修正 | 能回答问题的缓存也可能已过期。改为已有权威记录能回答时复用，先核对权威所有者和更新时点。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#entity-reuse) |
| D03 | 新增信息与现有记录同一所有者、同步创建销毁 | 保留 | 同步创建销毁且归同一方维护时优先字段。独立补发会改变这一前提。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#entity-field-boundary) |
| D04 | 值由确定的输入和规则随时重算 | 保留 | 计算依据可重现时保留公式和输入。历史快照属于示例，不能由展示需求直接推导。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#derived-data-snapshot) |
| D05 | 只描述当前交互或呈现 | 保留 | 显隐是临时状态。重开后仍要履约的业务事实须由业务层恢复。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#interaction-state-ownership) |
| D06 | 某项事实需要独立识别、独立权威状态或独立生命周期 | 保留 | 三种信号满足其一且更简单的承载方式均不足才成立，两个条件缺一不可。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#independent-entity) |
| D07 | 只是需要保存 | 保留 | 保存字段也能跨会话恢复。持久化只是存储要求。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#data-persistence) |
| D08 | 跨模块、跨场景或跨会话共同解释业务事实 | 保留 | 先确认共同理解的业务事实，再判断独立性。多个读取方可能只需共享计算规则。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#shared-entity-ownership) |
| D09 | 仅由当前模块负责且需独立建模 | 补充 | 共享契约改变时回阶段 4 重新冻结。只更新引用了变更实体的模块，目录或排版变化不触发全量复核。 | [查看判定](../skills/app-creator-workflow/references/workflow.md#module-entity-ownership) |
| D10 | 标准 FOUNDATION 走查数据 | 补充 | 补 schemaVersion=1.0、scope=global、objectId 与 workItemId 均指向当前基础工程。独立 light 修复不重建。 | [查看判定](../skills/app-workflow-control/references/foundation-data.md#foundation-data-walkthrough) · [全局校验](../skills/app-workflow-control/scripts/runtime/foundation-data.mjs) validateContract |
| D11 | 全局实体非空 | 保留 | 消费者按去首尾空白后的值查重，verification 是 checkedFlows 中的流程 ID。 | [查看判定](../skills/app-workflow-control/references/foundation-data.md#global-entity-completeness) · [全局校验](../skills/app-workflow-control/scripts/runtime/foundation-data.mjs) validateContract |
| D12 | 模块实际使用全局实体 | 补充 | 无共享依赖省略 globalData。引用按每个实体的 id 和 sha256 核对，本地不得重定义来源中已有的实体 ID。控制器不会推断漏报的依赖。 | [查看判定](../skills/app-workflow-control/references/foundation-data.md#module-global-data) · [全局校验](../skills/app-workflow-control/scripts/runtime/foundation-data.mjs) assertModuleGlobalData |
| D13 | 模块需要独立实体 | 补充 | verification 由 kind 和 id 联合定位，不能套用全局流程 ID 的字符串写法。身份依据与登记 ID 分开核对。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#module-entity-completeness) · [模块校验](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertModuleDomain |
| D14 | 定义实体属性 | 保留 | 属性 ID 在单个实体内按去首尾空白后查重。显示名变化沿用原标识。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#entity-field-definition) · [模块校验](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertRecordFields |
| D15 | V1 属性填写 constraints、update 或 impacts | 修正 | 三个字段按业务需要分别填写，填写其中一个不强制另两个。只有提供 impacts 时才要求非空、目标已登记且 effect 明确。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#field-rules-and-impacts) · [模块校验](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertRecordFields |
| D16 | 本轮无需登记或保留本地实体定义 | 修正 | 触发条件改为本轮无须登记或保留的本地定义。只引用全局实体时 records 也可为空，仍需 noDataReason 并另填 globalData。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#empty-module-records) |
| D17 | 同一模块有多个本地实体 | 保留 | 单卡包含全部本地定义，待确认集合只含新增、变更或缺有效决定的条目。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#module-entity-incremental-review) |
| D18 | 新增、修改或删除属性 | 补充 | 回写后按 requestId 和实际受影响的 keys 结清，新增属性另交 fieldIds，再由用户复核。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#entity-field-changes) |
| D19 | 要求删除实体 | 补充 | 第一次确认只交接影响分析。待批准前保留原定义，按 cancelImpactIds 取消专属项，共用设计与验收保留。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#entity-deletion-impact) |
| D20 | 变更完成或删至零项 | 补充 | 数据反馈后封存 finalizationDesignSha256，重新计算 modulePlanRef 摘要，再运行 V1 检查。 | [查看判定](../skills/app-creator-workflow/references/module-entity-review.md#entity-review-finalization) |

<a id="audit-a"></a>

## A 入口、范围与工作项

[对照清单 A 组](technical-decision-rules.md#rules-a)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| A01 | 查询、方案、审查与实施 | 保留 | 查询、方案和实施按真实交付范围分流。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a01) |
| A02 | 同仓多个技术栈 | 保留 | 以实际运行入口区分同仓模块，锁文件只作辅助。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a02) |
| A03 | 选择工作项类型 | 补充 | 明确游戏场景及常驻 HUD 属于 SCENE，应用页面含 Taro，瞬态层另建项。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a03) |
| A04 | 判断 light 是否适用 | 补充 | 单单元等包内条件在提供执行包时检查，初始化通过不能证明包已合格。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a04) · [轻量模式](../skills/app-workflow-control/scripts/runtime/task-policy.mjs) assertWorkflowPolicy |
| A05 | 按可验证结果划分功能 | 保留 | 一条行为跨对象仍可沿同一结果组织证据。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a05) |
| A06 | 跨页面复用导航 | 保留 | 区分导航行为、跨页显示框架和单页内容，避免逐按钮拆项。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a06) |
| A07 | 根因未明或反复出现的缺陷 | 保留 | 先复现并定位首处偏差，再交给对应职责处理。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a07) |
| A08 | 决定是否需要用户选择 | 保留 | 用户选择集中于实际影响范围、成本和体验的分支，工程事实先查证。 | [查看判定](../skills/app-creator-workflow/references/decision-a.md#decision-a08) |

<a id="audit-b"></a>

## B 阶段 1–2 · 立项、需求与可验证范围

[对照清单 B 组](technical-decision-rules.md#rules-b)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| B01 | 从零立项 | 保留 | 产品类型决定后续规格与证据。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b01) |
| B02 | 立项确认与关键决定 | 补充 | 游戏和非游戏立项均核对真实走查答复。构想实质变化时，关键决定与修订稿合并确认。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b02) |
| B03 | 确认首版盈利模式 | 修正 | 按当前卡片和控制器补入付费下载，共五项。游戏和非游戏都要确认本版盈利模式。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b03) |
| B04 | 盈利决定变化 | 保留 | 盈利依据变化会影响后续链条，复用需检查当前依据。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b04) · [游戏检查](../skills/app-workflow-control/scripts/runtime/game-project.mjs) checkGameGddApprovals |
| B05 | 游戏产品定义 | 保留 | 保留持续游玩设计的核对要求，随 GDD 末组「版本范围、成长与验收」统一确认。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b05) |
| B06 | 游戏循环原型定稿 | 补充 | 失败、退出及局间变化按实际玩法覆盖，避免为不适用分支虚构功能。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b06) |
| B07 | 非游戏产品定义 | 保留 | PRD 先确认用户问题与产品价值，再审阅流程与功能，最后确认交付范围与验收。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b07) |
| B08 | 主路径与技术交接图 | 补充 | 首次或实质改变主路径时明确提交成对的 .drawio 与 PNG。技术图按真实交接需求提供。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b08) |
| B09 | 检查审阅图件 | 保留 | 配对与摘要只能检查图件身份，实际流程内容仍需审阅。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b09) · [图件检查](../skills/app-workflow-control/scripts/runtime/project-review-diagram.mjs) project-review-diagram |
| B10 | 划分本批与后续需求 | 保留 | 后置与排除保留依据，避免本批缺口被移走。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b10) |
| B11 | 非游戏工程的项目基线 | 补充 | 限适用的工程入口。RELEASE prepare 的初始化有例外，不能要求全部项目先通过阶段 1–3。 | [查看判定](../skills/app-creator-workflow/references/decision-b.md#decision-b11) · [初始化例外](../skills/app-workflow-control/scripts/runtime/work-initialization.mjs) RELEASE |

<a id="audit-c"></a>

## C 阶段 3 · 架构、技术选型与模块边界

[对照清单 C 组](technical-decision-rules.md#rules-c)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| C01 | 新需求涉及技术选型 | 修正 | 保留用户指定与既有实现的前提。在每条路线内依次判断官方、成熟社区、自研，前者不满足再进入下一层。尚需决定的路线放在技术方案卡内选择。 | [查看判定](../skills/app-creator-workflow/references/professional-conventions.md#solution-selection) |
| C02 | 多个对象出现相似功能 | 修正 | 仅相似不足以抽公共模块。多个已确认消费者稳定复用或运行必需时才考虑抽取。 | [查看判定](../skills/app-creator-workflow/references/professional-conventions.md#shared-module-extraction) |
| C03 | 确定模块边界 | 保留 | 先划职责、依赖和权威，再确定文件组织。 | [查看判定](../skills/app-creator-workflow/references/professional-conventions.md#module-responsibility-boundary) |
| C04 | 两个实例有差异 | 保留 | 复用单位需与实际装配和可变内容相符。两例对照属于设计方法。 | [查看判定](../skills/app-creator-workflow/references/readable-functional-prototype.md#instance-variation) |
| C05 | 存在网络同步或多人会话 | 保留 | 分开核对客户端预测、权威裁决和重连恢复。 | [查看判定](../skills/app-architecture/references/game-multiplayer.md#session-state-authority) |
| C06 | 同一批有多模块依赖 | 保留 | 当前需求须落到活跃模块，复用项也要验收。 | [查看判定](../skills/app-creator-workflow/references/system-module-coverage.md#module-disposition) |
| C07 | 游戏确认技术方案 | 保留 | 核对模板版本、产品基线与实际选择。路线改动影响正文时，先同步章节并原卡复审，再按最终确认的文件冻结。 | [查看判定](../skills/app-creator-workflow/references/game-architecture.md#architecture-approval) |
| C08 | 涉及性能目标 | 补充 | 适用于制定预算或优化专项。无可用环境或设备授权时记录采样缺口，不擅自启动设备。 | [查看判定](../skills/app-domain-toolkit/references/performance-optimization.md#performance-budget-decision) |

<a id="audit-e"></a>

## E 阶段 4 · 基础工程与全局视觉

[对照清单 E 组](technical-decision-rules.md#rules-e)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| E01 | 新建或补齐基础工程 | 补充 | 标准 FOUNDATION 走查全局数据，独立 light 修复沿用已有依据。 | [查看判定](../skills/app-project-foundation/SKILL.md#foundation-scope) |
| E02 | 游戏存在多个显示层 | 修正 | 固定层级适用于从零游戏及明确采用相应模板的项目。既有其他工程先核实真实层级与职责。 | [查看判定](../skills/app-creator-workflow/references/game-architecture.md#game-display-layer-ownership) |
| E03 | 纯服务、脚本或任务队列 | 保留 | 无界面任务检查真实启动及退出，不引入虚构视图。 | [查看判定](../skills/app-creator-workflow/references/decision-e.md#decision-e03) |
| E04 | 产品需要全局视觉方向 | 修正 | 缺材料可预审。冻结前四部分均须有可追溯分析或有效复用依据，标为缺失不能直接通过。 | [查看判定](../skills/app-creator-workflow/references/decision-e.md#decision-e04) |
| E05 | 游戏确定全局风格 | 补充 | 先确认画法，三张草图选方向。专项卡有 UI 时同卡三选一，再独立确认公共 UI 规范，最后确认合成稿。 | [查看判定](../skills/app-creator-workflow/references/decision-e.md#decision-e05) |
| E06 | 应用确定全局风格 | 保留 | 从选中 UI 原图提炼公共规范，独立整组确认。合成稿确认后才冻结，具体构图留给模块。 | [查看判定](../skills/app-creator-workflow/references/decision-e.md#decision-e06) |
| E07 | 修改某模块视觉 | 保留 | 换选 UI 后更新规范与合成稿。局部控件改动依实际使用范围复验。 | [查看判定](../skills/app-creator-workflow/references/decision-e.md#decision-e07) |
| E08 | 后续对象引用基础工程 | 补充 | 同时引用视觉和共享数据时才要求两者指向同一基础工程，不能要求每项都填两种引用。 | [查看判定](../skills/app-creator-workflow/references/decision-e.md#decision-e08) · [全局校验](../skills/app-workflow-control/scripts/runtime/foundation-data.mjs) assertModuleGlobalData |

<a id="audit-f"></a>

## F 阶段 5 · V1 功能、流程与依赖

[对照清单 F 组](technical-decision-rules.md#rules-f)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| F01 | 规划可重复生产的模块 | 保留 | 对照两例帮助分离制作期复用、运行时切换和用户组合，不能反推内容数量。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f01) |
| F02 | 游戏首个正式模块 | 修正 | 沿用阶段 2 试玩结论。先集成首版全部机制、变体和关键组合，取得完整灰盒试玩确认或明确跳过授权。按首批与扩展方式，完成第一关及必需的玩法系统与制关能力。首批 V4 人工验收并归档后再确定后续批次，阶段 7 对照交付清单核验。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f02) |
| F03 | 确定 V1 交付边界 | 保留 | 方案列适用机制与验收。阶段 5 的正式完整运行仍须单独验证。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f03) |
| F04 | 登记功能 | 补充 | 每个条目有 acceptance。功能需 trigger、resolution、design，状态转换也需 trigger。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f04) · [方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) readEntryRules、assertMechanismDesign |
| F05 | 定义流程 | 保留 | 每条流程的功能、状态、步骤各至少一项，步骤允许重复，流程 ID 唯一。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f05) · [方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertResolvedModuleRules |
| F06 | 定义状态转换 | 保留 | 初态和转换两端须在该流程内，所有登记状态可达。边界状态不得在本地重定义。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f06) · [方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertReachableStates |
| F07 | 同一流程有多个功能 | 修正 | 同流程所有功能对都须被覆盖，包括互斥情况。多项规则能同时覆盖多对，验证条目必须属于该流程。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f07) · [方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertFlowCombinations |
| F08 | 流程含三个及以上功能 | 补充 | 三项以上必须提供数组。无实际多方同触发时可为空，非空组至少三项，去重且不得越界。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f08) · [方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertSimultaneousGroups |
| F09 | 准备冻结方案 | 保留 | 静态 element 可没有交互流程，其他条目须覆盖。存在未决规则或闲置组合时不通过。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f09) · [方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs) assertResolvedModuleRules |
| F10 | 送审前出现同义条目 | 保留 | 以职责、适用条件和结果判重。改变业务覆盖须说明变化。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f10) |
| F11 | 模块方案进入审阅 | 保留 | 完整图用于呈现上下文，已有有效确认的无变化事项不重复决定。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f11) |
| F12 | 存在多个可见状态 | 保留 | 先按可见状态分支，避免将数值变化机械拆成多个状态。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f12) |
| F13 | 依赖非视觉模块或集成结果 | 补充 | 限显示对象引用共享功能的情形。caseId 在该对象内唯一，验证清单中的 PASS 文件须含当前对象 ID。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f13) |
| F14 | 显示层挂载到宿主 | 保留 | 直接实现与共享证据都绑定一个实际宿主和层型。复用实现仍需新宿主证据。 | [查看判定](../skills/app-creator-workflow/references/decision-f.md#decision-f14) |

<a id="audit-g"></a>

## G 阶段 5 · V2–V4 视觉、布局与素材

[对照清单 G 组](technical-decision-rules.md#rules-g)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| G01 | 选择游戏场景路线 | 保留 | 分开二维世界、游戏界面与三维世界，按实际对象选路线。各路线统一核对完整玩法、操作和联动。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g01) |
| G02 | 选择应用页面路线 | 保留 | 区分交付等级与出图路线，提案无需伪造工程验收。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g02) |
| G03 | 应用确定稿件来源 | 保留 | 直接使用 Figma 需有对应范围与来源，不按路线名推导。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g03) |
| G04 | 准备 V2 输入 | 保留 | 可沿用功能约束，不能照搬原型画面。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g04) |
| G05 | 核对 V2 覆盖 | 保留 | 对照 V1 的要素、步骤、状态及转换登记生产组和实际来源。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g05) |
| G06 | 二维场景包含多个目标 | 保留 | 逐目标核对身份、范围和摘要，避免一项替代全部。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g06) |
| G07 | 判断是否需要出稿 | 修正 | 新增或修改显示物体先出设计稿，主稿未覆盖的变化补差异图。只有显示完全不变时才沿用原确认。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g07) |
| G08 | V2 图片拆解后进入布局 | 补充 | 还原外部图片时将实际图稿绑定到对应组件组，按同一来源核对结构、相对布局和适配。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g08) |
| G09 | 拆解后无保留元素 | 保留 | 空拆解需理由，布局范围同步为空。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g09) |
| G10 | 同一工作项有多张正式稿 | 补充 | 多张稿件中的共用结构只提取一次，每个组记录实例、布局差异与实际消费者。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g10) |
| G11 | 决定静态图制作方式 | 保留 | 优先复用合格来源，新制按已选路线处理。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g11) |
| G12 | 图中含交互或动态内容 | 保留 | 可编辑控件和运行时内容需独立交付。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g12) |
| G13 | Flutter、Expo、ESP32 采用九宫格 | 保留 | 分别按宽、高比较源图和最小显示框，核对消费者实际倍率。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g13) |
| G14 | 选择布局约束 | 保留 | 布局约束由父子关系和视口决定，适用栈检查输入和焦点。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g14) |
| G15 | 使用一次性布局脚本 | 保留 | 首次保存回读后停用脚本，后续操作正式源。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g15) |
| G16 | 选择文字实现 | 修正 | Flutter、Expo 优先原生文字，确有需要时允许文字图片。静态文字路线不能用于替代动态文案更新。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g16) |
| G17 | V2 接入正式目标 | 补充 | 按 Unity、Cocos、Phaser、Three.js、Flutter、Expo、ESP32 各自合同核对，避免把同一采集字段套给全部栈。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g17) |
| G18 | Cocos、Phaser、Three.js 有文字 | 保留 | 有文字时按指定三栈查组件根及独立运行采集。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g18) |
| G19 | 复用生产组 | 保留 | 逐跳核对来源链的项目、技术栈、对象、宿主、确认材料与当前目标是否仍有效。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g19) |
| G20 | 判断显示质量 | 保留 | 分开记录技术测量与人工显示结论。 | [查看判定](../skills/app-creator-workflow/references/decision-g.md#decision-g20) |

<a id="audit-h"></a>

## H 阶段 5 · 三维场景、主体拆解与部件制作

[对照清单 H 组](technical-decision-rules.md#rules-h)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| H01 | 申请三维世界路线 | 保留 | 先检查 SCENE 和适用游戏栈，分别核对可玩灰盒决定与按风险选择的空间验证。V2 先确认机位稿，再制作正式场景。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h01) |
| H02 | 三维世界包含 HUD | 保留 | HUD 与纯世界证据分开，保留同一工作项的追踪关系。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h02) |
| H03 | 确定三维资产单位 | 保留 | 多视图描述同一资产，资产身份由制作与消费单位决定。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h03) · [场景检查](../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs) |
| H04 | 确定模型来源 | 保留 | 资产来源决定生产路线，授权范围单独判断。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h04) |
| H05 | 判定三维首件风险 | 修正 | 新接口、碰撞等触发风险评估。高风险先验证首件或复用仍有效的验证证据，不要求每次重做。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h05) |
| H06 | 整理主体拆解 | 修正 | 新制外部网格在 V2 按组记录主体结构、参考视图、部件和装配关系。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h06) |
| H07 | 绑定主体拆解来源 | 修正 | 将模型来源、部件和导入事实绑定到当前资产组。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h07) · [场景检查](../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs) |
| H08 | 按拆解制作部件 | 保留 | 按批准编号交接独立部件，整体身份和装配关系仍保留。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h08) |
| H09 | Meshy 新制模型 | 保留 | 依次核对 Meshy 原始网格、Blender 整理后的拓扑与 UV，以及适用的 PBR 与法线。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h09) |
| H10 | 简化网格或制作 LOD | 修正 | 该工具只接受自包含静态三角网格 GLB。含蒙皮、动画或形变目标时改用相应建模流程。静态件查轮廓、接缝、材质与 UV。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h10) |
| H11 | 组装并验证三维场景 | 补充 | V3 从正式场景入口跟踪当前资产、模型绑定和实际消费者，验证导入、挂载、运行及交互，V4 取得用户显示确认。 | [查看判定](../skills/app-creator-workflow/references/decision-h.md#decision-h11) |

<a id="audit-i"></a>

## I 跨阶段 · 客户端启动、加载、弹层与反馈

[对照清单 I 组](technical-decision-rules.md#rules-i)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| I01 | 确定客户端显示语言 | 保留 | 有界面才适用，已有明确语言决定直接沿用。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i01) |
| I02 | 自有移动端启动链 | 保留 | 自有移动系统启动屏与平台托管加载分别判断。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i02) |
| I03 | 前台切换场景或页面 | 补充 | 限前台阻塞切换。同步完成不人为延时，后台内容不占全局层。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i03) |
| I04 | 异步打开弹窗 | 修正 | 首次异步加载或仍缺打开必需的数据时显示半透明层。仅缓存模板不足以跳过。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i04) |
| I05 | 多个加载请求重叠 | 保留 | 核对并发优先级和过期请求释放。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i05) |
| I06 | 自有弹窗生命周期 | 保留 | 只缓存模板，关闭后销毁实例，需恢复的状态另存。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i06) |
| I07 | 业务错误与提示方式 | 修正 | 同一文案每次有效触发都立即显示，不去重、不排队。只过滤同一事件的重复、迟到或失效回调。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i07) |
| I08 | 交付弹窗或提示层 | 保留 | 真实提示层按宿主验收，公共样式不代替运行实例。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i08) |
| I09 | 多种反馈同时触发 | 保留 | 先核对业务生效次数，再查视觉与声音的中断清理。 | [查看判定](../skills/app-creator-workflow/references/decision-i.md#decision-i09) |

<a id="audit-j"></a>

## J 跨阶段 · 玩法、关卡、动画与资源专项

[对照清单 J 组](technical-decision-rules.md#rules-j)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| J01 | 玩法循环影响资源或进度 | 补充 | 权威逻辑决定结果，动画和特效只消费结果。补快速重复输入、暂停恢复和存档回读的检查。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j01) |
| J02 | 判断难度或经济异常 | 保留 | 极端路径包括资源负值、溢出、死锁和无限循环，设计假设与观测值应分列。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j02) |
| J03 | 新增二维关卡 | 保留 | 在正式编辑器或关卡数据中验证路线与碰撞，玩法规则变更交回玩法职责。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j03) |
| J04 | 识别动画需求 | 保留 | 时间轴从 V2 方案贯穿 V2 资产和 V3 运行。单纯动作设计不证明已经接入。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j04) |
| J05 | 选择二维帧动画来源 | 补充 | 采样和播放都须大于 0 且不超过 24 FPS。高帧率母片可以保留，同一动作选一路，随动作方案确认。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j05) |
| J06 | 角色变形与挂接 | 保留 | 以目标动作、极限姿势和变形风险确定检查范围，按 2D 或 3D 路线交接。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j06) |
| J07 | Spine 换皮 | 保留 | 槽位和附件映射之外还需验证动画过程，不能凭静帧判定。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j07) |
| J08 | 声音需求分流 | 保留 | 按实际功能检查权限与生命周期，单纯播放无需额外引入录音。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j08) |
| J09 | Three.js 扩展能力 | 保留 | Three.js 扩展按需选择。缺失或初始化失败需有诊断和降级路径。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j09) |
| J10 | 定位性能问题 | 保留 | 围绕同场景、同负载比较。无授权设备可用时保留采样缺口。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j10) |
| J11 | 静态图片压缩 | 补充 | 静态图固定先做 256 色感知量化再按原格式编码，保留原件。压缩授权不覆盖转格式、缩放、裁切或重排图集。 | [查看判定](../skills/app-creator-workflow/references/decision-j.md#decision-j11) |

<a id="audit-k"></a>

## K 跨阶段 · 渠道、广告与 SDK

[对照清单 K 组](technical-decision-rules.md#rules-k)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| K01 | 渠道 SDK 选择 | 修正 | 单一渠道也适用。全不选仅针对可选项。待选时必接和可选均不动工，其他独立工作可继续。无可选项时直接按已明确范围安排必接。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k01) |
| K02 | 复用渠道适配 | 补充 | 限受支持的渠道及选定能力。Google Play 不另建独立渠道层。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k02) |
| K03 | 确定广告模式 | 保留 | 模拟成功只证明调用和业务反馈，不证明实际展示。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k03) |
| K04 | 原生 MAX Banner 显示 | 保留 | MAX Banner 只能覆盖无有效内容的安全区，动态侵入时隐藏。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k04) |
| K05 | 多个 SDK 初始化 | 补充 | 不等待 SDK 不代表所有操作获准。受限能力在前置不满足时跳过并返回相应状态。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k05) |
| K06 | 受条件限制的服务 | 保留 | 受限玩法与交易按各自前置条件处理。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k06) |
| K07 | 隐私交互与 SDK | 保留 | 隐私交互与初始化解耦，平台真实前置仍须满足。 | [查看判定](../skills/app-creator-workflow/references/decision-k.md#decision-k07) |

<a id="audit-l"></a>

## L 实施计划、执行批次与证据

[对照清单 L 组](technical-decision-rules.md#rules-l)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| L01 | 准备执行包 | 保留 | 执行快照保留本批完整需求与模块映射。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l01) |
| L02 | 安排执行顺序 | 修正 | 控制器按数组顺序组织和校验批次，不负责启动命令进程。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l02) |
| L03 | 尝试并行 | 保留 | 同组连续且至少两个单元，特殊单元保持串行。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l03) |
| L04 | 核定文件所有权 | 修正 | 通配符、软硬链接别名和路径交叠的严格排除针对并行所有权。串行按公共路径规则，不同批次可复用路径。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l04) |
| L05 | 变更冻结计划 | 补充 | 明确通过 RETURN 修订计划并重建执行记录和证据目录。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l05) |
| L06 | 推进下一批 | 保留 | 组内可乱序登记，批间以全部通过为前提。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l06) |
| L07 | 提交命令证据 | 保留 | 静默命令也应有真实采集，空文件不能证明已执行。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l07) |
| L08 | 选择测试等级 | 保留 | T3 仅运行授权范围内的关键路径，不扩大设备权限。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l08) |
| L09 | 处理失败与未执行项 | 保留 | 原失败与修复后结果分开保留，不能用定向结果覆盖全量。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l09) |
| L10 | 核对受保护操作 | 保留 | 按具体动作和目标匹配授权，不扩大至普通本地测试。 | [查看判定](../skills/app-creator-workflow/references/decision-l.md#decision-l10) · [受保护动作](../skills/app-workflow-control/scripts/runtime/constants.mjs) PROTECTED_ACTIONS |

<a id="audit-m"></a>

## M 阶段 6–7 · 跨模块与最终集成

[对照清单 M 组](technical-decision-rules.md#rules-m)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| M01 | 核对跨模块交接 | 保留 | 沿真实交接点核对适用的加载、网络与恢复分支。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m01) |
| M02 | 同一功能用于多个宿主 | 保留 | 复用同一功能不消除不同宿主的组合风险。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m02) |
| M03 | 收集正式视觉对象 | 保留 | 正式生产对象核对 V3。允许以 V2 结束的设计提案不能声明生产完成。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m03) · [最终集成](../skills/app-workflow-control/scripts/runtime/final-integration.mjs) |
| M04 | 纳入独立非视觉模块 | 保留 | 独立非视觉来源沿真实工作项登记。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m04) · [来源检查](../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs) systemSources |
| M05 | 冻结最终范围 | 补充 | 对象和用例检查非空及唯一。状态、步骤按已登记的生产总范围核对，避免一律要求非空。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m05) · [最终集成](../skills/app-workflow-control/scripts/runtime/final-integration.mjs) |
| M06 | 建立最终覆盖映射 | 保留 | 来源需求、模块集合和最终用例要能双向追溯。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m06) · [需求映射](../skills/app-workflow-control/scripts/runtime/integration-system-coverage.mjs) systemCoverageMappings |
| M07 | 证明最终用例已执行 | 保留 | 验证用例指向指定执行单元登记的同一输出。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m07) · [需求映射](../skills/app-workflow-control/scripts/runtime/integration-system-coverage.mjs) 命令输出 |
| M08 | 验证完整体验 | 保留 | 游戏按适用玩法验证，非游戏按产品目标和恢复路径验收。 | [查看判定](../skills/app-creator-workflow/references/decision-m.md#decision-m08) |

<a id="audit-n"></a>

## N 返工、复用与阶段重置

[对照清单 N 组](technical-decision-rules.md#rules-n)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| N01 | 定位最早失效依据 | 保留 | 修改前查明影响范围，区分同步调整与复验，再按实际失效依据选择恢复入口。 | [查看判定](../skills/app-creator-workflow/references/decision-n.md#decision-n01) · [返工](../skills/app-workflow-control/scripts/runtime/workflow-return.mjs) planReturn |
| N02 | 判定返工门禁失效 | 修正 | F 编号取决于恢复状态与影响域。视觉 V1、V2、HUD V2、功能或具体页面场景等分支重算 F2–F4，不能只看工程层级。 | [查看判定](../skills/app-creator-workflow/references/decision-n.md#decision-n02) · [返工](../skills/app-workflow-control/scripts/runtime/workflow-return.mjs) invalidateReturnGates |
| N03 | 恢复受阻或返工 | 补充 | BLOCKED 按原状态恢复，RETURN 检查影响范围、返修原因与新证据根。阶段重置另有入口。 | [查看判定](../skills/app-creator-workflow/references/decision-n.md#decision-n03) · [返工](../skills/app-workflow-control/scripts/runtime/workflow-return.mjs) |
| N04 | 局部对象发生变化 | 保留 | 保留证据前核对实际依赖和资产版本。 | [查看判定](../skills/app-creator-workflow/references/decision-n.md#decision-n04) · [三维生命周期](../skills/app-workflow-control/scripts/runtime/world3d-lifecycle.mjs) invalidateWorld3DVisual |
| N05 | 重置审阅或阶段 | 补充 | 单张审阅和整个阶段均在填写原因后直接确认重置。 | [查看判定](../skills/app-creator-workflow/references/decision-n.md#decision-n05) |

<a id="audit-o"></a>

## O 技术栈识别与平台差异

[对照清单 O 组](technical-decision-rules.md#rules-o)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| O01 | Unity | 补充 | Unity 单方向指设计政策，桌面可变窗口不保证锁定比例。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o01) |
| O02 | Cocos Creator | 补充 | Cocos 保留选定方向，Web 入口按实际能力提示或限制。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o02) |
| O03 | Phaser | 补充 | Phaser 的窗口旋转不自动触发第二套设计。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o03) |
| O04 | Three.js | 补充 | Three.js 游戏单方向与浏览器窗口尺寸变化分开处理。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o04) |
| O05 | Roblox | 保留 | Roblox 按宿主、目标设备和实际配置，支持双方向时分别验证。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o05) |
| O06 | Flutter | 补充 | Flutter 选双方向时分别设计、冻结并验证目标。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o06) |
| O07 | Expo | 补充 | Expo 只有选定双方向时才需要两套方向依据。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o07) |
| O08 | Taro | 补充 | Taro 检查 config/index.* 与目标端构建配置，避免只匹配单一文件名。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o08) |
| O09 | ESP32 | 补充 | 当前栈的路由依据还包括 ESP32 设备屏幕 GUI 入口，不能仅凭 ESP-IDF 工程断定项目有屏幕。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o09) |
| O10 | Node.js | 保留 | Node.js 服务端规则仅用于对应模块，前端构建依赖 Node 不说明整个产品无界面。 | [查看判定](../skills/app-creator-workflow/references/decision-o.md#decision-o10) |

<a id="audit-p"></a>

## P 阶段 8 · 发布准备与实际发布

[对照清单 P 组](technical-decision-rules.md#rules-p)

| 编号 | 触发条件 | 结论 | 审查结论与适用边界 | 规则与依据 |
| --- | --- | --- | --- | --- |
| P01 | 研发完成后的发布工作项 | 修正 | 已登记完整项目实际发布时核对已完成最终集成。prepare 和无 PROJECT 的独立任务沿各自合同，不统一强加该前提。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p01) |
| P02 | 确定平台与渠道 | 保留 | 按本批平台、实际功能和 SDK 条件核实缺口。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p02) |
| P03 | 选择发布前优化 | 补充 | 未决定的性能或图集专项只暂停相关工作，独立本地准备继续。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p03) |
| P04 | 清理候选与临时产物 | 保留 | 先查引用与重建能力，改变构建输入后重建对应候选。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p04) |
| P05 | 登记发布准备结果 | 修正 | 此检查核对唯一 PASS 项、工作项、栈、阶段和独立材料。平台范围与项目绑定须另按适用流程查证。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p05) · [产物检查](../skills/app-workflow-control/scripts/runtime/artifacts.mjs) assertReleasePreparation |
| P06 | 执行实际发布 | 补充 | 有 finalIntegrationRef 时授权还须匹配最终集成摘要，不能只核对动作和目标。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p06) · [产物检查](../skills/app-workflow-control/scripts/runtime/artifacts.mjs) assertReleaseResult |
| P07 | 报告发布结果 | 补充 | 结果也须绑定适用的最终集成摘要，核实实际发布动作与目标一致。 | [查看判定](../skills/app-creator-workflow/references/decision-p.md#decision-p07) · [产物检查](../skills/app-workflow-control/scripts/runtime/artifacts.mjs) assertReleaseResult |
