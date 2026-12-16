---
name: app-stack-phaser
description: 在 Phaser 4 浏览器游戏中设计或实现 TypeScript、Vite、Scene、游戏视口、输入映射、资源加载和生产构建；平台适配需要区分 Web、小游戏与原生宿主时使用。
---

# Phaser 技术栈

正式二维显示按[视觉生产合同](../app-workflow-control/references/visual-target.md)由用户在 V2.1 整卡确认主稿与必要差异稿，再按组拆解、推理布局、生产素材、组合预览并冻结。V3 按[本栈还原要求](references/native-contracts.md#视觉目标与运行还原)核对实际消费，V4 由用户对照三图验收。游戏禁用 SaaS 风。

从零游戏在阶段 3 使用[固定工程与显示树模板](templates/game-architecture.json)，并按[统一模板流程](../app-creator-workflow/references/game-architecture.md)实施和验收。

已选分发渠道按[渠道接入](../app-release/references/channel-platform-integration.md)区分 CrazyGames Web、需核实适配能力的微信／抖音小游戏，以及 Google Play／App Store 的已确认原生宿主路线；普通 Vite Web 构建不自动支持所有宿主，平台广告与原生 MAX 分开适配。

大场景和多状态流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)安排，核对同一正式游戏世界的镜头、Canvas／DOM、资源和输入生命周期，不按目标图复制运行场景。

按[制关与验收](../app-workflow-control/references/level-batches.md)只先实现首关。首关涉及的全部场景经 V4 人工验收并归档后，后续关卡可分批制作。复用正式 Scene 和加载入口，棋盘、波次或地图可用关卡表及既有地图工具导出数据。验证重启和切场时监听器、计时器及共享资源的生命周期。

完整专业入口和原工具见[专业技能与工具索引](references/specialist-skills.md)，不要用本技术栈概览替代专业技能。


先读公共 [`app-creator-workflow`](../app-creator-workflow/SKILL.md) 与 [`app-workflow-control`](../app-workflow-control/SKILL.md)，确认现有 Phaser/Vite/TypeScript 工程，再按需读取 [工程与架构](references/architecture.md)、[场景与显示布局](references/scenes-and-viewport.md)、[资产管线](references/assets-and-build.md) 或 [验证](references/verification.md)。

该技能以 Phaser 4、TypeScript 与 Vite 为默认 Web 路线。Capacitor 只在项目明确选择 iOS/Android 宿主时采用；特定小游戏与商店要求归入对应平台方案。尊重实际安装版本、锁文件和项目原有入口，不据此更换构建工具或添加未选平台。

HTML DOM/UI 与 Phaser Canvas 是不同渲染和输入空间，组合时明确边界与坐标转换。Three.js 的世界坐标和 Cocos Creator 的 Widget/AssetDB 不适用于 Phaser 的视口、资源和输入合同。

各技术栈共用 V1–V4：V1 先验证功能，世界场景按[3D／2D 分流](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)落实搭建、整体确认和正式交接；UI 保留原图片与布局流程。

来源：`skills/phaser4-game-architecture/references/project-structure.md`、`skills/app-stack-phaser/references/native-contracts.md#mode-phaser4-game-ui-layout`、`skills/app-stack-phaser/references/native-contracts.md#mode-phaser4-game-asset-integration`、`skills/phaser4-game-architecture/references/production-build.md`。
