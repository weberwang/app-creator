# Unity 资源管线

在场景 V3 已冻结拆解与生产边界、准备进入 V4 资源生产和组合验收时读取。

## 前置

每个资源项绑定 Work Item、场景/组件/状态、目标节点、来源、许可、规格、目标项目路径和验证方式。非文字的静态特色外观必须先确认独立生产资产，文字按[UniText 与固定 JSON](text-and-localization.md)判定，无法完整还原效果时直接采用图片路线；文本、动态数据、布局、基础几何、进度、粒子或 Shader 才能进入 `UNITY_NATIVE`，并持有资格证据。存在视觉、授权、外部上传或付费取舍时必须有当前 `USER_DECISION`；普通本地创作和导入不创建多余批准。

消费 V3 的[文本与色彩拆分结果](./visual-decomposition-routes.md)：系统文本、原生填充也须有编号、实施责任与消费节点；非文字低显著性项可按已确认方案核实原生能力；文字按完整还原标准核对字形、效果、排版和适用变化，确认完整才定原生，确认不能则直接图片，未核实则待验证，非文字材质、纹理和光影按独立资产生产或复用。字体/贴图/材质依赖保留真实来源，原生组件加载资产不等于程序生成其外观；原生项与图片项共同参加 V4 资源覆盖检查和 V5 正式组合验收。

公共资源执行[登记与使用规则](./shared-asset-usage.md)：复用前查项目唯一总表，生产者提交独立事实，指定单写者在当前资源交接时合并登记；实际消费关系保存在各场景/显示层拆解和装配合同，同一资源只登记一次，不为每个使用点复制资产。

3D 网格、PBR 贴图、绑定和动作按[3D 生产流程](./3d-asset-workflow.md)路由到各专业能力。新制网格经用户确认后，贴图可选 Meshy 或 Blender 分析后使用生图工具，再按实际模型映射及验证。静态资源按模型/贴图交接，角色按[共同交接](./3d-character-handoff.md)与[Unity 导入合同](./3d-character-unity-import.md)消费真实网格、骨架和动画。

`UNITY_NATIVE` 的基础几何资格不授权创建正式可见 3D 模型；它只覆盖 UI/布局、技术占位、碰撞和实际原生渲染载体等非模型生产用途，按[来源路线边界](./visual-decomposition-routes.md#色彩填充路线判定)记录。正式模型新增用 `MODEL_3D`，复用用有真实来源的 `REUSE`，不能因简单造型改走 Unity 体块拼搭。

V4 允许生产并验证资产自身可复用的资源级 Prefab（如含网格/蒙皮、材质/LOD、Avatar 和角色内部 Animator 的角色），它属于资源交付；禁止的是在 V4 完成正式宿主场景、场景级装配 Prefab、UI 接线或布局校准，这些属于 V5。资源级 Prefab 通过不代表任一消费场景完成。

## 生产与导入

普通图片按[图片优先的确认方式](../../unity-domain-contracts/references/simplified-workflow.md#图片优先的确认方式)直接制作并展示真实候选；动画先说明设计理念并取得动作方案确认，随后制作和验收真实素材。静态图片以画廊或可放大对照交付，透明资源提供深浅底预览；依赖父图的动画按实际素材确认推进。同目标返修直接展示前后结果，不额外等待文字修复方案。

原子资源继承冻结目标中的[玩家可见表达](./game-copy.md)，不从内部规格添加说明，也不借精简规则删改冻结文字；文案保留独立语义和 JSON 来源，图片文字按语言/状态独立绑定，动态内容不固化。候选生产、导入工程结果与用户显示确认分别记录。

1. 枚举 V3 全部资源项，确保每项只有一个生产通道和至少一个消费节点。
2. `REUSE` 核对实际源路径、精确 Unity GUID、许可、已确认视觉要求、实际 Importer 设置、消费节点和相关 Unity 验证；资源引用错误、授权不足或实际质量不满足时修复，不校验源 SHA 或设置摘要。
3. 独立生产位图、模型、材质、字体、音频或 VFX。普通 UI/2D 位图默认以 `sourceScale=1` 生产，批准的平台预算或像素美术合同可覆盖该值；九宫格遵循通用九宫格规范，采用刚好包住固定角边与最小拉伸中心的紧凑小图按 1 倍基线制作并经切片拉伸放大，禁止生产大于显示框的大图再缩小（包括禁止拉高 PPU 或缩放节点／祖先缩小），使用时的 sliced／像素倍率（uGUI `Image.pixelsPerUnitMultiplier`、UI Toolkit `sliceScale`）严格固定为 `1`，不适用覆盖，详见[九宫格合同](nine-slice-ui.md)。禁止从高保真效果图裁切、抠取、放大或轻微修饰成运行资源，禁止整图铺底或把整屏截图作为单区域来源。
4. 导入前按[正式位图尺寸](../../app-asset-workflow/references/technical-processing.md#正式位图尺寸)归一化成品。普通 UI／2D 按 V3 目标与 `sourceScale` 换算，九宫格按冻结的紧凑小图源帧，将约定成品宽高写入 `image-task.output.runtimeWidth` 和 `runtimeHeight`（与 `nineSlice.sourceSize` 一致且不大于目标显示框）。`uwt_import_image` 在写入 Assets 前解码并精确核对该尺寸；直接调用导入服务也须传同样的宽高上下限。生成画布和 `TextureImporter.maxTextureSize` 分别记录。再校验唯一 Unity 实例、Editor 稳定、目标路径和单写者；资源与 `.meta` 归同一单元，禁止猜测或手写 GUID。
5. 通过 AssetDatabase/对应 Importer 导入并设置平台参数；移动或重命名资源使用 Unity API，避免引用断裂。
6. 域重载和导入稳定后，复读 GUID、Importer、序列化引用、Addressables/资源登记与 Console；运行最小 EditMode/PlayMode 或隔离 Prefab 验证。
7. V4 完成资源与导入验收，可提供临时组合预览；V5 在正式宿主 Scene/Prefab/UXML 中完成同屏组合和布局校准。缺项、孤儿资源、占位、旧版本或未验证引用均阻塞。装配绑定 `parentElementId`、`semanticGrouping` 和 `layoutBinding`，不能只凭几何相似证明结构。

SpriteAtlas、压缩、MipMap、Read/Write、色彩空间和 Addressables 由 Unity 平台预算决定，不照搬 Web DPR、Canvas 或统一禁止图集规则。
