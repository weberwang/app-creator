# 阶段 4 全局数据实体

按 [E01 最小骨架判定](../../app-project-foundation/SKILL.md#foundation-scope)区分工程现状与执行模式。标准 FOUNDATION 在开始公共工程实施前，将阶段 3 的数据权威和共享消费者落实到本期全局数据契约。游戏、应用和无界面服务使用同一流程，数据来源和存储方式按实际技术栈填写。独立 `light` 修复沿用已有依据，按受影响范围检查，不要求重新建立全局清单。

<a id="foundation-data-walkthrough"></a>

## D10 全局数据走查与空清单判定

广告服务供多个模块调用，不构成共享业务数据需求。遵守[广告请求与实体边界](../../app-creator-workflow/references/workflow.md#ad-entity-boundary)，禁止将激励视频和插页请求、就绪标记、回调或互斥状态登记为全局实体。没有其他共享业务事实时沿用空清单与走查理由。

在标准阶段 4 的 FOUNDATION 进入实施前，对照阶段 3 的权威归属和本期交接范围，先核对真实业务流程，再决定清单是否为空。至少一条流程是登记下限。若一条流程没有覆盖其他已确认的共享职责，继续走查遗漏的交接路径。

| 走查结果 | 如何处理 |
| --- | --- |
| 流程尚未核实，或共享职责仍有分歧 | 查清来源、消费者与恢复要求，保留未决问题。不能用空数组和“待定”代替结论。 |
| 本期存在共享实体 | 登记实际使用的全部共享定义，包括已有且未改动的定义。移除 `noDataReason`，按下文统一确认。 |
| 已走查且没有需要独立登记的共享实体 | 保留 `checkedFlows`，填写 `dataLayer.records: []` 和具体的 `dataLayer.noDataReason`。首次为空且没有审阅记录时可跳过实体卡片，进入实施时仍要冻结清单。 |
| 已有审阅记录，当前清单为空 | 核对已完成的删除影响确认和回写，按当前版本统一确认。清单内有 `entityReview` 或当轮已有 `global-data-review.json` 时，控制器仍核对封存结果。 |

**空清单示例。** 本期只有单页单位换算。走查“输入数值、切换单位、修正非法输入、离开页面再进入”，确认换算按固定公式完成，离开后无恢复要求。空清单理由可写为“输入仅在当前页面有效，结果可重算，无其他模块、场景或后续会话依赖这次换算”。若另有跨设备历史查询需求，需要重新核对历史记录归属。

**控制器检查范围。** `global-data.json` 使用 `schemaVersion: "1.0"` 和 `scope: "global"`。`projectId`、`stack` 与当前基础工程一致，`workItemId` 和 `objectId` 均取当前 FOUNDATION 的工作项 ID。`checkedFlows` 至少一项，流程 ID 非空、唯一且无首尾空白，`description` 写明实际核对结果。控制器检查结构、引用和确认记录，流程是否覆盖本期业务仍需对照需求判断。

## 走查与建模

1. 对照已确认的需求、技术方案、现有工程与本期范围，选择至少一条真实业务流程并登记其标识和说明。沿流程核对数据的产生、读取、修改、交接和恢复，按适用范围补充中断、失败或重复操作。
2. 对每项业务事实执行 [D01 数据实体识别](../../app-creator-workflow/references/workflow.md#entity-identification)。先判断能否复用、归入字段、按需计算或留在交互层，再核对独立性与共享范围。将实际走查结论写入对应的 `checkedFlows[].description`，说明共享事实的权威所有者、写入入口和实际消费者。已有共享实体仍纳入本期适用清单，多个页面展示同一派生值不增加实体。
3. 在当前 FOUNDATION 的 `<evidenceRoot>/global-data.json` 登记所有适用的本期共享实体。不存在需要独立登记的共享实体时，保留 `records: []` 并填写 `noDataReason`，同时保留实际走查过的流程。
4. 清单非空时按 [D11 全局实体定义完整性](#global-entity-completeness)逐条核对，从实体追到已走查流程，再从流程反查实际写入方和消费者。

发现多个模块提供相似数据时，按 [D02 已有实体复用](../../app-creator-workflow/references/workflow.md#entity-reuse)区分同一事实的多个副本与真正不同的业务记录。直接复用时沿用权威实体 ID，在 `consumers` 中列出实际消费方，用 `verification` 指向对应走查流程。若离线副本与服务端记录可能不同，在该流程说明如何裁决与恢复。缺少裁决依据时先解决分歧，再冻结受影响的契约。

扩展共享记录前，按 [D03 属性与独立实体](../../app-creator-workflow/references/workflow.md#entity-field-boundary)检查候选字段。适合作为属性时沿用共享实体 ID，在其 `fields` 中登记字段，结合实际流程核对写入方与消费者对生效时机的理解。若原记录清理后仍需单独履约，在对应的 `checkedFlows` 中说明恢复依据，再确定由哪个记录承担。

多个模块消费同一计算结果时，按 [D04 派生数据与历史快照](../../app-creator-workflow/references/workflow.md#derived-data-snapshot)分别确认哪些消费者要当前值，哪些要历史结果。在对应的 `checkedFlows` 中说明规则变化后各自读取的依据。需要共享快照时，沿用权威记录，核对保存时点、保留期限与恢复入口。仅共享公式或显示结果不新增全局实体。

按 [D05 临时交互与业务状态](../../app-creator-workflow/references/workflow.md#interaction-state-ownership)检查跨页面、场景或会话的恢复需求。若原宿主退出后仍有业务结果需要交接，在对应的 `checkedFlows` 中说明由谁核实结果、哪个消费者恢复以及如何隔离不同账号或对象。仅因多个页面使用同一种弹窗或需要恢复交互，不新增全局实体。

拟新增共享实体时，按 [D06 独立实体成立条件](../../app-creator-workflow/references/workflow.md#independent-entity)先验证独立性，再核对共享范围。将成立依据并入对应的 `checkedFlows[].description`，由实体的 `verification` 引用该流程 ID。若仅在模块内部使用且无跨场景或跨会话共享需求，留到模块方案处理。已有共享定义继续沿用原 ID。

按 [D07 持久化与实体建模](../../app-creator-workflow/references/workflow.md#data-persistence)核对共享实体。在 `persistence` 中说明保存方式和恢复来源，在 `lifecycle` 中说明有效范围与失效条件。仅会话内有效的实体也要明确写出不落盘及何时释放。涉及跨会话恢复时，在对应的 `checkedFlows` 中核对保存前后中断各自能恢复到的状态。

按 [D08 全局共享实体归属](../../app-creator-workflow/references/workflow.md#shared-entity-ownership)对照阶段 3 的交接关系。用 `owner` 标明唯一权威所有者，`access` 说明读写入口，`consumers` 列出本期实际消费方。用 `verification` 指向能核对写入生效和下游读取结果的走查流程。仅共享计算规则且没有需要登记的共享实体时，按空清单约定保留走查依据。

<a id="global-entity-completeness"></a>

## D11 全局实体定义完整性

当 `dataLayer.records` 非空时，移除 `noDataReason`，逐条检查下表。表中 11 个顶层字段均为全局实体必填项。文本须为非空字符串，只有空白的值无效。模块私有实体另按 [V1 规则](../../app-creator-workflow/references/module-entity-review.md)填写。

| 检查项 | 控制器校验 | 送审前核对 |
| --- | --- | --- |
| 身份与含义 | `id` 在当前全局清单内唯一且无首尾空白。`meaning`、`identity` 均为文本。 | `id` 标识实体定义，`identity` 说明如何区分业务实例。例如同一账号有多个存档槽时，单靠账号能否定位目标存档？ |
| 权威与读写 | `owner`、`source`、`access` 均为文本。 | 分别说明谁裁决、事实从哪里产生、通过什么入口读取和提交变更。多个模块可提交请求，但要明确冲突时谁决定最终结果。 |
| 保存与失效 | `persistence`、`lifecycle` 均为文本。 | 对照保存时点、恢复来源和失效条件。只在内存中有效时也写明何时释放。 |
| 消费者 | `consumers` 是非空数组，每项为非空文本，去除首尾空白后不能重复。 | 列出本期实际读取或依据记录作决定的模块或流程。同一消费者的不同别名合并，只有一个消费者时无需凑数。 |
| 核心字段 | `fields` 是非空数组。每个字段的 `id` 在所属实体内唯一且无首尾空白，`type` 和 `meaning` 均为文本。 | 按 [D14 属性定义与唯一性](../../app-creator-workflow/references/module-entity-review.md#entity-field-definition)区分同名字段，核对生产方与消费方对单位、取值范围及未赋值含义的理解。 |
| 验收引用 | `verification` 为文本，须精确匹配当前清单内某个 `checkedFlows[].id`。 | 用该流程说明哪个动作改变了什么值、谁观察到结果。全局引用用流程 ID 字符串，模块的 `{kind, id}` 写法在此无效。 |

**反向核对示例。** 若 `unlockedLevel` 表示最高已解锁关卡，通过第 3 关后大厅应允许进入第 4 关。若结算模块写入的是刚通过的关卡编号 3，大厅却把它当作最高已解锁编号，即使所有字段和引用都已填齐，也要先统一含义与验收预期，再送审。

## 清单格式

路径使用项目相对路径，身份绑定当前 FOUNDATION 工作项。下面的清单展示一条跨模块数据契约，实际内容应取自项目需求。

```json
{
  "schemaVersion": "1.0",
  "scope": "global",
  "workItemId": "foundation-main",
  "objectId": "foundation-main",
  "projectId": "game-main",
  "stack": "unity",
  "checkedFlows": [
    {
      "id": "retry-and-restore",
      "description": "首次通过第 3 关后进度模块保存最高已解锁关卡 4，大厅可进入第 4 关。第 4 关失败后重试或重新登录，仍可进入第 4 关。"
    }
  ],
  "dataLayer": {
    "records": [
      {
        "id": "player-progress",
        "meaning": "玩家已经保存的关卡进度",
        "identity": "按玩家账号区分",
        "owner": "进度模块",
        "source": "通过关卡后的结算结果",
        "access": "关卡向进度模块提交结算结果，大厅和关卡读取已生效的进度",
        "persistence": "成功结算后写入玩家存档",
        "lifecycle": "登录后恢复该账号存档，退出后释放内存副本，删除存档后原进度失效",
        "consumers": ["大厅", "关卡", "恢复流程"],
        "verification": "retry-and-restore",
        "fields": [
          {
            "id": "unlockedLevel",
            "type": "integer",
            "meaning": "最高已解锁关卡编号，从 1 开始"
          }
        ]
      }
    ]
  }
}
```

无共享实体时按 [D10](#foundation-data-walkthrough)填写实际走查的流程和空清单理由，保留当前基础工程的身份字段。

## 首次送审与冻结

清单有实体时，调用 `show_app_workshop`（`review: "stage4_global_entities"`），传入项目相对的 FOUNDATION `workItemPath`，宿主工作目录不同时另传 `projectPath`。切换标签查看实体简要说明和属性表。可修改或删除表中的属性，在表下用自然语言保存新增属性请求，或删除当前实体。点「确认审阅」交接待回写的请求，回写前可撤销。复核更新后的清单后再次确认。审阅过程保存在同一证据目录的 `global-data-review.json`。

删除全局实体沿用 [D19 实体删除的影响分析与职责迁移](../../app-creator-workflow/references/module-entity-review.md#entity-deletion-impact)。首次确认后列出设计、验收、所有者和各消费模块受影响的功能，逐项写明原职责由哪里接手。用 `prepare_v1_entity_deletion` 登记影响方案，关联 `checkedFlows` 时使用 `entries` 中的 `{ "kind": "flow", "id": "<流程 ID>" }`。用户在原卡确认影响计划后才变更清单和消费方引用。回写后复核保留实体的 `verification` 和各模块的共享引用，保留仍在使用的走查流程及验收。

全局属性变更按 [D18 属性变更与影响判定](../../app-creator-workflow/references/module-entity-review.md#entity-field-changes)核对原字段及所有实际消费者，更新清单和受影响的走查流程。首次终审或用户明确要求重置时，逐条结清请求后确认。日常变化走下述实体增量。当前清单没有实体且已写明理由时，首次无需实体终审。已有审阅反馈时仍要结清并按审阅流程处理。

FOUNDATION 正式进入实施时，控制器核对清单身份、流程、实体及适用的统一确认，并将当前清单作为 `globalDataRef` 冻结。

## 冻结后的日常修改

以当前全局数据字典为准准备独立的完整清单草案，保留原始签署文件和工作项。阶段 4 调用 `assess-change`，计划文件使用 `{ "entityDraft": "edits/global-data.json" }`，取消时使用 `{ "entityDraft": null }`。保存时按来源、实体 ID 和字段 ID 比较定义，忽略实体、字段、消费者的排列以及说明首尾空白。含义、类型、默认值、约束、身份、所有者、持久化、恢复方式或生命周期有实质变化时，列出受影响的读写方和恢复路径。仅增加道具配置行时不改实体结构。等价保存不修改下游文件或审阅绑定。

阶段 5 通过负责模块的增量同步当前定义，保留原签署清单。新增或改变视觉表现时，仅对显示该变化的页面和状态进行视觉确认。数据变化不撤销全局风格、草图、角色、代表稿、加载与 Toast 设计或基础视觉冻结清单。

只有用户明确要求撤销整张实体卡时才使用[「重置此审阅」](workshop-stage-reset.md)。重置保留原合同，将草案和审计记录带入新轮次，基础工程回到返工状态。整卡撤销仍须核对该卡所有实际消费者。

## 阶段 5 模块引用

<a id="module-global-data"></a>

### D12 模块引用全局实体的判定与一致性校验

送审当前 V1 方案前，从每个功能的读取、写入、计算和异常恢复路径反查所依赖的权威记录，再从引用清单逐项指出消费位置。只读也算使用。同一实体被多个功能使用时只引用一次，仅复用组件或公式且没有消费共享实体时省略 `dataLayer.globalData`。

| 核对项 | 通过条件 | 不符合时如何处理 |
| --- | --- | --- |
| 基础工程 | `foundationWorkItemPath` 指向同项目、同技术栈且状态为 `COMPLETE` 的正式阶段 4 FOUNDATION。适用时核对 `gameProjectRef` 路径与摘要及项目方案的有效性。 | 核实当前项目绑定。来源未完成、尚未冻结或审阅已失效时先恢复来源，不能用草稿摘要代替。 |
| 视觉来源 | 模块同时绑定 `foundationVisualRef` 时，视觉清单和数据引用指向同一基础工程工作项。 | 追溯两份来源并纠正绑定。没有共享依赖时无需为了匹配视觉来源而填空引用。 |
| 实体版本 | `globalData.records` 非空。每个 `id` 无首尾空白、唯一且存在于冻结清单，`sha256` 取当前字典中对应实体的摘要。旧绑定仅在已使用字段未变时沿用。 | 重新读取当前实体，核对变化和受影响的验收。不得填入整个 `globalDataRef.sha256` 或其他实体的摘要。 |
| 本地定义 | `dataLayer.records` 只登记需要维护的模块定义，不能重用来源清单中任何全局实体的 ID，包括本模块未引用的实体。 | 同一事实改为引用，不同事实修正冲突的标识并同步关联条目。涉及移除已登记定义时沿用删除影响确认流程。 |

控制器对当前方案中已提交的引用执行上述结构、来源与版本检查。省略 `globalData` 时不会自动推断漏报、换名复制或多报的依赖。送审前仍须用实际消费路径核对范围。

**示例。** 大厅只读取全局关卡进度，不使用全局音量设置，也没有本地实体。此时 `dataLayer.records` 为空并填写 `noDataReason`，同时在 `dataLayer.globalData.records` 中仅引用进度实体。音量设置单独变更且基础工程重新完成冻结后，进度摘要未变即可沿用原引用。

模块实际使用共享实体时，在 `dataLayer.globalData` 指定已完成的 FOUNDATION 工作项路径及所用实体版本。首次冻结时可从审阅结果的 `entities` 读取摘要，去掉各项 `key` 的 `record:` 前缀得到 `id`。后续从当前数据字典读取版本。使用 `fields` 列出读写的字段 ID，使用 `purpose` 说明用途。字段未知时省略 `fields`，复验该实体的实际使用方并核实动态引用。

```json
{
  "foundationWorkItemPath": ".workflow-control/work-items/foundation-main.json",
  "records": [{ "id": "player-progress", "sha256": "<实体的实际 SHA-256>", "fields": ["unlockedLevel"], "purpose": "大厅读取可进入的最高关卡" }]
}
```

本模块未使用阶段 4 实体时省略 `globalData`。按 [D09 模块私有实体归属](../../app-creator-workflow/references/workflow.md#module-entity-ownership)将新增、实质变化和同一工作项中仍适用的已登记模块定义保留在 `dataLayer.records`，并按 [V1 数据实体审阅](../../app-creator-workflow/references/module-entity-review.md)处理。阶段 4 已定义的共享字段继续引用全局清单。仅调整模块内部实现且共享契约未变时，沿用有效的全局引用。

### 阶段 5 新增共享实体和跨模块引用

新功能需要独立共享记录时，先核对 [D06 独立实体成立条件](../../app-creator-workflow/references/workflow.md#independent-entity)和已有定义。若既有权威、消费者及恢复约定仍成立，在负责该记录的正式模块按[模块增量](change-impact.md#module-change)登记 `shared-new`，自动同步当前数据字典。来源工作项须放在 `.workflow-control/work-items/` 下，便于查重和汇总。同项目、同技术栈、同一方案基线内，不能占用阶段 4 已冻结的 ID 或其他模块待验证、已生效的共享 ID。

1. 变更行填写 `entityId`、实际 `consumers` 和复验方式。来源模块在 V1 的 `dataLayer.records` 中登记唯一同名定义。按 [D11](#global-entity-completeness) 补齐业务含义、身份、权威、来源、读写、保存、生命周期、消费者及字段。消费者应与本次变更登记一致，顺序不限。此处的 `verification` 使用 V1 的 `{ "kind": "function", "id": "submit-order" }` 等引用，必须指向本方案的实际验收条目。
2. 首次基线按原审阅流程冻结。已明确的非视觉增量随模块方案自动登记，完成真实工程核验后生效，不重复审批实体卡。工作版标明待验证的定义，交付版仅使用已生效的定义。私有实体、已撤回的变更及被显式重置的批准不能成为共享依据。纯逻辑 MODULE 省略 `objectId` 时使用工作项 ID 核算实体摘要。运行冻结记录的 `sharedDefinitions` 保存本轮共享实体 ID 和摘要。
3. 消费模块在 V1 的 `dataLayer.moduleData` 数组中按实际使用的实体各列一项，使用来源工作项路径、实体 ID 和该实体审阅摘要。可从当前数据字典核对来源与摘要。不能填整个方案文件的摘要、引用自身或在本地及 `globalData` 中再登记同名实体。没有模块共享引用时省略 `moduleData`。

例如，订单列表只读取下单模块验收的订单，消费方的 `dataLayer` 可以这样填写。

```json
{
  "records": [],
  "noDataReason": "订单列表仅展示已提交的订单，不独立维护业务数据。",
  "moduleData": [
    {
      "workItemPath": ".workflow-control/work-items/checkout.json",
      "id": "order",
      "fields": ["number"],
      "purpose": "只读展示订单号",
      "sha256": "<订单实体的实际审阅 SHA-256>"
    }
  ]
}
```

## 更新已有定义

- 新增可选字段或消费者登记 `shared-add`。变更行的 `fields` 表示变化字段，消费引用的 `fields` 表示已用字段。双方均已知时按交集复验，省略一方时仅扩大到同一来源、同一实体的消费者。实体级变化省略变更行的 `fields`。
- 模块自有共享实体在原定义方的 `dataLayer.records` 更新，原 `shared-new` 继续标明所有权。消费方使用 `moduleData` 引用，不在本地复制定义。模块私有实体使用 `private-data`。
- 阶段 4 已冻结的实体由一个负责模块在 `globalData.records[]` 的 `record` 中登记完整现行定义。该条目的 `sha256` 保留原签署实体摘要，`record.id` 必须与引用相同，`verification` 仍指向已走查的流程。其他使用方只引用现行实体摘要。重复登记或范围未覆盖实际修改时，先解决定义冲突。
- 删除或改名、类型、所有者或恢复规则变化按 `global-data` 登记。明确的变更同步工作版，先说明替代职责并迁移实际读写和恢复路径。冻结工程证据时仍有旧字段引用或未核实的动态引用，先修复所列消费者再验证。真实生产数据迁移仍须另行授权。
