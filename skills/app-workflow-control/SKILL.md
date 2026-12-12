---
name: app-workflow-control
description: 维护游戏、应用、设备 GUI 与服务器共用的 Work Item、八阶段状态、功能依赖、执行结果与证据门；有显示对象时使用 V1–V5，阶段 8 查看平台候选及准备材料。
---

# 统一工作流控制面

## 状态和边界

- 控制器是[研发阶段与平台接入](../app-creator-workflow/references/workflow.md#七阶段)、状态和证据的权威。PROJECT 承担立项、需求与基础基线，MODULE 承担功能，INTEGRATION 的 `feature` 对应跨模块集成、`final` 对应整体验收。阶段 8 复用 RELEASE 工作项，实际上线须单独授权。
- F0–F4 分别记录范围、规格、领域质量、工程验证及受保护动作的明确授权。只以当前范围内的真实决定和证据登记通过。执行真机、外部写入、签名、上传、付费、破坏性操作或发布前使用 `check-action` 核对动作、对象、用户消息和 F4。
- `status/check` 只读，阻断时 `check` 返回非零；`run` 只推进允许的控制状态，停在 REVIEW 或 IMPLEMENTING 时，按已有授权继续实际工作。失败先修复并重验，上游目标或范围失效才用 `RETURN`，带真实原因和影响范围。
- 只在涉及可见对象时读[全局视觉与模块门禁](references/version-visual-gate.md)，按适用路线处理 SCENE、PAGE 或 DISPLAY_LAYER。阶段 5 的用户审阅使用[工坊卡片](references/stage5-review-cards.md)。实际显示交用户人工确认，分别报告[结构、工程和人工视觉结论](../app-creator-workflow/references/verification.md#三类验收结论)。

## 工作项和文件

按 [Work Item Schema](schemas/work-item.schema.json) 及当前栈的 `profile.json` 确认类型和实际验证入口。纯查询、文案或注释通常直接处理。单个无视觉生产的本地 FOUNDATION/MODULE 修复可用 `init --mode light`，从 REVIEW 起步；仍须 F0–F3、一个独立实施单元和本栈证据。正式功能、视觉、集成及发布按 `standard` 推进。

- `planningRef` 冻结计划文件和有依据的 F0/F1/F2 自评；`implementationPackageRef` 绑定单元所有权、冻结验收命令和顺序。[实施批次与结果状态](references/implementation-execution.md)规定 `parallelGroup`、`dependsOn` 与活跃批次；`status` 的 `metadata.activeBatch` 指示可提交的单元。
- 每份正式计划填[系统与模块覆盖](../app-creator-workflow/references/system-module-coverage.md)。最终集成按 `integrationScopeRef.systemCoverageMappings` 核对来源系统、前批次和本轮用例。复杂分批任务按需读取[生产范围](../app-domain-toolkit/references/incremental-production.md#按需绑定机器范围)，使用 [范围模板](templates/production-scope.json)。
- `evidenceRef` 绑定当前工作项、实施包、技术栈及适用的视觉阶段。命令输出、结果和公开清单条目位于 `evidenceRoot`；结果文件及删除记录按单元所有权检查。项目路径相对 `--repo`，使用 `/`；以 `allowedPaths/forbiddenPaths` 为范围。
- 实质取舍才记录 `grillingRef`，待决时只阻断依赖项。控制器对同一 Work Item 的写操作加锁；遇到 `BUSY` 先读状态再重试。写入前遵循[工坊落盘规则](references/persistence.md)，输出命名、文件引用和交付遵循[输出文件规范](../app-creator-workflow/references/output-files.md)。
- 从零游戏和非游戏在阶段 1 用 `show_stage1_concept_review` 展示实际立项构想。用户确认后共用 Grilling，关闭走查并保存用户答复，再按[阶段 1 审阅卡片](references/game-project-stages.md#stage-1-concept-review)推进。
- 从零游戏在阶段 2 用 `show_stage2_review` 收集盈利模式选择，逐项确认 GDD 和持续游玩设计，最后在卡片内实际试玩完整 HTML 原型并确认。按[阶段 2 审阅卡片](references/game-project-stages.md#stage-2-product-review)归档实际决定。
- 非游戏项目在阶段 2 用 `show_stage2_review` 先确认盈利模式，再逐项确认 PRD，最后确认用户问题与产品价值，按[阶段 2 审阅卡片](references/game-project-stages.md#stage-2-product-review)用最后一项的决定推进。
- 从零游戏在阶段 3 走查技术方案后，用 `show_stage3_review` 送审方案和固定模板版本。按[阶段 3 审阅卡片](references/game-project-stages.md#stage-3-technical-plan-review)登记决定后推进基础工程。
- 游戏和非游戏项目在阶段 2 的核心路径适用时输出流程图，在阶段 3 的跨模块或异步交接适用时输出技术设计图。图件按[阶段图件格式](references/game-project-stages.md#project-review-diagrams)链接到现有方案，原审阅卡直接预览并随正文一并确认。
- 标准阶段 4 的 FOUNDATION 在实施前按 [D10 全局数据走查与空清单判定](references/foundation-data.md#foundation-data-walkthrough)记录流程、共享实体或无实体理由。清单非空时先核对 [D11 全局实体定义完整性](references/foundation-data.md#global-entity-completeness)。有实体或已有当轮审阅记录时核对统一确认，使用 `show_stage4_global_entities` 审阅。进入实施时冻结清单，后续模块引用实际消费的冻结实体。
- 已登记 PROJECT 的正式页面、场景及显示层在初始化前按[生产范围](../app-domain-toolkit/references/incremental-production.md)确定本版全部必要对象和行为，传入 `--production-scope` 及 `--production-batch`。最终集成沿用同一范围，不传批次。Node.js 无视觉模块沿用服务端冻结交付清单。
- 阶段 4、6、7 需要人工审阅正式工程、集成批次或整体验收候选时，按[工坊审阅卡片](references/stage5-review-cards.md)用 `show_workflow_evidence_review` 分组展示实际证据，统一确认后读取整卡决定。继续按对应阶段的验证和放行规则推进。
- 阶段 8 的材料、SDK 检查和构建在[平台标签页](references/platform-release-review.md)办理。收到卡片请求时先用 `read_platform_release_request` 读取已登记操作，按真实技术栈执行，再用 `record_platform_release_action` 回填结果。
- 在 Codex 工坊按阶段查看审阅结果，直接在卡内编辑和保存，或按[审阅重置规范](references/workshop-stage-reset.md)在总览重置指定审阅。任务阶段回退也先预览失效范围和文件，仅移动本次确认中明确选中且通过核对的文件，保留恢复清单。
- 对已明确归属的工作项文件需要记录修改前后版本或撤回指定改动时，按[工作项文件版本恢复](references/work-item-changes.md)先冻结文件、预览冲突，再处理选定文件和中断恢复。
- 在本机 Orca 聊天使用 `app-creator-workshop-orca` 原生服务送审或展示总览，按[Orca 聊天审阅](references/stage5-review-cards.md#orca-聊天审阅)打开右侧工坊并绑定原聊天。等待用户在面板确认，收到回传后读回真实审阅决定。
- 从零游戏项目的阶段 1–3、人工确认和回退按[游戏项目阶段](references/game-project-stages.md)执行，后续工作项绑定相同项目及架构模板。每次触发工作流后最终答复末行只写一行进度，例如 `进度 5/V1·待确认`。非视觉省略 V，发布用 `发布`。优先复用已知状态或 `metadata.progress`，未知时仅调用一次 `status --progress`，仍未知写 `进度 未登记`。纯查询未触发工作流时省略。

## CLI

在目标项目根执行 `node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" <命令> --repo "<项目路径>" ...`。技能根目录是当前 `app-workflow-control/SKILL.md` 所在技能目录的父目录，参考文档示例中的 `.agents/skills/` 前缀也使用该根目录。除 `init` 等项目级命令外，以 `--work-item <项目内相对路径>` 指定工作项。

| 命令 | 使用方式 |
| --- | --- |
| `init` | `--stack <技术栈> --id <ID> --type <类型> --objective <目标>`。PROJECT 使用默认登记路径，从立项开始。已有非游戏工程可用 `--stage requirements-scope` 进入需求阶段。INTEGRATION 用 `--integration-purpose feature\|final`，已登记项目最终集成需绑定 `--production-scope`。有显示对象时另读[视觉初始化](references/version-visual-gate.md#视觉路由与初始化)。 |
| `status`、`check`、`run` | 读取当前状态、检查门禁或推进安全控制状态。`status --progress` 只输出一行，用于最终回复缺少当前进度时。 |
| `check-visual-draft` | 在 V2 制作正式视觉稿前，核对当前草图、显示方案及用户确认。草图通过 `show_v2_sketch_review` 展示。 |
| `check-global-visual-draft` | 在阶段 4 全局视觉出稿前用 `--proposal <方案路径>` 核对已确认的风格、承载方式和配色。游戏用 `show_stage4_style_review` 提交整套方案供用户确认或反馈。有界面的非游戏 App 用 `show_stage4_app_style_review` 审阅可选方案，按[全局视觉审阅](references/stage4-style-review.md)处理 `stage4-palette`。收到 `stage4-online-reference`、`v2-online-reference` 或 `v2-use-local-reference` 时按[卡片按需联网](references/visual-reference-research.md)处理。 |
| `plan` | `--spec <计划路径>`，用 [计划模板](templates/work-plan.json) 冻结实施包和空证据清单，收窄单元范围。 |
| `record` | `--unit <单元 ID> --report <报告路径>`。按 [执行报告模板](templates/execution-report.json) 引用冻结命令序号和实际输出；结构化采集包含退出码，普通文本日志需提供退出码。结果保留完整冻结命令。 |
| `unit-check` | `--result <结果路径>`，核对结果和证据绑定。失败命令、占位命令或缺少真实输出均无法通过。静默命令使用 [命令采集](scripts/capture-command.mjs) 保存真实记录。 |
| `transition` | `--to <状态>`；`RETURN` 需 `--reason` 和 `--affected-scope`，恢复时按要求提供 `--return-resolution`。 |
| `game-stage` | 从零游戏项目用 `--work-item <PROJECT路径> --spec <当前阶段JSON>` 提交阶段 1–3，或用 `--return-to <1\|2\|3> --reason <原因>` 回退；见[游戏项目阶段](references/game-project-stages.md)。 |
| `check-action` | `--action-id <动作 ID> --effect <受保护效果> --target <对象>`，逐效果核对精确批准；发布还须进入 `RELEASING`。 |

`plan`、`record`、`unit-check` 不运行验收命令。实施者根据真实工程证据完成 F3，F4 绑定实际授权。视觉的 `visual-stage`、`reuse-visual` 及对应证据查[视觉工作项](references/version-visual-gate.md#视觉工作项字段)；功能重验查[功能依赖](references/function-dependencies.md)。

`RELEASE` 默认 `releaseIntent=prepare`，使用 [准备模板](templates/release-preparation.json)。真实发布须显式选择 `init --release-intent publish`，并绑定 [发布结果](templates/release-result.json)。发布准备和发布完成分别按证据报告。
