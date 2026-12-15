# 工坊审阅卡片

在工坊的「审阅历史」按阶段和记录状态回看各轮送审内容、决定和意见。记录状态独立于阶段进度。换稿后保留原决定，未决旧稿标为已替代。重置保留原决定和重置原因。历史只读，不开放提交。缺少快照时只显示可核验的信息。工作项历史保存在项目的 `.workflow-control/review-history/`，重置时保留。

普通回复、状态查询、进度汇报和决定回读都不开卡。每轮对话仅首次确需展示时调用一次 `show_app_workshop`。已有工坊时，后续需要展示、送审或更新均调用一次 `refresh_app_workshop`，沿用下文各用途及交接参数。用户明确要求再次打开时才调用 `show_app_workshop` 并传 `reopen: true`。不因刷新失败自动重开。

送审时指定 `review` 选择用途，其他参数在同一层传入。查看总览时只传 `projectPath` 和可选的 `workItemPath`，Orca 另传会话标识。

工坊按项目和工作项展示当前适用的审阅，送审时自动定位。未准备好材料时先补齐，校验失败时说明原因，不重复送审。问题跟踪和变更影响预览不代替正式确认或重置。需要对比时在修改前保存阶段基准。

在阶段内修改并确认，按提交结果继续原对话。审阅记录更新后，原工坊自动刷新阶段状态。完成修改回写或下一节点材料后，主动调用一次 `refresh_app_workshop`，带上 `review` 和最新材料定位新稿，无需等待用户手动刷新。正在编辑、保存或交接失败时保留原卡，成功交接或返回阶段详情后显示最新结果。重置须先预览影响再确认。

八阶段共用审阅入口。阶段 5 按模块和 V 节点组织，阶段 8 同时展示平台及准备状态。当前连接内可切换待审材料。Codex 重连后按当前证据重开，Orca 需要原聊天票据。阶段 4 工程检查与阶段 6 集成检查默认依据工程证据自动核验，显式送审后必须确认，退回修改沿用同一 `reviewId` 重新送审。V4 资源批次可在条目设置 `media: {path, sha256}`，本地 WAV、MP3、MP4、WebM 单文件上限 8 MiB，支持按播放时间反馈。

Codex 卡片和本机工坊编辑器共用附件输入与交接状态。支持附件的文本框可以用「添加附件」选择文件，也可以直接粘贴剪贴板提供的文件或截图。纯文字按普通输入粘贴。选项、数值、下拉菜单和本机配置字段不显示附件入口。整卡最多 20 个文件，合计不超过 10 MiB。附件随用户提交审阅意见发送，交接使用 MCP Apps 的图片或嵌入资源内容。只有原对话实际能打开文件时，才记录附件验收通过。

普通审阅卡在材料和修改说明下统一展示当前状态与主操作。交接中提示正在发送，失败后提供重试，状态未知时只提供查询。浏览候选标签不会改变已选结果，选稿入口放在候选标题旁。V3 拆解初始以完整设计稿和对应编号为检查范围，可切换原始尺寸查看细节。

| 阶段 | 交付物 | 卡片工具 |
| --- | --- | --- |
| 1–3 | 立项构想及适用关键决定、游戏与非游戏盈利模式、游戏核心循环、非游戏需求与验收、技术方案，以及适用的流程图和技术设计图 | [阶段 1–3 审阅](game-project-stages.md) |
| 4 | 全局数据实体及属性 | [阶段 4 全局数据实体](foundation-data.md)，有实体时用 `show_app_workshop`（`review: "stage4_global_entities"`） 展示并统一确认 |
| 4 | 游戏或 App 全局风格与配色 | [阶段 4 风格审阅](stage4-style-review.md) |
| 4 | 三张游戏风格草图 | `show_app_workshop`（`review: "art_review"`），`stage: "4"`，`kind: "global-style-sketches"` |
| 4 | 全套游戏角色设定图及调整稿 | `show_app_workshop`（`review: "art_review"`），`stage: "4"`，`kind: "global-character-design"` |
| 4 | 全局美术参考稿、App 代表页或三维空间方向 | `show_app_workshop`（`review: "art_review"`），`stage: "4"`，`kind: "global-visual-baseline"` |
| 4 | [场景内等待层与跳转加载进度页](#loading-design) | `art_review`，`stage: "4"`，`kind: "loading-design"`，`mode: "all"` |
| 4 | 正式工程设置和公共能力回读 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "4"`，`kind: "foundation-review"` |
| V1 | [数据实体、属性和本轮最终确认](../../app-creator-workflow/references/module-entity-review.md) | 用 `list_v1_entities` 读取状态，再为模块调用一次 `show_app_workshop`（`review: "v1_entity"`），卡片内用标签页展示全部实体 |
| V1 | 模块方案与[模块设计图](#v1-module-design-diagram)、适用的[技术取舍](../../app-creator-workflow/references/workflow.md#v1-module-technical-plan)、多状态显示需求、[按风险选用的灰模](world3d-scenes.md#spatial-risk)（可随方案确认，无独立审批要求） | `show_app_workshop`（`review: "stage5_review"`），类型 `module-plan`、`display-requirements`、`blockout` |
| V2 | 从冻结的 V1 模块方案[按共用布局登记主体和差异](version-visual-gate.md#v2-state-variants)，逐态绑定 `stateId`，禁止设计稿输入。多状态共用一张稿仍需确认，单状态可使用本地文字参考继续 | `show_app_workshop`（`review: "v2_sketch_review"`） |
| V2 | 模块独立设计的[正式玩法稿](../../app-creator-workflow/references/workflow.md#gameplay-module-design)、页面效果图、Figma 候选和适用的场景方向稿 | `show_app_workshop`（`review: "stage5_review"`），类型 `formal-design` |
| V3 | 第一次审阅，调整或删除编号拆解项 | `show_app_workshop`（`review: "v3_decomposition_review"`），类型 `decomposition` |
| V3 | 第二次审阅，按设计稿编号调整父级、相对停靠和尺寸 | `show_app_workshop`（`review: "v3_layout_review"`），类型 `layout` |
| V3 | Figma 原生结构交接、纯二维场景交接、三维场景的模型与空间规格 | `show_app_workshop`（`review: "stage5_review"`），类型 `native-handoff`，关联当前实际交接文件 |
| V4 | 新制外部网格的参考视图和[主体拆解](#model-breakdown) | `show_app_workshop`（`review: "stage5_review"`），类型 `model-breakdown`，几何制作前确认 |
| V4 | 本批每张正式图片与每个正式 3D 模型 | `show_app_workshop`（`review: "v4_asset_review"`），类型 `asset-review` |
| V4 | Meshy 原始低模、Blender 低模与 UV、PBR 与法线贴图 | [Meshy 三步审阅](#meshy-production-reviews)，依次用三张 `asset-review` 卡 |
| V4 | 单个帧动画的预览、选帧、编辑、导出和确认 | `show_app_workshop`（`review: "v4_frame_animation_review"`），类型 `frame-animation` |
| V4 | 实际导入、试装与接入效果 | `show_app_workshop`（`review: "stage5_review"`），类型 `integration-review` |
| V5 | 正式模块的运行画面、状态与功能验收 | `show_app_workshop`（`review: "stage5_review"`），类型 `runtime-acceptance` |
| 6 | 跨模块集成批次、流程回归和实际接入证据，按需关联已有流程图节点 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "6"`，`kind: "cross-module-review"` |
| 7 | 当前验收候选、需求结果、人工体验和未验证事项，按需关联已有流程图节点 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "7"`，`kind: "final-acceptance"` |
| 8 | 真实本地平台构建候选及构建证据 | `show_app_workshop`（`review: "workflow_evidence_review"`），`stage: "8"`，`kind: "release-candidate"` |

<a id="loading-design"></a>

## 阶段 4 加载显示设计稿

全局视觉确定后按[加载显示交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析实际项目。使用原基础工程的美术审阅清单格式，另取稳定的 `reviewId`，用 `baselineDecisionRef` 引用同一工作项已通过的 `global-visual-baseline` 卡片决定（路径与摘要）。两项均填写标题、实际稿件 `image` 和针对项目的 `description`。

- `scene-wait` 展示当前场景中共用等待层，说明哪些资源、广告及远程请求会触发，如何退出。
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

卡内提交期间点「返回工坊」会等当前交接成功后再返回。结果未知时先核对原对话，避免重复发送。原宿主收到明确的迟到回执时，使用本次发送的 `deliveryId` 调用 `reconcile_workshop_continuation_delivery`。已送达的请求继续等待领取，只有确定发送失败才可重试。

工坊只将当前有效的审阅加入卡片。已重置、被替换、材料或上游依据失效的旧审阅仅供历史回看，刷新或重连时不恢复旧标签和焦点。当前轮退回意见和未受影响的其他批次仍保留。需要重新确认时，在阶段提示中核对最早变化的材料，按当前内容重新审阅。

1. 收到工坊交接后先生成并私下保存独立的随机 UUIDv4 作为 `claimId`，再以 `requestId` 和 `claimId` 调用 `claim_workshop_continuation`。领取响应丢失时原样重试，不在聊天中展示凭据。读回实际决定或任务依据，按现有门禁执行。非游戏立项、需求和技术方案确认用 `advance_workshop_project_review` 登记，游戏仍用 `game-stage`。
2. 已有卡继续送审时调用 `refresh_app_workshop` 并指定 `review`，传 `previousReview: {workItemPath, requestId, claimId}`。其中 `workItemPath` 指原卡工作项，展示工具自身的 `workItemPath` 指本次待审对象。退回后提交同一批次的新版本，保留 `reviewId`。下一卡登记后，初始化回执会更新原卡状态。普通平台准备操作回填后在原工坊打开执行结果，构建导出用专门的候选卡。
3. 需要等待用户输入或工程门禁时，用 `record_workshop_continuation` 的 `status: "blocked"` 登记实际缺项。到达本轮终点后，先由现有控制器记录真实完成，再登记 `status: "completed"`。相同请求使用已有领取凭据恢复，按已存在的产物与决定续作。

V4 资产卡的纯文字退回直接发送卡片标题、用户原文和「完成修改并重新送审」。Codex 按当前候选返修到同一审阅节点，无需等待 `requestId` 或读取另建的意见文件。正式通过、选稿、结构化意见和图集确认使用对应门禁所需的决定。

正式交接的聊天显示审阅结论和 `requestId`。领取后由工具读回既有决定或待执行请求。账本只保存跨进程所需的路由参数和收件状态，禁止保存对话正文、工具指令和意见副本；结束时清除执行参数，防重状态保留 7 天。见[工坊落盘规则](persistence.md)。

## Orca 聊天审阅

阶段 5 可在工作项概览打开同一工作区、同一审阅轮次的原聊天卡片。缺少匹配票据时，回原聊天重新送审。可见面板会为当前仍在线的审阅续期。连接失效时，原视图保留未提交内容，切换卡片前先复制意见。

在本机 Orca 聊天启用 `app-creator-workshop-orca` 原生服务，再用同一服务完成展示、打开和决定回读。完整审阅在原工作区右侧的「App 制作工坊」插件面板中进行。用户确认后，工坊先保存决定，再向原 Orca 聊天提交继续请求。聊天正在运行时，请求进入原聊天队列。

1. 从当前 Orca 聊天的 shell 读取 `ORCA_AGENT_SESSION_ID`，在 PowerShell 中用 `$env:ORCA_AGENT_SESSION_ID`。共享 MCP 进程服务多个聊天，会话身份以当前 shell 为准。
2. 调用`show_app_workshop` 并指定对应的 `review`，将该值传给 `orcaSessionId`，并按工具参数传入原项目的绝对 `projectPath` 或已有链接令牌。首次展示会校验工作区并请求打开右侧面板。后续刷新保留同一会话标识，只更新现有面板。若面板未打开、当前显示其他工作区或已有卡片正在编辑，从原工作区右侧「App 制作工坊」的「选择审阅」进入对应卡片。
3. 等待用户操作。收到交接消息后，使用原阶段的 `read_*` 工具读回决定，再按流程处理。若卡片报告通知失败，用户可在卡片内重试交接。若 Orca 无法确认发送结果，回到原聊天核对。更新插件、重启 MCP 或在 Orca 执行 `/clear` 后，从原工作区重新发起审阅。

V3 拆解图与布局图分两张卡依次审阅。适用的原生交接与补充样本随所对应的卡片一并提交。对已有确认且无变化的范围，按原合同继续复用。Figma 节点、模型、录屏等需要专用工具查看的来源仍以真实工件及其上下文交付，在卡片中呈现对应截图、关键帧和检查点，并关联源工件。控制器的工程检查、运行证据、正式人工验收和尚未决定的事项各自记录。

V1 按[送审前去重与增量确认](../../app-creator-workflow/references/workflow.md#v1-review-deduplication)整理送审清单。模块方案卡先放完整设计图，其余条目和显示需求卡只列本次待确认事项，附带理解变化所需的上下文，`artifacts` 关联当前完整方案和适用的原决定。没有待确认差异时沿用有效确认。

常规技术约定随 `module-plan` 确认。需要用户决定的技术取舍，在同一张卡集中列为审阅项。每项用稳定 ID，说明适用范围、可行选项、拟确认的推荐方案、对后续交付的影响及验收方式。多个并列取舍用 `mode: "all"`，整批批准确认卡上明确展示的方案，用户可逐项保存其他选择或修改意见。用 `read_stage5_review` 读取实际结果并回写方案及决定引用，有修改时仅将受影响项再次送审。共用方案由负责方送审，各消费者引用结果并提交自身差异。

多个同级分组用横向可滚动标签，标签下多项内容用网格，单项直接展示。Markdown 方案以渲染后的正文展示，修改说明框位于方案下方。网格项可独立编辑、标记删除或撤销，父子布局保留树结构，帧序列保留时间轴。点卡底的「确认审阅」后，有修改说明或逐项操作时进入修改流程，否则确认方案并按适用门禁继续。整卡保存成功后自动通知当前 Codex 对话，交接失败可用同一按钮重试。

<a id="v1-module-design-diagram"></a>

## V1 模块设计图

首项的 `description` 概述体验、依据、范围与本轮重点，已绑定 `visual.modulePlanRef` 时首项 `artifacts` 必须包含该路径与摘要。按需附上可直接阅读的完整 Markdown 方案。后续 `items` 以实际领域为标题、`description` 为摘要，领域内独立决定放入 `children`，单项也可直接使用父项。保留稳定 ID，标题开头可组合使用【新增】【变更】【推荐】【待决定】【沿用】【假设】，例如「【变更】【推荐】冲刺冷却」。说明中写明依据、推荐值、代价、关联影响与验收。

总图下方按领域展开本轮重点，点击「打开审阅项」进入原标签编辑。已确认内容仅作为必要上下文，不重新要求选择。按[关联影响](../../app-domain-toolkit/references/module-design/design-dependencies.md)处理修改，再按差异送审。

每个送审模块交付一张完整设计图，以已确认的 GDD 或产品规格为范围依据，以当前模块方案为绘图依据。用带方向的连线标注入口、步骤、操作或事件、判定条件、状态转换和输出。补齐实际适用的选择、失败、中断、恢复、结算及回环。跨模块交接标明调用方向和边界。

在同一画布分区展示模块内全部适用要素，包含方案已登记的规则及组合、进度、可见对象与反馈、数据与配置、依赖及内容变体。用可追溯的名称或方案 ID 标明每项对应的流程节点、状态或作用范围。静态和常驻要素标明适用范围，动态内容注明生成或配置规则。图上的未决项和延期项标明当前状态，归属其他模块的部分标明负责方。

游戏[首个正式模块](../../app-creator-workflow/references/workflow.md#game-app-first-module)在同一图上展示 GDD 首版完整局内循环，标明适用的场景衔接、关卡差异、生成规则、机制组合和局后去向。闯关游戏标出关卡生产方式、首批正式关卡范围和后续接入条件。说明中引用阶段 2 已确认的试玩结论，集中审阅正式方案中的新增设计与变化。内部开发顺序无需分图或分轮送审。[后续批次](level-batches.md)仅沿用既有规则扩充关卡数据时，复用仍有效的方案与确认，无需逐关重画或重审。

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

填写清单前计算实际文件的 SHA-256，使用 64 位小写十六进制，项目路径使用 `/`。V1 显示需求的共用信息只列一次，各状态分别写差异。V2 草图按[主体与变体](version-visual-gate.md#v2-state-variants)登记，正式稿按独立目标列项，注明覆盖状态和差异。透过审阅缩放查看图片时，画布、审阅缩放与正式尺寸的关系仍按交付规范记录。大图可另提供从实际工件生成的预览，同时在 `artifacts` 绑定原文件，卡片说明中标明预览用途。

阶段 4、6、7 的证据卡仅在对应 FOUNDATION 或 INTEGRATION 工作项进入验证或通过时展示，使用 `mode: "all"`。核对正式工程记录或运行证据后制作清单，确认后用 `read_workflow_evidence_review` 读取决定。卡片确认供人工审阅记录使用，控制器仍核对原有工程证据和放行条件。

阶段 4 正式全局基线可在方案和实施期间审阅。互斥候选用 `select-one`，单一方向或成套资料可用 `all`。将人工决定绑定到实际代表稿、代表页或空间方向，再按原有全局基线合同冻结。阶段 8 候选卡在 RELEASE 工程验证或通过后展示，填 `platformCandidate: {platformId,requestId,mode}`，并在审阅工件中引用该导出的实际候选及构建证据。

游戏先确认画法，再用 `kind: "global-style-sketches"` 和 `mode: "select-one"` 提交三张低细节草图，分别探索不同的配色、光影和氛围。初轮比较三组视觉效果与适用的角色第一印象。用 `styleDecisionRef: {path,sha256}` 引用 `read_stage4_style_review` 返回的当前画法决定。每项绑定原图和生成记录，`hasCharacters` 根据项目角色清单填写 `true` 或 `false`。可直接选择一张确认。填写修改意见时，提交 `REJECTED`、`feedback` 和适用的 `selectedId`，保留原 `reviewId` 和各图 ID，按意见修改对应原图，在原卡展示更新后的三张图。草图卡和角色卡均在没有待修改意见时才提交 `APPROVED`。

有角色时，按游戏文档和第 2 步确认的草图原图制作全员全身设定图，用 `kind: "global-character-design"` 和 `mode: "all"` 审阅。用 `sketchDecisionRef: {path,sha256}` 引用同一工作项当前已确认的草图选稿决定。优先一张全员图，角色过多时同批分组生成多张，各图保持画风一致。每项按画面顺序列明角色并关联角色清单。用户提交反馈后更新对应图页，沿用角色卡的 `reviewId` 重新送审全套。角色设定确认后整理正式全局基线。无角色游戏在草图卡确认代表稿后直接整理正式基线。

需要检查运行录屏时，可在对应卡片呈现基于实际录屏的 GIF 和关键帧，关联原始录屏。需要原始声音或实时交互时，关联正式宿主及对应记录，在卡片登记对应范围的验收决定。

<a id="v3-decomposition-review"></a>

## V3 第一次审阅 · 拆解

先按[岗位交接](../../app-creator-workflow/references/handoffs.md)区分世界与界面。世界使用既有空间规格、可编辑源和正式入口。地形、道路、建筑、摆件、关卡实体、相机和碰撞均由关卡设计师处理。即使位置固定，也不要给它们编界面编号、建布局节点或切成整屏贴图。

- 二维世界由 `level_designer_2d` 负责。清单顶层填 `sceneHandoff`，用 `approved-v2-source` 引用当前目标图，并在 `artifacts` 关联当前 `visual.sceneDesignRef`。核对[关卡装配方案](../../app-domain-toolkit/references/level-assembly.md#v1-plan)及真实入口。`assemblySource` 与 V1 一致，沿用装配也要填写实际来源。固定搭景填 `editor`，省略 `levelData`。配置或混合装配填 `level-data` 或 `mixed`，把配置样本交给设计师，填在 `sceneHandoff.levelData`。
- 纯二维场景填 `sceneHandoff.ui: "none"`，以 `stage5_review` 送 `native-handoff`，不传 `v3`。同卡呈现场景素材依据与空间布局依据，供用户一次确认。两份领域记录 `V3Decomposition` 与 `V3Layout` 各自关联实际材料，共用该次确认的 `userMessageRef`，后者仍绑定前者。无需虚构界面节点或额外送两张空卡。
- 二维场景带界面填 `sceneHandoff.ui: "hud"`，在界面拆解卡随附整体交接。第二张布局卡沿用已确认拆解的引用。两份记录分别引用各自的真实决定。
- 三维世界由 `level_designer_3d` 负责。沿用 `native-handoff` 交接空间和模型规格，不填二维的 `sceneHandoff`。只有已登记在 `visual.hud.targets` 或模块 `scene2dDesignRefs` 中的二维界面稿可进拆解卡，禁止使用机位图。独立模型的制作和验收照常进行。

**界面拆解。** 使用 `mode: "all"`，在 `items` 中以 `approved-v2-source` 关联已确认的设计原图。填 `v3.elements`，每项为 `{id,number,title,assembly,scope?,role?,description?,bounds,dynamic?}`。世界场景中的每个界面项必须写 `scope: "ui"`。以稳定 `id` 标识元素，用 `v3.canvas: {width,height}` 记录当前拆解底图尺寸，`bounds: {x,y,width,height}` 按画布左上原点的逻辑像素填写。卡片将可点击编号和选中框叠到当前底图的对应位置，随图片缩放。

- 固定界面填 `assembly: "fixed"`。会刷新数字的计数栏仍有固定的位置。全屏装饰背景必须标记 `role: "background"`。按本栈已确认的背景层或渲染职责标记，不能靠名称、覆盖面积推断。弹窗蒙版、按钮或面板底板、九宫格皮肤和世界环境不使用此标记。
- 动态列表按宿主编号，填 `assembly: "dynamic-container"` 和 `dynamic.source: "data"`。关卡仅在场景交接中使用 `levelData.source: "level-data"`。两者的 `dataSource` 写数据入口，`rule` 写生成规则。`templates` 中每个 `collection` 是相对样本根的 JSON Pointer，指向实例数组。同源同集合共用同一 `templateId`。按样本根、集合路径和数组下标保留实例对应关系。
- `samples` 引用实际 JSON 配置或正式入口导出的样本。单文件不超过 8 MiB，每卡合计不超过 32 MiB。可用 `root` 在同一文件内选关。普通动态数据至少一份，关卡至少给代表关与对照关各一份。用同样的集合和模板读取两关，数量、位置或其他实例数据须有变化。没有第二个正式关卡时可用同规则的有效测试样本，注明来源。字段缺失、摘要变化或只换关卡名称会被拒绝。

下例为二维关卡带计数栏的清单片段。摘要需替换为真实 SHA-256。

~~~json
{
  "sceneHandoff": {
    "owner": "level_designer_2d", "ui": "hud", "assemblySource": "level-data",
    "levelData": {
      "source": "level-data", "dataSource": "src/levels/registry.ts",
      "rule": "按关卡行列计算格宽，按格坐标和颜色放置猫与拼块",
      "templates": [{"collection": "/cats", "templateId": "cat"}, {"collection": "/pieces", "templateId": "piece"}],
      "samples": [{"path": "levels/1.json", "sha256": "代表关摘要"}, {"path": "levels/2.json", "sha256": "对照关摘要"}]
    }
  },
  "v3": {
    "canvas": {"width": 400, "height": 800},
    "elements": [{"id": "total", "number": "01", "title": "余量", "scope": "ui", "assembly": "fixed",
      "bounds": {"x": 20, "y": 40, "width": 90, "height": 40}}]
  }
}
~~~

送审、提交决定和关联布局时重新核对配置。二维世界推进 V3 时回读对应卡片与关卡样本。结构检查只证明声明的数据能按同一模板分组，V5 仍须在正式入口切换关卡，核对实际布局、资源复用、交互及状态变化。

点击图上编号打开该项弹窗，可修改说明和区域，也可标记删除或撤销。拆解和布局均可逐项保存，也可直接点击卡底「确认审阅」，自动保存本轮各项修改后统一提交。保存失败时保留输入，重试成功后才生成决定。

回读卡片决定的 `changes`，按 `id` 将 `edit` 或 `delete` 应用到本批拆解事实，空说明表示移除该字段。核对关联子项、引用和编号后更新标注并重新展示。删除操作随卡片提交记录。确认本批实际拆解后才制作并送审布局。

**修订图送审。** 保留 `approved-v2-source.image` 的 V2 原图和摘要作为来源依据。画面改变时导出本轮不带编号的完整图，按实际像素尺寸更新 `v3.canvas` 及全部受影响的 `bounds`。仅改说明时沿用当前底图。

- 有拆解数据时，在该项的 `artifacts` 中只标记一份 `{path,sha256,role: "decomposition"}`。附件是至多 1 MiB 的 JSON，填写 `stage: "V3"`、同一 `workItemId`、与 `reviewId` 相同的 `targetId`、`originalV2Source` 和当前 `source`，两张图均用 `{path,sha256}`。卡片自动展示 `source`。数据中的 `canvas` 及每项 `elements` 的 `id`、`number`、`bounds` 须与清单一致。
- 没有拆解数据时，直接在清单填写 `v3.revisionImage: {path,sha256}`。若同时填写两处，两者须指向同一份文件。均未指定时使用 V2 原图。普通图片附件可能展示其他状态，工坊不会按附件顺序或修改时间猜测底图。

拆解卡在修订图上叠加编号。确认后，布局卡和审阅历史沿用同一张图。修订图缺失、摘要变化或尺寸与画布不符时先修正清单再送审。上轮已用修订图时，下一轮仍须明确底图。确需恢复 V2 原图时，将当前拆解数据的 `source` 指回该原图。布局卡不能单独指定 `revisionImage`。换图后沿用同一 `reviewId` 重审拆解和布局。涉及 V2 目标本身变化时仍须回到 V2 确认。

世界场景的最后一个界面项移除时改用场景整体交接。其他路线全部拆解项都移除时，在新版本以空 `elements` 和 `noElementsReason` 说明实际范围。用户确认后，布局卡片用同一范围的空节点清单呈现实际画布。

<a id="v3-layout-review"></a>

## V3 第二次审阅 · 布局

用 `mode: "all"`，在 `items` 的首个图片条目放本批实际布局图并关联布局节点、决策和上游参考。每个审阅范围的两张卡共用同一个 `reviewId`。填 `v3.canvas` 及 `v3.decompositionReview: {path,sha256}`，后者指向本 Work Item 同一范围已通过专用卡片确认的拆解清单。任何拆解清单或其有效确认变化后，须核对并重新送审布局。

从实际布局节点填 `v3.nodes`。每个节点提供 `id`、`title`、`parentId` 和下表属性。节点与已确认的拆解元素按 `id` 一一对应，继承固定项与动态容器的分类。动态容器内部由数据生成，固定装饰或覆盖层放在共同外层。`parentId: null` 表示以画布为父级。点击左侧已确认设计稿上的编号，在右侧属性面板选择父级并编辑变换。缺少图上编号时，可用左侧的节点选择器切换。

全屏装饰背景沿用拆解的 `role: "background"`，卡片按 `id` 继承。已有拆解未标记时，在对应布局节点明确填写该角色。生成布局事实和审阅节点时都选**居中**，以完整视口为参照，`anchorMin`、`anchorMax`、`pivot` 均为 `[0.5,0.5]`，`anchoredPosition` 为 `[0,0]`，`sizeDelta` 填实际基准宽高。禁止水平、垂直或双向拉伸，禁止沿用拉伸的零尺寸差。宽高适配交给 [cover-v1](../../app-ui-layout/references/relative-layout.md#背景与宽高适配)，裁切焦点独立于布局锚点。只改停靠时重新生成受影响的布局并送审。

| 属性 | 含义 |
| --- | --- |
| `anchorMin`、`anchorMax` | 父级中的归一化锚点，按 `[x,y]`，左下为 `[0,0]`。两端重合时固定停靠，分离时随父级拉伸。 |
| `pivot` | 节点自身的归一化枢轴，坐标同样从左下起算。 |
| `anchoredPosition` | 枢轴相对锚点参照的位置偏移，X 向右、Y 向上。 |
| `sizeDelta` | 每轴的实际尺寸减去父级尺寸乘以该轴锚点跨度。两端重合时直接表示固定宽或高，分离时表示拉伸尺寸的偏移。 |
| `anchoredPositionZ` | 相对父级的局部 Z 偏移，默认 `0`。 |
| `localEulerAngles` | 局部 X／Y／Z 旋转，角度制，默认 `[0,0,0]`。 |
| `localScale` | 局部 X／Y／Z 缩放倍率，默认 `[1,1,1]`。 |

各技术栈共用参照 [Unity RectTransform](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/RectTransform.html) 的编辑器，默认两端锚点与枢轴均为中心 `[0.5,0.5]`。每轴根据锚点是否拉伸，显示位置和尺寸或两侧边距。生成初始卡片时将项目的实际坐标、父容器和尺寸转换为上述参数。用户提交后，读取 `changes` 的完整节点参数，按工作项指定的技术栈映射到原生布局；项目使用二维布局时，在交接中写明不适用的三维属性及处理方式。若改动也改变了已确认的上游拆解事实，先重审受影响的拆解范围。卡片在用户确认新版本后登记确认，同批生成物依本栈门禁校验。

<a id="model-breakdown"></a>

## V4 主体拆解

`world-3d` 中每个新制外部网格在多视图齐备后用 `show_app_workshop`（`review: "stage5_review"`） 送一张卡。两条路线都先审[主体拆解与确认](../../app-3d-modeling/SKILL.md#主体拆解与确认)。沿用通用清单，填 `stage: "V4"`、`kind: "model-breakdown"`、`mode: "all"`，`reviewId` 直接填该模型的 V3 `assetId`。标题写清模型名称和本次版本。

- 首项 `image` 展示编号拆解图，`artifacts` 包含 V3 冻结的 `modelSpecRef`。在该项的 `children` 逐件列出稳定 `id`、带图上编号的 `title` 和 `description`。例如「02 门板」对应 `door`，说明「正视图右侧门洞内，单独制作一扇，宽度按门洞留缝，左侧铰链接房体，向外开启」。部件规格文件可随子项关联。
- 后续每项用 `image` 展示一张原始建模参考图，标题标视角，拼在同一张图上的多视图可共用一项。用同一组编号在说明中对应各视图。图片与附件按实际路径和 SHA-256 绑定。
- 用户可按部件提修改意见。用同一清单调用 `read_stage5_review`，只有当前版本为 `APPROVED` 才按清单分件制作。待审时暂停相应模型，退回时更新图和清单并沿用原 `reviewId` 重审。把 `decisionRef` 和 `userMessageRef` 写入制作记录，V4 资源评审的对应模型条目用 `breakdownDecisionRef` 引用该决定。

拆解卡先于成品审阅。Meshy 后续三张输出卡沿用原顺序。无场景工作项的独立模型按建模简报在对话中确认拆解。

<a id="v4-asset-review"></a>

## V4 正式图片与模型

以 `asset-review` 分批覆盖本轮所有正式生成的图片和 3D 模型。每个实际资产对应一个 `items` 条目。图片的 `image: {path,sha256}` 指向正式原图。卡片、尺寸和历史均以原图为准，不读取独立的 `imagePreview`。原图上限为 128 MiB、1 亿像素。15 MiB 以内传原图，超限静态图由工坊在内存中等比缩小，保留透明通道，不改原件。动图须在 15 MiB 以内，避免只显示首帧。

模型以 `model: {path,sha256}` 关联可在卡片旋转与缩放的自包含 GLB 2.0，预览上限 16 MiB。直接展示正式 GLB 时无需另填来源。正式输出是 FBX、OBJ、其他建模文件或依赖专用压缩解码器时，在同项 `artifacts` 登记原件，从本轮原件导出嵌入几何和贴图的普通 GLB。必要时可以导出轻量预览。

在 `model.sourceHashes` 填入所有导出来源的 SHA-256 去重数组。工坊自动识别同项 FBX、OBJ、MTL、另一份 GLB、glTF、Blend 等模型文件。对自定义格式及依赖的贴图在附件上增加 `role: "model-source"`。不计入预览自身和检查报告。原件换版须同步导出 GLB，同批不同来源不可共用一份预览。摘要用于核对文件版本，确认前仍需逐项查看预览与正式内容是否相符。

<a id="meshy-production-reviews"></a>

### Meshy 三步审阅

用当前 V4 工作项调用 `show_app_workshop`（`review: "v4_asset_review"`）。每个资产或同批组团分别建立三份 `stage: "V4"`、`kind: "asset-review"`、`mode: "all"` 清单，沿用同一 `assetId`，每一步使用各自稳定的 `reviewId`，例如 `barrel-meshy-low-poly`、`barrel-blender-uv` 和 `barrel-pbr`。仅交付网格时，完成前两步的卡片。

| 顺序 | 审阅卡 | 工件与检查点 |
| --- | --- | --- |
| 1 | Meshy 原始低模 | 卡片展示由实际无贴图网格提供或导出的 GLB，关联原始网格、生成记录与实测三角面数。核对轮廓、比例、主要部件和面数预算。 |
| 2 | Blender 低模与 UV | 展示导出的无贴图低模和实际 UV 展开图。关联版本化 `.blend`、运行时导出文件、拓扑与 UV 检查记录。核对局部重拓扑、接缝、重叠、留白和材质槽。 |
| 3 | PBR 与法线贴图 | 展示贴回已确认低模的材质效果，以及实际基础色、粗糙度、金属度和切线空间法线图，恒定通道注明实际数值。按目标着色器附上其他适用通道，关联本地制作或 Meshy 重贴图的路线、材质源、贴图文件和已确认网格版本。核对材质分区、接缝、凹凸方向和通道约定。 |

每张卡确认后，用同一清单调用 `read_stage5_review`。只有读到当前工件的 `APPROVED` 才进入下一步或正式接入，同时保存 `decisionRef` 和 `userMessageRef`。下一张卡在 `artifacts` 关联上一步的已确认输出和 `decisionRef`，都使用实际路径及 SHA-256。退回时修改当前步并用原 `reviewId` 重审。上游输出改版时重审受影响的下游卡。卡片确认由用户完成，工具读回用于记录实际决定。

只有处于可审阅 V4 的正式工作项才能使用该入口。独立资产没有适用的工坊卡片入口时，将当前工件标为待审并报告缺口，保留原件供后续送审。

<a id="v4-frame-animation-review"></a>

## V4 帧动画专用卡片

每个动作使用独立的 `frame-animation` 清单和 `mode: "all"`。在 `animation` 填 `{sourceKind,source,target,sheet?}`。选 `sourceKind: "source"` 时，`source: {path,sha256}` 指向[帧序列来源清单](../../app-domain-toolkit/references/frame-atlas-editor.md)。选 `sourceKind: "report"` 时，指向原始图集的合格报告，可通过 `sheet: {path,sha256}` 绑定报告对应的实际图集。目标引擎与工作项一致，支持 `unity`、`cocos`、`phaser` 和 `threejs`。

用户可播放序列、选取参与导出的帧、拖动调整顺序，逐帧拖动或填写 X／Y 相对偏移。导出自动裁去全透明边缘，保留原画布偏移和锚点。Cocos 和 Three.js 可勾选旋转排版，适配器在运行时还原朝向。Phaser 和 Unity 保留原帧朝向。

卡片导出目录同时包含图集页、`animation.json`、可重新编辑的 `project.json`、`adapter/<目标引擎>/` 及 `export.json`。确认绑定当前导出和实际文件摘要。修改后重新导出并确认。接入游戏时，**把生产图集、运行时清单和本包的适配器一同纳入实际工程**，由适配器消费各帧的裁切、偏移和旋转信息。按目标栈检查正式入口加载、帧顺序和显示位置。

## 用户决定与现有门禁

点击「确认审阅」后，插件为当前清单与工件保存真实用户决定。调用 `read_stage5_review` 读取 `decision`、`userMessageRef`、`decisionRef` 和适用的 `selectedId`、`feedback`，按现有领域合同继续登记确认。确认依据使用卡片返回的 `userMessageRef`，按合同关联用户确认的实际目标及其摘要。修改工件或重新送审另一版本后等待新的决定。卡片记录和阶段合同各自保留真实文件路径和摘要。

- V2 选定实际稿件后，按目标类型补齐人工确认要求和选稿范围，登记 V2 目标确认。
- V3 拆解和布局的确认分别绑定实际图和同批技术 JSON。布局决定还绑定此前的拆解决定。带 `changes` 的决定作为返工依据，生成新工件并经用户确认后，按场景或显示层合同登记通过。
- V4 资源及接入确认只覆盖卡片中的同一批工件。独立的资产导入、许可和工程检查依照适用合同记录。
- V5 运行确认绑定用户实际查看的正式宿主证据，完整组合和正式运行的机器检查继续按本栈执行。

卡片的选择或确认只记录人工审阅结果。阶段推进、真机运行、付费和外部发布仍依各自的既有工作流授权和证据门。
