# 游戏技术方案与固定架构模板

<a id="stage-3-technical-plan"></a>

## 阶段 3 制作技术方案

以第 2 阶段已确认的产品范围、需求编号及核心循环原型为输入。在同一份 `architectureRef` 方案写清各项工程决定、依据、实际消费者与验证方式。先顺着一条代表性玩家路径，从启动、输入一直追到状态写入、反馈和退出，再选择一个会改变架构的适用异常，例如读取失败、回合重试或场景切换中断。用这两条路径检查模块交接、数据归属和公共宿主。按下表展开适用项，复用已确认的产品决定和本栈现成能力。

缺少具体技术要求时，按[游戏设计默认推荐稿](workflow.md#game-recommended-design)结合已确认玩法、目标平台、固定架构模板和性能约束，主动给出一套可实施的方案。会明显改变范围、成本、性能或验收的取舍在同一方案中列出备选及推荐理由。

涉及真实多人会话、同步或掉线恢复时，按[技术架构技能](../../app-architecture/SKILL.md)安排多人联网职责，并按[多人联网规范](../../app-architecture/references/game-multiplayer.md)在当前技术方案明确状态权威、协议、会话恢复和验证路径。

| 方案内容 | 交付到什么粒度 |
| --- | --- |
| 工程与平台 | 记录引擎及依赖版本、目标平台和输入、模板路径及版本、实际入口和目录映射。写清启动依赖顺序，发布目标已明确时记录会改变方案的平台限制。 |
| 模块与接口 | 把本轮需求映射到模块，写清每个模块的职责、上游依赖、下游消费者和实现顺序。每个关键交接写出提供方、调用方、触发时机、输入、结果，以及适用的失败或重复调用处理。 |
| 全局数据与状态 | 为影响多个模块、跨场景或跨会话的状态，记录唯一权威所有者、共享消费者、允许读写的入口、派生视图、初始化与清理时机。需要持久化时明确存储位置、保存时机和恢复策略，交阶段 4 形成可复核的[全局实体契约](../../app-workflow-control/references/foundation-data.md)。场景源、资产清单、静态配置及本地化等共享输入按实际需求说明权威来源与消费约定。 |
| 运行与显示 | 说明场景切换、全局输入和生命周期，确定默认镜头、渲染、设计分辨率和视口策略。使用物理的项目还要确定实际的 2D 或 3D 路线，以及需要全局统一的重力、仿真更新和碰撞过滤。将模块映射到固定显示层，注明挂载宿主、所有者、输入和清理。涉及初始还原时引用[一次性布局写入规则](../../app-domain-toolkit/references/editor-display-authoring.md#layout-script-stop-after-v4)，使后续迭代沿用正式布局源。 |
| 平台依赖与质量预算 | 对影响实现的 SDK、系统能力和外部接口核实版本及限制，记录降级或失败策略。按目标平台约定适用的帧时间、内存、加载、包体或资源预算，为关键指标写目标、适用设备或场景、测量方式和验证阶段。 |
| 风险与实施顺序 | 记录会改变模块边界、宿主、数据权威或平台路线的假设。可查明的技术事实先验证，按[技术选型规则](professional-conventions.md#solution-selection)保留依据。选项会改变已确认产品范围或体验时，沿阶段启动时的 Grilling 及现有变更流程取得适用决定。 |

例如，需求是「完成撤离后结算本局奖励」。方案可以约定撤离模块发出带局次 ID 的结算请求，进度模块拥有存档并按局次 ID 防止重复入账，HUD 订阅已提交的结果。基础工程交付存档装配入口和 HUD 宿主，模块方案细化结算资格、数据属性、重试反馈与错误状态，集成时覆盖一次成功结算及一次中断后重试。

### 提交与下游交接

- **阶段 4 基础工程**根据方案走查全局数据实体及消费者，确认或说明空清单后冻结契约，再列出本次要落地的入口、目录、公共宿主、接口和[项目基础设置](../../app-project-foundation/SKILL.md#project-base-settings)，保存后从实际路径或原生编辑器回读。玩法运行、性能采样、编译和打包交由消费这些能力的后续工作项执行。
- **阶段 5 V1 模块方案**可按需求编号找到所属模块、依赖接口、工作顺序、已冻结的全局数据契约和适用挂载点，引用所需共享实体并在本模块继续细化领域规则、数据属性、状态及验收。V3 再在指定宿主内细化节点及布局。
- **阶段 6–7 集成**可沿代表路径找到参与模块、接口合约、异常恢复和测量点，核对端到端结果、层序、输入、焦点、场景切换及清理。

沿以上三项核对关键接口的生产方和消费方是否一致、每个共享状态是否有明确权威、关键预算能否测量。会阻断交接的取舍明确后，把实际技术方案和固定模板版本交给用户在[阶段 3 审阅卡片](../../app-workflow-control/references/game-project-stages.md#stage-3-technical-plan-review)确认。再用 `game-stage` 提交方案、人工确认及模板身份，一并绑定当前阶段 1–2 基线。

## 本栈固定工程与显示树

从零研发的游戏按实际技术栈使用一份固定模板。模板的 `project` 定义入口、代码归属及生命周期，`display` 定义原生显示宿主及挂载点。各栈遵循统一的内容、HUD、弹窗、提示与加载顺序；实际节点、渲染和输入机制以本栈模板为准。

| 技术栈 | 唯一模板 | 模板版本 |
| --- | --- | --- |
| Unity | [game-architecture.json](../../app-stack-unity/templates/game-architecture.json) | `unity-game-1.0` |
| Cocos Creator | [game-architecture.json](../../app-stack-cocos/templates/game-architecture.json) | `cocos-game-1.0` |
| Phaser | [game-architecture.json](../../app-stack-phaser/templates/game-architecture.json) | `phaser-game-1.0` |
| Three.js | [game-architecture.json](../../app-stack-threejs/templates/game-architecture.json) | `threejs-game-1.0` |
| Roblox | [game-architecture.json](../../app-stack-roblox/templates/game-architecture.json) | `roblox-game-1.0` |

模板中的 `project.entryPoints`、`project.directories`、`project.lifecycle`、`display.screenHost`、`display.host` 和 `display.layers` 为固定架构约束。`<模块ID>` 等占位符替换为稳定的实际标识；Roblox 分别使用服务端和客户端启动入口。五层依次为 `content`、`hud`、`popups`、`toasts`、`loading`，每层记录挂载位置、所有者、输入及清理。`optional` 为 `true` 的层在本项目无职责时可不创建；弹窗初始只创建空容器，实际实例在打开时创建。

引擎版本或平台能力与固定方案冲突时，在技术方案记录具体冲突和受影响范围，通过现有架构决定流程处理。

Roblox 阶段 4 核对 `StarterGui/GameUI` 的已保存模板，运行时挂载到玩家的 `PlayerGui/GameUI`，并在阶段 5 的 V5 核对实际实例。Phaser 的 `UI` 指固定公共 UI Scene，Three.js 的 `HudOverlay` 指画布上方的公共 DOM 容器。

`display.contentRoot` 固定每个内容场景的根节点名。阶段 4 回读内容根和公共屏幕层，V5 核对实际模块仍挂到内容根或其 V1 指定的屏幕层。

项目能力及场景内容按需求扩展到固定入口与挂载点；模块新增内部组件不构成全局架构变更。更换公共宿主、增减全局层、修改启动入口或跨模块权威状态归属时，回阶段 3 更新方案并按影响重验。已有项目先发现并记录实际结构，局部任务直接依据已有受影响结构推进；经明确委托采用固定模板时按变更范围迁移并验证。
