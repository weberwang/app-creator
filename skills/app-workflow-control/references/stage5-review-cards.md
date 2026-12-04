# 阶段 5 工坊审阅卡片

阶段 5 每一份需要用户选稿、确认或要求修改的交付物，都从「App 制作工坊」在 Codex 对话里展示。按既有工作流划分审阅范围，同一范围内可切换条目。布局草图、正式稿、拆解图、布局图、素材、运行截图和文字方案都保留可复核的原始工件，审阅入口统一使用插件卡片。

| 阶段 | 交付物 | 卡片工具 |
| --- | --- | --- |
| V1 | [数据实体、属性和本轮最终确认](../../app-creator-workflow/references/module-entity-review.md) | 用 `list_v1_entities` 读取状态，再为模块调用一次 `show_v1_entity`，卡片内用标签页展示全部实体 |
| V1 | 模块方案、多状态显示需求及适用白模 | `show_stage5_review`，类型 `module-plan`、`display-requirements`、`blockout` |
| V2 | 正式出稿前的多状态布局草图，单状态只登记 | `show_v2_sketch_review` |
| V2 | 正式效果图、Figma 候选和适用的场景方向稿 | `show_stage5_review`，类型 `formal-design` |
| V3 | 第一次审阅，调整或删除编号拆解项 | `show_v3_decomposition_review`，类型 `decomposition` |
| V3 | 第二次审阅，调整布局树、相对停靠和尺寸 | `show_v3_layout_review`，类型 `layout` |
| V4 | 本批每张正式图片与每个正式 3D 模型 | `show_v4_asset_review`，类型 `asset-review` |
| V4 | 单个帧动画的预览、选帧、编辑、导出和确认 | `show_v4_frame_animation_review`，类型 `frame-animation` |
| V4 | 实际导入、试装与接入效果 | `show_stage5_review`，类型 `integration-review` |
| V5 | 正式模块的运行画面、状态与功能验收 | `show_stage5_review`，类型 `runtime-acceptance` |

V3 拆解图与布局图分两张卡依次审阅。适用的原生交接与补充样本随所对应的卡片一并提交。对已有确认且无变化的范围，按原合同继续复用。Figma 节点、模型、录屏等需要专用工具查看的来源仍以真实工件及其上下文交付，在卡片中呈现对应截图、关键帧和检查点，并关联源工件。控制器的工程检查、运行证据、正式人工验收和尚未决定的事项各自记录。

V1 按[送审前去重与增量确认](../../app-creator-workflow/references/workflow.md#v1-review-deduplication)整理送审清单。模块方案和显示需求卡片的 `items` 只列本次待确认事项，附带理解变化所需的上下文，`artifacts` 关联当前完整方案和适用的原决定。没有待确认差异时沿用有效确认。

工坊各阶段的并列审阅项在同一张卡片内用横向滚动标签组织。切换标签后可分别保存修改说明、标记删除或撤销该项已保存操作，最后统一提交卡片。修改和删除先保存为本轮待回写的意见，执行者按已有合同调整工件并送审新版本。未保存草稿应先保存或取消。单项审阅沿用整卡操作。父子布局保留树结构，帧序列保留时间轴。

## 提交清单

通用与专用展示工具均接收 `workItemPath` 和 `manifestPath`，两者都是项目相对路径。宿主工作目录与项目不同，使用 `projectPath` 指定用户授权的项目绝对路径。清单为 JSON，身份字段与当前工作项和视觉阶段相符。一张卡片使用一个 `reviewId`，同一审阅范围修订后沿用该 ID。整组审阅用 `mode: "all"`，互斥候选选稿用 `mode: "select-one"`。

| 字段 | 内容 |
| --- | --- |
| `schemaVersion` | `"1.0"` |
| `workItemId`、`stage`、`kind`、`reviewId` | 当前工作项 ID、V1–V5、上表类型及本轮审阅范围的稳定 ID |
| `title`、`mode` | 用户看到的审阅标题及审阅方式 |
| `items` | 按审阅顺序填写 `{id,title,description?,image?,artifacts?}`，每行对应一个状态、候选或需审阅的交付物 |
| `image` | `{path,sha256}`，绑定实际的 PNG、JPEG、WebP 或 GIF |
| `artifacts` | `{path,sha256}` 数组，绑定相应的真实方案、正式设计源、节点、决策、采集报告或运行证据 |

填写清单前计算实际文件的 SHA-256，使用 64 位小写十六进制，项目路径使用 `/`。多状态草图各列一项，可使用文字说明、线框预览图或实际原型截图。透过审阅缩放查看图片时，画布、审阅缩放与正式尺寸的关系仍按交付规范记录。大图可另提供从实际工件生成的预览，同时在 `artifacts` 绑定原文件；卡片说明中标明预览用途。

需要检查运行录屏时，可在对应卡片呈现基于实际录屏的 GIF 和关键帧，关联原始录屏。需要原始声音或实时交互时，关联正式宿主及对应记录，在卡片登记对应范围的验收决定。

## V3 第一次审阅 · 拆解

使用 `mode: "all"`，在 `items` 的首个图片条目放实际编号拆解图并关联本批拆解事实。填 `v3.elements`，每项为 `{id,number,title,description?,bounds?}`。稳定 `id` 使用拆解元素标识，`number` 使用图上的编号字符串。提供区域时也填 `v3.canvas: {width,height}`；`bounds: {x,y,width,height}` 按画布左上原点的逻辑像素填写。

用户按图号选中拆解项，可修改说明和适用的范围，也可删除该项。回读卡片决定的 `changes`，按 `id` 将 `edit` 或 `delete` 应用到本批拆解事实；空说明表示移除该字段。核对关联子项、引用和编号后生成新图并重新展示。删除操作随卡片提交记录，不直接删除工作区文件。确认本批实际拆解后才制作并送审布局。

全部拆解项都移除时，在新版本以空 `elements` 和 `noElementsReason` 说明实际范围。用户确认后，布局卡片用同一范围的空节点清单呈现实际画布。

<a id="v3-layout-review"></a>

## V3 第二次审阅 · 布局

用 `mode: "all"`，在 `items` 的首个图片条目放本批实际布局图并关联布局节点、决策和上游参考。每个审阅范围的两张卡共用同一个 `reviewId`。填 `v3.canvas` 及 `v3.decompositionReview: {path,sha256}`，后者指向本 Work Item 同一范围已通过专用卡片确认的拆解清单。任何拆解清单或其有效确认变化后，须核对并重新送审布局。

从实际布局节点填 `v3.nodes`。每个节点提供 `id`、`title`、`parentId` 和下表属性。节点与已确认的拆解元素按 `id` 一一对应，包含适用的结构容器，`parentId: null` 表示以画布为父级。卡片中拖放可调整父子关系，也可直接选择新父级。标注图保留供前后对照，布局预览随草稿编辑更新。

| 属性 | 含义 |
| --- | --- |
| `anchorMin`、`anchorMax` | 父级中的归一化锚点，按 `[x,y]`，左下为 `[0,0]`。两端重合时固定停靠，分离时随父级拉伸。 |
| `pivot` | 节点自身的归一化枢轴，坐标同样从左下起算。 |
| `anchoredPosition` | 枢轴相对锚点参照的位置偏移，X 向右、Y 向上。 |
| `sizeDelta` | 每轴的实际尺寸减去父级尺寸乘以该轴锚点跨度。两端重合时直接表示固定宽或高，分离时表示拉伸尺寸的偏移。 |

布局属性参照 [Unity RectTransform](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/RectTransform.html)。生成初始卡片时将技术栈的实际坐标、父容器和尺寸转换为上述参数。用户提交后，读取 `changes` 的完整节点参数，更新实际布局决策和技术栈的等价布局属性，再生成标注与清单。若改动也改变了已确认的上游拆解事实，先重审受影响的拆解范围。卡片在用户确认新版本后登记确认，同批生成物仍依本栈门禁校验。

<a id="v4-asset-review"></a>

## V4 正式图片与模型

以 `asset-review` 分批覆盖本轮所有正式生成的图片和 3D 模型。每个实际资产对应一个 `items` 条目。图片的 `image: {path,sha256}` 指向正式原图，卡片从原图读取像素宽高。大图可另填 `imagePreview: {path,sha256}` 指向同一原图的缩小预览。

模型以 `model: {path,sha256}` 关联可在卡片旋转与缩放的自包含 GLB 2.0。正式输出是 FBX、OBJ、引擎原生文件或依赖专用压缩解码器时，把原件登记在同项 `artifacts`，从该原件导出嵌入几何和贴图的普通 GLB 作为预览。对预览体积较大的模型，可按实际输出制作轻量预览，并关联真实原件。确认前逐项浏览本批所有适用资产。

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
