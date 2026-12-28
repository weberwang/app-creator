# 有设计约束的素材生产专项说明

## 方向与生产前提

多状态场景和复杂页面按[分批生产](../../app-domain-toolkit/references/incremental-production.md#累计对象与视觉增量)连接功能范围与视觉目标；只为需要独立确认的显示差异规划目标，不为每个步骤或数据值强制生图。

接入 [app-creator-workflow](../../app-creator-workflow/SKILL.md) 的全局基线与 V1–V4，按[公共执行规范](../../app-creator-workflow/references/professional-execution.md)交接。第 4 阶段确认并冻结全局视觉方向与代表稿；V1 确认模块方案，V2.1 二维显示先由用户整卡确认[完整效果图](../../app-workflow-control/references/visual-target.md)，按组推理布局、制作素材与局部变体，将文字与图片接入正式源，组合预览后冻结，V3 实现和验证全部适用状态，V4 由用户验收实际体验。

游戏阶段 4 按[全局美术设定流程](../references/game-art-direction.md#stage-4-art-flow)先确认画法，再生成三张分别探索配色、光影和氛围的草图并修订选中稿。按[美术设定集](../../app-workflow-control/references/art-direction.md)整卡审阅专项。有 UI 时先在同卡三选一，再单独确认[公共 UI 规范](../../app-workflow-control/references/global-ui-standards.md)。最后合成完整画面送审。根据人工确认的实际图稿冻结三层风格规格，交接给 V2。原画与 UI 提示词示例按[生成前约束](../references/style-and-production.md#生成前约束)编写。

有界面 App 按[代表页草图与角色设定](../../app-workflow-control/references/stage4-style-review.md#app-style-sketches)为同一真实任务提交三张完整代表页。由用户选定一张后，整卡审阅专项和 UI 三选一，以选中 UI 原图为依据单独确认公共 UI 规范，再确认完整画面合成稿。游戏和 App 的正式角色默认在阶段 5 V2.0 制作，仅核心 IP、加载等确需提前使用时，在专项卡说明用途并于合成前单独确认。

批量资产需要统一导入规则、制作预算或代表件联调时，按[游戏技术美术交接](../references/game-technical-art.md)确定共享预设的写者、实际资源消费者与试接证据。满足当前宿主委派条件且提供 `technical_artist` 时，将获准的预设、规范与验证范围交该角色，资产源和运行时的写入责任沿用既有分工。

游戏阶段 4 首次确定全局方向，或用户单独要求查看风格、按项目推荐或手动指定搭配时，读取[游戏美术与 UI 风格选型](../references/game-art-style-selection.md)。推荐默认交付一套，单独调用可直接输出文字。

场景、页面、HUD、弹出层、素材和交互显示对象共用[体验、视觉方向与意图表达](../references/interface-intent.md#design-basis)。市场、竞品、受众与参考分析按[统一要求](../../app-creator-workflow/references/professional-conventions.md#product-market-research)完成或核实复用，缺失或变化部分先补齐。制作设计稿前按[产品类型确定出稿重点](../references/interface-intent.md#design-planning-focus)规划代表稿与模块状态：游戏围绕玩家操作、场景线索和反馈，非游戏围绕用户任务、信息层级和完成路径。区分硬约束、方向与探索空间，确定信息、空间归属及必要文字。每次生图按[制作输入与发送前检查](../references/style-and-production.md#生成前约束)将适用分析转成真实提示词，后台细节留在工程规格。检查纳入现有审阅，正式页面保留必要文案与无障碍标签。

当前视觉设计稿完成后、提交用户确认前，按[单次用户视角审查](../references/art-review.md#当前设计稿的单次用户视角审查)核对真实内容、可编辑结构及可测事实。设计稿截图与运行截图默认交用户人工检查；未经明确授权不得自动分析截图或代写视觉 PASS。代理结构检查不代替人工视觉确认。

游戏世界先按[空间方案与结构检查](../../app-domain-toolkit/references/game-design-exploration.md#sequence)确定结构草案、尺度规则和镜头依据；前期在同一场景规格记录必要对象需求，不按稿逐物件切图或生成单体资产，关键视角概念图按需制作。3D 空间验证、2D 平面布局及人工确认按[实现分流](../../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)执行，正式资产按[生产交接](../../app-domain-toolkit/references/game-design-exploration.md#production-handoff)处理；偏离依据时回原方案解决，不倒推玩法。实际涉及生图时继续遵守宿主生图技能及图片委派规则。

3D 世界的本批整体空间与方向经人工确认、V2 规格完成后，按上述生产交接安排现有建模、按需贴图、代表样本、分批导入及正式替换职责；本栈声明的能力读取对应原生模式，不能仅登记 `world-3d` 合同后省略实际生产和交接。相关技能或工具未安装／不可用时，记录受影响范围并继续不依赖它的工作。

涉及 UI 的拆解、布局图和正式组合时，按[UI 相对布局与定位](../../app-ui-layout/references/relative-layout.md)维护布局关系与浮层本体的适用边界，按[还原依据与变更边界](../../app-ui-layout/references/relative-layout.md#还原依据与变更边界)区分已确认目标、测量、估计和适配；素材制作不能静默改变已确认的视觉目标。

游戏世界 V2 先读取 V1 已冻结的[关卡装配方案](../../app-domain-toolkit/references/level-assembly.md#group-handoff)，按玩法确定唯一部件、复用资源及制作缺口，再对照 V2 已确定目标交接视觉、状态与适用布局。首关实例的数量与位置沿其正式关卡方案记录，后续关卡使用同一部件并按各自方案布置。

V2 对照已确定目标，关联适用设计项、状态、真实父子、参照、素材或模型、消费者和选择依据。3D 世界以已确认整体空间、正式视觉目标及模型／材质和替换接口交接，2D 世界图片与游戏 UI 按适用拆解和布局规则执行。非游戏 App 的 [Figma 设计流程](../../app-ui-layout/references/figma-app-design.md)直接提取确认稿的可编辑节点和已表达布局；交接资料缺失时补充资料，模块设计目标缺失则返回 V2 补齐并确认，全局方向变化时返回第 4 阶段。适用图片拆解时抽象组件框图不能代替拆解，不能未经逐项分析宣布全部原生或仅需头像，也不能将文字、按钮一律切图；V2 才取得、制作、导入并核实实际来源和加载。

五个游戏栈的 3D 世界 `SCENE` 可显式选用公共[无图 3D 场景合同](../../app-workflow-control/references/world3d-scenes.md)，绑定空间规格及适用的风险验证、单次审查、用户空间与方向确认及模型证据。2D、UI 与已选图片目标仍执行各自合同；旧原生图片工具若不支持该路线，应如实报告其适用限制，不伪造图片、证据或用户确认。不得以 Figma 路线或其他对象类型绕过门禁。

涉及用户可见文案时，先读取[通用文案原则](../../app-domain-toolkit/references/ui-copy-principles.md)，再按当前技术栈完成规格、设计与实现。

首次候选、单素材及后续批次在调用生图工具前都要落实[生成前约束](../references/style-and-production.md#生成前约束)。确认设计后的部件生产和返修读取[正式生图](../references/style-and-production.md#选稿后的正式生图)，用同一条生产记录交付实际附件、提示词及最终尺寸。涉及界面的效果图先完成[内容与装饰筛选](../references/interface-intent.md#在设计与输出前筛选内容)，并把允许出现的文案和图形写进提示词。

第 4 阶段代表稿、V2 模块稿和局部改稿按工作流初始化冻结的[生图执行方式](../references/image-generation.md)执行。默认使用通过预检的本机 Codex，预检未通过时在初始化选择宿主工具或提示词回传。调用前按工作流确定最终路径，获得真实原图后进入已有人工选稿。

阶段 5 的正式 2D 静态单图先评估复用，再按[正式单图选型](../../app-domain-toolkit/references/svg-single-image-reconstruction.md)逐素材判断表达难度，选择 SVG 重绘转 PNG 或直接生图。已明确冻结统一路线的项目沿用其决定。V2 在现有生产清单记录每个唯一部件及必要状态的路线与理由。V2 按同一视觉目标和尺寸制作并完成图文接入，V3 检查正式运行组合。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 表达与设计确认

V2 同批交付多张正式 PNG 或用户独立要求核对位图规格时，按[素材批检与人工预览](../references/technical-processing.md#raster-batch-review)从现有素材规格生成逐项技术结果。来源和授权按[资源来源记录](../references/asset-provenance.md#source-rights)沿正式文件维护。

移动平台原生系统启动屏按[系统启动屏制作与交付](../../app-domain-toolkit/references/system-launch-screen.md#制作输入与资源交付)在基础工程范围完成设计依据、图标和背景制作、平台资源导出及原生配置接入，画面交用户人工检查。制作源与平台变体沿用现有资源清单，具体执行采用该规范的原生启动屏任务。

任务仅制作商店展示截图或宣传图时，转到[商店素材制作](../../app-release/references/store-marketing-assets.md)，复用已确认品牌及游戏视觉；下述运行时对象的 V2、技术导入与 V3 装配不作为宣传图制作步骤。实际游戏截图须真实采集，原图与营销加工图分开，不把宣传图注册为运行资源；修改游戏本身时仍走对应对象流程。

1. **决定表达方式**：正式可见外观按[实现优先级](../../app-domain-toolkit/references/reference-asset-asset-production-routes.md#正式视觉实现优先级)先复用合格资源，再独立制作。阶段 5 只有单一均匀的纯色基础填充可由程序绘制。游戏 App 禁用 SaaS 后台风，界面、HUD 与结算按游戏题材和玩法组织。Unity 文本按 [UniText 与 JSON 国际化](../../unity-development-workflow/references/text-and-localization.md)实施，先检查安装；Cocos、Phaser、Three.js 静态文本按[静态文本的可见表现](../../app-domain-toolkit/references/ui-copy-principles.md#静态文本的可见表现)选择位图字体或独立文字图片。Flutter、Expo 文本优先使用原生组件，文字图片按实际需要选择。插画、照片和纹理按需生成或复用；非游戏 App 先用效果图确认视觉目标，再重建可编辑 Figma，不以整页位图冒充可编辑稿。
2. **建立视觉方向。** 第 4 阶段按[共同设计依据](../references/interface-intent.md#design-basis)确认并冻结全局风格与代表稿。V2 对照 V1 方案，按组判断需复用、直接搭建或制作素材的内容。V2.2 按[拆图粒度](../../app-workflow-control/references/visual-target.md#asset-layering)核对所有可达状态，包括当前图没有显示的内容。固定组合一次交付，独立层只制作本层外观并补全被遮挡的部分。

## 内容范围与装配

按[稳定机制与内容装配](../../app-creator-workflow/references/readable-functional-prototype.md#mechanism-content-assembly)交接可变内容的表现资源、可复用模板、必要状态与布局约束，消费已有机制和数据接口，不把代表稿实例固化为所有关卡或数据的场景节点树；固定制作部分仍按正式源实现。运行时创建不等于程序绘制，也不意味着每个实例都生产独立资源。按[动态元素](../../app-domain-toolkit/references/editor-display-authoring.md#动态元素)交接正式模板或生成配置及真实挂载点，实际渲染与资源生产仍采用本栈已有路线。
   按[代表性设计稿与完整内容范围](../references/multi-image-scene-design.md#代表性设计稿与完整内容范围)核对图中实际出现的内容与本批交付所需的全部类别／状态，沿用现有资源清单记录复用依据及待补项；图内拆解完整不等于产品物品完整覆盖。未画出的内容不编造图片事实，后续按差异分批补齐，不为全部物品重新制作整套场景稿或新增必填表。

## 制作返修与原生导入

大场景接入消费 V1 已验证的[本批可玩范围与接口](../../app-creator-workflow/references/readable-functional-prototype.md#大场景本批可玩范围与交接)，高风险首件覆盖连接口、尺度、镜头／遮挡或动态内容配置等适用风险；后续按同一场景源和已明确接口分批替换，不等全部区域资产完成才接入，也不把单个模块合格当作邻区衔接或整场景通过。
5. **受控生产与返修**：用已选样本、紧凑提示词与同一制作规格保持系列一致性；代码与资产按已明确的接口分批推进，每批及时接入检查，不等全部素材完成才开始组件实现。先按[审阅与返修](../references/art-review.md)判断信息结构、空间语义及视觉语言是否有共同原因，再确定修订范围并保留有效的已确认事实；不靠删个别词、换色、叠形容词或随机重抽图掩盖问题。
6. **技术检查与原生导入**：透明素材按[抠图与验收](../references/transparency-rounds.md)记录真实候选和深浅底预览。按[正式位图尺寸](../references/technical-processing.md#正式位图尺寸)从实际用途确定正式输出尺寸，将生成大图归一化为交付成品，再复制到运行目录并导入；不得直接导入工具默认大画布后靠运行缩小处理。正式透明单图在导入前对实际 PNG 执行[透明成品边界检查](../../app-domain-toolkit/references/svg-single-image-reconstruction.md#透明成品边界检查)。V2 实际解码格式、尺寸与 Alpha，精确核对正式尺寸，检查边缘、有效内容边界、切片/帧序、来源许可、预算和正式加载路径。再按所选 `app-stack-*` 执行原生导入并回读；不能用文件存在代替资源可加载。
7. **组合与人工验收**：V3 使用真实控件、文字、交互和正式素材组合。V4 提交运行资料、目标对照和检查点，由用户检查显示效果。跨场景功能在正式组合后还须验证完整路径及状态衔接。代理默认不自动分析截图或代写视觉 PASS；只有明确授权自动视觉验证时才分析，并单独记录授权。

## 来源与审阅记录

### 记录与门禁

生成、送审及正式接入前按[工作流输出文件规范](../../app-creator-workflow/references/output-files.md)明确实际产物及其位置，沿用本栈原生映射；按需保存媒体、布局数据、生成记录和必要源输入。多候选、重验或合同要求时记录真实批次／版本，不为无相关产物创建占位文件。确认目录不代替真实确认，归档副本不替换冻结原件，正式消费者不从临时／审阅目录加载。

生成、制作、导入、替换或复用素材时，按[资源来源与消费者关联](../references/asset-provenance.md)在现有唯一素材清单中关联需求／参考、实际制作来源与处理、正式资源身份和真实消费者；已有事实直接引用，仅更新受影响关系。多张设计稿涉及同一元素时，从设计阶段按[跨设计稿共享元素](../references/asset-provenance.md#shared-design-elements)复用同一有效设计依据并核对空间关系与允许变化；已有确认沿用，不新增逐元素审批。正式素材完成还须有适用导入回读、运行结果和用户人工显示确认，不由清单或文件存在推断通过。

V2 使用已获授权且提供可查询任务的供应商时，按[生成回执](../references/generation-receipts.md)在提交前绑定冻结输入与本次候选。共享源或正式资源变化时，按需使用[资产影响检查](../references/asset-provenance.md#asset-impact)定位本批待复查的派生资源和消费者。

开场、过场或宣传 CG 选择付费视频生成时，按[镜头单预检](../references/generation-receipts.md#cg-镜头单预检)核对时序、对白和真实参考文件，再登记生成回执。

阶段 4 全局视觉确定后，按[加载显示任务拆解与交接](../../app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接)分析项目场景，为场景内等待层和跳转加载进度页分别出稿，确认后交付所需素材、正式视图及验证。场景内等待组件默认背景透明。跳转稿按项目实际画幅展示完整画面，确认后为独立背景标明等比覆盖时可裁切的区域，主体和动效素材单独交付以便等比完整显示。进度、文字和必要的恢复操作在安全区内独立布局，不画入底图。仅为本次可安全重试的远程加载按需制作重试按钮，其他情况不占位。跨角色交接时指定负责人，按实际需要传递有效目标、布局依赖和消费入口。复用合格素材或原生实现时沿用已有依据，不强制新增图片。素材完成后交接实际路径及导入结果，不能用加载服务已实现代替显示设计与资源交付。

生产规格使用 [style-recipe.json](../templates/style-recipe.json) 与 [asset-task.json](../templates/asset-task.json)，作为控制器记录的支持资料；它们不引入第二套状态。图片与 UI 路线沿用既有基线、素材评审及阶段确认；`world-3d` 按[无图 3D 场景合同](../../app-workflow-control/references/world3d-scenes.md)绑定方向、场景合同和模型评审。真实用户消息只记录来源，不能由代理伪造批准。

V2 以 `productionGroupsRef` 绑定生产组、实际来源和适用的导入证据。V3 核对正式宿主消费，V4 提交用户检查。技术有效不能证明观感通过。

已有同项目、技术栈和对象的生产材料时，按[增量复用](../../app-creator-workflow/references/workflow.md#视觉确认的增量复用)回读仍有效的来源及其范围。

### 本地素材工具

静态透明素材按[抠图与逐轮确认](../references/transparency-rounds.md)选择纯色硬边、绿底毛发或已有 Alpha。正式模块在 V4 集中检查。仅在用户指定的逐轮审阅中，每轮才需收到明确采用、指定返修或继续升级的回复后再推进。命令和底层 PNG 工具见[素材技术处理](../references/technical-processing.md)，代理只核对实际文件和可测像素事实。
