# 工坊二维视觉还原与同稿返修实施方案

## 范围和原则

覆盖正式二维页面、游戏画面、弹窗、屏幕 HUD 与多语言控件。以工作项的 V1 声明和 V2.1 主稿、差异稿、视口映射及有效人工批准界定意图。只计算设计标注、正式素材图层和运行节点的几何数据。截图由用户检查，程序不分析截图、不自动启动真机。

## 交付顺序

1. V2.1 独立记录来源和原图标注。按状态和对象标识关联，区分布局框、可见框和热区。差异局部稿明确在设计视口中的放置区域。原图有误走新稿，测量有误留痕重测，禁止从生产坐标生成测量基准。
2. V2.2 对照每个可绘制对象的独立标注，核对覆盖、位置、尺寸、净距、比例和对齐。V2.3 沿用任务与素材来源。V2.4 在正式素材选帧、缩放、裁切和文字排版之后读取实际可见范围。V2.5 复核来源和关键偏差，拒绝缺项、证据失效、越界或超过限值。
3. V3 按原生节点的实测数据分别比较冻结布局与独立基准。基准画幅采用几何校验，其他语言、动态数据、适配视口按控件和平台合同检查，不强求所有译文逐像素等宽。V4 在既有三图联动中提供偏差明细、待核对项和返修历史。
4. 返修沿用 assess-change 和 revise-module 的锁、影响评估与归档。用 repairCause 选择恢复点，设计变化重走 V2.1，重测与拆解保留批准稿，素材保留布局，合成保留素材，工程与采集保留冻结。仅恢复有效上游，禁止旧证据直接放行。重复偏差先查上游和共用依赖。
5. 更新工作流、输入协议、示例与测试，同一仓库的插件和安装包使用同份实现。

## 验收

- 用合成数据证明整体错位、图文净距错误、透明留白、实际文字偏心和运行可见框错误能被定位。布局自洽不能替代独立校验。
- 检查主稿与差异状态、缩放留边、局部稿、多语言、动态值和字体证据。不可证明的显示结果明确交给人工。
- 检查合法返修、变相换稿、过期批准、越权修改和失效证据。原样复用与设计变更继续遵守各自约束。
- 进行 T3 回归、技能审计及两种本地构建，不发布、不安装，不替用户决定显示效果。

## V2.1 交稿字段

在 `design-result.json` 顶层添加以下对象。来源是对实际原件的独立标注 `annotation` 或设计工具导出 `design-export`。下面是 1 倍图标与文字的示例。请用真实原稿数据替换。

```json
{
  "measurements": {
    "source": "annotation",
    "regions": [
      {"stateId":"ready","id":"coin","role":"asset",
       "bounds":{"x":24,"y":36,"width":48,"height":48},
       "visibleBounds":{"x":28,"y":40,"width":40,"height":40}},
      {"stateId":"ready","id":"count","role":"text","value":"12",
       "bounds":{"x":80,"y":38,"width":60,"height":44},
       "visibleBounds":{"x":88,"y":46,"width":44,"height":28}}
    ],
    "relations": [
      {"stateId":"ready","from":"coin","to":"count","metric":"gapX"},
      {"stateId":"ready","from":"coin","to":"count","metric":"centerY"},
      {"stateId":"ready","from":"coin","to":"count","metric":"heightRatio"}
    ]
  }
}
```

- 每张已交稿状态至少标注一个对象。主稿可见对象及每个独立参考状态的绘制对象都要覆盖。用稳定 ID 标明原稿中的对象，不提前确定父级、锚点和生产组。仅有布局职责的容器不单独标注。角色为 `solid`、`asset` 或 `text`，文字附原稿中的实际 `value`。
- 区域以该状态原始图片左上角为原点。完整主稿按已审 `designMapping` 投影。非视口尺寸的差异图须在 `measurements.frames` 逐张提供 `{stateId,bounds}`，这里的矩形是其在设计视口中的等比落点。例如 160×160 的局部稿展示在 80×80 区域时，填落点和 80×80，不把局部坐标当作全屏坐标。
- `bounds` 对应布局范围，`visibleBounds` 对应可见主体或字形墨迹，完全一致才可省略。透明留白不计入可见范围，发光与阴影会影响非零透明度范围。无法可靠区分主体时，对图层或文本填具体的 `pendingReason` 代替可见框，仍须标注布局框。禁止用点击范围、系统行高或布局反算值充当实测。
- 完整铺满主稿的底层可声明 `fullBleed: true`，映射后额外覆盖视口留边。
- 同行或同列中心共线且不重叠的相邻标注自动检查净距与中心差。对其他关键组合和比例填写 `relations`。净距 `gapX/gapY` 按后者起点减前者终点计算，中心差 `centerX/centerY` 是后者减前者，比例 `widthRatio/heightRatio` 是前者除以后者。只比较同一状态。拆解阶段比较布局框，组合与运行阶段比较实际可见框。

### 主体、效果、热区与文字

V2.1 的 `measurementsRef` 关联各状态的原稿标注副本 `overlays`。工坊材料中青色为布局，黄色为非零透明度的完整可见区域，绿色为主体，紫色为热区。叠层只用于复核，不作为正式图片或工具的干净参考源。

- 原图存在可以按透明度可靠分离的外影或辉光时，在同一条标注加入 `subjectBounds` 和整数 `subjectAlpha`（1 至 255）。前者独立标注物体实体或字形墨迹，后者依据原始分层材料指定，不能按生产结果试调。V2.4 用已选帧和实际排版的 Alpha 投影分别测完整可见范围和达到阈值的范围。相邻关系优先按主体测量。阴影与主体同样不透明时不能猜测阈值，须补独立源或标记具体的人工检查事项。
- 主操作、交互图标、正文和关键数值标 `critical: true`。提供 `pendingReason` 时仍必须有独立主体基准。未知范围不能替代预览和运行实测。原稿有点击依据时另加 `hitBounds`，可大于布局框，V3 必须实测。各框均为原图像素。
- 文字可在标注的 `typography` 写入从设计源取得的确定样式。长度使用设计单位，基线相对布局框顶部。支持 `fontFamily`、`fontSize`、`fontWeight`、`color`、`align`、`letterSpacing`、`lineHeight`、`baseline`、`stroke`、`shadow`、`maxLines`。拆解必须符合已知样式，推测的候选字体只写入排版方案。

### 文字交付示例

以下为动态数字的 V2.2 组件 `text`。固定按钮文字不得标记为动态。按[各栈文字规则](../../app-domain-toolkit/references/ui-copy-principles.md#静态文本的可见表现)选择路线。

```json
{
  "value": "99", "dynamic": true, "renderMode": "native",
  "fontFamily": "Score", "fontSize": 24, "fontWeight": 700,
  "color": "#FFFAEE", "align": "center", "lineHeight": 32,
  "letterSpacing": 1, "baseline": 25, "maxLines": 1,
  "cases": [{"id": "hundred", "value": "100", "language": "zh-CN"}]
}
```

- `native` 为原生排版。V2.3 可按组件指定 `fontRef`。回退字族在 V2.2 声明 `fallbackFamilies`。可声明 `stroke: {width,color}`、`shadow: {x,y,blur,color}`。原生预览按字距、字重和行高排版，显式基线以字面上伸部估计，原生描边、阴影及实际字库命中由 V3 核实。
- `image` 为固定文字独立图。V2.3 的 `fonts[]` 项填写 `componentId,value,imageRef`，可指定 `density`。指定排版基线时附图内 `imageBaseline`。文字用例逐项提供 `variants: [{caseId,value,imageRef,imageBaseline}]`。禁止给动态文本绑定固定字图。
- `bitmap` 为单页 BMFont。登记 `componentId,atlasRef,descriptorRef`，描述文件使用文本 .fnt，字图和图集使用 8 位非隔行 PNG，单边不超过 4096。按真实字形、步进和偏移排版。Cocos、Phaser、Three.js 固定文字必须用 `image` 或 `bitmap`。各模式可附 `sourceRef` 和 `licenseRef`，仍须核对实际许可。
- V3 代表态和差异态均报实际 `value,clipped`，无裁切填 false。原生文本和位图字另报 `fontSize,align,lineCount,missingGlyphs` 以及已声明的基线、行高和字距，无缺字填 0。原生还要回读实际 `fontFamily,color` 和指定的字重、描边、阴影。按模式提交已绑定的 `fontRef`、`imageRef` 或 `atlasRef,descriptorRef`。字图和位图的烘焙效果按文件引用与实际字形核对，不能伪造原生字库读数。有 `cases` 时实测数组逐条带 `id`、对应语言和同样的文字读数，不能用默认语言代替。切换、恢复和长译文应按各自实际容器和行数要求验证。

## V2.2 至 V4 校验

1. 拆解沿用原稿标识。可见节点的素材参考区按原稿标注向外取整。若显式填写 `referenceBounds`，必须与该区域一致。实际布局框用设计视口单位。V2.3 交付实际选帧、图集、切片和来源。字体由拆解中的 `text.fontFamily` 和 `fontSize` 指定，在 V2.3 的 `assets.json` 可用顶层 `fonts: [{componentId,fontRef}]` 绑定项目内实际字体文件及 SHA-256。修正字体文件回到 assets，修改排版声明回到 layout。
2. 预览在混合前按真实选帧、缩放、裁切及文字排版读取每个图层的非零 alpha 投影。它不代表被其他层覆盖后的最终轮廓。正式 `visualTarget` 保存 `measurementsRef`、`layerMetricsRef` 和 `fidelityRef`。冻结及交接复查来源、覆盖和偏差。逐字形的字体回退与光学居中由用户核对。
3. V3 从实际运行树采集 `visualRestoration.runtimeNodes`。图像和文字在 `bounds` 外补实测 `visibleBounds`，纯色默认填满节点。差异稿标注在同级 `variantNodes` 按 `{stateId,id,bounds,visibleBounds}` 补齐。按原稿另报 `subjectBounds`、`hitBounds` 及上述文字读数。运行可见框与主体还会独立核对 V2.4 正式图层。保留原生采样输出与状态来源，不允许把预览或冻结值拷入报告。
4. 默认提交左上原点的设计坐标。若采集的是屏幕像素，在 `visualRestoration.sampling` 指定 `{"origin":"bottom-left","viewport":{"x":0,"y":0,"width":640,"height":960}}`。可选 `top-left`。视口是扣除外部留边后的实际等比内容区。控制器换算节点矩形、热区、父框、可见框和字号。相机投影、世界矩阵、旋转、裁切及非等比适配先由目标栈应用。其他观察合同仍用各自指定的单位。
5. 浏览器从实际元素和字形度量取数，游戏引擎先将本地四角投影到屏幕，原生界面取排版完成后的绘制范围和实际字库。语言、动态数值和安全区改变时按[专项采样](../../app-ui-layout/references/target-layout.md#compact-geometry)独立复验，禁止对不同译文套用原语言的字形框。
6. 原稿对照以位置、尺寸及远端边缘中偏差最大者报告，绝对限值为 2 个设计单位，比例相对限值为 5%，实测字号为 0.5 设计单位。超过限值阻断，超过一半提示警告。冻结节点到运行节点仍执行原来的半像素边缘检查。缺少必需测量或标识不匹配直接阻断。无法证明的项目标待核对。CLI 超差返回 `metadata.fidelity`，V4 在三图卡查看明细和返修历史。

## 同稿纠错

在 V2 首制过程中直接从出错步骤重做。原件未变、已批准且尚未冻结时，标注错误可用 `visual-target --step remeasure --spec correction.json`。文件只提交 `reason` 和完整 `measurements`，保留原图片、交稿记录和批准。不能借此增加、删除或替换对象、文案、状态、已有关系，不能把已测范围降为未知。

正式二维目标已进入 V3、V4 或已验收后，已有组的局部返修按[修改影响评估](change-impact.md)执行。先提交 `{"repairCause":"layout","reason":"原稿工具栏正确，拆解时误用了安全区原点","groupIds":["toolbar"]}`，再按真实影响补齐 `assessment`。该入口不与 `changes` 混用。控制器推导 `scope`。按根因选择下表入口，不以发现问题的阶段判断。

| repairCause | 适用情形 | 首步 |
| --- | --- | --- |
| design | 设计目标、外观或文案改变 | brief，重新交稿确认 |
| measurement | 原稿正确但原始标注有误 | remeasure，之后 layout |
| layout | 坐标、容器、锚点、字体声明或制作尺寸错误 | layout |
| assets | 已定规格正确，实际素材、选帧、切片等交付有误 | assets |
| preview | 布局、素材都正确，合成程序错误已修复 | preview |
| implementation | 工程实际消费或渲染不符 | V3 |
| capture | 采集程序或运行证据有误 | V3 |

执行 `revise-module` 后依 `metadata.nextStep` 和工作项状态恢复。保留原稿的生产修订按新一轮输入提交 `layout --spec` 或 `assets --spec --groups`，从批准过的最早修改点开始。可重新划分无绘制容器。可见对象、原文、样式意图、分组和有效上游必须不变。原样复用不能直接覆盖坐标。批准已撤销或源文件损坏时，先处理无效来源。重复返修时从 V4 历史定位上轮修改，逐项核对上游和实际消费，再确定本次根因。
