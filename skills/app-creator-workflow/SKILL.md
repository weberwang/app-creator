---
name: app-creator-workflow
description: 开发或迭代游戏、Flutter、Expo 或 Taro 应用、ESP32 自带屏幕 GUI 及 Node.js 服务器，按技术栈和专项规范编排需求、架构、基础工程、功能、验证与交付。
---

# 游戏与应用统一编排

## 定位技能与项目

技能根在上两级，替换 `.agents/skills/`。项目内留证，按需传 `--repo` 或 `--project-root`。

## 进入任务

范围外模块或创意走[新增设计](../app-workflow-control/references/project-designs.md)。

查[技术判定](references/decision-index.md)，沿用有效决定。改记录[先列全影响再同步](references/change-impact.md#record-sync)。增改正式显示物体先出设计稿，V1 游戏灰盒除外。批量按[差异审阅](../app-workflow-control/references/content-production.md)。

1. 查项目约束、现状、可复用进程与[技术栈证据](references/task-routing.md#stack-evidence)。多栈按模块和接口拆分，文件或编辑器保持单写者。Cocos 先读 `app-stack-cocos/references/resource-policy.md`。
2. 按[任务](references/workflow.md#按任务选择编排)分流。查询、无显示影响的文案、注释与独立模型直接处理。单模块非视觉修复用 `light`。新增功能、规则、视觉或跨模块变更用 `standard`，按[七阶段](references/workflow.md#七阶段)续作。模块增改留在阶段 5。
3. [目标与验收](references/output-files.md#每项任务的最小约定)按最新正式文档，初审图仅供参考。改前查[上下游](references/professional-conventions.md#incremental-change-impact)，改后复查。分阶段 [grilling](../grilling/SKILL.md)，待决时继续独立工作。编码前读[代码规范](references/professional-conventions.md#code-implementation)。
4. 以[控制器](../app-workflow-control/SKILL.md)为准，核对[系统与模块覆盖](references/system-module-coverage.md)，用 `plan --spec` 冻结方案，`record --report` 登记结果。新游戏按[首个正式模块](references/workflow.md#game-app-first-module)推进。首关全部场景通过 V4 验收归档后按工作量分批扩关。其他新项目先贯通[功能切片](references/workflow.md#功能切片与跨对象依赖)。
   游戏按[节点送审并等待确认](references/workflow.md#game-review-wait)。阶段 2 定位后选或跳过创意。阶段 3 选技术路线，非游戏 App 首卡定一案。阶段 4 后[同轮进入阶段 5](references/workflow.md#foundation-to-module)，模块每批必做 V0。
5. 按[验证与交付](references/verification.md)推荐 T0–T3、范围和命令，再执行本地验证。按[持续迭代收尾](references/workflow.md#持续迭代与可接手收尾)更新受影响的说明，按[精简交付](references/output-files.md#精简交付)报告结果和未验证项。

## 按任务读规范

选[任务主责](references/task-routing.md#task-ownership)。独立产物或验证才协作。续作核对停点、版本、消费者和约束，[联动修复并复用审阅](../app-workflow-control/references/review-reuse.md)。

- **工坊**。「请求 AI 修复」用 `app-diagnosing-bugs`。回复不开卡。改稿复用有效确认。[代理确认](../app-workflow-control/references/chat-review.md)先查 `read_workshop_chat`，撤回用 `purpose=revise`。首开 `show_app_workshop`，仅明确重开传 `reopen: true`。原卡 `refresh_app_workshop`。`projectPath` 绝对路径，送审平铺 `review` 和材料。[图示优先，附评分与点选](../app-workflow-control/references/stage5-review-cards.md#review-presentation)，长文折叠。
- **独立素材**。UI 单图、预览、改稿先按[美术与控件规则](../app-asset-workflow/references/style-and-production.md#icon-copy-check)校验再委派。按需[压缩](../app-image-optimization/SKILL.md)或[批检 PNG](../app-asset-workflow/references/technical-processing.md#raster-batch-review)，接入查栈与消费者。静态 GLB 减面或 LOD 才读 `app-meshoptimize/SKILL.md`。
- **方案与工程**。阶段 5 V1–V3 用[持续模式](references/workflow.md#stage5-persistent)。首次确认 V1 [方案](../app-domain-toolkit/references/module-design/overview.md)，增改先评估，V2.1 新稿确认后生产，V3 实测，V4 用户定稿。程序只绘纯色底，游戏禁 SaaS 风。[按组复用](references/workflow.md#state-design-reuse)。[工程选型](references/specialist-routing.md#planning-and-foundation)先[核实工具](../app-domain-toolkit/references/tool-capability-verification.md)。
- **游戏**默认[无文字直觉式引导](../app-domain-toolkit/references/ui-game-copy.md#表达选择)。阶段 1–4（创意按需）及 V1、V2 无要求时[推荐一案](references/workflow.md#game-recommended-design)。
- **显示与玩法**。按[增量](../app-domain-toolkit/references/reference-domain-display-ownership.md#新增显示元素的增量约束)和[默认中心锚点](../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点)处理增改。V1 [完整灰盒](../app-workflow-control/references/game-graybox.md)用户试玩确认或明确跳过后进 V2。查[方案探索](../app-domain-toolkit/references/game-design-exploration.md#explore)、[实现路线](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)与[游戏特点](../app-domain-toolkit/references/game-characteristics.md)。按需查[视觉生产](references/specialist-routing.md#visual-and-content)、[编辑器规范](../app-domain-toolkit/references/editor-display-authoring.md)、[游戏音效](../app-audio/references/sfx-production.md#design)和[App 音频](../app-domain-toolkit/references/app-audio.md)。
- **迭代、交接与发布**。性能、资源溯源、产物清理、项目升级与交接见[迭代与分发](references/specialist-routing.md#maintenance-and-release)。限时游戏或单问题原型读[游戏原型与设计维护](references/game-production-extensions.md)。发布按[渠道接入](../app-release/references/channel-platform-integration.md)创建独立 `RELEASE` 工作项。

选 `app-stack-*` 和 `profile.json`。Node.js 服务端七阶段用非视觉合同。ESP32 限自带屏 GUI。[其他引擎](references/other-game-engines.md)。

## 交接与状态

- 按[交接](references/handoffs.md)分工，沿用 Schema、模板和有效记录。
- 查[岗位与技能](references/game-team-skills.md)的入口、边界与栈能力。[可玩切片](references/game-slice-production.md)串联 V1 路径、V2 资产和 V3 复验。[心流交接](references/game-team-skills.md#game-flow-role-handoff)明确体验目标与试玩标准。
- `status/check` 只读。工程通过后仅自动本地提交代码和资源。手工提交、推送、全局安装技能、改源技能仓库、真机、签名、上传、外部写入、付费、破坏性操作及发布须明确授权。
- 分报[结构、工程和人工视觉结论](references/verification.md#三类验收结论)。截图由用户检查，自动分析须明确授权。失败先评估再修复、复验，目标或范围失效用 `RETURN`。
- 触发工作流后，最终答复末行写当前进度，例如 `进度 5/V1·待确认`。标准 MODULE 同样显示 V，发布用 `发布`。复用已知状态或 `metadata.progress`，未知仅查一次 `status --progress`，仍未知写 `进度 未登记`。纯查询省略。

<!-- capability-route:start -->
## 技术栈原生能力路由

按公共能力的 `native-adapters.json` 选择当前栈模式。运行 `node "<技能根目录>/app-skill-runtime/read-native-mode.mjs" <技术栈> <公共能力> [sourceSkill]`。多模式时指定 `sourceSkill`。只读命中模式返回的原生章节和必读资料，可重复传入 `--reference <路径[#章节]>` 展开该模式的按需参考。未声明当前栈时按本栈规范，选中的必需资料缺失时报告阻断。
<!-- capability-route:end -->
