# 工坊技术判定规则清单

按 2026-12-12 工作区整理，共 16 组、167 条。覆盖七个研发阶段、独立发布阶段及跨阶段专项。点击触发条件可跳转到插件内的判定与示例。也可按[工作阶段](../skills/app-creator-workflow/references/decision-index.md)或[逐项审查结论](technical-decision-review.md)查阅。相同判断合并列出，逐字段格式、各引擎命令和错误码见各组来源。

**判** 表示根据业务或工程事实作判断，包含从规范提炼的操作建议。**验** 表示有结构、引用或证据可核对，自动检查范围以对应控制器和栈实现为准。**审** 表示需要匹配用户决定或人工验收。每条按主要动作分类，已有决定能否复用取决于范围和版本。编号仅用于讨论，本文不新增流程门槛。

## 从数据实体开始

先问「如果没有这条记录，哪个业务操作会失去依据？」沿着写入、读取、重试和恢复追踪同一事实。依次尝试引用现有记录、补字段、按输入计算、保留临时状态。仍无法承载时，检查独立身份、权威状态和生命周期，再决定全局或模块归属。详见 [D01–D20](#rules-d)。

以一次对局奖励为例，以下为判断示例，具体归属取决于项目规则。

| 候选信息 | 处理 | 改变结论的条件 |
| --- | --- | --- |
| 当前余额 | 读取账户的权威余额 | 如果账本才是权威来源，按账本规则取得余额 |
| 本局奖励金额 | 与对局同生共灭时放在结算记录中 | 需要独立发放和追踪时，金额可成为发放记录的字段 |
| 奖励进度百分比 | 由当前值和目标计算 | 需要复原历史显示时，先检查当时的输入与规则版本能否恢复 |
| 奖励提示是否可见 | 留在显示层 | 重新登录必须继续领取时，恢复依据是领取状态 |
| 待补发的奖励 | 现有记录无法按笔去重和跨会话重试时，单独登记 | 若现有交易记录已能承担发放、去重和恢复，直接引用 |

## 规则索引

| 分组 | 数量 | 主要判断 |
| --- | ---: | --- |
| [A](#rules-a) | 8 | [入口、范围与工作项](#rules-a) |
| [B](#rules-b) | 11 | [阶段 1–2 · 立项、需求与可验证范围](#rules-b) |
| [C](#rules-c) | 8 | [阶段 3 · 架构、技术选型与模块边界](#rules-c) |
| [D](#rules-d) | 20 | [数据实体、属性与状态归属](#rules-d) |
| [E](#rules-e) | 8 | [阶段 4 · 基础工程与全局视觉](#rules-e) |
| [F](#rules-f) | 14 | [阶段 5 · V1 功能、流程与依赖](#rules-f) |
| [G](#rules-g) | 20 | [阶段 5 · V2–V4 视觉、布局与素材](#rules-g) |
| [H](#rules-h) | 11 | [阶段 5 · 三维场景、主体拆解与部件制作](#rules-h) |
| [I](#rules-i) | 9 | [跨阶段 · 客户端启动、加载、弹层与反馈](#rules-i) |
| [J](#rules-j) | 11 | [跨阶段 · 玩法、关卡、动画与资源专项](#rules-j) |
| [K](#rules-k) | 7 | [跨阶段 · 渠道、广告与 SDK](#rules-k) |
| [L](#rules-l) | 10 | [实施计划、执行批次与证据](#rules-l) |
| [M](#rules-m) | 8 | [阶段 6–7 · 跨模块与最终集成](#rules-m) |
| [N](#rules-n) | 5 | [返工、复用与阶段重置](#rules-n) |
| [O](#rules-o) | 10 | [技术栈识别与平台差异](#rules-o) |
| [P](#rules-p) | 7 | [阶段 8 · 发布准备与实际发布](#rules-p) |

<a id="rules-a"></a>

## A 入口、范围与工作项

依据见 [任务路由](../skills/app-creator-workflow/references/task-routing.md)、[控制器常量](../skills/app-workflow-control/scripts/runtime/constants.mjs)、[轻量模式](../skills/app-workflow-control/scripts/runtime/task-policy.mjs)、[统一流程](../skills/app-creator-workflow/references/workflow.md)、[对象依赖](../skills/app-workflow-control/references/function-dependencies.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| A01 | 判 | [查询、方案、审查与实施](../skills/app-creator-workflow/references/decision-a.md#decision-a01) | 按用户要求的交付结果分流。查询提供可核实的事实，审查列问题和证据，方案明确选择及影响，实施才按受影响工程进入对应流程。 | 已有项目只追溯所需入口、依赖与当前证据。 |
| A02 | 判 | [同仓多个技术栈](../skills/app-creator-workflow/references/decision-a.md#decision-a02) | 按实际入口、运行进程和生命周期所有者识别目标模块。客户端与服务端一同变化时分别安排工作项，写明双方接口与联调用例。 | 依赖声明、锁文件和目录提供线索，仍需核对真实调用链。 |
| A03 | 判 | [选择工作项类型](../skills/app-creator-workflow/references/decision-a.md#decision-a03) | 项目级立项用 PROJECT，共享工程骨架用 FOUNDATION，非视觉逻辑用 MODULE。游戏场景及常驻 HUD 用 SCENE，应用页面含 Taro 用 PAGE，独立瞬态弹窗和提示用 DISPLAY_LAYER。 | 跨模块或最终集成用 INTEGRATION，发布用 RELEASE。 |
| A04 | 验 | [判断 light 是否适用](../skills/app-creator-workflow/references/decision-a.md#decision-a04) | 默认 standard。light 限无视觉生产、无视觉基线要求的本地 FOUNDATION 或 MODULE，不能包含受保护动作。执行包只能有一个独立单元，无并行组和跨单元依赖。 | 初始化只检查当时可知的条件，提供执行包时还要核对单元约束。阶段 5 的轻量 MODULE 在冻结实施包前必须完成 V0 需求分析和生产分析。 |
| A05 | 判 | [按可验证结果划分功能](../skills/app-creator-workflow/references/decision-a.md#decision-a05) | 从用户入口追到状态变化、可观察结果和适用的异常恢复。跨页面完成同一结果时保留一条完整验收路径，独立结果分别说明。 | 列出参与对象及交接点，不逐按钮建模块。 |
| A06 | 判 | [跨页面复用导航](../skills/app-creator-workflow/references/decision-a.md#decision-a06) | 路由、参数和返回恢复归导航逻辑。Flutter、Expo 跨页常驻且能独立验收的显示框架可单列 PAGE，单页专属导航留在该页。 | 游戏大厅按真实 SCENE 交付。复用导航控件不自动产生独立页面。 |
| A07 | 判 | [根因未明或反复出现的缺陷](../skills/app-creator-workflow/references/decision-a.md#decision-a07) | 固定可复现输入和环境，依次对照输入、规则、权威结果、资源加载和表现，定位最早偏离预期的环节，再交给对应责任方修复。 | 沿原入口和原触发条件复验，未复现的推测单独标明。 |
| A08 | 审 | [决定是否需要用户选择](../skills/app-creator-workflow/references/decision-a.md#decision-a08) | 先查工程事实和已确认决定。剩余选项影响范围、成本、平台、体验、资产工作量或接口承诺时，集中说明可行选项、推荐及影响，请用户决定。 | 只暂停依赖未决选择的部分，沿用范围和版本仍有效的决定。 |

<a id="rules-b"></a>

## B 阶段 1–2 · 立项、需求与可验证范围

依据见 [阶段合同](../skills/app-workflow-control/references/game-project-stages.md)、[游戏检查](../skills/app-workflow-control/scripts/runtime/game-project.mjs)、[产品检查](../skills/app-workflow-control/scripts/runtime/product-stage-gates.mjs)、[图件检查](../skills/app-workflow-control/scripts/runtime/project-review-diagram.mjs)、[范围覆盖](../skills/app-creator-workflow/references/system-module-coverage.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| B01 | 判 | [从零立项](../skills/app-creator-workflow/references/decision-b.md#decision-b01) | 游戏构想说明玩家、题材、核心行动及预期体验。非游戏构想说明目标用户、使用情境、要解决的问题和范围边界。 | 阶段 1 确认构想，再按项目类型进入 GDD 或 PRD。 |
| B02 | 审 | [立项确认与关键决定](../skills/app-creator-workflow/references/decision-b.md#decision-b02) | 游戏和非游戏在立项确认后，集中核对会影响方案的关键决定。引用真实答复关闭走查，构想实质变化时将修订稿与关键决定同卡确认。没有新决定或修订时不再送审。 | 走查记录为 CLOSED 仍需核对问题、答案和答复来源，不能把立项批准当作走查回答。 |
| B03 | 审 | [确认首版盈利模式](../skills/app-creator-workflow/references/decision-b.md#decision-b03) | 游戏与非游戏均在收敛首版范围前，由用户单选内购、付费下载、广告、混合或本版暂无商业化。写入当前 GDD 或 PRD。 | 本版不变现仍须有对应决定。已明确的模式不自动授权接入 SDK 或真实交易。 |
| B04 | 验 | [盈利决定变化](../skills/app-creator-workflow/references/decision-b.md#decision-b04) | 核对本轮盈利模式、语言和适用范围。逐项比较 GDD、HTML 试玩或 PRD，内容和适用范围未变时沿用原确认。 | 局部修订可保留未受影响且依据仍有效的决定。旧原型批准不能覆盖新依据。 |
| B05 | 审 | [游戏产品定义](../skills/app-creator-workflow/references/decision-b.md#decision-b05) | 确认「产品方案」后，先勾选确认创意或跳过，再确认适用的游戏视角、「核心玩法与流程」「版本范围、成长与验收」。末组用四个标签核对内容与进程、持续游玩设计、首版范围与产品决定、试玩证据与验收，收集各章意见后一次提交。 | 说明玩家何时愿意再玩、下一轮有哪些实际决策或变化，以及相应的时间负担。 |
| B06 | 审 | [游戏循环原型定稿](../skills/app-creator-workflow/references/decision-b.md#decision-b06) | 在 GDD 定稿后，最后送审自包含 HTML 原型。用户实际操作入口、行动、判定、反馈、结算与适用的继续或重开。 | 按玩法覆盖关键失败、退出和局间变化。原型只证明实际试玩的路径，正式工程另验。 |
| B07 | 审 | [非游戏产品定义](../skills/app-creator-workflow/references/decision-b.md#decision-b07) | 确认「产品方案」后，先勾选确认创意或跳过，再审阅「用户流程与功能设计」「交付范围与验收」。用户问题与产品价值随产品方案确认，可在末组附上交互原型。 | 指出哪个用户在哪一步获得什么价值，以及如何观察验证。以当前 PRD 的最后一项决定推进技术方案。 |
| B08 | 判 | [主路径与技术交接图](../skills/app-creator-workflow/references/decision-b.md#decision-b08) | 首次设计或实质调整主要路径时，在 GDD 的完整游戏循环或 PRD 的完整用户流程中配对提交可编辑 .drawio 和 PNG。技术方案按实际交接需要提供架构图或时序图。 | 沿入口、决策、反馈、结果及适用的失败、退出和恢复走查。纯文字调整可复用仍有效的图件。 |
| B09 | 验 | [检查审阅图件](../skills/app-creator-workflow/references/decision-b.md#decision-b09) | 在项目内配对保存 .drawio 源图和同一画布导出的完整 PNG，按正文相对路径同时引用两份文件。检查文件内容、路径和当前审阅轮次。 | 源图不超过 16 MiB，预览不超过 2 MiB。配对校验不能替代用户核对图中业务路径。 |
| B10 | 判 | [划分本批与后续需求](../skills/app-creator-workflow/references/decision-b.md#decision-b10) | 按 current、later、excluded 标明本批、后续或排除范围及理由。界定本批必须验收的状态、受众、目标端和异常分支。 | 从原始目标追到活跃模块和实际验收，保留未完成项与范围变更依据。 |
| B11 | 验 | [非游戏工程的项目基线](../skills/app-creator-workflow/references/decision-b.md#decision-b11) | 在需要绑定项目的工程入口查找同项目同栈的唯一 PROJECT，复核适用的立项、PRD 与技术方案决定。多个来源先明确唯一项目，已绑定的来源丢失时不能当作未登记。 | 未登记 PROJECT 的既有工程可按增量范围进入。RELEASE 的 prepare 初始化跳过产品项目绑定，实际发布另查前置。 |

<a id="rules-c"></a>

## C 阶段 3 · 架构、技术选型与模块边界

依据见 [方案选型](../skills/app-creator-workflow/references/professional-conventions.md)、[游戏架构](../skills/app-creator-workflow/references/game-architecture.md)、[多人会话](../skills/app-architecture/references/game-multiplayer.md)、[系统覆盖](../skills/app-creator-workflow/references/system-module-coverage.md)、[技术方案](../skills/app-workflow-control/references/game-project-stages.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| C01 | 判 | [新需求涉及技术选型](../skills/app-creator-workflow/references/professional-conventions.md#solution-selection) | 按技术方案选型顺序先查用户指定与既有实现，仅对剩余缺口依次评估官方、成熟社区、自研。多条可行路线尚待决定时，在技术方案卡的「技术路线」页选择。 | 核实版本、许可、维护、安全、性能和接入成本 |
| C02 | 判 | [多个对象出现相似功能](../skills/app-creator-workflow/references/professional-conventions.md#shared-module-extraction) | 按公共模块抽取条件核实多个已确认调用方稳定复用或运行必需的职责，优先由现有模块承接。 | 共享逻辑不代表共享状态 |
| C03 | 判 | [确定模块边界](../skills/app-creator-workflow/references/professional-conventions.md#module-responsibility-boundary) | 按模块边界与职责归属逐项确定职责和非目标、输入输出、状态权威、依赖方向、生命周期、失败恢复和可观察验收。 | 不能只按文件夹或画面划分 |
| C04 | 判 | [两个实例有差异](../skills/app-creator-workflow/references/readable-functional-prototype.md#instance-variation) | 按实例差异判定区分稳定机制、配置或业务数据、独立制作源。分别识别制作期复用、运行时切换、用户自由组合。 | 仅开放组合时核对合法组合和组合操作 |
| C05 | 判 | [存在网络同步或多人会话](../skills/app-architecture/references/game-multiplayer.md#session-state-authority) | 按会话状态权威逐类确定写入权、客户端可预测范围、冲突裁决、断线恢复和验证环境。 | 不能把本地展示当作多人权威 |
| C06 | 判 | [同一批有多模块依赖](../skills/app-creator-workflow/references/system-module-coverage.md#module-disposition) | 按模块实施状态区分 implement、reuse、defer、exclude、pending。本批需求关联的全部模块及其各级前置均须活跃。 | 复用也要验证当前适用性 |
| C07 | 审 | [游戏确认技术方案](../skills/app-creator-workflow/references/game-architecture.md#architecture-approval) | 按技术方案确认与版本冻结绑定实际产品决定、技术路线、方案文件与本栈模板版本和来源路径，明确入口、显示宿主、数据权威与跨模块接口。受影响章节在原卡复审通过后方可冻结。 | 全局宿主或权威归属改变时回本阶段 |
| C08 | 判 | [涉及性能目标](../skills/app-domain-toolkit/references/performance-optimization.md#performance-budget-decision) | 按性能目标与停止条件选定平台、关键路径、负载和预算来源。没有预算先测基线，保留待定指标。 | 相对改善不能证明达标，缺少目标环境时注明未验证 |

<a id="rules-d"></a>

## D 数据实体、属性与状态归属

依据见 [数据层判断](../skills/app-creator-workflow/references/workflow.md#module-data-layer)、[实体审阅](../skills/app-creator-workflow/references/module-entity-review.md)、[全局契约](../skills/app-workflow-control/references/foundation-data.md)、[全局校验](../skills/app-workflow-control/scripts/runtime/foundation-data.mjs)、[模块校验](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs)、[删除影响](../skills/app-workflow-control/scripts/runtime/module-entity-deletion.mjs)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| D01 | 判 | [发现一个业务名词](../skills/app-creator-workflow/references/workflow.md#entity-identification) | 沿正常、失败、重试、恢复路径找出谁产生、写入、读取它，何时失效。先确定事实，再命名对象。 | 阶段 3、4 和 V1 复用同一判断 |
| D02 | 判 | [已有权威记录能在所需时点提供事实](../skills/app-creator-workflow/references/workflow.md#entity-reuse) | 核对唯一写入方、更新时点和恢复要求后复用原记录。缓存可以用于展示，不能凭可读性认定为权威来源。 | 消费者的数量不决定实体数量 |
| D03 | 判 | [新增信息与现有记录同一所有者、同步创建销毁](../skills/app-creator-workflow/references/workflow.md#entity-field-boundary) | 优先增加字段。例如本次对局的结束原因。 | 若需单独重试、追踪或结算，重查独立性 |
| D04 | 判 | [值由确定的输入和规则随时重算](../skills/app-creator-workflow/references/workflow.md#derived-data-snapshot) | 记录依赖和公式。例如进度百分比、筛选后的条数。 | 历史结果要按当时规则留存时，重新判断快照归属 |
| D05 | 判 | [只描述当前交互或呈现](../skills/app-creator-workflow/references/workflow.md#interaction-state-ownership) | 组件或控制器管理显隐、选择、临时草稿、加载反馈。 | 关闭后须恢复时另找恢复来源 |
| D06 | 判 | [某项事实需要独立识别、独立权威状态或独立生命周期](../skills/app-creator-workflow/references/workflow.md#independent-entity) | 上述承载方式无法满足时才新建实体，写一句不可替代的理由。 | 三种信号不要求同时成立 |
| D07 | 判 | [只是需要保存](../skills/app-creator-workflow/references/workflow.md#data-persistence) | 先确定保存时点、恢复键、过期与清理。现有记录的一个字段也可以持久化。 | 存储方式与业务身份分别判断 |
| D08 | 判 | [跨模块、跨场景或跨会话共同解释业务事实](../skills/app-creator-workflow/references/workflow.md#shared-entity-ownership) | 阶段 3 明确权威和消费者，阶段 4 在本期共享契约登记适用实体。 | 共享样式、可计算展示值不自动升级为全局实体 |
| D09 | 判 | [仅由当前模块负责且需独立建模](../skills/app-creator-workflow/references/workflow.md#module-entity-ownership) | V1 登记本轮新增、变更和同一工作项仍有效的定义。纯依赖只引用。 | 共享契约发生实质变化回阶段 4 |
| D10 | 验 | [标准 FOUNDATION 走查数据](../skills/app-workflow-control/references/foundation-data.md#foundation-data-walkthrough) | 至少一条 checkedFlows，有流程 ID 和说明。global-data.json 绑定项目、基础工程和栈。 | 空清单也要说明走查依据。独立 light 修复沿用原有依据。 |
| D11 | 验 | [全局实体非空](../skills/app-workflow-control/references/foundation-data.md#global-entity-completeness) | 逐件检查 id、meaning、identity、owner、source、access、persistence、lifecycle、consumers、fields、verification。 | 消费者非空且不重复，验收引用已走查流程 |
| D12 | 验 | [模块实际使用全局实体](../skills/app-workflow-control/references/foundation-data.md#module-global-data) | dataLayer.globalData 绑定已完成的同项目同栈基础工程、所用实体 ID 与实际来源。 | 仅列使用的实体 ID 和对应路径。无共享依赖时省略引用，存在基础视觉来源时须同源。 |
| D13 | 验 | [模块需要独立实体](../skills/app-creator-workflow/references/module-entity-review.md#module-entity-completeness) | 核对唯一 id、meaning、identity、owner、fields、verification。验收按 kind 和 id 联合定位已登记的方案条目。 | 来源、读写、持久化和生命周期按需给出，填写后须有效 |
| D14 | 验 | [定义实体属性](../skills/app-creator-workflow/references/module-entity-review.md#entity-field-definition) | fields 非空，属性 ID 在所属实体内唯一，类型和含义明确。 | 名称用于展示，避免随改名换 ID |
| D15 | 验 | [V1 属性填写 constraints、update 或 impacts](../skills/app-creator-workflow/references/module-entity-review.md#field-rules-and-impacts) | 三项按需独立填写。已填约束和更新规则须明确。 | 仅在提供 impacts 时要求非空，逐项引用已登记条目或依赖并写明 effect。 |
| D16 | 验 | [本轮无需登记或保留本地实体定义](../skills/app-creator-workflow/references/module-entity-review.md#empty-module-records) | 按模块空清单判定填写 records 空数组和 noDataReason。有本地定义时移除该理由。 | 只用全局实体仍须填写 globalData，已有审阅记录时核对最终确认。 |
| D17 | 审 | [同一模块有多个本地实体](../skills/app-creator-workflow/references/module-entity-review.md#module-entity-incremental-review) | 一张卡展示全部实体，仅补确认新增、变更或缺有效决定的条目。 | 逐项决定可复用时仍须核对整卡封存，空清单见 D16。 |
| D18 | 审 | [新增、修改或删除属性](../skills/app-creator-workflow/references/module-entity-review.md#entity-field-changes) | 按属性变更与影响判定核对规则、消费者与验收，回写后逐条结清请求。 | 属性请求的 keys 只含原实体键，仅新增属性提供 fieldIds。回原卡复核。 |
| D19 | 审 | [要求删除实体](../skills/app-creator-workflow/references/module-entity-review.md#entity-deletion-impact) | 首次确认只交接影响分析。用户批准计划后迁移职责，仅移除 cancelImpactIds 明确取消的功能及专属条目。 | 保留共用条目，结清前复查验收引用。删除定义不授权清除真实数据。 |
| D20 | 验 | [变更完成或删至零项](../skills/app-creator-workflow/references/module-entity-review.md#entity-review-finalization) | 结清请求与草稿，按当前版本统一确认与封存，有数据反馈时绑定完整设计，回执写入后核对当前文件。 | 旧审批不能覆盖新定义 |

<a id="rules-e"></a>

## E 阶段 4 · 基础工程与全局视觉

依据见 [基础工程](../skills/app-project-foundation/SKILL.md)、[全局方案](../skills/app-creator-workflow/references/workflow.md#stage-4-visual-proposal)、[游戏架构](../skills/app-creator-workflow/references/game-architecture.md)、[参考调研](../skills/app-workflow-control/references/visual-reference-research.md)、[风格审阅](../skills/app-workflow-control/references/stage4-style-review.md)、[视觉范围](../skills/app-workflow-control/references/version-visual-gate.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| E01 | 判 | [新建或补齐基础工程](../skills/app-project-foundation/SKILL.md#foundation-scope) | 按最小骨架判定核对正式入口、公共服务与必要容器。标准 FOUNDATION 走查共享数据，独立 light 修复沿用已有依据。 | 已有工程只补缺口，结构回读与实际启动分开记录 |
| E02 | 判 | [游戏存在多个显示层](../skills/app-creator-workflow/references/game-architecture.md#game-display-layer-ownership) | 按显示层级与挂载职责核对场景内容、HUD、弹窗、提示和加载遮罩的层序、输入与清理。 | 从零游戏和明确采用模板的项目按模板核对，其他工程沿实际入口查挂载 |
| E03 | 判 | [纯服务、脚本或任务队列](../skills/app-creator-workflow/references/decision-e.md#decision-e03) | 沿正式入口核对配置、请求或任务处理、失败恢复和退出清理，并记录可复现的运行证据。 | 不要求无界面任务提供页面、屏幕方向或视觉稿。 |
| E04 | 判 | [产品需要全局视觉方向](../skills/app-creator-workflow/references/decision-e.md#decision-e04) | 先复用项目已有的市场、竞品、用户和视觉参考，补齐有来源的观察与适用理由，正式冻结前核对四类依据。 | 资料未齐可以预审，不能把缺失标记当作完整依据通过冻结。 |
| E05 | 审 | [游戏确定全局风格](../skills/app-creator-workflow/references/decision-e.md#decision-e05) | 先推荐画法并请用户确认，再以同一场景和镜头制作三张草图，分别探索配色、光影与氛围。审阅选中稿后确定对应视觉方向。 | 在专项卡确认适用设定。有 UI 时同卡三选一，再独立确认公共 UI 规范。确无 UI 时填写 `uiOmittedReason`。用户确认完整合成稿后才冻结。 |
| E06 | 审 | [应用确定全局风格](../skills/app-creator-workflow/references/decision-e.md#decision-e06) | AI 根据 PRD、目标用户、竞品调研和核心任务推荐一套视觉风格与界面策略并说明依据。用户确认或填写修改意见。确认后，以同一核心任务的三张完整代表页探索构图、配色、光影、氛围与控件形态，由用户选定整体风格。 | 在专项卡用三张独立 UI 稿供用户选一。以选中 UI 原图为主参考单独确认公共 UI 规范。适用的提前角色也须在合成前确认。用户确认完整合成稿后冻结。模块具体构图和状态覆盖留给 V2。 |
| E07 | 判 | [修改某模块视觉](../skills/app-creator-workflow/references/decision-e.md#decision-e07) | 先比较变更是否影响全局风格、承载方式、配色或冻结材料，再选择模块 V2 返修或回阶段 4 更新基线。 | 换选 UI 时重做公共规范与合成稿，原下游引用失效。局部控件变化按实际使用关系复验，保留无关成果。 |
| E08 | 验 | [后续对象引用基础工程](../skills/app-creator-workflow/references/decision-e.md#decision-e08) | 核对被引用基础工程与当前工作项的项目、技术栈、冻结状态和本次消费范围。 | 同时引用全局视觉和共享数据时，两者须指向同一基础工程。 |

<a id="rules-f"></a>

## F 阶段 5 · V1 功能、流程与依赖

阶段 5 各模块每批先完成 [V0 需求分析](../skills/app-workflow-control/references/requirement-exploration.md)和[生产分析](../skills/app-workflow-control/references/content-production.md#v0-生产分析卡)。全局需求可继承，已有方案或无新增建议也须记录本批分析。适用范围内的未决建议须先处理，无待决项不增加审批。

依据见 [模块拆分](../skills/app-creator-workflow/references/workflow.md#module-composition)、[方案检查](../skills/app-workflow-control/scripts/runtime/module-plan-rules.mjs)、[审阅卡](../skills/app-workflow-control/references/stage5-review-cards.md)、[功能依赖](../skills/app-workflow-control/references/function-dependencies.md)、[需求映射](../skills/app-creator-workflow/references/system-module-coverage.md)、[内容装配](../skills/app-domain-toolkit/references/level-assembly.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| F01 | 判 | [规划可重复生产的模块](../skills/app-creator-workflow/references/decision-f.md#decision-f01) | 对照本批代表实例或使用情境，区分稳定规则、内容配置、固定制作源与实际例外。 | 制作期复用、运行时切换和用户自由组合分别判定，不能据样例数量推断全部内容数量。 |
| F02 | 判 | [游戏首个正式模块](../skills/app-creator-workflow/references/decision-f.md#decision-f02) | 沿用阶段 2 试玩结论，V1 制定首版完整方案，按灰盒覆盖清单集成首版全部适用机制、变体和关键组合，实测后交用户试玩。闯关游戏明确首关与扩展方式，后续批次待首批 V4 验收归档后再定。V2、V3 只制作和验证第一关及必需的玩法系统与制关能力。 | 最小闭环仅供内部开发和回归。首批所有必要内容通过 V4 人工验收并归档后才能分批制作后续关卡，纯数据扩关复用宿主并取得本批灰盒试玩确认或明确跳过授权，阶段 7 核对最低承诺和本版已确认清单。 |
| F03 | 判 | [确定 V1 交付边界](../skills/app-creator-workflow/references/decision-f.md#decision-f03) | 依据本批产品范围列出适用机制、功能、状态、流程、步骤、转换、进度及可观察验收。 | 数据归属按实体规则判定。V3 验证本模块与实际依赖的组合，V4 由用户确认模块成果。阶段 6 联调跨模块路径，阶段 7 验收本版整体。 |
| F04 | 验 | [登记功能](../skills/app-creator-workflow/references/decision-f.md#decision-f04) | 为每个条目登记可验证的 acceptance，功能同时写 trigger、resolution 和 design，状态转换写 trigger。 | 每个使用该机制的流程都有可观察结果，另核对设计依据、边界、反馈及适用参数。 |
| F05 | 验 | [定义流程](../skills/app-creator-workflow/references/decision-f.md#decision-f05) | 每条流程至少关联一个已登记的功能、状态和步骤，核对流程 ID 与条目引用。 | 流程步骤允许重复，其他要求唯一的引用按合同去重。 |
| F06 | 验 | [定义状态转换](../skills/app-creator-workflow/references/decision-f.md#decision-f06) | 为流程指定初态并核对每条转换的起点和终点，保证登记状态可从初态到达。 | 外部对象的边界状态通过依赖引用，避免在本地重复定义权威状态。 |
| F07 | 验 | [同一流程有多个功能](../skills/app-creator-workflow/references/decision-f.md#decision-f07) | 为同流程每一对功能提供组合覆盖，写清共同作用、互斥、独立或优先级的实际裁决及验证。 | 互斥功能也必须覆盖，验证条目须属于该流程。 |
| F08 | 验 | [流程含三个及以上功能](../skills/app-creator-workflow/references/decision-f.md#decision-f08) | 在 simultaneousGroups 登记实际会同时触发的三项及以上功能组，并给出能覆盖整组的裁决。 | 没有多方同时触发时填写空数组，非空组须去重且属于当前流程。 |
| F09 | 验 | [准备冻结方案](../skills/app-creator-workflow/references/decision-f.md#decision-f09) | 核对非元素条目与适用流程覆盖，清空影响本批的未决问题和未使用组合。 | 静态 element 可没有交互流程，无适用内容按字段合同填写。 |
| F10 | 判 | [送审前出现同义条目](../skills/app-creator-workflow/references/decision-f.md#decision-f10) | 按触发条件、负责方、状态变化与业务结果判断是否重复，合并后同步调整流程和验收引用。 | 名称相似但适用条件或后果不同的功能分别保留。 |
| F11 | 审 | [模块方案进入审阅](../skills/app-creator-workflow/references/decision-f.md#decision-f11) | 展示完整模块关系图及可编辑源，再审阅体验、关键决定和本轮变更。 | 语义、范围及来源未变且仍有效的确认可以复用。 |
| F12 | 审 | [存在多个可见状态](../skills/app-creator-workflow/references/decision-f.md#decision-f12) | 先按会改变界面呈现或用户操作的可见状态整理文字方案和草图，明确进入及退出条件。 | 单纯数值变化不必机械拆分为多个显示状态。 |
| F13 | 验 | [依赖非视觉模块或集成结果](../skills/app-creator-workflow/references/decision-f.md#decision-f13) | 显示对象引用共享功能时，核对依赖来源的同项目、同栈、状态、用例和实际 PASS 文件。 | caseId 在当前显示对象内唯一，相关证据须覆盖当前 objectId。 |
| F14 | 验 | [显示层挂载到宿主](../skills/app-creator-workflow/references/decision-f.md#decision-f14) | 为每个 DISPLAY_LAYER 绑定实际 hostId 和 layerType，并验证对应宿主中的打开、关闭与恢复。 | 复用同一实现时仍须提供新宿主的组合证据。 |

<a id="rules-g"></a>

## G 阶段 5 · V2–V4 视觉、布局与素材

依据见 [视觉路线](../skills/app-workflow-control/references/version-visual-gate.md)、[多目标](../skills/app-workflow-control/references/multi-target-visual.md)、[审阅顺序](../skills/app-workflow-control/references/stage5-review-cards.md)、[资源制作](../skills/app-asset-workflow/SKILL.md)、[布局](../skills/app-ui-layout/SKILL.md)、[九宫格](../skills/app-workflow-control/references/app-nine-slice.md)、[正式接入](../skills/app-workflow-control/references/visual-asset-acceptance.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| G01 | 判 | [选择游戏场景路线](../skills/app-creator-workflow/references/decision-g.md#decision-g01) | 按实际对象选择 world-2d、game-ui 或显式 world-3d，三维场景使用对应空间合同。 | 二维、三维与承载玩法的 UI 按完整灰盒要求集成实跑。纯菜单和只读 HUD 沿用界面流程，循环必经的界面与操作仍须接通。 |
| G02 | 判 | [选择应用页面路线](../skills/app-creator-workflow/references/decision-g.md#decision-g02) | Flutter 和 Expo 的 PAGE 默认 figma-app，ESP32 按实际需求选择，纯设计提案明确标记 proposal。 | 交付等级与出图工具分别判定。阶段 5 的设计提案进入 V2 前必须完成 V0 需求分析和生产分析，提案不能冒充工程验收。 |
| G03 | 审 | [应用确定稿件来源](../skills/app-creator-workflow/references/decision-g.md#decision-g03) | App 默认使用 imagegen，直接采用 Figma 设计时记录用户明确决定、实际范围和来源。 | 设计路线名称本身不能推导稿件由 Figma 制作。 |
| G04 | 判 | [准备 V2 输入](../skills/app-creator-workflow/references/decision-g.md#decision-g04) | 从已确认的 V1 行为独立形成文字方案及视觉设计。阶段 4 全局稿仅作美术参考，不能作为正式候选、编辑底稿或模块确认依据。 | 发现影响业务规则或数据实体的遗漏时回 V1。 |
| G05 | 验 | [核对 V2 覆盖](../skills/app-creator-workflow/references/decision-g.md#decision-g05) | 对照 V1 的要素、步骤、状态及转换登记生产组和实际来源。 | 多状态核对 groups 和 states 的使用关系，同一组只维护一份结构。 |
| G06 | 验 | [二维场景包含多个目标](../skills/app-creator-workflow/references/decision-g.md#decision-g06) | 逐个登记唯一 targetId 和 candidateId，并关联场景、状态、视口、范围及目标图的实际文件。 | 覆盖清单须确认全部目标，单个目标的证据不能代替其余目标。 |
| G07 | 审 | [判断是否需要出稿](../skills/app-creator-workflow/references/decision-g.md#decision-g07) | V2 正式二维首制、独立页面或弹窗、整体布局和画风调整须先做完整主稿。新增或修改任何显示物体都要先出设计稿。局部修改可在原稿上改，只为未覆盖的变化补差异图。新稿和未经确认的旧稿在 V2.1 整卡送审。 | 用户一次确认主稿与必要差异稿后再拆解。原样复用已确认稿免重审。所有状态均有生产组及真实来源。 |
| G08 | 验 | [V2 图片拆解后进入布局](../skills/app-creator-workflow/references/decision-g.md#decision-g08) | 正式二维从已确认的完整主稿推理父级、定位参照、停靠、尺寸和适配。可复用 Figma 节点及其约束，导出同一完整视觉目标，公共结构只拆一次。 | 已选 Figma 节点充分表达结构时沿用其合同，避免重复要求图片拆解。 |
| G09 | 验 | [拆解后无保留元素](../skills/app-creator-workflow/references/decision-g.md#decision-g09) | 仅可选的辅助拆解记录允许用空 elements 和 noElementsReason 解释无保留项。正式二维主稿必须覆盖 V1 可见对象，组件和布局节点不能为空。 | 空清单必须有实际记录和理由，缺记录不能等同于空清单。 |
| G10 | 验 | [同一工作项有多张正式稿](../skills/app-creator-workflow/references/decision-g.md#decision-g10) | 多张稿件中的共用结构只提取一次，每个组记录实例、布局差异与实际消费者。 | 三维世界先确认机位稿，空间和模型沿专用合同交付，不做二维拆图。 |
| G11 | 判 | [决定静态图制作方式](../skills/app-creator-workflow/references/decision-g.md#decision-g11) | 先查能满足当前用途的正式资源，需要新制时遵从已确认的统一路线或逐素材选择 SVG 转 PNG、直接生图。 | 按素材用途核对透明度、尺寸、像素边界和目标中的实际加载。 |
| G12 | 判 | [图中含交互或动态内容](../skills/app-creator-workflow/references/decision-g.md#decision-g12) | 将可操作区域做成独立控件，把可变内容交给模板、配置或真实业务数据及运行挂点。 | 动态文字、按钮状态和可变实例不能烘进不可更新的背景。 |
| G13 | 验 | [Flutter、Expo、ESP32 采用九宫格](../skills/app-creator-workflow/references/decision-g.md#decision-g13) | 核对源图宽高不大于最小显示框与各实际显示框，固定角边及合成倍率为 1，中心尺寸为正。 | V3 按实际消费者采样，样本分别覆盖最小宽度和最小高度。 |
| G14 | 判 | [选择布局约束](../skills/app-creator-workflow/references/decision-g.md#decision-g14) | 根据真实父子关系、内容变化、视口、安全区、输入与焦点选择原生容器或约束。 | 游戏屏幕界面使用双轴停靠或适用的原生容器。 |
| G15 | 判 | [使用一次性布局脚本](../skills/app-creator-workflow/references/decision-g.md#decision-g15) | 首次写入后保存并回读目标，立即停用该目标的布局写入脚本并解除自动调用。 | V2 检查重复执行会跳过写入，后续直接增量修改正式布局源。 |
| G16 | 判 | [选择文字实现](../skills/app-creator-workflow/references/decision-g.md#decision-g16) | Unity 按 UniText 和 JSON 约定核对，Cocos、Phaser、Three.js 的静态文字按用途评估位图字体或文字图，Flutter 和 Expo 优先原生文本。 | 确有需要时可使用文字图片，动态文案仍须支持实际更新。 |
| G17 | 验 | [V2 接入正式目标](../skills/app-creator-workflow/references/decision-g.md#decision-g17) | 按当前栈的正式图文采集合同绑定正式入口、图片输出及其实际消费者，并与本批文字报告关联。 | 纯原生实现可以没有图片，不能套用不适用的其他栈采集字段。 |
| G18 | 验 | [Cocos、Phaser、Three.js 有文字](../skills/app-creator-workflow/references/decision-g.md#decision-g18) | V2 冻结正式入口和组件根，V2 比对正式集成来源，V3 独立采集当前运行的文字布局。 | V2 同次报告不能充当 V3 实际运行结果。 |
| G19 | 验 | [复用生产组](../skills/app-creator-workflow/references/decision-g.md#decision-g19) | 逐跳核对来源链的项目、技术栈、对象、宿主、确认材料与当前目标是否仍有效。 | 当前工作项复用有效来源，V3 重新验证消费者，V4 确认正式组合。 |
| G20 | 审 | [判断显示质量](../skills/app-creator-workflow/references/decision-g.md#decision-g20) | 提供与当前目标对应的截图和检查要点，由用户检查画面并确认显示结果。 | 技术测量与人工视觉结论分开记录，未获明确授权不自动分析截图。 |

<a id="rules-h"></a>

## H 阶段 5 · 三维场景、主体拆解与部件制作

依据见 [三维合同](../skills/app-workflow-control/references/world3d-scenes.md)、[建模](../skills/app-3d-modeling/SKILL.md)、[审阅卡](../skills/app-workflow-control/references/stage5-review-cards.md#model-breakdown)、[拆解检查](../skills/app-workflow-control/scripts/runtime/v4-model-breakdown.mjs)、[场景检查](../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs)、[贴图](../skills/app-3d-texturing/SKILL.md)、[场景制作](../skills/app-3d-scene-workflow/SKILL.md)、[网格优化](../skills/app-meshoptimize/SKILL.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| H01 | 验 | [申请三维世界路线](../skills/app-creator-workflow/references/decision-h.md#decision-h01) | 确认工作项是五个游戏技术栈中的世界 SCENE，再登记 world-3d 路线和本批空间范围。V1 默认制作可玩灰盒，取得工坊试玩确认或明确跳过授权，另按风险验证空间方案。V2 先确认机位稿再制作正式场景。 | 页面、瞬态显示层和普通游戏界面沿各自路线，不以三维路线跳过门禁。 |
| H02 | 判 | [三维世界包含 HUD](../skills/app-creator-workflow/references/decision-h.md#decision-h02) | 在同一场景工作项分别登记世界空间和 HUD 的范围、来源与目标，V2 确认各自适用的状态和视口。 | 纯世界无需补造二维目标，世界与 HUD 的最终组合须在 V3 验证。 |
| H03 | 判 | [确定三维资产单位](../skills/app-creator-workflow/references/decision-h.md#decision-h03) | 按能够独立制作、复用和装配的对象或组团确定稳定 assetId，记录单位、尺寸、轴向、原点、连接与消费接口。 | 同一资产的正视、侧视等参考视图共用一个资产身份，部件编号另作拆解标识。 |
| H04 | 审 | [确定模型来源](../skills/app-creator-workflow/references/decision-h.md#decision-h04) | 对每个资产核对实际来源，选择已有资产、目标栈原生构件、Meshy 新制或 Blender 直接建模，并记录适用范围和决定依据。 | 新制路线须有用户真实选择，路线选择不自动授权付费、上传或其他外部操作。 |
| H05 | 判 | [判定三维首件风险](../skills/app-creator-workflow/references/decision-h.md#decision-h05) | 依据本批尺寸、接口、碰撞、通行、绑定和导入变化区分高低风险。高风险先用代表件或必要组合在目标引擎验证，再安排扩量。 | 覆盖同一范围和版本的有效首件证据可以复用，无需每次重新制作。 |
| H06 | 审 | [整理主体拆解](../skills/app-creator-workflow/references/decision-h.md#decision-h06) | 新制外部网格在 V2 按组记录主体结构、参考视图、部件和装配关系。 | 复用模型、原生构件和新制部件分别记录来源与消费者。 |
| H07 | 验 | [绑定主体拆解来源](../skills/app-creator-workflow/references/decision-h.md#decision-h07) | 将模型来源、部件和导入事实绑定到当前资产组。 | V2 核对实际规格、图件和工程来源，不逐件等待批准。 |
| H08 | 判 | [按拆解制作部件](../skills/app-creator-workflow/references/decision-h.md#decision-h08) | 按批准的部件编号分配制作范围，向制作者交接对应视图、尺寸、连接面、枢轴、装配位置和交付要求。 | 每个部件保持可追溯编号并装回所属主体，整件 assetId 保持稳定。 |
| H09 | 审 | [Meshy 新制模型](../skills/app-creator-workflow/references/decision-h.md#decision-h09) | 依次核对 Meshy 原始网格、Blender 整理后的拓扑与 UV，以及适用的 PBR 与法线。 | 各步绑定实际工件，V4 在正式工程中检查最终效果。 |
| H10 | 判 | [简化网格或制作 LOD](../skills/app-creator-workflow/references/decision-h.md#decision-h10) | 先依据目标平台及实际预算判断减面需要，保留原模型，再对适用静态网格生成候选并检查轮廓、接缝、材质分区和 UV。 | 本仓库减面工具仅接受自包含静态三角网格 GLB。蒙皮、动画、形变目标、外部贴图或不支持的扩展须走相应建模流程。 |
| H11 | 验 | [组装并验证三维场景](../skills/app-creator-workflow/references/decision-h.md#decision-h11) | V3 从正式场景入口跟踪当前资产、模型绑定和实际消费者，验证导入、挂载、运行及交互，V4 取得用户显示确认。 | 仅 HUD 返修且模型规格及绑定未变时可保留有效模型证据，当前场景组合仍须复验。 |

<a id="rules-i"></a>

## I 跨阶段 · 客户端启动、加载、弹层与反馈

依据见 [启动与切换](../skills/app-creator-workflow/references/workflow.md)、[显示归属](../skills/app-domain-toolkit/references/reference-domain-display-ownership.md)、[提示规则](../skills/app-domain-toolkit/references/ui-copy-principles.md)、[启动屏](../skills/app-domain-toolkit/references/system-launch-screen.md)、[反馈周期](../skills/app-domain-toolkit/references/feedback-lifecycle.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| I01 | 审 | [确定客户端显示语言](../skills/app-creator-workflow/references/decision-i.md#decision-i01) | 客户端确认支持语言、回退语言和是否允许手动切换。按设备语言初始化，未匹配时默认使用英语，已有明确选择直接沿用。 | 回退语言必须在支持清单中。仅在多语言且开启手动切换时在设置中提供语言选择。无界面任务跳过。 |
| I02 | 判 | [自有移动端启动链](../skills/app-creator-workflow/references/decision-i.md#decision-i02) | 新建或改变自有移动端启动链时，核对系统启动屏资源、原生配置及过渡到首个实际画面的时机。 | 平台托管的加载使用宿主能力，不能把自建页面冒充系统启动屏。 |
| I03 | 判 | [前台切换场景或页面](../skills/app-creator-workflow/references/decision-i.md#decision-i03) | 页面或场景跳转默认由全局宿主的全屏组件接管，独立背景铺满视口，主体等比完整，进度和提示在安全区内独立布局。全屏隔离输入，目标所需的远程请求归入该次跳转。仅必要的远程数据或资源加载失败且可安全重试时，才按需提供重试。进度依据真实总量或当前阶段，说明就绪条件、请求替代和失败恢复。 | 同步完成不人为延时，后台预取不占用全局阻塞层。 |
| I04 | 判 | [异步打开弹窗](../skills/app-creator-workflow/references/decision-i.md#decision-i04) | 首次异步加载弹窗或等待打开所需的数据时，复用场景内资源和前台远程请求的等待层。同步就绪时直接打开。广告在后台静默准备，不触发等待层。 | 模板缓存命中不能单独证明数据已就绪，后台预取和自动重试保持静默。 |
| I05 | 判 | [多个加载请求重叠](../skills/app-creator-workflow/references/decision-i.md#decision-i05) | 每次前台请求取得独立令牌并配对释放。跳转加载进度页优先，和场景内等待层互斥。交接后按有效宿主及剩余令牌恢复显示和输入。 | 较早请求完成或取消不能关闭仍在等待的新请求遮罩。 |
| I06 | 判 | [自有弹窗生命周期](../skills/app-creator-workflow/references/decision-i.md#decision-i06) | 宿主只保留空弹窗层，受理打开时按需加载模板并新建实例。关闭时停止业务活动，退场结束或宿主退出时销毁实例。 | 只缓存模板，业务状态另存。游戏中同一宿主的同一弹窗从加载到退场互斥，参数不同也不重开。 |
| I07 | 判 | [业务错误与提示方式](../skills/app-creator-workflow/references/decision-i.md#decision-i07) | 普通业务错误用 Toast，需用户确认或选择才弹窗，后台加载和重试失败静默。游戏的业务成功提示也用 Toast，技术错误与后台任务只留脱敏诊断。 | 只告知用户受影响的业务结果。相同 Toast 每次有效触发均立即独立展示，不去重、不排队、不覆盖。 |
| I08 | 判 | [交付弹窗或提示层](../skills/app-creator-workflow/references/decision-i.md#decision-i08) | 真实弹窗和提示层以 DISPLAY_LAYER 工作项覆盖 V1–V4，Toast 按实际类型声明 layerType 并关联宿主。 | 公共样式与组件存在不能代替各实际宿主的运行组合验证。 |
| I09 | 判 | [多种反馈同时触发](../skills/app-creator-workflow/references/decision-i.md#decision-i09) | 为同一业务事件明确权威结果、视觉和音频反馈的触发关系，以及取消、退出和场景切换时的清理责任。 | 先核对业务只生效约定次数，再核对反馈不会因重复回调残留或重复结算。 |

<a id="rules-j"></a>

## J 跨阶段 · 玩法、关卡、动画与资源专项

依据见 [玩法](../skills/app-gameplay-development/SKILL.md)、[平衡](../skills/app-game-balance/SKILL.md)、[关卡](../skills/app-level-design-2d/SKILL.md)、[动画](../skills/app-animation/SKILL.md)、[帧动画](../skills/app-domain-toolkit/references/frame-animation-execution.md)、[绑定](../skills/app-character-rigging/SKILL.md)、[换皮](../skills/app-spine-reskin/SKILL.md)、[音频](../skills/app-audio/SKILL.md)、[插件](../skills/app-runtime-plugins/SKILL.md)、[性能](../skills/app-domain-toolkit/references/performance-optimization.md)、[图片](../skills/app-image-optimization/SKILL.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| J01 | 判 | [玩法循环影响资源或进度](../skills/app-creator-workflow/references/decision-j.md#decision-j01) | 沿输入、合法条件、资源消耗、权威结算、反馈和终局追踪一轮玩法，分别定义成功、失败、重试及重开后的状态。 | 动画和特效消费权威结果，快速重复输入与中断恢复须按规则处理，不能让同一业务事件重复扣除或发放。 |
| J02 | 判 | [判断难度或经济异常](../skills/app-creator-workflow/references/decision-j.md#decision-j02) | 记录规则的单位、收入、消耗、成长曲线和玩家行为假设，比较典型路径与会暴露问题的极端路径。 | 资源负值、溢出、死锁和无限循环需按实际规则检查，模型推演与真实试玩结果分别记录。 |
| J03 | 判 | [新增二维关卡](../skills/app-creator-workflow/references/decision-j.md#decision-j03) | 在正式关卡数据或编辑器中组织起终点、可达路线、碰撞、挑战、检查点和复活条件，交付可编辑来源。 | 配置和摆放调整与新增玩法机制分别追踪，规则变化交还相应玩法职责。 |
| J04 | 判 | [识别动画需求](../skills/app-creator-workflow/references/decision-j.md#decision-j04) | 在 V2 对照状态、流程和反馈列出需制作、修订或复用的动作，记录触发、时长、循环、打断、关键事件和消费者。 | V2 资源制作与 V3 实际运行分别留证，动作设计完成不代表接入完成。 |
| J05 | 审 | [选择二维帧动画来源](../skills/app-creator-workflow/references/decision-j.md#decision-j05) | 在 V2 为每个动作选择生图或视频抽帧并随动作方案确认。目标采样和正式播放帧率均须大于零且不超过 24 FPS。 | 同一动作的最终帧序列沿用已选来源，切换路线时更新方案和受影响确认。 |
| J06 | 判 | [角色变形与挂接](../skills/app-creator-workflow/references/decision-j.md#decision-j06) | 根据目标动作确定二维或三维绑定路线，核对骨架、权重、变形范围、挂点、姿势和适用重定向映射。 | 按目标运行环境检查极限姿势、穿插和变形，静止姿势不能证明动态可用。 |
| J07 | 判 | [Spine 换皮](../skills/app-creator-workflow/references/decision-j.md#decision-j07) | 对照目标 Spine 版本、骨架、槽位、附件与图集建立映射，只重建受影响的源文件和产物。 | 在目标运行环境验证实际动画、替换和姿态，静态贴图可见不足以证明动作可用。 |
| J08 | 判 | [声音需求分流](../skills/app-creator-workflow/references/decision-j.md#decision-j08) | 区分声音素材制作、播放、录音和实时语音，按实际能力确定触发、停止、音量、前后台行为及适用权限。 | 单纯播放不自动增加录音权限，分别报告资源交付、试听和目标平台验证。 |
| J09 | 判 | [Three.js 扩展能力](../skills/app-creator-workflow/references/decision-j.md#decision-j09) | 针对实际物理查询、导航、解码或后处理需求核对已有扩展的版本、初始化、调用入口和运行成本，再决定是否新增能力。 | 检查加载失败、降级、更新和释放，不能以插件安装成功代替实际消费验证。 |
| J10 | 判 | [定位性能问题](../skills/app-creator-workflow/references/decision-j.md#decision-j10) | 明确目标平台、关键场景、负载和指标，先建立基线并量测瓶颈，再选择有依据的优化及同条件复测。 | 明确预算时达到目标并完成必要回归后停止，缺少预算或目标环境时记录待定指标和未验证项。 |
| J11 | 判 | [静态图片压缩](../skills/app-creator-workflow/references/decision-j.md#decision-j11) | 明确要求压缩时盘点格式、像素尺寸、透明通道与用途。适用的静态图默认做一次 256 色感知量化并按原格式编码。明确选择 WebP 时跳过量化，直接做有损或无损编码。仅在体积缩小时采用候选并保留原件。 | 压缩授权不包含转格式、缩放、裁切或重排图集，视觉效果由用户人工检查。 |

<a id="rules-k"></a>

## K 跨阶段 · 渠道、广告与 SDK

依据见 [统一约束](../skills/app-creator-workflow/references/workflow.md)、[渠道选择](../skills/app-release/references/channel-sdk-selection.md)、[渠道复用](../skills/app-release/references/channel-sdk-reuse.md)、[初始化](../skills/app-domain-toolkit/references/reference-architecture-sdk-initialization.md)、[广告](../skills/app-ad-integration/SKILL.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| K01 | 审 | [渠道 SDK 选择](../skills/app-creator-workflow/references/decision-k.md#decision-k01) | 单个或多个渠道存在待选能力时，汇总适用必接项、可选项、依赖、互斥、材料和复用缺口，取得覆盖完整范围的选择。 | 全不选仅适用于可选项。存在未决可选项时，必接和可选 SDK 均暂停接入，独立工作可继续。 |
| K02 | 判 | [复用渠道适配](../skills/app-creator-workflow/references/decision-k.md#decision-k02) | 对已选且有现成实现的渠道，按实际宿主、语言、技术栈和能力复用具名接口，项目补配置和业务接线。 | 未支持能力保留缺口，登录、广告、支付、分享与平台数据分别核验，不能假设同名能力合同相同。 |
| K03 | 判 | [确定广告模式](../skills/app-creator-workflow/references/decision-k.md#decision-k03) | 无广告范围不接入广告。模拟模式仅在已规划触发点返回标记的模拟成功。真实广告只按已确认能力和渠道范围接入。 | 模拟成功只能验证业务调用和反馈，不能作为真实广告展示或收益证明。 |
| K04 | 判 | [原生 MAX Banner 显示](../skills/app-creator-workflow/references/decision-k.md#decision-k04) | 原生 MAX Banner 仅覆盖当前画面无有效内容的区域，显示前和内容变化时检查遮挡。 | 动态内容进入该区域时隐藏，恢复后再检查。不能缩放游戏区、改变比例或预留广告空位。 |
| K05 | 判 | [多个 SDK 初始化](../skills/app-creator-workflow/references/decision-k.md#decision-k05) | 各 SDK 按实际依赖异步初始化，首帧、加载、页面切换和结算不等待无关 SDK 整批完成。 | 调用具体能力前仍须满足其就绪、授权和平台前置条件，未满足时按合同跳过或返回状态。 |
| K06 | 判 | [受条件限制的服务](../skills/app-creator-workflow/references/decision-k.md#decision-k06) | 分开检查基础界面可用性和各项服务的身份、年龄、时段、交易或宿主条件，确定允许与受限操作。 | 条件未满足时按实际合同限制对应玩法或交易并反馈状态，不能据此阻断不依赖该服务的界面。 |
| K07 | 判 | [隐私交互与 SDK](../skills/app-creator-workflow/references/decision-k.md#decision-k07) | 将项目明确要求的隐私交互与 SDK 初始化分别设计，逐项核对所选能力和平台真实前置条件。 | SDK 存在本身不能推导新增隐私弹窗或用户已授权，受限制能力在前置完成前不得使用。 |

<a id="rules-l"></a>

## L 实施计划、执行批次与证据

依据见 [执行合同](../skills/app-workflow-control/references/implementation-execution.md)、[系统覆盖](../skills/app-creator-workflow/references/system-module-coverage.md)、[执行状态](../skills/app-workflow-control/scripts/runtime/execution-state.mjs)、[结果记录](../skills/app-workflow-control/scripts/runtime/records.mjs)、[验证等级](../skills/app-creator-workflow/references/verification.md)、[受保护动作](../skills/app-workflow-control/scripts/runtime/constants.mjs)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| L01 | 验 | [准备执行包](../skills/app-creator-workflow/references/decision-l.md#decision-l01) | 逐项关联本批需求、活跃模块、设计来源、实施或复用单元及验收命令，冻结对应来源路径。 | 当前需求和各级必要前置均须有真实覆盖，实施后不得通过删项或后置缩小冻结范围。 |
| L02 | 验 | [安排执行顺序](../skills/app-creator-workflow/references/decision-l.md#decision-l02) | 按实际前置安排单元数组，序号从 1 连续递增，依赖只能指向已安排的更早批次。 | 控制器只按数组组织和校验批次，不自动拓扑排序或启动命令进程。 |
| L03 | 验 | [尝试并行](../skills/app-creator-workflow/references/decision-l.md#decision-l03) | 只有依赖已满足且写入范围互斥时才安排并行组，同组单元连续出现并至少包含两项。 | 无并行组时各单元串行，共享、集成和发布单元保持串行。 |
| L04 | 验 | [核定文件所有权](../skills/app-creator-workflow/references/decision-l.md#decision-l04) | 并行先按职责和依赖分工。提供路径提示时核对父子关系、大小写及链接别名，普通实现不要求预列全部文件。 | 并行所有权不接受通配符、符号链接祖先或硬链接别名，不同串行批次可复用公共路径。 |
| L05 | 验 | [变更冻结计划](../skills/app-creator-workflow/references/decision-l.md#decision-l05) | 执行后发现依赖、顺序、路径或验收命令需要变化时，走 RETURN 修订计划并建立新的证据目录和执行记录。 | 旧结果可留作历史，不能用它证明变更后的计划已通过。 |
| L06 | 验 | [推进下一批](../skills/app-creator-workflow/references/decision-l.md#decision-l06) | 当前批每个单元均有有效 PASS 结果后，才推进下一批。 | 并行组内可以乱序登记，未提交或失败的单元不能跳过。 |
| L07 | 验 | [提交命令证据](../skills/app-creator-workflow/references/decision-l.md#decision-l07) | 每条冻结命令对应真实输出、命令序号和退出结果，静默命令使用标准采集记录。 | 空文件或人工填写的成功文字不能证明命令执行，历史冻结证据需与可变业务文件分开保存。 |
| L08 | 判 | [选择测试等级](../skills/app-creator-workflow/references/decision-l.md#decision-l08) | 按影响选择 T0 内容检查、T1 定向验证、T2 模块验证或 T3 完整验证。实施后说明推荐等级、理由、范围和拟执行命令，再自动验证。 | 影响扩大或证据不足时补验。高风险跨模块或发布前的 T3 包含全量测试、构建及已授权的关键流程冒烟。 |
| L09 | 判 | [处理失败与未执行项](../skills/app-creator-workflow/references/decision-l.md#decision-l09) | 分别记录已通过、失败、受阻和未执行的范围，修复后复验失败项及受影响链路。 | 后续定向复验不能改写原全量失败结果，环境缺失不能标记通过。 |
| L10 | 审 | [核对受保护操作](../skills/app-creator-workflow/references/decision-l.md#decision-l10) | 对真机、外部写入、签名、上传、发布、付费和破坏性操作逐一核对实际动作、目标与明确授权。 | 普通本地验证或其他动作获准，不自动扩大受保护操作的授权范围。 |

<a id="rules-m"></a>

## M 阶段 6–7 · 跨模块与最终集成

依据见 [阶段流程](../skills/app-creator-workflow/references/workflow.md)、[生产覆盖](../skills/app-workflow-control/scripts/runtime/production-coverage.mjs)、[最终集成](../skills/app-workflow-control/scripts/runtime/final-integration.mjs)、[需求映射](../skills/app-workflow-control/scripts/runtime/integration-system-coverage.mjs)、[来源检查](../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs)、[证据](../skills/app-workflow-control/scripts/runtime/artifacts.mjs)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| M01 | 判 | [核对跨模块交接](../skills/app-creator-workflow/references/decision-m.md#decision-m01) | 从真实入口追踪上游输出、下游消费、返回和适用异常恢复，验证状态与控制权交接。 | 按实际路径覆盖重复进入、加载、网络中断和资源清理，未涉及的分支不虚构。 |
| M02 | 判 | [同一功能用于多个宿主](../skills/app-creator-workflow/references/decision-m.md#decision-m02) | 对每个实际宿主分别核对触发、上下文、状态交接、关闭和恢复。 | 共享实现或单对象通过不能自动证明其他宿主的组合行为。 |
| M03 | 验 | [收集正式视觉对象](../skills/app-creator-workflow/references/decision-m.md#decision-m03) | 最终组合的正式页面、场景和显示层引用同项目同栈已完成 V4 的实际对象及当前功能基线。 | 只完成 V2 的设计提案可作为设计交付，不能冒充正式生产对象完成。 |
| M04 | 验 | [纳入独立非视觉模块](../skills/app-creator-workflow/references/decision-m.md#decision-m04) | 使用 systemSources 登记实际独立模块或集成工作项，核对项目、技术栈、来源版本及证据。 | 非视觉模块使用真实工作项和实施包，不创建虚构页面占位。 |
| M05 | 验 | [冻结最终范围](../skills/app-creator-workflow/references/decision-m.md#decision-m05) | 实施前冻结对象及用例，核对项目、技术栈、版本和所需生产范围。 | 对象和用例集合非空且标识唯一，状态和步骤按实际登记的生产范围判断。 |
| M06 | 验 | [建立最终覆盖映射](../skills/app-creator-workflow/references/decision-m.md#decision-m06) | 逐来源将本批需求及完整模块集合映射到最终用例、执行单元和冻结验收命令。 | 纳入实际功能基线、共享模块、跨模块及前批来源，按来源版本双向追溯。 |
| M07 | 验 | [证明最终用例已执行](../skills/app-creator-workflow/references/decision-m.md#decision-m07) | 最终用例指向指定执行单元实际登记的同一命令输出，并绑定当前候选与原路径。 | 仅有相同命令文字，或拼接其他版本的输出，不能证明本次用例通过。 |
| M08 | 判 | [验证完整体验](../skills/app-creator-workflow/references/decision-m.md#decision-m08) | 沿游戏适用的学习、挑战、结算和重试路径，或应用产品目标及恢复路径，检查实际组合。 | 分列自动验证、实际观察和待用户确认部分，避免扩大已验证范围。 |

<a id="rules-n"></a>

## N 返工、复用与阶段重置

依据见 [返工](../skills/app-workflow-control/scripts/runtime/workflow-return.mjs)、[三维生命周期](../skills/app-workflow-control/scripts/runtime/world3d-lifecycle.mjs)、[阶段重置](../skills/app-workflow-control/references/workshop-stage-reset.md)、[状态图](../skills/app-workflow-control/scripts/runtime/constants.mjs)、[增量生产](../skills/app-domain-toolkit/references/incremental-production.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| N01 | 判 | [定位最早失效依据](../skills/app-creator-workflow/references/decision-n.md#decision-n01) | 任何修改先评估影响。根据实际变化追踪需求、全局基线、模块方案和工程证据，确定最早失效的决定、需要同步修改的消费者与只需复验的路径。 | 记录返工原因、影响范围和依赖，保留与变化无关且仍有效的依据。 |
| N02 | 验 | [判定返工门禁失效](../skills/app-creator-workflow/references/decision-n.md#decision-n02) | 按恢复状态与实际影响域计算 F 门禁失效范围，视觉阶段编号单独判断。 | 需求影响 F0 至 F4，恢复到基线、方案或实施分别从 F1、F2 或 F3 起失效，具体视觉与对象影响域按控制器分支核对。 |
| N03 | 验 | [恢复受阻或返工](../skills/app-creator-workflow/references/decision-n.md#decision-n03) | BLOCKED 按原状态恢复并核验所需条件，RETURN 按原因和影响范围准备新的证据轮次。 | 按允许的状态转换操作，COMPLETE 无直接后继，阶段重置有单独入口。 |
| N04 | 判 | [局部对象发生变化](../skills/app-creator-workflow/references/decision-n.md#decision-n04) | 核对变化对象的源、宿主、消费者和引用版本，保留仍有效的决定并补做受影响验证。 | 共享依赖、实际组合或资源版本变化时，旧通过范围不能自动沿用。 |
| N05 | 审 | [重置审阅或阶段](../skills/app-creator-workflow/references/decision-n.md#decision-n05) | 在工坊总览核对项目、审阅或目标阶段，填写原因后直接确认。 | 普通局部修订不自动清除整阶段记录，删除工作流或工程文件为独立选择。 |

<a id="rules-o"></a>

## O 技术栈识别与平台差异

依据见 [路由](../skills/app-creator-workflow/references/task-routing.md)、[初始化](../skills/app-creator-workflow/references/workflow.md#client-initialization)、[unity](../skills/app-stack-unity/SKILL.md)、[cocos](../skills/app-stack-cocos/SKILL.md)、[phaser](../skills/app-stack-phaser/SKILL.md)、[threejs](../skills/app-stack-threejs/SKILL.md)、[roblox](../skills/app-stack-roblox/SKILL.md)、[flutter](../skills/app-stack-flutter/SKILL.md)、[expo](../skills/app-stack-expo/SKILL.md)、[taro](../skills/app-stack-taro/SKILL.md)、[esp32](../skills/app-stack-esp32/SKILL.md)、[nodejs](../skills/app-stack-nodejs/SKILL.md)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| O01 | 判 | [Unity](../skills/app-creator-workflow/references/decision-o.md#decision-o01) | 核对 Assets、ProjectSettings/ProjectVersion.txt、关联编辑器与实际启动场景。按目标平台回读场景、预制体和文本绑定。 | 游戏选一个设计方向。桌面窗口可调大小时，按选定方向核对视口，不假定固定宽高比。序列化引用放普通目录。仅按键加载时使用 `Resources/`，跨目录核对键唯一性。 |
| O02 | 判 | [Cocos Creator](../skills/app-creator-workflow/references/decision-o.md#decision-o02) | 核对 Creator 工程配置、编辑器版本、资源库和启动场景，沿组件脚本追到节点及序列化资源引用。 | 游戏保持一个设计方向。Web 入口按宿主能力提供方向提示或限制并检查适配。先按 `app-stack-cocos/references/resource-policy.md` 确定消费者与加载方式。默认编辑器序列化引用和普通目录，动态入口先论证再核查实际消费。 |
| O03 | 判 | [Phaser](../skills/app-creator-workflow/references/decision-o.md#decision-o03) | 确认目标模块依赖 phaser，实际入口创建 Game 并注册 Scene。核对缩放配置、场景启动顺序与退出清理。 | 游戏选定一个设计方向，浏览器窗口旋转不自动引出第二套设计。 |
| O04 | 判 | [Three.js](../skills/app-creator-workflow/references/decision-o.md#decision-o04) | 沿实际入口确认谁创建渲染器、场景和相机，谁拥有帧循环。仅依赖 three 或加载三维资源不足以认定整个产品的主栈。 | 游戏保持一个设计方向。窗口尺寸变化时核对画布、相机和输入映射。 |
| O05 | 判 | [Roblox](../skills/app-creator-workflow/references/decision-o.md#decision-o05) | 核对目标 Studio Place 或确实映射到该 Place 的 Rojo 项目。区分客户端与服务端入口，遵循实际宿主的设备、加载和传送机制。 | 按目标设备、输入方式和实际配置确定方向。支持双方向时分别核对，不把 Studio 模拟结果当真机证据。 |
| O06 | 判 | [Flutter](../skills/app-creator-workflow/references/decision-o.md#decision-o06) | 核对 pubspec.yaml 的 Flutter 配置、实际 Dart 入口与路由，结合工具链和依赖锁定版本确认目标应用。 | 横屏、竖屏或双方向按已确认范围执行。双方向分别设计、冻结并验证目标。 |
| O07 | 判 | [Expo](../skills/app-creator-workflow/references/decision-o.md#decision-o07) | 确认目标应用依赖 expo，核实实际应用配置、启动入口或文件路由以及本次目标平台。 | 仅选定双方向时分别准备两个方向的设计、冻结与验收依据。 |
| O08 | 判 | [Taro](../skills/app-creator-workflow/references/decision-o.md#decision-o08) | 核对 @tarojs/taro 或 @tarojs/cli、config/index.*、应用入口、目标端覆盖配置与 taro build --type 的实际取值。 | 按本次目标端核实能力与验证范围，避免只匹配某一种配置文件扩展名。 |
| O09 | 判 | [ESP32](../skills/app-creator-workflow/references/decision-o.md#decision-o09) | 同时核对 ESP-IDF 工程、目标板型和设备屏幕 GUI 入口，再追踪显示驱动、输入、存储与资源配置。 | 依据实际屏幕和硬件确定方向与资源边界。主机检查与真机证据分开，真机运行需明确授权。 |
| O10 | 判 | [Node.js](../skills/app-creator-workflow/references/decision-o.md#decision-o10) | 追到实际服务启动命令、请求处理、任务或队列消费者，核对配置来源、失败处理和退出清理。 | 纯服务端模块无需界面语言、方向或视觉阶段。前端构建依赖 Node 不能证明产品无界面。 |

<a id="rules-p"></a>

## P 阶段 8 · 发布准备与实际发布

依据见 [发布技能](../skills/app-release/SKILL.md)、[平台审阅](../skills/app-workflow-control/references/platform-release-review.md)、[清理](../skills/app-artifact-cleanup/SKILL.md)、[产物检查](../skills/app-workflow-control/scripts/runtime/artifacts.mjs)、[状态图](../skills/app-workflow-control/scripts/runtime/constants.mjs)。

| 编号 | 类型 | 触发条件 | 判定与处理 | 边界或验收 |
| --- | --- | --- | --- | --- |
| P01 | 判 | [研发完成后的发布工作项](../skills/app-creator-workflow/references/decision-p.md#decision-p01) | 建立 RELEASE，默认 prepare 只进行发布准备。已登记完整项目实际发布时，绑定并复核已完成的最终集成。 | 准备任务和未登记 PROJECT 的独立任务沿各自合同，研发验收通过不等于发布授权。 |
| P02 | 审 | [确定平台与渠道](../skills/app-creator-workflow/references/decision-p.md#decision-p02) | 按本批实际目标核实必需配置、选定 SDK、材料、环境和工程接入状态。 | 未选择的可选能力不因存在模板而自动启用，缺失材料按受影响平台和功能记录。 |
| P03 | 审 | [选择发布前优化](../skills/app-creator-workflow/references/decision-p.md#decision-p03) | 额外性能检查、性能优化和图集处理按用户已有选择分别执行。 | 尚未决定的专项只暂停相关工作，独立本地准备可继续，准备任务不自动授权改写资源。 |
| P04 | 判 | [清理候选与临时产物](../skills/app-creator-workflow/references/decision-p.md#decision-p04) | 先核对实际引用、正式输入、运行依赖、冻结证据和可再生产物，再按授权范围清理。 | 删除或修改构建输入后须重建受影响候选并复验，仍被引用或归属不明的材料保留。 |
| P05 | 验 | [登记发布准备结果](../skills/app-creator-workflow/references/decision-p.md#decision-p05) | 准备工作项登记唯一 PASS 的 release-preparation，核对工作项、技术栈、阶段和独立非空材料。 | 平台范围和项目绑定还须按适用平台流程核实，准备结果不能作为实际发布凭证。 |
| P06 | 审 | [执行实际发布](../skills/app-creator-workflow/references/decision-p.md#decision-p06) | 实际发布前逐项核对 F4 中已批准的动作、目标和真实用户消息，再进入发布状态。 | 已绑定最终集成时，批准还须匹配 finalIntegrationRef 的路径，签名、上传与发布分别检查授权范围。 |
| P07 | 验 | [报告发布结果](../skills/app-creator-workflow/references/decision-p.md#decision-p07) | 检查 release-result 与已批准的动作、目标、用户消息和实际执行材料一致，并绑定适用的最终集成路径。 | 分别报告准备完成、实际发布完成及受阻平台，缺少真实结果不能标记已上线。 |

## 需要结合具体项目定案的边界

- **实体必要性**　独立生命周期可能只是一次界面交互。用失败重试或跨会话恢复的反例，说明现有记录为什么不能承载。
- **权威冲突**　本地缓存、服务端记录和离线操作同时存在时，逐项明确可写方、冲突裁决和恢复依据。项目尚未选定同步方案时保留未决点。
- **历史结果**　公式或配置会变时，先判断能否复原当时输入，再决定保留版本、快照还是独立流水。
- **验收边界**　字段齐全只能证明信息已登记。实体划分是否合理、玩法是否成立、视觉是否符合预期，分别需要业务走查、实际体验和人工确认。
