---
name: app-architecture
description: "把已确认的产品需求转成模块边界、数据流、依赖关系、技术决策和可并行实施的交接包。"
---

# 技术架构与模块设计

游戏大场景或复杂 App 流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)确定场景／页面正式源、状态权威、真实对象依赖和每批验证路径；独立所有权可并行，共享场景、路由及配置保持单写者。

游戏需求涉及多人会话、跨客户端状态同步或断线恢复时，按 [C05 会话状态权威](references/game-multiplayer.md#session-state-authority)逐类交接写入权、预测与纠偏、消息顺序、恢复及实际多端验证，再按目标技术栈落地。符合当前委派条件且宿主提供 `multiplayer_engineer` 时，可将限定范围内的多人模块交给该角色；否则由现有执行者按同一流程完成。主代理协调共享接口及唯一写者。

把已确认需求组织成可维护、可测试、可逐步交付的模块设计，并让架构决策能够追溯到需求和风险。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。以下共用步骤不能跳过所选原生适配规定的操作顺序、资源格式与平台边界；必要的用户确认按协议执行。

## 输入

- 已确认的需求和验收条件；当前仓库、依赖与运行入口；平台、性能、隐私和上线约束；需要保留或迁移的旧数据与接口。

## 共用操作步骤

1. 按本次范围读取工程结构、版本、运行／构建入口与已有约定，依照[增量变化影响](../app-creator-workflow/references/professional-conventions.md#incremental-change-impact)追踪受影响依赖和确定重验范围；复用已有说明，只有需要图示才能清楚交接时再补图，不为局部任务重画全项目架构。
2. 按 [C03 模块边界与职责归属](../app-creator-workflow/references/professional-conventions.md#module-responsibility-boundary)沿需求路径逐项确定业务决定和权威状态的所有者，写明各模块的职责与非目标、公开接口、依赖方向和失败恢复责任。
   选取实际调用方和一条代表性正常／失败路径，逐步核对调用方必须了解的参数、不变量、顺序、错误与恢复。按 [C02 公共模块抽取条件](../app-creator-workflow/references/professional-conventions.md#shared-module-extraction)核实多个调用方的稳定复用需求或独立的运行职责，优先由合适的现有模块承接。分别记录共享规则、状态归属和验证入口。
   按 [C04 实例差异判定](../app-creator-workflow/references/readable-functional-prototype.md#instance-variation)识别可复用机制、正式配置／业务数据与独立制作源，明确实际加载、组件装配和状态写者。按已确认的操作范围区分制作期复用、运行时切换和用户自由组合，不按设计稿实例重复实现规则或预建通用框架。
   涉及可见内容时，同时按[显示结构约定](../app-domain-toolkit/references/reference-domain-display-ownership.md#公共显示结构约定)规划实际显示树，明确导航宿主、内容槽、页面/世界、常驻 UI、瞬态层及组件的挂载、输入和生命周期；分别交付代码组织与显示组织，沿用当前栈原生结构和已有合同。
3. 沿主要用户流程或游戏事件追踪数据产生、校验、存储、观察、生命周期与恢复责任；具体数据流约定见[架构模块契约](../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)。
4. 按 [C01 技术方案选型顺序](../app-creator-workflow/references/professional-conventions.md#solution-selection)先核对用户指定和既有实现，仅对剩余缺口依次评估官方、成熟社区、自研。结合[架构模块契约](../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)比较复杂度、性能、测试性、迁移成本和平台限制，记录来源、适用版本、决策依据、被拒方案、风险与复审条件。自主选择自研时须说明官方和社区方案的具体缺口。
   引擎、SDK 或平台的能力事实影响决定时，核查当前版本的官方文档、源码或规范并附具体来源；区分已核实、待验证与实际运行证据。涉及可并行的独立资料调查时，按宿主协作规则委派研究，结论仍由方案负责人核对并写入既有技术方案。
5. 按[协作与交接](../app-creator-workflow/references/handoffs.md)为并行实施拆出有序交接包，明确文件/对象所有权、接口冻结点、先决任务、可独立验证的结果及集成责任。
   客户端需要弹窗或 Toast 时，按[弹窗公共设计方案](../app-domain-toolkit/references/reference-domain-display-ownership.md#弹窗公共设计方案)安排“全局视觉设计稿冻结 → 所需弹窗公共方案 → Toast 方案 → 各自实现与验收 → 业务接入”。提前提供最小宿主并验证相关功能 V1，确定公共外壳、内容槽、统一接口及组件与资源的唯一所有者；设计方案明确后各自满足阶段条件即可并行实现，其他宿主按实际接入范围验证组合。早期业务功能实施及 V1 不等待公共显示层的视觉交付。
6. 按[架构模块契约](../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)检查实际改动中的退化，阻碍交付时做必要局部重构，并按[质量证据与返修复验](../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)先用行为测试保护现有公开行为、补充永久回归。设计覆盖关键边界的测试与演进方案；涉及数据格式变更时列出备份、升级、回滚和旧数据处置步骤。

## 关键边界

- 涉及性能预算或资源策略时，按 [C08 性能目标与停止条件](../app-domain-toolkit/references/performance-optimization.md#performance-budget-decision)在现有方案中明确目标平台、关键流程与负载、预算来源、测量基线、负责人、不可牺牲条件和停止依据。没有预算时列出待定指标和基线采集安排。以瓶颈证据决定缓存、池化、预取或合批等机制，说明时间、内存、加载粒度与维护成本，不默认加入整套优化设施或自拟统一阈值。
- 第三方 SDK 的文件职责遵循[独立管理与初始化规范](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)及其中的隐私流程解耦约束，技术栈资料仅补充入口路径和原生要求。
- 已选渠道先按[SDK 分类与集中选择](../app-release/references/channel-sdk-selection.md)核对必接条件、用户确认的可选项及其真实依赖；有待选项时先规划可独立工作的架构，等待完整选择后在现有 TDD 冻结各引擎／语言的复用映射、材料前置和统一接入范围。AdMob／MAX 的顶层互斥及 Firebase Analytics、Crashlytics、AppsFlyer 的不同用途分别记录，不将默认关闭视为用户拒绝或替用户选择。
- 已选渠道按[导出方案与运行时平台选择](../app-release/references/channel-platform-integration.md#导出方案与运行时平台选择)确定同包支持范围或必要独立导出，由唯一入口识别宿主并按需加载对应 SDK；再按[SDK 边界](../app-release/references/channel-platform-integration.md#能力适配与-sdk-边界)明确独立适配器、配置隔离与服务端可信边界。平台 SDK 与 MAX 原生方案按实际能力选择，微信内 H5 与微信小游戏分别处理。TapTap 管理端 CLI 与客户端 SDK 分开，管理凭据不进入客户端，CLI 操作不新增运行时适配器。
- 按[引擎接口与渠道实现](../app-release/references/channel-platform-integration.md#按引擎定义接口与渠道实现)分别定义当前引擎的统一能力接口，每个已选渠道使用独立文件实现；业务只依赖能力接口，唯一装配入口根据实际运行平台选择并注入对应实现。TDD 明确接口、各渠道实现、SDK 管理文件与选择入口的真实路径，禁止将多个渠道 API 堆进同一文件或在业务中散布渠道判断。
- 微信小游戏、CrazyGames 和已支持的 TapTap 路线复用工作流已维护的具名、强类型渠道专属实现，不把通用 API 转发当作具体实现；网络、文件、音频、渲染、输入及设备等基础接口仍归引擎。TapTap 按[语言与宿主](../app-release/references/taptap-runtime-integration.md#宿主与语言路线)定义 C#、小游戏 TypeScript 与 Node.js 协议边界，交易、账号、奖励及回调持久幂等归真实业务服务。按覆盖清单区分本栈已实现方法、官方不支持项和版本待核实项。
- YouTube Playables 的 Cocos、Phaser 和 Three.js Web 产物通过本引擎渠道选择器复用 TypeScript 实现。由装配入口将 Playables 暂停、恢复和静音接入实际引擎控制。Unity WebGL 和 Flutter Web 按对应官方桥接接线。[Playables SDK 复用](../app-release/references/channel-sdk-reuse.md#youtube-playables)
- 架构图必须反映真实仓库和目标栈，不凭空引入框架、服务或新依赖。
- 平台/API细节和资源生命周期由当前栈原生适配补齐；未经授权不得修改公共配置或执行迁移写入。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付本次架构结论、涉及修改的路径和验证方式，沿用现有方案；接口／依赖变化时更新对应契约，并按[当前项目知识](../app-creator-workflow/references/professional-conventions.md#current-project-knowledge)更新相关事实及交接入口。实际迁移或正式委派时再提供相应恢复方案或完整任务包，不为小范围分析创建全套图表和文档。模块／数据所有权仍是必要技术事实，不等于每项任务都要另填负责人。

## 当前技术栈的原生流程

先根据仓库实际依赖与项目配置确认当前 `app-stack-*`，再打开同目录的 [native-adapters.json](native-adapters.json)。按 `when` 选择 `mode`，从 `path` 指向的本栈原生手册中定位 `section` 章节，只读取该模式及其明确需要的脚本、模板和校验器；同栈同能力的多个模式在同一本手册内维护。
使用共用读取工具：`node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-architecture [sourceSkill]`。单模式可省略来源，多模式必须指定清单中的 `sourceSkill`；输出所选章节、直接公共依赖及按需资源路径，不递归加载其他模式。维护本技能仓库时将 `.agents/skills/` 换为 `skills/`。
若 manifest 未列当前栈，继续使用该栈 `app-stack-*` 中的原生规范/索引及适用公共流程；这本身不代表能力缺失。仅当已声明并选中的原生手册或模式章节未随安装提供时才报告阻断。公共工作流只在 `sharedWorkflows[].stacks` 包含当前栈时读取；`onDemand: true` 的参考按当前任务选择，读取器仅列出路径。不要加载其他栈模式或臆造接口；栈未确认且会影响实现时先澄清。

Android/iOS 游戏工程实际选用 Firebase Analytics、Firebase Crashlytics、AppsFlyer 或 AdMob／MAX 时，使用[按引擎的移动 SDK 复用](../app-domain-toolkit/references/mobile-sdk-integration.md)，在架构中记录实际依赖、唯一入口与各 SDK 独立状态，不重新编写厂商封装；未选广告时不强制选择聚合。
