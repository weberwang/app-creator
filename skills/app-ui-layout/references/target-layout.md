# 阶段 5 的设计稿布局推理与还原

V2.1 交稿时按[独立测量与同稿纠错](../../app-workflow-control/references/visual-fidelity.md)记录原稿的 `measurements`。V2.2 在 V2.1 经用户整卡确认的完整效果图上执行[已有的相对布局方案](relative-layout.md)。AI 依据 V1 的操作、数据显示、关卡约束、安全区和完整稿判断定位意图。控制器从这些决策计算几何，V2.5 冻结时重算，V3 与实际节点比较，布局推理不另设确认点。

## 先确定关系，再计算位置

1. 按拆解清单的原顺序绑定稳定组件 ID。主状态和差异状态复用同一个组件时合写 `stateIds`。只有内容、几何或父级发生变化的部分需要差异项。按[局部复用与运行时变化](../../app-workflow-control/references/visual-target.md#asset-layering)决定整图或分层。独立层共享控件父级和输入热区，互斥前景按状态替换，动态文字单独排版。不要按状态重抄整棵树，也不要把模板展开成数十个固定实例。
2. 从画面和交互语义判断真实父级、定位参照及双轴停靠。例如操作栏随安全区底边移动，标题相对操作栏居中，棋盘内部按关卡配置排布。禁止按最近边缘猜测对齐。变更前检查父子、兄弟参照、文字极值、切片最小尺寸、触控区域及其他状态，重算受影响的节点。
3. 明确层序、裁切、尺寸驱动和适配规则。背景与内容、有意重叠的图标与文本都须指明叠放双方。V2.4 使用相同节点和正式素材组合。V3 在相同状态回读实际引擎节点，V4 由用户对照设计稿、组合预览和运行画面。

## 组件与布局决策示例

以下为传给 `buildTargetLayout` 的布局字段示例。`components` 来自拆解记录，`decisions` 写进布局记录。正式素材、设计来源、模板及导入引用沿用各自清单。无需另建一份组件源。

```json
{
  "stack": "phaser",
  "viewport": { "width": 320, "height": 480 },
  "safeArea": { "x": 10, "y": 20, "width": 300, "height": 440 },
  "components": [
    {
      "id": "bar", "name": "道具栏", "role": "container", "groupId": "hud",
      "stateIds": ["ready", "playing"],
      "bounds": { "x": 20, "y": 380, "width": 280, "height": 64 }
    },
    {
      "id": "count", "name": "剩余数", "role": "text", "groupId": "hud",
      "stateIds": ["ready", "playing"],
      "bounds": { "x": 220, "y": 400, "width": 64, "height": 24 }
    }
  ],
  "decisions": [
    {
      "id": "bar", "parentId": null, "root": "safe-area",
      "axisAlignment": { "horizontal": "center", "vertical": "bottom" },
      "zOrder": 0, "clipPolicy": "none", "sizePolicy": "dynamic",
      "dynamic": { "source": "inventory", "rule": "按道具顺序复用槽位，右侧预留计数区", "minCount": 0, "maxCount": 4 },
      "responsiveRule": "距安全区底部 16，水平居中，窄屏保留左右内边距"
    },
    {
      "id": "count", "parentId": "bar",
      "axisAlignment": { "horizontal": "right", "vertical": "center" },
      "zOrder": 1, "clipPolicy": "none", "sizePolicy": "fixed",
      "responsiveRule": "保留右侧 16 间距，垂直居中"
    }
  ]
}
```

| 字段 | 约束 |
| --- | --- |
| `viewport`、`safeArea`、`bounds` | 视口取简报的目标设计尺寸。安全区和组件均以视口左上为原点，向右和向下为正。两种矩形均使用整数像素，宽高均为正。默认在真实父级内，有意突出非根面板时按 `visualOverflow` 登记。 |
| `referenceBounds` | 使用参考原图的像素坐标。若只给出主稿参考框，按已确认的 `designMapping` 等比居中映射，左右边界各自取整，上下边界同理。素材参考区直接取 V2.1 的独立原图标注并向外取整，显式指定时必须一致。局部差异图须分别确定视口位置与局部参考区域。 |
| `parentId`、`root` | 顶层写 `parentId: null`，默认以 `safe-area` 为根。铺满屏幕的场景可显式写 `root: "viewport"`。[游戏装饰底图](../../app-workflow-control/references/visual-target.md#background-adaptation)必须以完整视口为根，不可作为前景的父级或定位参照。子项写真实父级 ID，并沿用父级边界。 |
| `referenceId`、`floatingKind` | 默认相对父级，可显式指向合法兄弟、祖先或稳定根。父级和参照需在所有使用状态中存在，联合依赖不得成环。浮层本体可标注 `popup`、`floating` 或 `toast`，内部参照不得逃出本体。 |
| `axisAlignment` | 水平选 `left / center / right`，垂直选 `top / center / bottom`。自身和参照使用同一对齐点，资源原点及 Unity 的 pivot 单独按栈处理。 |
| `sizePolicy`、`responsiveRule` | 选 `fixed / stretch / fit / content / dynamic`，并说明窄屏、内容变化和约束冲突时如何适配。拉伸仍要明确双轴锚点。可用 `reason` 说明决策依据。 |
| `dynamic` | 仅 `role: "container"` 的动态容器填写。用 `source` 指向生产组的数据来源，`rule` 说明排布与极值处理，`minCount` 和 `maxCount` 约束运行条目数。生产组仍需绑定模板、稳定条目标识和配置。 |
| `zOrder`、`overlaps` | 采用全局整数层序。子项不得低于父级。共现且相交的可见项必须有严格先后关系，上层用 `"overlaps": ["background", "frame"]` 列出实际相交的下层 ID。空容器不参与遮挡。 |
| `clipPolicy` | 选 `none / clip / mask`。记录目标可见框，裁切或遮罩不豁免越界检查。 |
| `visualOverflow` | 仅非根子项可用 `{"reason":"关闭按钮突出面板右上角"}`，对应原生 `ui_layout.visual_overflow`。保留真实父框和带符号的四边距离，核对安全区、祖先遮罩与裁切、遮挡和输入热区。 |

## 弹窗蒙版校验

V2.2 在蒙版组件上标记 `dialogBackdrop: "modal"` 或 `"non-modal"`，绘制类型沿用 `role: "solid"` 或 `"asset"`。模态工作项的所有显示状态都须包含模态蒙版。非模态面板可以没有蒙版。不要用 `clipPolicy: "mask"` 表示弹窗蒙版，裁切和输入阻断是独立职责。

- 蒙版直接以 `parentId: null, root: "viewport"` 挂载，或直接挂在以此为根的全屏 `container` 下。蒙版及该宿主均用 `sizePolicy: "stretch"`、`clipPolicy: "none"`，沿真实父级双轴拉伸，四边距离为零。禁止另选参照或声明突出。安全区只约束面板内容。控制器从全屏根推导模态蒙版的 `hitBounds`。
- 在拆解与布局审阅卡中沿用 `dialogBackdrop`。全屏根用 `parentId: null`，蒙版与显式宿主的 `anchorMin` 为 `[0,0]`，`anchorMax` 为 `[1,1]`，位置、尺寸差、旋转均为零，缩放为一。淡入淡出只改透明度。

V3 在代表状态的 `runtimeNodes` 中回读蒙版和宿主的实际 `bounds`，模态蒙版另报实测 `hitBounds`。以上范围均为完整视口，不适用普通节点的栅格误差。每个使用状态还须在对应生产组的 `observations[].dialogBackdrops` 数组中逐阶段记录实测结果，并由该观察的独立运行输出支持。

| 字段 | 约束 |
|---|---|
| `id`、`parentId`、`bounds` | 对应冻结节点、实际挂载父级、完整视口矩形。有显式父级时补实测 `parentBounds`。 |
| `phase` | 首次打开 `open`、适配变化后 `adapted` 各一条。模态另报入场开始 `enter`、退场释放前 `exit` 各一条。 |
| `viewport`、`safeArea` | 在 `adapted` 记录变化后的尺寸和安全区，按新视口采样。初始和变化后至少一次有非零安全区边距。其他阶段用初始设计坐标。 |
| `hitBounds`、`blockedEdges` | 每次模态采样核对全屏命中框，并在四边尝试应用输入。仅当底层宿主未收到该边事件时，才将对应的 `left`、`top`、`right`、`bottom` 记为 `true`。非模态不要求阻断。 |

<a id="compact-geometry"></a>

## 紧凑控件几何检查

**V1 登记范围。** 全部可见控件按[最小充分信息表达](../../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)登记在已有 `controls`。`presentation.icons` 按顺序列出各图标含义或图标键。需要等大的按钮在控件顶层填相同的 `compactGroup`，包括纯文字按钮。紧凑几何检查只覆盖有图标或标记了 `compactGroup` 的控件，按控件、状态和语言分别核对，不把互斥状态拼成一排。

**V2.2 拆解。** 每个有图标或标记了 `compactGroup` 的控件在当前状态指定唯一 `compactFrame: true`，标在可见底板或承载内容的原生容器上。按 `presentation.icons` 顺序将各图标拆成独立且互不重叠的 `asset`，逐个填写对应的 `iconMeaning` 字符串。文字用带 `text.fontSize` 的 `text`。图标、文字和底板绑定同一 `elementIds` 中的控件、`stateIds` 和显示组。单个纯图标可兼作外框。透明画布、固定文字槽或阴影比内容更大时，在相应组件用 `visibleBounds` 提供处于节点 `bounds` 内的可见图形框或实际文字行框，均为设计视口坐标。仅在二者一致时省略。

**图文方向。** V1 已确定的排法写进 `presentation.arrangement`。未指定时，V2 按图标组和文字组的可见边界确定并冻结方向。纯图标、纯文字及纯反馈状态省略该字段。换状态后重新测量，角标、红点等独立信息作为单独要素定位，不并入主图文的联合框。

| 方向 | 图标位置 | 对齐与净距 | 默认比例 |
| --- | --- | --- | --- |
| `icon-left`、`icon-right` | 文字左侧、右侧 | 垂直中心对齐，计算水平净距 | 图高为字号的 1.1～1.3 倍，净距为 0.2～0.3 倍 |
| `icon-top`、`icon-bottom` | 文字上方、下方 | 水平中心对齐，计算垂直净距 | 净距为首行字号的 0.2～0.5 倍，主图大小服从构图 |

沿用[紧凑布局](relative-layout.md#compact-controls)。横排及纯文字按钮上下内距各为可见底板高度的 20%～28%。纵排按实际主图、文字组和净距定高。比例端点按设计像素四舍五入。已确认稿采用不同规格时在外框的 `compactReason` 记录依据。该依据只放宽比例，不豁免方向、越界、重叠、空槽、偏心或还原偏差。

**V2 生产分组。** 经过拆解的路线自动生成并复核 `groups[].compactControls`，禁止手填。直接原生实现用设计测量在对应显示组登记同样的数组，单项如下。特殊比例依据写入该项 `reason`。多图标的 `icon` 取全部图标可见边界的联合矩形。纯文字省略 `icon`，纯图标省略 `text` 和 `fontSize`，不能用空框补齐。

```json
{
  "id": "swap", "stateId": "preview", "fontSize": 56,
  "bounds": { "x": 0, "y": 0, "width": 480, "height": 152 },
  "icon": { "x": 144, "y": 44, "width": 64, "height": 64 },
  "text": { "x": 224, "y": 42, "width": 112, "height": 68 }
}
```

**多行文字。** 商品主图下方的名称和价格按 `visibleText` 顺序从上到下各用一个文字组件，禁止换序或叠行。拆解时按行派生 `textLines`，直接原生实现和运行实测提交相同结构。`text` 取各行联合框，`fontSize` 取首行字号。同一行的多个文字片段仍按单行核对。以下示例的图文净距为 8。

```json
{
  "id": "goods", "stateId": "shop", "fontSize": 20,
  "bounds": { "x": 0, "y": 0, "width": 160, "height": 160 },
  "icon": { "x": 44, "y": 16, "width": 72, "height": 72 },
  "text": { "x": 40, "y": 96, "width": 80, "height": 48 },
  "textLines": [
    { "x": 40, "y": 96, "width": 80, "height": 24, "fontSize": 20 },
    { "x": 50, "y": 124, "width": 60, "height": 20, "fontSize": 16 }
  ]
}
```

**V3 运行实测。** 从实际可见节点和文字排版结果取数，换算到同一设计视口，在对应的 `observations[].controls[].layout` 写入实测 `bounds` 及适用的 `icon`、`text`、`textLines` 和 `fontSize`。多图标的 `layout.icon` 仍取可见联合矩形。外层控件的 `iconMeaning` 单图标填字符串，多图标填有序数组，无图标时省略。保留独立运行输出，不能抄设计值或用 `hitBounds` 代替底板。主样本对应确认稿。

- 多语言时给主样本填 `locale`，同一控件用 `localizedLayouts` 数组补齐其余语言实测值和 `locale`。不重复上报操作。无手动切换时同样覆盖已选语言。译文可改变文字宽度，横排允许左右镜像，纵排不得翻转。单条译文换行时须逐行实测，保留字号、方向、底板、图标、净距和整体居中。
- 带 `{value}` 的动态控件可用 `valueLayouts` 补交最小、最大数值的布局，每项是实测布局加有限数值 `value` 和对应语言 `locale`。数值变宽后复查排版，不能替代主样本或语言采样。

控制器按二维矩形检查相交，按图文联合矩形复算整体中心。组合中心与底板中心的各轴偏差、垂直于排列方向的中心差、净距和固定排版的上下内距偏差均不得超过 2 个设计单位。同组图文方向和设计尺寸一致，实测尺寸差不超过 2。越界、重叠、斜向错位、残留空槽均阻断。原有节点栅格误差不放宽，热区单独验证。

若 CLI 返回 `metadata.layoutRepair`，在已批准范围内按 `icon` 与 `text` 的 `dx`、`dy` 调整实际工程的相对布局，文字子行整体移动。重新采集和复验，不改写原证据、不重置无关审阅。V4 由用户核对图文层级、视觉松紧、辨认度及操作结果。阶段 6–7 对共用 `semantic.sharedKey` 的控件核对整份 `presentation`，明确的方向也要一致。

## 冻结和运行采样

保存 `buildTargetLayout` 返回的 `nodes`。每个节点保留决策和 `bounds`，补齐 `referenceId`、`parentTargetBounds`、`referenceTargetBounds`、`relativePosition`、`selfAnchor`、`referenceAnchor`、`offset`。四边距离相对父级，偏移相对定位参照。示例中计数项的左右上下距离依次为 200、16、20、20，两个锚点均为 `center-right`，偏移是 `{"x":-16,"y":0}`。冻结和复用都调用 `validateTargetLayout`，禁止只改最终坐标。

V3 先按本栈真实的画布、相机、坐标轴及缩放配置，把当前代表状态的运行矩形换算到同一设计视口。传给 `validateRuntimeLayout` 的 `components`、`nodes`、`viewport`、`safeArea` 使用已校验的冻结依据，并补充实际采样。示例只展示新增字段。

```json
{
  "stateId": "ready",
  "runtimeNodes": [
    { "id": "bar", "parentId": null, "zOrder": 0, "itemCount": 3, "bounds": { "x": 20, "y": 380, "width": 280, "height": 64 } },
    { "id": "count", "parentId": "bar", "zOrder": 1, "bounds": { "x": 220, "y": 400, "width": 64, "height": 24 } }
  ]
}
```

图像与文字另报实测 `visibleBounds`，文字补实际字体与字号，差异状态使用 `variantNodes`。每个可见节点只回读一次，动态容器附实测 `itemCount`。运行树可按引擎顺序采样。设计画布每条边的栅格取整误差最多半像素，两端独立取整最多造成一像素尺寸误差。不能通过自填容差掩盖错位、越界或新增遮挡。该检查只核对机器可读的布局事实，适配极值和正式素材消费仍按技术栈合同验证，截图观感留给 V4 人工验收。
