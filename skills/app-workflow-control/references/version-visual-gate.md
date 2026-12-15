# 全局视觉与模块阶段门禁

在 V1 按 [F 功能与依赖](../../app-creator-workflow/references/decision-f.md)核对路径、互斥与同时触发。V2–V5 按 [G 视觉与制作](../../app-creator-workflow/references/decision-g.md)核对适用路线，分别确认草图和正式稿。

所有正式 `PAGE`、`SCENE`、`DISPLAY_LAYER` 都执行此合同。局部工作可复用有效基线和设计文件。绑定[生产总范围](../schemas/production-scope.schema.json)时，用 `versionVisual.workItemPaths` 登记第 7 阶段必须纳入的正式来源。各模块按自身批次推进。

## 视觉路由与初始化

游戏场景、App 页面和独立显示层各自建立 Work Item。第 4 阶段冻结全局方向，第 5 阶段按 V1–V5 完成对象闭环。多个 `PAGE` 按[多页面推进顺序](../../app-domain-toolkit/references/incremental-production.md#多页面推进顺序)选代表页、复用共享部分并按依赖独立推进。实施包批次门禁约束包内单元。

游戏 3D 世界可显式选择[无图场景路线](world3d-scenes.md)：`init --design-route world-3d`，仅用于五游戏栈 SCENE。它以 V1 空间规格和按风险选择的验证材料、单次审查、人工空间／方向确认、模型规格、导入与运行记录替代图片目标和 V3 两图硬门；不改变 2D、UI 或 Figma 默认流程。以下游戏图片候选条款适用于图片路线，world-3d 采用其方向确认规则；原工程门和用户最终显示确认保持。世界模型不伪装成原生 UI。

游戏 `SCENE` 默认使用 `world-2d`，纯界面场景使用 `init --design-route game-ui`。二维世界可用 `visual.sceneDesignRef:{path,sha256}` 引用[二维空间合同](../schemas/world2d-scene.schema.json)，三维世界沿用其场景合同。V1 确认模块空间、状态、进度与验收方案，按风险选择原型、运行验证及必要的空间确认；V2 制作并确认模块稿，V5 验证实际运行。

`world-3d` 中真实存在的常驻 HUD 使用同一工作项的 `visual.hud`，按[HUD 交接](world3d-scenes.md#persistent-hud)继续原 UI 图片、拆解布局、资源与运行确认链；没有 HUD 不生图。代表样本及批量范围按需使用[样本依赖声明](implementation-execution.md#sample-dependencies)，在原执行批次中检查覆盖、依据版本和有效样本，不新增审批或自动确认。

`init` 创建 Work Item，并在首次适用的视觉初始化固定项目图片路线。设计稿默认使用预检通过的 Codex，预检失败时在初始化选择 `--design-image-method host-tool` 或 `prompt-handoff`。正式 2D 静态单图默认 `--formal-image-method per-asset`，在 V3 按素材选型，统一选用 SVG 或直接生图时分别使用 `svg-to-png` 或 `direct-image-generation`。后续工作项通过 `imageRoutesRef` 继承，使用 `status` 查看冻结值。详见[图片路线初始化](../../app-asset-workflow/references/image-generation.md)。正式 PAGE／SCENE／DISPLAY_LAYER 绑定已确认的第 4 阶段全局视觉基线和 V1 模块方案；无视觉生产的局部工程任务使用非视觉工作项。

Flutter/Expo 的页面默认 `visual.designRoute: figma-app`；ESP32 可用 `--design-route figma-app`。仅设计提案用 `--design-intent proposal`，按委托范围交付。正式实现 V1 确认完整模块方案，V2 生成并确认模块设计，V5 完整实现与验收。Figma 工具按当前宿主实际能力使用。

App 初始化默认 `visual.designSource.kind:imagegen`，V2 根据第 4 阶段全局基线生成并确认[效果图来源](../templates/app-visual-source.json)、可解码图片及摘要、任务书和真实选稿。用户明确要求直接 Figma 时，初始化使用 `--design-source figma-direct --design-source-message <真实消息引用> --design-source-scope <实际范围>`；其他生图工具按实际来源记录。源图确认与忠实重建授权绑定同一 `visualSourceRef`，V3 拆解该确认版本，V4/V5 独立验收。

无图 3D 世界使用 `init --design-route world-3d --type SCENE`，不支持仅设计提案冒充运行，也不自动迁移已有图片工作项。完整字段见[场景 Schema](../schemas/world3d-scene.schema.json)，阶段资料由现有记录维护，不由 `run` 生成批准。

## 第 4 阶段冻结全局视觉

定义方向和制作代表稿前，执行[产品调研与美术设定参考](../../app-creator-workflow/references/professional-conventions.md#product-market-research)，将查证或有效复用的产品参考转成当前视觉 brief 的设计依据。

游戏和有显示界面的非游戏 App 用各自的[全局视觉审阅卡片](stage4-style-review.md)展示已有调研与推荐方向。游戏由用户确认画法或提交修改意见，随后出三张草图探索配色、光影和氛围。非游戏卡片支持选择视觉风格、主要承载方式和配色及自定义方向。资料不齐时可先展示缺口，用户可补本地资料或主动选择[联网补充参考](visual-reference-research.md)。调研完整且用户确认后执行 `check-global-visual-draft`，依据实际确认内容出稿。代表稿或预览完成后交用户确认并冻结。

游戏按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)先确认画法，再交三张探索不同配色、光影与氛围的草图并修订。用户确认所选实际稿的五项视觉质量及适用的角色设定后可冻结。以确认稿、三层风格规格和两套提示词示例交接 V2。

图片、Figma 和三维世界基线都须用 `visualResearchRef: {path,sha256}` 绑定[调研清单](../templates/visual-research.json)。`projectId` 和 `stack` 与当前基线相同，`productResearch` 提供 `market`、`competitor`、`audience` 的来源和结论，`artReferences` 逐项记录来源、设计观察及当前适用依据。每项来源提供公开 `url` 或冻结的 `fileRef: {path,sha256}`。控制器在绑定基线的阶段迁移和基础视觉冻结清单校验时核对这些材料。当前项目和技术栈下仍适用的冻结清单可以直接复用。仅部分来源适用时，将这些来源纳入本次清单并说明适用依据。执行者负责核对公开链接内容和实际适用性。

已冻结的基线若缺少 `visualResearchRef`，可在同目录补充 `<基线文件名>.research-supplement.json`，例如 `goods-sorting-b.json` 对应 `goods-sorting-b.research-supplement.json`。补充记录使用 `schemaVersion: "1.0"`，以 `baselineRef: {path,sha256}` 绑定原基线，以 `visualResearchRef: {path,sha256}` 绑定调研清单，原基线保持冻结。控制器校验两条文件身份，并将补充记录、调研清单及其本地 `fileRef` 来源纳入只读输入写保护。调研清单如声明 `basisRef: {path,sha256}`，其规范化路径和摘要须与当前基线一致。基线自身已声明 `visualResearchRef` 时，以该引用为准。

仅设计的 Figma 提案在选稿前用 `visual.visualResearchRef` 绑定同样的调研清单，也可以沿用已绑定的有效全局基线。提案尚未绑定基线时，控制器仍会校验调研清单所声明的 `basisRef` 的文件身份。进入 V2 及执行受保护的 Figma 写入前都要核对调研。

从零游戏和有正式显示界面的标准基础工程先取得视觉确认，再冻结阶段 4 实施计划。其 `foundationVisualRef: {path,sha256}` 指向 JSON，字段为 `schemaVersion: "1.0"`、`projectId`、`stack`、`foundationWorkItemPath` 及 `baselines`。各基线记录 `{route,ref:{path,sha256}}`。路线取 `image`、`figma-app` 或 `world-3d`，直接 Figma 条目保留已获授权的 `designSource`。各路线使用既有基线合同，记录用户对代表稿及全局方向的确认，并将清单的准确路径与摘要纳入基础工程的 `systemCoverage.modules[].designRefs`。正式模块绑定同一个 `foundationVisualRef` 和当前路线对应的 `globalVisualBaselineRef`。纯服务端和无显示对象的设备无需视觉确认。

全局视觉确定后，阶段 4 继续按[加载显示任务拆解与交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析实际场景，分别确认场景内等待层和跳转加载进度页的设计稿。实施包的适用模块通过 `designRefs` 关联稿件和确认依据，再实现服务及对应视图。全局方向确认不代替具体稿件确认。后续模块接入已有组件，只对变化部分重审。

阶段 5 的用户选稿、确认和修改意见统一使用[工坊审阅卡片](stage5-review-cards.md)。

## V1 确认方案

先按[模块深度设计](../../app-domain-toolkit/references/module-design/overview.md)从原始需求发现隐含内容，按实际领域选读专项，完成[冻结前反查](../../app-domain-toolkit/references/module-design/design-completeness.md)。非视觉 MODULE 将结论写回现有实施方案，不要求视觉方案 JSON。

执行者先按[阶段 5 模块方案拆解](../../app-creator-workflow/references/workflow.md#module-composition)明确当前对象及变体的组成。将确定的复用方式、可替换部分和例外写入相关条目的 `description`，将可观察的组合结果写入 `acceptance`，跨模块前置归入 `dependencies`。制作时共用模型或部件只影响资源交接；涉及运行时机制同时生效及裁决时，才写入下述 `rules.combinations`。送审前完成[语义去重与增量确认](../../app-creator-workflow/references/workflow.md#v1-review-deduplication)，同步合并后的引用，完整方案继续通过现有覆盖和冻结检查。

拆解业务行为时，将模块职责、公开入口、输入输出与依赖方向写入相关条目。反推数据层后，用正常路径和关键失败路径核对权威状态写入者、失败恢复责任及可观察结果，把公开验收入口和预期写回同一方案的 `acceptance` 和 `command`。仍影响交付的取舍沿用 `rules.openQuestions`。

按[V1 模块技术方案](../../app-creator-workflow/references/workflow.md#v1-module-technical-plan)在同一份方案确定场景或页面各部分的构建方式、配置及变体、复用模块及宿主契约、适用的游戏运行规则。已确认的共用方案以来源为准，消费者写明依赖和本模块差异。将适用决定写入相关 `entries` 的 `description`，将跨模块前置写入 `dependencies`，用已有 `acceptance`、`requirementId` 和 `command` 关联可观察结果与 V5 的验证。执行者在冻结前核对这些决定能否支撑出稿、制作及验收，并通过现有 `module-plan` 卡确认新增或实质变化的内容。技术取舍仍待用户决定时沿用 `rules.openQuestions`，依赖范围暂停，独立工作继续。

将标注完整流程并展示当前模块全部适用要素的[模块设计图](stage5-review-cards.md#v1-module-design-diagram)放在 `module-plan` 卡首项，与方案同轮送审。调整模块范围、流程或要素时一并修订设计图。

游戏[首个正式模块](../../app-creator-workflow/references/workflow.md#game-app-first-module)直接依据 GDD 和阶段 2 试玩结论确认首版完整局内方案。进入 V2 按现有方案、空间和适用的风险验证要求检查，无需另交简化版或再次确认玩法方向。缺少具体设计要求时，按[游戏设计默认推荐稿](../../app-creator-workflow/references/workflow.md#game-recommended-design)提出一套可审阅的方案。

闯关游戏首模块沿用 V1–V5。V1 规划整版关卡体系与难度，区分首批交付和后续范围。V2 用代表稿及变化规则覆盖本批全部适用要素和可达状态，无需按关数重复出稿。V5 验收正式玩法系统、关卡生产能力和首批全部正式关卡。后续按[关卡批次规则](level-batches.md)推进。仅在已验收机制、场景、资源和组合规则内扩充数据时，可由非视觉 `MODULE` 绑定生产批次，复用有效确认并验证实际运行。新增机制、视觉或资源按影响范围完成相应阶段，不以数据批次绕过验收。

本批新增或变化的可见交互，按[V1 显示需求确认](../../app-creator-workflow/references/workflow.md#v1-display-requirements)审阅同一显示对象的多状态文字草图，单状态需求直接登记。将真实答复和已定需求写回现有方案，未确认的显示需求保留在 `rules.openQuestions`，确认后再定稿依赖的数据及显示方案。V2 使用方案中已确认的状态、信息、操作和行为约束。

游戏世界 `SCENE` 在 V1 完成或核实复用本批[正式场景与关卡方案](../../app-domain-toolkit/references/game-design-exploration.md#v1-scene-design-task)。控制器在可继续的 V1 工作项响应中提供 `next` 和 `metadata.sceneDesignTask`，其中记录 `stage`、`workItemId`、`objectId` 与 `designRoute`。将场景关系、关卡规则、可玩条件、生成方式和验收落实到当前模块计划，随原方案确认和冻结。

<a id="game-recovery-requirement"></a>

游戏 V1 状态登记和 V2 草图共用[可见状态判定](../../app-creator-workflow/references/workflow.md#game-visible-states)。先核对正常游戏中实际存在的触发条件，再登记 `rules.flows` 并确定显示状态数。工程故障默认只写入相关功能的工程验收。重试能力本身不能证明需要玩家操作。重置、迁移或复用时重新核对生产范围和模块方案，先修正受影响的状态、步骤、转换、路径与覆盖引用，再送审。

控制器核对状态图的连通性，并拦截状态说明、转换触发条件、审阅标题和草图中常见的工程故障表述。执行者仍须核对语义和实际可达性，不能用改名绕过。若产品明确设计了玩家恢复操作，在对应的 V1 条目、审阅项或 V2 草图上填写 `recoveryRequirement`，逐字引用包含该故障和恢复操作的需求句子，例如「存档损坏时，玩家可选择备份恢复进度」。控制器从当前阶段 2 的 GDD 核对原文，独立增量任务从本轮计划的 `systemCoverage.requirementsRef` 核对。正常加载、战败重试和业务重连无需填写。

`visual.modulePlanRef` 指向带摘要的方案 JSON，记录 `schemaVersion: "1.0"`、`workItemId`、`objectId`、非空 `purpose`（模块目的）、`dependencies`（无外部依赖时为空数组）和 `entries`。显示层还登记 `hostId`。每项填写 `kind`、`id`、`description`、`acceptance`、`requirementId` 和在 V5 运行的 `command`。

按[V1 数据实体审阅](../../app-creator-workflow/references/module-entity-review.md)交用户审阅 `dataLayer.records`。一张模块审阅卡片按标签展示全部实体，用户分别提交属性新增、修改、删除。有修改时返回详细设计，调整受影响的方案并在原卡片刷新。没有待处理请求时，用户点击「统一确认」，插件在同一次操作中确认当前实体并封存，随后通知当前对话继续。有实体登记时，冻结前的 `entityReview` 须绑定 `schemaVersion: "1.0"`、`workItemId` 与 `objectId`，并保存 `confirmations` 和 `requests`。确认项用 `key`、`sha256`、`decisionRef` 绑定数据实体、当前定义和真实用户决定。`finalizationDecisionRef`、`finalizedAt` 和 `finalizationDataSha256` 分别记录最终确认、时间和所审阅数据范围的摘要，供 V1 推进检查。

方案顶层包含 `dataLayer`。按 [V1 数据层建模判断](../../app-creator-workflow/references/workflow.md#module-data-layer)选择数据承载方式，确需独立定义时才登记到 `records`。按 [D13 模块实体定义完整性](../../app-creator-workflow/references/module-entity-review.md#module-entity-completeness)核对唯一 `id`、`meaning`（业务含义）、`identity`（对象识别方式）、`owner`（唯一权威所有者）、`fields` 和指向现有 `entries` 的 `verification: {kind,id}`。按实际契约可补充 `source`（来源）、`access`（读写入口）、`persistence`（持久化方式和位置）或 `lifecycle`（初始化、恢复和清理）。使用共享实体时按[阶段 4 引用格式](foundation-data.md#阶段-5-模块引用)登记 ID 和冻结摘要。

`fields` 是非空数组。每项包含唯一 `id`、`type` 和 `meaning`。有实际业务规则时补充 `constraints` 和 `update`，说明取值及缺省含义、来源或写入时机。有需要追踪的独立影响时填写 `impacts`，每项记录 `{kind,id,effect}`。`kind` 与 `id` 指向已有 `entries`，或以 `kind: "dependency"` 和已登记的依赖 ID 关联消费者。`effect` 写明可观察的结果。改变业务结果的字段需要对应的验收，已有验收可复用。

本轮没有需登记或保留的本地定义时，按 [D16 模块空清单判定](../../app-creator-workflow/references/module-entity-review.md#empty-module-records)保留 `dataLayer.records` 空数组并填写 `noDataReason`，实际使用的全局实体仍需引用。以阶段 3 全局架构为依据核对本模块数据边界，先查已有规格、代码和决定。影响本批行为、范围或实现的未决取舍按[决策拷问](../../grilling/SKILL.md)向用户提出选项、推荐与影响，并记入 `rules.openQuestions`。未得到用户回答不能把取舍视为已定，独立工作可继续。决定明确后更新数据合同和相关验收。

V1 放行前按 [D20 最终确认与版本封存](../../app-creator-workflow/references/module-entity-review.md#entity-review-finalization)核对当前回执和封存后的文件摘要。已有审阅记录时，清空本地实体不能跳过最终确认。

`kind` 包括 `element`、`function`、`state`、`step`、`transition`、`progress`。属于当前模块的 UI、精灵、地块、二维背景与反馈等设计要素逐项用 `element` 登记，常驻或静态要素可独立于流程登记。`function` 登记 `trigger`、`resolution` 与 `design`，`transition` 登记 `fromStateId`、`toStateId` 和 `trigger`。每条流程登记实际适用的状态转换和进度，独立模式可以分别定义起点。生产总范围内本对象本批的状态、步骤和转换沿用原有 ID。

每个 `function` 的 `design` 按[冲刺示例](../../app-domain-toolkit/references/module-design/examples/combat-scene.md)填写。冻结时校验以下字段，实际规则是否充分由执行者结合原需求判断。

- `basis` 说明已确认来源或推导与推荐依据，`boundary` 写明关键边界及处理结果，`feedback` 写清使用者如何得知结果、下一步能做什么。均为非空文本。
- `impacts` 为非空数组，沿用属性影响的 `{kind,id,effect}` 结构。每个使用该机制的流程至少命中一个本地 `state`、`step`、`transition` 或 `progress`，共用目标可以复用；适用时追加关联要素、机制及已登记的 `dependency`。用目标条目的验收和命令核对效果。
- 有数值决定时登记非空 `parameters`，每项有机制内唯一 `id`、单位 `unit`、取值依据 `rationale`，并在有限数值 `value` 和文本公式 `formula` 之间选一。派生值或已有配置用公式引用来源，避免复制可变初值。没有数值时省略该数组。

绑定生产总范围时，`transition` 两端必须与总范围中的定义一致，每个流程覆盖其业务步骤的适用状态，已有业务路径保留本对象的步骤顺序及回环。跨对象流程可在 `stateIds` 和 `initialStateIds` 引用总范围中其他对象的边界状态。本对象状态登记为本地 `state` 条目，边界状态由其对应对象负责设计和验收。

方案的 `rules.flows` 登记本轮实际流程，每个流程记录 `id`、`functionIds`、`stateIds`、`initialStateIds`、`stepIds`、`transitionIds`、`progressIds` 和 `combinationIds`，关联本轮机制、初始状态、可达状态、转换、进度及适用组合。流程之间可以复用相同条目；没有适用条目的数组保留为空。动态系统记录可达状态类别、生成规则及边界，使用同一规则表达多个实例。

`rules.combinations` 登记流程中机制组合的适用触发及裁决，每条记录 `id`、`functionIds`、`trigger`、`resolution` 以及指向该流程内 V1 条目的 `verification: {kind,id}`。逐对核对同一流程的机制是否能同时生效，以及结果、互斥、相互独立或优先级。若流程含三个及以上机制，`simultaneousGroups` 列出会共同触发的机制 ID 组，每组引用覆盖整体裁决的组合规则；已确认无此类组合时用空数组。单机制流程的组合清单可为空。正常、异常、暂停恢复、数据归属和玩家感知按实际需求归入流程、规则与可验证预期。

对照本轮玩法、内容、配置和产品资料补齐上述内容，按[模块核心定稿](../../app-creator-workflow/references/workflow.md#module-core-decisions)在冻结前完成适用体验审查及关键假设验证。`rules.openQuestions` 记录仍影响制作、实现或验收的核心取舍，按既有 grilling 或单项变更流程向用户追问。将答复写回方案，关闭未决核心问题后记录 F0、F1 并进入 V2。3D 世界默认直接制作正式场景，按[空间风险](world3d-scenes.md#spatial-risk)选择关键组件验证或局部、分区、完整灰模。2D 使用正式工程、平面布局与功能用例。控制器检查引用、覆盖和结构，规则含义及产品来源由执行者结合项目事实核对。

## V2 生成并确认模块稿

V2 出稿前回读 V1 的体验结论和表现约束。若发现影响核心方案的遗漏，按现有变更路径返回受影响的 V1 范围。已接受的表现建议随模块稿交接。

游戏模块按[正式玩法稿要求](../../app-creator-workflow/references/workflow.md#gameplay-module-design)独立设计。阶段 4 的全局稿仅作美术参考，即使场景相同也不继承布局、实例摆放或选稿确认。缺少具体视觉要求时，按[游戏设计默认推荐稿](../../app-creator-workflow/references/workflow.md#game-recommended-design)给出一套覆盖全部适用状态和视图的设计。

出稿前在现有 `designSummary` 和状态草图中说明各要素如何支撑操作与反馈，区分固定结构、模板和程序化内容。列出适用的生成条件、数量与位置范围、避让和边界表现。正式稿送审时标明各图对应的状态及样例条件。工坊回填、正式稿审阅和 V2 冻结按路径与 SHA-256 拦截已绑定全局候选原稿及相同内容的副本。稿件的玩法覆盖、构图和生成规则由执行者核对并交用户审阅。

**先做状态草图。** 只读已冻结的 V1 模块方案，逐个状态列出操作、信息、反馈和切换条件，推导区域与相对位置。在 `designSummary` 说明关键区域的功能依据与变化。不得用设计稿、全局场景图、角色图、旧稿或原型截图反推草图。草图计划不填 `globalVisualBaselineRef`，不嵌入图片、设计文件、底图或其他来源字段。调用 `show_app_workshop`（`review: "v2_sketch_review"`） 登记本轮草图。`referenceNotes` 只记录文字规则，不能用参考图决定布局，供用户直接使用本地结果或选择[联网补充参考](visual-reference-research.md)。按[多状态设计复用](../../app-creator-workflow/references/workflow.md#state-design-reuse)组织主体与差异，多状态时逐项核对并统一提交整张卡片。单状态点击「使用本地参考继续」后沿用原有出稿检查。显示实体及属性用于方案交接。业务规则或数据实体变化时返回 V1。通过出稿检查后，正式稿才应用全局基线的风格规则。出稿后用 `show_app_workshop`（`review: "stage5_review"`） 的 `formal-design` 卡片确认实际视觉稿。

多状态正式模块在出新视觉稿前用 `visual.displayPlanReviewRef: {path,sha256}` 绑定人工审阅记录。记录沿用 [human-review](../schemas/human-review.schema.json) 的 `schemaVersion`、`workItemId`、`objectId`、`stage: "V2"`、`purpose: "display-plan"`、`decision: "APPROVED"`、真实 `userMessageRef`、文字方案 JSON 路径 `targetRef` 和文件摘要 `targetSha256`。文字方案填写 `schemaVersion: "1.0"`、`workItemId`、`objectId`、`modulePlanRef`、`designSummary`，用 `entities: [{id,name,fields:[{id,name,type,meaning}]}]` 列出生产所需的显示定义。确无显示实体时填写空数组和 `noDisplayEntitiesReason`。出稿前运行 `check-visual-draft --work-item <路径>`，必要时指定 `--repo`。多状态正式稿清单的 `displayPlanReviewRef` 引用出稿时依据的确认。

草图卡把多个显示状态中说明和位置相同的数字标签放在公共网格，其余标签放在当前状态的网格。修改或删除用编号对应的网格卡登记并统一提交。回写时依据目标稿的标签标识更新受影响区域，修改只替换 `label`，删除设置 `showLabel: false` 并保留区域坐标。

<a id="v2-state-variants"></a>

**主体与变体。** 草图在同一文字方案 JSON 的 `sketches` 数组中登记。每张填写 `{id,name,stateId,state,regions:[{label,x,y,width,height}]}`，可用 `viewport: {width,height}` 指定目标视口比例。`x`、`y` 从画布左上角起算，四个数字均以画布百分比表示，区域须完全位于画布内。

共用布局时，在主体草图上追加 `variants: [{stateId,state,difference,recoveryRequirement?}]`。每项 `difference` 必填，写清触发条件、变化的组件、输入限制、反馈和退出或恢复方式，不重复登记区域。例如待机稿的 `variants` 可填写 `[{"stateId":"loading","state":"加载中","difference":"点击开始后，原按钮显示加载进度并禁用，加载完成进入关卡。"}]`。仅明确设计的工程故障恢复操作需要在对应状态填写 `recoveryRequirement`，沿用 V1 的需求原文核对规则。

主体和变体的 `stateId` 都必须逐字匹配当前 V1 方案 `entries` 中 `kind: "state"` 的 `id`，不能用草图名、步骤或稿件 ID 代替。每张草图内主体和各变体的 `stateId` 互不重复。同一状态有多个视图时，可跨草图沿用同一 `stateId`。

每个显示标签 `state` 只对应一个 `stateId`，同一可见状态有多张草图时沿用同一标签。按全部主体和变体中不同的 `state` 标签数判断多状态。即使只有一张草图，或多个可见状态共用同一 `stateId`，只要有多个标签就必须确认整卡并绑定 `displayPlanReviewRef`。

卡片工具接收当前工作目录内的相对路径 `workItemPath` 和 `planPath`，登记 `visual.displayPlanDraftRef` 和 `visual.displayPlanDraftRevision`。出稿以 `check-visual-draft` 的检查结果为准。

二维草图的主体和变体合计覆盖本模块 V1 的全部 `state` 条目。`world-3d` 场景只登记适用的场景视角、HUD 或二维内容草图，其余状态通过空间合同和正式稿清单逐项核对。只交付空间规格时沿用无图空间合同。已有阶段 5 模块正式稿可按原范围规则提前登记复用，进入 V3 前将适用的复用稿与当前确认绑定。

V2 展示 V1 已确认的当前模块全部适用要素和必要状态，用于用户确认及 V3 拆解交接。全局视觉方向沿用第 4 阶段的冻结基线。跨模块内容只引用当前交互、状态或布局所需的宿主上下文；同一场景含多个模块时，按当前模块的范围确认稿件。

`modulePlanRef` 提供 V1 的功能和覆盖依据。出稿按[正式出稿输入](../../app-creator-workflow/references/workflow.md#v2-design-inputs)独立设计，V1 草稿、线框、原型截图和临时视觉规则不得用作 V2 参考或底稿。3D 空间规格及适用的灰模验证结果按场景合同提供已确认的空间与功能约束。生成或改稿前，由执行者[自行回答四个出稿问题](../../app-creator-workflow/references/workflow.md#v2-design-brief)。

出稿或实施前发现方案无法从已确认依据中明确时，执行[模块设计方案决策](../../app-creator-workflow/references/workflow.md#module-design-decision)，待用户选择调研或人工调整并明确方案后再推进受影响的设计。变更沿用 V1、V2 和现有用户确认记录。

若 V1 的一次 grilling 已登记 `module-design` 问题，继续使用原有 `grillingRef` 及其决定、方案和确认引用完成记录。V2–V5 新发现的问题通过已有变更或人工确认流程记录具体决定，不重新发起 grilling；未决定的影响范围保持阻断，独立工作继续。

`visual.moduleDesignRef` 指向带摘要的设计清单，清单记录 `schemaVersion: "1.0"`、`workItemId`、`modulePlanRef`、`baselineRef` 和 `entries`。V1 `entries` 的全部要素、机制、状态、步骤、转换及进度沿用原有 `kind` 和 `id`。`rules.flows` 的每项用 `kind: "flow"` 和该流程的 `id` 登记，步骤及其顺序沿用冻结的 V1 方案。每项绑定已确认的 `targetRef: {path,sha256}`，同一份稿可以对应多项。Figma 图片路线还用 `designRef` 引用对应的可编辑节点快照。同一条目需要多张稿时，用 `additionalTargets` 数组登记其余目标的 `targetRef` 及适用的 `designRef`。逐张草图核对主体与全部变体对应的状态条目。各条目可以有独立目标，但在主目标和附加目标中必须共同指向至少一份已确认的实际稿。V2 图片目标覆盖当前模块全部二维元素和必要状态，单张不能清楚容纳时拆分多张。3D 世界按[场景设计合同](world3d-scenes.md#world-camera-designs)使用空间、方向和适用状态规格，`worldViews` 按需登记。

`visual.moduleDesignReviewRef` 指向用户确认的记录，字段为 `schemaVersion: "1.0"`、`workItemId`、`stage: "V2"`、`decision: "approved"`、真实 `userMessageRef` 和与清单一致的 `subjectRef: {path,sha256}`。连续进度可用关键帧和变化规则表达，重复表现可引用共享规格。控制器进入 V3 前逐项核对冻结方案和已确认稿件，遗漏、重复、越界或未登记用途的目标均阻断推进。通过后固定 V2 快照，V3–V5 核对同一版本。设计表达及实际预览由用户人工核对。

## 实现、验收与返工

游戏以[正式方案](../../app-creator-workflow/references/workflow.md#game-module-implementation)确定本批实现和验收范围。V2 稿中的样例只用于对应画面的视觉交接，不能限制关卡范围、动态装配和玩法行为。

需要拆解和布局的 V3 目标使用[全局工坊内的两个顺序审阅步骤](stage5-review-cards.md#v3-layout-review)。先确认编号拆解，再从已确认的版本生成布局送审。父子关系、停靠和尺寸改动先由布局卡片登记，再更新相应工件；影响已确认拆解事实的改动按原门禁重新确认受影响部分。

按[初始布局只写入一次](../../app-domain-toolkit/references/editor-display-authoring.md#layout-script-stop-after-v4)逐目标检查初始化记录。首次写入并保存回读后，该目标立即停用布局写入脚本。V4 验收时复核重复执行会跳过写入、自动调用已解除；V5 和返工均在正式布局源中增量修改。

V3 拆解 V2 确认的稿件，V4 准备资源、接口、共享组件与适用的风险验证。当前视觉单位及状态的图片与应显示文字按批接入正式目标源并保存，逐批核对同次采集的实际文字和图片消费者。V5 完整实现本轮功能，用 V1 的 `requirementId` 和 `command` 将每项验收关联到当前实施包的需求、验证单元与真实执行输出。通过后固定执行证据摘要，以便第 7 阶段复核来源及正式组合的跨模块状态与端到端路径。

Unity、Cocos、Phaser、Three.js、Flutter、Expo 和 ESP32 的 V4 资源评审以 `textRestorationRef: {path, sha256}` 冻结同一份完整原生采集报告。该报告保留各栈规定的工作项、候选、状态、采集批次及文字读数，并记录 `formalIntegration: {entryRef: {path, sha256}, images: [{assetId, outputRef: {path, sha256}, componentPath}]}`。`entryRef` 指向已保存的当前正式场景、页面或组件源，Unity 与 V3 布局计划 `scenePath` 一致，Expo 和 ESP32 与当前正式布局 `layout.sourcePath` 一致，Flutter 与已登记 `implementationEvidence` 的正式源码引用一致，Cocos、Phaser 和 Three.js 使用正式场景、Prefab 或 TypeScript/JavaScript 场景或显示层入口。临时演示、证据目录和未保存状态不能充当正式目标源。`images` 逐项绑定资源评审的图片 `assetId` 和 `output`，并记录该目标中同次采集的实际消费者组件路径；纯原生实现填写空数组。V4 核对源文件和图片实际内容及摘要，V5 保留冻结的 V4 报告并独立采集正式运行证据，V4 之后正式源可继续演进。

含应显示文字的 Cocos、Phaser 和 Three.js 视觉单位在 V3 通过 `layoutSpecRef` 冻结 `formalTarget: {entryPath, rootComponentPath}`，分别填写正式入口文件和目标的原生组件根。V4 的 `formalIntegration.entryRef.path` 与 `rootComponentPath` 须匹配，采集时保留根下的图片消费者和文字组件路径。此类视觉单位通过 `app-workflow` 完成 V4 正式图文接入验收。独立素材命令可按[跨栈 V4 验收合同](visual-v4-acceptance.md)绑定当前工作项和目标。用户授权复核历史生图或已确认文字试装时，资源评审引用共用决议及各栈实际采集证据。V3 的原始参考事实保留，V5 独立采集正式运行证据。

同一工作项的所有正式设计稿须在 V3 完成相应交接后才能进入 V4。世界搭建交给对应维度的关卡设计师。纯场景按[场景整体交接](stage5-review-cards.md#v3-decomposition-review)确认，有界面时仅拆解界面。图片场景和常驻 HUD 沿用各视觉目标自身的确认链。单目标路线的附加稿、三维场景单独出稿且未纳入 HUD 的二维内容，以及多稿 Figma 路线的每张稿，在 `visual.supplementalDecompositionReviews` 登记各自的 `{path,sha256}` 确认引用。记录采用 [human-review](../templates/human-review.json)，使用当前工作项、对象、候选和适用宿主身份，`stage` 为 `V3`、`purpose` 为 `decomposition`，`referenceTarget` 绑定该张 V2 确认稿，`targetRef` 和 `targetSha256` 绑定用户确认的拆解材料。Figma 还需以 `figmaDesignRef` 指明对应的可编辑稿，并引用当前原生拆解交接。三维机位预览与空间规格沿三维场景合同校验。

V3 在原拆解记录落实[动画清单](../../app-domain-toolkit/references/frame-animation-execution.md#v3-animation-inventory)，将需要动画的对象与冻结的状态、事件和正式消费者对应。二维采用帧动画，每个动作从[生图和视频抽帧](../../app-domain-toolkit/references/frame-animation-execution.md#source-route-selection)中二选一。V4 按确认的来源制作，采样和正式播放最高 24 FPS。

业务规则有实质歧义时通过具体变更和必要的用户决定更新 V1，再回到 V2。模块稿变更走 `RETURN` 的 `visual:V2` 并重新确认。全局方向变更先更新第 4 阶段，再复核受影响的模块。

## 视觉工作项字段

提交阶段变更使用 `visual-stage --work-item <工作项路径> --to <阶段>`。复用使用 `reuse-visual --work-item <新工作项路径> --source-work-item <来源路径> --impact <implementation|layout|assets|target> --reason <事实说明>`；累计生产的图片场景按[多目标记录](multi-target-visual.md)指定 `--target-ids`。

- `visual.functionDependencies` → 按行为范围引用同项目同栈的非视觉功能工作项及其实际通过的证据；详见[功能范围与跨对象依赖](function-dependencies.md)。V1 记录依赖方案，V5 验证真实功能来源及模块组合，已实现的共享功能可明确复用。
- PAGE 和 DISPLAY_LAYER 的 `visual.domainEvidenceRef` → 当前 V2–V5 阶段的实际领域输入；具体合同及技术栈适用性见[单目标领域合同](single-target-domain.md)。
- `globalVisualBaselineRef` → 用 `{path,sha256}` 冻结方向及真实选择。非游戏 App 使用 [figma-app-baseline 模板](../templates/figma-app-baseline.json)，默认一张代表页效果图，用户确认后重建可编辑 Figma；用户明确要求比较时按其数量制作实质不同的方向，并允许明确组合及有效局部复用，每项绑定冻结原图、来源与真实选稿依据；选中目标再关联重建节点。游戏图片路线使用 [global-visual-baseline 模板](../templates/global-visual-baseline.json)，登记三张草图及实际选中稿的五项人工判断；world-3d 使用[无图方向模板](../templates/world3d-visual-baseline.json)。选择绑定真实用户消息，结构或工具成功不能生成视觉 PASS。
- `visual.targets` → 二维世界及游戏 UI 的完整图片目标与累计覆盖，继续原领域合同；world-3d 改用其场景合同。PAGE／DISPLAY_LAYER 使用 `visual.reviews`；Figma 领域封套以 `figmaDesignRef` 冻结 fileKey、nodeId、状态、视口、结构与预览，V3 的 `figmaHandoffRef` 将节点属性实际对照原生规格。同稿状态可用 V2 `approvedTargetRefs` 精确覆盖已确认源图。同一工作项的多稿须全部完成[拆解确认](version-visual-gate.md#实现验收与返工)才可进入 V4，Figma 多稿可共用同一交接。V4/V5 仍验当前原生资源和运行材料，样本不提升为整页通过。摘要不证明用户身份或视觉质量。
- 目标清单、确认链、各栈领域证据和逐视图运行记录的具体字段见[场景多目标记录](multi-target-visual.md)。
- `assetReviewRef` → PAGE/DISPLAY_LAYER 的 V4 已导入素材、技术报告和同一候选的人工结果；图片 SCENE 在各视觉目标下分别绑定素材评审，world-3d 在工作项根绑定模型评审。素材评审及图片场景 `integrationEvidenceRef` 均记录 `{path,sha256}`，重验文件内容；确认身份仍以真实用户消息为准。AI 位图记录生成来源及去 AI 味审阅；控制器只检查记录和文件，不自动判断图像是否有 AI 味。原生 UI 可以记录真实组件源码与组件检查。V4 将当前视觉单位和状态的文字及图片同批接入正式目标源并保存，资源评审以 `textRestorationRef: {path, sha256}` 冻结同次原生读数及正式接入身份，字段见[阶段门禁](version-visual-gate.md#实现验收与返工)。

原图片及 Figma 路线在当前 V1 方案确认后，可用 `reuse-visual` 校验来源并引用未变化的基线和 V2/V3 确认；同项目、技术栈、对象、候选及显示层宿主必须匹配。新增或变化的模块设计在 V2 补齐并确认，V3 引用同一确认版本，当前 V4/V5 和工程证据独立产生。完整规则见[统一流程](../../app-creator-workflow/references/workflow.md#视觉确认的增量复用)。

Unity 可见对象 V5 另读取[公共美术验收](art-experience-acceptance.md)，通过公共 Manifest 条目逐目标引用真实记录；其他栈不新增强制任务。
