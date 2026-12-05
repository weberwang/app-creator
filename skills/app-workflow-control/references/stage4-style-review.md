# 阶段 4 全局视觉方向审阅

基础工程首次制作全局视觉稿，或全局方向有实质变化时，先汇总当次可用的本地调研与美术参考。从两条轴各推荐一项，并单独选择配色。卡片展示已有结果和缺口。正式确认前完成项目调研。

| 产品 | 风格轴 | 界面与任务轴 |
| --- | --- | --- |
| 游戏 | 按世界观、镜头和制作预算选画法，如像素、纸艺、风格化 3D。[游戏画法预设](../assets/game-style-presets.json) | 按核心玩法选玩家主要在哪里操作和接收反馈，如场景内、棋盘／牌桌、常驻 HUD。 |
| 非游戏应用／设备界面 | 按品牌、信息密度和平台选视觉风格，如原生系统、编辑杂志、插画叙事。[非游戏视觉风格预设](../assets/app-style-presets.json) | 按用户任务选主要承载方式，如地图、编辑画布、表单、交易或设备控制。 |

界面与任务轴使用[承载方式目录](../assets/stage4-presentation-presets.json)。确认的是代表稿的主要方式，项目中的次要场景和页面可以按实际任务在视觉 brief 中约定各自的表现。

## 提交风格方案

在当前阶段 4 的 `FOUNDATION` 工作项中保存 JSON 方案。写入 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack` 和下列推荐与理由。通过 `visualResearchRef: {path, sha256}` 引用实际调研清单。尚无清单时，可先展示预审；确认前须绑定完整清单。

- `recommendedId`、`reason` 记录主要画法或视觉风格及其项目依据。推荐自定义方向时使用 `recommendedId: "custom"`，并在 `customDirection` 写入具体方案，最多 2000 字，供卡片预填。
- `recommendedPresentationId`、`presentationReason` 记录该产品分支的承载方式 ID 及其理由，说明主要操作、信息和反馈由什么承载。
- `recommendedPaletteId`、`paletteReason` 记录推荐的[同类配色](../assets/stage4-palette-presets.json)及场景色、操作色或反馈色的用法。

游戏调用 `show_stage4_style_review`，Flutter、Expo 和 ESP32 自带屏幕 GUI 调用 `show_stage4_app_style_review`。传入项目相对路径 `workItemPath` 和 `proposalPath`，工具工作目录与项目不同时另传项目绝对路径 `projectPath`。用户可在卡片上独立选择风格、承载方式和配色，或者提交修改意见。风格组提供「自定义方向」，选择后可以直接填写或编辑方向文字，并与当前承载方式和配色一起确认。

卡片的「已有调研与参考」显示已核实的条目及待补项。资料足够时可直接确认。「联网补充参考」是用户可选的增强操作。收到 `stage4-online-reference` 消息时按[卡片按需联网](visual-reference-research.md)复核版本、补查并重开卡片。

## 随机配色

用户点击「随机配色」后，卡片把当前项目、工作项、方案引用、`styleId`、`presentationId`、`paletteId` 和适用的 `customDirection` 发送给当前 Codex 对话。

1. 读取请求中的项目、工作项与方案，用对应 `read_stage4_style_review` 或 `read_stage4_app_style_review` 核对 `reviewRef.sha256` 和 `PENDING` 状态。若方案已更新或结案，保留现有结果并重新展示当前方案。
2. 结合项目调研、所选风格和承载方式，构思一套与已有候选明显不同、仍适合项目的颜色。游戏可从美术气氛、场景和 HUD 入手。App 可参考品牌、正文、主要操作和界面层次。为 `background`（页面或场景底色）、`surface`（面板底色）、`text`（正文）、`primary`（主要操作底色）、`onPrimary`（主要操作文字）、`accent`（强调色）给出六个 `#RRGGBB` 值。正文与两种底色、按钮文字与按钮底色各自至少满足 `4.5:1`。
3. 在同一方案文件的 `generatedPalettes` 数组追加 `{id, styleId, label, description, colors}`。用唯一的 `ai-` 前缀 ID，例如 `ai-copper-mist`，`styleId` 用收到的风格 ID。选择 `custom` 时，将用户本次填写的 `customDirection` 原文写入方案用于重开预填。保留其他候选和原推荐，将 `previewChoice` 设为 `{styleId, presentationId, paletteId}`，其中 `paletteId` 指向新色板。工具会校验配色、去重并绑定到该风格。
4. 调用对应的 `show_stage4_style_review` 或 `show_stage4_app_style_review`，在当前对话重新展示卡片。新候选会在请求时所选风格下显示并预选。只有用户在卡片中确认才写入决定。后续可在新卡片继续点击「随机配色」。

## 确认并出稿

用户统一确认三项选择后，插件自动通知当前对话继续，用同样的参数调用对应的 `read_stage4_style_review` 或 `read_stage4_app_style_review`。收到修改意见时，更新方案并重新展示。将实际确认的风格、承载方式、完整色值和确认记录写入现有视觉 brief。若用户直接填写了自定义方向，以已确认的 `selectionDetails.customDirection` 为准。

制作全局视觉代表稿或预览前执行：

```powershell
node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" check-global-visual-draft --repo "<项目目录>" --work-item "<工作项路径>" --proposal "<风格方案路径>"
```

命令通过后，按 `metadata.style`、`metadata.presentation` 和 `metadata.palette` 编写实际出稿提示词。自定义风格的 `metadata.style.description` 包含实际确认文字。出稿前结合调研与用户选择，在现有 brief 中把以上约束落实成[项目美术方向](../../app-asset-workflow/references/style-and-production.md#project-art-direction)，写清角色、场景或页面里的具体做法。方案、预设或参考图文件变化后重新确认。代表稿完成后由用户审阅实稿，并将实际稿及确认后的美术规则写入视觉基线。

## 配色预设来源

游戏有林地琥珀、霓虹街机、复古大地、糖果晴空、深海月夜和赤岩落日六套配色。颜色选自游戏美术调色板，按场景、HUD 和主要交互的用途重新分配。[Apollo](https://lospec.com/palette-list/apollo) · [ENDESGA 32](https://lospec.com/palette-list/endesga-32) · [DawnBringer 16](https://lospec.com/palette-list/dawnbringer-16) · [Sweetie 16](https://lospec.com/palette-list/sweetie-16)

非游戏 App 有清爽蓝、静谧青绿、植物橄榄、暖砂陶土、柔雾梅紫和午夜靛蓝六套配色，参考界面色阶编配正文、界面底色和按钮角色。全部预设的色值与应用场景小预览由插件本地渲染。[Radix Colors 色阶](https://www.radix-ui.com/colors/docs/palette-composition/scales) · [Radix Colors 的配色角色说明](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)

## 预设图片参考

目录采用常见的商店风格术语，并补充便于选型的绘画媒介和 3D 表现方式。预设顺序用于横向比较。 [Steam 常用标签](https://store.steampowered.com/tag/browse?l=english) · [Unity 2D 游戏美术风格参考](https://docs.unity.com/en-us/engine/6000.6/manual/unity2d/2d-game-development/2d-game-art-syle-reference) · [Adobe 3D 风格化材质](https://www.adobe.com/products/substance3d/magazine/stylized-art-a-starter-kit-of-100-materials.html)

两份图集由本机 Codex 生图入口生成，随插件分发并从本地加载。[游戏图集](../assets/game-style-references.webp)按游戏风格目录组织为四列三行，每格是同一原创河流、石桥和暖光木屋的不同画法。[App 图集](../assets/app-style-references.webp)按 App 风格目录组织为三列三行，每格是同一虚构城市活动首页的不同表达。具体项目仍需登记与目标用户和使用场景相关的实际参考。
