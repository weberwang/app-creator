# 场景视觉还原合同

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

各技术栈统一按 V1–V4 推进；V1 先验证功能，3D 世界按[实现分流](game-design-exploration.md#implementation-routes)先确认机位稿再制作正式场景，按空间风险选用灰模或关键组件验证，2D 世界和 UI 按需选择占位方式。3D 本批整体场景经人工确认后按[生产交接](game-design-exploration.md#production-handoff)处理模型；V2–V4 依当前合同完成视觉目标、交接、资源导入和运行验收。现有机器字段及图像工件要求按[工具边界](game-design-exploration.md#tooling-boundary)执行，无法满足时保留阻断。

## 结构化 Schema

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

场景视觉阶段依次使用 V1–V4。V2.1 由用户整批确认正式二维新稿，再按组交接布局与资源。三栈专项工具用 `LAYOUT` 标记布局工作，用 `ASSETS` 的 `asset-integration` 证据绑定 `visualManifestFile` 与导入结果。两者都是 V2 内部工作。V3 在实施包中核对实际组合与运行候选，V4 提交当前版本供用户审阅。

> 适用技术栈：cocos、phaser、threejs。

`display_layer_planning` 不再支持 `deferred_layers`。场景 Work Item 的 `inventory` 只记录场景自有常驻显示层；modal/popup 等弹窗建立独立 DISPLAY_LAYER Work Item，并在自己的 `inventory` 中记录完整事实。弹窗仍必须提供 `host_scene_id`、required state 与宿主的对应关系、必要的上下文图和自身 V3 运行轨迹，但其状态不进入宿主场景验收。字段由 `display-layer-planning-contract.mjs` 校验，边界见[场景与显示层职责](./reference-domain-display-ownership.md)。

## 视觉阶段 Schema

> 适用技术栈：cocos、phaser、threejs。

旧的单数 `visualDecompositionConfirmation` 不再兼容；实施包必须使用按 `scene_id+state_id` 分组的 `visualDecompositionConfirmations[]`，每组覆盖该组全部新生成、复用和非图片逻辑编号，并冻结 annotation/proposal/decision/receipt 身份。

> 适用技术栈：cocos、phaser、threejs。

V2 生产依据、V3 运行观察和 V4 人工决定按[视觉质量专业复核](./reference-orchestration-visual-quality-gate.md)分别记录。
效果图 Evidence 还必须绑定 `scene_reconstruction_contract`：冻结 target 条件、完整 composition、逐区域视觉事实、runtime fidelity obligations、目标绑定 layout/responsive、默认可用性验证或明确选择的精确模式、预声明容差和完整实现计划。V3 fidelity case 按 `visual_validation.mode` 取证：默认 `usability` 关注布局关系和可用性；项目已声明的关键几何容差在 `usability` 中仍须按现有校验入口核对；只有明确选择 `exact` 时才要求完整逐 region 测量矩阵及严格像素差异、side-by-side/overlay/diff。

## 场景还原 schema 与验证命令

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

Evidence Manifest 的 `current_stage` 为 V2 时，场景合同和组合验收字段按当前硬门校验，但允许尚未产生 V3 `fidelity_cases`；只有显式 `current_stage=V3` 才要求非空 fidelity cases，并仍由 V3 runtime validator 执行真实文件、F2/F3 和正式 Scene 消费门。

> 适用技术栈：cocos、phaser、threejs。

V3 的合同还必须声明 `combination_preacceptance`，固定视觉实施单元必须提供完整 `scene_asset_usage`；F2 只接受带 `validationMode=MACHINE`、当前 baseline/diff 身份和机器 evidence 的确定性验证事实，不再产生 `visual_fidelity_review`、`production_contract_review` 或 `component_reviews`。默认 `visual_validation.mode=usability` 时，机器事实验证关键关系、可读性、边界和交互，不强制像素级差异或全视口/全状态矩阵；`exact` 仅在明确精确需求时启用。旧的独立资源或缺任一新增 effect-image 字段的工件不兼容当前 schema。

> 适用技术栈：cocos、phaser、threejs。

根因只使用 `方案缺失`、`执行问题`、`验收问题`。缺字段或记录问题先 `repair`，上游事实未变的机器验证问题用 `revalidate`；只有 `upstream-fact-invalidated`、`scope-changed` 或 `hard-gate-would-be-bypassed` 时才给出 `returnStage`，并取最早受影响阶段。普通候选身份变化不触发回退。

> 适用技术栈：cocos、phaser、threejs。

V2 组内交接设计来源、技术结构、状态差异和实际资源。V3 的 F2 检查、fidelity case 及组件验证均须使用当前身份绑定的机器证据，不填写人工通过。V4 才按正式组合记录人工结论。用户明确要求单独审阅拆解图时，由相应工具记录本次图稿、用户原文和真实决定，不能代替模块定稿。

> 适用技术栈：cocos、phaser、threejs。

上述限制针对机器工件中的重复审阅字段，不取消现有选图、拆解、布局和运行验收中的实际人工视觉确认。观看舒适、主题/受众适配与美术完成度意见保存在现有任务验收材料，机器 F2 的 `validationMode=MACHINE` 只表示事实核对；不能将其单独表述为美术或持续游玩已通过。

> 适用技术栈：cocos、phaser、threejs。

效果图相关 Schema 统一使用 `origin=provided|generated`。已经生成的 `reference_target`、上下文效果图和 V2 拆解工件须带各自的 `generation_record`。V2 的原子 expected asset 仅冻结生产规格和预定路径，V2 生产后核对实际生成记录。provided 文件禁止携带生成记录。generation record 的身份字段、完整 `style_reference_inputs`、canonical 全局视觉一致性提示词、`style_drift_policy=forbid`、实际 `full_prompt`、输出文件、`consistency_status=passed` 与 `consistency_evidence` 由共享合同进一步校验，Schema 不承担项目具体美术风格解释。

> 适用技术栈：phaser、threejs。

V2 以当前生产组维护布局与使用关系，按实际需求选择可用性验证或精确还原。V3 在当前宿主核对实际消费和运行输出，V4 由用户检查显示效果。
