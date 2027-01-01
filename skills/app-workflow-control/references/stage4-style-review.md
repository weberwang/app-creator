# 阶段 4 全局视觉方向审阅

游戏先核对[阶段 2 的视角决定](game-camera.md)。画风和配色比较均保持已选观察关系、摄像机行为、代表角色尺度与玩法状态，2D 还要遵守已选朝向和地面投影。未经复核不得以更具表现力的宣传机位替换实际玩法视角。

游戏屏幕朝向独立于镜头和角色朝向。读取阶段 2 首卡确认的 `metadata.gameDisplay`，三稿、专项整屏和合成稿沿用同一方向及设计基准。独立素材按自身规格出图。需要变更时回到阶段 2 首卡复核，不能在某一张草图中单独旋转画面。

基础工程首次制作全局视觉稿，或全局方向有实质变化时，先汇总可用的本地调研与美术参考。游戏由执行者结合项目题材与玩法推荐画法，交用户审阅。配色、光影和氛围留到三张草图探索，由用户选稿后确定。有界面的非游戏 App 和设备界面由 AI 推荐一套视觉风格与界面策略，用户在首卡确认整套方案或填写修改意见。正式确认前完成项目调研。

为 App 制定方案时，先根据 PRD、目标用户和竞品调研明确核心任务与使用情境。按[任务与信息密度](../../app-asset-workflow/references/interface-intent.md#app-task-design)结合品牌、平台与制作约束，在现有 `presentationReason` 中说明哪些信息要同屏、在哪里操作、如何得知结果。例如，用户需要在行进中判断下一次转向时，说明地图、转向提示与偏航反馈如何配合。次要页面可按实际任务采用不同的承载方式，在视觉 brief 中说明。

[App 视觉风格目录](../assets/app-style-presets.json)和[界面策略目录](../assets/stage4-presentation-presets.json)仅供 AI 在内部推导方案和引用 ID。首卡只展示本次推荐、项目依据及调研情况，不提供预设选择器、配色操作或单独的自定义输入框。

游戏可参考[游戏画法预设](../assets/game-style-presets.json)，按世界观、镜头和制作预算选画法，如像素、纸艺、风格化 3D。游戏默认按本地资料形成方案直接送审。仅在需要用户选择参考来源时调用 `show_app_workshop`（`review: "stage4_style_review"`），传入 `workItemPath` 和适用的 `projectPath`，省略 `proposalPath`。等待用户选择按关键词搜索参考或按文档推理。按[参考来源选择](visual-reference-research.md#游戏风格方案生成前)处理 `stage4-style-source`，再按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)提交画法方案。将实际依据与推导结果写入调研清单，用题材、代表场景和核心操作说明画法与项目的关系。确认前不锁定配色、光照、情绪或界面承载方式，用户明确提出的限制仍须遵守。

## 提交风格方案

在当前阶段 4 的 `FOUNDATION` 工作项中保存 JSON 方案。写入 `schemaVersion: "1.0"`、`workItemId`、`projectId`、`stack` 和下列推荐与理由。通过 `visualResearchRef: {path}` 引用实际调研清单。尚无清单时，可先展示预审；确认前须绑定完整清单。

- `recommendedId`、`reason` 记录一种画法或视觉风格及其项目依据。App 使用风格目录中的 ID。预设无法表达推荐方案时，由 AI 写入 `recommendedId: "custom"` 和最多 2000 字的 `customDirection`，其他 App 推荐省略 `customDirection`。游戏也可引用当前方案中已有的 `onlineStyles` 画法 ID。
- App 用 `recommendedPresentationId` 引用界面策略目录的 `app` 条目，用 `presentationReason` 说明 AI 如何从任务推导信息组织、主要操作和反馈方式。游戏方案不填这两个字段。
- 首卡方案不得提交色板、配色理由、生成配色列表或预览选择。用户已锁定的品牌色、功能色与无障碍要求写入视觉 brief。

游戏调用 `show_app_workshop`（`review: "stage4_style_review"`），有界面的非游戏 App 调用 `show_app_workshop`（`review: "stage4_app_style_review"`）。传入项目相对路径 `workItemPath` 和 `proposalPath`，工具工作目录与项目不同时另传项目绝对路径 `projectPath`。方案说明以 Markdown 渲染。游戏卡片展示本版画法及理由，App 卡片展示本版视觉风格、界面策略及各自的理由。用户可直接确认或提交修改意见。确认时 `selectedId` 只填写当前 `recommendedId`，不拼接其他 ID。自定义推荐的 `selectionDetails.customDirection` 必须与方案中的文字一致。

卡片的「已有调研与参考」显示已核实的条目及待补项。资料足够时可直接确认。收到「联网补充参考」发起的 `stage4-online-reference` 时，按[卡片按需联网](visual-reference-research.md)复核版本、补查并刷新当前卡。新资料影响推荐时，同步更新方案和理由，交用户重新确认。

## 确认并出稿

每轮图稿均可在本地精调。按[确认后同步规范](art-direction.md#确认后同步规范)区分直接使用调整图、调整工程参数和重绘。确认只写入选中稿与适用的公共设定，其他方向不带到下轮。

用户提交决定后，插件自动通知当前对话继续。用同样的参数调用对应的 `read_stage4_style_review` 或 `read_stage4_app_style_review`。收到修改意见时，按反馈修订推荐方案和理由，在原卡重新送审。确认后将游戏画法或 App 视觉风格与界面策略、对应理由和确认记录写入现有视觉 brief。自定义方向以已确认的 `selectionDetails.customDirection` 为准。

制作全局风格草图、App 代表稿或预览前执行：

```powershell
node "<技能根目录>/app-workflow-control/scripts/workflow-control.mjs" check-global-visual-draft --repo "<项目目录>" --work-item "<工作项路径>" --proposal "<风格方案路径>"
```

命令通过后，游戏以 `metadata.style` 为出稿依据，用相同的物件和布局比较三种可跨场景复用的表现手法。App 按 `metadata.style`、`metadata.presentation` 和 `metadata.presentationReason` 组织出稿，保留用户明确锁定的品牌色、功能色和可读性约束。自定义风格的 `metadata.style.description` 包含实际确认文字。出稿前结合调研与用户选择，在现有 brief 中记录[项目美术方向](../../app-asset-workflow/references/style-and-production.md#project-art-direction)，按[生成前约束](../../app-asset-workflow/references/style-and-production.md#生成前约束)取用本轮需要的视觉要求，给未确认的具体表现留出探索空间。方案、预设或参考图文件变化后重新确认。

首次建立或实质调整全局方向时，先用首卡确认出稿依据，再逐项审阅[美术设定集](art-direction.md)。画法确认后，按[全局美术设定流程](../../app-asset-workflow/references/game-art-direction.md#stage-4-art-flow)为三稿共用一份场景描述，默认保持同一时段和天气。分发前隐去场景名和物件名，两两比较形体、边缘、明暗、材质和配色的处理。选稿后，各关卡的内容与布局仍按玩法决定。纯 3D 项目需要从工坊发起概念草图时，可在基础工程初始化时指定设计稿生图方式。

<a id="app-style-sketches"></a>

### App 代表页草图与角色设定

首次定调或实质改版时，有界面的非游戏 App 制作 A、B、C 三张独立的完整代表页。三稿遵循同一套已确认的视觉风格和界面策略，保持核心任务、页面、真实数据、关键状态、主操作、角色身份和目标视口一致。出图前在现有视觉 brief 或生成记录中为 A、B、C 各写一句构思，说明构图、配色、光影和氛围的明显差异，探索信息层级、控件形态和材质。每张单独出图，保留必要文案、数据、主操作和状态反馈，避免用剪影、占位色块或仅换色的近似稿供选。用户对照实际原图选定一张后，以选中稿确定整体画风、配色、光影与氛围。后续 UI 三选一保留同一任务，细化字体层级、间距、控件形态及状态反馈。

根据产品规格判断是否有吉祥物、虚拟助手等角色。专项卡可用示范图说明角色气质、比例、摆放和遮挡边界。正式角色默认在阶段 5 V2.0 随使用模块制作，按需交接多视图、表情、动作、成长阶段、触发与恢复条件。只有核心品牌形象、加载动画等确需提前使用角色时，才在专项卡说明用途并提前确认对应形象。

[直接 Figma 设计](../../app-ui-layout/references/figma-app-design.md#冻结来源与机器合同)用真实节点导出的原图参与相同审阅。局部增量可复用仍有效的决定。无界面 Node.js 服务和无屏设备无需视觉审阅。

### 选稿与基线确认

有图形界面的游戏、应用和设备均按本节执行，不限技术栈、二维或三维表现、控件实现方式或出稿工具。用 `show_app_workshop`（`review: "art_review"`）打开[当前审阅清单](stage5-review-cards.md#提交清单)。同一工作项按以下顺序提交，每个引用都绑定当前批准决定的路径。

1. **整体画风三选一**。`global-style-sketches` 通过 `styleDecisionRef` 引用首卡决定。用 `hasCharacters` 说明项目是否涉及角色，保留选中原图和 `selectedId`。
2. **专项设定整卡确认**。`global-art-boards` 通过 `sketchDecisionRef` 引用选稿决定，按需展示环境原画、造型色彩材质、角色风格示范和特效。有 UI 时在同一场景、任务状态、数据、视口、功能和已选整体风格下，分别出 `ui-a`、`ui-b`、`ui-c` 三张有代表控件的完整界面，仅这三稿参与 `q1` 单选。此时不得生成或确认 `controls-icons`。确无 UI 时写明 `uiOmittedReason`，仅省略 UI 比选与公共规范。
3. **确认公共 UI 规范及适用的提前角色**。专项批准且用户明确选定 UI 后，单独提交 [global-ui-standards](global-ui-standards.md)。以实际读取的已选 UI 原图为主参考，结合整体风格原图与功能需求分组制作，单项返修，整组确认。若专项批准了 `earlyCharacterReason`，另用 `global-character-design` 确认指定角色。两卡的 `artDecisionRef` 均直接引用专项决定，适用卡全部确认后再合成。
4. **完整画面合成定稿**。`global-visual-baseline` 通过 `artDecisionRef` 引用专项决定，已提前确认角色时改引角色决定。有 UI 时同时用 `uiStandardsDecisionRef` 引用已批准的公共规范决定。依据选中原图、适用专项、公共规范和已确认角色另制完整代表画面，用户确认后才冻结。适用的[加载与 Toast 联合审阅卡](stage5-review-cards.md#loading-design)再通过 `baselineDecisionRef` 引用该定稿决定。

需要混搭或调整时，在原卡填写意见，保留 `reviewId` 和各图 ID，更新受影响的原图后整卡复审。冻结时在视觉 brief 或风格规格中引用确认的合成稿、专项原图、选项、公共规范与人工决定。V2 依据 V1 模块方案独立出稿，继承全局风格、适用控件和角色规范，不沿用代表稿构图。

工坊总览的阶段 4 默认展示当前代表稿。可展开「历史确认设计稿」逐张查看同一项目此前已确认且仍可验证的设计稿。

## 预设图片参考

目录采用常见的商店风格术语，并补充便于选型的绘画媒介和 3D 表现方式。预设顺序用于横向比较。 [Steam 常用标签](https://store.steampowered.com/tag/browse?l=english) · [Unity 2D 游戏美术风格参考](https://docs.unity.com/en-us/engine/6000.6/manual/unity2d/2d-game-development/2d-game-art-syle-reference) · [Adobe 3D 风格化材质](https://www.adobe.com/products/substance3d/magazine/stylized-art-a-starter-kit-of-100-materials.html)

两份图集由本机 Codex 生图入口生成，随插件分发并从本地加载。[游戏图集](../assets/game-style-references.webp)按游戏风格目录组织为四列三行，每格是同一原创河流、石桥和暖光木屋的不同画法。[App 图集](../assets/app-style-references.webp)按 App 风格目录组织为三列三行，每格是同一虚构城市活动首页的不同表达。具体项目仍需登记与目标用户和使用场景相关的实际参考。
