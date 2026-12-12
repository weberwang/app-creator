# 技术架构与模块设计专项说明

## 渠道与依赖约束

- 第三方 SDK 的文件职责遵循[独立管理与初始化规范](../../app-domain-toolkit/references/reference-architecture-sdk-initialization.md)及其中的隐私流程解耦约束，技术栈资料仅补充入口路径和原生要求。
- 已选渠道先按[SDK 分类与集中选择](../../app-release/references/channel-sdk-selection.md)核对必接条件、用户确认的可选项及其真实依赖；有待选项时先规划可独立工作的架构，等待完整选择后在现有 TDD 冻结各引擎／语言的复用映射、材料前置和统一接入范围。AdMob／MAX 的顶层互斥及 Firebase Analytics、Crashlytics、AppsFlyer 的不同用途分别记录，不将默认关闭视为用户拒绝或替用户选择。
- 已选渠道按[导出方案与运行时平台选择](../../app-release/references/channel-platform-integration.md#导出方案与运行时平台选择)确定同包支持范围或必要独立导出，由唯一入口识别宿主并按需加载对应 SDK；再按[SDK 边界](../../app-release/references/channel-platform-integration.md#能力适配与-sdk-边界)明确独立适配器、配置隔离与服务端可信边界。平台 SDK 与 MAX 原生方案按实际能力选择，微信内 H5 与微信小游戏分别处理。TapTap 管理端 CLI 与客户端 SDK 分开，管理凭据不进入客户端，CLI 操作不新增运行时适配器。
- 按[引擎接口与渠道实现](../../app-release/references/channel-platform-integration.md#按引擎定义接口与渠道实现)分别定义当前引擎的统一能力接口，每个已选渠道使用独立文件实现；业务只依赖能力接口，唯一装配入口根据实际运行平台选择并注入对应实现。TDD 明确接口、各渠道实现、SDK 管理文件与选择入口的真实路径，禁止将多个渠道 API 堆进同一文件或在业务中散布渠道判断。
- 微信小游戏、CrazyGames 和已支持的 TapTap 路线复用工作流已维护的具名、强类型渠道专属实现，不把通用 API 转发当作具体实现；网络、文件、音频、渲染、输入及设备等基础接口仍归引擎。TapTap 按[语言与宿主](../../app-release/references/taptap-runtime-integration.md#宿主与语言路线)定义 C#、小游戏 TypeScript 与 Node.js 协议边界，交易、账号、奖励及回调持久幂等归真实业务服务。按覆盖清单区分本栈已实现方法、官方不支持项和版本待核实项。
- YouTube Playables 的 Cocos、Phaser 和 Three.js Web 产物通过本引擎渠道选择器复用 TypeScript 实现。由装配入口将 Playables 暂停、恢复和静音接入实际引擎控制。Unity WebGL 和 Flutter Web 按对应官方桥接接线。[Playables SDK 复用](../../app-release/references/channel-sdk-reuse.md#youtube-playables)

## 方案取舍与依赖

4. 按 [C01 技术方案选型顺序](../../app-creator-workflow/references/professional-conventions.md#solution-selection)先核对用户指定和既有实现，仅对剩余缺口依次评估官方、成熟社区、自研。结合[架构模块契约](../../app-creator-workflow/references/professional-conventions.md#architecture-module-contracts)比较复杂度、性能、测试性、迁移成本和平台限制，记录来源、适用版本、决策依据、被拒方案、风险与复审条件。自主选择自研时须说明官方和社区方案的具体缺口。
   引擎、SDK 或平台的能力事实影响决定时，核查当前版本的官方文档、源码或规范并附具体来源；区分已核实、待验证与实际运行证据。涉及可并行的独立资料调查时，按宿主协作规则委派研究，结论仍由方案负责人核对并写入既有技术方案。
