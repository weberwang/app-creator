---
name: app-feedback
description: "设计与验证游戏手感、汁水、打击感及应用交互反馈，诊断响应与节奏，调校动效、声音和触觉。"
---

# 游戏手感与应用交互反馈

按岗位选读[特效师](references/roles/vfx_artist.md)。

按[共用规范](references/interaction-feedback.md)区分输入、确认和结果。V1 [按事件设计](../app-domain-toolkit/references/module-design/common/event-feedback.md)。

游戏手感先查[诊断与时间轴](references/game-feel.md)，按需选[类型组合](references/genre-feedback.md)。对比参数用[调参工作台](references/feedback-tuning.md)，项目内切换看[原生接入](references/native-tuning.md)，分析延迟、重复与帧时间看[实测验证](references/feedback-validation.md)。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、格式及授权边界。

面向用户的文字遵循[通用文案原则](../app-domain-toolkit/references/ui-copy-principles.md)。

## 输入

制作游戏声音时向 [app-audio](../app-audio/SKILL.md) 交接事件与参数，按[音效设计](../app-audio/references/sfx-production.md#design)和[情境试听](../app-audio/references/sfx-production.md#audition)验证连续操作。反馈负责同步，音频服务独占播放生命周期；纯声音任务走非视觉流程。

非游戏应用仅按已确认需求接入[应用音频](../app-domain-toolkit/references/app-audio.md)，明确限频、静音、取消与替代线索。录音、播放及语音按业务会话管理，业务状态独立于声音，保留平台通知职责。

- 交互流程和事件列表；目标端及无障碍要求；现有动画/音效/震动资源；输入频率、性能和显示预算。

## 自主判断特效与生产范围

游戏默认主动设计操作手感（Game Feel）与表现反馈（Juice），无需用户点名或逐项确认。按[跨阶段交接](../app-creator-workflow/references/workflow.md#心流体验的跨阶段交接)从核心动作找到爽点，沿用技术预算、全局风格与强度层次。普通应用按业务状态和恢复需求反馈。

- **V1 主动探索反馈机会。** 画草图前按[功能与状态](references/interaction-feedback.md#feature-feedback-design)推演完整行为链和系统主动事件，覆盖玩法、HUD 和界面。区分输入、成功、拒绝与打断，说明持续状态、一次性变化、再次操作条件及新增、复用或不适用的依据。写清目标手感和可观察的验收条件。
- **V2 按核心事件设计与生产。** 手感关注输入响应、判定宽容和连续操作节奏，沿用玩法方案确定的规则。按[反馈时间轴](references/game-feel.md#反馈时间轴)和 L0–L5 层次按需组合动作、提示、粒子、镜头、声音或触觉。复用所在生产组的组件和资源，补齐所需素材与时序，给可调项设置初值和单位，约定高频合并、并发上限及减少动态效果时的替代线索。相同事件跨关卡、状态复用，只记录差异。
- **V3 在正式消费者调试。** 实测首响应、判定到反馈的间隔、连续操作节奏和触发频率，核对取消、重试和换场后的清理。按需做[同条件对比](references/game-feel.md#选用与交付)，没有收益保留原版。纯数据扩关复用有效反馈，节奏或事件密度变化时重验受影响的组合。
- **V4 由用户试玩。** 提供代表操作和检查要点，收集跟手程度、结果辨识和舒适度反馈。按影响范围返修并复验，保留无关组。

按需选用[常见反馈模式](references/interaction-feedback.md#common-feedback-patterns)。游戏按[反馈登记与验证](../app-workflow-control/references/version-visual-gate.md#game-feedback)在 V1 用 `design.feedbackCases` 覆盖关键结果，V2 在 `groups[].feedbackEvents` 登记新增事件，V3 在消费者观察中关联事件名及 `feedbackChecks`。纯静态或完全复用时说明依据。

独立特效按本栈交付可编辑粒子、材质或动画源及事件、锚点、朝向、时长、停止条件和并发预算。宿主支持且符合委派条件时由 `vfx_artist` 制作，生图交图片角色，正式事件接入交 `worker`。逐帧特效按[动作与动画流程](../app-animation/SKILL.md)分类。QA 在正式消费者验证高频触发、对象重用和中断清理，用户确认目标镜头的可读性与动态效果。

Unity 的程序缓动统一使用 DOTween，动画片段和动作过渡由 Animancer Pro 负责。缩放反馈可复用[原生接入示例](references/native-tuning.md#unity)。

Unity 骨骼动画需要对齐拖尾时，按[骨骼轨迹建议拖尾时段](../unity-game-3d-animation/references/animation-readback.md#用骨骼轨迹建议拖尾时段)交接采样证据和待确认的起止点。

仅在目标、规则、预算或视觉方向仍有实质取舍，或既有阶段要求时请求用户确认。

## 共用操作步骤

1. 按事件区分意图、即时响应和权威结果，标记成功、拒绝、危险、进度、完成、失败和恢复。
2. 按重要性选择必要的视听、动效、触觉或文本通道，确定强度、并发预算、设计稿与素材需求。
3. 约定重复、并发、反向、打断、撤销和重试时的合并、限频、优先级及恢复规则，防止遮挡关键信息。
4. 按操作身份隔离过期回调，业务所有者依约处理结果、取消与替换。只显示真实进度，乐观操作失败时回滚或提供恢复入口。
5. 按场景、组件、路由、暂停与后台生命周期清理瞬态反馈。为减少动态效果、静音、关闭触觉、色觉差异、键盘与辅助技术提供替代线索。
6. 在实际尺寸和代表性负载下验证正常、快速、反向、重复和失败恢复时的事件映射、遮挡与可访问性。记录复现步骤和限制。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- Toast 在屏幕可用安全区上半区水平居中，按[统一缓动时间线](../app-domain-toolkit/references/ui-copy-principles.md#toast-上飘与淡出动画)独立播放原地淡入、停留和上飘淡出。上飘默认 200 个逻辑单位，最多移至提示上缘与安全区顶边齐平。启用减少动态效果时仅取消位移。

- 按[提示规则](../app-domain-toolkit/references/ui-copy-principles.md#错误提示形式)校验操作身份。普通业务错误用 Toast，需要确认才弹窗，后台加载及重试失败静默。五个游戏栈的业务成功提示也用 Toast，技术错误和后台任务仅留脱敏诊断。相同 Toast 立即独立并发，按[实例规则](../app-domain-toolkit/references/ui-copy-principles.md#toast-独立实例与复用)分别清理，游戏实例不入池。

- 反馈只帮助理解输入与结果，不改变游戏规则、业务状态或服务端事实；不为未知时长编造进度，也不默认必须播放声音或触发震动。
- 尊重系统和用户的减少动态效果、静音与触觉偏好；动效、声音、触觉与画面层级按当前栈实现，视觉结果由人工检查。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付结果、路径与验证结论。沿用原记录，只补变化的事件、通道、并发与恢复规则，标明人工待验项。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-feedback [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
