---
name: app-architecture
description: "把已确认的产品需求转成模块边界、数据流、依赖关系、技术决策和可并行实施的交接包。"
---

# 技术架构与模块设计

Cocos 按 `app-stack-cocos/references/resource-policy.md` 先定加载方式。

按岗位选读[多人游戏工程师](references/roles/multiplayer_engineer.md)。

按实际平台核对[渠道接入](../app-release/references/channel-platform-integration.md)与[SDK 初始化](../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)，明确调用者和失败回退。

游戏大场景或复杂 App 流程按[分批生产](../app-domain-toolkit/references/incremental-production.md)确定场景／页面正式源、状态权威、真实对象依赖和每批验证路径；独立所有权可并行，共享场景、路由及配置保持单写者。

游戏需求涉及多人会话、跨客户端状态同步或断线恢复时，按 [C05 会话状态权威](references/game-multiplayer.md#session-state-authority)逐类交接写入权、预测与纠偏、消息顺序、恢复及实际多端验证，再按目标技术栈落地。符合当前委派条件且宿主提供 `multiplayer_engineer` 时，可将限定范围内的多人模块交给该角色；否则由现有执行者按同一流程完成。主代理协调共享接口及唯一写者。

把已确认需求组织成可维护、可测试、可逐步交付的模块设计，并让架构决策能够追溯到需求和风险。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、格式及授权边界。

## 输入

- 已确认的需求和验收条件；当前仓库、依赖与运行入口；平台、性能、隐私和上线约束；需要保留或迁移的旧数据与接口。

## 共用操作步骤

1. 按本次范围读取工程结构、版本、运行／构建入口与已有约定，依照[增量变化影响](../app-creator-workflow/references/professional-conventions.md#incremental-change-impact)追踪受影响依赖和确定重验范围；复用已有说明，只有需要图示才能清楚交接时再补图，不为局部任务重画全项目架构。
   阶段 3 按[方案取舍与依赖](references/task-details.md#方案取舍与依赖)生成候选，正文按推荐路线起草，直接送技术方案卡，在「技术路线」页选择并整卡确认。
2. 按 [C03 模块边界与职责归属](../app-creator-workflow/references/professional-conventions.md#module-responsibility-boundary)沿需求路径逐项确定业务决定和权威状态的所有者，写明各模块的职责与非目标、公开接口、依赖方向和失败恢复责任。
   选取实际调用方和一条代表性正常／失败路径，逐步核对调用方必须了解的参数、不变量、顺序、错误与恢复。按 [C02 公共模块抽取条件](../app-creator-workflow/references/professional-conventions.md#shared-module-extraction)核实多个调用方的稳定复用需求或独立的运行职责，优先由合适的现有模块承接。分别记录共享规则、状态归属和验证入口。
   按 [C04 实例差异判定](../app-creator-workflow/references/readable-functional-prototype.md#instance-variation)识别可复用机制、正式配置／业务数据与独立制作源，明确实际加载、组件装配和状态写者。按已确认的操作范围区分制作期复用、运行时切换和用户自由组合，不按设计稿实例重复实现规则或预建通用框架。
   涉及可见内容时，同时按[显示结构约定](../app-domain-toolkit/references/reference-domain-display-ownership.md#公共显示结构约定)规划实际显示树，明确导航宿主、内容槽、页面/世界、常驻 UI、瞬态层及组件的挂载、输入和生命周期；分别交付代码组织与显示组织，沿用当前栈原生结构和已有合同。
3. 沿主要用户流程或游戏事件追踪数据产生、校验、存储、观察、生命周期与恢复责任；具体数据流约定见[架构模块契约](../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)。
4. 核对所选路径的现有能力与候选依赖，记录变更成本、验证依据和撤销条件。

5. 按[协作与交接](../app-creator-workflow/references/handoffs.md)为并行实施拆出有序交接包，明确文件/对象所有权、接口冻结点、先决任务、可独立验证的结果及集成责任。
   客户端需要弹窗或 Toast 时，按[弹窗公共设计方案](../app-domain-toolkit/references/reference-domain-display-ownership.md#弹窗公共设计方案)安排“全局视觉设计稿冻结 → 所需弹窗公共方案 → Toast 方案 → 各自实现与验收 → 业务接入”。提前提供最小宿主并验证相关功能 V1，确定公共外壳、内容槽、统一接口及组件与资源的唯一所有者；设计方案明确后各自满足阶段条件即可并行实现，其他宿主按实际接入范围验证组合。早期业务功能实施及 V1 不等待公共显示层的视觉交付。
6. 按[架构模块契约](../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)检查实际改动中的退化，阻碍交付时做必要局部重构，并按[质量证据与返修复验](../app-creator-workflow/references/professional-conventions.md#quality-evidence-and-retests)先用行为测试保护现有公开行为、补充永久回归。设计覆盖关键边界的测试与演进方案；涉及数据格式变更时列出备份、升级、回滚和旧数据处置步骤。

## 关键边界

- 涉及性能预算或资源策略时，按 [C08 性能目标与停止条件](../app-domain-toolkit/references/performance-optimization.md#performance-budget-decision)在现有方案中明确目标平台、关键流程与负载、预算来源、测量基线、负责人、不可牺牲条件和停止依据。没有预算时列出待定指标和基线采集安排。以瓶颈证据决定缓存、池化、预取或合批等机制，说明时间、内存、加载粒度与维护成本，不默认加入整套优化设施或自拟统一阈值。
- 涉及 SDK 或平台导出时核对[渠道与依赖约束](references/task-details.md#渠道与依赖约束)，隔离初始化与业务调用，明确渠道选择及测试替身。

- 架构图必须反映真实仓库和目标栈，不凭空引入框架、服务或新依赖。
- 平台/API细节和资源生命周期由当前栈原生适配补齐；未经授权不得修改公共配置或执行迁移写入。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付本次架构结论、涉及修改的路径和验证方式，沿用现有方案；接口／依赖变化时更新对应契约，并按[当前项目知识](../app-creator-workflow/references/professional-conventions.md#current-project-knowledge)更新相关事实及交接入口。实际迁移或正式委派时再提供相应恢复方案或完整任务包，不为小范围分析创建全套图表和文档。模块／数据所有权仍是必要技术事实，不等于每项任务都要另填负责人。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-architecture [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。

Android/iOS 游戏工程实际选用 Firebase Analytics、Firebase Crashlytics、AppsFlyer 或 AdMob／MAX 时，使用[按引擎的移动 SDK 复用](../app-domain-toolkit/references/mobile-sdk-integration.md)，在架构中记录实际依赖、唯一入口与各 SDK 独立状态，不重新编写厂商封装；未选广告时不强制选择聚合。
