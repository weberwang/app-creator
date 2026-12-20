---
name: app-ad-integration
description: "规划游戏与应用广告位，初期通过统一接口模拟成功，按后续版本计划接入目标平台广告 SDK 并验证。"
---

# 游戏与应用广告接入

阶段 2 与产品规划共用[渠道与形式清单](../app-domain-toolkit/references/monetization.md#product-scope)。阶段 5 V1 按[点位和控件模板](../app-workflow-control/references/monetization-placements.md)登记启用项，V3 核对[运行结果](../app-workflow-control/references/placement-observations.md)。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。以下共用步骤不能跳过所选原生适配规定的操作顺序、资源格式与平台边界；必要的用户确认按协议执行。

## 输入

- 已确认的版本范围、目标平台、广告格式、点位、触发时机、奖励或权益、不可用时的继续路径及本版模拟／真实接入决定。
- 真实广告纳入后续版本时，再核实目标渠道、隐私同意、地区要求和测试广告标识。移动原生聚合路线在 AdMob 与 AppLovin MAX 中显式二选一；TapTap、CrazyGames、微信／抖音小游戏按对应平台能力与已确认路线接入。
- YouTube Playables 的游戏内广告走官方 SDK 与门户的格式开关，按自然过渡点和玩家主动选择分别接入插页、激励广告。[YouTube Playables 广告接线](../app-release/references/channel-platforms/youtube-playables.md#生命周期与可选能力)

## 共用操作步骤

激励广告嵌入 HUD、菜单或结算弹窗时，按[游戏界面设计规则及结算示例](../app-ui-layout/SKILL.md#game-ui-design-rules)设计可选入口、入账反馈与区域收起后的排布。按场景强化[收益感、挽回感与操作吸引力](../app-ui-layout/references/task-details.md#rewarded-presentation)。奖励判定和发放沿用当前渠道与业务约定。

1. 技术方案明确资格、频控、发放和记录的责任方。激励视频与插页互斥，同一任务只选一种，冲突即跳过。禁止为广告请求、回调和互斥状态建业务实体。V1 登记点位、回退和用例。初期模拟默认成功，激励返回模拟完成。按原任务结算去重，异常单独注入。
2. V2 设计入口与业务结果。模拟和真实接入均不显示广告准备状态、文案或动效。按[玩家视角与广告示意](../app-asset-workflow/references/style-and-production.md#player-view-generation)用独立激励广告图标配收益或动作，如「换款」。禁止文字角标代替图标或用 `clarity` 重复观看条件。用户指定或平台强制原文按[图标旁的文字例外](../app-domain-toolkit/references/ui-copy-principles.md#icon-copy-exceptions)核对。V3 回读图标素材与全部可见文字，防止读屏名回填。V4 由用户核对操作前能否辨认条件。
3. 版本与渠道明确选择真实接入后，按下述平台要求实施并验证。保留统一业务接口，用适配器转换真实结果。不可用、关闭或失败时遵守规格中的继续路径。条件不足时只交接已验证的模拟范围和缺口。

## 真实广告的后续版本

广告属于当前[渠道 SDK 集中选择](../app-release/references/channel-sdk-selection.md)的一部分；将适用广告格式、供应商、依赖和互斥合并进实际版本清单，复用用户已有明确决定。待选项未确认时只准备方案，不安装／复制广告 SDK 或接初始化与业务；确认后与其他已选 SDK 统一安排接入，运行时仍独立初始化。

Android/iOS 选择 AdMob 或 AppLovin MAX 后，将[共同媒体清单](../app-domain-toolkit/references/mobile-ad-mediation-networks.md#共同媒体清单)中的七家媒体全部纳入所选方案的实施清单。按所选聚合接入官方媒体适配器或内建广告源，并逐平台核对依赖、后台配置、非个性化请求和测试证据。

TapTap 广告统一采用用户已确定的 Dirichlet 聚合，按[引擎与宿主适配路线](../app-release/references/taptap-ad-integration.md)接入真实聚合 SDK 或受支持的 Tap 小游戏媒体接口，材料按[广告开通](../app-release/references/taptap-materials-policy.md)核实；H5／星火／制造的平台接口存在不代表已支持聚合。无需再询问聚合方案，媒体按 Dirichlet 官方支持和已确认范围接入；不把 Tap 小游戏代码当已实现的 APK 聚合桥接。缺少宿主支持、非个性化配置或授权依据时限制受影响请求，继续独立工作。

广告 SDK 必须按工程实际引擎和导出目标获取并使用：先复用已安装的匹配依赖，缺少时由实施代理下载／安装对应官方 SDK 或引擎插件，再接本引擎接口并以真实依赖编译。TapTap 的具体下载映射见[按引擎获取官方 SDK](../app-release/references/taptap-ad-integration.md#按引擎下载并使用官方-sdk)；复制工作流封装不等于下载或安装厂商 SDK，不以只交链接作为接入完成。

TapTap 直接复用[已交付的聚合广告代码与安装／下载入口](../app-release/references/taptap-ads-usage.md)：Unity 使用官方 Unity 聚合 SDK 的 C# 封装，Cocos／Phaser／Three.js 的 Android 原生目标使用实际聚合核心及对应宿主桥；小游戏复用已有本引擎渠道代码。仅按当前实现的支持范围交付，未交付平台不以文档或类型声明冒充完成。

本版接真实广告时执行[真实广告接入与验证](references/task-details.md#真实广告接入与验证)。用测试广告验证取消、断网、无填充、超时和重复回调，恢复原流程，同一奖励只发一次。核实非个性化请求和平台限制。

## 关键边界

- 遵守[SDK 不阻塞应用流程](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#sdk-不阻塞应用流程)。预加载、刷新和重试均后台静默，不触发[加载显示](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)，不改按钮、不转圈、不锁输入。激励视频点击同步返回受理结果，不等待加载。未就绪立即回退，不排队或补播。受理不发奖，真实奖励仅按有效确认结算，模拟不得冒充真实回调。
- 广告 SDK 的实现归属遵循[独立管理与初始化规范](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)，广告业务状态与 SDK 初始化状态分别管理。
- 不自行创建/修改广告账户、部署线上ID或执行外部写入；测试配置不得进入正式发行包。
- 浏览器政策、移动SDK/API与审核条件由当前栈适配和当前平台事实确认。

## 交付

- 交付本版广告位、统一接口、模拟或真实接入范围和实际验证。真实版本补充适用的授权来源、隐私限制、状态回退、目标平台测试与配置；真实设备验证按现有授权执行。

## 当前技术栈的原生流程

仅在本版明确接入真实广告时读取以下原生模式。AdMob 使用[移动 SDK 接入入口](../app-domain-toolkit/references/mobile-sdk-integration.md)和[AdMob 聚合约定](../app-domain-toolkit/references/reference-ad-admob-contract.md)。下列原生模式只用于实际采用 MAX 的受支持 Android／iOS 目标。渠道 SDK 广告先读取[对应平台专项](../app-release/references/channel-platform-integration.md)，按平台合同和当前栈实现；不因技术栈相同就加载 MAX 模式。原生阅读器只提供路径和所选模式，不会自动判断渠道。

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-ad-integration [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
