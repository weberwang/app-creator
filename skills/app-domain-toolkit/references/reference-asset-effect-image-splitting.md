# AI 合成栅格效果图拆分

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

示例中的相对脚本和文件路径按当前技术栈的原生资料与项目约定解析；运行前核对已安装的专业资源位置。

按[世界与界面分流](game-design-exploration.md#implementation-routes)执行 V1–V4。V1 确认模块方案并按需验证风险。正式二维新稿在 [V2.1](reference-domain-visual-sequence.md#正式二维显示) 由用户整批确认，再拆解布局、按组生产。V3 实现与验证，V4 由用户审阅定稿。

## AI 合成栅格效果图拆分

> 适用技术栈：cocos、phaser、threejs。

本文件只在 V2 明确选择 `ai-composite-raster` 路线后按需读取。框选拆图是把合成栅格输入转换为独立资源的一种办法，不是 UI、动画、Tilemap、VFX 或全部视觉任务的默认管线。

## 输入

> 适用技术栈：cocos、phaser、threejs。

- 当前仍适用的 V2 `AUTO` 或 `USER_DECISION` 记录，以及实际关键画面、组内结构和来源、全局基线和适用范围。

> 适用技术栈：cocos、phaser、threejs。

- V2 schema 1.5 资源清单、ownership-first 覆盖区域、稳定 `annotation_number`、`implementation_plan`（`generate-now`、`reuse-existing`、`runtime-program`）、`production_origin`、来源版本、目标尺寸、透明要求、锚点、九宫格、纹理键和预算。

> 适用技术栈：cocos、phaser、threejs。

- 可重现生成记录，或后续可编辑的分层重绘源文件。

## 状态先行与拆解粒度

游戏世界的适用合成栅格区域先读取已冻结的[关卡装配方案与 V2 交接](level-assembly.md#group-handoff)，从玩法用途决定部件、复用关系及需求缺口，再对照 V2 实际画面完成本路线的区域和状态分析。原子部件的资源身份可由多个画面实例引用；按关卡需求重复摆放由正式场景或数据负责。

> 适用技术栈：cocos、phaser、threejs。

在任何框选、裁切或生成式位图生产之前，必须先为每个固定视觉 region 写完 `state_analysis`：`phase=before-component-splitting`、`status=complete`，并逐项记录 `default`、`selected`、`active`、`disabled`、`pressed`、`hover`、`victory`、`defeat`、`paused`。实际存在的状态写 `requirement=required`；确实不适用的状态写 `requirement=not-applicable` 和具体 `reason`，不能只写 `default`。分析记录还必须记录 `evidence`、实际目标文件、`analysis_id` 和 `completed_at`，且 `completed_at` 必须严格早于 `component_inventory.created_at`（相等也失败）；文件校验核对实际分析证据和目标内容，摘要缺失或变化不使拆解合同失效。

> 适用技术栈：cocos、phaser、threejs。

状态分析完成后，按[阶段 5 拆图粒度](../../app-workflow-control/references/visual-target.md#asset-layering)判断各局部是否需要独立复用或运行时变化，再写 `component_inventory`。固定组合可作为同一原子部件交付，不能把多个独立控件合成一张组图。`component_count` 是唯一原子部件数量，`visible_instance_count` 是全部可见实例数量。`annotation_number` 只是效果图审阅区域编号。相同视觉部件只登记一个 `component_id/atomic_visual_key`，通过多个 `placements` 表达重复出现，不能复制多份组件或资产。按[多状态设计复用](../../app-creator-workflow/references/workflow.md#state-design-reuse)区分业务状态和部件的位图状态。例如② 顶部 6 个不同按钮登记 6 个 component，每个需要独立位图的部件状态各交付一张，多个业务状态共用同一按钮外观时不重复拆图。⑧ 的 3 个底部表面若视觉完全相同则是 1 个 component+3 个 placements，⑨ 的 3 个动作图标按实际复用关系登记，不得生成横向组图。③、④、⑦ 只有在清单明确单部件且其余位图状态写明不适用时才保持单图。每个 placement 必须显式 `interaction_required`。交互 placement 必须且只能绑定一个包含 `hotspot_id`、`component_id`、`placement_id` 和合法 `bounds` 的 `interaction_hotspots`，非交互 placement 不得绑定热区。热区不携带 `asset_id`，单独登记且永远不计入视觉资产数量。

> 适用技术栈：cocos、phaser、threejs。

默认 `component_inventory.delivery_mode=individual`，共享一张横向组图会被拒绝。生成式位图统一要求 `delivery_mode=individual` 且 `atlas_allowed=false`，不能使用图集。只有其他生产方法，才可在显式声明 `delivery_mode=atlas`、`atlas_allowed=true` 后使用图集，并为每个部件×状态填写唯一 `atlas_slice`（图集资产 ID、切片 ID、`atlas_size.width/height`、x/y/width/height）；x/y 必须不小于 0，切片右/下边界不得越过 `atlas_size`，V3 还要与正式 atlas 资产真实尺寸一致。没有切片元数据的组图不具备合同效力。

> 适用技术栈：cocos、phaser、threejs。

图片及其局部与文字使用相同的“程序还原资格与位图回退”（见本栈配套资料）：按功能语义、独立状态与可观察视觉边界拆分，可见外观按[实现优先级](reference-asset-asset-production-routes.md#正式视觉实现优先级)评估复用与独立制作，仅单一均匀的纯色基础填充可由程序绘制。图标、装饰轮廓、渐变、纹理、光影等随所属原子部件使用正式素材，不能靠组合纯色区域模拟。不能可靠分离的主体与效果保留为完整原子部件。交互或动态数据仍归程序区域。文字的固定/动态分流按“文字路线判定”（见本栈配套资料）处理。标注图中的“程序绘制或动态逻辑”只说明执行分类，不证明视觉来源已具备程序还原资格。

## 生产

> 适用技术栈：cocos、phaser、threejs。

1. 用内容哈希、来源版本和框选编号形成稳定拆分 ID；先查询机器清单避免重复生产。

> 适用技术栈：cocos、phaser、threejs。

2. 不直接裁出带背景、相邻对象、光晕或阴影污染的区域。需要时重绘边缘、补全遮挡部分并在深浅底检查透明度。

> 适用技术栈：cocos、phaser、threejs。

3. 记录生成工具/模型、提示词或编辑摘要、参数、种子、输入版本、日期和人工编辑步骤；外部素材的来源或版权/许可无法确认时不得进入 `accepted`。

> 适用技术栈：cocos、phaser、threejs。

4. V2 从 ownership/F2 事实与实现分类开始，先做状态分析，按唯一原子部件登记 placements，核对来源和真实文件后生产。用户明确要求独立标注审阅时，以下专项工具条款才适用。使用确定性栅格脚本生成左侧原图、右侧说明的 PNG。
   `node scripts/generate_effect_image_annotation.mjs docs/visual-assets.json --project-root . --scene-id <scene> --state-id <state> --output evidence/coverage/<scene>-<state>-annotation.png --proposal evidence/coverage/<scene>-<state>-proposal.json`。正式生成必须带 `--proposal <file>.json`；省略该参数直接失败，不生成只有用户图示的成功产物。
   标注图必须同时可见三类用户标签：`generate-now`（新建图片资产）、`reuse-existing`（复用现有图片）和 `runtime-program`（程序绘制或动态逻辑）；后两者不触发位图拆解确认，但不能从专项标注图中省略。PNG 右侧每个编号只显示用户摘要和上述中文标签，左侧只画区域/原子框与稳定编号，不显示 placement ID、坐标尺寸、组件/实例/状态/资产 ID 或英文结构字段。`--proposal` 输出的是拆解分析技术 JSON，必须完整保存画布尺寸、区域和 component/placement bounds、状态分析、生产合同、atomic requirements 与资源映射；它与 PNG 元数据、实际区域定义及 confirmation 的任务归属共同构成技术审计链。复用区域按[图片复用证据合同](reference-asset-asset-production-routes.md#图片复用证据合同)核对已验收素材、源文件与兼容证据的实际摘要，并在技术提案冻结当前区域的复用快照。

> 适用技术栈：cocos、phaser、threejs。

5. 独立标注工具的 `bitmap-decomposition` 确认必须把 `proposal_id`、实际目标文件、`region_id`、区域定义、提案/决定记录文件、PNG 文件/MIME/版本 和决定 ID 写入对应覆盖区域；决定记录还必须绑定 `decision_source=user-message`、实际用户原文、`thread_id`、`work_item_id`，且决定时间不早于冻结时间和提案 `created_at`。这些实际用户消息/任务身份由编排器写入，验证器只核验完整性与绑定，不宣称能密码学证明来源。

> 适用技术栈：cocos、phaser、threejs。

6. 使用该独立工具时，在开始任何裁切、抠图、分层、AI 分割/补全或生产派生位图前，必须运行 `node scripts/validate_visual_manifest.mjs docs/visual-assets.json --stage LAYOUT --check-files --project-root .`；只有结构校验和文件证据均通过才可执行。bitmap-decomposition 确认只接受生成器产出的标准 PNG，必须包含正式 PNG 魔数/MIME/尺寸和实际原图记录；冻结原图必须是完整合法 PNG，且 PNG IHDR 宽高与选定 scene/state 画布一致。标注图逐区域复核编号、分类、中文摘要、bounds、placements、生产方式和实际区域定义；编号对应的“编号 + 中文摘要”及“新生成/复用”必须真实绘制在 PNG 右侧说明栏，并分别绑定 `production_method`、`production_origin`、`delivery_kind`，不能只藏在 iTXt；正式流程不生成或接受 SVG 标注。右栏中文使用随包的 OFL 点阵字库，覆盖 GB2312、ASCII 和中文标点；未知字符必须在生成阶段报错，不得绘制缺字框继续通过。非拆解 USER_DECISION 的普通图片证据仍按普通路径检查。提案、冻结目标或区域变化时，该次专项确认失效。决定只覆盖本次位图拆解范围，不授权改变玩法、布局或视觉事实。效果图清单根节点还必须绑定 `workItemId`、`candidateVersion`，不得使用旧 snake_case 根字段。

> 适用技术栈：cocos、phaser、threejs。

7. 生成式位图输出独立位图；只有其他生产方法在合同允许时才输出图集。核对尺寸、锚点、九宫格、采样和纹理预算，再写入唯一权威 `visual-assets.json`。不得把 `runtime-data` 或 `runtime-rendered` 区域裁成位图。owner_type 是合同与确定性 F2 的机器事实，验证器不从像素臆测；必须先绑定既有 coverage/ownership 证据再生成提案。
