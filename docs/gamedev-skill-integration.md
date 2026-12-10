# 游戏开发技能整合对照

## GameFactory 方法融合

以 [GameFactory-3A 提交 `4dbb8d6`](https://github.com/OpenDCAI/GameFactory-3A/commit/4dbb8d63ff49c83c2a4534813a8cacff24578543) 为来源。四项方法进入既有技能与工作项。工具按项目风险调用，结果计入已有技术证据，显示效果交用户确认。

| 当前任务 | 吸收的方法 | 工坊落点与验收 |
| --- | --- | --- |
| 动作镜头 | 用同输入、同一时点的无冲击状态对照，在冲击尚存时验证暂停和关闭反馈能立即恢复基准。 | [动态镜头](../skills/app-gameplay-development/references/gameplay-specialties.md#dynamic-camera)。用已知残留复现失败，再核对清理通过。 |
| 三维部件装配 | 用父子关系与接合面求解位置，检查旋转后边界、循环依赖和可用预算，并准备实际导出网格的正交视图。 | [三维模型](../skills/app-3d-modeling/references/part-assembly.md)。部件改尺寸后重算，检查接合、层级和诊断，与现有模型审阅合用。 |
| 三维绑定与动画 | 用同姿势或同动作采样比较蒙皮边长，量化导入后关节轨迹的偏差。 | [三维动画](../skills/unity-game-3d-animation/references/animation-readback.md)。用已知拉伸和轨迹漂移的样本验证报告，正式读数用项目宿主。 |
| 数据装配关卡 | 对比旋转占地和垂直区间，用实际地面几何或碰撞结果检查接触。 | [关卡装配](../skills/app-domain-toolkit/references/level-assembly.md#placement-check)。覆盖中心避开但边角穿插、上下堆叠和非共面地形。 |

项目正式资产、运行和回读使用工坊选定的原生或编辑器入口。上游相机中心射线的覆盖限制、双线性地形查询与实际三角面不一致的问题，分别纳入镜头和关卡的验证说明。游戏内 CG 导演留待实际项目需求明确后评估。

## AI 游戏团队流程融合

工坊工作项负责计划、依赖和证据。GameFactory 的可玩切片方法贯通每批功能与资产接入。[可玩切片交付](../skills/app-creator-workflow/references/game-slice-production.md)

| 纳入能力 | 工坊入口 | 适用范围 |
| --- | --- | --- |
| 试玩会话所有权 | [Web 隔离试玩](../skills/app-quality-review/references/web-playtest.md) | 现有本地 Web 预览、真实输入与项目提供的状态快照。 |
| 付费生成回执 | [生成回执](../skills/app-asset-workflow/references/generation-receipts.md) | 在 V4 记录提交意图、恢复查单或取回已生成的结果。 |
| 资产依赖影响 | [资产来源与消费者](../skills/app-asset-workflow/references/asset-provenance.md) | 从当前版本、来源和显式消费关系识别需要复查的产物。 |

这三项方法来自 [OhMyGame 提交 `12f7e67`](https://github.com/WhiteTowerAI/ohmygame/commit/12f7e671c7db48ec2e55f2d1d1e81435d21e82ed)。[Phaser 样板](../tests/fixtures/game-slice-playtest)使用同一条输入轨迹复验基线和替换资源后的候选。

## 第二轮制作操作融合

| 顺序 | 改动入口 | 实施与验收 |
| --- | --- | --- |
| 1 | [工作项文件恢复](../skills/app-workflow-control/references/work-item-changes.md) | 给实施包中明确归属的文件记录前后版本。预览列出版本和后续编辑冲突，按指定路径恢复。模拟其他代理改动同一文件，检查冲突保留、已恢复内容可再次应用及中断可处理。 |
| 2 | [Web 隔离试玩](../skills/app-quality-review/references/web-playtest.md) | 复用本机预览，为两名玩家建立独立会话，并发执行输入并记录各端快照。用[双端 Phaser 样板](../tests/fixtures/game-slice-multiplayer)复验同一件道具的唯一归属、双方一致及重连。 |
| 3 | [生成模型伪地面筛查](../skills/app-3d-modeling/references/generated-floor.md) | 在只读报告内列出疑似伪地面、涉及面数和尺寸差异。用生成地面、合法底座和单体模型验证筛查边界。正式清理通过原生建模入口另存候选。 |
| 4 | [Unity 骨骼轨迹回读](../skills/unity-game-3d-animation/references/animation-readback.md#用骨骼轨迹建议拖尾时段) | 用已有轨迹估计骨骼快速移动的区间，输出可供动画师核对的建议绑点、起止时间和峰值速度。覆盖变速、短噪点、片段边界和骨骼映射错误。 |
| 5 | [CG 镜头单与付费生成回执](../skills/app-asset-workflow/references/generation-receipts.md#cg-镜头单预检) | 结构化检查片长、镜头时间、说话人和项目内参考文件，生成可核验的输入摘要。使用模拟回执复验无效镜头单不会进入付费提交，成片由用户审阅。 |

## 游戏开发技能参考

以下各表对应上游提交 `93d39af1870675611f2542b4aa417cd42b2314a0` 的 79 项技能和独立路由器。公共方法与已支持栈的原生步骤在当前仓库维护；路由时按实际工作项选读。标为按需参考的 28 项提供源文档与识别入口，其引擎仍需通过[单栈接入验收](../skills/app-creator-workflow/references/other-game-engines.md)后才能登记为正式支持。

| 上游入口 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`router`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/router/SKILL.md) | 现有工作流 | [技术栈证据、主责与任务切换](../skills/app-creator-workflow/references/task-routing.md) |

## 通用专项（15 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`ai-behavior-trees-utility-ai`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/ai-behavior-trees-utility-ai/SKILL.md) | 现有工作流 | [行为树与效用验证](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`audio-design`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/audio-design/SKILL.md) | 现有工作流 | [音效和动态混音](../skills/app-audio/references/sfx-production.md) |
| [`camera-systems`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/camera-systems/SKILL.md) | 现有工作流 | [动态镜头](../skills/app-gameplay-development/references/gameplay-specialties.md#dynamic-camera) |
| [`create-game-assets`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/create-game-assets/SKILL.md) | 现有工作流 | [素材批检与来源](../skills/app-asset-workflow/references/technical-processing.md#raster-batch-review) |
| [`dialogue-systems`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/dialogue-systems/SKILL.md) | 现有工作流 | [对话状态与结算](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`game-ai`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/game-ai/SKILL.md) | 现有工作流 | [NPC 决策与寻路](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`game-feel`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/game-feel/SKILL.md) | 现有工作流 | [反馈强度和生命周期](../skills/app-feedback/references/interaction-feedback.md) |
| [`game-ui-ux`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/game-ui-ux/SKILL.md) | 现有工作流 | [游戏界面布局与操作](../skills/app-ui-layout/SKILL.md) |
| [`input-systems`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/input-systems/SKILL.md) | 现有工作流 | [输入映射、缓冲和重绑](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`level-design`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/level-design/SKILL.md) | 现有工作流 | [可达性、单向路径和试玩](../skills/app-domain-toolkit/references/game-content-playtesting.md) |
| [`performance-optimization`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/performance-optimization/SKILL.md) | 现有工作流 | [预算、采样与复验](../skills/app-domain-toolkit/references/performance-optimization.md) |
| [`physics-tuning`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/physics-tuning/SKILL.md) | 现有工作流 | [物理步进和穿透用例](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`procedural-gen`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/procedural-gen/SKILL.md) | 现有工作流 | [种子回放和生成约束](../skills/app-domain-toolkit/references/game-content-playtesting.md) |
| [`save-systems`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/save-systems/SKILL.md) | 现有工作流 | [存档写入与恢复](../skills/app-gameplay-development/references/gameplay-specialties.md#save-recovery) |
| [`shader-programming`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/disciplines/shader-programming/SKILL.md) | 现有工作流 | [着色器和后端验证](../skills/app-stack-threejs/references/rendering-and-verification.md) |

## 游戏类型（9 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`card-game`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/card-game/SKILL.md) | 现有工作流 | [费用及效果结算](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`fps-shooter`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/fps-shooter/SKILL.md) | 现有工作流 | [输入、命中和时序](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`platformer`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/platformer/SKILL.md) | 现有工作流 | [跳跃调参与平台边界](../skills/app-gameplay-development/references/gameplay-specialties.md#jump-tuning) |
| [`puzzle`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/puzzle/SKILL.md) | 现有工作流 | [可解性、死局和撤销](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`roguelike`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/roguelike/SKILL.md) | 现有工作流 | [种子、流转和恢复](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`rpg`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/rpg/SKILL.md) | 现有工作流 | [数值、成长与结算](../skills/app-game-balance/SKILL.md) |
| [`survival-crafting`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/survival-crafting/SKILL.md) | 现有工作流 | [资源守恒与合成](../skills/app-gameplay-development/references/mechanism-validation.md) |
| [`tower-defense`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/tower-defense/SKILL.md) | 现有工作流 | [波次、可达性和压力](../skills/app-game-balance/SKILL.md) |
| [`visual-novel`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/genres/visual-novel/SKILL.md) | 现有工作流 | [分支、文本和进度](../skills/app-gameplay-development/references/mechanism-validation.md) |

## 生产与发行（5 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`game-docs`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/workflows/game-docs/SKILL.md) | 现有工作流 | [游戏设计维护](../skills/app-creator-workflow/references/game-production-extensions.md#game-docs) |
| [`game-jam`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/workflows/game-jam/SKILL.md) | 现有工作流 | [限时项目](../skills/app-creator-workflow/references/game-production-extensions.md#game-jam) |
| [`itch-publish`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/workflows/itch-publish/SKILL.md) | 现有工作流 | [itch.io 候选与频道](../skills/app-release/references/channel-platforms/itchio.md) |
| [`prototype-fast`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/workflows/prototype-fast/SKILL.md) | 现有工作流 | [单一问题原型](../skills/app-creator-workflow/references/game-production-extensions.md#prototype-fast) |
| [`steam-publish`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/workflows/steam-publish/SKILL.md) | 现有工作流 | [Steam 候选与频道](../skills/app-release/references/channel-platforms/steam.md) |

## Unity（9 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`unity-animation`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-animation/SKILL.md) | 现有工作流 | [Unity 动画状态与打断](../skills/app-stack-unity/references/engineering.md) |
| [`unity-build-pipeline`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-build-pipeline/SKILL.md) | 现有工作流 | [Unity 正式构建配置](../skills/app-stack-unity/references/engineering.md) |
| [`unity-build-size`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-build-size/SKILL.md) | 现有工作流 | [Unity 包体归因](../skills/app-stack-unity/references/unity-build-size.md) |
| [`unity-csharp-scripting`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-csharp-scripting/SKILL.md) | 现有工作流 | [Unity 生命周期与配置](../skills/app-stack-unity/references/engineering.md) |
| [`unity-input-system`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-input-system/SKILL.md) | 现有工作流 | [Unity 输入动作与模式](../skills/app-stack-unity/references/engineering.md) |
| [`unity-navmesh`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-navmesh/SKILL.md) | 现有工作流 | [Unity 导航路径与回收](../skills/app-stack-unity/references/engineering.md) |
| [`unity-physics`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-physics/SKILL.md) | 现有工作流 | [Unity 物理步进和层](../skills/app-stack-unity/references/engineering.md) |
| [`unity-scriptableobjects`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-scriptableobjects/SKILL.md) | 现有工作流 | [Unity 配置资产与实例状态](../skills/app-stack-unity/references/engineering.md) |
| [`unity-tilemap-2d`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unity/unity-tilemap-2d/SKILL.md) | 现有工作流 | [Unity Tilemap 与碰撞](../skills/app-stack-unity/references/engineering.md) |

## Web 引擎（5 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`phaser-arcade-physics`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/web-engines/phaser-arcade-physics/SKILL.md) | 现有工作流 | [Phaser 碰撞注册和对象池](../skills/app-stack-phaser/references/scenes-and-viewport.md) |
| [`phaser-core`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/web-engines/phaser-core/SKILL.md) | 现有工作流 | [Phaser 场景与生命周期](../skills/app-stack-phaser/references/scenes-and-viewport.md) |
| [`threejs-gltf-loading`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/web-engines/threejs-gltf-loading/SKILL.md) | 现有工作流 | [Three.js GLB 消费者回读](../skills/app-stack-threejs/references/glb-consumer-contract.md) |
| [`threejs-materials-lighting`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/web-engines/threejs-materials-lighting/SKILL.md) | 现有工作流 | [Three.js 材质、灯光和阴影](../skills/app-stack-threejs/references/rendering-and-verification.md) |
| [`threejs-scene-setup`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/web-engines/threejs-scene-setup/SKILL.md) | 现有工作流 | [Three.js 渲染宿主](../skills/app-stack-threejs/references/rendering-and-verification.md) |

## Roblox（8 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`roblox-characters`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-characters/SKILL.md) | 现有工作流 | [Roblox 角色生命周期](../skills/app-stack-roblox/references/content.md) |
| [`roblox-datastores`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-datastores/SKILL.md) | 现有工作流 | [Roblox 存档与会话](../skills/app-stack-roblox/references/engineering.md) |
| [`roblox-luau`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-luau/SKILL.md) | 现有工作流 | [Roblox 逻辑归属](../skills/app-stack-roblox/references/engineering.md) |
| [`roblox-networking`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-networking/SKILL.md) | 现有工作流 | [Roblox 网络权威及多人](../skills/app-stack-roblox/references/verification.md) |
| [`roblox-physics`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-physics/SKILL.md) | 现有工作流 | [Roblox 原生物理与控制权](../skills/app-stack-roblox/references/verification.md) |
| [`roblox-simulator-economy`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-simulator-economy/SKILL.md) | 现有工作流 | [Roblox 经济验证](../skills/app-stack-roblox/references/content.md) |
| [`roblox-studio-workflow`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-studio-workflow/SKILL.md) | 现有工作流 | [Roblox Studio 正式源](../skills/app-stack-roblox/references/engineering.md) |
| [`roblox-ui`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/roblox-ui/SKILL.md) | 现有工作流 | [Roblox 界面和布局](../skills/app-stack-roblox/references/content.md) |

## 其他引擎（28 项）

| 上游技能 | 适用方式 | 本仓库入口 |
| --- | --- | --- |
| [`ebitengine-game`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/ebitengine/ebitengine-game/SKILL.md) | 按需参考 | [Ebitengine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-2d-movement`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-2d-movement/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-3d-essentials`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-3d-essentials/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-animation`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-animation/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-audio`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-audio/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-csharp`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-csharp/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-export`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-export/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-gdscript-headless-testing`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-gdscript-headless-testing/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-gdscript`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-gdscript/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-multiplayer`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-multiplayer/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-nodes-scenes`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-nodes-scenes/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-physics`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-physics/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-resources`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-resources/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-shaders`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-shaders/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-signals-groups`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-signals-groups/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-tilemap`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-tilemap/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`godot-ui-control`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/godot/godot-ui-control/SKILL.md) | 按需参考 | [Godot 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`bevy-ecs`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/bevy-ecs/SKILL.md) | 按需参考 | [Bevy 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`defold-core`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/defold-core/SKILL.md) | 按需参考 | [Defold 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`love2d-core`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/love2d-core/SKILL.md) | 按需参考 | [LÖVE 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`pygame-core`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/other-engines/pygame-core/SKILL.md) | 按需参考 | [pygame 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`unreal-behavior-trees`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unreal/unreal-behavior-trees/SKILL.md) | 按需参考 | [Unreal Engine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`unreal-blueprints`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unreal/unreal-blueprints/SKILL.md) | 按需参考 | [Unreal Engine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`unreal-cpp-gameplay`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unreal/unreal-cpp-gameplay/SKILL.md) | 按需参考 | [Unreal Engine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`unreal-enhanced-input`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unreal/unreal-enhanced-input/SKILL.md) | 按需参考 | [Unreal Engine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`unreal-niagara`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unreal/unreal-niagara/SKILL.md) | 按需参考 | [Unreal Engine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`unreal-packaging`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/unreal/unreal-packaging/SKILL.md) | 按需参考 | [Unreal Engine 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
| [`pixijs-rendering`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/93d39af1870675611f2542b4aa417cd42b2314a0/skills/web-engines/pixijs-rendering/SKILL.md) | 按需参考 | [PixiJS 按需参考](../skills/app-creator-workflow/references/other-game-engines.md) |
