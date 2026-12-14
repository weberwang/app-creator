# Unity 视觉工作流

3D／2D 世界与 UI 先按[实现分流](../../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)区分。3D 世界默认直接制作正式场景，V1 由 AI 评估空间风险。低风险直接推进，中风险验证关键组件或使用局部灰模，高风险使用分区或完整灰模并在引擎中运行。2D 使用平面布局、正式工程及功能用例，不制作灰模。HUD、菜单及 App 按原界面流程推进。整体场景联合单次审查及人工空间／方向确认后，再安排模型规格并按风险确定首件验证。公共控制器可显式选择[无图 3D 场景合同](../../app-workflow-control/references/world3d-scenes.md)，无需图片目标或 V3 双图确认。下文图片目标、全局选稿及 V3 双图条款适用于图片／UI 路线；Unity 旧原生图片工具若不支持无图合同，保留其适用限制，不伪造图片或证据。

第 4 阶段制作并冻结全局视觉方向及代表稿；V1 确认模块完整方案，V2 生成并确认全状态、全进度模块稿，V3 拆解，V4 准备资源，V5 完整实现并验收。A0–A6 表示动作风险，F0–F4 表示质量门。

在模块任务中完成范围和分流。图片／UI 路线的 V2 真实目标图、V3 拆解图和布局图、V4 正式资源、V5 实际组合与运行交付按[阶段人工确认](../../unity-domain-contracts/references/stage-confirmation.md)逐项确认，V3 两张图分别确认；`world-3d` 按上述公共合同记录用户空间、方向、资源及显示确认。V5 确认后闭合。

普通图片按[图片优先的确认方式](../../unity-domain-contracts/references/simplified-workflow.md#图片优先的确认方式)直接制作真实候选；动画素材例外，须先说明设计理念和动作方案、取得用户确认后再制作，完成后仍验收真实素材。分析、技术合同、布局决策和提示词由代理内部维护；已确认目标内的修订直接给修改前后对照，决定性需求歧义才暂停受影响内容。图片／UI 路线 V3 拆解图和布局图分别确认；V4 只验收正式资源与导入，可提供临时组合预览；正式组合和布局校准在 V5。

## 全局视觉基线

生成方向候选前，必须按[通用分析的统一执行要求](../../app-creator-workflow/references/professional-conventions.md#product-market-research)核对市场、竞品、受众与参考四项分析及其与当前视觉 brief 的对应关系；有效结论核实后复用，缺失或变化部分由产品策划与视觉制作按职责补齐后再生成。

图片／UI 路线按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)先确认画法，再提交三张分别探索不同配色、光影和氛围的 `generated` 草图。初轮比较三组视觉效果与适用的角色第一印象。按反馈调整后，最终选定的代表稿须在主题贴合、受众适配、玩法可读、观看舒适和美术完成度五项均为 `PASS`，根据确认稿确定三层规则。每张候选的 root generation 记录中，`workItemId` 必须与根证据的 `producerWorkItemId` 匹配。将选择证据写入 `Work.globalVisualBaselineSelectionRef`，对象形如 `{path: "..."}`，路径和内容遵循[视觉基线合同](../../unity-domain-contracts/scripts/runtime/visual-baseline-contract.mjs)。有角色时，代表稿确认后继续确认角色设定，再将确认稿一并交接。适用的既有选择证据可跨 Work 复用。

图片／UI 路线在阶段 4 建立或替换全局基线，场景 V2 沿用该方向制作真实目标图。纯工程 `FOUNDATION` 没有视觉依赖时无需等待选图；只有实施包声明 `visualBaselineRequired=true` 时才要求引用有效的全局选择。

## 场景视觉目标与 Visual Bible

图片／UI 路线在第 4 阶段确认并冻结全局方向，V2 基于该方向制作并确认本模块全部适用流程、状态与进度的设计，V3 拆解同一确认稿。既有对象按公共 `reuse-visual` 复用有效依据；模块目标变化在 V2 修订确认，全局方向变化回第 4 阶段。

Visual Bible 记录色彩、材质、光照、镜头、字体、图标、动效、可读性、技术预算、允许复用和禁用项，并记录来源版本与位置。验收按实际画面和已确认要求判断；目标内普通实现修复无需重复确认未受影响决定，目标或布局依据变化时更新受影响合同并按既有规则处理。

第 4 阶段依据主题、受众和核心循环整合观看情境及关键事件的[反馈意图](../../app-stack-unity/references/native-contracts.md#mode-unity-game-juice)。V2 复核这些内容在已冻结稿件的对应关系。美术质量及 V5 证据按[美术质量合同](./art-quality-contract.md)记录。

## V1 模块方案确认

确认本轮范围、规则、输入、进度、跨场景交互、状态与验收用例；3D 世界按空间风险核对适用的验证结果，2D 和界面使用正式工程与功能用例。完整功能在 V5 实现并验收。

## V2 场景定义

生成全局方向候选、场景完整效果图或显示层宿主上下文图前，按[游戏内文案](./game-copy.md#效果图生成)先明确判断、场景线索、行动、反馈与精确信息，再分离内部规格与玩家可见表达。实际提示词列明承载面、朝向、归属、触发范围、代表状态及允许文字、图标和数值，不直接继承灰模调试标签、阶段说明与任务解释。位置相关交互保持真实空间语义，贴地付款区不能任意换成悬浮牌或屏幕卡。多个候选共用同一内容与示例数值，各自描述完整视觉方案；真实生成记录保留实际提示词。原方案覆盖相关状态的显隐与恢复，静态图不证明动态行为；实现后验证，显示是否正确仍由用户看图确认。

图片／UI 路线记录已验证的功能契约、目标视口、相机、状态和输入轨迹；需要时可查看静态草图。新建且包含可见画面的图片目标 Work Item 先生成完整 V2 效果图；已确认的 V2 图是 V3 拆解与布局、V4 资源验收、V5 正式接入的持续视觉目标。草图用于表达结构，交互通过正式工程验证。同时给出稳定节点 ID、`parentElementId`、语义分组、渲染顺序、Anchor、Pivot、安全区、遮罩、资源槽，以及适用的 UXML/USS/UIDocument、Canvas/RectTransform 或 GameObject/Component 结构。屏幕 UI 按[布局与节点树规则](./ui-layout-and-hierarchy.md)区分全屏背景、安全区内容、常驻 HUD 和独立显示层；父子须有实际布局或行为依赖。

独立生产资源是按目标重建部件，不是重新设计；同风格不能代替同目标，后续生成素材、拆解图或阶段确认不得静默替换 V2 基准。禁止裁切、抠取参考图作为正式资产只限制资源取得方式，仍须保留目标的构图、主要轮廓、配色、材质、光影与视觉层级。用户实质改变目标时沿用既有受影响范围确认，保留原目标及真实确认记录，不新增阶段或重复确认。

如果场景基于参考图还原，明确 `usability` 或 `exact`。默认 `usability` 检查边界、裁切、遮挡、可读性、状态和交互，同时保留上述显著视觉特征；未要求逐像素还原不意味着允许改变这些特征。仅用户明确要求精确还原时使用像素容差和完整矩阵，不新增通用像素相似度阈值。

回对功能/场景阶段的[共享资源规划](./shared-asset-usage.md)：核实共同消费位置、状态、尺寸、视觉要求和差异；未定项保持候选，明确同一部件才交给 V3 统一生产规划，不因共享功能强行统一不同场景美术。

## V3 拆解与布局确认

以下拆解图、布局图及双确认只适用于图片／UI 路线。`world-3d` 按公共无图 3D 合同交接模型身份、尺寸、原点与接口，并持续绑定已确认的整体空间及方向；不生成拆图或布局图来凑门。

先按[文本与色彩拆分路线](./visual-decomposition-routes.md)从 V2 的显著文字造型、底板、填充、边框、图标、光影、装饰和空间结构反查覆盖，不能只列功能名称。每项对应稳定编号、生产归属、消费节点及状态；原子资源内部包含的特征也须明确归属，系统文本和原生绘制同样进入编号清单及标注。路线判断及合并边界依该文执行，拆开来源仍保持原功能组件的交互、状态、本地化和布局联动。屏幕 UI 的机器布局包以 `decompositionElementId = splitPlan.items[].id` 对应拆解身份，并以节点 `id` 对应该 item 的 `targetPrefabNodeIds`；Prefab/Scene 结构、正式装配和 V5 实测沿用同一节点 ID、父级、`semanticGrouping` 与完整 `layoutBinding`。当前 `stateId` 和 `displayLayerId` 范围内的节点逐项对账，纯结构容器、原生文本与填充都要进入拆解映射。

再按[公共资源登记与使用](./shared-asset-usage.md#v3-查库与绑定)查询已登记字体、贴图、材质、图标和组件。合格复用保留本场景拆解编号并绑定公共资源身份及消费节点；无合格资源才安排独立生产，多个确定消费者共用同一来源和唯一所有者。

### 图片框选与标注交付

向用户展示的 V3 拆解说明只输出可直接查看的图片：在冻结的 V2 完整效果图上逐项框选，以稳定编号对应 `componentId`，用引线连接图内中文标注。标注说明元素用途、资源来源、父子/同组关系、装配方式和生产边界；无需生产的项也须明确标出。框选只表示目标图中的位置，不作为推断父子关系或裁切正式资源的依据。

拆解交付先展示编号框选图及图内说明，用户确认后再生成布局图。布局图应明确参照区域、节点层级、定位与约束、适配行为和关键视口，随后单独提交第二次 V3 确认。两项均通过后才能开始 V4。图例、工作项、阶段、版本、验证结果和待确认范围可写在图内；不得仅交付路径或链接。标注不得遮挡关键画面或相互重叠；内容过密时使用总览图加局部放大图，沿用同一套编号。不同状态或独立显示层分别标注，覆盖拆解项后再提交确认。

### 内部拆解合同

结构化合同用于规划生产目标与边界，内部保存且与标注图使用相同编号，不作为用户侧文本拆解输出。目标内的实际生产修复在交付或验收记录说明；目标、布局依据或范围变化时更新受影响合同，规格与 V2 矛盾属于缺陷。冻结目标、人工确认及相关证据引用由公共控制器按合同核对内容身份和摘要，摘要不证明用户身份。仅依据已确认设计参数、人工标注或明确授权的自动图像分析结果记录结构；截图默认由用户检查。对可见元素建立稳定 `componentId` 和状态矩阵，选择 Unity 视觉来源 `IMAGE_ASSET`、`UNITY_NATIVE`、`REUSE`、`MODEL_3D`、`MATERIAL` 或 `VFX`，并记录 `semanticGrouping`、`visualRouteAnalysis`、`assemblyAnalysis` 与 `layoutBinding`：

每个布局计划分别用 `splitPlanRef`、`prefabStructureRef`、`prefabAssemblyRef` 的 `{path}` 指向目标工程的真实工件；路径不替代确认事实，也不得为填字段而新造人工审批。已有 `APPROVED` 拆解及 `USER`/`ASSET_MAP` 确认沿用原记录；Prefab 结构按同一 V3 事实核对，不增加确认门；装配引用从 V5 起纳入检查。`hierarchyRelation` 仅使用 `PARENT_CHILD`，同级节点共享同一实际父节点 ID；`semanticGrouping` 只记录语义归属，整体组合关系使用 `centerAlignment.memberIds`，不因此创建层级。根几何 `viewport`/`safe-area` 是既有逻辑根参照，不假定存在同名 GameObject；除此之外的业务 `parentElementId` 必须是真实直接父节点 ID。

文本节点只登记冻结目标实际存在的玩家可见文字、数值及其来源，不从 GDD 追加说明。图内拆解标注属于审阅辅助层，不能成为正式界面的说明面板；原子资源继续忠实还原所属区域，不能借文案精简删改冻结文字，也固定本地化文案按文字路线从 JSON 生成语言/状态图片，动态数值与插值保持可组合或可更新，不能固化为不变结果。

屏幕 UI 的 `layoutBinding.uiLayout` 必须说明分组依据、布局控制者、尺寸、溢出、安全区和命中策略。先按[节点树规则](./ui-layout-and-hierarchy.md)判断组件根与子节点；底板可兼任根，功能父级与位置参照分别记录。场景 UI 相对场景内容区域大小停靠，弹窗内部默认有底板时相对底板、无底板时相对屏幕。机器引用使用 `positionReferenceId`，`constraints` 与 `resizePolicy` 补充边界理由和重算策略。拆解确认后按[机器布局包](./ui-layout-plan.md)派生并检查严格/组合居中、参照依赖和显式越界，布局图消费同一派生结果；不得用效果图距离或元素类型代替依赖证据。

- 目标节点、路径、bounds、逻辑尺寸、Pivot、PPU、Border、透明、色彩空间和状态；
- TextureImporter/SpriteAtlas/Addressables/字体/材质/模型导入约定；
- 资源来源、许可、Unity GUID、复用理由和替换策略；
- 非文字静态特色外观的独立生产结论，文字保留 JSON 与统一绑定，原生效果无法还原时直接图片生产，以及[文字路线](./visual-decomposition-routes.md#文字路线判定)和[填充路线](./visual-decomposition-routes.md#色彩填充路线判定)的显著性、变化/复用需求与替代依据；`UNITY_NATIVE` 只能由文本、动态数据、布局、基础几何、进度、粒子或 Shader 的资格证据支持，并完整实现方案要求保留的外观与状态；`REUSE` 的精确 GUID、源路径、实际 Importer 设置和消费节点；
- 基础几何资格只用于 UI/布局、技术占位、碰撞和非模型资产的原生渲染用途，不允许把正式可见 3D 模型从 `MODEL_3D` 改为 Unity 创建；建模、贴图、绑定和动作按[3D 生产流程](./3d-asset-workflow.md)分配，不能按图片或原生体块路径替代；
- Scene/Prefab/UXML/UIDocument/Canvas/Transform 的结构化装配；单区域不得使用 `COMPOSITE` 或整屏截图，`fullScreenCapture` 必须为 `false`；
- 图片框选与图内中文标注的 annotated preview、内部完整覆盖记录和生产/验证责任。

存在实质视觉取舍、来源授权或外部生成成本时另行请求精确 `USER_DECISION`；无此类取舍也必须取得 V3 阶段人工确认。未确认视觉生产边界前，不导入该目标的正式视觉资源或进行视觉装配；V1 可按授权先实现正式功能。禁止裁切、抠取、放大或轻微修饰参考图/高保真图充当 Sprite/纹理，禁止整图铺底冒充结构化实现。

对需九宫格的 UI 资源，在 V3 标注是否适用；适用时遵循通用九宫格规范，规划紧凑小图源图像素尺寸（宽高不大于目标显示框与最小目标尺寸，采用小图拉伸放大、禁止大图缩小）、Unity `Sprite.border` 四边值（left、bottom、right、top）、最小目标尺寸和内容内边距，且运行时 sliced 倍率固定为 `1`。V3 列出需动画的元素、状态与事件，动作意图、独立时间轴、关键事件、循环／中断、消费者与资产生产者随拆解交付。新增二维动画按[动画意图合同](./animation-intent-contract.md)使用帧动画，每个动作从生图和视频抽帧中二选一。适用的三维动作或明确指定的既有骨骼维护按原生交接。

## V4 正式资源生产与导入验收

3D 资源生产遵循[3D 流程](./3d-asset-workflow.md)，不转成图片任务。V4 可创建和验证资产自身的资源级 Prefab；本节禁止的正式 Prefab 接入指宿主场景的装配、交互接线与布局校准，不包含角色资源内部必需的 Renderer/材质/LOD/Avatar/Animator 结构。场景级装配仍在 V5，详见[资源与场景边界](./asset-pipeline.md#前置)。

按拆解计划逐项独立生产或复用，图片子代理交接与生成后合格检查按[视觉资产生产规则](../../app-stack-unity/references/native-contracts.md#mode-unity-game-visual-assets--生产规则)执行，始终携带原始 V2 与所属区域的保留要求。位图、模型、材质、字体、音频和 VFX 使用其真实 Importer 与平台设置；Unity 管理资源与 `.meta` 同步进入所有权和证据。UI/2D 位图生产默认 `sourceScale=1`，平台预算或像素美术合同另有明确批准值时才改变；运行时不使用固定 Web DPR，而读取 Unity 平台、Canvas/PanelSettings、Camera 和动态分辨率事实。SpriteAtlas、压缩、MipMap 和 Addressables 由 Unity 预算决定。

原生文本与填充同样按 V3 编号实现、绑定消费节点并参与组合验收；核对字体/字形覆盖、所需材质效果、表面复用、共同裁切边界及状态同步。不能把原生项从生产覆盖记录中遗漏，也不能在接入时静默用默认字体、纯色矩形或固定进度替代已确认外观与可变行为。

公共资源在本阶段交接时按[登记同步](./shared-asset-usage.md#v4-登记同步)由指定单写者合并独立事实到 `docs/asset-register.yaml`，核对许可、实际 GUID/Importer 与场景装配绑定后交给后续消费者；生产者不能并发覆盖总表，也不能把导入技术通过当作可复用或人工视觉通过。

生成式透明位图可采用“生成不透明单一纯色背景 PNG → `app-asset-workflow/scripts/remove-background-local.mjs`（调用方式见[素材技术处理](../../app-asset-workflow/references/technical-processing.md)） → 尺寸归一化 → Unity 导入”。必须显式指定背景色和容差，推荐启用 `--require-solid-background`，保留原图、输出图、背景色、容差、删除像素和深浅底预览；只有去背景记录为 `PASS` 的输出才可成为图片任务候选。工具自行生成的 SHA 不参与验收。该路线不适用于参考图裁切/抠取，也不能处理复杂背景、毛发、玻璃、发光或半透明边缘。

完成正式资源生产、导入与资源级验证，核对来源、许可、GUID、Importer 和资源本身的质量。可生产并验证资产自身的资源级 Prefab，用临时预览检查资源关系，但不得在 V4 完成正式宿主 Scene/场景装配 Prefab/UI 接入或布局校准；资源级验证与临时预览不代表场景实现完成。

图片／UI 路线的静态资源直接提供图片画廊或可放大的 V2 相关区域/输出对照。V4 可展示临时资源预览；V5 提供原始 V2 与正式 Unity 组合的并列对照，注明状态、视口及适配差异，必要时补充同编号局部对照，不能只展示最新生成图或返修前后图。`world-3d` 展示实际正式场景、模型消费及已确认空间／方向依据，供用户人工检查；不补造 V2 图片。文字列出已知差异和未决项；源素材检查与运行显示确认分开记录，不以工程通过推定视觉通过。组合与 V5 运行时沿用同一玩家可见表达、本地化键和真实数据来源，详见[文案接入规则](./game-copy.md#资源拆解与界面实现)。

九宫格资源须回读 Unity 实际 Importer/Sprite Border 与源尺寸，确保按紧凑小图拉伸放大、禁止大图缩小、且 sliced 倍率（`Image.pixelsPerUnitMultiplier` / `unitySliceScale`）严格固定为 `1`，资源级检查与导入记录在 V4 完成。正式 UI 组合与布局按[布局校准合同](./layout-calibration.md)在 V5 用现有 Inspector、UI Builder 与 Undo 校准；需要时使用 Toolkit 测量几何并采集 Editor Game View。截图交由用户检查，不自动分析。详细边界见[九宫格 UI 合同](./nine-slice-ui.md)。

## V5 正式实现与运行验收

新增显示元素，包括普通增量、复用素材、原生组件与程序生成内容，均按[编辑器显示元素还原](../../app-domain-toolkit/references/editor-display-authoring.md)保存并回读其正式结构、资源和绑定；动态内容使用同源可编辑模板或生成配置及代表性编辑态预览。编辑态预览不得触发真实 SDK、网络或业务操作；缺少编辑器、保存或回读证据时标记未验证，用户人工确认显示效果。

单写者完成正式 Scene/Prefab/UI/玩法接入，删除灰模、占位 Mesh/Sprite/Material、临时对象和残留引用。随后在编译、导入和域重载稳定后运行 EditMode/PlayMode、Game View 多分辨率、交互轨迹、性能和资源消费验证；真实记录 Screen/GameView/backbuffer 或 RenderTexture、Camera pixelRect/orthographicSize/projection、CanvasScaler 或 PanelSettings、Screen.safeArea、方向/resize、EventSystem/InputSystem 命中、截图和状态轨迹。截图交由用户检查显示效果；除非用户明确要求自动视觉验证，代理不分析截图或判定视觉通过。

modal、popup、drawer、toast 等显示层在自己的 `DISPLAY_LAYER` Work Item 中验证打开、交互、关闭，以及焦点、输入、时间缩放和底层状态恢复；`hostSceneId` 只作上下文，显示层不阻断场景 V5。研发期不自动启动 Standalone/Player 或真机；设备证据仅在独立发布 Work Item 获明确授权后产生。

正式候选的主题贴合、受众适配、玩法可读、观看舒适和美术完成度须逐项 `PASS`。V5 按适用性覆盖 `normal-play`、`repeated-feedback`、`event-peak`、`overlap-peak`；不适用项必须记录理由，缺少运行证据的适用项为 `NOT_RUN`。美术和动态体验材料绑定当前 Work Item、候选和场景，由公共 Evidence Manifest 的 `art-experience-acceptance` 条目通过 `path` 引用；真实片段或截图由用户人工检查确认。机器侧参数和工程检查不代替视觉验收，具体标准见[美术质量合同](./art-quality-contract.md)。

### 文本与响应式合同

文字路线依据[完整还原标准及三种判定结果](visual-decomposition-routes.md#完整还原的判断标准)，逐项核对当前实现的字形、效果、排版和适用变化。V3 记录可追溯的能力依据与待验证项，不能仅因设计稿看起来复杂就归图片，或仅因插件支持某项效果就归原生；V4/V5 对实际组合继续核对，显示效果由用户人工确认。尚未核实的路线不得伪记为已验证通过；已确认不能完整还原时直接图片生产。

文本沿[固定 JSON 与统一绑定](text-and-localization.md)覆盖项目语言，逐语言声明 single-line 或 wrap，禁止截断。原生路线实测实际字体回退、字形、基线与容器；用户选择 TMP 后才执行[字体图集流程](tmp-font-atlas-workflow.md)。图片路线核对真实图片/字形资源、JSON 文案键及语言/状态映射、内容与边界，并实测切换或组合更新；不以原生字体组件属性代替图片证据。两条路线均覆盖命中、参数及生命周期变化，人工显示确认单独记录；合同与证据通过 `responsiveContractRef` 和 `contractVersions` 绑定。

## 失效规则

- 全局基线变化：只失效依赖该视觉事实的 V2-V5。
- V2 功能或结构变化：失效受影响的 V3-V5。
- V3 拆解、规格、节点或来源变化：失效受影响资源与 V4/V5。
- 资源内容、GUID、Importer、地址或材质槽变化：重验该资源及消费它的 V4/V5。

候选未变而证据过期使用 `revalidate`；字段或绑定错误使用 `repair`；只有上游事实或范围真实变化才 `return`。
