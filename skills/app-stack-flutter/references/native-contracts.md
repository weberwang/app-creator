# flutter 原生技术合同

按[修改前影响评估](../../app-workflow-control/references/change-impact.md)区分同步修改与仅复验。改组件前，沿约束检查父级尺寸、文本换行、滚动和定位，复验键盘、安全区、大字号和命中范围。共享组件的其他状态只复验受影响的约束。

本手册按公共能力组织技术栈专属规则；每个模式保留来源边界，脚本、模板和校验器继续由对应技术栈目录提供。

各技术栈统一使用 V1–V4：V1 确认完整模块方案、V2 先由用户整卡确认设计稿再按组生产与导入、V3 实现与验证、V4 审阅与定稿。Flutter 使用正式工程、直接功能用例及必要的静态布局线框验证。包含视觉阶段的领域记录必须声明 `visualStageModel: module-four-phase-v1`，无阶段的纯资源协议不需要该字段。

## 视觉目标与运行还原

正式模块按[本批范围](../../app-workflow-control/references/version-visual-gate.md#判定本批范围)核对对象和依赖。V3 按[原始运行观察与报告](../../app-workflow-control/references/version-visual-gate.md#module-observations)独立登记 `module-observations`，逐组逐态核对正式来源、实际消费与耗时。V4 用本轮入口和未验证项交用户验收。

正式二维显示在 V2.1 将主稿和必要差异稿整卡送审，等待用户确认后再拆解。原样复用已确认稿免重审，旧稿未确认须补审，改稿先评估影响并重新送审。后续沿用[主稿与布局推理](../../app-domain-toolkit/references/reference-domain-visual-sequence.md#正式二维显示)。V3 在 `module-runtime.visualRestoration` 绑定同一代表态的实际运行图和几何，按组核实正式素材的实际消费。从实际 Widget、RenderBox、SafeArea 和滚动容器回读布局，按绑定视口换回设计坐标。将 ImageProvider、字体和资源倍率追到 pubspec 登记与实际 bundle，核对列表模板、首屏数量及输入反馈。

## 能力索引

- **产品与游戏需求**
  - [Flutter Product Spec](#mode-flutter-product-spec)
- **技术架构与模块设计**
  - [Flutter Tech Design](#mode-flutter-tech-design)
- **游戏与应用汁水设计**
  - [Flutter 应用交互反馈](#mode-flutter-feedback)
- **候选交付与发布准备**
  - [Flutter Release Readiness](#mode-flutter-release-readiness)
- **质量审核与性能验证**
  - [Flutter Quality Review](#mode-flutter-quality-review)
  - [Flutter UX/UI Quality](#mode-flutter-ux-ui-quality)
- **界面布局与自适应**
  - [Adaptive Layout Implementation](#mode-adaptive-layout-implementation)
- **项目整理与产物清理**
  - [Flutter 项目整理与清理](#mode-flutter-artifact-cleanup)
- **项目初始化与基础运行时**
  - [Flutter Project Init](#mode-flutter-project-init)
- **界面代码草图**
  - [Flutter Code Sketch](#mode-flutter-code-sketch)
- **视觉素材生产**
  - [Flutter Asset Atlas](#mode-flutter-asset-atlas)
  - [Flutter High-Fidelity Mockup](#mode-flutter-hifi-mockup)
- **开发编排与实施交接**
  - [Flutter Implementation Plan](#mode-flutter-implementation-plan)
  - [Flutter Subagent Delivery](#mode-flutter-subagent-delivery)

## 产品与游戏需求

<!-- native-source:flutter-product-spec:start -->
<a id="mode-flutter-product-spec"></a>

<a id="mode-flutter-product-spec--flutter-product-spec"></a>
### Flutter Product Spec

<a id="mode-flutter-product-spec--overview"></a>
#### Overview

按[公共策划范围](../../app-creator-workflow/references/professional-conventions.md#planning-scope-and-acceptance)处理新产品定义或既有 Flutter 产品增量，让本次范围、用户结果及验收可观察；普通增量不重写无关产品，不默认变成商业策划或 MVP。

<a id="mode-flutter-product-spec--inputs"></a>
#### Inputs

- 本次目标、现有需求、相关产品规格与真实用户决定；影响范围、成本或体验的实质未决取舍沿用现有决定记录。
- 真实目标用户、设备平台和使用情境；商业模式或市场假设仅在已确认范围涉及这些事项时使用。

<a id="mode-flutter-product-spec--process"></a>
#### Process

1. 区分新产品和既有产品增量，记录已确认事实、假设与变化范围；只就影响范围、成本或体验的实质取舍澄清。
2. 新产品按实际需求明确目标用户、主要任务、价值与可观察验收；既有增量只补受影响行为、状态、依赖与回归条件，直接复用有效依据。仅用户明确采用 MVP 范围时区分 MVP 与后续项。
3. 付款、账户、隐私、支持、留存与其他商业条件仅在真实任务涉及或已有项目要求时核对，不为非商业增量创造商业能力或假设。市场验证仅在实际范围内设计。
4. 适用可见内容时在已有记录中交接品牌、交互语义、视觉方向、使用状态和平台约束；[视觉表达预设](../../flutter-ux-ui-quality/references/visual-expression-presets.md)仅供按需参考，不选择预设或不填预设字段均不是缺陷。
5. 只有存在实质未决取舍时讨论；需求足够明确时按 [Figma App 设计流程](../../app-ui-layout/references/figma-app-design.md)在阶段 4 提交一套视觉风格与界面策略及推荐依据，供用户确认或填写修改意见，用户从三张完整代表页中选定方向，在专项卡选 UI，再单独确认公共 UI 规范。按授权忠实重建已确认的完整合成稿。正式实现仍需 V1 模块方案确认，设计提案不强制先建工程；不额外审批文字模板。
6. 新产品需要产品简报时可按需使用[产品简报模板](../../flutter-product-spec/references/product-brief-template.md)；既有增量直接更新现有规格的受影响部分。已有事实直接引用，不为格式另建完整简报、矩阵或讨论记录。

<a id="mode-flutter-product-spec--output-files"></a>
#### Output Files

- 新产品：任务实际需要时交付产品简报；已有产品：更新现有规格或任务约定中的受影响部分。
- 有真实讨论且现有流程要求记录时，更新对应已有决定记录；不为普通任务创建占位文件。

<a id="mode-flutter-product-spec--gate"></a>
#### Gate

进入受影响的 UX/UI 或技术设计前，明确本次目标、必要约束、验收与回归；MVP 非目标仅在采用 MVP 范围时适用。视觉预设只供按需参考，不预先限制可探索空间。从用户选定的实际代表页提取最终配色与公共风格，在专项卡选定 UI，另行确认公共 UI 规范，再确认合成稿。角色正式设定按模块制作。已有有效方向的局部增量可复用。

<a id="mode-flutter-product-spec--common-mistakes"></a>
#### Common Mistakes

- 以功能清单替代实际用户结果和可观察验收，或将既有产品增量重写为商业 MVP。
- 涉及账户、隐私或商业能力时忽略真实约束；在无此需求时擅自添加这些能力。
- 以视觉修饰代替清晰价值、真实反馈和必要信任；无依据地把预设或“克制”当成全部产品的默认限制。
- 对需求已经明确的任务强制重复视觉拷问，或把文字方向当作公共正式视觉基线。
<!-- native-source:flutter-product-spec:end -->


## 技术架构与模块设计

<!-- native-source:flutter-tech-design:start -->
<a id="mode-flutter-tech-design"></a>

<a id="mode-flutter-tech-design--flutter-tech-design"></a>
### Flutter Tech Design

<a id="mode-flutter-tech-design--overview"></a>
#### Overview

Create the smallest practical technical design that supports the approved product. This skill selects architecture and integration strategy; release evidence belongs to `flutter-release-readiness`.

<a id="mode-flutter-tech-design--process"></a>
#### Process

1. Read product and UX artifacts before choosing architecture.
2. Identify the app and service shape: local-first, API-backed, subscription, content, community, commerce, AI, or enterprise.
3. Choose only required state, routing, persistence, networking, auth, payment, observability, environment, and dependency capabilities.
[公共架构模块契约](../../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)
5. 对 API/服务明确当前合同与版本、鉴权、幂等/重试/超时、适用的服务测试、部署监控与备份恢复。仅用户或需求明确要求历史兼容、数据迁移或弃用窗口时安排对应设计与验证；当前候选备份恢复和真实数据变更保护仍按风险执行。服务实现不在范围内时只记录外部依赖、责任边界与假设。
6. Define layered platform verification: foundation startup/routing/plugin smoke; primary-target runtime smoke after critical business flows; complete platform matrix at final integration/release. Never auto-start physical-device acceptance.
7. Define the shared breakpoint resolver, constrained page container, scroll-owner policy, docking/overlay primitives, and system-inset/keyboard infrastructure that page layout specs will consume. Do not reimplement these decisions independently in each page.
8. Write `docs/architecture/technical-design.md` with [references/technical-design-template.md](../../flutter-tech-design/references/technical-design-template.md) and `docs/architecture/verification-platforms.md` with [references/verification-platforms-template.md](../../flutter-tech-design/references/verification-platforms-template.md).

<a id="mode-flutter-tech-design--dependency-capability-bias"></a>
#### Dependency Capability Bias

- 命中[插件选型边界](plugin-selection.md#插件优先的实现触发边界)后，先复用已有方案；新增方案按官方现成能力、成熟插件、最小自研的顺序评估。官方缺口按事实记录，不要求先手写通用能力来证明不可用。
- 技术设计、新增依赖和替换插件按[插件与技术方案选型](plugin-selection.md)执行；从[依赖能力档](../../flutter-project-init/references/dependency-profiles.md)选择实际需要的状态、路由、网络、数据、存储、平台和服务能力，不默认安装整套。
- Record why each package/profile is enabled and which lighter option was rejected.
- Require annotations and generation only for actually adopted generated-model/serialization profiles.
- Do not add offline sync, plugin abstraction, multi-backend support, or a custom design engine unless the MVP requires it.
- Centralize configuration and secrets; never hardcode keys.

<a id="mode-flutter-tech-design--commercial-requirements"></a>
#### Commercial Requirements

Explicitly address applicable account lifecycle, privacy-sensitive data, payment restoration, analytics/crash reporting, feature flags, CI, build flavors, release signing, service rollout, monitoring and recovery.

<a id="mode-flutter-tech-design--gate"></a>
#### Gate

进入实施规划前明确实际方案与被否决替代、依赖理由、模块与数据所有权、合同、服务边界、验证命令、平台范围和生产风险责任；迁移、历史兼容与弃用计划仅在明确要求时作为前置，当前变更的恢复措施按风险确定。
<!-- native-source:flutter-tech-design:end -->


## 游戏与应用汁水设计

<!-- native-source:flutter-feedback:start -->
<a id="mode-flutter-feedback"></a>

<a id="mode-flutter-feedback--flutter-原生适配交互反馈"></a>
### Flutter 原生适配：交互反馈

> 本文件是 app-creator 仓库新增的 Flutter 原生适配，不是五个源仓库保留的原生 Skill，也不新增独立 `SKILL.md` 入口。它由统一的 [`app-feedback`](../../app-feedback/SKILL.md) 能力入口按需调用。

先遵守[公共执行协议](../../app-creator-workflow/references/professional-execution.md)，再将[游戏与应用共用的交互反馈规范](../../app-feedback/references/interaction-feedback.md)应用到 Flutter 项目。本文件只规定 Flutter 的实现映射；产品语义、事件矩阵、通道预算与异步真实性原则以共用规范为准。

按[资源与视觉流程分流](../../app-feedback/references/interaction-feedback.md#资源与视觉流程分流)自主选择控件、状态过渡等适用特效，分别判断新设计稿、新图片和 V1–V4 范围；复用有效目标、布局与资源，只更新受影响阶段，不默认重走页面生产全链或重新生图。常规 Widget 动画不强制升级为图片生产；适用阶段确认与人工体验验收仍保留。

<a id="mode-flutter-feedback--flutter-中的实现边界"></a>
#### Flutter 中的实现边界

- **让业务状态驱动反馈。** Widget 的视觉状态来自当前业务/界面状态；`build` 保持可重复调用且不承担副作用。已成立的用户操作或既定路由意图可以包含转场表现并正常收尾；动画完成本身不能冒充保存成功、奖励到账等业务结果，也不能触发没有用户或既定路由意图的新导航。
- **即时响应与最终结果分别呈现。** 控件按下、输入已接收、局部忙碌状态可以立即反馈；网络或持久化结果另行呈现。乐观更新明确失败回滚或恢复入口，不能把本地临时值写成已确认。
- **把动画范围限制在负责组件。** 使用项目已经采用的动画和渲染方式表达需要的变化；把频繁动画状态限制在相关子树，避免每帧通知页面根节点并重建无关内容。列表项目和动态内容保持稳定身份，避免重排时反馈串到另一条目。
- **按已有架构接入声音和触觉。** 复用项目已有的服务、包和平台约定；只有存在明确语义且目标设备/偏好允许时才触发。声音和触觉不可用或被关闭时，业务状态仍可理解。不为了反馈任务新增依赖或假设某个设备必然支持触觉。

不要在没有项目依据时预设动画 API 版本、固定持续时间、必需声音/触觉，或将游戏粒子、屏幕震动等装饰形式设为普通应用控件的默认反馈。

<a id="mode-flutter-feedback--widgetstate-与-route-生命周期"></a>
#### Widget、State 与 Route 生命周期

- `AnimationController` 等动画资源由清楚的 `State` 或组件所有者持有并在其生命周期结束时清理；若 `TickerProviderStateMixin` 的 `State` 创建控制器，应先释放控制器再调用 `super.dispose()`。退出动画等待要考虑取消语义：普通 `TickerFuture` 在 ticker 被取消后可能一直不完成，只有确实需要等待时才按项目 API 使用 `orCancel` 并处理取消结果。
- 在 `dispose`、路由离开或组件替换后，清理失效视图的订阅、瞬态反馈和展示回调；不要因此无条件取消保存、上传等业务操作。业务操作是否可取消由既有操作所有者和取消契约决定；未取消的权威结果仍交给该所有者处理，旧视图只需停止展示其过期回调。
- `mounted` 只用于避免访问已失效的 State；它不会取消网络/业务请求，也不能阻止同一个仍挂载的页面被旧请求结果覆盖。异步操作仍须单独检查当前操作身份。路由的 `popped` 结果也可能早于退出转场真正结束，业务状态不应依赖转场完成来提交。
- 对用户快速重复提交、切换选择、连续搜索或列表手势，定义当前哪次操作有效。较新操作替换较旧操作时，旧结果不得恢复过期文本、进度、错误或动画。
- 处理应用进入后台、视图遮挡与返回：暂停或停止不应继续的瞬态动效，重新前台后由当前状态恢复；持久业务状态不依赖动画重播才能呈现。
- 对生命周期敏感的异步回调应检查组件是否仍有效，并同时核对操作身份。仅检查组件尚未销毁，仍可能让同一页面上已过期请求更新新状态。

<a id="mode-flutter-feedback--辅助技术焦点与减少动态效果"></a>
#### 辅助技术、焦点与减少动态效果

- 让控件语义、名称、可用性及重要结果与画面一致。错误、保存/发送结果、真实进度或动态加载阶段通过适当的语义/文本呈现；纯装饰变化不应反复触发朗读。
- 验证键盘焦点、表单错误定位、无障碍焦点与导航变化。重要反馈不能只表现为颜色、闪烁、音频或震动，也不应无故把焦点从当前任务移走。
- 读取项目 SDK 和目标平台实际暴露的减少动态效果偏好，并以静态状态或低幅度变化代替非必要动画；功能状态、提示文本和可操作性仍然保留。Flutter 的 `disableAnimations`、`accessibleNavigation` 与 iOS 的 `AccessibilityFeatures.reduceMotion` 表达不同偏好，不能把其中一个臆造成跨平台统一标志；按项目 SDK 现有 API 和产品需要确认适用信号。
- 触觉、声音、动效分别响应项目和平台已有设置。若项目未提供相应能力，保留核心视觉、文字与语义反馈，不新造一套全局偏好或通道调度器。
- `HapticFeedback` 是向平台请求默认触觉效果；它不保证每台设备都会产生可感知输出。`Semantics`/live region 可用于重要动态结果，但播报时序和合并行为可能随平台与辅助技术不同，核心操作仍须可读且可恢复。

<a id="mode-flutter-feedback--布局性能与组件更新"></a>
#### 布局、性能与组件更新

- 让反馈落在操作发生的位置：按钮忙碌状态、表单字段错误、列表条目变化、导航结果或局部进度。避免单一全屏遮罩掩盖仍可交互的上下文，除非产品语义确实要求阻断操作。
- 高频状态更新只通知实际依赖它的局部 UI。按项目现有状态管理方式拆分监听范围，避免动画帧或列表项更新触发整页 `setState`、重复计算昂贵布局，或使无关列表项重建。
- 动效中的尺寸/布局变化注意滚动位置、键盘、安全区和内容增长；错误提示出现后焦点和可见内容应仍可达。项目原有布局规范和无障碍适配优先。
- 依据目标设备与项目约定检查掉帧、过度重绘、列表滚动稳定性和资源清理。不要以增加动画层数或全局监听器掩盖状态归属不清。

<a id="mode-flutter-feedback--flutter-回归检查"></a>
#### Flutter 回归检查

按改动风险选择适合的检查范围，并沿用项目已有测试和验证入口：

- 覆盖即时按下/输入响应与最终成功、拒绝、失败状态是否分明。
- 快速触发、重复操作、反向操作、重试、取消和新旧请求乱序完成时，当前显示结果是否仍对应有效操作。
- 页面离开或组件销毁后，计时器、订阅、动画及异步结果是否停止影响旧视图；重新进入时，持久状态是否从当前数据恢复。
- 减少动态效果、键盘操作、语义提示、错误定位、静音和无触觉情况下，状态和后续动作是否仍可理解。
- 用目标尺寸与具有代表性的列表/页面负载检查布局、帧稳定性和局部重建范围。

组件或自动化检查可以验证状态和语义合同，但不能替代视觉/手感验收。需要视觉检查时，由用户人工查看所提供的实际呈现并确认；不自动分析截图或把未查看的截图称为通过。报告实际运行的验证和仍待人工检查的体验结论。

<a id="mode-flutter-feedback--flutter-api-参考"></a>
#### Flutter API 参考

以下官方 API 文档用于核对当前 Flutter/Dart API 语义，不锁定项目 SDK 版本。实现时按仓库实际 SDK、平台和依赖确认可用字段及行为：

- [AnimationController](https://api.flutter.dev/flutter/animation/AnimationController-class.html)、[State.mounted](https://api.flutter.dev/flutter/widgets/State/mounted.html) 与[转场完成结果](https://api.flutter.dev/flutter/widgets/TransitionRoute/completed.html)：资源生命周期、有效 State 和退出转场的边界。
- [MediaQueryData.disableAnimations](https://api.flutter.dev/flutter/widgets/MediaQueryData/disableAnimations.html)、[MediaQueryData.accessibleNavigation](https://api.flutter.dev/flutter/widgets/MediaQueryData/accessibleNavigation.html) 与[Dart UI 的 reduceMotion](https://api.flutter.dev/flutter/dart-ui/AccessibilityFeatures/reduceMotion.html)：不同辅助/动态偏好信号的语义。
- [HapticFeedback](https://api.flutter.dev/flutter/services/HapticFeedback-class.html) 与[SemanticsProperties](https://api.flutter.dev/flutter/semantics/SemanticsProperties-class.html)：平台触觉请求和无障碍语义接口。
<!-- native-source:flutter-feedback:end -->


## 候选交付与发布准备

<!-- native-source:flutter-release-readiness:start -->
<a id="mode-flutter-release-readiness"></a>

<a id="mode-flutter-release-readiness--flutter-release-readiness"></a>
### Flutter Release Readiness

<a id="mode-flutter-release-readiness--overview"></a>
#### Overview

Act as the Release lane in the multi-level review funnel after F0 and F1 pass. Check whether the immutable Flutter release candidate is ready for commercial release. Treat missing legal, account, payment, analytics, crash, and store evidence as release risks.

This skill verifies launch evidence. Architecture choices for payments, analytics, crash reporting, signing, and environments belong in `flutter-tech-design`; release readiness checks whether those choices are implemented and documented.

<a id="mode-flutter-release-readiness--required-checks"></a>
#### Required Checks

Use [references/release-checklist.md](../../flutter-release-readiness/references/release-checklist.md) and create `docs/release/release-checklist.md`.

Always cover:

- App identity, icons, bundle IDs, versioning；Android/iOS 系统启动屏的本地资源、首帧衔接与人工显示检查按[公共系统启动屏规范](../../app-domain-toolkit/references/system-launch-screen.md)核对，未执行的平台运行如实标记未验证。
- Release signing and environment configuration.
- Privacy policy, terms, consent, account deletion.
- 有商店内购功能时核对购买、订阅、恢复与收据；其他支付按实际需求验证，不因广告变现默认要求内购接入。
- 打包前按[内购 SDK 必要性与移除](../../app-release/references/release-readiness.md#内购-sdk-必要性与移除)核对购买、订阅、恢复及仍需客户端 SDK 的权益功能；确认无内购时移除专用 SDK 和接入并检查最终包，范围不明标记待确认，不因没有购买按钮就删除恢复或权益能力。
- 按[商店截图与宣传图任务](../../app-release/references/store-marketing-assets.md#任务安排与完成条件)核对目标商店、设备、地区语言和当期规格，复用市场调研提炼实际产品卖点与图片顺序；从当前稳定运行版本采集多张不同产品内容，制作平台允许的展示截图与适用独立宣传图，交付原图、可编辑源及最终导出。用户人工检查截图与成品；不以生成图冒充真实运行画面，也不因此自动运行真机、上传、投放或开展市场实验。
- Crash reporting, analytics, logging, and support channels.
- Store screenshots, descriptions, keywords, categories, and test account.
- App Store Privacy Nutrition Labels.
- Google Play Data Safety form.
- Export compliance and encryption declaration.
- iOS entitlements, Android permissions, and manifest disclosures.
- Data collection disclosures consistent with runtime analytics, crash, ads, and payment SDK behavior.
- 核对当前 API/服务合同、鉴权、幂等重试、适用的服务测试、部署监控与备份恢复证据；历史兼容、迁移和弃用仅在明确要求时验收。服务实现由外部负责时，只核对记录中的依赖、责任与本次交付边界。
- Accessibility, localization, network failures, and offline behavior.
- Release build verification commands.
- The global verification platform scope and its required release evidence.
- Earlier foundation startup/routing/plugin smoke and critical-flow primary-target smoke are present without being overstated; final device/emulator/simulator/browser/desktop matrix is complete for release scope.

<a id="mode-flutter-release-readiness--verification-commands"></a>
#### Verification Commands

Select commands that match the app:

- `fvm flutter analyze`
- `fvm flutter test`
- `fvm flutter test integration_test`
- `fvm flutter build apk --release`
- `fvm flutter build appbundle --release`
- `fvm flutter build ios --release`

Do not claim a platform build passed unless the command was run and output was observed.
Use `docs/architecture/verification-platforms.md` as the sole source of truth. Earlier smoke should already cover shared foundations and critical flows; release executes and records the complete in-scope matrix. Do not claim a platform release-ready unless required build, final runtime smoke, store, privacy and applicable service evidence exists. Never automatically start physical-device acceptance.

<a id="mode-flutter-release-readiness--output"></a>
#### Output

Produce:

- Release-lane verdict: approved / changes_requested / blocked.
- Blocking issues.
- Non-blocking risks.
- Evidence paths.
- Next release actions.

<a id="mode-flutter-release-readiness--gate"></a>
#### Gate

适用于当前范围的商店、隐私、账号、支付、崩溃上报、API/服务恢复或发布构建阻塞未解决时，不得批准 Release lane。原生 F3 仍需 QA、技术及实际触发的产品/视觉结论；`releaseIntent=prepare` 完成准备检查即可给出准备结论，不要求实际上线授权。`publish` 及其他外部写入执行前分别核对对应明确授权。PR/CI 证据只在适用且已授权时要求，不得为补证据自动创建外部资源。
<!-- native-source:flutter-release-readiness:end -->


## 质量审核与性能验证

<!-- native-source:flutter-quality-review:start -->
<a id="mode-flutter-quality-review"></a>

<a id="mode-flutter-quality-review--flutter-quality-review"></a>
### Flutter Quality Review

只审核已进入范围的事实。先读[审核漏斗](../../flutter-quality-review/references/review-funnel.md)决定深度和通道，再按需读取[审核 rubric](../../flutter-quality-review/references/review-rubric.md)；不把窄审查扩大成发布审计。

<a id="mode-flutter-quality-review--输入"></a>
#### 输入

只加载 F1 或指定 F2 通道需要的事实与路径：普通任务的[三项最小约定](../../app-creator-workflow/references/output-files.md#每项任务的最小约定)，正式委派使用的八字段任务契约，以及实际变更文件、F0 命令证据、`snapshot-id`、相关产品／设计／技术决定、适用的 layout-spec／资产 manifest 和平台烟测。没有该审核所需 snapshot 或必要证据时返回 `NEEDS_CONTEXT`；工具或领域合同的必填项仍按实际要求提供。

<a id="mode-flutter-quality-review--检查范围"></a>
#### 检查范围

- F1：范围、风险、验收追踪、输入和 F0 证据；只选择实际触发的 Product、QA、technical、visual、Release 通道。
- F2：只读检查被分配的专业事实；UI 变化检查功能语义、已确认目标和适用资产与测量，Code Sketch 仅在选用时检查，完整同视口 parity 仅在 exact 时要求。
- 依赖或插件变更触发 technical/QA 通道时，按[选型规范](plugin-selection.md)检查版本来源、平台准入、SDK owner、安全边界和真实验证范围；不为无关变更启动全插件审计。
- F3：确认有效通道覆盖当前 snapshot、阻塞已关闭、平台证据与集成条件满足；不重做 F2。

按需复用已有设计、服务和[关键对齐门禁](../../adaptive-layout-implementation/references/critical-alignment-gate.md)。结构结论依赖正式源和关系验证，低保真截图仅供用户查看，不能单独证明结构或视觉通过；[公共质量证据与返修复验约定](../../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)

<a id="mode-flutter-quality-review--输出"></a>
#### 输出

F1 返回 snapshot、变化维度、通道和理由；F2 按[统一返回契约](../../flutter-implementation-plan/references/task-brief-template.md)返回发现、缺失证据和结论；F3 返回有效通道、关闭阻塞、剩余风险和最终 verdict。严重级别为 Critical、Important、Minor。

只有 Controller 在需要持久记录时写 `docs/tasks/<task-id>/review.md`。修复后只重跑失败或受影响命令，只重开实际受影响的通道。Markdown 不驱动状态、合并或发布；真机验收、外部写入和发布需单独授权。
<!-- native-source:flutter-quality-review:end -->

<!-- native-source:flutter-ux-ui-quality:start -->
<a id="mode-flutter-ux-ui-quality"></a>

<a id="mode-flutter-ux-ui-quality--flutter-uxui-quality"></a>
### Flutter UX/UI Quality

UX/UI Lead 负责页面语义与视觉输入，不写页面代码。

<a id="mode-flutter-ux-ui-quality--流程"></a>
#### 流程

1. 定义全局 UI spec、设计 token、导航语义、无障碍、内容策略与视觉方向。
2. 对每个页面输出语义合同：范围、内容优先级、状态、交互、结果、导航、滚动 owner、断点/重排、文本增长、SafeArea/键盘/系统栏、无障碍与 data/UI/asset ownership。
3. 按风险决定是否使用 Code Sketch；可直接实现并验证已明确的页面功能。选择草图路线时依据 `flutter-code-sketch/references/code-sketch-level-standard.md` 决定 Full、Lightweight 或 Reuse 并记录理由。
4. 需要布局合同或选择草图路线时，调用 `adaptive-layout-implementation` 创建 `phase: sketch` 的页面 `layout-spec.yaml`；此阶段不含未来视觉 parity 字段。
5. 选择 Code Sketch 时，由 Flutter Engineer 在生产骨架实现中性草图并执行关系测试；需要截图时由用户人工检查。直接实现路线保留相应真实功能和结构验证。
6. 正式实现的 V1 完整模块方案确认后，按[Figma App 设计流程](../../app-ui-layout/references/figma-app-design.md)先取得完整模块效果图，再按授权忠实重建可编辑方向；仅设计提案不以建设运行工程为前置。独立素材按需制作，不能用整页生图替代可编辑稿。
7. 对选定目标与语义合同及适用布局规则做回对，范围、状态、导航、滚动、断点、无障碍或 ownership 变化时定向更新并重验受影响事实；只有实质改变已选视觉目标或交互方案才要求重新确认。
8. 根据 V2 目标按[设计还原合同](../../flutter-domain-contracts/references/design-reconstruction.md)逐项拆解、规划素材及原生实现，再在同一骨架完成正式组合；仅明确要求 exact 时将 layout-spec 升级为 `phase: fidelity`。截图由用户检查。

<a id="mode-flutter-ux-ui-quality--完成条件"></a>
#### 完成条件

页面按实际范围提交结构、功能、已确认目标及适用资产证据，分别报告[三类验收结论](../../app-creator-workflow/references/verification.md#三类验收结论)。V3 核对当前正式组合与目标，绑定视口、状态、语言、文字倍率和适配条件。`usability` 仍须还原布局、层级、形状、排版及视觉特征；仅 `exact` 强制完整像素级矩阵。独立 Visual QA、Golden、功能测试、静态合同、截图采集或摘要均不能替代用户对实际组合画面的人工确认；没有人工确认时记录视觉待确认。低保真几何不能覆盖已冻结的正式目标。
<!-- native-source:flutter-ux-ui-quality:end -->


## 界面布局与自适应

<!-- native-source:adaptive-layout-implementation:start -->
<a id="mode-adaptive-layout-implementation"></a>

<a id="mode-adaptive-layout-implementation--adaptive-layout-implementation"></a>
### Adaptive Layout Implementation

**交互与命中**。优先使用 `IconButton`、按钮或表单 Widget，将激活、禁用、焦点与反馈留给该控件。图标尺寸与按钮约束分别配置，按当前 Material 版本和实际布局测量触控范围。卡片或列表项有独立操作时，可用 `Row` 组织主内容入口与独立 `IconButton`，保持区域和语义分离。自定义手势按 `GestureDetector` 的布局尺寸、`behavior` 和手势竞争处理。改变 `behavior` 不会扩大布局边界，也不能解决父子识别器竞争。滚动接管后应取消点击反馈。[IconButton](https://api.flutter.dev/flutter/material/IconButton-class.html) · [GestureDetector](https://api.flutter.dev/flutter/widgets/GestureDetector-class.html)

按[数据容器与平台输入](../../app-workflow-control/references/ui-data-input.md)组织集合。V2 可用 `ListView.builder` 或 `GridView.builder` 按需构建列表或网格条目，以业务 ID 生成稳定的 `ValueKey`，重排时维护键与新位置的映射。移动端优先点按和滑动，桌面支持指针、滚轮及键盘焦点。V3 结合空列表、追加和重排操作，验证滚动接管后不会误选，焦点和编辑状态仍属于原条目。

文本任务必须读取[Flutter 文本属性与配置](text-layout.md)，落实真实宽度约束、Text 行模式、TextScaler、有界字号能力缺口及正文行数继承检查。

按[布局与空间](../../app-asset-workflow/references/interface-intent.md#layout-space)核对实际 Widget 父子、约束、滚动与命中，并在适用 Widget 测试或运行证据中覆盖长文、大字、键盘和焦点变化；测试结果与用户视觉确认分别记录。

每个页面只维护一个 `docs/design/pages/<page-name>/layout-spec.yaml`。以 `phase: sketch` 表达语义结构与关系证据，不要求草图画面；仅明确要求 exact 时把同一文件升级为 `phase: fidelity`。`phase` 不是运行时状态或合并信号。

<a id="mode-adaptive-layout-implementation--流程"></a>
#### 流程

1. 从已审页面语义合同复制 [sketch 模板](../../adaptive-layout-implementation/assets/layout-spec-template.yaml)，填写区域、锚点、断点、内容容器、系统避让、滚动 owner、文本增长、`text_behavior.line_break` 角色合同与 `font_sizing` 基准/字号适配、叠层、实现约束、不变量和 `evidence_matrix`。
2. sketch 阶段禁止写 `critical_alignments` 或 `parity_cases`，避免伪造未来证据。运行 `node scripts/validate-layout-spec.js <layout-spec.yaml>` 后才实现 Code Sketch。
3. 在生产 Flutter 骨架中实现并执行实际 Widget 关系测试。文本断行与字号适配测试必须覆盖最长文案与大字号的组合，并按正文、标题/关键文案、控件标签和原子文本分别验证；结构门禁通过后才按风险生成截图，截图不能替代关系测试。
4. 明确要求 exact 且目标已确认时，参考 [fidelity 模板](../../adaptive-layout-implementation/assets/layout-spec-fidelity-template.yaml) 升级同一文件，补充 target↔Flutter `critical_alignments` 与 `parity_cases`；默认可用性模式不强制完整矩阵。
5. 每个 parity case 只绑定一个明确冻结的 viewport/state/orientation/target SHA 和 candidate code SHA；没有冻结目标的视口不得声称 parity。spec 路径 由 Code Sketch Review、任务审阅或 Visual QA 外部记录，禁止写回 spec 造成自引用。
6. 运行适用 validator 和实际 Widget 测量测试；截图由用户检查，未经明确授权不得自动分析。仅 exact 模式要求完整同视口 parity。validator 检查输入规格的字段、关系复算与证据元数据，不运行 Flutter、不证明实际测量或测试发生，也不证明视觉一致；完整执行边界见[布局规格](../../adaptive-layout-implementation/references/layout-spec.md)。

<a id="mode-adaptive-layout-implementation--资源"></a>
#### 资源

- 字段和两阶段规则：[layout-spec.md](../../adaptive-layout-implementation/references/layout-spec.md)
- 执行顺序：[implementation-workflow.md](../../adaptive-layout-implementation/references/implementation-workflow.md)
- Flutter 适配：[flutter-adapter.md](../../adaptive-layout-implementation/references/flutter-adapter.md)
- 测试覆盖：[test-matrix.md](../../adaptive-layout-implementation/references/test-matrix.md)
- 关键对齐门禁：[critical-alignment-gate.md](../../adaptive-layout-implementation/references/critical-alignment-gate.md)

<a id="mode-adaptive-layout-implementation--ui-相对布局约束"></a>
#### UI 相对布局约束

UI 布局与位置统一遵循[公共相对布局规范](../../app-ui-layout/references/relative-layout.md)。本栈父级、锚点、坐标换算及原生组件按技术约束实现；浮层本体与内部 UI 的边界按公共规范验收。
<!-- native-source:adaptive-layout-implementation:end -->


## 项目整理与产物清理

<!-- native-source:flutter-artifact-cleanup:start -->
<a id="mode-flutter-artifact-cleanup"></a>

<a id="mode-flutter-artifact-cleanup--flutter-整理清理原生适配"></a>
### Flutter 整理清理原生适配

> 本规范为 app-creator 仓库新增，Flutter 源仓库没有该整理清理技能；由唯一公共入口 [`app-artifact-cleanup`](../../app-artifact-cleanup/SKILL.md) 按需调用。

先遵循[公共执行协议](../../app-creator-workflow/references/professional-execution.md)，再应用[项目整理与产物清理规范](../../app-artifact-cleanup/references/project-cleanup.md)。公共规则负责分类、引用盘点和清单；此适配规定 Flutter 资源声明、生成文件和打包边界。

<a id="mode-flutter-artifact-cleanup--flutter-资源与构建产物"></a>
#### Flutter 资源与构建产物

- 对照当前 Flutter/Dart SDK、项目采用的代码生成器和所有目标 flavor/channel，检查 `pubspec.yaml` 中 assets、fonts、依赖以及构建脚本/插件自动登记的资源。核对路径大小写、目录级声明和打包生成的资源清单及实际包含情况。
- 追踪 `Image.asset`、`AssetBundle`、`rootBundle`、本地化与生成资源接口的静态引用，也检查通过服务端/配置返回键、`Map`、反射式选择或拼接路径形成的动态资源键。代码中没有字面路径不能证明资源未使用。
- 对图片/atlas检查实际调用点、生成映射 JSON/Dart 文件、导入工具的源图和输出清单。移动或删除必须同时核对映射键和加载 API；不可仅因原图不直接被 `Image.asset` 引用就移除生成输入。
- `build/`、`.dart_tool/` 等目录只在确认可通过目标 SDK、锁定依赖和生成步骤重建后作为候选；保留 `pubspec.lock`、手写/正式 `lib` 与 `assets`、生成器真实输入、平台 Runner 配置、用户数据和发布产物。
- 检查 `flutter gen-l10n`、build_runner或项目脚本声明的生成输出与输入关系。生成文件是否纳入版本控制按当前仓库约定，不能仅因文件头写着 generated 就删除或重写。

完成后运行受影响的资源生成/代码生成、静态检查或项目 Flutter 测试，并对目标 flavor 执行资源包含性构建检查。只有确认路径、动态键与输出映射一致，才报告资源清理通过；未执行目标构建时清楚标记。
<!-- native-source:flutter-artifact-cleanup:end -->


## 项目初始化与基础运行时

<!-- native-source:flutter-project-init:start -->
<a id="mode-flutter-project-init"></a>

<a id="mode-flutter-project-init--flutter-project-init"></a>
### Flutter Project Init

<a id="mode-flutter-project-init--overview"></a>
#### Overview

Initialize the smallest Flutter foundation required by the approved technical design. Dependencies are capability profiles, not a mandatory bundle.

<a id="mode-flutter-project-init--fvm-environment-rule"></a>
#### FVM Environment Rule

Use FVM as the only Flutter and Dart execution environment. Run commands through `fvm flutter` or `fvm dart`.

<a id="mode-flutter-project-init--dependency-profiles"></a>
#### Dependency Profiles

按[插件与技术方案选型](plugin-selection.md)核对已接受的技术设计，再从[依赖能力档](../../flutter-project-init/references/dependency-profiles.md)安装实际需要的项。能力档涵盖核心、路由、网络、数据/API、复杂领域、UI token、存储、平台和服务；逐项记录版本来源、平台配置、实现 owner 与未覆盖证据。候选清单只在能力档维护。

Do not install Riverpod, hooks, Freezed, fpdart, JSON generators, or ScreenUtil merely because initialization runs. Record each enabled item, reason, rejected lighter option, and package risk.

<a id="mode-flutter-project-init--process"></a>
#### Process

1. Read product, UI, technical design, verification-platform scope, and existing project configuration. 初始化时确认并记录屏幕方向：竖屏、横屏或双方向；用户尚未选择时询问，不擅自扩大范围。后续布局、目标图和验证均消费这一选择。
2. Confirm the FVM SDK and run `fvm flutter create` only when project creation is required.
3. Preserve accepted existing structure and dependencies; do not rewrite unrelated configuration.
4. Install only dependencies from approved capability profiles and any separately approved package additions.
5. Set up the app shell, theme, routing, linting, test scaffolding, and code generation only when the selected profiles require them.
6. Generate the project-local `flutter-dev` skill with `node scripts/create_flutter_dev_skill.js`, then adapt its dependency sections to the actual selected profiles.
7. Write `docs/architecture/flutter-init.md` from [references/init-report-template.md](../../flutter-project-init/references/init-report-template.md).

目标包含 Android 或 iOS/iPadOS 时，按[系统启动屏规范](../../app-domain-toolkit/references/system-launch-screen.md#任务安排与完成条件)安排原生配置与随包资源、首个稳定帧衔接、适用工程验证及用户人工显示检查。Android 启动主题和 iOS 原生 launch screen 由平台工程维护，Flutter Widget 不能替代；优先现有或官方现成能力，生成工具与手工配置不重复维护。沿用实际技术设计、资源路径和验证记录，不增加工作项字段或视觉阶段门。

<a id="mode-flutter-project-init--verification"></a>
#### Verification

Run only applicable generation plus the project-native baseline:

```bash
fvm dart run build_runner build --delete-conflicting-outputs
fvm flutter analyze
fvm flutter test
```

After shared foundations are usable, run the representative startup, routing, and enabled-plugin smoke defined in `docs/architecture/verification-platforms.md`. This is early evidence, not full platform verification, and must not automatically start physical-device acceptance.

<a id="mode-flutter-project-init--gate"></a>
#### Gate

Do not finish initialization until FVM commands work, selected dependencies match documented capability needs, the project-local skill reflects actual packages, baseline checks pass, and the representative foundation smoke is executed or explicitly blocked with evidence.
<!-- native-source:flutter-project-init:end -->


## 界面代码草图

<!-- native-source:flutter-code-sketch:start -->
<a id="mode-flutter-code-sketch"></a>

<a id="mode-flutter-code-sketch--flutter-code-sketch"></a>
### Flutter Code Sketch

仅在按风险选择 Code Sketch 时，在生产 Flutter 骨架中实现中性、可测试的页面结构；直接实现的功能无需草图。此 skill 只负责草图实现、结构证据和独立审阅；`adaptive-layout-implementation` 统一定义 `layout-spec.yaml`、断点和验证规则。

<a id="mode-flutter-code-sketch--前置条件"></a>
#### 前置条件

1. 先完成工程与进程 preflight，确认现有验证命令。新项目须先完成技术设计、Flutter 初始化、模块范围和任务简报；既有项目只读复用现状。
2. 要求 UX/UI Lead 提供页面语义合同、状态、交互、响应式边界，并按 [Code Sketch Level](../../flutter-code-sketch/references/code-sketch-level-standard.md) 选择 Full、Lightweight 或 Reuse。UX/UI Lead 不写页面代码。
3. 从 `adaptive-layout-implementation/assets/layout-spec-template.yaml` 创建项目唯一的页面 `layout-spec.yaml`，保持 `phase: sketch`，通过统一 validator 后再编码。

<a id="mode-flutter-code-sketch--实现-code-sketch"></a>
#### 实现 Code Sketch

1. 由 Flutter Engineer 担任 Code Sketch Agent，在生产路由、状态模型和页面骨架中实现；禁止建立一次性重复页面。
2. 使用中性色、基础排版和简单占位内容表达层级、状态、导航、交互、滚动 owner、断点与系统避让；不要提前锁定最终几何、装饰或品牌材质。
3. 为稳定语义节点添加 Flutter key，并编写 Widget/关系测试覆盖合同不变量、断点边界、文本增长、滚动和系统避让。
4. 先运行 analyze 与 Widget/关系测试。结构门禁通过后才生成确定性截图；Lightweight 仅在风险要求时截图，Reuse 只有结构事实变化才完整重审。
5. 仅当导航、键盘、SafeArea、系统栏或插件行为必须运行时验证时，复用已健康的 runtime 实例；没有可复用实例才启动服务。真机验收必须获得用户明确授权。

<a id="mode-flutter-code-sketch--组织独立审阅"></a>
#### 组织独立审阅

1. 固定当前工作树 diff、`phase: sketch` 的 layout-spec、结构测试输出和截图路径，并登记 `snapshot-id`；由任务审阅记录 spec 路径，禁止把 spec 自身 SHA 写回 spec。
2. 派发与 producer 不同的只读 Code Sketch Reviewer，按 [审阅 rubric](../../flutter-code-sketch/references/code-sketch-review-rubric.md) 检查语义、状态、导航、滚动、断点、无障碍和系统避让。
3. 低保真截图供用户查看，正式源与关系测试提供结构事实；草图不约束已选设计的高保真几何。进入正式设计阶段后，草图 Golden 必须失效或被真实目标证据替换。
4. 审阅不通过时回到同一生产骨架修复并重新计算 snapshot；不得由 producer 自审放行。

<a id="mode-flutter-code-sketch--高保真交接"></a>
#### 高保真交接

V1 确认页面语义，V2 按用户确认的主稿提取组件并推理布局，V3 验证原生宿主，V4 用户验收。
2. 将冻结目标与已审语义合同及 sketch layout-spec 回对。若范围、状态、导航语义、滚动 owner、断点、无障碍或 data/UI/asset ownership 改变，回到语义/草图阶段更新并重审，不得静默继续。
3. 从已确认原图对应的真实 Figma 重建节点完成必要资产和布局交接后，在同一 Flutter 骨架上实现；已表达内容不重画或重复批准。仅明确要求 exact 时将同一 `layout-spec.yaml` 升级为 `phase: fidelity`，禁止用 `Stack/Positioned` 覆盖旧草图凑像素。
4. 最终通过实际 Widget 关系和功能验证，由用户检查截图；仅明确要求 exact 时执行 fidelity validator 和完整同视口 parity。validator 只证明规格结构与元数据，不证明实际视觉一致。

<a id="mode-flutter-code-sketch--输出"></a>
#### 输出

- 页面语义合同与 Code Sketch Level 决策。
- `phase: sketch` 的同一个 `layout-spec.yaml` 及 validator 结果。
- 生产 Flutter 骨架、Widget/关系测试与风险选择的截图证据。
- 独立 Code Sketch Review：snapshot-id/diff、spec 路径、截图路径、结论与未决项。

<a id="mode-flutter-code-sketch--ui-相对布局约束"></a>
#### UI 相对布局约束

UI 布局与位置统一遵循[公共相对布局规范](../../app-ui-layout/references/relative-layout.md)。本栈父级、锚点、坐标换算及原生组件按技术约束实现；浮层本体与内部 UI 的边界按公共规范验收。
<!-- native-source:flutter-code-sketch:end -->


## 视觉素材生产

<!-- native-source:flutter-asset-atlas:start -->
<a id="mode-flutter-asset-atlas"></a>

<a id="mode-flutter-asset-atlas--flutter-asset-atlas"></a>
### Flutter Asset Atlas

按[Figma App 设计流程](../../app-ui-layout/references/figma-app-design.md)由用户确认原效果图并授权忠实重建可编辑稿后，依据 [bitmap decomposition standard](../../flutter-asset-atlas/references/bitmap-decomposition-standard.md) 和[设计还原合同](../../flutter-domain-contracts/references/design-reconstruction.md)完成逐项覆盖及生产交接。直接以真实 Figma 节点、状态、结构和可从节点导出的边界定位元素，关联唯一设计项、真实组件或素材及消费者；稿内明确的信息不重复绘图或审批。抽象 Widget 树不能代替设计项覆盖。未经授权不自动分析截图，缺少关键事实时定向补齐，不将估计标为已确认目标。

<a id="mode-flutter-asset-atlas--流程"></a>
#### 流程

1. 验证冻结目标路径、candidate ID、用户确认、全局方向和页面决策。
2. Asset planning agent 只读执行 ownership-first decomposition、全视觉覆盖审计与现有品牌/应用/共享资产复用检查。运行时 data 只记录 renderer、placeholder、loading 和 fallback。
3. 逐项比较原生、独立图片、共享素材和动态内容；全原生或只需头像等结论必须由每项分析支持，文字及控件也不能一律切图。无 bitmap 时仍完成所有原生设计项的拆解、规格和确认。
4. 复用组件或素材须以当前目标核对其结构、样式与状态；仅换 Theme、颜色或沿用默认控件不足以证明还原。原生项声明设计元素、尺寸、间距、字体、颜色、边框、形状、状态、实现源码及当前验证依据；不要求为原生文本或按钮制作图片。
5. 按需填写 [asset manifest](../../flutter-asset-atlas/references/asset-manifest-template.md) 与设计还原合同；直接引用已选 Figma 节点和已表达的边界与关系，不强制重新画图或重复批准。V2 制定规格，实际素材在 V2 取得、制作和导入。
6. 确认后由生产执行者只处理获批设计项：依次选择 reuse、adapt、variant、new generation、atlas、或经明确批准的 target extraction。根据当前目标和消费规则声明资源密度与输出尺寸，不以固定密度取代逐项规格。
7. 需要透明合成时优先原生透明输出；否则记录 mask/removal 方法，清理 alpha、matte、color spill，保留 shadow/glow/translucency，并在 checkerboard、亮/暗和实际背景检查。
8. 图片按适用性记录源图位置、源帧或有效范围、独立/共享身份及消费者、输出与逻辑尺寸和密度、背景、透明边距、边缘、切片或帧序；V2 记录实际来源、许可、正式路径、导入验证与适用的 loading/error fallback。测量、估计、适配和用户批准的变更分别标明。
9. 对照已选 Figma 节点、冻结快照和 manifest 核对覆盖；缺失映射或边界时定向补齐，现有明确节点无需重画编号图或重复批准。实质改变已选视觉目标或交互方案才重新确认；截图默认交用户人工检查。

<a id="mode-flutter-asset-atlas--门禁"></a>
#### 门禁

用户确认效果图、授权忠实重建并完成结构及规格交接后才进入正式素材制作；稿内已表达的拆解和布局不重复审批。不得从代表性 runtime data 生产像素，不得把页面截图作为默认生产资产。设计项覆盖缺失、素材来源或许可不清、透明边缘损坏、尺寸不符或当前还原依据缺失时阻断受影响阶段。代表样本确认不代表整页通过，单项替换只改变相应项；V2 正式资源和 V3 完整组合仍分别验收。上游缺失或偏离时 RETURN 至最早受影响阶段，保留历史并作废下游引用。
<!-- native-source:flutter-asset-atlas:end -->

<!-- native-source:flutter-hifi-mockup:start -->
<a id="mode-flutter-hifi-mockup"></a>

<a id="mode-flutter-hifi-mockup--flutter-high-fidelity-mockup"></a>
### Flutter High-Fidelity Mockup

正式实现的 V1 确认功能、状态、进度和页面语义方案；按需使用静态布局线框和正式工程功能用例。仅设计提案不先建设运行工程。V2 按[Figma App 设计流程](../../app-ui-layout/references/figma-app-design.md)先取得完整模块效果图，再按授权忠实重建可编辑设计，保留业务事实、必要功能、无障碍、平台能力及用户明确锁定的品牌约束；未锁定的布局、层级、字体、配色和组件形态可自主探索。既有代码用于理解功能与实现条件，只有用户明确要求忠实还原时才以现有页面作为主要视觉依据。

<a id="mode-flutter-hifi-mockup--输入"></a>
#### 输入

- 目标用户、主要任务、真实文案、关键状态、页面范围和平台能力；正式实现另需相关 V1 功能证据。
- 已明确锁定的业务、无障碍、平台及品牌约束与可探索空间；仅采用草图路线时提供相应审阅结果。
- 项目实际页面与组件作为功能和工程条件参考，不自动限定新设计。

<a id="mode-flutter-hifi-mockup--流程"></a>
#### 流程

1. 读取输入和真实约束，围绕目标用户与主要任务组织内容，无需额外批准文字模板。只有实质改变范围或交互时才重新确认。
2. 首次定调或实质改版，按[阶段 4 App 图片路线](../../app-workflow-control/references/stage4-style-review.md#app-style-sketches)为同一真实任务、内容、状态和视口制作三张独立的完整代表页。保留必要文字、主操作与状态反馈，按已确认的方向探索布局、字体、配色、光影、氛围和控件形态。选稿后在专项卡比较三套 UI，再以获选 UI 原图为主参考独立确认[公共 UI 规范](../../app-workflow-control/references/global-ui-standards.md)，最后确认合成稿。局部增量复用有效方向，生图或重建工具不可用／额度不足时如实记录阻塞，不用其他产物冒充完成。
3. 用真实可编辑文字、组件、实例、矢量、自动布局及实际绑定变量构成界面，确认字体可用与平台替代；重复项组件化并按职责命名。插画、照片、角色等独立素材按需制作或复用，不把整页图片当作可编辑设计。
4. 正式模块依据 V1 方案独立出稿，V2.1 由用户整卡确认推荐稿，按授权重建后核对节点、交付链接及预览，不重复确认同稿。截图由用户检查，代理不自动分析截图或代写视觉 PASS。
5. 冻结真实 fileKey、nodeId、状态、视口及对应预览快照和摘要；从所选节点直接提取结构、布局、组件、样式与适配。已表达清楚的信息不重画草图、拆解图或布局图，也不重复批准；缺失部分定向补齐。
6. V2 声明必要实现及图片生产规格，按需制作独立素材并接入真实组件；代表组件先试接，再分批扩展，按需登记素材来源与消费者。正式实现继续验证 V1 功能、状态、导航、滚动和无障碍。
7. 在正式 Flutter 工程完成组件与用户交互并对照所选设计；仅明确要求 exact 时执行完整 fidelity parity。提交当前运行组合及目标条件，由用户人工检查视觉效果；工具成功、截图或测试通过均不等于视觉验收。

<a id="mode-flutter-hifi-mockup--禁止"></a>
#### 禁止

不得把低保真截图当最终几何蓝图；不得把未实际验证的功能声称为通过；未选候选可以保留真实节点和预览以供比较，但用户明确确认前不能冒充已选目标；不得在合同回对失败时继续正式素材或实现，也不复制资产 ownership／覆盖明细形成第二份权威。
<!-- native-source:flutter-hifi-mockup:end -->


## 开发编排与实施交接

<!-- native-source:flutter-implementation-plan:start -->
<a id="mode-flutter-implementation-plan"></a>

<a id="mode-flutter-implementation-plan--flutter-implementation-plan"></a>
### Flutter Implementation Plan

把已接受的产品、设计和技术事实压缩成可实施的模块顺序与任务。风险、拓扑和工件规则分别由[风险分级](../../flutter-subagent-delivery/references/task-risk-tiers.md)、[审核漏斗](../../flutter-quality-review/references/review-funnel.md)和[工件矩阵](../../flutter-app-orchestrator/references/artifacts.md)维护。

<a id="mode-flutter-implementation-plan--输入"></a>
#### 输入

- 已接受的产品 brief、UI spec、技术设计和模块边界。
- 页面语义合同；有自适应页面时使用 `adaptive-layout-implementation` 的 `layout-spec.yaml`。
- 现有项目结构、依赖、跨模块契约和平台验证范围。

<a id="mode-flutter-implementation-plan--规划规则"></a>
#### 规划规则

1. 以产品责任、路由/数据 ownership、业务流等级和页面交互顺序划分模块；跨模块先建立契约。
2. 一个任务只交付一个垂直切片或隔离基础；模块进入可实施状态时再细化函数、状态、验收路径和 brief。
3. 普通单代理按[三项最小约定](../../app-creator-workflow/references/output-files.md#每项任务的最小约定)明确目标与结果、涉及写入／输出时的路径、完成条件与验证方式；当前代理默认负责。正式委派使用[八字段任务契约](../../flutter-implementation-plan/references/task-brief-template.md)及公共完整任务包；只有跨角色、高风险持久上下文或用户要求时才按需创建 Markdown brief。
4. 默认当前分支的 checkout、单写者、顺序执行。其他分支、worktree、提交、PR 或并行写入仅在用户明确授权后规划，且写范围必须互斥。
5. 只列出实际需要的实现角色和 F2 通道；不要预先组装全团队。UI 任务按需包含 layout-spec、关系测试和截图/golden 证据。
6. 任务验证区分 F0 命令、共享基础烟测、关键业务流主目标烟测和最终平台矩阵；不能把局部证据写成全平台通过。

<a id="mode-flutter-implementation-plan--输出"></a>
#### 输出

仅在当前范围及实际工具合同需要时选择或复用以下计划，不为普通单代理任务机械创建完整目录或占位文件：

- `docs/plans/module-map.md`
- `docs/plans/modules/<module-name>-scope.md`
- `docs/plans/implementation-plan.md`
- 条件性 `docs/tasks/<task-id>/brief.md`

使用本目录的 module map、module scope、implementation plan 和 task brief 模板；不创建占位工件或运行时状态。

<a id="mode-flutter-implementation-plan--gate"></a>
#### Gate

缺少目标、适用写入范围、验收条件或验证方式且无法继续时返回 `NEEDS_CONTEXT`；工具及领域合同要求的事实和命令仍须提供。正式审核前按实际影响推荐测试等级并自动执行适用验证，缺少所需真实 F0 证据不能冒充通过；T0 只检查本次改动。物理真机、发布和外部写入不自动发生。
<!-- native-source:flutter-implementation-plan:end -->

<!-- native-source:flutter-subagent-delivery:start -->
<a id="mode-flutter-subagent-delivery"></a>

<a id="mode-flutter-subagent-delivery--flutter-subagent-delivery"></a>
### Flutter Subagent Delivery

本 skill 只处理用户明确授权的并行可写任务或 worktree。普通任务默认由当前分支 checkout 中的一个写入者顺序完成，风险等级不改变拓扑。

<a id="mode-flutter-subagent-delivery--交接"></a>
#### 交接

1. 先读[风险分级](../../flutter-subagent-delivery/references/task-risk-tiers.md)和[八字段任务契约](../../flutter-implementation-plan/references/task-brief-template.md)。
2. [公共委派与独立审核约定](../../app-creator-workflow/references/professional-conventions.md#delegation-and-review)
3. 只有跨角色交接或用户要求时才创建 Markdown brief；不创建 YAML/JSON 状态、租约或自动化状态机。

<a id="mode-flutter-subagent-delivery--执行与审核"></a>
#### 执行与审核

1. 每个写入者只接收一个范围，依赖、路由、主题、生成文件、共享状态、迁移和单页 spec 保持单写者串行。
2. 获得测试等级授权后先实际执行 F0，再按[审核漏斗](../../flutter-quality-review/references/review-funnel.md)进行 F1/F2/F3。
3. [公共委派与独立审核约定](../../app-creator-workflow/references/professional-conventions.md#delegation-and-review)普通审核以 snapshot 绑定，不强制提交。
4. [公共质量证据与返修复验约定](../../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)

<a id="mode-flutter-subagent-delivery--集成边界"></a>
#### 集成边界

分支、提交、PR、合并、worktree 清理、发布和任何外部写入都必须另有明确授权；Markdown 不驱动这些动作。早期烟测只能证明命名覆盖，完整平台矩阵由最终集成/发布承担，真机验收需单独授权。
<!-- native-source:flutter-subagent-delivery:end -->
