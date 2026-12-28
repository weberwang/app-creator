---
name: app-ui-layout
description: "设计与验证应用和游戏界面的信息层级、操作、反馈、自适应布局与输入命中，覆盖 HUD、菜单、弹窗和关卡结算。"
---

# 界面布局与自适应

Unity、Cocos、Roblox 新增显示元素遵循[编辑器优先](../app-domain-toolkit/references/editor-display-authoring.md)。

V1 先推导[界面与 HUD 的信息承载](../app-domain-toolkit/references/module-design/common/ui-hud.md)。尺寸、方向、系统缩放及内容变化时，保持层级清楚、操作可达、文字可读和状态可见。

遵守[公共执行协议](../app-creator-workflow/references/professional-execution.md)的原生适配顺序、格式及授权边界。先做[显示层影响评估](../app-creator-workflow/references/change-impact.md#display)。正式显示先确认稿，灰盒除外。Cocos 资源先读 `app-stack-cocos/references/resource-policy.md`。

数据生成的 UI 或 HUD 条目共用[数据容器与模板](../app-workflow-control/references/ui-data-input.md)。交互按[平台首选操作、命中与输入职责](../app-domain-toolkit/references/ui-interaction.md)设计，移动端优先用触摸和手势。具体 API 使用当前栈的原生章节。

按[最小充分信息表达](../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)写正式文案，排除研发说明。

设计前及输出前均做[内容与装饰筛选](../app-asset-workflow/references/interface-intent.md#在设计与输出前筛选内容)，包括单个组件和局部布局。

## 输入

- 页面流程和真实文案；目标屏幕尺寸/方向/输入方式；安全区与系统缩放要求；已有组件、设计稿及内容极值。

## 共用操作步骤

阶段 4 先确认风格方案，三张草图选画风，专项卡选 UI，单独确认公共 UI 规范，再确认合成稿。二维显示在 V2.1 先由用户整卡确认[完整效果图](../app-workflow-control/references/visual-target.md)，App 沿用[Figma 流程](references/figma-app-design.md)。V2.2 按组做[布局推理](references/target-layout.md)，只拆一次，状态只补差异。V2.4 用真实素材[组合预览](references/target-preview.md)。V3 比对运行几何，V4 由用户对照三图验收。

按本次增量应用[设计依据](../app-asset-workflow/references/interface-intent.md#design-basis)，先理解用户、任务、使用压力与真实行为，区分硬约束、视觉方向和可探索细节；只补受影响事实，不等待全项目完成分析。

游戏 HUD、菜单、弹窗和关卡结算按下文[游戏界面设计规则](#game-ui-design-rules)交接状态、操作、布局与反馈，并沿用相同的验收条件。

开始新界面或实质调整前，回读本批[功能状态反馈方案](../app-feedback/references/interaction-feedback.md#feature-feedback-design)。发现冷却、就绪、处理进度或其他会影响下一步的状态没有可见线索时，先补齐现有方案与适用状态，再确定布局和表现。

按[布局与适配验证](references/task-details.md#布局与适配验证)和[紧凑布局](references/relative-layout.md#compact-controls)从真实内容推导控件与底板尺寸。复用项目字号、间距和组件变体。用窄屏、长文本、空态和错误态验证边界、滚动、焦点及命中。

<a id="game-ui-design-rules"></a>

### 游戏界面设计规则

游戏 HUD、菜单和结算按[游戏界面与结算示例](references/task-details.md#游戏界面与结算示例)核对主次操作、信息层级、反馈与异常恢复。

## 关键边界

- 按[统一加载与过渡显示](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)由全局宿主互斥显示两个组件，覆盖 Toast、弹窗并隔离输入。场景内资源、异步弹窗和前台远程请求共用默认透明的紧凑等待层。跳转优先，独立背景等比铺满全屏，主体等比完整，进度和必要操作在安全区内独立布局。广告准备和后台预取静默，同步就绪不闪现。弹窗只缓存预制体，关闭销毁实例。

- 编辑器已有布局、新增元素或脚本初始化时查[编辑器与增量布局](references/task-details.md#编辑器与增量布局)，保护已确认的布局控制权。

- 弹窗与 Toast 按[公共设计顺序](../app-domain-toolkit/references/reference-domain-display-ownership.md#弹窗公共设计方案)在全局视觉设计稿冻结后，先确定所需弹窗公共方案、再设计 Toast。统一公共外壳、字体、色彩、间距、动效及适配规则，业务结构按需变体；复用公共组件，各自验证实际宿主组合。
- 所有 UI 元素采用[默认中心锚点](../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点)。UI 内部遵循[相对布局与定位](references/relative-layout.md)；弹窗、浮窗和 Toast 仅本体允许独立定位，内部 UI 仍必须相对布局。世界物件和地面区域按其世界空间归属定位，世界空间 UI 的本体按实际对象或地面锚定，不把位置相关提示一律改为屏幕 HUD；其内部控件仍遵循适用的相对布局。
- 游戏普通屏幕 UI 必须落实[双轴停靠或原生容器排布](references/relative-layout.md#游戏-ui-的停靠与原生机制)；原生能表达时使用原生机制，位置与尺寸分别确定控制者，并核对正式源与运行属性。
- 裁后的 HUD 图片按[裁后 HUD 图片](references/relative-layout.md#裁后-hud-图片)回读当前栈的实际资源与显示框，等比显示时核对源帧比例，调整底板时核对文字和图标中心。
- 九宫格必须以紧凑小图（源帧宽高不大于目标显示框与最小显示尺寸）通过切片拉伸放大，禁止为满足显示尺寸生产大图再缩小（包括禁止源帧大于显示框、拉高 PPU 或缩放节点／祖先）；九宫格图片的像素倍率／切片缩放必须严格固定为数字 `1`，不得通过配置、预算或额外缩放覆盖；按[图片尺寸](references/relative-layout.md#图片尺寸)核对真实组件，固定角边保持 1 倍，仅以切片规则改变显示框。
- Unity/Creator/Web UI、Flutter Widget 与 Expo React Native 的布局系统并不相同；只使用当前栈匹配的原生适配模式。
- 非游戏 App 按[Figma App 设计流程](references/figma-app-design.md)从已选可编辑节点提取真实父子、布局参照、状态及适配；已表达清楚的信息不重画一套图或重复审批。逐项映射设计与实际消费者，抽象结构框图不足以证明还原；已有组件须证明当前结构、样式和状态符合目标。Flutter 的 `usability` 仍须还原布局、层级、形状、排版和视觉特征，完整像素级矩阵仅按 `exact` 要求执行。
- 效果图供目标确认，不能把按钮、动态文案和交互状态烘焙成不可访问的背景图。

## 交付

- 阶段 4 按[项目内容构思加载](../app-domain-toolkit/references/reference-domain-display-ownership.md#loading-ideation)，分别绘制宿主等待层和全屏跳转完整稿。确认后分层实现，按目标比例验证快慢加载。仅可安全重试的远程加载按需布局重试按钮。
- 页面/组件结构、布局约束和断点、极值内容用例、目标尺寸回归与用户检查点；按[三类验收结论](../app-creator-workflow/references/verification.md#三类验收结论)分别报告结构完成、工程通过和视觉通过，用户未确认时记录视觉待确认。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-ui-layout [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
