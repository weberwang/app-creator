# 盈利点位与控件交接

所有控件先按[公共表达规则与数据结构](../../app-domain-toolkit/references/ui-copy-principles.md#minimum-information)处理。以下仅补充点位要求和示例。先读[版本、渠道与形式清单](../../app-domain-toolkit/references/monetization.md#product-scope)。每个版本和渠道独立决定启用范围。已有项目只复核受影响的入口、共享权益、互斥路径和实际消费者。未选定模式时保留未决范围。没有适用机会的页面沿用正常路径，无需添加点位。

在工坊源码或插件根目录执行 `node --test skills/app-workflow-control/scripts/monetization.test.mjs` 可离线核对模板、控件和结算反例。业务项目仍须验证自身的回调和运行结果。

## V0 盈利设计交接

[V0 需求拓展](requirement-exploration.md#盈利推荐示例)先按项目比较模式，再沿模块流程设计点位。按版本与渠道核对用户可直接取得的结果、额外所得、打断成本和权益恢复。点位不适用时说明原因，保留原路径。

只把 `handoff` 中适用于本模块的已采纳变化交给 V1。用户改写后以 `adjustment` 全文为准，重新核对模式、渠道、触发、所得、频控、互斥、失败恢复和验收，不能用原 `offer` 补回删改的条件。将结论写入 `monetizationAssessment`，实际启用的入口再落实到 `placements`、功能和用例。

勾选或改写建议不改变产品授权。超出现有范围时按[阶段 5 增改机会](#阶段-5-增改机会)核对用户明确决定。未明确时仅推进不受影响的路径。真实接入和交易仍需单独授权。

## V1 模块方案

已选商业模式的模块在方案顶层填写 `monetizationAssessment`。即使没有控件或点位，也要沿实际操作或调用路径评估。只列与本模块有关的候选，不为凑数逐类填表。已确认暂无商业化时可省略评估，或写 `{"decision":"disabled"}`，不设商业入口。独立增量未确定模式时只推进免费部分，已明确时用 `monetization.mode` 和 `monetization.basis` 说明依据。

`opportunities` 是非空数组，每行写机会类型 `type`、具体用户场景 `scenario` 和决定 `decision`。总决定 `monetizationAssessment.decision` 按下表从上到下取第一种实际出现的决定。

| 决定 | 每行补充内容 |
| --- | --- |
| `adopted` 采用 | `value` 说明额外价值，`opportunityId` 对应当前版机会编号，`placementId` 关联实际点位。每个点位恰好一行，同一机会可有多个入口。独立增量按需求自定稳定编号 |
| `indirect` 间接影响 | `reason` 说明影响和去向，填写相邻模块 `relatedModuleId` 或共享权益 `benefitId` |
| `deferred` 暂缓 | `reason` 解释当前限制，`reviewWhen` 写明何时复核 |
| `not-applicable` 不适用 | `reason` 说明该场景为何应保留原路径，如输入期间没有安全展示间隙 |

例如预览页可填 `{"decision":"indirect","opportunities":[{"type":"额度","scenario":"预览批处理结果","decision":"indirect","reason":"导出结果页统一发放额度，预览只读余额","relatedModuleId":"export-result"}]}`。

点位的渠道、形式及当前对象 `objectId`（无界面模块取 `workItemId`）必须匹配已采用的产品机会。本模块负责的采用项不能跳过。最终集成按渠道和编号从本版已验证的负责模块核对所有采用项。历史批次、旧入口和其他渠道的同名机会均不能抵扣。一个机会关联多个点位时逐一验证入口，机会只算一次。

### 阶段 5 增改机会

阶段 2 保留签署原件。后续增改点位结构时，在 `assess-change`、`revise-module` 使用的变更计划顶层写 `refreshPlan: true`，提交本模块完整方案。方案内的 `monetizationAssessment.changes` 只列本轮变更，无变化时省略。系统先合并该模块历次已交付决定和本轮增量，再匹配当前采用行、实际点位、功能和验收。不重签产品清单，不伪造原审阅。本轮新增视觉只确认差异设计稿。

| 操作 | 本轮记录 |
| --- | --- |
| 新增 `add` | 例如 `{"action":"add","channel":"首版 Web","opportunityId":"shield","reason":"背包中可自愿观看领取一件护盾，免费路径不变"}`。场景和价值取同渠道同编号的采用行，形式取点位，负责方取实际工作项，不另填产品项 |
| 替换 `replace` | 在上述字段外填 `replaces` 指向被取代的原机会编号，`opportunityId` 使用新编号。另写 `benefitDisposition` 说明已发权益、在途确认和恢复办法 |
| 下线 `retire` | `opportunityId` 指向下线的原编号，填写 `channel`、`reason` 和 `benefitDisposition`。不再登记旧入口，仍在商业模式下时说明余下场景的实际取舍。用户明确取消整个渠道商业化时，处置全部采用项，并附下述 `userDecision`，其中 `mode` 选 `none` |

同渠道同编号每批只能变更一次。只允许处置本模块原有的采用项。在已允许的渠道、模式及已启用广告形式内可直接扩展，遵守原模拟或真实接入范围。已有虚拟金币兑换属于游戏经济行为，不登记成内购。新增商品仅验证模拟流程。频次、奖励等规则变化同步更新实际点位和相关用例。

暂缓、不适用、未评估、无广告或已购承诺不能靠新增点位改变。用户已明确改变决定时，在同一工作项的变更清单登记 `kind: "product"`、`resolution: "sync-only"`、具体来源 `source` 和原始要求 `after`。在对应新增或替换记录另附 `userDecision`，其中 `source` 和 `request` 分别与该条的 `source`、`after` 一致，`mode` 指明新模式，`safeguards` 写出免费路径、已购权益和保护条件。只开放该渠道所指形式的 `simulated` 验证。真实 SDK、扣费、外部写入和发布仍需单独授权。尚未明确时继续独立的金币路径。

### 当前点位

按原需求编号选定实际入口，把此表中适用的内容写到当前功能、状态和用例。只有本版启用的点位列入方案顶层 `placements`，同一入口在接口、控件、设计稿和测试中使用同一标识。复验广告密度、激励与插页互斥、已购去广告、取消与失败恢复、重复回调、经济平衡和跨页权益。双路径取得同一道具时，两条路径按同一次领取互斥结算，防止重复发放、重复扣币或既扣币又播放广告。

| 核对项 | 写入已有方案的位置 |
| --- | --- |
| 来源和位置 | 点位 `id` 在本版唯一，`channel` 沿用范围表的「版本与渠道」原文。所属页面取方案的 `objectId`。入口 `stateId` 与 `functionId` 同属 `rules.flows` 的可达流程，沿功能条目的 `requirementId` 追到需求 |
| 出现与触发 | `visibleWhen` 决定可见时机，`eligibility` 说明资格。功能条目的 `trigger` 写主动点击、自然切换或服务调用，`resolution` 写何时生效和处理结果 |
| 用户所得 | 有权益时填 `benefit`，含共享标识 `id`、类型 `type`、操作 `operation`、适用的数值 `value` 和单位 `unit`、有效期 `duration`、发放方 `owner` 与业务去重依据 `dedupeKey`。无奖励广告写结束去向 `destination` |
| 频控与互斥 | 广告的 `frequency` 写计数事件 `event`、范围 `scope` 和重置条件 `reset`。按需填上限 `limit`、触发阈值 `threshold`、冷却毫秒 `cooldownMs` 和正冷却起点 `cooldownFrom`。无数值限制写 `reason`。用 `conflicts` 写并发、抢占与抑制 |
| 用户可见内容 | 方案顶层 `controls` 逐状态关联同名 `element`。激励和购买都要有可操作入口。功能的 `design.feedback` 交代等待、成功、拒绝和异常反馈 |
| 失败与离开 | `fallback` 写免费默认操作、取消、超时、离页、重入和迟到回调处理，说明哪些原结果始终可取 |
| 验收 | 功能的 `acceptance` 与 `command` 验证正常结果。用 `exceptionCase` 写至少一种适用异常和可观测结果。正常、异常和重复操作由同一验收入口验证 |

`delivery` 选 `simulated` 或 `live`。广告必须符合已确认的渠道和处理状态。准备、预加载和重试仅作内部逻辑，不登记为显示状态。点位绑定实际入口或业务结果。暂缓、不适用、未评估均不能启用。内购或订阅使用 `purchase`，付费下载使用 `paid-download`。无项目基线的独立增量启用点位时，在方案顶层 `monetization` 填已确定的 `mode`（`ads`、`iap`、`paid-download` 或 `hybrid`）与具体需求依据 `basis`。已绑定项目以正式决定为准。无界面服务记录调用、资格、结果、恢复和用例，不需要显示状态、控件、广告区域或展示频控。

### 按形式补充

- `rewarded` 为主动换取的权益。最终倍率用 `multiply`，固定增量用 `add`，两者填数值与单位。解锁或访问资格用 `unlock` 或 `access`，不虚构数量。成功和重试共用结算标识，请求号只用于追踪。游戏按[收益感、挽回感与操作吸引力](../../app-ui-layout/references/task-details.md#rewarded-presentation)在 `design.feedback` 写出点击前可见的收益或保留进度，以及确认后变化的位置。
- `interstitial` 无奖励，另写下一任务可达条件 `reachableWhen`。`banner` 无奖励，在 `banner` 中写挂载 `mount`、收起 `collapse`、卸载 `unmount`、尺寸变化 `resize`。其他无奖励形式的 `format` 沿用产品表原名。
- `purchase` 写实际权益和 `product` 的商品标识 `id`、类型 `kind`（`consumable`、`permanent`、`subscription`）、价格来源 `priceSource`、当前渠道展示价 `price` 与恢复方式 `restore`。订阅另写周期 `period`。可见原文须包含售价和适用周期，读屏也要说明计费条件。处理中的订单禁止重复提交，永久权益已拥有时不再次售卖。
- `paid-download` 写已购覆盖的权益，以及 `product.id`、`eligibilitySource` 和 `restore`。区分未购买与暂时无法核验，应用内无需第二份售价或支付按钮。
- 去广告用 `removesAds` 列明移除的形式，例如 `["interstitial","banner"]`。承诺全部移除时用 `"all"`，自愿激励一并撤下，`alternative` 说明如何取得替代权益。购买或恢复后同步所有页面，拦截新请求并清除已挂载和迟到内容。

### 共用服务与切换

触发激励视频时立即同步返回是否受理，不等待初始化、加载、重试或超时。未就绪时保留基础结果，不锁定操作、不排队，后台加载完成后也不补播。已受理时只防止重复发起，最终按有效奖励确认结算。

先核对既有权益、支付和关键操作。资格不明时跳过广告，保留原任务。全屏前先收起横幅。同一结果页在横幅和插页中预选一种，停留期间不突然换投。平台专属的保护期不能当作所有项目的默认值。

- **同一任务只选一种。** 用户发起或明确放弃激励后，本任务禁播插页，即使未就绪、取消、失败、切页或重试也不补播。插页已展示的任务同样不再发起激励。使用已有结算或流程身份作判断，禁止为此新增[广告请求实体](../../app-creator-workflow/references/workflow.md#ad-entity-boundary)。
- **同一时间只显示一个。** 模拟与真实入口共用现有全屏展示控制。先占位再调用平台，跨页面和点位也互斥。另一种请求立即跳过，不排队、不抢占。仅当前展示的真实关闭、失败或确定销毁才能释放，旧通知不得清除新占用。独立预加载不占位，平台确认开始展示不等于关闭。

展示次数按实际展示计，奖励按有效入账计，失败重试另设限制。按任务时长和重复频率试验参数，注明依据。共享同一权益的入口复用发放身份、规则与上限，重进页面和更换请求号都不能重置。有效确认后保存失败只重试保存，不再要求观看。离页后仍有效的结果归原任务，已取消或过期的请求不能改写当前页面。

### 可复制的方案片段

以下只示范已显示基础数额时的可选倍率。并入本轮 V1 的原方案，保留已有条目、流程、数据与验收。示例假设已有 `settle` 功能、`result` 状态和 `base`、`extra` 要素。示例数字均随项目更换。

本例 `settle` 的 `design.feedback` 可写「先显示本局已到账的 100 金币，紧邻的翻倍入口用描边金币预示增量。按下时底板下沉，受理后防止重复点击。确认补发后金币汇入奖励卡，原位显示总计 200。未就绪或放弃时保留 100，可直接进入下一关。」

~~~json
{
  "monetizationAssessment": {
    "decision": "adopted",
    "opportunities": [{
      "type": "收益增强", "scenario": "通关后基础金币已到账", "decision": "adopted",
      "value": "自愿观看后补发等额金币，可直接继续下一关",
      "opportunityId": "round-bonus", "placementId": "result.extra"
    }]
  },
  "placements": [{
    "id": "result.extra", "channel": "首版 Web", "format": "rewarded", "delivery": "simulated",
    "functionId": "settle", "stateId": "result", "visibleWhen": "基础金币已到账并显示，尚未领取本局额外收益",
    "eligibility": "当前结算有效且额外奖励未入账，没有挂起请求",
    "benefit": {"id": "round.bonus", "type": "金币", "operation": "multiply", "value": 2, "unit": "枚", "duration": "本次结算", "owner": "奖励账本", "dedupeKey": "用户与对局结算号"},
    "frequency": {"event": "有效入账", "scope": "用户本局", "limit": 1, "reset": "新对局"},
    "conflicts": "受理后防止重复请求，发起激励后本局不接插页",
    "fallback": "未就绪立即返回，取消、超时或无填充也保留已到账的基础金币，仍可进入下一关。重入查询原账本，旧回调不改变新对局",
    "exceptionCase": "未就绪时不排队，加载完成后不补播。重复确认只补发一次，取消时基础金币不变"
  }],
  "controls": [{
    "id": "extra", "stateId": "result", "placementId": "result.extra", "baseVisible": true,
    "semantic": {"action":"claim","object":"coin"},
    "presentation": {"icons":["激励广告"],"visibleText":["x{value}"],"stateFeedback":"press"},
    "accessibleName": "观看激励广告，领取{multiplier}金币"
  }, {
    "id":"base","stateId":"result","interactive":false,
    "semantic":{"action":"display","object":"balance","value":100},
    "presentation":{"icons":[],"visibleText":["{value}"],"stateFeedback":"none"},
    "accessibleName":"本局获得{value}金币"
  }]
}
~~~

## V2 控件文案与设计交稿

图标控件及同尺寸按钮按[紧凑控件几何检查](../../app-ui-layout/references/target-layout.md#compact-geometry)交接。V1 用 `compactGroup` 关联同组按钮。V2.2 标出 `compactFrame`，直接原生实现填写显示组 `compactControls`。V3 在下例的 `layout` 回读可见几何，多语言在同一控件补齐 `localizedLayouts`。

先定用户所得、条件和操作结果，分别编写可见内容与完整读屏名。控件的 `id` 在同一状态唯一。通过 `placementId` 引用点位后，条件和权益从点位派生，不在控件上重新定义。无商业点位的控件用 `condition` 区分 `ordinary`、`free` 或 `resource`，数值型免费权益可在控件内直接写 `benefit` 的类型、操作和值。仅用于显示的控件设 `interactive: false`。

| 业务语义 | 可见内容 | 读屏或结果 |
| --- | --- | --- |
| 基数已显示，倍率为 2 | `baseVisible: true`，`presentation.visibleText` 用 `["x{value}"]` 得到 `["x2"]`。看广告时另有明确的广告图标，普通播放键不足以表意 | `{multiplier}` 展开为「双倍」，调整为 3 后变成「3倍」。基数 100 时合计依次为 200、300 |
| 固定增加 | `["+{value}"]` 得到 `+100` 或指定 `["批处理 +{value} 次"]` | 名称用 `{value}` 说明实际增量和对象 |
| 取得动作 | `["复活"]`、`["重试"]` 或 `["导出"]` | 操作前可区分免费、观看广告和消耗资源 |
| 进度或倒计时 | `["3/10"]` 或 `["5.8 秒"]`，紧邻对象 | 名称区分进度与库存、剩余与总时长 |
| 购买或订阅 | 真实价格、周期与必要条件 | 说明交易后获得的范围和时长 |
| 工具栏与普通操作 | `["继续"]` 或图标已表意时 `[]` | 读屏给出可独立理解的动作 |

基数未显示时明确 `baseVisible: false` 并补足最短说明。文字例外按[公共规则](../../app-domain-toolkit/references/ui-copy-principles.md#icon-copy-exceptions)绑定具体位置与原文。例外不能改变实际倍率、奖励类型，也不放行另一项同名操作。多语言沿用同一数值来源，按语序使用 `{value}`，对实际展示的每种语言核对文字与布局。

激励入口的观看条件和文字角标禁止用 `clarity` 放行。流程里的「看视频换款」应拆成专用广告图标与 `presentation.visibleText` 中的 `["换款"]`。在预告和确认态分别写清读屏名称，保留真实操作、观看条件和体验期限。仅用户明确指定该处原文或平台强制原文可以逐项例外。

### 生图

控制器从 V1 签发 `brief.controlSpecs`。工坊主稿任务只带代表态。每张图取本状态的规格原样放入 `generationInputs`，不要把其他互斥状态放进主稿。每个控件独占同名 `sections[].id`，用 `visibleTextIndexes` 指向该处实际绘制的全部文字，序号从零开始。帮助正文另列，读屏名不进入 `text` 或清单。下例沿用上面的 V1，没有重复写「双倍领取」。

~~~json
{
  "generationInputs": {
    "artifact": {"kind":"结算页面", "purpose":"查看本局结果"},
    "mode": "explore", "stateId": "result",
    "controlSpecs": [{
      "id":"extra", "stateId":"result", "placementId":"result.extra", "condition":"ad",
      "baseVisible":true, "semantic":{"action":"claim","object":"coin"},
      "presentation":{"icons":["激励广告"],"visibleText":["x{value}"],"stateFeedback":"press"}, "accessibleName":"观看激励广告，领取{multiplier}金币",
      "benefit":{"type":"金币","operation":"multiply","value":2}
    }, {
      "id":"base","stateId":"result","interactive":false,
      "semantic":{"action":"display","object":"balance","value":100},
      "presentation":{"icons":[],"visibleText":["{value}"],"stateFeedback":"none"},
      "accessibleName":"本局获得{value}金币"
    }],
    "sections": [
      {"id":"base", "origin":"fact", "text":"在本局金币结算区显示已到账的基础数额。", "visibleTextIndexes":[0], "accessibleName":"本局获得100金币"},
      {"id":"extra", "origin":"decision", "text":"奖励卡旁的凸起按钮内，激励广告图标紧邻倍率。", "visibleTextIndexes":[1],
       "placementId":"result.extra", "benefitType":"金币", "iconMeaning":"激励广告",
       "accessibleName":"观看激励广告，领取双倍金币"}
    ],
    "requiredVisibleText":["100","x2"]
  }
}
~~~

发送前按[制图检查](../../app-asset-workflow/references/style-and-production.md#icon-copy-check)运行 `generation-prompt.mjs --task`，先排除问题。交稿时 `visual-master` 和有独立图片的 `variants[]` 各自保留本状态的 `generationInputs`、实际 `prompt` 和成稿文字读数 `observedVisibleText`，本例正确读数为 `["100","x2"]`。可见控件、图标、文字或反馈有变化时先出差异设计稿。仅与已出图状态显示完全一致时用 `stateControls: [{stateId, controls}]` 明确差异。每项控件含 `id`、实际 `visibleText`、完整 `accessibleName` 和适用的 `placementId`、`benefitType`、`iconMeaning`。有控件的模块若另出纯画面状态稿，该稿的 `controlSpecs` 和两份文字清单均传 `[]`。复用时逐项比较仍适用的状态和控件，旧倍率不能沿用。V2.2 拆解时 `elementIds` 指向原控件，各状态的 `text.value` 按清单顺序对应实际标签。

### 直接设计

V2.2 为每个激励入口拆出独立图标组件，`role: "asset"`，`iconMeaning` 沿用该控件原值，`elementIds`、`stateIds`、`groupId` 对应该按钮、状态和显示组，`artTarget` 单独指向图标素材。可以复用正式图标资源。不得拿底板、普通播放键或文字节点代替。

直接使用 Figma 的主稿和差异稿各带 `figmaDesignRef`，指向已冻结的真实节点采集，绑定相同状态与预览。快照的 `controls[]` 记录 `id`、控件根 `nodeId`、读屏名和适用的点位、奖励类型及图标含义。用 `iconNodeId` 指向可见图形，单图标用字符串，多图标与 `iconMeaning` 均按采集顺序用数组，无图标时省略。控制器从根节点及其可见后代读取实际 `TEXT.characters`，不采信手填可见清单，不借用相邻按钮或隐藏文字。其他原生组件按实际文字节点和无障碍属性逐项核对，不虚构生图记录。

## V3 运行与跨页面联测

`module-runtime` 的显示组用 `observations[].controls` 记录本状态的实际控件，字段沿用 `stateControls`。每项回读 `stateFeedback`，另填 `visible: true`，可操作项提供实际点击范围 `hitBounds: {x,y,width,height}`，与视口同坐标系。每个控件按状态记录一次，所在显示组须与 V2.2 拆解一致。每个启用点位按[运行观察](placement-observations.md)填写 `placementRuns`，保留独立命令输出并检查回调顺序。

从按钮根节点读取全部可见文字后代写入 `visibleText`，包括角标和副标题，不得只读主标签。激励控件的 `iconArtTarget` 指向同组同状态实际图形节点使用的 `art[].target`，种类为 `asset`。直接原生实现也须回读图标，不得只报 `iconMeaning`。有 V2.2 拆解时还须匹配对应控件的图标组件。下例中的素材路径与摘要换成实际导入记录。

~~~json
{
  "groupId":"result-ui", "stateId":"result",
  "art":[{"target":"reward-icon","kind":"asset","assetRef":{"path":"assets/ui/reward-icon.png","sha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}}],
  "controls":[{"id":"extra", "placementId":"result.extra", "benefitType":"金币", "iconMeaning":"激励广告",
    "iconArtTarget":"reward-icon","stateFeedback":"press",
    "layout":{"bounds":{"x":32,"y":240,"width":96,"height":44},"fontSize":20,
      "icon":{"x":54,"y":250,"width":24,"height":24},"text":{"x":82,"y":250,"width":24,"height":24}},
    "visibleText":["x2"], "accessibleName":"观看激励广告，领取双倍金币", "visible":true,
    "hitBounds":{"x":32,"y":240,"width":96,"height":44}},
    {"id":"base","visibleText":["100"],"accessibleName":"本局获得100金币","visible":true,"stateFeedback":"none"}],
  "placementRuns":[
    {"placementId":"result.extra","source":"simulated","event":"completed","confirmed":true,"settlementId":"round-7","grantedTo":"round-7","grants":1,"base":100,"total":200,"sequence":["confirmed","grant"]},
    {"placementId":"result.extra","source":"injected","event":"cancelled","confirmed":false,"baseKept":true,"grants":0},
    {"placementId":"result.extra","source":"injected","event":"not-ready","ready":false,"shows":0,"confirmed":false,"baseKept":true,"grants":0,"sequence":["trigger","returned","loaded"]}
  ]
}
~~~

在功能集成时联测实际消费者。最终集成只对不同对象间的共享激励、去广告要求关联用例。在 `scope.cases[].objectIds` 同时列出相关页面，独立 PASS 用例文件的 `placementRuns` 沿用 V3 的实际接入来源与字段。

- 同一渠道、同一权益的不同入口在同一用例用同一个 `settlementId`，两次确认合计入账一次。实际发放的记录用 `sequence` 表明先确认再入账。同一结算在其他用例重放也不得再次发放。独立任务使用不同结算号，不同任务、不同来源或同页重放无法证明跨页去重。
- 购买或恢复后，在购买点位的 `adChecks` 中逐项列出本用例其他页面上被承诺移除的广告，`mounted` 为假，`requests` 为零。多个用例合计要覆盖所有相关页面。

## V4 体验与交付

用户对照原稿和实际画面，确认条件可理解、主操作容易找到、图标可辨、没有遮挡或误触，人工记录结论。结构检查不能证明图片中的真实文字或可读性。试运行按点位区分主任务完成率、继续率、广告取消和跳过原因、重复发放及重复跳转。出现干扰时按点位停用，恢复原流程，复验共享权益和冲突路径。
