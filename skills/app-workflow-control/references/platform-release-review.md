# 阶段 8 接入平台

已登记完整项目实际发布时，先完成绑定生产总范围的最终集成，并在发布工作项初始化时通过 `--final-integration` 指定该工作项。当前项目只有一个已完成最终集成时可自动选择。执行和发布前重新检查其工作项版本、项目身份、阶段状态、生产范围、参与对象及执行证据。发布准备与没有登记 PROJECT 的独立任务沿原规则办理。

已绑定最终集成时，向用户说明本次发布的验收版本和发布目标。取得精确批准后，在 `action.approval` 和真实 `release-result` 中分别填写 `finalIntegrationPath`，值取自该次 `finalIntegrationRef.path`。变更验收版本须重新登记并取得批准。此路径标识验收工作项，平台产物仍需另行核对。

工坊总览第 8 阶段展示[渠道平台接入](../../app-release/references/channel-platform-integration.md)已有专项规范的九个渠道。选中平台标签页后，读取该渠道的材料、SDK 实态及 Debug 或 Release 构建输入。目录默认值供准备时参考，实际启用状态以工程证据为准。

## 微信小游戏运营

微信小游戏详情页展开「微信小游戏运营」，查看选中能力的流程、前提、降级、接口及证据。已签署 GDD 的范围只读，变更回到阶段 2 复审。独立项目选类型后可以采用推荐、自定义或暂不接入，点击保存才写入。保存草稿和勾选均不会开通微信能力。

沿用 `save_platform_release`。方案用 `section=wechat-operations`、`itemId=plan`，`value` 为 `{"genre":"arcade","selected":["share","analytics"]}` 这样的 JSON 字符串。核对记录用 `section=wechat-evidence`、`itemId` 为已选能力 ID，`value` 为项目内 JSON 相对路径。两者均带当前修订号，按[专项方案](../../app-release/references/wechat-operations.md)解释材料、核对记录和正式导出缺项。运营准备不授权后台写入、发送或发奖。

## 材料与构建输入

- 将已有图标、启动图片、截图、宣传素材和平台资料以实际项目内路径或文字回填。图片可在卡片内预览。
- 点击「生成图标」后，使用真实品牌风格及目标商店规范处理请求。区分商店图标与引擎使用的启动器图标。生成或编辑图片沿用会话约定的图像制作委派，由用户检查成品。
- 点击「生成并替换启动页」后，Unity、Cocos 按[引擎启动页](#engine-splash)处理。其他技术栈按目标宿主和[系统启动屏](../../app-domain-toolkit/references/system-launch-screen.md)修改实际消费的启动配置。回填生成图片和实际配置证据。
- 商店封面、Google Play 精选大图、YouTube 各比例静态缩略图及 CrazyGames 各比例静态封面可在对应材料项生成。按平台要求的比例和用途制作，真实运行截图须从实际运行画面采集，视频按实际视频素材准备。
- 图片生成后，预览自动回填到发起请求的平台和材料项。用户可在该项重新生成。每次使用请求 ID 为新图片命名，保留上一版原文件。回填校验通过后才切换预览，失败时保留上一版。
- 按[渠道 SDK 选择](../../app-release/references/channel-sdk-selection.md)核对所选宿主、必选及可选能力。检查当前渠道的全部 SDK 项，逐项回填工程中的默认启用状态和可证明此状态的依赖、配置或初始化入口。有默认建议的项目也须读取实际配置。
- 准备正式签名 Release 上传包时，按[SDK 隐私流程与业务可用性检查](../../app-release/references/release-readiness.md#sdk-隐私流程与业务可用性检查)盘点实际包中的直接和间接第三方 SDK，检查隐私状态对初始化和首次业务调用的影响，并核对自动启动及同意管理自身依赖。记录可复用的实际证据和待验证范围，构建后对照当前签名包复核；必要证据缺失或存在误阻塞时不标记正式上传就绪。
- 构建字段随平台和模式变化。证书、描述文件和密钥库用项目内文件引用。密码字段填写本机构建环境的环境变量名，密码原值通过实际平台的安全通道提供，勿写入聊天、界面记录或日志。

<a id="engine-splash"></a>

## Unity 与 Cocos 引擎启动页

所有渠道的 Release 导出在构建前按[引擎设置](../../app-domain-toolkit/references/system-launch-screen.md#engine-splash)处理。即使没有点击生成启动图，也要执行。未定制时默认关闭，已选图片优先使用，已有正式定制可沿用。按当前版本和许可选择官方选项，不能消除默认标识时回填失败及原因。系统启动屏、渠道加载页、应用内加载画面分别保留。

读取请求的 `engineSplashInstructions`。沿用本次 `evidencePath` 的 JSON，在其他检查项旁增加 `engineSplash` 对象。记录以下字段。

- `stack`、`platformId`、`requestId` 必须匹配本次请求。`mode` 为 `disabled` 或 `custom`，`settingsPath` 指向项目内实际生效配置，不能指向报告自身。正式导出还须填入与回填产物一致的 `packagePath`。
- 定制时填 `imagePath`，指向实际使用的正式图片。生成替换时必须与本次输出相同，导出时若有已选启动图必须继续使用该图。只关闭时省略，不生成空白图。
- Unity 回读正式工程的 `ProjectSettings/ProjectSettings.asset`。关闭时核对引擎闪屏开关。定制时核对 Unity Logo 已关闭，启动 Logo 列表中的 Sprite 与 `Assets` 内正式图的 `.meta` GUID 一致。回读目标 Build Profile，遇到覆盖设置时必须同步生效，不能仅改系统 Launch Screen。
- Cocos Creator 回读目标构建产物中的设置 JSON，核对实际 `splashScreen`。关闭时应能读到禁用结果或无 Logo，定制时核对自定义 Logo 或无 Logo 时的定制背景与正式图片内容一致。内嵌图片以构建实际消费的版本为准。不能手改生成文件绕过编辑器限制，也不能用预览代替构建回读。

独立的 `RELEASE` 发布工作项在 `publish` 进入工程通过前，用现有证据清单登记一条 `category: "engine-splash"` 的 PASS 记录。该记录位于当前证据目录，复用实际工程报告的 `engineSplash`，补充当前 `workItemId` 与 `target`（对应 `action.target`），保留实际栈、包、处理方式和配置引用。纯资料准备与 Debug 不要求发布包。用户视觉验收和外部发布授权独立进行。

## 打包前检查清理和压缩

阶段 8 导出 Debug 或 Release 候选前，在「构建与导出」核对项目清理和资源压缩。两项各至少成功执行一次。同一项目的工作项、渠道和构建模式共用有效记录，无需重复执行。导出商店物料 ZIP、准备材料或检查 SDK 不受此条件限制。

1. 卡片列出缺少成功记录的任务。点击「一键执行清理和压缩」或对应单项按钮，工坊将 `run-packaging` 请求交给当前聊天。用 `read_platform_release_request` 读取 `request.packagingTasks`，只执行列出的项目。先按[打包前执行记录](../../app-release/references/release-readiness.md#打包前执行记录)复用可核实的历史结果，缺项直接按下列范围执行，无需用户另发指令。
   - `cleanup` 按[项目清理](../../app-artifact-cleanup/SKILL.md)执行引用核对、已授权的清理和验证。归属不明的文件保留，待授权的删除不能记为完成。
   - `compression` 对本项目实际打包资源使用本栈工具，适用的静态图用[图片压缩命令](../../app-image-optimization/SKILL.md#独立压缩图片)默认做一次 256 色感知量化并按原格式编码。用户明确指定 WebP 时可用 `--format webp` 直接编码。生成独立候选并读取报告，保留原件。点击执行仅授权本地候选处理，不授权转格式、覆盖、签名、上传或发布。
2. 两项相互独立，一项受阻时继续可执行的另一项。用 `record_platform_release_action` 回填结果。请求内全部成功填 `completed`，存在失败填 `failed` 和具体原因。有成功项时同时提供项目内 `evidencePath`，每次请求使用独立 JSON，不超过 8 MiB。顶层填请求返回的 `projectId` 和本次 `requestId`，仅为本次成功项填 `cleanup` 或 `compression` 对象。每项填正整数 `successfulRuns` 和非空的 `observation`，说明实际范围、命令或操作、结果及原始记录位置。
3. 卡片按项保留成功记录，重试只补缺项。控制器在发起导出、读取待办、回填候选和审阅候选时核对报告。报告丢失或变化后重新检查，旧请求和旧候选不能沿用新报告。实际执行内容由回填者对照原始记录核实。

## 导出物料 ZIP

在所选平台的「文件与材料」点击「导出物料」。读取请求返回的 `contract.fields` 和 `contract.uploads`，以平台专项及当前官方要求为准，按[商店文案与展示素材制作](../../app-release/references/store-marketing-assets.md)使用实际产品规格、已实现功能和真实渠道素材准备填写稿。优先复用有效文件，所需生成图片按对应平台的同一品牌及画幅制作。截图和预览视频须有实际运行来源，未取得的材料列入待补。按[Google Play 填写要求](https://support.google.com/googleplay/android-developer/answer/9859152)、[App Store 版本资料](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)和对应平台专项核对长度、格式与素材槽位。

用 `record_platform_release_action` 回填 `status: "completed"` 与 `materials`。`fields` 逐项提供 `{id,value}`，`uploads` 逐个槽位提供 `{id,paths}`，保留多张截图的顺序。`missing` 逐项提供 `{label,reason}`，记录当前实际后台需要但暂缺的文案、场景、格式、分级或资格信息。未核实的事实留在待补项。构建签名、密码、密钥、账号和私有资质文件由各自配置流程处理。

卡片自动回填 ZIP 的生成状态。较小的物料包可直接下载，需要本地访问时点击「复制物料包位置」。ZIP 包含 UTF-8 填写稿、上传素材、物料清单及适用的待补项，已有文案字段会回填。物料导出独立于 Debug 和 Release 的构建候选导出。未齐备的 ZIP 可供审阅和补充，上传及发布仍按已有授权流程执行。

## App Store 提审预检

在 App Store 标签页点击「运行提审预检」。按[工坊内置预检说明](../../app-release/references/app-store-preflight.md)扫描当前项目或其实际 iOS 源码目录，并在原请求回填 `evidencePath`。卡片从报告显示严重程度汇总并提供报告路径。扫描成功且有发现时仍回填 `completed`；环境或扫描失败时回填 `failed` 与原因。预检是可选的发布准备证据，适用的构建、真机、后台与发布核验按各自流程办理。

## 执行请求与回填

1. 调用 `read_platform_release_request`，传入卡片给出的 `projectPath`、适用的 `workItemPath`、`platformId` 和 `requestId`。
2. 执行已登记操作。导出按实际引擎版本、渠道和模式使用本栈构建或离线打包入口。工程不支持、工具不可用、输入或授权不足时记录实际缺口。真机、签名、外部写入或付费继续核对 [F4 与明确授权](../SKILL.md#状态和边界)。导出范围为本地候选，上传、提审和发布各自授权。
3. 用 `record_platform_release_action` 回填。图标、封面、缩略图及启动图片用实际 `path`，启动页同时附生效配置的 `evidencePath`。不同材料使用各自请求 ID。SDK 用 `sdks: [{id,enabled,evidencePath}]` 逐项登记。导出回填实际构建文件 `path` 和 `evidencePath`，证据关联当前请求、模式、构建输入、命令和退出结果。失败用 `status: "failed"` 和简短原因。

「导出候选」仅在项目清理和资源压缩记录有效，且该平台和模式的必需材料、构建字段以及 SDK 检查齐备时启用。真实产物与证据回到同一平台标签页。上线及审核结果依 [RELEASE 合同](../../app-release/SKILL.md)另行记录。

## 正式签名上传包

Google Play、App Store 和混合渠道的 Android Release 在导出前核对 SDK 隐私流程。先填实际目标宿主、签名配置和 SDK 开关，再点「检查 SDK」。Debug 的普通开关检查不要求这份结论。配置变化或重新检查会使原放行依据失效。最终 APK、AAB、IPA、PKG 按实际扩展名再核对。此流程不授予真机、签名或上传权限。

复用两次操作各自的顶层 `evidencePath` 所指 JSON（不超过 4 MiB）。在每份证据中加入 `sdkPrivacy` 对象，包含当前操作的 `requestId`、`platformId`、`mode: "release"` 和实际盘点后的 `inventoryChecked: true`。两次操作的请求 ID 不同，构建报告不能覆盖预检报告。

1. **检查 SDK** 时，原有 `sdks` 开关清单照常回填。证据中的 `sdkPrivacy.sdks` 逐项列实际依赖，已启用的目录项沿用卡片 ID，额外及间接依赖各用唯一 ID。确实无 SDK 才可填空数组。每项填写 `id` 和 `observation`，记录版本、条件、实际初始化与首次业务回调、日志定位。按[检查规范](../../app-release/references/release-readiness.md#sdk-隐私流程与业务可用性检查)分别判定 `initialization`、`usage`、`coldStart`、`undecided`、`denied`、`revoked`、`autoStart`。只有符合该用途预期才填 `pass`。不适用授权的能力须证明不会等待不存在的隐私流程，并说明依据。禁止以跳过授权换取通过。
2. **导出候选** 时，证据中的 `sdkPrivacy` 另含 `packagePath`（实际包的项目相对路径）、`sdkIds`（最终包实际 SDK ID 数组）、`signatureChecked` 和 `autoStartChecked`。回读实际签名、最终包清单及自动启动配置通过后对应字段才能填 `true`。清单与预检不一致时重新检查。保留实际签名验证、包内配置及适用的运行验证证据。

误阻塞、越权启动、缺少适用的行为证据时，回填 `status: "failed"` 和具体原因，不能只填写通过标记。控制器只校验记录、文件路径及清单一致性，无法替代实际行为验证。
