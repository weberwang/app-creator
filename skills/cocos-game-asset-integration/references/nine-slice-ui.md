# 九宫格 UI：拆解时确定，按小图生产

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-nine-slice-ui.md#九宫格-ui拆解时确定按小图生产)。

## 适用判断

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-nine-slice-ui.md#适用判断)。

不要仅凭“按钮”“底板”等名称选择。需从冻结参考图判断固定区域与可伸展区域，并保留原图外形、层次、边厚和留白。只有单一纯色基础填充可以沿用程序绘制。需要边框、纹理或其它装饰的底板必须使用实际素材。

## 冻结合同

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-nine-slice-ui.md#冻结合同)。

不适用的 UI 皮肤使用 `{ "mode": "not-applicable", "reason": "中心图案必须保持完整比例" }`。普通非 UI 插画可不声明；九宫格不能用于纯结构容器或满幅背景。采用九宫格的底板图片可以兼任 `element_type: container` 的功能根，使用 `render_kind: sprite` 和 `semantic_grouping.kind: component` 或 `region`；保留它自己的 `component_id`、`placement_id` 和图片资产身份，不强制把 Sprite 变为叶子。负责交互/布局的容器按真实职责保留；不得仅为框住底板或满足分类校验新增包装容器。未采用九宫格的普通固定视觉底板派生尺寸计划为 `sprite_geometry={type:'SIMPLE',size_mode:'RAW',content_size:null}`，正式 SpriteFrame 保持完整未裁切原尺寸。

`axis_alignment.horizontal=left|center|right` 与 `vertical=top|center|bottom` 组合表示九点停靠：选择内容在底板或其他参照上的位置关系，并由锚点和偏移补全。九点停靠不表示图片九宫格拉伸，也不触发 `SLICED`、`CUSTOM` 或目标尺寸写入。`nine_slice` 只描述纹理固定边角/边条与可伸展区域；两者独立决策、分别冻结。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-nine-slice-ui.md#冻结合同)。

## 胶囊底板

1. 按[胶囊底板与中心拉伸](../../app-ui-layout/references/relative-layout.md#胶囊底板与中心拉伸)在 V2 按高度等比制作端帽，冻结等高紧凑小图与四边。Sprite Editor 按最终帧测量 `insetLeft/Right/Top/Bottom`。上下均为零属于横向三切片，当前工坊九块合同不接受。无安全切线时使用该尺寸独立 RAW 皮肤，禁止虚填 1 像素边距。
2. 先校验本次 `UITransform.contentSize`，再应用对应 SpriteFrame 与目标框。胶囊只拉中间宽度。按 [Creator 3.8.7 的 sliced 组装器](https://github.com/cocos/cocos-engine/blob/v3.8.7/cocos/2d/assembler/sprite/sliced.ts#L105-L126)，中段宽为 `max(0,W-L-R)`，过窄时该轴还会压缩两侧。高度变化不会自动按比例重算左右边界。不得依赖引擎钳制，也不能通过改写共享资源或缩放按钮根来补偿。
3. 底板兼作父节点时保留单位变换，复查 Label、图标的原尺寸及居中偏移。热区若须独立于皮肤尺寸，交由交互父节点持有，底板作为独立子节点，并按容器规则说明职责。切换状态、Widget 重排及恢复后回读实际帧尺寸、四边、内容尺寸和变换链，按[九宫格制作与实测](../../app-workflow-control/references/visual-target.md#九宫格制作与实测)逐实例检查。

## V2 到 V3 传递

1. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-nine-slice-ui.md#v2-到-v3-传递)。

3. **V3**：正式场景按 V2 已冻结的 `object_fit="nine-slice"` 与 `nine_slice` 实现，一个 Node 只引用一张皮肤纹理。源图实际尺寸不符、参数未冻结、目标过小均阻断，不能临时手填新的切片值。初始位置仍直接来自 V2，偏移默认空。
4. **V3**：在正式场景使用 `Sprite.Type.SLICED`、`Sprite.SizeMode.CUSTOM` 和 Sprite Editor 中冻结的边界实现；对应派生 `sprite_geometry={type:'SLICED',size_mode:'CUSTOM',content_size:{width:目标宽,height:目标高}}`。显示框尺寸由底板节点自身的 `UITransform` 内容尺寸控制；底板可以同时作为组件父节点，不要求增加结构根。局部 scale 保持 1，不通过缩放整张图片改变角边；父 Node scale 会一并作用于所有子节点。只有采用九宫格的图片设置目标宽高，`mode=not-applicable` 或普通非九宫格图片仍使用 `Sprite.SizeMode.RAW` 和 `sprite_geometry={type:'SIMPLE',size_mode:'RAW',content_size:null}`，保持正式 SpriteFrame 的完整未裁切原尺寸，不套用九宫格的尺寸写入逻辑。改变九宫格底板的 `contentSize` 不会按比例缩放其图标和文字子项，子项由布局入口按冻结参照与停靠关系重新计算。父容器 bounds、定位参照或布局尺寸策略不能改写普通图片的 `contentSize`；普通图片不得使用 `STRETCH`/`FLEX`，纯结构容器、文字和命中区域不声明 Sprite 尺寸计划。设计空间到设备的整体变换仍走共享视口入口。resize/wake 重放同一合同，不另写底板尺寸补丁。

Creator 的 Sprite `Sliced Mode` 将图像按九宫格规则适配目标尺寸；它不是独立 NineSlice 对象，也没有 WebGL 前置要求。资源切片边界需在 Sprite Editor 中与已冻结合同一致，并对目标 Creator 小版本及实际目标平台运行核验。依据 [Cocos Creator 3.8 Sprite 组件参考](https://docs.cocos.com/creator/3.8/manual/en/ui-system/components/editor/sprite.html)。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-nine-slice-ui.md#v2-到-v3-传递)。
