# App 制作工坊 3.5.0 灰盒升级说明

## 根因和行为变化

旧控制器核对了批次、样本、运行输出的摘要和人工勾选，但缺少从已确认需求到实际操作的逐项对应。只要本批局部样本和运行记录齐备，就可能与完整版本走同一审批入口。旧规范还允许按风险选最小体验范围，分批生产与前置验收容易割裂核心循环。卡片把试玩说明放在首项正文，方案均分旁没有独立的实现、运行、循环和人工体验数据。

| 环节 | 原先 | 现在 |
| --- | --- | --- |
| 范围 | 用本批说明和体验风险确定样本 | 先核对整版需求、V0 与生产分析，冻结可追溯的功能和用例 |
| 制作 | 可先交独立机制或首关片段 | 同版协作，正常入口联通全部必要功能。重复内容允许用覆盖所有差异的样本 |
| 验证 | 样本与日志分开保存，主要检查身份与结果 | 对照原始分母、自动用例、连续状态、实际输入、反馈与重试。缺口生成 V1 补制和复验任务 |
| 审阅 | 首项描述及独立勾选 | 原卡独立试玩区域。完整、局部、跳过分别声明，局部确认仍留在 V1 |
| 评分 | 常规量表可显示方案均分 | 玩法方案质量、功能实现、游戏循环、工程运行和用户体验五项分开，缺证据待验证 |
| 返修 | 以方案与批次身份复用 | 改操作、规则、联动或可玩范围就重验。纯表现沿用冻结逻辑与原始证据，不复制玩法工程 |

## 控制器与接入

- [完整制作顺序、GDD 表及灰盒覆盖清单示例](../skills/app-workflow-control/references/game-graybox.md)和[运行证据 Schema](../skills/app-workflow-control/schemas/graybox-run.schema.json)给出字段与约束。
- 在 V1 使用 `app-workflow graybox-checklist --work-item <工作项>`。首次按实际项目、工作项与批次生成范围快照，逐项输出功能、所属系统、核心属性、入口、操作、条件、判定、状态、输入输出、关联、成功失败、恢复、实现、可玩、验证、证据和缺口。初始未实现时保留阻断状态。
- 制作与集成后附 `--manifest <V1清单>` 诊断。按清单中的 `repair.tasks` 补功能，按 `repair.checks` 和 `repair.loops` 联调、复测。仅在全部适用项通过后用原卡送审。
- [范围控制器](../skills/app-workflow-control/scripts/runtime/graybox-scope.mjs)从项目签署材料、生产总范围、协作方案和已采纳变更生成分母。相同轮次不允许删项、减少关键路径、改核心属性或替换验收用例来提分。
- [实测控制器](../skills/app-workflow-control/scripts/runtime/graybox-verification.mjs)逐项核验核心玩法实现、必要功能操作、核心路径、关键状态、必要区域、跨系统联动、机制组合、失败恢复与完整循环。适用项按整数比对至 100%，无对应要求的维度显示推导原因。分段打通、调试入口或测试全绿不能替代从正常入口连续到结果、下一轮的轨迹。
- [审批控制器](../skills/app-workflow-control/scripts/runtime/game-graybox.mjs)分别处理 `play`、`partial` 和 `skip`。普通批准、待审、历史自动继承和复评均不能代替明确决定。局部只授权该次验证。跳过须列范围、依据、风险、未验证内容及补验计划，由用户原卡签署。
- [审阅区域](../skills/app-workflow-control/assets/stage5-graybox.js)在单卡与集中卡按成员显示试玩版本、可复制入口与操作、路径图、数量、覆盖率、联动、缺口、占位、自动结果、体验重点、风险、五项指标和返修入口。人工检查时重点核对长流程换行、窄屏、不同成员的反馈框与状态、交稿后重连显示。

## 回归用例对应关系

| 请求场景 | 执行入口 |
| --- | --- |
| 1–6 局部、空壳、分散演示、模拟、评分代验、区域和操作缺失 | [完整性回归](../tests/control/graybox-completeness.test.mjs) |
| 7–10 局部授权、明确跳过、完整可玩、待用户确认 | [真实卡片与阶段推进](../tests/control/game-graybox.test.mjs)、[完整性回归](../tests/control/graybox-completeness.test.mjs) |
| 11–13 实质变更、纯美术复用、多宿主和多模块协作 | [依赖检查](../tests/control/graybox-production-dependencies.test.mjs)、[完整性回归](../tests/control/graybox-completeness.test.mjs)、[空间与返修](../tests/control/scene-design-workflow.test.mjs) |
| 14–15 旧票失效、复评与人工决定隔离 | [阶段回放](../tests/control/game-graybox.test.mjs)、[原卡交互](../tests/control/stage5-graybox-view.test.mjs)、[旧样本拒绝](../tests/control/requirement-exploration.test.mjs) |

## 历史项目与边界

升级后先调用 `status` 或 `check` 回查当前材料。旧版仅有局部样本和文本日志的 V1 不自动通过。使用原工作项返回 V1，核对已确认文档、保留有效代码与布局、补齐缺失机制和新版证据，再按当前原卡签署。无结构化表格的历史 GDD 会保留原始段落供核验，具体功能拆分与语义仍需结合项目资料核对。原件不批量迁移，插件不会自动改写用户游戏项目。

通用控制器检查文件身份、可操作入口引用、轨迹的连续性、用例覆盖与决定来源。采集质量仍依赖对应运行环境，不能仅凭结构化报告鉴别一切伪造记录，也不能推断乐趣、手感或视觉质量。自动回归使用隔离夹具、事件处理器和模拟卡片交互，不代表不同引擎的实际设备运行或用户主观验收。未进行真机、截图判读、外部发布或安装到用户插件缓存。

## 验证记录

按 T3 覆盖控制器、审阅卡、安装模板、工作流和两种构建。以下命令省略本机 rtk 前缀。未单独运行真实设备或人工视觉验收。

| 命令 | 结果 |
| --- | --- |
| `npm test -- --test-concurrency=10` | 全量原结果 5,902 项，5,894 通过，5 失败，3 跳过 |
| `node --test --test-concurrency=3 tests/shared-visual-stages.test.mjs tests/game-characteristics-templates.test.mjs tests/technical-decision-rules.test.mjs tests/control/graybox-completeness.test.mjs tests/control/module-ui.test.mjs` | 全部 5 个失败文件复验，30 项全过 |
| `node --test --test-concurrency=3 tests/control/graybox-completeness.test.mjs tests/control/game-graybox.test.mjs tests/control/graybox-production-dependencies.test.mjs tests/control/stage5-graybox-view.test.mjs tests/control/stage-review-gate.test.mjs tests/route-eval.test.mjs` | 灰盒、原卡、用户等待、CLI、阶段门及路由工具 29 项全过 |
| `npm run audit:skills` 和 `node skills/app-workflow-control/scripts/workflow-control.mjs lint --repo .` | 43 个技能、926 个链接、488 个章节，零错误、零警告。控制器校验通过 |
| `npm run --silent eval:routes -- export` | 42 条盲测输入。未提供独立预测，不计算路由准确率 |
| `npm run build:npx`、`npm run build:codex-plugin` 和 `git diff --check` | 构建及差异检查通过 |

全量运行跨越实施调整，表中复验有重叠，不累加为另一轮全量。灰盒夹具已移除跨栈基础工程引用，并改用实际临时场景编号。普通页面曾报缺少选择，最终版对该文件的单独复验及合并复验均通过，未复现。其余三项已同步 Unity 公共段落、三栈模板断言和技术判定摘要。三个跳过项为缺少官方源码及 Unity 程序集的两个适配器编译测试，以及 Windows 不保证 POSIX 执行位语义的测试。

## 实际修改文件清单

以下为本次 123 个插件、规范与测试文件，另含本说明 [docs/graybox-upgrade.md](graybox-upgrade.md) 和将它列入正式文档的 [.gitignore](../.gitignore)。不含生成产物和用户的其他并行改动。

### docs

- [technical-decision-review.md](technical-decision-review.md)
- [technical-decision-rules.md](technical-decision-rules.md)

### packages/codex-plugin

- [plugin.json](../packages/codex-plugin/plugin.json)

### skills/app-3d-scene-workflow

- [references/roles/level_designer_3d.md](../skills/app-3d-scene-workflow/references/roles/level_designer_3d.md)
- [SKILL.md](../skills/app-3d-scene-workflow/SKILL.md)

### skills/app-asset-workflow

- [SKILL.md](../skills/app-asset-workflow/SKILL.md)

### skills/app-creator-workflow

- [references/decision-f.md](../skills/app-creator-workflow/references/decision-f.md)
- [references/decision-g.md](../skills/app-creator-workflow/references/decision-g.md)
- [references/domain-production.md](../skills/app-creator-workflow/references/domain-production.md)
- [references/game-production-extensions.md](../skills/app-creator-workflow/references/game-production-extensions.md)
- [references/game-slice-production.md](../skills/app-creator-workflow/references/game-slice-production.md)
- [references/game-team-skills.md](../skills/app-creator-workflow/references/game-team-skills.md)
- [references/handoffs.md](../skills/app-creator-workflow/references/handoffs.md)
- [references/other-game-engines.md](../skills/app-creator-workflow/references/other-game-engines.md)
- [references/professional-execution.md](../skills/app-creator-workflow/references/professional-execution.md)
- [references/readable-functional-prototype.md](../skills/app-creator-workflow/references/readable-functional-prototype.md)
- [references/system-module-coverage.md](../skills/app-creator-workflow/references/system-module-coverage.md)
- [references/workflow.md](../skills/app-creator-workflow/references/workflow.md)
- [SKILL.md](../skills/app-creator-workflow/SKILL.md)

### skills/app-domain-toolkit

- [references/game-characteristics.md](../skills/app-domain-toolkit/references/game-characteristics.md)
- [references/game-content-playtesting.md](../skills/app-domain-toolkit/references/game-content-playtesting.md)
- [references/game-design-exploration.md](../skills/app-domain-toolkit/references/game-design-exploration.md)
- [references/game-production.md](../skills/app-domain-toolkit/references/game-production.md)
- [references/gameplay-implementation.md](../skills/app-domain-toolkit/references/gameplay-implementation.md)
- [references/incremental-production.md](../skills/app-domain-toolkit/references/incremental-production.md)
- [references/level-assembly.md](../skills/app-domain-toolkit/references/level-assembly.md)
- [references/module-design/design-completeness.md](../skills/app-domain-toolkit/references/module-design/design-completeness.md)
- [references/module-design/overview.md](../skills/app-domain-toolkit/references/module-design/overview.md)
- [references/reference-asset-gameplay-visual-contract.md](../skills/app-domain-toolkit/references/reference-asset-gameplay-visual-contract.md)
- [references/reference-domain-display-ownership.md](../skills/app-domain-toolkit/references/reference-domain-display-ownership.md)
- [references/reference-orchestration-game-implementation.md](../skills/app-domain-toolkit/references/reference-orchestration-game-implementation.md)
- [references/reference-orchestration-module-decomposition.md](../skills/app-domain-toolkit/references/reference-orchestration-module-decomposition.md)
- [references/reference-orchestration-quality-gates.md](../skills/app-domain-toolkit/references/reference-orchestration-quality-gates.md)
- [templates/game-characteristics-templates.mjs](../skills/app-domain-toolkit/templates/game-characteristics-templates.mjs)
- [templates/project-control-templates.mjs](../skills/app-domain-toolkit/templates/project-control-templates.mjs)

### skills/app-experience-review

- [references/task-details.md](../skills/app-experience-review/references/task-details.md)

### skills/app-gameplay-development

- [SKILL.md](../skills/app-gameplay-development/SKILL.md)

### skills/app-level-design-2d

- [references/roles/level_designer_2d.md](../skills/app-level-design-2d/references/roles/level_designer_2d.md)
- [SKILL.md](../skills/app-level-design-2d/SKILL.md)

### skills/app-product-planning

- [references/roles/game_designer.md](../skills/app-product-planning/references/roles/game_designer.md)
- [references/task-details.md](../skills/app-product-planning/references/task-details.md)

### skills/app-quality-review

- [SKILL.md](../skills/app-quality-review/SKILL.md)

### skills/app-score-to-target

- [references/workshop.md](../skills/app-score-to-target/references/workshop.md)
- [SKILL.md](../skills/app-score-to-target/SKILL.md)

### skills/app-stack-cocos

- [references/architecture-and-assetdb.md](../skills/app-stack-cocos/references/architecture-and-assetdb.md)
- [references/native-contracts.md](../skills/app-stack-cocos/references/native-contracts.md)

### skills/app-stack-phaser

- [references/architecture.md](../skills/app-stack-phaser/references/architecture.md)
- [references/native-contracts.md](../skills/app-stack-phaser/references/native-contracts.md)
- [references/scenes-and-viewport.md](../skills/app-stack-phaser/references/scenes-and-viewport.md)

### skills/app-stack-roblox

- [references/native-contracts.md](../skills/app-stack-roblox/references/native-contracts.md)

### skills/app-stack-threejs

- [references/architecture-and-world.md](../skills/app-stack-threejs/references/architecture-and-world.md)
- [references/native-contracts.md](../skills/app-stack-threejs/references/native-contracts.md)
- [references/visual-quality-gate.md](../skills/app-stack-threejs/references/visual-quality-gate.md)
- [scripts/project_doc_templates.mjs](../skills/app-stack-threejs/scripts/project_doc_templates.mjs)

### skills/app-stack-unity

- [references/engineering.md](../skills/app-stack-unity/references/engineering.md)
- [references/native-contracts.md](../skills/app-stack-unity/references/native-contracts.md)

### skills/app-workflow-control

- [assets/project-review-choices.js](../skills/app-workflow-control/assets/project-review-choices.js)
- [assets/stage5-delivery.js](../skills/app-workflow-control/assets/stage5-delivery.js)
- [assets/stage5-graybox.css](../skills/app-workflow-control/assets/stage5-graybox.css)
- [assets/stage5-graybox.js](../skills/app-workflow-control/assets/stage5-graybox.js)
- [assets/stage5-review.html](../skills/app-workflow-control/assets/stage5-review.html)
- [assets/workshop-quality-actions.js](../skills/app-workflow-control/assets/workshop-quality-actions.js)
- [assets/workshop-review-guide.js](../skills/app-workflow-control/assets/workshop-review-guide.js)
- [references/change-impact.md](../skills/app-workflow-control/references/change-impact.md)
- [references/function-dependencies.md](../skills/app-workflow-control/references/function-dependencies.md)
- [references/game-content-plan.md](../skills/app-workflow-control/references/game-content-plan.md)
- [references/game-graybox.md](../skills/app-workflow-control/references/game-graybox.md)
- [references/game-project-stages.md](../skills/app-workflow-control/references/game-project-stages.md)
- [references/level-batches.md](../skills/app-workflow-control/references/level-batches.md)
- [references/review-reuse.md](../skills/app-workflow-control/references/review-reuse.md)
- [references/stage5-review-cards.md](../skills/app-workflow-control/references/stage5-review-cards.md)
- [references/version-visual-gate.md](../skills/app-workflow-control/references/version-visual-gate.md)
- [schemas/graybox-run.schema.json](../skills/app-workflow-control/schemas/graybox-run.schema.json)
- [scripts/runtime/app-workshop-tools.mjs](../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs)
- [scripts/runtime/delivery-review.mjs](../skills/app-workflow-control/scripts/runtime/delivery-review.mjs)
- [scripts/runtime/engineering-review-gate.mjs](../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs)
- [scripts/runtime/game-content-status.mjs](../skills/app-workflow-control/scripts/runtime/game-content-status.mjs)
- [scripts/runtime/game-graybox.mjs](../skills/app-workflow-control/scripts/runtime/game-graybox.mjs)
- [scripts/runtime/graybox-scope.mjs](../skills/app-workflow-control/scripts/runtime/graybox-scope.mjs)
- [scripts/runtime/graybox-verification.mjs](../skills/app-workflow-control/scripts/runtime/graybox-verification.mjs)
- [scripts/runtime/level-production.mjs](../skills/app-workflow-control/scripts/runtime/level-production.mjs)
- [scripts/runtime/production-scope.mjs](../skills/app-workflow-control/scripts/runtime/production-scope.mjs)
- [scripts/runtime/requirement-exploration.mjs](../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs)
- [scripts/runtime/responses.mjs](../skills/app-workflow-control/scripts/runtime/responses.mjs)
- [scripts/runtime/stage5-review-inheritance.mjs](../skills/app-workflow-control/scripts/runtime/stage5-review-inheritance.mjs)
- [scripts/runtime/stage5-review-tools.mjs](../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs)
- [scripts/runtime/stage5-review-validation.mjs](../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs)
- [scripts/runtime/task-policy.mjs](../skills/app-workflow-control/scripts/runtime/task-policy.mjs)
- [scripts/runtime/workflow-steps.mjs](../skills/app-workflow-control/scripts/runtime/workflow-steps.mjs)
- [scripts/runtime/workflow.mjs](../skills/app-workflow-control/scripts/runtime/workflow.mjs)
- [scripts/runtime/workshop-continuation.mjs](../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs)
- [scripts/runtime/workshop-review-quality.mjs](../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs)
- [scripts/workflow-control.mjs](../skills/app-workflow-control/scripts/workflow-control.mjs)
- [SKILL.md](../skills/app-workflow-control/SKILL.md)

### skills/cocos-domain-contracts

- [references/schemas.md](../skills/cocos-domain-contracts/references/schemas.md)
- [references/simplified-workflow.md](../skills/cocos-domain-contracts/references/simplified-workflow.md)

### skills/cocos-game-asset-integration

- [references/visual-production-pipeline.md](../skills/cocos-game-asset-integration/references/visual-production-pipeline.md)

### skills/cocos-game-orchestrator

- [references/visual-quality-gate.md](../skills/cocos-game-orchestrator/references/visual-quality-gate.md)
- [scripts/project_doc_templates.mjs](../skills/cocos-game-orchestrator/scripts/project_doc_templates.mjs)

### skills/cocos-game-ui-layout

- [references/display-object-layering.md](../skills/cocos-game-ui-layout/references/display-object-layering.md)

### skills/phaser-domain-contracts

- [references/schemas.md](../skills/phaser-domain-contracts/references/schemas.md)
- [references/simplified-workflow.md](../skills/phaser-domain-contracts/references/simplified-workflow.md)

### skills/phaser4-game-asset-integration

- [references/visual-production-pipeline.md](../skills/phaser4-game-asset-integration/references/visual-production-pipeline.md)

### skills/phaser4-game-orchestrator

- [references/visual-quality-gate.md](../skills/phaser4-game-orchestrator/references/visual-quality-gate.md)
- [scripts/project_doc_templates.mjs](../skills/phaser4-game-orchestrator/scripts/project_doc_templates.mjs)

### skills/phaser4-game-ui-layout

- [references/display-object-layering.md](../skills/phaser4-game-ui-layout/references/display-object-layering.md)

### skills/threejs-domain-contracts

- [references/schemas.md](../skills/threejs-domain-contracts/references/schemas.md)
- [references/simplified-workflow.md](../skills/threejs-domain-contracts/references/simplified-workflow.md)

### skills/threejs-game-asset-integration

- [references/visual-production-pipeline.md](../skills/threejs-game-asset-integration/references/visual-production-pipeline.md)

### skills/threejs-game-ui-layout

- [references/display-object-layering.md](../skills/threejs-game-ui-layout/references/display-object-layering.md)

### skills/unity-development-workflow

- [references/scene-loop.md](../skills/unity-development-workflow/references/scene-loop.md)
- [references/visual-workflow.md](../skills/unity-development-workflow/references/visual-workflow.md)
- [templates/project-docs/GDD.md](../skills/unity-development-workflow/templates/project-docs/GDD.md)

### skills/unity-domain-contracts

- [references/control-model.md](../skills/unity-domain-contracts/references/control-model.md)

### tests

- [shared-visual-stages.test.mjs](../tests/shared-visual-stages.test.mjs)

### tests/control

- [game-content-rolling.test.mjs](../tests/control/game-content-rolling.test.mjs)
- [game-graybox.test.mjs](../tests/control/game-graybox.test.mjs)
- [graybox-completeness.test.mjs](../tests/control/graybox-completeness.test.mjs)
- [graybox-fixture.mjs](../tests/control/graybox-fixture.mjs)
- [graybox-production-dependencies.test.mjs](../tests/control/graybox-production-dependencies.test.mjs)
- [requirement-exploration.test.mjs](../tests/control/requirement-exploration.test.mjs)
- [scene-design-workflow.test.mjs](../tests/control/scene-design-workflow.test.mjs)
- [stage5-graybox-view.test.mjs](../tests/control/stage5-graybox-view.test.mjs)
