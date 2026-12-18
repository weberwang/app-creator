# 九宫格 UI 资源合同

在 V2 拆解和 V2 导入、组合 UI 时使用。适用于需要在不同尺寸下保持边角形状的面板、按钮或条幅；不适用于没有切片需求的图片。

## V2 决策与规格

对每个候选资源先记录是否采用九宫格及理由。采用时冻结：

- 资源 ID、源图路径与 `sourceSize`（紧凑小图源图像素宽高）；
- `border` 四边像素值，顺序为 Unity `Sprite.border` 的 `left, bottom, right, top`；
- 目标显示尺寸范围、目标最小宽高和内容安全内边距；
- 中心区域允许拉伸的视觉意图，以及文字、图标、装饰相对面板的独立布局节点。

V2 根据已确认设计稿预估四边并记录依据，规划紧凑小图 `sourceSize`（完整包住固定角边与最小可拉伸中心区），且源图宽高在两轴均不得大于目标显示尺寸与目标最小宽高（坚持小图通过九宫格拉伸放大，禁止生产大图再缩小）。V2 根据最终解码的小图分别测量四边，从外缘向内找到圆角、端帽、描边转折及需固定阴影结束后首次进入可拉伸区域的位置。各边取完整包住固定细节的最小整数像素，允许不对称；禁止按显示面板的比例或内容内边距套用大切片。用户在已有素材审阅中复核最终小图的逐边最小安全切片；与 V2 冻结值不一致时修正成品，或回原合同更新切片并重新核验受影响范围。图案边界与拉伸接缝须由用户人工确认，数值有效不代表画面已还原。

结构化 `nineSlice` 使用 `mode: stretch`、`reason`、`sourceSize` 和 `border`；不适用时仅记录 `mode: not-applicable` 与理由。明确分类为 `assetType: UI_SKIN` 的拆解项必须记录正反决策。本合同只处理拉伸九宫格，平铺需要独立呈现合同。图片任务的 `nineSlice.sourceSize` 是小图源尺寸，与 `output.runtimeWidth`/`runtimeHeight` 一致，导入时与实际解码纹理核对；`unityImport.border` 非零时必须提供相同的 stretch 声明，严禁以目标大显示框尺寸生产大图再做缩小。

四边宽度必须落在源图范围内且彼此不发生无效交叉；源图宽高不得大于任一目标框及最小显示框；内容内边距不因切片边界自动推定。文字、图标、计数和可交互区域保留为独立组件，不烘焙进九宫格面板图。

## V2 导入与实际呈现

按[胶囊底板与中心拉伸](../../app-ui-layout/references/relative-layout.md#胶囊底板与中心拉伸)选择等高变体。按实际 PPU 换算后核对固定边与有效显示框。[uGUI Image.GetAdjustedBorders](https://github.com/Unity-Technologies/uGUI/blob/main/com.unity.ugui/Runtime/UGUI/UI/Core/Image.cs) 对不足的轴单独压缩两侧，中心可归零。不能靠修改倍率修正端帽。按项目实际版本核实，UI Toolkit 单独采样。

Unity 导入后回读 Sprite 的实际尺寸、Sprite Mode、Border 和资源身份，记录读回值及与 V2 目标的差异。仅检查导入参数或 YAML 不能证明实际显示正确。

stretch Sprite 使用 `Single` 与 `Full Rect` 网格，登记前检查实际纹理尺寸、完整 Sprite.rect、纹理引用和 Sprite.border；保留未裁切源画布。Unity 官方九宫格步骤要求 Full Rect，Tight 网格可能使切片错误，见[Unity 6 九宫格设置](https://docs.unity3d.com/6000.0/Documentation/Manual/sprite/9-slice/set-sprite-9slicing.html)。SpriteAtlas 接入时继续检查打包后的固定角边、透明留白与切片呈现，不能用导入通过代替组合验收。

- **uGUI**：使用设置了有效 Border 的紧凑小图 Sprite，并在目标 `Image` 上选择 `Sliced`；`Image.pixelsPerUnitMultiplier` 必须严格固定为数字 `1`，`imagePixelsPerUnit` 不得大于 `1`（禁止提高 Sprite PPU 缩小大图），且目标节点与非根 Canvas 祖先的 `RectTransform.localScale` / `effectiveScale` 必须为 `(1, 1)`。在 Prefab/Scene 的实际尺寸范围检查四边与中心区域，实际本地显示框不得小于源图尺寸。
- **UI Toolkit**：使用项目当前 Unity/UI Toolkit 版本支持的切片呈现方式，实际 `unitySliceScale`（USS `-unity-slice-scale`，快照 `sliceScale`）必须严格固定为数字 `1`，节点与祖先计算缩放 `localScale` / `effectiveScale` 必须为 `(1, 1)`；按 `unity:ui-uitk` 操作并在实际 UIDocument/USS 组合中核对四边、中心、内边距与目标尺寸，实际显示框不得小于源图尺寸。不要仅凭样式属性存在判定通过。

上述像素倍率（`sliced` 值）固定为 `1`、紧凑小图放大与禁止大图缩小均为不可覆盖的通用硬约束；缺失、非数字或任何非 `1` 值均不合格，不使用近似容差或缺省补 `1` 放行。源图按 1 倍紧凑小图基线制作，显示范围通过九宫格切片框向大尺寸拉伸调整，严禁按大显示框制图后再通过调倍率、拉高 Sprite PPU 或额外缩放节点／祖先缩小掩盖源图过大、边厚不符。真实组件即使被计划误标为 `EXPLICIT` 或未声明 `SLICED`，仍执行实际切片倍率检查。原始快照必须如实采集异常值（包括 `pixelsPerUnitMultiplier`、`sliceScale`、`localScale` 与 `effectiveScale`），不能在采集时改成 `1`。

参数回读、Prefab 引用和结构检查可作为工程证据；拉伸、接缝、边缘、文字与图标布局的显示效果由用户人工检查并确认。机器参数通过不能记为视觉通过。

## 跨阶段核对

使用 `workflow-files.mjs nine-slice-check --project-root <项目> --source <项目内 JSON>` 核对传递。JSON 的 `item`、`task`、`registration`、`binding` 分别引用当前 V2 项、图片任务、真实 Unity 登记与正式组合绑定，`placements` 记录消费者实测。每项包含 `nodeId`、`measured: true`、`presentation`（`UGUI_SLICED` 或 `UITOOLKIT_SLICED`）、实际源像素 `border`、显示 `size`、`coordinateSpace`（`SCREEN_PIXELS` 或 `UNITY_LOGICAL_UNITS`）与 `borderPixelsToUnits`。uGUI 还必须提供实际 `pixelsPerUnitMultiplier: 1`，UI Toolkit 必须提供实际 `sliceScale: 1`；不能以单位换算值代替专用倍率。`borderPixelsToUnits` 表示每个源像素对应多少显示单位，按倍率已严格为 `1` 时的实际 Sprite PPU、Canvas／Panel 和屏幕坐标映射推导，不要求此换算值恒为 1，但在 `UNITY_LOGICAL_UNITS` 下不得小于 `1`（防止通过拉高 PPU 缩小大图）。必须完整覆盖 `binding.consumerNodeIds`，不可手填虚假实测或以截图推测参数。

工具检查资源身份、GUID/路径、源尺寸、`task.output.runtimeWidth/runtimeHeight`、Border、严格为 `1` 的实测像素倍率、禁止大图缩小（源图及换算显示尺寸不大于实际显示框）、节点与祖先单位缩放 `(1, 1)`，以及每个显示框的正尺寸中心；运行布局检查使用 uGUI 实际本地尺寸、Image PPU 与 `RectTransform` 缩放，或 UI Toolkit 实际计算宽高与缩放，核对中心和真实组件倍率。源图尺寸与显示尺寸分别核对，Importer 缩小源纹理、拉高 PPU 缩小大图或消费者改为整图拉伸都不能放行。显示效果仍使用既有 V4 人工确认。

当前跨合同检查只支持四边使用统一的源像素转换比例；存在非均匀变换、各边不同切片缩放或无法取得实际比例时，不提交虚构的统一值，应先修正呈现方案或补充对应的实际四边测量能力。
