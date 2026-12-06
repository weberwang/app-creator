# 从零游戏的阶段记录

`init --type PROJECT --stack <游戏栈> --id <ID> --objective <构想>` 从阶段 1 启动。已建工程的局部任务按实际阶段选择工作项类型。从零项目的阶段 1–3 沿用同一个 PROJECT。阶段 1 的玩法题材构想确认后做一次 Grilling，阶段 2 只验证 Game Loop 并由人工确认，阶段 3 完成[游戏技术方案与下游交接](../../app-creator-workflow/references/game-architecture.md#stage-3-technical-plan)，登记固定架构模板。

`game-stage --work-item <PROJECT路径> --spec <阶段记录.json>` 一次提交当前阶段。三份记录均填写 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack` 和数字 `stage`。文件引用为 `{path, sha256}`，路径相对项目根，摘要取实际非空文件。人工确认写 `{decision: "APPROVED", targetRef, userMessageRef, userText}`，保留真实答复原文。

| 阶段 | 记录字段 |
| --- | --- |
| 1 | `conceptRef` 最终构想、`approval` 初次人工确认、`grillingRef` 同一工作项的 CLOSED 决定记录、`grillingAfterUserMessageRef` 绑定初次决定。构想实质变化时加 `finalApproval` 指向最终构想。 |
| 2 | `productRef` 产品定义、`prototypeRef` 可玩原型入口或候选文件、`gameLoop` 的 `start/action/resolution/feedback/result`，适用时记录重试或继续，`approval` 指向当前原型。盈利模式经工坊卡片选择时，另填 `monetizationReview`。 |
| 3 | `architectureRef` 引用走查完成的技术方案，`approval` 指向用户确认的方案，另填 `templateVersion` 和发行模板文件的 `templateSha256`。模块、接口、数据权威、运行与显示、风险、预算和交接均记录在方案文件。 |

<a id="stage-1-concept-review"></a>

## 阶段 1 审阅卡片

1. 在当前游戏 PROJECT 的阶段 1，把玩法、题材和核心吸引力写入实际 UTF-8 构想文件。调用 `show_stage1_concept_review`，传入 `workItemPath` 和 `conceptPath` 两个项目相对路径。工具工作目录与项目不同时，另传项目绝对路径 `projectPath`。卡片以 Markdown 渲染正文。
2. 用户可在方案下方填写修改说明，再点「确认」。填写说明时提交修改，留空时确认构想。决定保存后，插件自动通知当前对话，用 `read_stage1_concept_review` 读取结果。用户要求修改时调整构想后重新展示。首次确认后保存工具返回的完整 `approval`，包含 `cardDecisionRef`，再执行一次 Grilling。
3. Grilling 实质改变构想时，保留首次确认的文件版本，把最终构想保存到另一个文件，再用同一卡片入口送审。将最终卡片的 `approval` 写入 `finalApproval`。提交 `game-stage` 时用首次确认的 `userMessageRef` 填写 `grillingAfterUserMessageRef`，并附上已关闭的 Grilling 记录。只有阶段记录校验通过后才推进到阶段 2。

走查后的关键决定可从同一工具用 `kind: "critical-decisions"` 和 `conceptPath` 送审。已讨论的实际问题、选项及影响写到决定稿；该审阅有独立版本及记载。把真实决定用于原有 Grilling 记录的收口。

<a id="stage-2-product-review"></a>

## 阶段 2 审阅卡片

阶段 2 游戏 PROJECT 通过 `show_stage2_review` 展示两次审阅。每次传入 `workItemPath`、`kind` 和实际 UTF-8 说明的项目相对路径 `briefPath`。工具工作目录与项目不同时，另传项目绝对路径 `projectPath`。卡片以 Markdown 渲染说明。有修改时在方案下方填写意见后点「确认」，保存后插件自动通知当前对话。执行者用同样的参数调用 `read_stage2_review`，读取修改意见或继续推进。

1. **范围收敛前选择盈利模式。** 用 `kind: "monetization"` 展示本版推荐及其体验取舍。用户单选内购、广告、混合或本版暂无商业化。把确认的模式写进 GDD／PRD，并把工具返回的完整 `approval` 写入阶段记录的 `monetizationReview`。已有适用的明确决定时沿用原决定。
2. **实际试玩后确认核心循环。** 用 `kind: "core-loop"`，另传 `prototypePath` 指向用户实际试玩的原型入口或冻结候选文件。说明写明运行方式、起始条件、玩家动作、判定、反馈、结果和适用的重试或继续。用户确认后把完整 `approval` 写入阶段记录，将其 `targetRef` 用作 `prototypeRef`。卡片确认绑定原型与说明，任一发生变化就重新送审。

通过 `game-stage` 提交已确认的阶段记录，校验通过后推进到阶段 3。

非游戏项目复用前三阶段卡片。阶段 1 写目标用户、场景和范围；阶段 2 用 `kind: "requirements"`，阶段 3 提交当前技术栈方案。批准后由 `advance_workshop_project_review` 使用对应决定引用推进，随后打开下一张待审卡。

<a id="stage-3-technical-plan-review"></a>

## 阶段 3 审阅卡片

1. 走查代表玩家路径和适用异常，把模块职责、接口、共享状态归属、运行与显示、风险预算及交接写入实际 UTF-8 技术方案。用 `show_stage3_review` 送审，传入项目相对路径 `workItemPath` 和 `architecturePath`。工具工作目录与项目不同时，另传项目绝对路径 `projectPath`。卡片以 Markdown 渲染正文，并展示当前固定架构模板版本。
2. 用户点击「确认」保存本轮决定后，插件自动通知当前对话。用相同参数调用 `read_stage3_review` 读取决定。收到修改意见后，更新方案和受影响的走查项，再次送审。方案、模板或阶段 2 基线变化时，以更新后的依据重新确认。
3. 把工具返回的完整 `approval`、`templateVersion` 和 `templateSha256` 写入阶段记录，沿用 `approval.targetRef` 作为 `architectureRef`。通过 `game-stage` 提交并核对确认记录，阶段 3 完成后进入基础工程。

技术方案可用链接名「全局数据实体草案」关联同项目的相对 JSON 路径，清单格式沿用[全局数据实体](foundation-data.md)。正文下方的修改说明随当前章节保留，切换页签后仍可继续填写。数据章节按实体展示简要说明和属性表。可在表内修改或删除属性，也可在表下点击「新增属性」，用自然语言说明所需数据和用途后保存请求。已保存的操作可在回写前撤销。

从实体表下申请删除后，首次「确认」只请求影响分析。用原卡令牌调用 `read_stage3_entity_deletions`，根据技术方案正文和全局数据草案核对功能、设计、验收和消费方。用 `prepare_stage3_entity_deletion` 逐个登记影响、关联条目和接手方式，等待用户刷新原卡并点击「确认删除影响计划」。整卡提交后回读 `deletionPlans`，按已确认的接手方案修改正文、草案和引用，再送审。依据 `approval.cancelImpactIds` 移除明确取消功能的专属设计与验收，继续保留其余功能。阶段 4 以基础工程的全局实体卡确认并冻结正式清单。

## 等待确认与回退

等待必要确认时可用 `transition --to BLOCKED --reason <实际影响项>`。确认齐备后提交阶段记录。若后续变化使结论失效，用 `game-stage --return-to <1|2|3> --reason <实际原因>` 撤销受影响阶段及下游引用，保留原文件。

原型后续仍会改动时，先保存用户实际试玩的候选，再引用该候选。基础工程后续会扩展时，保留当前原生回读导出，供后续工作项核对，正式模块继续登记自己的运行证据。

阶段 3 完成后，标准目录中的同一 `projectId`、同栈后续工作项自动绑定 PROJECT 的阶段 1–3 整体摘要，自定义 PROJECT 路径用 `init --game-project <PROJECT路径>`。正式基础工程放入标准工作项目录。阶段 5–7 开始生产前须有同基线的已完成基础工程。核心循环重新确认后，即使技术方案相同，旧工作项也须复核受影响范围并按当前基线重新登记。`SCENE` 默认挂到 `content`，屏幕 HUD 使用 `--mount-layer hud`。瞬态层按类型挂到 `popups` 或 `toasts`。阶段 4 有视觉范围时选择适用的图片路线。

阶段 4 通过实际文件或原生编辑器回读收集 `architecture-structure` 证据。报告提供 `schemaVersion`、`workItemId`、`stack`、`templateVersion`、实测 `entryPoints` 和后到前的 `layers: [{id, mount, nativePath}]`。`mount` 引用模板职责，`nativePath` 记录实际对象路径，使用 `/` 分隔。同一屏幕宿主下的固定节点名为 `HudLayer`、`PopupLayer`、`ToastLayer`、`LoadingLayer`，弹窗层另记实测 `childCount: 0`。用 `nativeSourceRef` 绑定正式场景、显示宿主源码、Place 或原生结构导出文件。必需层齐全，未使用的可选层可省略。报告位于当前 `evidenceRoot`。

同一基础工程的验收记录须附上适用的[项目基础设置](../../app-project-foundation/SKILL.md#project-base-settings)回读结果。实际配置来自保存后的正式文件或原生编辑器，记录分辨率与视口、默认镜头、物理等设置的来源、实测值及与技术方案的差异。

阶段 5 在 V1 冻结模板挂载点和 Grilling 决定，V3 在所挂层内细化结构。V5 的 `architecture-mount` 使用同次原生回读，记录 `schemaVersion`、`workItemId`、`stack`、`hostId`、`layer`、`nativePath` 和 `nativeSourceRef`。内容层回读必须属于本栈模板的 `ContentRoot`，屏幕层回读必须指向固定层中的实际对象。Roblox 的阶段 4 回读已保存的 `StarterGui`，V5 回读客户端 `PlayerGui`。

阶段 7 的跨模块用例通过现有系统覆盖映射关联已完成的同基线阶段 6 批次。涉及多个显示对象的用例直接核对，单一显示对象内实际跨模块的用例在范围中记 `crossModule: true`。其余单对象用例沿用阶段 5 的正式证据。

控制器核实记录及文件身份，用户确认和原生回读事实由执行者如实登记。CLI 的 `metadata.progress` 可直接用作最终回复末行，例如 `进度 5/V1·进行中`。
