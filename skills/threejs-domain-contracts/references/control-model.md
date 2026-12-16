# 控制模型

## A0-A6 动作等级

本标题仅保留原资料引用定位，不代表当前控制器提供 A0–A6 字段或动作等级。本栈编辑器、资源、平台与项目对象的真实操作限制按原生能力执行；受保护副作用与具体动作批准以[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)和 Work Item 的 action.approval 为准，不定义第二套全局动作等级或审批记录。

## F0-F4 唯一语义

公共 F0–F4、验证证据和完成条件以[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)为唯一准据；本参考后续只补充视觉、资源和显示层的领域事实。

## 执行优先与证据收敛

任务范围、实施计划和验证按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)执行；实际完成情况与必要领域证据见以下参考。

### 按实际完成情况验收

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-completion.md#按实际完成情况验收)。

### 前进优先与三级处置

本栈视觉校验器的 repair/revalidate/return 是领域 disposition，不是公共控制器命令；返回及恢复按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)执行。

## 任务范围与显式批准

任务范围、用户决定和受保护动作统一按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)执行；本栈视觉合同仍需满足下面的字段和实际证据要求。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#任务范围与显式批准)。

## 视觉阶段硬门

### 弹窗工作项与场景解耦

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-display-ownership.md#弹窗工作项与场景解耦)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#弹窗工作项与场景解耦)。

全局 brief 使用结构化项目美术 JSON，明确主题、受众、核心循环、体验目标、观看情境、视觉层级与三层刺激预算。选择根/决定合同为 1.1，候选各记录五项实际人工质量结果，所选候选全部通过才可冻结；候选均失败时保持待定并返工，不以“相对最好”放行。字段与文件门见[Schema](./schemas.md#视觉阶段-schema)。场景目标、资源组合和持续游玩沿用[游戏美术体验与质量契约](../../threejs-game-asset-integration/references/art-quality-contract.md)与现有确认节点；V3 记录运行候选，V4 定稿时核验 `artExperienceAcceptance`，缺失或未通过不得定稿，机器事实出口不能替代用户视觉验收。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-sequence.md#弹窗工作项与场景解耦)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#弹窗工作项与场景解耦)。

受保护副作用的实际对象、动作和明确批准按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)核对。

## 实施顺序状态硬门

effect-image 的二维主稿与必要差异稿在 [V2.1](../../app-domain-toolkit/references/reference-domain-visual-sequence.md#正式二维显示) 由用户整卡确认后再拆解。V2.2 将功能归属记录在生产组的拆解数据中，遵守[功能语义分组约束](../../threejs-game-ui-layout/references/functional-semantic-grouping.md)。最终元素必须显式声明 `parent_element_id` 与 `semantic_grouping.kind/rationale`；位置依赖决定父子归属，共同表达同一信息且没有位置依赖的元素列为同组同级项，布局严格继承，不以几何包含兜底。机器检查归属结构和身份，语义依据 V1 方案核对。新增容器、归属或理由变化时更新对应组的拆解记录并使受影响的布局身份失效，不自动改写已冻结的项目工件。

基础、场景和显示层顺序按[公共工作流](../../app-creator-workflow/references/workflow.md)及各自的视觉证据执行。

effect-image 的 V2 通过 `decomposition_elements` 记录组件归属，布局由同一来源的 `parent_element_id` 关联 `parentElementId`，按需补充定位、对齐和裁切。V3 复核实际消费者。

实施顺序和当前结果按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)执行。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#实施顺序状态硬门)。

用户明确要求专项布局审阅时，控制面读取 V2 布局候选目录的实际布局 PNG、节点 JSON、决策 JSON 和生成结果；若历史记录已经引用 HTML，另核验其真实文件及绑定，并把 `layout_nodes_file` 与 PNG、决策、拆解确认、proposal、target、scene/state 身份逐项复核。`review.html` 仅是候选审阅展示，不能改变状态或替代标准布局 PNG、F2 机器门；缺父节点、成环、越界、顺序/身份漂移或必要文件不可读取均拒绝。字段和页面约束见[布局卡片与工件](../../threejs-game-ui-layout/references/layout-review-artifacts.md)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#实施顺序状态硬门)。
