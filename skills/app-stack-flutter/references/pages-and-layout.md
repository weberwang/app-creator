# Flutter PAGE 与布局

PAGE 表示产品向用户呈现的一个有目的页面或稳定的公共导航框架，不是任意 Widget。主页内容按自身语义作为 PAGE；跨多个页面常驻且确需独立视觉验收的导航框架可另建 PAGE 并赋予稳定 `objectId`，仅属于主页的导航控件留在主页。按对象管理 UI 结构、语义、状态和关系型布局，不直接借用游戏 Scene 的生命周期或 Canvas 空间。

modal、popup、drawer、toast 等瞬态层使用独立 `DISPLAY_LAYER`，每个工作项绑定一个 `visual.hostId`。同一组件可在多个宿主复用，但须分别核对各宿主上下文，不能用一个宿主的验收替代其他宿主；bottom sheet 按实际模态或抽屉行为确定类型。切换选中标签、加载和空状态可作为页面或导航框架自身状态，不为每个 Widget 或状态机械创建工作项。

显示层的阶段确认和 V3 运行上下文须绑定实际宿主及层类型；证据字段、打开和关闭行为以及焦点恢复的适用性见[单目标领域合同](../../app-workflow-control/references/single-target-domain.md)。宿主变化时重新验证受影响上下文，不要求宿主独立建项或先完成 V3。

## 运行时显示结构

按[统一加载与过渡显示](../../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)分析项目等待路径，阶段 4 全局视觉确定后分别出稿，确认后实现。应用级加载服务在实际 Navigator／Overlay 上方调度两个独立视图，宿主不随内容路由销毁。页内阻塞加载、异步弹窗与前台远程请求共用场景内等待层，路由跳转优先使用全屏加载进度页。广告在后台静默准备，不显示等待层、进度或按钮加载态。必要数据、Widget 挂载与输入就绪后才结束加载，不将路由状态或运行中的 Widget 实例作为弹窗资源缓存。

遵循[场景与显示层职责](../../app-domain-toolkit/references/reference-domain-display-ownership.md)：代码目录、功能切片和 Widget 显示树分别描述归属、行为和装配。功能可以跨多个显示分支，每个显示实例仍有唯一的挂载、销毁与状态清理所有者；共享 Widget 实现不意味着跨宿主共享同一个实例。

按项目现有导航组织实际 Widget 树，下图只表达可选职责，不要求固定名称、层数或额外框架：

```text
应用运行上下文
├─ 游戏层/内容层：导航及页面宿主与当前 PAGE 内容
├─ HUD：实际需要的常驻信息与操作（按需）
├─ 弹窗层：路由或 Overlay 中的非模态面板、模态遮罩与弹窗（按需）
└─ 浮窗层：Toast 等全局短时提示（按需）
```

主页内容归主页；跨页面常驻导航归实际框架及其宿主，局部导航仍属于对应页面。无视觉共享路由使用 MODULE，跨对象行为也可由 `integrationPurpose: feature` 的 INTEGRATION 验证；路由行为不能代替导航资源和页面组合验收。独立 DISPLAY_LAYER 指向一个真实宿主，同一实现用于多个宿主时分别验证上下文，而不是让宿主等待该显示层完成。

说明实际 Navigator／路由、Overlay 或页面局部 Stack 的承载关系和生命周期，包含内容绘制顺序、遮罩与命中、滚动所有者、焦点及语义访问。弹层关闭或路由返回时按实际适用性验证输入、焦点和页面状态恢复；不要从 Widget 声明次序推断不同 Navigator 或 Overlay 之间的全局顺序。复用项目现有导航和状态管理，路由移除或所属状态销毁时释放相应监听器、控制器并取消不再适用的异步工作；仍在导航栈中的页面按实际生命周期保留状态。

屏幕内默认从后到前为游戏层/内容层、HUD、弹窗层、浮窗层；非模态面板及模态遮罩与弹窗归弹窗层，Toast 等全局短时提示归最上方浮窗层。非模态面板不穿越模态遮罩；附属 tooltip、下拉菜单跟随所属组件，不进入全局浮窗层。层职责不与 `layerType` 一一对应，Toast 沿用 `toast` 类型；遮罩、模态堆叠与浮窗的输入和焦点边界遵循[公共显示结构](../../app-domain-toolkit/references/reference-domain-display-ownership.md)。结合实际 Navigator、Overlay 和 Stack 的合成顺序与命中、焦点配置核验跨域关系，浮窗默认不交互、不抢焦点、不阻断下层或遮挡关键操作；需要用户确认的提示使用模态弹窗；可交互的全局提示须明确命中与焦点策略，并遵守模态隔离。模态存在时只有最顶模态及其附属浮层接收交互；不以单个 Widget 的声明顺序代替整屏层序。

V1 确认对象、宿主与交互。V2 按[应用设计](../../app-ui-layout/references/figma-app-design.md)从实际来源提取 Widget 结构，已有组件可直接复用。

## PAGE 阶段

普通 UI 图片的原尺寸要求保留独立屏幕装饰背景的等比覆盖例外；背景按明确的焦点、裁切及覆盖策略验证，不能将普通图标或交互图片归为背景来豁免。

Flutter 区分逻辑像素、设备像素比和图片资源 scale／密度变体；图片源逻辑尺寸按真实选中资源及其密度确定。不要把共享 Web 的 DPR 封顶 2 或图片生产基线 1 当作 Flutter 设备配置，也不能仅以解码像素数推断 Widget 的逻辑宽高。约束、适配方式和祖先变换均须保留普通图片的源逻辑尺寸。

还原图片遵循[图片尺寸规则](../../app-ui-layout/references/relative-layout.md#图片尺寸)：以最终源帧及声明的资源密度确定逻辑宽高，普通图片原尺寸显示，不通过约束、适配模式或祖先变换缩放。只有明确配置合法九宫格的皮肤允许改变显示框，文字、图标及固定角边独立保持尺寸。布局可重排和调整容器；生成素材交付前的约定尺寸归一化仍可执行。实际运行需核对图片显示尺寸和变换，不能把设备 DPR 当作放大图片的理由。

九宫格图片在现有 `production` 中用 `outputSize` 冻结源帧、`slice` 冻结四边，用 `nineSlice.minimumSize` 冻结最小显示框，`density` 严格为 `1`。实际 `centerSlice` 和图片源的 scale 要按项目 Flutter 版本采集。V3 每个条件的 `capture.nineSliceMeasurements` 按[九宫实测格式](../../app-workflow-control/references/app-nine-slice.md)逐设计项记录读数；适用条件分别覆盖最小宽、高。图片解码、显示框、中心区及源帧身份纳入现有阶段校验，显示效果由用户人工确认。

- **模块任务范围**：识别页面身份、现有路由、是否存在页面结构变化、所属模块和已选平台。明确复用页或没有视觉工作时直接走工程验证，不创建空白高保真候选。
- **V1 功能与语义验证**：明确用户任务、页面状态、导航进出和 accessibility；直接实现并测试页面行为，或按风险使用轻量 sketch、原型 Widget。采用原型时按[可辨识的功能原型](../../app-creator-workflow/references/readable-functional-prototype.md)复用现有导航、状态管理与原生 Widget，通过项目已选语言的明确文案、真实可用状态和反馈表达页面意图，调试信息按需隐藏。模拟数据和占位目标仅证明实际覆盖范围；静态草图不代替实际行为验证，未执行的行为不得记为通过。草图不作为最终视觉目标，也不等待 V2 正式风格。
- **V2 视觉目标**。应用阶段 4 选定的风格，取得本页面完整主稿。提取可编辑节点与原生组件，仅为必要的状态差异补图。
- **V2 拆解与布局**：从 V2 已选可编辑节点逐项提取设计身份、状态、父子、参照、实现方式、消费者和选择依据；节点边界可直接提供源区域事实，不要求重画拆解图或布局图，不额外重复人工批准。按[设计还原合同](../../flutter-domain-contracts/references/design-reconstruction.md)声明适用原生和图片生产规格，缺失信息定向补齐。根据目标深化 `regions`、`anchors`、`breakpoints`、滚动、SafeArea/键盘和不变量。抽象 Widget 树不能代替设计覆盖；不提前生产图片。
- **V2 正式资源与导入**：按 V2 从选稿提取的交接试接代表组件，再分批实现并按需制作、导入资源，核对图像来源、许可、实际路径与构建／读取结果。
- **V3 正式实现与运行验收**：维护布局规格和设计项到实现、消费者及当前证据的覆盖关系，以当前正式组合对照 V2 目标，绑定视口、状态、语言、文字倍率和适配条件。`usability` 仍需还原布局、层级、形状、排版及视觉特征；只有明确要求 `exact` 时才强制完整像素级 `fidelity` 矩阵。用稳定 `Key`、锚点与测量报告检查关键控件关系；截图由用户检查，未经明确授权不自动分析或判定视觉通过。

V1 确认模块方案，V2.1 由用户整批确认新设计稿和必要差异稿，再按组拆解、制作与接入，V3 在实际宿主核对状态和消费者，V4 提交正式体验。

## Flutter 布局行为

- 每个页面声明页面最大内容宽度、状态、滚动 owner、视觉与语义锚点、TextField/hit area、Modal/popover 叠层和目标屏幕 Reader。局部布局使用 Flutter 的约束传播、自适应和 `LayoutBuilder`。
- 依照实际画面处理安全区与系统组件；方向、软键盘和文本缩放纳入测试矩阵。文本按[固定宽度与用途排版](../../app-ui-layout/references/relative-layout.md#文本宽度缩放与换行)保持确认的字号与断行；单行样式可声明固定字号或有界缩小，并设置具体最小可读字号与触发条件，长描述固定宽度自然换行。读取 `TextScaler`，不通过缩小抵消阅读设置；保护关键信息，不可依靠固定高度卡片隐藏内容。
- 断点需要在 `b-1`、`b`、`b+1`、同宽不同高、宽屏和项目声明的方向验证；系统 inset、字体放大和文案长度实际组合可能影响折行与滚动。
- 关键对齐用元素对、文本/控件语义边缘和尺寸目标定义，而非无关视口坐标。只有产品明确要求时才对具体框图建立截图 parity；absolute positioning 只服务真实 overlays/stack 和已定义关系。

来源：`flutter-app-orchestrator/SKILL.md`、`adaptive-layout-implementation/references/layout-spec.md`、`adaptive-layout-implementation/references/implementation-workflow.md`、`adaptive-layout-implementation/references/test-matrix.md`。
