# 最小 Git 提交集

工程验收后由控制器按[公共规则](../../app-domain-toolkit/references/git-minimal-submission.md#最小-git-提交集)自动本地提交本批正式代码与资源。工作流、文档与证据留在本地。

## 必要文件

按[工程文件范围](../../app-domain-toolkit/references/git-minimal-submission.md#必要文件)登记变更。Creator 的 `assets/` 资源与对应 `.meta` 一并核对。保留 `settings/`、`profiles/` 和实际使用的 `native/`、`extensions/` 源码与工程配置。

用户确认账本与回执仍在 `.workflow-control/user-resolutions/` 完整保留。[人工作业与机器证据](../../cocos-game-architecture/references/artifact-storage.md)仍使用各自目录，不为提交改写冻结引用。

## 忽略规则

按[公共忽略规则](../../app-domain-toolkit/references/git-minimal-submission.md#忽略规则)核对项目配置。忽略 `node_modules/`、`library/`、`temp/`、`local/`、`build/` 与 `cache/`，不整体忽略源码、正式资源及其 `.meta`。

## 提交前核对

按[提交前核对](../../app-domain-toolkit/references/git-minimal-submission.md#提交前核对)检查归属、暂存冲突与控制器结果。核实正式资源和 `.meta` 都可跟踪。

## 本栈配套资料

- [控制面收尾规则](./technical-control.md#阶段收尾与-git-提交)
- [项目忽略模板](../assets/minimal-project.gitignore)
