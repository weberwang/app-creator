---
name: app-quality-review
description: "基于可复现证据审核功能、视觉、无障碍、性能、平台差异和回归风险并推动问题闭环。"
---

# 质量审核与性能验证

Cocos 按 `app-stack-cocos/references/resource-policy.md` 复查动态依据、真实引用与审计结果，存疑待核实。

阶段 5 按[模块设计完整性](../app-domain-toolkit/references/module-design/design-completeness.md)从原始目标反查遗漏，沿实际机制的影响引用检查显示、数据与下游验收。区分设计提案、程序验证和用户体验结论。

游戏按[专项验证](../app-domain-toolkit/references/game-characteristics.md#qa)安排[内容试玩与复验](../app-domain-toolkit/references/game-content-playtesting.md#playtest)。按原卡和[试玩反馈诊断](../app-experience-review/references/task-details.md#playtest-feedback)定位，区分工程事实、行为、自述和推断。涉及[渠道接入](../app-release/references/channel-platform-integration.md)时分开记录模拟、测试环境及真实平台证据。

大场景及复杂流程按[分批生产与整体收口](../app-domain-toolkit/references/incremental-production.md#批次完成与整体收口)核对本批功能、累计覆盖与正式组合。按冻结路径、状态及步骤报告未验证范围，用户体验另记。

当前目标是 Unity 交付包体时，选读原生模式列出的 `unity-build-size.md`，绑定同一候选的构建报告和交付文件。帧时序问题继续按实际 CPU、GPU 或资源瓶颈验证。

偶发、难复现、跨模块、性能回归或修复后复发且原因不明的问题，按[疑难缺陷诊断](../app-diagnosing-bugs/SKILL.md)建立可区分故障的反馈、定位首次偏离并同条件复验；原因明确的缺陷沿现有修复流程处理。

需要实际运行或试玩时，按[运行验证与试玩执行](references/runtime-validation.md)核对候选与可复用实例，执行受影响路径、采集真实证据，并在成功或异常后释放本任务会话和输入。游戏、App 及无界面服务分别使用实际宿主与检查方式；状态、交互及人工视觉／体验结论分开记录。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、格式及授权边界。

## 输入

- 明确版本与变更范围；验收条件、目标设备/浏览器和性能预算；可复现的运行入口、日志与问题记录。

## 共用操作步骤

游戏音效任务按[试听与返修](../app-audio/references/sfx-production.md#audition)分别核对文件技术检查、真实运行及用户人工听感，覆盖本批适用的单音、连续操作和实际上下文。将变体重复、时序、混音和生命周期问题关联现有 QA 用例及局部修订；解码、采样峰值或 RMS 通过不能代替听感和平台播放结论。

非游戏客户端按[App 音频工作流](../app-domain-toolkit/references/app-audio.md)只检查本批已启用的用途：提示的重复与静音、内容播放的进度／切页／中断、录音或语音的取消与结果归属，以及适用的平台通知。文件技术、实际行为和用户人工听感分别记录；不强制无音频 App 制作素材，也不把未验证的权限、后台或原生运行能力标为通过。

按游戏[玩家视角](../app-domain-toolkit/references/game-characteristics.md#player-review)推演创意和循环，记录问题、依据和假设。实现前跟进，V1 起真人试玩。设计和终验做[文字必要性审查](../app-domain-toolkit/references/ui-game-copy.md#检查与返修)。

完整游戏或核心体验重做按[正式内容试玩](../app-domain-toolkit/references/complete-game-experience.md#formal-content-playtest)在 V3 检查代表内容，阶段 6 验证高风险衔接，阶段 7 按[七项验收](../app-workflow-control/references/game-final-acceptance.md)核对同一候选的连续与压力路径、真实参与者观察。沿用证据，分报工程、体验、人工显示和缺口。局部复验受影响路径。

V1 按[完整灰盒](../app-workflow-control/references/game-graybox.md)从正常入口实测首版全部机制与联动，适用项 100%，缺口补齐复验。

关卡与场景完成功能验证后、交用户确认前，按[方案单次审查](../app-domain-toolkit/references/game-design-exploration.md#review)核对玩法、尺度、镜头、3D 空间验证及 2D 布局。V2 前核实本版玩法、场景和新增关卡的灰盒覆盖及工坊试玩确认或明确跳过授权，含玩法 UI 和纯数据扩关。合并同稿审查，改后定向复验失败项和变化范围。模型接入后复验受影响功能与显示，概念图和代理审查不能代替运行证据。

当前视觉设计稿完成后，按[单次用户视角审查](../app-asset-workflow/references/art-review.md#当前设计稿的单次用户视角审查)核对需求、可编辑节点和可测结构事实；设计稿截图与运行截图默认由用户检查，未获明确授权不得自动分析或代写视觉 PASS。已有这轮记录时沿用，不借换代理或修改版本重开；后续工程验证及人工显示确认分别记录。

按[测试选择与复验](references/task-details.md#测试选择与复验)从改动追踪到消费者，优先跑能暴露最高风险的公开行为。将每项风险对应到输入、断言和证据；失败后保留同条件复现与修复前后结果，再扩展到共享依赖。

按[盈利回归案例](../app-creator-workflow/references/domain-production.md#模块验收与相邻影响)验证恢复，最终集成核对采用项与跨页体验。

## 关键边界

涉及渠道 SDK、商店材料、清理、文件交付或候选包时按[渠道和候选审核](references/task-details.md#渠道和候选审核)核对。显示检查只适用于实际客户端。

按[专项质量检查](references/task-details.md#专项质量检查)选用启动、弹窗、文本、布局、依赖、多人状态、SDK 和隐私检查。真机及外部写入需明确授权，截图交用户人工验收。分别报告工程结论、人工结论和未覆盖范围。

## 交付

已选 TapTap 时，另按[运行时能力完成条件](../app-release/references/taptap-runtime-integration.md#能力选择与完成条件)与[材料和政策](../app-release/references/taptap-materials-policy.md)核对本语言的真实覆盖、服务开通、回调安全、交易／奖励幂等和法定限制，分别报告模拟、官方依赖编译和真实宿主证据；不以存在封装或 CLI 成功推断业务通过。

- 涉及加载显示时按[任务拆解与交接](../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)核对服务、设计、素材、正式接入及验证的真实交付，按适用范围覆盖消费入口和宿主；跨角色交接时核对责任及相关依赖。加载逻辑或资源导入通过而正式视图缺失时列为交付缺口，人工显示确认缺失时保留待确认，不合并为整项完成。
- 按[当前项目知识](../app-creator-workflow/references/professional-conventions.md#current-project-knowledge)核对受影响的现行说明与接手入口，引用历史证据但不将其当作当前验证结论。
- 普通审查按[精简交付](../app-creator-workflow/references/output-files.md#精简交付)反馈结论及必要缺口，快照、复现、性能及复验细节引用已有证据，不重复输出测试矩阵或另写审查报告；不为审查创建网页或启动服务。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-quality-review [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
