# 居中与机器布局包

## 普通 UI 的原生停靠

每个普通屏幕 UI 节点在已有 `layoutBinding` 中明确真实父级、水平与垂直停靠意图、`anchor`、`pivot`、尺寸策略，以及 `uiLayout.positionDriver` 和 `sizeDrivers`。固定关系使用 `RECT_TRANSFORM` 相对直接父级定位。UI Toolkit 根据实际需求选择 `UITOOLKIT_LAYOUT` 或相对实际父级定位的 `UITOOLKIT_STYLE`。两轴位置和尺寸各自有明确控制者，`pivot` 本身不能证明相对于父级的停靠。弹窗默认相对宿主布局，由父布局管理的子项统一使用该父级定位。

### 按需使用布局组件

- 单个固定子节点直接挂在实际父级下，用 `RectTransform` 的锚点、偏移、尺寸或拉伸表达。固定图标、角标、标签和装饰等即使有多个，只要相对关系可由这些属性表达，也直接配置。居中、固定边距或随父级拉伸无需加 `LayoutGroup` 或额外布局容器。
- 只有确需自动排列子项或按子项尺寸分配空间时，才在现有父节点上使用横向、纵向或网格 `LayoutGroup`。例如道具列表会随数据增减而重排，即使当前只有一条也可使用。按实际职责选择组件和控制轴。
- 自身尺寸确需随内容变化时，才使用 `ContentSizeFitter` 并开启所需轴。需要覆盖自动布局采用的最小、首选或弹性尺寸，或把子项排除出父布局时，才使用 `LayoutElement`。每个位置或尺寸属性由一个机制控制。
- V3 在现有布局规格中写清组件负责的变化场景和属性。V5 回读实际 Scene 或 Prefab，检查固定子项的锚点与偏移，检查自动布局在成员增减、文字变长等对应场景中是否生效。

`SCRIPT` 只在已有结构客观限制原生停靠时声明 `nativeFallback`：`non-parent-reference` 表示真实定位参照不是直接父级；`partial-composite` 表示虚拟组合只是已有父级内容的一部分；`complex-composite` 表示完整组合的实际几何或引用不能由父原生布局表达。必须填写具体 `reason`；验证器同时检查父级、成员和参照，完整等间距单行或单列可用父级原生布局表达时不能声明脚本回退。固定等间距节点可用直接父级锚点和偏移，是否启用父布局由内容变化及重排需求决定。不得为了套用原生布局而改变已确认功能树或添加无职责空容器。

拖拽、指针跟随、世界跟随和过渡可以临时由 `SCRIPT`/`ANIMATION` 控制当前节点的位置；必须在 `positionBehavior` 写明有限 `kind`、`property: position`、功能原因、触发条件、当前布局坐标空间、双轴有限 `range.min/max`，以及 `restore.driver/trigger`。恢复驱动须属于本 UI 系统的原生布局，并对同一节点满足正常原生定位的直接父级参照、锚点、父布局表达能力和布局归属；原生驱动名称与文字交接不能取代这些事实。功能活动期间与原生位置驱动互斥，恢复后再次验证停靠；它不能与 `nativeFallback` 同时声明，也不能用功能标签掩盖静态布局。

在 V3 拆解确认后生成布局图时读取。`ui-layout-plan.schema.json` 规范布局图的机器数据，复用现有 `layoutBinding`；它不是第二份拆解清单、确认账本或新的工作流阶段。`sceneId/stateId`、UI 系统与坐标空间必须明确。每个节点的 `decompositionElementId` 对应 `splitPlan.items[].id`，节点 `id` 对应该 item 的 `targetPrefabNodeIds` 中某个真实 Prefab/Scene 节点 ID；不从几何位置猜测身份或层级。

UGUI 节点可在 `nodes[].rectTransform` 记录 V3 确认的完整配置。按 `anchorMin`、`anchorMax`、`pivot`、`anchoredPosition`、`sizeDelta`、`anchoredPositionZ`、`localEulerAngles` 和 `localScale` 写入实际 `RectTransform`，并从对应 Scene 或 Prefab 回读。采用布局组件驱动的属性，实施时由相应组件负责，并用现有布局驱动合同记录所有权。UI Toolkit 项目通过 VisualElement 和对应布局样式实现已确认的布局。

计划可带 `splitPlanRef`、`prefabStructureRef`、`prefabAssemblyRef`，格式均为 `{ "path": "Artifacts/..." }`，只允许目标 Unity 工程内的项目相对路径。路径引用的是工程中真实保存的工件，不创建虚构的确认记录。纯内存几何 schema 允许不带 refs；`layout-plan`、`layout-check`、`compile-json` 和控制面 V3 要求前两个引用，V5 的 `layout-runtime-check` 与控制面 V5 还要求 `prefabAssemblyRef`。

公共工作流 V3 同时写入 `splitPlanSha256`，冻结 `splitPlanRef` 的实际字节。将确认稿中的可见文字标为拆解项 `visualRouteAnalysis.elementType: text`，在适用 `stateVariants` 内用 `targetPrefabNodeIds` 关联真实文字节点。每个活动 `TEXT` 节点的 `textStyle` 记录确认稿 `source`，并提供 `attributes` 或 `styleId`。`styleId` 引用同一计划 `textStyles` 中的属性数组。文字内容 `content`、绘制可见性 `visible`、字体 `font`、字号 `fontSize`、填色 `fill` 为必检目标。`content` 冻结当前场景状态与语言的非空预期显示值，`visible` 以同一文字组件的 `visible` 探针回读 `true`，`fill` 使用包含 Alpha 的 RGBA。共享样式所引用的属性目标须与各节点的内容一致。仅有位图且无法核实的属性写 `name`、`status: PENDING_HUMAN` 和 `reason`。V3 可交接待确认项，V5 必须解决后才可通过。组件和渲染材质属性路径按[原生回读](ui-layout-runtime.md)交接。

## 输入与派生

每个节点保留原始 `bounds`、稳定的 `decompositionElementId`、实际 `id`、`parentElementId`、`semanticGrouping`、`renderKind` 和完整 `layoutBinding`。`renderKind` 区分 `SPRITE`、`STRUCTURE`、`TEXT`、`BACKGROUND`；底板使用 SPRITE，既保留图片身份也可承担组件根职责。所有几何使用当前包声明的同一种单位，不能把参考图物理像素直接写成 Unity 布局单位。

全屏装饰背景使用 `BACKGROUND`，V3 卡片标记 `role: "background"`。布局以完整视口为参照，双轴 `center`，锚点两端与枢轴均为中心，基准位置零偏移，尺寸保留基准宽高。按视口等比覆盖并裁切，禁止用 `STRETCH` 或双边锚点实现铺满。蒙版与九宫格底板按各自规则处理。

跨工件时按身份逐项对应：布局节点 `decompositionElementId` 必须等于来源 `splitPlan.items[].id`，该 item 的 `targetPrefabNodeIds` 必须包含布局节点 `id`；结构和装配继续使用相同的拆解身份、节点 ID、`semanticGrouping` 与完整 `layoutBinding`。当前 `stateId` 和显示层中的所有屏幕 UI 项都须覆盖，纯结构容器、原生文本及填充也须先有拆解 item，不能只校验有 Sprite 的节点。`parentElementId` 表示实际直接父节点，同一父 ID 即同级表达，`hierarchyRelation` 始终为 `PARENT_CHILD`；`semanticGrouping` 只说明语义归属，不生成额外层级。`viewport`、`safe-area` 是根几何参照，其与结构工件中真实根节点的对应由工具按当前场景绑定，业务节点之间不得使用语义组或视觉距离代替真实父节点 ID。

`roots.viewport` 保存本批完整可见矩形，`roots.safe-area` 保存同批实际安全区矩形。稳定根只是几何参照，不证明有同名 GameObject/VisualElement；它们不能占用业务节点 ID，安全区必须位于视口内。所有节点消费同一份根边界，不能因缺少单节点快照把安全区默认为全屏。

跨工件比较忽略对象字段顺序；`groupingBasis`、`constraints`、`centerAlignment.memberIds` 按集合比较。省略 `positionReferenceId` 等价于使用真实父级，其余布局事实必须一致。拆解的现有 `userApproval.approvalScope` 同时用于核对获批目标节点、状态范围与编号注释中的层级合同，不能只修改下游工件后沿用旧确认。

布局派生仅写入拷贝中节点的 `targetBounds`，不修改原始 `bounds`、确认记录、节点顺序、尺寸、父级或资源身份。原始拆解与布局结果使用不同路径，不能覆盖原输入。

## 单项与组合居中

`layoutBinding.axisAlignment` 表达停靠意图。选择 center 的轴省略策略时使用严格居中；非 center 轴不能声明中心策略。

- `centerAlignment.horizontal/vertical.mode: strict`：节点矩形中心对齐有效位置参照中心，该轴中心偏移为零。
- `mode: reference`：使用有限 `offset` 和具体 `reason`，表达已确认的设计偏移或人工光学补偿。不能自动把测量误差保存为设计意图。
- `centerAlignment.memberIds`：leader 列出自身与全部图文成员，按联合包围框整体居中；成员同父、同上下文且不重叠归组，leader 的外部参照不能来自组内。角标、阴影等非组合成员不参与计算。

例如按钮图标与文字整体居中时，两者沿相同轴移动相同距离，保持间距和尺寸；广告角标独立停靠。不能分别将图标和文字放到按钮中心。父级或独立位置参照移动后，依赖节点按依赖顺序跟随，相同上游位移只计算一次；最终 bounds 从原始数据与策略重新计算，禁止仅清零 offset 后自报通过。

```json
{
  "axisAlignment": {"horizontal": "center", "vertical": "center"},
  "centerAlignment": {
    "horizontal": {"mode": "strict"},
    "vertical": {"mode": "strict"},
    "memberIds": ["purchase-icon", "purchase-label"]
  }
}
```

## 工具与阶段接入

在目标项目中将布局图使用的节点、根几何和决策保存为 JSON，再调用随 Skill 安装的文件工具：

```powershell
node .\.agents\skills\unity-development-workflow\scripts\workflow-files.mjs layout-plan --project-root . --source docs/layout-input.json --output docs/layout-plan.json
node .\.agents\skills\unity-development-workflow\scripts\workflow-files.mjs layout-check --project-root . --source docs/layout-plan.json
```

具体字段以 schema 为准。生成布局图时使用派生的 targetBounds；`layout-check` 从原始 bounds 重算并核对结果，检查引用、联合循环、越界、成员与中心策略。`compile-json --kind ui-layout-plan` 使用同一检查，不把未经检查的布局计划封装为可执行 Job。文件工具的通过仅证明结构与几何事实，不证明用户已确认图或 Unity 已实现该计划。

V3 先确认拆解图，再生成和单独确认布局图；V4 沿资源登记与导入验收执行；V5 使用[实际布局测量](./layout-calibration.md)核对正式组合。目标内的实现修复使用 `repair + revalidate`；只有目标、范围或上游事实变化才回到受影响阶段，不为驱动器技术调整新增审批或强制回退。
