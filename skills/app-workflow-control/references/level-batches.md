# 闯关游戏的关卡批次绑定与验收

在[关卡分批生产](../../app-domain-toolkit/references/level-assembly.md#level-batches)确定首批与后续范围后，沿用[生产总范围](../schemas/production-scope.schema.json)的 `batches`、依赖和实际用例。首个正式玩法场景走 V1–V5。后续按依赖安排，独立模块可先行。小型游戏可以只设首批。普通场景和非闯关项目无需增加字段。

## 冻结范围

闯关批次在 `batches[]` 内填写 `levelContent`，每批绑定一个实际玩法场景。以下为同一场景复用已有通关用例的两批示例，`play` 和 `clear` 分别是总范围里的场景和步骤，`clear-level` 是该步骤的 `caseId`。

~~~json
[
  {
    "batchId": "opening", "objectIds": ["play"], "stepIds": ["clear"], "transitionIds": [],
    "levelContent": {"kind": "first", "mode": "configured", "caseId": "clear-level", "levelIds": ["L01", "L02"]}
  },
  {
    "batchId": "chapter-two", "objectIds": ["play"], "stepIds": ["clear"], "transitionIds": [],
    "dependsOn": ["opening"],
    "levelContent": {"kind": "content", "mode": "configured", "caseId": "clear-level", "levelIds": ["L03", "L04"]}
  }
]
~~~

| kind | 工作项 | 适用范围 |
| --- | --- | --- |
| `first` | 正式 `SCENE` | 每个玩法场景的首批。首模块交付正式玩法系统、关卡生产能力和首批正式关卡 |
| `content` | 非视觉 `MODULE` | 仅变更已验证规则内的关卡配置、布局数据或生成参数。直接依赖同场景已完成 V5 的 `first` 或 `scene`，不创建视觉工作项 |
| `scene` | 正式 `SCENE` | 同一场景新增机制表现、资源或空间设计，直接或间接依赖该场景首批，复用仍适用的成果，按变化范围落实 V1–V5。独立新场景使用自己的对象和首批 |

`mode` 按实际生产方式选 `configured`（配置）、`generated`（程序生成）、`bespoke`（独立场景）或 `mixed`（混合）。独立场景不能以纯内容批次交付。新增逻辑和规则需先更新对应模块方案与验证，已确认的视觉可按现有规则复用。纯数据批次不得修改规则、场景结构、正式资源或交互表现。

`levelIds` 列出本批实际交付的稳定编号。同一场景或同一用例下编号只分配一次，复验旧关用既有回归用例。无限生成玩法按 GDD 的生成规则组或挑战集合编号，原始输出保留可复现的参数和种子。编号与批次可先分配，详细布局按需制作。范围改变按[原范围变更和依赖规则](../../app-domain-toolkit/references/incremental-production.md)重新冻结受影响的计划，不能更改旧记录来补进度。

## 执行与验收

1. 使用现有 `--production-scope` 和 `--production-batch`。有前置时，`--production-dependencies` 指向依赖数组，例如 `[{"batchId":"opening","workItemRef":{"path":".workflow-control/work-items/play-first.json"}}]`。计划阶段核验完成状态、冻结摘要和历史材料。使用原正式入口，不复制场景。符合轻量模式要求的单单元数据任务可沿用轻量模式。
2. `caseId` 取本批步骤、转移或路径的实际用例。场景 V5 或内容模块完成时，在[生产覆盖记录](../schemas/production-coverage.schema.json)的对应 `cases[]` 填入本批 `levelIds`，并用 `evidenceRef` 绑定本次运行的原始输出。示例第二批只报 `["L03","L04"]`。按玩法验证合法性、可解性、难度、重复度及相邻关卡衔接。用户检查实际显示和试玩体验。
3. 阶段 7 将当前正式场景列入 `objects`，通过依赖链或 `productionSources` 补齐未被当前对象代表的批次。各用例的实际运行记录在 `production.levelIds` 填写该用例覆盖的全部批次并集，示例为 `["L01","L02","L03","L04"]`。从最终组合复验跨批进度、重试和续玩。控制器核对编号、用例和证据引用，执行者仍需对照 GDD 核实范围及实际测试结论。
