# 生图执行与原图交付

独立界面单图、聊天预览和局部改稿均先执行[界面控件出稿检查](style-and-production.md#icon-copy-check)。核对来源、视角、尺寸、状态、样本与授权。含控件时，`generationInputs` 必须有 `stateId`、非空 `controlSpecs`、逐控件的 `sections` 和 `requiredVisibleText`。功能描述不能直接当成按钮原文。激励入口用 `condition: "ad"` 和专用激励广告图标配动作或收益，观看条件写入读屏名。无控件的独立美术素材按原规格制作。

1. 游戏界面先读[高光与材质及生图核对项](game-art-direction.md#game-ui-highlights)，区分主体受光、控件常态和短时反馈。将指定画幅和像素尺寸写入 `generationInputs.output`。主代理运行 `generation-prompt.mjs --task <任务 JSON>` 通过后才可委派。任务包附同一任务 JSON 路径、输出的完整提示词、原图和按顺序排列的参考附件，注明各图用途。纯文生图注明无参考图。
2. `image_generator` 调用工具前必须将实际发送的完整提示词从标准输入交给 `generation-prompt.mjs --check-stdin --task <同一任务 JSON>`，即便未改写也要复核。缺项或失败则退回主代理修正，禁止直接按需求描述出图。主代理直接调用宿主工具时同样复核。
3. 交付前按[文件与文字核对步骤](style-and-production.md#icon-copy-check)绑定交付图的 `imageRef`，从该图独立读取实际文字，运行 `--check-result`，聊天预览同样执行。向用户提供成图与适用的人工检查项，自动分析截图须经用户明确授权。缺少证据时标明待核实，不宣称合格。

阶段 2 视角示意、阶段 4 探索稿和设定稿按构图选择画幅，不从参考图推断强制像素。V2.1 完整主稿沿用简报尺寸策略，例如 `generationInputs.output` 填 `{"sizePolicy":"design","width":1080,"height":1920,"aspectRatio":"9:16"}`。以上宽高表示目标视口。按[主稿与坐标映射](../../app-workflow-control/references/visual-target.md)检查原稿、提示偏差并整卡确认，禁止为匹配像素反复重生或拉伸图片。

用户指定确切像素、像素画网格、设备固定屏幕、正式素材、图集帧和平台物料使用 `sizePolicy: "exact"` 和实际交付宽高。局部差异图单独定画幅，按其明确尺寸交付。游戏按[全局美术设定流程](game-art-direction.md#stage-4-art-flow)，有界面 App 按[代表页草图与角色设定](../../app-workflow-control/references/stage4-style-review.md#app-style-sketches)出三张草图并修订，选稿后按[美术设定集](../../app-workflow-control/references/art-direction.md)依次制作专项图、适用的公共 UI 规范图和完整画面合成稿。

阶段 2 的[游戏视角示意图](../../app-workflow-control/references/game-camera.md)也遵循下文的文案、委派与原图保存要求。对比时始终复用同一场景、任务和画面比例，按候选改变观察方式。把主图及必要的遮挡、缩放、切换对照图写入视角清单，随 `game-camera` 送审。此处无需阶段 4 的风格决定或出图请求。阶段 4 与 V2 出图时读取已确认视角，保持构图和交互尺度一致。

## 工坊卡片生成与回填

把请求的 `promptInstructions` 落实到实际提示词。无论使用本机 Codex、宿主工具还是交付提示词，都先按[生图文案约束](style-and-production.md#生图文案约束)确定图形表达和必要文字。游戏、应用和设备界面稿必须准备 `generationInputs` 并运行校验，其他稿件按需使用。保留准备器输出的完整文案约束段。实际生图和编辑遵守宿主委派规则，任务包一并附上已确认的风格和任务清单。

在工坊阶段预览的「生成图片」区，对已符合出稿门禁的游戏风格草图、App 代表稿、V2 状态效果稿或 V2 直接生图素材，点击对应条目生成。处理时先用 `read_workshop`（`query` 传 `read_workshop_image_request`，请求参数平铺）读取当前目标、制作路线、冻结依据及上一版路径。阶段 4 的游戏草图和 App 代表页先统一构思，再分别生成。无论先点哪张，都复用同一风格确认记录对应的 A、B、C 构思。单图只传该稿的画面描述，按各自目标保存和回填。返修时沿用所选图的编号和用户反馈，保留其他稿。V2 使用正式单图约定的参考图、区域、尺寸及实际生成记录。

V2.1 按[视觉生产合同](../../app-workflow-control/references/visual-target.md)选取 V1 代表状态，从 `target.styleBaselineRef` 提取全局风格、配色与角色规范。使用实际关卡配置、空间比例、目标视口和安全区，呈现全部可见元素。全局场景图或代表页不得作为模块构图输入。已有草图可补充约束，不能代替完整高保真主稿。V2.2 从本轮已确认的完整稿推理布局。

每轮把新图片保存到包含请求 ID 的文件，核对实际产物后用 `record_workshop_image` 回填。若 `target.controlSpecs` 非空，在同一任务 JSON 登记原图 `imageRef.path`、`imageRef.sha256`、实际 `prompt` 和 `observedVisibleText`，用 `generationTaskPath` 传任务的项目相对路径。回填核对简报中的当态控件，不能替代正式交稿或人工验收。失败时登记真实原因。卡片自动更新，用户可在同一项重新生成，上一版在新图通过文件校验前继续可见。未绑定项目聊天的独立面板可以从卡片复制请求到项目聊天。

第 4 阶段回填后按原有流程登记人工选择。正式二维模块在 V2.1 将主稿和必要差异稿放入同一张 `formal-design` 卡，暂停并等待用户确认。未确认过的旧稿须补审。收到反馈先评估影响，更新受影响的稿件后重新整卡送审。原样复用已确认稿免重审。确认后连续完成拆解、生产和 V3 实现验证，V4 由用户对照三图验收。正式导入、截图和帧序列沿用各自工作流。[阶段 8 发布图片](../../app-workflow-control/references/platform-release-review.md)在所选平台的材料项中发起和回填。

阶段 4 在调用生图之前，先完成[风格方案审阅](../../app-workflow-control/references/stage4-style-review.md)并执行 `check-global-visual-draft`。没有参考图时按项目文档确认的风格方案写文生图提示词。制作专项设定时，以选中草图原图为依据，逐图说明要核对的特征。有 UI 时按同一整体风格、场景、任务状态、数据、视口和功能独立生成三种带代表控件的界面。专项卡不制作公共控件和图标板。用户批准专项并明确选定 UI 后，按[公共 UI 规范](../../app-workflow-control/references/global-ui-standards.md)实际读取已选 UI 原图，用作主参考，并传入整体风格原图。把九类可见特征和功能状态写进逐项实际提示词，记录输入图用途、顺序、版本、原文及对应输出。缺少原图、来源失效或工具无法携带必要附件时，暂停相关出图，不用风格名代替。合成时传入适用的已选原图与已批准规范图，保留对应关系和实际生成记录。角色风格示范只说明共用的造型与比例。正式角色默认留在阶段 5 V2.0 制作，只为已确认的核心 IP、加载等提前需求单独制作相应角色。

V2 出稿前[核对四个问题](../../app-creator-workflow/references/workflow.md#v2-design-brief)。V2.3 按[逐件参考编辑](../../app-workflow-control/references/visual-target.md#v23-独立素材)读取同一份已确认主稿和各自目标，逐项传入任务 `references` 的真实附件，完整保留 `editPrompt` 中的保留、移除和补全指令。另附全局规范、正式尺寸、透明要求、材质、光照和状态。直接生图回填使用 `generationTaskPath`，保留有序 `referenceRefs` 和原件。多个制图任务可并行，禁止仅凭文字重新设计。复用时核对原始来源与当前规格。

图片路线以项目和技术栈为作用域，在首次适用的 `app-workflow init` 时冻结。视觉项目的 PROJECT、首次创建的独立图片工作项，或明确携带路线选项的 FOUNDATION 可建立记录。选择保存在 `.workflow-control/image-routes/<项目和技术栈标识>.json`，相关工作项通过 `imageRoutesRef: {path, sha256}` 绑定，其中 `designImageMethod` 是设计稿生成方式，`formalImageMethod` 是正式 2D 单图的生产策略，默认在 V2 [按素材选型](../../app-domain-toolkit/references/svg-single-image-reconstruction.md)，已冻结统一路线的项目继续沿用。后续工作项继承该记录，不再接受路线选项或重复预检。纯 3D、直接设计和非视觉工作项没有图片任务时可不触发图片路线初始化。

设计稿默认使用 `codex`，控制器在初始化时调用下方脚本的 `-CheckOnly` 预检。显式使用 `--design-image-method codex` 也执行预检。预检未通过时返回 `DESIGN_IMAGE_METHOD_REQUIRED`，不创建工作项；说明原因并由用户选择 `host-tool` 或 `prompt-handoff`，通过 `--design-image-method` 登记后重新初始化。冻结后第 4 阶段、V2 和局部改稿沿工作项记录执行。

| 冻结值 | 执行与交付 |
| --- | --- |
| `codex` | 在已登录 Codex 订阅的 Windows 用户会话中，用下方脚本为每张图启动一次独立任务。 |
| `host-tool` | 核对宿主支持实际附件、生成或编辑和可回收的原图。按项目的工具与委派规则执行，收图后按同一工作流路径落盘。 |
| `prompt-handoff` | 提供每张图的完整提示词、参考附件、目标画幅和预期工作流路径。记录待回传，收到可解码原图后按实际来源登记，并按原流程送审。 |

所用工具提供尺寸、背景或格式参数时，通过相应参数设置。画面需要的横竖构图、边缘留白和主体隔离仍可用提示词表达。工具仅接受文本时，把所需输出条件写清楚；正式交付仍按实际解码结果核对尺寸、格式和透明度。适用的生成记录仍按[生成前约束](style-and-production.md#生成前约束)登记。

已冻结工具出现额度、权限或执行失败时，说明具体原因及待交付图，记录受阻并按同一路线恢复执行。第 4 阶段的候选落盘后提交选稿。V2.1 核对已确认的设计稿后，素材生产使用当前组的实际来源。原样复用已确认稿按复用合同处理。Figma 直接设计、3D 世界本体及非视觉工作项沿各自路线执行。

## 工作流存放位置

开始生图前按[工作流输出文件规范](../../app-creator-workflow/references/output-files.md#输出分类与唯一位置)确认写入范围、当前栈的原生目录、工作项、阶段、候选及版本。把该图实际要求的 PNG 完整路径传给 `-OutputPath`。已有工作项或控制器提供的路径优先。没有原生固定位置或项目映射的未送审候选才使用 `output/candidates/<workItemId>/<unit-or-stage>/<candidateId>/`。审阅图、确认图、制作源和运行资源使用各自的既有位置与流程。确认或者正式引用应以工作流目录中的实际原图为准。

## 本机 Codex 命令

需要 Windows、PowerShell 7.2+、可运行 `exec --ephemeral --json` 的 Codex CLI 和当前 Windows 用户的 ChatGPT 订阅登录。`-CodexPath` 可以指定要用的 `codex.exe`，省略时从当前 PATH 查找。先在脚本实际运行的用户会话中做预检。

```powershell
pwsh.exe -NoProfile -File <脚本的绝对路径> -CheckOnly
```

调用时用 `-Prompt` 直接传入完整提示词，无需单独创建提示词文件。下例为界面稿，`$taskPath` 指向通过 `generation-prompt.mjs --task` 校验的同一份任务 JSON，缺失时先补齐。只有未使用结构化输入的非界面稿可省略 `GenerationTaskPath`。输出使用当前任务的真实路径。在 PowerShell 会话中直接调用脚本可向 `-ReferencePath` 传多个文件，顺序与提示词中的编号一致。纯文生图可省略 `-ReferencePath`。

```powershell
$arguments = @{
    Prompt = $promptText
    GenerationTaskPath = $taskPath
    OutputPath = $workflowOutputPath
    ReferencePath = $referenceFiles
}
& $imagegenScript @arguments
```

脚本显式使用当前 Windows 用户的 Codex 登录，仅在子进程移除 API Key 和替代端点环境变量。提示词按 UTF-8 发送，随后关闭输入。每次使用用户配置目录之外的独立任务工作区和临时目录，统一设置子进程的 `TEMP`、`TMP`、`TMPDIR`，在 Windows 工作区沙箱下运行。脚本回收本次生成的 PNG，验证格式和像素尺寸，再由调用端将原图复制到 `-OutputPath`。图片和同目录的 `<PNG 文件名>.request.json` 请求记录均拒绝覆盖。记录包含实际发送给 Codex 的完整请求、按顺序提交的参考附件原路径及摘要、图像身份、会话和生成器版本。最终一行 JSON 只提供图像身份、会话、请求记录路径及其 SHA-256。请求记录仅证明提交给 Codex 的内容。

CLI 返回的提交记录用于追踪请求。合同需要核对生图工具实际收到的提示词或参考附件时，使用能读出这两项的宿主工具结果，或 Codex App Server 的生图完成事件，再按对应合同登记。此命令按当前会话 ID 在 Codex 内置工具的缓存目录定位原图。候选无图、图数异常或超时都应报告失败，按合同提供真实原图后再推进。 [Codex 非交互模式](https://learn.chatgpt.com/docs/non-interactive-mode) · [App Server 生图事件](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/app-server-protocol/schema/typescript/ImageGenerationItem.ts)

## 任务结束与资源释放

每张图使用一次非持久会话，无常驻服务。子进程完成后释放进程和 I/O 句柄，超时或中止时结束本次进程树。完成或失败都清理本次任务目录。请求记录与正式原图均写入后，按当前会话身份清理本次已交付的 Codex 缓存副本。请求记录写入后若原图交付失败，脚本报告记录路径和会话 ID 并保留缓存原图，可据此恢复原图并核对记录中的 SHA-256。其他尚未成功归档的共享缓存原图也可按会话 ID 恢复。当前宿主执行也应在交付后关闭本次独占的工具会话或句柄，保留正式图稿和工作流要求的来源证据。已经发起的生图按订阅规则计入使用量。 [Codex 生图用量](https://learn.chatgpt.com/docs/image-generation#generate-or-edit-an-image)
