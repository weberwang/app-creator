---
name: app-gameplay-development
description: "按已确认的玩法规则实现游戏状态、输入响应、实体行为、反馈触发和可复现的验证。"
---

# 游戏玩法实现

涉及连续输入或重放时，固定初态、种子和逻辑时钟，按序记录输入、权威状态与反馈事件。以不同渲染帧率回放同一输入，比较首次分歧；暂停、切后台或重连后核对是否漏发或重复结算。

闯关游戏按[关卡分批生产](../app-domain-toolkit/references/level-assembly.md#level-batches)交付正式玩法系统、生产能力和首批关卡，纯数据扩关沿用已验收场景。大场景与长流程按[分批生产](../app-domain-toolkit/references/incremental-production.md#game-progression)关联区域、玩法状态和连续操作的用例，逐批验证路径与邻区衔接，最终重验完整路径及状态转移。

V1 先按[玩法类型](../app-domain-toolkit/references/module-design/game-types/index.md)组合适用专项，再沿[具体机制](../app-domain-toolkit/references/module-design/mechanisms/index.md)补齐隐含规则、参数、操作与显示。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。以下共用步骤不能跳过所选原生适配规定的操作顺序、资源格式与平台边界；必要的用户确认按协议执行。

## 输入

- 玩法目标和已确认规则；相关场景、实体、状态/存档模型；输入与暂停约定；目标帧率、平台和回归用例。

## 共用操作步骤

按[正式游戏方案](../app-creator-workflow/references/workflow.md#game-module-implementation)实现本批场景和关卡，不受稿件取景限制。致命错误只做防错和测试。

视觉模块按本批模式、内容和配置确定机制变体、可达状态与转换、流程进度和生命周期。核对同流程机制组合的触发、互斥、优先级与结果，明确状态归属、存档恢复、可感知反馈和可复现验收预期。沿用已定规则，实质歧义用 [grilling](../grilling/SKILL.md) 澄清并更新产品资料。按风险验证关键机制，通过[模块阶段门禁](../app-workflow-control/references/version-visual-gate.md#v1-确认方案)后进入 V2。V2 沿阶段 4 方向出稿并确认本批状态和进度，V5 完成功能与反馈并在实际宿主验收。

1. 先定位玩法状态的唯一权威来源、输入入口、场景生命周期、存档接口和既有事件总线，复用已存在的实体与组件。按[稳定机制与内容装配](../app-creator-workflow/references/readable-functional-prototype.md#mechanism-content-assembly)区分规则组件、配置驱动内容与固定制作部分，先实现本批必要机制及数据消费，再接入正式表现，不等待图片拆解后逐关重建玩法或固定实例布局。
2. 把规则写成状态表或前置条件—动作—结果：明确合法状态、边界数值、顺序、取消/重复输入及同时事件的优先级。
3. 将输入采集、规则判定、状态变更、表现反馈和持久化分层；玩法真值只在权威逻辑中更新，动画与特效不反向驱动判定。
   涉及新的空间方案或空间、路线、镜头关系实质变化时，实施前读取[关卡与场景方案交接](../app-domain-toolkit/references/game-design-exploration.md#handoff)，消费结构草案与内容需求。3D、2D 与 UI 按风险选择原型或运行验证；概念图可选。V1 按[本批可玩范围](../app-creator-workflow/references/readable-functional-prototype.md#大场景本批可玩范围与交接)确定路线、尺度、镜头和交互方案，按需验证已实现邻区连接及正式配置驱动的代表动态内容，将实际约束与未实现边界交回两类设计职责。仅新增关卡数据时复用有效宿主、组件及空间约束，按新增风险补充验证，不逐关重走空间设计与美术生产。
4. 按单一玩法切片实施：先打通进入条件、主路径、失败/退出路径，再接入输入映射、音画反馈和局部提示。涉及关卡或配置驱动内容时按[内容生产](../app-domain-toolkit/references/game-content-playtesting.md#levels)核对正式数据/编辑器入口、配置实际生效及本批类别的创建与关键交互覆盖，复用有效证据；需要批量或专用检查时按[工具选择](../app-domain-toolkit/references/game-content-playtesting.md#tools)复用现有能力，再补最小项目脚本。
5. 为关键状态转移补确定性测试或可重复手工步骤，覆盖极值、快速重复、暂停恢复、销毁/重载和存档回读。按[游戏 V1 专项验证](../app-domain-toolkit/references/game-characteristics.md#v1)从实际机制选择用例，优先验证最大不确定性，并将规则、对象、用例及真实结果交给 QA；3D 世界默认直接制作正式场景，V1 按空间风险选择灰模或关键组件验证；2D 与纯界面模块直接在正式工程用功能用例验证。正式资源或实现调整时按[回归清单](../app-domain-toolkit/references/game-characteristics.md#regression)核对实际影响并复验，保留未受影响证据。
6. 提交改动范围、状态/事件变化、可复现操作、实际验证输出及未覆盖风险；用户可感知的手感和画面仍交独立验收。

涉及对应机制时按需读[平台跳跃调参](references/gameplay-specialties.md#jump-tuning)、[存档写入与恢复](references/gameplay-specialties.md#save-recovery)或[动态镜头](references/gameplay-specialties.md#dynamic-camera)。

NPC 决策与寻路、分支对话、动作输入、物理及类型专项按需读取[玩法机制与验证](references/mechanism-validation.md)。随机关卡、波次和长周期经济的工具选择继续使用[内容生产检查](../app-domain-toolkit/references/game-content-playtesting.md#tools)。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- 只实现已批准规则；缺失且影响玩法方向的规则交回用户澄清，继续推进不依赖该决定的工程准备。
- 场景对象、输入系统、帧时序和序列化均须由当前游戏栈适配决定。
- Sprite、二维角色、特效与其他二维显示元素采用[默认中心锚点](../app-domain-toolkit/references/reference-domain-display-ownership.md#ui-与二维显示元素的默认锚点)，按本栈设置正式资源和运行对象。
- 涉及加载时，按[场景与弹出层统一加载](../app-domain-toolkit/references/reference-domain-display-ownership.md#场景与弹出层统一加载)复用阶段 4 的场景内等待层和独立跳转加载进度页，明确前台必要数据、请求替代／取消与失败恢复；目标挂载及输入边界就绪后才释放令牌，切换清理旧宿主任务与弹出层并隔离迟到回调。弹窗只缓存预制体，每次打开创建新实例，关闭时清理业务活动并在退场后销毁实例，恢复状态及接口数据由业务层管理。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付本次玩法结果、实际修改路径及验证结论；仅更新受影响的状态／事件、操作和回归，已有规则和证据直接引用，不另写整套说明。实际需要的运行验证与人工体验检查仍按当前功能及原生合同执行。

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-gameplay-development [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
