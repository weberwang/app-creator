# 阶段 4 全局数据实体

标准 FOUNDATION 在开始公共工程实施前，将阶段 3 的数据权威和共享消费者落实到本期全局数据契约。游戏、应用和无界面服务使用同一流程，数据来源和存储方式按实际技术栈填写。独立 `light` 修复沿用已有依据，按受影响范围检查，不要求重新建立全局清单。

## 走查与建模

1. 对照已确认的需求、技术方案、现有工程与本期范围，选择至少一条真实业务流程并登记其标识和说明。沿流程核对数据的产生、读取、修改、交接和恢复，按适用范围补充中断、失败或重复操作。
2. 找出跨模块、跨场景或跨会话需要共同理解的业务事实，确定权威所有者、写入入口和实际消费者。按[实体建模判断](../../app-creator-workflow/references/workflow.md#module-data-layer)先复用现有记录、字段和计算规则。只有实际业务需要独立身份、权威状态归属或生命周期时，才登记独立实体。共享显示值由使用方沿用原数据来源。
3. 在当前 FOUNDATION 的 `<evidenceRoot>/global-data.json` 登记所有适用的本期共享实体。不存在需要独立登记的共享实体时，保留 `records: []` 并填写 `noDataReason`，同时保留实际走查过的流程。
4. 逐条核对实体的业务含义、身份、来源、权威所有者、读写入口、持久化方式、生命周期、消费者、核心字段和验收依据。将 `verification` 指向 `checkedFlows` 中已有流程的 ID，确保实体能追到真实场景。

失败弹窗可以读取失败原因和可用操作，临时显示状态按实际所属模块处理。需要保存对局历史并供其他模块查询时，再判断对局记录是否需要独立建模。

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
      "description": "关卡失败后重试，退出再进入时恢复已保存的进度"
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
        "access": "由进度模块公开读取和提交入口",
        "persistence": "成功结算后写入玩家存档",
        "lifecycle": "登录后加载，退出前完成持久化",
        "consumers": ["大厅", "关卡", "恢复流程"],
        "verification": "retry-and-restore",
        "fields": [
          {
            "id": "unlockedLevel",
            "type": "integer",
            "meaning": "当前已解锁的关卡"
          }
        ]
      }
    ]
  }
}
```

确实无共享实体时，`dataLayer` 使用 `{"records": [], "noDataReason": "实际走查后的理由"}`。同一份清单必须仍包含非空的 `checkedFlows`，使空结果能追溯到已检查的流程。

## 送审与冻结

清单有实体时，调用 `show_stage4_global_entities`，传入项目相对的 FOUNDATION `workItemPath`，宿主工作目录不同时另传 `projectPath`。切换标签查看实体简要说明和属性表。可修改或删除表中的属性，在表下用自然语言保存新增属性请求，或删除当前实体。点「确认」交接待回写的请求，回写前可撤销。复核更新后的清单后再次确认。审阅过程保存在同一证据目录的 `global-data-review.json`。

删除全局实体沿用 [V1 的两步删除流程](../../app-creator-workflow/references/module-entity-review.md)。首次确认后列出设计、验收、所有者和各消费模块受影响的功能，逐项写明原职责由哪里接手。用 `prepare_v1_entity_deletion` 登记影响方案，关联 `checkedFlows` 时使用 `entries` 中的 `{ "kind": "flow", "id": "<流程 ID>" }`。用户在原卡确认影响计划后才变更清单和消费方引用。默认保留走查流程及验收，只移除明确取消功能的专属设计与验收。

有反馈时读取当前待回写请求，更新清单和受影响的消费者及流程，结清请求后重新确认。当前清单没有实体且已写明理由时，首次无需实体终审；已有审阅反馈时仍要结清并按审阅流程处理。

FOUNDATION 正式进入实施时，控制器核对清单身份、流程、实体及适用的统一确认，并将当前清单作为 `globalDataRef` 冻结。尚未冻结的全局实体决定可以从工作流预览中单卡重置。冻结后需要改变共享契约时，让 FOUNDATION 通过 `RETURN --affected-scope global-data` 回到 `PROPOSAL`，重新走查、审阅并冻结；整阶段回退也清除该阶段的全局数据基线。普通工程返修可以复用仍有效的契约，阶段 4 风格审阅按自己的记录处理。

## 阶段 5 模块引用

V1 模块实际使用共享实体时，在 `dataLayer.globalData` 指定已完成的 FOUNDATION 工作项路径及所用实体版本。读取阶段 4 冻结清单的审阅结果，去掉 `entities` 中各项 `key` 的 `record:` 前缀得到 `id`，并沿用对应的 `sha256`。已有卡片可通过 `list_v1_entities` 和 `linkToken` 读取。

```json
{
  "foundationWorkItemPath": ".workflow-control/work-items/foundation-main.json",
  "records": [{ "id": "player-progress", "sha256": "<冻结实体的实际 SHA-256>" }]
}
```

本模块未使用全局实体时省略 `globalData`。其余本轮新增或实质变化的模块实体登记到 `dataLayer.records`，并按 [V1 数据实体审阅](../../app-creator-workflow/references/module-entity-review.md)处理。模块对共享字段记录实际读取、计算和交接，权威定义留在全局清单。

若 V1 发现共享字段、所有者或恢复规则需要调整，回阶段 4 更新并重新冻结。只有引用了发生变化的实体的模块需要更新该引用并复核验收。清单目录、排版和其他实体的变更不影响当前实体摘要。
