# AppLovin MAX 广告接入合同

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

示例中的相对脚本和文件路径按当前技术栈的原生资料与项目约定解析；运行前核对已安装的专业资源位置。

## 不变量与平台边界

[业务层点位调度](../../app-workflow-control/references/monetization-placements.md)在调用前核对权益、任务互斥与频控，一次只派发一个全屏展示。以下独立广告位规则约束适配器，保留各自的加载、重试和 SDK 保护。

> 适用技术栈：cocos、phaser、threejs。

- 所有已启用的插页与激励视频广告位都在初始化成功后立即投递后台静默预加载意图，适配器对实际授权限制的请求保留意图待恢复，其他请求按适用条件加载；项目实际采用或官方要求的 CMP（包括 UMP）条件参与对应判定。初始化不主动创建广告对象或视图，Banner 不预加载，只在展示请求时创建并加载；加载、重试和展示回调均走后台/事件驱动路径。游戏主循环、输入、场景切换和结算不得等待广告加载、网络响应、CMP、展示或隐藏；全屏展示触发只读取当前状态并快速返回，不能在触发路径临时 load；Banner 展示触发允许按需创建并加载，但同样立即返回。

> 适用技术栈：cocos、phaser、threejs。

- 加载失败、无填充和后台重试始终静默，不弹 Toast。视频广告触发时已不可用，或展示请求发出后收到 `displayFailed`，必须由共享 UI 层显示一次本地化“视频广告暂不可用，请稍后再试”Toast；重复和迟到事件不得重复提示。

> 适用技术栈：cocos、phaser、threejs。

- Banner 使用原生 MAX ad view，不预加载也不默认创建；首次展示请求才创建并加载。只有收到 `loaded`、布局已确认安全且业务仍请求可见时才能显示；未 ready、加载失败或布局不可用时保持隐藏并立即返回，不弹 Toast，也不让空白广告位阻塞或覆盖游戏。

> 适用技术栈：phaser、threejs。

- 项目不得改用社区广告插件、自建 Capacitor 原生广告插件或直接集成 Android/iOS MAX SDK。实施前核对官方插件版本与当前 Capacitor、Android Gradle、iOS CocoaPods/Swift Package Manager 路径的兼容性；任一目标平台不兼容时标记阻断并回到 Work Item 决策，不静默切换实现路线。

## 固定聚合网络与别名

MAX 按[共同媒体清单](mobile-ad-mediation-networks.md#共同媒体清单)接入与 AdMob 方案相同的七家媒体。使用清单中的 MAX 接入方式及稳定标识，并按[共同验证要求](mobile-ad-mediation-networks.md#按平台实施和验证)记录各平台、广告格式和地区的实际支持及测试结果。

## 非个性化广告请求

所有广告加载统一请求非个性化广告。范围包括 Banner 首次加载与刷新、插页和激励视频预加载、重新加载及失败重试。首次请求前由适配器落实非个性化配置。展示只使用按此配置加载的广告，切换配置后废弃旧模式缓存及迟到的加载结果。

对固定七家聚合渠道，按锁定的 SDK、adapter 与目标平台核对各自支持的非个性化配置和信号传递方式。MAX 的 `hasUserConsent=false` 仍按现有初始化合同配置。验收逐渠道核对实际请求模式，不能单凭该值、SDK 初始化成功或广告有填充判定已使用非个性化广告。

某渠道或格式无法配置或确认非个性化模式时，标记具体渠道、平台与格式的限制，停用对应加载路径，其他可用路径照常请求。无填充和重试沿用现有回退，始终保持非个性化模式。不擅自新增 CMP；项目已采用或官方要求的 CMP（包括 UMP）及其真实初始化和请求前置必须遵守。

## MAX 控制台

> 适用技术栈：cocos、phaser、threejs。

MAX 控制台负责以下外部配置，由账号/变现责任人执行并留存脱敏证据：

> 适用技术栈：cocos、phaser、threejs。

1. 按平台登记 Android package name、iOS bundle ID 和商店信息，并为每个 Banner、插页和激励视频广告位创建格式正确的 ad unit。每个平台、格式和业务广告位使用清晰稳定的标识，避免共享状态或混用测试与生产。

> 适用技术栈：cocos、phaser、threejs。

2. 在 `Mediation > Manage > Networks` 配置共同清单中的适用媒体，填写各渠道要求的账号、API key、placement 或应用信息，并按各媒体支持的方式接入竞价或 waterfall。

> 适用技术栈：cocos、phaser、threejs。

3. 创建测试设备、选择 Test Mode、导出或查看 Mediation Debugger 结果，并在发布前确认 `app-ads.txt`。

> 适用技术栈：cocos、phaser、threejs。

本 Skill 不自动登录、写入或修改 MAX 控制台，也不自动创建网络账号、placement、waterfall、`app-ads.txt` 或商店资料；这类外部动作按 “`$app-workflow-control`”（见本栈配套资料） 的对象级边界处理。

> 适用技术栈：phaser、threejs。

4. 记录控制台环境、平台、ad unit 所属 Work Item 和责任人。SDK key 与 ad unit ID 由分环境构建配置注入官方插件适配器，不手写进业务源码、示例、公开文档、遥测或本仓库；广告网络账号凭证不得进入客户端。

## 公开桥接接口与结构化结果

> 适用技术栈：cocos、phaser、threejs。

最小类型合同如下；实现可以增加字段，但不能改变字段含义、关联规则和快速返回时序：

> 适用技术栈：cocos、phaser、threejs。

原生事件必须携带可关联的最小 payload；`displayed`、`displayFailed` 和 `hidden` 必须匹配当前 `instanceGeneration`、`slotId` 与当前展示 `showRequestId`。`rewarded` 必须匹配奖励待决账本中的 generation/slot/request，即使 `hidden` 已到达或后续展示已经开始也仍可结算；没有对应记录的事件才丢弃并记为 `stale-event`：

> 适用技术栈：cocos、phaser、threejs。

```ts
interface NativeAdEvent {
  type: "initialized" | "loadStarted" | "loaded" | "loadFailed"
    | "displayed" | "displayFailed" | "hidden" | "rewarded"
    | "bannerExpanded" | "bannerCollapsed" | "bannerSizeChanged"
    | "appBackground" | "appForeground"
    | "networkAvailable" | "networkUnavailable";
  instanceGeneration: number;
  eventId: string;           // 原生回调首次归一化时生成，跨桥重投保持不变
  slotId: AdSlotId | null;  // 初始化和生命周期事件为 null
  format: AdFormat | null;
  showRequestId: string | null; // 初始化、load 和生命周期事件为 null；展示/奖励事件携带关联请求
  loadOperationId?: string;  // 应用主动 load 时由对应广告位的 RetryState 生成
  refreshEpoch?: number;     // Banner auto-refresh 启动代次
  phase: AdPhase;
  monotonicAtMs: number;
  code?: string;
  errorCategory?: string;     // 稳定分类，不是永久 SDK 枚举
  widthPx?: number;           // Banner 自适应尺寸，其他格式不传
  heightPx?: number;
}

interface AdUiNoticeEvent {
  type: "showUiNotice";
  code: "video-ad-unavailable";
  slotId: AdSlotId;
  showRequestId: string | null;
  dedupeKey: string;         // 同一次触发或展示失败只允许消费一次
}
```

> 适用技术栈：cocos、phaser、threejs。

服务首次创建时从 `instanceGeneration=0` 开始；实例重建（原生 SDK 重启、宿主切换或配置变更）必须先使旧实例失效，再将 `instanceGeneration` 加一；每次实际展示尝试生成进程内唯一 `showRequestId`。全屏事件按 generation/slot/request 关联：第一次 `rewarded` 才发放奖励，第一次 `displayFailed` 或 `hidden` 才结束该广告位的展示状态并立即预加载；迟到、重复或跨实例事件不得改变新实例 phase、奖励或计数。激励请求另存于幂等的奖励待决账本，`hidden` 只结束该广告位的展示状态，不能删除尚未结算的奖励资格。`interstitialBlockedUntilMonotonicMs` 放在不随 `instanceGeneration` 重建的进程内服务策略状态中；完整销毁广告服务或进程重启时可重新初始化为 `0`，无需跨进程持久化。

> 适用技术栈：cocos、phaser、threejs。

至少定义下列结果码，并让所有不可展示情况在一次桥接往返内返回：

> 适用技术栈：cocos、phaser、threejs。

- `unsupported-platform`：Web/小游戏/no-op。

> 适用技术栈：cocos、phaser、threejs。

- `unknown-slot`、`format-mismatch`：广告位不存在或其格式与调用不一致。

> 适用技术栈：cocos、phaser、threejs。

- `layout-not-ready`、`banner-visible-conflict`：Banner 尚无安全布局，或当前 viewport 已有另一个可见 Banner。

> 适用技术栈：cocos、phaser、threejs。

- `not-ready`、`loading`、`already-showing`：当前没有可立即展示的缓存广告，或同一广告位已有展示请求；其他广告位的展示状态不参与拒绝判定。

> 适用技术栈：cocos、phaser、threejs。

- `background`、`offline`、`no-host`：当前生命周期或网络不适合展示。

> 适用技术栈：cocos、phaser、threejs。

- `not-natural-break`：调用点不是明确的自然中断点，不发起展示。

> 适用技术栈：cocos、phaser、threejs。

- `rewarded-interstitial-delay`：匹配的激励视频结束后 30 秒内跳过插页展示；返回剩余毫秒数，不产生 UI 提示。

> 适用技术栈：cocos、phaser、threejs。

- `request-dispatched`：已向原生 MAX 发起展示请求；这不是展示成功确认。

> 适用技术栈：cocos、phaser、threejs。

- `already-ready`：当前全屏广告实例就绪属性已为 true，预加载无需再次发起。

> 适用技术栈：cocos、phaser、threejs。

- `load-started`、`load-in-flight`、`retry-scheduled`：预加载已发起、已有加载或已登记退避。

> 适用技术栈：cocos、phaser、threejs。

- `banner-create-failed`：本次 Banner 创建失败；当前展示请求仍有效时已登记独立退避恢复。

> 适用技术栈：cocos、phaser、threejs。

- `banner-load-started`：Banner 展示请求已受理并按需创建/加载，不表示已经可见。

> 适用技术栈：cocos、phaser、threejs。

- `banner-shown`、`banner-hidden`：Banner 已按当前状态立即显示或隐藏。

> 适用技术栈：cocos、phaser、threejs。

- `config-error`、`adapter-error`、`load-failed`、`display-failed`：可诊断失败。

> 适用技术栈：cocos、phaser、threejs。

- `video-ad-unavailable`：供 UI 层选择本地化 Toast 的稳定提示码；不得把 SDK 原始消息直接展示给用户。

> 适用技术栈：cocos、phaser、threejs。

原生事件至少要归一化为 `initialized`、`loaded`、`loadFailed`、`displayed`、`displayFailed`、`hidden`、`rewarded`、`bannerExpanded`、`bannerCollapsed`、`bannerSizeChanged`、`appBackground`、`appForeground`、`networkAvailable` 和 `networkUnavailable`。Banner 不依赖仅为全屏格式保留的 displayed/hidden 回调；事件可以晚于方法返回到达，不能用 `request-dispatched` 推断 `displayed` 或 `rewarded`。

> 适用技术栈：phaser、threejs。

参数命名可按目标项目约定调整，但不得改变“快速返回、事件最终确认”的语义。适配器可以把官方插件 callback API 包装为 `Promise`；该 `Promise` 只表示本地插件调用已接受或拒绝，不表示广告网络加载、展示或隐藏已经完成，调用方不得等待它来推进游戏流程。业务层只传环境、能力开关、自然中断上下文和 `slotId`；SDK key 与 MAX ad unit ID 由插件适配器从受控构建配置解析，广告网络 placement/账号凭证绝不从 Web 传入。

## 广告实例就绪属性与预加载成功

> 适用技术栈：cocos、phaser、threejs。

- 实例不存在、已销毁、代次不匹配或就绪属性读取失败时，一律按未就绪处理，不复用旧实例结果。

> 适用技术栈：cocos、phaser、threejs。

- `loaded` 只通知服务复核对应实例就绪属性；只有属性为 true 才确认全屏预加载成功、投影资源 phase 为 ready、清零该广告位失败计数并取消其重试任务。属性为 false 时不能停止恢复，清除本次已结束的 in-flight 标记，并由原有 `RetryState` 按同一退避规则登记一次重试，记录 `readiness-unconfirmed`；不得另建轮询 timer。

> 适用技术栈：cocos、phaser、threejs。

- `isReady`、`tryShow` 和后台准备投递 load 的入口都读取当前实例属性；业务 phase 仅用于加载、展示和请求去重。缓存 phase 与属性冲突时，以属性判断资源就绪；同广告位正在展示的请求仍保持 showing 与去重，不被就绪查询覆盖。资源属性已为 true 时停止无效重试且不重复 load；已为 false 时不能仅凭旧 phase 发起 show。`tryShow` 拒绝后立即返回，仍不顺带创建或预加载。

> 适用技术栈：cocos、phaser、threejs。

- Banner 不预加载；创建后的加载与刷新继续按其专属事件、loadOperationId/refreshEpoch 和可见请求管理，不假设官方存在 Banner 就绪查询属性。

> 适用技术栈：phaser、threejs。

插页与激励视频预加载是否成功，唯一依据是当前有效广告实例对象的就绪属性。该属性由官方插件内部实例的实时就绪状态提供；TypeScript 广告位实例适配对象可以暴露只读 `ready` getter，分别委托官方 `AppLovinMAX.isInterstitialReady(adUnitId)` 与 `AppLovinMAX.isRewardedAdReady(adUnitId)`。`ready` 是项目适配对象的属性名，不是新增的官方插件 API。不得另存一份由回调写入的 ready 布尔值，也不得通过实例存在、load 方法受理、Promise resolve 或业务 `phase=ready` 推断成功。读取不得隐式创建实例、发起 load、请求网络或等待加载事件。

## phase 与原生 gates 分离

> 适用技术栈：cocos、phaser、threejs。

- `host`：Activity/ViewController provider 能否提供当前有效宿主；

> 适用技术栈：cocos、phaser、threejs。

- `foreground`：App 是否在前台并允许呈现全屏界面；

> 适用技术栈：cocos、phaser、threejs。

- `connectivity`：网络连通性监视器是否允许请求；

> 适用技术栈：cocos、phaser、threejs。

3. 每个全屏广告位的 `idle → loading → ready` 是一次独立加载生命周期；重复 `preload(slotId)` 先读取实例就绪属性，属性为 true 或仍有 in-flight load 时不重复加载；`preload(bannerSlotId)` 始终返回 `format-mismatch` 且不创建、不加载。预加载成功由当前实例就绪属性确认，`loaded` 仅触发复核，phase 是资源状态的投影。

> 适用技术栈：cocos、phaser、threejs。

4. 全屏广告的 `ready → showing` 只由 `tryShow` 触发，前提是当前实例就绪属性为 true、所有 gates open、自然中断条件成立且满足格式策略。插页还必须满足当前单调时间不早于 `interstitialBlockedUntilMonotonicMs`；保护期内返回 `rewarded-interstitial-delay`，不能调用 MAX 的 show，也不能在触发路径补做 load。

> 适用技术栈：cocos、phaser、threejs。

5. `showing → idle` 的 `displayFailed` 立即发起一次去重后的后台预加载；只有这次加载失败后才进入指数退避。`showing → idle` 的 `hidden` 也必须立即后台预加载。若该事件属于当前匹配的激励视频展示，请先以事件的 `monotonicAtMs + 30_000` 更新插页保护截止时间，再结束该广告位的展示状态并立即预加载；重复、迟到、旧实例或不匹配的 `hidden` 不得延长保护期。激励视频 `displayFailed` 不启动保护期。

> 适用技术栈：cocos、phaser、threejs。

7. 任何销毁、平台切换或配置变更都使旧回调携带的实例代次失效；旧事件不得把新实例推进到 `ready` 或重置新实例的计数。

> 适用技术栈：cocos、phaser、threejs。

8. Banner 初始未创建且 `bannerVisibility=hidden`。首次有效 `setBannerVisibility(true)` 记录可见请求，创建视图并发起加载，立即返回 `banner-load-started`；重复请求复用同一视图、in-flight load 或 retry timer。`loaded` 把 phase 置为 `ready`，仅当业务仍请求可见、gates open 且布局安全时显示。`setBannerVisibility(false)` 清除可见请求、取消待执行恢复 timer、停止刷新并立即隐藏；未创建时不创建视图。

> 适用技术栈：phaser、threejs。

1. `new → initializing` 只由首次有效 `initialize` 触发；相同配置的重复初始化复用原请求或返回当前 phase，不再次创建 SDK/广告对象。

## 常规路径

> 适用技术栈：cocos、phaser、threejs。

- `initialize` 完成后，广告服务立即为全部启用的插页与激励视频广告位各投递一次后台静默预加载意图；隐私门未满足时保留意图，满足后去重发起实际 load；新增或重新启用的全屏广告位也通过该广告位的服务入口发起；Banner 仅在展示请求时创建并加载，禁止各业务组件自行 load。

> 适用技术栈：cocos、phaser、threejs。

- 全屏 `loaded` 事件先复核对应当前实例的就绪属性；仅属性为 true 时确认预加载成功、投影 phase 为 `ready`、清零 `consecutiveLoadFailures` 并清空自身 retry deadline 与 timer。属性为 false 时继续独立退避恢复；后台重试投递前也先读取属性，已就绪则取消重试，不重复 load。

> 适用技术栈：cocos、phaser、threejs。

- 全屏广告的 `hidden` 事件后立即静默预加载该广告位的下一条广告；`displayFailed` 事件立即发起一次去重后的静默预加载，但遥测原因与 load failure 分开。Banner 不使用这些全屏回调。只有新的加载请求失败时才进入加载退避。

> 适用技术栈：cocos、phaser、threejs。

- 所有 preload/loadFailed/retry 路径禁止 Toast、弹窗、loading 遮罩和声音；只有展示触发不可用或 `displayFailed` 才产生 UI 提示事件。

## 退避公式

> 适用技术栈：cocos、phaser、threejs。

对任何已发起加载的广告位的全部 load failure（包括 no-fill、网络错误、超时、configuration、adapter 和 unknown），都由该广告位自己的 `RetryState` 使用以下公式。每个广告位的 `consecutiveLoadFailures` 独立初始化为 `0`；该广告位每次新的 load failure 先递增，再计算 deadline：

> 适用技术栈：cocos、phaser、threejs。

```text
n = consecutiveLoadFailures（本次失败递增后的值，n >= 1）
基础延迟（秒）= min(2^n, 64)
抖动后延迟（秒）= 基础延迟 × random(0.8, 1.2)
最终延迟（秒）= min(抖动后延迟, 64)
```

> 适用技术栈：cocos、phaser、threejs。

第一次加载失败使用 2 秒，随后为 4、8、16、32、64 秒；继续失败时保持 64 秒封顶。64 秒档在启用抖动时的有效范围为 51.2–64 秒（先抖动、再封顶），不能出现超过 64 秒的最终 deadline。重试次数没有上限，持续重试直到成功；全屏广告仅在广告位禁用、配置移除或服务销毁时终止，运行 gates 关闭只暂停，恢复后继续。Banner 恢复任务还要求业务持续请求可见，主动隐藏后取消待执行恢复。成功加载立即把 `consecutiveLoadFailures` 清零。测试应支持关闭抖动并精确断言这六个基线值；生产可启用 `0.8–1.2` 抖动以减少多实例同时重试。

> 适用技术栈：cocos、phaser、threejs。

广告位独立定时规则：

> 适用技术栈：cocos、phaser、threejs。

1. 每个广告位的 `RetryState` 独立保存失败计数、`retryDeadlineMonotonicMs` 和 timer 引用；每次主动 load 生成唯一 `loadOperationId`。同一广告位最多一个待执行 timer 和一个 in-flight load，重排或取消只作用于该广告位。

> 适用技术栈：cocos、phaser、threejs。

2. timer 回调开始时先清空本广告位的 timer 引用，再检查实例代次、广告位启用状态、前台、在线、隐私、宿主及该广告位 phase；Banner 还必须处于当前有效展示场景且业务仍请求可见；待恢复操作为 create 时允许尚无视图，为 load 时必须已有有效视图；条件满足时只为该广告位投递一次 load，不扫描或触发其他广告位。

> 适用技术栈：cocos、phaser、threejs。

3. 后台或离线暂停时分别取消每个广告位的 timer，但保留各自基于单调时钟的 deadline，不把剩余时间改写成墙上时间。恢复前台、在线且 privacy ready 后，每个已到期广告位独立恢复至多一次请求；未到期广告位按自己的 deadline 重建 timer。

> 适用技术栈：cocos、phaser、threejs。

4. 每次加载失败只登记到发生失败广告位的 `RetryState`，不在 failure callback 内同步递归 `load`；不要使用零延迟轮询、组件级定时器、同一广告位的重复 timer 或重复事件订阅。

> 适用技术栈：cocos、phaser、threejs。

6. `displayFailed` 使用对应广告位的服务入口清理展示状态并立即请求一次静默预加载，不等待退避；若该加载随后失败，再从 2 秒开始计算并调度该广告位自己的加载重试 timer。不得把展示失败当作展示成功。

> 适用技术栈：phaser、threejs。

5. 已收到的 `loadFailed` 无论错误类别都登记持续退避重试，不因 configuration、adapter 或 unknown 类别停止或设置次数上限，并把诊断原因报告给控制面。隐私、前后台、网络和宿主 gates 关闭时保留重试任务但暂停请求，恢复后继续；初始化尚未成功使用独立的分类恢复任务，不绕过隐私门。Banner 只恢复由当前展示场景请求发起的创建或加载，隐藏或离开展示场景后取消待执行恢复；创建失败时可以在原展示请求有效期间重试创建，不能借重试创建从未请求展示的视图。

## 快速返回语义

> 适用技术栈：cocos、phaser、threejs。

`preload(bannerSlotId)` 返回 `format-mismatch` 且不创建、不加载；全屏广告位的 `preload(slotId)` 只返回 `already-ready`、`load-started`、`load-in-flight`、`retry-scheduled`、`background`、`offline`、`privacy-pending`、`no-host`、`unknown-slot` 或相应错误；它不等待 MAX `loaded`/`loadFailed`，也不产生 UI 提示。`isReady(slotId)` 对全屏广告读取当前实例就绪属性，对 Banner 读取其已创建视图的加载状态，不触发创建或加载。`tryShow(context)` 同样先复核全屏实例属性：属性为 true 且业务门通过时投递 show，否则立即返回，不得顺带调用 `preload` 或等待下一次加载。

## 提前规划 UI 布局

> 适用技术栈：cocos、phaser、threejs。

Banner 作为原生覆盖视图显示在完整游戏渲染区域内。页面布局阶段在画面内部规划非有效内容覆盖位置，不为广告增加内容 inset、边距、空白广告条或缩小 Canvas、WebView、相机 viewport、渲染尺寸及可用游戏区域。广告加载状态与显隐均不得改变画面比例或游戏坐标映射。

> 适用技术栈：cocos、phaser、threejs。

布局模块根据平台支持的 Banner 尺寸规则、可用宽度、density/points/CSS 像素换算与系统 safe area，规划游戏区域内的覆盖矩形及布局代次。系统安全区保持原有规则，不能把广告高度叠加为游戏安全区或内容 inset。尺寸计算使用锁定插件/SDK 支持的规则或无创建副作用的查询能力，不为测量提前创建广告，也不将固定 50px/50dp 当作跨设备尺寸。

> 适用技术栈：cocos、phaser、threejs。

- Banner 的创建、loaded、失败、重试、显示、隐藏和刷新回调只控制原生广告视图，不修改游戏 UI 位置、内容 inset 或可用游戏区域；未加载或无填充时隐藏原生广告视图，游戏画面照常渲染，不生成空白占位。

> 适用技术栈：cocos、phaser、threejs。

- 实际广告尺寸用于验证能否安全放入游戏内覆盖矩形，以及是否与有效内容相交。布局尚未就绪、尺寸未知、超出可用矩形或存在遮挡时，返回/记录 `layout-not-ready` 并保持广告隐藏。不得移动、缩放或裁切游戏内容以容纳广告。

> 适用技术栈：cocos、phaser、threejs。

- 页面切换、窗口/方向/折叠屏或 safe-area 变化由布局模块发起新的布局周期：先隐藏广告并使旧布局代次失效，在当前完整游戏视口中重新计算广告覆盖矩形与有效内容遮挡，布局提交且可安全覆盖后再按当前可见请求显示。加载中的旧尺寸回调不得修改新布局；同一页面内临时隐藏或重试不触发布局周期。

## 原生视图和安全布局

> 适用技术栈：cocos、phaser、threejs。

- 每个 Banner 广告位在首次有效展示请求时创建一个原生 MAX ad view 并加载；初始化不创建、不预加载，`preload(bannerSlotId)` 返回 `format-mismatch` 且不触发原生 API。场景切换只通过 `setBannerVisibility` 显隐，不反复创建/销毁视图；服务销毁、配置移除或平台实例重建时才释放。

> 适用技术栈：cocos、phaser、threejs。

- 默认只允许在 viewport 顶部或底部显示一个 Banner。另一个 Banner 已可见时返回 `banner-visible-conflict`；所有实际显示路径（含 loaded、恢复 loaded、布局就绪和前台恢复）必须原子重新检查并取得可见权，冲突时保持隐藏；除非产品布局明确证明互不遮挡，否则不得叠放多个 Banner。

> 适用技术栈：cocos、phaser、threejs。

- Banner 不得遮挡游戏内任何有效内容，包括角色与目标、敌人、路径、必要场景信息、HUD、文字、按钮、摇杆、手势热区及付费/确认操作，也不能超出系统安全区。仅允许覆盖背景留白或明确无有效内容的区域。随场景、HUD、弹窗及玩法状态变化重新检查遮挡，出现冲突立即隐藏，安全位置重新可用后按当前可见请求恢复。未 ready 时保持隐藏且 `visible=false`，不通过缩小游戏画面、迁移有效内容或增设 inset 来腾出空间。

> 适用技术栈：cocos、phaser、threejs。

- 旋转、窗口尺寸变化、折叠屏状态或 safe-area 改变时，先隐藏并使旧布局代次失效，由布局模块先重新规划并提交 UI 布局；广告重新加载仅在官方当前 API 要求时进行，再在布局稳定且业务仍请求可见时显示，广告回调不负责调整 UI。旧尺寸回调不能覆盖新布局。

## 显隐快速返回

> 适用技术栈：cocos、phaser、threejs。

- `setBannerVisibility(slotId, true)` 检查平台、初始化、前台/宿主/网络/隐私 gate 和可见性仲裁；门关闭或冲突时立即返回原因。条件满足时记录当前场景的可见请求；已有创建/加载请求或重试任务时先复用并立即返回，不因视图尚未创建而绕过退避。无现有任务且未创建时才创建视图并加载、返回 `banner-load-started`；已有视图但处于 idle 或隐藏时取消了恢复任务的，复用视图，保留失败计数并按原 deadline 恢复加载，不重新创建。加载中或重试中复用现有任务并立即返回。ready 且布局安全时立即显示并返回 `banner-shown`；布局未就绪时保持隐藏并返回 `layout-not-ready`。首次加载完成后仅在可见请求仍有效且 gates/layout 满足时显示，禁止等待网络完成。

> 适用技术栈：cocos、phaser、threejs。

- Banner 不使用全屏 `showRequestId`、`displayed`/`hidden`、激励账本。点击、展开和收起使用 Banner 专属回调；不得依赖官方标记为全屏保留的 displayed/hidden 回调判断 Banner 可见性。

## 创建失败重试与场景退出

> 适用技术栈：cocos、phaser、threejs。

- Banner 创建调用被拒绝、抛出异常或适配器确认创建失败时，保持视图未创建、广告隐藏，保留当前展示场景的可见请求；立即返回结构化 `banner-create-failed` 与 `retryScheduled`，不等待重试、不弹 Toast。适配器不得把调用受理或无返回值误判为创建成功，应按所锁定插件可观测的结果确认；不得臆造官方创建成功/失败事件。

> 适用技术栈：cocos、phaser、threejs。

- 创建与加载恢复共用该广告位唯一的 `RetryState` 和 timer，并记录待恢复操作为 create 或 load。创建失败计入同一连续失败计数，按 2/4/8/16/32/64 秒退避无限重试；timer 到期若尚无有效视图就重试创建，已有视图则复用并恢复加载。创建成功但加载尚未成功时不清零失败计数，收到有效 loaded 后才清零；不新增另一套创建重试 timer，也不在异常回调中递归创建。存在部分创建资源时，适配器先确认复用或清理失效资源，不能叠加多个视图。

> 适用技术栈：cocos、phaser、threejs。

- 可见请求必须关联当前展示场景的请求代次；每次创建/加载恢复都携带该代次。离开允许展示的场景（含 shutdown、destroy 或导航到不展示 Banner 的页面）时，场景通过共享门面调用 `setBannerVisibility(slotId, false)`：立即清除可见请求、使请求代次失效、取消 timer 和待恢复操作、停止刷新并隐藏视图；未创建时只取消任务，不创建视图。此处是取消，不是后台/离线时的暂停，不影响其他广告位或全屏预加载。

> 适用技术栈：cocos、phaser、threejs。

- 已发出的原生调用无法撤销时，迟到完成或失败仍按失效请求代次隔离；不得重新登记重试、显示广告、启动刷新或调整 UI。已创建的有效视图可以由服务保持隐藏供后续复用，失效的部分资源由适配器清理；不得保存已销毁的场景引用。

> 适用技术栈：cocos、phaser、threejs。

- 再次进入允许展示的场景时先按既定规则准备 UI 布局，由新展示请求建立新代次；旧 timer 和旧回调不能作用于新请求。重复请求仍去重，创建失败重试期间游戏渲染区域与覆盖位置规则保持不变。

## 刷新单一所有者

> 适用技术栈：cocos、phaser、threejs。

- 按当前 Android/iOS 官方 Banner 文档，在需要可靠暂停刷新时先对 ad view 设置 `allow_pause_auto_refresh_immediately=true`，再调用 `stopAutoRefresh()`；实现阶段必须按项目锁定 SDK 的当前文档复核该参数是否仍必需，并用平台测试证明停止后不再发起刷新，不能只根据方法已调用就判定成功。

> 适用技术栈：cocos、phaser、threejs。

- Banner 隐藏、App 进入后台、宿主失效或 privacy gate 关闭时停止/暂停 auto-refresh；重新请求显示时按 ready 状态立即显示，或按独立恢复任务继续加载；auto-refresh 仅在 ready 且 gates open 后恢复。显隐重复调用不得重复 start/stop 或注册 listener。

> 适用技术栈：cocos、phaser、threejs。

- 每次启动 Banner auto-refresh 都递增 `refreshEpoch`；正常刷新可在同一 epoch 内产生多轮 `loaded`。MAX 暴露给应用层的 load failure 必须先使 epoch 失效、可靠停止 auto-refresh、隐藏视图但保留当前可见请求，再仅在业务仍请求可见时由该 Banner 广告位自己的 `RetryState` 按退避公式登记一个 timer，避免 SDK 与手动恢复双重请求。恢复 `loaded` 后仅在业务仍请求可见且 gates/layout 满足时显示并开启新 epoch；业务隐藏后到达的回调不得重新显示，也不得启动重试或刷新。

> 适用技术栈：cocos、phaser、threejs。

- Banner 展开期间保持视图归属但禁止布局抖动；收起后恢复已确认尺寸。离开展示场景时取消创建/加载恢复任务并停止刷新；长期隐藏时停止刷新，均可保留已创建的有效视图，只有服务销毁或配置移除才销毁对象。

## 展示触发与视频失败提示

> 适用技术栈：cocos、phaser、threejs。

插页只放在用户自然停顿处，例如关卡完成、结算页进入前或明确的主视图切换后；激励视频只由明确的用户操作触发。不得在启动、首屏加载、输入手势中间、战斗关键帧、失败即时反馈、连续点击处理或网络请求等待期间强行打断。

> 适用技术栈：cocos、phaser、threejs。

- `tryShow` 先检查平台、`slotId`/格式和 `naturalBreak`；这些基础条件无效时返回各自结果。对基础条件有效的插页请求，随后优先用单调时钟检查 `interstitialBlockedUntilMonotonicMs`，再检查前台状态、privacy、宿主、该广告位当前实例就绪属性及同广告位展示状态。当前时间早于截止时间时固定返回 `rewarded-interstitial-delay` 和向上取整且不小于 1 的 `interstitialDelayRemainingMs`，即使资源同时未 ready 或某个运行 gate 关闭也不改报其他错误；不得调用 MAX show、等待或补做 load。

> 适用技术栈：cocos、phaser、threejs。

- 只在当前匹配的激励视频 `hidden` 事件到达时，将截止时间更新为 `max(现有截止时间, event.monotonicAtMs + 30_000)`。这 30 秒从视频关闭/结束回调起算，只阻断插页，不阻断 Banner、下一次激励视频、奖励结算或任何后台预加载；保护期自然过期，不创建 timer，也不因进程内 SDK 实例重建而提前清空。

## 视频广告不可用 Toast

> 适用技术栈：cocos、phaser、threejs。

- `tryShow` 因 `unknown-slot`、`not-initialized`、`privacy-pending`、`not-ready`、`loading`、`already-showing`、`background`、`offline`、`no-host` 或其他不可展示状态立即拒绝时，`ShowResult.noticeCode` 返回 `video-ad-unavailable`，并携带本次触发唯一的 `noticeDedupeKey`。共享 UI 层必须立即显示一次本地化 Toast，默认中文语义为“视频广告暂不可用，请稍后再试”。`rewarded-interstitial-delay` 是预期的插页静默跳过策略，不返回 `noticeCode` 或 `noticeDedupeKey`。

> 适用技术栈：cocos、phaser、threejs。

- 原生 show 已受理后若收到匹配当前 generation/slot/request 的 `displayFailed`，桥接层发布一个 `AdUiNoticeEvent`；UI 层按 `dedupeKey` 只显示一次相同 Toast。迟到、重复或旧实例回调不提示。

> 适用技术栈：cocos、phaser、threejs。

- 后台预加载失败、no-fill、退避重试、恢复调度和被动状态变化不产生 Toast；只有实际展示触发失败才提示，避免后台错误打扰用户。

## 展示失败、生命周期与断网

> 适用技术栈：cocos、phaser、threejs。

- MAX `displayFailed` 要记录脱敏原因码、结束该广告位当前展示状态、清除对应广告位失效 ready 标记、发布一次去重的 `video-ad-unavailable` UI 提示事件，并通过对应广告位的服务入口静默预加载；不得立即递归 show。

> 适用技术栈：cocos、phaser、threejs。

- App 进入后台时禁止新的 show，并暂停 retry timer；回到前台后检查宿主、隐私和网络，再恢复各全屏广告位待执行的预加载；Banner 仅在当前展示场景和可见请求仍有效时恢复待执行的创建或加载；离开场景取消的任务不得随前台或网络恢复自动重启。不要因为前后台切换重置成功加载计数或重复注册 MAX listener。

> 适用技术栈：cocos、phaser、threejs。

- 网络不可用时不发起新 load/show，保留退避 attempt；网络恢复后按当前 attempt 恢复一次。离线期间调用 `tryShow` 必须快速返回 `offline`。

> 适用技术栈：cocos、phaser、threejs。

- 原生宿主暂不可用、旋转/导航期间 ViewController 不合法、Android Activity 被销毁时，立即返回 `no-host`；不阻塞等待宿主出现。

## 错误分类与处理原则

> 适用技术栈：cocos、phaser、threejs。

公开结果和遥测以稳定的类别为主，不能把某一版 MAX 或 adapter 的数字错误码写成永久公共枚举。原生层可在受控诊断中附带当前官方错误码，映射表按平台文档更新：

> 适用技术栈：cocos、phaser、threejs。

这些数字只是官方页面当前可能出现的示例，不是跨平台、跨版本的稳定接口；对外只保证类别、`code` 字符串和结构化状态。未知错误不得通过解析自由文本来决定是否展示，也不得因为错误回调重复而开启多个初始化或 load 任务。

> 适用技术栈：phaser、threejs。

| 类别 | 常见含义/官方码示例 | 处理 |
| --- | --- | --- |
| `unsupported` | Web/小游戏或未实现的平台 | 立即 no-op，不初始化、不重试。 |
| `configuration` | 无效 ad unit、缺失 SDK/adapter、包名不匹配；例如 `-5603` | 初始化配置错误修正后显式重试；加载失败持续退避重试并报告配置问题。 |
| `privacy` | 特定请求存在已核实的授权限制 | 仅限制受影响的渠道或请求。其他适用请求照常发起；已采用或官方要求的 CMP 状态按实际适用范围判定。 |
| `lifecycle` | 无有效 Activity/ViewController、后台、宿主已销毁 | 快速返回并暂停调度；前台/宿主恢复后最多恢复一次。 |
| `connectivity` | 无网络、超时、网络错误；例如 `-1009`、`-1001`、`-1000` | 初始化瞬时失败独立自动退避，离线暂停，gates open 后按原 deadline 恢复；load 失败使用广告位独立退避。 |
| `no-fill` | 当前设备/地区无可用填充；例如 `204` | 视为瞬时 load failure，使用统一指数退避。 |
| `adapter` | adapter/第三方 SDK 载入失败、内部错误；例如 `-5001`、`-5209` | 记录渠道别名和类别，按 load 退避；依赖缺失则升级为 configuration。 |
| `concurrency` | 同广告位已有展示请求、广告未 ready 或 Banner 可见性冲突 | 不重试 show、不设置跨广告位全屏互斥；Banner 保持隐藏。 |
| `display` | 展示过程失败；iOS 例如 `-4205` | 独立记录，结束对应广告位展示状态并立即重新预加载。 |
| `unknown` | 无法归类的 SDK/桥接异常；例如 `-1` | 初始化未知错误先诊断，确认瞬时后自动退避；加载失败持续退避重试。gates 关闭时暂停，恢复后继续。 |

## 遥测与安全

> 适用技术栈：cocos、phaser、threejs。

允许记录聚合且脱敏的事件：`initialize_started`、`initialize_completed`、`initialize_failed`、`initialize_retry_scheduled`、`preload_requested`、`load_succeeded`、`load_failed`、`retry_scheduled`、`show_requested`、`show_skipped_rewarded_delay`、`ad_displayed`、`display_failed`、`ad_hidden`、`banner_shown`、`banner_hidden`、`banner_expanded`、`banner_collapsed`、`banner_size_changed`、`reward_granted`、`ui_notice_requested`、`paused`、`resumed`。每条事件只保留事件名、平台、业务广告位、广告格式、稳定原因码、`consecutiveLoadFailures` 或初始化连续失败计数、保护期剩余毫秒数、延迟/耗时、phase 和可选的 canonical 网络别名。

> 适用技术栈：phaser、threejs。

禁止记录或上传 SDK key、MAX ad unit ID、网络 placement/账号凭证、IDFA/AAID、设备标识、用户标识、IP、完整插件错误消息、完整 waterfall、竞价凭证、CMP 原文或可反推出个人的自由文本。官方插件错误对象只取稳定分类/数值码；原始日志仅限受控本地 debug，发布构建关闭敏感日志。

> 适用技术栈：phaser、threejs。

测试、debug、staging 和生产的 SDK key、ad unit、MAX Test Mode 与遥测端点必须隔离。SDK key 与 ad unit 通过不入库的生成式构建配置提供给官方插件适配器；广告网络账号凭证、Ad Review key 和服务器 API key 保持在 CI 秘密或原生构建配置中。广告模块不建立新的用户画像、个性化标识或绕过 CMP/ATT 的通道。

## 状态机和非阻塞单测

> 适用技术栈：cocos、phaser、threejs。

- Web/小游戏所有入口均为 no-op，`isReady=false`，且不导入或触发原生 API。

> 适用技术栈：cocos、phaser、threejs。

- 重复 `initialize`、同广告位重复 `preload`、重复 `tryShow` 和重复 listener 回调保持幂等；每广告位最多一个 in-flight load 和一个待执行加载重试 timer，服务不存在共享加载重试 timer。

> 适用技术栈：cocos、phaser、threejs。

- 全屏 loaded 到达但实例就绪属性为 false 时不确认成功、不清零失败计数且继续退避；旧 phase 为 ready 但属性为 false 时禁止 show；phase 尚未同步但属性为 true 时按当前属性判断。重试执行前属性已为 true 时取消重试且不重复 load，成功只清理自身任务；实例缺失/销毁/旧代次/读取异常均不判成功，同广告位 showing 不被就绪查询覆盖。

> 适用技术栈：cocos、phaser、threejs。

- 初始化成功立即静默预加载全部启用的插页与激励视频广告位；任一广告位 load success 只清零自身计数；所有已发起加载的广告位 load failure 都使用相同的 2/4/8/16/32/64 秒公式并封顶，抖动在 0.8–1.2 范围内且最终不超过 64 秒。

> 适用技术栈：cocos、phaser、threejs。

- 重试超过六次乃至任意次数仍继续，configuration、adapter、unknown 加载失败不停止；禁用/移除/销毁终止重试，gates 暂停后恢复，初始化失败不混入 load 重试。

> 适用技术栈：cocos、phaser、threejs。

- 不存在全屏共享锁、fullscreen gate 或跨广告位 already-showing 判定；不同广告位独立展示，同一广告位重复请求仍去重。

> 适用技术栈：cocos、phaser、threejs。

- 多广告位同时失败时，各广告位的任务、deadline 和 timer 完全独立；取消或触发一个广告位的 timer 不改变其他广告位。后台、离线、无宿主和隐私阻断时分别暂停，恢复后每个到期广告位只恢复一次，不产生递归风暴、零延迟循环或同广告位重复 timer。

> 适用技术栈：cocos、phaser、threejs。

- 初始化不创建任何广告视图或主动创建全屏对象，只立即预加载插页/激励；Banner 不参与预加载，`preload(bannerSlotId)` 返回 `format-mismatch`。首次有效展示请求创建并加载 Banner，重复请求不重复创建或 load；loaded 仅在可见请求仍有效且 gates/layout 满足时显示；隐藏取消恢复任务，迟到回调不重新显示，未创建时隐藏不创建。

> 适用技术栈：cocos、phaser、threejs。

- Banner 创建同步异常、调用拒绝或可观测创建失败均持续退避重试，创建与加载共用一个 timer 和失败计数；重复失败不递归创建、不叠加视图，创建成功不提前清零计数。

> 适用技术栈：cocos、phaser、threejs。

- 在创建重试、加载重试或原生请求进行中离开展示场景，立即取消待执行任务并失效请求代次；随后 timer、创建完成、loaded/loadFailed、网络或前台恢复均不重启任务、不显示广告。重新进入后的新展示请求不受旧回调影响，且不改变其他广告位任务或完整游戏渲染区域。

> 适用技术栈：cocos、phaser、threejs。

- 两个 Banner 同时按需加载，loaded/恢复/布局就绪再次原子检查可见权，最多显示一个；隐藏后再次展示复用视图并按原 deadline 恢复加载，不重复创建或丢失失败计数。

> 适用技术栈：cocos、phaser、threejs。

- Banner 在完整游戏区域内叠加，规划期间不创建 Banner、不发起 load。加载成功/失败、无填充、重试、显隐及刷新前后，Canvas/WebView/相机 viewport、渲染尺寸、画面比例、输入坐标映射与原有系统安全区保持一致，无广告 inset 或空白占位。覆盖角色、目标、路径、HUD 或操作区域时立即隐藏，并覆盖动态内容进入广告矩形和窗口变化的情况。

> 适用技术栈：cocos、phaser、threejs。

- Banner 只有 MAX auto-refresh 一个正常刷新所有者；隐藏/后台时停止，重新显示时恢复；load failure 先停止 auto-refresh，再向该 Banner 广告位自己的 `RetryState` 只登记一次，避免 SDK 与手动恢复双重 load。

> 适用技术栈：cocos、phaser、threejs。

- 连续 Banner auto-refresh 成功回调在同一 `refreshEpoch` 内均被处理；重复桥接事件按 `eventId` 去重。refresh failure 使旧 epoch 失效，随后旧回调不改变状态；该广告位的 retry timer 恢复 load 时使用新的 `loadOperationId`。

> 适用技术栈：cocos、phaser、threejs。

- 未 ready、同广告位已经展示、非自然时机和 display failure 都立即返回并继续业务流程。

> 适用技术栈：cocos、phaser、threejs。

- 匹配的激励视频 `hidden` 后第 0–29,999 毫秒内，基础条件有效的插页 `tryShow` 均优先返回 `rewarded-interstitial-delay`、准确剩余毫秒数且不调用 MAX show、不产生 Toast，即使广告未 ready 或运行 gate 关闭也保持该结果；第 30,000 毫秒恢复正常判定。重复/迟到/旧实例 `hidden`、激励 `displayFailed` 和插页 `hidden` 不得启动或延长保护期；保护期不影响 Banner、激励视频和后台预加载，不创建 timer，不随进程内 `instanceGeneration` 重建而清空。

> 适用技术栈：cocos、phaser、threejs。

- 所有 preload/load failure/retry 路径不产生 Toast；除 `rewarded-interstitial-delay` 按节奏静默跳过外，`tryShow` 立即拒绝时返回 `video-ad-unavailable`，异步 display failure 发布一次同码 UI 事件，重复/迟到回调按 dedupeKey 不重复提示。

> 适用技术栈：cocos、phaser、threejs。

- Banner 未 ready、布局失败、加载失败和显隐冲突均保持隐藏且不产生视频 Toast，不使用激励账本。

> 适用技术栈：cocos、phaser、threejs。

- hidden 和 display failure 都立即静默重新预加载对应广告位；销毁后的旧回调不会污染新实例。

> 适用技术栈：cocos、phaser、threejs。

- 激励视频只在匹配奖励待决账本的 `rewarded` 事件到达时发奖，同一 `showRequestId` 最多发放一次；覆盖 hidden→rewarded、开始新展示后旧 rewarded、display failure 后 rewarded、重复 rewarded 和结算超时，确保不漏发、不串单、不重复发奖。

> 适用技术栈：phaser、threejs。

使用假的单调时钟、timer、官方插件适配器和网络/生命周期事件，至少覆盖：

> 适用技术栈：phaser、threejs。

- 初始化瞬时失败按 2/4/8/16/32/64 秒持续重试，配置/依赖错误修正前不自动请求，未知错误确认前不自动退避，运行门恢复不能绕过这些阻断；初始化与广告位任务、计数和 deadline 独立。

> 适用技术栈：phaser、threejs。

- 使用永不返回广告事件的 fake 官方插件适配器：结算调用 `void ad.tryShow(context)` 后仍立即推进下一场景；断言适配器 Promise 只等待本地受理/拒绝，不等待 `loaded`、`displayed`、`hidden` 或任何广告回调。

## 原生与渠道验收

> 适用技术栈：cocos、phaser、threejs。

在已批准的环境中分别执行 Android 与 iOS 编译/集成检查，并在 MAX Test Mode、Mediation Debugger 或同等官方测试工具中按平台、渠道和格式逐项验证。某渠道在当前平台不支持 Banner、插页或激励视频时，必须记录官方证据并标记 `not-supported`，不能伪造通过：

> 适用技术栈：cocos、phaser、threejs。

| 渠道 | 必验别名 | 最低证据 |
| --- | --- | --- |
| AppLovin | `applovin` | MAX 初始化；Banner load/显隐/刷新；插页与激励视频 load/display/hidden/reward；测试模式和 waterfall 可见。 |
| Google AdMob | `admob` / Google Bidding and Google AdMob | adapter/SDK 状态、当前支持格式的测试广告、自适应 Banner、该渠道实际适用的授权配置。 |
| Mintegral | `mintegral` | Android/iOS adapter 状态、当前支持格式的测试广告、隐私传递。 |
| Pangle | `pangle` | adapter 状态、当前支持格式的测试广告、目标国家/地区配置和 SKAdNetwork/隐私要求。 |
| Unity Ads | `unity` | MAX Unity Ads adapter 状态、当前支持格式的测试广告和展示/奖励回调。 |
| DT Exchange | `dt-exchange` / Fyber | MAX DT Exchange adapter 状态、当前支持格式的测试广告和失败回调。 |
| Verve | `verve` / PubNative / HyBid | MAX Verve adapter 状态、当前支持格式的测试广告和失败回调。 |

> 适用技术栈：cocos、phaser、threejs。

发布前还要绑定 `app-ads.txt`、iOS SKAdNetwork IDs、ATT、隐私 manifest、商店数据安全/隐私声明和实际适用的渠道授权证据。不要以“MAX SDK 初始化成功”或“AppLovin 单渠道有填充”代替七项渠道验证。真实广告流量、生产 waterfall、商店上传、真机验收和外部渠道修改属于受保护动作，须由 `$app-workflow-control` 逐对象处理。

## 官方 AppLovin 资料

> 适用技术栈：cocos、phaser、threejs。

页面会随 SDK 和控制台更新；每次实施先打开当前页面，核对平台要求、支持网络、adapter、隐私、地区和错误码。以下均为 AppLovin 官方来源：

> 适用技术栈：cocos、phaser、threejs。

- “Android MAX SDK Integration”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS MAX SDK Integration”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Banner & MREC Ads”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Banner & MREC Ads”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Interstitial Ads”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Interstitial Ads”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Rewarded Ads”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Rewarded Ads”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Preparing Mediated Networks”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Preparing Mediated Networks”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Error Handling”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Error Handling”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Privacy”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Privacy”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Terms and Privacy Policy Flow”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Terms and Privacy Policy Flow”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS SKAdNetwork”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “SDK Bidder Network Guides”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Traditionally Mediated Network Guides”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “MAX Dashboard: Connect Networks”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Mediation Debugger”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Mediation Debugger”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “Android Test Mode”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “iOS Test Mode”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

- “MAX Getting Started”（见本栈配套资料）

> 适用技术栈：cocos、phaser、threejs。

如果官方页面改名、重定向或把网络拆成新的平台章节，保留本合同的行为不变量，并把新页面、版本和审查结论写入当前 Work Item，而不是在代码中猜测旧 API。

## 官方原生插件与依赖

> 适用技术栈：phaser、threejs。

项目安装 AppLovin 官方发布的 `cordova-plugin-applovin-max`，通过 Capacitor Cordova 兼容层同步到 Android/iOS。MAX Android/iOS SDK 的基础版本由官方插件声明，项目不得再手工添加另一份 MAX SDK；各 mediated network adapter 按 AppLovin Cordova 渠道文档接入，并与插件锁定的 MAX SDK 版本匹配。

> 适用技术栈：phaser、threejs。

本合同不写死插件、SDK、adapter 或第三方网络 SDK 版本，也不允许无约束的版本通配。实施时在项目依赖锁与变更记录中固定已核实的官方插件版本，记录其传递引入的 MAX SDK 版本、官方页面、发布日期和 Capacitor 双平台兼容性证据；不得改名、重打包或替换官方插件及 MAX 识别所需的 adapter 包名。Pangle 的区域配置、Android/iOS 差异和必要参数以 AppLovin 当前 Pangle 章节为准。

## Capacitor 官方插件适配层

> 适用技术栈：phaser、threejs。

TypeScript 适配层只封装 AppLovin 官方插件公开 API 并归一化事件，不实现新的原生桥：

> 适用技术栈：phaser、threejs。

- 接收共享门面的初始化、按广告位预加载、状态查询和展示请求；验证运行平台、生命周期、业务 `slotId` 和环境配置，并仅对广告请求/展示检查隐私状态后，将 `slotId` 映射为 MAX ad unit ID，再调用官方插件对应 API。

> 适用技术栈：phaser、threejs。

- 把官方插件的初始化、load、display、hidden、reward、Banner expand/collapse、click 和 failure callback/event 映射成稳定事件与结构化结果；插件错误对象只提取稳定分类与数值码，原始消息不得直接进入业务 UI 或遥测。

> 适用技术栈：phaser、threejs。

- 保存服务实例、每广告位状态和独立加载重试 timer；不把平台对象、原始 SDK 类、网络凭证、MAX waterfall 或设备标识返回 Web 层。

> 适用技术栈：phaser、threejs。

- 在 Android 绑定当前有效 Activity，在 iOS 绑定当前有效 ViewController；后台、恢复、销毁和重复回调都必须有明确处理。不存在有效宿主时立即返回 `no-host`，不阻塞等待。

## 多广告位状态与单一服务

> 适用技术栈：phaser、threejs。

每个广告位使用独立业务 `phase`、加载失败计数、retry deadline 和加载重试 timer；官方插件内部持有格式匹配的 MAX 原生对象，Banner 另有独立 `bannerVisibility`。不能把“已加载”和“当前可见”混成一个 phase。服务级统一持有实例代次、Banner 可见性仲裁和 `interstitialBlockedUntilMonotonicMs`。该截止时间只表达激励视频结束后的 30 秒跨格式保护，不是广告位加载重试 deadline，也不创建 timer。广告服务仍是业务状态的单一所有者；每个广告位的加载重试独立定时，不得复制另一套退避算法。

## 初始化失败分类与独立自动重试

> 适用技术栈：phaser、threejs。

- 官方插件初始化失败进入 `failed`，立即返回稳定错误类别及 `retryScheduled`，全程静默、不阻塞游戏。相同配置的重复 `initialize` 复用当前请求或失败/恢复快照，不递归初始化，也不重置退避。

> 适用技术栈：phaser、threejs。

- `host`、`foreground` 或 `connectivity` 条件未满足时，不发起初始化请求；服务保留初始化意图并监听条件恢复。已存在退避时取消 timer 但保留失败计数与 deadline；条件变化本身不增加失败计数。全部条件满足且不存在配置/策略阻断或待诊断未知错误时，尚无失败 deadline 的待初始化请求执行一次；已有 deadline 的请求到期后执行一次，未到期则按剩余时间恢复 timer。重复恢复事件不得重复请求。

> 适用技术栈：phaser、threejs。

- `retryInitialize()` 是同一恢复任务的手动入口：初始化进行中复用请求；已有自动退避时复用原 deadline，不取消退避抢跑、不重置计数；宿主/前台/网络门关闭时立即返回原因并保留待恢复意图；确定性问题修正后清除对应配置阻断及旧失败计数，受理一次新初始化。已成功时返回成功快照，不再次初始化。

> 适用技术栈：phaser、threejs。

- timer 执行前先清空自身引用，校验服务仍启用、实例代次、当前初始化请求有效性、宿主/前台/网络门及非 in-flight 状态（不检查 privacy gate），最多投递一次请求。每次尝试在适配器内部关联唯一操作标识；重复、迟到或旧尝试回调不得覆盖当前状态、增加计数或重复启动预加载。重试复用 `instanceGeneration`，实例重建时先递增 generation 并失效旧请求和 timer。
