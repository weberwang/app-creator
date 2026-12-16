# 阶段 4 全局视觉方向审阅

基础工程首次制作全局视觉稿，或全局方向有实质变化时，先汇总可用的本地调研与美术参考。游戏由执行者结合项目题材与玩法推荐画法，交用户审阅。配色、光影和氛围留到三张草图探索，由用户选稿后确定。非游戏应用可以在卡片内选择视觉风格、任务承载方式和配色。正式确认前完成项目调研。

| 产品 | 风格轴 | 界面与任务轴 |
| --- | --- | --- |
| 游戏 | 按世界观、镜头和制作预算选画法，如像素、纸艺、风格化 3D。[游戏画法预设](../assets/game-style-presets.json) | 首卡结合玩法理解界面语境，不确认承载方式。 |
| 非游戏应用／设备界面 | 按品牌、信息密度和平台选视觉风格，如原生系统、编辑杂志、插画叙事。[非游戏视觉风格预设](../assets/app-style-presets.json) | 按用户任务选主要承载方式，如地图、编辑画布、表单、交易或设备控制。 |

非游戏的界面与任务轴使用[承载方式目录](../assets/stage4-presentation-presets.json)。确认的是代表稿的主要方式，项目中的次要场景和页面可以按实际任务在视觉 brief 中约定各自的表现。

游戏默认按本地资料形成方案直接送审。仅在需要用户选择参考来源时调用 `show_app_workshop`（`review: "stage4_style_review"`），传入 `workItemPath` 和适用的 `projectPath`，省略 `proposalPath`。等待用户选择按关键词搜索参考或按文档推理。按[参考来源选择](visual-reference-research.md#游戏风格方案生成前)处理 `stage4-style-source`，再按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)提交画法方案。将实际依据与推导结果写入调研清单，用题材、代表场景和核心操作说明画法与项目的关系。确认前不锁定配色、光照、情绪或界面承载方式，用户明确提出的限制仍须遵守。

## 提交风格方案

在当前阶段 4 的 `FOUNDATION` 工作项中保存 JSON 方案。写入 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack` 和下列推荐与理由。通过 `visualResearchRef: {path, sha256}` 引用实际调研清单。尚无清单时，可先展示预审；确认前须绑定完整清单。

- `recommendedId`、`reason` 记录主要画法或视觉风格及其项目依据。采用自定义方向时使用 `recommendedId: "custom"`，并在 `customDirection` 写入最多 2000 字的具体方案。游戏也可引用当前方案中已有的 `onlineStyles` 画法 ID。
- 非游戏以 `recommendedPresentationId`、`presentationReason` 记录承载方式 ID 及其理由，说明主要操作、信息和反馈由什么承载。游戏方案不需要这两个字段。
- 非游戏以 `recommendedPaletteId`、`paletteReason` 记录方案采用的色板及页面色、操作色或反馈色的用法。游戏方案不需要这两个字段，也不使用 `generatedPalettes` 或 `previewChoice`。

游戏调用 `show_app_workshop`（`review: "stage4_style_review"`），有界面的非游戏 App 调用 `show_app_workshop`（`review: "stage4_app_style_review"`）。传入项目相对路径 `workItemPath` 和 `proposalPath`，工具工作目录与项目不同时另传项目绝对路径 `projectPath`。方案说明以 Markdown 渲染。游戏卡片展示本版画法及理由，供用户直接确认或提交修改意见。游戏的 `selectedId` 为单个画法 ID。反馈由 Codex 写回方案并重新送审。非游戏卡片支持选择三项及填写自定义方向。

卡片的「已有调研与参考」显示已核实的条目及待补项。资料足够时可直接确认。收到「联网补充参考」发起的 `stage4-online-reference` 时，按[卡片按需联网](visual-reference-research.md)复核版本、补查并重开卡片。

## 更新配色

游戏在草图卡中按用户反馈调整对应草图的配色，最终以用户选中的实际稿件确定配色。

非游戏的每套色板用六个 `#RRGGBB` 值记录 `background`（页面或场景底色）、`surface`（面板底色）、`text`（正文）、`primary`（主要操作底色）、`onPrimary`（主要操作文字）、`accent`（强调色）。正文与两种底色、按钮文字与按钮底色各自至少满足 `4.5:1`。

非游戏用户点击「随机配色」时，使用 `read_stage4_app_style_review` 核对请求对应的项目、工作项、方案摘要、待审状态和选择。按品牌、任务和布局生成一套配色，添加到 `generatedPalettes`，绑定请求中的 `styleId`。若请求使用自定义方向，将本次填写的 `customDirection` 写回方案。保留原推荐，使用 `previewChoice` 定位当前风格、承载方式及新增配色，再用 `show_app_workshop`（`review: "stage4_app_style_review"`） 展示。

## 确认并出稿

用户确认后，插件自动通知当前对话继续，用同样的参数调用对应的 `read_stage4_style_review` 或 `read_stage4_app_style_review`。收到修改意见时，更新方案并重新展示。游戏将实际确认的画法和确认记录写入现有视觉 brief，配色、光影和氛围由草图选稿后确定。非游戏将实际确认的风格、承载方式、完整色值和确认记录写入现有视觉 brief。自定义方向以已确认的 `selectionDetails.customDirection` 为准。

制作全局风格草图、App 代表稿或预览前执行：

```powershell
node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" check-global-visual-draft --repo "<项目目录>" --work-item "<工作项路径>" --proposal "<风格方案路径>"
```

命令通过后，游戏以 `metadata.style` 为出稿依据，分别探索三张草图的配色、光影和氛围。非游戏以 `metadata.style`、`metadata.presentation` 和 `metadata.palette` 为实际出稿依据。自定义风格的 `metadata.style.description` 包含实际确认文字。出稿前结合调研与用户选择，在现有 brief 中记录[项目美术方向](../../app-asset-workflow/references/style-and-production.md#project-art-direction)，按[生成前约束](../../app-asset-workflow/references/style-and-production.md#生成前约束)取用本轮需要的视觉要求，给未确认的具体表现留出探索空间。方案、预设或参考图文件变化后重新确认。

游戏的方案卡、草图卡和角色设定卡均展示阶段 4 的三步进度。画法确认后，按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)结合项目自主构思三组明显不同的配色、光影与氛围，分别生成三张草图。使用 `show_app_workshop`（`review: "art_review"`） 打开[草图证据卡](stage5-review-cards.md#提交清单)提交原图供选稿和反馈。草图和角色图都允许直接填写意见，按反馈更新对应图页，并在原卡重新展示。适用角色设定时，代表稿确认后再送审全套角色图，按反馈更新同一组。修订时沿用各自的 `reviewId`。冻结时在视觉 brief 或风格规格引用确认后的代表稿、适用的角色设定图和人工决定。纯 3D 项目需要从工坊发起概念草图时，可在基础工程初始化时指定设计稿生图方式。

游戏以首批清单判断 `hasCharacters`。无新增视觉取舍时，在下列最后一张适用卡的清单顶层写 `"confirmVisualBaseline": true`，让用户明确确认图稿与全局视觉基线。

- 有首批角色时，在 `global-character-design` 卡绑定已选草图决定，完整展示首批角色。后续角色到所属批次再设计。
- 首批无角色时，在 `global-style-sketches` 卡选择一幅草图并定稿。此时 `hasCharacters` 必须为 `false`。

只有该卡通过且决定中含 `confirmVisualBaseline: true` 时，才可以直接在[加载设计](stage5-review-cards.md#loading-design)的 `baselineDecisionRef` 引用该卡的 `decisionRef`。仍按原合同冻结资料并核对选稿、原图和决定。没有合并确认或需要额外视觉决定时，单独送审 `global-visual-baseline`。加载显示和工程证据分别审阅。

工坊总览的阶段 4 默认展示当前代表稿。可展开「历史确认设计稿」逐张查看同一项目此前已确认且仍可验证的设计稿。

## 配色预设来源

目录记录游戏的 18 套预设和非游戏应用的 12 套预设及其各自的六类色值与适用场景。游戏草图按项目探索，预设仅供参考。色块和界面示意由插件本地渲染。[阶段 4 配色目录](../assets/stage4-palette-presets.json)

内置画法和配色可离线用于制定方案。非游戏卡片支持筛选预设，以及编辑或移除新增配色。

## 预设图片参考

目录采用常见的商店风格术语，并补充便于选型的绘画媒介和 3D 表现方式。预设顺序用于横向比较。 [Steam 常用标签](https://store.steampowered.com/tag/browse?l=english) · [Unity 2D 游戏美术风格参考](https://docs.unity.com/en-us/engine/6000.6/manual/unity2d/2d-game-development/2d-game-art-syle-reference) · [Adobe 3D 风格化材质](https://www.adobe.com/products/substance3d/magazine/stylized-art-a-starter-kit-of-100-materials.html)

两份图集由本机 Codex 生图入口生成，随插件分发并从本地加载。[游戏图集](../assets/game-style-references.webp)按游戏风格目录组织为四列三行，每格是同一原创河流、石桥和暖光木屋的不同画法。[App 图集](../assets/app-style-references.webp)按 App 风格目录组织为三列三行，每格是同一虚构城市活动首页的不同表达。具体项目仍需登记与目标用户和使用场景相关的实际参考。
