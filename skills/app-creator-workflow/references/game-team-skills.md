# 工坊岗位与任务技能

按本轮交付物选择岗位和技能。主代理依据[协作与交接](handoffs.md)确定唯一写者、依赖、可观察验收及测试范围。岗位可以由现有执行者兼任，只有当前宿主提供对应角色且允许委派时，才按名称派发。

先按[技术栈证据](task-routing.md#stack-evidence)确认项目，再核对本栈 `profile.json` 的 `capabilitySkills` 和当前宿主工具。表中按需技能随技术栈分发，使用前确认可用。执行者从本栈原生流程取得实际工程路径、命令和编辑器约束。

## 游戏项目核心岗位

| 岗位 | 技能入口 | 交付给下一岗 |
| --- | --- | --- |
| 制作人／主代理 | [统一编排](../SKILL.md)、[工作流控制](../../app-workflow-control/SKILL.md) | 确认的版本目标和范围、任务顺序、依赖、工作项及验收依据 |
| 玩法／系统策划 `game_designer` | [产品与游戏策划](../../app-product-planning/SKILL.md)、[数值平衡](../../app-game-balance/SKILL.md)、[体验评审](../../app-experience-review/SKILL.md) | 核心循环、规则、进退场与失败恢复、目标体验、可观察验收。数值假设注明验证方式 |
| 技术负责人 | [技术架构](../../app-architecture/SKILL.md)、本栈 `app-stack-*` 的工程基础，已提供时使用 `app-project-foundation` | 状态权威、接口、资源预算、正式消费入口和集成顺序 |
| 玩法／客户端程序 `worker` | [玩法开发](../../app-gameplay-development/SKILL.md)、当前 `app-stack-*`，按需读 [UI 布局](../../app-ui-layout/SKILL.md) 与 [交互反馈](../../app-feedback/SKILL.md) | 权威玩法逻辑、游戏状态、输入、界面和资源的正式接入，回传代码入口和可复现工程证据 |
| 美术指导 | [游戏美术方向](../../app-asset-workflow/references/game-art-direction.md)、[素材工作流](../../app-asset-workflow/SKILL.md) | 目标画风、角色与场景的表现约束、视觉可读性、参考稿与资产规格 |
| 游戏 QA／试玩 `tester` | [质量审核](../../app-quality-review/SKILL.md)、[关卡内容与试玩](../../app-domain-toolkit/references/game-content-playtesting.md)、[体验评审](../../app-experience-review/SKILL.md) | 候选身份、测试条件、输入、预期与观察、回归证据。用户确认适用的画面、手感和听感 |
| 发布负责人 | [候选交付与发布](../../app-release/SKILL.md)、已选渠道专项 | 版本化构建候选、平台检查和授权状态，区分构建、提审和上线 |

## 非游戏产品策划

应用、设备 GUI 和无界面服务需要独立策划时，将目标用户或调用方、已确认范围、现有方案和本轮验收交给 `product_planner`。新产品可在立项和需求阶段委派，已有项目可在关键流程、业务规则或服务行为变化时委派。角色使用[产品策划](../../app-product-planning/SKILL.md)与[体验评审](../../app-experience-review/SKILL.md)，交付版本范围、关键路径、业务状态、失败恢复和可观察验收，供交互、架构与 QA 接手。

两个策划岗位都按[创意探索与取舍](../../app-product-planning/SKILL.md#planning-creative-exploration)审阅已有方案，并在授权范围内给出创意与可行性判断。

## 制作岗位

| 岗位 | 技能入口 | 交付边界 |
| --- | --- | --- |
| 2D 关卡设计 `level_designer_2d` | [2D 关卡设计与制作](../../app-level-design-2d/SKILL.md)、当前引擎技能 | 平面布局与正式关卡入口，标出通行、交互、检查点及失败恢复 |
| 3D 关卡／场景设计 `level_designer_3d` | `app-3d-scene-workflow`、[关卡与场景方案](../../app-domain-toolkit/references/game-design-exploration.md)、当前引擎技能 | 白模、动线、可编辑场景、碰撞和资产摆位规格，按适用阶段交接 |
| 3D 模型 `modeler_3d`、纹理材质 | `app-3d-modeling`、`app-3d-texturing`，按需使用 `app-3d-asset-pipeline` | 版本化模型或可编辑材质源、正式导出、轴向、UV、材质槽及消费者 |
| 2D 绑定 `rigger_2d`、3D 绑定 `rigger_3d` | `app-character-rigging`、本栈原生绑定模式，既有 Spine 换皮按需读 `app-spine-reskin` | 骨骼、蒙皮、约束、映射和导出，以已确认角色资源交接动画。3D 动作重定向按本栈能力核实 |
| 角色动画 `character_animator`、动画导演 | [动作设计与动画](../../app-animation/SKILL.md)、[动画导演与动作指导](../../app-domain-toolkit/references/frame-reference-animation-direction.md) | 可编辑片段或帧序、起止姿态、循环／衔接和关键事件时点。绑定师负责骨骼与权重，`worker` 负责运行时接入与消费 |
| 图像制作 `image_generator` | [素材生产](../../app-asset-workflow/SKILL.md)、宿主的 `imagegen` | 按规格生成原画、精灵图、纹理或界面部件，回传实际文件、来源、尺寸及透明边界 |
| UI／UX | [界面布局](../../app-ui-layout/SKILL.md)、[体验评审](../../app-experience-review/SKILL.md)、[素材生产](../../app-asset-workflow/SKILL.md) | HUD、菜单与系统状态的层级、命中区、适配规则和可编辑设计源 |
| 技术美术 `technical_artist` | [素材工作流](../../app-asset-workflow/SKILL.md)、[技术美术交接](../../app-asset-workflow/references/game-technical-art.md)、当前引擎技能。3D 按需读 `app-3d-asset-pipeline`，Unity 2D 动画使用 `app-animation` 的 TA 原生模式 | 导入规则、资源预算及代表资产在正式消费者中的检查证据 |
| 游戏特效 `vfx_artist` | [交互反馈](../../app-feedback/SKILL.md#自主判断特效与生产范围)、[动画](../../app-animation/SKILL.md)、当前引擎技能 | 可编辑特效资源、触发语义、事件时点、锚点、生命周期及代表场景的工程证据 |
| 音效／音频 | [音频](../../app-audio/SKILL.md)、[游戏音效制作](../../app-audio/references/sfx-production.md) | 事件与触发参数、可再生产音频源、音量混合与变体，实际听感交用户确认 |

## 按项目启用的专项

| 岗位 | 技能入口 | 适用交付 |
| --- | --- | --- |
| 数值策划 | [游戏数值平衡](../../app-game-balance/SKILL.md) | 可复算的成长、掉落、经济或难度模型，代表情景、目标指标及调参依据 |
| 叙事／任务策划 `narrative_designer` | [产品与游戏策划](../../app-product-planning/SKILL.md)、[游戏叙事与分支内容](../../app-product-planning/references/game-narrative.md) | 任务、对白与分支规格，状态后果、翻译键和可试玩路径 |
| 多人联网工程 `multiplayer_engineer` | [技术架构](../../app-architecture/SKILL.md)、[游戏联网与多人架构](../../app-architecture/references/game-multiplayer.md)、实际引擎和服务端技能 | 协议、命令校验、同步、恢复与版本约定，以及代表多人场景的可复现测试 |
| 游戏运营策划 `live_ops_designer` | [候选交付与发布](../../app-release/SKILL.md)、[持续运营](../../app-release/references/game-live-operations.md)、已选平台专项 | 活动或配置版本、适用范围、时间、指标、预发布证据、回退和复盘 |

## 通用支撑角色

| 角色 | 技能或流程入口 | 交付 |
| --- | --- | --- |
| `explorer` | [任务定位](task-routing.md#stack-evidence)、[项目知识](professional-conventions.md#current-project-knowledge) | 只读返回真实入口、调用链、所有权、测试位置与未核实项 |
| `researcher` | [技术方案选型](professional-conventions.md#solution-selection)、[工具能力核实](../../app-domain-toolkit/references/tool-capability-verification.md) | 当前版本依据、约束、可用能力和待验证事实 |
| `reviewer` | [质量审核](../../app-quality-review/SKILL.md)、[验证与交付](verification.md) | 按宿主规则执行获准的独立审查，给出缺陷位置、影响和复验方向 |

编写任务包时引用命中的入口和实际工作项。以角色动作为例，策划交付玩法状态与触发，绑定师交付角色及绑定版本，动画师交付时间轴、片段和事件契约，`worker` 接入正式运行消费者，`tester` 复验触发、打断和恢复。
