# 统一工作流控制面专项说明

## 控制器命令速查

在目标项目根执行 `node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" <命令> --repo "<项目路径>" ...`。技能根目录是当前 `app-workflow-control/SKILL.md` 所在技能目录的父目录，参考文档示例中的 `.agents/skills/` 前缀也使用该根目录。除 `init` 等项目级命令外，以 `--work-item <项目内相对路径>` 指定工作项。

| 命令 | 使用方式 |
| --- | --- |
| `init` | `--stack <技术栈> --id <ID> --type <类型> --objective <目标>`。PROJECT 使用默认登记路径，从立项开始。已有非游戏工程可用 `--stage requirements-scope` 进入需求阶段。INTEGRATION 用 `--integration-purpose feature\|final`，已登记项目最终集成需绑定 `--production-scope`。有显示对象时另读[视觉初始化](../references/version-visual-gate.md#视觉路由与初始化)。 |
| `status`、`check`、`run` | 读取当前状态、检查门禁或推进安全控制状态。`status --progress` 只输出一行，用于最终回复缺少当前进度时。 |
| `check-visual-draft` | 在 V2 制作正式视觉稿前，核对当前草图、显示方案及用户确认。草图通过 `show_app_workshop`（`review: "v2_sketch_review"`） 展示。 |
| `check-global-visual-draft` | 在阶段 4 全局视觉出稿前用 `--proposal <方案路径>` 核对已确认的风格、承载方式和配色。游戏首次用 `show_app_workshop`（`review: "stage4_style_review"`） 省略 `proposalPath`，收到 `stage4-style-source` 后按用户选择搜索关键词或依据文档推理，再带方案路径提交整套方案。有界面的非游戏 App 用 `show_app_workshop`（`review: "stage4_app_style_review"`） 审阅可选方案，按[全局视觉审阅](../references/stage4-style-review.md)处理 `stage4-palette`。收到 `stage4-online-reference`、`v2-online-reference` 或 `v2-use-local-reference` 时按[卡片按需联网](../references/visual-reference-research.md)处理。 |
| 阶段 4 游戏图稿审阅 | 只用 `show_app_workshop`（`review: "art_review"`） 打开当前清单的局部卡。使用 `global-style-sketches` 提交三张风格草图。有角色且草图已确认时，用 `global-character-design` 提交全套角色设定。草图和角色图均可在原卡直接填写意见，按需修改并在原卡复审。[审阅清单](../references/stage5-review-cards.md#提交清单) |
| `plan` | `--spec <计划路径>`，用 [计划模板](../templates/work-plan.json) 冻结实施包和空证据清单，收窄单元范围。 |
| `record` | `--unit <单元 ID> --report <报告路径>`。按 [执行报告模板](../templates/execution-report.json) 引用冻结命令序号和实际输出；结构化采集包含退出码，普通文本日志需提供退出码。结果保留完整冻结命令。 |
| `unit-check` | `--result <结果路径>`，核对结果和证据绑定。失败命令、占位命令或缺少真实输出均无法通过。静默命令使用 [命令采集](../scripts/capture-command.mjs) 保存真实记录。 |
| `transition` | `--to <状态>`；`RETURN` 需 `--reason` 和 `--affected-scope`，恢复时按要求提供 `--return-resolution`。 |
| `game-stage` | 从零游戏项目用 `--work-item <PROJECT路径> --spec <当前阶段JSON>` 提交阶段 1–3，或用 `--return-to <1\|2\|3> --reason <原因>` 回退；见[游戏项目阶段](../references/game-project-stages.md)。 |
| `check-action` | `--action-id <动作 ID> --effect <受保护效果> --target <对象>`，逐效果核对精确批准；发布还须进入 `RELEASING`。 |

`plan`、`record`、`unit-check` 不运行验收命令。实施者根据真实工程证据完成 F3，F4 绑定实际授权。视觉的 `visual-stage`、`reuse-visual` 及对应证据查[视觉工作项](../references/version-visual-gate.md#视觉工作项字段)；功能重验查[功能依赖](../references/function-dependencies.md)。

`RELEASE` 默认 `releaseIntent=prepare`，使用 [准备模板](../templates/release-preparation.json)。真实发布须显式选择 `init --release-intent publish`，并绑定 [发布结果](../templates/release-result.json)。发布准备和发布完成分别按证据报告。
