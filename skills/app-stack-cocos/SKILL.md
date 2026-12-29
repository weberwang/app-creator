---
name: app-stack-cocos
description: 在 Cocos Creator 项目中实现或审查场景、节点、Component、Prefab、UI、AssetDB 导入和 Creator 发布构建；选择 Creator 版本与编辑器操作方式时使用。
---

# Cocos Creator 技术栈

新建、续作或迁移涉及资源时，先读[资源管理规范](references/resource-policy.md)。先定消费者和加载方式，再定目录。默认使用编辑器序列化引用及普通目录，不默认创建 `assets/resources/`。动态加载和分包须事前说明必要性，按[资源审计合同](../cocos-game-asset-integration/references/resource-audit.md)检查方案与实际工程。编辑器绑定受阻不得改用路径加载。

正式二维显示按[视觉生产合同](../app-workflow-control/references/visual-target.md)由用户在 V2.1 整卡确认主稿与必要差异稿，再按组拆解、推理布局、生产素材、组合预览并冻结。V3 按[本栈还原要求](references/native-contracts.md#视觉目标与运行还原)核对实际消费，V4 由用户对照三图验收。游戏禁用 SaaS 风。

从零游戏在阶段 3 使用[固定工程与显示树模板](templates/game-architecture.json)，并按[统一模板流程](../app-creator-workflow/references/game-architecture.md)实施和验收。

工程结构按[资源与引用](../cocos-game-architecture/references/project-structure.md#资源与引用)，绑定、移动和回读按[编辑器协议](../cocos-domain-contracts/references/cocos-mcp-protocol.md)。获准编写项目 `AGENTS.md` 时带入资源管理入口和默认策略。

已选 CrazyGames、微信／抖音小游戏、Google Play 或 App Store 时，按[渠道接入](../app-release/references/channel-platform-integration.md)选择当前 Creator 版本的对应平台构建与 SDK；Cocos 使用自身原生导出路线，不默认套用 WebView 包装，编辑器／浏览器结果不代替真实宿主验证。

各渠道正式导出前按[引擎启动页](../app-domain-toolkit/references/system-launch-screen.md#engine-splash)核对版本与许可，通过 Creator 项目设置与构建发布选项逐平台关闭或替换默认闪屏。核对实际候选，受限时阻断对应渠道发布。

大场景和多状态流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)安排，沿用同一正式 Scene、Prefab 与 AssetDB 身份；共享编辑器源保持单写者并在每批保存、回读。

按[制关与验收](../app-workflow-control/references/level-batches.md)只先实现首关。首关涉及的全部场景经 V4 人工验收并归档后，后续关卡可分批制作。复用 Creator 场景和 Prefab 布置空间，用稳定标识把关卡表关联到部件。核对 AssetDB 导入、切场清理和重开后的源文件，数据变化无需为每关复制 Scene。

完整专业入口和原工具见[专业技能与工具索引](references/specialist-skills.md)，不要用本技术栈概览替代专业技能。


先阅读公共 [`app-creator-workflow`](../app-creator-workflow/SKILL.md) 和 [`app-workflow-control`](../app-workflow-control/SKILL.md)，识别当前 Creator 项目及版本，然后根据任务读取 [架构与 AssetDB](references/architecture-and-assetdb.md)、[UI 与视觉资产](references/ui-and-assets.md) 或 [验证和构建](references/verification.md)。

该栈以 Cocos Creator 3.x 为预期技术系列；每个小版本都需单独核对项目设置、Creator MCP 实际命令及序列化行为。不得手写 Editor 管理的 Scene、Prefab、`.meta` 或猜测 UUID。核心正式工作通常依赖 Cocos Creator Editor 与 Creator MCP 能力。无法发现或读回所需工具时，停止相应编辑器操作，并报告缺失能力。

公共工作项和控制记录由统一工作流维护。Creator 编辑器、AssetDB、组件、布局和平台打包行为只由本技术规范界定。

各技术栈共用 V1–V4：V1 先验证功能，世界场景按[3D／2D 分流](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)落实搭建、整体确认和正式交接；UI 保留原图片与布局流程。

来源：`README.md`、`skills/cocos-game-architecture/references/project-structure.md`、`skills/app-stack-cocos/references/native-contracts.md#mode-cocos-game-ui-layout`、`skills/app-stack-cocos/references/native-contracts.md#mode-cocos-game-asset-integration`、`skills/cocos-domain-contracts/references/cocos-mcp-protocol.md`。
