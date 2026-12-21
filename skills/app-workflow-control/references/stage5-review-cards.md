# 工坊审阅卡片

<a id="review-presentation"></a>

## 各阶段的审阅内容和操作

每次展示或刷新实际产出，按[工坊评分规则](../../app-score-to-target/references/workshop.md)逐项评估，在同一次调用附上 `quality`。不为打分开新卡。评分不代替通过条件或人工决定。用户点击「按评分改进」才按所选范围和目标执行改进、复验和复评。

三维世界 V4 的 `runtime-acceptance` 须在审阅项 `image` 展示[本轮冻结的代表机位图](world3d-scenes.md#environment-rendering)。提供实际体验入口和光影检查要点，启用评分时同时附 `world3dEnvironment`，画面六项留给用户评价。

所有审阅卡先显示标题与分组，再展示当前项的图片、流程图或功能结构图，图下保留简短说明、可展开的原文、修改意见和提交操作。切换标签时，图示和说明跟随所选项。准备材料时按下表组织。

| 审阅对象 | 主图与依据 |
| --- | --- |
| 美术、布局、原型与运行效果 | 优先使用本轮原图、画布或实际运行画面。保留原图缩放、原型试玩、模型和音视频操作。 |
| 业务流程、多步操作与状态变化 | 用短标题写明触发、操作、结果和适用的异常分支。只有原文明确说明先后关系时才画流程箭头，例如“开始首关 → 完成目标 → 查看结算”。 |
| 功能、实体、工程与验收 | 按真实分组提供功能与子项、实体与字段、检查项与结果。标明关联对象、当前状态和验收依据。缺少依据时明确写出缺口，不推断依赖或通过状态。 |

无现成图件时，工坊从当前内容绘制图解。多状态共用的布局只说明一次，分别标出变化区域。图解不增加制图或确认轮次，也不能替代[规定的项目图件](game-project-stages.md#project-review-diagrams)、[V1 模块设计图](#v1-module-design-diagram)、可玩原型、工程证据或人工验收。闯关游戏先验收首关，再按批次扩关。

从阶段详情或工作项概览点「打开审阅卡」，返回时回到原入口。修改同一工作项中最近确认的内容，用「上一步审阅」核对目标和原因，点击「确认回退并修改」。当前工坊只暂存同一项目、同一版的待审草稿，换稿后不沿用旧输入。「重置草稿」经确认只清空本卡尚未提交的填写与附件。其他已保存的决定或任务进度按[审阅与阶段重置](workshop-stage-reset.md)处理。

「待返修」时，在工作项概览或详情查看原因，等 Codex 修改并重新送审后打开新卡。若返修中断，点「发送返修指令」即可请求 Codex 继续本轮返修，无需重置。若未确认送达，先核对原对话，确认未收到后再用「复制返修指令」手动发送。

阶段 5 的交接使用最近一次有效的领取凭据。V2.1 母稿确认后如有新增对象，可继续打开独立的 `content-design` 图集。图集或用户要求的中间材料确认后，完成生产冻结和 V3 验证，再接 V4 验收卡。母稿与图集的决定分别核验。V4 返修需要重画时，从「发送返修指令」恢复的任务可凭本轮返修归档接续同一工作项的新 V2.1 母稿。仍须本人确认新稿，不能用原验收意见代替。

在工坊的「审阅历史」按阶段和记录状态回看各轮送审内容、决定和意见。记录状态独立于阶段进度。换稿后保留原决定，未决旧稿标为已替代。重置保留原决定和重置原因。历史只读，回看后可返回原入口。缺少快照时只显示可核验的信息。工作项历史保存在项目的 `.workflow-control/review-history/`，重置时保留。

## 普通内容的集中审阅

先按[内容生产与差异审阅](content-production.md)识别共用机制和独有对象。普通生产批次用 `reviewGroup`，阶段一致、类型一致的正式工作项可用下方 `deliveryManifests` 集中送审。已有方案覆盖全部行为的批次可用 `content-delta`，对象图集用 `content-design`。同一工作项可以在一张图集中展示多个对象，无须为每个对象单建工作项。

## 关卡交付的集中审阅

首关所有必要场景完成 V4 并归档后，按[工作量与增量范围](game-content-plan.md)规划后续交付。在本次增量填写 `deliveryPlan`，写清共用能力、独有工作、风险与代表关。跨批次先用 `content-plan` 确认共同范围，需要调整时填写意见退回，更新方案再送审。

每个工作项仍登记自己的材料和审阅槽。按原入口送审或重开同组最后一张就绪的卡，工坊合并展示同一项目、同一份增量和同一阶段已就绪的 `module-plan`、`formal-design`（`visual-target`）或 `runtime-acceptance` 同类整卡。首关、待补材料、已有逐项修改草稿的附项、同一批次来源不唯一的项和另有收尾决定的项保持独立。不要为凑齐同组而提前送审或等待尚未完成的依赖。

同一轮有多份材料时用一次 `stage5_review`，主项传 `workItemPath`、`manifestPath`，附项传 `deliveryManifests: [{workItemPath, manifestPath}]`。只填本次就绪的同类工作项，不重复主项。每项独立校验，材料不齐则整组不登记。只重开时由登记的待审槽恢复。

1. 按工作项核对关卡、方案、设计图或实际试玩入口。选择关卡标记并填写修改意见，可注明机制与受影响场景。提交时，已展示且未填写意见的项确认，有意见的项退修。未展示的项不产生决定。
2. 每项使用自己的决定、实体记录与运行证据。关卡标记用于定位返修，同一工作项内任一关需要修改时该工作项仍待复验。其他工作项的有效确认保留。共享能力变更先检查依赖，按影响重验消费者和相邻关。
3. 读取各自的真实决定后逐项推进或归档。集中确认不自动归档，不能替代完整的逐关运行覆盖。全部已确认内容归档后，再核对交付下限和本版范围。材料变更或提交冲突时重新打开最新待审记录。

## 送审与交接

普通回复、状态查询、进度汇报和决定回读都不开卡。每轮对话仅首次确需展示时调用一次 `show_app_workshop`。已有工坊时，后续需要展示、送审或更新均调用一次 `refresh_app_workshop`，沿用下文各用途及交接参数。用户明确要求再次打开时才调用 `show_app_workshop` 并传 `reopen: true`。不因刷新失败自动重开。

送审时指定 `review` 选择用途，其他参数在同一层传入。查看总览时只传 `projectPath` 和可选的 `workItemPath`。

工坊按项目和工作项展示当前适用的审阅，送审时自动定位。未准备好材料时先补齐，校验失败时说明原因，不重复送审。问题跟踪和变更影响预览不代替正式确认或重置。需要对比时在修改前保存阶段基准。

在阶段内修改并确认，按提交结果继续原对话。完成修改回写或下一节点材料后，调用一次 `refresh_app_workshop`，带上 `review` 和最新材料定位新稿。收到 `chatNotice` 时在聊天中提示用户切回原卡查看，若未显示请点击「刷新」。登记成功不代表原卡已经显示新稿。宿主转发回执时原卡按需读取，始终停留在前台的卡片无法保证实时更新。正在编辑、保存或交接失败时保留原卡。连接中断后点击「重新连接」，若失败须先在宿主恢复连接。不要重发决定。

八阶段共用审阅入口。阶段 5 按模块和 V 节点组织，阶段 8 同时展示平台及准备状态。当前连接内可切换待审材料。Codex 重连后按当前证据重开。阶段 4 工程检查与阶段 6 集成检查默认依据工程证据自动核验，显式送审后必须确认，退回修改沿用同一 `reviewId` 重新送审。V2 资源批次可在条目设置 `media: {path, sha256}`，本地 WAV、MP3、MP4、WebM 单文件上限 8 MiB，支持按播放时间反馈。

阶段 6 自动核验且未另开审阅卡时，阶段 7 的 `final-acceptance` 用末批 V4 验收或 `version-scope` 的 `previousReview` 接续。原工作项须完成归档，并能从最终集成的冻结范围追溯。阶段 6–8 的同一工作项分批验收时，每个独立批次使用不同的 `reviewId`，前一批确认后可接续下一批待审卡。候选确认不授予签名、上传或发布权限。

Codex 卡片和本机工坊编辑器共用附件输入与交接状态。支持附件的文本框可以用「添加附件」选择文件，也可以直接粘贴剪贴板提供的文件或截图。纯文字按普通输入粘贴。选项、数值、下拉菜单和本机配置字段不显示附件入口。整卡最多 20 个文件，合计不超过 10 MiB。附件随用户提交审阅意见发送，交接使用 MCP Apps 的图片或嵌入资源内容。只有原对话实际能打开文件时，才记录附件验收通过。

普通审阅卡在材料和修改说明下统一展示当前状态与主操作。交接中提示正在发送，失败后提供重试，状态未知时只提供查询。浏览候选标签不会改变已选结果，选稿入口放在候选标题旁。

| 阶段 | 交付物 | 卡片工具 |
| --- | --- | --- |
| 1–3 | 立项构想及适用关键决定、游戏与非游戏盈利模式、游戏核心循环、非游戏需求与验收、技术方案，以及适用的流程图和技术设计图 | [阶段 1–3 审阅](game-project-stages.md) |
| 4 | 全局数据实体及属性 | [阶段 4 全局数据实体](foundation-data.md)，有实体时用 `show_app_workshop`（`review: "stage4_global_entities"`） 展示并统一确认 |
| 4 | 游戏画法或 App 推荐的视觉风格与界面策略 | [阶段 4 风格审阅](stage4-style-review.md) |
| 4 | 三张游戏风格草图或 App 代表页草图 | `show_app_workshop`（`review: "art_review"`），`stage: "4"`，`kind: "global-style-sketches"` |
| 4 | 游戏或 App 首批角色设定图及调整稿 | `show_app_workshop`（`review: "art_review"`），`stage: "4"`，`kind: "global-character-design"` |
| 4 | 单独确认的全局视觉基线或三维空间方向 | `show_app_workshop`（`review: "art_review"`），`stage: "4"`，`kind: "global-visual-baseline"` |
| 4 | [场景内等待层与跳转加载进度页](#loading-design) | `art_review`，`stage: "4"`，`kind: "loading-design"`，`mode: "all"` |
| 4 | 正式工程设置和公共能力回读 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "4"`，`kind: "foundation-review"` |
| V1 | [数据实体和属性](../../app-creator-workflow/references/module-entity-review.md)、[本批内容](game-content-plan.md#阶段-5-按批交付) | 与 `module-plan` 同卡确认。待处理请求、删除和移交影响沿用专用实体工具。跨批次或跨模块增量先由牵头项用 `content-plan` 统一确认 |
| V1 | 模块方案与[模块设计图](#v1-module-design-diagram)、适用的[技术取舍](../../app-creator-workflow/references/workflow.md#v1-module-technical-plan)、多状态显示需求、[按风险选用的灰模](world3d-scenes.md#spatial-risk)（可随方案确认，无独立审批要求） | `show_app_workshop`（`review: "stage5_review"`），类型 `module-plan`、`display-requirements`、`blockout` |
| V2.1 设计稿确认 | [完整主稿与必要差异图](visual-target.md#v21-设计稿人工确认)同卡送审。原样复用有效确认稿不重审 | `stage5_review`，类型 `formal-design`，传控制器返回的 `reviewManifestRef.path` 作为 `manifestPath` |
| V2.2–V2.5 生产 | 拆解与布局推理、独立素材、组合预览和冻结 | 确认设计稿后自动推进 |
| V3 实现与验证 | 正式功能、素材消费、实际布局与运行证据 | 按需查看进度，自动修复和复验 |
| V4 审阅与定稿 | 模块实际体验、三图对照和验证记录 | `show_app_workshop`（`review: "stage5_review"`），类型 `runtime-acceptance`。末批可同时确认交付范围，事后决定收尾用 `version-scope` |
| 6 | 同一联调工作项的流程回归与接入证据整卡确认，按需关联已有流程图节点 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "6"`，`kind: "cross-module-review"` |
| 7 | 当前验收候选、交付清单、需求结果、人工体验和未验证事项整卡确认 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "7"`，`kind: "final-acceptance"` |
| 8 | 真实本地平台构建候选及构建证据 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "8"`，`kind: "release-candidate"` |

<a id="loading-design"></a>

## 阶段 4 加载显示设计稿

全局视觉确定后按[加载显示交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析实际项目。使用原基础工程的美术审阅清单格式，另取稳定的 `reviewId`，用 `baselineDecisionRef` 引用同一工作项已通过的基线决定（路径与摘要）。[合并确认](stage4-style-review.md#选稿与基线确认)时引用带 `confirmVisualBaseline: true` 的无角色草图决定或首批角色决定，单独确认时引用 `global-visual-baseline` 决定。两项均填写标题、实际稿件 `image` 和针对项目的 `description`。

- `scene-wait` 展示当前场景中共用等待层，说明哪些资源、异步弹窗及前台远程请求会触发，如何退出。广告准备不触发等待层，也不计入跳转进度。
- `navigation-progress` 展示独立全屏进度页，说明跳转目标、可度量进度或不定进度、失败恢复。

出稿前[结合项目内容脑暴](../../app-domain-toolkit/references/reference-domain-display-ownership.md#loading-ideation)至少两种动作或叙事不同的创意。清单顶层的 `loadingIdeas` 按推荐顺序记录名称、具体内容来源和各适用视图的表现，`recommendationReason` 说明项目条件如何影响选择。只为首项出稿，卡片按当前视图展示本稿动作，展开可看来源、取舍和备选。以下为清单片段，分析文字不入画。

```json
{
  "loadingIdeas": [
    {
      "name": "沿航线送信",
      "source": "群岛邮差的航海图和下一关的灯塔码头",
      "scene-wait": "罗盘指针小幅摆动，结束即收起",
      "navigation-progress": "纸船按地图包下载进度驶向码头，场景就绪才点亮灯塔"
    },
    {
      "name": "折信成船",
      "source": "玩家出航前折纸船的操作",
      "scene-wait": "信纸一角掀起再落下",
      "navigation-progress": "地图、角色和音频分组就绪时逐步折出船身，入场时落水"
    }
  ],
  "recommendationReason": "地图包有连续进度，资源分组回调顺序不固定。沿航线送信更容易看出还剩多远，也能接上码头开场。"
}
```

两项同批确认。若项目只有其中一种入口，在清单顶层写明另一项不适用的 `omittedReason`，每个创意只需描述适用视图。两种都不涉及时在原方案说明，不建空卡。用户可在修改意见里改选备选方向，返修时将选定创意移到首项，更新取舍和受影响的稿件，沿用原标识。确认后在阶段 4 实施包引用决定与实际稿件，按确认的范围实现。

## Codex 卡片交接与下一审阅

用户从聊天提出选择、确认、返工或撤回时，按[聊天审阅与改稿](chat-review.md)核对目标、版本与真实提交。两个入口共用同一决定、历史与续作编号。聊天已收到提交结果时直接按下列步骤领取，勿再发送一条交接消息。

审阅卡和外层工坊对每次前台工具调用最多等待 60 秒。提交超时只表示尚未收到回执，不能据此判定保存失败。支持回读的卡片会按原令牌核对决定和续作，回读有单独的 60 秒时限。结果仍不明确时，先在阶段详情核对原记录，避免重签或改投新稿。

在卡内提交期间点击返回，工坊会等当前交接成功后再返回。结果未知时先核对原对话，避免重复发送。原宿主收到明确的迟到回执时，使用本次发送的 `deliveryId` 调用 `reconcile_workshop_continuation_delivery`。已送达的请求继续等待领取，只有确定发送失败才可重试。

工坊只将当前有效的审阅加入卡片。已重置、被替换、材料或上游依据失效的旧审阅仅供历史回看，刷新或重连时不恢复旧标签和焦点。当前轮退回意见和未受影响的其他批次仍保留。需要重新确认时，在阶段提示中核对最早变化的材料，按当前内容重新审阅。

1. 收到工坊交接后先生成并私下保存独立的随机 UUIDv4 作为 `claimId`，再以 `requestId` 和 `claimId` 调用 `claim_workshop_continuation`。领取响应丢失时原样重试，不在聊天中展示凭据。读回实际决定或任务依据，按现有门禁执行。非游戏立项、需求和技术方案确认用 `advance_workshop_project_review` 登记，游戏仍用 `game-stage`。
2. 已有卡继续送审时调用 `refresh_app_workshop` 并指定 `review`，传 `previousReview: {workItemPath, requestId, claimId}`。其中 `workItemPath` 指原卡工作项，展示工具自身的 `workItemPath` 指本次待审对象。退回后提交同一批次的新版本，保留 `reviewId`。下一卡登记后，初始化回执会更新原卡状态。普通平台准备操作回填后在原工坊打开执行结果，构建导出用专门的候选卡。
3. 需要等待用户输入或工程门禁时，用 `record_workshop_continuation` 的 `status: "blocked"` 登记实际缺项。到达本轮终点后，先由现有控制器记录真实完成，再登记 `status: "completed"`。相同请求使用已有领取凭据恢复，按已存在的产物与决定续作。

V4 反馈按实际影响选择生产或实现范围。更新后的正式体验和证据必须重新提交。

正式交接的聊天显示审阅结论和 `requestId`。领取后由工具读回既有决定或待执行请求。账本只保存跨进程所需的路由参数和收件状态，禁止保存对话正文、工具指令和意见副本；结束时清除执行参数，防重状态保留 7 天。见[工坊落盘规则](persistence.md)。

## 分阶段送审材料

Figma 节点、模型、录屏等需要专用工具查看的来源仍以真实工件及其上下文交付。V4 可附实际截图、关键帧和检查点，关联真实版本。

V1 按[送审前去重与增量确认](../../app-creator-workflow/references/workflow.md#v1-review-deduplication)整理送审清单。模块方案卡先放完整设计图，其余条目和显示需求卡只列本次待确认事项，附带理解变化所需的上下文，`artifacts` 关联当前完整方案和适用的原决定。没有待确认差异时沿用有效确认。

常规技术约定随 `module-plan` 确认。需要用户决定的技术取舍，在同一张卡集中列为审阅项。每项用稳定 ID，说明适用范围、可行选项、拟确认的推荐方案、对后续交付的影响及验收方式。多个并列取舍用 `mode: "all"`，整批批准确认卡上明确展示的方案，用户可逐项保存其他选择或修改意见。用 `read_stage5_review` 读取实际结果并回写方案及决定引用，有修改时仅将受影响项再次送审。共用方案由负责方送审，各消费者引用结果并提交自身差异。

多个同级分组用横向可滚动标签，标签下多项内容用网格，单项直接展示。长篇 Markdown 方案可展开查看，修改说明框位于方案下方。网格项可独立编辑、标记删除或撤销，父子布局保留树结构，帧序列保留时间轴。点卡底的「确认审阅」后，有修改说明或逐项操作时进入修改流程，否则确认方案并按适用门禁继续。整卡保存成功后自动通知当前 Codex 对话，交接失败可用同一按钮重试。

<a id="v1-module-design-diagram"></a>

## V0 生产分析

先在[独立的 V0 卡片](content-production.md#v0-生产分析卡)核对功能覆盖和分析缺口。专项评分随当前方案保存，无需另交审阅清单或顶层 `quality`。V0 不占用 V1 设计图或审阅评分的位置。

## V1 模块设计图

增量先检查[复用条件](content-production.md)。属于纯内容的 `content-delta` 和纯扩关的 `level-content` 仅提交差异、范围、方案和验证依据。首次制作或新增机制仍按下文提供模块设计图。

首项的 `description` 概述体验、依据、范围与本轮重点，已绑定 `visual.modulePlanRef` 时首项 `artifacts` 必须包含该路径与摘要。按需附上可直接阅读的完整 Markdown 方案。后续 `items` 以实际领域为标题、`description` 为摘要，领域内独立决定放入 `children`，单项也可直接使用父项。保留稳定 ID，标题开头可组合使用【新增】【变更】【推荐】【待决定】【沿用】【假设】，例如「【变更】【推荐】冲刺冷却」。说明中写明依据、推荐值、代价、关联影响与验收。

总图下方按领域展开本轮重点，点击「打开审阅项」进入原标签编辑。已确认内容仅作为必要上下文，不重新要求选择。按[关联影响](../../app-domain-toolkit/references/module-design/design-dependencies.md)处理修改，再按差异送审。

每个送审模块交付一张完整设计图，以已确认的 GDD 或产品规格为范围依据，以当前模块方案为绘图依据。用带方向的连线标注入口、步骤、操作或事件、判定条件、状态转换和输出。补齐实际适用的选择、失败、中断、恢复、结算及回环。跨模块交接标明调用方向和边界。

在同一画布分区展示模块内全部适用要素，包含方案已登记的规则及组合、进度、可见对象与反馈、数据与配置、依赖及内容变体。用可追溯的名称或方案 ID 标明每项对应的流程节点、状态或作用范围。静态和常驻要素标明适用范围，动态内容注明生成或配置规则。图上的未决项和延期项标明当前状态，归属其他模块的部分标明负责方。

游戏[首个正式模块](../../app-creator-workflow/references/workflow.md#game-app-first-module)在同一图上展示 GDD 首版完整局内循环，标明适用的场景衔接、关卡差异、生成规则、机制组合和局后去向。闯关游戏在同一方案标出各玩法宿主、关卡生产方式、沿用或新建工具的依据、唯一首关的实际路径和后续接入条件。只为首关及必要的共用能力展开设计。说明中引用阶段 2 已确认的试玩结论，集中审阅正式方案中的新增设计与变化。内部开发顺序无需分图或分轮送审。[后续批次](level-batches.md)仅沿用既有规则扩充关卡数据时，复用仍有效的方案与确认，无需逐关重画或重审。

首批完成 V4 人工验收并归档前，后续内容只保留扩展方向。游戏内容批次的 `module-plan` 顶层写 `productionBatchId`，首项附件包含冻结的生产范围与方案。按[批次决定与进度](game-content-plan.md#批次决定与进度)处理范围取舍，按[确认本版范围](game-content-plan.md#确认本版范围)决定是否随验收收尾。有 `levelContent` 时按[关卡批次](level-batches.md)在清单登记 `productionBatchId`，首项附件包含冻结的生产总范围与方案。仅 `kind: "content"` 使用 `level-content` 文字首项，说明关卡增量和回归范围，跳过以下绘图步骤。

保存一页可编辑的 `.drawio` 源图，并从同一画布输出完整 PNG 预览。使用 `kind: "module-plan"` 和 `mode: "all"`，将首项设为 `id: "module-design-diagram"`，标题写「模块设计图」。在 `image` 绑定预览，在同项 `artifacts` 绑定源图及当前完整模块方案。说明写明 GDD 或产品规格依据、本轮着重确认的变化及必要图例。用户打开卡片即可查看整图，也可按原始尺寸查看细节，使用同一张卡确认或提出修改。

在 `image.sourceHashes` 填入同项所有 `.drawio` 源图的 SHA-256 数组，去重后每个摘要保留一次，不包括模块方案。例如 `image: {path: "design/module.png", sha256: "<PNG 摘要>", sourceHashes: ["<drawio 摘要>"]}`。源图换版后重新导出 PNG 并同步两个摘要。只改路径或来源声明，沿用上轮预览，无法重新送审。

仅在源图末尾增删 XML 空白字符时，重新导出的 PNG 可以与上一版完全相同。源文件仍按实际字节更新摘要并重新送审，原确认不会沿用。

送审前按方案逐项核对覆盖、流程走向和分支标注。改动方案时同步更新源图、预览和摘要，沿用同一 `reviewId` 重新送审。卡片校验图件引用与摘要，图中规则与产品规格的符合性由执行者核对并由用户确认。

## 提交清单

通用与专用展示工具均接收 `workItemPath` 和 `manifestPath`，两者都是项目相对路径。宿主工作目录与项目不同，使用 `projectPath` 指定用户授权的项目绝对路径。清单为 JSON，身份字段与当前工作项和视觉阶段相符。一张卡片使用一个 `reviewId`，同一审阅范围修订后沿用该 ID。整组审阅用 `mode: "all"`，互斥候选选稿用 `mode: "select-one"`。

| 字段 | 内容 |
| --- | --- |
| `schemaVersion` | `"1.0"` |
| `workItemId`、`stage`、`kind`、`reviewId` | 当前工作项 ID、上表阶段及类型、本轮审阅范围的稳定 ID |
| `title`、`mode` | 用户看到的审阅标题及审阅方式 |
| `items` | 按审阅顺序填写 `{id,title,description?,image?,artifacts?,children?}`。可将流程或验收类别设为分组，在 `children` 记录网格子项 `{id,title,description?,artifacts?}`，整张卡各项 ID 唯一 |
| `image` | `{path,sha256}`，绑定实际的 PNG、JPEG、WebP 或 GIF |
| `artifacts` | `{path,sha256}` 数组，绑定相应的真实方案、正式设计源、节点、决策、采集报告或运行证据 |

所有路径使用项目相对路径和 `/`，摘要为真实文件的 SHA-256 小写十六进制。V1 只列一次共用信息，各状态分别写差异。V4 使用 `mode: "all"`，清单顶层的 `productionGroupsRef` 和 `evidenceRef` 各自引用本轮实际文件路径及摘要，`items` 展示正式体验材料。即使工作项的 `evidenceRef` 只有路径，送审时也须补齐实际摘要。游戏卡首项自动补充适用的关卡批次与试玩关注点。可预览的分组清单最多摘录三个事件，供体验时参考，无需逐项送审或手工重复填写。

阶段 4、6、7 的证据卡仅在对应 FOUNDATION 或 INTEGRATION 工作项进入验证或通过时展示，使用 `mode: "all"`。核对正式工程记录或运行证据后制作清单，确认后用 `read_workflow_evidence_review` 读取决定。卡片确认供人工审阅记录使用，控制器仍核对原有工程证据和放行条件。

阶段 4 正式全局基线可在方案和实施期间审阅。互斥候选用 `select-one`，单一方向或成套资料可用 `all`。将人工决定绑定到实际代表稿、代表页或空间方向，再按原有全局基线合同冻结。阶段 8 候选卡在 RELEASE 工程验证或通过后展示，填 `platformCandidate: {platformId,requestId,mode}`，并在审阅工件中引用该导出的实际候选及构建证据。

阶段 4 图片路线通过 `check-global-visual-draft` 后，用 `kind: "global-style-sketches"` 和 `mode: "select-one"` 提交三张独立草图。清单顶层的 `styleDecisionRef: {path,sha256}` 引用同一工作项对应首卡的当前决定，`hasCharacters` 根据首批角色清单填写 `true` 或 `false`。每项绑定原图和生成记录。

- 游戏引用 `read_stage4_style_review` 返回的画法决定。三张低细节草图分别探索配色、光影和氛围，比较适用的角色第一印象。
- 有界面的非游戏 App 引用 `read_stage4_app_style_review` 返回的首卡确认记录。按[App 代表页草图与角色设定](stage4-style-review.md#app-style-sketches)提交同一核心任务的三张完整代表页，比较构图、配色、光影、氛围与控件形态。

用户可直接选择一张确认。填写修改意见时，提交 `REJECTED`、`feedback` 和适用的 `selectedId`，保留原 `reviewId` 和各图 ID，按意见修改对应原图，在原卡展示更新后的三张图。草图卡和角色卡均在没有待修改意见时才提交 `APPROVED`。

首批有角色时，依据游戏文档或 App 产品规格，以已选草图原图为参考制作首批全员全身设定图，用 `kind: "global-character-design"` 和 `mode: "all"` 审阅。用 `sketchDecisionRef: {path,sha256}` 引用同一工作项当前已确认的草图选稿决定。优先一张全员图，角色过多时同批分组生成多张，各图保持画风一致。每项按画面顺序列明角色并关联角色清单。用户提交反馈后更新对应图页，沿用角色卡的 `reviewId` 重新送审全套。若无新增视觉取舍，给首批角色整卡或无首批角色时的草图选稿附 `confirmVisualBaseline: true`，同时确认全局基线。加载设计直接引用该决定。后续角色在对应批次补设计。

走风格首卡后未合并确认或有新增取舍时，单独送审 `global-visual-baseline`。在清单顶层用 `artDecisionRef: {path,sha256}` 引用同一工作项最后一张适用卡的批准决定。首批无角色时引用 `global-style-sketches` 的选稿决定，有角色时引用 `global-character-design` 的整卡决定。加载设计再用 `baselineDecisionRef` 引用独立基线卡的批准决定。

需要检查运行录屏时，可在对应卡片呈现基于实际录屏的 GIF 和关键帧，关联原始录屏。需要原始声音或实时交互时，关联正式宿主及对应记录，在卡片登记对应范围的验收决定。

## 用户决定与现有门禁

适用时，工坊从有效模块方案提取[数据容器与平台输入](ui-data-input.md)摘要，在阶段详情和现有 V1、V4 卡片提示用户。首次审阅讲清条目和操作方式，验收时提供可操作的代表数据与入口。无需按条目、数量或输入设备拆卡。

阶段 5 的 V1–V3 按[持续模式](../../app-creator-workflow/references/workflow.md#stage5-persistent)执行。V1 送审后等待用户决定，收到反馈按当前节点续作。V2.1 新稿或补审稿整批送审后等待用户确认。V2.2 到 V3 无需另行确认。V4 送审后停止自主推进，等待人工验收。开启模式、查看卡片或收到刷新回执都不算批准。

阶段 5 的常规审阅涵盖 V1 方案、适用的 V2.1 设计稿与 V4 结果。`read_stage5_review` 回读 `decision`、`userMessageRef`、`decisionRef` 和反馈。V1 用 `module-plan` 的真实批准进入设计与生产。V2.1 使用控制器生成的 `visual-target` 整卡。所有图成功加载后才能确认，加载失败可重试或提交反馈。换稿须整批重新送审。V4 用 `runtime-acceptance` 展示当前版本可体验入口、功能清单、验收路径、视觉检查要点及未验证项。已送审内容变化须刷新决定，自动检查不产生用户结论。

正式二维 V4 自动从[冻结资料](visual-target.md#运行还原与终审)提取原始设计稿、素材组合预览和实际运行画面。支持并排或单图切换、同步放大、按组件定位和重置。操作者可把设计、素材或工程偏差写入反馈草稿，切图、缩放和返回不提交决定。历史只保留当轮材料。

应用和设备界面的 V4 在原卡给出一条具体的[常用任务](../../app-asset-workflow/references/interface-intent.md#app-task-design)和适用的恢复情境。请用户按目标尺寸判断，例如能否直接比较两笔金额、看清单位和状态，或在报错后找到需要修正的字段并继续提交。按本批内容选择检查要点。

用户要求修改时，保留具体反馈和涉及的组，先按[修改前评估](change-impact.md)执行 `assess-change`，判断直接修改、同步调整和仅复验的组后执行 `revise-module`。本轮影响在 V2 至 V4 的工坊详情和最终体验卡中展示，仅沿用未变化的有效确认，重做设计稿须回到 V2.1 送审。对修改与受影响的消费者进行复验，更新证据，再提交本轮结果。仅当前决定通过后定稿。

<a id="model-breakdown"></a>
<a id="meshy-production-reviews"></a>

## 模型与动画材料

生产时将必要的模型视图、分件清单、装配关系、运行时网格、UV、材质及验证输出绑定到对应组。动画记录稳定动作标识、事件、播放参数和实际消费路径。V4 按用户需要提供原件及预览，无需在制作中逐件审批。付费、外部写入等仍需单独授权。

## 按需查看生产材料

仅用户明确要求查看或调整中间材料时使用 V2 的 `production_sketch_review`、`production_decomposition_review`、`production_layout_review`、`production_asset_review`、`production_frame_animation_review`。按当前生产组提供实际草图、拆解项、布局或资源。默认无需打开；主动修改的意见回写到受影响的组，不把浏览、结构检查或历史决定当成 V4 的实际确认。
