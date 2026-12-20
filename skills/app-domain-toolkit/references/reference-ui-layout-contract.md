# UI 布局合同

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

示例中的相对脚本和文件路径按当前技术栈的原生资料与项目约定解析；运行前核对已安装的专业资源位置。

按[世界与界面分流](game-design-exploration.md#implementation-routes)执行 V1–V4。V1 确认模块方案并按需验证风险。正式二维新稿在 [V2.1](reference-domain-visual-sequence.md#正式二维显示) 由用户整批确认，再拆解布局、按组生产。V3 实现与验证，V4 由用户审阅定稿。

## 全局响应式视口合同

> 适用技术栈：cocos、phaser、threejs。

`runtimeDprPolicy` 必须从设备动态读取，非法、零、负数、非有限或字符串值回退为 1，有效值严格位于 `(0, 2]`，原始值大于 2 时有效值封顶为 2。DPR 不是启动常量：resize 和显示密度变化都要重新读取；游戏方向固定为初始化选择的一个方向，仍须清理尺寸与密度监听器。`maxRuntimeDpr` 固定为数字 `2`。资源生产基线另由 `assetResolutionPolicy.productionDpr=1` 声明，和运行时 DPR 分离；1 表示图片生产倍率，不限制运行时 DPR；运行时仍动态封顶为 2。运行时代表性矩阵仍必须覆盖 DPR `1.25/1.5`。

> 适用技术栈：cocos、phaser、threejs。

游戏的 `orientationPolicy.allowed` 必须恰好包含一个 `portrait` 或 `landscape`，初始化时由用户选择，不从缺省值推断双方向支持。`designResolutionPolicy` 只要求声明 `allowed` 中方向的分支：竖屏基准为 1080×1920、按宽度适配；横屏基准为 1920×1080、按高度适配。实际 CSS 视口为 `W×H` 时，竖屏比例 `s=W/1080`、可见逻辑区域为 `1080×(H/s)`；横屏比例 `s=H/1080`、可见逻辑区域为 `(W/s)×1080`。设计区域在可见区域中居中，另一轴可以展开或裁切；安全区、UI 锚点和输入命中必须使用实际可见区域。横竖屏以运行时视口宽高判断，宽高相等时按横屏处理。

> 适用技术栈：cocos、phaser。

Camera 合同必须说明逻辑 viewport 如何映射到物理 backing，zoom 不得偷换 DPR，origin 必须显式声明；输入合同必须说明 CSS client 坐标如何经过逻辑 viewport、Camera 再到世界/命中空间。弹窗和 `DISPLAY_LAYER` 默认继承宿主的 CSS 逻辑视口、有效 DPR、Camera/输入合同和 safe area；若使用独立 Camera，必须在自身合同声明并单独验证。

> 适用技术栈：cocos、phaser、threejs。

`resizePolicy` 必须在同一页面完成，不得用刷新页面掩盖重排；resize、safe area 和 DPR 变化后至少重新计算逻辑视口、Canvas backing、safe area、Camera viewport、输入映射和文字排版。游戏不声明双方向，不要求 `orientation-change`；所有项目都必须覆盖所选方向内的连续 resize 与 DPR 变化。监听器必须可清理且重复计算幂等。允许在超预算时显式减少滤镜、RenderTexture 或透明全屏层，但不得静默降低 DPR、资源质量或文字清晰度。

> 适用技术栈：cocos、phaser、threejs。

`performanceBudget` 至少记录最大 Canvas backing、最大像素总量、RenderTexture、全屏滤镜、透明全屏层、代表性设备和真实测量结果。`representativeViewports` 按 `orientationPolicy.allowed` 覆盖类别：支持竖屏时要求窄/标准竖屏，支持横屏时要求横屏/桌面宽屏；单方向项目用该方向的窄宽尺寸覆盖，并仍包含 DPR 1、1.25/1.5、2 和原始 DPR 大于 2 的封顶样本。`requiredRuntimeEvidence` 必须要求 `viewportRect`、`canvasRect`、`designTransform`、`logicalSize`、`backingSize`、`cssDisplaySize`、原始/有效 DPR、两段缩放、Camera、safe area、边距、背景覆盖、关键 UI、输入命中、resize 轨迹、`pageReloaded`、截图及 scene/state、候选标识、合同/基线版本；`designTransform` 记录实际方向、设计宽高、适配轴、比例、可见逻辑区域及居中偏移，必须与当前 CSS 视口一致。缺少真实运行测量只能标记 `unverified`。

## V2 串行拆解与布局标注

> 适用技术栈：cocos、phaser、threejs。

正式模块在 V2 按组维护组件与布局，同一结构只拆解一次，其他步骤和状态仅登记差异。按[布局推理](../../app-ui-layout/references/target-layout.md)从完整效果图识别元素和父子关系，再确定位置、适配及资源绑定。沿用有效原生结构，不能只凭坐标距离推断靠边方向。两步都由代理自主完成。

> 适用技术栈：phaser、threejs。

以下布局 PNG 生成及回执条款仅适用于用户明确要求的独立标注审阅。按实际专项工具要求绑定 `visual-decomposition-confirmation/1.0` 和 `layout-annotation-confirmation/1.0`，只记录用户实际审阅的图稿与意见。布局标注按该次 `proposal.decomposition_elements` 原顺序派生，不能凭空补元素。常规 V2 不依赖两张卡或其回执，专项决定不能替代 V4。

> 适用技术栈：phaser、threejs。

专项布局工具生成独立 `layout-annotation/png/1` PNG：原图作为左侧底图，所有已确认父容器、子组件和空容器均需框出；相同层级使用相同确定性颜色，不同层级使用不同确定性颜色。PNG 元数据绑定 `layout_node_id`/`element_id`、`parent_layout_node_id`、`depth`、`color`、`bounds`、`empty_container`、`relative_position` 四边距离、显式 `axis_alignment`、锚点、布局决策文件身份及上游拆解确认身份。

> 适用技术栈：phaser、threejs。

图上每个框与右栏说明必须使用同一个唯一短编号，并显式列出父编号；编号按确认元素原序分配，合成根使用独立编号，不能为展示重排元素或改变 bounds。技术 ID 仅作为追溯信息，不能代替图上可见编号。密集小框的编号需避让，必要时用引线明确指向所属框。右栏为每个节点提供一份完整自身说明：类型、父级、水平左/中/右与垂直上/中/下停靠、自身/父级锚点及双轴偏移；父容器和空容器同样必须说明相对其上级的停靠方案，不能只列子组件或四边距离。根明确“无上级”，不伪造停靠关系。长说明按实际文字宽度换行并扩展画布高度，不得截断；机器校验同时检查编号映射、父子关系、方案内容与可见区域，元数据自报完整不能代替实际可读内容。

> 适用技术栈：phaser、threejs。

布局 PNG 生成时必须在 `--output` 所在的同一候选目录同步产出 `layout-nodes.json`、`layout-decision.json` 和 `generation-result.json`；用户要求查看时在工坊展示同批 PNG。卡片绑定本批实际布局 PNG、冻结参考与节点数据；送审步骤和工件身份见“布局卡片与工件”（见本栈配套资料）。

> 适用技术栈：phaser、threejs。

制作专项布局标注时，先依据明确设计参数、用户已确认标注或经明确授权的自动截图分析结果，结合确认后的 `proposal.decomposition_elements`，按该列表逐项产出唯一的 `automatic-layout-decision/1.0` JSON：每个元素必须显式给出 `horizontal_alignment=left|center|right` 和 `vertical_alignment=top|center|bottom`。未经明确授权不得分析截图；事实不足时标记待定并集中澄清，不得按几何距离猜测。随后使用 `scripts/generate_layout_annotation.mjs` 生成布局 PNG；命令必须显式传入 manifest、project root、scene/state、输出路径、拆解确认 ID 和 `--layout-decision-file`；摘要参数不再必填。生成器拒绝缺失决策、非法枚举、元素漏绑、新增伪造、调序、越界或跨场景输入，不会按测量结果兜底猜测对齐，也不会生成多个布局候选或新的视觉参考图。

> 适用技术栈：phaser、threejs。

每个 `layout_nodes` 节点必须包含：

> 适用技术栈：phaser、threejs。

- `layout_node_id`、`region_id`、`coordinate_space`、`reference_id`。

> 适用技术栈：phaser、threejs。

- `parent_layout_node_id`、`parent_target_bounds`、`relative_position`、`axis_alignment`。

> 适用技术栈：phaser、threejs。

- `self_anchor`、`reference_anchor`、`offset`、`target_bounds`、`size_policy`。

> 适用技术栈：phaser、threejs。

- `z_order`、`clip_policy`、`responsive_rule`、`planned_test_id`。

> 适用技术栈：phaser、threejs。

`layout_node_id` 在节点集合内唯一；同一 `region_id` 可以绑定多个元素/layout nodes，但该区域 ID 必须同时存在于 `regions` 和 `scope.ui_ids`，`coordinate_space` 必须存在于 `coordinate_spaces`。`target_bounds` 使用目标 viewport 的逻辑坐标，四边均须为有限数值，宽高为正数，并完全落在 `scene_reconstruction_binding.target_viewport` 内。`offset` 是双轴偏移对象，可以是数值或项目定义的非空表达式；`size_policy`、`clip_policy`、`responsive_rule` 和 `planned_test_id` 不得为空。

> 适用技术栈：phaser、threejs。

模板的 `layout_node_example` 是可直接复制到 `layout_nodes` 的完整 effect-image 节点示例；它不是普通 `not-applicable` 合同的活动节点。切换到冻结目标时，应复制该示例、改成项目稳定 ID 和目标几何，并补齐场景绑定与关键对齐证据。

> 适用技术栈：phaser、threejs。

`regions` 自身仍是声明式布局区域，每个区域至少包含：

> 适用技术栈：phaser、threejs。

- `id`、`semantic_role`、`parent_space`、`reference_id`、`positioning`。

> 适用技术栈：phaser、threejs。

- `anchors.horizontal` 与 `anchors.vertical`，各自声明 `self`、`reference` 和 `offset`；两者必须有语义参照边界。

> 适用技术栈：phaser、threejs。

- `size.min`、`size.preferred`、`size.max` 和 `size.strategy`。

> 适用技术栈：phaser、threejs。

- `layout_group`、`z_index`、`layout_participation`、`scroll`、`input`、`clip`。

> 适用技术栈：phaser、threejs。

- `origin`、`layout_anchor`、`animation_offset`，三者不可互相代替。

> 适用技术栈：phaser、threejs。

`reference_id` 只能指向已声明区域，或保留边界 `viewport`；若使用 `safe-area`，必须先声明同名安全区区域。区域引用形成有向图；不得自引用或形成环。`parent_space` 必须存在于 `coordinate_spaces`，坐标空间 parent 也不得自引用或成环。所有 UI ID 必须唯一，稳定 ID 不使用随机值或运行时显示文本。

## 目标与尺寸

> 适用技术栈：cocos、phaser、threejs。

`targets` 只定义代表性设备视口的最小、首选和最大逻辑宽高、方向和宽高比，不能覆盖固定设计基准；`targets.orientations` 必须与 `orientationPolicy.allowed` 一致，三个示例目标也只能使用支持方向。`scale` 旧嵌套字段不再承担 DPR 或 backing 合同，相关事实统一写在根级响应式字段。`aspect_ratio.min/max` 必须是正数且顺序合理。`content` 定义 `max_width`、`columns`、`gaps` 和 `margins`；断点和布局关系仍必须使用逻辑像素，不能使用参考截图的物理像素直接硬编码。

> 适用技术栈：cocos、phaser、threejs。

容器尺寸策略可以是 `fixed`、`content`、`proportional`、`stretch`、`contain`、`cover` 或 `nine_slice`，但必须同时给出最小、首选和最大值；三档宽高须为正数或非空表达式，数值最小值不能大于最大值。图片本体默认按最终源帧逻辑尺寸还原，只有合法九宫格允许改变显示框；容器策略不能授权普通图片缩放，文字与图标也不能随九宫格皮肤拉伸。固定尺寸和悬浮元素需按实际约束审查；独立定位只允许弹窗、浮窗和 Toast 本体，内部 UI 必须保持相对关系。缺少实际父级、合法参照、策略或证据，以及普通 UI 使用独立定位时均拒绝；规则与字段见[公共相对布局规范](../../app-ui-layout/references/relative-layout.md)。

> 适用技术栈：cocos、phaser、threejs。

屏幕装饰性满幅背景必须在 `designResolutionPolicy.backgroundFit` 中冻结 `mode=cover-v1`、
`sourceFocalPoint` 和 `targetPoint`，并将同一组事实传给 QA 的 `viewport.backgroundFit`。算法与运行时证据遵循
“`装饰性满幅背景`”（见本栈配套资料）。
背景等比覆盖与根级 `scaleMode` 的 Canvas 映射是独立职责。屏幕装饰背景按独立 cover 合同适配；其余普通 UI 图片仍保持源逻辑尺寸，只有合法九宫格可按切片改变显示框。禁止以背景分类或容器缩放绕过前景图片规则。

## 断点与结构

> 适用技术栈：cocos、phaser、threejs。

普通静态布局允许 `breakpoints: []`；一旦声明断点，每个断点必须有非空 `when` 触发条件和 `structure_changes`。条件键和值、结构变化项必须是非空字符串或有效数值。条件可以基于宽度、高度、宽高比、方向、安全区或内容容量。必须明确变化的区域/列/导航/操作区，以及仍保持的关系。默认 `usability` 验证基准和代表性断点；只有 `exact` 或项目明确要求时才为每个断点执行临界三点 `breakpoint - 1`、`breakpoint`、`breakpoint + 1`。

## 安全区、滚动与覆盖

> 适用技术栈：cocos、phaser、threejs。

`platform_insets` 记录系统栏、圆角、刘海、Home Indicator、键盘、折叠和分屏输入，并覆盖零安全区与非零安全区。固定、悬浮或停靠元素在 `overlay_rules` 中记录遮挡检测、回退和输入优先级；区域的 `layout_participation` 为 `fixed-overlay`、`floating-overlay` 或 `docked-overlay` 时，必须存在相同元素和模式的覆盖规则。弹窗、抽屉和 Toast 的宿主关系、生命周期、遮罩、焦点恢复与上下文效果图不写成另一套布局状态机，而是在场景 `display_layer_planning` 中绑定对应 `layer_id`；V3 必须把这些 overlay 放回宿主场景同屏验证。

> 适用技术栈：cocos、phaser、threejs。

无滚动的静态 HUD 允许 `scrolling.axes: []`；一旦声明滚动轴，每个轴必须有唯一且非空的 `axis`、`owner_id`、内容区域、边界和手势优先级，禁止多个所有者争抢同一轴。`narrow_height_degradation` 必须声明 `trigger`、`strategy` 和 `fallback`，说明窄高度时折叠、重排或滚动的条件及关键动作可达性。

## 动态内容与文字

> 适用技术栈：cocos、phaser、threejs。

数据生成的 UI 与 HUD 条目按[阶段 5 生产组](../../app-workflow-control/references/ui-data-input.md)绑定容器与模板。布局规格描述容器的可用区域、条目尺寸与排布、空态及溢出规则。沿用已有滚动轴、覆盖规则和重排验证，按实际数据变化检查首尾条目和操作区仍可达。模板键与数据来源留在生产组，避免向布局合同追加实例字段。

`dynamic_content.localization` 记录默认语言、最长文案、程序化文本开关、必需语言、增长、换行与截断策略。`programmatic_text=true` 时，`required_languages` 与项目已确认的语言清单一致；新项目默认英语 `en`，`default_language` 记录设备未匹配时的回退语言，既有项目沿用已确认的语言范围；`wrap` 为每种必需语言记录 `single-line` 或 `wrap`，按[文本宽度、缩放与换行](../../app-ui-layout/references/relative-layout.md#文本宽度缩放与换行)保持确认的基准排版，再声明单行固定字号或有界缩小，长描述自动换行，各语言沿用同一用途；`truncate_policy=forbid`、`growth=locale-adaptive`，后者不授权文本随内容撑宽，并通过 `display_fit_evidence` 绑定全部所选语言的真实字形宽度、字体回退、基线、断行和容器适配证据。

固定文本宽度在现有区域/节点布局中声明，设计字号、具体最小可读字号、排版模式和适配触发条件在已有文本规格和正式组件配置中记录。沿用 `text_scaling` 的默认/最大字号和 `strategy` 记录，并将最小字号依据与实际测量纳入现有规格及 `display_fit_evidence`，不向未支持字段的机器合同臆加属性。仅已声明有界缩小的单行样式可在超宽时缩小，不能用容差或运行报告改写基准字号；固定字号放不下或达到下限时按既定规则调整文案或正式布局，更新受影响目标依据后重验。长描述固定宽度换行并增高或滚动，不以持续缩小或裁切塞入固定高度。`copy_style=concise-gameplay` 要求文案在语义准确、玩家可理解的前提下保持短促、游戏化；倍率使用 `multiplier_format=x{value}`，如三倍奖励直接显示 `x3`，数值变化优先使用 `+10`、图标+数值等熟悉表达，不使用可由符号代替的解释性长句。

无关键动作的静态 HUD 允许 `key_actions: []`；一旦声明关键动作，其 ID 必须引用区域，状态至少包含 `default`、`disabled`、`submitting` 和 `completed`，并声明 `text_truncation`。关键动作不能使用不可恢复的单行省略。`reflow_events` 至少覆盖 `text-change`、`state-change`、`resize` 和 `safe-area-change`；合同还应覆盖动态数字、成员数量、创建/隐藏/销毁后的重排，以及按下、错误等扩展状态。

> 适用技术栈：cocos、phaser、threejs。

`copy_style=concise-gameplay` 按“游戏内文案”（见本栈配套资料）执行：图片、图标、数字、符号和视觉状态优先，可见文字仅补充必要语义，不把可直接表达的奖励、消耗或进度写成解释句。精确数值通过对应图标、正负号和上下文表达，不以「需要精确」为由追加重复说明。图标歧义、首次必要引导或操作后果仍需最少说明；仅图标控件保留无障碍名称，可不进入可见布局。证据覆盖重复说明、数值归属、必要信息完整性、通用图标堆叠和功能自解释性。

## 文字路线判定

原生文字可按项目字体排版，按[正式视觉实现优先级](reference-asset-asset-production-routes.md#正式视觉实现优先级)交付文字装饰素材。记录渐变、描边、发光等设计参数用于还原核对，不授权程序绘制这些效果。

> 适用技术栈：cocos、phaser、threejs。

- 固定美术文字以完整原子字标选择 `image-text` 或独立位图资源，保留整体字形、构图和跨字效果。效果可可靠分离且需要独立变化时，可由位图字体与效果图片组合，分别登记字形和效果资源，并保留可访问语义。

> 适用技术栈：cocos、phaser、threejs。

- Cocos、Phaser、Three.js 静态文案按[静态文本的可见表现](ui-copy-principles.md#静态文本的可见表现)选择 `bitmap-text` 或独立 `image-text`；仅上述三栈的固定本地化文案可按语言和预定义状态交付图片变体，逐一登记资源与可访问语义，并实测切换。Unity 按 [UniText 与 JSON 国际化](../../unity-development-workflow/references/text-and-localization.md)实施，不套用强制位图要求；无法完整还原的文字效果直接图片生产，按 JSON 文案的语言/状态绑定，动态内容保持可更新。动态数值、用户输入和运行时插值不烘焙为固定图片，按其实际渲染路线更新与排版。位图字形和效果依赖按图片合同登记。

> 适用技术栈：cocos、phaser、threejs。

- 位图字体或混合方案也不能完整表达要求时，报告当前能力缺口并修订方案；不能仅因文案需要动态变化就改用缺少渐变或其它效果的普通文本。

> 适用技术栈：cocos、phaser、threejs。

例如战斗失败弹窗，顶部「战斗失败」的金属立体字、裂纹、厚描边与跨字火光可作为独立字标图片，下方固定提示按效果选择文字图片或位图字体。按钮「返回」使用位图字体或独立文字图片，蓝色发光底板作为对应视觉部件。逐语言交付变体，按钮统一处理交互与状态，并保留可访问语义。

## 文本运行验收

> 适用技术栈：cocos、phaser、threejs；由场景 `text_decomposition` 的 V2 资源验收和 V3 正式运行入口调用共享文本比较器，不将本协议套到 Unity 或 Flutter 的原生记录。

按[字体角色与组件样式](ui-copy-principles.md#typography-roles)为 `text_nodes[]` 写明 `semantic_role`，例如 `primary-action-label` 或 `price`。公共工作流使用 `layoutSpecRef` 冻结每个节点的用途和 `typography_target`。ASSETS 和 V3 核对同一节点，用途、样式名或目标值改变时先更新受影响的设计和确认记录。

复用已确认的排版样式时将名称写入 `typography_target.style_id`，节点仍须保留展开后的属性。下例为属性片段，完整节点另按原有合同提交内容、字框、排版、资源和原生证据。

```json
{
  "semantic_role": "price",
  "typography_target": {
    "style_id": "number.compact",
    "font_identity": { "status": "resolved", "confidence": "high", "family": "Inter" },
    "font_size": 20, "font_size_unit": "logical-px", "font_weight": 600,
    "font_style": "normal", "line_height": 24, "letter_spacing": 0,
    "fill": "#FFFFFFFF", "stroke": { "enabled": false }, "shadow": { "enabled": false }
  }
}
```

同一冻结布局内，同名样式的字族、字号和单位、字重、字形样式、行高、字距、填色、描边和阴影必须逐项一致。允许内容、对齐、字框、行数和换行策略按组件变化。试装决议中的每个语言用例都须符合该命名样式，V3 再独立复验。不同语言或状态需要不同字族或效果时，拆成对应的目标变体并分别命名。待确认的样式先按节点记录，不得以猜测值定义共享样式。独立样式继续逐节点核对，图片文字按资源与着色读数验收。跨布局的一致性由全局视觉规格及受影响实例复核。

V2 拆解的原生文本区域使用 `production_method=runtime-program` 和 `delivery_kind=runtime-program`，并由 `text_decomposition_ref` 绑定文字节点。文字节点的 `implementation_route` 记录实际文字渲染方式。

V2 试装和 V3 正式运行的读数与各自的 `runtime_verification` 都要记录 `actual_visible`。按当前状态从实际文字或图片组件及父级读取有效显示状态。组件自身启用、父级可见、有效透明度和视口或裁切范围共同决定文字是否实际显示。已确认应显示的文字缺少组件、缺少读数或 `actual_visible` 不为 `true` 时，该节点保持未通过。

独立视觉清单命令用于清单与文件检查。公共工作流在 V2 将与资源一起还原的实际文字报告冻结到 Asset Review 的 `textRestorationRef: {path, sha256}`，报告声明 `visualStage: V2`。V3 复验正式组件，用新的采集批次并绑定到同批 `runtime-layout`。

目标只读取冻结文本节点的 `target_bounds`、`typography_target`、文案/来源和资源；候选只读取 `runtime_verification` 的实际值。可选的 `target_*`/`candidate_*` 副本必须分别与冻结目标/实际测量一致，禁止通过 `target_measurement`、`candidate_measurement` 或空对象替换比较事实。基准条件应与目标一致；适配所需的目标变化先更新受影响规格与证据，不能把运行结果反写为目标。

程序文本、位图字体和混合路线必须提交 `actual_content`、`actual_font_resources` 和 `actual_typography`。后者包括 `font_family`、`font_size`、`font_size_unit`、`font_weight`、`font_style`、`line_height`、`letter_spacing`、`alignment`、`fill`、`stroke`、`shadow`、`wrap`、`line_count`，分别核对冻结事实；字体资源消费路径绑定同一节点的 `required_resources`。原字体未识别时保留观察事实，程序文字的明确替代字体写入 `font_resolution.family`，不能冒充原字体。实际字形框、基线、字体加载状态、渲染器、测试身份与证据仍按对应路线核对；`actual_geometry_unit` 与 `actual_coordinate_space` 必须绑定冻结的几何单位与空间，不能只给出无单位矩形。

Cocos、Phaser、Three.js 的普通视觉路线中，布局或覆盖区域明确分类为文字时，同样按 `text_decomposition` 为对应节点和状态交接样式；确认稿是位图时由人工登记其中的文字，无法核实的字重、字形、行高、字距、对齐、描边、阴影或换行，在 `typography_target.pending_attributes` 中逐项记录 `property` 和 `reason`，无需填写猜测值。V2、V3 都在该节点的 `runtime_verification.evidence` 中引用唯一原生运行 JSON 的 `{path, sha256}`。V2 与当前资源评审的 `textRestorationRef` 一致，V3 与当前目标的公共 `runtime-layout` 一致。该文件以 `web-native-text-readback/1.0` 记录 `measurementSource: runtime-component`、实际 `runId`、`workItemId`、`stack`、`sceneId`、`stateId`、`candidateId` 和 `referenceTarget`。其 `nodes` 条目使用 `textNodeId`、`layoutNodeId`、实际 `componentPath` 与 `measurement` 保存本节点运行属性，字段值与 `runtime_verification` 逐项一致并与 V2 目标比较。不同目标、候选、状态或实际属性不能复用旧读数。待确认属性和字体样式差异均保持未通过，其他视觉差异的例外和通用容差不能替代样式匹配。截图继续交用户人工验收。

图片字标的 `typography_target.image_tint` 使用 0–1 的 `{r, g, b}`，`image_opacity` 使用 0–1 的比例。试装和正式原生测量均记录 `actual_image_tint`、`actual_image_opacity`、`actual_image_path` 和 `actual_image_sha256`，与冻结目标及图片资源内容核对。图片字形和烘焙效果仍由用户人工确认。

每个文字目标的 `fill` 必须同时冻结文字颜色及透明度，使用 `#RRGGBBAA`，或 `{color: "#RRGGBB", opacity: 0..1}`；渐变使用 `stops` 数组逐色标记录颜色和透明度，并保留实际渐变参数。程序文本、位图字体和混合路线的 `actual_typography.fill` 按真实文字组件采集同一形式并逐项比较，缺失、颜色或透明度不同均不能通过。图片字标的颜色与透明度目标仍须记录，实际图内颜色和显示结果通过既有用户人工审阅对照，不虚构字体组件读数。

动态、本地化或只声明来源的文字在节点冻结 `content_source` 和非空 `content_cases`，每项包含唯一 `case_id`、`locale`、`inputs`、同一 `content_source` 及 `expected_content`。运行报告以 `content_case_id`、`actual_locale`、`actual_inputs`、`actual_content_source` 绑定已冻结用例，再比对 `actual_content`；预期内容不能由当前候选自行提供。单个快照只证明所绑定用例已检查，项目所选语言和其他动态状态仍按现有测试范围分别覆盖。

图片字标提交 `actual_image_path` 与 `actual_semantic`，分别绑定冻结图片资源和 `accessible_semantic`，不伪造字体、字号或 baseline 测量；如实际采集了字形可见框，仍须核对目标。混合路线同时验证实际文字及 `actual_image_path` 所绑定的效果资源。图片语义匹配不证明图内像素文案正确，图片实际显示效果仍由用户检查。静态多语言图片另逐语言记录实际显示资源、可访问语义和切换验证证据，现有图片分支的资源及语义检查不能代替语言绑定实测。

`tolerance_reference` 只能沿用冻结节点或其区域的有效引用。`typography_target.geometry_unit` 独立声明文本框、字形框和基线的测量单位，并与 `logical_coordinate_space` 及坐标映射一致；字体的 `font_size_unit` 不能代替几何单位，例如世界字号与投影后的视口字形框使用不同单位。`rules.geometry: {unit, value}` 只用于该几何空间；`rules.typography.<属性>: {unit, value}` 仅作用于对应数值属性，字号/行高/字距使用声明的字体度量单位，字重使用 `weight`，行数使用 `count`。未声明的属性精确比较，字体身份、文案和效果等非数值事实不使用几何阈值；增加字重容差不能放宽位置容差。字号与行高以标量或 `{value, unit}` 记录时均须为有效正数，单位必须与冻结声明一致。批准例外只处理已明确接受的差异，不能豁免目标/资源/输入绑定、字段有效性或单位错误。

预定义几何空间与单位为 `viewport-logical → logical-px`、`css-px → css-px`、`world → world-unit`，不能交叉填写。字体单位与几何单位不同或使用其他空间时，须在 `typography_target.geometry_mapping` 冻结 `coordinate_space`、`unit`、非空 `basis` 和 `evidence`，空间/单位与目标一致；证据为非空路径字符串或字符串列表。映射依据说明实际相机投影、DOM/画布换算等来源，不用“已转换”代替依据；校验器核对声明关系，不代替执行实际坐标转换。

采集必须保留栈内实际含义：Cocos 区分 `Label.fontSize` 与 `actualFontSize`、Label 与 BitmapFont；Phaser Text 的 Canvas 字体测量与 BitmapText 的描述/纹理及边界分别取值；Three.js DOM/CSS2D 的计算样式、CSS 像素及世界字形按各自单位和明确坐标映射提交，世界字形不能直接套屏幕逻辑像素。共用校验器仅检查已提交事实及关系，不连接引擎、不执行 test id，也不把自报路径或布尔值当作实际采集已经发生。

## UI 布局合同

> 适用技术栈：phaser、threejs。

布局合同是某个场景、状态和候选的可验证关系规范。它不是流程状态机，也不能自动批准、自动合并或替代 F0–F4。视觉验证通过 `visual_validation.mode=usability|exact` 选择严格程度，默认 `usability`；effect-image 不自动启用 `exact`。模板采用 JSON-compatible YAML：文件是合法 YAML 1.2 的 JSON 子集，验证器使用 Node.js `JSON.parse` 解析。

## 不变量与证据

> 适用技术栈：phaser、threejs。

`invariants` 的每一项都包含稳定 ID、非空描述/表达式、非空且全部有效的适用区域、非负容差和 `evidence.automation`/`evidence.visual` 字符串项。关系表达优先描述相对中心、边界距离、间距、遮挡和断点结构，而非一个孤立屏幕坐标。`evidence_matrix` 必须绑定同一候选、合同版本、动态封顶 2 的 DPR 策略和已执行的视口条件；默认 `usability` 覆盖基准及代表性窄/宽、项目支持方向和关键状态，验证关系不变量与可用性。只有 `exact` 或项目明确要求时才覆盖断点邻值、宽高、字号、本地化、安全区、动作态、DPR、动态值、Scene 生命周期和覆盖层/键盘/滚动的完整组合；游戏只验证初始化选择的单方向，不要求跨方向切换轴。精确矩阵启用 Golden 精确视觉。

> 适用技术栈：phaser、threejs。

`critical_alignments` 用于冻结目标中的关键 UI/HUD：通过 `layout_node_id` 绑定布局节点，`element_id` 等于对应 `region_id`。`reference_id` 可指向稳定 region、`viewport` 或具体节点；多节点 region 必须指定具体节点。两种模式均保留唯一 ID、双轴关系、目标证据、双方身份和测试计划；verified 需要真实运行测量、运行证据与通过结果。默认 `usability` 不强制整屏精确测量或全矩阵，已确认关键目标和适配规则仍须核对；项目显式提供 `tolerance` 时，该项必须绑定真实目标矩形，verified 按同空间 x/y/width/height 实测差值校验容差，校验器拒绝不一致的 delta 和超出已声明容差的差值；它不能证明所提供数值、测量或测试状态真实，仍须核对原始证据。支持 `px/logical-px/css-px/css-logical-px`，不能用未经换算的比例单位。未声明容差时如实记录差异和目标依据，不以默认模式自动接受偏差；`exact` 仍强制完整几何与四轴 delta 等材料。目标或布局结构实质变化才重新确认，普通运行态微调原地验证。正式场景的校准、边距和素材可见边界口径见“布局校准”（见本栈配套资料）。

> 适用技术栈：phaser、threejs。

`parity_cases` 不可变绑定 scene/state、已执行 viewport、实际有效 DPR（(0,2]）、语言、随机种子、输入轨迹、稳定帧/动画采样、合同/基线版本、双方证据、容差、例外 ID 与结论。默认 `usability` 只需代表性案例；`exact` 或明确全覆盖需求才要求完整视口/状态组合。依据实际目标、上游事实和当前要求判断证据是否仍可复用，SHA 变化不使证据失效。

> 适用技术栈：phaser、threejs。

specified 可只做结构检查；verified 必须追加 `--check-files --project-root .`，验证冻结原图可读取，并拒绝缺失或逃逸项目根目录的目标、运行及 parity 证据路径。

## 效果图还原布局绑定

> 适用技术栈：phaser、threejs。

当布局服务于 `effect-image` 时，根节点可声明 `scene_reconstruction_binding`，其中必须包含 `scene_id`、`state_id`、`target_viewport`、`visual_baseline_version`、`reconstruction_contract_version`和 `layout_decomposition_version`；`layout_contract_sha256` 可选且不参与验收。`layout_contract_sha256` 是布局合同身份哈希，不是整个文件的递归自哈希：可供内部追踪的合同身份投影（合同 ID/版本、目标 SHA、scene/state、目标 viewport、布局拆解版本、布局决策文件身份，以及按已确认 `decomposition_elements` 原顺序排列的节点 ID、区域、坐标空间、父节点 ID、父目标 bounds、四边相对距离、显式轴向对齐、参照、锚点、偏移、目标几何、尺寸/裁切/响应式策略、层级和计划测试 ID）可计算确定性追踪摘要，但工作流不要求或比较该值；不得为稳定哈希排序公开节点数组，并排除该哈希字段本身以及运行时证据。实际合同内容变化时重验受影响关系，不要求重算摘要。

> 适用技术栈：phaser、threejs。

V2 合同回对必须校验该绑定；`legacy_layout_reused`、`uses_generic_layout` 等真实还原方案不满足要求时退回 `V2/PROPOSAL`，不能沿用旧响应式骨架。

> 适用技术栈：phaser、threejs。

目标 viewport 在 `usability` 下用于确认整体关系、可读性和可操作性，其他代表性 viewport 验证关系不变量；已确认关键目标及已声明容差在基准 viewport 仍须核对；只有 `exact` 或明确精确需求时才要求完整精确对照矩阵。布局区域仍须与正式 Scene 结构绑定；整屏截图不能作为交互 Scene、隐藏覆盖层或绝对叠图不能作为布局实现。
