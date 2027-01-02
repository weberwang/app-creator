# 技术架构与模块设计专项说明

## 渠道与依赖约束

- 第三方 SDK 的文件职责遵循[独立管理与初始化规范](../../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)及其中的隐私流程解耦约束，技术栈资料仅补充入口路径和原生要求。
- 已选渠道先按[SDK 分类与集中选择](../../app-release/references/channel-sdk-selection.md)核对必接条件、用户确认的可选项及其真实依赖；有待选项时先规划可独立工作的架构，等待完整选择后在现有 TDD 冻结各引擎／语言的复用映射、材料前置和统一接入范围。AdMob／MAX 的顶层互斥及 Firebase Analytics、Crashlytics、AppsFlyer 的不同用途分别记录，不将默认关闭视为用户拒绝或替用户选择。
- 已选渠道按[导出方案与运行时平台选择](../../app-release/references/channel-platform-integration.md#导出方案与运行时平台选择)确定同包支持范围或必要独立导出，由唯一入口识别宿主并按需加载对应 SDK；再按[SDK 边界](../../app-release/references/channel-platform-integration.md#能力适配与-sdk-边界)明确独立适配器、配置隔离与服务端可信边界。平台 SDK 与 MAX 原生方案按实际能力选择，微信内 H5 与微信小游戏分别处理。TapTap 管理端 CLI 与客户端 SDK 分开，管理凭据不进入客户端，CLI 操作不新增运行时适配器。
- 按[引擎接口与渠道实现](../../app-release/references/channel-platform-integration.md#按引擎定义接口与渠道实现)分别定义当前引擎的统一能力接口，每个已选渠道使用独立文件实现；业务只依赖能力接口，唯一装配入口根据实际运行平台选择并注入对应实现。TDD 明确接口、各渠道实现、SDK 管理文件与选择入口的真实路径，禁止将多个渠道 API 堆进同一文件或在业务中散布渠道判断。
- 微信小游戏、CrazyGames 和已支持的 TapTap 路线复用工作流已维护的具名、强类型渠道专属实现，不把通用 API 转发当作具体实现；网络、文件、音频、渲染、输入及设备等基础接口仍归引擎。TapTap 按[语言与宿主](../../app-release/references/taptap-runtime-integration.md#宿主与语言路线)定义 C#、小游戏 TypeScript 与 Node.js 协议边界，交易、账号、奖励及回调持久幂等归真实业务服务。按覆盖清单区分本栈已实现方法、官方不支持项和版本待核实项。
- YouTube Playables 的 Cocos、Phaser 和 Three.js Web 产物通过本引擎渠道选择器复用 TypeScript 实现。由装配入口将 Playables 暂停、恢复和静音接入实际引擎控制。Unity WebGL 和 Flutter Web 按对应官方桥接接线。[Playables SDK 复用](../../app-release/references/channel-sdk-reuse.md#youtube-playables)

## 方案取舍与依赖

有界面时，阶段 3 按[最小充分信息表达](../../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)明确动态数据的权威来源、格式与刷新时机，确定国际化参数、语言回退和无障碍接口。可见内容与读屏名称、状态分别绑定，同步响应数据和语言变化。

阶段 3 从已确认的需求和验收条件出发，逐个目标走查素材制作、运行表现、数据处理、存储和外部服务等适用环节。即使引擎或框架已定，也要检查同一目标是否还有不同做法。

会改变技术选型的事实在方案确认前核实。其余关键风险随原方案交给实际负责的模块，写明验证入口、预期结果和失败后的处理。阶段 4 检查公共能力是否按约定落地，模块特有的假设在依赖它的实现前验证，只有组合后才能测量的负载和资源开销交阶段 6–7 实测。例如离线提交依赖本地持久化，先核实目标平台能否保存，再在模块内验证中断恢复，联调时检查恢复联网后是否重复提交。

1. **核实可行性**。结合现有资源、工具、平台和预算筛选路径。用户已明确选定且条件未变时，引用原决定。只有一条可行路径时，说明限制和依据，无需凑选项。没有可行路径时，列明冲突，请用户决定调整哪项约束。
2. **生成候选并直接送审**。对尚需用户决定且有多条可行路线的目标，按[阶段 3 审阅卡片](../../app-workflow-control/references/game-project-stages.md#stage-3-technical-plan-review)生成 `technicalRoutes`。比较实现方式、前置材料、优缺点及对制作成本、性能、维护和最终体验的影响，说明推荐理由和受影响章节。正文按推荐路线起草并引用候选文件。直接送整卡，在「技术路线」页逐目标单选，跳过聊天选择题。原型做法、推荐预选和已保存草稿都不能代替用户确认。
3. **同步选择并交接**。读取本轮决定及 `selectionDetails.technicalRoutes`。收到 `ROUTES_SELECTED` 时，按已选实现或自定义原文同步 `routeSyncRequired` 对应的章节，在候选文件中登记 `applied`。保留目标、候选、章节结构和无关材料，带 `previousReview` 调用 `refresh_app_workshop` 的 `stage3_review`。校验一致后沿用原决定自动通过。仅新增选项、待决问题或超范围改动回原卡询问。明确退回仍须返修后送审。仅在整卡 `APPROVED` 且最终文件与决定一致时交给阶段 4，后续实施使用已确认路线。

例如，同样要让二维角色跑起来，骨骼动画需要分件和绑定，便于复用动作和换装。视频抽帧需要可用视频，需处理抠图、帧间对齐和循环衔接。直接绘制多帧能逐帧控制轮廓和夸张变形，动作越多，绘制与返修工作量越大。后两条路径即使最终都播放序列帧，制作方式仍需区分。若三者可行且要频繁换装，可在「角色跑步动作」目标中列出三项，推荐骨骼动画，注明资源制作和运行时播放的差异。

应用、设备 GUI 和服务器同样适用。例如导出报表时，端内生成可离线使用，但受设备内存限制。服务端生成便于集中处理大批量数据，但需要联网并明确数据传输范围。两者都符合要求时，将两条路线放在同一目标下随技术方案送审。

游戏要持续制作关卡、波次或任务时，按[内容制作方式与关卡编辑器选型](../../app-domain-toolkit/references/level-assembly.md#authoring-route)比较一次实际修改的成本。比如策划只调刷怪间隔时，可直接改表并校验预览。还需调整出生位置时，评估沿用场景编辑器摆点、表内引用点位的做法。把共用路线写进现有技术方案，V1 只细化本批来源、消费者和差异。

游戏和应用都按[交互职责划分组件](../../app-workflow-control/references/ui-data-input.md#component-state)。同一控件由一个组件处理状态变化。每组 Tabs 或底部导航只设一个父容器，选中项由路由或容器状态统一驱动。禁止为每种状态分别创建组件、预制体或页面。

非游戏 App 按 PRD 的用户流程规划[共享导航与页面归属](../../app-workflow-control/references/function-dependencies.md#导航框架与共享路由)。采用底部导航时，指定唯一宿主和路由配置来源，列出各标签对应的内容、下级路由及返回策略。平台原生标签页可以分别注册路由，禁止再为每个页面创建一套底栏。已有多套重复导航时，归并到现有主框架，保留各栏目的业务入口和返回路径。

从零游戏在技术方案的 `## 模块规划` 后紧接 `## 内容扩展规划`，按[首批与扩展方式](../../app-workflow-control/references/game-content-plan.md)逐类写明负责模块、首批内容编号、扩展方式和首批验收用例。说明可复用的资源、接口和依赖，随技术方案统一确认。后续批次的编号、数量、实际依赖和差异在首批 V4 验收归档后再定。

在每条路径内按 [C01 技术方案选型顺序](../../app-creator-workflow/references/professional-conventions.md#solution-selection)核对用户指定和既有实现，仅对剩余缺口依次评估官方、成熟社区、自研。找到可复用组件只解决该路径的能力来源，不能据此略过其他可行路径。结合[架构模块契约](../../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)记录来源、适用版本、测试性、迁移成本、被拒方案和复审条件。选择自研时须说明官方和社区方案的具体缺口。

引擎、SDK 或平台的能力事实影响决定时，核查当前版本的官方文档、源码或规范并附具体来源，区分已核实、待验证与实际运行证据。涉及可并行的独立资料调查时，按宿主协作规则委派研究，结论仍由方案负责人核对并写入既有技术方案。
