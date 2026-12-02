# 移动广告聚合媒体适配

Android/iOS 真实广告选择 AdMob 或 AppLovin MAX 时，均须接入下面七家媒体。每个原生产物只启用所选顶层聚合，媒体由该聚合统一接入和发起请求。

## 共同媒体清单

| 稳定标识 | 广告媒体 | AdMob 方案 | AppLovin MAX 方案 |
| --- | --- | --- | --- |
| `applovin` | AppLovin | AdMob 的 AppLovin 官方媒体适配器 | MAX 自有广告需求，由 MAX SDK 提供 |
| `admob` | Google AdMob | 使用 Google Mobile Ads SDK 内建的 AdMob Network 广告源 | MAX 的 Google Bidding and Google AdMob 官方媒体适配器 |
| `mintegral` | Mintegral | AdMob 的 Mintegral 官方媒体适配器 | MAX 的 Mintegral 官方媒体适配器 |
| `pangle` | Pangle | AdMob 的 Pangle 官方媒体适配器 | MAX 的 Pangle 官方媒体适配器 |
| `unity` | Unity Ads | AdMob 的 Unity Ads 官方媒体适配器 | MAX 的 Unity Ads 官方媒体适配器 |
| `dt-exchange` | DT Exchange（Fyber） | AdMob 的 DT Exchange 官方媒体适配器 | MAX 的 DT Exchange 官方媒体适配器 |
| `verve` | Verve Group（PubNative／HyBid） | 使用 AdMob 官方支持的 Verve Group 竞价广告源，按实际接入方式核对原生依赖 | MAX 的 Verve 官方媒体适配器 |

沿用稳定标识记录媒体和遥测，按各聚合官方资料核对控制台显示名和依赖。Google Bidding 和 Google AdMob 归入同一项，Google Ad Manager 不在本清单。Fyber、PubNative 和 HyBid 对应表中已有媒体。非 Unity 工程通过原生 Unity Ads 媒体适配器接入。

## 按平台实施和验证

1. 将七家媒体作为所选方案的必要依赖写入 SDK 确认清单，按目标平台、广告格式和发行地区逐项核对官方支持、竞价方式、商务资格、聚合 SDK 与适配器版本、授权和非个性化配置。
2. 安装支持的官方媒体适配器及其原生依赖，锁定实际解析版本并编译当前候选。内建广告源或官方无需客户端适配器的广告源按其官方方式配置，记录依赖类型。后台聚合组、广告位映射、竞价／瀑布流和隐私配置由有权限的责任人处理。
3. 经授权后，通过所选聚合的官方诊断工具和测试广告逐媒体、逐平台验证适配器或内建广告源状态、适用格式的加载与展示、非个性化设置及失败回退。记录依赖版本、后台配置状态和脱敏证据。单个媒体能填充只证明该媒体的测试结果。
4. 官方明确不支持的平台、地区或格式记为 `not-supported`。缺少资格、兼容版本、授权、隐私配置或证据的条目标为受限或待验证并说明原因。保留全部七项记录，只启用满足前置的路径，发布交付据实报告各项结果。

官方资料：[AdMob Android](https://developers.google.com/admob/android/choose-networks)、[AdMob iOS](https://developers.google.com/admob/ios/choose-networks)、[AdMob Unity](https://developers.google.com/admob/unity/choose-networks)、[AdMob Network](https://support.google.com/admob/answer/7376572)、[MAX Android](https://support.applovin.com/en/max/android/preparing-mediated-networks)、[MAX iOS](https://support.applovin.com/en/max/ios/preparing-mediated-networks)。
