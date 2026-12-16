# 资产生产路线

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

示例中的相对脚本和文件路径按当前技术栈的原生资料与项目约定解析；运行前核对已安装的专业资源位置。

按[世界与界面分流](game-design-exploration.md#implementation-routes)执行 V1–V4。V1 确认模块方案并按需验证风险。正式二维新稿在 [V2.1](reference-domain-visual-sequence.md#正式二维显示) 由用户整批确认，再拆解布局、按组生产。V3 实现与验证，V4 由用户审阅定稿。

## 资产生产路线

> 适用技术栈：cocos、phaser、threejs。

`effect-image` 的 AI 合成栅格路线必须遵循“Effect-image 生成式位图忠实还原提示词合同”（见本栈配套资料）；本文件只负责路线选择、交付形态与阶段分工。资源文件的格式、Alpha、技术尺寸和切片合同仍按资源路线校验；显示层运行态默认使用 `visual_validation.mode=usability`，位置、尺寸、边距和换行允许合理偏差，只有明确 `exact` 需求才启用严格像素/全视口矩阵。

> 适用技术栈：cocos、phaser、threejs。

V2 为每个资源确定主路线，V2 按计划制作，并在机器清单记录场景或 shared 归属、源文件、运行时输出、接入对象/图层、关键验收、预算，以及当前冻结全局视觉基线的 ID、版本和适用锚点。风格指纹可选。所有路线执行“全局视觉控制约束”（见本栈配套资料）。正式资源继承当前有效基线并保留可编辑源文件，纯生成资产保留足以重现和审计的生成记录。局部资源沿用已确认的材质、光源、描边、角色比例和图标语法。

> 适用技术栈：cocos、phaser。

通用帧动画按“分类入口”（见本栈配套资料）选择用途。V2 完成[动画拆解清单](frame-animation-execution.md#animation-inventory)，说明目标感受、动作依据和每个动作[采用生图或视频抽帧的理由](frame-animation-execution.md#source-route-selection)。V2 按路线制作真实候选。生图核对首尾、关键帧和父图依赖，视频核验实际输入后抽帧。独立委托的逐帧审阅按专项要求执行。采样和正式播放均不超过 24 FPS。分辨率、条数和预算见“区域规划”（见本栈配套资料），来源、时间映射和最终真实序列见“接入合同”。静态图片仍沿当前交付合同，外部写入、付费和真机沿用各自授权边界。

## 正式视觉实现优先级

阶段 5 的游戏与非游戏模块都遵守本节。V1 识别美术需求，V2 按[完整效果图与布局](reference-domain-visual-sequence.md#正式二维显示)先由用户整卡确认主稿和必要差异稿，再按组确定来源，V3 核对实际消费，V4 由用户验收。早期原型中的临时画法不能直接转为正式素材。V2 分组记录与 V3 运行观察按[模块美术合同](../../app-workflow-control/references/version-visual-gate.md#module-art)交接。

1. 复用符合当前用途、状态、尺寸和外观的已验收素材或组件视觉资源。
2. 没有合格来源时，按确认稿独立制作、生成或引入正式素材。几何、边框、填充及适用的九宫格、遮罩和分层也按这一顺序评估。
3. **只有单一、均匀的纯色基础填充允许程序绘制**，可使用统一透明度。例如纯色底板、遮罩底色和进度条填充。即使只有一种颜色，图标、插画、装饰性轮廓、描边、纹理、渐变、阴影和发光仍须使用素材。不得将美术拆成多个纯色块或叠层拼画，也不得改用运行时路径、着色器或代码生成贴图绕过限制。缺少素材时补齐素材，不简化设计。

普通文字的字体排版、布局、数据驱动的实例创建、交互热区、非视觉遮罩与碰撞均沿用各自合同。程序可装配、裁切、缩放、切换和动画化已有素材。例如进度条的纹理来自贴图，进度值只控制可见宽度。修改素材时一并核对共享实例、尺寸、位置、裁切和热区。

游戏 App 的界面、HUD、弹窗和结算禁止套用 SaaS 后台风格。按游戏题材、玩家目标和操作节奏设计，不用管理侧栏、指标卡阵列或报表仪表盘组织游戏体验。实际玩法需要的卡牌、道具格和计分面板按游戏规则设计。非游戏应用按产品任务确定风格。

独立制作正式静态单图时，V2 按唯一 component × required state 按复杂度登记 SVG 重绘转 PNG 或直接生图路线及独立输出。项目明确冻结统一路线时沿用该决定。已有合格复用先按本节评估。样本验证沿用有效来源与技术证据，实际显示在 V4 集中审阅。详见[单图路线与 SVG 还原](svg-single-image-reconstruction.md)。

## effect-image 全元素视觉路线

> 适用技术栈：cocos、phaser、threejs。

对应实施单元的 `runtime_implementation.render_contract` 必须逐值镜像已冻结的 `native_suitability.render_contract`，并进入组内区域记录。改参后重验受影响的消费者。V3 每个原生区域还须提供 `native_runtime_evidence`，记录实际 `observed_method`、`observed_delivery_kind`、镜像冻结参数的 `render_contract`、`status=passed`、指向消费报告 JSON 的 `evidence`；`evidence_sha256`、`candidate_sha256`、`target_sha256`、`baseline_sha256` 和 `diff_fingerprint` 仅作可选追踪。`projectRoot` 可用时必须读取该 JSON 并复核实际内容：报告须声明 `report_schema='native-render-consumption/1.0'`、`consumed=true`，`region_id`、`scene_id`、`state_id` 必须匹配当前区域；`observed_method`、`observed_delivery_kind`、`render_contract`必须与 `native_runtime_evidence` 逐值一致。缺失、不可读、格式错误、任务归属或业务字段不匹配均失败；无关 JSON 文件即使 SHA 已登记也不能证明实际消费。只有规划参数而没有实际渲染与运行消费证据，或实际方法/参数/身份不一致，均不能通过。

> 适用技术栈：cocos、phaser、threejs。

`reuse` 使用[图片复用证据合同](#图片复用证据合同)锁定已验收素材和当前区域。交互场景交付原子部件并由正式 Scene 装配。

## 功能与场景阶段的共享规划

> 适用技术栈：cocos、phaser、threejs。

确定功能、拆分场景和显示层时，就在现有 GDD/场景资源规划中总结共用需求，不必等正式图片生成后才开始。逐项记录资源用途、消费场景/显示层、适用状态、尺寸与变换要求、共同视觉要求、必须保留的差异，以及共享或保持独立的理由。可同时标出可共享的局部部件，例如同一货币图标可共用，而不同主题按钮只共用文字或图标，不因此共用完整按钮皮肤。

> 适用技术栈：cocos、phaser、threejs。

已明确多个位置需要同一个视觉部件且规格一致时，可提前确定共享设计，在 V2 的 component/placements 和生产清单中安排一次生产、多处引用；尚未确定外观或使用条件时，只登记为共享候选，不合并不同部件的生产任务，也不声称已有 accepted 资源。功能相同或视觉相似不能单独决定共享。早期规划交给后续场景 V2 逐项核实，正式产物完成后再按下节复核实际适用性；不满足时保留独立资源并更新受影响的规划与证据。

## 正式图片生成后的共享与复用

> 适用技术栈：cocos、phaser、threejs。

每批正式图片完成生成、透明处理及尺寸归一化后，基于实际最终文件复核早期共享规划，并检查新发现的共用需求，将结论写回资源清单与适用证据。共享关系同时满足实际产物和消费需求，不在生成前仅凭功能名称或预期相似外观合并不同部件；V2 已确定同一原子部件的多个 placements 仍按既定计划生产一次。

> 适用技术栈：cocos、phaser、threejs。

- 逐一核对目标场景、显示层、状态和用途，以及轮廓、材质、光源、色彩、符号语义、装饰密度、逻辑显示尺寸、清晰度、透明边缘、切片/裁切、锚点和允许变换。实际资源能满足各消费位置的功能与视觉要求时才共用；功能相同、视觉相似、同类名称或相同提示词只能提示检查候选，均不能构成复用结论。不得通过强行拉伸、改色、裁切关键内容或弱化场景差异来迁就同一图片。

> 适用技术栈：cocos、phaser、threejs。

- 能共用时保留一个权威 `asset_id`、纹理键和正式输出，登记全部消费场景/显示层、状态、region、component/placement、用途、适用尺寸与变换限制，以及判断理由和实际验收证据。用现有 `scene_id`、`shared/shared_scene_ids`、`coverage_region_ids`、placements 和场景使用记录表达归属；理由与限制写入现有分析/证据工件，不另建无实际消费者的通用素材库。

> 适用技术栈：cocos、phaser、threejs。

- 同场景多个组件或显示层共用，仍保持该场景归属并分别登记实例；跨场景只有至少两个场景已确认需要使用时才声明 `shared: true` 与 `shared_scene_ids`，运行必需资源沿用既有例外。早期共享资产按实际进度保持 planned/producing/review，不能提前标为 accepted。共用资源不合并功能组件、布局节点、点击热区或状态所有权，消费方只引用同一视觉资源。

> 适用技术栈：cocos、phaser、threejs。

- 没有共用需求、无法证明适用或存在主题/状态/尺寸差异时，保留独立资源；尚待人工视觉检查的结果只能登记为待评估候选，不能标为已通过复用。提供正式资源及目标位置的对照与检查点，由用户检查显示效果，不以相似度分数或代理自评替代人工结论。

> 适用技术栈：cocos、phaser、threejs。

- 后续生产先查已登记且适用的正式资源，再逐目标核实使用条件；通过后按既有 `reuse-existing` 与不可变 `asset-reuse-snapshot/1.0` 合同绑定 accepted 来源、文件、许可、基线、适用状态及证据。已生成资源保留真实生成记录，不因后来共用而回写成复用来源；已冻结必须独立生成的区域不得因发现共享候选而跳过生成或静默换源，方法变更仍按现有 Change Request 规则处理。登记共享不授权删除独立产物或改写历史确认。

## 图片复用证据合同

适用于 Cocos、Phaser 和 Three.js 的 `effect-image` 区域。每个 `reuse-existing` 区域绑定一个已验收图片版本。相同资产在不同位置或状态使用时，每个区域分别记录兼容结论。一个按钮的图标和底板若采用不同图片，分别按各自区域和素材核对。

| 记录 | 必须绑定的内容 |
| --- | --- |
| 区域 `reuse_snapshot` | `schema: asset-reuse-snapshot/1.0`、`source_asset_id`、`source_status: accepted`、`accepted_at`、`source_file`、`source_manifest_file`、`compatibility_evidence_file`，以及三个文件各自的 `source_sha256`、`source_manifest_sha256`、`compatibility_evidence_sha256`。摘要格式为 `sha256:<64 位小写十六进制>`。 |
| `source_manifest_file` | 独立的已验收来源 JSON，记录 `status: accepted`、`asset_id`、`source_file`、`source_sha256`、`accepted_at`、`visual_baseline_id`、`visual_baseline_version` 和项目内有效的 `license_ref`。 |
| `compatibility_evidence_file` | `schema: asset-reuse-compatibility/1.0`、`status: passed`、`source_asset_id`、`source_file`、`source_sha256` 与 `target`。目标记录包括 `scene_id`、`state_id`、`region_id`、`asset_id`、`bounds`（`x/y/width/height`）、`target_sha256`、`visual_baseline_id` 和 `visual_baseline_version`。 |
| V2 `reuse_suitability` | `eligible: true`，并用 `exact_asset_identity: {asset_id, source_sha256}` 和 `evidence: {path, sha256}` 引用区域快照中的同一素材和证据。 |

兼容证据的 `checks.purpose/state/size` 必须为 `match`。按目标规格给 `checks.alpha/slicing` 填 `match` 或 `not-applicable`。样式逐项检查 `checks.style.silhouette/material/lighting/palette/ornament`，可填 `match`、`minor-difference` 或 `material-difference`。任一项明显不同，或仍缺少结论，该区域应独立制作或继续评估。比如两个按钮都用于确认，同一个勾选图标可以在核对后共用，木纹底板与玻璃底板应分别制作。可在 `notes` 记录对照依据及允许的轻微差异。

标注前读取真实文件并复算摘要，核对目标原图、复用位置和实际对照。V2、V3 重新核对正式图片字节与证据，来源或兼容结论变化时更新受影响区域及消费者。用户明确要求专项审阅且工具要求 ledger 时，记录提案实际 `proposal_sha256` 和真实决定。V4 由用户检查实际显示。

## 其他资产路线约束

> 适用技术栈：cocos、phaser。

- 装饰满幅背景只覆盖无交互的屏幕空间装饰；世界空间关卡、Tilemap、碰撞或玩法环境使用场景/Tilemap或世界/玩法环境路线。

> 适用技术栈：cocos、phaser、threejs。

- 非 `effect-image` 的普通 UI 仍可按项目约定使用矢量、字体工程、九宫格和布局配置；`effect-image` 则先依据上述路线分析，不因 UI 语义把特色材质默认降为原生绘制。

> 适用技术栈：cocos、phaser、threejs。

- 动画与 VFX 必须按动态时间采样验收，不能只检查某一静态帧。

> 适用技术栈：cocos、phaser、threejs。

- AI 合成栅格路线才读取 `effect-image-splitting.md`；它是可选子路线，不是其他资产类型的前置步骤。

> 适用技术栈：cocos、phaser、threejs。

- accepted 资源没有 `source_file/source_files` 时，任意路线的 `generation_record` 都必须提供公共可执行身份：`record_id`、生成器及版本、可解析时间、命令/配方、非空输入来源和非空参数对象；任意对象不能冒充来源。状态为 `producing`、`review` 或 `accepted` 的 `ai-composite-raster` 还强制其专用字段：非空全局前缀、资产段、状态段、负向段、模型、模型版本、种子、参考输入路径列表和后处理列表。

> 适用技术栈：cocos、phaser、threejs。

- 场景差异只能使用全局基线声明的允许变量；不得把不同场景做成同一模板或互不相容的美术体系。

> 适用技术栈：cocos、phaser、threejs。

- V3 必须用多资源联系表和同屏截图完成确定性一致性 F2；相同关键词、模型或调色板不能单独证明一致。

## 完整拆解与视觉显著性

> 适用技术栈：cocos、phaser、threejs。

完整识别文字、图标、底板、色彩填充、边框和装饰等可见特征，记录来源和实现路线。按[拆图粒度](../../app-workflow-control/references/visual-target.md#asset-layering)核对全部状态。可分离的局部需要独立复用或运行时调整才拆层，固定外观共用一个原子资源并列明所含特征。拆分后保留原功能组件的点击热区、状态联动、动态更新、本地化和布局关系。

> 适用技术栈：cocos、phaser、threejs。

默认 `usability` 下，低显著性文字的替代字体、简单填充的轻微装饰差异可以在拆解方案中明确说明，但不得改变文案、语义、可读性、视觉层级或状态识别。明显美术特征及明确要求保留的效果仍须保留；`exact` 或指定字体/效果时遵守对应精确要求。路线和替代依据写入现有分析、文字理由与字体方案，纳入所属生产组，V4 集中审阅；实际显示效果仍由用户检查，技术检查不代替视觉验收。

## 色彩填充路线判定

> 适用技术栈：cocos、phaser、threejs。

色彩填充按[正式视觉实现优先级](#正式视觉实现优先级)选择。先明确外观、变形范围与状态变化，再核对可复用素材和独立制作路线。动态变化不放宽纯色限制。

> 适用技术栈：cocos、phaser、threejs。

| 填充特点 | 拆分与实现 | 判断理由 |
| --- | --- | --- |
| 明显的金属、玻璃、纹理、立体光影、复杂辉光或不规则色面 | 材质表面按位图交付。边框、装饰有局部复用或运行时变化需求时独立登记，固定组合合并制作 | 色彩与材质、光影共同承担主题和质感，单色或近似渐变无法保留主要视觉价值 |
| 有统一风格、需要多处复用的渐变或纹理填充 | 优先复用独立填充贴图，按需要使用已确认的九宫格、遮罩或分层装配；优先评估贴图与原生状态控制的组合 | 类似位图字体复用字形，复用的是有风格的表面资产；填充仍按图片合同登记，缩放与裁切不得破坏材质特征 |
| 简单渐变、规则边框或装饰轮廓 | 复用或制作独立素材，按需要九宫格拉伸 | 不能以实现简单或渲染器支持为由改用程序绘制 |
| 单一均匀纯色的基础填充 | 可登记原生填充、色值、统一透明度、区域和状态 | 比例或状态可以变化，每一状态的填充仍是纯色 |

> 适用技术栈：cocos、phaser、threejs。

填充拆开后仍归属原组件，共用形状边界、圆角、裁切、布局及状态来源，避免接缝、重复叠色或透明度叠加。进度比例、选中/禁用颜色等功能状态保持运行时可变；位图负责风格表面，原生逻辑负责实际比例或状态，不能烘焙为单一固定结果。填充与光影无法可靠分离或分离会损伤功能、既定外观时，保留完整部件并记录原因，不为减少位图强行拆分。

## 程序还原资格与位图回退

> 适用技术栈：cocos、phaser、threejs。

依照[正式视觉实现优先级](#正式视觉实现优先级)，`runtime-program` 绘制美术外观只限纯色基础填充。按实际区域核对颜色、透明度、尺寸和状态。即使渲染器能精确模拟素材，也不能扩大程序绘制范围。这里只决定生产路线，不新增自动截图或运行验收授权。

> 适用技术栈：cocos、phaser、threejs。

`runtime-program` 是实现分类，不能替代 `visual_route_analysis` 的视觉来源判断。图片外观进入独立 `image-asset` 区域，按实际来源选择独立生产或合规复用。拆解提案同步调整区域、标签、owner、生产合同和资源/布局绑定。已确认方案的路线变化在 V2 更新所属组并复验，影响业务范围时回 V1。

> 适用技术栈：cocos、phaser、threejs。

图标、按钮表面、面板、装饰和背景中的元素，按功能语义、独立状态与可观察视觉边界拆解。主体与阴影、发光等效果只有在分离后仍能完整还原且保持状态同步时才拆开。无法可靠分离时保留完整的原子视觉部件，不按每种颜色或每个装饰细节机械切碎。使用现有拆解提案、来源与透明合同，不改变 schema 或既有确认边界。

> 适用技术栈：cocos、phaser、threejs。

文字按本栈“文字路线判定”处理。普通文本可按字体排版，渐变、纹理、描边、光影等美术效果使用独立资源。效果与字形无法可靠分离时保留整段固定文字的视觉结果。动态或本地化内容仍须可变，可选位图字体、语言变体或混合路线，核对字形覆盖、排版和效果。能力不足时报告缺口，不自动降级外观。

## 生成式位图生产合同硬门禁

> 适用技术栈：cocos、phaser、threejs。

生成记录必须按实际路线记录生产工具和版本、参数、后处理、原始输入和最终归一化输出文件、`edge_profile` 和 `edge_evidence`。去背路线才记录 `source_background_color`、`color_separation_verified=true` 与 `background_removal_attempts`；其他路线禁止附带这些字段。已有真实透明图按 `origin=provided` 的复用合同接入，不伪造生成、遮罩或去背记录。透明生成输出必须是 PNG；V2、V3 均须解码像素证明存在真实透明度，不能只相信扩展名、提示词或工具声明。

> 适用技术栈：cocos、phaser、threejs。

当前可用工具的声明与真实像素验证边界见“生成式透明能力审计”（见本栈配套资料）。生成记录顶层使用实际 `generator/generator_version`；直接 Alpha 的 `capability.tool/tool_version` 必须与该生成器身份一致，并按 `edge_profile` 分别绑定可核验能力证据。没有对应实际 PNG 解码证据时，该能力仍标记未验证。

> 适用技术栈：cocos、phaser、threejs。

静态透明素材按[透明处理路线](../../app-asset-workflow/references/transparency-rounds.md)走纯色硬边、绿底毛发或已有 Alpha。使用公共本地工具输出每轮候选、两张预览和真实记录。

> 适用技术栈：cocos、phaser、threejs。

边缘连通去背只服务 `hard-edge` 且主体与背景颜色明显区分的输入。直接调用底层 Web 去背工具时显式声明 `--color-separation-verified`。绿底毛发使用软色键、去绿溢色及独立灰度遮罩，按 `mask-composition` 记录。已有真实 Alpha 直接保留，归一化保持实际透明度和主体边界。

> 适用技术栈：cocos、phaser、threejs。

所有生成式位图单图均先保留真实原始输出，再按已冻结路线生产透明结果，最后执行尺寸归一化。`raw_source_file` 与 `raw_source_sha256` 绑定实际生成输入；`source_file` 和 `source_sha256` 绑定归一化后的运行时 PNG，并与 `runtime_file`、`runtime_outputs` 和 `normalization_record.output_file` 对齐。背景去除、直接 Alpha、遮罩合成三条路线都必须保留比例、Alpha 和主体边界；归一化禁止把棋盘格或网格预览烘焙进素材。首次输出比例不符时最多重生一次；第二次仍不符时，若 V2 已冻结裁切焦点和安全事实，可用 `operation=crop-and-resize-to-contract`（CLI 使用 `--attempt-one`、`--attempt-two`、`--focus-x`、`--focus-y` 及每个 attempt 的身份元数据）：CLI/API 必须读取两个真实原始生成 attempt 的 `attempt_id`、`generation_record_id`、`generated_at`、文件、实际宽高，确认两者都与目标比例不符、实际来源路径互不相同；旧的仅路径数组结构拒绝，不要求两次尺寸相同但第二次实际宽高必须等于当前归一化输入。受控裁切按归一化输入的实际尺寸和约分目标比例计算最大整数 `crop_rect`，再等比 resize；若裁切会损伤主体、文字、透明轮廓或关键构图，则报告当前路线的能力缺口并重新制定输入或生产路线。`padding_policy=none`，禁止非等比拉伸、padding、contain、复制边缘或裁切冻结 `reference_target`；原图尺寸已经正确时记录 `operation=not-required`。透明素材归一化前后都必须解码检查 Alpha，并保持主体边界。归一化记录缺失、失败、实际路径或尺寸不满足要求先 `repair` 并重验当前门；只有冻结生产规格或上游事实真实变化时才 `return` 到最早受影响阶段。

> 适用技术栈：cocos、phaser、threejs。

每轮透明处理保留同版的浅底（`#F2E9DF`）和深底（`#16202E`）预览。使用实际归一化输出绑定 `candidate_sha256`、`source_file/source_sha256`、两张预览 SHA 及 `subject_integrity`、`background_residue`、`color_fringe`、`semi_transparency` 检查项。V3 核对真实预览和正式消费，允许 `inspection.status=pending`。V4 集中交用户检查，只有真实视觉检查通过并附证据时才可记 `passed`。单独委托逐轮抠图时，各轮采用、返修或升级必须先取得对应的真实用户回复。

> 适用技术栈：cocos、phaser、threejs。

拆解粒度补充：先完成状态分析，再建立唯一原子 `component_id/atomic_visual_key`；重复视觉实例通过 `placements` 表达，不重复生成资产。② 的六个顶部按钮分别是六个组件；⑧ 的三个相同底部表面可是一组件三 placements；⑨ 的三个动作图标按实际复用关系登记。生成式位图对每个唯一 component×required state 只接受独立位图，强制 `delivery_mode=individual` 与 `atlas_allowed=false`，编号组图、横向组图和图集均不等价；atlas 只适用于其他生产方法的显式切片合同。placement 热区有独立 `hotspot_id`，不计入视觉资产。

> 适用技术栈：cocos、phaser、threejs。

V2 按每个 `annotation_number/region_id` 写入上述合同和错误定位；Implementation Package 另写 `visualProductionUnits`，逐一绑定 coverage、所有者、ownedPaths、输出路径和格式。V3 必须提交 `production_contract_audit`，F2 只消费带 `validationMode=MACHINE` 的当前身份机器验证事实；V3 还必须绑定 V2、实施包、F2 机器验证事实、F3 runtime replay、freshness-bound fidelity cases、正式场景运行时消费和无未批准替换。

> 适用技术栈：cocos、phaser、threejs。

图片的 `substitution_policy` 可选 `forbid` 或 `user-change-request-only`。前者禁止替换。后者仅允许绑定同一区域、工作项、候选版本、用户原文及决定时间的 `ACCEPTED` Change Request。V2 核对生成记录和输出文件，V3 核对正式运行消费。

## 机器清单最低字段

> 适用技术栈：cocos、phaser、threejs。

根节点记录 `schema_version=1.5` 和 `effect_image_reconstruction`。普通资产使用 `not-applicable/not-applicable`，不得伪造目标、回对、coverage 或 fidelity；效果图还原使用 `effect-image/layout-ready`，V2 正式素材生产前要求冻结目标/候选、已通过回对和 coverage，V2 可无 fidelity；V3 完成改为 `v3-runtime-integration-candidate` 并要求 case 非空且全部通过。coverage 每个区域必须有同 scene/state 唯一的正整数 `annotation_number`、非空 `ownership_evidence` 和 `implementation_plan`：`generate-now` 只允许 fixed-production-visual，`runtime-program` 只允许 runtime-data/runtime-rendered 且不得有 asset，`reuse-existing` 只允许 fixed-production-visual，并绑定已 `accepted`、当前 scene/state、基线、许可与兼容性证据的既有资源。

> 适用技术栈：cocos、phaser、threejs。

固定区域必须声明 `production_origin`：`bitmap-decomposition` 代表从冻结效果图拆解位图，必须先完成状态分析和唯一原子 component/placements 登记，再在冻结原图上生成绑定实际目标、region ID 和区域定义 的 PNG 提案并等待 USER_DECISION；`independent-production` 是独立生产，不得用 `effect-image-extraction` 原因伪装。对应 `confirmation` 必须记录 `proposal_id`、目标文件、`region_id`、实际区域定义、提案/决定记录文件、PNG 文件、MIME、版本和 `decision_id`；决定记录还要绑定 `decision_source=user-message`、thread/work item 和可解析时间；用户消息 SHA 仅作可选追踪。开始任何拆解生产前必须运行带 `--check-files --project-root .` 的资产校验；文件检查会核对实际 PNG 格式、尺寸、元数据和区域覆盖，正式流程不生成或接受 SVG 标注。`bitmap-decomposition` 映射资产必须使用 `ai-composite-raster`；独立生产的 source_file/source_files 不得指向冻结效果图 `original_file` 的真实路径；独立生产按实际内容判断，不比较内容 SHA。

> 适用技术栈：cocos、phaser、threejs。

固定视觉区域的拆解粒度补充合同：状态分析必须先于组件清单，不能把 `annotation_number` 误当成资产数量。`state_analysis` 需要覆盖 default、selected、active、disabled、pressed、hover、victory、defeat、paused，并对每项写 `required` 或 `not-applicable+reason`。`component_inventory` 的 `component_count` 必须等于可复用部件清单；`image_generation` 的 `expected_assets` 必须逐 `component_id × required state_id` 映射。默认 individual 模式禁止一张横向组图满足多个 component；生成式位图必须 `delivery_mode=individual` 且 `atlas_allowed=false`；其他生产方法只有在显式合同下才能使用唯一 `atlas_slice` 元数据。交互热区不属于视觉资产。

> 适用技术栈：cocos、phaser、threejs。

全局方向变更回第 4 阶段，模块需求变更回 V1。V2 修复受影响的组、生产规格、基线绑定和资源，V3 修复实际装配与运行问题。冻结基线更新后，重验受影响的资源和同屏组合。

> 适用技术栈：cocos、phaser、threejs。

三栈独立清单工具使用 `node scripts/validate_visual_manifest.mjs docs/visual-assets.json --stage LAYOUT --check-files --project-root .`，资源审计将 `--stage` 值改为 `ASSETS`，运行验证用 `V3`。`LAYOUT` 与 `ASSETS` 是 V2 内部的两种工作代码，不另设模块阶段或人工关卡。需要专项用户决定的工具仅在明确委托时使用。含文字时核对[实际组件回读](reference-ui-layout-contract.md#文本运行验收)。效果图清单根 `workItemId`、`candidateVersion` 须与当前工作项、候选及实施范围一致。
