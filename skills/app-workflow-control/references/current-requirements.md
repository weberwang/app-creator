# 阶段 5 当前版需求

在工坊项目中选取同一批准版本的正式阶段 5 工作项。只读查看时执行

```sh
node <控制器目录>/scripts/workflow-control.mjs current-requirements --repo . --work-item .workflow-control/work-items/orders.json
```

将 `orders.json` 换成实际工作项。查询不写文件，不推进工作项，不修改审阅绑定。`metadata.baseline` 记录原始依据，`metadata.modules` 记录工作项、批次、已登记方案和待验证数量。

| 用途 | 四份正文 | 按业务、工程、数据和设计分组的增量 |
| --- | --- | --- |
| 查看现行设计、规划本轮实现和核对依赖 | `metadata.workingMarkdown` | `metadata.workingDocuments` |
| 跨模块集成和交付 | `metadata.markdown` | `metadata.documents` |

| 正文键 | 本版采用的材料 |
| --- | --- |
| `GDD` 或 `PRD` | 立项与产品条款、模块目标和验收条件、业务规则、有效盈利机会和实际点位 |
| `architecture` | 已确认的技术方案、模块依赖和验证方式、V0 生产分析、工程变更及新增模块和共享实体的接入决定 |
| `dataDictionary` | 阶段 4 全局清单及其变更、模块自有和共享实体、跨模块引用 |
| `design` | 正式视觉基线选定稿、设计任务书和调研依据、已验收分组与本版设计条款 |

阶段 2 确认的[创意](product-expansion.md)已经写入正式 GDD 或 PRD。工作版和交付版直接沿用该文档，不另行汇总草稿、未选或已删除项。

变更登记后，工作版按工作项、批次和对象保留一条当前规则，标明待验证或未通过原因。唯一匹配的上游正文条款原位更新，无法唯一定位的决定列入所属模块章节。原值保留在归档中。新方案冻结后，工作版同步实体和点位。撤回只移除本次差异，其他对象继续独立生效。

交接时查看技术架构中各模块的 V0 生产分析。登记增量后，即使新方案尚未冻结，工作版也会列出当前变化、受影响功能、关联依赖和复验要点。尚未关联具体功能的变化和已移除的功能按数量提示。工程条款已列出的规则和验证直接查阅该条款。跨模块联动只使用同一版的依据。

交付版保留变更登记前的有效方案。真实工程验证或适用的人工验收通过后，本轮变化才进入交付版，两类证据分别标注。已撤销的验收不能证明交付。没有待验证差异或工作版专属规划时，两版内容相同。

控制器复核已绑定的原件、批准记录及归档来源。已绑定材料缺失或失效时，应恢复对应材料或走正式复核流程。未登记项目基线的独立模块仍可查看已知范围，正文会说明缺少的上游依据。查询范围包括指定工作项和标准工作项目录内同项目、同技术栈、同一批准版本的正式模块。

## 保存当前版

控制器在增量登记、增量方案冻结和验证通过后自动同步。响应中的 `metadata.currentRequirements.files` 和 `metadata.currentRequirements.workingFiles` 分别指向交付版和工作版。手动导出或恢复时，在上述命令末尾加入 `--write`，从 `metadata.files` 和 `metadata.workingFiles` 读取项目相对路径。

日常规则的入口在 `metadata.modules[].documents`，按 `path` 打开最新源文件，用 `moduleIds` 核对使用方。不要把源文件复制成版本快照。源文件与下列生成的汇总文档分开维护。

两版共用固定目录 `.workflow-control/current-requirements/<workItemId>/`。交付版为 `GDD.md` 或 `PRD.md`、`architecture.md`、`dataDictionary.md` 和 `design.md`，工作版加 `working-` 前缀。首次生成后只替换内容有变化的文件。`.index.json` 记录上次写入和中断进度，防止覆盖手改。一次需要读取整套一致内容时直接用查询响应。如遇 `documentSyncError`，核对手改和缺失文件后重试导出，无需重复登记。
