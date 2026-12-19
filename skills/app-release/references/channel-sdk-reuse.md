# 渠道 SDK 与服务端代码复用

用于 Unity、Cocos Creator、Phaser、Three.js 已确认支持的微信小游戏、CrazyGames 或 TapTap 目标，以及 Node.js 的 TapTap 服务端。先读[渠道接入规范](channel-platform-integration.md)，将[工作流渠道源码](../assets/channel-sdks/)接入正式工程。每个引擎有明确能力接口，每个渠道有独立具名实现；项目填写配置、安装对应官方 SDK 并接线，不重新编写同一渠道适配。TapTap 按[宿主、能力与语言专项](taptap-runtime-integration.md)选择 Unity、Tap 小游戏或服务端路线，只有项目实际选中时读取相应模块；普通 H5 和小游戏 API 不混用。

## 渠道专属范围

所有渠道遵守[SDK 不阻塞应用流程](../../app-domain-toolkit/references/reference-architecture-sdk-initialization.md#sdk-不阻塞应用流程)：游戏不等待渠道初始化、隐私选择、广告加载或关闭回调。未就绪或受限立即跳过对应可选能力并继续玩法；渠道广告只在当前真实可用时尝试展示，不排队等待，不以关闭代替奖励。确实依赖登录或交易结果的单项业务单独处理结果，不能把它扩大为全局加载或游戏入口屏障。

只封装渠道特定 API，不接管引擎基础能力。Google Play 与 App Store 已有[移动端 SDK 复用资源](../../app-domain-toolkit/references/mobile-sdk-integration.md)：两条发行路线共用按引擎维护的 AdMob／MAX、Firebase 和 AppsFlyer 实现，不为相同厂商代码重复增加渠道层。商店原生登录、支付和游戏服务的实现状态另行标注，不能据此否认已有移动端代码覆盖。

| 归属 | 能力与边界 |
| --- | --- |
| 微信渠道 | 登录与账号、必要授权、平台广告、虚拟／米大师支付、分享／邀请、关系链与群能力、客服／订阅、平台排行与用户云存储、开放数据通信、渠道事件与平台统计 |
| CrazyGames 渠道 | Ad、Banner、Game 平台事件与邀请、User、Data 平台存档、Analytics 订单上报、Store |
| TapTap | Unity 官方 C# 模块、Tap 小游戏具名 TypeScript 能力，以及 Node.js 服务端协议；广告统一采用 Dirichlet 聚合，已有[Unity 官方聚合封装及三引擎 Android 接线](taptap-ads-usage.md)。登录、合规、存档／排行／成就、社区和运营按[实际覆盖](taptap-runtime-integration.md#能力选择与完成条件)选择，不预建未支持语言的空桥接 |
| Google Play | Android 发行路线复用 AdMob／MAX 广告、Firebase 统计／异常和 AppsFlyer 归因；Billing、Play Games Services 等商店原生能力另列实际覆盖 |
| App Store | iOS 发行路线复用 AdMob／MAX 广告、Firebase 统计／异常和 AppsFlyer 归因；StoreKit、Sign in with Apple 等商店原生能力另列实际覆盖 |
| 引擎基础能力 | 网络、文件、音频、渲染、普通输入、设备／系统信息及通用本地存储；渠道层不重新封装 |

开放数据域只提供平台通信，不包装 Canvas；微信 `wx.cloud` 的通用云数据库、文件和网络能力不在渠道适配范围。官方声明依赖的结构类型不代表这些基础能力存在于公开渠道接口中。CrazyGames 的环境识别、平台配置和支付宿主判断仍按实际平台合同处理，不因此扩展设备能力。

## 具名接口与实现

业务调用明确的方法、模块和参数，不使用 `call('API 路径')`、动态 Proxy 或通用反射句柄。原始回调型接口保留官方回调及注销身份，Promise／Task 型接口保留异步语义；两平台同名或相似能力不被伪装成相同合同。

| 实现 | 路径与具体入口 |
| --- | --- |
| TypeScript 微信 | [api.ts](../assets/channel-sdks/typescript/wechat/api.ts) 提供 `loginCredential`、`preloadRewardedAd`、`showRewardedAd`、`payMidas`、`payGameItem`、`requestVirtualPayment`、`payVirtual`。[具名方法与对象](../assets/channel-sdks/typescript/wechat/platform.generated.ts)提供渠道原始方法及广告／平台对象的明确方法 |
| TypeScript CrazyGames | [api.ts](../assets/channel-sdks/typescript/crazygames/api.ts)：`api.game`、`api.ad`、`api.banner`、`api.user`、`api.data`、`api.analytics`、`api.store`；包括 `ad.showRewardedAd()`、`user.login()`、`store.purchase(itemId)` |
| Unity | [Unity 接入说明](../assets/channel-sdks/unity/integration.md)：`IChannelCapabilities.Wechat` 与 `.CrazyGames`，按官方 C# 类型逐项调用；广告等平台返回对象也有明确具名封装 |

TypeScript 三引擎分别定义 `engines/<engine>/channel-capabilities.ts`，并有各自渠道文件。只有不依赖引擎的具体实现共用源码，项目不直接依赖 `.agents` 作为运行时目录。入口识别真实平台后，将当前渠道的明确能力接口注入已有业务服务；业务不直接读取 `wx` 或 `CrazyGames.SDK`，也不在页面散布渠道判断。

登录便捷方法只返回临时 code 或 token，必须交给已有可信服务端建立会话。激励结果仅在官方明确完成时为 completed，提前关闭、未知关闭、错误及重复通知不得错误发奖。支付便捷方法返回客户端流程结果并明确需要核验，不能自动发货；已受理交易或广告结算不会因页面销毁而丢掉可信迟到通知。

## 接入正式工程

执行本节复制源码、安装官方依赖或接线前，先完成[集中 SDK 分类与多选确认](channel-sdk-selection.md)。工具支持某能力或本目录已有实现不代表用户已选择；仍有待选项时整批接入先等待，不先复制必接或推荐 SDK。确认后按当前引擎统一接入必接项、已选项及必要依赖，未选项不引入官方依赖或初始化副作用；已有明确范围不重复询问。

先按真实引擎、版本和导出目标检查已安装的官方 SDK；缺少的由实施代理按官方安装方式下载／解析并导入正式工程，随后复制本工作流封装并接线。TapTap 广告按[引擎下载映射](taptap-ad-integration.md#按引擎下载并使用官方-sdk)执行。下列安装器仅复制自有源码，不能代替厂商 SDK 获取；接入完成需有真实依赖版本、安装／导入位置及编译或构建证据。

在项目根目录执行已安装脚本，`--engine` 只选实际引擎：

```sh
node .agents/skills/app-release/scripts/install-channel-sdks.mjs --project . --engine cocos --dry-run
node .agents/skills/app-release/scripts/install-channel-sdks.mjs --project . --engine cocos
```

| 引擎 | 默认源码目录 |
| --- | --- |
| Unity | `Assets/Scripts/Platform/Channels/` |
| Cocos | `assets/scripts/platform/channels/` |
| Phaser、Three.js | `src/platform/channels/` |
| Node.js | `src/integrations/taptap/`，仅复制服务端资源，不含客户端 SDK |

用 `--output <工程内目录>` 配合既有结构。脚本先检查全部冲突，再复制当前引擎接口、渠道实现及共享具体模块；相同文件可重复接入，已有修改拒绝覆盖。更新时审查差异，把通用修复回收到工作流，不替换项目业务。Unity 只为已安装官方 SDK 配置对应的 `APP_CREATOR_WECHAT_SDK`／`APP_CREATOR_CRAZYGAMES_SDK` 符号。

TapTap 的 Unity 模块使用[本目录接入说明](../assets/channel-sdks/unity/integration.md)中的独立 `APP_CREATOR_TAPTAP_*` 符号；三引擎小游戏选择 `taptap-minigame`，Node.js 只复制服务端协议资源。实际覆盖与调用前置见[TapTap 运行时专项](taptap-runtime-integration.md)，不把管理端 CLI 加入玩家 SDK 选择器。

应用唯一入口持有一个选择器：TypeScript 用本引擎的 `createChannelSelector()`，Unity 用 `new ChannelSelector()`。依据真实引擎／宿主信号及受控配置选择实现；未知、冲突或当前构建不支持时不猜选。只有选中 CrazyGames 后才加载 SDK，再核对官方环境；`local` 只能明确用于测试，`disabled` 不提供商业能力。微信 H5 和小游戏分别识别。

同一有效配置重复选择复用实例与初始化任务。切换前释放旧实例，厂商初始化尚未结束时不重建并发初始化。初始化分别投递，不让首帧或无关模块等待 SDK；超时不算成功，旧完成不能复活已释放实例。SDK 原始初始化方法只由管理器调用，不作为第二业务入口公开。

具名接口在 SDK 真实就绪后使用。微信登录用 `channel.api.loginCredential()`，支付用 `channel.api.payGameItem(serverSignedOrder)`。支付返回 `client_completed` 后仍由订单服务核验。CrazyGames 对应使用 `channel.api.user.login()` 和 `channel.api.store.purchase(itemId)`。业务直接持有的 SDK 对象按其具体 `off...` 和 `destroy` 方法释放。

<a id="rewarded-trigger"></a>

## 激励视频触发与结算

把预加载放在已授权的后台流程。点击处理函数直接返回，无可用广告时保留基础结果，不显示准备状态，不记录待播请求。`started` 只代表已发起展示请求。业务仅在平台实际接管时暂停必要输入和音频，且仅在 `outcome` 明确返回 `completed` 后向原任务提交一次奖励确认。

```ts
// 微信后台准备，页面入口与加载回调均不调用展示。
if (channel.state === 'ready') void channel.api.preloadRewardedAd(adOptions).catch(recordLoadError);

/** 用户主动点击时只消费当前缓存。回调绑定原结算身份，防止切页后串账。 */
function onRewardClick(settlementId: string) {
  if (channel.state !== 'ready') return 'not-ready';
  const attempt = channel.api.showRewardedAd(adOptions);
  if (attempt.status === 'started') {
    void attempt.outcome.then(result => settleOriginalTask(settlementId, result)).catch(recordSettlementError);
  }
  return attempt.status;
}
```

示例的 `settleOriginalTask` 由项目实现，取消、失败和无有效确认均不发奖。未受理时直接处理 `not-ready`、`busy`、`unsupported` 或 `error` 等实际返回值，不等待后续事件。准备失败的诊断和结算保存重试独立于点击路径。

| 渠道 | 点击调用 | 准备与释放 |
| --- | --- | --- |
| 微信小游戏 | `channel.api.showRewardedAd(adOptions)` | 同广告位和配置复用后台加载。每次展示消费一个对象，后续在后台另行准备。配置或授权变化时调用 `releaseRewardedAds()` 清理未使用缓存。释放渠道不会丢弃已受理的结算 |
| CrazyGames | `channel.api.ad.showRewardedAd(onStarted)` | 直接提交平台请求，`onStarted` 只用于实际播放时的暂停处理 |
| YouTube Playables | `channel.api.ads.showRewardedAd(rewardId)` | 底层 `requestRewardedAd` 仅在明确返回 `true` 时映射为 `completed` |
| TapTap 小游戏 | 已持有激励句柄的 `tryShow()` | 按现有宿主就绪事件准备，失败隔离时同样立即结束本次尝试 |

## YouTube Playables

Cocos Creator、Phaser、Three.js 的 Web 游戏使用同一套强类型 SDK v1 封装，并通过本引擎渠道选择器装配。现有安装脚本复制共享的 `youtube-playables/` 和当前引擎入口。专用 HTML 入口必须在游戏代码之前加载官方 SDK，选择器直接核实已加载的 SDK。生命周期、云存档、成绩和广告按适用要求与已选能力接线。

Unity WebGL 和 Flutter Web 参考 Google 官方示例，分别验证 C# 桥接与 Dart Web 集成的实际能力覆盖。[YouTube Playables 构建与 SDK 接线](channel-platforms/youtube-playables.md#构建与-sdk-接线)

## 官方来源与覆盖清单

资料核对日期为 2026-11-13。版本、方法、源摘要、纳入范围和引擎差异分别保存在[微信 TS 清单](../assets/channel-sdks/typescript/wechat/surface.json)、[CrazyGames TS 清单](../assets/channel-sdks/typescript/crazygames/api-manifest.json)及 [Unity 清单](../assets/channel-sdks/unity/Generated/sdk-bindings-manifest.json)。未文档化 SDK 内部处理器不伪装成稳定公开接口，缺少官方引擎绑定的方法明确记缺口，不制造成功实现。

- 微信 TS 基于 [3.8.22 官方类型固定提交](https://github.com/wechat-miniprogram/minigame-api-typings/tree/42c427aa8c3961b7a4f8ea5bd6112c2bcf058177)，仅保存渠道类型依赖及其 MIT 许可；JavaScript 运行时由真实小游戏宿主提供，类型文件不是运行时 SDK。
- 微信 Unity 依据[官方转换 SDK 固定提交](https://github.com/wechat-miniprogram/minigame-tuanjie-transform-sdk/tree/915d4bf4f60ef0cd1c29316a8d67257185d609a7)，使用官方真实 C# 参数与回调；不把 TS Promise 接口套到 C# 回调接口上。
- CrazyGames TS 使用[官方 HTML5 v3](https://sdk.crazygames.com/crazygames-sdk-v3.js)及[公开文档](https://docs.crazygames.com/sdk/intro/)。Cocos 官方插件覆盖不全，因此本资源 Cocos 使用同一 HTML5 运行时。
- CrazyGames Unity 使用[官方 Unity 包](https://sdk.crazygames.com/UnityCrazySDK.unitypackage)，实际包摘要和各源文件摘要在 Unity 清单中固定；可变下载 URL 不代表版本已经锁定。

微信 TS 原声明把游戏道具支付的 `signData` 写为对象，但官方注释与 Unity 参数均为原始 JSON 字符串；本实现明确修订为字符串并原样传递，绝不在客户端重新序列化已签名数据。`requestVirtualPayment` 在该小游戏类型版本中遗漏，独立具名封装依据官方 Unity 绑定，调用前核对实际宿主可用性，不声称该类型版本已声明或项目已开通。

微信支付按主体、类目、宿主与当前资质配置；CrazyGames Store／Xsolla 按[官方支付规则](https://docs.crazygames.com/sdk/in-game-purchases/)及[Store 合同](https://docs.crazygames.com/sdk/store/)启用。客户端完整接入不等于获得平台资格，官方本地购买模拟不用于真实发货。签名、验单、幂等结算由已有可信服务端负责。

## 更新与验证

自有具名代码与必要类型、清单随工作流分发，新项目不需运行代码生成器。维护微信 TS 时，先锁定官方声明与摘要，再执行 `.agents/skills/app-release/scripts/generate-wechat-bindings.mjs --source <已核实官方声明目录>`；`--check` 从已交付类型快照验证生成代码未漂移。Unity 的源解析和生成方式见其接入说明。新增渠道能力先在工作流实现并补测试，再交项目使用，不把缺口交给每个项目重新实现。

仓库验证覆盖具名方法逐项调用、参数／返回／回调身份、类型及编译、激励与支付结果、重复和迟到通知、初始化隔离、安装及远程分发。本地替身测试、官方类型编译与真实引擎／宿主证据分别记录。真实 Unity 构建、IL2CPP/AOT、目标小游戏／CrazyGames 宿主、广告填充、支付和服务端验单仍须在项目中验证；没有明确授权不自动执行真机、商业请求、后台写入或发布。
