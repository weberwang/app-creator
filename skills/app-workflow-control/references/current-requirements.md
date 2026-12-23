# 阶段 5 当前版需求

在工坊项目中选取同一批准版本的正式阶段 5 工作项。只读查看时执行

```sh
node <控制器目录>/scripts/workflow-control.mjs current-requirements --repo . --work-item .workflow-control/work-items/orders.json
```

将 `orders.json` 换成实际工作项。`metadata.markdown` 提供四份完整 Markdown 正文，`metadata.baseline` 记录原始依据，`metadata.modules` 记录工作项和批次，`metadata.documents` 保留按业务、工程、数据和设计分组的已验收增量。

| 正文键 | 本版采用的材料 |
| --- | --- |
| `GDD` 或 `PRD` | 已确认的立项与产品原稿、模块目标和验收条件、业务规则与新增模块 |
| `architecture` | 已确认的技术方案、模块依赖和验证方式、工程变更及新增模块和共享实体的接入决定 |
| `dataDictionary` | 阶段 4 全局清单、模块实体、跨模块引用和已验收的数据变化 |
| `design` | 正式视觉基线选定稿、可用的设计任务书和调研依据、已验收的模块分组与视觉变化 |

同一工作项和批次内，标作“当前规则”的内容取代所列原约定。其他原稿条款继续有效。不同工作项的同名对象分别保留。新方案涉及待验收的 V1 差异时，不能通过方案正文提前采用该变更。待处理、撤回、已被替代或已撤销验收的差异都不进入当前正文。

控制器复核已绑定的原件、批准记录及归档摘要。已绑定材料缺失或失效时，应恢复对应材料或走正式复核流程。未登记项目基线的独立模块仍可查看已知范围，正文会说明缺少的上游依据。查询范围包括指定工作项和标准工作项目录内同项目、同技术栈、同一批准版本的正式模块。

## 保存当前版

需要交付文件时在同一命令末尾加入 `--write`。结果中的 `metadata.files` 按正文键提供项目相对路径。四份文件位于 `.workflow-control/current-requirements/<workItemId>/<sha256>/`，文件名分别为 `GDD.md` 或 `PRD.md`、`architecture.md`、`dataDictionary.md` 和 `design.md`。当前版用于阅读和交接，原始批准材料保持只读。修改需求时通过正式变更流程登记，在验收后重新生成。
