---
name: app-release
description: "为游戏或应用准备候选版本与平台发布，组织商店素材，以及规划游戏活动、远程配置和持续运营。"
---

# 候选交付与发布准备

Cocos 按 `app-stack-cocos/references/resource-policy.md` 复核资源审计。

按岗位选读[运营策划](references/roles/live_ops_designer.md)。

工坊阶段 8 的图标、启动页替换、SDK 检查与导出按[平台审阅卡与回填](../app-workflow-control/references/platform-release-review.md)读取请求并写回实际成果。App Store 的「运行提审预检」使用[工坊内置扫描](references/app-store-preflight.md)。签名密码使用本机安全通道。

已上线游戏涉及活动、远程配置或运营轮次时，按[游戏持续运营](references/game-live-operations.md)准备生效范围、时序、验证、监测和恢复。符合当前委派条件且宿主提供 `live_ops_designer` 时，可将运营策划和限定范围内的本地准备交给该角色；否则由现有执行者按同一流程完成。实际发布及外部写入沿用现有授权，并由主代理协调执行。

目标包含 Steam、itch.io、YouTube Playables、CrazyGames、微信小游戏、抖音小游戏、TapTap、Google Play 或 App Store 时，先按[渠道平台接入](references/channel-platform-integration.md)核对已选宿主、地区、应用身份、引擎路线及实际能力，再只读取对应平台专项。需求期安排渠道确认、基础工程打通最小产物、功能期完成适配、最终集成逐渠道验证。发布准备核对当前候选与资料，分别记录上传、提审、审核结果和上线。

YouTube Playables 按[游戏大本营专项](references/channel-platforms/youtube-playables.md)准备专用 Web 导出、SDK 生命周期接线、ZIP、Test Suite 验证、缩略图和 IARC 分级。开发者门户按已授权的步骤处理上传、提审和发布。

SDK 统一遵守[必须项与可选多选确认](references/channel-sdk-selection.md)：规格期集中展示所有已选渠道的必接依据、可选能力和依赖／材料／代码缺口，等待用户确认整套范围后再统一接入。发布准备核对实际依赖与该确认一致；已有明确选择沿用，未回复不代选，渠道确定不等于选择全部 SDK。

TapTap 渠道后台操作统一使用[官方 CLI](https://developer.taptap.cn/v3/cli/)，创建游戏、资料与资质、素材和包体、审核发布、测试计划、数据、评价及社区运营按[TapTap CLI 专项](references/channel-platforms/taptap.md)执行。先读取当前安装版本的内置技能并核实 schema，直接执行官方命令，不为已覆盖能力另写 HTTP 客户端或浏览器自动化。游戏内登录、合规、商业与生态能力按[运行时与语言代码复用](references/taptap-runtime-integration.md)实施，开发者证件、资质、商户及签约按[材料与政策](references/taptap-materials-policy.md)核查；CLI 管理不替代游戏内 SDK 接入。

TapTap 发布准备按[填写信息与资质材料](references/taptap-release-preparation.md)读取本次后台要求，并依据实际游戏内容、已实现功能、当前候选、真实 SDK／数据行为和已有素材，准备可直接使用的填写稿及适用资质材料。覆盖简介、推荐语、开发者的话、展示素材、分发／包体和按需 iOS 配置，以及主体认证、AI 声明、适龄分级、隐私检测与防沉迷证明；已有有效资料直接复用，缺证据的项目列明缺口，不生成合规通过结论或自动写入后台。

同一导出方案支持多平台宿主时，按[运行时平台选择](references/channel-platform-integration.md#导出方案与运行时平台选择)复用同一产物，运行时识别平台后仅加载对应 SDK；发布矩阵仍分别记录各宿主的实际验证，平台判断不代替专用引擎适配或原生打包。

微信小游戏、CrazyGames 使用[渠道 SDK 复用资源](references/channel-sdk-reuse.md)，按当前引擎接入渠道专属 API 的具名、强类型具体实现；登录、广告、支付、分享及平台数据按项目使用，不逐项目重写，也不以通用转发代替。网络、文件、音频、渲染、输入等基础接口由引擎提供。Google Play 沿用引擎原生 SDK 接入。

准备可识别、可重现和可恢复的候选，核实已启用的第三方参数和环境，为商店准备真实截图和宣传图。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。以下共用步骤不能跳过所选原生适配规定的操作顺序、资源格式与平台边界；必要的用户确认按协议执行。

## 输入

- 已冻结的源代码与版本标识；目标平台、渠道和环境；验证结果及缺陷状态；当前候选的配置与恢复要求。只有任务明确要求升级兼容或数据迁移时，再纳入版本范围、迁移计划与旧数据约束。

## 共用操作步骤

Unity、Cocos 各渠道正式导出前关闭或替换[默认引擎启动页](../app-domain-toolkit/references/system-launch-screen.md#engine-splash)。

阶段 8 打包前核对[执行记录](references/release-readiness.md#打包前执行记录)。本项目清理和资源压缩须各至少成功执行一次，已有有效记录直接复用。缺项时暂停打包，在审阅卡提示并提供一键执行。

构建与交付按[实际构建输出与候选绑定](references/release-readiness.md#实际构建输出与候选绑定)明确本次真实输出位置及其当前输入依据；不按目录惯例、修改时间或首个存在的旧包猜选候选。工具／SDK 的宣称与实际结果按[能力核实](../app-domain-toolkit/references/tool-capability-verification.md)分别对照。

正式签名 Release 上传包在构建前和构建后按[SDK 隐私流程与业务可用性检查](references/release-readiness.md#sdk-隐私流程与业务可用性检查)核对实际第三方 SDK。允许条件满足后仍被隐私流程阻塞、自动启动绕过控制或缺少可验证证据的候选保持待处理，不标为正式上传就绪。

按[候选冻结与发布核对](references/task-details.md#候选冻结与发布核对)区分准备和实际发布，冻结版本、环境、依赖及构建参数。核对候选来源、渠道差异和恢复方案。候选变化时重验受影响项。

## 关键边界

- 第三方参数、正式环境和候选来源不能核实的项目标为待确认或阻断，不得仅凭配置标签、正式域名或构建成功宣称正式就绪；秘密不进入日志或交付证据。
- 每次候选都要给出性能检查、优化、图集处理三项明确选择；未获用户选择时不把额外优化或重打图集列作已批准，也不把可选项设为新的强制审批门。
- 候选准备不等于批准发布；不自动上传、购买、签名、发布或修改外部服务。没有明确兼容要求时不新增旧版/API兼容工作，只维护当前候选的备份与恢复路径。
- 引擎导出、浏览器部署、移动应用签名/商店要求由当前栈适配补充。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付当前检查／候选／发布范围的实际结果、文件位置及验证结论，已有材料直接引用。候选身份、真实构建证据、适用平台／配置核对及恢复事实按发布合同保留；无对应产物时不生成占位文件，迁移／兼容材料仅在明确要求时提供，外部动作仍需具体授权。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-release [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
