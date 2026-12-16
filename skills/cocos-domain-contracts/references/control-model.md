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

全局 brief 使用结构化项目美术 JSON，明确主题、受众、核心循环、体验目标、观看情境、视觉层级与三层刺激预算。选择根/决定合同为 1.1，候选各记录五项实际人工质量结果，所选候选全部通过才可冻结；候选均失败时保持待定并返工，不以“相对最好”放行。字段与文件门见[Schema](./schemas.md#视觉阶段-schema)。场景目标、资源组合和持续游玩沿用[游戏美术体验与质量契约](../../cocos-game-asset-integration/references/art-quality-contract.md)与现有确认节点；V3 记录运行候选，V4 定稿时核验 `artExperienceAcceptance`，缺失或未通过不得定稿，机器事实出口不能替代用户视觉验收。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-sequence.md#弹窗工作项与场景解耦)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#弹窗工作项与场景解耦)。

受保护副作用的实际对象、动作和明确批准按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)核对。

## 实施顺序状态硬门

effect-image 的二维主稿与必要差异稿在 [V2.1](../../app-domain-toolkit/references/reference-domain-visual-sequence.md#正式二维显示) 由用户整卡确认后再拆解。V2.2 将功能归属记录在生产组的拆解数据中，遵守[功能语义分组约束](../../cocos-game-ui-layout/references/functional-semantic-grouping.md)。最终元素必须显式声明 `parent_element_id` 与 `semantic_grouping.kind/rationale`；父子树表达功能归属、共同状态、交互、生命周期或真实布局管理，单纯定位依赖通过 `ui_layout.position_reference_id` 表达，省略时参照实际父级。简单底板组件优先以同一个 `element_type=container`、`render_kind=sprite` 的节点兼任容器与底板图像，kind 为 `component`/`region`，保留该节点的 `component_id`、`placement_id` 和图片身份；不复制空根与底板叶子。额外纯结构容器若包裹可用底板和内容，必须声明非空 `ui_layout.independent_container_reason`；机器只检查合同结构和理由存在，不声称证明该职责真实，也不自动删除或改写已冻结结构。允许引用同场景状态、同坐标空间的兄弟或祖先节点及稳定根，背景不能作参照；联合父边与定位参照边不得循环。合法容器可承载区域、组件或叶子，不按 kind 强加包装层。机器检查归属结构和身份，语义依据 V1 方案核对。实际归属变化时更新受影响的组及其下游布局，不自动改写已冻结的项目工件。

基础、场景和显示层顺序按[公共工作流](../../app-creator-workflow/references/workflow.md)及各自的视觉证据执行。

effect-image 的 V2 通过 `decomposition_elements` 记录组件归属，布局由同一来源的 `parent_element_id` 关联 `parentElementId`，按需补充定位、对齐和裁切。V3 复核实际消费者。

effect-image V2 必须在 `combination_preacceptance.layout_geometry.component_snapshots` 提供同一正式 Creator Scene 采集的全部业务布局节点组件快照，并与 `node_measurements` 几何容差矩阵分开校验。`usability` 与 `exact` 都要求组件快照覆盖全部业务节点；`usability` 的几何测量可以只覆盖关键节点，不能据此减少快照。快照读取实际父级、Creator `Node.activeInHierarchy` 活动状态及其父子一致性、唯一位置/尺寸写入者、Widget 与 Creator 原生 Layout、UITransform、Sprite 原尺寸、`layout_bounds`/`reference_bounds` 和到冻结布局逻辑坐标空间的变换；实际矩形用于校验 strict/reference/组 union，但不要求每个节点矩形等于目标框，也不升级为 exact 几何矩阵。自定义项目布局器由 `SHARED` 驱动并可保留 `PARENT` 职责。V2 自动选型默认假设 Widget 路径 `scale=1`、`rotation=0`、`skew=0`，不声称读取尚未采集的运行矩阵；已知非单位路径显式用 `SHARED`，V2 观测不符则拒绝并回上游调整。变换必须先按既有 designTransform/Camera/逻辑视口合同换算，不能直接使用包含屏幕适配缩放或 DPR 的 worldMatrix。RAW 校验只限制 `UITransform.contentSize` 等于正式 SpriteFrame 原尺寸，不拦截 Node 缩放动画；仅凭 Widget 对齐 flag/value 正确不能证明实际严格居中。快照不接受从 `layout_execution` 复制、由测试 fixture 冒充正式采集或仅提交自报 PASS。标准字段和布局冲突规则见 [Widget 运行快照](../../cocos-game-ui-layout/references/widget-runtime-evidence.md)。该运行证据检查组件配置，不表示已完成人工截图视觉验收。

实施顺序和当前结果按[当前公共控制协议](../../app-creator-workflow/references/professional-execution.md)执行。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#实施顺序状态硬门)。

用户明确要求专项布局审阅时，控制面读取 V2 布局候选目录的实际布局 PNG、节点 JSON、决策 JSON 和生成结果；若历史记录已经引用 HTML，另核验其真实文件及绑定，并把 `layout_nodes_file` 与 scene contract 的 `layout_source.nodes_file`、PNG、decision、拆解确认、proposal、target、scene/state 身份逐项复核；annotation 与布局确认也必须指向同一个 `layout_nodes_file`。唯一 `layout-nodes.json` 是后续分组、父子、定位参照和执行策略的来源；`review.html`、PNG 与派生快照只展示它，不能改变状态或替代标准布局 PNG、F2 机器门。缺父节点、成环、越界、顺序/身份漂移、事实副本冲突或必要文件不可读取均拒绝。字段和页面约束见[布局卡片与工件](../../cocos-game-ui-layout/references/layout-review-artifacts.md)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-domain-visual-admission.md#实施顺序状态硬门)。
