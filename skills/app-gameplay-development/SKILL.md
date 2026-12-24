---
name: app-gameplay-development
description: "按已确认的玩法规则实现游戏状态、输入响应、实体行为、反馈触发和可复现的验证。"
---

# 游戏玩法实现

连续输入或重放时固定初态、种子和逻辑时钟，按序记录输入、权威状态与反馈事件。跨渲染帧率回放定位首次分歧，暂停、切后台或重连后核对漏发与重复结算。

闯关游戏按[关卡分批生产](../app-domain-toolkit/references/level-assembly.md#level-batches)只先制作第一关、必要的玩法系统与制关能力。首关所有必要场景通过 V4 人工验收并归档后再分批制作后续关卡，纯数据扩关沿用已验收场景。大场景与长流程按[分批生产](../app-domain-toolkit/references/incremental-production.md#game-progression)关联区域、玩法状态和连续操作的用例，逐批验证路径与邻区衔接，最终重验完整路径及状态转移。

V1 先按[玩法类型](../app-domain-toolkit/references/module-design/game-types/index.md)组合适用专项，再沿[具体机制](../app-domain-toolkit/references/module-design/mechanisms/index.md)补齐隐含规则、参数、操作与显示。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生适配顺序、资源格式、平台与授权边界。

## 输入

- 玩法目标和已确认规则；相关场景、实体、状态/存档模型；输入与暂停约定；目标帧率、平台和回归用例。

## 共用操作步骤

按[正式游戏方案](../app-creator-workflow/references/workflow.md#game-module-implementation)实现本批场景和关卡，不受稿件取景限制。致命错误只做防错和测试。

按本批模式、内容与配置确定机制变体、可达状态与转换、进度和生命周期。核对机制组合的触发、互斥、优先级、结果与恢复，明确状态归属和验收用例。实质歧义用 [grilling](../grilling/SKILL.md) 澄清并更新产品资料。按风险验证关键机制，通过[模块阶段门禁](../app-workflow-control/references/version-visual-gate.md#v1-确认方案)后进入 V2。

游戏默认按[核心事件](../app-feedback/SKILL.md#自主判断特效与生产范围)处理操作手感（Game Feel）与表现反馈（Juice）。V1 沿输入与系统主动事件推演成功、拒绝、打断和再次操作条件。V2 主动按组配置响应、容错与节奏参数，沿阶段 4 方向准备视听和触觉等适用反馈。影响判定的参数由玩法维护。V3 在正式宿主实测响应、连续操作和中断恢复，按需[同条件调优](../app-feedback/references/game-feel.md#选用与交付)。V4 依据用户试玩反馈局部返修。纯数据扩关复用有效配置，节奏或密度变化时重验。

1. 定位权威状态、输入、场景生命周期、存档接口与事件总线，复用实体和组件。按[稳定机制与内容装配](../app-creator-workflow/references/readable-functional-prototype.md#mechanism-content-assembly)区分规则、配置与固定内容，先实现机制和数据消费，再接正式表现，不逐关重建玩法。
   沿用 V1 [内容制作方式](../app-domain-toolkit/references/level-assembly.md#authoring-route)。波次、掉落、任务和对话复用执行逻辑，按标识加载条件与结果。校验与预览复用正式解析和装配。
2. 用状态表或前置条件—动作—结果明确合法状态、数值边界、顺序、取消、重复输入及并发优先级。
3. 输入、判定、状态更新、反馈和持久化分层。权威逻辑独占玩法状态更新，动画与特效不驱动判定。
   新建或实质调整空间、路线、镜头时，先读[关卡与场景方案交接](../app-domain-toolkit/references/game-design-exploration.md#handoff)。V1 依据结构草案、内容需求与[本批可玩范围](../app-creator-workflow/references/readable-functional-prototype.md#大场景本批可玩范围与交接)确定路线、尺度、镜头及交互，概念图可选。按需验证邻区衔接及正式配置驱动的动态内容，向设计方反馈约束和未实现范围。纯数据扩关复用宿主、组件和空间约束，只验证新增风险，不逐关重做空间与美术。
4. 每个玩法切片先打通进入、主路径、失败和退出，再接输入映射、音画反馈与提示。按[内容生产](../app-domain-toolkit/references/game-content-playtesting.md#levels)核对正式数据或编辑器入口、配置生效、本批类别创建与关键交互。批量或专项检查按[工具选择](../app-domain-toolkit/references/game-content-playtesting.md#tools)优先复用，再补最小脚本。
5. 用确定性测试或可复现步骤覆盖极值、快速重复、暂停恢复、销毁重载与存档回读。按[游戏 V1 专项验证](../app-domain-toolkit/references/game-characteristics.md#v1)优先验证高风险机制，将规则、对象、用例和结果交 QA。3D 世界默认制作正式场景，按空间风险选灰模或关键组件验证。2D 和纯界面直接在正式工程验证。资源或实现变化时按[回归清单](../app-domain-toolkit/references/game-characteristics.md#regression)复验影响范围，复用有效证据。
   按[装配与扩关验证](../app-domain-toolkit/references/level-assembly.md#production-runtime)覆盖同关重试、跨场景进入与读档、固定种子重放，扩关后再测同宿主换关，核对旧波次计时器清理与当前进度恢复。

涉及对应机制时按需读[平台跳跃调参](references/gameplay-specialties.md#jump-tuning)、[存档写入与恢复](references/gameplay-specialties.md#save-recovery)或[动态镜头](references/gameplay-specialties.md#dynamic-camera)。

NPC 决策与寻路、分支对话、动作输入、物理及类型专项见[玩法机制与验证](references/mechanism-validation.md)。随机关卡、波次和长周期经济沿用上述工具选择。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- 只实现已批准规则；缺失且影响玩法方向的规则交回用户澄清，继续推进不依赖该决定的工程准备。
- 场景对象、输入系统、帧时序和序列化均须由当前游戏栈适配决定。
- Sprite、二维角色、特效与其他二维显示元素采用[默认中心锚点](../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点)，按本栈设置正式资源和运行对象。
- 涉及加载时，按[场景与弹出层统一加载](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)复用阶段 4 的加载组件。场景内默认用透明紧凑等待层，关卡切换默认用全局宿主上带独立背景的全屏组件。明确前台必要数据、请求替代／取消与失败恢复；目标挂载及输入边界就绪后才释放令牌，切换清理旧宿主任务与弹出层并隔离迟到回调。弹窗只缓存预制体，每次打开创建新实例，关闭时清理业务活动并在退场后销毁实例，恢复状态及接口数据由业务层管理。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付改动路径、状态与事件变化、复现步骤、运行结果和未覆盖风险。复用有效证据，手感与画面由用户验收。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-gameplay-development [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
