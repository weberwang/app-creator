# Taro 原生技术合同

按[修改前影响评估](../../app-workflow-control/references/change-impact.md)区分同步修改与仅复验。修改页面或浮层前，核对宿主窗口、换行、弹性布局、滚动区、键盘和安全区。复验适用小程序及网页端的尺寸换算与触控区域。

公共入口负责状态和工作项，本手册补充 Taro 应用的实施与验证方式。实际 Taro 版本、框架、构建器、包管理器和目标端以项目依赖及锁文件为准。新项目优先评估 Taro 4.x 官方 React 与 TypeScript 模板，微信小程序和 H5 使用其实际编译配置；已有工程沿用真实技术选择。查阅 [Taro 4.x 安装与使用](https://docs.taro.zone/docs/GETTING-STARTED) 和[编译配置](https://docs.taro.zone/docs/config)。

## 视觉目标与运行还原

正式模块按[本批范围](../../app-workflow-control/references/version-visual-gate.md#判定本批范围)核对对象和依赖。V3 按[原始运行观察与报告](../../app-workflow-control/references/version-visual-gate.md#module-observations)独立登记 `module-observations`，逐组逐态核对正式来源、实际消费与耗时。V4 用本轮入口和未验证项交用户验收。

正式二维显示在 V2.1 将主稿和必要差异稿整卡送审，等待用户确认后再拆解。原样复用已确认稿免重审，旧稿未确认须补审，改稿先评估影响并重新送审。后续沿用[主稿与布局推理](../../app-domain-toolkit/references/reference-domain-visual-sequence.md#正式二维显示)。V3 在 `module-runtime.visualRestoration` 绑定同一代表态的实际运行图和几何，按组核实正式素材的实际消费。从实际目标端回读节点边界、父层、滚动容器和安全区，按设备比例与设计宽度换回设计坐标，核对分包中的正式图片、文字、动态数量及触摸和手势响应。

## 能力索引

- [工作流编排](#mode-taro-creator-workflow)
- [产品范围](#mode-taro-product-planning)
- [架构设计](#mode-taro-architecture)
- [工程基础](#mode-taro-project-foundation)
- [界面布局](#mode-taro-ui-layout)
- [素材与字体](#mode-taro-asset-workflow)
- [交互反馈](#mode-taro-feedback)
- [平台与 SDK](#mode-taro-runtime-plugins)
- [质量验证](#mode-taro-quality-review)
- [交付准备](#mode-taro-release)
- [项目清理](#mode-taro-artifact-cleanup)

<!-- native-source:taro-creator-workflow:start -->
## mode-taro-creator-workflow

以公共控制器为唯一状态机。使用 `PAGE` 表示页面，独立浮层使用 `DISPLAY_LAYER` 并绑定实际宿主，业务与平台适配使用 `MODULE`。V1 核对用户任务、真实导航、状态和输入；V2 按[非游戏 App 设计流程](../../app-ui-layout/references/figma-app-design.md)确认代表性页面和状态；V2 提取布局及组件交接；V2 接入素材和实际组件；V3 在选定的各目标端验证正式组合及人工视觉结果。按[控制器 Taro 领域合同](../../app-workflow-control/references/taro-domain-validation.md)提交 V2–V4 适用证据。

明确本次实际包含的端与代表设备，微信小程序 `weapp`、H5 分别形成构建与运行证据。控制器视觉门支持这两个目标，其他端需先核实项目的目标、依赖和宿主能力，并说明控制器覆盖范围。小游戏、后端及移动客户端按其各自工程路线处理。
<!-- native-source:taro-creator-workflow:end -->

<!-- native-source:taro-product-planning:start -->
## mode-taro-product-planning

明确目标用户、使用场景、选定的各目标端、页面与路由、首次使用、返回、登录态、离线、失败和恢复。平台权限、支付、分享、通知和业务 SDK 只按已选需求核实，将不同宿主支持差异及必要的替代路径写入验收。

将用户任务落实为页面和状态，定义预期结果、数据与边界。微信小程序开发者工具、H5 浏览器和需要人工参与的实际宿主验证分别记录，视觉及真实使用结论由用户确认。
<!-- native-source:taro-product-planning:end -->

<!-- native-source:taro-architecture:start -->
## mode-taro-architecture

围绕项目现有入口、`app.config` 路由配置与页面组织组件、状态和业务服务，平台能力通过项目既有接口隔离差异。页面与浮层管理各自异步任务、事件和资源，卸载或切换后释放监听并阻止旧结果覆盖当前状态。

网络、存储、登录和权限按已选平台核实 Taro API 与宿主差异。SDK 初始化、错误和生命周期依[公共 SDK 规范](../../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)确定所有权，优先复用官方能力和已有实现。
<!-- native-source:taro-architecture:end -->

<!-- native-source:taro-project-foundation:start -->
## mode-taro-project-foundation

根据 `package.json` 中 `@tarojs/taro` 或 `@tarojs/cli`、`config/index.js` 或 `config/index.ts`、应用入口及实际目标确认 Taro。读取锁文件、Node、框架和编译器版本，复用已有工程和包管理器。新项目按官方 `npx @tarojs/cli init <项目名>` 初始化，并按实际版本选择模板；当前项目依赖及团队约定决定具体初始化参数。

检查 `config` 中的 `sourceRoot`、`outputRoot` 与项目脚本。微信目标使用项目实际 `build:weapp` 或 `dev:weapp`，H5 使用 `build:h5` 或 `dev:h5`；脚本缺失时核查该项目实际 Taro CLI 及参数。微信开发者工具依据 `project.config.json` 的 `miniprogramRoot` 与实际输出定位项目。启动验证进程前检查可复用实例，避免多端构建覆盖同一输出目录。
<!-- native-source:taro-project-foundation:end -->

<!-- native-source:taro-ui-layout:start -->
## mode-taro-ui-layout

依据实际组件树、视口、设计尺寸与样式配置实现父子布局、滚动、层级、状态和命中区域。检查所选端的安全区、导航栏、系统返回、键盘遮挡、长文本及字号缩放。平台原生组件的层级和能力按目标宿主核实。

按[数据容器与平台输入](../../app-workflow-control/references/ui-data-input.md)确定滚动所有者。V2 复用条目组件，以稳定业务键渲染到页面列表或有明确可用高度的纵向 `ScrollView`，长集合按宿主能力分页或窗口化。手机优先轻触、滑动和宿主返回，桌面 H5 同时核对鼠标与键盘。V3 分端记录刷新、分页后选中与焦点的归属，验证滚动触底、下拉刷新与条目点击互不误触。

按[非游戏 App 设计流程](../../app-ui-layout/references/figma-app-design.md)将已选 Figma 节点交接为真实组件与状态，缺失信息定向补齐。V3 分别记录目标端工程证据和用户人工视觉结论，不以 H5 显示证明小程序布局。
<!-- native-source:taro-ui-layout:end -->

<!-- native-source:taro-asset-workflow:start -->
## mode-taro-asset-workflow

以本批设计、实际组件和目标宿主为依据复用图片、图标、字体与媒体。记录可编辑源、许可、运行文件、引用、构建输出和对应消费者；检查平台资源路径、包体与加载限制，以构建结果确认资源进入实际目标产物。

保留可交互组件及真实文字，按公共 V2–V4 交付素材与正式组合。需压缩或格式调整时按明确需求使用现有资源能力，用户人工确认目标端显示。
<!-- native-source:taro-asset-workflow:end -->

<!-- native-source:taro-feedback:start -->
## mode-taro-feedback

按[资源与视觉流程分流](../../app-feedback/references/interaction-feedback.md#资源与视觉流程分流)设计加载、可操作、成功、失败和恢复状态。按[统一加载与过渡显示](../../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)在页内默认使用背景透明的紧凑等待组件，项目内跳转默认由全局宿主挂载带独立背景的全屏组件。导航切换、返回、重复提交、网络中断和重新进入按实际目标端验证；按页面生命周期清理定时器、订阅和可取消请求。

提示和动画不能遮盖当前任务。触觉、音频及原生提示只在目标宿主支持且需求明确时接入；用户人工确认视觉及手感。
<!-- native-source:taro-feedback:end -->

<!-- native-source:taro-runtime-plugins:start -->
## mode-taro-runtime-plugins

以项目锁定 Taro 与目标宿主版本核对能力、权限、初始化时机和错误恢复。优先使用 Taro 官方组件与 API，已选 SDK 按实际平台接入并说明生命周期、配置和消费者；平台不支持时记录缺口和替代路径。

业务接口不以运行环境名称代替能力验证。异步请求、授权取消、拒绝和宿主恢复纳入适用范围，敏感凭据由项目实际安全配置管理。
<!-- native-source:taro-runtime-plugins:end -->

<!-- native-source:taro-quality-review:start -->
## mode-taro-quality-review

按改动范围复用项目已有测试、类型检查与 lint 脚本，并对已选目标执行实际构建；常见入口为 `npm run build:weapp` 与 `npm run build:h5`，以项目 `package.json` 为准。核对应用页面注册、关键交互、导航、中断恢复及平台接口边界，记录命令、实际产物、目标和结果。

在获准环境分别验证微信开发者工具与 H5 浏览器的代表路径。截图由用户人工检查；未经明确授权不自动运行真机。编译结果、模拟环境与人工视觉结论分别报告，未验证端保持未验证。
<!-- native-source:taro-quality-review:end -->

<!-- native-source:taro-release:start -->
## mode-taro-release

根据已选目标核对 Taro 和依赖版本、应用配置、环境变量、路由注册、资源路径及实际构建输出。微信小程序核对 `project.config.json` 的 `miniprogramRoot` 与本批 `outputRoot` 指向同一候选；H5 核对构建产物入口和资源引用。记录构建命令、产物位置及摘要。

本地构建形成候选，账号登录、上传、审核、平台后台修改或发布需要独立明确授权。小游戏渠道方案和其 SDK 只在项目实际选择对应宿主及路线时适用。
<!-- native-source:taro-release:end -->

<!-- native-source:taro-artifact-cleanup:start -->
## mode-taro-artifact-cleanup

先依据构建配置、路由、资源引用、工作流记录和实际消费者区分正式源、设计源、已登记证据与可重建产物。按任务范围核对目标端和输出目录后处理，避免误清除另一端候选或尚被引用的资源。

整理后通过项目既有测试与选定目标的构建检查受影响入口和资源；删除、移动等操作遵循用户授权和项目范围，保留实际记录与未验证项。
<!-- native-source:taro-artifact-cleanup:end -->
