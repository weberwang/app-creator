---
name: app-project-foundation
description: "为已支持的游戏、应用、ESP32 GUI 或 Node.js 服务器建立最小运行基线，或在既有工程中定向排查并迭代运行时问题。"
---

# 项目初始化与基础运行时

Cocos 先读 `app-stack-cocos/references/resource-policy.md`，默认不建 `assets/resources/`。

工程含第三方服务时检查[渠道接入](../app-release/references/channel-platform-integration.md)与[SDK 初始化](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)，确认唯一入口及失败降级。

基础工程与插件／SDK 接入按[工具与接入能力核实](../app-domain-toolkit/references/tool-capability-verification.md)区分指导资料、工具连接、操作可执行和结果验证；只检查本次所需操作，复用真实实例，缺口只限制受影响任务，不以插件安装或命令受理代替能力接通。

新项目建立可复现的最小启动基线。已有项目只围绕实际运行时问题迭代，不默认重建脚手架或替换成熟架构。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、格式及授权边界。

<a id="foundation-scope"></a>

## E01 工程初始化与最小骨架判定

先查仓库、工具链与锁文件，从正式启动入口追到首条功能路径。按实际工程决定建设范围，再按工作项模式确定数据走查和验证要求。已有工程也可能需要标准阶段 4。

| 工程现状 | 本次处理 | 判断完成的依据 |
| --- | --- | --- |
| 从零建立工程 | 沿已确认架构建立正式入口，接入启动和首条功能路径必需的公共服务、配置与容器。 | 能从正式工程定位入口、初始化顺序、实际挂载或调用位置、清理责任和验证入口。 |
| 已有工程缺少基础能力 | 核对已有入口、依赖版本、配置和真实消费者。仅补影响当前路径的缺口，保留可用结构。 | 可指出原先缺失的交接点、补齐后的调用路径及受影响的回归用例。 |
| 现有骨架足够，仅有局部故障 | 从复现路径、日志和生命周期定位修复点，沿用已有入口与公共服务。 | 核对原问题、相邻行为及适用的资源释放，不因局部修复重建工程。 |

**确定最小范围。** 对每项拟新增能力，说明它满足哪条已确认的架构或平台约束，或缺少它会阻断首条正式功能路径的哪一步。两者都没有依据时暂不建设。例如，首个页面需要连接已有导航宿主，只补页面注册和挂载。无界面服务从启动配置追到请求处理与关闭清理，无需添加显示容器。

**确定走查范围。** 标准 `FOUNDATION` 在实施前按 [D10 全局数据走查与空清单判定](../app-workflow-control/references/foundation-data.md#foundation-data-walkthrough)核对共享数据，无界面服务同样适用。清单非空时按 [D11 全局实体定义完整性](../app-workflow-control/references/foundation-data.md#global-entity-completeness)核对并完成适用审阅与冻结。清单为空时记录走查路径和理由。符合[轻量执行条件](../app-creator-workflow/references/professional-execution.md)的独立 `light` 修复沿用已有依据，只核对受影响范围，仍须保留本地执行单元的审查和工程证据。

**区分结构与运行证据。** 从保存后的正式文件或原生编辑器回读入口、配置和接口，可证明结构已落地。只有实际从该入口运行并观察到预期就绪结果，才能报告对应环境启动成功。游戏阶段 4 按本阶段要求回读并定向检查，后续工作项承接的运行、编译和打包列为待验证。

## 输入

按[工程检查与实施](references/task-details.md#工程检查与实施)核对锁文件、运行入口、宿主版本和可复用进程。

## 共用操作步骤

按[增量影响](../app-creator-workflow/references/professional-conventions.md#incremental-change-impact)确定范围，先复现现有基线，区分环境、依赖、配置和业务故障。只变更必要项，按原入口复验，记录版本、命令与未覆盖目标。

<a id="project-base-settings"></a>

## 阶段 4 项目基础设置

客户端在阶段 4 全局视觉确定后，按[加载显示任务拆解与交接](../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析场景内资源、前台远程请求和导航路径。广告在后台静默准备，不列入加载设计。从项目内容[脑暴加载创意](../app-domain-toolkit/references/reference-domain-display-ownership.md#loading-ideation)，比较并推荐一组表现方式。按项目实际画幅分别绘制适用的场景内等待层和跳转加载进度页。前者默认在当前画面上展示背景透明的紧凑组件，后者提供含独立背景、主体与进度反馈的完整画面稿。仅本次需加载远程数据或远程资源且失败后可安全重试时，才按需设计重试入口。在[同一张审阅卡](../app-workflow-control/references/stage5-review-cards.md#loading-design)中附上一份独立的 Toast 提示层代表稿，随适用加载稿一起确认。本阶段实现统一加载服务和对应视图，交接 Toast 公共样式。无界面服务端跳过。

根据第 3 阶段的技术方案，将适用的全局默认设置写入实际使用的项目配置、启动入口、首场景或原生编辑器资产，并保存。既有工程先读取现值，按本批范围补齐或修正。选择与当前技术栈、目标平台和首条正式功能切片有关的设置。

| 设置 | 在正式工程中落实并回读 |
| --- | --- |
| 工程与平台 | 核对项目标识、引擎和工具链版本、实际目标平台、启动入口或首场景，以及该平台适用的运行与构建配置。 |
| 分辨率与显示 | 核对设计或参考分辨率、屏幕方向、缩放主轴、宽高比与视口适配、安全区和实际渲染分辨率策略。按[背景与宽高适配](../app-ui-layout/references/relative-layout.md#背景与宽高适配)区分设计坐标、窗口尺寸和渲染像素。 |
| 镜头与渲染 | 在使用镜头的项目中核对默认镜头及其实际宿主、正交或透视投影、对应的正交尺寸或视场角、裁剪范围、渲染层与初始视口。按目标平台设置适用的渲染管线和质量档。 |
| 物理 | 按实际采用的 2D 或 3D 物理核对单位或世界尺度、重力、固定步长或仿真更新策略、碰撞层与过滤规则。在栈或玩法没有这项公共能力时按项目实际范围处理。 |
| 输入、音频及共享配置 | 按已确认设备落实输入映射、事件入口和坐标换算，核对适用的音频输出及默认音量、[设备语言匹配、回退语言和设置中的切换选项](../app-creator-workflow/references/workflow.md#client-initialization)、共享资源或存档入口。 |

从保存后的文件、原生编辑器或配置导出回读实际值，在现有基础工程验收记录中写明配置来源、实测值和与技术方案的差异。涉及场景专属镜头跟随、个别物体碰撞和关卡参数的调整由阶段 5 的模块实现与运行验收承接。无界面的服务器按实际项目的入口、环境、配置和生命周期建立基线。

## 关键边界

实施和交付均核对[工程边界与交付](references/task-details.md#工程边界与交付)，保留授权边界与真实工程证据。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-project-foundation [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
