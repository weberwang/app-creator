---
name: app-stack-unity
description: 在已选用 Unity 的游戏或交互项目中制定与实现 Unity 专属工程、场景、资源、UI、动画、测试和构建方案；Unity 版本、包或序列化资产边界决定实施方式时使用。
---

# Unity 技术栈

正式二维显示按[视觉生产合同](../app-workflow-control/references/visual-target.md)由用户在 V2.1 整卡确认主稿与必要差异稿，再按组拆解、推理布局、生产素材、组合预览并冻结。V3 按[本栈还原要求](references/native-contracts.md#视觉目标与运行还原)核对实际消费，V4 由用户对照三图验收。游戏禁用 SaaS 风。

从零游戏在阶段 3 使用[固定工程与显示树模板](templates/game-architecture.json)，并按[统一模板流程](../app-creator-workflow/references/game-architecture.md)实施和验收。

规划、导入或移动资源时遵循[特殊目录与资源归属](../unity-development-workflow/references/project-structure.md#unity-特殊目录与资源归属)。默认用序列化引用。只有明确由 `Resources` API 按键加载的资产才进入 `Assets/**/Resources/`，按[加载交接合同](../unity-development-workflow/references/resource-loading-and-frame-handoff.md#加载方式与实际路径)核对全项目键冲突。已有 Addressables 资源沿用原分组。

已选 CrazyGames、微信／抖音小游戏、Google Play 或 App Store 时，按[渠道接入](../app-release/references/channel-platform-integration.md)核实当前 Unity 版本对应的 Web、小游戏适配或原生构建路线，再接入所选平台能力；Editor 或普通 WebGL 可运行不证明渠道通过。

各渠道正式导出前按[引擎启动页](../app-domain-toolkit/references/system-launch-screen.md#engine-splash)核对版本与许可，在 Player 的 Splash Image 中关闭默认闪屏，或使用正式定制并移除 Unity 标识。核对实际候选，受限时阻断对应渠道发布。

大场景和多状态流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)安排，维持同一正式 Scene、Prefab 和资源身份；共享编辑器源保持单写者并在每批保存、回读。

按[制关与验收](../app-workflow-control/references/level-batches.md)只先实现首关。首关涉及的全部场景经 V4 人工验收并归档后，后续关卡可分批制作。场景布局和锚点沿用 Scene 与 Prefab，配置可用现有 ScriptableObject 或关卡表。验证场景重入、跨场景引用及存档，只有原有 Inspector 无法支持反复修改时才扩展编辑能力。

完整专业入口和原工具见[专业技能与工具索引](references/specialist-skills.md)，不要用本技术栈概览替代专业技能。


先读 [`app-creator-workflow`](../app-creator-workflow/SKILL.md) 与 [`app-workflow-control`](../app-workflow-control/SKILL.md)。确认当前项目实际 Unity 版本与已有布局，再按任务读取 [工程与架构](references/engineering.md)、[场景、UI 与资源](references/assets-and-ui.md) 或 [验证与环境](references/verification.md)。

Unity 6 与 URP 是此规范的默认起点；尊重项目已安装版本和配置。运行时 UI 默认 uGUI，文字默认先评估 UniText，文本及国际化按[安装检查与 JSON 配置](../unity-development-workflow/references/text-and-localization.md)实施；安装不正确时由用户选择修复或回退 TMP。文字按[完整还原标准](../unity-development-workflow/references/visual-decomposition-routes.md#完整还原的判断标准)核实后定路线：已验证完整则原生，已确认不能则直接图片，尚未核实则待验证，文案仍读取固定 JSON 模板并按语言/状态绑定；所有文案消费者不按语言判断选择翻译，不限组件或显示位置。编辑器新工具默认 UI Toolkit。不能把 Unity 目录或序列化语义用于其他技术栈。

Sprite 的 Pixels Per Unit 默认 `100`，uGUI 新建 Canvas 的参考像素单位默认 `100`；覆盖条件与导入回读要求见[默认像素单位](references/assets-and-ui.md#默认像素单位)。

Unity 的动画片段与动作过渡统一由 [Animancer Pro](references/engineering.md#unity-animation-playback) 播放，包括二维序列帧、骨骼动画、三维角色和界面动画片段。UI 转场、缩放、位移、淡入淡出等程序缓动统一用 [DOTween](references/engineering.md#unity-tween)。接入前分别核实所需插件及程序集引用。

Unity 动态玩法镜头统一用官方 Cinemachine 包，按[原生镜头控制规范](references/engineering.md#unity-camera-control)实现和验收。

UniTask 是所有 Unity 项目的必备依赖。项目发现、初始化、技术方案设计和 S00 基础工程检查时，按 [UniTask 优先与回调契约](references/engineering.md#unity-async)核查安装和引用。缺失时立即提醒用户补装，不能略过或改用其他异步方案。新增或修改运行时异步逻辑前重读该契约。

国际化初始化在 `foundation-engineering` / S00 完成实现及结构回读：落实 UniText 引用、正式 JSON 文案加载/校验、启动语言和统一绑定。适用于单场景及全部文案消费者，运行与编译证据按[后续验收](../unity-development-workflow/references/foundation-workflow.md#国际化基础能力验收)在实际模块及集成阶段取得。

插件执行按任务路由给可用的 Unity CLI、Unity MCP 与框架专项能力；先确认目标工程、活动 Editor 和实时可用命令。规范中列出的插件/工具能力不能视为当前已经连接或已经验证。

各技术栈共用 V1–V4：V1 先验证功能，世界场景按[3D／2D 分流](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)落实搭建、整体确认和正式交接；UI 保留原图片与布局流程。

技术事实以 Profile 和 references 为准。目标内的普通实现修复无需重复确认未受影响的决定；设计目标、布局依据或受影响合同发生变化时更新实际材料。已冻结的目标、人工确认及相关证据引用按公共控制器核对项目路径与工作项归属；工程证据和用户人工视觉确认分别报告。

来源：`skills/app-stack-unity/references/native-contracts.md#mode-unity-game-architecture`、`skills/app-stack-unity/references/native-contracts.md#mode-unity-game-visual-assets`、`unity-development-workflow/references/project-discovery.md`、`unity-development-workflow/references/project-structure.md`、`unity-development-workflow/references/resource-loading-and-frame-handoff.md`、`unity-development-workflow/references/3d-asset-workflow.md`、`unity-development-workflow/references/sdk-initialization.md`。
