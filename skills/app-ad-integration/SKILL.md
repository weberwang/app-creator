---
name: app-ad-integration
description: "规划游戏与应用广告位，初期通过统一接口模拟成功，按后续版本计划接入目标平台广告 SDK 并验证。"
---

# 游戏与应用广告接入

将广告位与用户流程、奖励和生命周期结合。初期仅由统一接口返回模拟成功，后续版本明确规划真实广告时才按目标平台接入 SDK。产品规格决定版本范围与适用广告位。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。以下共用步骤不能跳过所选原生适配规定的操作顺序、资源格式与平台边界；必要的用户确认按协议执行。

## 输入

- 已确认的版本范围、目标平台、广告格式、点位、触发时机、奖励或权益、不可用时的继续路径及本版模拟／真实接入决定。
- 真实广告纳入后续版本时，再核实目标渠道、隐私同意、地区要求和测试广告标识。移动原生聚合路线在 AdMob 与 AppLovin MAX 中显式二选一；TapTap、CrazyGames、微信／抖音小游戏按对应平台能力与已确认路线接入。
- YouTube Playables 的游戏内广告走官方 SDK 与门户的格式开关，按自然过渡点和玩家主动选择分别接入插页、激励广告。[YouTube Playables 广告接线](../app-release/references/channel-platforms/youtube-playables.md#生命周期与可选能力)

## 共用操作步骤

激励广告嵌入 HUD、菜单或结算弹窗时，按[游戏界面设计规则及结算示例](../app-ui-layout/SKILL.md#game-ui-design-rules)设计可选入口、入账反馈与区域收起后的排布。奖励判定和发放沿用当前渠道与业务约定。

1. 在产品规格中记录广告位、玩家／用户流程、成功和适用的后续回退规则，并在技术方案定义统一接口及结果语义。初期各调用均返回确定性的模拟成功，激励广告返回模拟完成；业务通过同一接口消费，按操作身份确保奖励不会重复发放。
2. V1 规划初期统一广告接口的调用、模拟成功、适用奖励入账及继续操作。V2 将本模块广告入口和结果状态纳入设计稿，游戏模块生图按[玩家视角与广告示意](../app-asset-workflow/references/style-and-production.md#player-view-generation)优先使用广告图标，图标及上下文不足以表达观看条件时补充必要可见文字。V5 在实际宿主实现并验证模拟路径。后续版本明确规划后按目标平台接入 SDK；模拟只证明已执行的业务接线。
3. 当产品规格明确将真实广告纳入后续版本时，按以下平台接入要求实施并验证。保留统一业务接口，以平台适配器转换真实结果；广告不可用、关闭或失败时遵守规格中的继续路径。

## 真实广告的后续版本

广告属于当前[渠道 SDK 集中选择](../app-release/references/channel-sdk-selection.md)的一部分；将适用广告格式、供应商、依赖和互斥合并进实际版本清单，复用用户已有明确决定。待选项未确认时只准备方案，不安装／复制广告 SDK 或接初始化与业务；确认后与其他已选 SDK 统一安排接入，运行时仍独立初始化。

Android/iOS 选择 AdMob 或 AppLovin MAX 后，将[共同媒体清单](../app-domain-toolkit/references/mobile-ad-mediation-networks.md#共同媒体清单)中的七家媒体全部纳入所选方案的实施清单。按所选聚合接入官方媒体适配器或内建广告源，并逐平台核对依赖、后台配置、非个性化请求和测试证据。

TapTap 广告统一采用用户已确定的 Dirichlet 聚合，按[引擎与宿主适配路线](../app-release/references/taptap-ad-integration.md)接入真实聚合 SDK 或受支持的 Tap 小游戏媒体接口，材料按[广告开通](../app-release/references/taptap-materials-policy.md)核实；H5／星火／制造的平台接口存在不代表已支持聚合。无需再询问聚合方案，媒体按 Dirichlet 官方支持和已确认范围接入；不把 Tap 小游戏代码当已实现的 APK 聚合桥接。缺少宿主支持、非个性化配置或授权依据时限制受影响请求，继续独立工作。

广告 SDK 必须按工程实际引擎和导出目标获取并使用：先复用已安装的匹配依赖，缺少时由实施代理下载／安装对应官方 SDK 或引擎插件，再接本引擎接口并以真实依赖编译。TapTap 的具体下载映射见[按引擎获取官方 SDK](../app-release/references/taptap-ad-integration.md#按引擎下载并使用官方-sdk)；复制工作流封装不等于下载或安装厂商 SDK，不以只交链接作为接入完成。

TapTap 直接复用[已交付的聚合广告代码与安装／下载入口](../app-release/references/taptap-ads-usage.md)：Unity 使用官方 Unity 聚合 SDK 的 C# 封装，Cocos／Phaser／Three.js 的 Android 原生目标使用实际聚合核心及对应宿主桥；小游戏复用已有本引擎渠道代码。仅按当前实现的支持范围交付，未交付平台不以文档或类型声明冒充完成。

本版接真实广告时执行[真实广告接入与验证](references/task-details.md#真实广告接入与验证)。用测试广告验证取消、断网、无填充、超时和重复回调，恢复原流程，同一奖励只发一次。核实非个性化请求和平台限制。

## 关键边界

- 真实广告遵守[SDK 不阻塞应用流程](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#sdk-不阻塞应用流程)：后台加载，触发展示即查即返；初始化、授权、加载、无填充与关闭回调都不能卡住启动、关卡、结算或下一局。不可用立即继续正常玩法，激励奖励仅据真实奖励回调发放，不创建广告 Loading 或等待队列。初期模拟完成按明确的模拟身份处理，不冒充真实 SDK 回调。
- 广告 SDK 的实现归属遵循[独立管理与初始化规范](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)，广告业务状态与 SDK 初始化状态分别管理。
- 不自行创建/修改广告账户、部署线上ID或执行外部写入；测试配置不得进入正式发行包。
- 浏览器政策、移动SDK/API与审核条件由当前栈适配和当前平台事实确认。

## 交付

- 交付本版广告位、统一接口、模拟或真实接入范围和实际验证。真实版本补充适用的授权来源、隐私限制、状态回退、目标平台测试与配置；真实设备验证按现有授权执行。

## 当前技术栈的原生流程

仅在本版明确接入真实广告时读取以下原生模式。AdMob 使用[移动 SDK 接入入口](../app-domain-toolkit/references/mobile-sdk-integration.md)和[AdMob 聚合约定](../app-domain-toolkit/references/reference-ad-admob-contract.md)。下列原生模式只用于实际采用 MAX 的受支持 Android／iOS 目标。渠道 SDK 广告先读取[对应平台专项](../app-release/references/channel-platform-integration.md)，按平台合同和当前栈实现；不因技术栈相同就加载 MAX 模式。原生阅读器只提供路径和所选模式，不会自动判断渠道。

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-ad-integration [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
