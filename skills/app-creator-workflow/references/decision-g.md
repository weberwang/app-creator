# 阶段 5 视觉、布局与素材判定规则

本页按当前工作项和适用技术栈使用。复用已有决定与证据，不新增独立流程或审批。

<a id="decision-g01"></a>

## G01 选择游戏场景路线

**判定** 按实际对象选择 world-2d、game-ui 或显式 world-3d，三维场景使用对应空间合同。

**核对** 二维、三维与承载玩法的 UI 按完整灰盒要求集成实跑。纯菜单和只读 HUD 沿用界面流程，循环必经的界面与操作仍须接通。

按[完整灰盒要求](../../app-workflow-control/references/game-graybox.md)确定操作与联动。场景是纯游戏界面时选择 game-ui。世界与 HUD 分开登记各自的内容和证据。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g02"></a>

## G02 选择应用页面路线

**判定** Flutter 和 Expo 的 PAGE 默认 figma-app，ESP32 按实际需求选择，纯设计提案明确标记 proposal。

**核对** 交付等级与出图工具分别判定。阶段 5 的设计提案进入 V2 前必须完成 V0 需求分析和生产分析，提案不能冒充工程验收。

正式实现按 V1–V4 组织，设计来源仍按已确认的 imagegen 或 figma-direct 等实际来源记录。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g03"></a>

## G03 应用确定稿件来源

**判定** App 默认使用 imagegen，直接采用 Figma 设计时记录用户明确决定、实际范围和来源。

**核对** 设计路线名称本身不能推导稿件由 Figma 制作。

使用匹配的 Figma 节点时核对可编辑结构、尺寸、状态和消费关系，并绑定实际稿件身份与确认。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g04"></a>

## G04 准备 V2 输入

**判定** 从已确认的 V1 行为独立形成文字方案及视觉设计。阶段 4 全局稿仅作美术参考，不能作为正式候选、编辑底稿或模块确认依据。

**核对** 发现影响业务规则或数据实体的遗漏时回 V1。

按[正式玩法稿](workflow.md#gameplay-module-design)核对全部适用要素、程序化生成规则与边界组合。V1 原型的功能约束可以使用，临时线框和原型截图不能作为正式设计底稿。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g05"></a>

## G05 核对 V2 覆盖

**判定** 对照 V1 的要素、步骤、状态及转换登记生产组和实际来源。

**核对** 多状态核对 groups 和 states 的使用关系，同一组只维护一份结构。

按[多状态设计复用](workflow.md#state-design-reuse)区分共享结构和局部变体。连续数值按变化规则表达。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g06"></a>

## G06 二维场景包含多个目标

**判定** 逐个登记唯一 targetId 和 candidateId，并关联场景、状态、视口、范围及目标图的实际摘要。

**核对** 覆盖清单须确认全部目标，单个目标的证据不能代替其余目标。

多目标共享组件和来源，逐一登记消费者。

依据见[现行合同](../../app-workflow-control/references/multi-target-visual.md)。

<a id="decision-g07"></a>

## G07 判断是否需要出稿

**判定** V2 正式二维首制、独立页面或弹窗、整体布局和画风调整须先做完整主稿。新增或修改任何显示物体都要先出设计稿。局部修改可在原稿上改，只为未覆盖的变化补差异图。新稿和未经确认的旧稿在 V2.1 整卡送审。

**核对** 用户一次确认主稿与必要差异稿后再拆解。原样复用已确认稿免重审。所有状态均有生产组及真实来源。

按[视觉生产规则](../../app-workflow-control/references/visual-target.md)执行，需要查看局部时参见[分组与变体](../../app-workflow-control/references/version-visual-gate.md#v2-state-variants)。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g08"></a>

## G08 V2 图片拆解后进入布局

**判定** 正式二维从已确认的完整主稿推理父级、定位参照、停靠、尺寸和适配。可复用 Figma 节点及其约束，导出同一完整视觉目标，公共结构只拆一次。

**核对** 已选 Figma 节点充分表达结构时沿用其合同，避免重复要求图片拆解。

布局调整时同步更新受影响组件和实际来源。

依据见[现行合同](../../app-workflow-control/references/stage5-review-cards.md)。

<a id="decision-g09"></a>

## G09 拆解后无保留元素

**判定** 仅可选的辅助拆解记录允许用空 elements 和 noElementsReason 解释无保留项。正式二维主稿必须覆盖 V1 可见对象，组件和布局节点不能为空。

**核对** 空清单必须有实际记录和理由，缺记录不能等同于空清单。

例如纯参考的辅助标注图没有新增拆解项时，先核对正式组件和布局已经覆盖其内容，再登记辅助空范围。

依据见[现行合同](../../app-workflow-control/references/stage5-review-cards.md)。

<a id="decision-g10"></a>

## G10 同一工作项有多张正式稿

**判定** 多张稿件中的共用结构只提取一次，每个组记录实例、布局差异与实际消费者。

**核对** 三维世界先确认机位稿，空间和模型沿专用合同交付，不做二维拆图。

各状态保留自身的操作、反馈和验收。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g11"></a>

## G11 决定静态图制作方式

**判定** 先查能满足当前用途的正式资源，需要新制时遵从已确认的统一路线或逐素材选择 SVG 转 PNG、直接生图。

**核对** 按素材用途核对透明度、尺寸、像素边界和目标中的实际加载。

相同装饰可复用有效源与输出，交互状态和动态内容应分别交付所需素材或组件。

依据见[现行合同](../../app-asset-workflow/SKILL.md)。

<a id="decision-g12"></a>

## G12 图中含交互或动态内容

**判定** 将可操作区域做成独立控件，把可变内容交给模板、配置或真实业务数据及运行挂点。

**核对** 动态文字、按钮状态和可变实例不能烘进不可更新的背景。

例如商品卡片背景可复用，价格及购买按钮应由当前数据和交互实现驱动。

依据见[现行合同](../../app-asset-workflow/SKILL.md)。

<a id="decision-g13"></a>

## G13 Flutter、Expo、ESP32 采用九宫格

**判定** 核对源图宽高不大于最小显示框与各实际显示框，固定角边及合成倍率为 1，中心尺寸为正。

**核对** V3 按实际消费者采样，样本分别覆盖最小宽度和最小高度。

比较源图和显示框的宽、高两个方向。无法读取实际倍率时标记未验证，不能仅凭配置推断通过。

依据见[现行合同](../../app-workflow-control/references/app-nine-slice.md)。

<a id="decision-g14"></a>

## G14 选择布局约束

**判定** 根据真实父子关系、内容变化、视口、安全区、输入与焦点选择原生容器或约束。

**核对** 游戏屏幕界面使用双轴停靠或适用的原生容器。

在目标尺寸下检查溢出、遮挡和触控区域。布局测量与用户对画面可读性的确认分别记录。

依据见[现行合同](../../app-ui-layout/SKILL.md)。

<a id="decision-g15"></a>

## G15 使用一次性布局脚本

**判定** 首次写入后保存并回读目标，立即停用该目标的布局写入脚本并解除自动调用。

**核对** V2 检查重复执行会跳过写入，后续直接增量修改正式布局源。

对于多个目标分别处理写入和停用，不让下次启动或刷新覆盖编辑器中的人工调整。

依据见[现行合同](../../app-domain-toolkit/references/editor-display-authoring.md#layout-script-stop-after-production)。

<a id="decision-g16"></a>

## G16 选择文字实现

**判定** Unity 按 UniText 和 JSON 约定核对，Cocos、Phaser、Three.js 的静态文字按用途评估位图字体或文字图，Flutter 和 Expo 优先原生文本。

**核对** 确有需要时可使用文字图片，动态文案仍须支持实际更新。

核对字体覆盖、文字来源和更新方式。静态标题图片不能承担余额、状态或本地化变化。

依据见[现行合同](../../app-asset-workflow/SKILL.md)。

<a id="decision-g17"></a>

## G17 V2 接入正式目标

**判定** 按当前栈的正式图文采集合同绑定正式入口、图片输出及其实际消费者，并与本批文字报告关联。

**核对** 纯原生实现可以没有图片，不能套用不适用的其他栈采集字段。

formalIntegration 的 entryRef 指向已保存的正式源，images 关联实际 assetId、输出摘要和组件路径。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g18"></a>

## G18 Cocos、Phaser、Three.js 有文字

**判定** V2 冻结正式入口和组件根，V2 比对正式集成来源，V3 独立采集当前运行的文字布局。

**核对** V2 同次报告不能充当 V3 实际运行结果。

将文字组件路径、内容和布局读数关联到当前视觉目标。适用状态和视口变化时按范围补测。

依据见[现行合同](../../app-workflow-control/references/version-visual-gate.md)。

<a id="decision-g19"></a>

## G19 复用生产组

**判定** 逐跳核对来源链的项目、技术栈、对象、宿主、确认材料与当前目标是否仍有效。

**核对** 当前工作项复用有效来源，V3 重新验证消费者，V4 确认正式组合。

目标本身改变时仅沿用仍适用的全局方向，不把旧目标稿确认当作新目标通过。

依据见[现行合同](../../app-workflow-control/references/multi-target-visual.md)。

<a id="decision-g20"></a>

## G20 判断显示质量

**判定** 提供与当前目标对应的截图和检查要点，由用户检查画面并确认显示结果。

**核对** 技术测量与人工视觉结论分开记录，未获明确授权不自动分析截图。

说明本次覆盖的视口、状态和对象。代表样本通过不能自动证明整个模块所有状态均已验收。

依据见[现行合同](../../app-ui-layout/SKILL.md)。
