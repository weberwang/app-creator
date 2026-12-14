# App 制作工坊

App 制作工坊是 Codex 插件，覆盖从立项、产品定义、架构和功能实现到整体验收、接入平台的八阶段工作流。插件内置统一入口、十个技术栈、流程控制器和工坊审阅卡片。

你可以用自然语言描述想做的游戏、应用或服务器，由统一入口组织产品、架构、玩法、视觉、资源和测试。可见对象共用 V1–V5，各技术栈沿用自身工程规则。Node.js 无界面服务器使用非视觉模块和集成流程。

## 本地安装 Codex 插件

需要 Git、npm 和 Codex。工坊本地构建和工作流支持 Node.js 20.11.0 起的 20.x 版本，也支持 Node.js 21.2.0 及以上版本。已有源码仓库时，直接打开仓库根目录。首次获取源码时运行以下命令。

```sh
git clone https://github.com/weberwang/app-creator.git
cd app-creator
```

在仓库根目录构建插件并注册本地市场：

```sh
npm ci
npm run build:codex-plugin
codex plugin marketplace add .
```

构建会在本机准备运行依赖，并生成 `.agents/plugins/app-creator-workflow/`。安装后若要重新构建或安装，请保留源码与市场清单。[本地市场清单](.agents/plugins/marketplace.json)

如果 `codex plugin --help` 列出了 `add`，可以在终端完成安装：

```sh
codex plugin add app-creator-workshop@app-creator
```

也可以在 Codex 桌面端打开插件目录，选择来源 **App Creator**，安装 **App 制作工坊**。如果来源尚未显示，重启桌面端后重新打开插件目录。[Codex 本地插件市场说明](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work)

如果之前已注册同名市场，先确认它是否指向当前源码目录。若它指向旧位置，可用 `codex plugin marketplace remove app-creator` 移除这条注册，再重新注册本地市场。更新插件时，先更新本地源码，再运行 `npm ci` 和 `npm run build:codex-plugin`，然后重新安装或在桌面端刷新插件。

### 让 AI 帮你安装

可以从 GitHub 页面直接复制这段提示词发给 Codex，当前打开的项目可以是任意目录。提示词默认**全局配置工坊子代理**。若只想在指定项目中使用，请将提示词中最后两段替换为下方的[项目级配置命令](#启用工坊专用子代理)，并填入实际项目路径。

```text
请帮我从 https://github.com/weberwang/app-creator.git 获取「App 制作工坊」源码并在本机安装。若本机已有该仓库，核对远端地址后复用，并保留未提交改动。否则将仓库克隆到用户目录下独立的 app-creator 文件夹，保留该目录供本地市场使用。若目录已被其他项目占用，另选空目录。

进入这份源码的根目录，检查 Node.js 和 npm 是否可用。Node.js 需要 20.11.0 起的 20.x 版本，或 21.2.0 及以上版本。再运行 npm ci 和 npm run build:codex-plugin。核对生成的插件清单和本地市场路径，然后从源码根目录运行 codex plugin marketplace add .。

先检查 codex plugin --help。如果支持 add，请安装 app-creator-workshop@app-creator 并验证安装结果。如果命令行只能注册市场，请指导我在 Codex 桌面端从 App Creator 来源安装「App 制作工坊」，等我确认安装完成后继续。

确认插件已安装后，请在工坊源码根目录运行 node .agents/plugins/app-creator-workflow/init-project-agents.mjs --global，为当前 Codex 用户全局配置工坊子代理。保留已有同名角色的配置，只补齐缺失的角色。不要修改当前项目的文件和工作流记录。

请对照插件随附的角色清单核对配置结果，告诉我源码路径、插件安装结果、全局子代理目录，以及哪些角色已新增、保留或未能配置。最后提醒我开启新聊天以加载角色。
```

安装后，用 Codex 打开目标项目，在聊天中调用 `$app-creator-workshop:app-creator-workflow`。从旧版迁移时，确认新市场中的插件可用后，可以移除旧插件和旧市场注册。已有的 `.workflow-control/` 工作流记录可继续使用。

### 启用工坊专用子代理

工坊包随附 13 个专用子代理，覆盖游戏策划、非游戏产品策划、2D／3D 关卡、模型、绑定、动画、技术美术、特效、叙事、多人联网和持续运营。安装插件后打开「设置」，可以选择全局安装、仅安装到指定项目或跳过。也可以在工坊源码根目录运行以下命令。

```powershell
node .agents/plugins/app-creator-workflow/init-project-agents.mjs --global
node .agents/plugins/app-creator-workflow/init-project-agents.mjs --project 'D:\Games\My Game'
```

两种命令任选其一，也可以通过已安装插件包内脚本的绝对路径运行。全局模式写入 `CODEX_HOME/agents/`，未设置 `CODEX_HOME` 时使用 `~/.codex/agents/`。已有同名配置会提示并跳过，其他缺失角色继续安装。项目模式使用目标项目的 `.codex/agents/`，遇到不同内容的同名文件会停止并报告路径。配置完成后开启新聊天以加载角色。项目级配置需在受信任的项目中使用。子代理的编辑器工具和权限来自父会话。

按[工坊岗位与任务技能](skills/app-creator-workflow/references/game-team-skills.md)为策划、程序、美术、QA 等岗位选择入口，交接实际产物和验收条件。

在 Codex 桌面版的项目聊天中说「打开当前项目的工作流」，工坊会从 `.workflow-control/` 读取审阅结果及平台准备记录。可从总览打开待审卡，在 Codex 内提交意见或确认，也可在总览预览并确认重置。阶段 8 可在卡片里回填平台材料并发起准备或导出请求。[审阅操作](skills/app-workflow-control/references/stage5-review-cards.md) · [平台审阅卡](skills/app-workflow-control/references/platform-release-review.md)

在本机 Orca 1.4.291 的 Codex 聊天使用 Orca 原生插件。送审时自动打开右侧「App 制作工坊」，可查看、编辑和确认，提交结果交回发起审阅的 Orca 聊天。[Orca 聊天审阅](skills/app-workflow-control/references/stage5-review-cards.md#orca-聊天审阅)

## 安装 Orca 原生插件

在源码根目录运行 `npm ci` 和 `npm run build:orca-plugin`。在 Orca 1.4.291 或更新版本打开「设置 → 插件 → 开发目录」，添加 `.agents/orca-plugins/app-creator-workshop/plugin` 并批准权限。也可以运行 `orca plugin dev load .agents/orca-plugins/app-creator-workshop/plugin` 登记目录后，在插件设置中批准。插件名为「App 制作工坊」，右侧有同名面板。

原生面板读取当前本机工作区。点击阶段节点可查看审阅记录、设计稿和其他结果输出，模块可切换 V1–V5。聊天审阅使用 Orca「设置 → MCP 服务器」的插件来源 `app-creator-workshop-orca`。在启用该服务的目标工作区新建 Orca Codex 聊天，并发送「打开当前项目的工作流」。右侧工坊可查看审阅、提交决定或预览并确认重置。原生服务可独立运行，审阅决定通知发起审阅的 Orca 聊天。[Orca 聊天审阅](skills/app-workflow-control/references/stage5-review-cards.md#orca-聊天审阅)

构建产物包含原生 `plugin` 目录及同级 `runtime`。原生清单所用的运行时路径绑定本次构建位置。更新时先在 Orca 中移除原开发目录，释放目录监听，再重新构建和登记。移动仓库或换机器后，在目标位置执行同样的步骤。聊天 MCP 服务结束后，在新会话重新发起审阅，右侧面板会读取新会话的卡片。

## 能做什么

- **启动项目**：梳理目标、平台、核心流程、语言和验收范围，建立工程与任务计划。
- **探索游戏方案**：复杂游戏先形成[关卡结构草案与空间规则](skills/app-domain-toolkit/references/game-design-exploration.md)，持续推敲路线、空间节奏与玩家视角；概念图按需，本批方案审查后交人工修改或确认。
- **先明确模块方案**：按用户行为确定本轮功能、交互状态、进度和验收。3D 世界在 V1 确认空间方案，默认直接制作正式场景，按空间风险选用灰模或关键组件验证；2D 与界面使用平面布局、正式工程和功能用例。
- **制作视觉与资源**：空间确认后确定正式方向，3D 按[模型与材质交接](skills/app-domain-toolkit/references/game-design-exploration.md#production-handoff)组织制作。低风险批次正常导入，高风险批次先验证首件或复用有效证据，再扩展依赖批次。2D／UI 保留适用图片和布局流程。
- **按需处理音频**：非游戏客户端按[App 音频工作流](skills/app-domain-toolkit/references/app-audio.md)区分提示、播放、录音／语音和平台通知，无需求则跳过；游戏按[音效生产流程](skills/app-audio/references/sfx-production.md)设计与制作适用素材。分别记录文件技术、实际运行与用户听感，不默认增加声音或后台能力。
- **组织跨场景功能**：明确导航框架、主页、共享路由和弹窗的职责，复用共享实现并验证实际组合。
- **持续交付**：支持局部修复、功能增量、质量审核、项目整理和发布准备，保留继续工作所需的有效记录。
- **接入渠道**。在第 8 阶段切换平台标签，预览与回填材料、检查 SDK，并在当前模式的必需项齐全后导出候选。覆盖 Steam、itch.io、YouTube Playables、CrazyGames、微信／抖音小游戏、TapTap、Google Play 和 App Store。[平台审阅卡](skills/app-workflow-control/references/platform-release-review.md) · [渠道接入规范](skills/app-release/references/channel-platform-integration.md)
- **发布 YouTube Playables**。准备 Web SDK、ZIP、Test Suite 验证与开发者门户提审资料。[YouTube Playables 接入与发布](skills/app-release/references/channel-platforms/youtube-playables.md)
- **发布与运营 TapTap**。运行时覆盖 Unity C#、三引擎 Tap 小游戏 TypeScript 和 Node.js 协议。通过官方 CLI 管理资料、包体、审核、测试及运营。[运行时与代码复用](skills/app-release/references/taptap-runtime-integration.md) · [材料与政策](skills/app-release/references/taptap-materials-policy.md) · [官方 CLI](skills/app-release/references/channel-platforms/taptap.md)
- **选择 SDK**：所有渠道先[列必接项、集中多选并等待确认](skills/app-release/references/channel-sdk-selection.md)，再按引擎／语言统一复用代码接入；已有明确选择直接沿用，广告聚合互斥、必要依赖与材料一并说明，未确认不默认安装或接线。

安装插件后，助手按当前任务检查环境。引擎、SDK、素材工具及实际运行环境按所选技术栈准备。游戏专项按需调用，包括素材批检、NPC 与对话、包体归因及 GLB 结构回读。[游戏专项能力对照](docs/gamedev-skill-integration.md)

### 离线生成模型 LOD

Unity、Cocos、Three.js 和 Roblox 工作流可按需调用插件内置的 `$app-creator-workshop:app-meshoptimize`。可以说“把这份静态 GLB 减面，生成保留 50% 和 20% 的两档 LOD”。在本仓库根目录也可直接运行 CLI，只需 Node.js 标准库。

```powershell
node packages/meshoptimize/cli.mjs tree.glb --keep 100%,50%,20% --out ./lods
```

每档从原模型独立生成。比例按所有网格的三角形总数计算，共享网格只计一次。工具输出 `tree_LOD0.glb` 等模型和 `report.json`。100% 档逐字节复制源文件，其余档位用 QEM 折叠到原有顶点，并保留对应 UV、法线、顶点色和材质。开放边界与属性接缝受到保护。报告中的 `constraints` 表示继续折叠会违反约束或低于目标面数，实际值见 `actualTriangles`。已有同名输出时命令退出，可指定另一个目录保存新结果。

首版支持自包含的 glTF 2.0 静态三角网格 GLB。含动画、蒙皮、形变目标、glTF 扩展、稀疏访问器或外部贴图的模型需先转换。导入引擎后，在项目中设置 LOD 切换阈值。

## 选择技术栈

| 技术栈 | 适用项目 | 规范入口 |
| --- | --- | --- |
| Unity | 2D、3D 游戏与交互项目 | [app-stack-unity](skills/app-stack-unity/SKILL.md) |
| Cocos Creator | 基于 Creator 的游戏项目 | [app-stack-cocos](skills/app-stack-cocos/SKILL.md) |
| Phaser | Web 2D 游戏 | [app-stack-phaser](skills/app-stack-phaser/SKILL.md) |
| Three.js | Web 3D 场景与游戏 | [app-stack-threejs](skills/app-stack-threejs/SKILL.md) |
| Roblox | Roblox Studio 游戏体验与 Place 内容 | [app-stack-roblox](skills/app-stack-roblox/SKILL.md) |
| Flutter | 跨平台应用 | [app-stack-flutter](skills/app-stack-flutter/SKILL.md) |
| Expo | 基于 React Native 的 Android、iOS 应用；Web 按需启用 | [app-stack-expo](skills/app-stack-expo/SKILL.md) |
| Taro | 非游戏跨端应用，首批覆盖微信小程序和 H5 | [app-stack-taro](skills/app-stack-taro/SKILL.md) |
| ESP32 | ESP32 自带屏幕的嵌入式 GUI 固件 | [app-stack-esp32](skills/app-stack-esp32/SKILL.md) |
| Node.js | API 服务器、后台任务与消息消费者 | [app-stack-nodejs](skills/app-stack-nodejs/SKILL.md) |

已有 Taro 项目可在源码仓库执行 `node packages/installer/install-project-skills.mjs "<项目目录>" --stack taro` 安装该栈技能。编译使用项目锁定的 Taro CLI 和脚本，按目标分别核对微信小程序产物和 H5 产物。

按实际项目选择一个或多个栈。专业能力的适用范围以对应入口及原生规范为准。使用 Three.js 模板构建游戏时，需要 Node.js 20.19.0 起的 20.x 版本，或 Node.js 22.12.0 及以上版本。[Three.js 项目模板](skills/threejs-game-runtime/assets/starter/package.json)

## 开始第一个项目

在目标项目的 Codex 聊天中调用工坊入口，说明产品目标与平台。

```text
使用 $app-creator-workshop:app-creator-workflow 开始一个 Flutter 习惯打卡应用。
目标平台是 Android 和 iOS，先实现习惯列表、每日打卡和历史记录。
先梳理需求和功能范围，再建立工程并验证核心流程。
2D 游戏使用平面布局和正式工程验证，功能明确后再进入正式视觉设计。
```

```text
使用 $app-creator-workshop:app-creator-workflow 开始一个 Phaser 2D 游戏。
先实现大厅进入关卡、完成关卡、结算和返回大厅的完整流程。
先验证玩法与跨场景状态传递，再设计正式场景和资源。
```

```text
使用 $app-creator-workshop:app-creator-workflow 开始一个 ESP32 自带屏幕的 GUI 项目。
先确认芯片、开发板、屏幕、输入方式和资源预算，评估 ESP-IDF + LVGL。
先验证功能、导航和状态，再推进正式界面与字库、图片导入。
先完成本地构建与可用的主机验证；真机运行和烧录另行授权。
```

```text
使用 $app-creator-workshop:app-creator-workflow 开始一个 Node.js 订单 API 服务器。
先明确接口、业务模块、权限、数据一致性和部署约束，再选择框架与数据库。
先完成隔离测试与模块集成；不创建页面、设计稿或视觉验收。
真实数据库迁移和生产部署另行授权。
```

初始化时会确认目标、平台、技术栈和核心功能。含客户端界面的项目再确认语言、屏幕与输入。Flutter、Expo 可选择横屏、竖屏或双方向；Taro 核对实际目标端的视口、方向支持、安全区与输入；Unity、Cocos、Phaser、Three.js 游戏只选择横屏或竖屏之一，Roblox 按平台与项目实际支持的设备和方向处理。ESP32 按实际屏幕分辨率、旋转、保留区域与输入硬件设计，不套用游戏画布或手机安全区。背景允许等比缩放覆盖视口，关键 UI 按适用安全区与实际宽高重排。界面语言默认建议简体中文 `zh-CN`，英语 `en`、日语 `ja`、俄语 `ru`、西班牙语 `es` 可选；以用户实际选择为准，已有明确选择时直接沿用。Node.js 服务器不询问界面方向或强制创建语言清单，按实际 API 合同处理本地化需求。

Roblox 项目由 Studio 内置 MCP 执行场景、脚本及试玩操作。单独连接 Studio 后，按实际版本探测工具。未连接时可分析需求、准备方案和编写代码，Studio 运行、Place 保存回读及画面体验仍待验证。[Roblox Studio 官方接入说明](https://create.roblox.com/docs/studio/mcp)

也可以从已有项目中的具体任务开始：

```text
使用 $app-creator-workshop:app-creator-workflow 修复当前项目的返回导航问题，保留未受影响的界面设计。
```

## 项目如何推进

从零游戏按“玩法与题材立项 → 产品定义 → 制作技术方案 → 基础工程与架构实现 → 模块实现与体验整合 → 跨模块集成 → 模块集成与整体验收”推进。已确认的产品需求与本批范围决定交付，用户规划多个版本时再关联实际版本。发布按单独明确委托办理。详见[七阶段](skills/app-creator-workflow/references/workflow.md#七阶段)。

从零游戏在第 1 阶段用[工坊卡片](skills/app-workflow-control/references/game-project-stages.md#stage-1-concept-review)确认玩法与题材构想，再进行一次 Grilling。第 2 阶段用[工坊卡片](skills/app-workflow-control/references/game-project-stages.md#stage-2-product-review)选择本版盈利模式，逐项确认 GDD 和持续游玩设计，最后在卡片内试玩完整 HTML 游戏循环并确认。第 3 阶段据此走查游戏技术方案，再用[工坊卡片](skills/app-workflow-control/references/game-project-stages.md#stage-3-technical-plan-review)确认方案和固定模板版本。第 4 阶段落地并核对结构与接口，编译和打包由后续需要构建产物的工作项安排。

完整游戏的 GDD 会规划从上手到收尾或回访的体验变化。后续在正式工程试玩代表内容，在集成和整体验收中核对关键衔接、完整周期和实际玩家反馈。详见[完整游戏体验设计与验证](skills/app-domain-toolkit/references/complete-game-experience.md)。

非游戏项目在第 2 阶段逐项确认产品需求文档，最后确认具体设计如何解决用户问题、提供价值以及如何验证。

Node.js 服务器沿用公共控制器与质量门，通过 MODULE 实现业务、INTEGRATION 验证当前模块组合。架构覆盖传输、业务、数据访问、外部适配与装配。详见 [Node.js 架构](skills/app-stack-nodejs/references/architecture.md)。

| 阶段 | 主要成果 |
| --- | --- |
| V1 确认模块方案 | 详细设计模块，明确业务规则、流程、状态和验收条件。优先复用现有实体、归入现有实体的字段或按需计算，确需独立建模才新增实体。用一张 [Codex 审阅卡片](skills/app-creator-workflow/references/module-entity-review.md)按标签展示全部已登记实体，分别确认后再提交模块最终确认。没有需登记的实体时留空并说明原因 |
| V2 制作并确认模块稿 | 沿用第 4 阶段全局视觉方向，展示 V1 确认的当前模块全部适用要素、状态、步骤、转换和进度，供 V3 拆解交接 |
| V3 拆解与布局 | 拆解 V2 确认的同一稿件。3D 交接模型与材质接口，图片／UI 保留适用拆解与布局确认，Figma 提取原生结构 |
| V4 实施准备 | 准备资源、共享组件、接口和测试数据，按风险开展首件或技术验证 |
| V5 完整实现与验收 | 接入实际宿主，完成本轮全部功能及体验整合，验证状态、进度、正常与异常路径并完成人工视觉验收 |

大场景按需要用静态布局、3D 灰模视角或设计图描述不同区域与状态，共享同一正式场景和资源。新项目先确定关键功能与结构，减少正式生产随空间变化反复返工。

关卡制作在 V1 确定玩家路径、装配来源和可复用部件。V3 优先按已冻结的装配方案决定素材与预制件的复用、制作和接入，再从 V2 核对外观与必要状态。首关在正式入口验证，再用实际部件组合或配置变化复验复用，后续关卡按差异补资源。[关卡装配与素材交接](skills/app-domain-toolkit/references/level-assembly.md)

初期广告按已规划点位调用统一接口并返回模拟成功；规划了真实广告的后续版本，再按目标平台接入 SDK。V3 完成模型或界面交接后，3D 世界按[风险决定 V4 首件验证](skills/app-workflow-control/references/world3d-scenes.md#model-sample-reuse)，其他路线按[代表性接入验证](skills/app-asset-workflow/SKILL.md#代表性接入与分批协作)选择适用工作。V5 完成模块组合、回归和用户人工视觉验收。

大场景、长游戏流程和复杂 App 流程按[多状态与多步骤的分批生产](skills/app-domain-toolkit/references/incremental-production.md)明确整体骨架、关键状态与依赖，再按连续可玩／可操作路径分批实施；同一正式场景／页面可持续增量生产，每批核对受影响的邻区／页面连接与已有内容组合。游戏按风险复用后期状态复现、运行断言及持续运行检查，并在既有试玩中跟进跨批节奏和重复负担。本批完成仅代表该批范围，整体交付还须核对必要路径和当前正式组合。

3D 世界沿[同一条可玩路径](skills/app-domain-toolkit/references/incremental-production.md#world-3d-playable-path)交接空间方案、适用的灰模和资源首件及正式组合，按风险验证并分批复查受影响的邻区连接。

V2 的图片目标覆盖本轮所有二维元素及适用必要状态，一张无法清楚容纳时拆分多张并沿用共享来源。3D 空间通过空间规格及相机路径表达，按需提供机位预览。V3 按已确认空间拆分模型，区分可复用资产、本栈原生资产和新制外部网格。新制外部网格沿用用户已选的 Meshy 生成或 Blender MCP 直接建模路线，尚未选择时说明选项与推荐并取得答复；V4 制作前回读当前资产的决定。两条路线都在多视图之后按主体拆出可单独制作的部件，用[主体拆解卡](skills/app-workflow-control/references/stage5-review-cards.md#model-breakdown)展示编号图、分件清单、装配关系和原始视图。用户确认后才按清单制作并回装。选择 Meshy 时，直接生成符合游戏预算的无贴图低模，由 Blender 整理拓扑、展开 UV 并回读运行时网格。需要贴图的资产默认在本地制作 PBR 材质和切线空间法线图，也可在确认 Blender 低模与 UV 后选用 Meshy 重贴图生成 PBR。三步各用一张[工坊审阅卡](skills/app-workflow-control/references/stage5-review-cards.md#meshy-production-reviews)，确认当前输出后再继续。其他模型来源按贴图路线确定工具。建模路线需变更时由用户决定并更新 V3。[网格检查与修整](skills/app-3d-modeling/SKILL.md#meshy-生成与优化) · [贴图制作路线](skills/app-3d-texturing/SKILL.md#贴图制作路线) · [3D 设计与模型交接](skills/app-workflow-control/references/world3d-scenes.md#world-camera-designs) · [建模参考图](skills/app-3d-modeling/SKILL.md#建模参考图)

跨设计稿出现的相同元素按[共享设计来源](skills/app-asset-workflow/references/asset-provenance.md#shared-design-elements)沿用同一有效设计与固定空间关系，视角及已定义状态可以变化；改版时核对受影响稿件、资源和消费者，复用现有确认与回归，不逐稿重新设计或增加逐元素审批。

第 4 阶段用全局视觉设计稿建立并冻结共同视觉基线，App 多页面可用代表页表达。游戏和有界面的非游戏 App 在全局视觉出稿前打开[风格与配色审阅卡片](skills/app-workflow-control/references/stage4-style-review.md)，查看推荐、理由和本地预设，确认采用的风格与配色。V1 数据实体审阅有修改时返回调整方案并重新审阅。V2 依据 V1 方案、数据实体和全局基线登记文字设计方案和草图。有多个可见状态的显示对象用标签逐项审阅，单状态直接做出稿检查。正式稿制作后另行送审。详见[草图与多状态审阅](skills/app-workflow-control/references/version-visual-gate.md#v2-生成并确认模块稿)及[多页面推进顺序](skills/app-domain-toolkit/references/incremental-production.md#多页面推进顺序)。

跨场景功能先验证跳转、参数、状态与返回等行为，再支持相关对象的视觉工作；不要求目的地先完成 V5。导航共享机制、常驻框架、主页内容和瞬态显示层按实际职责划分，最终在正式组合中重跑完整路径。详见[功能范围与跨对象依赖](skills/app-workflow-control/references/function-dependencies.md)。

正式 2D 静态单图在 V3 按素材及状态选择制作方式。规则几何与精确边缘用 SVG 重绘，复杂插画、纹理和光影用生图工具。项目已明确冻结统一路线时沿用该决定，V4 按确认稿和逐素材计划制作。[正式单图选型](skills/app-domain-toolkit/references/svg-single-image-reconstruction.md)

后续增量可复用同项目、技术栈及对象中仍有效的视觉确认，仅重做受影响的部分。功能代码变化时按实际范围回归，未变化的共享来源继续复用；数组重排和安全的等价路径不会要求改写合同证据。详见[完整工作流](skills/app-creator-workflow/references/workflow.md)。

每轮先判断行为、依赖与消费者影响，沉淀必要的关键行为和缺陷回归测试，并只做保障本次交付所需的局部重构。收尾更新受影响的当前启动／构建／测试说明、架构边界及剩余问题，历史冻结证据保持不变，使下一轮不依赖原会话即可接手；规则见[持续迭代与可接手收尾](skills/app-creator-workflow/references/workflow.md#持续迭代与可接手收尾)。小任务不新增报告、账本或审批。

## 验证与验收

Unity 运行时文本及国际化默认使用 [UniText](skills/unity-development-workflow/references/text-and-localization.md)。具体实施前核查插件安装、依赖、编译与实际绑定能力；安装不正确时由用户选择修复或回退 TMP。翻译统一读取[固定 JSON 模板](skills/unity-development-workflow/assets/localization-catalog-template.json)，所有面向用户的文案消费者只绑定文案键和参数，禁止按语言条件内联翻译；TMP 回退沿用同一配置源。

- 普通文案、注释或查询直接完成；局部模块修复可使用轻量流程，普通功能与跨模块任务按实际范围推进。
- 助手根据影响推荐 T0–T3 验证等级，并自动执行已授权的测试与检查，报告真实结果和未执行项。
- 截图默认由用户人工检查。Flutter 默认按可用性验收，仅明确选择 `exact` 时要求完整精确还原对照。
- 已知轻微偏差先记录并继续不受影响的工作，随后汇报；明确验收条件未满足时保留未通过或未决状态。
- 真机、付费、签名、上传和实际发布需要对应明确授权。发布准备与实际发布分别管理。
- Expo 区分 Expo Go 预览、development build、release 构建和 Web；原生 SDK 与启动屏按实际构建验证，云构建、云模拟器、OTA、上传和发布另按具体授权执行。CNG 与直接维护原生工程分别确定正式源，不能统一清理 `android/ios`。
- ESP32 区分逻辑测试、固件构建、主机 GUI 模拟和实际设备运行；主机通过不代表屏幕、触控或硬件性能通过，烧录、擦除和 OTA 需对应明确授权。
- Node.js 区分静态检查、业务/接口测试、隔离数据集成与真实依赖联调；不以 mock 通过宣称真实系统已联调，不自动执行真实数据库迁移、外部写入或部署。
- 提交时仅选择当前运行、构建、验证和继续工作所需的记录；过时且无有效引用的中间产物不纳入提交。

[工作流控制器](skills/app-workflow-control/SKILL.md)负责状态、实施单元和证据关系。`plan`、`record` 帮助生成和关联记录；`status`、`check` 用于读取状态和检查材料。控制器不会代替助手执行项目制作、引擎运行或构建，技术检查通过也不代替用户视觉确认。

游戏和非游戏 App 共用[系统与模块防遗漏机制](skills/app-creator-workflow/references/system-module-coverage.md)：需求／全局基线先识别必要能力，实施前通过必填 `systemCoverage` 关联需求、设计、模块、任务与验收命令。共同领域及游戏／App 专项逐项说明适用性，后置或未决前置不能支持本批实施；来源摘要和映射进入执行快照，记录与完成时继续复验。机器检查已声明关系，原始需求完整性与设计质量仍须实际审查。

## 按任务使用专业能力

调整游戏手感时，从[手感诊断](skills/app-feedback/references/game-feel.md)区分玩法判定和表现问题。打开[离线调参工作台](skills/app-feedback/assets/feedback-tuner.html)对比 A/B 预设，再按[项目接入](skills/app-feedback/references/native-tuning.md)和[轨迹验证](skills/app-feedback/references/feedback-validation.md)检查正式消费者。工作台支持本地保存与 JSON 导出，示意效果需在目标项目中复核。

通常从 `$app-creator-workshop:app-creator-workflow` 开始，也可直接调用插件内的专项能力。

| 任务 | 能力入口 |
| --- | --- |
| 需求、架构与工程基础 | `$app-creator-workshop:app-product-planning`、`$app-creator-workshop:app-architecture`、`$app-creator-workshop:app-project-foundation` |
| 玩法与数值 | `$app-creator-workshop:app-gameplay-development`、`$app-creator-workshop:app-game-balance` |
| 2D 与 3D 关卡 | `$app-creator-workshop:app-level-design-2d`、`$app-creator-workshop:app-3d-scene-workflow` |
| 音频（按需） | 游戏专项使用 `$app-creator-workshop:app-audio`。非游戏客户端按当前栈的能力实施。[App 音频工作流](skills/app-domain-toolkit/references/app-audio.md) |
| 视觉目标、素材与布局 | `$app-creator-workshop:app-asset-workflow`、`$app-creator-workshop:app-ui-layout` |
| 可选代码草图 | `$app-creator-workshop:app-ui-code-sketch` |
| 动画、角色绑定与 Spine | `$app-creator-workshop:app-animation`、`$app-creator-workshop:app-character-rigging`、`$app-creator-workshop:app-spine-reskin` |
| 三维模型、贴图与资源管线 | `$app-creator-workshop:app-3d-modeling`、`$app-creator-workshop:app-3d-texturing`、`$app-creator-workshop:app-3d-asset-pipeline`。只制作模型时可直接进入[独立模型任务](skills/app-3d-modeling/SKILL.md#独立模型任务)。 |
| 交互反馈 | `$app-creator-workshop:app-feedback` |
| 广告与运行时插件 | `$app-creator-workshop:app-ad-integration`、`$app-creator-workshop:app-runtime-plugins` |
| 图片优化与项目清理 | `$app-creator-workshop:app-image-optimization`、`$app-creator-workshop:app-artifact-cleanup` |
| 质量审核与发布 | `$app-creator-workshop:app-quality-review`、`$app-creator-workshop:app-release` |
| 从玩家或用户角度推演体验方案 | `$app-creator-workshop:app-experience-review`，用于核心循环、V1 收尾或独立评审。[体验评审](skills/app-experience-review/SKILL.md) |
| 复现偶发问题、跨模块故障与性能退化 | `$app-creator-workshop:app-diagnosing-bugs`，定位故障后按相同条件复验。[问题诊断](skills/app-diagnosing-bugs/SKILL.md) |

插件支持压缩静态 PNG、JPEG 和 WebP。明确要求“压缩这个文件夹里的图片”即可生成独立候选，保留原件。在本仓库可运行 `npm exec --offline -- image-compress "./photos" --recursive --output "./candidates"`。在普通素材目录中也可通过脚本绝对路径调用。[命令与报告说明](skills/app-image-optimization/SKILL.md#独立压缩图片)

其余能力按任务和所选技术栈调用。原生模式读取器默认展开当前模式、直接引用的章节及清单要求的必读资料；其他公共参考可用 `--reference '<路径[#章节]>'` 按需读取。

## 仓库维护

### 目录与维护入口

| 维护内容 | 位置 |
| --- | --- |
| 工作流与技术判定 | [完整流程](skills/app-creator-workflow/references/workflow.md) · [按任务查找规则](skills/app-creator-workflow/references/decision-index.md) |
| 阶段控制、审阅卡与数据格式 | [运行时](skills/app-workflow-control/scripts/runtime/) · [卡片资源](skills/app-workflow-control/assets/) · [数据约束](skills/app-workflow-control/schemas/) |
| 插件打包与宿主接入 | [Codex](packages/codex-plugin/) · [Orca](packages/orca-plugin/) |
| 安装与命令行工具 | [安装器](packages/installer/) · [命令行入口](packages/cli/) · [模型优化](packages/meshoptimize/) |
| 测试与样例 | [测试入口](tests/) · [控制器测试](tests/control/) · [测试夹具](tests/fixtures/) |
| 规则对照与审查 | [技术判定清单](docs/technical-decision-rules.md) · [逐项审查](docs/technical-decision-review.md) · [游戏开发技能对照](docs/gamedev-skill-integration.md) |

在 `skills/` 和 `packages/` 下修改源码。构建命令会重新生成 `.agents/plugins/app-creator-workflow/`、`.agents/orca-plugins/app-creator-workshop/` 和 `packages/cli/generated/`。本地验收资料放在 `Artifacts/`，整理前按[产物清理规范](skills/app-artifact-cleanup/references/project-cleanup.md)核对审阅记录和证据引用。

### 安装依赖与验证

在仓库根目录运行以下命令安装源码依赖并执行测试。

```powershell
npm ci
npm test
npm run test:flutter-layout
```

修改技能后运行 `npm run audit:skills`，检查技能名、描述、相对链接、章节和入口大小。每个入口的仓库预算为 8,000 个 UTF-8 字节。将条件性细节放入同技能的 `references/task-details.md`，入口保留任务选择、关键约束与专项链接。审计命令报告超长警告，仓库测试会阻止超预算的入口通过。

维护技术栈或任务路由时，参照[工作流路由评估](tests/task-routing-evals.md)复验安装后的引用与代理选择。盲测导出和评分只处理本地 JSON，不会调用模型。

Windows 并发测试若出现 `Unable to deserialize cloned data due to invalid or unsupported version`，保留失败日志并核对实际 `process.execPath` 与版本；本机曾在 Node 24.14.1 遇到该问题，上游有[相同报告](https://github.com/nodejs/node/issues/64061)及[修复追踪](https://github.com/nodejs/node/issues/65934)。可用已带修复的 Node 补丁版本重新执行原测试命令与并发数，本次使用已有 Node 24.22.1；父进程和子进程须使用同一版本，`npm.cmd` 可能选择自身目录旁的旧 Node。使用所选 Node 的绝对路径运行实际 `npm-cli.js` 并在本次进程 PATH 前置其目录即可，不要求改系统配置；独立文件复验不能代替完整测试，不删测、吞错或自动重试到通过。

### 构建与扩展插件

`npm run build:codex-plugin` 将插件生成到 `.agents/plugins/app-creator-workflow/`。Codex 从本地市场清单找到构建产物。[市场清单](.agents/plugins/marketplace.json)

开发时按[本地安装步骤](#本地安装-codex-插件)构建并安装当前源码。生成的插件目录由 Git 忽略。

- 在 `mcpServers` 中登记新能力。各能力可使用自己的 stdio 服务，运行入口和面板资源随所属技能打包。[MCP 清单](packages/codex-plugin/mcp.json)
- 通过工坊入口挂载 Codex 内嵌面板。添加当前目录内的只读能力时可参考实体查看工具。[工坊入口](skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs) · [实体查看工具](skills/app-workflow-control/scripts/runtime/module-entity-panel-tools.mjs)
- 修改技能或插件功能后，更新插件清单版本，重新构建和安装。通过实际 MCP 工具调用验证新功能和现有入口。[插件清单](packages/codex-plugin/plugin.json)

构建被强制中止后，如果构建锁仍在，先核对锁中记录的 PID。确认构建进程已退出后，可以删除 `.agents/plugins/.app-creator-build.lock` 并重新构建。

进一步阅读：[公共专业约定](skills/app-creator-workflow/references/professional-conventions.md)、[完整工作流](skills/app-creator-workflow/references/workflow.md)。
