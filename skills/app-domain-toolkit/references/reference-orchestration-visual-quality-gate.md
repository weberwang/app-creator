# 视觉质量专业复核

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

按[世界与界面分流](game-design-exploration.md#implementation-routes)执行 V1–V4。V1 确认模块方案并按需验证风险。正式二维新稿在 [V2.1](reference-domain-visual-sequence.md#正式二维显示) 由用户整批确认，再拆解布局、按组生产。V3 实现与验证，V4 由用户审阅定稿。

## 视觉质量门

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

正式模块在 V1 绑定方案决定，V4 绑定当前运行结果的人工决定。用户明确要求的专项查看或修改按[工坊审阅规则](../../app-workflow-control/references/stage5-review-cards.md)处理。独立工具需要用户原文及回执时只能记录真实决定，不能伪造审批，也不能将专项回执设为 V2 的通用前置。

> 适用技术栈：cocos、phaser、threejs。

视觉领域规则只能收紧 “app-workflow-control”（见本栈配套资料）。公共对象阶段为 V1–V4，Work Item 使用 `visual.stage` 记录，不能将其作为工作项的 `stageId`；各技术栈均使用一致的 V1–V4 阶段；全局状态、审批与 F0-F4 语义不得改写。

> 适用技术栈：cocos、phaser、threejs。

V2 在组内处理共享结构、状态差异、布局和资源导入。V3 消费实际布局与正式资源，完成运行接入及功能与显示联合验证。V4 在当前版本集中审阅，未经用户检查的显示效果保持未验证。

## 路径

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

- 模块范围与分流原子资源、组件/资源集、场景/整套 UI/视觉系统/重做；正式二维显示必须有[完整效果图与布局](reference-domain-visual-sequence.md#正式二维显示)，指定参考还原时另执行专项合同。

> 适用技术栈：cocos、phaser、threejs。

- V1 确认完整模块方案。V2 据此制定玩法视觉契约、布局和早期预算，绑定真实来源、视口、状态、对比条件和必要的宿主上下文，按组记录共用构图及变化。

> 适用技术栈：cocos、phaser、threejs。

- V2.1 先由用户整批确认正式二维视觉目标。V2.2 结合已确认稿和已有结构推理组件、尺寸、停靠、父子和对齐关系，记录适用状态、生产路线和容差。按组维护技术 JSON、coverage 和必要的标注图，不逐状态重复拆解。

> 适用技术栈：cocos、phaser、threejs。

- V2 生产并验收正式资源；`production_contract_audit` 必须逐区域比较 V2 预期方法/交付类型与实际输出、生成记录和运行时消费。

> 适用技术栈：cocos、phaser、threejs。

- V3 直接消费 V2 已确定的布局与 V2 已验收资源，实现正式功能并执行运行态视觉接入、动态玩法视觉验证、功能/视觉联合复验、响应式证据和低保真清理。

> 适用技术栈：cocos、phaser、threejs。

普通资产在 schema 1.5 使用 `not-applicable`。指定效果图路线完成结构交接后标记 `layout-ready`。有 `annotation_number` 的区域应绑定目标文件、region ID 和实际区域定义。V3 完成态要求 `v3-runtime-integration-candidate`，适用的 fidelity case 非空并全部通过。

> 适用技术栈：cocos、phaser、threejs。

核对 coverage region、布局合同和 placement 三方绑定，再按依赖装配。布局、资源生产和装配属于对应 `SCENE` 或 `DISPLAY_LAYER` 的内部职责。V2 不以拆解图或布局图的人工批准放行。

> 适用技术栈：cocos、phaser、threejs。

场景内显示层沿用同一条 V1–V4 链。场景主图表达基础场景与常驻 HUD。瞬态层绑定真实宿主、遮罩、层级和适用状态。共用上下文按差异复用，只有实质构图差异或明确还原要求才补图。V3 在正式宿主重放打开、交互、关闭与恢复。

> 适用技术栈：cocos、phaser、threejs。

生成式位图生产合同贯穿 V2–V4：`independent-production` 与 `generate-now` 不推断具体生成器；每个区域必须完成 `state_analysis`，并让 `expected_assets` 逐唯一 `component_id × required state_id` 对应独立位图。V2 必须审计 `production_contract_audit` 及逐部件 `component_usages`，V3 再绑定 F3 runtime replay、非空 freshness-bound fidelity cases、实际消费及无未批准替换。

## 失效与返回

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

缺字段、路径、对象绑定或可补证据问题在当前阶段 `repair`；上游事实未变的生产、运行态或机器证据问题在当前门 `revalidate`。只有上游事实失效、任务范围真实变化或硬门将被绕过时才 `return` 到 V2 中最早受影响阶段；普通候选身份变化、路径修正和 V2、V3 候选/diff 正常演进不得使 V2 拆解记录失效。
