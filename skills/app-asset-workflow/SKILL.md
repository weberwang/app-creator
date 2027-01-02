---
name: app-asset-workflow
description: 规划、生成、拆解、修订和导入游戏与应用视觉素材，处理风格选择、系列一致性、技术检查及人工审阅。
---

# 有设计约束的素材生产

Cocos 规划或转换前读 `app-stack-cocos/references/resource-policy.md`。

增改正式显示物体先出设计稿。游戏 V1 灰盒用占位物试错。游戏新稿优先无字引导。

按[公共执行协议](../app-creator-workflow/references/professional-execution.md)执行。查[文案](../app-domain-toolkit/references/ui-copy-principles.md)与[字体](references/font-production.md)，Unity、Cocos、Roblox 遵循[编辑器优先](../app-domain-toolkit/references/editor-display-authoring.md)。

查[生产前提](references/task-details.md#方向与生产前提)与[生图规范](references/image-generation.md)。游戏阶段 4 查[全局美术](references/game-art-direction.md#stage-4-art-flow)。UI 单图、预览、改稿先按[美术与控件规则](references/style-and-production.md#icon-copy-check)校验再委派。`technical_artist` 见[岗位](references/roles/technical_artist.md)与[交接](references/game-technical-art.md)。

## 生产闭环

1. [确认表达、复用与交付](references/task-details.md#表达与设计确认)。
2. V2.1 用户整卡确认主稿和必要差异稿。V2.2 按局部复用或运行变化[拆层](../app-workflow-control/references/visual-target.md#asset-layering)，游戏查[背景拆解](references/background-decomposition.md)。阶段 5 程序只绘纯色底，游戏禁 SaaS 风。

3. **明确资产角色**：游戏图片视觉目标按[多张场景设计稿](references/multi-image-scene-design.md)按组提取结构和布局；3D 世界模型按已确认场景与[生产交接](../app-domain-toolkit/references/game-design-exploration.md#production-handoff)记录制作和替换规格，游戏 UI 保持原有设计、拆解与布局规则。非游戏 App 从 V2 已选 Figma 节点提取原生结构、素材、消费者和状态规格，信息明确时不再机械绘图或重复确认。交互元素不能烘成背景。
   涉及关卡和批量内容时查[内容范围与装配](references/task-details.md#内容范围与装配)。

4. **按风险安排接入验证**：V2 内按[代表性接入与分批协作](#代表性接入与分批协作)验证。游戏沿用已确认视角。3D 世界低风险批次正常制作与导入，高风险批次先验证首件或复用有效证据，再扩展依赖批次。遵守 `image_generator` 委派和工具规则，缺工具记录阻塞，按原路线恢复。SVG 按[还原规范](../app-domain-toolkit/references/svg-single-image-reconstruction.md)完成矢量源和离线转换。付费生成、购买素材或发布须授权。
5. 执行[制作返修与原生导入](references/task-details.md#制作返修与原生导入)，按同一规格返修，重验受影响的消费者。V3 核对实际消费和布局，V4 三图对照验收。

## 代表性接入与分批协作

游戏 V2 前核对[首版完整灰盒](../app-workflow-control/references/game-graybox.md)试玩确认或明确跳过授权，局部不放行。3D 世界 V1 另按风险验证空间，先确认机位稿，V2 模型替换规格交接后按风险试接。游戏图片路线及 UI 在 V2 按组提取结构与布局。非游戏 App 以已选 Figma 稿和必要交接为依据，不重复画图和批准。V1 样本不能替代正式资产或视觉确认。独立提案、宣传图或无工程的素材任务无需建应用骨架。

1. **选适用验证范围**：图片和 UI 按原流程在已有素材／布局规格中选择最可能暴露问题的组件或区域，例如复杂列表项、弹窗或 HUD。3D 世界高风险批次选择首件组合并覆盖本批模型身份，以目标引擎验证接入风险后再扩展；低风险批次正常导入。优先覆盖新的拉伸／切片、文字、交互状态或加载方式，不要求逐素材、逐状态制作样本。复用现有组件与导入方案时核对消费者、尺寸、状态、平台和加载条件，仍有效的事实及验证直接引用；变化部分才补验，旧结果不能冒充当前运行通过。
2. **约定消费接口**：明确真实组件／节点、资源角色及身份、目标尺寸与缩放／切片规则、文字与原生控件责任、必要状态和加载／释放责任；预算沿用已确认约束，不自行设阈值。代码侧负责布局、交互、数据与生命周期，美术侧按规格交付资产；沿用现有任务包、布局与素材清单，不建立第二份接口账本。
3. **在正式工程试接**：复用已有有效机制，在真实原生组件、父子关系和代表性数据下，以少量样本配合占位资源进行受控预览。3D 模型核对尺度、轴向、原点、占地、连接口和稳定身份，以及碰撞／交互代理和实际导入；替换后复验受影响的通行、镜头、遮挡与性能，按[生产交接](../app-domain-toolkit/references/game-design-exploration.md#production-handoff)处理偏差。其他内容按风险检查长文案／字号、状态变化、适用安全区／键盘、代表尺寸、切片／缩放／透明合成、真实导入加载及退出清理；需要性能结论时使用适用原生测量。编辑器项目保存正式可编辑源，不靠启动脚本覆盖布局。不得另写脱离正式工程的演示页，也不把组件试接标成整个对象正式装配或 V3 通过。
4. **先修正再扩展**：保留实际条件、命令／操作、技术结果和剩余风险，实际组合画面在 V4 交用户检查。技术失败、环境受限或缺少必要授权时，暂停依赖该结果的批量扩展，继续不受影响的工作。只返修受影响的资源或实现；确需改变已确认目标、拆解或布局时，按现有 RETURN 与确认规则更新对应范围，不静默改规格。
5. **分批接入与收口**：接口及前置结果明确后，互不冲突的组件代码与素材生产可并行；共享规格、正式场景、原生导入配置和集成点保持单写者及有序交接。同一视觉单位和状态的当前批次将图片与应显示文字一同接入正式场景、页面或组件并保存，以同次原生采集核对文字和图片消费者；代表样本用于方案检查，每批仍需完成正式接入。每批完成即核对实际资源和消费者，沿用第 6 步的技术检查与原生导入，不把首次加载、适配和状态问题集中推迟到 V3。大场景替换后核对本批路径、已实现邻区连接及受影响的动态模板／配置消费者；资源或共享接口变化时仅扩展相关回归，不将旧组合证据直接当作当前通过。样本及单批通过不替代 V3 当前完整组合、跨对象回归和 V4 人工视觉验收。

## 记录与门禁

按[来源与审阅记录](references/task-details.md#来源与审阅记录)绑定[资源来源与消费者](references/asset-provenance.md)，真实用户消息只记录来源，不能由代理伪造批准。透明图按[抠图与验收](references/transparency-rounds.md)处理。

<!-- capability-route:start -->
## 技术栈原生能力路由

按 `app-stack-*` 查 [native-adapters.json](native-adapters.json)。列出当前栈时，按 `when` 选 `mode`，使用 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> <当前能力名> [sourceSkill]` 读取对应章节、直接公共依赖及按需资源路径；多模式必须指定 `sourceSkill`，维护本仓库时将 `.agents/skills/` 换为 `skills/`。
manifest未列当前栈时，继续使用该栈的 `app-stack-*` 规范/索引和适用公共流程，不视为能力缺失；只有已声明且选中的专项文件缺失才报告阻断。不得改读其他栈适配或虚构原生API。公共工作流仅在 manifest 的适用栈包含当前栈时读取。
<!-- capability-route:end -->
