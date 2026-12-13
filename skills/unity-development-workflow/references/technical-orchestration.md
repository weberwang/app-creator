> 迁移说明：公共阶段流程唯一入口为 `$app-creator-workflow`，公共状态唯一入口为 `$app-workflow-control`。本文件完整保留原技术栈编排正文供领域参考，冲突处遵守当前仓库公共规则：未经用户明确要求不提交、不创建分支或 worktree；截图由用户人工检查。

---
name: app-creator-workflow
description: Unity 6 游戏领域编排角色；在 app-workflow-control 已建立 Work Item 后，按七阶段项目视图和 V1-V5 场景闭环协调架构、玩法、视觉、资源、音频、QA 与整体验收。
---

# Unity 游戏开发编排

以 [`app-workflow-control`](../../app-workflow-control/SKILL.md) 为唯一全局状态、风险门、任务范围和证据权威。本 Skill 负责 Unity 领域拆分、交接物冻结、Editor 写入编排和证据收敛；不维护第二套状态机，不代替用户批准有副作用的操作。

验收以用户要求和实际完成情况为准，合同记录目标与实施边界。目标内普通实现修复记录实际调整及验证，不重复确认未受影响决定；设计目标、布局依据或范围发生变化时更新受影响材料。公共控制器按实际引用核对已冻结目标、人工确认和相关证据的内容身份及摘要；摘要不证明用户身份，内容失效按受影响范围重验或重新确认。

## 最短流程

1. 读取 Work Item、当前阶段、工程基线和适用门禁；先按[Unity 插件能力路由](./unity-plugin-routing.md)选择插件 Skill，再按需读取[工作流总览](./workflow-overview.md)、[@Unity 执行契约](./unity-plugin-execution.md)、[项目发现](./project-discovery.md)、[3D 资源工作流](./3d-asset-workflow.md)、[模块规划](./module-planning.md)、[SDK 统一初始化](./sdk-initialization.md)、[产物存放与证据边界](./artifact-storage.md)、[响应式 UI 合同](./responsive-ui-contract.md)、[屏幕 UI 布局与节点树](./ui-layout-and-hierarchy.md)、[UniText 与固定 JSON 文案](./text-and-localization.md)、[视觉工作流](./visual-workflow.md)、[美术质量合同](./art-quality-contract.md)、[动画意图合同](./animation-intent-contract.md)、[九宫格 UI 合同](./nine-slice-ui.md)、[布局校准](./layout-calibration.md)、[游戏实现](./game-implementation.md)与[交付](./delivery.md)。
2. 按[七阶段流程](../../app-creator-workflow/references/workflow.md#七阶段)展示立项、产品规划、技术方案、基础工程与全局方向、模块实现、跨模块集成和整体验收。局部任务落到最早受影响阶段。
3. A3 生产实现前明确 Implementation Package 的基线、文件所有权、Unity 对象所有权、执行单元、非空 `acceptanceCommands` 和停止条件。进入 `IMPLEMENTING` 后由控制面创建 `evidenceRoot/execution-state.json`；单元结果记录真实证据并绑定计划顺序，`unit-check` 只校验结果，不运行验收命令。
4. 实施后记录候选差异，推荐 T0-T3 测试等级后自动执行；证据失败优先原地 `repair`，上游事实未变时 `revalidate`，仅在上游失效、范围真实变化或将绕过硬门时 `return`。`RETURN` 由 `affectedScope` 推导恢复点并归档执行状态，不手选恢复状态。
5. 阶段完成后回到控制面运行 `check`/`run`；场景工作项按公共控制器的 `visual-stage` 命令及实际阶段门相邻推进，V4→V5 前核对当前证据与执行闭环。验收通过后，由主代理按[最小 Git 提交集](../../unity-domain-contracts/references/minimal-git.md)递归检查必要引用并仅在用户明确要求时创建本地阶段提交。外部写入、付费、真机、破坏性删除、签名、上传和发布必须由控制面建立精确对象审批。

图片与动画采用[图片优先的确认方式](../../unity-domain-contracts/references/simplified-workflow.md#图片优先的确认方式)：阶段内技术分析、布局决策和制作参数内部维护，直接展示真实候选；已有阶段或专项交付确认后不再请求文字复述确认，同目标返修直接展示前后对照。玩家画面按[游戏内文案](./game-copy.md)维护同一可见表达，内部规格、效果图与运行数据来源分清归属。

## Unity 原生执行约束

- 国际化按[阶段职责与启动顺序](text-and-localization.md#初始化时机与阶段职责)执行，S00 完成 UniText 引用、JSON 加载和统一绑定实现及结构回读；后续按[运行验收](foundation-workflow.md#国际化基础能力验收)取得实际加载和绑定结果。就绪前只约束依赖本地化内容的显示，无关 SDK 继续独立启动。

- 首次建立工程、规划模块或新增目录时遵守[项目结构约束](./project-structure.md)，目录映射、asmdef、场景生命周期与所有权在 TDD 和实施包中保持一致。
- Unity 写入前发现实例，按规范化项目路径绑定唯一 Editor，并等待导入、编译和域重载稳定；写后复读目标对象、Console、Scene/Prefab、Importer、GUID 与登记结果。切换场景及其他可能触发保存提示的命令之前，先按[场景保存前置检查](./scene-save-recovery.md)只检查当前任务修改的场景，并通过 Unity 场景保存命令保存。
- `Assets/` 中由 Unity 管理的文件与 `.meta` 视为一个所有权单元。禁止脱离 AssetDatabase 生成或猜测 GUID；移动/重命名资源优先使用 Unity API，避免引用断裂。
- `ProjectSettings/`、`Packages/`、Build Settings、Addressables 全局配置、共享 asmdef 与跨场景入口只能串行修改。同一物理 Unity 项目的正式 Editor 写入保持单写者。
- Runtime 程序集不得引用 Editor 程序集；Scene、Prefab、ScriptableObject 与 UXML/USS 修改必须保存并在域重载后重新验证序列化引用。
- 项目采用的 SDK 由 Foundation 中映射的[唯一初始化入口](./sdk-initialization.md)独立启动和追踪；不得让无关 SDK 或首帧等待整批初始化完成。
- 研发验证优先 EditMode、PlayMode、Game View、静态预算和无设备构建。未经用户明确要求，不启动 Standalone/Player 或真机；发布动作也不因构建成功而自动获批。

## 场景 V1-V5

图片目标的 `SCENE` 和 `DISPLAY_LAYER` 的 范围在模块任务中记录，V2–V5 按[阶段人工确认](../../unity-domain-contracts/references/stage-confirmation.md)推进：V2 确认目标图、V3 先后确认拆解图和布局图。3D 世界可显式采用公共[无图 3D 场景合同](../../app-workflow-control/references/world3d-scenes.md)，以空间规格、适用的风险验证、联合单次审查及用户空间／方向确认、模型规格和正式资源证据推进，不走 V3 双图；旧 Unity 原生图片工具若不支持无图合同，如实报告限制。V4 可生产资源级 Prefab 和临时预览，正式宿主接入与布局校准在 V5；实际运行交付仍由用户确认，技术 PASS、初始授权或沉默不能代替。

3D 世界按第 4 阶段全局方向、V1 模块方案、V2 模块设计与确认、V3 模型规格、V4 资源准备、V5 完整实现及运行验收推进；按空间风险选择灰模或关键组件验证。2D 与 UI 同样按各自介质覆盖模块状态和进度。视觉任务读取[视觉工作流](./visual-workflow.md)和[场景闭环](./scene-loop.md)。

公共资源按[登记与使用规则](./shared-asset-usage.md)从功能/场景规划贯穿 V1-V5：早期识别共享候选，V3 先查项目资源总表再选择复用或统一生产，V4 用真实产物复核；资源交接时由指定单写者同步登记，场景/显示层记录实际消费关系，替换后只重验受影响消费者。

屏幕 UI 在 V3 拆解确认后读取[居中与机器布局包](./ui-layout-plan.md)：功能父级与位置参照分开，底板可兼任组件根，严格居中与图文联合居中从确认事实派生；先通过 `layout-plan/layout-check` 检查，再生成供用户确认的布局图。机器结果不替代阶段确认，目标内技术修复继续使用 `repair + revalidate`。

屏幕 UI 的 V3–V5 沿用原生布局计划；V5 按[布局控制权与真实组件快照](./ui-layout-runtime.md)回读位置、宽度、高度的实际写入者和同批几何，并显式运行原生布局报告检查。Unity 原生合同可用 `uiLayoutPlanRef` 与 `uiLayoutMeasurementRef` 引用计划和报告，但公共控制器当前不自动执行该布局引用链检查。uGUI 与 UI Toolkit 分别按原生机制取证，不以计划、静态参数或测试夹具代替运行事实。

- V1 确认完整玩法方案；3D 世界默认直接制作正式场景，按空间风险选择灰模，2D 使用平面布局与正式工程。V2 确认视觉目标及适用的 Scene/Prefab/UI 结构、稳定节点 ID、宿主上下文、响应式布局、安全区、多语言文本策略和验收轨迹；`world-3d` 使用空间与方向依据。屏幕 UI 继续按[布局参照规则](./ui-layout-and-hierarchy.md#布局参照选择)确定定位。
- 图片／UI 路线 V3 按[文本与色彩拆分路线](./visual-decomposition-routes.md)识别独立部件，冻结节点职责、实际层级依赖、语义分组、布局和视觉来源；屏幕 UI 使用[节点树与组件分组规则](./ui-layout-and-hierarchy.md)。`world-3d` 按公共合同记录模型及模块接口，不要求图片拆解／布局图确认。
- V4 验证正式资源生产、实际 Importer 回读、资源级序列化引用和导入结果；可生产并验证资源级 Prefab、提供临时组合预览，不在本阶段实施正式宿主 Scene/场景装配 Prefab/UXML 或校准布局。不得以灰模或整张效果图冒充正式资源。
- V5 在 Editor/PlayMode 中完成正式接入、交互轨迹、清理、Console、响应式与性能证据；美术质量五项逐项通过，并按适用性验收正常游玩、重复反馈、事件峰值和同屏叠加。动态证据与人工显示确认通过公共 Evidence Manifest 的 `art-experience-acceptance` 条目绑定当前工作项/候选/场景；机器参数不能代替视觉确认。场景只闭环自身画面与常驻 HUD；modal、popup、drawer、toast 建立独立 `DISPLAY_LAYER` Work Item 和 Implementation Package，其 `hostSceneId` 只表示上下文，未完成不阻断宿主场景 V5。

## 领域协作

制作、架构、玩法、视觉、3D、音频、数值、QA 和发布 Skill 只提交领域提议、实施结果或证据。玩法事件对应的视觉、音频、镜头、时间与生命周期反馈由 [`$app-feedback`](../../app-stack-unity/references/native-contracts.md#mode-unity-game-juice) 协调；规则和权威状态仍由玩法角色持有。现有 Spine 角色仅换皮时调用 `$app-spine-reskin`；新 Spine 动画在 Work Item 明确生产者，3D 绑定与动画分别路由到下述专用技能，模型与贴图 Skill 不默认承担动画制作。开发者不得审查自己的交付；F2 领域质量审查和 F3 工程验证分开记录。并行规则见[多代理执行](./multi-agent-execution.md)。

3D 模型与 PBR 贴图制作遵循[3D 资源工作流](./3d-asset-workflow.md)。新制网格先交用户确认，贴图按[`$app-3d-texturing`](../../app-3d-texturing/SKILL.md#贴图制作路线)确定工具。按[模型与贴图共同交接](../../unity-game-3d-texturing/references/model-texture-handoff.md)冻结几何、UV、槽位、烘焙输入与返修依赖。Unity 插件负责导入器、Material/Renderer、资源级 Prefab 和运行验证；正式模型和贴图按目标风格与预算执行生产流程，简单基础体拼搭赋色不构成模型成品。

3D 角色由 [`$app-character-rigging`](../../app-stack-unity/references/native-contracts.md#mode-unity-game-3d-rigging) 通过 Blender MCP 制作骨架、控制 Rig、蒙皮和角色模型导出，由 [`$app-animation`](../../app-stack-unity/references/native-contracts.md#mode-unity-game-3d-animation) 制作动作、烘焙运行时曲线与逐 Clip 导出。按[角色共同交接](./3d-character-handoff.md)绑定模型/UV、贴图、骨架/权重、Root 和挂点来源，按[Unity 角色导入合同](./3d-character-unity-import.md)接入 Avatar、Clips、Animancer Pro 播放组件、Animator、材质与 SkinnedMeshRenderer。模型/UV 缺陷退建模、表面缺陷退贴图、Rig/权重缺陷退绑定、动作/曲线缺陷退动画；只重验实际受影响依赖。动作方案确认和实际素材人工验收沿用[动画意图合同](./animation-intent-contract.md)，不新增阶段，不套用 2D 专用检查器或 `riggingDelivery`。

Unity 原生 2D 骨骼、蒙皮和角色动画交给 [`$app-character-rigging`](../../app-stack-unity/references/native-contracts.md#mode-unity-game-2d-rigging)：拆件前确定项目视角、方向及实际使用场景，玩法与骨骼角色提前评审接口；由视觉资产角色生产部件，骨骼角色按场景设计动作与节奏，保证目标运动范围内的部件无缝组合，交付 Prefab、动画与 Animancer Pro 接口。正式生产前验证最小资产链路；QA 分资产交付前与玩法接入后两轮独立检查，显示效果交用户人工验收。拆件和代表性动画分别取得当前版本确认；沿用现有工作项及实施单元，不新增角色资产状态机或非法工作项类型。

正式原生 2D 骨骼资产交玩法前执行[骨骼交付门禁](../../unity-domain-contracts/references/rigging-delivery-gate.md)，将当前角色的资产检查与目标项目播放回归接入 F3，缺证或失败按岗位退修。门禁读取既有 Work Item/Evidence 的 `riggingDelivery`，不把工具夹具通过当成角色就绪，也不替代既有人工确认。

2D 动画公共工具、导入规范、资产校验、批量对账及回归能力交给 [`$app-animation`](../../app-stack-unity/references/native-contracts.md#mode-unity-game-2d-animation-ta)，具体角色资产仍归骨骼制作。总控按[2D 动画岗位协作](./2d-animation-collaboration.md)在既有实施包指定动画质量负责人，落实动作标杆与专业审查；其与被审资产制作者分离，可由现有 QA 中具备相应能力的独立审查者承担。TA 工程结果、专业审查意见与用户视觉确认分别记录，不增加用户审批阶段。

## 工具入口

游戏运行时 UI 使用 uGUI，文字先评估 UniText 并按[完整还原标准](visual-decomposition-routes.md#完整还原的判断标准)核实原生、图片或待验证，先按[文本与 JSON 国际化](text-and-localization.md)检查安装，异常时由用户选择修复或回退 TMP。使用 Canvas/RectTransform 与 Prefab，安全区复用 `SafeAreaRectTransform`；新增编辑器工具使用 UI Toolkit。按[插件能力路由](./unity-plugin-routing.md)选择对应操作技能。

V4/V5 涉及正式资源或序列帧交接时，按[加载与序列帧合同](./resource-loading-and-frame-handoff.md)在唯一资源总表声明 `loading`，由 `uwt_inspect_resource_handoff` 读取实际路径、动态键、Clip/帧身份及消费者。实施包绑定 `resourceHandoff` 后，交付必须消费当前 `resourceHandoffInspectionRef`；不默认 Resources、不强制 Addressables，不把普通 address 当作加载证明。

项目文档与 JSON Job 仍由最小文件工具处理；控制状态由 `app-workflow-control` 处理，Unity 事实由 [@Unity](plugin://unity@openai-curated-remote)、`com.unity.pipeline` 与随附 Toolkit 处理：

```powershell
node .\.agents\skills\unity-development-workflow\scripts\workflow-files.mjs init-docs --project-root D:\Projects\my-game --project-id my-game
node .\.agents\skills\app-workflow-control\scripts\workflow-control.mjs status --repo D:\Projects\my-game --work-item D:\Projects\my-game\.workflow-control\work-items\current.json
```

Unity 命令不在本 Skill 重复说明，执行时读取匹配的 Unity 插件 Skill。Node 与桌面点击都不能替代 Unity 对 Scene、Prefab、Importer、AssetDatabase、编译、测试或构建的事实验证。除非用户明确要求，不创建 worktree、分支，不签名、上传、发布或发起真机验收。
