# 视觉实施准入与证据

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

第 4 阶段确认全局视觉方向；V1 确认模块完整方案，V2.1 正式二维先由用户整卡确认主稿和必要差异稿，再推理布局并按组生产、组合预览和冻结。V3 完整实现并验证还原，V4 由用户对照审阅与定稿。图片／UI 拆解布局要求只适用于相应内容。

## 任务范围与显式批准

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

视觉验收通过 `visual_validation.mode` 区分 `usability` 与 `exact`，默认使用 `usability`。普通候选的位置、尺寸、边距、换行和几何变化须符合已声明适配或已确认目标容差，并检查越界、裁切、关键遮挡、不可读及交互失效；effect-image 也不自动切换到 `exact`。只有用户明确要求像素级还原或项目合同明确指定时才使用 `exact`，并启用严格容差、全视口/全状态矩阵和完整差异证据。V2 拆解、布局父子关系、顺序和内部几何一致性仍需保持。

## 弹窗工作项与场景解耦

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

第 4 阶段按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)确认代表稿与适用的角色设定。`globalVisualBaselineSelectionRef` 通过后方可写入 `global-static-baseline-frozen`。该引用跨工作项复用时保留生产者 `workItemId`。模块 V1 确认功能、流程和状态边界。V2.1 整卡确认正式二维设计稿后，按组自主交接真实结构、必要图稿和资源导入事实。

> 适用技术栈：cocos、phaser、threejs。

正式消费已登记的视觉资产、替换旧视觉实现或声明视觉完成时，必须由共享视觉前置校验器复核当前场景 Work Item 的 V2 生产分组、适用的布局与资源导入记录；声明视觉完成时另需 V3 运行候选。仅含 `SHARED`/`MODULE` 的 foundation-only 包按是否声明视觉依赖分流：纯工程包不消费视觉产物或正式可见资产，只需当前任务范围、工程基线、冻结实施包和工程证据即可在全局选图前实施；声明视觉合同或资产生产依赖的基础包仍必须通过机器复核的 `globalVisualBaselineSelectionRef`（实际 generated 候选、唯一 SINGLE_HUMAN/CONFIRMED 决定、冻结正文实际文件）和 `globalStaticBaselineState=global-static-baseline-frozen`。一旦声明正式视觉资源消费等视觉行为，即使单元类型仍为 `SHARED`/`MODULE`，也回到正式 V2 视觉门。包含 `SCENE`、`DISPLAY_LAYER` 或 `INTEGRATION` 的包在正式装配时消费 V2 分组，指定效果图路线同时核对 `layout-ready`。全局选择根证据的生产者 Work Item 可被多个消费者引用，但场景 V2–V4 证据仍必须绑定当前场景 Work Item；阶段名、`stageId` 文本、根 PASS/布尔值、说明文字和 批准记录文字都不是证据；所有证据必须使用 Work Item、Unit Result、候选标识和实际文件引用。必要业务字段或路径缺失/格式错误先 `repair`，上游事实未变的机器验证失败按 `revalidate` 只重跑当前门；只有上游事实失效、任务范围真实变化或硬门将被绕过时，才按最小范围更新并 `return` 到最早受影响阶段。普通候选身份变化不触发 `RETURN`，不使 V2 拆解记录失效；下游按受影响范围失效，不默认整 Work Item 重做。

## 实施顺序状态硬门

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

使用三栈高保真专项工具时，`highFidelityPrerequisite.stage` 使用 `LAYOUT`，指向 V2 的布局工作记录。`highFidelityPrerequisite` 是 SCENE/DISPLAY_LAYER 必填、其他类型必须为 null 的严格 nullable 字段，引用当前单元所属 Work Item 的 V2 方案。SCENE 引用场景工作项证据；DISPLAY_LAYER 引用独立弹窗工作项证据，并额外以 scene/layer/host 身份绑定实际宿主上下文及适用参考。两者不得共用一个实施包，也不要求使用同一 `evidenceFile`；必要业务字段缺失、任务归属不符或文件缺失均拒绝；摘要不参与验收。

> 适用技术栈：cocos、phaser、threejs。

V2 绑定当前生产组和来源。V3 实施包消费实际结构与资源，V4 经用户确认方可关闭。

## 状态、阶段与停止门

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

有外部图片来源时在 V2 交接原图和组件关系。缺少文件和证据时修复相应范围。V4 反馈按组返回 V2 或 V3，业务要求变化才回 V1。

## V1–V4 机器状态依赖

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

| 阶段 | 唯一完成状态 | 下游硬依赖 |
| --- | --- | --- |
| V1 | 完整模块方案与验收 | 当前模块的规则、状态、进度与行为，按需验证风险 |
| V2 | 设计与生产 | 生产分组、布局与复用事实、资源导入及来源 |
| V3 | `v3-runtime-integration-candidate` | 实施结果与运行证据 |
| V4 | 审阅与定稿 | 当前候选的人工验收决定 |

> 适用技术栈：cocos、phaser、threejs。

V3 实施包读取当前 V2 生产分组及适用的布局与资源证据。进入 V4 时复核上游来源及 V3 当前运行候选。完成模块时还要核对用户对该版本的定稿决定。

> 适用技术栈：cocos、phaser、threejs。

`global-static-baseline-frozen` 是静态基线的独立状态，不是 V2 完成状态。正式可见 Scene/UI 工作进入集成状态前，校验器必须从 V2–V4 的不可变文件证据派生运行候选；无副作用本地 A4 不因等级标签额外进入批准门。裸 `frozen`、未知阶段、根摘要、手写 PASS 或 `stageId=main/integration/production-entry` 均失败。

## 全局视觉冻结与实施顺序

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

基础工程在第 4 阶段冻结全局视觉基线。每个模块依据已确认的 V1 方案独立推进 V2，无需等待整版所有场景和状态出图。按 UI、HUD 和玩法内容分组复用结构与资源，局部变体注明适用状态和差异。指定效果图还原时按实际目标绑定 scene master/reference target、必要的宿主上下文与 `scene_reconstruction_contract`。

> 适用技术栈：cocos、phaser、threejs。

具有视觉依赖的 foundation-only 包必须同时通过 `globalVisualBaselineSelectionRef` 的实际候选、唯一人工确认及来源文件校验和 `globalStaticBaselineState=global-static-baseline-frozen`，缺失任一项时 fail closed；纯工程包只需当前任务范围、工程基线、冻结实施包和工程证据，不等待全局选图；一旦基础包声明正式视觉资源消费等视觉行为，即回到正式 V2 门。混入 SCENE/DISPLAY_LAYER/INTEGRATION 的包以 V2 生产分组和适用的导入证据作为正式视觉资源装配前置。全局选择是独立硬门，不能替代逐场景 V2。参考模式的 `effect-image` 仍在同一 Work Item 内完成 V2–V4。

> 适用技术栈：cocos、phaser、threejs。

正式代码包按 `SHARED`→`MODULE`→`SCENE`→`INTEGRATION` 或 `SHARED`→`MODULE`→`DISPLAY_LAYER`→`INTEGRATION` 排列；SCENE 与 DISPLAY_LAYER 不得混在同一包。正式视觉资源装配单元直接读取所属 Work Item 的 V2 证据，`hostSceneId` 不构成宿主场景完成依赖。

## 高保真前置

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

V2 在同一工作项内按组维护视觉来源和必要的拆解与布局。V3 接入正式工程并验证消费者和交互，V4 由用户体验和确认。

> 适用技术栈：phaser、threejs。

SCENE 与 DISPLAY_LAYER 分别绑定各自 Work Item 的 V2 证据，使用独立 `evidenceFile`，不共用同一证据包或同一文件；各自的 scene/layer/host 及任务归属必须一致，candidate/diff/target 摘要仅作可选追踪。必要业务字段、格式、路径、越界或缺文件错误先 `repair` 并重验当前门；上游事实未变但机器证据过期/失败时为 `revalidate`。只有上游事实失效、任务范围真实变化或硬门将被绕过才 `return` 到最早受影响阶段；普通候选身份变化不触发回退。

## 视觉阶段 Schema

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

按 `module-four-phase-v1` 声明本轮阶段。公共工作项的 `productionGroupsRef` 与 `evidenceRef` 绑定生产和运行证据，V4 通过当前版本的真实决定定稿。

> 适用技术栈：cocos、phaser、threejs。

全局基线冻结前先建立视觉 brief，同屏展示三张同条件风格草图，按反馈修订选中稿。随后在专项卡审阅适用设定，有 UI 时同卡三选一，独立确认[公共 UI 规范](../../app-workflow-control/references/global-ui-standards.md)。适用的提前角色与规范齐备并确认完整合成稿后，由唯一 `SINGLE_HUMAN`/`CONFIRMED` 记录绑定最终实际代表稿；候选图片路径只允许 PNG/JPEG，文件门还会检查真实图片魔数，不能用同后缀文本伪装。`globalVisualBaselineSelectionRef` 必须绑定独立的选择根证据、已提交的 generated 图片及生成记录、决定文件和冻结正文实际文件。完整字段见 本栈 `global-visual-baseline-selection.schema.json`，机器文件门由 `global-visual-baseline-contract.mjs` 核对实际文件与业务内容。只有该引用完整通过文件门后才能写入 `global-static-baseline-frozen`；全局选择是独立硬门，不能替代当前模块的 V2 分组与来源。

> 适用技术栈：cocos、phaser、threejs。

选择根证据顶层 `workItemId` 是生成并冻结候选与人工决定的生产者身份；消费者 Work Item 只通过引用的 `path` 复用该根证据，不得将消费者身份写回根、候选生成记录或人工决定。
