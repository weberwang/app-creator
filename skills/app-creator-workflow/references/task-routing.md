# 技术栈证据与任务主责

先按 [A 入口与工作项](decision-a.md)判断交付结果。多栈同仓或设备范围不清时，再按 [O 分栈判定](decision-o.md)核对实际入口和目标端。涉及玩法、关卡或专项资源时，按 [J 专项判定](decision-j.md)明确制作和验证责任。

<a id="stack-evidence"></a>

## 技术栈证据

先定位本轮要改的可运行模块，核对入口及依赖或工程配置。共用仓库根、同名文件和素材格式只提供线索。多个模块共同交付时，按各自入口确认技术栈，并按接口拆分工作项。用户明确指定的新项目技术栈可直接采用。既有项目的指定技术与实际入口冲突且影响实施时，先确认本轮目标。

| 技术栈 | 优先核对 | 版本来源 |
| --- | --- | --- |
| Unity | `Assets/` 和 `ProjectSettings/ProjectVersion.txt`，或当前关联项目的 Unity Editor | 项目 Editor 版本和相关包的实际解析版本 |
| Cocos Creator | Creator 工程配置及实际场景、脚本入口 | 当前 Creator 小版本和启用插件 |
| Phaser | 目标模块声明 `phaser`，运行入口创建 Phaser 游戏 | 目标模块的依赖声明和锁文件 |
| Three.js | 目标模块声明 `three`，运行入口创建并使用渲染器 | 目标模块的依赖声明、锁文件及实际渲染器 |
| Roblox | 关联的 Studio Place，或经核实指向该 Place 的 Rojo 项目 | Studio 与当前实际可用的服务、工具及 API |
| Flutter | `pubspec.yaml` 启用 Flutter，目标模块有 Flutter 应用入口 | FVM 配置、实际工具链及依赖锁文件 |
| Expo | 目标模块依赖 `expo`，实际入口与 Expo 配置一致 | 项目依赖和锁文件解析的 Expo SDK 及相关包 |
| Taro | 目标模块依赖 `@tarojs/taro` 或 `@tarojs/cli`，实际 `config/index.*`、应用入口与 `taro build --type` 目标一致 | 锁文件中的 Taro CLI、运行时、框架插件和实际编译器版本 |
| ESP32 | ESP-IDF 工程配置和 ESP32 设备屏幕的 GUI 入口 | 工程所用 ESP-IDF 工具链和组件锁定信息 |
| Node.js | 目标模块有实际服务端启动入口、后台任务或消费者 | 项目及部署环境的 Node 版本、包管理器与锁文件 |

例如 Taro 客户端与 Node.js 服务同仓时，修客户端页面读 Taro 路由与目标端配置，修服务启动读服务端入口。Phaser 与 Three.js 同时出现时，看哪个模块拥有本轮游戏循环或渲染入口。选定后沿用对应 `app-stack-*` 的 `profile.json` 和原生适配，版本以项目核实结果为准。

目标模块证实使用其他游戏引擎时，只从[对应参考](other-game-engines.md)选择与当前版本和任务有关的原生资料。任务或目标模块变化时重新判断技术栈与主责，可以继续复用当前有效的公共结论。

<a id="task-ownership"></a>

## 任务主责

先判断用户要改变的行为或证据，再选择主能力。只有任务确实涉及独立职责时才加载协作能力。编排模式仍按[任务范围](workflow.md#按任务选择编排)决定，小范围修复、跨模块改动和事实查询据各自范围处理。

先分开判断三个问题，避免把“只读”一律当成直接问答。

- **是否依赖技术栈**。装有某个栈只说明能力可用。只查工作项状态、批检独立文件或离线减面时，不从安装列表推断引擎。需要针对明确的目标格式或原生对象交付时保留目标栈，即便是直接制作的单件模型。
- **是否交付项目证据**。已有正式模块的方案评审、构建归因、引擎消费者核验沿用项目工作项和标准流程。纯事实查询、独立文件处理、只读控制器查询直接完成。已定位且满足轻量条件的单元修复用轻量流程。
- **是否有独立协作范围**。涉及阶段衔接与用户决策的项目范围制定，由策划主责，统一编排负责阶段交接，实质分歧交给 `grilling`。跨端页面要求核对特定宿主构建和异常路径时，布局主责，质量审核负责目标端证据。只做例行自测无需再引入审核。

对于间歇性问题，先看是否已限定改动对象和规则。已定位到具体碰撞判定、要求先写复现再修规则时，玩法实现主责。多个子系统都可能导致故障、需要先区分原因时，疑难诊断主责。复现步骤本身不能决定主责。

| 症状或要求 | 主责 | 按需协作 |
| --- | --- | --- |
| 审已有游戏或 App 方案，判断使用者能否理解目标、操作和结果 | [体验方案审查](../../app-experience-review/SKILL.md)推演代表路径，说明取舍和验证方式 | 已决定调整的规则、设计或表现交给该模块原负责人 |
| 故障跨模块、间歇出现、发生性能回退或修复后复发，尚不能解释原因 | [疑难缺陷诊断](../../app-diagnosing-bugs/SKILL.md)从最先偏离预期的状态定位原因 | 根因已确定时交由负责模块修复；从真实入口按原条件复验 |
| 暂停恢复后自动跳、按键处理、落地或碰撞判定异常，已定位到具体玩法规则或输入组件 | `app-gameplay-development` 修复对应行为 | 偶发且归属未明时先走疑难诊断；`app-quality-review` 可独立复验 |
| 命中结果正确，想改善震动、闪光或命中提示 | `app-feedback` 处理体验与触发 | `app-audio` 负责游戏声音素材和播放约束，玩法能力负责确有变化的判定 |
| 游戏手感发飘、反馈太肉、连击疲劳或需要对比汁水预设 | `app-feedback` 按[手感诊断](../../app-feedback/references/game-feel.md#手感诊断)分离输入、判定与表现 | 若已确定修改移动、碰撞或输入缓冲规则，改由 `app-gameplay-development` 主责。仅调表现或比对轨迹时不改变玩法 |
| 用角色、场景或核心玩法设计游戏加载动画、进度表现和收尾 | `app-animation` 负责分镜与制作范围 | 加载所有者提供真实进度、完成及失败事件。需要点按反馈或音效时，按需协作 `app-feedback` 或 `app-audio` |
| App 的同一反馈事件触发两次 | `app-feedback` 核对反馈事件与生命周期 | 仅声音播放或录音问题读取[App 音频](../../app-domain-toolkit/references/app-audio.md)，导航或业务状态问题回到实际所有者 |
| 继续游戏恢复错误、失败后需要恢复存档、动态镜头跟随或切换异常 | `app-gameplay-development` 负责当前游戏的存档或镜头行为 | 按玩法入口选读对应专项，测试复现或独立审查需要时使用 `app-quality-review` |
| NPC 巡逻与追击、分支对话结算、手柄重绑、高速穿透或可复现随机内容 | `app-gameplay-development` 按[玩法机制专项](../../app-gameplay-development/references/mechanism-validation.md)验证规则、状态与生命周期 | 改变波次、掉落或产消公式时协作 `app-game-balance`；关卡出口和种子回放沿用[内容验证](../../app-domain-toolkit/references/game-content-playtesting.md) |
| 新搭 2D／3D 关卡，或调整部件、路线、碰撞和装配方式 | 2D 关卡由 `app-gameplay-development` 组织，交付可编辑平面布局、碰撞和检查点时协作 `app-level-design-2d`；贯通 3D 布局、试接与正式装配时使用 `app-3d-scene-workflow`。先按[关卡装配方案](../../app-domain-toolkit/references/level-assembly.md)确定正式入口、本批关卡及复用部件，首关通过 V4 人工验收并归档后再扩关 | 有新美术资源时协作 `app-asset-workflow` |
| 多岗位交付一段可玩的游戏功能 | 按[可玩切片交付](game-slice-production.md)在已有工作项串联玩法、关卡、资产和验收 | 主代理安排依赖，适用时复用生成回执、资产影响检查和 Web 隔离试玩 |
| 使用既有部件和规则增加关卡布局或正式配置 | `app-gameplay-development` 按[关卡内容生产](../../app-domain-toolkit/references/game-content-playtesting.md)验新关的路线、引用和组合 | 实际出现素材缺口时才加入素材生产；是否进入场景阶段以本轮是否需要新空间或视觉交付为准 |
| 例行性能核查，或冷启动等稳定路径需要建立基线、测量预算和定位瓶颈 | `app-quality-review` 组织可比较的性能采样 | 相对已知正常基线出现退化、难复现或修后反复时，转疑难诊断，沿用 QA 采样条件 |
| 3D 场景搭建、按需灰模、可玩路径与首件资产接入，或跨参考图、建模、贴图和引擎的连续制作 | 当前技术栈已安装时，读取 `app-3d-scene-workflow/SKILL.md`，续作从已有产物继续 | 场景新增或改制正式模型时，协作 `app-asset-workflow` 跟踪素材、审阅与场景引用。独立建模、贴图和导入按各自专项处理 |
| 已有静态 GLB，明确要求减面或生成一档、多档 LOD 网格 | 读取已安装的 `app-meshoptimize/SKILL.md`，按保留比例生成模型 | 只有需要引擎接入时才进入本栈资源流程。已有 LOD 只需配置切换距离时，直接走本栈资源流程 |
| 明确要求减小指定图片或目录的文件体积 | 由公共技能 `app-image-optimization` 直接生成独立候选，普通素材目录也适用 | 需要把候选接入项目时，再查资源消费者和适用的栈规范。只要求定位卡顿、分析包体或准备发布时，继续原任务 |
| 按既有规格核对同批 PNG 尺寸、Alpha、来源记录和色数 | `app-asset-workflow` 负责[素材批检](../../app-asset-workflow/references/technical-processing.md#raster-batch-review) | 独立文件可直接检查；属于 V2 时继续原生导入及人工预览 |
| Unity Player 包体过大，需区分实际包和资源贡献 | `app-quality-review` 组织[包体归因](../../app-stack-unity/references/unity-build-size.md)；已有候选发布准备由 `app-release` 继续负责 | 优化范围涉及修改具体纹理、图集或资源时按实际对象交由其负责人 |
| Three.js 优化后 GLB 仍能加载，但挂点、动画或运行命名节点失效 | `app-3d-asset-pipeline` 读[GLB 消费者合同](../../app-stack-threejs/references/glb-consumer-contract.md)，核对优化前后结构与正式宿主 | 优化涉及变更模型制作规格时交对应模型或动画负责人 |
| 准备 Steam 或 itch.io 候选、预检分发包或执行已授权的发布动作 | `app-release` 选择当前[渠道专项](../../app-release/references/channel-platform-integration.md)，按项目实际构建产物核对 | 仅修引擎构建入口时交对应工程能力，发布状态由真实外部结果记录 |
| 目标模块起不来、入口或基础运行环境有问题 | `app-project-foundation` 核对已有入口与环境，未声明该能力的栈按当前栈的工程指南处理 | 独立的架构调整或复验按实际影响进入相应能力 |

公共入口按当前安装的技能名查找资料，栈专用章节通过[原生能力路由](../SKILL.md#技术栈原生能力路由)选取。范围含多个栈时，分别核对每项工作实际依赖的适配。

参考上游的[引擎识别表](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/c6ca6c4/router/references/engine-detection.md)和[任务主责表](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/blob/c6ca6c4/router/SKILL.md#L163-L180)。
