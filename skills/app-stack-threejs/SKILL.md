---
name: app-stack-threejs
description: 为浏览器中的 three.js 3D 应用或游戏设计世界场景、WebGL 渲染、glTF/GLB 模型接入、材质、动画、资源释放与 3D 性能验证时使用。
---

# Three.js 技术栈

正式二维显示按[视觉生产合同](../app-workflow-control/references/visual-target.md)由用户在 V2.1 整卡确认主稿与必要差异稿，再按组拆解、推理布局、生产素材、组合预览并冻结。V3 按[本栈还原要求](references/native-contracts.md#视觉目标与运行还原)核对实际消费，V4 由用户对照三图验收。游戏禁用 SaaS 风。

从零游戏在阶段 3 使用[固定工程与显示树模板](templates/game-architecture.json)，并按[统一模板流程](../app-creator-workflow/references/game-architecture.md)实施和验收。

已选分发渠道按[渠道接入](../app-release/references/channel-platform-integration.md)区分 CrazyGames Web、需核实适配能力的微信／抖音小游戏，以及 Google Play／App Store 的已确认原生宿主路线；WebGL、DOM、音频和资源能力按实际宿主验证，不从浏览器结果推断小游戏可用。

复杂世界和多状态流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)安排，核对同一正式三维世界、镜头／HUD 和资源生命周期，不按目标图复制运行场景。

按[制关与验收](../app-workflow-control/references/level-batches.md)只先实现首关。首关涉及的全部场景经 V4 人工验收并归档后，后续关卡可分批制作。复用渲染器和加载入口，正式场景资源提供稳定锚点，关卡配置引用锚点装配。验证切换、返回、镜头恢复和共享资源释放，避免每关复制渲染流程。

完整专业入口和原工具见[专业技能与工具索引](references/specialist-skills.md)，不要用本技术栈概览替代专业技能。


先读公共 [`app-creator-workflow`](../app-creator-workflow/SKILL.md) 与 [`app-workflow-control`](../app-workflow-control/SKILL.md)，发现项目版本和 Renderer，再按需读[架构与世界空间](references/architecture-and-world.md)、[模型和资源](references/models-and-assets.md)或[渲染与验证](references/rendering-and-verification.md)。

Three.js 技能区分真实三维世界与固定 HUD/页面，不能套用二维游戏的缩放坐标合同。WebGL 2 Renderer 是新项目默认；只有实际运行浏览器、材质与目标部署验证后才使用 WebGPU。Capacitor 和原生平台插件按实际需求启用。

按[统一加载与过渡显示](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)分析项目等待路径，阶段 4 全局视觉确定后分别出稿，确认后实现。复用应用宿主上的同一加载服务，场景内阻塞加载、异步弹窗与前台远程请求共用等待层，场景或页面跳转优先使用独立全屏加载进度页。进度页透明无背景，全屏仅用于布局和输入隔离，前景可选透明图片、Logo 或进度指示。目标可显示前继续绘制稳定的旧画面，不以截图作背景。广告在后台静默准备，不显示等待层、进度或按钮加载态。区分 Loader 完成、场景图挂载、必要数据及首个可显示布局。场景退出清理更新与输入，共享纹理、材质和几何按实际消费者释放。

各技术栈共用 V1–V4：V1 先验证功能，世界场景按[3D／2D 分流](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)落实搭建、整体确认和正式交接；UI 保留原图片与布局流程。

来源：`skills/threejs-game-architecture/references/project-structure.md`、`skills/app-stack-threejs/references/native-contracts.md#mode-threejs-game-model-pipeline`、`skills/app-stack-threejs/references/native-contracts.md#mode-threejs-game-asset-integration`、`skills/threejs-game-architecture/references/production-build.md`。
