# 显示节点锚点与层级

本规则适用于正式 Cocos Scene、世界对象、Canvas UI、常驻 HUD 和独立 `DISPLAY_LAYER`。V2 冻结分层和布局锚点语义，V2 将它们写入合同，V2 按合同验收资源，V3 在正式场景验证遮挡与输入。Scene/Node/Component/Prefab 操作遵循[Creator MCP 协议](../../cocos-domain-contracts/references/cocos-mcp-protocol.md)。

## Scene 与 Prefab 显示结构

先按[公共显示结构约定](../../app-domain-toolkit/references/reference-domain-display-ownership.md#公共显示结构约定)确定宿主、内容与共享实现，再建立真实 Scene/Node 树。以下为职责示例，按项目已有 Camera/Canvas 路线取用，不要求固定根名或创建空层：

```text
实际 Scene
├── 世界根 → 地图／角色／世界特效（有世界内容时）
├── Canvas／UI 根
│   ├── 装饰背景
│   └── 安全区与内容根
│       ├── 场景自有页面／HUD → 区域 → 功能组件
│       └── 导航组件实例（实际需要时）
└── 瞬态层挂载入口 → 独立 DISPLAY_LAYER 的 Prefab 实例
```

瞬态层入口须位于适用的实际 Canvas/UI 渲染空间；示例的职责分支不要求它脱离 Canvas，也不自动保证其绘制顺序。Prefab 是组件或显示层的可复用实现，实例实际挂载在宿主下，交付与状态所有权仍按工作项划分。面板内部由功能组件协调底板、文本、图标与命中，不按素材类型平铺。

Camera、世界分支与 Canvas 分别说明坐标、可见范围和输入命中；父级变换、Widget、Layout 及脚本对同一布局属性只能有一个权威驱动者。跨场景常驻节点仅在确需持续生命周期时使用，记录创建、重入、防重复和退出责任，不能把主页私有节点整体常驻以复用导航。共享路由通过公开接口驱动实际场景与显示层，不直接操作其他场景私有节点。

V1 在完整灰盒中用实际 Node/Prefab 验证进入、切换、弹窗打开关闭和适用的输入恢复；V2 将稳定节点身份、真实父级和布局参照落实在现有材料中，V3 从正式 Scene 读回并验证重入、层序和命中。编辑器管理的结构仍通过已连接工具创建、保存和读回，不手写序列化资产。

## 布局锚点与 Creator 锚点

布局合同中的 `origin`、`layout_anchor`、`self_anchor`、`reference_anchor` 是工作流字段，不是 Creator API。对具有 `UITransform` 的渲染 Node，实际锚点由 `UITransform.anchorPoint` 或 `setAnchorPoint(...)` 表达；其 X/Y 是归一化值，Y 从底边向上计。左上原点布局坐标先经过[Cocos 坐标与布局适配](./cocos-adapter.md)转换，再写入 Node 局部位置。

- 当合同声明中心锚点时，渲染 Node 使用 `anchorPoint=(0.5, 0.5)`；其他锚点逐对象记录原因，并经 [`cocos-coordinate-adapter.mjs`](../scripts/cocos-coordinate-adapter.mjs) 将左上原点、Y 向下的逻辑布局坐标转换为父节点局部坐标。不得让引擎默认锚点替代已冻结合同。
- 满幅背景、Tilemap 基准或脚底接触点等需要非中心布局时，布局锚点仍与资源/图像内容分开；使用明确的父节点 bounds、UITransform 尺寸/锚点与转换，不逐帧改锚点制造反馈。
- 对纯布局 Node，`origin_applicability=layout-only` 表示没有纹理原点；仍可使用 `UITransform` 表达父矩形与锚点，但不能把布局语义称为资源原点。
- `animation_offset` 是独立表现位移，不覆盖基础布局位置和锚点。帧序列图像须保持统一画布与动作接触点；原生帧动画接入规则见 `cocos-frame-animation`。

## 显示层分层合同

每个场景在 V2 列出实际需要的层和稳定层 ID，按后到前声明可见顺序；无职责的层可以省略。每层的根 Node、Camera/Canvas、坐标空间、滚动、裁切、输入、生命周期和所有者必须明确，不能仅靠创建顺序决定跨父节点或跨 Camera 的最终合成结果。

统一按[游戏层／内容层、HUD、浮窗与弹窗](../../app-domain-toolkit/references/reference-domain-display-ownership.md#游戏层内容层hud浮窗与弹窗)组织：内容 < 屏幕 HUD < 弹窗层 < 浮窗层。Canvas/Camera 组合必须落实该顺序，Widget 不承担全局层序和输入隔离；最上层 Toast 提示不改变当前模态输入权，弹窗附属浮层仍受所属模态边界约束。

| 层级职责 | 典型内容 | 关键边界 |
| --- | --- | --- |
| 背景 | 装饰性满幅背景、远景 | 通过已冻结 cover 规则覆盖可见 viewport，不接管世界输入。 |
| 世界后景 | 地图、地面、场景后部遮挡 | 使用世界节点树，与世界 Camera 和滚动一致。 |
| 世界主体 | 玩家、敌人、道具、交互对象 | 玩法对象和命中归属清晰。 |
| 世界前景与特效 | 前景遮挡、粒子、伤害反馈 | 声明与世界主体的前后关系；特效不抢交互。 |
| 页面内容 | 当前页面主体与功能区域 | 与上述世界分支共同构成游戏层／内容层；采用各自实际坐标空间。 |
| 屏幕 HUD | 常驻导航、信息和操作 | 在内容上方并遵循安全区，不随世界 Camera 意外移动；世界血条仍按世界深度处理。 |
| 弹窗层 | 非模态面板，以及成对的模态遮罩与弹窗 | 高于 HUD；非模态面板低于当前模态遮罩，只允许最顶模态及其附属交互接收输入，关闭后恢复。 |
| 浮窗层 | Toast、全局短时反馈 | 高于弹窗层；默认无交互、不抢焦点、不吞输入，保持当前模态隔离。 |

独立面板沿用 `popup` 或实际 `drawer`，Toast 沿用 `toast`，仍按独立 DISPLAY_LAYER 管理；窗口内部 Tooltip/下拉跟随所属窗口，不提升到全局浮窗层。表格中的层序是职责关系，不要求每行对应一个 Node 或工作项。

Canvas UI 的同级节点顺序属于同一父节点的 sibling order；确需调整时可使用 Creator `Node.setSiblingIndex(index)`。Camera、父节点或不同渲染根之间的最终合成关系必须由项目配置并通过实际运行核验；同级顺序不能推断跨 Camera 的绘制层级，也不能把布局合同中的局部层级字段当作全局层序。

显示层顺序只表达谁覆盖谁，不决定功能父子归属。全屏背景、投影、阴影、光晕等即使更大或绘制更靠后，也不能仅凭几何或层序成为前景内容的功能父容器；有底板的简单组件可让底板 Sprite 自身兼任组件根。

V2 场景显示层与 coverage 区域的逻辑层序按 `display_layer_planning.inventory[].z_order` 及同批 `layout-nodes.json` 中的显示职责映射到已说明的节点/Camera 组织方案；不要求每个节点重复声明通用 `z_order`。effect-image 的 V2 布局事实由 scene contract 的 `layout_source.nodes_file` 指向同批节点文件，所有节点共用该文件 `doc.viewport` 定义的逻辑坐标空间；UI 引用合同不复制区域或节点列表。V3 在正式场景检查背景、世界、HUD、遮罩、弹窗和特效的组合，禁止用整屏图片代替结构化节点；验证代表性状态的遮挡、最上层输入、关闭后宿主恢复及 resize 后层序/锚点稳定，并记录候选与合同身份。

官方参考：[Cocos 3.8 2D 渲染对象](https://docs.cocos.com/creator/3.8/manual/en/2d-object/2d-render/index.html)、[UITransform](https://docs.cocos.com/creator/3.8/api/en/class/UITransform)、[Node](https://docs.cocos.com/creator/3.8/api/en/class/Node)。
