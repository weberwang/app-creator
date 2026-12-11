# 阶段 8 接入平台

工坊总览第 8 阶段展示[渠道平台接入](../../app-release/references/channel-platform-integration.md)已有专项规范的九个渠道。选中平台标签页后，读取该渠道的材料、SDK 实态及 Debug 或 Release 构建输入。目录默认值供准备时参考，实际启用状态以工程证据为准。

## 材料与构建输入

- 将已有图标、启动图片、截图、宣传素材和平台资料以实际项目内路径或文字回填。图片可在卡片内预览。
- 点击「生成图标」后，使用真实品牌风格及目标商店规范处理请求。区分商店图标与引擎使用的启动器图标。生成或编辑图片沿用会话约定的图像制作委派，由用户检查成品。
- 点击「生成并替换启动页」后，按实际技术栈的[系统启动屏](../../app-domain-toolkit/references/system-launch-screen.md)修改当前工程真正消费的启动配置。回填生成图片和实际配置证据。
- 商店封面、Google Play 精选大图、YouTube 各比例静态缩略图及 CrazyGames 各比例静态封面可在对应材料项生成。按平台要求的比例和用途制作，真实运行截图须从实际运行画面采集，视频按实际视频素材准备。
- 图片生成后，预览自动回填到发起请求的平台和材料项。用户可在该项重新生成。每次使用请求 ID 为新图片命名，保留上一版原文件。回填校验通过后才切换预览，失败时保留上一版。
- 按[渠道 SDK 选择](../../app-release/references/channel-sdk-selection.md)核对所选宿主、必选及可选能力。检查当前渠道的全部 SDK 项，逐项回填工程中的默认启用状态和可证明此状态的依赖、配置或初始化入口。有默认建议的项目也须读取实际配置。
- 构建字段随平台和模式变化。证书、描述文件和密钥库用项目内文件引用。密码字段填写本机构建环境的环境变量名，密码原值通过实际平台的安全通道提供，勿写入聊天、界面记录或日志。

## 导出物料 ZIP

在所选平台的「文件与材料」点击「导出物料」。读取请求返回的 `contract.fields` 和 `contract.uploads`，以平台专项及当前官方要求为准，按[商店文案与展示素材制作](../../app-release/references/store-marketing-assets.md)使用实际产品规格、已实现功能和真实渠道素材准备填写稿。优先复用有效文件，所需生成图片按对应平台的同一品牌及画幅制作。截图和预览视频须有实际运行来源，未取得的材料列入待补。按[Google Play 填写要求](https://support.google.com/googleplay/android-developer/answer/9859152)、[App Store 版本资料](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)和对应平台专项核对长度、格式与素材槽位。

用 `record_platform_release_action` 回填 `status: "completed"` 与 `materials`。`fields` 逐项提供 `{id,value}`，`uploads` 逐个槽位提供 `{id,paths}`，保留多张截图的顺序。`missing` 逐项提供 `{label,reason}`，记录当前实际后台需要但暂缺的文案、场景、格式、分级或资格信息。未核实的事实留在待补项。构建签名、密码、密钥、账号和私有资质文件由各自配置流程处理。

卡片自动回填 ZIP 的生成状态。较小的物料包可直接下载，需要本地访问时点击「复制物料包位置」。ZIP 包含 UTF-8 填写稿、上传素材、物料清单及适用的待补项，已有文案字段会回填。物料导出独立于 Debug 和 Release 的构建候选导出。未齐备的 ZIP 可供审阅和补充，上传及发布仍按已有授权流程执行。

## App Store 提审预检

在 App Store 标签页点击「运行提审预检」。按[工坊内置预检说明](../../app-release/references/app-store-preflight.md)扫描当前项目或其实际 iOS 源码目录，并在原请求回填 `evidencePath`。卡片从报告显示严重程度汇总并提供报告路径。扫描成功且有发现时仍回填 `completed`；环境或扫描失败时回填 `failed` 与原因。预检是可选的发布准备证据，适用的构建、真机、后台与发布核验按各自流程办理。

## 执行请求与回填

1. 调用 `read_platform_release_request`，传入卡片给出的 `projectPath`、适用的 `workItemPath`、`platformId` 和 `requestId`。Orca 总览没有绑定聊天时，把卡片给出的继续消息复制到目标项目聊天。
2. 执行已登记操作。导出按实际引擎版本、渠道和模式使用本栈构建或离线打包入口。工程不支持、工具不可用、输入或授权不足时记录实际缺口。真机、签名、外部写入或付费继续核对 [F4 与明确授权](../SKILL.md#状态和边界)。导出范围为本地候选，上传、提审和发布各自授权。
3. 用 `record_platform_release_action` 回填。图标、封面、缩略图及启动图片用实际 `path`，启动页同时附生效配置的 `evidencePath`。不同材料使用各自请求 ID。SDK 用 `sdks: [{id,enabled,evidencePath}]` 逐项登记。导出回填实际构建文件 `path` 和 `evidencePath`，证据关联当前请求、模式、构建输入、命令和退出结果。失败用 `status: "failed"` 和简短原因。

导出按钮仅在该平台和模式的必需材料、构建字段以及 SDK 检查齐备时启用。真实产物与证据回到同一平台标签页。上线及审核结果依 [RELEASE 合同](../../app-release/SKILL.md)另行记录。
