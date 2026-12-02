# YouTube Playables（游戏大本营）

用于已选 YouTube Playables 的网页游戏，沿用[渠道接入任务](../channel-platform-integration.md#接入任务与完成条件)与[SDK 能力选择](../channel-sdk-selection.md)。门户目前处于邀请制预览，核实频道已获资格以及操作者的频道权限。暂无资格时仍可接入 SDK、准备候选和本地验证，在发布清单记录缺少门户权限。[平台入口与意向表](https://developers.google.com/youtube/gaming/playables?hl=zh-cn) · [开发者门户指南](https://developers.google.com/youtube/gaming/playables/developer_portal?hl=zh-cn)

## 构建与 SDK 接线

1. 从正式工程单独导出 Playables Web 候选，复用已有玩法和资源。最终输出根目录应有 `index.html`，所有包内引用使用相对路径，游戏保持单页运行。将 SDK 标签放在所有游戏脚本之前，不加 `async` 或 `defer`。在最终导出中检查顺序，避免引擎模板或打包器重排。

   ```html
   <script src="https://www.youtube.com/game_api/v1"></script>
   ```

2. Cocos Creator 使用 Web 导出模板，Phaser／Three.js 使用 Playables 专用 Web 构建配置（Vite 可设置 `base: './'`）。按[渠道 SDK 复用](../channel-sdk-reuse.md#接入正式工程)复制本引擎的 TypeScript 资源，由唯一装配入口选择 `youtube-playables`。初始化只核实已加载的 `ytgame` 和 `IN_PLAYABLES_ENV`。普通 Web 独立运行，SDK 在宿主外的空操作不作为平台证据。
3. Unity 使用 WebGL 和 Google 官方实验性 Unity Wrapper 或经验证的等效桥接，按模板要求接入 `YTGameWrapper`，逐项核对实际版本的方法和回调。Flutter Web 参考 Google 的 Dart Web 接法，核对渲染器和字体是否依赖运行时 CDN。两条路线均须独立验证导出、桥接覆盖和平台限制。[Unity Wrapper](https://developers.google.com/youtube/gaming/playables/samples/unity_wrapper) · [Flutter Web SDK](https://developers.google.com/youtube/gaming/playables/samples/flutter_wrapper)
4. 只加载包内资源及平台明确允许的依赖。移除该候选中的第三方统计、远程内容、账号入口、站外链接、额外用户协议和第三方广告／支付；检查字体、引擎下载器、Worker 和加载器的实际请求。游戏支持触屏和鼠标，适配宽高比和方向变化且保留进度，核对平台按钮周边布局与键盘 Esc 交互。[隐私规范](https://developers.google.com/youtube/gaming/playables/certification/requirements_privacydata) · [设计规范](https://developers.google.com/youtube/gaming/playables/certification/requirements_design)

## 生命周期与可选能力

| 能力 | 接线与验证 |
| --- | --- |
| 加载与交互 | 实际绘制自有加载／启动画面时调用 `game.firstFrameReady()`，主菜单或玩法真正可交互时调用 `game.gameReady()`。核对实际画面与上报时机。 |
| 暂停与音频 | 用 `system.isAudioEnabled()` 初始化声音门禁，订阅 `onAudioEnabledChange`。按 `onPause`／`onResume` 控制游戏循环、渲染、输入、声音及游戏工作；Playables 路线停用基于网页可见性的自动暂停和恢复。恢复时继续遵守平台静音及游戏自身的暂停状态。 |
| 云存档 | 玩家预期继续进度的游戏使用平台 `game.loadData()`／`saveData()`，首次读取成功后才保存；区分无存档和读取失败，按有效进度节点保存。由游戏解码已发布版本的存档并验证历史存档可读，平台要求适用于正式候选。设计为每次重开的游戏按官方豁免处理。 |
| 语言 | 提供英文支持。随 YouTube 语言切换时使用 `system.getLanguage()`，禁用本候选中通过浏览器 API 获取用户语言的路径。[本地化要求](https://developers.google.com/youtube/gaming/playables/certification/requirements_i18n_l10n) |
| 成绩（可选） | 调用 `engagement.sendScore({ value })` 时只上报一个一致的分数维度，最高分与保存成绩一致。 |
| 广告（可选） | 游戏内仅采用 YouTube SDK。插页广告只在不同内容页的自然过渡点请求。激励广告必须由玩家明确选择，`requestRewardedAd(rewardId)` 返回 `true` 才给当前请求幂等奖励；`false` 和拒绝均正常续玩。后台启用对应广告格式，前贴片按门户规则由平台管理。 |

TypeScript 接口位于所选引擎返回的 `channel.api.game`、`system`、`engagement`、`ads`。应用持有一个 `createChannelSelector()` 实例，调用 `select({ supportedPlatforms: ['youtube-playables'], youtube: { candidate: true, timeoutMs: 3000 } })`，待 `initialize()` 完成后装配；就绪通知仍由实际加载与交互节点负责。监听随所属游戏实例释放。[SDK 参考](https://developers.google.com/youtube/gaming/playables/reference/sdk) · [接入要求](https://developers.google.com/youtube/gaming/playables/certification/requirements_integration) · [变现要求](https://developers.google.com/youtube/gaming/playables/certification/requirements_monetization)

## 检查候选与提交

1. 按[实际构建输出绑定](../release-readiness.md#实际构建输出与候选绑定)锁定本次 Web 产物。检查文件名、入口、资源路径和 ZIP 内实际内容。官方默认总文件大小小于 250 MiB、单文件小于 30 MiB、最多 8000 个文件、首玩传输量小于 30 MiB（建议小于 15 MiB），首玩统计截止 `gameReady`。总量、单文件与首玩量分别测量，ZIP 压缩后大小无法代表它们。Unity 的 WASM／数据包超限时先查官方分包和预压缩方案，核对托管服务对响应头的约束。[稳定性与性能](https://developers.google.com/youtube/gaming/playables/certification/requirements_stability) · [认证 FAQ](https://developers.google.com/youtube/gaming/playables/support/certification_faq)
2. 用 Playables Test Suite 测试当前候选，按官方指南模拟 YouTube CSP，查看首次可交互时间、暂停／恢复、平台静音、存档及已启用广告的成功和失败路径。使用门户生成的同版本预览，分别核对桌面网页、移动网页、Android YouTube 和 iOS YouTube。保留候选身份、测试环境、结果和未执行项，截图由用户检查，真机按授权执行。[Test Suite 指南](https://developers.google.com/youtube/gaming/playables/reference/test_suite_guide)
3. 备齐 ZIP、入口、标题、描述、类型、开发者和发行商信息、文案语言／适用翻译、门户要求的各比例缩略图，以及适用的无障碍标签和广告设置。缩略图、标题和描述遵循平台品牌限制，按当前门户核对各素材槽位的精确规格。[发布素材规范](../store-marketing-assets.md#任务安排与完成条件)
4. 获得相应授权后在开发者门户新建或更新游戏、上传 ZIP 并选择入口，完成同版本预览核对清单。填写 IARC 问卷，或在适用时导入可复用的分级，再提交审核。依实际执行结果记录上传、提审、审核与发布；审核通过后由有权限的操作者执行发布，再核实实际可玩链接和版本。[开发者门户流程](https://developers.google.com/youtube/gaming/playables/developer_portal)

提审时复核[英文认证要求](https://developers.google.com/youtube/gaming/playables/certification/requirements)，以当前平台规则和门户字段为准。本页核对日期为 2026-12-02。
