# 屏幕 UI 布局与节点树

## 适用范围

普通增量新增的 UI、复用组件和代码生成显示元素同样按[编辑器显示元素还原](../../app-domain-toolkit/references/editor-display-authoring.md)交付：uGUI/UniText（或已选择的 TMP 回退）的序列化 Scene/Prefab 组件，或 UXML/USS、PanelSettings 和 UIDocument 宿主绑定须可在编辑器查看与调整。动态列表、弹窗和池化内容保留运行实例化，并提供与运行共用的可编辑模板或生成配置及代表性编辑态预览；不保存用户数据或用另一套预览布局替代真实实现。

所有实际文案消费者复用 S00 建立的[同源编辑器预览](text-and-localization.md#编辑器预览)，在非 Play Mode 通过正式 JSON 预览语言、参数/状态及原生或图片文字，自动刷新真实节点；不限定 HUD，不把仅显示文案键或仅 Play Mode 可见记作已完成编辑器还原。

在 V1 定义屏幕 UI 结构、V2 冻结拆解与布局合同、V2 验收正式资源、V3 实现并校准正式组合时使用。适用于 uGUI 的 Canvas/RectTransform 和 UI Toolkit 的 UIDocument/UXML；World Space Canvas 按世界尺寸、相机距离和像素密度另行设计。

当前游戏运行时 UI 使用 uGUI，文字默认先评估 UniText 并按[完整还原标准](visual-decomposition-routes.md#完整还原的判断标准)确定路线，未核实则待验证，实施前按[文本与 JSON 国际化](text-and-localization.md)检查安装，异常时由用户选择修复或回退 TMP；以 Canvas/RectTransform 和 Prefab 实现。新增编辑器工具采用 UI Toolkit。以下布局语义与机器合同仍按实际 UI 系统读取，运行时实施按已确定的 uGUI 路线执行。

## 布局基准与分层

HUD、按钮、弹窗和奖励反馈先按[游戏内文案](./game-copy.md)确定最小必要可见表达，再安排节点与布局。图标、数值和符号已表达的信息不重复写成解释句；数值与对应图标及语境形成同一信息组，必要条件、引导、操作后果和无障碍名称仍保留。内部规格、拆解标注和编辑器说明不加入正式 UI。

- 横屏设计基准 `1920×1080`，CanvasScaler/PanelSettings 使用随屏幕尺寸缩放、Match Width Or Height、`Match = 1`；竖屏 `1080×1920`，`Match = 0`。设计基准不是实际输出分辨率。
- 全屏背景可延伸到安全区之外并裁切边缘；关键文字、按钮、玩法信息以实时 `Screen.safeArea` 为边界。弹窗层位于 `SafeAreaRoot` 之外，弹窗遮罩必须贴齐全屏四边且偏移为零，弹窗内容留在安全区内。
- 基础模块的 `SafeAreaRectTransform` 只挂在全屏 Canvas 的直接子节点 `SafeAreaRoot`；UI Toolkit 使用 `SafeAreaVisualElement` 作用于全屏 `UIDocument` 根节点的同名直接子节点。两者共享实时安全区换算；不得给背景或遮罩挂安全区组件，也不得在已经收缩的父节点内重复应用。
- 常驻 HUD、当前页面和 modal/popup/drawer/toast 使用独立根节点；瞬态层属于独立 `DISPLAY_LAYER` Work Item，不能混入宿主 HUD 的所有权。
- 背景填满可见区域；保持图片比例时按源图比例覆盖并接受装饰边缘裁切。窄屏空间不足时重排或滚动内容，不通过缩小关键控件或固定相机视口掩盖问题。

## 布局参照选择

在 V1 确定布局参照，V2 冻结到 `layoutBinding`，V3 实现时沿用同一参照：

| UI 所属范围 | 布局参照与行为 |
| --- | --- |
| 场景中的 UI（常驻 HUD、场景页面） | 相对场景内容区域的实际大小停靠。顶部、底部、角落与居中控件分别跟随场景对应边缘或中心；场景区域尺寸变化时重算锚点位置、边距和拉伸范围。 |
| 有底板的弹窗内部 UI | 相对底板的内容区域布局。标题、正文、按钮、关闭控件等跟随底板的尺寸、内边距和缩放，不各自锚定屏幕。底板装饰外沿、阴影不作为内容边界。 |
| 无底板的弹窗内部 UI | 相对屏幕布局。以全屏显示层为参照，按屏幕边缘或中心停靠，并受实时安全区约束。 |

场景内容区域由 V1 的场景尺寸与相机合同确定，并换算到 Canvas/Panel 坐标；它不是 Unity 场景中所有物体 bounds 的并集，也不能直接用扩展后的屏幕或装饰边带替代。场景内容区域与屏幕重合时可以共用边界，存在边带或裁切时必须保留区别。关键 UI 的可停靠范围取场景内容区域与实时屏幕安全区的交集；空间不足时重排或滚动，不把控件移入装饰边带。

UI 和 Sprite 遵循[默认中心锚点](../../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点)。uGUI 的 RectTransform 默认使用中心 Pivot，未指定停靠或拉伸时，Anchor Min 和 Anchor Max 也设为中心 `(0.5, 0.5)`。UI Toolkit 元素默认以自身中心为变换枢轴。Sprite 资源默认在导入或切片配置中使用中心 Pivot。

弹窗面板默认居中并约束在安全区内。内部 UI 相对底板布局，全屏遮罩沿全屏弹窗层四边拉伸。简单底板优先兼任功能与布局根：uGUI 可在同一对象上使用 RectTransform、Image 与交互组件，UI Toolkit 可由带背景样式的 VisualElement 承载子项。无底板时使用屏幕参照容器，不为布局凭空增加可见底板。

uGUI 用场景区域或底板的 RectTransform 承担停靠参照，UI Toolkit 用对应节点的布局矩形与 Flex/定位规则实现。`parentElementId` 记录实际直接父节点；`layoutBinding.positionReferenceId` 单独记录定位参照，省略时使用实际父级。参照可为同场景、状态与坐标空间的兄弟、祖先或稳定根，不能引用任意跨分支叶子、全屏装饰背景或自身；父子边与参照边合并后不得成环。`constraints` 补充设计理由，`resizePolicy` 声明重算策略，不以自由文本替代机器引用。安全区组件仍只应用一次，区域换算不得再次收缩父容器。

关闭按钮等部件突出底板时，保留真实归属并填写 `uiLayout.visualOverflow.reason`，不扩大底板框；该声明只允许超出非根父框，不能绕过 viewport、安全区、裁切和交互边界。额外纯结构根包住可用底板及其内容时，填写 `uiLayout.independentContainerReason`，说明独立动画、裁切、稳定交互尺寸或动态排布职责；仅写“分组”或“包含”不足以增加层级。

```text
UIRoot
├── BackgroundRoot                 # 全屏、无交互
├── SafeAreaRoot                   # 关键内容
│   └── SceneLayoutRoot            # 场景内容区域与安全区的交集
│       ├── HUDRoot
│       │   ├── TopBar
│       │   ├── CenterIndicators
│       │   └── BottomActions
│       └── PageRoot
└── DisplayLayerRoot               # 独立显示层的全屏 Canvas/UIDocument
    ├── FullscreenDimmer
    └── SafeAreaRoot               # 显示层根的直接子节点，应用一次安全区
        └── PopupPanelRoot         # 底板自身兼任功能与布局根
            ├── Title             # 标题相对底板布局
            ├── Content           # 仅在确有排布/滚动职责时使用容器
            └── CloseButton       # 可声明突出底板，不扩大底板框
```

无底板的弹窗省去 `PopupPanelRoot`，内容直接放在显示层的 `SafeAreaRoot` 或其有实际职责的子容器内，相对屏幕布局。显示层与宿主使用各自全屏 Canvas/UIDocument 时分别换算安全区；共用同一根时复用已有安全区结果，不重复挂载安全区组件。

## 细组件分组

一个父节点必须拥有可解释的职责：真实布局控制、交互命中、状态或生命周期、裁切边界、组件复用。位置依赖通过位置参照表达，不要求将依赖双方改为父子。只有共同主题、外观相近或图上距离近，不构成父子关系；没有父子依赖的节点使用相同的真实 `parentElementId` 保持同级，每个节点仍以 `PARENT_CHILD` 表示它相对于自身直接父节点的关系。`semanticGrouping.kind` 描述语义类别，不产生包装层要求；具有渲染能力的底板同样可以拥有子项。容器本身无布局或行为职责时删除空层。

按[文本与色彩拆分路线](./visual-decomposition-routes.md)拆开的字图/系统文本、填充、边框和装饰分别登记视觉来源，仍归属原功能组件。视觉子节点共用实际布局、裁切及状态来源，输入交给原组件根节点；原生文本和填充不因无需图片而从拆解清单遗漏，不能为拆分增加重叠命中目标或破坏进度、本地化更新。

- **交互单位**：一次点击作用于整个按钮或背包格，就用一个组件根节点；视觉子节点交由根节点接收输入，避免多个重叠命中目标。
- **布局控制**。固定子项直接使用实际父级的锚点、偏移和尺寸。TopBar、网格、列表等确需自动排布时，按[布局组件选用规则](./ui-layout-plan.md#按需使用布局组件)设置父布局和控制轴。受 Layout Group/Flex 控制的属性交给该布局统一管理，独立的表现动画在内部 VisualRoot 实现。
- **状态与复用**：同时显示/隐藏、播放状态动画或重复实例化的内容形成独立组件根。仅更新频率不同不足以建立业务父子关系；uGUI 是否分 Canvas 依据重建成本实测决定。
- **裁切边界**：ScrollView/Viewport/Content 或血条 FillArea 只包含应裁切的内容；文字、受伤预览等需要保持完整的元素放在裁切容器的同级。
- **定位基准**：场景角落控件锚定场景可停靠范围的对应边缘，底栏沿其底边横向拉伸；有底板弹窗的内部控件锚定底板内容边缘，无底板时锚定屏幕安全边缘。居中弹窗设置最大宽度并在高度不足时滚动正文。

```text
InventorySlot                  # 唯一点击区域、布局项
├── VisualRoot                 # 点击反馈动画
│   ├── Background
│   ├── ItemIcon
│   ├── CountBadge
│   │   ├── BadgeBackground
│   │   └── CountText
│   └── SelectionOutline
└── DisabledOverlay

HealthBar
├── BarTrack
│   └── FillArea
│       └── Fill
├── DamagePreview              # 不随 Fill 裁切
└── ValueText                  # 不随 Fill 宽度压缩
```

## V2 布局合同

V2 由同一生产组记录结构、编号、真实层级和布局约束，可按需展示标注。

V2 拆解 item、布局节点、Prefab/Scene 结构节点与装配实例必须保存同一事实：`semanticGrouping` 与完整 `layoutBinding` 不能在后续工件中省略或另行推测。布局计划中的 `decompositionElementId` 对应 `splitPlan.items[].id`；计划节点 `id` 必须是该拆解 item 的 `targetPrefabNodeIds` 之一。反向也要覆盖当前 `stateId` 与显示层内的目标节点；纯结构容器同样先进入拆解和映射，不能只映射玩家可见图片或交互控件。原生文本、填充和布局节点也不得因没有位图而漏项。

`splitPlanRef`、`prefabStructureRef`、`prefabAssemblyRef` 都只含 `{path}`，保存目标 Unity 工程内对应文件的项目相对路径；填写路径不代表创建或伪造用户确认。几何 schema 可省略这些引用；文件工具与控制面在 V2 要求拆解和结构引用，在 V3 还要求装配引用。引用工件的 `projectId/sceneId/stateId/displayLayerId` 等适用身份必须与当前计划保持一致，不能沿链漂移。

每个拆解 item、Prefab/Scene 节点与装配实例沿用同一 `layoutBinding`：业务节点的 `parentElementId` 始终指向真实直接父节点 ID；根节点可使用布局合同保留的逻辑 `viewport`/`safe-area` 参照，它们代表实测矩形，不假定存在同名 GameObject。`hierarchyRelation` 固定为 `PARENT_CHILD`。同级由相同的 `parentElementId` 表达，不能再用 `SAME_LEVEL` 枚举或空分组依据表示。`positionReferenceId` 表达独立位置依赖，`coordinateSpace`、`anchor`、`pivot`、`constraints` 和 `resizePolicy` 描述定位。`axisAlignment` 的双轴组合表达九点停靠意图，不等同于纹理九宫格或 Pivot。严格居中、明确偏移和图文整体居中按[居中与机器布局包](./ui-layout-plan.md)派生，不能把效果图像素坐标当作运行时停靠依据。屏幕 UI 节点还必须声明 `uiLayout`：

| 字段 | 必须回答的问题 |
| --- | --- |
| `groupingBasis` | 为什么该节点属于这个真实父节点：`POSITION`、`LAYOUT`、`INTERACTION`、`STATE`、`CLIP` 或 `REUSE`？每个节点至少声明一个真实组织依据；同级节点共享父 ID，语义分组本身不增加层级。 |
| `layoutOwner` | 尺寸和位置由父容器、自身还是外部布局决定？ |
| `positionDriver` / `sizeDrivers` | 具体哪个机制分别控制位置、宽度和高度？在 V3 用真实快照核验，不能仅凭责任归属推测原生组件存在。 |
| `imageSizing` | 图片使用原生尺寸、带理由的明确尺寸，还是冻结九宫格？源像素与实际布局尺寸分别核对。 |
| `sizePolicy` | 固定、拉伸、按内容尺寸还是弹性分配？ |
| `overflowPolicy` | 内容必须完整、可裁切装饰、需要重排还是允许滚动？ |
| `safeAreaPolicy` | 可全屏延伸，还是必须留在安全区内？ |
| `interactionPolicy` | 自身是命中目标、把输入交给父节点，还是完全无交互？ |
| `minimumSize` | 可选的最小可读或可点击尺寸；声明后不能靠缩小突破该下限。 |
| `visualOverflow` | 可选的非根父框越界声明；必须有实际理由，仍检查视口、安全区与裁切。 |
| `independentContainerReason` | 额外结构层包住底板和内容时，说明其独立职责。 |

`semanticGrouping.kind` 描述区域、组件或部件的语义归属；`uiLayout.groupingBasis` 说明实际组织依据，两者不能互相代替，也都不能用来猜父级。V2 将稳定拆解身份映射到实际节点 ID，后续 Prefab 结构、装配与 V3 实测沿用这些 ID、父级、分组和完整绑定；V3 实测 `id` 继续对应布局计划的节点 `id`。检查器只对当前状态和显示层的屏幕 UI 项逐项核对。已确认目标内的技术修复按 `repair + revalidate` 重验，重新读取完整引用链与最新报告，不自动回退到 V2；只有目标、范围或上游事实实质变化才按既有阶段规则处理。

例如背包格根节点由网格控制尺寸并作为唯一点击目标，可在 V2 写为：

```yaml
layoutBinding:
  parentElementId: inventory-grid
  hierarchyRelation: PARENT_CHILD
  coordinateSpace: CANVAS_LOCAL
  anchor:
    min: {x: 0, y: 0}
    max: {x: 0, y: 0}
  pivot: {x: 0.5, y: 0.5}
  constraints: [inventory-grid-cell]
  resizePolicy: LAYOUT_REBUILD
  uiLayout:
    groupingBasis: [LAYOUT, INTERACTION, REUSE]
    layoutOwner: PARENT
    sizePolicy: FIXED
    overflowPolicy: KEEP_VISIBLE
    safeAreaPolicy: INSIDE_SAFE_AREA
    interactionPolicy: HIT_TARGET
    minimumSize: {width: 96, height: 96}
```

格子内部节点的 `parentElementId` 指向树中实际的直接父节点：图标和选中框属于 `VisualRoot`，数量文字属于 `CountBadge`。这些视觉子节点的 `interactionPolicy` 为 `DELEGATE_TO_PARENT`，点击最终由祖先 `InventorySlot` 处理。需要滚动的背包内容把 `overflowPolicy` 声明在列表容器上，单个格子仍需保持完整可见。

## 九宫格资源与 V3 校准

需要保持面板边角的资源在 V2 先判断九宫格是否适用；适用时遵循通用九宫格规范，冻结紧凑小图源图像素尺寸（宽高不大于目标显示框与最小显示尺寸，坚持小图拉伸放大、禁止大图缩小）、Unity `Sprite.border` 四边值（`left, bottom, right, top`）、目标最小尺寸与内容内边距，且 sliced 倍率（uGUI `Image.pixelsPerUnitMultiplier`、UI Toolkit `unitySliceScale`）严格固定为 `1`。文字、图标、交互和装饰仍按实际布局职责作为独立节点，不合并进面板图。导入与呈现按[九宫格 UI 合同](./nine-slice-ui.md)检查。

V2 做资源导入与资源级验证，可提供临时组合预览。声明跨栈 V2 验收决议时，使用保存后的正式目标采集同帧图文证据。V3 在正式 Prefab、Scene 或 UXML/USS 组合上，用现有 Inspector、Rect 工具、UI Builder 与 Undo 校准实际几何。`uwt_measure_layout` 读取目标视口下的节点矩形、边距、间距及差值。`uwt_capture_game_view` 采集 Unity Editor Game View，并可在同帧记录布局实测。几何测量与图像采集不自动改布局或分析截图，显示效果由用户检查确认。见[布局校准合同](./layout-calibration.md)。

位置与尺寸按[真实组件快照](./ui-layout-runtime.md)分别确定唯一写入者；V2 可以先记录计划，V3 必须回读实际组件、参照与活动状态，不能将计划值复制为运行结果。

## 代表性检查

下表按已批准方向选取，不要求交叉覆盖：横屏项目仅检查横屏行，竖屏项目仅检查竖屏行；游戏只能选择一个方向，不跨组适配。单方向仍须覆盖该方向内的尺寸、宽高比和安全区变化。

| 视口 | 应检查的布局结果 |
| --- | --- |
| 横屏 `1920×1080` | 参考布局、命中区域和安全区。 |
| 横屏 `2560×1080` | 顶栏左右控件仍贴场景可停靠范围的边缘，中央指示器保持场景居中；背景覆盖新增侧边，场景 UI 不进入装饰边带。 |
| 横屏 `1600×1200` | 边缘关键内容不因固定高度而被裁切；必要时重排或滚动。 |
| 竖屏 `1080×1920` | 参考布局及底部操作栏位置。 |
| 竖屏 `1080×2400` | 底栏跟随场景可停靠范围的底边；新增高度若属于装饰边带，不扩张场景 UI 布局区域。 |
| 竖屏 `900×1920` | 背包列数可减少，格子保持最小尺寸并可滚动；不产生不可见按钮。 |

V3 在 Game View/Screen 和安全区实际值下检查裁切、遮挡、文字换行、命中目标、弹窗打开与关闭、resize 后的重排；分别测量场景区域变化后的 UI 停靠、有底板弹窗改变底板尺寸后的内部布局、无底板弹窗改变屏幕尺寸后的停靠。游戏不要求跨方向旋转；同方向窗口尺寸变化仍须重排。只记录真实 Unity 测量，不以 V2 静态声明代替运行结果。截图显示效果由用户人工检查并确认，未经明确要求不自动分析截图或据此判定视觉通过。
