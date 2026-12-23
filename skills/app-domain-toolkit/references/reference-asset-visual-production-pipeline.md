# 视觉生产管线

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

示例中的相对脚本和文件路径按当前技术栈的原生资料与项目约定解析；运行前核对已安装的专业资源位置。

正式模块按四阶段生产。V1 确认方案，V2 按[完整效果图与布局](reference-domain-visual-sequence.md#正式二维显示)由用户整卡确认设计稿，再拆解、导入、预览和冻结，V3 验证真实组合，V4 集中体验与定稿。世界和 UI 依[实现分流](game-design-exploration.md#implementation-routes)执行。

## 视觉生产管线

> 适用技术栈：cocos、phaser、threejs。

玩家可见内容沿用“游戏内文案”（见本栈配套资料）：V1、V2 分开内部功能说明与可见表达；实际使用全局候选、场景主图或显示层上下文图时发送明确的可见文字范围与生成约束；V2 对适用图片目标只拆解冻结目标中的文字；V2 不给图标/皮肤附加说明；V3 绑定同一可见表达与真实数值。普通资产、程序界面与 effect-image 均适用；图像显示结论仍由用户人工确认。

> 适用技术栈：cocos、phaser、threejs。

场景 Work Item 只生产自身画面和常驻 HUD；modal/popup 等弹窗建立独立 DISPLAY_LAYER Work Item。弹窗 required state 仍需完整宿主上下文、拆解、布局和资源前置，但其未完成不阻断场景 V3。字段和调度边界见“控制模型”（见本栈配套资料）。

> 适用技术栈：cocos、phaser、threejs。

effect-image 生成式位图的完整提示词与实际参考输入合同统一见“Effect-image 生成式位图忠实还原提示词合同”（见本栈配套资料）；管线只引用该合同，不重复维护模板正文。透明工具声明与实际输出证据的边界见“生成式透明能力审计”（见本栈配套资料）。

## 模块范围与分流

> 适用技术栈：cocos、phaser、threejs。

先记录范围、视觉方向是否冻结、结构/交互/布局是否变化、正式资源数量与跨域风险，再选择且只选择一条路径；资源数量和生产方式只服务后续路径、预算与执行规划，不参与效果图适用性判断。Work Item 指定效果图或参考截图为还原目标时启用“忠实还原模式”（见本栈配套资料），指定参考是冻结视觉目标而非可自由优化的灵感输入。

> 适用技术栈：cocos、phaser、threejs。

正式二维显示必须具备当前模块的完整视觉目标。以下 `effect-image` 指本栈对指定参考图的专项还原合同。适用时，参考还原是同一场景实现生命周期内的视觉模式与合同叠加，即使所有覆盖区域均为 `reuse-existing`/`runtime-program`、零新资源且零生成式位图，也必须走 `effect-image` 的 V2–V4 还原合同，并完成布局绑定、coverage、宿主场景同屏组合和 fidelity 验收；不创建第二个场景 Work Item 或第二条阶段链。仅仅生成新资源，或仅把图片作为灵感、说明或临时参考，不足以触发 `effect-image`，仍按普通资产、组件或场景路径分类。`image_generation_required`、`generate-now`、资源数量和 `production_method` 只能在触发后于 V2 决定生产路线，不能参与 模块内容适用性 判定。

> 适用技术栈：cocos、phaser、threejs。

| 类型 | 判定 | 阶段 | 审核 |
| --- | --- | --- | --- |
| 原子资源 | 视觉方向已冻结，结构、交互、布局不变，并有适用、有效、绑定当前范围的玩法视觉契约、V2 决策记录、视觉可交付结论与预算基线；缺少任一项时升级路径 | V2–V4 | F0 范围与流程；F1 规格一致；V2 确定性机器 F2；V3 生成 F3 动态集成工程证据；F4 仅处理有副作用的精确操作批准 |
| 组件/资源集 | 同一组件、角色状态组、图标集或可复用资源集，需要局部探索与一致性控制 | V2–V4 | 普通候选执行 F0-F3；V2 做确定性机器 F2，V3 形成 F3 工程证据；仅有外部写入、付费、真机、破坏性或外部删除、发布副作用的 A4-A6 操作执行 F4 |
| 场景/视觉系统/重做类任务 | 场景、整套 UI、世界环境、跨场景视觉系统或重做；正式二维显示先由用户整卡确认设计稿，指定参考还原时叠加专项合同 | V2–V4 正式还原与验收 | V2 强制执行机器检查，改变上游决定时回到对应确认节点 |

> 适用技术栈：cocos、phaser、threejs。

局部修复仍执行 F0 范围与流程、F1 规格、适用 F2 与 F3 工程证据；只有涉及外部写入、付费、真机、破坏性或外部删除、发布副作用的 A4-A6 操作执行 F4 批准门。记录缺失优先原地补齐；任务目标范围真实变化才重新分流，普通路径、方案和资源清单调整直接更新计划并重验受影响部分。

> 适用技术栈：cocos、phaser、threejs。

所有任务执行适用 V2 确定性机器检查。已有明确需求或冻结基线时可为技术取舍记录 `AUTO`，不能代替 V2.1 设计稿确认；修复、提升游戏感或工程适配只要改变产品方向、玩法语义或上游视觉事实，才按差异列出影响和候选方案，回到对应的全局方向或 V1 决定。普通位置、尺寸、边距和换行差异按 `visual_validation.mode=usability` 处理，不升级为精确选择；后续绑定当前决策记录。

> 适用技术栈：cocos、phaser、threejs。

全局基线、foundation-only 边界、场景阶段顺序和集成入口以“控制模型”（见本栈配套资料）与“状态、阶段与停止门”（见本栈配套资料）为准。本管线只补充资源领域的 模块范围与分流、V2 生产合同、V2 资源验收和 V3 正式场景运行证据；参考还原仍属于当前场景 Work Item。

> 适用技术栈：cocos、phaser、threejs。

F2 的机器出口必须由确定性验证执行，并绑定当前 baseline/diff 身份；只说明文件、结构、实际参数和证据绑定的检查结果。美术质量与观看舒适依“游戏美术体验与质量契约”（见本栈配套资料）由用户人工检查，全局方向在第 4 阶段确认，正式二维设计稿在 V2.1 整卡确认，实际表现依据 V2 组合预览和 V3 运行材料在 V4 集中审阅，不新增旧 `human_review` 字段。V2 使用 `AUTO` 或 `USER_DECISION` 记录，只覆盖所列对象；方向决定不写操作审批账本。F4 只处理外部写入、付费、真机、破坏性或外部删除、发布等带副作用的 A4-A6 操作。

> 适用技术栈：cocos、phaser、threejs。

美术 brief 必须包含主题、受众、核心循环、体验目标、观看情境、视觉层级和三层刺激预算，并进入实际生成输入。适用全局图片候选时，三张风格草图按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)记录人工评估并修订，所选候选任一失败或未验证都不能冻结；场景目标也在冻结前检查。模块的独立审稿工具按[工具边界](game-design-exploration.md#tooling-boundary)使用。正式生产遵守已通过的方向与目标，不能依靠拆件时暗改画面修复不合格参考。

## V2 玩法视觉契约与视觉目标

> 适用技术栈：cocos、phaser、threejs。

1. 逐状态定义第一视觉目标，以及玩家、目标、危险、交互、装饰的优先顺序。

> 适用技术栈：cocos、phaser、threejs。

2. 定义明度、色彩、轮廓和运动区分，可供性（affordance），前摇、命中、受击、奖励反馈时序，遮挡预算及小屏、高速、灰阶、色觉差异阈值。

> 适用技术栈：cocos、phaser、threejs。

3. V1 确认本批完整模块方案并按风险验证；3D 世界按[实现分流](game-design-exploration.md#implementation-routes)先确认机位稿再制作正式场景，按空间风险选用灰模或关键组件验证；2D 世界与 UI 使用平面布局和正式实现验证。

> 适用技术栈：cocos、phaser、threejs。

4. 在生产前定义每场景纹理、图集、帧数、动画采样、纹理内存、过绘、Draw Call 和最大纹理预算。未能量化的阈值标为项目待定义，不能推迟到 V2。

> 适用技术栈：cocos、phaser、threejs。

5. 保留已批准的功能语义、业务状态、交互语义和状态所有权，同时检查构图、信息层级、资源槽、页面模板和布局几何是否足以承载核心玩具、专属场景对象、关键反馈与奖励表达。必要灰盒是功能与结构证据，不是必须原样换皮的最终视觉模板。

> 适用技术栈：cocos、phaser、threejs。

6. 建立全局视觉基线候选，记录基线 ID/版本、风格指纹、主锚点与分系统锚点、世界幻想及形状、比例、镜头、色彩、材质、光源、描边、密度、字体、图标、面板、动画和 VFX 规则，并明确允许变量与禁止项。未冻结内容不得作为批量生产依据。

> 适用技术栈：cocos、phaser、threejs。

8. 参考模式在 V2 基于第 4 阶段全局方向核对模块参考身份、版本、权属、文件指纹、目标视口/状态、对比条件、scene master/reference target 与必要的宿主上下文图。依据组内拆解结果建立区域关系和必要状态证据，字段、容差、冲突处理和失败条件以“视觉还原”（见本栈配套资料）为准。默认允许合理几何偏差，只有明确 `exact` 需求时才定义严格像素容差和全覆盖矩阵。

> 适用技术栈：cocos、phaser、threejs。

功能与场景划分阶段已形成的“共享资源规划”（见本栈配套资料）在 V2 回对消费位置、状态、尺寸、共同视觉要求和差异，在 V2 落到实际 component/placements 与生产清单；确定同一部件可规划一次生产，未确定者保持候选。V2 用真实正式图片复核，不能因早期功能归类而强行统一场景美术。

> 适用技术栈：cocos、phaser、threejs。

玩法拥有规则、状态、交互和功能灰盒。美术拥有视觉契约中的表现目标，不得通过视觉实现改写玩法规则。

## V2 条件门：视觉目标与决策记录

> 适用技术栈：cocos、phaser、threejs。

V1 确认方案后，根据 V1 行为与已确定的全局风格安排 V2 生产。世界、HUD、场景显示层按[实现分流](game-design-exploration.md#implementation-routes)组织。

> 适用技术栈：cocos、phaser、threejs。

已有技术依据足够时直接按组生产。涉及全局方向、业务规则变化或受保护操作时暂停依赖项。

> 适用技术栈：cocos、phaser、threejs。

决策记录包含候选、范围、契约、功能验证证据和返工影响；使用白盒时可附上相关证据。自动路径记录 `AUTO` 及依据；需要人工时结论只允许“通过”“修改后重提”或“拒绝”。

> 适用技术栈：cocos、phaser、threejs。

“修改后重提”产生新候选并重跑受影响 F0-F3；只有带副作用的 A4-A6 操作重跑 F4 批准门。拒绝按根因留 V2 或退制作契约/GDD；模块边界变化仅有实质取舍时进入 grilling。

## V2 拆解与生产方案

对需要独立生产的正式静态单图，按[单图共同交付规范](svg-single-image-reconstruction.md#正式静态单图共同交付规范)逐个唯一 component × required state 按项目策略确定并登记素材路线、视觉目标、消费者尺寸、独立输出及实际状态。复用同一部件的 placements 共用该资源。需要代表性样本时先明确范围，再沿冻结路线和当前确认流程验证。

仅采用图片还原时才按下文提取位置、尺寸和组件。3D 世界按[生产交接](game-design-exploration.md#production-handoff)处理。

> 适用技术栈：cocos、phaser、threejs。

UI 底板、按钮皮肤和框体在当前拆解里完成“九宫格适用决策”（见本栈配套资料）。采用时把 `nine_slice` 的小图源尺寸与切片边宽保留到拆解元素、布局节点、对应组件/expected asset 及正式场景呈现配置；同一套切片参数随所属组保存。普通位图生产尺寸规则不用于把九宫格皮肤扩大到整块显示框。

> 适用技术栈：cocos、phaser、threejs。

V2 依据稳定来源提取结构与资源，复用组件只维护一份设计、状态和消费关系。按实际依赖组织设计、拆解、布局、资源制作和导入。

> 适用技术栈：cocos、phaser、threejs。

拆解先按“完整拆解与视觉显著性”（见本栈配套资料）完整登记可独立部件并保持功能归属：正式可见外观按[实现优先级](reference-asset-asset-production-routes.md#正式视觉实现优先级)先复用合格素材，再独立制作。仅单一均匀的纯色基础填充可由程序绘制，照常进入拆解清单。操作文字遵守其文字路线，固定文字的美术效果交付字图、位图字体或独立效果资源，不能静默简化。

> 适用技术栈：cocos、phaser、threejs。

原生路线在 `native_suitability.render_contract` 冻结 `renderer`、`dimensions.width/height`、`colors`、`line_width`、`corner_radius`、`gradient`、`opacity`、`applicable_states` 和 `unsupported_features`。纯色填充的 `colors` 只登记一个 `#RRGGBB` 色值，`line_width=0`、`gradient.type=none`、`gradient.stops=[]`，可指定统一 `opacity` 和基础矩形的 `corner_radius`。合同按参考测量记录精确参数。`runtime_implementation.render_contract` 必须逐值镜像原生资格合同，并进入当前区域定义记录，参数变更须重验受影响的组，不能在行为装配时静默修改。`unsupported_features` 中任何尚需保真的特征都会阻断原生路线，不得以近似替代后放行。等价性证据和容差不扩展原生绘制范围。冻结的 `image_generation_required=true` 不得自动替换为原生路线；方法变更只能走明确接受的 Change Request。

> 适用技术栈：cocos、phaser、threejs。

固定视觉区域区分 `bitmap-decomposition` 与 `independent-production`。V2 按组记录职责、状态分析、唯一原子 component、placements、技术 JSON 和资源映射。`reuse-existing` 按[图片复用证据合同](reference-asset-asset-production-routes.md#图片复用证据合同)核对来源、兼容记录、目标与正式运行版本。bitmap 路线资产使用 `ai-composite-raster`。仅用户明确要求独立标注审阅时，按[效果图拆分规范](reference-asset-effect-image-splitting.md)绑定真实图稿和用户意见，专项入口 `node scripts/validate_visual_manifest.mjs docs/visual-assets.json --stage LAYOUT --check-files --project-root .` 只核验本次标注材料，不作为常规分组生产的人工门。V3 核对当前验证模式的实际运行用例，`exact` 或明确全覆盖需求逐一覆盖指定 scene/state 组合。`owner_type` 取实际合同和 F2 事实，不能从像素推断。

> 适用技术栈：cocos、phaser、threejs。

1. 按资产类型选择源文件、运行时输出、生产工具、命名、切片、锚点、图集、帧和压缩策略；保留可编辑源文件或完整生成记录，并继承当前全局基线与适用分系统锚点。

> 适用技术栈：cocos、phaser、threejs。

2. 将资源写入 `docs/visual-assets.json`，声明唯一资源 ID、纹理键、输出路径、路线、状态、证据、项目已定义预算，以及与根节点完全一致的基线 ID、版本；风格指纹仅作可选追踪。每个资源无论处于 `planned`、`producing`、`review`、`accepted`、`rejected` 还是 `replaced`，都必须二选一声明具体 `scene_id`，或 `shared: true` 及至少两个 `shared_scene_ids`；仅运行必需资源可用 `shared_reason: runtime-required` 免除两个场景条件。拒绝或替换资源仍保留原场景归属，确保审计链可追溯。

> 适用技术栈：cocos、phaser。

3. UI、像素美术、逐帧/骨骼动画、Tilemap、VFX、背景和玩法环境走各自路线。框选效果图拆单图只属于 AI 合成栅格路线，不是默认管线。

> 适用技术栈：cocos、phaser、threejs。

4. 场景/系统/参考还原在 V2 做确定性机器 F2；原子资源和组件集不重复设置 V2 审核。

> 适用技术栈：cocos、phaser、threejs。

5. AI 生成包固定使用“全局提示前缀 + 资产特定段 + 状态段 + 负向段”，并记录模型/版本、种子、参考输入、控制参数和后处理。相同关键词、模型或调色板不得单独证明一致。

> 适用技术栈：cocos、phaser、threejs。

V2 使用仍适用的 V2 `AUTO` 或 `USER_DECISION` 记录、视觉可交付与全局基线；还原任务必须绑定冻结视觉目标、必要的区域关系证据和 `visual_validation.mode`。`exact` 才要求严格忠实度矩阵与精确例外；默认 `usability` 只接受已声明适配或已确认目标容差内的位置、尺寸、边距和换行变化。

> 适用技术栈：cocos、phaser、threejs。

V2 的生产合同字段必须逐 `annotation_number/region_id` 显式记录 `production_origin`、`production_method`、`delivery_kind`、`image_generation_required`、`generation_record_required`、`substitution_policy` 和 `expected_assets`。原生区域还要冻结上述 `native_suitability.render_contract`，并由实现单元的 `runtime_implementation.render_contract` 精确镜像；它与目标、基线、候选和区域定义共同受确认身份约束。拆解顺序固定为“先 `state_analysis`，再 `component_inventory`”：所有普通、selected/active、disabled、pressed/hover、victory/defeat/paused 状态必须写 `required` 或 `not-applicable+reason`；`annotation_number` 不是资产数量单位。`component_inventory.component_count` 必须对应可复用部件清单，生成式位图的 `expected_assets` 必须按 `component_id × required state_id` 一一对应。生成式位图使用 individual 位图并声明 `atlas_allowed=false`，一张横向组图或图集均不能满足多个部件；验证器按逻辑像素 `ceil(max placement width/height × intended_scale_range.max)` 自动计算 `width/height`，只能使用精确最小尺寸；`scene_asset_usage.max_dpr` 必须严格为数字 `1`，`padding_policy` 必须为 `none`，这部分机器合同不要求 human_review。这里的 1 表示图片按最大约定逻辑显示尺寸 1:1 生产；运行时实际 DPR 按设备动态取值并封顶为 2，不改变资产尺寸合同。历史 1.5/2 倍生产证据须重生成或标记 `stale`。其他生产方法只有在显式 `atlas_allowed=true` 且每个部件×状态登记完整 `atlas_slice` 时使用图集。交互热区单独登记，不计入视觉资产数量。`independent-production` 与 `generate-now` 不推断具体生成器；独立生产不等于图片生成，视觉相似不等于生产合同完成。若 `image_generation_required=true`，V2 冻结 `image-generation+raster-image`、`generation_record_required=true`、规格和预定文件路径。尚未产出的 `planned` 图片交由 V2 制作，实际源文件、生成记录、运行输出及尺寸从 V2 开始核验。V2 已提交生成记录或标明实际产物时，按实际产物核对。V3 核对正式场景消费。工具版本未暴露时记录 `not-provided`，不可自动替换为原生实现。实施包的 `visualProductionUnits` 必须与 coverage 一一映射；编号、部件/状态、输出共享、路径、所有权和格式冲突先在 V2 `repair`，只有冻结生产规格真实变化时才进入必要回退。

> 适用技术栈：cocos、phaser、threejs。

上述唯一部件、状态和尺寸要求同样用于 SVG 正式静态单图。按各 placement 的最大逻辑尺寸、已声明的最大业务缩放和生产基线 `1` 计算正式像素尺寸，使用 `padding_policy=none`；九宫格按冻结源帧与切片合同处理。V2 核对计划尺寸，V2、V3 核对实际成品。视觉目标与素材人工审阅沿[共同交付规范](svg-single-image-reconstruction.md#正式静态单图共同交付规范)执行。

> 适用技术栈：cocos、phaser、threejs。

每条生成路线按真实生产活动记录工具/版本、参数、后处理、原始输入路径与 SHA，以及最终归一化 PNG 路径与 SHA。只有背景去除路线记录背景颜色、`color_separation_verified` 和 `background_removal_attempts`；`provided`/`reuse` 已有透明图保持资源来源记录，不补造生成或去背记录。透明输出须由 V2、V3 解码检查真实像素 Alpha；声明、扩展名、提示词或工具参数均不足以证明透明。

静态透明素材按[透明处理路线](../../app-asset-workflow/references/transparency-rounds.md)制作同版浅底与深底预览。正常模块按组核对真实输出和遮罩，V4 由用户检查。仅用户明确要求逐轮审稿时等待本轮采用、返修或升级决定。由硬边去背改用独立遮罩时，更新受影响的生产记录，再交接实际遮罩和来源。

> 适用技术栈：cocos、phaser、threejs。

生成式位图单图按“保留原始输出 → 执行冻结的透明路线（如适用） → Sharp 尺寸归一化 → V2/final/runtime”执行。`normalization_record.source_file` 绑定当前处理输入；最终 `actual_output`、`runtime_file` 和 `normalization_record.output_file` 指向归一化后的 PNG/JPEG（`alpha=true` 只允许 PNG，`alpha=false` 可用 JPEG）。归一化保留透明 Alpha、画布比例和主体边界，禁止把棋盘格预览烘焙为背景。首次输出比例不符时最多重生一次；第二次仍不符时，若已冻结裁切焦点和安全事实，使用 `crop-and-resize-to-contract` 并记录两次真实原始生成 attempt、SHA、尺寸、focus 和最大目标比例 `crop_rect`；若裁切会损伤主体、文字、透明轮廓或关键构图，则报告能力缺口并重新制定输入/路线，不执行有损处理。该分流适用于所有生成式位图，`expected_assets.width/height` 最终必须精确匹配，`padding_policy=none`，禁止非等比拉伸、裁剪冻结 `reference_target`、补边、contain、复制边缘或静默变形。尺寸已满足时也要记录 `operation=not-required`；透明素材归一化前后均须解码验证真实 Alpha。归一化记录缺失、失败、实际尺寸或路径不满足要求时阻断 V2，SHA 不参与验收。

> 适用技术栈：cocos、phaser、threejs。

每条透明路线都为同一候选生成浅底（`#F2E9DF`）和深底（`#16202E`）预览，记录实际候选与最终归一化 PNG 路径。V3 核对两个真实预览和实际消费，允许 `inspection.status=pending`。V4 并排展示深浅底与可放大的资源，由用户检查主体缺损、残留背景、色边和半透明区域。只有实际检查通过并保留证据才能记 `passed`。

> 适用技术栈：phaser、threejs。

V2 从原图还原时，拆解图和技术 JSON 表达区域与组件事实，布局图记录父子关系、参照和适配。可直接沿用已确定的节点关系，不要求拆解与布局分别送审。

> 适用技术栈：phaser、threejs。

布局图的每个框必须与右栏共用唯一短编号，并注明父编号，保持确认元素原序；编号避让只能调整标注，不得改变元素布局。右栏逐节点说明自身相对上级的双轴停靠、锚点与偏移，父容器、空容器同样必填，根明确无上级。技术 ID 和四边距离仅辅助追溯；长说明必须换行且完整可见，不能用被裁切的文本或元数据完整标记代替可读图。详细规则见 “UI 布局合同”（见本栈配套资料）。

> 适用技术栈：phaser、threejs。

用户明确要求专项布局审阅时，按[布局卡片与工件](reference-ui-layout-review-artifacts.md)在 PNG 输出目录同步保存 `layout-nodes.json`、`layout-decision.json` 和 `generation-result.json`。卡片绑定同批 PNG、参考图和节点数据。专项审稿不能替代 F2 机器检查、V3 正式运行或 V4 的最终决定。

## V2 正式资源生产与资源级验收

按 V2 逐素材登记的路线生产。两条路线按[共同交付规范](svg-single-image-reconstruction.md#正式静态单图共同交付规范)对照同一视觉目标、尺寸、背景及消费者完成成品检查，V4 集中人工审阅。直接生图沿用下方批量生成和透明处理合同。SVG 重绘按[制作及转换规范](svg-single-image-reconstruction.md)完成源稿，冻结后逐个部件输出独立 PNG，保留 SVG、冻结与转换记录，再参加同一批资源检查和图文正式接入。

> 适用技术栈：cocos、phaser、threejs。

1. 按冻结场景顺序和 V2 清单生产运行时文件。已冻结直接生图的独立静态图片按 component × required state 统一提交当前 V2 范围的批量任务。有父图依赖的图片帧动画遵守自身制作与逐帧检查合同。SVG 路线先冻结实际源稿，再按同批登记的规格逐项导出。保留已验收版本，同步登记来源、实际制作记录和适用的版权/许可信息。

> 适用技术栈：cocos、phaser、threejs。

2. 每项图片必须记录 CSS 逻辑显示范围、最大 intended scale、生产分辨率、source/runtime 文件尺寸，以及在代表性视口中是否会被放大；分辨率不足时阻断 V2，简单插值放大不得作为清晰度修复。SVG 和直接生图的正式静态单图使用固定 1:1 生产基线，不能用运行时动态 DPR 或其上限 2 替代；历史 1.5/2 倍生产证据须重生成或标记 `stale`。

> 适用技术栈：cocos、phaser、threejs。

4. `accepted` 资源必须有可编辑来源或生成记录、正式输出文件和资源级加载/视觉证据；涉及外部素材时保留版权/许可记录。无 `source_file/source_files` 时，生成记录必须带公共 record ID、生成器/版本、时间、可执行命令或配方、输入来源和参数；AI 路线在此基础上保留专用提示词、模型、种子、参考输入和后处理字段。正式 Scene 消费与玩法运行轨迹在 V3 验证。启用 `--check-files` 时所有声明文件必须存在。

> 适用技术栈：cocos、phaser、threejs。

5. V2 核对生产组和原子资源已登记的预算；超预算先阻断并重验当前门，只有预算基线或冻结生产计划必须实质修改时才 `return` 到 V2，不能在验收时临时放宽。

> 适用技术栈：cocos、phaser、threejs。

6. 所有标准路径都在 V2 做确定性机器 F2。资源问题留在 V2；跨域集成风险不在资源层提前做 F3。普通本地集成不因 A4 等级标签额外等待审批，外部写入、付费、真机、破坏性或外部删除和发布才进入精确操作批准。

> 适用技术栈：cocos、phaser、threejs。

7. 按组汇总图片画廊或联系表，并保留每项原尺寸放大查看入口；画廊中并排呈现逐资源对照，引用具体区域和可观察事实，方便检查形状、比例、材质、光源、描边、色彩和渲染密度。场景同屏组合在 V3 实际运行时采集，由用户在 V4 检查。随附文字只列失败、缺失和待处理差异，不先要求确认文字报告。

> 适用技术栈：cocos、phaser、threejs。

8. 忠实还原逐资源和同屏核对其是否支持冻结视觉事实；逐资源检查须在画廊中把冻结 region、制作来源和最终运行图并排按实际显示尺寸展示，并允许放大，再在正式布局中复核。SVG 展示已确认源稿，直接生图展示原始生成图。轮廓、比例、姿态、符号语义、主色分布、材质、光源和装饰密度任一出现可辨认偏离时，该项标为失败并进入修复批次，不能只凭提示词合规、文件齐全或 `usability` 可用性通过。V4 返修展示参考/修前/修后三图供用户检查，并按图像反馈继续返修，不另等文字修复方案确认。技术 ID、文件路径或普通生产方案调整由代理更新内部计划、身份绑定并重验；拆解标签或组内生产边界改变时，更新受影响的来源与变体；只有冻结视觉目标、玩法语义、任务范围或授权发生实质变化时才询问具体取舍。不得用整屏铺图、隐藏层或不可交互栅格绕过结构化实现及差异审计。

> 适用技术栈：cocos、phaser、threejs。

9. 运行 `production_contract_audit`，逐区域比较 V2 预期方法/交付类型与实际输出、生成记录和运行时消费；缺文件、缺记录、格式不符或实际方法漂移必须带阶段、编号、区域、expected/observed method 返回失败。原生路线对照实现中的冻结 `render_contract`，图片路线对照实际独立输出和消费记录。

> 适用技术栈：cocos、phaser、threejs。

10. 正式图片生成、透明处理与尺寸归一化后，按“正式图片生成后的共享与复用”（见本栈配套资料）核实实际共用需求与各消费位置的适用性，记录共享候选、已确认复用关系或保持独立的原因。已通过者登记权威资源身份、全部消费位置、使用限制和证据；待人工视觉检查者保持候选。后续任务先查此记录，但不因功能相同或视觉相似直接换源，也不改写本轮真实生成记录或已冻结的独立生产合同。

> 适用技术栈：cocos、phaser、threejs。

V2 以文件、性能、加载、响应式、`production_contract_audit` 和一致性证据判断工程可交付。工程结论不能覆盖 V2 拆解方案、当前 `AUTO`/`USER_DECISION` 记录、视觉可交付或全局一致性失效。

## 图片批量生成

> 适用技术栈：cocos、phaser、threejs。

本节适用于相互独立的静态 component × required state 图片。图片帧动画保留首尾、关键帧和递归父图的真实依赖。仅依赖已满足且互不影响的区间可并行。用户明确要求的逐帧审阅沿用独立动画合同。

> 适用技术栈：cocos、phaser、threejs。

开始批量生成前，先按[代表性接入与分批协作](../../app-asset-workflow/SKILL.md#代表性接入与分批协作)试接代表样本、核对制作和导入规则，或复用仍适用于当前范围的有效样本；沿用已有审阅和真实用户决定，不新增样本审批。必要的用户判断未明确时，依赖该判断的扩展不计入稳定批次。从 V2 已确定且上述前置满足的稳定范围收齐静态待生成图片，按唯一 component × required state 去重，形成一个批量生成任务。每项携带资源身份、完整提示词、实际参考输入、尺寸/背景合同和独立输出路径；共享 placements 复用同一项。复用资源、程序实现和尚未满足 V2 前置的显示层待办不计入本批。

> 适用技术栈：cocos、phaser、threejs。

代表样本前置完成后，一次提交当前稳定范围的整批任务，不采用“生成一张 → 等待完成或验收 → 再提交下一张”的调度。工具支持批量请求时一次传入全部条目；只支持单图调用时，在同一批任务内一次编排所有条目并按工具允许的并发执行，不能退回逐图工作项。工具的容量限制只影响批内执行，不改变稳定批次范围；待样本判断解除的依赖项按实际范围进入后续批次。

> 适用技术栈：cocos、phaser、threejs。

批量是任务提交粒度，每项仍交付独立位图并保留各自生成记录；`individual + atlas_allowed=false` 不变，禁止把整批合成一张图再裁切。每项沿用原图、透明路线去背、尺寸归一化的依赖顺序；批次完成后汇总成功、失败和缺失项，保留可放大的画廊或联系表供 V4 审阅；文字只汇报失败、缺失和待处理差异。同屏组合在 V3 正式运行验收中检查。效果图中的小部件按“提示词合同”（见本栈配套资料）同时发送完整冻结图与同源局部细节参考。每项先由代理记录具体偏差及对应冻结事实，再只把生成失败、缺失或视觉偏离项汇总为修复批次；在 V4 并排展示参考图、修前图与修后图供用户检查，并按图像反馈继续返修，不等待文字方案确认。技术 ID、文件路径或普通生产方案调整由代理更新内部计划、身份绑定并重验；若拆解标签或组内生产边界改变，更新受影响的组及其消费者；只有冻结目标、玩法语义、任务范围或授权发生实质变化时才询问具体取舍。已通过项不重复生成。沿用每项既有重试上限；到达上限仍无法忠实还原时报告阻塞和差异，不能把偏离项标为成功或用同屏可用性结论掩盖。

## V3 正式还原与动态玩法视觉验收

> 适用技术栈：cocos、phaser、threejs。

2. 玩法、美术边界与跨边界处理见[玩法与美术职责](./gameplay-implementation.md#玩法与美术职责)。

> 适用技术栈：cocos、phaser、threejs。

3. 提供动态可玩片段、同屏截图或可复现交互轨迹，对照主锚点和分系统锚点验证跨场景/状态的视觉质量；响应式路径提供完整 viewport、resize 前后测量、安全区和多比例证据，并作为 V3 候选的 F2/F3 证据。

> 适用技术栈：cocos、phaser、threejs。

4. 清除低保真纹理、占位纹理键、临时路径、fallback、代码分支和运行时引用；保留调试工具必须与正式运行隔离。

> 适用技术栈：cocos、phaser、threejs。

5. 所有路径在 V3 后由 F3 绑定当前候选工程证据；只有外部写入、付费、真机、破坏性或外部删除和发布等具有副作用的 A4-A6 操作在 F4 请求精确操作批准。资源执行和上游事实未变的机器证据偏差在当前门 `repair`/`revalidate`；只有生产设计、冻结基线、拆解方案或结构真实变化时才 `return` 到 V2 中最早受影响阶段，并使对应下游证据失效。

> 适用技术栈：cocos、phaser、threejs。

6. 忠实还原默认使用 `visual_validation.mode=usability`，在代表性视口/状态以完整可读画面为主证据，检查关系、可读性、边界、遮挡和交互；位置、尺寸、边距和换行的小幅差异不单独阻断。只有 `exact` 或明确精确需求时才逐项验证完整忠实度矩阵、严格容差、ROI/叠加/像素差和全视口/全状态覆盖，动画/VFX 仍不得只看像素差。

> 适用技术栈：cocos、phaser、threejs。

7. V3 硬门必须同时绑定 V2、`visualProductionUnits` 实施包、V2 production contract audit、F2 `validationMode=MACHINE` 事实、F3 runtime replay、fidelity cases、正式场景实际消费和无未批准替换；任一关键项缺失或身份漂移都不得声明完成。V3 的实际运行验收沿用 V2 冻结的视觉方向和 V2 采用的布局目标。

## 完成条件

> 适用技术栈：cocos、phaser、threejs。

当前场景须完成组与状态覆盖、实际接入、工程验证、占位清理和 V4 用户定稿。

## 原子视觉拆解补充

> 适用技术栈：cocos、phaser、threejs。

拆解顺序固定为“先状态分析，再按可复用部件拆解”：`component_count` 只计算唯一原子视觉部件，`visible_instance_count` 通过多个 `placements` 表达重复实例。② 的六个顶部按钮分别登记六个 component；⑧ 的三个相同表面可登记一个 component 加三个 placements，⑨ 的三个动作图标按实际复用关系登记。生成式位图每个唯一 `component×required state` 必须独立位图，强制 `individual + atlas_allowed=false`，不能以编号级组合图或图集替代；atlas 仅适用于其他生产方法的显式切片合同。交互热区绑定 placement 且不计入视觉资产。实际状态证据、目标文件、分析 ID 和完成时间必须先于 component inventory。

## 场景级效果图还原门

> 适用技术栈：cocos、phaser、threejs。

指定效果图路线在 V2 对照真实目标，记录 `scene_reconstruction_contract`、scene master、显示层 inventory、适用的宿主上下文和 `visual_validation.mode`（默认 `usability`）。按组复用共同构图，用差异说明 component×state、尺寸、停靠、父子和对齐关系、适配、生产路线及容差。V3 在实际宿主上组合并重放打开、交互、关闭与恢复。V4 由用户体验后提出修改或定稿。

> 适用技术栈：cocos、phaser、threejs。

V3 直接在正式场景中实现并校准 V2 布局和 V2 正式资源。V3 要求重建合同、layout、V2、适用功能与可用性验证、真实运行及正式 Scene 消费证据通过；完整逐区域精确 fidelity 仅在 exact 模式要求。资源 loaded/used 或 `missing=0` 只能构成工程子门。

## 场景还原硬门与 CLI 回执

> 适用技术栈：cocos、phaser、threejs。

V1 确认方案。效果图路线在 V2 按组提取目标、结构与布局并生产导入资源。V3 在当前应用或场景验证实际组合，V4 由用户检查效果并定稿。

> 适用技术栈：cocos、phaser、threejs。

默认 `visual_validation.mode=usability` 记录实际 viewport/DPR、可读完整画面、关键关系、可见性和交互证据，只接受已声明适配或已确认目标容差内的位置/尺寸变化，以及已声明的背景出血、滚动裁切。在现有机器合同中，只有 `exact` 才强制 `normalization_equivalence`、非空 `difference_evidence`、完整逐 region 的 target/candidate、delta、预声明 `tolerance_reference`、result、evidence 和 `exception_ids`，并按严格容差判定。其他模式仍按工作流记录基准对照条件；该要求不表示机器已强制等价证明。局部临时 tolerance 不具备精确合同效力。普通问题先原地修复和定向重验；仅上游目标、设计或任务范围真实变化才回退。

> 适用技术栈：cocos、phaser、threejs。

门禁回执示例：

> 适用技术栈：cocos、phaser、threejs。

```text
失败：node scripts/validate_visual_manifest.mjs docs/visual-assets.json --stage V3
典型输出：V3 必须显式 checkFiles=true；未执行真实文件门，V3 FAIL。
成功：node scripts/validate_visual_manifest.mjs docs/visual-assets.json --stage V3 --check-files --project-root .
典型输出：结构合同、正式场景运行组合、F2、fidelity、runtime 和文件证据全部通过，退出码 0。
```

含文字的正式 V3 验收在公共工作流中另行绑定并核对同批实际组件报告。

## 全局视觉一致性输入

> 适用技术栈：cocos、phaser、threejs。

在任何场景效果图或正式资源生成调用前，必须引用已冻结的全局 `visual_baseline`；全局候选、人工选择、冻结状态及跨 Work Item 文件门以“全局视觉控制”（见本栈配套资料）和控制面 Schema 为准。该基线同时作用于 scene master/reference target、显示层上下文图和原子生成式位图资产；原子资产必须保留完整冻结效果图主参考，再把全局锚点作为额外 style references。generated 记录必须留下实际完整提示词、实际生成器/版本、canonical 一致性段、禁止风格迁移策略、实际输出和一致性证据；provided 只登记外部来源。文件门读取这些实际文件；基线或锚点的实际事实不再满足当前要求时，重新判断受影响证据，不因摘要变化使证据失效。

## 拆解图确认（按需查看）

> 适用技术栈：phaser、threejs。

V2.1 主稿和必要差异稿经用户整卡确认后，完成必要的区域、组件、状态和生产记录，核对布局和适配要求。按需展示生产材料，V4 由用户验收实际画面。
