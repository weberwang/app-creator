# 阶段 4 全局视觉方向审阅

基础工程首次制作全局视觉稿，或全局方向有实质变化时，先汇总当次可用的本地调研与美术参考。从两条轴各推荐一项，并单独选择配色。卡片展示已有结果和缺口。正式确认前完成项目调研。

| 产品 | 风格轴 | 界面与任务轴 |
| --- | --- | --- |
| 游戏 | 按世界观、镜头和制作预算选画法，如像素、纸艺、风格化 3D。[游戏画法预设](../assets/game-style-presets.json) | 按核心玩法选玩家主要在哪里操作和接收反馈，如场景内、棋盘／牌桌、常驻 HUD。 |
| 非游戏应用／设备界面 | 按品牌、信息密度和平台选视觉风格，如原生系统、编辑杂志、插画叙事。[非游戏视觉风格预设](../assets/app-style-presets.json) | 按用户任务选主要承载方式，如地图、编辑画布、表单、交易或设备控制。 |

界面与任务轴使用[承载方式目录](../assets/stage4-presentation-presets.json)。确认的是代表稿的主要方式，项目中的次要场景和页面可以按实际任务在视觉 brief 中约定各自的表现。

游戏在首次出稿或全局方向实质变化时，若用户没有具体视觉要求，按[游戏设计默认推荐稿](../../app-creator-workflow/references/workflow.md#game-recommended-design)把画法、玩法界面和配色作为同一套方向推荐。用题材、代表场景和核心操作说明三项如何配合，再用现有卡片预选组合供用户检查。用户确认后按已选路线制作代表稿或空间方向。

## 提交风格方案

在当前阶段 4 的 `FOUNDATION` 工作项中保存 JSON 方案。写入 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack` 和下列推荐与理由。通过 `visualResearchRef: {path, sha256}` 引用实际调研清单。尚无清单时，可先展示预审；确认前须绑定完整清单。

- `recommendedId`、`reason` 记录主要画法或视觉风格及其项目依据。推荐自定义方向时使用 `recommendedId: "custom"`，并在 `customDirection` 写入具体方案，最多 2000 字，供卡片预填。游戏也可引用当前方案中已有的 `onlineStyles` 候选 ID。
- `recommendedPresentationId`、`presentationReason` 记录该产品分支的承载方式 ID 及其理由，说明主要操作、信息和反馈由什么承载。
- `recommendedPaletteId`、`paletteReason` 记录推荐的[同类配色](../assets/stage4-palette-presets.json)及场景色、操作色或反馈色的用法。

游戏调用 `show_stage4_style_review`，Flutter、Expo 和 ESP32 自带屏幕 GUI 调用 `show_stage4_app_style_review`。传入项目相对路径 `workItemPath` 和 `proposalPath`，工具工作目录与项目不同时另传项目绝对路径 `projectPath`。用户可在卡片上选择风格、承载方式和配色，方案说明以 Markdown 渲染。方案下方可填写修改说明。点「确认」后，有修改意见时交给 Codex 调整方案，留空时确认当前三项选择。选择「自定义方向」后，填写的描述会随三项选择一并确认。

卡片的「已有调研与参考」显示已核实的条目及待补项。资料足够时可直接确认。游戏的「联网找画法与参考」会补充调研，并将适合项目的画法列为可选项。非游戏的「联网补充参考」更新调研。收到 `stage4-online-reference` 时按[卡片按需联网](visual-reference-research.md)复核版本、补查并重开卡片。

## 生成配色候选

用户在游戏卡点击「按当前画法生成配色」，或在非游戏卡点击「随机配色」，卡片把当前项目、工作项、方案引用、`styleId`、`presentationId`、`paletteId` 和适用的 `customDirection` 发送给当前 Codex 对话。此操作使用项目已有资料。

1. 读取请求中的工作项和方案，用对应 `read_stage4_style_review` 或 `read_stage4_app_style_review` 核对 `reviewRef.sha256`、`PENDING` 状态和所选组合。画法可来自预设、`onlineStyles` 或自定义描述。若方案已更新或结案，保留现有结果并重新展示当前方案。
2. 游戏围绕代表场景、玩法焦点、HUD 和反馈拟定两到三套有实际区别的色板。用 `description` 写明各套如何分配场景底色、操作主色和反馈强调色，以及体验上的取舍。结合用户已给的参考色或图片时保留其方向。非游戏继续按品牌、任务和布局构思一套。每套为 `background`（页面或场景底色）、`surface`（面板底色）、`text`（正文）、`primary`（主要操作底色）、`onPrimary`（主要操作文字）、`accent`（强调色）给出六个 `#RRGGBB` 值。正文与两种底色、按钮文字与按钮底色各自至少满足 `4.5:1`。
3. 写入前重新核对方案版本及待审状态。在同一方案的 `generatedPalettes` 数组追加 `{id, styleId, label, description, colors}`，用唯一的 `ai-` 前缀 ID 和请求中的 `styleId`。选择 `custom` 时，将用户本次填写的 `customDirection` 原文写入方案。保留其他候选和原推荐，使用 `previewChoice: {styleId, presentationId, paletteId}` 保留风格和承载方式，`paletteId` 指向本轮推荐的一套。工具校验色值与对比度，候选应有实质区别。
4. 用对应的 `show_stage4_style_review` 或 `show_stage4_app_style_review` 重新展示卡片。为相同画法生成的多套候选使用同一色板示意，供用户比较。只有用户在卡片中确认才写入决定。

## 确认并出稿

用户统一确认三项选择后，插件自动通知当前对话继续，用同样的参数调用对应的 `read_stage4_style_review` 或 `read_stage4_app_style_review`。收到修改意见时，更新方案并重新展示。将实际确认的风格、承载方式、完整色值和确认记录写入现有视觉 brief。若用户直接填写了自定义方向，以已确认的 `selectionDetails.customDirection` 为准。

制作全局视觉代表稿或预览前执行：

```powershell
node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" check-global-visual-draft --repo "<项目目录>" --work-item "<工作项路径>" --proposal "<风格方案路径>"
```

命令通过后，以 `metadata.style`、`metadata.presentation` 和 `metadata.palette` 为实际出稿依据。自定义风格的 `metadata.style.description` 包含实际确认文字。出稿前结合调研与用户选择，在现有 brief 中记录[项目美术方向](../../app-asset-workflow/references/style-and-production.md#project-art-direction)，按[生成前约束](../../app-asset-workflow/references/style-and-production.md#生成前约束)取用本轮需要的视觉要求，给未确认的具体表现留出探索空间。方案、预设或参考图文件变化后重新确认。代表稿完成后由用户审阅实稿，并将实际稿及确认后的美术规则写入视觉基线。

工坊总览的阶段 4 默认展示当前代表稿。可展开「历史确认设计稿」逐张查看同一项目此前已确认且仍可验证的设计稿。

## 配色预设来源

游戏提供 18 套预设，应用提供 12 套，均可按明亮、深色和鲜明筛选。目录记录各预设的六类色值与适用场景。既有预设保留原来源，新增预设为原创组合。色块和界面示意由插件本地渲染。[阶段 4 配色目录](../assets/stage4-palette-presets.json)

内置画法和配色可离线选用。游戏还可选择联网补充的画法。用户可填写自定义方向、按选中的画法生成配色或提交整卡修改意见。新增配色候选可单独编辑或移除。

## 预设图片参考

目录采用常见的商店风格术语，并补充便于选型的绘画媒介和 3D 表现方式。预设顺序用于横向比较。 [Steam 常用标签](https://store.steampowered.com/tag/browse?l=english) · [Unity 2D 游戏美术风格参考](https://docs.unity.com/en-us/engine/6000.6/manual/unity2d/2d-game-development/2d-game-art-syle-reference) · [Adobe 3D 风格化材质](https://www.adobe.com/products/substance3d/magazine/stylized-art-a-starter-kit-of-100-materials.html)

两份图集由本机 Codex 生图入口生成，随插件分发并从本地加载。[游戏图集](../assets/game-style-references.webp)按游戏风格目录组织为四列三行，每格是同一原创河流、石桥和暖光木屋的不同画法。[App 图集](../assets/app-style-references.webp)按 App 风格目录组织为三列三行，每格是同一虚构城市活动首页的不同表达。具体项目仍需登记与目标用户和使用场景相关的实际参考。
