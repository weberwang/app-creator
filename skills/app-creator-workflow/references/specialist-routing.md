# 专项任务入口

只读与本轮交付物对应的章节。

<a id="planning-and-foundation"></a>

## 方案与工程入口

| 任务 | 入口 |
| --- | --- |
| 阶段 5 提交用户审阅 | V1 先做[语义去重与增量确认](workflow.md#v1-review-deduplication)，再用[工坊审阅卡片](../../app-workflow-control/references/stage5-review-cards.md)提交待确认的差异。阶段 5 的其他审阅沿用对应卡片，读取用户在卡片中的实际决定 |
| 阶段 5 制定模块方案 | 游戏 App 先按[首个正式模块规范](workflow.md#game-app-first-module)划定核心游戏循环的范围。V1 确定目的、业务行为和[职责与契约](workflow.md#module-core-decisions)，并在同一份方案记录[模块技术方案](workflow.md#v1-module-technical-plan)。同一显示对象新增或变化的多个可见状态用[多状态文字草图](workflow.md#v1-display-requirements)确认。反推[数据层](workflow.md#module-data-layer)时，先检查复用现有实体、归入现有实体的字段或按需计算，确需独立建模才新增实体。[用一张工坊卡片](module-entity-review.md)按标签展示全部已登记实体，分别编辑，整卡统一确认，保留未变化实体的有效确认。本轮没有需登记的实体时留空并说明原因 |
| 核心体验已成形、V1 草案已成形且尚待定稿，或独立评审体验 | 用[体验方案审查](../../app-experience-review/SKILL.md)推演一段实际经历。核心改动和必要的试验在 V1 收口，表现细化交给 V2 |
| 根因未明且难复现、跨模块、修复后复发，或相对已知基线出现性能回退 | 用[疑难缺陷诊断](../../app-diagnosing-bugs/SKILL.md)区分复现条件和候选原因；稳定路径的常规性能采样由质量审核负责 |
| 编写或修改代码 | `light` 和 `standard` 任务均在动手编写代码前读取[代码实现规范](professional-conventions.md#code-implementation) |
| 选型、接入和运行 | [技术方案选型](professional-conventions.md#solution-selection)、[工具能力核实](../../app-domain-toolkit/references/tool-capability-verification.md)、[复用实例与运行验证](../../app-quality-review/references/runtime-validation.md) |
| 新客户端或启动链路 | [客户端初始化](workflow.md#client-initialization)、适用的[系统启动屏](../../app-domain-toolkit/references/system-launch-screen.md) |

<a id="visual-and-content"></a>

## 视觉与内容生产

| 任务 | 入口 |
| --- | --- |
| 新增或调整可见内容 | [市场与竞品调研](professional-conventions.md#product-market-research)、[全局基线和 V1–V4](workflow.md#对象闭环)、[增量显示](../../app-domain-toolkit/references/reference-domain-display-ownership.md#新增显示元素的增量约束)、[默认中心锚点](../../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点) |
| App 页面及显示层 | [多页面推进](../../app-domain-toolkit/references/incremental-production.md#多页面推进顺序)、[Figma 设计与还原](../../app-ui-layout/references/figma-app-design.md)、[错误提示](../../app-domain-toolkit/references/ui-copy-principles.md#错误提示形式) |
| 场景、关卡及复杂流程 | [首关验收与扩关](../../app-domain-toolkit/references/level-assembly.md#level-batches)、[分批生产](../../app-domain-toolkit/references/incremental-production.md)、[方案探索](../../app-domain-toolkit/references/game-design-exploration.md#explore)、[场景实现路线](../../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)、[场景与关卡设计任务](../../app-domain-toolkit/references/game-design-exploration.md#v1-scene-design-task)、[3D 设计与模型交接](../../app-workflow-control/references/world3d-scenes.md#world-camera-designs) |
| 设计或制作 2D 可玩关卡 | 游戏栈已安装时使用 [2D 关卡设计与制作](../../app-level-design-2d/SKILL.md)，按真实入口交接布局、碰撞与游玩证据 |
| 游戏世界关卡部件与首关装配 | [关卡装配与资源交接](../../app-domain-toolkit/references/level-assembly.md)，按本批 V1 方案确定部件，再在 V2 对照分组和装配规则交接制作 |
| 3D 场景搭建、按需灰模、首件及引擎接入的连续工作，或从参考图到引擎的多环节制作 | 当前技术栈已安装时，读取 `app-3d-scene-workflow/SKILL.md`；续作沿用当前步骤和实际产物 |
| 编辑器、导航和加载 | [编辑器优先](../../app-domain-toolkit/references/editor-display-authoring.md#编辑器优先)、[事件持久绑定](../../app-domain-toolkit/references/editor-display-authoring.md#editor-event-binding)、[初始布局只写入一次](../../app-domain-toolkit/references/editor-display-authoring.md#layout-script-stop-after-production)、[统一加载](../../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载) |
| 游戏策划、音频与反馈 | [核心循环验证](workflow.md#optional-core-gameplay-check)、[固定游戏架构](game-architecture.md)、[游戏特点识别与专项验证](../../app-domain-toolkit/references/game-characteristics.md)、[广告与反馈](domain-production.md#游戏策划中的广告与反馈)、[游戏音效](../../app-audio/references/sfx-production.md#design)、[App 音频](../../app-domain-toolkit/references/app-audio.md) |

<a id="maintenance-and-release"></a>

## 迭代与分发

| 任务 | 入口 |
| --- | --- |
| 性能、资源和清理 | [性能优化](../../app-domain-toolkit/references/performance-optimization.md)、[素材来源与消费者](../../app-asset-workflow/references/asset-provenance.md)、[产物清理](../../app-artifact-cleanup/references/project-cleanup.md) |
| 限时游戏、单一问题原型、游戏设计维护 | [游戏原型与设计维护](game-production-extensions.md)，只读对应章节 |
| 安装或升级后核对已有项目记录 | [工作流版本与项目记录升级](workflow-upgrade.md)，先读取实际安装报告和现有工作项 |
| 已有静态 GLB 明确需要减面或生成 LOD 网格 | 仅此时读取已安装的 `app-meshoptimize/SKILL.md` |
| SDK、渠道及发布 | [SDK 选择](../../app-release/references/channel-sdk-selection.md)、[渠道接入](../../app-release/references/channel-platform-integration.md)、[隐私与 SDK 解耦](../../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#隐私流程与-sdk-解耦)、[独立发布任务](workflow.md#独立的发布任务) |
| 栈专用协作或 Git 提交 | [技术栈专项参考](workflow.md#stack-specific-references)、[本地工具目录](workflow.md#本地工具目录与项目范围)、[提交范围](workflow.md#工作流记录与提交范围) |
