# 视觉生产领域门禁

执行公共规则时，同时读取当前技术栈参考中的原生补充和“本栈配套资料”。各段仅适用于标注的技术栈；结构化证据不代替用户对显示效果的人工验收。

第 4 阶段确认全局视觉方向。V1 确认模块方案，V2.1 由用户整批确认[正式二维设计稿](reference-domain-visual-sequence.md#正式二维显示)，再拆解、生产、导入、组合与冻结，V3 实现并验证实际消费，V4 由用户审阅实际效果并定稿。

## 视觉生产硬门

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

V2 按唯一组件组记录状态、动态内容及资源需求。根据正式效果图按 region 提取结构，`annotation_number` 仅是区域编号，`component_id/atomic_visual_key` 标识唯一原子部件，重复实例用 `placements` 表达。共用组件不重复拆解或逐状态送审。

> 适用技术栈：cocos、phaser、threejs。

生成式位图的每个唯一 `component_id × required state_id` 必须绑定一个独立位图，并强制 `delivery_mode=individual`、`atlas_allowed=false`，不能使用图集；其尺寸由验证器按逻辑像素 `ceil(max placement width/height × intended_scale_range.max)` 自动计算，`expected_assets.width/height` 必须精确等于该最小值，图片生产基线 `max_dpr=1` 和 `padding_policy=none` 必须存在；运行时实际 DPR 仍由设备动态读取并封顶为 2，历史 1.5/2 倍生产证据须重生成或标记 `stale`。固定视觉组件只允许 `image-generation`、`authored-raster` 或有证据的 `reuse`，交付为真实 PNG/JPG 位图；程序可处理布局、交互热区、碰撞与数据。绘制美术外观仅限单一均匀的纯色基础填充，其余使用实际素材。

> 适用技术栈：cocos、phaser、threejs。

V2 `production_contract_audit` 必须逐部件核对实际输出和 `component_usages`；F2 只消费 `validationMode=MACHINE` 的确定性机器事实，不再产生 `production_contract_review` 或 `component_reviews`；V3 还必须绑定 F3 runtime replay、非空 freshness-bound fidelity cases、运行时实际消费及无未批准替换。

> 适用技术栈：cocos、phaser。

Spine 换皮的 `spine_batch_acceptance` 只表示局部批次生产锁定。它必须核对批次 revision、实际审阅图、候选 Cell 和 Region 顺序，但不构成公共控制器的动作批准、不计为场景 V2 拆解记录，也不得绕过 V3 运行态证据。

## 生产与人工验收

> 本节图片目标、候选图及拆解布局条款适用于图片／UI；世界模型按[内容分流](game-design-exploration.md#implementation-routes)交接，常驻 HUD 仍用原 UI 合同。

> 适用技术栈：cocos、phaser、threejs。

V2 的生产依据、布局和资源按实际依赖组织。V3 在真实工程核对实际消费、行为和恢复。V4 由用户检查主稿、组合预览与运行画面。费用、外部写入、真机与发布仍须准确授权。
