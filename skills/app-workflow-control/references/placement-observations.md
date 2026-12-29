# V3 点位运行观察

只检查当前 V1 模块方案 `placements` 中启用的点位。没有点位时沿用原运行报告，不得填入未登记的点位。改动已有入口时，连同受影响的共享权益、冲突路径和消费页面一起回归。

## 记录方式

从项目正式入口执行。在 `module-runtime` 现有的组与状态观察 `observations[]` 下追加 `placementRuns` 数组。沿用该行的 `consumer`、`action`、`result` 与 `outputRef`，在该引用指向的独立 [module-observations](version-visual-gate.md#module-observations) 中保留完全一致的点位实测。V1 有 `stateId` 时，挂在进入点位时的对应状态下。无界面服务记录实际调用事件和结果即可。每条运行填写以下字段，并按形式补充下文的实测值。

| 字段 | 填写内容 |
| --- | --- |
| `placementId` | V1 点位 `id`，渠道、权益和频控从该点位读取 |
| `source` | `simulated` 为本版模拟接口，`live` 为已接入渠道的授权测试环境，`injected` 为隔离的异常或回调重放实验 |
| `event` | 本次操作的结果或触发的生命周期事件 |
| `sequence` | 激励未就绪（`not-ready`）、激励实际入账或插页实际导航时必填。从本次受控实测日志中按发生顺序提取事件字符串数组，保留重复动作与迟到回调 |

每个启用点位至少一条正常路径和一条适用异常。正常路径必须来自 V1 的 `delivery`，不能用故障注入补齐。异常可来自相同接入方式或隔离注入。默认模拟成功的接口保持原行为，在项目测试中独立注入异常。真实接入使用测试广告或支付沙箱，保留环境与来源记录。真机、外部写入、付费等操作仍需单独授权。

**广告准备。** 有广告时，核对后台加载、重试及点击后至实际展示前均无等待层、进度提示、按钮转圈或准备文案，输入保持可用。模拟未就绪时应立即回退，迟到的就绪事件不得补播广告或改变其他任务的加载显示。

**激励与插页的互斥。** 同一渠道、同一接入方式同时启用两者时，两类记录都填 `taskId`。同渠道有两种形式时，隔离注入的记录也填此字段。独立样本分配不同任务标识，同一任务内跨页面、重试和重放沿用同一标识及 `source`。例如任务 A 主动点击激励后取消，切换时插页也记 A，须为 `conflict: true`、`skipped`，展示 0 次。另用未发起激励的任务 B 验证正常插页。控制器按渠道、来源和任务汇总，插页展示和导航各至多一次。仅启用一种时可省略 `taskId`，填入时仍核对累计次数。

控制器核对上报条件、顺序、结果、覆盖关系和证据绑定。项目需在独立输出中保留触发、回调、实际入账、导航及布局测量的先后顺序，核实来源与事实。`sequence` 不要求时间戳或重新接入渠道，不能从期望结果反推或拼接。除 `not-ready` 外，未发生入账或导航时可省略，若填写则相应动作次数须为 0，激励的确认事实仍须一致。其他形式不要求此字段。控制器不会调广告接口、运行支付流程、从自由文本推断结果或替用户验收画面。下文列出可选分支，项目按 V1 约定和实际风险选择适用场景，示例数字不作为默认配置。

## 激励 `rewarded`

有界面的入口从实际节点回读[控件文字与图标来源](monetization-placements.md)。把所有可见文字子节点纳入 `visibleText`，将 `iconArtTarget` 绑定到同一行 `art` 中的专用广告图标素材。文字角标不能充当图标，普通底板也不能借用为图标。预告和确认态分别核对。

补测两个顺序。激励受理后从另一页面触发插页，插页展示次数为零。插页受理后点击激励，立即返回忙碌或不可用，不发奖。关闭后观察不得补播，再用新任务验证可以正常展示。回放旧关闭事件不得解锁新展示。`taskId` 复用业务任务标识，`placementRuns` 仅为验收证据，禁止据此实现广告请求实体。

触发时在同一调用栈检查返回值，须立即得到是否受理的结果。触发接口不得返回 Promise，也不能等初始化、加载、重试或超时。受理只表示本次展示请求已启动，最终奖励另按有效确认结算。

验证未就绪时，先挂起后台加载，触发一次激励（`trigger`），核对已同步返回未受理（`returned`）且基础结果可用，再释放加载回调（`loaded`）。按此顺序记录 `not-ready`，只允许迟到的 `loaded` 重复。不得排队、补播或发奖，`shows` 统计至迟到回调处理完毕。渠道未提供加载信号时，可用 `injected` 隔离验证，不要求正式渠道提供加载记录。

从两个共享入口请求同一权益，并重放完成回调。在账本按原任务核对实际入账，再用另一任务检查旧回调不会串账。下面是同一状态的 `placementRuns` 片段，V1 的 `benefit.operation` 为 `multiply`，`value` 为 2。

~~~json
[
  {"placementId":"result.extra","source":"simulated","event":"completed","confirmed":true,"settlementId":"task-8","grants":1,"grantedTo":"task-8","base":100,"total":200,"sequence":["confirmed","grant"]},
  {"placementId":"result.extra","source":"simulated","event":"completed","confirmed":true,"settlementId":"task-8","grants":0},
  {"placementId":"result.extra","source":"injected","event":"cancelled","confirmed":false,"grants":0,"baseKept":true},
  {"placementId":"result.extra","source":"injected","event":"not-ready","ready":false,"shows":0,"confirmed":false,"grants":0,"baseKept":true,"sequence":["trigger","returned","loaded"]}
]
~~~

- 仅收到有效奖励确认 `confirmed: true` 才可入账。正常完成记 `completed`。用 `settlementId` 标识原业务结算，同一渠道、来源、`benefit.id` 和结算下，所有入口的新增入账次数 `grants` 合计必须为 1。各自独立的测试任务使用不同结算标识。请求号只用于追踪重试。
- 实际入账时，`sequence` 中的 `confirmed` 必须早于唯一一次 `grant`，后续重复确认不能再发放。序列中是否有 `confirmed` 须与同名布尔值一致。`grantedTo` 记录账本写入的结算标识，必须归原任务。按 V1 单位记录数值型权益的 `base` 和 `total`，`multiply` 核对最终合计，`add` 核对增量。解锁和访问权无需填数量。
- 确认后首次保存失败时，单独用一条 `save-retried` 记录从确认到最终入账的全过程，算作异常用例。顺序至少包含 `["confirmed","save-failed","grant"]`。沿用原结算身份，记录总写入次数 `writeAttempts` 至少 2、重新观看次数 `rewatches` 为 0、`grants` 为 1。不要再为这次入账填一条成功发放。
- `incomplete`、`cancelled`、`no-fill`、`failed`、`timeout`、`expired` 以及完成但未收到有效确认时，`confirmed` 为假，`grants` 为 0，`baseKept` 为真。实际取回基础结果并继续原操作，检查迟到请求未改变当前页面。

## 插页 `interstitial`

在自然切换处分别测试次数、冷却边界和不可达目标。按 V1 的 `frequency.threshold` 记录触发任务次数 `count`，配置 `limit` 时另填本次判断前该统计范围内的实际展示次数 `shownBefore`，达到上限就跳过。有正数 `cooldownMs` 时记录距冷却起点的 `elapsedMs`。未配置的条件不用填。下例假设触发阈值为 7，展示上限为 2，冷却还差 1 毫秒。

~~~json
{"placementId":"chapter.next","source":"simulated","event":"skipped","count":7,"shownBefore":1,"elapsedMs":1729,"reachable":true,"conflict":false,"ready":true,"taskValid":true,"shows":0,"navigations":1,"sequence":["skipped","navigate"]}
~~~

在触发前记录目标可达 `reachable`、互斥 `conflict` 和资源就绪 `ready`。未满足频控、目标不可达、有冲突或资源未就绪时，`skipped` 且展示次数 `shows` 为 0。等于阈值即满足。条件满足时正常 `closed` 展示一次，`failed` 或 `timeout` 可能发生在展示前后，最多一次。记录处理结果时原任务是否仍有效 `taskValid`。目标可达且任务有效时，实际进入目标的 `navigations` 为 1，否则为 0。重放关闭或超时回调后核对总次数，检查下一页没有追补。

实际导航时，`sequence` 中本次 `event` 必须早于唯一一次 `navigate`。例如超时后继续，随后才收到关闭回调，记录 `["timeout","navigate","closed"]`，本次 `event` 填 `timeout`。

## 横幅 `banner`

记录当前布局是否有安全空间 `space`、最终是否挂载 `mounted`、整个过程中过期挂载次数 `staleMounts` 及是否与主操作命中区相交 `overlap`。在加载中离页、旋转或弹出键盘，再释放旧请求回调。用实际布局边界核对交集并检查主操作未被加载推移。

- 正常 `loaded` 且有空间时挂载。发生 `resize`、`keyboard` 后，有空间可按新布局挂载或等待，无空间必须收起。
- `leave`、`ineligible`、`fullscreen`、`failed`、`no-fill` 后应撤下，无需填写 `space`。所有情境都要求 `staleMounts: 0`、`overlap: false`。
- 原生信息流等其他自定义广告形式填 `shown` 和 `shows: 1`，或 `skipped`、`no-fill`、`failed`、`timeout` 和 `shows: 0`。实际主流程均应可继续，填 `continued: true`。

## 购买、恢复和付费下载

`entitled` 表示本次操作是否确认取得该权益。用未拥有权益的独立样本测试取消或处理中，保留既有有效权益。对 `product.kind: "permanent"` 的商品，在购买、恢复或确认已拥有后再次进入商品页，核实没有再次售卖入口 `resaleOffered: false`，重复交易次数 `repurchases: 0`。首次购买不计入重复交易。

| 形式 | 确认资格为真 | 未确认资格为假 |
| --- | --- | --- |
| `purchase` | `purchased`、`restored`、`owned` | `cancelled`、`pending`、`expired`、`failed`、`unverified` |
| `paid-download` | `owned`、`restored` | `not-owned`、`unverified` |

有 `removesAds` 时，先挂载适用广告，再购买或恢复，切页后重试原入口。从挂载树和请求记录核对撤下与拦截。每次资格为真时，在 `adChecks` 中逐项填写本模块同渠道、承诺移除的广告点位。`all` 包含自愿激励，按承诺复验其替代权益。跨模块页面由业务项目联测，未覆盖的入口不能据此宣称通过。

~~~json
{"placementId":"plan.pro","source":"simulated","event":"restored","entitled":true,"resaleOffered":false,"repurchases":0,"adChecks":[{"placementId":"catalog.banner","mounted":false,"requests":0}]}
~~~

## V4 人工核对

请用户对照设计原稿和实际页面，核对观看条件、价格或权益是否清楚，图标能否辨认，读屏能否说明条件，主操作是否容易找到，横幅和全屏切换会不会遮挡或引起误触。记录人工结论和未验证范围。问题按点位定位，修改后复验共享权益、受影响的页面与失败路径。
