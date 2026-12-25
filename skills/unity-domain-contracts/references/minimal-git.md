# 最小 Git 提交集

工程验收后由控制器按[公共规则](../../app-creator-workflow/references/workflow.md#工作流记录与提交范围)自动本地提交本批代码与正式资源。工作流、文档和证据暂不提交。

## 纳入依据

按[工程结构](../../unity-development-workflow/references/project-structure.md)核对 `Assets/` 内正式资源与 `.meta` 配对，登记脚本、场景、Prefab、必要测试、`ProjectSettings/`、包清单与锁文件的本批实际变更。核对动态加载与构建入口，不能仅靠目录名推断归属。

按[产物存放规则](../../unity-development-workflow/references/artifact-storage.md)在本地完整保留工作项、规格、选择候选、确认和证据。人工审阅与验证使用 `Artifacts/reviews/` 和 `Artifacts/validation/`，机器输出仍遵循 `evidenceRoot`，不为提交而迁移或重写冻结记录。

## 忽略与精确放行

参考[项目忽略模板](../assets/minimal-project.gitignore)保留现有规则，排除本地工具目录、编辑器缓存、用户设置、构建产物和凭据。不要为工作流记录放行文件。用 `git check-ignore --no-index -v -- <路径>` 和 `git ls-files --cached -- <路径>` 核实正式资源与 `.meta` 的忽略和跟踪状态。

## 提交闭环

项目根无独立 Git 仓库时跳过，不自动初始化。保留用户暂存区，同路径已有暂存改动时停止提交。主代理核对 `metadata.gitCommit`，失败不撤销验收。只按[控制器命令](../../app-workflow-control/references/task-details.md#控制器命令速查)重试同版未变的交付，其他手工提交须用户明确要求。
