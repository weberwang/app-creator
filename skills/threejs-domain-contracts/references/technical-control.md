> 迁移说明：公共 WorkItem、执行包、阶段状态与总控命令已合并到 `$app-workflow-control`；下文完整保留旧版领域合同和工具文档。旧全局 CLI/状态实现不再安装，命令请使用 `.agents/skills/app-workflow-control/scripts/workflow-control.mjs`。

> 领域合同边界：下文旧 Work Item、schema、CLI 和状态约定只解释原技术栈输入。新任务状态、执行包和 Evidence 使用公共控制面及[threejs领域校验接线](../../app-stack-threejs/references/domain-validation.md)；领域上下文继续独立校验，不作为新 Work Item 的旧版兼容解析或第二状态机。


# 本栈技术控制补充
三维世界使用独立的嵌套 `responsiveContract.renderSpace=world-3d`，按[世界视口 Schema](./world-viewport-contract.schema.json)和[范例](./world-viewport-example.json)起草。V2 运行证据核对相机投影、NDC 输入、渲染预算与场景归属；二维固定设计合同仅用于 HUD。机器合同不能替代人工视觉或实际设备验收，摘要不参与验收。

公共工作流和控制器以[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)为准；本参考只保留本栈技术补充。

## 最短主闭环

弹窗与宿主的工作项边界见[场景与显示层职责](../../app-domain-toolkit/references/reference-domain-display-ownership.md)。



## 阶段收尾与 Git 提交

- 生成、送审、归档与收尾按[产物目录与归档规范](../../threejs-game-architecture/references/artifact-storage.md)分开临时文件、已确认非运行成果、生产源文件、正式游戏资源与工作流记录。控制工件沿用工具实际路径；送审和有效证据不得只留在可清理的 `output/`，已绑定文件不因归档搬迁或覆盖，目录名称不能代替确认事实。
- 阶段验收后需要清理本任务临时文件时，使用 [`threejs-game-artifact-cleanup`](../../app-stack-threejs/references/native-contracts.md#mode-threejs-game-artifact-cleanup) 核对引用与再生成条件后执行；用户要求历史记录或中间产物清理时也路由到该 Skill。保留有效证据和审计链，不因记录失效、任务终态或 Git 忽略自动删除；清理范围与风险按公共控制协议处理。
- 开始实施前核对已有改动，收尾时按[最小 Git 提交集](./minimal-git.md)核对本批交付与控制器自动提交结果。保留其他任务和用户暂存内容，不执行全量暂存。
- 按[项目忽略模板](../assets/minimal-project.gitignore)核对正式代码与运行资源可跟踪。工作流、临时产物、审阅与验证文件留在本地，不为它们添加放行规则。冻结引用在原位置完整保留。

## 不可绕过约束

- 美术方向和质量遵循[游戏美术体验与质量契约](../../threejs-game-asset-integration/references/art-quality-contract.md)。全局选图的结构化 brief 与逐候选人工质量结果必须通过真实文件门，所选候选任一失败或未验证均不能冻结；机器出口只核对事实，不替代观看舒适、主题与完成度的人工结果，未明确授权时代理不自动分析截图或视频画面。
- 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-review.md#不可绕过约束)。

## 图片任务交付

效果图生成与界面实现共用[游戏内文案](../../threejs-game-ui-layout/references/game-copy.md)规则：内部策划说明与玩家可见表达分开，生成提示词明确可见文字范围，正式界面绑定同一表达与动态数据。全局候选、场景主图、弹窗及无效果图路径均适用；复用现有生成记录、领域文档与人工验收，不新增审批门，也不把机器检查视为文案显示通过。

视觉制作遵循[图片优先的确认方式](./simplified-workflow.md#图片优先的确认方式)。V2.1 将适用的二维主稿和必要差异稿整卡送审，用户确认后再按组完成拆解、布局和素材生产，保留来源与技术记录。V3 从正式入口复验，V4 交由用户集中确认实际图片、动画和操作体验。用户明确要求审阅中间材料时才采用相应专项合同。涉及范围变化或受保护动作时，仅暂停依赖该决定的工作。
