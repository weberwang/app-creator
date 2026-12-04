# 阶段 4 游戏全局风格审阅

游戏基础工程首次制作全局视觉稿，或全局方向有实质变化时，先完成当次产品调研和美术参考。根据玩法、世界观、镜头、信息可读性和制作预算，从[风格目录](../assets/game-style-presets.json)选一个主要画风。在现有视觉 brief 里继续定义对应的 UI、颜色、材质和信息层级。

## 提交风格方案

在当前阶段 4 游戏 `FOUNDATION` 工作项中保存 JSON 方案。写入 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack`、`visualResearchRef: {path, sha256}`、`recommendedId` 和 `reason`。理由写当前项目的具体取舍。例如斜俯视采集游戏有密集的互动对象，可以利用像素剪影和限色把道具从地形中区分出来。

调用 `show_stage4_style_review`，传入项目相对路径 `workItemPath` 和 `proposalPath`。工具工作目录与项目不同时，另传项目绝对路径 `projectPath`。卡片先显示本次推荐和理由，下方提供全部预设的图片网格。用户可以确认推荐、选择其他预设，或者提交需要调整的内容。

## 确认并出稿

用户在卡片中保存决定并点击「交给 Codex 处理」后，用同样的参数调用 `read_stage4_style_review`。收到修改意见时，更新方案并重新展示。用户确认时，将实际选择的预设及确认记录写入现有视觉 brief。若选择了其他预设，按该风格调整 UI、色彩、材质等实现规则。

制作全局视觉代表稿或预览前执行：

```powershell
node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" check-global-visual-draft --repo "<项目目录>" --work-item "<工作项路径>" --proposal "<风格方案路径>"
```

命令通过后使用返回的 `metadata.style` 作为实际出稿风格。风格方案、预设或参考图地址变化后重新确认。代表稿完成后继续由用户审阅实稿并冻结视觉基线，适用的方向规格和工程工作按原流程交接。

## 预设图片参考

目录采用常见的商店风格术语，并补充便于选型的绘画媒介和 3D 表现方式。预设顺序用于横向比较。 [Steam 常用标签](https://store.steampowered.com/tag/browse?l=english) · [Unity 2D 游戏美术风格参考](https://docs.unity.com/en-us/engine/6000.6/manual/unity2d/2d-game-development/2d-game-art-syle-reference) · [Adobe 3D 风格化材质](https://www.adobe.com/products/substance3d/magazine/stylized-art-a-starter-kit-of-100-materials.html)

卡片的十二张参考图来自对应作品的官方 Steam 商店图集，图片按需联网加载，卡片标注参考作品名。[风格目录](../assets/game-style-presets.json) 保留每张图和对应官方作品页。具体项目继续登记与玩法和受众相关的实际美术参考。
