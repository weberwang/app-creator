# 实施计划与执行批次

按 [L 执行批次与证据](../../app-creator-workflow/references/decision-l.md)核对顺序、并行所有权及命令证据。计划或已确认依据发生变化时，按 [N 返工与重置](../../app-creator-workflow/references/decision-n.md)确定失效范围。

在原 GDD、PRD、技术方案或现有任务说明中写明要实现的行为、关键约束和验收条件。普通单任务可直接从 `systemCoverage.modules[].verifications` 的唯一单元 ID 与命令推导执行单元，无需重复填 `executionUnits`。多任务或有专项约束时显式列出职责、依赖及命令。控制器按数组顺序分批，生成实施包、序号和结果路径。

实施前先[评估修改影响](change-impact.md)，在 `systemCoverage.impact` 记录直接目标与显示判断，按模块区分联动实施和保留复验。所有计划及实施包还必须包含[系统与模块覆盖](../../app-creator-workflow/references/system-module-coverage.md)的 `systemCoverage`。需求和设计按原路径回读。按 [C06 多模块依赖与实施状态](../../app-creator-workflow/references/system-module-coverage.md#module-disposition)核对本批需求关联的全部模块、前置实施单元与准确验收命令。跨复用模块的前置实施也要落实到执行单元的 `dependsOn`，复用能力另须本批验证。执行快照保留完整覆盖内容，记录结果与完成检查沿同一映射复验，不允许启动后删项、改为后置或用新任务悄悄替换。

最终集成还须在范围中声明 `systemCoverageMappings`，把每份真实来源包（含功能基线原包、跨模块及生产前批）的当前需求和完整模块集合关联到最终用例、单元及命令。用例结果必须指向该单元结果中实际登记的同一命令输出，详见[最终系统覆盖闭环](../../app-creator-workflow/references/system-module-coverage.md#最终集成的系统覆盖闭环)。需要显式纳入的独立模块使用范围 `systemSources`，不伪造显示对象。

阶段 5 实现或返修涉及可见文字时，先按[工坊字体规范](../../app-asset-workflow/references/font-production.md#阶段交接)核对已确认样式、语言与本栈资源路线。把实际字体绑定、缺字与回退、最长译文和数值边界检查纳入对应单元的验证，沿用现有文字验收记录。

阶段 5 正式模块按[原始运行观察与报告](version-visual-gate.md#module-observations)另交本轮 `module-observations` 与 `module-runtime`。工程命令输出不能代替逐组逐态实测。有动态 UI 或新增交互时，按[数据容器与平台输入](ui-data-input.md)把实测数量和输入目标写入两份对应观察。无需为每条数据创建执行单元。

## 单元字段

- 未提供 `parallelGroup` 的单元各自构成一个串行批次。
- `parallelGroup` 是非空字符串。同一组必须在计划中连续出现，并至少有两个单元。组内单元可以任意顺序完成结果提交。
- `dependsOn` 是可选的单元 ID 数组，只能指向计划中更早批次的单元。不能指向未知、未来或同一个并行批次中的单元，也不能重复引用。
- `SHARED`、`INTEGRATION`、`RELEASE` 单元只能串行。
- `paths` 是可选的协作提示。需要提前分配并行写入职责时使用互不重叠的具体路径，禁止用通配符、符号链接或硬链接别名制造交叉写入。普通拆分、新增辅助代码和补测试无需修改原计划。用户授权边界、受保护记录和关键设计决定始终有效。
- 不同批次可以沿用公共路径：批次之间严格串行。单元类型和引擎专属规则仍由相应技术栈 profile 与领域规范决定。

<a id="sample-dependencies"></a>

## 代表样本与生产依赖

常规模块在 V2 的生产分组中通过 `dependsOn` 表达首件依赖，按风险保留实际试接依据，V3 对当前组和依赖消费者做回归，不为首件新建常规审批。以下专用字段只适用于明确运行 `ASSETS` 生产批次的游戏 `SCENE` 合同。需要首件或代表样本验证时，在其执行单元标明 `sampleRole:sample` 或 `sampleRole:batch`、非空唯一的 `sampleScopeIds` 与 `sampleBasisRef:{path}`。三维世界在生产场景封套声明 `productionRisk:low/high`，控制器在生产批次推进时冻结风险和模型规格。低风险正常制作、导入并核对消费者，高风险安排首件验证。三维高风险以一个首件单元的 `sampleScopeIds` 覆盖冻结模型规格中的全部 `assetId`。高风险批次内除绑定独立 HUD 样本依据的单元外，均声明首件或扩批，扩批单元通过 `dependsOn` 直接依赖首件。首件所需的准备可纳入首件单元。`sampleBasisRef` 绑定当前场景合同的 `modelSpecRef`，并重验空间、方向及模型规格的既有 V2 依据。二维世界及游戏 UI 图片目标引用对应已冻结的 V2 布局记录，并重验图片基线、目标覆盖、拆解及布局的冻结依据。普通工程任务、非游戏页面与不需该项检查的 UI 保持原计划字段，无需创建额外工作项、固定报告或审批。

每个 `batch` 必须通过 `dependsOn` 直接引用更早批次的 `sample` 单元；依赖的样本共同覆盖本批 `sampleScopeIds`，且与批量单元绑定相同制作依据版本。同批、未来或未知依赖仍按现有批次规则拒绝。多个独立制作依据可分别安排各自的样本和稳定批次；实际不相关的工作继续按既有依赖推进。若使用仍有效的旧样本，样本单元可核对并引用该来源及既有用户消息，不要求重新制作或重复审批。

样本单元显式填写 `sampleDecisionRequired`，说明现有流程是否确需用户对本样本作判断；为 `true` 时，真实决定尚未明确就不能放行依赖批次。执行报告的 `sampleEvidenceRef:{path}` 指向已有试接记录；新样本在实际试接完成后记录，不要求规划时预先生成未来结果。记录补齐 `schemaVersion:1.0`、`kind:production-sample`、实际生产者 `workItemId`、当前 `projectId/stack/objectId`、覆盖 `scopeIds`、同版本 `basisRef`、真实 `sourceRefs`、原试接 `evidenceRoot` 和 `runtimeRef`，可沿用已有三维样本的 `sceneRef`、`outputs` 和结构化引擎运行。运行引用也可指向相同证据根下的非空原始试接输出；合同、规格、人工确认和资源本身不能冒充输出。

三维高风险首件须记录结构化目标引擎运行，运行记录的 `modelBindings` 绑定代表模型的 `assetId`、消费者 `nodeId` 和实际 `outputRef:{path}`。首件执行结果的 `sampleEvidenceRef`、V2、V3 场景封套的 `sampleRef` 和 V2 资源评审的 `modelSampleRef` 指向同一文件路径。没有首件时省略后两者。已有同范围、同版本且仍有效的首件证据可直接引用，具体来源检查见[三维复用合同](world3d-scenes.md#model-sample-reuse)。

需要人工判断时，`humanDecisionRef` 引用已有 `ASSETS` `representative-sample` 或 `imported-assets` 确认，绑定同一对象、实际来源或试接、覆盖范围和真实用户消息；确认展示文件及所有关联事实保留其实际文件与引用。已有消息明确覆盖本样本时引用同一消息，不自动生成批准。样本单元正常 PASS 时，执行状态登记当前结果及依据、源、试接、适用人工记录的路径；后续检查或登记依赖批次时重验，内容或依据变化须返修受影响范围。

控制器会交叉检查已确认的需求、对象与宿主、生产资料、工程变化和运行观测。任务名称本身无法证明是否完成了生产，也无法还原计划外的真实制作时间。执行者应如实登记实际生产范围，保留原始观测，视觉效果由用户检查。

当生产批次声明 `levelContent`，按[关卡批次](level-batches.md)复用现有执行单元和实际运行记录。对应的生产用例指向分场景的[关卡输出](../schemas/level-run.schema.json)，首关涉及的每个场景只核对同一个首关编号。全部完成 V4 人工验收并归档后，后续批次可用同一命令核对多个关卡，无需逐关建立执行单元。

## 状态与提交

进入 `IMPLEMENTING` 时，控制器会把实施计划快照、单元 `PENDING` 状态和首批单元 ID 写入 `execution-state.json`。`activeBatch` 表示当前允许提交的结果单元，不表示控制器已经启动任何执行进程。

实施前保存工程输入摘要和 Git 起点。从首批起，每完成一项逻辑改动就按[变更预览](change-impact.md#读取变更影响)读取 `metadata.changePreview`。沿实际入口、调用方、共享数据、配置和资源引用核对上下游，在下一项依赖工作开始前补齐遗漏并复查。按真实差异扩大回归范围，文件名与目录变化本身不触发返工。路径提示不作白名单，预览也不代替正式验收。

普通任务按冻结顺序使用 [命令采集](../scripts/capture-command.mjs) 的 `--repo <项目> --work-item <工作项> --unit <单元> --index <序号>` 运行获准的本地验证。需要绑定证据类别时加 `--category <类别>`。省略 `--output` 时自动保存本轮工程摘要、命令和输出。全部命令完成后运行 `record` 和 `unit-check`，无需另写报告。多个活动单元时为 `record` 指定 `--unit`，核验使用控制器返回的 `resultPath`。实际入口和工程专项证据仍需按各自要求核验。

复验时按原序号再次采集，控制器保留每次输出，登记时只读取该命令最近一次采集。采用已有日志、自定义输出或专项证据时用 `record --report <报告路径>`。报告无需罗列文件，只有需要明确本轮归属时才提供 `files` 或 `deletedFiles`。删除要有实施前真实存在的独立文件基线，禁止删除工作流记录或借链接冒用。基础文件移除继续遵守接管和授权规则。

登记结果时从真实差异补齐文件清单。对照需求逐条检查实际代码和运行结果，确认正常入口可达、失败可恢复，不能用测试桩或报告替代实现。验证后再改变内容须复验。

报告和临时验证文件放在当前 `evidenceRoot` 下。未确认归属的 `unattributedFiles` 参加验证并在详情中展示，不得自动提交或恢复。Git 起点缺失、原有脏文件或并行冲突均不自动认领。无 Git 的工程同样核对内容变化。

`record` 返回的 `metadata.verification` 汇总相关模块与验收命令。涉及共享功能时纳入供应方和下游消费者。归属未确定时，`expanded` 为真，按本轮全部实施和复用模块检查。只有实际执行且仍对应当前版本的证据能支持通过结论。

已完成前批作为生产依赖或视觉复用来源时，只将业务交付视为历史事实：后批可在其实际所有权内更名、删除或重建业务路径，不要求保留旧业务文件。前批工作项、冻结计划、执行结果、命令原始输出、证据和确认链仍须完整且有效，兼作交付的记录不能借业务身份跳过检查。历史通过不代表当前版本通过；本批及最终集成仍按当前文件和实际行为严格验证。

计划命令与输出逐项对应，必须填写实际可复跑命令；`<执行某项检查>`、TODO 等占位在计划、结果和采集入口均被拒绝。执行报告的 `commandOutputs` 以 `commandIndex` 从 1 开始引用冻结命令，并填写 `outputFile`，各序号必须完整且唯一。非空原始文本日志还须提供实际 `exitCode`；`command-capture-v1` 标准采集 JSON 可省略报告中的退出码，记录器从文件读取并核对其中真实 `command`、`exitCode`，`stdout`／`stderr` 可为空。结果文件按计划顺序保存完整命令及退出码。失败保留原始退出码和输出，禁止用虚构成功文本填充日志。命令文本可执行不代表命令曾运行，结构通过、工程通过与人工视觉结论仍分别报告。

独立采集入口会真实执行当前活动批次的冻结命令，输出不可覆盖的记录：

```text
node .agents/skills/app-workflow-control/scripts/capture-command.mjs --repo <项目路径> --work-item <工作项路径> --unit <单元ID> --index <从1开始的命令序号> --output <evidenceRoot内新JSON路径>
```

本仓库维护时将 `.agents/skills/` 替换为 `skills/`。采集只证明实际命令及输出，不自动登记 PASS，也不授权命令中的真机、发布或其他受保护操作。

一个并行批次的所有单元通过后，`activeBatch` 才切换到下一批。若尚有结果未提交，当前批次包含该批完整单元列表；最后一批全通过时值为空数组。完成状态仍保留所有单元结果并在 `check`、进入 `VALIDATING` 和从 `BLOCKED` 恢复时重新核验。

Execution State 会保存执行计划快照。启动后若实施包的单元顺序、分组、依赖、所有权路径、结果路径或验收命令变化，控制器会拒绝继续消费旧状态；需要通过工作流规定的 RETURN/新 evidenceRoot 重建实现闭环。

## 并发写入

`unit-check`、状态迁移、视觉阶段推进和工作项初始化按 Work Item 使用项目内排他锁。同进程按路径排队，跨进程按 25、50、100、200 毫秒退避，等待预算共 375 毫秒。只重试取锁，已执行的操作不会自动重放。持续竞争返回 `BUSY`，请检查 `status` 及标准错误中的竞争记录，再决定是否重试。只读 `status` / `check` 不创建锁文件。控制器仅核验记录，不启动代理、引擎、构建、设备或发布进程。

示意计划：

```json
{
  "executionUnits": [
    { "unitId": "foundation", "sequence": 1 },
    { "unitId": "ui", "sequence": 2, "parallelGroup": "feature-work", "dependsOn": ["foundation"] },
    { "unitId": "assets", "sequence": 3, "parallelGroup": "feature-work", "dependsOn": ["foundation"] },
    { "unitId": "integration", "sequence": 4, "dependsOn": ["ui", "assets"] }
  ]
}
```

控制器生成的内部单元按 [Implementation Package schema](../schemas/implementation-package.schema.json) 保存类型、负责人、结果位置与验收命令。
