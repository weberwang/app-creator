---
name: app-quality-review
description: "基于可复现证据审核功能、视觉、无障碍、性能、平台差异和回归风险并推动问题闭环。"
---

# 质量审核与性能验证

游戏大场景及复杂 App 流程按[分批生产与整体收口](../app-domain-toolkit/references/incremental-production.md#批次完成与整体收口)分别核对本批功能、累计覆盖和当前正式组合；对照冻结的必要路径、状态及步骤报告已覆盖和未验证范围，用户视觉／体验确认独立记录。

使用可复现的证据发现并归类质量问题，区分工程正确性、用户体验和性能风险，清楚标出未验证部分。

当前目标是 Unity 交付包体时，选读原生模式列出的 `unity-build-size.md`，绑定同一候选的构建报告和交付文件。帧时序问题继续按实际 CPU、GPU 或资源瓶颈验证。

偶发、难复现、跨模块、性能回归或修复后复发且原因不明的问题，按[疑难缺陷诊断](../app-diagnosing-bugs/SKILL.md)建立可区分故障的反馈、定位首次偏离并同条件复验；原因明确的缺陷沿现有修复流程处理。

需要实际运行或试玩时，按[运行验证与试玩执行](references/runtime-validation.md)核对候选与可复用实例，执行受影响路径、采集真实证据，并在成功或异常后释放本任务会话和输入。游戏、App 及无界面服务分别使用实际宿主与检查方式；状态、交互及人工视觉／体验结论分开记录。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。以下共用步骤不能跳过所选原生适配规定的操作顺序、资源格式与平台边界；必要的用户确认按协议执行。

## 输入

- 明确版本与变更范围；验收条件、目标设备/浏览器和性能预算；可复现的运行入口、日志与问题记录。

## 共用操作步骤

游戏音效任务按[试听与返修](../app-audio/references/sfx-production.md#audition)分别核对文件技术检查、真实运行及用户人工听感，覆盖本批适用的单音、连续操作和实际上下文。将变体重复、时序、混音和生命周期问题关联现有 QA 用例及局部修订；解码、采样峰值或 RMS 通过不能代替听感和平台播放结论。

非游戏客户端按[App 音频工作流](../app-domain-toolkit/references/app-audio.md)只检查本批已启用的用途：提示的重复与静音、内容播放的进度／切页／中断、录音或语音的取消与结果归属，以及适用的平台通知。文件技术、实际行为和用户人工听感分别记录；不强制无音频 App 制作素材，也不把未验证的权限、后台或原生运行能力标为通过。

游戏方案阶段先按[玩家视角方案审查](../app-domain-toolkit/references/game-characteristics.md#player-review)核对创意与核心循环的完整体验推演，记录具体问题、依据及后续验证问题。相关机制实现前核对方案问题的处理去向，V1 与后续真实参与者观察继续验证已交接的假设。

本批关卡／场景按内容分流完成搭建与必要功能验证后、交用户确认整体场景前，按[方案单次审查](../app-domain-toolkit/references/game-design-exploration.md#review)联合核对玩法与空间依据、尺度、镜头和覆盖风险；3D 核对白模运行，2D 核对平面布局及占位，UI 保持原流程。与同一方案的当前稿审查合并，修改后先定向复验失败项及实际变化的行为、语义和结构，再等待人工反馈；不自动重复全量审美评议或代为确认。正式模型替换后仍复验受影响功能和用户显示，不将概念图或代理审查当作运行证据。

当前视觉设计稿完成后，按[单次用户视角审查](../app-asset-workflow/references/art-review.md#当前设计稿的单次用户视角审查)核对需求、可编辑节点和可测结构事实；设计稿截图与运行截图默认由用户检查，未获明确授权不得自动分析或代写视觉 PASS。已有这轮记录时沿用，不借换代理或修改版本重开；后续工程验证及人工显示确认分别记录。

1. 按[增量变化影响](../app-creator-workflow/references/professional-conventions.md#incremental-change-impact)确定实际影响与重验范围，按[质量证据与返修复验约定](../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)确认被测快照、目标平台和可复用运行实例；把功能、布局/无障碍、性能、资源、存档/网络等风险映射到具体检查项。涉及可见内容时，按[有界复核](../app-asset-workflow/references/interface-intent.md#bounded-review)沿主任务完整推演一次，并选一个适用高压或异常情境，主动检查能力语义、真实父子边界、内容空间及视觉一致性；合入已有单次审查和交付检查，不新增报告或审查轮次。可测结构与合同由代理检查，实际画面及无文字意图可读性按原人工规则验收。
2. 先跑最小冒烟和关键路径，再扩展边界/状态组合；自动化用例引用已有测试、断言及原始结果，手工检查或缺陷复现才补充必要前置、步骤、预期与实际，不逐条抄写通过用例。涉及素材分批接入时按[代表性接入与分批协作](../app-asset-workflow/SKILL.md#代表性接入与分批协作)检查，V4 样本试接不代替 V5 正式组合按适用范围的完整回归。游戏任务按[QA 用例映射](../app-domain-toolkit/references/game-characteristics.md#qa)追踪特点、规则来源、功能/对象和验证结果，复用 V1 专项证据，在 V5 与最终集成重验实际受影响组合及完整游玩周期；不对普通应用或服务器套用游戏检查。
3. 性能检查按 [C08 性能目标与停止条件](../app-domain-toolkit/references/performance-optimization.md#performance-budget-decision)分别判断预算达成情况与相对基线的变化。记录源／资源快照、设备、构建及采样模式、场景／负载、缓存条件、预热、采样窗口和原始数据。同条件比较适用的冷／热路径、首次／缓存命中与反复进出，不凭一次波动或平均 FPS 推断改善。优化后检查成本转移、副作用和功能回归，标明无可辨收益、退化或未验证的项目及停止依据。
4. 按[架构模块契约](../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)审查实际改动的退化及必要局部重构。涉及跨模块交接时，按 [C03 模块边界与职责归属](../app-creator-workflow/references/professional-conventions.md#module-responsibility-boundary)核对正常与失败路径的实际写入方、恢复责任和可观察结果。将发现按影响、频率、可绕过性和证据可信度分级，并按[质量证据与返修复验约定](../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)分开记录观察事实、推测根因与建议修复。
   需要审查实现时，先固定本次基线、被审版本及实际改动范围，包括纳入本工作项的未提交改动。对同一范围分别核对 F1 需求符合性和 F2 领域及工程质量：从原始需求、有效决定与验收反查遗漏和错误，再从实际新增或改变的对外行为反查来源及超出范围的行为；质量侧检查项目规范、领域要求、职责边界与回归风险。关联具体需求与代码位置，分别给出结论；需求来源缺失或基线无法确定时标明未验证并继续可执行的检查。测试、运行输出和用户视觉／体验确认继续分别按 F3 与人工结论记录。
5. 按[质量证据与返修复验约定](../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)核对重构前的行为保护与永久回归测试，只复验失败或受实际影响的区域及必要回归；环境、输入或快照失效时重新检查相关通道，新增副作用时扩展覆盖。游戏从 V1 进入正式组合或调整规则、资源、时基等内容时，按[回归清单](../app-domain-toolkit/references/game-characteristics.md#regression)关联实际变化、用例、可复用证据及当前重验结果。
6. 按[质量证据与返修复验约定](../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)引用已有验证结果，只补失败、阻断、未运行、环境限制和剩余风险，不另建 QA 汇总报告，不替用户宣告体验验收。游戏内容和体验调整按[关卡与试玩规范](../app-domain-toolkit/references/game-content-playtesting.md#playtest)保留必要观察、人工反馈和调整后的复验引用；区分模型/求解器覆盖与真实游玩结论。

## 关键边界

国内渠道游戏按[首页健康游戏忠告](../app-release/references/channel-platform-integration.md#国内渠道健康游戏忠告)检查全文、地区适用及实际首页挂载；仅在启动屏或设置页出现不算满足。运行截图由用户人工检查完整可读、换行、安全区及遮挡，尚无人工结论时不得标为显示验收通过。

涉及渠道 SDK 时，按[分类与统一接入](../app-release/references/channel-sdk-selection.md#统一接入与验证)核对真实选择来源、必接依据、已选能力及依赖、未选能力无副作用、平台配置和实际候选一致；有待选项却在确认前新增安装／复制或接线本批 SDK 的情况须记录并返修。已有选择可复用，不把模板默认值、预选或超时当确认；无法取得当前材料或宿主证据时分别报告未验证。

目标涉及已选渠道时，按[渠道接入任务与完成条件](../app-release/references/channel-platform-integration.md#接入任务与完成条件)及对应专项核对当前包身份、真实宿主、初始化、生命周期、隐私拒绝及适用广告／支付失败路径。TapTap CLI 另核对命令退出码、JSON 业务结果和写后查询，预览、上传、绑定、提审与上线各有独立结果。分别记录每个渠道／终端和实际环境，检查资质／审核资料与候选一致，不以本地替身、浏览器、Editor 或单一商店通过代替其他渠道结果。

同包复用时按[平台选择验证](../app-release/references/channel-platform-integration.md#导出方案与运行时平台选择)覆盖各支持宿主、微信内 H5 与小游戏区分、未选 SDK 未加载、未知／冲突识别、重复初始化及加载失败；本地模拟不能标为正式平台通过。

有文件交付时按[工作流输出文件规范](../app-creator-workflow/references/output-files.md)核对实际路径、合同要求的格式及内容；存在版本、依赖或下游消费者时核对其真实引用。区分结果文件、单元实际改动文件、命令原始输出及人工资料，错误位置、断链、覆盖冻结内容或仅有计划／成功摘要均不能算完整交付，未运行和人工待确认分别报告。

涉及客户端打包或商业依赖变化时，按[内购 SDK 必要性与移除](../app-release/references/release-readiness.md#内购-sdk-必要性与移除)核对实际功能、引入者、移除或保留依据及最终包。无内购但专用 SDK 仍入包、只禁用按钮/初始化，或强删共享依赖导致其他能力损坏均须修复；未构建/未检查的平台不能标成 SDK 已移除，真实交易不属于自动验证范围。

涉及商店文案与素材时，按[商店文案与展示素材制作](../app-release/references/store-marketing-assets.md#任务安排与完成条件)核对填写字段、实际平台规格、截图和录屏来源、当前内容、卖点、顺序、制作源及导出文件。规格与引用可技术检查，实际截图和成品画面交用户人工确认，待确认项列入发布清单。

涉及清理或集成／候选收尾时，按[项目清理任务与验证](../app-artifact-cleanup/references/project-cleanup.md)核对实际动作、工作流记录有效引用及受影响消费者；涉及提交或发布时核对对应去向，委派或跨角色交接时核对责任人。检查实际执行、受影响工作项的可读／续接、导入／构建及功能回归证据。只有清单或文件减少不能算已清理，未知归属和未验证项保留并报告，冻结确认及原始输出不得重新生成冒充历史。

以下布局、Toast、弹窗、文本与显示条款仅用于实际客户端界面。Node.js 服务器按本栈原生模式检查接口、数据、并发、任务与生命周期，不要求 UI 能力或人工视觉验收。

- Android、iOS/iPadOS 启动相关改动按[系统启动屏验收](../app-domain-toolkit/references/system-launch-screen.md#任务安排与完成条件)检查原生配置、随包资源和首帧衔接；分别核对冷/暖启动及热恢复、方向与明暗模式的适用证据。Unity Editor 或应用内启动页不能代替系统启动链路；实际画面由用户人工检查，未获授权不发起真机验收。
- 按[Toast 上飘与淡出动画](../app-domain-toolkit/references/ui-copy-principles.md#toast-上飘与淡出动画)检查默认时间线、200 个逻辑单位的向上位移与同步淡出、并发实例隔离、复用重置和减少动态效果分支；实际显示效果及安全区由用户人工确认。
- 按[弹窗公共设计方案](../app-domain-toolkit/references/reference-domain-display-ownership.md#弹窗公共设计方案)及[Toast 视觉任务](../app-domain-toolkit/references/ui-copy-principles.md#toast-视觉任务)核对“全局视觉设计稿冻结 → 所需弹窗公共方案 → Toast 方案 → 各自实现与验收 → 业务接入”，或复用了仍适用的方案与有效完成记录。检查公共组件及真实消费者、独立 DISPLAY_LAYER、Toast 的 `layerType=toast`、单一实际宿主及 V1–V5 证据；其他弹窗和宿主的内容、适配及组合结果分别记录。早期业务功能实施及 V1 不以公共显示层视觉交付为前置，Toast 设计不等待全部业务弹窗完成。

- 按[场景与弹出层统一加载](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)核对唯一加载服务与显示层、场景不透明／弹窗半透明样式及场景优先级、目标就绪与输入交接；覆盖连续／重复切换、旧场景保留及按预算先卸载后的安全恢复、场景退出关闭旧宿主弹窗、共享资源不被误取消或释放、失败／超时／取消和迟到回调。核对宿主中的弹窗共用一个父节点层，该层初始为空；首次触发才加载，打开时实例直接挂到该层，退场结束后实例已从树中移除并销毁，弹窗缓存中只保留预制体，执行任务已停止，重开从同一预制体创建新实例读取当前数据且无重复订阅；业务状态与接口数据不混入资源缓存。并发任务各自释放令牌，后台任务静默，百分比有真实依据；提供加载过渡资料由用户人工检查闪白、半成品布局、覆盖及衔接，不凭静态规则宣称运行或视觉通过。

- 按[错误提示形式](../app-domain-toolkit/references/ui-copy-principles.md#错误提示形式)核对普通业务错误使用 Toast、需要确认的使用弹窗、后台加载及重试失败保持静默，并验证相同提示每次有效触发均立即使用独立实例、不去重、不排队，空闲实例复用时旧回调不影响新展示；业务重复或失效回调不得重复投递结果；需要确认的流程不能依赖 Toast 自动消失。

- 按[文本宽度、缩放与换行](../app-ui-layout/references/relative-layout.md#文本宽度缩放与换行)核对固定行宽、按用途选定的模式及具体最小字号：标题/按钮保持单行并在下限内自动缩放，长描述自然换行且完整可读；内容撑宽、低于下限、长描述被裁切或以缩小抵消系统字体放大均须修复。
- 组件检查同时读取当前栈文本配置指南，核对真实组件类型、版本、原生属性和值；无内置最小字号的组件须有实际下限检测及失败处理，不能把固定宽度、maxLines、关闭换行、裁切模式或整体缩放当作完整适配。文档示例存在不等于目标工程运行通过。
- 项目存在编辑器布局时，按[布局控制权](../app-domain-toolkit/references/editor-display-authoring.md#编辑器位置关系的控制权)核对脚本位置写入是否有明确功能依据、限定范围及结束策略，并验证编辑器调整能在启动、启用和刷新后生效；无功能依据的覆盖作为缺陷处理。
- 对新增显示元素，按[增量显示约束](../app-domain-toolkit/references/reference-domain-display-ownership.md#新增显示元素的增量约束)核对正式源与实际实例的父级、位置参照、尺寸、层序和输入，以及受影响的布局/资源材料和当前验证证据；不能仅凭元素出现、旧页面已通过或编辑器已保存判定完成。
- 涉及新增能力、依赖或通用基础设施时，按 [C01 技术方案选型顺序](../app-creator-workflow/references/professional-conventions.md#solution-selection)核对来源、版本与适用性证据。用户指定或沿用既有实现时，核对指定范围或复用依据。团队自行选型时，采用社区方案须核对官方方案的缺口，选择自研须核对官方和社区方案各自的缺口。发现无依据的重复实现时列为审查问题，由实施者修复并定向复验。
- 按 [C02 公共模块抽取条件](../app-creator-workflow/references/professional-conventions.md#shared-module-extraction)核对新增公共模块的调用路径或运行必要性。复用规则时检查各调用方在相同条件下的结果是否一致，独立状态是否互不干扰。仅凭代码或外观相似，不能要求合并业务模块。
- 涉及多人共享状态时，按 [C05 会话状态权威](../app-architecture/references/game-multiplayer.md#session-state-authority)关联请求、权威裁决和各端反馈。竞争场景核对实际到达的请求和有效结算次数，重连场景核对恢复来源及结果。区分单端、模拟与实际多端证据。
- 测试报告不能把未运行或受环境限制的项目标为通过；视觉显示由用户人工检查，除非用户明确授权自动分析。
- 跨端检查的工具、统计指标和布局断点由当前栈及设备配置决定。

- 涉及隐私或 SDK 时，按[隐私流程与 SDK 解耦](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#隐私流程与-sdk-解耦)审查模块依赖、自动初始化副作用和实际用途授权约束；确认隐私弹窗及同意管理等业务未被默认扩展，仅对明确范围内或已有业务检查状态所有者与撤回行为；核对真实验证证据，不能只检查隐私弹窗或广告模块。

## 交付

已选 TapTap 时，另按[运行时能力完成条件](../app-release/references/taptap-runtime-integration.md#能力选择与完成条件)与[材料和政策](../app-release/references/taptap-materials-policy.md)核对本语言的真实覆盖、服务开通、回调安全、交易／奖励幂等和法定限制，分别报告模拟、官方依赖编译和真实宿主证据；不以存在封装或 CLI 成功推断业务通过。

- 涉及加载显示时按[任务拆解与交接](../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)核对服务、设计、素材、正式接入及验证的真实交付，按适用范围覆盖消费入口和宿主；跨角色交接时核对责任及相关依赖。加载逻辑或资源导入通过而正式视图缺失时列为交付缺口，人工显示确认缺失时保留待确认，不合并为整项完成。
- 按[当前项目知识](../app-creator-workflow/references/professional-conventions.md#current-project-knowledge)核对受影响的现行说明与接手入口，引用历史证据但不将其当作当前验证结论。
- 普通审查按[精简交付](../app-creator-workflow/references/output-files.md#精简交付)反馈结论及必要缺口，快照、复现、性能及复验细节引用已有证据，不重复输出测试矩阵或另写审查报告；不为审查创建网页或启动服务。

## 当前技术栈的原生流程

先根据仓库实际依赖与项目配置确认当前 `app-stack-*`，再打开同目录的 [native-adapters.json](native-adapters.json)。按 `when` 选择 `mode`，从 `path` 指向的本栈原生手册中定位 `section` 章节，只读取该模式及其明确需要的脚本、模板和校验器；同栈同能力的多个模式在同一本手册内维护。
使用共用读取工具：`node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-quality-review [sourceSkill]`。单模式可省略来源，多模式必须指定清单中的 `sourceSkill`；输出所选章节、直接公共依赖及按需资源路径，不递归加载其他模式。维护本技能仓库时将 `.agents/skills/` 换为 `skills/`。
若 manifest 未列当前栈，继续使用该栈 `app-stack-*` 中的原生规范/索引及适用公共流程；这本身不代表能力缺失。仅当已声明并选中的原生手册或模式章节未随安装提供时才报告阻断。公共工作流只在 `sharedWorkflows[].stacks` 包含当前栈时读取；`onDemand: true` 的参考按当前任务选择，读取器仅列出路径。不要加载其他栈模式或臆造接口；栈未确认且会影响实现时先澄清。
