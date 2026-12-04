# 阶段 4 全局风格与配色审阅

基础工程首次制作全局视觉稿，或全局方向有实质变化时，先完成当次产品调研和美术参考。游戏按玩法、世界观、镜头和制作预算，从[游戏风格目录](../assets/game-style-presets.json)推荐一个主要画风。有界面的非游戏 App 按目标任务、信息密度和平台约束，从 [App 风格目录](../assets/app-style-presets.json)推荐一个主要方向。用现有视觉 brief 定义适用的颜色、排版、布局、组件和材质规则。

## 提交风格方案

在当前阶段 4 的 `FOUNDATION` 工作项中保存 JSON 方案。写入 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack`、`visualResearchRef: {path, sha256}`、`recommendedId` 和 `reason`，再从[同类配色目录](../assets/stage4-palette-presets.json)选择 `recommendedPaletteId`，写入 `paletteReason`。理由说明具体取舍，例如活动首页需要频繁搜索和筛选，用原生系统风格保留熟悉的入口，用清爽蓝突出「添加活动」。

游戏调用 `show_stage4_style_review`，Flutter、Expo 和 ESP32 自带屏幕 GUI 调用 `show_stage4_app_style_review`。传入项目相对路径 `workItemPath` 和 `proposalPath`，工具工作目录与项目不同时另传项目绝对路径 `projectPath`。卡片展示本次推荐和理由，下方分别提供带参考图的风格网格和带色块及应用场景小预览的配色网格，用户可独立选择风格和配色，或提交修改意见。

## 随机配色

用户点击「随机配色」后，卡片把当前项目、工作项、方案引用和所选风格及配色发送给当前 Codex 对话。收到请求后按以下步骤处理：

1. 读取请求中的项目、工作项与方案，用对应 `read_stage4_style_review` 或 `read_stage4_app_style_review` 核对 `reviewRef.sha256` 和 `PENDING` 状态。若方案已更新或结案，保留现有结果并重新展示当前方案。
2. 结合当前项目的调研、已选风格和配色，构思一套与已有候选明显不同、仍适合项目的颜色。游戏可从美术气氛、场景和 HUD 入手；App 可参考品牌、正文、主要操作和界面层次。为 `background`（页面或场景底色）、`surface`（卡片或面板）、`text`（正文）、`primary`（主要操作底色）、`onPrimary`（主要操作文字）、`accent`（强调色）给出六个 `#RRGGBB` 值。正文与两种底色、按钮文字与按钮底色各自至少满足 `4.5:1`。
3. 在同一方案文件的 `generatedPalettes` 数组追加 `{id, styleId, label, description, colors}`。用唯一的 `ai-` 前缀 ID，例如 `ai-copper-mist`，`styleId` 用收到的风格 ID。保留其他候选和原推荐，把 `previewChoice` 设为 `{styleId, paletteId}` 指向新色板。工具会校验配色、去重并绑定到该风格。
4. 调用对应的 `show_stage4_style_review` 或 `show_stage4_app_style_review`，在当前对话重新展示卡片。新候选会在请求时所选风格下显示并预选。只有用户在卡片中确认才写入决定。后续可在新卡片继续点击「随机配色」。

## 确认并出稿

用户在卡片中保存决定并点击「交给 Codex 处理」后，用同样的参数调用对应的 `read_stage4_style_review` 或 `read_stage4_app_style_review`。收到修改意见时，更新方案并重新展示。用户确认时，将所选风格、配色的完整色值和确认记录写入现有视觉 brief，按配色角色交接场景与 UI 的用色。

制作全局视觉代表稿或预览前执行：

```powershell
node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" check-global-visual-draft --repo "<项目目录>" --work-item "<工作项路径>" --proposal "<风格方案路径>"
```

命令通过后，使用 `metadata.style` 和 `metadata.palette` 作为实际出稿的风格与配色。方案、预设或参考图文件变化后重新确认。代表稿完成后由用户审阅实稿并冻结视觉基线。

## 配色预设来源

游戏有林地琥珀、霓虹街机、复古大地、糖果晴空、深海月夜和赤岩落日六套配色。颜色选自游戏美术调色板，按场景、HUD 和主要交互的用途重新分配。[Apollo](https://lospec.com/palette-list/apollo) · [ENDESGA 32](https://lospec.com/palette-list/endesga-32) · [DawnBringer 16](https://lospec.com/palette-list/dawnbringer-16) · [Sweetie 16](https://lospec.com/palette-list/sweetie-16)

非游戏 App 有清爽蓝、静谧青绿、植物橄榄、暖砂陶土、柔雾梅紫和午夜靛蓝六套配色，参考界面色阶编配正文、界面底色和按钮角色。全部预设的色值与应用场景小预览由插件本地渲染。[Radix Colors 色阶](https://www.radix-ui.com/colors/docs/palette-composition/scales) · [Radix Colors 的配色角色说明](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)

## 预设图片参考

目录采用常见的商店风格术语，并补充便于选型的绘画媒介和 3D 表现方式。预设顺序用于横向比较。 [Steam 常用标签](https://store.steampowered.com/tag/browse?l=english) · [Unity 2D 游戏美术风格参考](https://docs.unity.com/en-us/engine/6000.6/manual/unity2d/2d-game-development/2d-game-art-syle-reference) · [Adobe 3D 风格化材质](https://www.adobe.com/products/substance3d/magazine/stylized-art-a-starter-kit-of-100-materials.html)

两份图集由本机 Codex 生图入口生成，随插件分发并从本地加载。[游戏图集](../assets/game-style-references.webp)按游戏风格目录组织为四列三行，每格是同一原创河流、石桥和暖光木屋的不同画法。[App 图集](../assets/app-style-references.webp)按 App 风格目录组织为三列三行，每格是同一虚构城市活动首页的不同表达。具体项目仍需登记与目标用户和使用场景相关的实际参考。
