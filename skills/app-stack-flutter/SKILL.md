---
name: app-stack-flutter
description: 规划或实现 Flutter 应用页面、Widget 状态、导航、自适应布局、键盘/系统安全区、无障碍、页面视觉目标和 Flutter 测试时使用。
---

# Flutter 技术栈

正式二维显示按[视觉生产合同](../app-workflow-control/references/visual-target.md)由用户在 V2.1 整卡确认主稿与必要差异稿，再按组拆解、推理布局、生产素材、组合预览并冻结。V3 按[本栈还原要求](references/native-contracts.md#视觉目标与运行还原)核对实际消费，V4 由用户对照三图验收。

目标为 Google Play／App Store 时，按[渠道接入](../app-release/references/channel-platform-integration.md)及本栈原生构建核对应用身份、隐私、按需商业 SDK 和商店候选；Flutter Web 或移动应用不自动成为 CrazyGames 游戏或微信／抖音小游戏。

复杂页面和跨页面流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)安排，沿用实际导航、Widget、表单与数据状态，验证键盘、返回和适用的中断恢复。

完整专业入口和原工具见[专业技能与工具索引](references/specialist-skills.md)，不要用本技术栈概览替代专业技能。


先读公共 [`app-creator-workflow`](../app-creator-workflow/SKILL.md) 与 [`app-workflow-control`](../app-workflow-control/SKILL.md)，然后依任务读取[工程与架构](references/engineering.md)、[PAGE 工作项与布局](references/pages-and-layout.md)、[页面素材与视觉质量](references/assets-and-visual-quality.md)或[验证](references/verification.md)。

Flutter 页面使用 `PAGE`、独立瞬态层使用 `DISPLAY_LAYER`。按 [Figma App 设计流程](../app-ui-layout/references/figma-app-design.md)在阶段 4 确定全局方向。V2 以模块主稿和可编辑节点交接布局、试接组件并导入素材，V3 验证正式组合。正式实现的 V1 完整模块方案确认必需，草图按风险选用；仅设计提案不先建设运行工程。页面没有实际视觉变化时，不强迫进入完整视觉评审链。

使用 FVM 运行项目已固定的 Flutter/Dart；源技术栈不预设具体版本。代码实现、技术设计、新增依赖或插件替换时读取[插件与技术方案选型](references/plugin-selection.md)：命中触发边界后优先采用通过准入的插件，未触发的简单局部逻辑使用 SDK，自研须记录例外证据。按能力档记录平台准入和替代方案，复用现有状态管理和导航，不从 `pub get`、公开 Widget 或模拟截图推测兼容或运行结果。

来源：`skills/app-stack-flutter/references/native-contracts.md#mode-flutter-project-init`、`skills/app-stack-flutter/references/native-contracts.md#mode-flutter-tech-design`、`flutter-app-orchestrator/SKILL.md`、`adaptive-layout-implementation/references/layout-spec.md`、`skills/app-stack-flutter/references/native-contracts.md#mode-flutter-ux-ui-quality`、`flutter-hifi-mockup/references/mockup-review-rubric.md`。
