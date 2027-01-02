# 全局视觉与模块阶段门禁

以下描述首次交付。[日常增改](change-impact.md#module-change)使用同一套工程校验，自动登记不涉及游戏体验的非视觉增量，不重复确认未变化的方案或实体。V1 按 [F 功能与依赖](../../app-creator-workflow/references/decision-f.md)确认方案，V2 按 [G 视觉与制作](../../app-creator-workflow/references/decision-g.md)交付设计稿，用户确认后自主生产，V3 自主实现与验证，V4 按实际体验修改并由用户定稿。

所有正式 `PAGE`、`SCENE`、`DISPLAY_LAYER` 和标准无显示 `MODULE` 共用 V1–V4，按实际对象执行适用专项。新增或修改正式显示物体须先出设计稿并确认，局部工作可沿用未变部分。游戏 V1 灰盒占位和试玩调整无需出稿，纯美术改稿不影响灰盒确认。绑定[生产总范围](../schemas/production-scope.schema.json)时，用 `versionVisual.workItemPaths` 登记第 7 阶段必须纳入的正式来源。各模块按自身批次推进。

## 判定本批范围

各栈新建、增改、复用、恢复、送审或引用上游时，都从已确认需求、本批路径、正式源及实际消费者重新核对范围。先列业务入口、状态变化和可观察结果，再沿宿主、调用与资源依赖定位对象。对照方案、分组和工程交付，反查漏项、错分和串用。名称、工作项类型、豁免理由、勾选结果或已有通过记录均不能单独决定适用范围。

- 纯后台调用按真实服务或数据路径验证。若同批改变了客户端的显示、输入或反馈，另核对实际显示对象及其宿主。不得把已有显示职责降为纯逻辑、轻量修复或设计提案。
- 基础工程、集成、整体验收和发布按各自合同核对真实来源及影响范围，不为其虚构模块阶段。已完成的上游仍要能追溯原方案、分组、执行结果和适用确认，缺口按[只读诊断与修复](task-details.md#integrity)处理。

## 视觉路由与初始化

游戏场景、App 页面和独立显示层各自建立 Work Item。第 4 阶段冻结全局方向，第 5 阶段各模块先完成 V0，正式实现再按 V1–V4 完成对象闭环。多个 `PAGE` 按[多页面推进顺序](../../app-domain-toolkit/references/incremental-production.md#多页面推进顺序)选代表页、复用共享部分并按依赖独立推进。实施包批次门禁约束包内单元。

游戏世界 `SCENE` 默认 `world-2d`，纯界面用 `--design-route game-ui`。独立的 `--mount-layer hud` 自动使用 `game-ui`，不重复装配关卡。三维空间按[三维机位设计路线](world3d-scenes.md)用 `--design-route world-3d`，只适用于五游戏栈 SCENE。V1 保留空间、玩法、进度与风险要求，常驻 HUD 和场景分组，世界模型不建界面节点。按需关联[样本依赖](implementation-execution.md#sample-dependencies)。

`init` 创建 Work Item，并在首次适用的视觉初始化固定项目图片路线。设计稿默认使用预检通过的 Codex，预检失败时在初始化选择 `--design-image-method host-tool` 或 `prompt-handoff`。正式 2D 静态单图默认 `--formal-image-method per-asset`，在 V2 按素材选型，统一选用 SVG 或直接生图时分别使用 `svg-to-png` 或 `direct-image-generation`。后续工作项通过 `imageRoutesRef` 继承，使用 `status` 查看冻结值。详见[图片路线初始化](../../app-asset-workflow/references/image-generation.md)。正式 PAGE／SCENE／DISPLAY_LAYER 绑定已确认的第 4 阶段全局视觉基线和 V1 模块方案；无视觉生产的局部工程任务使用非视觉工作项。

Flutter、Expo 默认使用 `figma-app` 路线。复用已确认方向与适用的原生结构，有 Figma 来源时按实际节点及结构交接。正式实现以独立效果图或正式节点导出图建立完整视觉依据，外部写入须明确授权。

3D 世界须先确认覆盖本轮范围的机位设计稿。使用 `init --design-route world-3d --type SCENE`，不支持仅设计提案冒充运行，也不自动迁移已有图片工作项。完整字段见[场景 Schema](../schemas/world3d-scene.schema.json)，阶段资料由现有记录维护，不由 `run` 生成批准。

## 第 4 阶段冻结全局视觉

按[字体角色与组件样式](../../app-domain-toolkit/references/ui-copy-principles.md#typography-roles)确定文字层级、字体搭配、状态与语言变体。涉及自定义字体时按[字体制作与阶段交接](../../app-asset-workflow/references/font-production.md#阶段交接)沿用阶段 2 语言清单，明确各语言字形、动态文本回退及首包预算。V1 登记消费者，V2 冻结用途与样式并制作，V3 核对实际绑定、样式和切换，V4 由用户检查最长译文与排版。

定义方向和制作代表稿前，执行[产品调研与美术设定参考](../../app-creator-workflow/references/professional-conventions.md#product-market-research)，将查证或有效复用的产品参考转成当前视觉 brief 的设计依据。

游戏和有显示界面的非游戏 App 用各自的[全局视觉审阅卡片](stage4-style-review.md)展示已有调研与推荐方向。游戏由用户确认画法或提交修改意见，随后出三张草图探索配色、光影和氛围。非游戏 App 由 AI 根据 PRD、目标用户、竞品调研和核心任务推荐一套视觉风格与界面策略，说明依据，交用户确认或填写修改意见。资料不齐时可先展示缺口，用户可补本地资料或主动选择[联网补充参考](visual-reference-research.md)。调研完整且用户确认后执行 `check-global-visual-draft`，依据实际确认内容出稿。App 按[代表页草图与角色设定](stage4-style-review.md#app-style-sketches)提交三张完整代表页，从选中稿确定配色、光影和氛围。

游戏按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)先确认画法，再交三张探索不同配色、光影与氛围的草图并修订。在完整合成稿确认时核对五项视觉质量，以确认稿、三层风格规格和两套提示词示例交接 V2。

所有图形界面遵循[基线确认规则](stage4-style-review.md#选稿与基线确认)。在专项卡完成 UI 三选一，根据已签选择和原图单独制作并确认[公共 UI 规范](global-ui-standards.md)，与适用的提前角色决定齐备后再提交完整合成稿。用户确认合成稿后方可冻结基线。纯三维世界的空间依据不能代替界面确认。确无 UI 时在专项写 `uiOmittedReason`，省略 UI 比选和规范卡。

图片、Figma 和三维世界基线都须用 `visualResearchRef: {path}` 绑定[调研清单](../templates/visual-research.json)。`projectId` 和 `stack` 与当前基线相同，`productResearch` 提供 `market`、`competitor`、`audience` 的来源和结论，`artReferences` 逐项记录来源、设计观察及当前适用依据。每项来源提供公开 `url` 或冻结的 `fileRef: {path}`。控制器在绑定基线的阶段迁移和基础视觉冻结清单校验时核对这些材料。当前项目和技术栈下仍适用的冻结清单可以直接复用。仅部分来源适用时，将这些来源纳入本次清单并说明适用依据。执行者负责核对公开链接内容和实际适用性。

已冻结的基线若缺少 `visualResearchRef`，可在同目录补充 `<基线文件名>.research-supplement.json`，例如 `goods-sorting-b.json` 对应 `goods-sorting-b.research-supplement.json`。补充记录使用 `schemaVersion: "1.0"`，以 `baselineRef: {path}` 绑定原基线，以 `visualResearchRef: {path}` 绑定调研清单，原基线保持冻结。控制器校验两条文件身份，并将补充记录、调研清单及其本地 `fileRef` 来源纳入只读输入写保护。调研清单如声明 `basisRef: {path}`，其规范化路径须与当前基线一致。基线自身已声明 `visualResearchRef` 时，以该引用为准。

仅设计的 Figma 提案在选稿前用 `visual.visualResearchRef` 绑定同样的调研清单，也可以沿用已绑定的有效全局基线。提案尚未绑定基线时，控制器仍会校验调研清单所声明的 `basisRef` 的文件身份。进入 V2 及执行受保护的 Figma 写入前都要核对调研。

从零游戏和有正式显示界面的标准基础工程先取得视觉确认，再冻结阶段 4 实施计划。其 `foundationVisualRef: {path}` 指向 JSON，字段为 `schemaVersion: "1.0"`、`projectId`、`stack`、`foundationWorkItemPath`、完整画面批准决定 `baselineDecisionRef: {path}` 及 `baselines`。各基线记录 `{route,ref:{path}}`。路线取 `image`、`figma-app` 或 `world-3d`，直接 Figma 条目保留已获授权的 `designSource`。各路线使用既有基线合同，记录用户对代表稿及全局方向的确认，并将清单的准确路径纳入基础工程的 `systemCoverage.modules[].designRefs`。正式模块绑定同一个 `foundationVisualRef` 和当前路线对应的 `globalVisualBaselineRef`。纯服务端和无显示对象的设备无需视觉确认。

全局视觉确定后，阶段 4 继续按[加载显示任务拆解与交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析实际场景，分别确认场景内等待层和跳转加载进度页的设计稿。等待层默认透明，结合实际宿主审阅。跳转稿展示含独立背景的完整画面，确认后默认用全局全屏组件分层适配，保留全屏输入隔离。实施包的适用模块通过 `designRefs` 关联稿件和确认依据，再实现服务及对应视图。全局方向确认不代替具体稿件确认。后续模块接入已有组件，只对变化部分重审。

阶段 5 的用户选稿、确认和修改意见统一使用[工坊审阅卡片](stage5-review-cards.md)。

## V1 确认方案

送审、确认和冻结均从方案原件与工作项核对本批范围。冻结对象、宿主和显示路线，逐条保留业务标识、对应需求与命令、适用状态和转换端点，连同流程顺序、影响与反馈、跨模块依赖和适用的输入、控件、点位与资源归属归档。已绑定总范围时同时核对本批对象、步骤、路径和前置批次。后续追加独立批次不扩大本次确认。按[审阅复用规则](review-reuse.md)区分普通改稿和范围变化。

游戏场景、首关和新增内容批次按[灰盒试玩与跳过确认](game-graybox.md)处理。默认提供与已确认首版功能范围一致的完整可玩版本。可先协同完成多模块集成，无需逐模块人工批准。按清单自动测试、实际运行并补齐复验 100% 适用项后提交原卡。用户实际试玩确认或明确同意跳过后才能进入正式美术和后续扩展。普通批准与自动冻结增量不能代替该决定。

阶段 5 各模块必须核对同版项目依据，登记[本批模块需求分析](requirement-exploration.md)，处理适用范围内的未决建议并完成 [V0 生产分析](content-production.md#v0-生产分析卡)。正式模块在 V1 送审和冻结前完成，设计提案在进入 V2 前完成，轻量模块在冻结实施包前完成。视觉和无视觉方案都在 JSON 顶层记录 `productionAnalysis`，专项评分使用 `productionAnalysisQuality`。生产分析自动检查，无需另行审批。

草案完成后、首次送审前，结合六轮反查做一次[内部自检](../../app-domain-toolkit/references/module-design/design-completeness.md#送审前自检)。将必要修正和验收结果写回原方案，再去重送审。可选优化与本批承诺分开，不增加用户确认步骤。

每个模块在确定显示需求和接口前，依据本版已确认的盈利模式[设计触发点和盈利功能点](../../app-creator-workflow/references/domain-production.md#feature-monetization-impact)。在原 `module-plan` 卡说明取舍。适用时把触发事件、资格与抑制条件、操作、收益及回退写入功能与状态条目，沿 `requirementId` 关联验收，核对同一场景下触发与不触发的结果。只有间接影响时标明依赖和回归范围，无合适机会时保留正常路径。

所有可见模块执行[最小充分信息表达](../../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)，按状态用 `controls` 连接同名要素、`semantic`、`presentation` 和独立 `accessibleName`。商业化模块按[盈利评估和点位模板](monetization-placements.md)填 `monetizationAssessment`，没有点位也说明原因。采用项关联 `placements`，沿用产品决定中的渠道和接入状态。无界面服务只交接调用、资格、结果、恢复及用例。无商业化不新增商业入口。

先按[模块深度设计](../../app-domain-toolkit/references/module-design/overview.md)完成[冻结前反查](../../app-domain-toolkit/references/module-design/design-completeness.md)。标准无视觉 `MODULE` 在 `modulePlanRef` 绑定 `{schemaVersion:"1.0",workItemId,entries,productionAnalysis}`。条目记录 `id`、`kind`（至少一个 `function`，按需补 `state`、`step` 或 `transition`）、`requirementId` 和 `command`，列明调用、输入、结果和恢复行为。下述显示合同适用于视觉对象。

执行者先按[阶段 5 模块方案拆解](../../app-creator-workflow/references/workflow.md#module-composition)明确当前对象及变体的组成。将确定的复用方式、可替换部分和例外写入相关条目的 `description`，将可观察的组合结果写入 `acceptance`，跨模块前置归入 `dependencies`。制作时共用模型或部件只影响资源交接；涉及运行时机制同时生效及裁决时，才写入下述 `rules.combinations`。送审前完成[语义去重与增量确认](../../app-creator-workflow/references/workflow.md#v1-review-deduplication)，同步合并后的引用，完整方案继续通过现有覆盖和冻结检查。

拆解业务行为时，将模块职责、公开入口、输入输出与依赖方向写入相关条目。反推数据层后，用正常路径和关键失败路径核对权威状态写入者、失败恢复责任及可观察结果，把公开验收入口和预期写回同一方案的 `acceptance` 和 `command`。仍影响交付的取舍沿用 `rules.openQuestions`。

按[V1 模块技术方案](../../app-creator-workflow/references/workflow.md#v1-module-technical-plan)在同一份方案确定场景或页面各部分的构建方式、配置及变体、复用模块及宿主契约、适用的游戏运行规则。已确认的共用方案以来源为准，消费者写明依赖和本模块差异。将适用决定写入相关 `entries` 的 `description`，将跨模块前置写入 `dependencies`，用已有 `acceptance`、`requirementId` 和 `command` 关联可观察结果与 V3 的验证。执行者在冻结前核对这些决定能否支撑出稿、制作及验收，并在首次交付时通过 `module-plan` 卡确认。后续已明确的增量直接登记。技术取舍仍待用户决定时沿用 `rules.openQuestions`，依赖范围暂停，独立工作继续。

纯数据扩关使用[增量说明](level-batches.md)。其余模块将标注完整流程并展示当前模块全部适用要素的[模块设计图](stage5-review-cards.md#v1-module-design-diagram)放在 `module-plan` 卡首项，与方案同轮送审。调整模块范围、流程或要素时一并修订设计图。

按[数据容器与平台输入](ui-data-input.md)确定数据生成的 UI、HUD 如何呈现，按设备选择主操作。V1 标记集合与输入目标，V2 按组交付容器、模板和操作归属，V3 沿用运行观察，V4 合并确认。

游戏[首个正式模块](../../app-creator-workflow/references/workflow.md#game-app-first-module)直接依据 GDD 和阶段 2 试玩结论确认首版完整局内方案。进入 V2 按现有方案、空间和适用的风险验证要求检查，无需另交简化版或再次确认玩法方向。缺少具体设计要求时，按[游戏设计默认推荐稿](../../app-creator-workflow/references/workflow.md#game-recommended-design)提出一套可审阅的方案。

闯关游戏首模块沿用 V1–V4。V1 规划首关和扩展方式，后续关卡验收首批后逐批确定。V2 用代表稿及变化规则覆盖本批全部适用要素和可达状态，无需按关数重复出稿。V2 以显示组的 `targetIds` 关联场景目标，以 `data` 组交接配置或生成参数。V2 只生产首关及所需共用能力，V3 从正式入口验证首关和装配方式。首关所有必要场景完成 V4 人工验收并归档后，后续按[关卡批次规则](level-batches.md)制作。整版视觉来源清单不放宽此条件。仅在已验收机制、场景、资源和组合规则内扩充数据时，可由非视觉 `MODULE` 绑定生产批次，复用有效确认并验证实际运行。新增机制、视觉或资源按影响范围完成相应阶段，不以数据批次绕过验收。

本批新增或变化的可见交互，按[V1 显示需求确认](../../app-creator-workflow/references/workflow.md#v1-display-requirements)审阅同一显示对象的多状态文字草图，单状态需求直接登记。将真实答复和已定需求写回现有方案，未确认的显示需求保留在 `rules.openQuestions`，确认后再定稿依赖的数据及显示方案。V2 使用方案中已确认的状态、信息、操作和行为约束。

游戏世界 `SCENE` 在 V1 完成或核实复用本批[正式场景与关卡方案](../../app-domain-toolkit/references/game-design-exploration.md#v1-scene-design-task)。控制器在可继续的 V1 工作项响应中提供 `next` 和 `metadata.sceneDesignTask`，其中记录 `stage`、`workItemId`、`objectId` 与 `designRoute`。将场景关系、关卡规则、可玩条件、生成方式和验收落实到当前模块计划，随原方案确认和冻结。

<a id="game-recovery-requirement"></a>

游戏 V1 状态登记和 V2 草图共用[可见状态判定](../../app-creator-workflow/references/workflow.md#game-visible-states)。先核对正常游戏中实际存在的触发条件，再登记 `rules.flows` 并确定显示状态数。工程故障默认只写入相关功能的工程验收。重试能力本身不能证明需要玩家操作。重置、迁移或复用时重新核对生产范围和模块方案，先修正受影响的状态、步骤、转换、路径与覆盖引用，再送审。

控制器核对状态图的连通性，并拦截状态说明、转换触发条件、审阅标题和草图中常见的工程故障表述。执行者仍须核对语义和实际可达性，不能用改名绕过。若产品明确设计了玩家恢复操作，在对应的 V1 条目、审阅项或 V2 草图上填写 `recoveryRequirement`，逐字引用包含该故障和恢复操作的需求句子，例如「存档损坏时，玩家可选择备份恢复进度」。控制器从当前阶段 2 的 GDD 核对原文，独立增量任务从本轮计划的 `systemCoverage.requirementsRef` 核对。正常加载、战败重试和业务重连无需填写。

`visual.modulePlanRef` 指向方案 JSON，记录 `schemaVersion: "1.0"`、`workItemId`、`objectId`、非空 `purpose`（模块目的）、`dependencies`（无外部依赖时为空数组）和 `entries`。显示层还登记 `hostId`。每项填写 `kind`、`id`、`description`、`acceptance`、`requirementId` 和在 V3 运行的 `command`。

按[V1 数据实体审阅](../../app-creator-workflow/references/module-entity-review.md)交用户审阅 `dataLayer.records`。一张模块审阅卡片按标签展示全部实体，用户分别提交属性新增、修改、删除。有修改时返回详细设计，调整受影响的方案并在原卡片刷新。没有待处理请求时，用户点击「统一确认」，插件在同一次操作中确认当前实体并封存，随后通知当前对话继续。有实体登记时，冻结前的 `entityReview` 须绑定 `schemaVersion: "1.0"`、`workItemId` 与 `objectId`，并保存 `confirmations` 和 `requests`。确认项用 `key`、`decisionRef` 绑定数据实体、当前定义和真实用户决定。`finalizationDecisionRef`、`finalizedAt` 分别记录最终确认和时间，供 V1 推进检查。

方案顶层包含 `dataLayer`。按 [V1 数据层建模判断](../../app-creator-workflow/references/workflow.md#module-data-layer)选择数据承载方式，确需独立定义时才登记到 `records`。按 [D13 模块实体定义完整性](../../app-creator-workflow/references/module-entity-review.md#module-entity-completeness)核对唯一 `id`、`meaning`（业务含义）、`identity`（对象识别方式）、`owner`（唯一权威所有者）、`fields` 和指向现有 `entries` 的 `verification: {kind,id}`。按实际契约可补充 `source`（来源）、`access`（读写入口）、`persistence`（持久化方式和位置）或 `lifecycle`（初始化、恢复和清理）。使用共享实体时按[阶段 4 引用格式](foundation-data.md#阶段-5-模块引用)登记 ID 和当前记录。

`fields` 是非空数组。每项包含唯一 `id`、`type` 和 `meaning`。有实际业务规则时补充 `constraints` 和 `update`，说明取值及缺省含义、来源或写入时机。有需要追踪的独立影响时填写 `impacts`，每项记录 `{kind,id,effect}`。`kind` 与 `id` 指向已有 `entries`，或以 `kind: "dependency"` 和已登记的依赖 ID 关联消费者。`effect` 写明可观察的结果。改变业务结果的字段需要对应的验收，已有验收可复用。

本轮没有需登记或保留的本地定义时，按 [D16 模块空清单判定](../../app-creator-workflow/references/module-entity-review.md#empty-module-records)保留 `dataLayer.records` 空数组并填写 `noDataReason`，实际使用的全局实体仍需引用。以阶段 3 全局架构为依据核对本模块数据边界，先查已有规格、代码和决定。影响本批行为、范围或实现的未决取舍按[决策拷问](../../grilling/SKILL.md)向用户提出选项、推荐与影响，并记入 `rules.openQuestions`。未得到用户回答不能把取舍视为已定，独立工作可继续。决定明确后更新数据合同和相关验收。

V1 放行前按 [D20 最终确认与版本封存](../../app-creator-workflow/references/module-entity-review.md#entity-review-finalization)核对当前回执和封存后的文件状态。已有审阅记录时，清空本地实体不能跳过最终确认。

`kind` 包括 `element`、`function`、`state`、`step`、`transition`、`progress`。属于当前模块的 UI、精灵、地块、二维背景与反馈等设计要素逐项用 `element` 登记，常驻或静态要素可独立于流程登记。`function` 登记 `trigger`、`resolution` 与 `design`，`transition` 登记 `fromStateId`、`toStateId` 和 `trigger`。每条流程登记实际适用的状态转换和进度，独立模式可以分别定义起点。生产总范围内本对象本批的状态、步骤和转换沿用原有 ID。

每个 `function` 的 `design` 按[冲刺示例](../../app-domain-toolkit/references/module-design/examples/combat-scene.md)填写。冻结时校验以下字段，实际规则是否充分由执行者结合原需求判断。

- `basis` 说明已确认来源或推导与推荐依据，`boundary` 写明关键边界及处理结果，`feedback` 写清使用者如何得知结果、下一步能做什么。均为非空文本。
- `impacts` 为非空数组，沿用属性影响的 `{kind,id,effect}` 结构。每个使用该机制的流程至少命中一个本地 `state`、`step`、`transition` 或 `progress`，共用目标可以复用；适用时追加关联要素、机制及已登记的 `dependency`。用目标条目的验收和命令核对效果。
- 有数值决定时登记非空 `parameters`，每项有机制内唯一 `id`、单位 `unit`、取值依据 `rationale`，并在有限数值 `value` 和文本公式 `formula` 之间选一。派生值或已有配置用公式引用来源，避免复制可变初值。没有数值时省略该数组。

绑定生产总范围时，`transition` 两端必须与总范围中的定义一致，每个流程覆盖其业务步骤的适用状态，已有业务路径保留本对象的步骤顺序及回环。跨对象流程可在 `stateIds` 和 `initialStateIds` 引用总范围中其他对象的边界状态。本对象状态登记为本地 `state` 条目，边界状态由其对应对象负责设计和验收。

方案的 `rules.flows` 登记本轮实际流程，每个流程记录 `id`、`functionIds`、`stateIds`、`initialStateIds`、`stepIds`、`transitionIds`、`progressIds` 和 `combinationIds`，关联本轮机制、初始状态、可达状态、转换、进度及适用组合。流程之间可以复用相同条目；没有适用条目的数组保留为空。动态系统记录可达状态类别、生成规则及边界，使用同一规则表达多个实例。

`rules.combinations` 登记流程中机制组合的适用触发及裁决，每条记录 `id`、`functionIds`、`trigger`、`resolution` 以及指向该流程内 V1 条目的 `verification: {kind,id}`。逐对核对同一流程的机制是否能同时生效，以及结果、互斥、相互独立或优先级。若流程含三个及以上机制，`simultaneousGroups` 列出会共同触发的机制 ID 组，每组引用覆盖整体裁决的组合规则；已确认无此类组合时用空数组。单机制流程的组合清单可为空。正常、异常、暂停恢复、数据归属和玩家感知按实际需求归入流程、规则与可验证预期。

对照本轮玩法、内容、配置和产品资料补齐上述内容，按[模块核心定稿](../../app-creator-workflow/references/workflow.md#module-core-decisions)在冻结前完成适用体验审查及关键假设验证。`rules.openQuestions` 记录仍影响制作、实现或验收的核心取舍，按既有 grilling 或单项变更流程向用户追问。将答复写回方案，关闭未决核心问题后记录 F0、F1。游戏场景与内容批次还须取得本轮灰盒试玩确认或明确跳过授权才能进入 V2。3D 世界先确认机位稿再制作正式场景，按[空间风险](world3d-scenes.md#spatial-risk)选择关键组件验证或局部、分区、完整灰模。2D 使用正式工程、平面布局与功能用例。控制器检查引用、覆盖和结构，规则含义及产品来源由执行者结合项目事实核对。

## V2 设计与生产

正式二维界面和场景按[视觉目标与五步生产](visual-target.md)执行。V2.1 先将完整效果图与必要差异图放在一张卡上，用户确认后进入 V2.2 拆解并按语义推理布局，V2.3 独立生产或复用，V2.4 用真实素材组合预览，V2.5 冻结。人工确认覆盖 V1 方案、适用的 V2.1 设计稿与 V4 实际体验。原样复用有效确认稿不重复审阅。

<a id="v2-state-variants"></a>

### 分组与变体

游戏 UI、HUD 和应用控件遵循[同一控件的状态切换](ui-data-input.md#component-state)。同一职责保留一组结构，在 `stateIds` 列出适用状态，局部差异写入 `variants`。若两组只因当前标签、按钮状态或列表筛选条件不同而分开，合并到原组件后再交付。保留各状态的触发条件、输入限制和验收路径。

对照完整稿和 V1 的业务路径，按宿主、职责、使用范围、结构和变化条件分组。公共框架、操作区、内容、HUD、游戏世界、独立资源和逻辑分开维护，稳定标识贯穿生产、实现与返修。新页面可复用现有设计系统，共用部件只拆解一次。按[拆图粒度](visual-target.md#asset-layering)核对哪些局部要独立复用或运行时调整。状态数量不决定出图数量。按依赖安排独立工作，不逐组审批。

分组文件可从[两步表单示例](../templates/production-groups.json)开始，按[分组结构](../schemas/production-groups.schema.json)填写并替换示例路径。游戏世界单列 `world`，声明常驻 HUD 时另列 `hud`。独立挂载到 HUD 的模块必须有 `hud` 组，界面按需登记 `ui`。纯界面复用宿主世界。二维底稿供 `visual-target --step assets --groups` 读取。`visual-stage --to V3 --groups` 只接受 V2.5 返回的正式路径，绑定 `productionGroupsRef`。所有文件引用使用项目相对路径。

| 字段 | 填写要求 |
| --- | --- |
| `schemaVersion`、`workItemId`、`modulePlanRef` | `"1.0"`、当前工作项标识及所依据的 V1 方案文件引用 |
| `groups` | 每组有唯一 `id`、`name`、`kind`、`stateIds`、`dependsOn`、`sourceRef`。类型选 `ui`、`hud`、`world`、`asset`、`logic`、`data` 或 `service`。依赖用组标识，不可循环。`ui`、`hud`、`world` 组须关联至少一个状态 |
| `groups[].entryKeys` | 多组共享状态且无法确定条目归属时，在实际负责组填写非空、不重复的 V1 `kind:id` 数组，例如 `["function:save","transition:submit"]`。已有明确归属可省略，不能覆盖组件、控件、反馈或状态给出的限制 |
| `groups[].exemptions` | 可选。每项的 `objectId` 必须是本组 ID，`basisRef` 指向本轮 V1 方案，`reason` 解释具体依据。`capability/check` 只接受 `display/layout`、`display/space`、`resource/import`。控制器从宿主、拆解、组依赖和导入原件核实不适用，其他组及运行观测不继承豁免。没有豁免时省略该字段。 |
| `layout`、`variants` | 按需在组内记录布局及 `[{stateId,difference}]`。局部差异写明触发、变动部件、输入限制、反馈与恢复。无变化的节点不重复声明 |
| `states` | `[{stateId,groupIds}]`，逐状态列出实际使用的组，与各组 `stateIds` 对照。无状态模块可用空数组 |
| `productionEvidence` | `[{category,path}]`，按技术栈的 `evidenceRequirements.assetImport` 提供实际导入记录。每份 JSON 记录 `workItemId`、`stack`、`category`、`groupIds` 和 `outputs:[{path}]`。无素材的原生实现说明 `noAssetsReason` |

每个可见状态都要有实际显示组。显示装配、控件、输入和美术不得放入逻辑、数据、服务或素材组，HUD 还原只归 `hud`。按组分别检查正式来源和依赖，`asset` 组或显示组引用了独立素材就不能声明模块无素材。按 `dependsOn` 并行推进就绪的独立组，保留各自所需的二维、三维、导入和业务依据。交接 V3 时冻结分组、状态归属、正式源、依赖和适用的生产依据。

例如填写和提交共用 `shell` 与 `editor`。两组都列出 `edit`、`saving`，两条状态都引用相同组。只在 `editor.variants` 记录提交中禁用输入、显示进度、失败后恢复表单的差异。完成后替换为 `result` 内容，保留 `shell`。边界数据、重排和显隐由组内规则决定。

<a id="module-art"></a>

### 美术来源与游戏画风

阶段 5 的正式美术仅允许程序绘制**单一、均匀的纯色基础填充**，可有统一透明度。渐变、描边装饰、阴影、发光、纹理、插画、图标、复杂轮廓等按[美术实现规则](../../app-domain-toolkit/references/reference-asset-asset-production-routes.md#正式视觉实现优先级)复用或独立制作，再导入实际素材。禁止用多个色块、路径、字符或着色器拼画美术。程序可以排版原生文字、控制遮罩和进度裁切、驱动已有资源的动画、按数据装配关卡。规则同样适用于变体和返修。

**游戏 App 禁用 SaaS 风格**。大厅、HUD、设置、弹窗和结算沿用游戏题材、玩家动作与场景层次，禁止套用管理后台导航、指标卡矩阵或通用仪表盘。游戏显示模块在 V2 分组文件顶层用 `gameStyle` 写正向画风名称，如“剪纸山海”。普通工具应用不受此风格限制。

V2 的每个 `ui`、`hud`、`world` 组用 `art` 数组登记实际美术来源。组内 `target` 唯一，同一目标跨状态复用一次。外观变化时只为差异命名，如“确认底色·禁用”。仅有排版、容器或原生文字时填空数组。其他组不填。下例中图标的文件引用须替换为本组或直接依赖的 `asset` 组在导入报告中的真实 `outputs` 条目。

~~~json
{
  "art": [
    { "target": "遮罩底色", "kind": "solid", "color": "#15223ACC" },
    { "target": "宝箱图标", "kind": "asset", "assetRef": {
      "path": "assets/chest.png"
    } }
  ]
}
~~~

`solid` 只接受 `#RRGGBB` 或 `#RRGGBBAA`。有素材时不得用 `noAssetsReason` 绕过导入。V3 在现有 `module-runtime` 的 `observations[].art` 按相同格式登记从消费者实际回读的目标、色值或资源引用，绑定运行输出。正式二维逐状态核对拆解组件的来源，不能借用其他状态的消费记录。无可见美术的状态可省略此字段。变更可见素材先评估引用方、外观、布局、尺寸、位置、适配和输入区域，出设计稿并确认后再制作。V4 由用户查看实际画面并确认风格和表现，机器检查只核对记录与证据，不据此判断画面通过。

<a id="game-feedback"></a>

### 游戏手感与表现反馈

正式游戏场景、游戏界面与独立显示层按本栈安装的 `app-feedback` 技能主动设计手感与表现。默认沿用同一张模块审阅卡，不增加单独审批。普通应用按业务状态、错误与恢复设计，不填游戏专用字段。探索稿和纯数据扩关无需重填，扩关改变密度或节奏时复测高频反馈、遮挡和重入清理。

**V1 先确认结果。** 从输入、接触、状态、资源、可用性、连续、情绪和异常恢复八类机会推演[完整行为链](../../app-domain-toolkit/references/module-design/common/event-feedback.md)，包括系统主动变化。每个功能的 `design.feedback` 写明玩家如何分辨输入、判定、结果和恢复。`design.feedbackCases` 按结果登记，不按效果、关卡或通道拆分。示例为 `collect` 功能的部分设计。

先按[表达选择](../../app-domain-toolkit/references/ui-game-copy.md#表达选择)判断是否需要独立通知。若背包外观或容量读数已清楚表明满载，物品留在原处并让背包作出反应即可，用 `notice: "none"`。以下示例假定玩家主动拾取，当前看不到容量，单凭物品未移动无法分辨背包满与距离不足，才用短业务提示。

~~~json
{
  "feedback": "拾取不打断移动。入账时能看清增量和总数，背包已满时保留物品并说明拒绝原因。",
  "impacts": [
    {"kind": "progress", "id": "wood", "effect": "更新已持有木材数量"},
    {"kind": "state", "id": "full", "effect": "显示容量已满并保留地上的木材"}
  ],
  "feedbackCases": [
    {"event": "pickup.accepted", "trigger": "木材确认入账", "targets": ["progress:wood"], "notice": "none", "mode": "new", "checks": ["rapid"]},
    {"event": "pickup.full", "trigger": "背包容量不足", "targets": ["state:full"], "notice": "business", "messageKey": "bag.full", "mode": "new", "checks": ["reject", "restore"]}
  ]
}
~~~

- `event` 在本模块内唯一。`trigger` 写实际触发条件，`targets` 引用该功能 `design.impacts` 中已登记的 `kind:id`。每个 `state`、`step`、`transition`、`progress` 结果至少覆盖一次，同一结果可区分成功和拒绝。
- `new` 列出 `checks`，普通单次事件可填空数组。按实际风险选择 `rapid` 高频、`chain` 连锁、`reject` 拒绝、`interrupt` 打断、`overlap` 并发遮挡、`restore` 恢复。
- `reuse` 写出 `reason` 和 `source`，可补充本地 `checks`。本模块用 `{"event":"pickup.accepted"}` 直接指向另一条新增事件。跨模块在 `source` 增加 `workItemPath` 和 `groupsRef`，后者沿用宿主或已声明依赖的 `productionGroupsRef` 路径。核对同项目、技术栈和唯一来源事件，不接受链式转引。
- `none` 用 `reason` 说明为何无需额外反馈。例如只读库存已随数据更新，没有独立操作或结算。不能用“默认”“不需要”等占位。复用与免做均不新增生产事件。

游戏每条结果还须填 `notice`。它描述是否产生独立提示，与反馈制作方式 `mode` 分开。复用不得改变提示去向。按[生命周期要求](game-project-stages.md#game-overlay-lifecycle)验证实际显示服务。

| V1 结果 | V2 新增事件 | V3 实测 |
|---|---|---|
| `none`，仅操作手感、常驻读数、场景表现等 | 不填 `delivery` | 不产生独立提示 |
| `business`，需要玩家看到的业务结果 | `delivery: "toast"` | 每次有效触发独立显示 |
| `decision`，玩家必须确认或选择 | `delivery: "popup"` | 验证所需选择与后果 |
| `technical` 或 `background`，系统诊断或后台失败 | V1 用 `mode: "none"`，不生产反馈 | `{"event":"sync.failed","delivery":"silent","outputCount":0}`，包括音效、震动在内均不得提醒 |

仅独立业务通知和确认弹窗须在 V1 绑定本地化 `messageKey`，V2 含 `text` 通道，并发交给显示服务，禁止填写普通表现的 `repeat`。技术故障影响前台操作时另列业务结果，仅展示本地化后的用户可理解结果。V3 在实际消费行的 `notices` 数组逐事件提交分流、文案键和实际文本或静默计数。复用跟随同一行的 `reuse` 检查，静默事件在实际业务组验证。

**V2 交接 Game Feel 与 Juice。** 每个 `new` 事件由一个 `world`、`logic`、`ui` 或 `hud` 组负责，在 `groups[].feedbackEvents` 中按 `event` 与 `functionId` 绑定 V1。其他组通过 `dependsOn` 消费。独立显示层仅在本层 `ui` 或 `hud` 组交接新增反馈。示例为同一组的事件清单，时长是调试初值。

沿 V1 的动作与判定，在 `gameFeel` 说明何时响应、何时能接下一步，在 `juice` 说明主反馈及辅助通道。用 `timing` 对齐触发点、峰值和复位，按玩家下一次判断所需的时间给出可调初值、单位与依据。影响输入窗口或结算的参数由玩法维护。

~~~json
[
  {
    "event": "pickup.accepted", "functionId": "collect",
    "gameFeel": "判定成功立即更新数量，移动与下次拾取无需等待演出。",
    "juice": "木材图标轻弹，合并同窗增量，逐件入账。",
    "level": "L1", "channels": ["motion", "text"],
    "timing": "入账即显示增量。按常见拾取间隔 150 毫秒，图标在 100 毫秒内回弹，为下次拾取留出 50 毫秒。", "stop": "合并窗口结束或离开场景时移除提示。",
    "repeat": {"policy": "merge", "maxConcurrent": 1, "windowMs": 200, "reset": "末件入账 200 毫秒后清空合并计数。"},
    "fallback": "减少动态时只更新静态增量和总数。"
  },
  {
    "event": "pickup.full", "functionId": "collect",
    "gameFeel": "拒绝后仍可移动和整理背包，计数不变。",
    "juice": "用 Toast 短暂说明背包已满。", "delivery": "toast",
    "level": "L0", "channels": ["text"],
    "timing": "判定容量不足后立即提示。", "stop": "淡出完成或离开场景即销毁。",
    "fallback": "减少动态时保留 Toast 文字。"
  }
]
~~~

- 按 `app-feedback` 的反馈时间轴选 `level`。L0 持续、L1 轻量、L2 明确、L3 强调、L4 阶段、L5 里程碑。`channels` 只列实际使用的 `visual`、`motion`、`particle`、`camera`、`audio`、`haptic`、`text`，至少一种。先保证操作响应、判定和可读性，再选择表现强度、时机、收尾与降级。
- 普通表现的 `rapid` 或 `chain` 必须设置 `repeat`。策略 `policy` 选 `merge`、`throttle`、`replace`、`stack` 或 `queue`，并发上限 `maxConcurrent` 为正整数，`reset` 写清复位时机。可选 `windowMs` 不得为负，合并与限频必须给出正数时间窗。连锁另填 `escalation` 升级方式与 `maxLevel` 上限，二者成对出现且上限不得低于单次强度。
- 纯静态或完全复用的游戏 `SCENE` 在分组顶层用 `noFeedbackReason` 概括依据。该字段与新增事件互斥，不能抵消 V1 漏项。

**V3 验证实际消费。** 在原有 `module-runtime` 的 `observations[]` 中，保留组、状态、消费者、动作、结果和绑定独立 PASS 输出的 `outputRef`。用 `feedbackEvents` 关联所属组实际触发的新增事件，每个至少一次。风险和降级逐项用 `feedbackChecks` 记录动作与结果，可分布在同组不同状态。以下仅展示附加字段。

~~~json
{
  "feedbackEvents": ["pickup.accepted", "pickup.full"],
  "notices": [{"event":"pickup.full","delivery":"toast","messageKey":"bag.full","text":"背包已满"}],
  "feedbackChecks": [
    {"event": "pickup.accepted", "scenario": "rapid", "action": "200 毫秒内连续拾取三件", "result": "入账三件，只显示一次合计增量"},
    {"event": "pickup.accepted", "scenario": "reduced", "action": "减少动态后拾取木材", "result": "图标不弹动，增量与总数可见"},
    {"event": "pickup.full", "scenario": "reject", "action": "背包已满时主动拾取木材", "result": "物品留在原处，计数不变并短暂提示已满"},
    {"event": "pickup.full", "scenario": "restore", "action": "腾出一格后再次拾取", "result": "不再提示满载，原物品只入账一次"}
  ]
}
~~~

除 V1 的 `checks` 外，`repeat` 必测 `rapid`，有升级必测 `chain`。采用动作、粒子或镜头时测 `reduced`，声音测 `silent`，触觉测 `no-haptic`。复用在本地实际消费组以本地事件名记录 `reuse` 和所选风险，不重复登记来源事件。本地复用由原组或沿 `dependsOn` 消费该组的下游观察，独立显示层在 `ui` 或 `hud` 组观察。按需用 `app-feedback` 的 `analyze-feedback.mjs` 和 `compare-feedback.mjs` 比较同输入和场景下的响应、漏发、重复、帧时与恢复。

若实测节奏偏离预期，V3 主动按[同条件对照](../../app-feedback/references/game-feel.md#选用与交付)调整。例如连续拾取时图标来不及复位，先核对实际拾取间隔，再只缩短回弹，复测总数、复位余量和下一步输入。沿用本轮运行证据，标明仍需用户感受的差异。

**V4 由用户试玩。** 给出可重复的操作路径和关注点，例如连续拾取、满包拒绝、整理后再拾取时能否一直辨路并看清所得。机器只核对证据与覆盖，手感、节奏、强弱与显示效果由用户判断。用户可自由描述感受，按[试玩反馈诊断](../../app-experience-review/references/task-details.md#playtest-feedback)仅在改法仍有歧义时每轮最多追问一个关键问题。返修按事件追溯到所属组和消费者，复验受影响的组合。

## 实现、验收与返工

涉及可见文字时，按[工坊字体规范](../../app-asset-workflow/references/font-production.md#阶段交接)从 V2 冻结节点逐项核对正式组件、字体资源和样式。新增文案、切换语言和共享组件返修均须覆盖受影响状态。文字能显示但字体与确认稿不符时，仍须修复并复验。

每个控件在下述同一份组观察中回读全部 `visibleText`、图标、`stateFeedback`、读屏和布局。按[控件与跨页联测](monetization-placements.md)和[实际运行观察](placement-observations.md)补 `controls`、`placementRuns`。V4 用户确认信息简洁、无歧义并检查适用的观看或支付条件、读屏、主操作和误触，机器检查不代替人工验收。

**V3 实现与验证。** 正式二维补交[实测几何和运行画面](visual-target.md#运行还原与终审)。复用冻结组完成正式宿主装配和业务实现。按实施包的 `requirementId` 和 `command` 执行工程验证。逐个核对状态和转换，覆盖消费者、异常和恢复。保留当前栈规定的工程、显示证据和实际输出。命令失败时修复、复验，停在受阻的实际范围，不能自动填入人工通过。

<a id="module-observations"></a>

### 原始运行观察与报告

正式模块从可复现入口运行，先采集原始记录，再据实生成报告。本轮 `evidenceRoot` 内独立登记一份 `module-observations` 和一份 `module-runtime`，在证据清单中分别标记实际验证结果。进入 V4 时两项均须 PASS。原始 JSON 独立于报告、源码、方案、工程输出、截图和其他附件，不能用硬链接或别名复用同一文件。

| 文件 | 必填内容 |
| --- | --- |
| 两份 JSON | 同一 `workItemId`、`stack`、`productionGroupsRef`、`sessionId` 和 `observations`。有 `visualRestoration` 时两份实测一致，三维报告的 `engineSessionId` 与运行会话一致 |
| `module-observations` | 另填 `schemaVersion: "1.0"`、`implementationPackageRef`、实际体验或调用入口 `entryPoint`、对应的工程入口 `entryRef: {path}` 和 `unverified`。入口可来自本轮交付或已绑定的正式生产组，不能用文档、测试或日志替代。按工作项原样带入适用的 `objectId`、`hostId`。报告若重复这些身份、入口或未验证项，值须一致 |
| 两份 `observations[]` | 按冻结的每个组与状态组合各记录一次，无状态组只录一次且省略 `stateId`。逐行对应 `groupId`、适用的 `stateId`、实际消费者 `consumer`、操作 `action`、具体结果 `result` 及本行全部专项实测 |
| 仅原始行 | 加 `sourceRef: {path}` 指向该组 V2 正式源，`entryKeys` 列出该采样点全部应验条目，`startMs`、`endMs` 为实测起止时间，`budgetMs` 为适用预算。三者均为有限数，起点非负，耗时须大于零且不超过预算 |
| 仅报告行 | 加 `outputRef: {path}` 指向上述同一份 `module-observations`。报告不替代各栈工程证据或独立专项附件 |

采样范围从 V1 条目及适用状态、流程、转换的本地端点和 V2 分组推导，结合组件、控件、动态容器、反馈事件和明确的消费归属定位。不能按报告自行抽样。例如 `shell` 负责从 `edit` 到 `saving` 的 `transition:submit`，这两个状态下该组的原始行都要包含此键，并各自包含对应的状态键及其他应验条目。

以下为无状态服务的原始行示例。报告行保留组、消费者、操作和结果，将来源、条目和计时字段换成指向原始文件的 `outputRef`。

~~~json
{
  "groupId": "orders", "consumer": "订单查询接口",
  "action": "用订单号 A12 查询两次", "result": "两次都返回已支付，第二次命中缓存",
  "sourceRef": {"path": "src/orders.ts"}, "entryKeys": ["function:lookup"],
  "startMs": 54, "endMs": 63, "budgetMs": 20
}
~~~

原始文件和两份观察行均不得写入人工决定或自填 `status`、`verdict`、`passed`，也不能用 PASS 或待办占位。原始 `unverified` 是不重复的数组，仅列实际未核验的 `manual-experience`、`manual-visual`、`physical-device`、`external-system`，没有则填 `[]`。缺少必要机器实测或超过预算须补测或修复，不能移入未验证项。

<a id="editor-sources"></a>

混合场景按[显示职责和逐状态实测](world3d-scenes.md#persistent-hud)分别核对世界、常驻层和菜单。界面不能通过主场景的豁免跳过布局验证。分组或范围不一致时，先核对原始方案，再按影响范围返工。

**编辑器来源。** 按[编辑器优先](../../app-domain-toolkit/references/editor-display-authoring.md#编辑器优先)装配。Unity、Cocos Creator、Roblox 在每个 `ui`、`hud` 组的每条状态观察中填写非空 `editorSources` 数组。每项对应一个实际消费的正式源，沿用本行独立输出保留原生回读依据。

- `sourceRef` 使用正式文件的项目相对路径。Unity 使用场景、Prefab 或 UXML，Creator 使用 Scene 或 Prefab，Roblox 使用正式 Place 快照。业务脚本不能替代正式源。
- `savedNodes` 列出退出运行后重开源文件读到的节点路径。`runtimeOrigins` 逐项填写实际消费的节点或实例在该源中的稳定 `path`。控件还要填写 `controlId`，覆盖本组本状态的全部 `controls[].id`。列表为空时回读固定容器，有条目时另核对条目模板。只记录空宿主不能证明弹窗内部已保存。
- 例如暂停弹窗来自 `Pause.prefab`，编辑器回读 `["Pause/Title","Pause/Resume","Pause/Settings"]`。当前状态仅显示标题和继续按钮，运行来源填 `[{"path":"Pause/Title","controlId":"title"},{"path":"Pause/Resume","controlId":"resume"}]`。从实例回溯到的节点缺失时，修正正式源和消费路径，重新保存并采集。机器核对文件身份和记录一致性，不能替代编辑器实测与人工视觉验收。

**V4 审阅与定稿。** 开卡和提交时复核本轮生产依据、实施单元与原始运行观察。工程通过只表示具备送审所需的工程证据，人工体验仍待用户确认。正式二维对照主稿、真实素材组合和实际运行画面。展示正式体验入口、已实现范围、验证结果、检查要点和未验证项。绑定当前生产分组与运行证据，提交[审阅卡](stage5-review-cards.md#用户决定与现有门禁)。截图、录屏由用户检查。普通反馈先按[修改前评估](change-impact.md)核对分组、布局约束、宿主与消费者，确定联动和复验后再执行 `revise-module`。实施问题回 V3，布局、资源和配置等生产变化回 V2，保留已确认 V1 及无关组。局部返修保留组标识，需增删组时通过 RETURN 回到 V2。更新本轮证据并重新送审，旧决定不能放行新候选。实质需求变化通过 `RETURN` 回 V1，全局方向变化回阶段 4。外部写入、付费、真机、签名、上传和发布仍需单独授权。

## 视觉工作项字段

标准视觉对象声明 `visual.stageModel: "module-four-phase-v1"`，使用 `visual.stage` 和 `visual.modulePlanRef`，标准无视觉 MODULE 使用 `moduleStage` 和 `modulePlanRef`。二者都在工作项根记录 `productionGroupsRef`。`light` 模块修复完成 V0 后按单个执行单元实施。以下命令均传入 `--work-item <工作项路径>`，需要时使用 `--repo`。

1. V1 用工坊 `stage5_review` 的 `module-plan` 确认实际方案。用 `visual-stage --to V2 --decision <决定路径>` 冻结本版。
2. V2 先完成适用的[五步生产](visual-target.md)，用 `visual-stage --to V3 --groups <冻结生产分组文件>` 交接。组和状态覆盖应与 V1 一致。
3. V3 按[实施批次](implementation-execution.md)执行 `plan --spec`、实际工程命令和 `record --report`。完成实施后 `transition --to VALIDATING`，复核有效证据再 `visual-stage --to V4`。保留实施包、证据清单和本轮结果。
4. V4 通过 `stage5_review` 的 `runtime-acceptance` 确认。需要修改时先用 `assess-change --spec <修改文件>` 预览，在同一文件补齐[修改结论](change-impact.md#v4-意见先预览再修改)，再用 `revise-module --spec <修改文件>` 登记。取得当前候选的真实人工决定后执行 `transition --to PASSED --decision <决定路径>`，再 `transition --to COMPLETE`。
