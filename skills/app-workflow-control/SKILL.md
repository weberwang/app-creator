---
name: app-workflow-control
description: 管理游戏、应用、设备 GUI 和服务的八阶段工作项、依赖与验证，含 V0–V4 与发布准备。
---

# 统一工作流控制面

参数平铺，`read_workshop` 用 `query`。[聊天审阅](references/chat-review.md)先查 `read_workshop_chat`。撤回原卡用 `purpose=revise`。回复、查询不开卡。每轮首次用 `show_app_workshop`，仅明确重开传 `reopen: true`。已有卡用一次 `refresh_app_workshop`。图示优先，产出附评分，长文折叠。

## 状态和边界

[新增设计](references/project-designs.md)。阶段 5 各模块每批必做 [V0 需求分析](references/requirement-exploration.md)和[生产分析](references/content-production.md)，含轻量修复和设计提案。用 `v0_review` 审差异，待决不推进。改记录[先查全影响再同步](references/change-impact.md)，[沿用确认](references/review-reuse.md)。正式显示变化先确认稿，灰盒除外。清理或疑似重复时[先建议，逐项确认](references/stage5-review-cards.md)。

阶段 5 V1–V3 用持续模式。游戏 V1 [首版完整灰盒](references/game-graybox.md)集成实测，原卡等试玩确认或明确跳过。V1 [方案](../app-domain-toolkit/references/module-design/overview.md)确认后，V2 [整卡确认后拆解生产](references/visual-target.md)，交稿前保存[独立原稿测量](references/visual-fidelity.md)，纠错按根因保留有效批准。按[局部复用和运行时变化](references/visual-target.md#asset-layering)决定分层，V3 逐态实测，V4 用户验收。[多态复用](references/version-visual-gate.md#v2-state-variants)。程序只绘纯色底。游戏禁 SaaS 风，按[事件](references/version-visual-gate.md#game-feedback)验证手感与反馈。

- 控制器管理[阶段](../app-creator-workflow/references/workflow.md#七阶段)、状态与证据。PROJECT 管立项、需求与基线，MODULE 管功能，INTEGRATION 分 `feature` 跨模块集成和 `final` 整体验收。阶段 8 用 RELEASE，上线单独授权。
- F0–F4 分别记录范围、规格、领域质量、工程验证及受保护动作的明确授权。只以当前范围内的真实决定和证据登记通过。执行真机、外部写入、签名、上传、付费、破坏性操作或发布前使用 `check-action` 核对动作、对象、用户消息和 F4。
- `status/check/integrity` 只读，`check` 遇阻非零。`run` 按 `next` 交接。`RETURN` 记录原因和范围，按[恢复步骤](references/task-details.md#返工和中断恢复)用 `reassess` 补门，基线失效用 `rebind-upstream` 重验。
- 按[视觉门禁](references/version-visual-gate.md)选 SCENE、PAGE 或 DISPLAY_LAYER。阶段 5 绑定本轮图源送审。显示由用户确认，分报[三类验收结论](../app-creator-workflow/references/verification.md#三类验收结论)。

## 工作项和文件

按 [Work Item Schema](schemas/work-item.schema.json) 和本栈 `profile.json` 确定类型与验证。查询、文案或注释直接处理。仅单项非视觉本地 FOUNDATION/MODULE 修复可用 `init --mode light`，从 REVIEW 起步，仍须 F0–F3、独立单元和本栈证据。正式制作走 `standard`。

- `planningRef` 冻结计划文件和有依据的 F0/F1/F2 自评；`implementationPackageRef` 绑定单元所有权、冻结验收命令和顺序。[实施批次与结果状态](references/implementation-execution.md)规定 `parallelGroup`、`dependsOn` 与活跃批次；`status` 的 `metadata.activeBatch` 指示可提交的单元。
- 正式计划填[系统与模块覆盖](../app-creator-workflow/references/system-module-coverage.md)。最终集成按 `integrationScopeRef.systemCoverageMappings` 核对来源系统、前批次和本轮用例。分批按[生产范围](../app-domain-toolkit/references/incremental-production.md#按需绑定机器范围)填[范围模板](templates/production-scope.json)。首关全场景 V4 人工验收归档后[按工作量分批扩关](references/level-batches.md)。
- `evidenceRef` 绑定当前工作项、实施包、技术栈及适用的视觉阶段。命令输出、结果和公开清单条目位于 `evidenceRoot`；结果文件及删除记录按单元所有权检查。项目路径相对 `--repo`，使用 `/`；以 `allowedPaths/forbiddenPaths` 为范围。
- 实质取舍才记录 `grillingRef`，待决时只阻断依赖项。同一工作项写入加锁，遇到 `BUSY` 先读状态再重试。写入前遵循[工坊落盘规则](references/persistence.md)，命名、引用及交付见[输出文件规范](../app-creator-workflow/references/output-files.md)。
- [阶段 1](references/game-project-stages.md#stage-1-concept-review) 用 `stage1_concept_review` 确认构想，再做 Grilling。修订稿与关键决定同卡确认。
- [阶段 2](references/game-project-stages.md#stage-2-product-review) `stage2_review` 确认盈利模式。客户端同卡选语言、回退语种和切换开关，`approval.selectionDetails` 写入配置。GDD/PRD 分三组，定位后[勾选确认创意或跳过](references/product-expansion.md)，末组核对渠道与机会，游戏试玩 HTML。V1 定点位。
- [阶段 3](references/game-project-stages.md#stage-3-technical-plan-review) `stage3_review` 审技术方案与模块规划。多路线按目标生成 `technicalRoutes` 同卡选择。`ROUTES_SELECTED` 时同步相关章节，校验一致自动 `APPROVED`，只问新问题。仅 `APPROVED` 可冻结。游戏附模板版本和内容扩展规划。
- 适用时按[图件格式](references/game-project-stages.md#project-review-diagrams)随正文确认阶段 2 核心流程图和阶段 3 跨模块或异步交接设计图。
- 标准阶段 4 的 FOUNDATION 在实施前按 [D10 全局数据走查与空清单判定](references/foundation-data.md#foundation-data-walkthrough)记录流程、共享实体或无实体理由。清单非空时先核对 [D11 全局实体定义完整性](references/foundation-data.md#global-entity-completeness)。有实体或已有当轮审阅记录时核对统一确认，使用 `show_app_workshop`（`review: "stage4_global_entities"`） 审阅。进入实施时冻结清单，后续模块引用实际消费的冻结实体。
- 已登记 PROJECT 的正式模块在同版阶段 4 完成后送审 V1。可见对象初始化前确定生产范围，传入 `--production-scope` 和 `--production-batch`。最终集成仅传总范围。Node.js 沿用冻结交付清单。
- 各批次均须有效批准，备选项用[卡内选择](references/stage5-review-cards.md)。阶段 4、6、7 用 `review: "workflow_evidence_review"` 分组展示工程证据，读取整卡决定后验收。
- 阶段 8 [平台卡](references/platform-release-review.md)打包前核对清理和压缩各至少成功一次，缺项可一键执行。用 `read_platform_release_request` 读请求，按本栈执行后用 `record_platform_release_action` 回填。
- [单卡或阶段重置](references/workshop-stage-reset.md)填原因确认，仅将勾选且核实的文件移入恢复目录。推进后可清理无引用的失效决定、作废快照和已登记过期临时稿，保留历史、工程文件和在用材料。
- 已明确归属的文件按[工作项文件版本恢复](references/work-item-changes.md)记录版本或撤回指定改动。先冻结文件、预览冲突，再处理选定文件和中断恢复。
- 新游戏按[游戏项目阶段](references/game-project-stages.md)确认与回退，后续绑定原项目及架构模板。触发工作流后，最终答复末行写进度，如 `进度 5/V1·待确认`。标准 MODULE 显示 V，发布用 `发布`。复用已知状态或 `metadata.progress`，未知仅查一次 `status --progress`，仍未知写 `进度 未登记`。纯查询省略。

## CLI

`status` 查批次和证据。验收后[自动本地提交代码和资源](references/task-details.md)。`plan/record/unit-check` 不执行验收。默认仅准备发布。
