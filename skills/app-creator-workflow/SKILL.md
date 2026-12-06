---
name: app-creator-workflow
description: 开发或迭代游戏、Flutter 与 Expo 应用、ESP32 自带屏幕 GUI 及 Node.js 服务器时，统一编排需求、架构、基础工程、功能、验证与交付。按任务选择技术栈和专项规范。
---

# 游戏与应用统一编排

## 定位技能与项目

从当前加载的 `app-creator-workflow/SKILL.md` 往上两级取得实际技能根目录。通过 Codex 插件使用时，这是插件里的 `skills/`；通过独立安装器使用时，这是目标项目的 `.agents/skills/`。跨技能引用按该根目录定位，文档示例里的 `.agents/skills/` 前缀也替换为该目录。以目标项目为工作目录执行工具，支持 `--repo`、`--project-root` 的命令传入目标项目路径。工作项、方案和验收证据保存在目标项目。

## 进入任务

只要求压缩指定图片或素材目录时，直接进入[通用图片压缩](../app-image-optimization/SKILL.md)。只核对已列规格的正式 PNG 时，直接用[素材批检](../app-asset-workflow/references/technical-processing.md#raster-batch-review)。普通文件任务可在任意目录完成；还需接入项目时再核对技术栈及实际消费者。

1. 先核对项目约束、已有状态、实际技术栈与可复用进程。以入口、依赖、工程配置或已连接的编辑器为依据；通用文件名不足以判断技术栈。多栈项目按接口和模块拆分工作项；信号冲突时按[技术栈证据](references/task-routing.md#stack-evidence)核对目标模块。在当前 checkout 按文件或编辑器保持单写者；仅在用户明确授权时创建分支或 worktree。
2. 按[任务编排](references/workflow.md#按任务选择编排)选择直接处理、`light` 或 `standard`。事实查询、纯文案、注释及独立模型任务直接处理。单个无视觉的本地工程修复适用轻量模式，正式项目功能、视觉或跨模块任务按实际[七阶段](references/workflow.md#七阶段)推进。
3. 按[最小约定](references/output-files.md#每项任务的最小约定)明确目标、涉及路径及验收。按[增量变化影响](references/professional-conventions.md#incremental-change-impact)追踪消费者和需要重验的范围，复用有效记录。[grilling](../grilling/SKILL.md) 按七阶段规定的时机与次数进行，待决期间先继续独立工作。
4. 纳入控制器的工作以 [app-workflow-control](../app-workflow-control/SKILL.md) 为唯一状态、门禁和证据来源。按[系统与模块覆盖](references/system-module-coverage.md)核对本批需求、规则、依赖和验收，通过 `plan --spec` 冻结计划，实施后用 `record --report` 登记真实结果。新项目先贯通[首个正式功能切片](references/workflow.md#功能切片与跨对象依赖)，共享配置和编辑器保留唯一写者。
5. 实施后按[验证与交付](references/verification.md)先推荐 T0–T3、理由、覆盖和命令，再自动执行本地验证。按[持续迭代收尾](references/workflow.md#持续迭代与可接手收尾)更新受影响的当前说明，按[精简交付](references/output-files.md#精简交付)报告真实结论、未验证项及必要产物。每次触发工作流后，最终答复末行只写当前进度，例如 `进度 5/V1·待确认`。非视觉省略 V，发布用 `发布`。沿用已知状态或 `metadata.progress`，未知时仅调用一次 `status --progress`，仍未知写 `进度 未登记`。纯查询未触发工作流时省略。

## 按任务读规范

只打开命中条件的参考章节。先前已读且仍适用的公共规范直接引用。多个能力都能解释同一症状时，按[任务主责](references/task-routing.md#task-ownership)根据实际行为或交付物选主能力，再按本页末尾的路由读取原生适配。

| 任务 | 入口 |
| --- | --- |
| 在项目聊天中打开当前项目的工作流 | 调用 `show_app_workshop`，以聊天当前项目的本地绝对根目录作为 `projectPath`，展示 `.workflow-control/` 中的工作项。 |
| 阶段 5 提交用户审阅 | V1 先做[语义去重与增量确认](references/workflow.md#v1-review-deduplication)，再用[工坊审阅卡片](../app-workflow-control/references/stage5-review-cards.md)提交待确认的差异。阶段 5 的其他审阅沿用对应卡片，读取用户在卡片中的实际决定 |
| 阶段 5 制定模块方案 | 游戏 App 先按[首个正式模块规范](references/workflow.md#game-app-first-module)划定核心游戏循环的范围。V1 确定目的、业务行为和[职责与契约](references/workflow.md#module-core-decisions)，并在同一份方案记录[模块技术方案](references/workflow.md#v1-module-technical-plan)。同一显示对象新增或变化的多个可见状态用[多状态文字草图](references/workflow.md#v1-display-requirements)确认。反推[数据层](references/workflow.md#module-data-layer)时，先检查复用现有实体、归入现有实体的字段或按需计算，确需独立建模才新增实体。[用一张工坊卡片](references/module-entity-review.md)按标签展示全部已登记实体，分别编辑，整卡统一确认，保留未变化实体的有效确认。本轮没有需登记的实体时留空并说明原因 |
| 核心体验已成形、V1 草案已成形且尚待定稿，或独立评审体验 | 用[体验方案审查](../app-experience-review/SKILL.md)推演一段实际经历。核心改动和必要的试验在 V1 收口，表现细化交给 V2 |
| 根因未明且难复现、跨模块、修复后复发，或相对已知基线出现性能回退 | 用[疑难缺陷诊断](../app-diagnosing-bugs/SKILL.md)区分复现条件和候选原因；稳定路径的常规性能采样由质量审核负责 |
| 编写或修改代码 | `light` 和 `standard` 任务均在动手编写代码前读取[代码实现规范](references/professional-conventions.md#code-implementation) |
| 选型、接入和运行 | [技术方案选型](references/professional-conventions.md#solution-selection)、[工具能力核实](../app-domain-toolkit/references/tool-capability-verification.md)、[复用实例与运行验证](../app-quality-review/references/runtime-validation.md) |
| 新客户端或启动链路 | [客户端初始化](references/workflow.md#client-initialization)、适用的[系统启动屏](../app-domain-toolkit/references/system-launch-screen.md) |
| 新增或调整可见内容 | [市场与竞品调研](references/professional-conventions.md#product-market-research)、[全局基线和 V1–V5](references/workflow.md#对象闭环)、[增量显示](../app-domain-toolkit/references/reference-domain-display-ownership.md#新增显示元素的增量约束)、[默认中心锚点](../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点) |
| App 页面及显示层 | [多页面推进](../app-domain-toolkit/references/incremental-production.md#多页面推进顺序)、[Figma 设计与还原](../app-ui-layout/references/figma-app-design.md)、[错误提示](../app-domain-toolkit/references/ui-copy-principles.md#错误提示形式) |
| 场景、关卡及复杂流程 | [分批生产](../app-domain-toolkit/references/incremental-production.md)、[方案探索](../app-domain-toolkit/references/game-design-exploration.md#explore)、[场景实现路线](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)、[场景与关卡设计任务](../app-domain-toolkit/references/game-design-exploration.md#v1-scene-design-task)、[3D 设计与模型交接](../app-workflow-control/references/world3d-scenes.md#world-camera-designs) |
| 游戏世界关卡部件与首关装配 | [关卡装配与资源交接](../app-domain-toolkit/references/level-assembly.md)，按本批 V1 方案确定部件，再在 V3 对照确认稿交接制作 |
| 3D 场景白模、首件及引擎接入的连续工作，或从参考图到引擎的多环节制作 | 当前技术栈已安装时，读取 `app-3d-scene-workflow/SKILL.md`；续作沿用当前步骤和实际产物 |
| 编辑器、导航和加载 | [编辑器优先](../app-domain-toolkit/references/editor-display-authoring.md#编辑器优先)、[事件持久绑定](../app-domain-toolkit/references/editor-display-authoring.md#editor-event-binding)、[初始布局只写入一次](../app-domain-toolkit/references/editor-display-authoring.md#layout-script-stop-after-v4)、[统一加载](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载) |
| 游戏策划、音频与反馈 | [核心循环验证](references/workflow.md#optional-core-gameplay-check)、[固定游戏架构](references/game-architecture.md)、[游戏特点识别与专项验证](../app-domain-toolkit/references/game-characteristics.md)、[广告与反馈](references/domain-production.md#游戏策划中的广告与反馈)、[游戏音效](../app-audio/references/sfx-production.md#design)、[App 音频](../app-domain-toolkit/references/app-audio.md) |
| 性能、资源和清理 | [性能优化](../app-domain-toolkit/references/performance-optimization.md)、[素材来源与消费者](../app-asset-workflow/references/asset-provenance.md)、[产物清理](../app-artifact-cleanup/references/project-cleanup.md) |
| 限时游戏、单一问题原型、游戏设计维护 | [游戏原型与设计维护](references/game-production-extensions.md)，只读对应章节 |
| 安装或升级后核对已有项目记录 | [工作流版本与项目记录升级](references/workflow-upgrade.md)，先读取实际安装报告和现有工作项 |
| 已有静态 GLB 明确需要减面或生成 LOD 网格 | 仅此时读取已安装的 `app-meshoptimize/SKILL.md` |
| SDK、渠道及发布 | [SDK 选择](../app-release/references/channel-sdk-selection.md)、[渠道接入](../app-release/references/channel-platform-integration.md)、[隐私与 SDK 解耦](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#隐私流程与-sdk-解耦)、[独立发布任务](references/workflow.md#独立的发布任务) |
| 栈专用协作或 Git 提交 | [技术栈专项参考](references/workflow.md#stack-specific-references)、[本地工具目录](references/workflow.md#本地工具目录与项目范围)、[提交范围](references/workflow.md#工作流记录与提交范围) |

按实际项目选择 `app-stack-unity`、`app-stack-roblox`、`app-stack-cocos`、`app-stack-phaser`、`app-stack-threejs`、`app-stack-flutter`、`app-stack-expo`、`app-stack-esp32` 或 `app-stack-nodejs`。Node.js 指实际服务端进程，七阶段使用非视觉合同；ESP32 指设备自带屏幕 GUI。按所选技术栈核对运行入口、工具与验证范围。

本轮实际使用其他游戏引擎时，按[引擎参考入口](references/other-game-engines.md)查其资料及验证边界。

## 交接与状态

- 按[协作与交接](references/handoffs.md)分配实际职责；[领域生产交接](references/domain-production.md)按需读对应章节。实施包、执行结果和证据沿用控制器的 Schema 和模板，续作只补变化。
- `status/check` 只读，`run` 只推进控制状态。真机、签名、上传、外部写入、付费、破坏性操作和实际发布须有明确授权；发布准备沿用独立的 `RELEASE` 工作项。Git 提交、推送、全局技能安装和修改源技能仓库仅在明确要求时执行。
- 可见交付分别报告[结构、工程和人工视觉结论](references/verification.md#三类验收结论)。截图交用户检查，未经明确授权不自动分析，不以工程通过代替人工确认。失败优先修复并复验，上游目标或范围失效时使用 `RETURN`。

<!-- capability-route:start -->
## 技术栈原生能力路由

按当前任务选定公共能力，通过其 `native-adapters.json` 的 `when` 选择当前栈模式。运行 `node "<技能根目录>/app-skill-runtime/read-native-mode.mjs" <技术栈> <公共能力> [sourceSkill]`，多模式时必须指定 `sourceSkill`。默认返回本栈原生章节、链接指定的公共片段、清单要求的必读资料及按需引用；其余参考根据实际影响读取，可重复传入 `--reference <路径[#章节]>` 展开当前模式列出的公共参考。

只有选中的模式适用。未声明当前栈时沿该栈规范处理；已声明且选中的必需资料缺失时报告阻断。
<!-- capability-route:end -->
