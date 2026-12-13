# Unity 工程与架构

## 环境发现

首次进入、目标目录切换、Editor 状态变化及任何 Unity 写入前，只读检查目标绝对路径、Unity 版本、渲染管线和包、BuildTarget、Assets/Packages/ProjectSettings、现有测试、已打开的 Editor、Console 与导入状态。需要连接 Unity 或 DCC 前先检查可复用的实例。必须从实时可用能力列表读取插件命令与参数；文档中的例子不能作为能力已连接的证据。发现失败或目标含糊时停止受影响的写入。

## 模块与依赖

目录约定采用资源类型与代码职责边界；项目可以使用已成形的其他布局，但在技术设计中记录唯一映射，不为套模板搬迁已有文件。推荐把入口/基础设施、已稳定复用模块、场景玩法、表现层和 Editor 工具分开。`Shared` 仅收纳至少两个真实消费者共同需要的能力，不预建空壳。

国际化属于 Foundation 的项目级启动职责，在 `foundation-engineering` / S00 完成 UniText 引用、正式 JSON 加载与校验、语言服务及统一绑定的实现与结构回读，不以多场景共享为前置。按[初始化时机与阶段职责](../../unity-development-workflow/references/text-and-localization.md#初始化时机与阶段职责)确定启动顺序，并在后续模块满足[国际化运行验收](../../unity-development-workflow/references/foundation-workflow.md#国际化基础能力验收)；有真实多个消费者时再登记相应 Shared 复用关系。

程序集按编译与测试边界设置，依赖保持无环，通常是 `Presentation → Gameplay → Foundation`。玩法规则不依赖 UI、场景表现或 Editor；平台服务以接口隔离。Editor 与 EditMode/PlayMode 测试不进入正常 Runtime/Player 程序集。

多场景应用为持久服务与可切换内容明确生命周期、加载顺序和卸载清理。每个活动显示/输入上下文只能有一个 Camera、AudioListener、EventSystem 或 UI Toolkit 输入路由所有者。弹窗与抽屉按 `DISPLAY_LAYER` 单独记录和交付，公共 `visual.hostId` 表示运行上下文与接线位置，不改变显示层资源的独立归属。

真实存在的大厅或主菜单作为 SCENE；跨场景的路由、持久导航逻辑及可复用 Prefab 由共享模块或资源负责，并由实际宿主分别验证布局、输入和生命周期，不虚构 Scene，也不将常驻导航登记为瞬态 DISPLAY_LAYER。一个显示层工作项只绑定一个宿主；复用组件时分别核对各宿主上下文。V1 先验证当前批次跳转、参数、返回和状态恢复，白盒可选；临时目的地只证明通路，正式场景组合在 `final` INTEGRATION 重验，不等待无关场景 V5。

新增 SDK 或包时，登记唯一初始化所有者、异步完成和失败信号、重试/降级及用户数据和平台依赖。各 SDK 保持独立异步生命周期，不串行阻塞首帧。

在技术设计和工作包中登记目录、模块/程序集边界、资源和文件所有权、场景周期、输入、保存、错误处理、测试入口和平台预算。只为用户选定的平台实现平台服务。

<a id="unity-camera-control"></a>

<a id="unity-async"></a>
## UniTask 优先与回调契约

所有 Unity 项目均需安装 UniTask（`com.cysharp.unitask`），包括尚未接入 SDK 或编写异步代码的项目。项目发现或初始化时检查，技术方案中登记版本和引用方，S00 再次核对。缺失时立即告知用户缺少必备依赖、提供下方 UPM 安装方式并列为待补项。补装后重新检查，不能因缺包改用协程、`Task` 或 `Awaitable`。

核对 `Packages/manifest.json` 和 `Packages/packages-lock.json`，也可核实实际的传递依赖、嵌入包或项目内源码。只有声明时提示等待 Unity 解析，证据不足时明确说明待核实。S00 回读实际版本与使用方的 `.asmdef` 引用，依赖未满足时不得通过相关检查。包解析记录不能证明编译成功，后续工程验证需核对真实编译结果。

- Unity 运行时内部的异步方法、可等待回调和帧调度统一优先用 `UniTask`／`UniTask<T>`。项目定义的异步回调用 `Func<CancellationToken, UniTask>` 或有返回值的泛型形式，并由所有者等待。只有厂商签名、接口契约或非 Unity 执行环境要求其他类型时，在该边界保留原签名并转换到内部 UniTask。同步 API 保留同步。事件入口有 `void` 签名约束时，调用返回 UniTask 的方法并用 `.Forget(...)` 观察异常。
- 一次性外部回调使用 `UniTaskCompletionSource<T>` 适配。先建立尝试身份和终态仲裁再调用 SDK，允许同步回调。适配器只发布一个结果，解绑或取消句柄就绪前不得唤醒调用方。旧回调可以收尾自身持有的资源，不能改写另一尝试或已经终止的业务状态。持续事件保留订阅和解绑，按需提供明确缓冲及退出策略的异步流。
- `CancellationToken` 沿调用链传递，按调用方、启用周期、对象或应用生命周期确定所有权。取消单个共享等待者时，其他等待者和厂商原生操作继续。支持终止的操作应调用底层取消接口，否则保留原生待决事实。超时独立报告，明确游戏时间或实时时间，及时清理计时器和取消注册。SDK 初始化仍按模块独立投递。
- 回调与取消可能来自工作线程，完成源会同步运行续体。Unity 状态更新、厂商线程绑定的操作和对外发布前显式回到主线程，锁内只更新所持状态。真正需要下一帧时使用 `NextFrame`，场景加载遵循原生等待时序。使用 Entities 或自定义 PlayerLoop 时核查 UniTask 注入及实际使用的阶段。
- 普通 UniTask 实例只消费一次。共享在途初始化使用 `UniTaskCompletionSource`，或缓存已完成的业务结果。预期取消、超时和真实异常分别处理，调用方能观察每次失败。
- 移动 SDK、渠道 SDK 和 TapTap 原生广告交付模板依赖 `com.cysharp.unitask`。使用 Unity Package Manager 加入 [Cysharp UniTask 2.5.11](https://github.com/Cysharp/UniTask/tree/2.5.11/src/UniTask/Assets/Plugins/UniTask)，已有项目按当前锁定版本和实际编译结果核实，使用自定义程序集时需配置 UniTask 引用，并使三个模板共享同一套异步辅助源码。
- 涉及回调适配的实现，验收同步回调、重复与迟到回调、调用方取消与超时竞态、主线程续跑、终态与清理次数。使用真实 UniTask 的 Play Mode 验证 PlayerLoop 行为，并区分厂商替身与真实宿主的证据。

## Unity 原生镜头控制

Unity 2D 和 3D 项目的动态玩法镜头统一使用 Unity 官方包 **Cinemachine**（`com.unity.cinemachine`）。在首次实现动态镜头前，通过 Unity Package Manager 核实并使用与目标 Editor 兼容的版本，将实际解析版本纳入工程依赖。只需固定机位的场景可直接配置 Unity `Camera`。[Unity 官方包说明](https://github.com/Unity-Technologies/com.unity.cinemachine/blob/main/appcollector.yaml)

- **镜头配置**。在实际渲染 `Camera` 上配置 `CinemachineBrain`，使用 Cinemachine 的机位与组件实现当前需求中的跟随、瞄准、阻尼、镜头边界、缩放、机位切换与混合。需要镜头震动时使用 Cinemachine 的反馈能力。正式参数和引用保存在可编辑的 Scene／Prefab 及其关联资源中。
- **控制权**。玩法层提供跟随目标、模式、机位切换请求或震动事件。表现层通过 Cinemachine 配置或接口接收请求，由 `CinemachineBrain` 统一向渲染 `Camera` 输出镜头位置、朝向和镜头参数。脚本不得和 Brain 同时写入这些属性，射线、投影和世界转 HUD 读取当前实际渲染相机。
- **交接与验证**。V1 按适用的跟随、切换和恢复路径验证代表镜头。V3 在已有布局或玩法规格交接机位、目标、边界、过渡及恢复策略。V5 回读正式配置，并在实际宿主检查活动机位、目标更换、边界、切换或打断、场景退出及适用的 HUD／输入一致性。画面构图和衔接手感由用户人工检查。

## Unity Editor 写入

- 每个工程维护一个正式 Editor 写入者。`ProjectSettings/`、包清单、Build Settings、跨场景入口和共享 asmdef 串行写入。
- 任何 Scene、Prefab、ScriptableObject、UXML/USS 写入后保存，再读回组件树、属性、依赖和序列化引用。更改前先检查目标场景是否有当前工作以外的未保存改动。
- 仅用 AssetDatabase 和实时插件能力处理导入、移动、重命名；关联 `.meta` 和 GUID，完整回读 Importer、子资源、Prefab/Scene 消费引用及日志。
- 实际 Console、编译/域重载、PlayMode/测试和构建证据分别记录；无证据时标明未运行。完整模板按项目事实选择，不对每项改动强制整个 Unity 项目构建。
- 未获单独明确授权不启动真机、Standalone/Player、不上传、不签名、不发布、不清理正在使用的资源。

## 玩法与构建的按需复验

| 改动 | 只检查实际命中的原生边界 |
| --- | --- |
| C# 生命周期与配置资产 | 验证启用、禁用和场景重入时订阅次数一致，初始化依赖可重复建立。共享 `ScriptableObject` 配置与每个实例的运行状态分别记录；要写运行值时明确复制或独立状态的生命周期。 |
| 输入与物理 | 先回读当前 Input Handling、Input Action Map、物理步长和碰撞层。验证菜单与玩法切换只留一条输入路径；用相同输入序列复查暂停恢复、缓冲消费、高速穿透及支持帧率下的结果。 |
| 动画、Tilemap 和导航 | 每项读取实际组件、包和项目配置。动画测状态打断和重新进入，Tilemap 测渲染与碰撞在改动帧的实际更新，导航测部分或不可达路径、重规划频率和实例回收。 |
| 构建、裁剪和资源 | 回读已选择的 Build Profile、目标场景列表、编译后端、裁剪级别与 Addressables 内容。用正式构建结果核对场景、反射路径和资源能实际进入候选；涉及体积时读[包体归因](unity-build-size.md)。 |

引擎例程参考[上游 Unity 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/unity)，保留现有项目真实版本及[验证与依赖](verification.md)。

来源：`skills/app-stack-unity/references/native-contracts.md#mode-unity-game-architecture`、`unity-development-workflow/references/project-discovery.md`、`unity-development-workflow/references/project-structure.md`。
