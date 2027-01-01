# 统一工作流控制面专项说明

## 控制器命令速查

在目标项目根执行 `node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" <命令> --repo "<项目路径>" ...`。技能根目录是当前 `app-workflow-control/SKILL.md` 所在技能目录的父目录，参考文档示例中的 `.agents/skills/` 前缀也使用该根目录。除 `init`、全项目 `integrity` 等命令外，以 `--work-item <项目内相对路径>` 指定工作项。

| 命令 | 使用方式 |
| --- | --- |
| `init` | `--stack <技术栈> --id <ID> --type <类型> --objective <目标>`。PROJECT 使用默认登记路径，从立项开始。已有非游戏工程可用 `--stage requirements-scope` 进入需求阶段。INTEGRATION 用 `--integration-purpose feature\|final`，已登记项目最终集成需绑定 `--production-scope`。有显示对象时另读[视觉初始化](../references/version-visual-gate.md#视觉路由与初始化)。 |
| `status`、`check`、`run` | 读取当前状态、检查门禁或推进安全控制状态。`status --progress` 只输出一行，用于最终回复缺少当前进度时。 |
| `integrity` | `integrity --repo . [--work-item <路径>]` 只读检查[历史依据和缺口](#integrity)，不修改进度或决定。 |
| `git-commit` | 工程验收通过后控制器自动尝试一次[本地 Git 提交](../../app-creator-workflow/references/workflow.md#工作流记录与提交范围)。查看 `metadata.gitCommit` 中的状态、提交号及被忽略的交付文件 `ignored`。失败时用 `git-commit --repo . --work-item <路径>` 重试，只接受当前分支与验证时一致、文件未变的同一版交付。Git 在私有目录的 `workshop-delivery-<随机编号>/index` 中按验收轮次保留交付索引，独立于用户暂存区。删除该索引后将无法重试对应交付。 |
| `visual-stage` | V1 带 `--to V2 --decision <决定>`，V2 带 `--to V3 --groups <分组>`，V3 验证通过后带 `--to V4` |
| `assess-change` | 修改前用 `--spec <修改文件>` 只读预览组、文件、宿主和消费者的[影响范围](change-impact.md) |
| `expand-product` | [阶段 2 创意拓展](product-expansion.md)。定位通过后、视角和核心流程送审前读 `metadata.productExpansion`。工坊已登记的请求直接处理，聊天请求用 `request` 登记。按[记录格式](product-expansion.md#记录格式)带最新 `version` 和 `--spec` 写入，`generate` 仅追加本次新创意，`draft` 保存用户改动。用户明确确认或跳过用 `confirm` 或 `skip`，附真实 `userMessageRef`。状态为 `confirmed` 后重读同一份 GDD／PRD，再继续阶段 2。阶段 2 内用户要求补充创意时用 `reopen` 重开。 |
| `design-idea` | [新增设计与排期](project-designs.md)。任意阶段用当前工作项读取项目设计，`--id <设计编号>` 只看一项，`--spec <本轮操作>` 写入创意、影响评估或交接选择。不会自动修改工程。 |
| `explore-requirements` | 阶段 5 各模块每批都用 `--scope module` 登记 [V0 需求分析](requirement-exploration.md#控制器记录)，含轻量修复和设计提案。已绑定正式项目时只读继承项目范围，仅独立存量项目另用 `--scope project` 补做全局分析。先发流程图和推荐，再加 `--spec <本轮记录>` 写入。模块必填 `flow`、`analysis`、`recommendation`、`assistantMessageRef`，已绑定时按需补 `monetization`、[玩法深度](requirement-exploration.md#玩法深度记录)和[运营与留存](game-live-ops.md)。无差异用 `analyze`，不送空卡。有差异用 `propose`，每项必填 `decisionType`，`module.moduleOnly` 为真时另填 `delta`，按正式需求或模块规则说明新增、深化和冲突。核心取舍、盈利策略和新增活动须填实际提问 `question`，盈利附 `offer`，活动附 `activity`。有待决建议用 `review: "v0_review"` 送审，卡内确认自动保存。聊天答复用 `decide` 记录，明确全部暂缓可用 `defer` 并填 `reason`。两者均须真实 `userMessageRef`。处理未决建议后完成 [V0 生产分析](content-production.md#v0-生产分析卡) |
| `revise-module` | 补齐同一 `--spec <修改文件>` 的依据、联动与复验结论，按[模块变更归属](change-impact.md#module-change)合并差异或局部返工 |
| `current-requirements` | 指定阶段 5 模块，只读生成[四份当前版文档](current-requirements.md)，加 `--write` 保存一组 Markdown 文件 |
| `check-global-visual-draft` | 在阶段 4 全局视觉出稿前用 `--proposal <方案路径>` 核对已确认的游戏画法或 App 视觉风格与界面策略。游戏首次用 `show_app_workshop`（`review: "stage4_style_review"`） 省略 `proposalPath`，收到 `stage4-style-source` 后按用户选择搜索关键词或依据文档推理，再带方案路径提交整套方案。有界面的非游戏 App 用 `show_app_workshop`（`review: "stage4_app_style_review"`） 提交[一套推荐方案及依据](stage4-style-review.md)，由用户确认或填写修改意见。收到 `stage4-online-reference` 时按[卡片按需联网](../references/visual-reference-research.md)处理。 |
| 阶段 4 全局美术审阅 | 用 `show_app_workshop`（`review: "art_review"`）打开[当前审阅清单](stage5-review-cards.md#提交清单)。按[美术设定集](art-direction.md)先用 `global-style-sketches` 提交三张游戏风格草图或 [App 代表页草图](stage4-style-review.md#app-style-sketches)，再用 `global-art-boards` 整卡确认专项和适用的 UI 三选一。依据已签专项独立提交 [global-ui-standards](global-ui-standards.md)，确无 UI 时用 `uiOmittedReason` 说明并省略 UI 两步。适用决定齐全后用 `global-visual-baseline` 确认完整画面合成稿。正式角色默认在阶段 5 V2.0 制作，确需提前使用时在专项确认后用 `global-character-design` 单独送审。 |
| `plan` | `--spec <计划路径>`，用 [计划模板](../templates/work-plan.json) 冻结实施包和空证据清单，单任务可从需求覆盖推导执行单元，文件路径可省略。阶段 5 的 `light` 模块须先登记需求分析，计划内 `productionAnalysis` 的 `functionIds` 填唯一执行单元的 `unitId`。 |
| `reassess` | `--spec <复核记录路径>`，在执行前补交有理由的 F0、F1 或 F2 结论。允许在返工的新轮次中提交，工作项仍需显式解除返工。 |
| `rebind-upstream` | `--reason <原因>`，重验同一项目、同一技术栈已重审的产品或游戏方案。发布任务更换最终集成路径时附 `--final-integration <工作项路径>`。 |
| `record` | 默认归集[本轮命令采集](implementation-execution.md)与实际工程变化。多个活动单元加 `--unit <单元 ID>`。已有日志或专项证据用 `--report <报告路径>` 引用[执行报告](../templates/execution-report.json)，普通文本日志需提供退出码。 |
| `unit-check` | 仅多个活动单元时指定 `--result <结果路径>`，核对结果和证据绑定。失败命令、占位命令或缺少真实输出均无法通过。静默命令使用 [命令采集](../scripts/capture-command.mjs) 保存真实记录。 |
| `transition` | `--to <状态>`；`RETURN` 需 `--reason` 和 `--affected-scope`，恢复时按要求提供 `--return-resolution`。 |
| `game-stage` | 从零游戏项目用 `--work-item <PROJECT路径> --spec <当前阶段JSON>` 提交阶段 1–3，或用 `--return-to <1\|2\|3> --reason <原因>` 回退；见[游戏项目阶段](../references/game-project-stages.md)。 |
| `check-action` | `--action-id <动作 ID> --effect <受保护效果> --target <对象>`，逐效果核对精确批准；发布还须进入 `RELEASING`。 |

`plan`、`record`、`unit-check` 不运行验收命令。实施者根据真实工程证据完成 F3，F4 绑定实际授权。正式模块的 `visual-stage`、`revise-module` 及对应证据查[视觉工作项](../references/version-visual-gate.md#视觉工作项字段)；功能重验查[功能依赖](../references/function-dependencies.md)。

`RELEASE` 默认 `releaseIntent=prepare`，使用 [准备模板](../templates/release-preparation.json)。真实发布须显式选择 `init --release-intent publish`，并绑定 [发布结果](../templates/release-result.json)。发布准备和发布完成分别按证据报告。

<a id="integrity"></a>

## 只读诊断与修复

在目标项目根运行 `node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" integrity --repo .`，扫描 `.workflow-control/work-items/` 本层的 JSON。追加 `--work-item <项目内相对路径>` 可单查。历史来源不明、上游证据缺失或冻结范围变化时使用，无需将它增设为每次续作的前置步骤。

查看 `metadata.workItems`。在制项只查已经跨过的门，未到达的制作和待确认步骤不算缺口。已通过的来源再核对历史依据。逐项区分 `in-progress`、`verified`、`gaps`、`unknown`。发现问题或没有可查工作项时返回 `BLOCKED`，无阻断时返回 `STOPPED`，均为只读。历史可核实不保证当前交付或人工验收通过。

按 `issues` 中的对象、检查项与路径核对原件，结合 `earliestStage`、`actions` 及可定位的 `scope`、`relatedWorkItems` 评估影响。无法定位时先核实来源，不能默认全部失效或全部通过。保留无关工作，按缺口补证、复验并走已有确认流程。诊断不授权回退、重置、改写决定或自动批准。正常续作仍读取当前工作项的 `status`、`check` 与 `run` 结果。

## 返工和中断恢复

1. 用 `status` 确认工作项和唯一恢复点。工程返工用 `transition --to RETURN --reason <原因> --affected-scope <影响范围>`。游戏 PROJECT 回退用 `game-stage --return-to`，非游戏 PROJECT 用[工坊重置](workshop-stage-reset.md)。仅暂停等待用 `BLOCKED`，解除后沿用同一轮仍有效的审阅。
2. 上游换版先完成必要的决定和[联动复核](review-reuse.md)。生产依据仍有效时直接继续。确需重绑时，仅未冻结计划的 `INTAKE` 或 `RETURN` 工作项可执行 `rebind-upstream`，其余可返工任务先重置。旧版范围文件保留原样，变更生产范围时用新路径传 `--production-scope`，按实际批次同时提供 `--production-batch` 和适用的 `--production-dependencies`。重绑保留原工作项编号，记录前后来源，清除旧批准和质量门，重新从 F0 核对。
3. 按真实复核结果创建独立 JSON 文件，例如 `{"gateAssessments":{"F0":{"status":"PASS","reason":"已核对变更后的接口归属和可写范围"}}}`。仅填写已评估的门，状态可为 `PASS`、`FAIL` 或 `NOT_RUN`。用 `reassess --spec <复核记录路径>` 补交。已有完整新计划时也可直接用新路径执行 `plan`。实施前已确认的阶段 4 设计卡、V1 方案可留在本轮审阅目录，旧执行状态及无关文件不可复用。
4. 按 `next` 执行 `transition --to <恢复点> --return-resolution <实际解决说明>`。F3 仍需工程执行证据，F4 仍需精确授权。

正式模块按[四阶段命令](version-visual-gate.md#视觉工作项字段)推进。恢复或返修回到 V1–V3 时沿用[持续模式](../../app-creator-workflow/references/workflow.md#stage5-persistent)，从当前节点接续。V1 方案、V2.1 新设计稿与 V4 体验绑定人工决定。V2.2 至 V3 自主执行，沿用 F0–F4 的真实检查与授权。

发布在 `RELEASING` 暂停时，先核对原动作、批准和平台回执。只可恢复到同一 `RELEASING`，不得普通回滚、重绑或重复发布。收到回执后按原动作登记 `release-result` 并复核，结果未明时继续核实。
