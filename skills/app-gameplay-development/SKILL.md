---
name: app-gameplay-development
description: "按已确认的玩法规则实现游戏状态、输入响应、实体行为、反馈触发和可复现的验证。"
---

# 游戏玩法实现

Cocos 生成代码前读 `app-stack-cocos/references/resource-policy.md`，固定对象用 Prefab 属性实例化，有限集合按 ID 选已绑定引用。

连续输入或重放时固定初态、种子和逻辑时钟，按序记录输入、权威状态与反馈事件。跨渲染帧率回放定位首次分歧，暂停、切后台或重连后核对漏发与重复结算。

闯关游戏按[关卡分批生产](../app-domain-toolkit/references/level-assembly.md#level-batches)只做首关及必要玩法和制关能力。首关全部必要场景通过 V4 人工验收并归档后再扩关。长流程按[分批生产](../app-domain-toolkit/references/incremental-production.md#game-progression)验证连续操作与邻区衔接，最终重验完整路径和状态。

V1 先按[玩法类型](../app-domain-toolkit/references/module-design/game-types/index.md)组合适用专项，再沿[具体机制](../app-domain-toolkit/references/module-design/mechanisms/index.md)补齐隐含规则、参数、操作与显示。

执行前读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守栈规范及授权边界。

## 输入

- 玩法目标和已确认规则；相关场景、实体、状态/存档模型；输入与暂停约定；目标帧率、平台和回归用例。

用[游戏原子](references/mechanism-validation.md#game-atoms)拆解观察、判断、行动、规则反馈和重试，按技能依赖安排练习与组合。

## 共用操作步骤

按[正式游戏方案](../app-creator-workflow/references/workflow.md#game-module-implementation)实现本批场景和关卡，不受稿件取景限制。致命错误只做防错和测试。

灰盒阶段就按[无文字引导](../app-domain-toolkit/references/ui-game-copy.md#表达选择)让玩家动手试。若需自动教学提示，只在目标可操作且玩家长时间没有有效操作时短暂出现，不阻断输入。按玩法节奏判断停顿，排除暂停、加载、观察周期和规则要求的等待。操作完成或条件失效即撤，重试、换场清掉旧计时与提示。验证自主完成、停滞后继续和中途离开三条路径。

核对机制组合、触发顺序、互斥、进度与恢复，明确状态归属及验收用例。实质歧义用 [grilling](../grilling/SKILL.md) 澄清并更新产品资料。通过[模块阶段门禁](../app-workflow-control/references/version-visual-gate.md#v1-确认方案)后进入 V2。

按[核心事件](../app-feedback/SKILL.md#自主判断特效与生产范围)处理操作手感（Game Feel）与表现反馈（Juice）。V1 推演成功、拒绝、打断与重试。V2 按组配置响应、容错、节奏和视听触觉反馈，判定参数归玩法。V3 实测连续操作与恢复，按需[同条件调优](../app-feedback/references/game-feel.md#选用与交付)。V4 按试玩反馈返修。扩关复用配置，节奏或密度变化时重验。

1. 定位权威状态、输入、场景生命周期、存档与事件总线。按[稳定机制与内容装配](../app-creator-workflow/references/readable-functional-prototype.md#mechanism-content-assembly)先接规则、配置与固定内容，再接表现。
   沿用 V1 [内容制作方式](../app-domain-toolkit/references/level-assembly.md#authoring-route)。按标识加载条件与结果，校验与预览复用正式解析和装配。
2. 用状态表或前置条件—动作—结果明确合法状态、数值边界、顺序、取消、重复输入及并发优先级。
3. 输入、判定、状态更新、反馈和持久化分层。权威逻辑独占玩法状态更新，动画与特效不驱动判定。
   调整空间时按[关卡与场景方案交接](../app-domain-toolkit/references/game-design-exploration.md#handoff)与[本批可玩范围](../app-creator-workflow/references/readable-functional-prototype.md#大场景本批可玩范围与交接)确认路线、尺度、镜头及交互。纯数据扩关复用宿主与组件，试玩本批差异。
4. 先打通进入、主路径、失败与退出，再接音画反馈。按[内容生产](../app-domain-toolkit/references/game-content-playtesting.md#levels)检查正式入口、配置和交互。[批量检查工具](../app-domain-toolkit/references/game-content-playtesting.md#tools)优先复用。
5. 按[游戏 V1 专项验证](../app-domain-toolkit/references/game-characteristics.md#v1)先测高风险机制。分析玩法、场景、玩法 UI 和每个新关卡，按[实现分流](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)在原工程完成[首版完整可玩灰盒](../app-workflow-control/references/game-graybox.md)。从正常入口集成全部模块，逐项自动测试和实际运行，补齐缺失并复验后送原卡，工坊确认试玩或明确同意跳过后再进 V2。申请跳过须说明原因、未验项、风险和补验安排。复验极值、连续输入、暂停恢复、重载与存档，按[回归清单](../app-domain-toolkit/references/game-characteristics.md#regression)交接用例和结果。
   按[装配与扩关验证](../app-domain-toolkit/references/level-assembly.md#production-runtime)覆盖同关重试、跨场景进入与读档、固定种子重放，扩关后再测同宿主换关，核对旧波次计时器清理与当前进度恢复。

涉及对应机制时按需读[平台跳跃调参](references/gameplay-specialties.md#jump-tuning)、[存档写入与恢复](references/gameplay-specialties.md#save-recovery)或[动态镜头](references/gameplay-specialties.md#dynamic-camera)。

NPC、寻路、分支对话、动作输入和物理见[玩法机制与验证](references/mechanism-validation.md)。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- 只实现已批准规则；缺失且影响玩法方向的规则交回用户澄清，继续推进不依赖该决定的工程准备。
- 场景对象、输入系统、帧时序和序列化均须由当前游戏栈适配决定。
- Sprite、二维角色、特效与其他二维显示元素采用[默认中心锚点](../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点)，按本栈设置正式资源和运行对象。
- 按[场景与弹出层统一加载](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)复用阶段 4 组件。场景内默认透明紧凑等待层，换关用全局全屏独立背景。处理请求取消与恢复，挂载及输入就绪才释放令牌。切换清理旧任务和弹层，隔离迟到回调。弹窗只缓存预制体，每次新建，关闭时清理业务活动，退场后销毁实例。业务层管理恢复状态及接口数据。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付改动路径、状态与事件变化、复现步骤、运行结果和未覆盖风险。复用有效证据，手感与画面由用户验收。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-gameplay-development [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
