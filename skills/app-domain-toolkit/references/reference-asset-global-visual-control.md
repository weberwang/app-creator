# 全局视觉控制约束

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

示例中的相对脚本和文件路径按当前技术栈的原生资料与项目约定解析；运行前核对已安装的专业资源位置。

按[世界与界面分流](game-design-exploration.md#implementation-routes)执行 V1–V4。V1 确认模块方案并按需验证风险。正式二维新稿在 [V2.1](reference-domain-visual-sequence.md#正式二维显示) 由用户整批确认，再拆解布局、按组生产。V3 实现与验证，V4 由用户审阅定稿。

## 全局视觉控制约束

> 适用技术栈：cocos、phaser、threejs。

为每个项目维护单一、版本化的全局视觉基线。候选选择、冻结状态和跨 Work Item 引用以“控制模型”（见本栈配套资料）及对应 Schema 为准；本文件只补充全局视觉基线的锚点、风格和生成记录要求。`docs/global-visual-baseline-selection.json` 是唯一选择根证据模板；`docs/visual-baseline.md` 只保存不可变冻结规则正文，`docs/visual-design.md` 保存可追加的方向探索、版本索引及 V2–V4 证据，`docs/visual-assets.json` 只保存机器绑定与选择证据索引；选择根证据单独保存，不在其中内嵌第二份根对象。

## 生产者与消费者绑定

> 适用技术栈：cocos、phaser、threejs。

选择根证据的顶层 `workItemId` 永久表示创建候选图和人工决定的生产者 Work Item。各候选的 generation record、唯一人工决定文件和根证据必须继续绑定同一生产者，不能因为场景 Work Item 消费该基线而改写这些文件的所有者。消费者只保存 `globalVisualBaselineSelectionRef` 的不可变 `path`；引用中的可选 `workItemId` 也只能复述生产者身份，不能填写或要求等于当前消费者 Work Item。这样同一冻结根证据可以被多个场景、显示层或基础模块 Work Item 复用，同时仍由文件门校验生产者链和每个实际文件。

## 基线身份与风格指纹

> 适用技术栈：cocos、phaser、threejs。

冻结基线时同时记录：

> 适用技术栈：cocos、phaser、threejs。

- 基线 ID、语义化版本、状态、冻结日期和负责人；

> 适用技术栈：cocos、phaser、threejs。

- 风格指纹：可选追踪记录，不检查格式或与文件比对；实际基线 ID、版本和视觉内容仍需满足要求；

> 适用技术栈：cocos、phaser、threejs。

- 主锚点：最能代表项目世界幻想、渲染方式、情绪和质量密度的同条件截图或动态片段；

> 适用技术栈：cocos、phaser、threejs。

- 分系统锚点：角色、场景、UI、图标、动画、VFX、字体等系统各自的代表画面；

> 适用技术栈：cocos、phaser、threejs。

- 基线文档、锚点证据、适用范围、允许变量和已知边界。

> 适用技术栈：cocos、phaser、threejs。

基线 ID 表达视觉系统身份，版本表达已批准规则集合，风格指纹只计算 `docs/visual-baseline.md` 完整文件字节。不得把摘要或 V2–V4 留痕写回被哈希正文；阶段证据追加到 `visual-design.md`。规则实际变化时更新版本并重验受影响部分；摘要变化不影响验收。`--check-files` 重新计算冻结正文 SHA-256。

<a id="game-visual-freeze"></a>

## 推荐稿与人工冻结门

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

生成方向候选前，必须按[通用分析的统一执行要求](../../app-creator-workflow/references/professional-conventions.md#product-market-research)核对市场、竞品、受众与参考四项分析及其与当前视觉 brief 的对应关系；有效结论核实后复用，缺失或变化部分由产品策划与视觉制作按职责补齐后再生成。

全局视觉基线必须从“游戏美术体验与质量契约”（见本栈配套资料）规定的结构化视觉 brief 开始。`brief.path` 指向符合 “`game-art-brief.schema.json`”（见本栈配套资料） 的 JSON 实际文件，记录生产者 Work Item、brief ID、主题、受众、核心循环、体验目标、观看情境、视觉层级和三层刺激预算。字段齐全不能证明方向合理；用户未确认的受众偏好明确写为待验证假设。

> 适用技术栈：cocos、phaser、threejs。

先按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)确认画法，再出三张分别探索配色、光影和氛围的草图。各稿沿用同一 brief、目标视口、任务内容、代表状态、示例数值和可比制作预算，同屏交用户查看。各图按[候选定义](../../app-asset-workflow/references/style-and-production.md#game-visual-selection)明确可比较的画面取舍，用户可在草图卡直接选稿确认或提出调整意见。选中图确定配色、光影和氛围。保留原稿和修订记录。专项卡确认适用设定，有 UI 时同卡三选一，再以所选 UI 原图为主参考单独确认[公共 UI 规范](../../app-workflow-control/references/global-ui-standards.md)。适用的提前角色也在专项后确认。待完整合成稿经用户确认，才以此稿作为冻结的代表稿。候选必须关联实际图片和 generated generation record 文件，不要求摘要。`global-visual-baseline-selection/1.1` 证据还必须绑定生产者 Work Item、brief、generation batch、唯一候选 ID、唯一 `SINGLE_HUMAN`/`CONFIRMED` 选择、selectedCandidateId、决定记录文件、确认时间和用户原文。候选生成记录仍使用 `global-visual-baseline-candidate-generation/1.0`；决定文件使用 `global-visual-baseline-selection-decision/1.1`。

> 适用技术栈：cocos、phaser、threejs。

各对照稿使用相同的玩家可见表达与示例数值，实际提示词按“效果图文案约束”（见本栈配套资料）分离内部 brief 与可见文字，落实场景线索、语义承载与真实状态。不得将核心循环、玩法介绍、灰模调试标签或验收说明当作界面文字绘制。比较完整美术方向时，可请用户判断弱化配色、隐藏名称后能否从画面辨认方向。玩法可读性与风格差异按实际人工判断记录。

> 适用技术栈：cocos、phaser、threejs。

初轮草图比较配色、光影、氛围和适用的角色第一印象。代表稿冻结前完成五项检查：主题贴合 `themeFit`、受众适配 `audienceFit`、玩法可读 `readability`、静态观看舒适 `comfort`、美术完成度 `craft`。`humanSelection.candidateAssessments` 与决定文件保存同一份按 candidateId 绑定的实际人工结果；每项填写 `status=passed|failed|unverified` 与具体 `reason`。所选候选五项必须均为 passed，不能用平均分或用户偏好抵消失败。当前稿不合格时保留失败材料、按反馈定向修订并提交人工确认，保持 draft/pending；没有合格且经人工选择的候选不能冻结。代理只提供图片和检查要点，不自动分析图像或替用户填写通过；未收到实际评价时保持未验证。

> 适用技术栈：cocos、phaser、threejs。

人工确认完成前，`visual_baseline.status` 和 Work Item `globalStaticBaselineState` 只能保持 draft/pending，不能写入 `global-static-baseline-frozen`。确认后冻结身份必须同时绑定 baseline ID/version、`docs/visual-baseline.md`、冻结正文实际文件、primary anchor 和 selected candidate；候选、决定、brief、正文或锚点实际内容变化时按影响验证，单纯摘要变化不使引用失效或重新选稿。该全局人工选择是独立硬门，不能替代各场景 V2 的生产分组与来源核对。

> 适用技术栈：cocos、phaser、threejs。

| 阶段 | 必须产物 | 允许状态 | 禁止旁路 |
| --- | --- | --- | --- |
| brief | 结构化 brief JSON、项目主题/受众/体验、三层刺激预算、generation batch；摘要仅可选追踪 | draft/in-progress | 空白方向、普通文本冒充结构化 brief、直接冻结 |
| 候选生成 | 至少一张 `origin=generated` PNG/JPEG 效果图及各自 generation record、可选图片/记录 SHA（文件门检查真实魔数） | generated | 空候选、provided、重复 ID、扩展名伪装 |
| 人工选择 | 三张草图及实际修订稿、五项逐候选人工结果、唯一 `SINGLE_HUMAN`/`CONFIRMED` 决定文件、selectedCandidateId、用户原文 | pending → confirmed | AUTO、pending、代写评价、选中失败或未验证候选 |
| 正式冻结 | `globalVisualBaselineSelectionRef`、冻结正文、真实风格指纹、primary anchor/selected candidate | global-static-baseline-frozen | 只写状态字段 |

## 全局视觉冻结表

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

游戏内信息表达按“游戏内文案”（见本栈配套资料）进入 brief、候选效果图和冻结基线：优先图片、图标、数字与符号，只安排必要的短标签或说明，不把内部玩法描述直接绘制到界面。

> 适用技术栈：cocos、phaser、threejs。

第 4 阶段依据已确认范围建立或复用视觉 brief。游戏完成三张风格草图及其修订，由用户确认专项设定、适用的公共 UI 规范与完整合成稿后冻结全局规则。模块 V1 确认完整方案，V2.1 正式二维显示先制作完整主稿，按需补充状态与进度差异。用户整卡确认后再按同一来源拆解和推理布局。设计依据列出规则、变量、范围及实际证据。

> 适用技术栈：cocos、phaser、threejs。

| 系统 | 必须冻结的内容 |
| --- | --- |
| 世界幻想 | 玩家所处世界、时代/文化线索、情绪、叙事用途和项目主题辨识 |
| 玩家与体验 | 目标受众与依据、核心循环、体验目标、观看情境和持续注视区域 |
| 形状与轮廓 | 基础几何、圆锐比例、剪影复杂度、负形、边角和轮廓节奏 |
| 角色比例 | 头身比、五官位置、肢体粗细、手脚尺度、表情幅度和角色间比例 |
| 透视与镜头 | 投影方式、焦段感、俯仰角、地平线、镜头高度、景深和构图安全区 |
| 调色板与明度 | 主辅色、强调色、稀有度/状态色、明度层级、饱和度范围和对比预算 |
| 材质 | 表面类型、粗糙度、纹理尺度、体积、高光、阴影和磨损规则 |
| 光源 | 主光方向、色温、软硬度、环境光、轮廓光、投影方向和曝光范围 |
| 描边 | 是否使用、颜色、粗细、内外描边、缩放规则和不同系统的层级关系 |
| 渲染密度 | 单位面积细节、纹理频率、噪声、装饰密度、留白与视觉降噪规则 |
| 字体与排版 | 按[字体角色与组件样式](ui-copy-principles.md#typography-roles)冻结[字族搭配](open-source-fonts.md)、字重、字号阶梯、行高、字距、数字样式、描边、阴影、渐变、文本安全区及语言和状态变体 |
| 图标语法 | 视角、轮廓、填充、圆角、线宽、体积、光源、状态与稀有度表达 |
| 面板与按钮 | 形状、层级、材质、边框、阴影、状态、按压反馈、主要/次要行动差异 |
| 动画 | 缓动、节奏、预备/命中/恢复、循环幅度、帧率、夸张度和角色动作语言 |
| VFX | 粒子形状、色彩、混合、亮度、持续时间、遮挡预算、峰值密度和降级方式 |
| 持续观看 | 常态/操作/峰值预算、重复触发与叠加上限、安静区域、收尾恢复、持续游玩复验情境 |

## 锚点与继承

> 适用技术栈：cocos、phaser、threejs。

1. 主锚点约束所有正式资源；分系统锚点只能细化对应系统，不能推翻主锚点。

> 适用技术栈：cocos、phaser、threejs。

2. 场景差异必须在全局不变量内实现。通过场景用途、构图焦点、专属对象、情绪、允许色彩范围和节奏形成差异，不得把所有页面做成同一模板，也不得让不同场景变成不同美术体系。

> 适用技术栈：cocos、phaser、threejs。

3. 局部资源只使用冻结表声明的允许变量。未声明变量默认不可变；需要新材质、光源、描边、比例、图标语法或渲染密度时先提交基线变更提案。

> 适用技术栈：cocos、phaser、threejs。

4. 原子资源必须绑定当前有效基线、锚点，以及适用的 V2 `AUTO` 或 `USER_DECISION` 记录与视觉可交付结论。

## AI 生成包契约

> 适用技术栈：cocos、phaser、threejs。

选定方向后的系列生产包按固定顺序保存以下内容，不得只保留最终提示词。首次方向探索尚无冻结的统一造型，不套用同一风格前缀；各候选按其独立视觉语言写完整提示词，共同玩法与比较条件保持一致：

> 适用技术栈：cocos、phaser、threejs。

1. **固定全局提示前缀**：从当前基线逐字引用世界幻想、形状、比例、镜头、调色板、材质、光源、描边、渲染密度和系统语法，并发送当前资产适用的受众、体验目标、视觉层级与刺激预算；同一基线版本内不得由单个资源改写。

> 适用技术栈：cocos、phaser、threejs。

2. **资产特定段**：只描述资源 ID、用途、构图、尺寸、透明要求、锚点、可见部件和允许变量。

> 适用技术栈：cocos、phaser、threejs。

3. **状态段**：描述默认、选中、错误、提示、购买、成功、失败、稀有度或动画时间点等适用状态。

> 适用技术栈：cocos、phaser、threejs。

4. **负向段**：逐字引用基线禁止项和负向词，并补充该资产特有的失败模式。

> 适用技术栈：cocos、phaser、threejs。

5. **生成记录**：保存系统实际选择的生成器及版本、种子、采样参数、参考输入及权属、遮罩/ControlNet 等控制输入、批次 ID、选择理由和后处理步骤。实际调用的工具身份必须保留，未暴露的版本、模型参数或种子明确记录 `not-provided`，不得编造。

> 适用技术栈：cocos、phaser、threejs。

生成结果仍须以锚点和跨资源证据供用户审阅。相同生成器、模型、种子、提示前缀或调色板只能证明生产条件相近，不能证明视觉一致。材质高光必须有主题与材质依据，不能把光晕、塑料高光或高饱和装饰当成默认质量增强；负向段按当前资源实际失败模式制定，不统一禁止某类项目风格。

## 多资源一致性证据

> 适用技术栈：cocos、phaser、threejs。

V3 为每个生产包提交多资源联系表，并至少生成一张同屏组合截图。运行态默认使用 `visual_validation.mode=usability`，检查跨资源关系、可读性、边界、遮挡和交互；只有明确 `exact` 需求时才要求严格像素差异或完整视口/状态覆盖：

> 适用技术栈：cocos、phaser、threejs。

| 资源 ID | 基线 ID/版本/指纹 | 主锚点 | 分系统锚点 | 同屏对象 | 形状/比例 | 材质/光源/描边 | 色彩/密度 | 允许变量 | 偏差与结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

> 适用技术栈：cocos、phaser、threejs。

同屏截图必须覆盖会同时出现或由玩家连续看到的角色、图标、面板、按钮、场景对象与 VFX，并提供人工检查区域和要点。V3 再按“持续游玩验收”（见本栈配套资料）提交目标视口、重复操作、关键事件和叠加状态的动态片段，V4 由用户确认运行态一致性与观看舒适；静态候选通过不代表持续游玩通过，孤立透明图、单图文件检查或作者声明不得单独通过。

## 漂移判定与处置

> 适用技术栈：cocos、phaser、threejs。

出现下列任一情况即判定视觉漂移或未验证：

> 适用技术栈：cocos、phaser、threejs。

- 资源未绑定当前基线 ID、版本、风格指纹或适用锚点；

> 适用技术栈：cocos、phaser、threejs。

- 实际基线文档或锚点不可读取，或内容不满足明确要求；

> 适用技术栈：cocos、phaser、threejs。

- 形状、角色比例、透视、材质、光源、描边、图标语法、字体、按钮、动画或 VFX 超出冻结规则和允许变量；

> 适用技术栈：cocos、phaser、threejs。

- 同屏对象像来自不同项目，或场景差异退化为同模板；

> 适用技术栈：cocos、phaser、threejs。

- 只有关键词、模型、调色板、单图或主观一致声明，没有联系表、同屏截图和区域事实；

> 适用技术栈：cocos、phaser、threejs。

- 新版本资源使旧锚点、状态、页面、图集、布局或运行证据失效。

> 适用技术栈：cocos、phaser、threejs。

按根因处置：字段、路径、绑定或生成包记录缺失先 `repair`；上游事实未变的正式文件、执行或机器证据偏差按 `revalidate` 重验当前门。只有方向/全局规则、冻结生产规格、构图、信息层级、资源槽或布局结构真实变化时才 `return` 到 V2–V4 中最早受影响阶段；普通候选身份变化只重验受影响证据，不触发回退。总控只核对绑定、版本和证据完整性；F2 机器出口只判断可确定性测量的合同事实，不代替用户对主题、质感、一致性与舒适度的视觉确认。

## 基线变更提案

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

禁止直接修改冻结基线。变更提案必须建立 Change Request，列出新旧基线、原因、影响、需要失效的高影响操作批准/证据、迁移计划、成本与重新执行 V2 拆解图记录的要求；V2 使用 `AUTO` 或 `USER_DECISION` 记录，不写操作审批 pending。无副作用本地集成不因 A4 等级标签额外等待批准，外部写入、付费、真机、破坏性或外部删除、发布才进入精确操作批准。

> 适用技术栈：cocos、phaser、threejs。

新基线形成后，将旧决策和证据标为失效或限定范围，并从最早受影响阶段重验。明确规则下的忠实更新记录新 `AUTO` 决策；新方向或可见结构/交互取舍请求一次精确确认。

## 审核模板

> 适用技术栈：cocos、phaser、threejs。

```md
# 全局视觉一致性审核

- 审核 ID / 候选版本：
- 基线 ID / 版本 / 风格指纹 / 状态：
- 基线文档：
- 主锚点与分系统锚点：
- 机器验证器版本与运行标识：
- 实际人工确认来源与适用画面/片段：

## 绑定与证据

| 资源/系统 | 基线绑定 | 锚点 | 联系表 | 同屏截图及区域 | 可观察一致事实 | 允许变量 | 偏差 | P0-P3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |

## 结论

- 漂移：无 / 方向规则 / 生产规格 / 资源执行 / 结构根因
- 处置：repair / revalidate / return（仅 return 填 V2–V4）
- 基线变更提案：无 / 路径与版本
- 失效证据与影响面重验：
- 一致性机器事实 F2：通过 / 失败 / 缺少机器事实
- 视觉一致性与观看舒适人工结果：通过 / 失败 / 未验证
```

## 生成前全局基线硬门

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

全局视觉经人工选择并正式冻结后，所有场景主图、reference target、宿主场景 contextual effect image 和原子生成式位图资产都必须引用同一份 `visual_baseline`。冻结基线必须是 `global-static-baseline-frozen`，并固定 `id`、`version`、`document=docs/visual-baseline.md` 与完整 `anchor_evidence`。项目具体美术风格只写入该正文和锚点证据，通用提示词不硬编码项目风格；候选阶段的生成记录使用 `global-visual-baseline-candidate-generation/1.0`，不冒充已经冻结的全局基线。

> 适用技术栈：cocos、phaser、threejs。

| 记录 | 必填生成身份 | 全局锚点 | 实际提示词 | 输出/证据 | 失效条件 |
| --- | --- | --- | --- | --- | --- |
| generated | baseline 四元组、`origin`、`style_drift_policy=forbid` | 全部 `style_reference_inputs` 实际路径，SHA 可省略 | `global_visual_consistency_prompt` + `full_prompt`，并证明实际发送 | `consistency_status=passed`、证据路径，SHA 可省略 | 基线/锚点/目标/提示词/证据身份变化 |
| provided | 仅 `origin=provided` | 不伪造生成输入 | 不要求生成记录 | 外部文件按普通文件门核验 | 实际文件内容或路径不再满足要求 |

> 适用技术栈：cocos、phaser、threejs。

原子资产仍以完整冻结效果图作为主参考，全局锚点只作为额外强制 style references。文件门会读取基线正文、锚点、实际目标、输出和一致性证据；不复算或比较验收摘要；记录或路径问题先原地修复，候选未变的证据更新只重验当前门，冻结身份真实漂移时才返回最早受影响阶段。

> 适用技术栈：cocos、phaser、threejs。

生成式单图在绑定全局基线后按冻结路线交付：保留原始生成输入，执行透明处理，再由 Sharp 按合同归一化。比例不符时最多重生一次；第二次仍不符时，只有冻结焦点和安全事实允许才使用 `crop-and-resize-to-contract` 并绑定两次真实原始生成 attempt、尺寸、focus 和 `crop_rect`；若裁切会损伤主体、文字或透明轮廓，报告能力缺口并重新制定路线。适用于所有生成式位图的归一化规则仍为 `padding_policy=none`，禁止非等比拉伸、padding、contain、复制边缘及裁切冻结 `reference_target`。最终透明 PNG 的实际原始输入、归一化运行时文件、工具参数和后处理按实际路线登记，SHA 仅可选追踪；归一化保持比例、Alpha 和主体边界，不烘焙棋盘格。所有透明路线为同一实际候选生成深浅底预览，候选构建 SHA 与最终 PNG SHA 仅作可选追踪；V3 核对真实预览，允许 `inspection.status=pending`。V4 由用户检查主体完整性、背景残留、色边和半透明区域，不能用格式检查替代。
