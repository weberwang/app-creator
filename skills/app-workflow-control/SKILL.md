---
name: app-workflow-control
description: 维护游戏、应用、设备 GUI 与服务器共用的 Work Item、八阶段状态、功能依赖、执行结果与证据门；有显示对象时使用 V1–V5，阶段 8 查看平台候选及准备材料。
---

# 统一工作流控制面

Codex 提供 `read_workshop` 时，查询名传给 `query`，其他参数平铺。例如 `query: "read_stage4_style_review"` 同传项目、工作项和方案路径。普通回复、查询和进度汇报不开卡。每轮仅首次展示用 `show_app_workshop`，已有卡更新或送审只用一次 `refresh_app_workshop`，参数平铺。仅用户明确要求重开时用前者传 `reopen: true`。

## 状态和边界

阶段 5 按[模块设计](../app-domain-toolkit/references/module-design/overview.md)核对方案。默认由 AI 判断[多状态设计复用](../app-creator-workflow/references/workflow.md#state-design-reuse)，草图按[主体与变体](references/version-visual-gate.md#v2-state-variants)登记。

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
- [阶段 1](references/game-project-stages.md#stage-1-concept-review) 用 `stage1_concept_review` 确认构想，再完成 Grilling 并保存答复。
- [阶段 2](references/game-project-stages.md#stage-2-product-review) 用 `stage2_review` 先确认盈利模式。游戏分四组确认 GDD，再试玩完整 HTML 原型。非游戏分三组确认 PRD，可附原型。归档真实决定。
- [阶段 3](references/game-project-stages.md#stage-3-technical-plan-review) 多条路线可行时由用户逐项选择，再用 `stage3_review` 确认技术方案与模块规划，游戏附固定模板版本。
- 适用时按[图件格式](references/game-project-stages.md#project-review-diagrams)随正文确认阶段 2 核心流程图和阶段 3 跨模块或异步交接设计图。
- 标准阶段 4 的 FOUNDATION 在实施前按 [D10 全局数据走查与空清单判定](references/foundation-data.md#foundation-data-walkthrough)记录流程、共享实体或无实体理由。清单非空时先核对 [D11 全局实体定义完整性](references/foundation-data.md#global-entity-completeness)。有实体或已有当轮审阅记录时核对统一确认，使用 `show_app_workshop`（`review: "stage4_global_entities"`） 审阅。进入实施时冻结清单，后续模块引用实际消费的冻结实体。
- 已登记 PROJECT 的正式页面、场景及显示层在初始化前按[生产范围](../app-domain-toolkit/references/incremental-production.md)确定本版全部必要对象和行为，传入 `--production-scope` 及 `--production-batch`。最终集成沿用同一范围，不传批次。Node.js 无视觉模块沿用服务端冻结交付清单。
- 阶段 4、6、7 人工审阅正式工程、集成批次或整体验收候选时，按[工坊审阅卡片](references/stage5-review-cards.md)用 `show_app_workshop`（`review: "workflow_evidence_review"`）分组展示证据，统一确认后读取整卡决定，按阶段验证和放行。
- 阶段 8 的材料、SDK 检查和构建在[平台标签页](references/platform-release-review.md)办理。收到卡片请求时先用 `read_platform_release_request` 读取已登记操作，按真实技术栈执行，再用 `record_platform_release_action` 回填结果。
- Codex 工坊可按阶段查看结果、在卡内编辑保存或按[审阅重置规范](references/workshop-stage-reset.md)在总览重置指定审阅。阶段回退先预览范围，仅将勾选并核实的文件移入恢复目录。推进成功后可清理无引用的失效决定、作废的控制器快照和已登记的过期临时稿，保留审阅历史、工程文件和在用材料。
- 已明确归属的文件按[工作项文件版本恢复](references/work-item-changes.md)记录版本或撤回指定改动。先冻结文件、预览冲突，再处理选定文件和中断恢复。
- 在本机 Orca 聊天使用 `app-creator-workshop-orca` 原生服务送审或展示总览，按[Orca 聊天审阅](references/stage5-review-cards.md#orca-聊天审阅)打开右侧工坊并绑定原聊天。等待用户在面板确认，收到回传后读回真实审阅决定。
- 新游戏的阶段 1–3、人工确认和回退按[游戏项目阶段](references/game-project-stages.md)执行，后续工作项绑定相同项目及架构模板。触发工作流后，最终答复末行写进度，例如 `进度 5/V1·待确认`。非视觉省略 V，发布用 `发布`。复用已知状态或 `metadata.progress`，未知仅查一次 `status --progress`，仍未知写 `进度 未登记`。纯查询省略。

## CLI

执行前查[控制器命令速查](references/task-details.md#控制器命令速查)。先用 `status` 核对工作项、活跃批次和证据，再按当前状态选择命令。`plan`、`record`、`unit-check` 不执行验收。发布默认仅准备，实际发布需独立授权。
