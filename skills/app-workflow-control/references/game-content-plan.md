# 游戏首批与后续内容

先完成能从正式入口玩到结算的第一版。让用户实际体验并在 V4 确认后，再根据反馈决定是否加关卡、角色、装备、地图或玩法。扩展仍在阶段 5 进行，没有新的主阶段。玩家何时解锁和团队何时制作分别记录。

## 阶段 2 定本版内容

在 GDD 的 `## 内容与进程` 内填写一张可见的正文表格，使用以下表头和纯文本单元格。每类一行。把玩家起点、成长节奏、可解锁方向和试玩验收放在同一份产品定义中，随「版本范围、成长与验收」整组确认。没有成长系统时可只写一行，解锁条件填「开局可用」。

```markdown
## 内容与进程

| 内容类别 | 本版规模 | 解锁条件 |
| --- | --- | --- |
| 关卡 | 至少3 | 首关默认开放，此后通关解锁下一关 |
| 英雄 | 预计3 | 初始一名，其余随主线进度获得 |
| 装备 | 待定 | 通关后开放装备奖励 |
```

- `3` 和 `至少3` 表示本版至少交付 3 项。收尾时核对最低数量，首批可以先做 1 项。
- `固定3` 仅用于用户明确指定恰好三项的情况。不得超量追加，项目收尾仍须满足三项。其他开放集合按[完整性确认](content-production.md)集中询问。
- `预计3`、`约3`、`3–5`、`待定` 用于估算或探索，不自动转成交付下限。实际收尾清单仍由用户确认。
- 不预先编出所有后续内容的编号、详细设计和生产批次。已有明确交付约定要如实记录，不得自行降为预计。

## 阶段 3 确认首批和扩展方式

在技术方案里让 `## 内容扩展规划` 紧接 `## 模块规划`，与模块职责、技术取舍和依赖一次送审。写清首批必须包含什么、以后可以怎样增加，以及哪些改动需要新场景、资产或接口。

```markdown
## 模块规划

冒险模块负责战斗和通关进度。队伍模块负责英雄切换和装备，读取通关结果。

## 内容扩展规划

| 负责模块 | 内容类别 | 首批内容编号 | 扩展方式 | 首批验收用例 |
| --- | --- | --- | --- | --- |
| 冒险模块 | 关卡 | L01 | 复用战斗场景，增加关卡配置 | play |
| 队伍模块 | 英雄 | H01 | 角色设定、动作与数值配置 | start |
| 队伍模块 | 装备 | - | 扩充掉落与穿戴规则 | - |
```

- 负责模块须列入模块规划。GDD 每类都要说明扩展方式。只在后续考虑的类别，首批编号和用例同时填 `-`。不再扩充的类别写 `仅限首批`。
- 至少指定一项可体验的首批内容。编号在整个项目内唯一，一行多个编号以英文逗号分隔，共用一个验收用例。闯关游戏的「关卡」只给一个首关编号，跨多个场景也只登记一次。
- 阶段 4 确认共用画风和角色风格。首批和后续角色按[专项设定](art-direction.md)在对应模块 V2.0 制作或复用，只有明确的提前用途才在阶段 4 确认核心形象。

## 阶段 5 按批交付

### 首批

1. 按[生产总范围](../schemas/production-scope.schema.json)登记首批实际对象、步骤、状态、转移及批次。`batches[].contentIds` 按模块填首批编号，表中用例须对应本批步骤、转移或路径的 `caseId`。例如 B01 覆盖 L01，B02 覆盖 H01。单独的辅助工程可以不占内容编号。
2. 用 `--production-scope` 和 `--production-batch` 绑定工作项。V1 `module-plan` 顶层写 `productionBatchId`，首项 `artifacts` 包含当前范围和方案的实际路径及摘要。卡片从原件展示本批内容，与模块设计图、适用实体和技术取舍一并确认。
3. 落实首批解锁条件、存档和恢复、反馈、适用的盈利触发及验收。依次完成适用的 V2 设计与生产、V3 实现与验证和 V4 人工体验验收。已确认的首批全部完成 V4 并归档前，不开始后续内容的正式审阅或制作。

### 验收后决定下一批

每轮 V4 后对照实际工作量、返工与玩家反馈，核对已交付清单、最低目标差额和可复用部分。按[依赖和风险](../../app-domain-toolkit/references/level-assembly.md#delivery-sizing)滚动规划下一批关卡，说明目标、改动、解锁方式、成本和验收条件。用户可以选择本批制作、暂缓、取消，或在符合交付条件时结束本版。没有新增需求时不要为凑预计规模继续生产。

一个交付批次保存一份增量 JSON，以 `extendsContentScopeRef` 引用上一版范围的真实路径及小写 SHA-256，保留之前的原件和决定。只追加新编号。涉及关卡时在顶层写[交付计划](level-batches.md#验收后才追加的关卡)，`batches` 列出各生产批次。以下示例复用 B01 的 `battle` 场景、`fight` 步骤和 `play` 用例，假设 B01、B02 都已完成。请替换示例摘要并用项目中实际标识。

```json
{
  "schemaVersion": "1.0",
  "extendsContentScopeRef": {
    "path": "docs/production/first.json",
    "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  },
  "deliveryPlan": {
    "deliveryId": "battle-02-03",
    "productionType": "data",
    "workload": {
      "mechanics": 0, "layout": 1, "assets": 0, "scene": 0,
      "feedback": 0, "engineering": 0, "verification": 1
    },
    "risk": "low",
    "sharedCapabilities": ["首关敌群配置加载", "战斗和通关进度"],
    "newCapabilities": [],
    "groupingReason": "两关只换敌群配置，共同验证连续解锁。先观察第三关的难度转折，再决定是否继续。",
    "representativeLevels": ["L03"]
  },
  "batches": [{
    "batchId": "B03",
    "dependsOn": ["B01", "B02"],
    "objectIds": ["battle"],
    "stepIds": ["fight"],
    "transitionIds": [],
    "contentIds": ["L02", "L03"],
    "contentPlan": [{
      "module": "冒险模块",
      "category": "关卡",
      "contentIds": ["L02", "L03"],
      "caseId": "play",
      "unlock": "依次通关上一关",
      "description": "新增两关敌群配置，复用首关场景与战斗规则"
    }],
    "levelContent": {
      "kind": "content",
      "mode": "configured",
      "levelIds": ["L02", "L03"],
      "caseId": "play"
    }
  }]
}
```

- `contentPlan` 逐行登记模块、类别、编号、用例、解锁条件和本次变化。每个模块及类别沿用已确认的扩展方式。各行编号的并集必须与本批 `contentIds` 一致。新增场景或行为时可按需增补对象、状态和步骤，不能改写前批。纯配置扩关只追加批次。
- `dependsOn` 直接或间接覆盖所有首批内容及本次实际前置。`--production-dependencies` 逐项绑定直接依赖的正式来源。前置改稿、回退或证据失效后须复验。增量不要引用暂缓或取消的草稿。
- [关卡批次](level-batches.md)也可用 `extendsLevelScopeRef`，两种引用只选一种。绑定游戏项目时同样要填 `contentPlan`。`levelContent.levelIds` 和 `caseId` 对齐「关卡」编号及用例。纯数据扩关的 V1 用 `level-content` 说明增量，复用既有场景，不重复审美术稿。实际配置、验证和 V4 体验保留。
- 单个生产批次且只涉及一个模块时，直接在 V1 `module-plan` 确认范围和差异。一个增量涉及多个生产批次或模块时，由首个生产批次的牵头工作项统一确认共同范围，各项 V1 只审自身方案和差异。

### 批次决定与进度

对于有 `deliveryPlan` 的增量，`metadata.contentProgress.deliveries` 按交付批次汇总。用 `batchIds` 定位组内工作项，`accepted` 与 `total` 按关卡编号去重。同一关跨场景时，所有相关批次归档后才计入已验收。用 `pendingBatchIds` 和 `returnedBatchIds` 检查未验收及已进入退修的工作项。多份就绪材料按[集中审阅](stage5-review-cards.md#关卡交付的集中审阅)一次送审，使用 `deliveryManifests` 附上其余工作项的清单。

在[工坊阶段 5 审阅卡](stage5-review-cards.md)送审。统一决定使用 `stage: "V1"`、`kind: "content-plan"`、`reviewId: "content-plan"`、`mode: "select-one"` 和顶层 `productionScopeRef`。三个选项的 `id` 与 `title` 固定为 `approve`「确认本批制作」、`defer`「暂缓本批」、`cancel`「取消本批」。同一份增量只需一次范围决定。单批需要明确暂缓或取消时也可使用此卡。

共同范围确定后，在 V1、适用的 V2.1、V4 分别集中展示同一交付批次中已就绪的工作项，由用户逐项决定。各项独立核对依赖、审阅材料和运行证据，沿用未变的有效确认。退修时按影响处理相关工作项和消费者，保留无关项的结果。整批验收须核齐全部工作项。

`metadata.contentProgress` 依照当前材料和用户决定展示建议中、已确认、制作中、已验收、已暂缓或已取消。`targets` 中的 `count` 是范围内数量，`acceptedCount` 是已验收数量，`remainingMinimum` 是距最低承诺还差的数量。首批尚未验收或本批选择未完成时，`metadata.contentProductionBlocked` 为真，先按提示解决前置条件。

草稿和普通退回不授权制作。重新启动暂缓或取消的范围须重新取得用户选择。已进入制作或已交付的内容若需撤销，先按[修改影响](change-impact.md)处理真实工作项及其消费者。不得删除旧文件或替换范围来绕开已确认的批次。

### 确认本版范围

用户确定本批为末批时，V4 `runtime-acceptance` 清单附上当前 `productionScopeRef` 和 `closeVersion: true`，整卡同时确认体验与交付清单。事后才决定结束时，在最新已归档的正式内容工作项上单独使用 `stage: "V4"`、`kind: "version-scope"`、`reviewId: "version-scope"`、`mode: "all"` 和 `productionScopeRef`。两条路径只需选一条。单独收尾不重审已验收的玩法。

收尾前核齐首批、每个已确认的追加批次、实际 V4 验收和 GDD 最低规模。尚未制作的建议、暂缓或取消的范围不能抵扣承诺。若确认后又要追加，从有效范围继续，新增批次验收后确认新的清单。

## 阶段 6 联调与阶段 7 整体验收

- 每个批次的[生产覆盖记录](../schemas/production-coverage.schema.json)按用例提供 `cases[].contentIds` 和原始运行输出。阶段 6 从正式入口核对跨模块解锁、未达条件、首次获得、重复领取、存档与恢复。一个联调工作项的结果和遗留问题集中审阅。
- 阶段 7 绑定最新已确认的生产范围。`final-acceptance` 在同一张卡展示交付清单与当前候选的需求结果、未验证项和实际体验。最终证据的 `production.contentIds` 按 `caseId` 合并去重，示例中的 `play` 应覆盖 L01、L02、L03。只列编号不能代替实际验证和用户验收。
- 沿用已批准的方向和接口增加内容，不重审前期文档。改变产品承诺或解锁规则时更新阶段 2；改变首批、模块职责或扩展能力时更新阶段 3。按[回退规则](game-project-stages.md#等待确认与回退)从最早受影响阶段重新确认，用 `rebind-upstream` 重绑并复验相关来源与消费者。
