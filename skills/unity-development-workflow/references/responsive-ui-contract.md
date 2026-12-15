# Unity 原生响应式 UI 合同

## 何时读取

在场景 V1 明确目标视口、相机和 UI 结构时创建；在 V2 用于规划拆解 item、Prefab/Scene 节点和独立 `DISPLAY_LAYER`；在 V3 按实际实现和用户要求取证。`responsiveContractRef` 和 `contractVersions` 记录 Unity 原生来源；目标内普通实现修复不重复确认未受影响决定，目标或适配依据改变时更新受影响合同。公共控制器对冻结目标和确认引用按实际合同核对内容摘要，摘要不证明用户身份。运行证据须能证明当前实际行为。

## 实现边界

布局验证仅覆盖已批准方向：横屏无需验证竖屏，竖屏无需验证横屏。单方向验证该方向内的代表性尺寸、宽高比、安全区和连续 resize；游戏初始化只选一个方向，禁止 auto 或双方向，保留同方向重排。方向实测仍需记录，单方向不要求跨方向 orientation 事件。

合同描述 Unity 原生事实，而不是浏览器实现：

- Screen/GameView 与 backbuffer 或 RenderTexture 尺寸；
- Camera 的 `pixelRect`、`orthographicSize` 和 projection；
- CanvasScaler 或 UI Toolkit PanelSettings 的缩放、参考分辨率和匹配策略；
- `Screen.safeArea`、方向、旋转、连续 resize 和动态分辨率；
- EventSystem/InputSystem 命中结果、目标节点、状态轨迹与截图。

屏幕 UI 的 CanvasScaler／PanelSettings 必须启用 `Scale With Screen Size` 和 `Match Width Or Height`。设计基准固定为横屏 `1920×1080` 且按高度匹配（CanvasScaler `Match = 1`／PanelSettings `match = 1`）；竖屏 `1080×1920` 且按宽度匹配（`Match = 0`／`match = 0`）。参考分辨率是 UI 布局坐标，不要求实际 Screen/GameView 或 backbuffer 锁定为这个像素尺寸。宽高比变化时，背景须覆盖可见区域，交互元素按锚点、布局和 `Screen.safeArea` 保持在安全范围；不能通过固定相机视口制造黑边。World Space Canvas 以世界尺寸、相机距离和像素密度单独配置，不套用屏幕 Canvas 的匹配参数。

V2 对屏幕 UI 的每个拆解 item、Prefab/Scene 节点及装配实例规划[布局与节点树合同](./ui-layout-and-hierarchy.md)：场景 UI 相对场景内容区域大小停靠；弹窗内部有底板时相对底板内容区域布局，无底板时相对屏幕布局。合同明确参照节点、边界来源、停靠边与边距及尺寸变化策略；安全区约束作用于所选参照，不能替代场景或底板参照。全屏背景与安全区内容分层，组件根承担明确的布局或行为职责，空间不足时明确重排或滚动。背景裁切不能带走关键文字、按钮和玩法信息。实际层级或参照调整只需验证其仍满足用户要求并记录结果。

运行时禁止读取固定 Web DPR 作为布局依据。UI/2D 位图生产默认 `sourceScale=1`；平台预算或像素美术合同另有批准值时，必须把覆盖值和理由写入资产合同，不能把它当成运行时 DPR。

源图像素、Sprite PPU、本地布局单位与屏幕像素分别记录。V2 的[机器布局包](./ui-layout-plan.md)每次只使用明确的一种坐标单位和同批根几何；V3 按[实际组件快照](./ui-layout-runtime.md)核对属性控制权与尺寸换算。不同视口的测量分别绑定其实际根与状态，不直接复用另一视口的边界或把 Cocos RAW 原尺寸规则当作 Unity 尺寸公式。

## 文本合同

可见内容按[游戏内文案](./game-copy.md)消费同一表达、显示条件、本地化键和真实数据，不直接绑定 GDD/brief 的描述、设计理由或验收字段。最长文案和边界测试使用实际必要翻译、数字范围与真实输入，不要求正式画面增加说明段落；布局不足不能靠隐藏必要信息或缩小字号掩盖。

文本按[完整还原标准](visual-decomposition-routes.md#完整还原的判断标准)确定原生、图片或待验证，并按[统一 JSON 绑定](text-and-localization.md)覆盖全部所选语言。每个文案逐语言声明单行/换行及尺寸策略，禁止截断、省略或越界。原生路线验证实际 renderer 的字体回退、字形、基线、行高和容器，TMP 图集仅在用户选择回退后使用。图片路线验证 JSON 键、语言/状态映射、资源身份、图片内容与边界，以及数值/状态变化后的切换或字形组合；制作字体和图片排版按真实资产核对，不要求 Image 伪造原生字体回退链或标成 `TEXT`。两条路线均验证命中与适用变化，显示效果由用户人工确认，结构校验不能证明文字效果已还原。

## 取证格式

`runtime-visual-evidence` 和 `scene-manifest` 必须包含 `responsiveContractRef`、`contractVersions` 与真实 `runtimeMeasurement`。测量包含 Screen/GameView、backbuffer 或 RenderTexture、Camera、Canvas/PanelSettings、安全区、方向/resize、EventSystem/InputSystem 命中、截图和状态轨迹。`runtimeMeasured=true` 只表示测量确实来自 Unity 运行实例，不能用静态配置、推导值或文件存在代替。

V3/PASS 需要当前候选的完整测量和 `verificationStatus=PASS`；缺失测量只能标记失败或 `NOT_RUN`。Editor 研发期不自动启动 Standalone/Player 或真机，未获授权时不生成设备证据。

## 失败与失效

- 实际运行行为变化时重验受影响行为并记录结果；合同版本、文件内容或实现细节变化不自动使 V2–V4 阶段或人工确认失效，不要求回改合同。
- 只改变显示层不回写宿主场景；独立 `DISPLAY_LAYER` 使用 `hostSceneId` 记录上下文，并拥有自己的响应式合同和打开/交互/关闭/恢复轨迹。
- modal、popup、drawer、toast 等瞬态层不阻断宿主场景 V3；场景只拥有玩法、画面和常驻 HUD。
