# 简化工作流视图

七阶段和对象视觉闭环见[公共工作流](../../app-creator-workflow/references/workflow.md)，本文件只补充本栈的实施与验收。

## 图片优先的确认方式

正式二维模块在 V2.1 将主稿与必要差异稿整卡送审，用户确认后再拆解生产。原样复用已确认稿免重审。拆解、布局和素材不逐项送审，V4 由用户对照主稿、组合预览和运行画面验收。

独立图片和动画委托按“内部整理 → 直接展示真实图片或预览 → 用户确认 → 继续”推进。分析、提示词、技术 JSON、来源和确认回执由代理维护，不要求用户先阅读或确认文字提案；用户主动索要时再展开。实际图片确认只记录一次，不再要求确认文字复述。

帧动画按[设计理念说明](../resources/frame-animation/references/intent-driven-design.md#方案完成后阐述设计理念)记录目标感受、动作依据及节奏取舍。正式模块沿用 V1 已定目标，V2 在已有授权内自主制作。独立委托如要求先确认动作方案，按该委托范围执行。

游戏画面中的内容按[游戏内文案](../../phaser4-game-ui-layout/references/game-copy.md)贯穿策划、效果图和实现：内部规格分开保存，图片/图标/数字/符号优先，文字只补充必要语义；生成前指定可见文字范围，正式场景沿用同一表达，不把策划详细说明复制到画面。此规则不影响拆解标注、流程说明或用户主动要求的布局预览。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-review.md#图片优先的确认方式)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-gates.md#生产与人工验收)。

## 七阶段项目视图

七阶段、阶段身份和交付见[公共工作流](../../app-creator-workflow/references/workflow.md)。


基础工程阶段必须按[基础显示约束](../../phaser4-game-orchestrator/references/game-implementation.md#基础显示约束)完成游戏全屏显示；目标包含 Android 时，启动首帧、启动画面切换及运行全程均不得显示窗口标题栏或 ActionBar，并在后台返回和窗口焦点恢复后保持沉浸式全屏。此项属于基础平台能力，不等待场景视觉生产；无实际运行证据的验收项须明确标记未验证，真机验收仍需用户明确授权。

音频生命周期也在基础工程阶段完成：按[后台暂停与恢复约束](../../app-stack-phaser/references/native-contracts.md#mode-phaser4-game-audio--后台暂停与恢复约束)，进入后台暂停播放，返回前台后从原位置继续；手动暂停、停止或销毁的音频不自动恢复，后台新请求不补播。

基础工程同时按[游戏项目目录规范](../../phaser4-game-architecture/references/project-structure.md)和[产物存放与证据边界](../../phaser4-game-architecture/references/artifact-storage.md)建立实际需要的目录：入口与基础服务分层，场景内部按功能聚合，平台适配、独立显示层、正式资源、源素材、测试和生成产物分清归属；路径与所有权在 TDD 和实施包中明确，不预建空壳目录。根级 `evidence/<workItemId>/reviews/` 与 `validation/` 用于人工作业审阅和验证，机器 `evidenceRoot` 仍按控制工具实际位置使用，受限字段不得填写外部路径。

## 四步单场景视图

V1 确认模块范围、流程、关键事件与验收标准。按[完整灰盒要求](../../app-workflow-control/references/game-graybox.md)接通首版全部适用功能，集成实测后交用户试玩。简化流程不豁免试玩确认或明确跳过授权。

对象视觉阶段及实际产物见[公共工作流](../../app-creator-workflow/references/workflow.md)。

在同一场景 Work Item 内按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)相邻推进。V2 按组冻结生产清单与导入证据，V3 依此生成实施包并从正式入口验证。V4 由用户试玩、提出修改并确认当前版本。

V3 在正式 Scene 中组合 V2 结构和 V2 资源，按实际运行画面调整布局、资源呈现和动态状态；布局或素材偏差由其真实来源所属阶段修复，并对受影响的正式运行证据复验。V4 由用户检查当前实际画面，机器检查不代替视觉验收。具体见[正式场景视觉还原与校准](../../phaser4-game-asset-integration/references/visual-alignment-authoring.md)。

场景路线还需在 V2 确定[显示对象默认中心锚点与渲染分层](../../phaser4-game-ui-layout/references/display-object-layering.md)：对象例外、背景/世界/特效/HUD/瞬态层顺序和每层的坐标、输入、生命周期归属。V2 固化布局与显示层合同，V3 在实际场景中用遮挡、命中和恢复轨迹验证；渲染分层不新增全局阶段，也不把普通世界层误记为独立 `DISPLAY_LAYER` Work Item。

### 序列帧路线映射

V2 按动作事件制作动画资源，V3 验证正式播放与中断恢复，V4 由用户验收完整序列。

通用帧动画沿用全局状态机，按[分类入口](../../app-stack-phaser/references/native-contracts.md#mode-phaser4-frame-animation--分类入口)选择用途。V2 依据 V1 状态、事件和已冻结的 V2 稿整理本轮[动画清单](../../app-domain-toolkit/references/frame-animation-execution.md#animation-inventory)，本轮二维动画采用帧动画，确定时间轴、区域、分辨率及采样和播放帧率。在设计记录中说明目标感受与动作依据。V2 按[来源路线选择](../../app-domain-toolkit/references/frame-animation-execution.md#source-route-selection)为每个动作选择生图补帧或视频抽帧并记录依据。V2 沿选定路线制作并复用有效来源。视频路线通过支持生成的视频 MCP 制作新增源视频，核对真实输入和采样区间后抽帧。生图路线按依赖生成关键帧和补帧，保留父图及来源。目标采样和正式播放不超过 24 FPS。生成工具支持设置时源视频选择不超过 24 FPS，固定较高源帧率保留实际记录并按目标帧率抽样。视频分辨率、条数和预算见[区域规划](../resources/frame-animation/references/region-planning.md)，图集、来源、时间映射、声音和 V3 Phaser 接入见[通用帧动画接入合同](../resources/frame-animation/references/workflow-integration.md)。

视觉阶段命令和迁移以[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)为准。


## CLI 输出

命令和状态见[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)。

## 门禁边界

具体阶段门禁、证据和授权见[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)及[公共工作流](../../app-creator-workflow/references/workflow.md)。
