# 从零游戏的阶段记录

阶段 1–2 按 [B 立项与产品判定](../../app-creator-workflow/references/decision-b.md)区分游戏和非游戏路径。盈利选择、流程图或主要路径变化时，先核对哪些决定仍然有效。

`init --type PROJECT --stack <游戏栈> --id <ID> --objective <构想>` 从阶段 1 启动。已建工程的局部任务按实际阶段选择工作项类型。从零项目的阶段 1–3 沿用同一个 PROJECT。阶段 1 的玩法题材构想确认后做一次 Grilling，阶段 2 在定位确认后勾选确认创意或跳过，分组确认 GDD 后试玩完整 HTML 循环，阶段 3 完成[游戏技术方案与下游交接](../../app-creator-workflow/references/game-architecture.md#stage-3-technical-plan)，登记固定架构模板。

`game-stage --work-item <PROJECT路径> --spec <阶段记录.json>` 一次提交当前阶段。三份记录均填写 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack` 和数字 `stage`。文件引用为 `{path}`，路径相对项目根，须指向真实非空文件。内联说明引用为 `{inline: true, text}`，直接沿用卡片返回的引用，最终构想使用对应的 `approval.targetRef`。人工确认写 `{decision: "APPROVED", targetRef, userMessageRef, userText}`，保留真实答复原文。

| 阶段 | 记录字段 |
| --- | --- |
| 1 | `conceptRef` 最终构想、`approval` 初次人工确认、`grillingRef` 同一工作项的 CLOSED 决定记录、`grillingAfterUserMessageRef` 绑定初次决定。构想实质变化时加 `finalApproval` 指向最终构想。 |
| 2 | `productRef` 产品定义、`prototypeRef` 可玩原型入口或候选文件、`gameLoop` 的 `start/action/resolution/feedback/result/next`。`next` 写实际结尾去向、继续或重试。`approval` 指向当前原型。`gddReviews` 以本节三个 GDD 分组 `kind` 为键记录各组完整 `approval`。`monetizationReview` 必填，记录本版当前有效的盈利模式卡片确认，包括「本版暂无商业化」。 |
| 3 | `architectureRef` 引用走查完成的技术方案，`approval` 指向用户确认的方案，另填 `templateVersion`。模块、接口、数据权威、运行与显示、风险、预算和交接均记录在方案文件。 |

<a id="stage-1-concept-review"></a>

## 阶段 1 审阅卡片

游戏构想用一个代表时刻说明玩家能做什么、为什么值得这样做，以及希望产生什么感受。附一句会使设想落空的风险。例如玩家如果不看鱼漂也能稳定钓到鱼，就无法验证看漂提竿的乐趣。随原立项卡输出审阅，等待方向确认；具体候选留给阶段 2。

游戏构想按[运营与留存](game-live-ops.md)说明玩家完成一局后还有什么值得回来体验。一次通关型可说明结尾如何兑现体验，无需安排签到或限时活动。

游戏与非游戏共用立项 Grilling。将已关闭的记录保存为独立 JSON，包含 `schemaVersion`、`workItemId`、`status: "CLOSED"`、走查答复的 `userMessageRef` 和非空 `decisions`。每项填写 `question`、`answer` 和实际答复的 `userMessageRef`，不能重复使用立项批准消息。走查仍有未决问题时暂停推进。

非游戏项目调用 `advance_workshop_project_review` 登记立项时，传入 `projectPath`、`workItemPath`、走查记录的 `grillingRef`（路径）及初次立项确认的 `grillingAfterUserMessageRef`（卡片返回的 `approval.userMessageRef`）。构想有实质修订时，`decisionRef` 使用下述合并卡决定，否则使用初次立项决定。立项、走查、需求与技术方案共同构成生产基线。重审后需按新基线重新登记受影响的生产任务，禁止原地替换旧引用。

没有具体设定时，先按[游戏设计默认推荐稿](../../app-creator-workflow/references/workflow.md#game-recommended-design)给出一套原创玩法与题材构想，直接用本卡供用户检查和修改。

1. 在当前游戏 PROJECT 的阶段 1，调用 `show_app_workshop`（`review: "stage1_concept_review"`），传入 `workItemPath` 和包含玩法、题材与核心吸引力的 `conceptText`。已有正式文件可改用 `conceptPath`。工具工作目录与项目不同时，另传项目绝对路径 `projectPath`。按[审阅卡内容](stage5-review-cards.md#review-presentation)组织构想，保留可展开的 Markdown 原文。
2. 用户可在方案下方填写修改说明，再点「确认审阅」。填写说明时提交修改，留空时确认构想。决定保存后，插件自动通知当前对话，用 `read_stage1_concept_review` 读取结果。用户要求修改时调整构想后重新展示。首次确认后保存工具返回的完整 `approval`，包含 `cardDecisionRef`，再执行一次 Grilling。
3. 走查后构想未变时沿用初次确认。若还有关键决定需要用户核对，可用 `kind: "critical-decisions"` 单独送审决定稿。构想有实质变化时，保留初次确认及原稿，用同一 `kind` 提交一份 `conceptText` 或新的 `conceptPath`。正文含唯一且非空的二级标题「关键决定」和「修订后的构想」，写清实际讨论的问题、选项、影响及完整修订稿，由用户一次确认。

将走查的真实答复写回 Grilling 记录。提交 `game-stage` 时用初次确认的 `approval.userMessageRef` 填写 `grillingAfterUserMessageRef`，并附上已关闭的走查记录。构想有实质变化时将合并卡的 `approval` 写入 `finalApproval`，`conceptRef` 指向其 `targetRef`。仅审关键决定时仍引用初次构想。阶段记录校验通过后再推进到阶段 2。

<a id="stage-2-product-review"></a>

## 阶段 2 审阅卡片

游戏的每项 GDD 决定和非游戏的每项 PRD 决定均绑定本版首张审阅卡。更换盈利模式、界面语言或游戏屏幕朝向后，重新分组确认 GDD 或 PRD，游戏还须重新确认完整循环试玩。只调整其他产品内容时仍可沿用未变的决定。

阶段 2 通过 `show_app_workshop` 传 `review: "stage2_review"` 审阅盈利模式、产品文档与原型。传入 `workItemPath` 和 `kind`，盈利及试玩说明直接传 `briefText`，已有正式文件或审阅产品章节时传 `briefPath`。工具工作目录与项目不同时，另传项目绝对路径 `projectPath`。按[审阅卡内容](stage5-review-cards.md#review-presentation)组织分组、流程和试玩说明。有修改时在方案下方填写意见后点「确认审阅」，保存后插件自动通知当前对话。执行者去掉 `review` 后用同样的业务参数调用 `read_stage2_review`，读取修改意见或继续推进。

客户端在 `kind: "monetization"` 首卡多选支持语言，指定设备未匹配时的回退语言（新项目预选英语），并选择是否允许用户手动切换。开关默认关闭，至少勾选两种语言才能开启。已有明确范围时传入 `languageDefaults`，例如 `{"languages":["en","fr-CA"],"defaultLanguage":"en","allowLanguageSwitch":true}`，保留已有语种。换稿或重置时可沿用上次选择作为预选。待审或退回时均不登记语言决定。无界面的 Node.js 服务只选择盈利模式。

游戏在同卡单选屏幕朝向与设计分辨率。竖屏 `portrait` 为 1080×1920，按宽适配。横屏 `landscape` 为 1920×1080，按高适配。首次留空，只有用户已明确方向时才填 `languageDefaults.orientation`。以 `approval.selectionDetails.orientation` 为准，固定平面游戏同样要选。GDD、原型、阶段 3 技术方案和阶段 4 出图沿用同一方向。按 `metadata.gameDisplay` 核对设计宽高和适配轴，目标设备视口尺寸另按实填写。

游戏和非游戏的盈利卡说明推荐理由和体验取舍。确认后以 `read_stage2_review` 返回的 `approval.selectedId` 为准，按 `designInstruction` 在「首版范围与产品决定」记下本版模式、商业化边界及免费或已购体验保障。客户端同时将 `approval.selectionDetails` 原样写入[项目语言清单](../../app-creator-workflow/references/workflow.md#client-initialization)，在该章记录设备初始化、回退语言和切换选项。开启时在设置功能及验收中加入语言切换、跟随系统和重启恢复，缺少设置入口时补齐。关闭时不生成该项。试玩和验收核对这些承诺。具体触发点、商品、广告位与奖励规则留到[阶段 5 V1 按模块设计](../../app-creator-workflow/references/domain-production.md#feature-monetization-impact)，不作为阶段 2 分组或原型的必填内容。

游戏和应用共用[范围、形式和盈利机会表](../../app-domain-toolkit/references/monetization.md#product-scope)。在该章按原表头写 Markdown 表格，末组送审和冻结都按已签选择核对「版本与渠道」「本版模式」「免费或已购承诺」。含广告的渠道逐项说明激励视频、插页和 Banner 横幅是本版模拟、本版真实接入、暂缓或不适用。启用写负责模块，暂缓写恢复条件，不适用写原因。商业化渠道逐一评估盈利机会，采用项写明机会编号和负责模块，交给 V1 落实。无商业化跳过广告和机会清单。推荐文案、其他章节和示例代码块不能代替实际决定。

游戏和应用都在产品定位组通过后、视角和核心流程组送审前进行[创意拓展](product-expansion.md)。同一 `PROJECT` 下，用户可以输入想法、让 AI 自由发挥、勾选确认或跳过。确认后，控制器把勾选项自动写入同一份 `briefPath` 的 `## 已选创意`，跳过时无需新增章节。重新读取文档，后续编辑原样保留该节，与 `gdd-game-loop` 或 `prd-user-journey` 同卡审阅。AI 按实际影响将核心机制写进循环或任务路径和适用原型，重要辅助按需验证，纯内容和长期成长在正式范围与验收中落实，无需全部原型化或让用户分类。

在同一工坊按下列顺序送审。游戏先在定位组做[核心玩法选择](#core-gameplay-choice)，按用户实选细化一套 GDD。创意拓展可跳过，不能代替这次选择。

完整游戏或核心体验改版按[完整游戏体验设计](../../app-domain-toolkit/references/complete-game-experience.md)深化各章。将体验曲线与分阶段试玩计划写入对应章节正文，可用表格或列表随当前卡片一起送审。

1. **范围收敛前选择盈利模式。** 用 `kind: "monetization"` 展示本版推荐及其体验取舍。用户单选内购、付费下载、广告、混合或本版暂无商业化。把确认的模式写进 GDD／PRD。游戏把工具返回的完整 `approval` 写入阶段记录的 `monetizationReview`。已有适用且仍为当前轮次的卡片决定时可沿用，不受产品其他部分返工影响。盈利模式换稿、退回或重置后须完成当前轮确认，不能引用旧决定推进。
2. **分组审阅 GDD。** 同一份 GDD 保留下表八个必填的二级 Markdown 标题，逐字匹配。有勾选项时另保留「已选创意」。先送 `gdd-positioning`，定位通过后确认创意或跳过，再按[游戏视角选择](game-camera.md)用独立的 `game-camera` 卡确认 2D、3D 或混合视角。同卡展示 2 至 4 个带图候选，至少推荐两个，允许用户多选并指定主视角。有固定平面豁免时在定位卡写明原因，跳过视角卡。再送 `gdd-game-loop`、`gdd-release-scope`。三个文档分组共用同一份 `briefPath`，将完整 `approval` 保存到 `gddReviews` 对应键。视角清单单独传入，决定自动绑定到玩法组。末组「版本范围、成长与验收」同时展示四个章节标签，可逐项反馈、一次确认。该组绑定全文和前两组决定，必须最后确认。修改后复审受影响的前置组，末组内容未变时沿用原确认。
3. **最后实际试玩完整循环。** GDD 三组均已确认后，依据其定稿制作一个本地自包含的 UTF-8 `.html` 文件，内联交互逻辑及必要素材。用 `kind: "core-loop"` 和 `prototypePath` 送审，用户在卡片内从入口走过行动、判定、反馈和结算，再核对适用的结束、继续或重开路径。试玩覆盖影响关键决定的异常。首版承诺局间变化时，在下一轮观察实际变化。`briefText` 在工坊说明运行方式和验收路径。原型按[无文字直觉式引导](../../app-domain-toolkit/references/ui-game-copy.md#表达选择)用玩法教会玩家，不把审阅材料放进游戏。用户确认后把完整 `approval` 写入阶段记录，将其 `targetRef` 用作 `prototypeRef`。确认绑定 GDD 定稿决定、原型与说明。定稿换版后先核对玩法是否仍一致。原型与说明未改时按[审阅复用](review-reuse.md)读取本轮绑定的新决定，实际换稿才重新试玩。

| `kind` | GDD 二级标题 | 应确认的内容 |
| --- | --- | --- |
| `gdd-positioning` | 产品定位与体验目标 | 目标玩家、题材、核心吸引力及期望体验，附核心玩法单选题与推荐理由 |
| `gdd-positioning` | 体验表达 | 玩家理解目标、操作和结果所需的界面与反馈，关键时刻的题材、玩法与表现配合 |
| `gdd-game-loop` | 完整游戏循环 | 按实际游玩顺序审阅：起始目标、玩家选择及代价、规则判定与反馈、成功或失败结算、资源去向和后续路径 |
| `gdd-game-loop` | 核心规则与状态 | 胜负、资源、关键状态、异常与恢复 |
| `gdd-game-loop` | 已选创意 | 有勾选项时核对用户确认的创意和对应的玩法、内容及验证安排 |
| `gdd-release-scope` | 内容与进程 | 填写[本版内容表](game-content-plan.md#阶段-2-定本版内容)，列明内容类别、本版规模和解锁条件，说明从上手到收尾或回访的体验变化 |
| `gdd-release-scope` | 持续游玩设计 | 继续到收尾、重复游玩或回访的理由、对应的设计和验证方式。运营建议在「首版范围与产品决定」中明确首版做、后续再做或不做。首版包含微信小游戏时按[微信运营选择](game-live-ops.md#微信小游戏运营选择)填写类型，随本组确认 |
| `gdd-release-scope` | 首版范围与产品决定 | 必做、后续和排除项、平台、输入、盈利范围表及适用的广告形式表、盈利机会表 |
| `gdd-release-scope` | 试玩证据与验收 | 拟试玩的路径、可观察预期、原型与后续正式试玩的验证范围及记录方式 |

新游戏将[完整灰盒覆盖清单](game-graybox.md#生成覆盖清单)所需的功能编号、循环顺序和关键组合随 GDD 一并确认，保证阶段 5 可以自动提取分母。

「完整游戏循环」使用步骤或流程表，把每个关键环节的**玩家所见与选择**、**规则判定与状态变化**、**可见结果与下一步**对应起来。至少写清一条可复现的完整路径，以及会实质改变结果的适用分支，例如失败、提前退出或重试。支持重复游玩时说明结算后从哪里进入下一轮、哪些状态保留或重置。首版承诺局间变化时，用一个具体例子写清上一轮结果如何改变下一轮的选择，并在实际原型中验证。核心规则、进程或验收细节可引用 GDD 已有章节。

有局外循环或奖励机制时，按[局内循环、局外循环与奖励](../../app-domain-toolkit/references/complete-game-experience.md#session-loops-and-rewards)在同一条 GDD 路径核对局内结果、结算发放、局外使用或保留以及下一次进入时的实际变化。流程图标出适用的回环和状态去向。

首次设计或实质调整核心循环时，在 GDD 的「完整游戏循环」章节输出[流程图](#project-review-diagrams)。从入口沿玩家选择、规则判定、状态变化、反馈、结算和适用的重开或继续画出路径，标注会改变结果的失败、退出与恢复分支。用现有验收路径或名称标明关键节点。在 `gdd-game-loop` 原卡核对流程图及同章说明，后续仍通过完整 HTML 原型实际试玩。

持续游玩设计项要向用户指出亮点出现在什么环节、为何可能吸引玩家继续、如何通过试玩观察。一次通关型作品审阅继续推进的动力和结尾兑现，持续型作品审阅下一轮或回访的理由及状态去向。尚无可信亮点时，结合题材提出具体设计选项、预期收益及边界，与用户讨论并由用户决定。将决定写回 GDD，复审受影响的前置组，再确认「版本范围、成长与验收」。随后按拟定路径制作并试玩 HTML 原型，在独立试玩记录中回填真实操作和观察，保留卡片确认绑定的说明版本。试玩导致产品决定变化时更新受影响章节，按上述分组复审后重新试玩。全部人工确认完成前不推进技术方案。适用的留存效果须有实际长期观察才能确认。

通过 `game-stage` 提交已确认的 `stage: 2` 记录，校验通过后进入阶段 3。

<a id="core-gameplay-choice"></a>

### 核心玩法选择

首次设计或实质重做游戏方向，在 `gdd-positioning` 的「产品定位与体验目标」中按[玩法推导](../../app-product-planning/references/task-details.md#gameplay-design)写候选。用户已定题材、操作或规则时固定这些条件，在仍有意义的决策上提供差异。每个独立玩法用一道单选，题名为「核心玩法」或「核心玩法 · 具体名称」，列 2～3 项，每项一行，名字各异，仅一项末尾标（推荐）。题前写推荐理由，选项用全角竖线分隔名称、行动与取舍。保留正常定位正文，体验表达只写共同承诺和随选择变化的条件。

```md
推荐自由采集，玩家能随时停下，还能用同一棵树比较升级前后的效率。

### 单选：核心玩法 · 森林采集
- 自由采集｜移动靠近树木自动砍伐，木材用来升级或建房｜节奏轻松，时机挑战少（推荐）
- 精准砍伐｜看准裂纹挥斧，连击加速倒树｜掌握节奏有成就感，需要持续专注
- 负重探索｜选路线装满背包，权衡继续深入还是返营｜路线选择丰富，返程占用时间
```

工坊[同卡收集选择](stage5-review-cards.md#review-choices)，不预选、不在聊天重复出题。混搭或重选可直接写修改意见退回，按意见核对冲突与成本，更新原卡再选。确认后以本轮 `choiceAnswers` 对应的原稿选项和 `approval.userText` 为准，保留签署章节与候选原文。在「完整游戏循环」写明选中方向和具体影响，按实选校对创意、视角、规则、流程图与试玩。不得把未选方案并入实施。若选择改变了已签署的前提，按既有复审规则更新受影响组。

已有游戏新增独立玩法且在已确认产品范围内时，在[V0 模块建议卡](requirement-exploration.md#gameplay-choice)用 `gameplayGroup` 单选，先输出审阅并等待确认，再按实选制作 V1 灰盒。涉及产品方向、范围或原型关键决策变更时回阶段 2 处理。同一决定只选一次，细化参数、替换表现、普通扩关和局部修复均沿用有效选择。

阶段 2 原型用于探索与取舍，试玩结论不替代阶段 5 [首版完整灰盒](game-graybox.md)的实现、集成实测和用户确认。

试玩说明只提示入口、实际操作和最需要感受的变化。接受自然语言反馈，按[试玩诊断](../../app-experience-review/references/task-details.md#playtest-feedback)处理。退回后复用原卡，在新稿说明改前、改后、原因和复玩位置，不以反馈代替确认。

### 非游戏产品审阅

非游戏项目复用前三阶段卡片。阶段 1 写目标用户、场景和范围，阶段 3 提交当前技术栈方案。阶段 2 用 `show_app_workshop` 传 `review: "stage2_review"` 与 `kind: "monetization"` 确认盈利模式。同一份 PRD 保留下表八个必填的二级 Markdown 标题，逐字匹配。有勾选项时另保留「已选创意」。先送 `prd-positioning`，定位通过后确认创意或跳过，再依次送 `prd-user-journey`、`prd-release-scope`。分三组送审，同组只传一次 `kind` 与同一份 `briefPath`。用户价值随产品方案确认，末组「交付范围与验收」绑定完整文档与前两组决定。修改后复审受影响组和末组，盈利模式变化后复审全部分组。将末组 `decisionRef` 传给 `advance_workshop_project_review` 登记，随后进入阶段 3。

多页面流程、复杂表单或设备交互需要验证时，在 `prd-release-scope` 附 `prototypePath`，使用不超过 2 MiB 的 UTF-8 单文件 HTML，内联脚本与素材。用户打开原型、实际操作后随本组确认。原型或 PRD 内容改变时，复审该版本。无交互需求时省略此字段。

| `kind` | PRD 二级标题 | 应确认的内容 |
| --- | --- | --- |
| `prd-positioning` | 产品定位与用户目标 | 目标用户、使用场景和目标 |
| `prd-user-journey` | 完整用户流程 | 任务入口与目标、各步用户操作、系统反馈、失败后的恢复、对应验收路径 |
| `prd-user-journey` | 核心规则与状态 | 业务规则、状态、异常与恢复 |
| `prd-user-journey` | 功能与依赖 | 首版能力、依赖和相互关系 |
| `prd-user-journey` | 已选创意 | 有勾选项时核对用户确认的创意和对应的用户操作、业务规则及验收路径 |
| `prd-positioning` | 体验表达 | 用户理解任务和结果所需的界面及反馈 |
| `prd-release-scope` | 首版范围与产品决定 | 必做、后续和排除项、适用的平台决定、盈利范围表及适用的广告形式表、盈利机会表 |
| `prd-release-scope` | 验证证据与验收 | 可观察验收、现有证据和待决事项 |
| `prd-positioning` | 用户问题与产品价值 | 谁在什么情境遇到什么问题、哪个具体设计在哪一步提供何种价值及如何观察验证 |

有界面时，在范围决定中说明目标设备及首选操作。游戏和应用沿用[平台输入约定](ui-data-input.md)，移动端优先触摸与常用手势，按实际支持范围确定键鼠、手柄或硬件输入。V1 直接复用这些决定。

「完整用户流程」使用步骤或流程表对齐每一步的**用户可做的操作**、**系统反馈与状态变化**、**适用的失败和恢复操作**及**验收路径编号**。从实际入口走到用户获得结果或接手下一步。验收路径在卡片内写明前置场景、操作顺序和可观察结果，覆盖主路径及会改变任务结果的适用分支。例如提交超时时，分别验证操作未生效和已生效但响应丢失，明确能否重试、保留什么输入以及怎样核对最终结果。对服务端流程，用调用方操作、接口响应和可观测状态表达同一要求。

首次设计或实质调整核心路径时，在 PRD 的「完整用户流程」章节输出[流程图](#project-review-diagrams)。从入口画到用户获得结果或接手下一步，标明操作、系统反馈、状态和适用的失败及恢复分支，关键节点沿用现有验收路径编号。在 `prd-user-journey` 原卡与本章内容一起确认。

非游戏 App 在同一张图上标明默认入口、并列的一级目的地、下级页面与返回路径。先判断任务是否需要频繁跨栏目切换。采用底部导航时，只画一个[共享导航框架](function-dependencies.md#导航框架与共享路由)，从框架连接各栏目内容。详情、编辑和完成后的去向沿实际流程标注，不按每个标签复制一套导航。

同项目、同技术栈已有非游戏 `PROJECT` 时，先完成技术方案确认，再建立基础工程和进入后续生产。总览和生产入口复核已登记的立项、PRD 各章节、技术方案和有效决定。辅助图或原型的变化不触发退回。没有登记 `PROJECT` 的已有工程仍可按实际增量范围进入。

产品方案无法说明可信价值时，与用户讨论更合适的具体方案、收益和边界，确定后写回 PRD 并复审受影响项。实际效果尚无证据时保持待验证，全部人工确认完成前不推进技术方案。

阶段 2 尚未登记且定位仍有效时，可通过「补充创意」重开选择。重新确认后按实际变化复审受影响的分组、视角及原型。阶段 2 定稿后通过[新增设计](project-designs.md)评估新想法的影响，按需回到阶段 2。

<a id="stage-3-technical-plan-review"></a>

## 阶段 3 审阅卡片

按阶段 2 已确认的正式 GDD／PRD 和适用的原型结论编写技术方案。用 `## 模块规划` 列明模块职责、优先级、前置依赖和验收范围，沿用技术方案的章节反馈统一确认。阶段 5 [V0](requirement-exploration.md) 依据正式需求和技术方案深化本模块设计。

游戏项目在「模块规划」后紧接二级标题「内容扩展规划」，按[内容扩展表](game-content-plan.md#阶段-3-确认首批和扩展方式)列出负责模块、内容类别、首批内容编号、扩展方式和首批验收用例。后续内容先规划扩展方式，首批通过 V4 人工验收后再逐批确定交付编号。

游戏技术方案按首版采纳项明确负责模块和验证路径，按需说明配置来源、时间与进度由谁判定、如何防止重复发奖、如何关闭和回退。阶段 4 只交付当前范围需要的共用接口与数据，不为后续设想预建后台。

### 生成候选

按[方案取舍与依赖](../../app-architecture/references/task-details.md#方案取舍与依赖)走查代表路径和适用异常。游戏依据已确认的 GDD、试玩结果和固定模板，应用、设备 GUI、服务器依据已确认的 PRD 和实际平台。把模块职责、接口、共享状态归属、运行方式、适用的显示、风险预算及交接写入 UTF-8 技术方案。已明确且仍适用的用户决定直接写入正文。只有一条可行路线时写明依据。没有待选目标时省略候选文件及链接，卡片直接展示技术方案。

对尚需决定且至少有两条可行路线的目标，按推荐路线写正文，并将所有目标放进同一份 JSON 候选文件。在方案中单独写一行 `[技术路线](./technical-routes.json)`，路径相对技术方案且限项目内。可选的 `- 待选路线：report-export` 每个目标最多一行，必须对应文件中的目标 ID。候选文件与写入决定后的技术方案各不超过 64 KiB。工坊按当前方案与候选文件的路径及所属批次核对送审材料。

参照[完整候选文件示例](./technical-routes.json)生成项目自己的 `technicalRoutes` 数组，放在技术方案旁。示例中的「报表导出」会影响「模块规划」和「验证方法」两个章节。每个目标写 `id`、`title`、`description`、`recommendedId`、`recommendationReason`、`affectedSections` 和 `options`。每项方案写 `id`、`title`、`description`、`advantages`、`disadvantages` 和 `impact`，其中 `impact` 包含 `production`、`performance`、`maintenance` 和 `experience`。

目标和选项的 `id` 保持稳定，同级唯一，以英文字母或数字开头，后续可用英文字母、数字、点、下划线和短横线。选项 ID `custom` 留给用户自定义。`recommendedId` 必须指向本目标的一个候选。每项写清实现、优缺点和四方面影响。`affectedSections` 列出改选会改变的实际 Markdown 章节标题，每个标题在正文中必须唯一且章节内容非空。仅影响选择依据、无需改正文时填 `[]`。按实际目标生成候选，勿把示例中的平台、选项或数量作为默认值。

### 同卡选择与确认

1. 候选完整后直接用 `show_app_workshop` 送审，已有卡用 `refresh_app_workshop`。传 `review: "stage3_review"`、项目绝对路径 `projectPath`、项目相对路径 `workItemPath` 和 `architecturePath`。不在聊天中另发选择题，不单独送审技术路线。定义缺失、选项无效或目标不完整时先修正材料。
2. 卡片先展示「技术路线」，每个目标独立单选，默认预选推荐项，可逐项改选、全部采用推荐方案或填写自定义方案及补充说明。用户可切换到正文审阅章节、图件和实体，刷新或重开同一版可继续使用已保存的草稿。保存草稿不会批准方案，所有内容共用「确认审阅」。改选影响正文时，卡片和聊天表单都要说明，确认即授权按已选实现自动同步相关章节，尚未同步的原稿不能冻结。
3. 收到自动续作通知，按工坊规则领取续作，用 `read_workshop` 传 `query: "read_stage3_review"` 和同一项目、工作项、方案路径。读取本轮 `decision` 及适用的 `selectionDetails.technicalRoutes`。每条选择包含 `targetId`、`optionId`，自定义另含 `customText`，补充说明用 `note`。改选和路线说明与普通修改意见分开处理。

| 本轮决定 | 后续处理 |
| --- | --- |
| `PENDING` | 等待用户确认，不重复发卡，不冻结。 |
| `ROUTES_SELECTED` | 路线已确认，技术方案待同步。按下述步骤同步并校验，此时不能冻结或推进。 |
| `REJECTED` | 按普通修改意见和已确认的实体处理计划返修，保留有效路线选择，再送原卡。 |
| `APPROVED` | 工坊将已确认的技术路线和选择依据写入最终方案。核对 `reviewRef`、`approval.targetRef` 与实际文件一致，后续阶段沿用本次选择。不得伪造历史确认。 |

收到 `ROUTES_SELECTED` 后，按原选择完成以下步骤。

1. 对照 `routeSyncRequired` 列出的目标和各自的 `affectedSections`，逐项核对模块规划、资源制作方式、运行依赖、接口、验证方法和验收条件。只同步这些章节中受所选实现影响的内容。保留目标、候选、章节结构和无关材料。已生成的 `## 技术路线决定` 由工坊维护，须保留为唯一末章。
2. 在候选文件中为对应目标登记正文实际采用的 `applied`，例如 `"applied": {"optionId":"remote"}`。首次省略时正文按推荐项起草。自定义写 `"applied": {"optionId":"custom","customText":"用户填写的原文"}`。`applied` 不能代替用户选择。
3. 用原项目、工作项和方案路径调用 `refresh_app_workshop`，传 `review: "stage3_review"` 及领取续作时的 `previousReview: {workItemPath, requestId, claimId}`。校验一致后工坊沿用原决定自动返回 `APPROVED`，直接按下述流程推进，无需再次确认。
4. 仅在新增选项、出现待决问题或改动超出已授权范围（如需修改其他章节、图件或实体）时，在原卡说明差异并询问，保留仍有效的选择。用户明确退回的方案仍须返修后送审。

整卡通过后，游戏项目按 [C07 技术方案确认与版本冻结](../../app-creator-workflow/references/game-architecture.md#architecture-approval)核对阶段 2 基线、方案、关联材料与固定模板。将完整 `approval`、`templateVersion` 写入阶段记录，沿用 `approval.targetRef` 作为 `architectureRef`，通过 `game-stage` 提交。非游戏项目将本轮 `decisionRef` 连同 `projectPath`、`workItemPath` 交给 `advance_workshop_project_review`。核对阶段 3 已完成后进入阶段 4。

### 设计图与全局实体

游戏和非游戏项目涉及跨模块、客户端与服务端、异步调用或共享状态等需要解释的技术交接时，在技术方案中输出[设计图](#project-review-diagrams)。按实际要确认的问题选择架构图或时序图，标明实际参与方、调用方向、数据权威与适用失败恢复。技术方案原卡直接展示设计图，与正文一并确认。

技术方案先确认共享数据的归属、写入边界和影响架构的取舍，日常字段细化在阶段 4 完成。按 [D08 全局共享实体归属](../../app-creator-workflow/references/workflow.md#shared-entity-ownership)沿本期流程指出权威所有者、实际消费者和交接时点。确有需要提前确认的实体或字段时，可用链接名「全局数据实体草案」关联同项目的相对 JSON 路径，清单格式沿用[全局数据实体](foundation-data.md)。正文下方的修改说明随当前章节保留，切换页签后仍可继续填写。数据章节按实体展示简要说明和属性表。可在表内修改或删除属性，也可在表下点击「新增属性」，用自然语言说明所需数据和用途后保存请求。已保存的操作可在回写前撤销。

从实体表下申请删除后，首次「确认审阅」只请求影响分析。用原卡令牌调用 `read_stage3_entity_deletions`，根据技术方案正文和全局数据草案核对功能、设计、验收和消费方。用 `prepare_stage3_entity_deletion` 逐个登记影响、关联条目和接手方式，等待用户刷新原卡并在删除影响计划下点击「确认审阅」。整卡提交后回读 `deletionPlans`，按已确认的接手方案修改正文、草案和引用，再送审。依据 `approval.cancelImpactIds` 移除明确取消功能的专属设计与验收，继续保留其余功能。阶段 4 以基础工程的全局实体卡确认并冻结正式清单。

<a id="project-review-diagrams"></a>

## 阶段 1–3 图件格式

立项构想、关键决定、盈利方案、产品分组、试玩说明和技术方案使用 Markdown 文件送审时，均可在本次审阅范围内附一组图件。GDD／PRD 把两条链接放在本组所属章节中。用 `conceptText` 或 `briefText` 直接传入正文时，工坊按内容绘图，无需另建文件。需要交付[主路径与技术交接图](../../app-creator-workflow/references/decision-b.md#decision-b08)时，仍须提供正式图件。

将可编辑 `.drawio` 源图和从同一画布导出的完整 `.png` 预览放在项目内。源图不超过 16 MiB，PNG 不超过 2 MiB。返修时重新导出本轮画布。同一审阅项的源图内容变更后，沿用上轮 PNG 或仅改文件名会被拦截。在当前文档中填写以下两条 Markdown 链接，路径相对当前文档，可使用 `../` 引用项目内其他目录。

- 源图链接文字用 `审阅图源文件`，目标为项目中的 `.drawio` 文件，例如 `../designs/flow.drawio`。
- 预览链接文字用 `审阅图预览`，目标为对应的 `.png` 文件，例如 `../designs/flow.png`。

仅增删源文件末尾的 XML 空白字符时，重新导出的 PNG 可以保持相同字节。新一轮仍按实际源文件重新绑定和确认。

首次送审及待审修改时两条图件链接须成对提供并核对内容。批准后以当前正式文档为准，按已签署的选择、镜头参数及验收条件制作。原流程图、镜头对比图与 HTML 试玩原型仅用于当次沟通，不再要求同步或保留文件。若用户要求复看新版或需验证新的玩法决定，只准备受影响的材料。

## 等待确认与回退

等待必要确认时可用 `transition --to BLOCKED --reason <实际影响项>`。确认齐备后提交阶段记录。若后续变化使结论失效，用 `game-stage --return-to <1|2|3> --reason <实际原因>` 撤销受影响阶段及下游引用，保留原文件。

保留试玩决定及其历史引用即可。基础工程后续会扩展时，保留当前原生回读导出，供后续工作项核对，正式模块继续登记自己的运行证据。

有界面的项目在阶段 4 全局视觉确定后，先按[加载显示交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析场景内加载、前台远程请求和导航。广告准备属后台任务，不制作显示状态。共用等待层与独立跳转加载进度页分别交设计稿。场景内默认用透明紧凑组件。全屏跳转默认用全局组件，提交含独立背景、主题主体和进度反馈的完整画面稿，说明分层适配与失败回退。纯本地加载不设重试，仅远程数据或资源加载失败且可安全重试时按需提供。确认后在基础工程落实宿主、显示、调度和进度来源。按本阶段证据范围回读，尚未实施的业务接入和运行验证交给对应模块。

阶段 3 完成后，标准目录中的同一 `projectId`、同栈后续工作项自动绑定 PROJECT 的项目路径，自定义 PROJECT 路径用 `init --game-project <PROJECT路径>`。正式基础工程放入标准工作项目录。阶段 5–7 开始生产前须有同基线的已完成基础工程。核心循环重新确认后，即使技术方案相同，旧工作项也须复核受影响范围并同步修改相关文件。`SCENE` 默认挂到 `content`，独立的屏幕 HUD 使用 `--mount-layer hud`，自动走 `game-ui`，在 V2 单列 `hud` 组并复用宿主世界和关卡。瞬态层按类型挂到 `popups` 或 `toasts`。阶段 4 有视觉范围时选择适用的图片路线。

<a id="game-display-evidence"></a>

按 [E02 游戏显示层级与挂载职责](../../app-creator-workflow/references/game-architecture.md#game-display-layer-ownership)先确认模板适用范围。以下固定路径检查用于已绑定游戏项目的基础工程及已冻结挂载点的模块。未采用模板的既有工程按实际结构核查受影响的挂载和行为。

阶段 4 通过实际文件或原生编辑器回读收集 `architecture-structure` 证据。报告提供 `schemaVersion`、`workItemId`、`stack`、`templateVersion`、实测 `entryPoints` 和后到前的 `layers: [{id, mount, nativePath}]`。`mount` 引用模板职责，`nativePath` 记录实际对象路径，使用 `/` 分隔。同一屏幕宿主下的固定节点名为 `HudLayer`、`PopupLayer`、`ToastLayer`、`LoadingLayer`，弹窗层及存在的 Toast 层均须实测 `childCount: 0`。用 `nativeSourceRef` 绑定正式场景、显示宿主源码、Place 或原生结构导出文件。必需层齐全，未使用的可选层可省略。报告位于当前 `evidenceRoot`。

同一基础工程的验收记录须附上适用的[项目基础设置](../../app-project-foundation/SKILL.md#project-base-settings)回读结果。实际配置来自保存后的正式文件或原生编辑器，记录分辨率与视口、默认镜头、物理等设置的来源、实测值及与技术方案的差异。

阶段 5 在 V1 冻结模板挂载点和 Grilling 决定，V2 在所挂层内细化结构。V3 的 `architecture-mount` 使用同次原生回读，记录 `schemaVersion`、`workItemId`、`stack`、`hostId`、`layer`、`nativePath` 和 `nativeSourceRef`。内容层回读必须属于本栈模板的 `ContentRoot`，屏幕层回读必须指向固定层中的实际对象。Roblox 的阶段 4 回读已保存的 `StarterGui`，V3 回读客户端 `PlayerGui`。

阶段 7 的跨模块用例通过现有系统覆盖映射关联已完成的同基线阶段 6 批次。涉及多个显示对象的用例直接核对，单一显示对象内实际跨模块的用例在范围中记 `crossModule: true`。其余单对象用例沿用阶段 5 的正式证据。

控制器核实记录及文件身份，用户确认和原生回读事实由执行者如实登记。CLI 的 `metadata.progress` 可直接用作最终回复末行，例如 `进度 5/V1·进行中`。

<a id="game-overlay-lifecycle"></a>

## 游戏弹窗和 Toast 生命周期

适用 Cocos、Phaser、Three.js、Unity、Roblox 的正式 `DISPLAY_LAYER` 工作项。按[显示层职责](../../app-domain-toolkit/references/reference-domain-display-ownership.md#game-overlay-lifecycle)区分空宿主、可缓存模板和一次性实例。玩家提示与技术诊断在[反馈事件](version-visual-gate.md#game-feedback)逐项分流。

**V2** 在生产分组顶层填写 `overlay`。例如 `{"objectId":"pause","hostId":"play","layerType":"modal","groupId":"window","load":"on-demand","cache":"template","dispose":"destroy","concurrency":"single"}`。前三项取实际工作项身份，组必须为本层的 ui 或 hud。无缓存填 `none`。弹窗、模态框和抽屉使用 `single`，Toast 使用 `parallel`。场景只接入服务，禁止将弹窗或提示实例标为常驻。

采用可视化编辑器时，按[编辑器优先](../../app-domain-toolkit/references/editor-display-authoring.md#编辑器优先)交接完整的独立模板。`create` 表示实例化已保存的模板，即使不缓存也不得在打开时用脚本拼装内部控件。V3 同时核对[编辑器来源](version-visual-gate.md#editor-sources)和实例生命周期。

**V3** 在所属组的 `module-runtime.observations[]` 中提交 `overlayTrace`，由该行独立运行输出支持。记录 `objectId`、`hostId`、`layerType` 及初始和宿主退出清理后的实例统计。该对象的 `initialChildren`、`initialInstances`、`finalChildren`、`finalInstances` 均为零，实例统计包括树外和隐藏对象。按真实先后写 `events`，不得拼接不同宿主的记录。

| `action` | 实测要求 |
|---|---|
| `request` | 每次有效触发分配唯一 `requestId`。Toast 同时记 `messageKey`。 |
| `loaded` / `cached` | 对应请求的模板按需加载完成或命中缓存。冷启动必须先有请求和成功加载，未启用模板缓存不能报告命中。 |
| `cancel` / `failed` | 加载取消、超时或失败时结束对应请求，禁止迟到的加载结果继续创建实例。 |
| `create` → `shown` → `close` → `destroy` | 沿用同一 `requestId`，另报本次新建的唯一 `instanceId`。Toast 的 `shown` 另记实际显示的 `text`，按最终文字判定同文案并发。退场完成即销毁，不能隐藏、回池或复用旧标识。 |
| `duplicate` | 同一弹窗在加载、入场、显示和退场中分别再请求一次。被拦截的请求提供新的 `requestId` 和原 `ownerRequestId`，不得产生实例。销毁后须实际重开。Toast 不允许拦截，验证同文案两个实例同时显示。 |
| `host-exit` | 除正常关闭外，还要在显示期间退出宿主，使在途加载失效，随后逐一记录存活实例的 `destroy`。旧回调不得再次显示。 |
