---
name: app-feedback
description: "设计与验证游戏手感、汁水、打击感及应用交互反馈，诊断响应与节奏，调校动效、声音和触觉。"
---

# 游戏与应用汁水设计

按岗位选读[特效师](references/roles/vfx_artist.md)。

按[共用规范](references/interaction-feedback.md)区分输入、确认和结果。V1 [按事件设计](../app-domain-toolkit/references/module-design/common/event-feedback.md)。普通应用沿用业务反馈流程。

游戏手感先查[诊断与时间轴](references/game-feel.md)，按需选[类型组合](references/genre-feedback.md)。对比参数用[调参工作台](references/feedback-tuning.md)，项目内切换看[原生接入](references/native-tuning.md)，分析延迟、重复与帧时间看[实测验证](references/feedback-validation.md)。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、格式及授权边界。

涉及用户可见文案时，先读取[通用文案原则](../app-domain-toolkit/references/ui-copy-principles.md)，再设计反馈中的动作与状态表达。

## 输入

制作游戏声音时向 [app-audio](../app-audio/SKILL.md) 交接事件与参数，按[音效设计](../app-audio/references/sfx-production.md#design)和[情境试听](../app-audio/references/sfx-production.md#audition)验证连续操作。反馈负责同步，音频服务独占播放生命周期；纯声音任务走非视觉流程。

非游戏应用仅按已确认需求接入[应用音频](../app-domain-toolkit/references/app-audio.md)，明确限频、静音、取消与替代线索。录音、播放及语音按业务会话管理，业务状态独立于声音，保留平台通知职责。

- 交互流程和事件列表；目标端及无障碍要求；现有动画/音效/震动资源；输入频率、性能和显示预算。

## 自主判断特效与生产范围

用户只说“增强汁水”“增加打击感”或“优化反馈”时，先检查当前流程、关键事件、现有效果与可复用资源，自行决定添加、调整或删减哪些效果，不要求用户先列特效清单、选择是否生图或指定阶段。按事件语义、产品风格、操作频率、可读性、无障碍与性能预算作出具体选择；在现有任务记录中简述选择依据后继续实施，不把方案说明变成额外确认门。

V1 在模块方案中确定需求、事件、受影响状态、进度、反馈和验收，必要时验证高风险机制。V2 基于全局方向将视觉目标、反馈时序、广告位及适用文案纳入覆盖本模块全部适用状态和进度的设计稿，用户确认后由 V3 拆解。V4 准备资源，V5 实现并验证完整组合。动态观感与手感由人工确认。

V1 草图前按[从功能状态推导反馈](references/interaction-feedback.md#feature-feedback-design)核对用户操作和系统主动变化，补齐会改变判断的持续状态和一次性反馈。再按需选用[常见反馈模式](references/interaction-feedback.md#common-feedback-patterns)，复用公共组件和现有模块记录。

独立制作游戏特效时，特效岗位按本栈交付可编辑粒子、材质或动画资源，标明实际源、触发事件、局部／世界锚点、朝向、时长、停止条件及适用的并发预算。满足当前宿主委派条件且提供 `vfx_artist` 时，交该角色制作特效资源与规格；生图交图片角色，正式运行时事件消费交 `worker`。含逐帧特效时按 [动作与动画流程](../app-animation/SKILL.md)选择本栈特效分类。程序使用明确的事件接入玩法，QA 在正式消费者验证高频触发、对象重用和中断清理，用户确认目标镜头中的可读性与动态效果。

Unity 的程序缓动统一使用 DOTween，动画片段和动作过渡由 Animancer Pro 负责。缩放反馈可复用[原生接入示例](references/native-tuning.md#unity)。

Unity 骨骼动画需要对齐拖尾时，按[骨骼轨迹建议拖尾时段](../unity-game-3d-animation/references/animation-readback.md#用骨骼轨迹建议拖尾时段)交接采样证据和待确认的起止点。

只有目标冲突、规则改变、预算或视觉方向等实质取舍仍未决，或既有阶段要求真实用户确认时才请求用户决定；不重复询问已有授权覆盖的常规实现选择。

## 共用操作步骤

1. 从游戏操作与应用流程列出反馈事件，并分开描述用户意图、系统已收到的即时响应、权威状态或业务操作的最终结果；分别标记成功、拒绝、危险、进度、完成、失败和恢复。
2. 按事件的信息重要性自主挑选最少且足够的视觉、动效、声音、触觉或文本通道，设定相对强度与并发预算，并按上述分流决定设计稿、图片和阶段需求；游戏可用命中、奖励、镜头、连击和输入反馈，应用可用按钮、表单、导航、列表手势、加载、保存、错误恢复与乐观操作。
3. 为重复、并发、相反输入、打断、撤销和重试写明合并、限频、优先级及恢复规则，确保重要信息不被装饰性反馈遮挡，也不把游戏特效强套到普通应用交互。
4. 让反馈忠实反映当前操作结果：异步请求采用稳定的操作身份和既有取消/替换规则，过期完成不得覆盖当前视图展示；业务结果仍由操作所有者按权威逻辑接收，是否取消遵循既有业务契约。进度只表示可观测的实际进展，乐观结果在失败时按产品行为回滚或提供恢复入口。
5. 按场景、组件、路由、暂停和后台生命周期清理瞬态反馈；为减少动态效果、静音、关闭触觉、色觉差异、键盘/辅助技术等场景提供仍能理解状态的替代线索。
6. 在真实尺寸、代表性性能与正常/快速/反向/重复/失败恢复输入下验证事件映射、覆盖关系和可访问性；记录复现步骤与限制，视觉、手感及观感结论由人工检查确认。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- Toast 使用[统一上飘与淡出动画](../app-domain-toolkit/references/ui-copy-principles.md#toast-上飘与淡出动画)，按出现、停留、消失阶段独立播放，消失时上飘 200 个逻辑单位并同步淡出；遵循实例复用清理与减少动态效果设置。

- 错误反馈遵循[错误提示形式](../app-domain-toolkit/references/ui-copy-principles.md#错误提示形式)：普通业务错误用 Toast，需要用户确认的用弹窗，后台加载及重试失败保持静默；Toast 每次有效触发独占实例，相同文案不去重、不排队，空闲实例可复用；业务结果回调仍按操作身份校验，不能把后台失败转成声音、震动或遮罩提示。

- 反馈只帮助理解输入与结果，不改变游戏规则、业务状态或服务端事实；不为未知时长编造进度，也不默认必须播放声音或触发震动。
- 尊重系统和用户的减少动态效果、静音与触觉偏好；动效、声音、触觉与画面层级按当前栈实现，视觉结果由人工检查。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付结果、路径与验证结论。沿用原记录，只补变化的事件、通道、并发与恢复规则，标明人工待验项。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-feedback [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
