# 游戏技术方案与固定架构模板

<a id="stage-3-technical-plan"></a>

按[阶段 2 游戏视角决定](../../app-workflow-control/references/game-camera.md)读取主视角和所有已选辅助视角各自的参数。2D 技术方案交代可见格数、输入到地块的映射、图层排序、镜像和地图边界。3D 技术方案交代投影、跟随目标、角度、距离、遮挡与镜头碰撞。多选或混合模式说明初始机位、切换触发、操作映射与恢复条件。只有实质改变观察关系和操作方式才回到视角卡复核。

## 阶段 3 制作技术方案

Unity 项目先按 [UniTask 必备依赖检查](../../app-stack-unity/references/engineering.md#unity-async)核实安装情况，在技术方案中列明版本、引用方和验证方式。尚未安装时立即提醒用户补装，保留该依赖及异步契约。

资源目录按实际加载入口确定。遵循 [Unity](decision-o.md#decision-o01) 或 [Cocos Creator](decision-o.md#decision-o02) 的目录规则。若有动态加载，在技术方案中用一个真实资源说明路径、加载键、类型、消费者、失败处理和释放责任。仅由它引用的依赖保留原目录。没有按键加载需求时，不预建特殊目录或单独增加技术选项。

以第 2 阶段已确认的产品范围、需求编号、核心循环原型及[阶段 2.5 已确认创意](../../app-workflow-control/references/product-expansion.md#交接与复核)为输入。在「模块规划」中写清职责和必要依赖。代理为每条已确认创意单独写一行隐藏注释，如 `<!-- idea:history modules:orders,result -->`。跳过时无需注释。在同一份 `architectureRef` 方案写清各项工程决定、依据、实际消费者与验证方式。先顺着一条代表性玩家路径，从启动、输入一直追到状态写入、反馈和退出，再选择一个会改变架构的适用异常，例如读取失败、回合重试或场景切换中断。用这两条路径检查模块交接、数据归属和公共宿主。按下表展开适用项，复用已确认的产品决定和本栈现成能力。

缺少具体技术要求时，按[游戏设计默认推荐稿](workflow.md#game-recommended-design)结合已确认玩法、目标平台、固定架构模板和性能约束，主动给出一套可实施的方案。按[方案取舍与依赖](../../app-architecture/references/task-details.md#方案取舍与依赖)逐项检查本期功能、资源制作与运行方式。即使固定模板已确定，或多条路线最终使用同一种资源格式，也要辨别制作方式。已有有效决定直接沿用。其余存在多条可行路线的目标生成 `technicalRoutes`，按推荐路线起草，直接送技术方案卡，在「技术路线」页选择。把实际选择落实到制作源、工具链、运行依赖和验收方法，后续模块沿用。技术方案的 `## 模块规划` 后紧接 `## 内容扩展规划`，按[首批与扩展方式](../../app-workflow-control/references/game-content-plan.md#阶段-3-确认首批和扩展方式)统一确认。后续具体批次待首批归档后再定。

涉及真实多人会话、同步或掉线恢复时，按[技术架构技能](../../app-architecture/SKILL.md)安排多人联网职责，并按 [C05 会话状态权威](../../app-architecture/references/game-multiplayer.md#session-state-authority)在当前技术方案逐类明确写入方、消息协议、预测范围、冲突裁决、重连恢复和验证环境。

| 方案内容 | 交付到什么粒度 |
| --- | --- |
| 工程与平台 | 记录引擎及依赖版本、目标平台和输入、模板路径及版本、实际入口和目录映射。写清启动依赖顺序，发布目标已明确时记录会改变方案的平台限制。 |
| 模块与接口 | 把本轮需求映射到模块，写清每个模块的职责、上游依赖、下游消费者和实现顺序。每个关键交接写出提供方、调用方、触发时机、输入、结果，以及适用的失败或重复调用处理。 |
| 内容制作与加载 | 多关卡、多场景或数据驱动内容按[制作方式与关卡编辑器选型](../../app-domain-toolkit/references/level-assembly.md#authoring-route)评估作者的修改频率、现有工具和维护成本。沿代表内容追到正式制作源、校验、预览、导入或生成及运行消费者。区分同宿主换数据和切换场景，明确内容标识、资源引用、进度交接、旧实例清理及加载失败后的恢复方式。 |
| 全局数据与状态 | 为影响多个模块、跨场景或跨会话的状态，记录唯一权威所有者、共享消费者、允许读写的入口、派生视图、初始化与清理时机。需要持久化时明确存储位置、保存时机和恢复策略，交阶段 4 形成可复核的[全局实体契约](../../app-workflow-control/references/foundation-data.md)。场景源、资产清单、静态配置及本地化等共享输入按实际需求说明权威来源与消费约定。 |
| 运行与显示 | 说明场景切换、全局输入和生命周期，确定默认镜头、渲染、设计分辨率和视口策略。使用物理的项目还要确定实际的 2D 或 3D 路线，以及需要全局统一的重力、仿真更新和碰撞过滤。将模块映射到固定显示层，注明挂载宿主、所有者、输入和清理。涉及初始还原时引用[一次性布局写入规则](../../app-domain-toolkit/references/editor-display-authoring.md#layout-script-stop-after-production)，使后续迭代沿用正式布局源。 |
| 平台依赖与质量预算 | 对影响实现的 SDK、系统能力和外部接口核实版本及限制，记录降级或失败策略。按 [C08 性能目标与停止条件](../../app-domain-toolkit/references/performance-optimization.md#performance-budget-decision)为适用的帧时间、内存、加载、包体或资源指标写明预算来源、适用设备与场景、测量方式和验证阶段。尚无预算时保留待定目标并安排基线采样。 |
| 风险与实施顺序 | 方案确认前查明会改变模块边界、宿主、数据权威或平台路线的技术事实，按[技术选型规则](professional-conventions.md#solution-selection)保留依据。其余风险按下游依赖安排验证，说明何种结果需暂停相关实现、修正方案或改用备选路线。涉及已确认产品范围或体验变化时，沿阶段启动时的 Grilling 及现有变更流程取得适用决定。 |

例如，需求是「完成撤离后结算本局奖励」。方案可以约定撤离模块发出带局次 ID 的结算请求，进度模块拥有存档并按局次 ID 防止重复入账，HUD 订阅已提交的结果。基础工程交付存档装配入口和 HUD 宿主，模块方案细化结算资格、数据属性、重试反馈与错误状态，集成时覆盖一次成功结算及一次中断后重试。

<a id="architecture-approval"></a>

### C07 游戏技术方案确认与版本冻结

**先审查方案能否交接。** 对照阶段 2 已确认的产品决定和需求编号，从实际启动入口追到显示宿主、跨模块接口与权威状态写入。沿正常和异常路径核对以下交接。控制器能核验文件身份和确认记录，接口是否可用、职责是否合理仍需在方案审阅中判断。

- **阶段 4 基础工程**根据方案走查全局数据实体及消费者，确认或说明空清单后冻结契约。对照公共能力的约定，从实际路径或原生编辑器回读已保存的入口、目录、公共宿主、接口和[项目基础设置](../../app-project-foundation/SKILL.md#project-base-settings)。玩法运行、性能采样、编译和打包交由消费这些能力的后续工作项执行。
- **阶段 5 V1 模块方案**按需求编号找到所属模块、依赖接口、工作顺序、已冻结的全局数据契约和适用挂载点，引用所需共享实体，细化领域规则、数据属性、状态及验收。把模块风险的验证排在依赖该结果的实现之前。V2 再在指定宿主内细化节点及布局。
- **阶段 6–7 集成**沿代表路径核对参与模块、接口合约、异常恢复、端到端结果、层序、输入、焦点、场景切换及清理。按约定测量点验证多模块共同运行时的性能。预算待定时只记录实测基线，不判定达标。

**再核对确认对象。** 核实接口双方约定一致、共享状态权威明确、关键预算可测量后，把实际方案和固定模板版本交给用户在[阶段 3 审阅卡片](../../app-workflow-control/references/game-project-stages.md#stage-3-technical-plan-review)确认。`ROUTES_SELECTED` 时按原选择同步受影响章节并校验，校验一致后自动通过。仅新增选项、待决问题或超范围改动回原卡询问。整卡 `APPROVED` 后读取当前卡片的完整 `approval`、`templateVersion` 和 `templateSha256`，用 `approval.targetRef` 作为 `architectureRef`。通过 `game-stage` 提交并核对阶段 3 已完成，再进入阶段 4。

| 发生的变化 | 如何判定与处理 |
| --- | --- |
| 产品决定或核心循环改变 | 回到最早受影响的产品阶段更新决定。卡片的 `basis.productStageSha256` 必须匹配当前阶段 2 记录摘要。即使技术方案正文未变，也要据新基线复核并重新确认。 |
| 已批准的技术方案改名、移动或内容改变 | 方案路径和 SHA-256 必须同时与用户确认的目标一致。重新送审实际文件，不能只更新阶段记录的摘要。已随卡片审阅的技术路线定义、设计图源文件、预览或全局实体草案变化时也要重新送审。 |
| 固定模板变更 | 按项目实际技术栈核对发行模板。卡片、阶段记录和当前模板的版本号与文件摘要都要一致。同版本文件内容变化也要复核受影响的工程约束并重新确认。 |
| 已完成阶段 3 后更换启动入口、公共宿主、全局层或跨模块状态权威 | 回阶段 3 更新方案并重新确认，追踪受影响的基础工程、模块与集成验证。若同时改变产品决定，先处理上游变化。 |
| 既定宿主内新增局部组件 | 保持已确认的全局契约和冻结材料不变时，在模块工作项内细化并验证，不触发阶段 3 重审。 |

## 本栈固定工程与显示树

<a id="game-display-layer-ownership"></a>

### E02 游戏显示层级与挂载职责

**先确认工程依据。** 从零研发的游戏按实际技术栈使用下表中的固定模板。已有工程明确采用相应模板时，按已确认的适用范围核对。其他既有工程从实际启动入口追到场景根、屏幕宿主和显示服务，记录现有层序、输入去向与退出清理。局部改动沿用有效挂载点，不为对齐模板名称迁移节点或补建空层。

**按职责确定挂载。** 以下顺序为固定模板从后到前的显示顺序。既有自定义工程可逐项比对职责。场景内容和屏幕层可以分属不同原生宿主，不能只看节点名称或目录顺序。

| 层 | 归属与挂载 | 输入和退出 |
| --- | --- | --- |
| `content` 场景内容 | 场景所有者管理世界对象，挂到当前内容场景的 `ContentRoot`。 | 处理未被上层消费的玩法输入，退出时清理场景专属对象、资源和订阅。 |
| `hud` 常驻界面 | 当前场景或客户端宿主管理随玩法显示的控件，挂到屏幕宿主的 `HudLayer`。 | 控件消费自身命中，随所属宿主退出卸载并解绑。 |
| `popups` 弹窗 | 公共弹窗服务管理 `PopupLayer`。同一宿主的同一弹窗从加载到退场互斥。 | 模态输入隔离持续到退场完成，随后销毁实例并恢复焦点。 |
| `toasts` 短时提示 | 公共提示服务在 `ToastLayer` 为每次有效触发新建实例，相同提示可并发。 | 不抢焦点或阻断输入，展示结束即销毁本次实例。 |
| `loading` 加载宿主 | 统一加载服务在 `LoadingLayer` 互斥展示场景内等待层或独立跳转加载进度页。场景内默认使用透明紧凑组件。跳转默认使用带独立背景的全屏组件，不增加中转场景。按[阶段 4 加载显示交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分别设计和实现。 | 跳转优先，阻塞期间隔离下层输入，最后一个有效请求结束后恢复。 |

**分阶段取证。** 固定模板项目在阶段 4 回读已保存的入口、内容根、屏幕宿主和层序。V1 确定模块挂载点，V3 回读实际对象路径，按[工程结构与挂载证据](../../app-workflow-control/references/game-project-stages.md#game-display-evidence)核对。弹窗和 Toast 按[游戏生命周期](../../app-domain-toolkit/references/reference-domain-display-ownership.md#game-overlay-lifecycle)只常驻空容器，首次触发才加载模板，按[运行证据](../../app-workflow-control/references/game-project-stages.md#game-overlay-lifecycle)验证互斥、并发和销毁。编译成功无法证明实际挂载正确。输入与清理要按适用行为另行验证，例如打开模态弹窗时底层操作不触发，关闭后焦点恢复，再次打开只响应一次。视觉结果由用户人工检查。

### 固定模板与原生宿主

模板的 `project` 定义入口、代码归属及生命周期，`display` 定义原生显示宿主及挂载点。实际节点、渲染和输入机制以本栈模板为准。

| 技术栈 | 唯一模板 | 模板版本 |
| --- | --- | --- |
| Unity | [game-architecture.json](../../app-stack-unity/templates/game-architecture.json) | `unity-game-1.0` |
| Cocos Creator | [game-architecture.json](../../app-stack-cocos/templates/game-architecture.json) | `cocos-game-1.0` |
| Phaser | [game-architecture.json](../../app-stack-phaser/templates/game-architecture.json) | `phaser-game-1.0` |
| Three.js | [game-architecture.json](../../app-stack-threejs/templates/game-architecture.json) | `threejs-game-1.0` |
| Roblox | [game-architecture.json](../../app-stack-roblox/templates/game-architecture.json) | `roblox-game-1.0` |

模板中的 `project.entryPoints`、`project.directories`、`project.lifecycle`、`display.screenHost`、`display.host` 和 `display.layers` 为固定架构约束。`<模块ID>` 等占位符替换为稳定的实际标识。Roblox 分别使用服务端和客户端启动入口。仅当 `optional` 为 `true` 且本项目无对应职责时才可省略该层。当前五套模板中，`hud` 和 `toasts` 可选，`content`、`popups` 和 `loading` 必需。

引擎版本或平台能力与固定方案冲突时，在技术方案记录具体冲突和受影响范围，通过现有架构决定流程处理。

Roblox 阶段 4 核对 `StarterGui/GameUI` 的已保存模板，运行时挂载到玩家的 `PlayerGui/GameUI`，并在阶段 5 的 V3 核对实际实例。Phaser 的 `UI` 指固定公共 UI Scene，Three.js 的 `HudOverlay` 指画布上方的公共 DOM 容器。

`display.contentRoot` 固定每个内容场景的根节点名。阶段 4 回读内容根和公共屏幕层，V3 核对实际模块仍挂到内容根或其 V1 指定的屏幕层。

项目能力及场景内容按需求扩展到固定入口与挂载点。按 [C07 变更判定](#architecture-approval)区分局部细化与全局架构变更。已有项目先发现并记录实际结构，局部任务直接依据已有受影响结构推进；经明确委托采用固定模板时按变更范围迁移并验证。
