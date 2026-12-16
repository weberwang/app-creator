> 迁移说明：公共 WorkItem、执行包、阶段状态与总控命令已合并到 `$app-workflow-control`；下文完整保留旧版领域合同和工具文档。旧全局 CLI/状态实现不再安装，命令请使用 `.agents/skills/app-workflow-control/scripts/workflow-control.mjs`。

> 领域合同边界：下文旧 Work Item、schema、CLI 和状态约定只解释原技术栈输入。新任务状态、执行包和 Evidence 使用公共控制面及[phaser领域校验接线](../../app-stack-phaser/references/domain-validation.md)；领域上下文继续独立校验，不作为新 Work Item 的旧版兼容解析或第二状态机。


# 本栈技术控制补充
公共工作流和控制器以[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)为准；本参考只保留本栈技术补充。

## 最短主闭环

弹窗与宿主的工作项边界见[场景与显示层职责](../../app-domain-toolkit/references/reference-domain-display-ownership.md)。



## 阶段收尾与 Git 提交

- 阶段验收后需要清理本任务临时文件时，使用 [`phaser4-game-artifact-cleanup`](../../app-stack-phaser/references/native-contracts.md#mode-phaser4-game-artifact-cleanup) 核对引用与再生成条件后执行；用户要求历史记录或中间产物清理时也路由到该 Skill。保留有效证据和审计链，不因记录失效、任务终态或 Git 忽略自动删除；清理范围与风险按公共控制协议处理。
- 任务开始时记录已有工作区和暂存区改动；收尾时按[最小 Git 提交集](./minimal-git.md)核对实际 diff、文件所有权和当前工作项的真实引用，只提交本任务的运行/构建必需文件，以及恢复当前工作项所需的记录和逐层引用文件。长期保存或已确认不等于必须入库，不提交无有效引用的历史产物。禁止无差别 `git add .` 或 `git add -A`；同一文件混有他人改动时按块隔离，无法可靠分离则保留现场并报告阻塞，不夹带已有暂存内容。
- 提交前按[项目忽略模板](../assets/minimal-project.gitignore)合并维护 `.gitignore`，产物路径遵循[产物存放与证据边界](../../phaser4-game-architecture/references/artifact-storage.md)：`output/`、根级 `evidence/`、`docs/`、源素材与机器记录目录默认忽略文件，再逐文件放行当前工作项的完整必要依赖并保持父目录可遍历。当前引用需要的图片、视频、Spine 文件、审阅页、截图、日志、源输入与回执不能遗漏，也不为缩小提交改写权威引用或跳过门；受 `evidenceRoot` 约束的字段不得引用根级 `evidence/`。本地秘密配置不入库。提交必要 `.gitignore` 变化，并用 `git check-ignore --no-index` 与暂存清单核对最终效果，不整体放行某个任务或产物目录。

## 不可绕过约束

- 美术方向和质量遵循[游戏美术体验与质量契约](../../phaser4-game-asset-integration/references/art-quality-contract.md)。全局选图的结构化 brief 与逐候选人工质量结果必须通过真实文件门，所选候选任一失败或未验证均不能冻结；机器出口只核对事实，不替代观看舒适、主题与完成度的人工结果，未明确授权时代理不自动分析截图或视频画面。
- 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-review.md#不可绕过约束)。

## 图片任务交付

效果图生成与界面实现共用[游戏内文案](../../phaser4-game-ui-layout/references/game-copy.md)规则：内部策划说明与玩家可见表达分开，生成提示词明确可见文字范围，正式界面绑定同一表达与动态数据。全局候选、场景主图、弹窗及无效果图路径均适用；复用现有生成记录、领域文档与人工验收，不新增审批门，也不把机器检查视为文案显示通过。

视觉制作遵循[图片优先的确认方式](./simplified-workflow.md#图片优先的确认方式)。V2.1 将适用的二维主稿和必要差异稿整卡送审，用户确认后再按组完成拆解、布局和素材生产，保留来源与技术记录。V3 从正式入口复验，V4 交由用户集中确认实际图片、动画和操作体验。用户明确要求审阅中间材料时才采用相应专项合同。涉及范围变化或受保护动作时，仅暂停依赖该决定的工作。
