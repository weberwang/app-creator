# 质量审核与性能验证专项说明

## 测试选择与复验

1. 按[增量变化影响](../../app-creator-workflow/references/professional-conventions.md#incremental-change-impact)确定实际影响与重验范围，按[质量证据与返修复验约定](../../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)确认被测快照、目标平台和可复用运行实例；把功能、布局/无障碍、性能、资源、存档/网络等风险映射到具体检查项。涉及可见内容时，按[有界复核](../../app-asset-workflow/references/interface-intent.md#bounded-review)沿主任务完整推演一次，并选一个适用高压或异常情境，主动检查能力语义、真实父子边界、内容空间及视觉一致性；合入已有单次审查和交付检查，不新增报告或审查轮次。可测结构与合同由代理检查，实际画面及无文字意图可读性按原人工规则验收。
2. 先跑最小冒烟和关键路径，再扩展边界/状态组合；自动化用例引用已有测试、断言及原始结果，手工检查或缺陷复现才补充必要前置、步骤、预期与实际，不逐条抄写通过用例。涉及素材分批接入时按[代表性接入与分批协作](../../app-asset-workflow/SKILL.md#代表性接入与分批协作)检查，V2 样本试接不代替 V3 正式组合按适用范围的完整回归。游戏任务按[QA 用例映射](../../app-domain-toolkit/references/game-characteristics.md#qa)追踪特点、规则来源、功能/对象和验证结果，复用 V1 专项证据，在 V3 与最终集成重验实际受影响组合及完整游玩周期；不对普通应用或服务器套用游戏检查。
3. 性能检查按 [C08 性能目标与停止条件](../../app-domain-toolkit/references/performance-optimization.md#performance-budget-decision)分别判断预算达成情况与相对基线的变化。记录源／资源快照、设备、构建及采样模式、场景／负载、缓存条件、预热、采样窗口和原始数据。同条件比较适用的冷／热路径、首次／缓存命中与反复进出，不凭一次波动或平均 FPS 推断改善。优化后检查成本转移、副作用和功能回归，标明无可辨收益、退化或未验证的项目及停止依据。
4. 按[架构模块契约](../../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)审查实际改动的退化及必要局部重构。涉及跨模块交接时，按 [C03 模块边界与职责归属](../../app-creator-workflow/references/professional-conventions.md#module-responsibility-boundary)核对正常与失败路径的实际写入方、恢复责任和可观察结果。将发现按影响、频率、可绕过性和证据可信度分级，并按[质量证据与返修复验约定](../../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)分开记录观察事实、推测根因与建议修复。
   需要审查实现时，先固定本次基线、被审版本及实际改动范围，包括纳入本工作项的未提交改动。对同一范围分别核对 F1 需求符合性和 F2 领域及工程质量：从原始需求、有效决定与验收反查遗漏和错误，再从实际新增或改变的对外行为反查来源及超出范围的行为；质量侧检查项目规范、领域要求、职责边界与回归风险。关联具体需求与代码位置，分别给出结论；需求来源缺失或基线无法确定时标明未验证并继续可执行的检查。测试、运行输出和用户视觉／体验确认继续分别按 F3 与人工结论记录。
5. 按[质量证据与返修复验约定](../../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)核对重构前的行为保护与永久回归测试，只复验失败或受实际影响的区域及必要回归；环境、输入或快照失效时重新检查相关通道，新增副作用时扩展覆盖。游戏从 V1 进入正式组合或调整规则、资源、时基等内容时，按[回归清单](../../app-domain-toolkit/references/game-characteristics.md#regression)关联实际变化、用例、可复用证据及当前重验结果。
6. 按[质量证据与返修复验约定](../../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)引用已有验证结果，只补失败、阻断、未运行、环境限制和剩余风险，不另建 QA 汇总报告，不替用户宣告体验验收。游戏内容和体验调整按[关卡与试玩规范](../../app-domain-toolkit/references/game-content-playtesting.md#playtest)保留必要观察、人工反馈和调整后的复验引用；区分模型/求解器覆盖与真实游玩结论。

## 专项质量检查

- 有界面时，按[最小充分信息表达](../../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)从方案追到真实控件。切换语言、数据和状态，检查重复标签是否回填、读屏名称与状态是否同步、删字后是否遗留空槽或缩小热区。按实际范围覆盖游戏 HUD、非游戏工具栏与表单。核对必要字段标签、支付金额和币种、删除对象及不可恢复后果等信息在决定前仍可见，用户指定或平台强制的文字与依据一致。插件自身用 `node --test skills/app-workflow-control/scripts/ui-information.test.mjs` 离线回归通用表达与交稿阻断。

- Android、iOS/iPadOS 启动相关改动按[系统启动屏验收](../../app-domain-toolkit/references/system-launch-screen.md#任务安排与完成条件)检查原生配置、随包资源和首帧衔接；分别核对冷/暖启动及热恢复、方向与明暗模式的适用证据。Unity Editor 或应用内启动页不能代替系统启动链路；实际画面由用户人工检查，未获授权不发起真机验收。
- 按[Toast 上飘与淡出动画](../../app-domain-toolkit/references/ui-copy-principles.md#toast-上飘与淡出动画)核对安全区上半区水平居中、中心默认距顶边为可用高度的 1/3。覆盖并发、换行和横竖屏切换，检查重排后提示整体及轨迹均在上半区内，实例独立播放与清理。核对原地淡入、停留、上飘与同步淡出的时长和缓动曲线。上飘默认 200 个逻辑单位，空间不足时以提示上缘到安全区顶边的可用距离为限，减少动态效果时只取消位移。实际显示效果、安全区和遮挡情况由用户人工确认。
- 按[弹窗公共设计方案](../../app-domain-toolkit/references/reference-domain-display-ownership.md#弹窗公共设计方案)及[Toast 视觉任务](../../app-domain-toolkit/references/ui-copy-principles.md#toast-视觉任务)核对“全局视觉设计稿冻结 → 所需弹窗公共方案 → Toast 方案 → 各自实现与验收 → 业务接入”，或复用了仍适用的方案与有效完成记录。检查公共组件及真实消费者、独立 DISPLAY_LAYER、Toast 的 `layerType=toast`、单一实际宿主及 V1–V4 证据；其他弹窗和宿主的内容、适配及组合结果分别记录。早期业务功能实施及 V1 不以公共显示层视觉交付为前置，Toast 设计不等待全部业务弹窗完成。

- 按[场景与弹出层统一加载](../../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)核对阶段 4 全局视觉确定后的两份设计稿、确认依据与正式视图。验证场景内加载和前台远程请求共用默认背景透明的紧凑等待组件，跳转默认由全局宿主挂载带独立背景的全屏组件，采用独立加载场景时核对必要依据。对照跳转完整画面稿，在项目实际宽高比下核对背景等比覆盖、主体等比完整显示，进度、文字和必要的恢复操作在安全区内独立布局。检查快速完成时无闪现、慢加载时反馈持续、失败时清理并安全回退。纯本地场景、随包资源、缓存命中均无重试功能或按钮占位。仅本次远程数据或远程资源加载失败且可安全重试时，才按需验证重试。有广告时核对准备期间无全局或局部提示、无输入阻断，实际展示后不被遮挡。并发时跳转优先、无叠加，完成后仅恢复仍有效的等待，核对目标就绪与输入交接；覆盖连续／重复切换、目标可显示后撤下跳转组件及失败后的安全恢复、场景退出关闭旧宿主弹窗、共享资源不被误取消或释放、失败／超时／取消和迟到回调。并发任务各自释放令牌，后台任务静默，百分比有真实依据。提供加载过渡资料由用户人工检查闪白、半成品布局、覆盖及衔接，不凭静态规则宣称运行或视觉通过。
- 核对宿主中的弹窗共用一个父节点层，该层初始为空；首次触发才加载，打开时实例直接挂到该层，退场结束后实例已从树中移除并销毁，弹窗缓存中只保留预制体，执行任务已停止，重开从同一预制体创建新实例读取当前数据且无重复订阅；业务状态与接口数据不混入资源缓存。

- 按[错误提示形式](../../app-domain-toolkit/references/ui-copy-principles.md#错误提示形式)核对普通业务错误使用 Toast、需要确认的使用弹窗、后台加载及重试失败保持静默。相同提示每次有效触发都立即独立展示，不去重、不排队、不覆盖。业务重复或失效回调不得重复投递结果。应用和设备复用空闲实例时另验重置和旧回调隔离。
- 五个游戏栈按[游戏弹窗与 Toast 生命周期](../../app-domain-toolkit/references/reference-domain-display-ownership.md#game-overlay-lifecycle)及[运行证据](../../app-workflow-control/references/game-project-stages.md#game-overlay-lifecycle)核对空宿主、按需加载、只缓存模板、无预建或池化。加载、入场、展示和退场时分别更换参数重触发同一弹窗，核对同宿主无重复实例，销毁后重开得到新实例。验证首次加载时相同 Toast 并发、分别销毁、宿主退出及迟到回调隔离。覆盖业务成功与失败提示、需选择的流程、无业务影响的技术错误及后台任务，检查诊断脱敏，面向玩家只反馈实际业务结果。

- 按[文本宽度、缩放与换行](../../app-ui-layout/references/relative-layout.md#文本宽度缩放与换行)核对固定行宽、按用途选定的模式及具体最小字号：标题/按钮保持单行并在下限内自动缩放，长描述自然换行且完整可读；内容撑宽、低于下限、长描述被裁切或以缩小抵消系统字体放大均须修复。
- 组件检查同时读取当前栈文本配置指南，核对真实组件类型、版本、原生属性和值；无内置最小字号的组件须有实际下限检测及失败处理，不能把固定宽度、maxLines、关闭换行、裁切模式或整体缩放当作完整适配。文档示例存在不等于目标工程运行通过。
- 项目存在编辑器布局时，按[布局控制权](../../app-domain-toolkit/references/editor-display-authoring.md#编辑器位置关系的控制权)核对脚本位置写入是否有明确功能依据、限定范围及结束策略，并验证编辑器调整能在启动、启用和刷新后生效；无功能依据的覆盖作为缺陷处理。
- 对新增显示元素，按[增量显示约束](../../app-domain-toolkit/references/reference-domain-display-ownership.md#新增显示元素的增量约束)核对正式源与实际实例的父级、位置参照、尺寸、层序和输入，以及受影响的布局/资源材料和当前验证证据；不能仅凭元素出现、旧页面已通过或编辑器已保存判定完成。
- 涉及新增能力、依赖或通用基础设施时，按 [C01 技术方案选型顺序](../../app-creator-workflow/references/professional-conventions.md#solution-selection)核对来源、版本与适用性证据。用户指定或沿用既有实现时，核对指定范围或复用依据。团队自行选型时，采用社区方案须核对官方方案的缺口，选择自研须核对官方和社区方案各自的缺口。发现无依据的重复实现时列为审查问题，由实施者修复并定向复验。
- 按 [C02 公共模块抽取条件](../../app-creator-workflow/references/professional-conventions.md#shared-module-extraction)核对新增公共模块的调用路径或运行必要性。复用规则时检查各调用方在相同条件下的结果是否一致，独立状态是否互不干扰。仅凭代码或外观相似，不能要求合并业务模块。
- 涉及多人共享状态时，按 [C05 会话状态权威](../../app-architecture/references/game-multiplayer.md#session-state-authority)关联请求、权威裁决和各端反馈。竞争场景核对实际到达的请求和有效结算次数，重连场景核对恢复来源及结果。区分单端、模拟与实际多端证据。
- 测试报告不能把未运行或受环境限制的项目标为通过；视觉显示由用户人工检查，除非用户明确授权自动分析。
- 跨端检查的工具、统计指标和布局断点由当前栈及设备配置决定。

- 涉及隐私或 SDK 时，按[隐私流程与 SDK 解耦](../../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#隐私流程与-sdk-解耦)审查模块依赖、自动初始化副作用和实际用途授权约束；确认隐私弹窗及同意管理等业务未被默认扩展，仅对明确范围内或已有业务检查状态所有者与撤回行为；核对真实验证证据，不能只检查隐私弹窗或广告模块。

## 渠道和候选审核

国内渠道游戏按[首页健康游戏忠告](../../app-release/references/channel-platform-integration.md#国内渠道健康游戏忠告)检查全文、地区适用及实际首页挂载；仅在启动屏或设置页出现不算满足。运行截图由用户人工检查完整可读、换行、安全区及遮挡，尚无人工结论时不得标为显示验收通过。

涉及渠道 SDK 时，按[分类与统一接入](../../app-release/references/channel-sdk-selection.md#统一接入与验证)核对真实选择来源、必接依据、已选能力及依赖、未选能力无副作用、平台配置和实际候选一致；有待选项却在确认前新增安装／复制或接线本批 SDK 的情况须记录并返修。已有选择可复用，不把模板默认值、预选或超时当确认；无法取得当前材料或宿主证据时分别报告未验证。

目标涉及已选渠道时，按[渠道接入任务与完成条件](../../app-release/references/channel-platform-integration.md#接入任务与完成条件)及对应专项核对当前包身份、真实宿主、初始化、生命周期、隐私拒绝及适用广告／支付失败路径。TapTap CLI 另核对命令退出码、JSON 业务结果和写后查询，预览、上传、绑定、提审与上线各有独立结果。分别记录每个渠道／终端和实际环境，检查资质／审核资料与候选一致，不以本地替身、浏览器、Editor 或单一商店通过代替其他渠道结果。

同包复用时按[平台选择验证](../../app-release/references/channel-platform-integration.md#导出方案与运行时平台选择)覆盖各支持宿主、微信内 H5 与小游戏区分、未选 SDK 未加载、未知／冲突识别、重复初始化及加载失败；本地模拟不能标为正式平台通过。

有文件交付时按[工作流输出文件规范](../../app-creator-workflow/references/output-files.md)核对实际路径、合同要求的格式及内容；存在版本、依赖或下游消费者时核对其真实引用。区分结果文件、单元实际改动文件、命令原始输出及人工资料，错误位置、断链、覆盖冻结内容或仅有计划／成功摘要均不能算完整交付，未运行和人工待确认分别报告。

涉及客户端打包或商业依赖变化时，按[内购 SDK 必要性与移除](../../app-release/references/release-readiness.md#内购-sdk-必要性与移除)核对实际功能、引入者、移除或保留依据及最终包。无内购但专用 SDK 仍入包、只禁用按钮/初始化，或强删共享依赖导致其他能力损坏均须修复；未构建/未检查的平台不能标成 SDK 已移除，真实交易不属于自动验证范围。

涉及商店文案与素材时，按[商店文案与展示素材制作](../../app-release/references/store-marketing-assets.md#任务安排与完成条件)核对填写字段、实际平台规格、截图和录屏来源、当前内容、卖点、顺序、制作源及导出文件。规格与引用可技术检查，实际截图和成品画面交用户人工确认，待确认项列入发布清单。

涉及清理或集成／候选收尾时，按[项目清理任务与验证](../../app-artifact-cleanup/references/project-cleanup.md)核对实际动作、工作流记录有效引用及受影响消费者；涉及提交或发布时核对对应去向，委派或跨角色交接时核对责任人。检查实际执行、受影响工作项的可读／续接、导入／构建及功能回归证据。只有清单或文件减少不能算已清理，未知归属和未验证项保留并报告，冻结确认及原始输出不得重新生成冒充历史。

以下布局、Toast、弹窗、文本与显示条款仅用于实际客户端界面。Node.js 服务器按本栈原生模式检查接口、数据、并发、任务与生命周期，不要求 UI 能力或人工视觉验收。
