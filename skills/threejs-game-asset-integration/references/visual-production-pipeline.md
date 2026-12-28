# 视觉生产管线

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#视觉生产管线)。

## 模块范围与分流

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#模块范围与分流)。

## V1 完整灰盒与功能验证

V1 确认本批玩法与验收范围，按[完整灰盒要求](../../app-workflow-control/references/game-graybox.md)接通首版功能并集成实测。草图与低保真样片不能代替用户试玩确认或明确跳过授权。V2 分开组织 UI、HUD 和游戏内容，同组状态只补差异。V3 从正式场景验证实现，V4 集中试玩并确认。

## V2 玩法视觉契约与视觉目标

1. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-玩法视觉契约与视觉目标)。

7. 场景、整套 UI、视觉系统和可选参考模式必须同时读取并冻结 [`threejs-game-ui-layout` 的布局合同](../../threejs-game-ui-layout/references/layout-contract.md)：浏览器 viewport、Canvas、逻辑坐标、safe area 四层关系，FIT/RESIZE/COVER/响应式锚点/断点重排，背景覆盖目标，留白/裁切/拉伸许可，代表性视口与关键状态，以及动态文本、显隐、滚动、触控、resize 和项目支持方向策略，并声明 `visual_validation.mode=usability|exact`（默认 `usability`）。方向覆盖遵循 `orientationPolicy.allowed`：单方向项目在同方向覆盖窄宽尺寸与连续 resize，双方向项目才验证方向切换；`exact` 方向轴只覆盖声明的方向。只有 `exact` 或明确全覆盖需求时才冻结完整视口/状态矩阵。缺少影响可用性的核心关系标记“响应式契约缺失”，阻断当前场景 Work Item 的 V2。
8. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-玩法视觉契约与视觉目标)。

### V2 条件门：视觉目标与决策记录

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-条件门视觉目标与决策记录)。

## V2 拆解与生产方案

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-拆解与生产方案)。

功能分组遵守[功能语义分组约束](../../threejs-game-ui-layout/references/functional-semantic-grouping.md)。阶段 A 为每个元素明确真实 `parent_element_id`、可选 `ui_layout.position_reference_id` 和 `semantic_grouping.kind/rationale`：父级表达结构与功能归属，定位参照表达停靠几何，语义分组表达共同信息；位置依赖可指向同级、祖先或稳定根，不自动改变真实父子层级。共同表达同一信息但互不依赖位置的元素进入同一个功能组件并保持同级。文字独立登记但归属对应信息组，不按元素类型集中归组。语义歧义留在拆解审阅，机器不根据距离或最小包含矩形补父级。阶段 B 只继承已冻结的归属；新增容器或修改归属、理由时更新对应组的拆解与布局记录，不能复用失效的布局身份。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-拆解与生产方案)。

`docs/visual-assets.json` 使用 schema 1.5。普通资产声明 `not-applicable`；使用专项效果图还原工具时，`effect-image/layout-ready` 核对冻结目标、合同回对、coverage、相应专项拆解回执和生产方案，fidelity case 可为空。coverage 必须逐冻结 scene/state 声明目标画布、画布内 region 和完整性摘要，覆盖率为 1、未覆盖列表为空、状态通过且绑定证据；不能用单个微小区域冒充全覆盖。每个固定视觉 region 还要有稳定编号、实现分类和七个生产合同字段；`production_method` 使用 `image-generation`、`authored-raster`、`authored-svg`、`threejs-graphics`、`runtime-program`、`reuse`，`delivery_kind` 使用 `raster-image`、`vector-image`、`runtime-drawing`、`runtime-program`、`existing-asset`。实现分类为 `generate-now`、`reuse-existing`、`runtime-program`，并在冻结效果图标注图中同时呈现。

本节的 effect-image coverage 仅用于二维屏幕空间表现。含真实三维世界、角色模型或关卡的任务须按三维模型与关卡管线交付模型/材质/灯光/Camera/关卡和碰撞数据，角色骨骼动画由模型 clips 与 `AnimationMixer` 驱动；不能把三维环境、角色网格拆成二维图片来代替。

拆解提案固定按“冻结视觉事实 → 选择视觉来源路线 → 独立验证场景装配”执行。`visual_route_analysis` 只决定适用二维表现中的图片资产或 three.js 原生路线；`assembly_analysis` 只声明原子 Scene 装配、禁止整屏捕获并明确允许独立图片资产。路线判定先把文本委托给 `text_decomposition`，其余区域依据冻结图中的可观察外观事实和项目实际 three.js 渲染能力决定。只有单一纯色基础填充可以用 `threejs-native` 直接绘制，图标、渐变、边框和光影等均使用图片素材。按[阶段 5 分层规则](../../app-workflow-control/references/visual-target.md#asset-layering)核对 V1 全部状态。能可靠分离时，只拆需要独立复用或在运行时单独控制的部分，例如单独显隐、替换、缩放、变色或播放动画。其余固定外观保留在所属原子部件内。代码可控制布局、遮罩裁切与素材切换。元素语义名称及 `dynamic_requirements.is_dynamic` 单独都不能决定路线；非文本原生资格须有可审计事实和完整 `render_contract`。任何生成步骤都不得从“不能整屏贴图”推导“所有视觉必须程序绘制”。若同一按钮等组件含多种视觉来源，分别建立区域：例如原生纯色填充、独立图标图片和 DOM/CSS2D 文字各自登记 owner、生产合同及布局/资源节点绑定；交互行为用明确组件/节点引用装配，不以 `composite` 汇总。禁止单一 `composite` region 或 `composite_parts` 闭环生产/验收；检测到职责或来源混合时必须回 V2/PROPOSAL 按可观察边界重拆。如果全部 coverage 都选择 `threejs-native`，必须附带绑定当前目标文件、完整 region 集合和独立 JSON 工件的 `all_native_justification`；文件门会读取实际文件并逐区核对资格事实，否则停在 V2/PROPOSAL。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-拆解与生产方案)。

3. UI、像素美术、逐帧动画、three.js 网格/骨骼模型动画、地图数据、VFX、背景和玩法环境走各自路线。二维帧动画可以用于 HUD、billboard 或纹理序列，不能替代 `SkinnedMesh` 的三维骨骼动画；关卡和角色空间结构走三维模型管线。框选效果图拆单图只属于 AI 合成栅格路线，不是默认管线。
4. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-拆解与生产方案)。

生成式位图的源文件、运行时文件和实际输出仅允许 `image/png` 或 `image/jpeg` 以及 `.png`、`.jpg`、`.jpeg` 后缀；通用 authored-raster 可使用其他位图格式。生成资产 `expected_assets.alpha=true` 时，Schema 必须冻结 `transparency_requirements.strategy` 与 `edge_profile`，并在记录中绑定 `edge_evidence`。`background-removal` 只允许用于 `hard-edge` 且主体与指定纯色背景明显区分的输入，调用公共 `remove-background-local.mjs` 时必须启用纯色校验、`--edge-profile hard-edge` 和 `--color-separation-verified`。半透明、辉光、柔和阴影、毛发、玻璃和混合边缘不得用颜色阈值去背。`direct-alpha` 只有在工具与对应边缘类型的能力已验证时才可选；必须记录实际工具、版本、支持的边缘类型及能力证据，解码输出 PNG 证明真实透明像素。`mask-composition` 记录原始输入、独立遮罩和输出的路径、SHA、工具、版本、参数及证据。能力不足时报告缺口，再使用独立遮罩/人工创作、重新生成或经明确路线变更批准的 ThreeJS 特效；不得提高容差、硬抠轮廓、删除光效或伪造透明。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-拆解与生产方案)。

## V2 正式资源生产与资源级验收

V2 只完成正式资源生产和资源级验收，不要求正式 Scene 功能代码或组合运行轨迹。验收通过后，V3 直接读取 V2 已确定的布局和 V2 已验收资源，在正式 ThreeJS Scene 中实现、校准和验收画面。V2 已确定的布局工件保持冻结。

1. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-正式资源生产与资源级验收)。

3. 逐资源验证透明边缘、尺寸、采样、锚点、九宫格、帧序、缩放、压缩、ThreeJS 加载、目标视口和预算；F2 还要分别验证满幅背景资源能力与响应式绑定。
4. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v2-正式资源生产与资源级验收)。

### 图片批量生成

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#图片批量生成)。

## V3 正式还原与动态玩法视觉验收

1. 直接消费 V2 采用的二维节点关系、初始布局和锚点，以及当前场景或合规 shared 的 V2 `accepted` 资源；在正式 three.js Scene 中装配为 `Object3D`/`Group`、`Mesh`/`Sprite`、DOM Overlay、项目显示层和布局/表现配置。真实三维世界另以模型、材质、灯光、Camera、关卡与碰撞/动画数据实现；不得用整张效果图替代可交互结构或 3D 资产。
2. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/gameplay-implementation.md#玩法与美术职责)。
3. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#v3-正式还原与动态玩法视觉验收)。

8. 每个 `threejs-native` region 必须提供 `native_runtime_evidence`：实际 `observed_method`、`observed_delivery_kind`、与冻结参数逐值相同的 `render_contract`、`status=passed`、指向消费报告 JSON 的 `evidence` 和本次实际运行标识。`projectRoot` 可用时须读取该文件并要求 JSON 声明 `report_schema='native-render-consumption/1.0'`、`consumed=true`，且 `region_id/scene_id/state_id` 与当前区域身份一致；`observed_method`、`observed_delivery_kind`、`render_contract` 须与 `native_runtime_evidence` 逐值一致；candidate/target/baseline/diff 摘要不参与验收。文件缺失、不可读、JSON 错误或内容/任务归属不匹配均阻断；SHA 对应的无关 JSON 不能作为消费证明。只提交规划中的原生参数、未证明实际渲染和运行消费，不能通过 V3。

## 完成条件

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#完成条件)。

### 拆解图确认（按需查看）

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#拆解图确认按需查看)。

### 原子视觉拆解补充

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#原子视觉拆解补充)。
# 场景级效果图还原门

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#场景级效果图还原门)。

### 场景还原硬门与 CLI 回执

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#场景还原硬门与-cli-回执)。

### 全局视觉一致性输入

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-production-pipeline.md#全局视觉一致性输入)。

## 本栈配套资料

- [全局视觉控制](./global-visual-control.md)
- [提示词合同](./effect-image-prompt-contract.md)
- [帧动画合同](../../app-stack-threejs/references/native-contracts.md#mode-threejs-frame-animation)
- [图片递归补帧规则](../../threejs-domain-contracts/resources/frame-animation/references/image-inbetween.md)
- [正式图片生成后的共享与复用](./asset-production-routes.md#正式图片生成后的共享与复用)
- [布局卡片与工件](../../threejs-game-ui-layout/references/layout-review-artifacts.md)
- [完整拆解与视觉显著性](./asset-production-routes.md#完整拆解与视觉显著性)
- [程序还原资格与位图回退](./asset-production-routes.md#程序还原资格与位图回退)
- [文字路线判定](../../threejs-game-ui-layout/references/layout-contract.md#文字路线判定)
- [UI 布局合同](../../threejs-game-ui-layout/references/layout-contract.md#v2-串行拆解与布局标注)
- [九宫格适用决策](./nine-slice-ui.md)
- [共享资源规划](./asset-production-routes.md#功能与场景阶段的共享规划)
- [视觉还原](./visual-reconstruction.md)
- [游戏美术体验与质量契约](./art-quality-contract.md)
- [控制模型](../../threejs-domain-contracts/references/control-model.md)
- [状态、阶段与停止门](../../threejs-domain-contracts/references/state-gates.md)
- [忠实还原模式](./visual-reconstruction.md)
- [Effect-image 生成式位图忠实还原提示词合同](./effect-image-prompt-contract.md)
- [生成式透明能力审计](./transparency-capability-audit.md)
- [控制模型](../../threejs-domain-contracts/references/control-model.md#弹窗工作项与场景解耦)
- [游戏内文案](../../threejs-game-ui-layout/references/game-copy.md#工作流接入)
