# 阶段 5 正式二维视觉生产

制图前读取简报中的 `visualStandards`，按[适用范围与版本](art-direction.md#版本与继承)使用已确认的美术规范和技术方案。V2.1 本地调色沿用原任务和简报，在交稿记录上填 `tuningRef` 和新 `imageRef`。控件和动效设置写入相应稿的 `visualSettings`。规范目录由控制器生成，禁止手填。V3 按工程交接结果实施，V4 重新核对真实运行结果。

V1 同时核对[共享资产与 V2.0 专项设定](art-direction.md#阶段-5-的共享美术资产)。按需先确认本批新设定，原样复用的图源不重复确认。V2.1 简报和正式交稿使用同一份 `artReferences`。主稿、差异稿、独立资产和 V4 运行对照均可使用[本地视觉精调](art-direction.md#本地视觉精调)，调整稿按原审阅流程重新确认。

设计目标未变，仅纠正原稿测量、拆解、素材或合成错误时，按[同稿纠错](visual-fidelity.md#同稿纠错)保留批准，不重画原稿。

待审设计图收到带 `draftKey` 的[按评分改进请求](../../app-score-to-target/references/workshop.md#设计图自动改稿)时，沿用本轮简报直接出新图。交稿 JSON 与送审 quality 均带本轮 draftKey。只替换受影响的主稿或差异图，每轮重新整批送审、复评并等待最终人工确认。

动笔前先按[内容生产与差异审阅](content-production.md)区分界面母稿、独有对象与配置。[游戏 V1 可玩灰盒](game-graybox.md)的临时表现可直接搭建和调整，无需出稿。**新增或修改正式显示物体，必须先出覆盖本次变化的设计稿。** 一处文案、按钮换色、状态切换、模板内换件、原生控件及其他临时原型都适用。先在原稿上改或制作新稿，主稿未展示的变化补局部差异稿或关键帧，合并送审。用户确认后再拆解、制作资源、搭建和实现。没有显示变化的纯数据或逻辑调整不另出图。

V1 确认功能、玩法、操作和显示需求。V2、V3 使用[持续模式](../../app-creator-workflow/references/workflow.md#stage5-persistent)，V2.1 先提交一套推荐方案，由用户一次确认主稿和全部必要差异图。确认后自动完成 V2.2 至 V3。V4 由用户集中查看设计与实际体验，决定是否修改或验收。

V2.1 由工坊登记本轮提交渠道、时间、决定和每张图页的对象与状态。保留对应交稿原件。批准后工坊副本发生变化时，控制器会对照交稿原图核实内容；同尺寸换稿也要重新确认，恢复原图可继续沿用有效决定。

```mermaid
flowchart LR
  A[V1 方案确认] -->|按需新增设定| S[V2.0 专项设定确认]
  S --> B[V2.1 完整效果图]
  A -->|沿用设定或无专项| B
  B --> R{用户整批确认}
  R -->|确认| C[V2.2 拆解与布局推理]
  R -->|修改| B
  A -->|原样复用有效确认稿| C
  C --> D[V2.3 独立素材]
  D --> E[V2.4 组合预览]
  E --> F[V2.5 冻结]
  F --> G[V3 工程还原与实测]
  G --> H[V4 三图对照与体验验收]
```

## 制图范围

| 工作范围 | 视觉目标 |
| --- | --- |
| 首次游戏主场景、局内界面、大厅、独立弹窗、独立页面 | `new`，对应 `scope` 为 `scene`、`in-game`、`lobby`、`popup`、`page` |
| 整体布局或画风变化 | `new`，用 `layout` 或 `style`。全局方向变了先更新阶段 4 |
| 局部组件、单个按钮、角色动画、沿用模板 | 用 `local`、`button`、`animation`、`template`。新增或修改一律用 `new`。仅原样沿用且无显示变化才用 `reuse` |
| 仅改实现 | 在 [V4 修改评估](change-impact.md)后返回 V3，保留 V2 冻结资料 |
| 纯逻辑、无显示服务、纯数据扩关 | 不增加制图步骤。通过已确认的 V1 和实际组类型核对。纯数据扩关继续绑定已验收的首关模板和全部前置场景 |
| 三维世界 | 走[三维场景合同](world3d-scenes.md)，先确认覆盖本轮范围的机位设计稿，再制作。灰模只用于验证空间。独立的屏幕 UI、HUD 走本页 |
| 独立设计提案 | 仍按提案交付，不能作为正式工程的验收 |

正式二维模块不得用 `noAssetsReason`、全原生控件、单纯改名或 `exempt` 免除视觉目标。无显示模块及三维世界若登记 `visualTarget.mode="exempt"`，同时填写非空 `reason` 和指向本轮 V1 方案的 `basisRef`。关卡按[首关规则](version-visual-gate.md#v2-state-variants)推进。先交付一个首关和创建机制，首关所有场景终审归档后才能扩关。纯数据扩关由控制器在交接时根据已验收的场景依赖自动写入 `mode: "reuse"`、`scope: "template"` 以及 `templates: [{sceneId,sourceBatchId,sourceGroupsRef,masterRef,layoutRef}]`。每个二维宿主只登记一次。须能回读对应首关的 V4 验收、V2.1 决定、生产收据、主稿及布局，缺件先核实来源，不能仅凭已归档放行。

## 控制器命令

从本插件的 `app-workflow-control` 目录执行，每条命令传 `--repo <项目根>` 和 `--work-item <工作项相对路径>`。下表省略这两个参数。文件引用使用 `{path}`，按项目根解析。

| 节点 | 控制器命令 | 返回的正式引用 |
| --- | --- | --- |
| V2.1 发出设计任务 | `node scripts/workflow-control.mjs visual-target --step brief --spec brief.json` | `briefRef`、`requestId` |
| V2.1 交稿 | `visual-target --step master --spec design-result.json` | `masterRef`、`variants`、`reviewManifestRef`，新制稿附 `recordRef`。复用时省略 `--spec` |
| V2.1 人工确认 | 工坊 `stage5_review`，传 `manifestPath` 为 `reviewManifestRef.path` | 用户整批批准后由控制器读取决定，无需手填 |
| V2.2 | `visual-target --step layout --spec parts.json` | `designDecisionRef`、`decompositionRef`、`layoutRef`、`tasksRef` |
| V2.3 | `visual-target --step assets --spec assets.json --groups groups.json` | `manifestRef`、`groupsRef`。这里的组文件是底稿 |
| V2.4 | `visual-target --step preview` | `assembledPreviewRef`、`annotationRef` |
| V2.5 | `visual-target --step freeze` | `productionGroupsRef`，包含完整的 `visualTarget` |
| 交接 | `visual-stage --to V3 --groups <productionGroupsRef.path>` | V2 快照和 V3 执行入口 |

表内 CLI 命令均由 `node scripts/workflow-control.mjs` 执行。每步在 `evidenceRoot/target/` 下独立留档，以工作项的 `visual.targetProgressRef` 串联本轮次序、V1 决定、项目、对象、方向和输入路径。以响应的 `metadata` 为准，不拼接目录。中断后用 `status` 读取 `metadata.visualTarget.next`。重做任一步会替换当前进度，原有下游只留档，须重新执行后续步骤。

确认后按[实际生产组和依赖](version-visual-gate.md#v2-state-variants)分派工作。同一对象可以并用素材新制、原件导出、复用、原生文字、纯色和业务实现。独立任务可并行，依赖方等到相应来源就绪。各步按表中顺序汇总、校验并交接，不能用一个组或一条路线的完成记录代替其余组。不增加逐组确认。

### V2.1 代表状态

`brief.json` 写入实际 V1 状态、目标分辨率和安全区，主稿必须包含该时刻全部可见内容。例如首关棋盘应同时包含背景、格子与边框、真实关卡排布的角色和拼块、剩余数、标题、设置、道具栏以及必要光影。面板、棋盘与点击坐标共用约束。游戏禁用 SaaS 风格。

```json
{
  "mode": "new", "scope": "in-game", "stateId": "discover",
  "viewport": { "width": 1080, "height": 1920 },
  "safeArea": { "x": 0, "y": 96, "width": 1080, "height": 1744 },
  "composition": "首关开局，顶部目标与设置、四列五行棋盘、角色及道具栏同时可见",
  "constraints": "棋盘保留实际占格比例，扣除上下栏和安全区后等比居中",
  "levelId": "L01",
  "levelRef": { "path": "data/levels/first.json" }
}
```

把示例路径换成实际项目路径。有关卡装配时，`levelId` 和 `levelRef` 必填，沿用已有装配时也要交实际配置。独立制作的场景可用代表关卡的空间规格或实际场景依据。未涉及关卡时省略这两项。阶段 4 的全局画稿提供风格、配色和角色基线。按当前控件及状态读取已确认的[公共 UI 规范](global-ui-standards.md)与原图，在实际提示词或设计节点中落实对应特征。只将所用规范图作为样式参考，不附整屏选型图或复制全局构图。V1 流程图、工程截图与布局草图均不能充当生产前效果图。

按控制器签发的简报出一张完整高保真 PNG。`viewport` 与 `safeArea` 定义设计坐标，不随生图分辨率改变。简报 `sizePolicy` 默认为 `design`，生图任务的 `generationInputs.output` 写同一策略和目标视口宽高。用户指定交付像素、像素画网格等固定规格须在简报中选 `exact`，ESP32 与 Figma 直接设计自动严格匹配。

主稿和视口须同方向。按原图宽高比相对目标比例的绝对偏差判断。至多 0.5% 正常送审，超过 0.5% 且不超过 2% 提醒核对边缘，超过 2% 只能作参考。等比放大超过 1.5 倍时提示人工检查清晰度。卡内切换原始稿与目标视口，只改变预览。视口采用等比居中完整显示，禁止拉伸或裁掉内容。一次整卡确认同时冻结原件和 `designMapping`（实际尺寸、视口、缩放和偏移等），不生成缩放副本，不另开确认。仅设备输出倍率或分辨率变化，设计坐标、构图与安全区不变时复用决定。实际构图或布局变化按影响范围处理。

交稿前按[原稿独立测量](visual-fidelity.md)记录 `measurements`。控制器在 V2.1 保存 `measurementsRef`，禁止从下游布局反填。交稿记录包含 `kind: "visual-master"`、`briefRef`、简报中的 `requestId`、`workItemId`、`objectId`、`method`、`stateId` 和实际 `imageRef`。生图附实际 `prompt`。直接 Figma 设计使用 `figma-direct` 和实际节点来源 `figmaDesignRef`，无需填写提示词。使用工坊工具时，简报编号对应 `designRequestId`，回填请求编号单独使用。独立视觉差异才加 `variants: [{stateId,difference,imageRef}]`，互斥状态不拼入同一张主稿。单图上限 16 MiB。首次登记的新稿和新素材必须在各自简报和制作任务签发之后产出。冻结后按路径核对，检出时间不影响复验。

简报有 `controlSpecs` 时，按[控件交稿示例](monetization-placements.md)分别核对主稿和差异状态。生图仅绘制当态 `presentation`，逐稿保留 `generationInputs`、`prompt` 和按清单位置顺序独立记录的成稿全部文字 `observedVisibleText`（含额外文字，无字传 `[]`），多字、缺字或错字须修复后再送审，直接设计用 `figmaDesignRef` 回读实际可见节点，仅与已有画面显示完全相同的状态可在 `stateControls` 说明。V2.2 拆解的文字组件按状态绑定同一控件。倍率、权益类型或读屏不符时修正原项再送审。

复用模式填写 `reason`。仅当要素、状态、构图、约束、组件、布局和显示资源均未改变时，才可从已评估的上一轮生产组取原稿。工作项之间复用同一对象时传 `sourceWorkItem` 路径，须为同一宿主、全局方向、视口和代表状态的已验收来源。既有有效组件、约束和资产可继续使用。没有可靠原稿时回到 `new`。

### V2.1 设计稿人工确认

`master` 成功后根据 `metadata.visualTarget` 决定下一步。工坊回填生图结果只登记了候选，需要正式交稿。

| 当前状态 | 操作 |
| --- | --- |
| `next: "review"` | 通过 `show_app_workshop` 送审一次。已有卡用 `refresh_app_workshop`。传 `review: "stage5_review"`、`projectPath`、`workItemPath` 和 `manifestPath: reviewManifestRef.path`。暂停拆解和生产，等用户操作 |
| `decision: "REJECTED"` | 先读 `feedback` 并[评估影响](change-impact.md)，修订后重新提交 `master`。简报变化或需要工坊重新派图时从 `brief` 开始。替换复用稿须改为 `new` |
| `decision: "APPROVED"` 且 `next: "layout"` | 自动进入 V2.2，复用已获确认的原件不重复开卡 |

控制器签发的 `formal-design` 卡固定为 `reviewId: "visual-target"` 和 `mode: "all"`。主稿与最多 99 张差异图放在同一卡片。确认绑定项目、栈、工作项、对象、适用宿主和层类型、简报与交稿来源。按批准顺序核对每页标识、V1 状态、图件、说明及适用的视口映射。主稿和差异稿各用独立图页，不得调换状态、增删页面或借用其他宿主的同名稿。未经确认的有效旧稿要先补审。主稿、任一差异稿或简报换版后，旧卡和旧决定均失效。单独重置确认保留该批原图，撤销其后的布局、素材和运行结论。

`review` 是等待状态，不是 CLI 步骤。禁止代用户提交卡片、手填决定或用 V1、V4 的批准代替。本轮 `reviewManifestRef` 和 `designDecisionRef` 将随 `visualTarget` 一同冻结，后续生产与验收持续核对原图、清单、当前卡片代次与实际决定。

### V2.2 拆解与布局推理

`parts.json` 由 `components` 与同序的 `decisions` 两个数组组成。先[判断拆图粒度](#asset-layering)，再按[布局推理和字段示例](../../app-ui-layout/references/target-layout.md)填写。根据语义确定父级、参照和双轴停靠，再求锚点、偏移及四边距离。禁止按最近边缘猜测意图。布局树、数据容器、输入热区和实际关卡共享同一坐标体系。

- 每个组件有 `id`、`name`、`groupId`、`elementIds`、`stateIds`、`role` 和目标视口左上原点的整数 `bounds`。仅主稿可只提供原图像素 `referenceBounds`，此时控制器按冻结映射换算并逐边取整。全屏背景和蒙版显式填写完整视口框。覆盖 V1 全部 element。已确认的 V1 没有 element 时用现有 function 标识。共用组件只列一次。主稿上不可见的对象必须先有差异设计稿，用对应的 `referenceStateId` 指向可见状态。例如只有锁定态设计稿时不能直接制作解锁后的道具图标。
- 每个显示组在各适用状态须有可见组件。空 `container` 只能独立承接 V1 明确登记的同名动态容器，不能代替可见内容。文字拆成 `text`，弹窗蒙版与界面数据容器归入 `ui` 或 `hud`，动态装配和正式组一致。
- 弹窗蒙版组件标记 `dialogBackdrop: "modal"` 或 `"non-modal"`，按[弹窗蒙版校验](../../app-ui-layout/references/target-layout.md#弹窗蒙版校验)以完整视口为根。模态弹窗各显示状态都要覆盖。
- `solid` 和 `asset` 的 `artTarget` 对应显示组中的唯一美术目标。`text` 写 `text: {value,fontFamily,fontSize,color,align}`，`container` 记录层级和约束，数据容器的 `sizePolicy` 用 `dynamic`，其 `dynamic.source` 对应组内 `dynamic.dataSource`。
- `asset` 另写 `production: {method,width,height,transparent,material,lighting,state}`。`method` 选 `direct-image-generation`、`svg-to-png`、`artist-export`、`animation-frame` 或 `reuse`，遵守项目冻结路线。工坊只向直接生图项派发生成请求。素材参考区域取独立原图标注并向外取整。填写 `referenceBounds` 时必须与该区域相同。局部差异稿使用 `referenceStateId` 指明来源。控制器把这些字段与完整主稿、全局美术规范写入 `tasksRef`。
- 原样复用时 `master`、`layout` 和 `assets` 均省略 `--spec`，`assets` 仍须传 `--groups`。禁止通过复用增删、替换或移动组件。新稿提交完整拆解，超出原评估范围先重新执行 `assess-change`。

<a id="asset-layering"></a>

#### 按局部复用和运行时变化决定拆图粒度

1. **先查全部状态。** 对照 V1 的可达状态、数据和转换，核对主稿、差异稿及已有素材。列出哪些部分始终不变，哪些会出现、消失或替换。代表帧中未显示的内容也要考虑。按每个可独立消费的视觉对象判断，不能按控件名称、外观细节数量或源文件的图层数决定。
2. **再判断局部是否值得拆。** 能分离的部分有明确的独立复用位置，或需要在运行时单独显隐、替换、变色、缩放、裁切、定位或播放动画，满足任一条件就只拆出需要独立控制的部分。整件复用、整体点击或整体缩放无需分层。其余始终一起使用的外观合为一张图。独立控件、输入热区、实时数值和本地化文字保持各自的运行职责。
3. **按实际用途交付。** 同一层在多个状态不变时，合写 `stateIds`，只制作一次。按 `parentId`、`zOrder` 和 `overlaps` 装配，互斥图案使用各自的状态范围。需要分离但底层被遮挡时按确认稿补全或重制该层，保留透明边缘。缺少隐藏内容的视觉依据时，先查已确认的差异稿或可复用资源，确需补稿再走原有设计确认流程。

在可分层对象的根组件上填写一次 `layering`。`reuseIds` 列出需要独立复用的部件，`runtimeIds` 列出需要独立变化的部件，`reason` 写明使用位置或变化条件。同一部件可以同时属于两类。普通单一素材、无绘制的布局容器不必额外登记。

| 判断 | 拆解记录 | 制作结果 |
| --- | --- | --- |
| 两个数组均为空 | 根为 `asset`，写明固定组合的理由 | 一张整图，保留原组件交互 |
| 任一数组非空 | 根为 `container`，数组引用其下实际显示的组件 ID | 按需分层。`asset` 各有制作或复用任务，`text` 和 `solid` 不派图 |

例如，一个道具入口有两层。底层 `base` 在锁定和解锁时共用。前景在锁定时只显示 `lock`，隐藏道具和数量。解锁后隐藏锁，显示 `icon` 和由实际数据更新的 `count` 原生文字。三个前景节点按状态和位置排布，不把数字画进贴图。该控件的 `layering` 可写为

```json
{
  "reuseIds": ["base"],
  "runtimeIds": ["lock", "icon", "count"],
  "reason": "两个状态共用底板，解锁后替换图案并显示实时数量"
}
```

以设置入口为例，若底板与图案只一起使用，可写 `{"reuseIds":[],"runtimeIds":[],"reason":"图案与底板固定组合，按下时整体缩放"}`。如果同一个入口改为图案独立旋转，或其他组件要单独复用图案，就应重新判断并分层。同样的判断适用于其他视觉对象，控件名称不决定拆法。

<a id="background-decomposition"></a>

### 2D 游戏背景拆解

V2.2 在原有 `parts.json` 中执行[背景专项拆解](../../app-asset-workflow/references/background-decomposition.md)，沿用 V2.1 整批确认。先从主稿与差异稿中移出交互物、世界地图、角色、棋盘和 HUD。屏幕空间装饰按实际运动、适配、遮挡和复用需求决定是否拆图。允许共同裁切的静止环境只保留一张[满幅底图](#background-adaptation)。场景各层独立停靠，不能套用控件的 `layering` 父子结构。

**底图**　只有单图时可沿用素材说明。拆出独立装饰时，在原有 `production.background` 中加 `decomposition`，用 `merged` 列出保留的环境、`reason` 说明合并依据、`fill` 说明前景移开后怎么补齐。独立装饰由实际关联自动汇总，不再抄一份清单。

```json
{
  "merged": ["天空", "远山", "草地"],
  "reason": "始终静止，使用同一裁切窗口",
  "fill": "补齐棋盘和右侧花枝后的山谷与草地，移除棋盘轮廓和投影"
}
```

**独立装饰**　每层使用独立的 `role: "asset"` 组件，`production.transparent: true`，在该组件的 `production.backgroundLayer` 写入以下内容。组件与底图均挂在 `viewport` 根，`parentId: null`。装饰按 `fixed` 和原始帧尺寸双轴停靠，`overlaps` 指向底图及实际相交的下层，`zOrder` 高于底图。棋盘、角色和 HUD 仍按各自职责装配，禁止将装饰用作其父级或定位参照。

```json
{
  "baseId": "forest",
  "depth": "near",
  "triggers": ["anchor", "reuse"],
  "reason": "花枝须停靠右下，换关可单独替换",
  "fill": "补齐被道具栏遮挡的叶尖，保留透明轮廓，不带草地"
}
```

- `baseId` 关联覆盖本层全部 `stateIds` 的底图。景别从远到近用 `far`、`middle`、`near`、`foreground`，`effect` 依据实际层序。互斥状态各用自己的图层。
- `triggers` 至少一项。独立停靠用 `anchor`，位移用 `motion`，遮挡用 `occlusion`，复用用 `reuse`，状态切换用 `state`，视差位移用 `parallax`，独立加载用 `loading`，独立延展用 `extension`。这里记录屏幕装饰的代表帧，实际滚动、序列帧、世界视差及加载仍走原生专项验证。
- V2.3 工坊提示会区分底图保留物、独立层排除项和补全要求。独立层使用透明单帧，允许图集选帧，省略 `fit` 或填 `contain`，禁止拉伸、网格、九宫格。先核对素材再装配。
- V2.4 输出 `backgroundLayerPreviews`，包括有前景时的纯底图 `base`、独立透明图 `layer`、按状态与实际层序生成的背景组合 `composition`。相同装饰集合共用组合图，主稿只有单底图时省略重复预览。V2.5 随原预览一起冻结。

**V3 实测**　每个组和状态在 `observations[].backgroundLayers` 中按底图的每个冻结画幅提交独立层实测。示例为宽 1080、高 1920 的视口中原尺寸 120×160 的右下装饰。按基准停靠框核对各画幅，不能把底图的缩放带入装饰层。`motion` 或 `parallax` 还要提交同一坐标系的 `motion` 轨迹，例如 `[{"timeMs":0,"x":960,"y":1760},{"timeMs":200,"x":954,"y":1760}]`。机器验证坐标、层序、输入和位移记录，接缝、残影、遮挡和动画效果由用户在 V4 判断。

```json
{ "id": "branch", "baseId": "forest", "parentId": null, "zOrder": 1, "receivesInput": false,
  "viewport": { "width": 1080, "height": 1920 },
  "bounds": { "x": 960, "y": 1760, "width": 120, "height": 160 } }
```

<a id="background-adaptation"></a>

### 2D 游戏背景适配

按[背景分层与适配](../../app-domain-toolkit/references/reference-asset-full-bleed-background.md#game-background-layers)先决定哪些层需要独立停靠、滚动、遮挡或跨关复用。静态单图即可满足时保留一张。V2.1 在基准主稿确认构图，简报的 `constraints` 说明支持的比例和构图重点。V2.2 只对屏幕空间满幅装饰底图使用下列字段。独立花枝等用普通组件和相对布局，世界、地图、视差与循环层由对应相机和原生场景合同控制。纯色填充和弹窗蒙版沿用各自规则。

**V2.2**　拆解审阅中的 `role: "background"` 对应正式组件 `role: "asset"` 的 `production.background`，保持同一标识。布局框为完整视口，`parentId: null`、`root: "viewport"`、双轴 `center`、`sizePolicy: "fit"`，不接收输入，不作为前景父级或参照。前景按相交关系声明 `overlaps`。同一状态只使用一张不透明底图，互斥变体分别声明。下例为组件的 `production`，基准视口为 1080×1920。

```json
{
  "method": "direct-image-generation", "width": 1440, "height": 2520, "transparent": false,
  "material": "纸雕森林", "lighting": "左上柔光", "state": "晴天",
  "background": {
    "protectedRect": { "x": 180, "y": 300, "width": 1080, "height": 1920 },
    "viewports": [{ "width": 1080, "height": 2520 }, { "width": 1440, "height": 1920 }],
    "sourceFocus": { "x": 0.5, "y": 0.5 }, "targetPoint": { "x": 0.5, "y": 0.5 }
  }
}
```

`protectedRect` 以正式源帧左上角为原点。焦点与落点均为归一化坐标，默认居中。`viewports` 列出该底图实际支持的最窄、最宽及必要的切换边界，固定画幅只填基准值。控制器自动加入基准画幅、去重，写入布局节点的 `background`，按源帧推导四边 `bleed`，用 `cover-v1` 逐幅检查保护区。若有侵入，优先扩图或调整焦点，必要时独立构图。不能缩小保护区掩盖关键物被裁。适配变化纳入 `assess-change` 的 `adaptation`。

**V2.3–V2.5**　生图仅向保护区外延展环境，补齐被前景遮挡的部分。原图或图集选帧须满足目标尺寸且全帧不透明。素材行省略 `fit` 或写 `cover`，不使用网格或九宫格。基准组合预览按冻结焦点裁切。额外画幅的底图单独输出为 `backgroundPreviews`，供核对延展与裁切，不代替有棋盘、角色和 HUD 的完整场景验收。

**V3–V4**　`runtimeNodes[].bounds` 填基准视口中的可见框。每个实际使用状态在对应的 `observations[].backgrounds` 按布局中每个画幅提交一条实测，含基准画幅。示例为 1080×2520 长屏的一条，`id` 为组件标识，`sourceSize` 为实测帧尺寸，`bounds` 为相对视口左上角的裁切前显示框，可有负偏移。禁止照抄预期值，漏报、重复、串组、启用输入或偏离冻结焦点均阻断。V4 由用户对照实机或运行画面判断图层、遮挡、阅读与裁切效果。

```json
{ "id": "forest", "viewport": { "width": 1080, "height": 2520 },
  "sourceSize": { "width": 1440, "height": 2520 }, "receivesInput": false,
  "bounds": { "x": -180, "y": 0, "width": 1440, "height": 2520 } }
```

### 九宫格制作与实测

使用正式二维 `visual-target` 的项目在 V2.2 的 `asset` 组件中填写 `production.slicePolicy`。`production.width/height` 写正式小图或图集选帧尺寸。按[胶囊底板与中心拉伸](../../app-ui-layout/references/relative-layout.md#胶囊底板与中心拉伸)在 `material` 说明安全切线与可伸展依据。以下为高度 105、目标宽 152 至 178 的示例，切线和倍率须按实际素材确定。

```json
{
  "shape": "capsule",
  "border": { "left": 63, "right": 63, "top": 5, "bottom": 5 },
  "maxStretch": { "x": 2, "y": 1 }
}
```

`frame` 用于固定角边的框体，`capsule` 用于左右端帽随高度定型的底板。中心两轴上限均为不小于 1 的有限数，胶囊纵向上限固定为 1。Cocos、Phaser、Three.js 现有合同不接受上下均为零。V2.3 素材行的 `nineSlice` 必须等于 `border`，省略 `fit`。登记、复用和预览按每个实际单元核对显示尺寸和伸展上限。更换高度或端帽时重新选择匹配规格。

V3 在各消费组与状态的 `observations[].nineSlices` 逐组件提交实测。下例为一条读数。使用 `grid` 时按选中的零基格号逐格补 `cell`，非网格省略。

```json
{
  "id": "confirm-skin",
  "sourceSize": { "width": 152, "height": 105 },
  "border": { "left": 63, "right": 63, "top": 5, "bottom": 5 },
  "displaySize": { "width": 178, "height": 105 },
  "scale": 1, "transformScaleX": 1, "transformScaleY": 1
}
```

`id` 对应拆解组件，源帧和边界从生效资源回读，`displaySize` 为实际单元的逻辑尺寸。`scale` 为固定边倍率，无专用属性时从实际边宽换算。两个变换值为剔除设备映射后的自身及祖先合成倍率。代表状态用同次 `runtimeNodes` 核对，其他状态按各自冻结组件框核对。重复、漏报、串组、倍率偏差或中心超限均阻断。保留各栈原生读数与极值实测，视觉效果交用户检查。

### V2.3 独立素材

先核对复用与源文件导出条件。逐件选择制作方式时同时评估轮廓和材质。简单胶囊形状带细密颗粒、立体厚度和多层光影时优先原图参考编辑。平面几何、线条和有限渐变能准确复现时选 SVG。沿用已冻结的项目路线。

V2.2 给直接生图项派生 `production.referenceEdit`、`editPrompt` 和有序 `references`。对需要精确保留的底板、图标、装饰，在拆解稿的 `production` 中按下例明确编辑范围。省略整段时按已有任务生成默认说明。比例优先取主体标注，缺少主体数据时只引用参考区比例。普通图片避免非等比拉伸，按[正式尺寸](../../app-asset-workflow/references/technical-processing.md)处理制作源。

```json
{
  "referenceEdit": {
    "preserve": ["正视胶囊轮廓", "糖粉颗粒、内沿凹槽和暗红底边"],
    "remove": ["直接捏文字及文字投影", "定位线、背景和其他按钮"],
    "fill": "按周围纹理连续补齐文字遮挡的粉红面板和被标记覆盖的边缘",
    "aspectRatio": 3.18
  }
}
```

将任务中的 `references` 写入 `generationInputs.references`，按顺序传入真实图像。完整主稿说明上下文，差异稿决定对应状态，定位副本仅标明目标，同源裁片用于还原细节。无需定位或裁片覆盖整图时省略相应副本。实际提示词须含本件 `editPrompt` 原文。工坊回填传 `generationTaskPath`，任务内填写实际 `imageRef`、`prompt` 和逐项取自附件 `imageRef` 的有序 `referenceRefs`。记录校验可发现缺件、错序和串用，工具实际接收情况仍需保留真实回执。

先填[生产分组底稿](../templates/production-groups.json)，按[美术来源](version-visual-gate.md#module-art)交实际导入报告。底稿不填 `visualTarget`。UI、HUD、世界内容与供数分开，记录依赖和状态。按 `tasksRef.tasks` 并行派发美术任务。每个任务携带同一主稿、局部区域、全局规范、尺寸、透明背景要求、材质、光照和状态，禁止只凭文字重新设计。角色和动画沿用同一角色基线。

对已登记分层依据的对象，按 `tasksRef.tasks[].layering` 的 `mode` 交付。`whole` 保留完整固定外观，`layer` 只制作该任务的 `artTarget`，不得混入同控件其他层或运行时文字。即使参考区域相同也要分清归属。若当前层在主稿中不可见，先提交展示该层的差异稿并确认，用 `referenceStateId` 绑定对应状态后再派发。`ownerId` 指向原组件，`reuse` 和 `runtime` 说明该层的用途。是否沿用已有文件仍由 `production.method` 和原始证据决定。

`assets.json` 用 `{assets:[{componentId,assetRef,recordRef,transparent}]}`。没有独立素材时交空数组。帧区、九宫格、网格和铺设策略见[素材组合](../../app-ui-layout/references/target-preview.md)。每个 `recordRef` 引用独立 JSON，包含 `workItemId`、`componentId`、`tasksRef`、`assetRef`，另按来源补齐下表。

| 来源 | 其他字段 |
| --- | --- |
| `kind: "asset-production"` | 按任务原样带入 `masterRef` 和 `region`，填写与拆解一致的 `method`。`direct-image-generation` 必须绑定实际 `prompt`、`referenceRefs` 及制作原件 `sourceRef`，无需处理时原件可与正式输出相同。`svg-to-png`、`artist-export`、`animation-frame` 使用真实美术源 `sourceRef` |
| `kind: "asset-reuse"` | 填写 `reason` 和 `sourceRef`，原始导入报告需有 `workItemId`、`stack`、`groupIds`、本栈正式导入 `category` 和含该路径的 `outputs`，有 `status` 或 `verdict` 时须为 `PASS`。也可指向原 V2.3 素材清单，复核 `tasksRef`、`groupsRef` 及对应的原始记录、消费组和资产路径 |

复用原稿时，任务区域、约束、状态和素材均未变化的组件由控制器自动生成复用记录。跨工作项继承沿已核实的整稿来源回查原工作项。逐层核对任务、消费组及其状态、美术目标、正式文件与透明要求，禁止循环转引。导入报告须在所属工作项的 `productionEvidence` 登记，实际覆盖消费组或其直接依赖的素材组，并列出该输出。复用时不接收额外素材行。逐件复用按旧清单追溯到实际制作记录或原始导入清单，不能将已选新制的任务改交历史素材。新制与追溯原件按同一制作方式核对。直接生图的制作原件与参考附件分离，SVG 保留真实矢量源与对应尺寸的 PNG，动画帧保留可读取的图像来源。主稿、差异稿、交稿原图和各组件参考附件均不能充当独立素材。普通独立图片禁止非等比拉伸。程序只绘制纯色基础填充，可做布局、文字排版、裁切、进度控制、关卡装配及已有资源的动画或 Shader 形变。纹理、边框、图标、立体按钮、角色与插画必须使用正式资源。

### V2.4 与 V2.5

`statePreviewsRef` 指向逐态索引。按状态先完成实际层序合成，再按差异稿落点取同尺寸局部。每项含 `stateId`、`bounds`、`sourceRef`、`materialRef`、`assembledRef` 和组件位置。没有文字的状态共用成图。单图上限 16 MiB，本批状态派生图合计上限 256 MiB。V4 用状态选择查看原稿、无字组合和叠字结果。代表状态另有正式运行三图，差异态不能借用主稿运行画面。

控制器使用正式素材和推理布局生成组合预览及独立标注图。按[可见边界与偏差校验](visual-fidelity.md)冻结 `layerMetricsRef` 和 `fidelityRef`。检查原件与选帧尺寸、透明边缘、层级、越界、重叠、裁切和动态模板。预览、标注各用独立文件，不得与设计稿或素材共用同一文件，换路径或硬链接也不成立。标注层不进入正式画面。组合命令不接收外部预览图。冻结前复算布局并核对[生产组结构](../schemas/production-groups.schema.json)、导入和全链引用。文件换版、跳步、改名、使用失效引用均不能进入 V3。

## 运行还原与终审

九宫格逐状态提交[底板实测](#九宫格制作与实测)，同时验证文字、图标和触摸区域未随底板变形。不能只凭整体布局框一致判定还原。

有蒙版时，按[弹窗蒙版校验](../../app-ui-layout/references/target-layout.md#弹窗蒙版校验)在对应组与状态的 `observations[].dialogBackdrops` 提交实测记录。模态蒙版在代表状态的 `runtimeNodes` 还须给出全屏 `hitBounds`。

V3 从正式入口触发代表状态。用当前证据目录的独立 PNG 在证据清单登记一项 `category: "runtime-capture"` 的 PASS 文件。它与设计稿、组合图和布局标注各有独立来源。按[原始运行观察与报告](version-visual-gate.md#module-observations)在 `module-observations` 和 `module-runtime` 中保留一致的 `visualRestoration` 和逐组逐态实测，每个出现美术的状态都绑定该状态的资源或纯色值。切换状态时检查共用层保留、互斥层退出、实时文字显隐和更新。`observations[].art` 只登记当态实际显示的目标，预加载资源不计入。

`module-runtime` 补 `visualRestoration`，写 `source: "runtime-capture"`，原样绑定 `stateId`、`viewport`、`safeArea`、`masterRef`、`layoutRef`、`assembledPreviewRef`，以及 `runtimeImageRef` 和实测 `runtimeNodes: [{id,parentId,zOrder,bounds}]`。动态节点补 `itemCount`。另按[跨栈采样约定](visual-fidelity.md)采集 `visibleBounds`、实际字体和 `variantNodes`。先换算到同一目标设备的设计坐标，核对代表状态下的实际父子、数量、尺寸和位置。其他设备按适配规则复验。不得把设计值直接复制为实测值。

V4 [审阅卡](stage5-review-cards.md#用户决定与现有门禁)提供主稿、组合预览和实际运行画面，可并排、切换、同步放大、定位组件与重置。机器仅核对文件、结构、几何、消费与来源链。视觉效果由用户检查，不自动分析截图，不自动发起真机验收。

| 用户指出的偏差 | 先评估，再处理 |
| --- | --- |
| 设计目标、整体风格或整体布局 | 回到对应基线或 V2.1，重做受影响的设计 |
| 原稿正确，测量、拆解、素材或组合有误 | 按[同稿纠错](visual-fidelity.md#同稿纠错)填写 `repairCause`，保留批准并从根因所在步骤重做 |
| 工程坐标、适配或实际消费 | 仅工程实现变化回 V3，保留有效 V2，更新运行证据 |

修改前按[修改影响](change-impact.md)核对父级、邻组、定位参照、热区、字体、适配和复用方。回到 V4 后只确认新版本。

## 旧项目接续

已终审的模块保留原决定，缺少完整视觉依据时先[只读诊断](task-details.md#integrity)，恢复本轮真实收据和分组。无法恢复时另开生产批次重新送审，不凭历史验收豁免。尚未验收的旧 V2、V3、V4 候选缺少完整视觉依据时，先 `visual-target --step migrate --dry-run` 核对受影响范围，确认需要回退且取得授权后再执行 `visual-target --step migrate`。控制器保留 V1 决定和历史材料，隔离过期生产、运行与待验收记录，返回 V2。若已有完整设计稿和可核验的交稿来源但没有人工决定，保留原件送审。缺稿或原件失效时，从新简报开始。已在干净 V2 的工作项无需再退。已有工程、关卡逻辑、素材和动画保留，按新主稿逐项判断复用。不得将旧画面验收结论移入新候选。
