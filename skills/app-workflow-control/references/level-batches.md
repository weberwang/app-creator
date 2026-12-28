# 多关卡、多场景的分批制作与验收

关卡选择、背包等界面集合使用[数据容器与平台输入](ui-data-input.md)。场景交接的 `sceneHandoff.levelData` 用一份含实例的首关样本即可。如需多份样本验证装配，可取首关中数量、位置或状态不同的配置，首关验收前不制作对照关。

先按[制关方式与工具选型](../../app-domain-toolkit/references/level-assembly.md#authoring-route)确定正式入口和可复用能力。玩法场景是运行宿主，关卡是可装配内容。同一场景可承载上百关，同一关也能经过几个场景。菜单、结算或不按关卡组织的场景只用原有对象、状态、转移和路径，无需填关卡字段。

## 先制作一个首关

从零游戏在阶段 3 按[内容扩展规划](game-content-plan.md)确定首关编号、负责模块、扩展方式和首批验收用例。V1 核对成长方向、难度与装配方式，只细化并制作首关和必要的复用能力。独立场景、配置、程序生成和混合方式都遵守同一顺序。后续正式关卡在首关验收前只保留方向，不制作其布局、独有资产、预制件或正式配置。制关顺序不缩减[首版完整灰盒](game-graybox.md)。首关没有引入的已确认机制、变体或关键组合，在同一入口用可达的代表样本验证，不能据此宣称后续正式关卡已通过。

**首关的所有必要场景都要完成 V4 人工验收并归档。** 直接或间接依赖这些场景的后续制关批次才可开始。首关退修时先评估影响并修复首关。首关通过后可以同时安排多个依赖满足的批次，无需逐关等待人工确认。无关模块可独立推进，单关项目不产生扩关工作。

## 冻结批次

扩关时按[实际工作量与风险](../../app-domain-toolkit/references/level-assembly.md#delivery-sizing)确定**交付批次**，一份增量内的 `batches[]` 是共同交付的**生产批次**。每个生产批次在[生产总范围](../schemas/production-scope.schema.json)登记 `levelContent`，绑定一个工作项。使用 `--production-scope`、`--production-batch` 和有前置时的 `--production-dependencies`。每项依赖给出 `{batchId, workItemRef:{path}}`，冻结时核对真实来源、完成阶段和历史材料。

下列模板示范独立任务的关卡字段。绑定游戏 `PROJECT` 时把首关和后续关卡分开存档，首个范围仅含首批。按[批次交付](game-content-plan.md#阶段-5-按批交付)补齐各批 `contentIds`、追加批次的 `contentPlan` 和各用例的内容编号，`levelContent.levelIds` 和 `caseId` 对齐本批「关卡」行。同一关跨多个场景时各批沿用同一关卡编号，GDD 只计一关。

| kind | 工作项 | 范围与依赖 |
| --- | --- | --- |
| `first` | 一个正式 `SCENE` | 首关在该宿主中的部分。每项的 `levelIds` 只能有一个编号，所有 `first` 使用同一编号 |
| `scene` | 一个正式 `SCENE` | 在原宿主增加机制、资源、空间结构或生产能力，可在 `levelIds` 列出共用这些变化的多关。独立场景分别建项，可在同一份增量共同交付 |
| `content` | 非视觉 `MODULE` | 仅更新既有规则内的布局数据、配置或生成参数。对每个宿主直接依赖一个同模式且已完成 V4 的 `first` 或 `scene`，不重做场景和 HUD |

后续 `scene` 和 `content` 的 `dependsOn` 合并全部上游后须覆盖每个首关场景。可先用 `init` 登记后续工作项，依赖未就绪时 `metadata.levelProductionBlocked` 为真，只提示等待。工坊正式送审前复核来源。进入 V2 时冻结依赖的实际摘要，出稿、交接和执行时继续检查。整版视觉的并行规划、手填 `COMPLETE` 或仅进入 V4 都不能代替有效的用户决定和运行材料。若原决定失效，先修复或重新验收来源并按变化范围重新绑定。

- `mode` 取 `configured` 配置驱动、`generated` 程序生成、`bespoke` 独立场景或 `mixed` 混合装配。独立场景不能走纯数据扩关。新增机制、生成算法、资源及交互变化按影响范围另行制作。
- `levelIds` 登记本批稳定编号，程序生成玩法登记规则组或挑战集合。首关编号不得在后续批次重复分配。其余编号在同一宿主下只分配一次，回归旧关沿用原用例。范围改变按[生产范围变更](../../app-domain-toolkit/references/incremental-production.md)重新冻结受影响的计划。
- `caseId` 关联本批步骤、转移或有序路径中的实际用例。多场景首关须以首关用例中实际访问的步骤或状态连通各宿主，编号相同的孤立场景不能算作同一首关。跨场景扩关的一组编号适用于 `objectIds` 中的每个宿主，所选用例必须连通这些场景。不同章节的宿主、编号范围或模式不同时拆成独立批次，跨批衔接用已有的转移和路径验证。

[两场景示例](../templates/level-production-scope.json)中，首关 L01 在港口接任务，前往礁石区采集，再返航交付。两个 `first` 共用 L01，缺少任一场景的 V4 决定都不能开工制作 L02、L03。两关共用这两个宿主，由一次 `islands-more` 扩关交付。出航、采集、返航用同一条路径保留两次查看港口任务牌的顺序。整个增量只需一个工作项，无需按场景和关数组合出图或逐项审批。

### 验收后才追加的关卡

绑定游戏 `PROJECT` 时，首批全部完成 V4 验收归档后再按反馈确定新增关卡。沿用已确认的扩展方式时，在 V1 审阅实际增量。改变原产品承诺、模块职责或扩展方式才回到对应上游更新并重绑。

按[关卡与内容生产](../../app-domain-toolkit/references/game-content-playtesting.md#levels)对照上一段的试玩记录，在本批计划说明玩家已有能力、本次新增判断或练习目的、压力与喘息安排，以及失误后能据什么调整。若只延长路程或加血，检查重复是否仍有练习价值。这里讨论玩家学会的技能，下方的 `sharedCapabilities` 和 `newCapabilities` 仍记录制作能力。

例如玩家往返港口时已学会辨认航标。若已有潮汐规则，本批可让玩家先在安全水域观察潮位，再决定等涨潮走近路还是绕礁。搁浅后能看清水位与礁石的关系，重试可改变出发时机。返程沿熟悉航道放松。若需新做潮汐机制，就不能按纯数据扩关。

已登记批次直接使用原范围。新增关卡按[纯数据增量](../templates/level-extension.json)另存文件，用 `extendsLevelScopeRef` 引用上一版范围或扩关文件的路径和实际 SHA-256。在顶层与 `batches` 并列填写 `deliveryPlan`。[交付计划示例](../templates/level-delivery-plan.json)仅为该字段的对象值，需放入增量后再用 `--production-scope` 引用整份文件。原场景、批次、计划和批准文件保持原样。

- `deliveryId` 标识这次共同交付，`productionType` 取 `data`、`light-mechanism`、`assembly`、`bespoke` 或 `complex`，说明主要工作。各生产批次仍用自身的 `batchId`、`kind` 和 `mode`。
- `workload` 按机制 `mechanics`、布局 `layout`、资产 `assets`、场景 `scene`、反馈 `feedback`、工程 `engineering`、验证 `verification` 分别填 0–3 的整数。`risk` 取低 `low`、中 `medium` 或高 `high`，分值和关数不决定放行。
- `sharedCapabilities` 和 `newCapabilities` 用字符串数组分别列出复用与新增能力。`data` 只含 `content` 关卡批次，`newCapabilities` 必须为 `[]`。`groupingReason` 写明哪些成本共用、为何合并或拆开、何时需要反馈。`representativeLevels` 从本次新增关号中选取至少一个试玩样本，不改变各工作项的验证范围。

例如港口和礁石区的前三关已完成，再增加 L04、L05 时，复用两个已验收宿主和往返路径，新增同模式数据批次。按章节或批次保存独立数据文件，由同一正式入口加载，有利于复用原交付。若改写共享文件，复验所有受影响的消费者。控制器沿原路径和摘要合并范围，拒绝跨分支同名来源、重复编号、改写历史和借用未来批次。

首关验收后才细化的独立场景可按[新增灯塔场景示例](../templates/level-scene-extension.json)继续引用上一版范围。L06 采用 `scene` 和 `bespoke`，在同一扩关文件中按需追加 `objects`、`regions`、`states`、`steps`、`transitions`、`paths`。若原版使用 `versionVisual`，把新增工作项路径追加到 `versionVisual.workItemPaths`。纯数据批次不允许添加场景字段。需要改写旧对象、已有步骤或原有规则时，按影响范围重新规划与复验。阶段 7 绑定最新文件，复测 L01–L06。

## V1 一次确定制作方式

首关和每个新增批次都要[提交灰盒试玩或申请跳过](game-graybox.md)。即使仅有一个执行单元，纯数据扩关也要用标准模式。每批可列出多个关卡和代表样本，明确覆盖和未验证项，不能把上一批的人工决定用于本批。

在原模块方案中说明正式入口、数据归属、组件与编辑方式。游戏世界的 `levelAssembly.representativeLevelId` 取本批编号。首关、独立制作的场景、新宿主或没有已验收同模式来源的场景须建立装配，配置或生成用 `level-data` 或 `mixed`，独立场景用 `editor` 或 `mixed`，混合装配用 `mixed`。数据由哪个工具编辑与运行时怎样装配分别确定。

| 工作方式 | `levelContent.editor` |
| --- | --- |
| 直接改正式数据，用校验和关卡预览支持迭代 | `none`，配置与程序生成默认值 |
| 在项目原有场景工具中摆放、布置碰撞和镜头 | `engine`，独立场景与混合装配默认值 |
| 复用已有的独立制关工具 | `existing` |
| 现有工具确实无法解决高频操作 | `extension` 扩展现有工具或 `custom` 自研必要功能 |

采用默认方式可省略 `editor`。显式选型给出 `kind`、`reason`。只有扩展或自研需提供项目内的 `entryPath`，例如 `{"kind":"extension","reason":"现有地图工具不能检查跨房间出口配对","entryPath":"tools/map-links.mjs"}`。纯数据批次直接继承每个正式宿主的方式，不另填编辑器。玩家可用的制关功能须单独纳入产品范围。

V1 使用同一张 `module-plan` 卡，整卡 `mode: "all"`，清单填写 `productionBatchId`，首项 `artifacts` 附当前 `productionScopeRef` 和 `modulePlanRef`。首关及后续场景制作首项沿用模块设计图。纯数据扩关首项改用 `id: "level-content"`，在 `description` 写清增量和回归范围，工坊自动显示批次和复用宿主，无需重画模块设计图。

## V2 分组复用，V3 验证本批关卡

首关在正式入口验证完成、失败、重试、恢复和适用的跨场景衔接。可使用同关的临时边界输入或种子重放检查装配能力，恢复并复验交付版本。只检查首关进度的写入和读取，实际进入下一关、相邻难度及跨关解锁留到扩关。

1. 正式入口、玩法世界、UI 与 HUD 分组生产，场景的 `world`、`ui`、`hud` 组可用 `targetIds` 关联总范围内的一组场景目标。配置、生成和混合装配用 `data` 组的 `sourceRef` 指向正式关卡目录文件、配置或生成参数集，可跨关共享。纯数据批次只交接 `data` 组。多个场景分别加载不同来源时，在每个数据组的 `sceneIds` 标出消费场景，防止同名关卡错用他处数据。单场景或一份共享目录通常可省略。UI 或 HUD 容器所引用的供数组默认不参与关卡验收。关卡与容器共用同一数据源时，在该 `data` 组显式填写 `sceneIds`。每批仍须提交实际运行证据。
2. 在[生产覆盖记录](../schemas/production-coverage.schema.json)中，让对应 `cases[].evidenceRef` 引用当前证据目录中独立、列入清单的[关卡运行输出](../schemas/level-run.schema.json)。可与 V3 组观察复用同一输出。按实际加载的 `sceneId` 和 `sourceRef` 分组，每个 `levelId` 报告实际结果。同一场景可消费多个文件。同一文件只登记一次即可覆盖多关。外层 `levelIds` 摘要可省略，填写时须与本用例去重后的编号吻合。
3. [运行输出示例](../templates/level-run.json)对应上述扩关批次的两个场景、两关和四条实际加载结果。模板里的全零摘要、编号、结果仅示意格式，须用真实运行输出和加载文件的 SHA-256 替换。生成玩法在每个规则组保留 `generatorVersion` 和非空 `samples`，按 `seed` 重放，核对 `outputSha256` 和 `replaySha256` 相同。抽样结论只适用于所测条件。
4. 交付扩展或自研工具时，选择一次典型修改，记录 `editorRoundTrip.entryRef`、`savedSha256`、`reopenedSha256`。工具入口与选型一致，保存和重开摘要等于正式入口实际加载源的摘要。扩关和最终集成沿用已验证的工具，无需逐关重测编辑器。

## V4 集中审阅与阶段 7 收口

首关 V4 提供从正式入口到结算的完整试玩路径，跨场景时说明进度与返回条件。后续 V4 展示本批代表关、边界组合、逐关检查、未验证项和试玩入口。按[批次决定](game-content-plan.md#批次决定与进度)集中审阅，各工作项保留独立结论。退修前[评估](change-impact.md)共用数据、编辑器、场景、HUD 和反馈事件的影响。只修改直接和同步调整的组，并复验已制作的相邻关和依赖路径。实际画面与试玩感受由用户确认。控制器核对引用、编号、版本与覆盖完整性，不能代替关卡可解性、节奏及体验判断。

阶段 7 先对照 GDD 核齐本版计划，首关验收只覆盖首关。通过 `objects`、生产依赖和 `productionSources` 核齐所有批次。每个用例由最终组合重新产生 `production.evidenceRef`，按场景分别覆盖各批编号的并集。示例的最终用例在港口与礁石区都要覆盖 L01–L03，保留返航路径，复验跨批解锁、重试、进度和续玩。历史批次文件可随迭代变化，不能用旧运行结果代替当前验证。
