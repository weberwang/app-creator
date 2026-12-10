# 工坊审阅卡片

需要用户选稿、确认或要求修改的交付物，使用「App 制作工坊」对应的 `show_*` 工具送审。插件根据发起审阅的客户端展示卡片。按项目、阶段、审阅对象或分组、卡片、条目组织。布局草图、正式稿、拆解图、布局图、素材、运行截图和文字方案都关联可复核的原始工件。

独立审阅卡可直接在 Codex 内编辑审阅意见和统一确认。各卡继续检查所需选择、草稿或交付物。确认保存到原项目后，卡片会通知当前聊天继续。通知失败时，可在卡片内重试交接。项目总览用于浏览阶段结果，重置操作仍在工坊编辑器中核对范围并确认。

全局流程的八个阶段共用阶段标题、状态、审阅结论和结果预览。阶段 5 默认按工作项罗列当前 V 节点及待审、退回或阻塞事项，点开工作项后再读取该节点的产物和历史结果。打开待审卡会重新核对当前节点和原审阅材料，再进入原卡的编辑与提交流程。阅览和打开时只用已有工作项与审阅数据，在内存中组织结果。阶段 8 继续展示已定义平台及其准备状态。

Codex 卡片和本机工坊编辑器共用附件输入与交接状态。「添加附件」只显示在可输入修改意见的文本框旁，选项、数值、下拉菜单和本机配置字段不显示附件入口。每次最多 20 个、合计不超过 10 MiB，文件随明确的操作发送。交接使用 MCP Apps 的图片或嵌入资源内容；只有原对话实际能打开文件时，才记录附件验收通过。

普通审阅卡在材料和修改说明下统一展示当前状态与主操作。交接中提示正在发送，失败后提供重试，状态未知时只提供查询。浏览候选标签不会改变已选结果，选稿入口放在候选标题旁。V3 拆解初始以完整设计稿和对应编号为检查范围，可切换原始尺寸查看细节。

| 阶段 | 交付物 | 卡片工具 |
| --- | --- | --- |
| 1–3 | 立项构想及适用关键决定、游戏盈利模式和核心循环、非游戏需求与验收、技术方案 | [阶段 1–3 审阅](game-project-stages.md) |
| 4 | 全局数据实体及属性 | [阶段 4 全局数据实体](foundation-data.md)，有实体时用 `show_stage4_global_entities` 展示并统一确认 |
| 4 | 游戏或 App 全局风格与配色 | [阶段 4 风格审阅](stage4-style-review.md) |
| 4 | 正式代表稿、App 代表页或三维空间方向 | `show_workflow_evidence_review`，`stage: "4"`，`kind: "global-visual-baseline"` |
| 4 | 正式工程设置和公共能力回读 | `show_workflow_evidence_review`，`stage: "4"`，`kind: "foundation-review"` |
| V1 | [数据实体、属性和本轮最终确认](../../app-creator-workflow/references/module-entity-review.md) | 用 `list_v1_entities` 读取状态，再为模块调用一次 `show_v1_entity`，卡片内用标签页展示全部实体 |
| V1 | 模块方案及适用的[技术取舍](../../app-creator-workflow/references/workflow.md#v1-module-technical-plan)、多状态显示需求、白模 | `show_stage5_review`，类型 `module-plan`、`display-requirements`、`blockout` |
| V2 | 正式出稿前的布局草图和参考，多状态完成草图确认，单状态可使用本地参考继续 | `show_v2_sketch_review` |
| V2 | 正式效果图、Figma 候选和适用的场景方向稿 | `show_stage5_review`，类型 `formal-design` |
| V3 | 第一次审阅，调整或删除编号拆解项 | `show_v3_decomposition_review`，类型 `decomposition` |
| V3 | 第二次审阅，按设计稿编号调整父级、相对停靠和尺寸 | `show_v3_layout_review`，类型 `layout` |
| V3 | Figma 原生结构交接、纯三维场景的模型与空间规格 | `show_stage5_review`，类型 `native-handoff`，关联当前实际交接文件 |
| V4 | 本批每张正式图片与每个正式 3D 模型 | `show_v4_asset_review`，类型 `asset-review` |
| V4 | Meshy 原始低模、Blender 低模与 UV、PBR 与法线贴图 | [Meshy 三步审阅](#meshy-production-reviews)，依次用三张 `asset-review` 卡 |
| V4 | 单个帧动画的预览、选帧、编辑、导出和确认 | `show_v4_frame_animation_review`，类型 `frame-animation` |
| V4 | 实际导入、试装与接入效果 | `show_stage5_review`，类型 `integration-review` |
| V5 | 正式模块的运行画面、状态与功能验收 | `show_stage5_review`，类型 `runtime-acceptance` |
| 6 | 跨模块集成批次、流程回归和实际接入证据 | `show_workflow_evidence_review`，`stage: "6"`，`kind: "cross-module-review"` |
| 7 | 当前验收候选、需求结果、人工体验和未验证事项 | `show_workflow_evidence_review`，`stage: "7"`，`kind: "final-acceptance"` |
| 8 | 真实本地平台构建候选及构建证据 | `show_workflow_evidence_review`，`stage: "8"`，`kind: "release-candidate"` |

## Codex 卡片交接与下一审阅

1. 收到工坊交接后调用 `claim_workshop_continuation` 领取请求，读回实际决定或任务依据。按现有阶段门禁执行工作，修改意见处理后重新送审受影响的节点。非游戏立项、需求和技术方案确认用 `advance_workshop_project_review` 登记，游戏仍用 `game-stage`。
2. 调用对应 `show_*` 工具时传 `previousReview: {workItemPath, requestId, claimId}`，其中 `workItemPath` 指原卡工作项，展示工具自身的 `workItemPath` 指本次待审对象。下一卡登记后，初始化回执会更新原卡状态。普通平台准备操作回填后，用 `show_app_workshop` 打开该平台的执行结果；构建导出用专门的候选卡。
3. 需要等待用户输入或工程门禁时，用 `record_workshop_continuation` 的 `status: "blocked"` 登记实际缺项。到达本轮终点后，先由现有控制器记录真实完成，再登记 `status: "completed"`。相同请求使用已有领取凭据恢复，按已存在的产物与决定续作。

V4 资产卡的纯文字退回直接发送卡片标题、用户原文和「完成修改并重新送审」。Codex 按当前候选返修到同一审阅节点，无需等待 `requestId` 或读取另建的意见文件。正式通过、选稿、结构化意见和图集确认使用对应门禁所需的决定。

正式交接的聊天显示审阅结论和 `requestId`。领取后由工具读回既有决定或待执行请求。账本只保存跨进程所需的路由参数和收件状态，禁止保存对话正文、工具指令和意见副本；结束时清除执行参数，防重状态保留 7 天。见[工坊落盘规则](persistence.md)。

## Orca 聊天审阅

在本机 Orca 聊天启用 `app-creator-workshop-orca` 原生服务，再用同一服务完成展示、打开和决定回读。完整审阅在原工作区右侧的「App 制作工坊」插件面板中进行。用户确认后，工坊先保存决定，再向原 Orca 聊天提交继续请求。聊天正在运行时，请求进入原聊天队列。

1. 从当前 Orca 聊天的 shell 读取 `ORCA_AGENT_SESSION_ID`，在 PowerShell 中用 `$env:ORCA_AGENT_SESSION_ID`。共享 MCP 进程服务多个聊天，会话身份以当前 shell 为准。
2. 调用对应 `show_*` 工具，将该值传给 `orcaSessionId`，并按工具参数传入原项目的绝对 `projectPath` 或已有链接令牌。同一次调用会校验工作区、将卡片加入右侧面板并请求打开。若面板未打开、当前显示其他工作区或已有卡片正在编辑，从原工作区右侧「App 制作工坊」的「选择审阅」进入对应卡片。
3. 等待用户操作。收到交接消息后，使用原阶段的 `read_*` 工具读回决定，再按流程处理。若卡片报告通知失败，用户可在卡片内重试交接。若 Orca 无法确认发送结果，回到原聊天核对。更新插件、重启 MCP 或在 Orca 执行 `/clear` 后，从原工作区重新发起审阅。

V3 拆解图与布局图分两张卡依次审阅。适用的原生交接与补充样本随所对应的卡片一并提交。对已有确认且无变化的范围，按原合同继续复用。Figma 节点、模型、录屏等需要专用工具查看的来源仍以真实工件及其上下文交付，在卡片中呈现对应截图、关键帧和检查点，并关联源工件。控制器的工程检查、运行证据、正式人工验收和尚未决定的事项各自记录。

V1 按[送审前去重与增量确认](../../app-creator-workflow/references/workflow.md#v1-review-deduplication)整理送审清单。模块方案和显示需求卡片的 `items` 只列本次待确认事项，附带理解变化所需的上下文，`artifacts` 关联当前完整方案和适用的原决定。没有待确认差异时沿用有效确认。

常规技术约定随 `module-plan` 确认。需要用户决定的技术取舍，在同一张卡集中列为审阅项。每项用稳定 ID，说明适用范围、可行选项、拟确认的推荐方案、对后续交付的影响及验收方式。多个并列取舍用 `mode: "all"`，整批批准确认卡上明确展示的方案，用户可逐项保存其他选择或修改意见。用 `read_stage5_review` 读取实际结果并回写方案及决定引用，有修改时仅将受影响项再次送审。共用方案由负责方送审，各消费者引用结果并提交自身差异。

多个同级分组用横向可滚动标签，标签下多项内容用网格，单项直接展示。Markdown 方案以渲染后的正文展示，修改说明框位于方案下方。网格项可独立编辑、标记删除或撤销，父子布局保留树结构，帧序列保留时间轴。点卡底的「确认」后，有修改说明或逐项操作时进入修改流程，否则确认方案并按适用门禁继续。整卡保存成功后自动通知当前 Codex 对话，交接失败可用同一按钮重试。

## 提交清单

通用与专用展示工具均接收 `workItemPath` 和 `manifestPath`，两者都是项目相对路径。宿主工作目录与项目不同，使用 `projectPath` 指定用户授权的项目绝对路径。清单为 JSON，身份字段与当前工作项和视觉阶段相符。一张卡片使用一个 `reviewId`，同一审阅范围修订后沿用该 ID。整组审阅用 `mode: "all"`，互斥候选选稿用 `mode: "select-one"`。

| 字段 | 内容 |
| --- | --- |
| `schemaVersion` | `"1.0"` |
| `workItemId`、`stage`、`kind`、`reviewId` | 当前工作项 ID、上表阶段及类型、本轮审阅范围的稳定 ID |
| `title`、`mode` | 用户看到的审阅标题及审阅方式 |
| `items` | 按审阅顺序填写 `{id,title,description?,image?,artifacts?,children?}`。可将流程或验收类别设为分组，在 `children` 记录网格子项 `{id,title,description?,artifacts?}`，整张卡各项 ID 唯一 |
| `image` | `{path,sha256}`，绑定实际的 PNG、JPEG、WebP 或 GIF |
| `artifacts` | `{path,sha256}` 数组，绑定相应的真实方案、正式设计源、节点、决策、采集报告或运行证据 |

填写清单前计算实际文件的 SHA-256，使用 64 位小写十六进制，项目路径使用 `/`。多状态草图各列一项，可使用文字说明、线框预览图或实际原型截图。透过审阅缩放查看图片时，画布、审阅缩放与正式尺寸的关系仍按交付规范记录。大图可另提供从实际工件生成的预览，同时在 `artifacts` 绑定原文件；卡片说明中标明预览用途。

阶段 4、6、7 的证据卡仅在对应 FOUNDATION 或 INTEGRATION 工作项进入验证或通过时展示，使用 `mode: "all"`。核对正式工程记录或运行证据后制作清单，确认后用 `read_workflow_evidence_review` 读取决定。卡片确认供人工审阅记录使用，控制器仍核对原有工程证据和放行条件。

阶段 4 正式全局基线可在方案和实施期间审阅。互斥候选用 `select-one`，单一方向或成套资料可用 `all`。将人工决定绑定到实际代表稿、代表页或空间方向，再按原有全局基线合同冻结。阶段 8 候选卡在 RELEASE 工程验证或通过后展示，填 `platformCandidate: {platformId,requestId,mode}`，并在审阅工件中引用该导出的实际候选及构建证据。

需要检查运行录屏时，可在对应卡片呈现基于实际录屏的 GIF 和关键帧，关联原始录屏。需要原始声音或实时交互时，关联正式宿主及对应记录，在卡片登记对应范围的验收决定。

## V3 第一次审阅 · 拆解

使用 `mode: "all"`，在 `items` 中只以 `approved-v2-source` 关联已确认的设计原图。填 `v3.elements`，每项为 `{id,number,title,description?,bounds}`。稳定 `id` 使用拆解元素标识。用 `v3.canvas: {width,height}` 记录原图坐标基准，`bounds: {x,y,width,height}` 按画布左上原点的逻辑像素填写。卡片将可点击编号和选中框叠到原图的对应位置，随图片缩放。

点击图上编号打开该项弹窗，可修改说明和区域，也可标记删除或撤销。回读卡片决定的 `changes`，按 `id` 将 `edit` 或 `delete` 应用到本批拆解事实，空说明表示移除该字段。核对关联子项、引用和编号后更新原图标注数据并重新展示。删除操作随卡片提交记录。确认本批实际拆解后才制作并送审布局。

全部拆解项都移除时，在新版本以空 `elements` 和 `noElementsReason` 说明实际范围。用户确认后，布局卡片用同一范围的空节点清单呈现实际画布。

<a id="v3-layout-review"></a>

## V3 第二次审阅 · 布局

用 `mode: "all"`，在 `items` 的首个图片条目放本批实际布局图并关联布局节点、决策和上游参考。每个审阅范围的两张卡共用同一个 `reviewId`。填 `v3.canvas` 及 `v3.decompositionReview: {path,sha256}`，后者指向本 Work Item 同一范围已通过专用卡片确认的拆解清单。任何拆解清单或其有效确认变化后，须核对并重新送审布局。

从实际布局节点填 `v3.nodes`。每个节点提供 `id`、`title`、`parentId` 和下表属性。节点与已确认的拆解元素按 `id` 一一对应，包含适用的结构容器，`parentId: null` 表示以画布为父级。点击左侧已确认设计稿上的编号，在右侧属性面板选择父级并编辑变换。缺少图上编号时，可用左侧的节点选择器切换。

| 属性 | 含义 |
| --- | --- |
| `anchorMin`、`anchorMax` | 父级中的归一化锚点，按 `[x,y]`，左下为 `[0,0]`。两端重合时固定停靠，分离时随父级拉伸。 |
| `pivot` | 节点自身的归一化枢轴，坐标同样从左下起算。 |
| `anchoredPosition` | 枢轴相对锚点参照的位置偏移，X 向右、Y 向上。 |
| `sizeDelta` | 每轴的实际尺寸减去父级尺寸乘以该轴锚点跨度。两端重合时直接表示固定宽或高，分离时表示拉伸尺寸的偏移。 |
| `anchoredPositionZ` | 相对父级的局部 Z 偏移，默认 `0`。 |
| `localEulerAngles` | 局部 X／Y／Z 旋转，角度制，默认 `[0,0,0]`。 |
| `localScale` | 局部 X／Y／Z 缩放倍率，默认 `[1,1,1]`。 |

各技术栈共用参照 [Unity RectTransform](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/RectTransform.html) 的编辑器，默认两端锚点与枢轴均为中心 `[0.5,0.5]`。每轴根据锚点是否拉伸，显示位置和尺寸或两侧边距。生成初始卡片时将项目的实际坐标、父容器和尺寸转换为上述参数。用户提交后，读取 `changes` 的完整节点参数，按工作项指定的技术栈映射到原生布局；项目使用二维布局时，在交接中写明不适用的三维属性及处理方式。若改动也改变了已确认的上游拆解事实，先重审受影响的拆解范围。卡片在用户确认新版本后登记确认，同批生成物依本栈门禁校验。

<a id="v4-asset-review"></a>

## V4 正式图片与模型

以 `asset-review` 分批覆盖本轮所有正式生成的图片和 3D 模型。每个实际资产对应一个 `items` 条目。图片的 `image: {path,sha256}` 指向正式原图，卡片从原图读取像素宽高。大图可另填 `imagePreview: {path,sha256}` 指向同一原图的缩小预览。

模型以 `model: {path,sha256}` 关联可在卡片旋转与缩放的自包含 GLB 2.0。正式输出是 FBX、OBJ、引擎原生文件或依赖专用压缩解码器时，把原件登记在同项 `artifacts`，从该原件导出嵌入几何和贴图的普通 GLB 作为预览。对预览体积较大的模型，可按实际输出制作轻量预览，并关联真实原件。确认前逐项浏览本批所有适用资产。

<a id="meshy-production-reviews"></a>

### Meshy 三步审阅

用当前 V4 工作项调用 `show_v4_asset_review`。每个资产或同批组团分别建立三份 `stage: "V4"`、`kind: "asset-review"`、`mode: "all"` 清单，沿用同一 `assetId`，每一步使用各自稳定的 `reviewId`，例如 `barrel-meshy-low-poly`、`barrel-blender-uv` 和 `barrel-pbr`。仅交付网格时，完成前两步的卡片。

| 顺序 | 审阅卡 | 工件与检查点 |
| --- | --- | --- |
| 1 | Meshy 原始低模 | 卡片展示由实际无贴图网格提供或导出的 GLB，关联原始网格、生成记录与实测三角面数。核对轮廓、比例、主要部件和面数预算。 |
| 2 | Blender 低模与 UV | 展示导出的无贴图低模和实际 UV 展开图。关联版本化 `.blend`、运行时导出文件、拓扑与 UV 检查记录。核对局部重拓扑、接缝、重叠、留白和材质槽。 |
| 3 | PBR 与法线贴图 | 展示贴回已确认低模的材质效果，以及实际基础色、粗糙度、金属度和切线空间法线图，恒定通道注明实际数值。按目标着色器附上其他适用通道，关联本地制作或 Meshy 重贴图的路线、材质源、贴图文件和已确认网格版本。核对材质分区、接缝、凹凸方向和通道约定。 |

每张卡确认后，用同一清单调用 `read_stage5_review`。只有读到当前工件的 `APPROVED` 才进入下一步或正式接入，同时保存 `decisionRef` 和 `userMessageRef`。下一张卡在 `artifacts` 关联上一步的已确认输出和 `decisionRef`，都使用实际路径及 SHA-256。退回时修改当前步并用原 `reviewId` 重审。上游输出改版时重审受影响的下游卡。卡片确认由用户完成，工具读回用于记录实际决定。

只有处于可审阅 V4 的正式工作项才能使用该入口。独立资产没有适用的工坊卡片入口时，将当前工件标为待审并报告缺口，保留原件供后续送审。

<a id="v4-frame-animation-review"></a>

## V4 帧动画专用卡片

每个动作使用独立的 `frame-animation` 清单和 `mode: "all"`。在 `animation` 填 `{sourceKind,source,target,sheet?}`。选 `sourceKind: "source"` 时，`source: {path,sha256}` 指向[帧序列来源清单](../../app-domain-toolkit/references/frame-atlas-editor.md)。选 `sourceKind: "report"` 时，指向原始图集的合格报告，可通过 `sheet: {path,sha256}` 绑定报告对应的实际图集。目标引擎与工作项一致，支持 `unity`、`cocos`、`phaser` 和 `threejs`。

用户可播放序列、选取参与导出的帧、拖动调整顺序，逐帧拖动或填写 X／Y 相对偏移。导出自动裁去全透明边缘，保留原画布偏移和锚点。Cocos 和 Three.js 可勾选旋转排版，适配器在运行时还原朝向。Phaser 和 Unity 保留原帧朝向。

卡片导出目录同时包含图集页、`animation.json`、可重新编辑的 `project.json`、`adapter/<目标引擎>/` 及 `export.json`。确认绑定当前导出和实际文件摘要。修改后重新导出并确认。接入游戏时，**把生产图集、运行时清单和本包的适配器一同纳入实际工程**，由适配器消费各帧的裁切、偏移和旋转信息。按目标栈检查正式入口加载、帧顺序和显示位置。

## 用户决定与现有门禁

点击确认或提交修改意见后，插件为当前清单与工件保存真实用户决定。调用 `read_stage5_review` 读取 `decision`、`userMessageRef`、`decisionRef` 和适用的 `selectedId`、`feedback`，按现有领域合同继续登记确认。确认依据使用卡片返回的 `userMessageRef`，按合同关联用户确认的实际目标及其摘要。修改工件或重新送审另一版本后等待新的决定。卡片记录和阶段合同各自保留真实文件路径和摘要。

- V2 选定实际稿件后，按目标类型补齐人工确认要求和选稿范围，登记 V2 目标确认。
- V3 拆解和布局的确认分别绑定实际图和同批技术 JSON。布局决定还绑定此前的拆解决定。带 `changes` 的决定作为返工依据，生成新工件并经用户确认后，按场景或显示层合同登记通过。
- V4 资源及接入确认只覆盖卡片中的同一批工件。独立的资产导入、许可和工程检查依照适用合同记录。
- V5 运行确认绑定用户实际查看的正式宿主证据，完整组合和正式运行的机器检查继续按本栈执行。

卡片的选择或确认只记录人工审阅结果。阶段推进、真机运行、付费和外部发布仍依各自的既有工作流授权和证据门。
