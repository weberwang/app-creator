# 3D 世界场景控制合同

按 [H 三维场景与模型制作](../../app-creator-workflow/references/decision-h.md)判断本批资产来源。世界、界面和模型分组，重复模型引用同一组，按实际消费者验收。

仅五个游戏技术栈的世界 `SCENE` 可显式使用 `init --design-route world-3d`。游戏世界未指定路线时使用 `world-2d`。纯游戏界面用 `game-ui`，独立挂载的 HUD 自动采用该路线。PAGE、DISPLAY_LAYER 和 Figma 不可借此跳过原门禁。设计方法仍维护在[关卡与场景方案探索](../../app-domain-toolkit/references/game-design-exploration.md)，本页说明控制器如何核对交付物与审阅记录。

## 工作项与依据

执行当前三维场景阶段时，若普通 `status` 或 `check` 返回 `metadata.sceneWorkflow`，读取它指向的技能章节。执行范围、阻断、返工和阶段转换仍以当前工作项为准。

V1 确认空间与业务方案。V2 先确认[世界机位设计稿](#world-camera-designs)，再按[生产分组](version-visual-gate.md#v2-state-variants)记录世界、HUD 和模型，V3 自主验证，V4 用户实际体验。

合同绑定当前项目、技术栈、工作项、场景、候选、阶段及 `scopeIds`，每份源、规格、审查、人工消息和运行材料使用项目内真实非空文件。以[场景模板](../templates/world3d-scene.json)理解字段，不能把占位路径或 APPROVED 当成实际证据。范围绑定生产总范围时，`scopeIds` 对应其中的 `targetIds`，最终集成仍须完整覆盖。

| 阶段 | 必要交付 | 保留的控制边界 |
| --- | --- | --- |
| 开工准备 | 声明真实 3D 世界及本批范围，记录空间和内容需求 | 不自动生成审批、运行或资产 |
| V1 | 三维空间与模块完整方案、流程进度、状态和验收 | [灰盒试玩或人工同意跳过](game-graybox.md)，另按[空间风险](#spatial-risk)选择技术验证范围 |
| V2 | 先出世界机位设计稿并确认，再准备和导入组件 | 按组记录来源、尺寸、原点、碰撞和接口，按风险验证首件 |
| V3 | 正式场景与实际运行 | 核对资产、消费者、镜头和操作，记录实际组合 |
| V4 | 审阅与定稿 | 提供体验入口，按反馈调整和复验，由用户确认 |

<a id="environment-rendering"></a>

## 光照、阴影与场景环境

所有 `world-3d` 场景按[制作指南与五栈检查入口](environment-rendering.md)核对。低风险、室内、复用模型和直接搭建均须做出决策。二维世界、单独的 HUD 和独立模型不走此门。

**V1 空间规格**　在 `spatialSpecRef` 指向的 JSON 内写 `environment`。用非空文字写明 `lighting`、`shadows`、`sky` 目标及 `tier` 画质档位，`frameBudgetMs` 为目标档的正数整帧预算。改变目标或预算须回 V1。

**V2 生产分组**　在分组文件顶层写 `environmentPlan`，包含 `fallback` 降级顺序和下表六个对象。每个对象用 `mode` 选择实现，用 `details` 说明参数和作用对象。选择 `unlit`、`contact`、`color`、`interior` 或 `off` 时补充 `reason`。示例为 `"sky": {"mode":"interior","details":"全封闭室内，反射用局部探针","reason":"玩家所有可达机位均看不到室外"}`。

| 键 | 可选模式 |
| --- | --- |
| lighting | realtime、baked、mixed、unlit |
| shadows | realtime、baked、mixed、contact、off |
| sky | skybox、procedural、geometry、color、interior |
| reflections | environment、probe、realtime、mixed、off |
| atmosphere | fog、volumetric、artistic、off |
| postProcessing | enabled、off |

**V3 运行证据**　按[原始运行观察与报告](version-visual-gate.md#module-observations)登记同一 `sessionId`。在 `module-runtime` 顶层另写与之相同的 `engineSessionId` 和单独的 `environmentRef`。后者引用本轮证据根内独立的环境实测 JSON，登记为证据清单中的 `world-environment` PASS。记录实际宿主、分辨率、负载和采样口径，必填以下内容。

- `workItemId`、`engineSessionId` 与本轮一致，`basisPath` 取 `productionGroupsRef.path`，`status` 为 `PASS`。原始输出不套控制器封套，不夹带人工决定。
- `camera` 标识可复现的代表机位。顶层 `settings` 的键与上表六项一致，每项包含与方案相符的 `mode` 和回读值文本 `value`。阴影开启时另填 `settings.shadows.casters`、`receivers` 两段对象路径说明。停用项也要回读真实关闭状态。
- `measurement` 用文字记录平台、分辨率、负载、预热与采样统计口径。`tier` 对应 V1 档位，实测 `frameTimeMs` 为不超过预算的正数。超预算按瓶颈降级复测，模式改变先修订 V2。另登记代表机位截图 `world-capture` PASS，单张最多 15 MiB，已有同视角的 `runtime-capture` 时直接复用。

单独走模型专项合同的 `LAYOUT` 在 `modelSpecRef` 指向的规格中写同一 `environmentPlan`。正式阶段在 `formalRunRef` 指向的运行记录中写 `environmentRef`，其输出的 `basisPath` 取 `formalSceneRef.path`。灰模和试接沿用原验证范围。原生分组流程无需新建模型合同。

**V4 人工验收**　在 `runtime-acceptance` 的 `items[].image` 引用本轮冻结的代表机位截图。卡片提示实测帧时间和检查要点，用户核对实际画面。启用评分时按[工坊环境量表](../../app-score-to-target/references/workshop.md#三维场景环境评分)附上本轮实测依据。评分、人工决定和工程通过分别记录。

<a id="spatial-risk"></a>

## V1 空间风险与灰模选择

AI 在 V1 按本批变化、可复用的验证结果及尚不确定的通行、镜头、碰撞或生成条件判定风险，随模块方案说明依据和受影响区域。将 `spatialRisk` 写入 `spatialSpecRef` 指向的三维空间规格，与区域、角色尺度、单位、镜头及覆盖范围一起冻结。此处的空间风险和 V2 模型接入风险 `productionRisk` 分别判断。

| 空间风险 | 适用情况 | 正式工程中的处理 |
|---|---|---|
| `low` | 固定视角、成熟部件或已验证的装配规则足以覆盖本批变化 | 可以省略额外的空间 `blockoutRef` 和 `blockoutRunRef`，仍须确认本批体验或跳过申请 |
| `medium` | 不确定性局限在某个转角、跳跃距离、拼接或交互范围 | 只验证受影响的关键组件，在空间规格内用 `componentCheckRef` 绑定本工作项 V1 证据目录中的原始验证输出。也可在场景合同用 `blockoutRef` 绑定局部灰模，按需附运行记录 |
| `high` | 多层通行、复杂地形或生成规则存在跨区域的可玩性风险 | 搭建或复用能覆盖风险的分区或完整灰模，场景合同绑定 `blockoutRef` 和对应引擎运行记录 `blockoutRunRef`，验证相机及适用的通行、碰撞和交互 |

灰模属于 V1 内部验证，保留有效结构、配置和逻辑供正式场景继续使用。所有引用使用 `{path}`。提供灰模运行记录时须绑定同一灰模和 V1 证据根。空间风险、规格或验证依据变化回 V1。二维世界使用平面布局与正式工程，HUD 和菜单沿用界面流程。

适用的灰模和执行结果与 V1 空间规格一同交接，后续制作按组引用同一空间依据。

3D 世界用[可玩路径](../../app-domain-toolkit/references/incremental-production.md#world-3d-playable-path)贯通空间风险、模型首件和正式替换。在现有模块方案、执行单元及证据中关联实际用例。场景合同核对必要空间与生产材料，已绑定生产总范围时由现有路径覆盖记录核对实际步骤顺序和结果。

<a id="world-camera-designs"></a>

## V2 场景设计与世界机位稿

每次新增或修改三维世界中的可见对象，先从玩家可达的代表机位出图，展示本轮对象、空间关系和状态。纯三维场景、原生构件和低风险改动同样适用。空间文字、全局方向、灰模验证、HUD 和场景二维稿均不能代替世界稿。机位稿随 V2 模块设计稿整组确认后再实施，不另设逐张审批。

在 `visual.moduleDesignRef` 指向的清单中填写非空 `worldViews`，由 `visual.moduleDesignReviewRef` 绑定本版清单。

- 每项用唯一 `viewId` 标识，填写 `camera.position` 和 `camera.target` 两个不同的三维坐标、`stateId` 及 `viewport.width`、`viewport.height`。用 `designRef` 绑定独立的完整单帧 PNG 文件路径。
- 每项 `scopeIds` 列出该稿展示的场景范围，所有机位合计须覆盖本轮合同的全部 `scopeIds`。一张稿可以同时覆盖多个范围，无需复制成多张。
- 有常驻 HUD 时，清单填写共用界面源 `hudSourceRef`，机位填写对应的 `hudTargetId`。同状态、同视口的机位共用一个 HUD 目标。只改 HUD 时保留未变的世界稿，并为界面改动先出稿。

按 V1 规则验证尺度、路线、碰撞和镜头。当前用户已选的模型路线直接沿用。区分复用资产、原生构件和新制网格，按对象或组团记录模型标识、单位、原点、接口、材质槽和预算。新制部件按[建模参考图](../../app-3d-modeling/SKILL.md#建模参考图)和[贴图路线](../../app-3d-texturing/SKILL.md#贴图制作路线)交接。付费、上传和外部写入仍须单独授权。

<a id="persistent-hud"></a>

## 同场景常驻 HUD

混合场景在 V1 的 `element` 上登记 `displayRole`、适用的 `stateIds` 和负责的 `groupId`。角色取 `world`（三维实体）、`hud`（常驻屏幕元素）或 `ui`（菜单等独立界面）。控件出现的状态也须覆盖。常驻层另在 `visual.hud.scopeIds` 声明范围。世界中的钱堆和人物可以由数据驱动，跟随物体投影到屏幕的标签按实际界面职责划分。

V2 核对每个对象的承接组与状态。混合场景省略模块级 `visualTarget`，仅纯世界可明确豁免二维主稿。同场景 `ui` 组使用 `uiRestoration`、`uiNodes`、`uiSampling`，结构与下方常驻层一致。每类屏幕对象都需要本组的原稿标注和实测，不能互借。独立模块继续走完整二维生产流程。

每个适用状态的区域用 `id` 对应同名要素，复合区域或分件使用 `elementIds` 列明原始要素。多组共用时，逐个检查实际消费对象。不能用一个无关标签的实测代替整组控件。

在三维世界的每个 `hud` 组写 `hudRestoration`。每个组内状态一项，包含 `stateId,viewport,source,regions` 和适用的 `relations,fonts`。按[图文标注和采样](visual-fidelity.md)使用屏幕设计单位。每个区域写同一状态 ID、组件 ID、角色、布局与可见范围，图片和纯色层补 `artTarget`，文字补实际 `value` 与排版方案 `text`。V3 在对应 `observations[]` 逐态提交 `hudNodes`，按实际屏幕采样时补 `hudSampling`。由本组目标直接对照实测，保持原有三维机位、遮挡与安全区检查。独立二维 HUD 继续执行完整的视觉生产流程。

V1 明确常驻 HUD 及范围。V2 将 HUD 按独立组和状态变体生产，多个机位可共用同一组件。V3 复验世界、镜头与 HUD 组合中输入、遮挡和安全区，V4 由用户检查实际显示。只改 HUD 时复用未变的空间与模型，用 `assess-change` 检查 HUD 与镜头、输入和安全区的联动，再按[影响评估](change-impact.md)执行 `revise-module`。

<a id="model-sample-reuse"></a>

## 风险分流与已有证据复用

仅用引擎原生构件和已接入资源的场景可以沿用 V1 的 `domainEvidenceRef`。V2 由 `world` 组交接实际来源及装配，V3 在 `module-runtime` 提供当前运行观察和工程输出，V4 集中试玩。无需另建模型规格、模型审阅或第二份场景运行报告。更换空间规格或改变灰模验证范围须回到 V1。

单独生产模型时，场景合同用 `productionRisk:low` 或 `productionRisk:high` 记录本批结构和接入风险。已知尺寸、Pivot、碰撞及接口内的外观或纹理调整通常属于低风险，正常批量制作、导入并核对消费者。新接口、通行空间、碰撞、交互、绑定或导入方式变化等高风险批次先完成适用首件验证。高风险首件采用正式模型或必要的最小模型组合，在目标引擎检查本批相关的尺度、连接、材质和交互，验证通过后再扩批。

已有证据覆盖当前版本时复用模型、导入及首件事实。V3 仍需按当前宿主重验场景、消费者和组合，V4 提交实际结果。

## 模型、替换与恢复

按[正式生产交接](../../app-domain-toolkit/references/game-design-exploration.md#production-handoff)替换实际资源，保留正式入口、可编辑场景源及测试路径。核对受影响的角色、相机、空间和交互。

<a id="model-asset-review"></a>

### V2 模型资源评审

V2 按组记录实际导入和使用的模型、材质及输出。V3 在正式工程验证绑定和实际消费，V4 提供正式体验和必要的[模型查看材料](stage5-review-cards.md#model-breakdown)。
