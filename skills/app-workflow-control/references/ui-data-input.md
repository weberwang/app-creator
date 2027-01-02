# 数据容器与平台输入

阶段 5 直接复用模块方案、[生产分组](../schemas/production-groups.schema.json)和运行观察。每种数据展示方式、每种操作环境只设计一次。共用主体跨状态复用，数据与输入要求在 V1 确认，V2.1 整批确认新设计稿，V4 集中验收实际体验。

<a id="component-state"></a>
## 同一控件的状态切换

游戏和非游戏应用都按交互职责划分组件，**禁止仅因状态不同而拆分组件**。先问切换前后是否仍是同一个操作对象。若只是选中项、文字、图标、样式、可用性、进度或绑定数据改变，保留原组件及其输入入口，由状态更新对应属性和内容。

- **Tabs 与底部导航。** 一组标签只有一个父容器。它根据当前选中键或路由更新各项样式、指示器和内容区。各标签可复用同一条目模板，并保留各自的点击目标和无障碍语义。禁止按“选中 A”“选中 B”“选中 C”制作三组完整控件，再用显隐、替换或销毁重建来切换。
- **列表与背包。** 订单的“全部、待付款、已完成”共用一组 Tabs 和一个订单列表。游戏背包的“全部、装备、材料”共用分类栏、网格和格子模板。切换分类只更新筛选条件、数据和选中表现，不按分类复制列表、面板或预制体。
- **按钮与 HUD。** 提交按钮的可用、提交中和禁用，技能按钮的就绪、冷却和资源不足，都由原控件更新反馈和命中条件。冷却遮罩、角标或状态图可以是局部子元素，不为每种状态创建一枚完整按钮。

内容确有不同职责时可拆分，例如地图与背包各自管理不同业务，仍共用同一导航容器。分组评审时说清独立职责，不能只以标签名、状态名或设计稿数量作为拆分依据。声明式框架正常重绘、同模板的多条数据实例和必要的状态差异稿均可保留。

## V1 确定集合与操作

**先判断数据改变了什么。** 数据决定一组条目的数量、顺序、类型或占用情况时，在 `entries` 中用一个 `element` 标记 `assembly: "dynamic-container"`。在现有 `description` 和 `acceptance` 中写清来源、承载方式、更新和溢出行为。一个金额、头像或进度值的变化直接绑定已有控件。游戏世界的障碍、地块和敌人走[关卡装配](level-batches.md)。关卡选择列表属于 UI，局内快捷栏属于 HUD。

| 数据与任务 | 容器选择 | 需要保留的状态 |
| --- | --- | --- |
| 订单、搜索结果、任务记录 | 列表，长内容按量加载或虚拟化 | 当前项、滚动锚点、筛选条件 |
| 背包、相册、选关 | 网格或分页，按可用宽度计算列数 | 选中项、页码和可见焦点 |
| 队伍、装备栏、状态图标 | 固定容量槽位、横排或换行容器 | 空槽、占用、替换和溢出约定 |
| 分类与分组 | 分区列表或树 | 展开状态、选择与返回位置 |

**再确定谁用什么设备操作。** 继承 PRD、GDD、平台约束与已有输入方案。新增或改变交互时，在模块方案的 `inputTargets` 按实际环境登记唯一 `id`、平台 `platform`、主输入 `primary` 和 `interaction`。操作描述包含主路径、冲突处理、取消和适用的简单替代入口。静态展示、沿用宿主输入的纯展示层、无界面服务和纯扩关数据无需另填。

| 目标 `platform` | 首选 `primary` | 交互设计 |
| --- | --- | --- |
| 移动端 `mobile` | `touch` | 轻点选择，单指滑动滚动。按任务采用拖动、缩放或长按。保留系统边缘返回，避免依赖悬停或右键 |
| 桌面端 `desktop` | `pointer` 或 `keyboard` | 指针、滚轮、键盘焦点和快捷操作，关键行为可发现 |
| 主机 `console` | `gamepad` | 方向导航、可见焦点、确认和返回，支持按住与松开的取消 |
| 电视 `tv` | `remote` 或 `gamepad` | 遥控或手柄逐项导航，焦点随滚动可见，退出后恢复 |
| 嵌入式设备 `device` | `hardware` 或 `touch` | 按真实板卡提供的按键、旋钮或触屏选择，核对输入和显示能力 |
| 其他平台 `other` | 按设备选用以上输入或 `other` | 写明设备与具体操作 |

偏离默认主输入时用 `reason` 说明产品或设备依据。模块方案送审和批准时预检已登记的容器和输入，修正有误的声明后沿用原卡。不要从引擎、框架或 Web 技术栈推断使用者一定有鼠标。混合设备按支持范围登记实际方案，复用同一业务动作，切换输入时保留选中项、进度与焦点，更新按键提示，避免一次操作重复提交。

移动端参考 [Apple 手势指南](https://developer.apple.com/design/human-interface-guidelines/gestures/)和 [Android 手势导航](https://developer.android.com/develop/ui/views/touch-and-input/gestures/gesturenav)。手柄和多输入切换参考 [Windows 方向导航](https://learn.microsoft.com/en-us/windows/apps/develop/input/gamepad-and-remote-interactions)及 [Roblox 输入方式](https://create.roblox.com/docs/input)。Web 内容按适用范围核对 [W3C 指针手势](https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures)和[拖动替代](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements)。快捷手势可补充可见按钮。操作必须依赖特定轨迹的玩法应说明原因，保留可行的辅助方式。

以下是与[两步结算模板](../templates/production-groups.json)对应的方案片段。并入现有条目和验收命令，保留原有功能、状态和步骤。

~~~json
{
  "entries": [{
    "kind": "element", "id": "confirm", "assembly": "dynamic-container",
    "description": "订单快照的商品行用列表展示，空订单可返回购物车。",
    "acceptance": "增删和重排后仍选中同一商品行，滑动时不误触提交。",
    "requirementId": "checkout-lines", "command": "npm test -- checkout"
  }],
  "inputTargets": [{
    "id": "phone", "platform": "mobile", "primary": "touch",
    "interaction": "轻点选择或返回，纵向滑动列表，取消滑动不触发购买。"
  }]
}
~~~

## V2 交付可复用的容器

- 同名 `ui` 或 `hud` 组使用 `assembly: "dynamic-container"`，在 `dynamic` 里写 `source: "data"`、`dataSource`、`container`、`rule` 和 `templates`。优先使用平台或项目已有的集合组件。只拆解容器、共享条目和必要变体，禁止把每个实例当成固定节点逐项出图或定位。
- `dataSource` 指向 `dependsOn` 中直接供数的 `data`、`logic`、`service` 或 `world` 组。局部派生数据填本组 id，不添加自依赖。容器引用的供数组默认只负责界面，若同一份配置也用来装配关卡，在对应的 `data` 组用 `sceneIds` 标明实际消费场景。已有数据模型按原来源复用，不为容器重复建实体。
- 每个模板给出 `collection`、`templateId`、`itemKey`。集合用 JSON Pointer 指向数组，空串指根数组。同一来源同一集合跨状态和组复用条目模板及稳定键。样式差异用参数和变体表达。键取条目字段或简单值本身 `$value`，使用集合内唯一的非空字符串或安全整数，不用数组下标。数字 `1` 和文本 `"1"` 不能同时作为同一集合的键。
- `rule` 说明增删重排、复用时重置、空态和溢出。按实际容量选择滚动、换行、分页或固定槽位。长列表按需要回收视图，取消旧请求和事件订阅，避免旧图、选中状态或点击目标串到其他条目。
- 有本地测试数据时可给出 `samples`，每份包括 `path` 和可选根指针 `root`。生产冻结时核实真实文件、集合、实例和稳定键。API 或运行时数据不要求额外导出。专项拆解卡沿用自己的样本要求，关卡交接允许首关一份非空样本。
- 处理操作的 `ui`、`hud` 或 `world` 组用 `inputTargets: ["phone"]` 等标识引用 V1 声明。每个目标至少有一个责任组，纯展示组无需复制。输入归属、滚动与拖动的交接、弹层拦截和取消遵循[交互合同](../../app-domain-toolkit/references/ui-interaction.md)。游戏按[反馈登记与验证](version-visual-gate.md#game-feedback)从 V1 结果核对 `feedbackEvents`，宿主已有事件只在当前消费组验证复用。

## V3 验证数据变化与输入

从正式入口执行。覆盖适用的空、单条、大量、加载与刷新、增删和重排，核查溢出、滚动边界、焦点与选中项、回收后的绑定。用已支持的输入完成主要动作，并验证手势取消、嵌套滚动、系统返回、误触防护和替代入口。区分自动化输入、模拟器和获准的真机结果。

复用 `module-runtime.observations` 的组、状态、消费者、操作、结果和独立 PASS 输出。给容器填实测的 `itemCounts`，可用一行记录一次测试中的数量变化。每个容器跨状态至少观察到一次实际生成条目。业务数据为空时可使用隔离测试数据，保留空态结果。负责输入的组填本次实际验证的 `inputTargets`。每个组覆盖自己承接的所有目标，允许分散在不同状态，不为每一行数据、设备或数量另建业务状态。

~~~json
{
  "groupId": "confirm", "stateId": "confirm", "consumer": "CheckoutLines",
  "action": "载入空订单，插入两条后重排，滑动并取消，再删除一条。",
  "result": "行与商品标识一致，选中项未串行，未误触提交。",
  "itemCounts": [0, 2, 1], "inputTargets": ["phone"]
}
~~~

片段省略的 `outputRef` 必须绑定本轮独立 [module-observations](version-visual-gate.md#module-observations)，其中对应行保留同一组与状态的数量和输入实测。控制器核对声明、覆盖关系与证据身份，手势是否顺手和显示是否正确由用户验收。

## V4 合并审阅与修改

沿现有卡片集中展示数据容器数量、主输入、体验入口和未验证项。修改前执行[影响评估](change-impact.md)。数据结构、模板或条目尺寸变化时，沿依赖、共享模板、同屏关系与布局约束核对重排、尺寸、位置、命中与适配。输入变化还需检查系统手势、滚动归属、提示和焦点恢复。按实际影响回到 V1、V2 或 V3，只调整需要同步修改的部分，保留其他有效结论。
