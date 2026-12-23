# Unity 场景、UI 与资源

图片还原与运行展示遵循[图片尺寸规则](../../app-ui-layout/references/relative-layout.md#图片尺寸)：普通图片以最终源帧和导入密度确定逻辑尺寸，保持自身及祖先有效变换不改变该尺寸；只有明确配置合法九宫格的皮肤可改变显示框（且遵循通用九宫格规范，使用紧凑小图拉伸放大，源图不大于目标显示框、禁止大图缩小，sliced 倍率严格固定为 `1`）。布局与容器可按原有响应式规则调整，文字和图标不随皮肤整体拉伸。生成素材交付前仍可归一化到约定尺寸，实际显示尺寸需在对应 UI 坐标空间验证，不能把相机投影或屏幕物理像素直接当成源纹理尺寸。

## 默认像素单位

Unity Sprite 导入默认采用 `Pixels Per Unit（PPU）=100`，对应 `TextureImporter.spritePixelsPerUnit=100`。新建或重新配置 Sprite 导入规则时显式设置并回读该值；只有用户或项目技术设计明确约定其他尺度时才覆盖，并记录资源范围与原因。同一组合资源的部件使用一致的 PPU，不能靠修改 PPU 掩盖源图尺寸或布局问题。

uGUI 新建 Canvas 的参考像素单位默认采用 `CanvasScaler.referencePixelsPerUnit=100`；Sprite PPU 与 Canvas 参考像素单位分别记录，验证时读取实际值。此默认不改变 `sourceScale=1` 的源图规划规则，也不表示 100 个屏幕像素或全局放大 100 倍；不批量重写已有明确尺度约定的资源和 Canvas。

## 运行时显示结构

背包、任务列表等由数据创建的 UI 和 HUD 按[集合与交互实现](native-contracts.md#mode-unity-gameplay-development--实现与交接)复用容器和条目模板。单个计数只更新绑定值，场景生成由关卡装配负责。

按[统一加载与过渡显示](../../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)分析项目等待路径，阶段 4 全局视觉确定后分别出稿，确认后实现。应用级加载服务调度两个独立视图。场景内阻塞加载、异步弹窗与前台远程请求共用等待层，场景或页面跳转优先使用全屏加载进度页。进度页透明无背景，全屏仅用于布局和输入隔离，前景可选透明图片、Logo 或进度指示。目标可显示前保留旧画面，不以截图作背景。广告在后台静默准备，不显示等待层、进度或按钮加载态。将服务与视图、场景激活／卸载、Prefab 实例和共享资源引用分别落实到项目已有 Unity 生命周期，加载入口不得随内容 Scene 卸载。

按[3D、2D 与 UI 分流](../../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)，3D 世界先确认机位稿再制作正式场景，V1 由 AI 评估空间风险。低风险直接推进，中风险验证关键组件或使用局部灰模，高风险使用分区或完整灰模并在引擎中运行。2D 使用平面布局、正式工程与功能用例，不制作灰模。HUD、菜单及 App 沿用界面流程。需要灰模时按[可辨识的功能原型](../../app-creator-workflow/references/readable-functional-prototype.md)复用 Scene/Prefab 和功能接口。整体空间人工确认后进入模型生产，正式资源与最终显示按阶段验收。

遵循[场景与显示层职责](../../app-domain-toolkit/references/reference-domain-display-ownership.md)：代码目录、功能切片和运行时显示树分别描述归属、行为和装配。功能可跨多个显示分支，每个实际显示实例仍须明确挂载、卸载和状态清理的唯一所有者；共享代码或 Prefab 不代表共享同一个运行时实例。

按项目实际 Scene、Prefab 和所选 UI 路线组织，下面是职责示例，不要求固定名称、层数或空节点：

```text
运行上下文
├─ 游戏层/内容层：世界对象、主页或场景内容（按需）
├─ 屏幕 HUD：常驻信息与实际宿主承载的导航（按需）
├─ 弹窗层：非模态面板、模态遮罩与弹窗（按需，独立 DISPLAY_LAYER）
└─ 浮窗层：Toast 等全局短时提示（按需）
```

场景内容由实际场景拥有；跨场景常驻导航的显示实例由实际宿主或明确的持久上下文管理，不能把主页内容和共享导航混为一体。无视觉共享路由使用 MODULE，跨对象行为也可由 `integrationPurpose: feature` 的 INTEGRATION 验证；它只提供共享行为，不替代正式导航资源和各宿主组合验收。瞬态层工作项绑定单一真实宿主；复用 Prefab 时分别验证宿主上下文，不让弹窗交付成为宿主 V3 的前置条件。

uGUI 使用 Scene/GameObject、Canvas 和 Prefab 表达实际树；UI Toolkit 使用 UIDocument、Panel 和 VisualElement 树；World Space UI 单独说明其世界对象、相机与输入关系。同父级顺序、Canvas 排序和跨 Camera/Panel 的合成由实际配置共同决定，不用一处节点顺序推断全局遮挡。记录各显示根的坐标空间、遮挡与输入接收关系、打开关闭、切换及卸载清理；模态关闭时按实际适用性验证焦点、输入和宿主状态恢复。

屏幕内默认从后到前为游戏层/内容层、HUD、弹窗层、浮窗层；非模态面板及模态遮罩与弹窗归弹窗层，Toast 等全局短时提示归最上方浮窗层。非模态面板不穿越模态遮罩；附属 tooltip、下拉菜单跟随所属组件，不进入全局浮窗层。层职责不与 `layerType` 一一对应，Toast 沿用 `toast` 类型；遮罩、模态堆叠与浮窗的输入和焦点边界遵循[公共显示结构](../../app-domain-toolkit/references/reference-domain-display-ownership.md)。在 uGUI 中结合 Canvas、同级节点和实际 Raycast 配置，在 UI Toolkit 中结合 Panel、元素顺序和命中配置，核验跨渲染域的覆盖和输入；浮窗默认不交互、不抢焦点、不阻断下层或遮挡关键操作；需要用户确认的提示使用模态弹窗；可交互的全局提示须明确命中与焦点策略，并遵守模态隔离。模态存在时，仅最顶模态及其附属浮层接收交互。World Space HUD 留在世界深度和对应相机的合成域，不能默认等同于屏幕 HUD。

在模块任务中识别显示范围、宿主和职责；V1 用正式工程和功能用例验证路由、交互及关闭恢复，按需保留静态布局线框；V2 二维显示先由用户整卡确认设计稿，再按组拆解、推理布局、导入正式资源并组合预览。V3 检查正式组合、运行几何与素材消费，V4 由用户验收显示效果。领域证据沿用[单目标领域合同](../../app-workflow-control/references/single-target-domain.md)及现有场景合同，不额外建立一套显示树证据。

## UI 与布局

普通 UI 图片的原尺寸要求保留独立屏幕装饰背景的等比覆盖例外；背景按明确的覆盖、焦点及裁切策略验证，不能将普通图标、交互或玩法对象归为背景来豁免。

Unity 的资源像素、Sprite 导入密度、UI 原生尺寸、Canvas／Panel 单位和屏幕像素分别核对。Web 共享合同的运行 DPR 封顶与图片生产 DPR 字段不作为 Unity 原生尺寸必填项；实际采用的 UI 路线决定原生尺寸及坐标换算。普通图片保持换算后的源逻辑尺寸，九宫格使用紧凑小图拉伸放大、禁止大图缩小，且 sliced 倍率（`Image.pixelsPerUnitMultiplier` / `unitySliceScale`）严格固定为 `1`，只改变显示框，不能通过提高 PPU、修改倍率或节点／中间祖先整体缩放改变固定角边。

运行时 UI 默认 uGUI + UniText；按[安装检查与 JSON 绑定](../../unity-development-workflow/references/text-and-localization.md)实施，安装异常时由用户选择修复或回退 TMP。编辑器扩展默认 UI Toolkit。屏幕空间布局记录目标分辨率、CanvasScaler 或 PanelSettings、安全区、摄像机、输入坐标转换、显示方向、文本和目标平台预算。World Space UI 单独采用对应的世界空间设计，不套用屏幕布局数据。

记录可复核的节点与组件层级、父子依赖、锚点、Pivot、字体、文本溢出策略、组件状态、资源槽和交互所有者。只有确有使用证据才引入九宫格、Atlas、Addressables、TMP 字体表或响应式断点；不能根据静态图推断实际组件尺寸。

## 图片与动画素材

将创作源文件、送审候选、已确认目标图、正式资源和可再生成验证产物分开保存。效果图帮助定义视觉与布局，不得原图裁切后直接替代 Sprite/贴图；冻结目标还需由独立组件与资源组成，再在目标工程中验证。

逐件核对真实轮廓、有效内容边界、尺寸、透明和半透明区、光效边缘、裁切/切片值、颜色空间、Importer、材质贴图槽、纹理压缩与平台预算。PNG 带 Alpha 或导入成功均不能证明图像视觉合格。纯色背景移除只适用于边缘清楚、复杂度低的硬边素材；毛发、玻璃、发光和柔边要保留遮罩或重制。棋盘格透明预览不得混入正式像素。

裁后的图片用于 HUD 时，使用既有原生布局采集回读 Image 实际生效的 Sprite 资源路径、GUID、localId 和 `Sprite.rect`，核对裁后文件及其切片尺寸。普通 Image 启用 `preserveAspect` 时，让 RectTransform 显示框的宽高比与实际 Sprite.rect 一致。调整底板尺寸前后，在同一坐标空间记录并核对文字与图标的中心位置，保持其中心不变；需要时由父容器负责居中。九宫格与屏幕装饰背景按各自的尺寸规则处理。

图集、序列帧、动画和角色部件逐项绑定稳定资源 ID、子资源 localId、路径、枢轴、像素密度、Clip 帧率/时长/循环、Prefab 消费者和真实播放证据。需要 Spine、2D 骨架或复杂 3D 生产时分别采用有生产级交接与 QA 的专用能力，不能把静态概念图包装成可运行角色。模型按[3D 生产流程](../../unity-development-workflow/references/3d-asset-workflow.md)选择来源，网格确认后按所选路线制作贴图；记录尺度、坐标、Pivot、拓扑、UV、法线、材质槽、LOD、骨骼、碰撞、贴图内存和 GLTF/FBX 导入结果。

## 导入与正式消费

涉及当前范围的项目整理或清理时，遵循[公共清理规范](../../app-artifact-cleanup/references/project-cleanup.md)，核对 `.meta`、GUID、子资源身份以及 Scene、Prefab、序列化字段和动态加载入口的实际消费者；通过当前工程的 AssetDatabase 和原生流程处理资源身份，不孤立删除或伪造 `.meta`。按变更范围读回导入与引用、检查受影响构建或测试；未执行的 Editor 或运行验证保持未验证。

先盘点原有共享资源与许可，登记正式来源、导入规格、稳定身份、唯一所有者和所有消费者。按[加载方式与实际路径](../../unity-development-workflow/references/resource-loading-and-frame-handoff.md#加载方式与实际路径)区分序列化引用、Resources 和 Addressables。资源移动后同步运行引用、资源目录与验证记录。正式运行内容从项目登记的资源位置加载，不能从临时候选或审阅产物读取。

公共 V2 的资源导入证据与 V3 的 Scene/Prefab 运行证据分别保留：资源通过不能代替最终组合和播放检查。将视觉候选、导入/机器证据、F2 美术判断、F3 工程/运行证据分别记录。生成记录可追溯，但哈希仅作取证线索，不作为视觉合格、用户确认或授权凭证。

来源：`skills/app-stack-unity/references/native-contracts.md#mode-unity-game-visual-assets`、`skills/app-stack-unity/references/native-contracts.md#mode-unity-game-3d-modeling`、`unity-game-3d-texturing/references/pbr-texture-workflow.md`、`unity-development-workflow/references/artifact-storage.md`、`unity-development-workflow/references/resource-loading-and-frame-handoff.md`、`unity-development-workflow/references/3d-asset-workflow.md`。
