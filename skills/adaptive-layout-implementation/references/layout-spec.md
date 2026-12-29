# Layout Spec

`layout-spec.yaml` 是页面实现合同，不是运行时状态、合并信号或审查报告。一个页面在 sketch 与 fidelity 阶段维护同一个文件。

## Sketch

`phase: sketch` 必须包含 page、regions、anchors、breakpoints、content、system avoidance、scroll、text behavior、overlays、implementation、invariants、implementation signals 和 evidence matrix。`text_behavior.line_break` 必须结构化声明父级有限宽度、正文自然软换行、已选换行用途的标题/关键文案短语与孤行控制、控件标签和原子文本整体性、动态容器禁止固定高度和截断、反规避规则、完整 fallback 顺序及对应 Widget test id；旧 `wrap` 字段无效。不得出现 `critical_alignments` 或 `parity_cases`，也不得填写尚未产生的目标图、实现截图或测量证据。

`text_behavior.font_sizing` 与同一份正式样式配置对应，不另建文本节点树：`baseline: preserve-confirmed`、`respect_text_scaler: true`，`styles` 为非空数组。每项包含唯一 `style_id`、现有 `region_id`、`role`、`mode: single-line|wrap`、`strategy: fixed|bounded-shrink`、正数 `design_font_size`/`min_font_size`、`unit: logical-px` 和非空 `test_ids`；最小字号不得超过设计字号。角色为 `heading`、`control-label`、`body`、`critical-copy` 或 `atomic-text`。正文只允许 `wrap + fixed`，标题可保留已确认多行，控件标签与原子文本保持单行。

`bounded-shrink` 只允许单行，并声明 `trigger: content-or-width-change`、`failure: revise-layout-or-copy`；`fixed` 不声明缩小触发和失败字段。设计稿确认前配置初始字号，确认后按相同参考条件核对基准，不能将适配范围当作基准容差。系统文字放大不被字号适配抵消。样式 `test_ids` 必须同时出现在 invariant 和实际执行的 evidence matrix 中；这里只检查关联，真实 Widget 仍须按[原生文本指南](../../app-stack-flutter/references/text-layout.md)采集。

反规避字段采用 `anti_hacks.manual_line_breaks: undeclared-forbidden`、`fitted_box: forbidden`、`font_shrink: unbounded-or-undeclared-forbidden`，允许确认目标中的显式断行和正式声明的有界缩小。固定字号放不下或缩小触底后才进入扩宽→父级重排→增高→语义换行的 fallback；各步受冻结目标和用途约束，单行标签不因此获得换行许可，必要文案变更须先更新受影响目标依据。

`page.orientations` 按初始化选择填写 `portrait`、`landscape` 或二者，不能留空、重复或添加其他方向。`evidence_matrix` 只描述结构场景与实际执行的 test id：每个断点覆盖 b-1/b/b+1，并覆盖同宽不同高、项目声明的方向、默认/大字号、默认/最长文案、零/非零安全区和关键动作状态；方向标签须与宽高一致。

## Fidelity

`phase: fidelity` 是 sketch 超集。保留已审语义合同字段，增加：

- `critical_alignments`：合同 id、element、稳定 `flutter_key`、reference 语义边界、稳定 `reference_flutter_key`、typed 双轴 target/Flutter relation、双方 `x/y/width/height/center_x/center_y/reference_center_x/reference_center_y`、可复算双轴 delta、有限非负 `tolerance_logical_px`、非空 `tolerance_basis`、光学信息、双方截图、实际 measurement output、已执行 test id、parity case id。容差依据说明被检属性、逻辑单位、参考条件及目标/测量精度；校验器只检查依据非空，不判断是否合理。
- `parity_cases`：每条只绑定单个冻结 viewport/state/orientation、candidate_id 和同视口 target/Flutter 截图。多视口 parity 必须有多张分别冻结的目标图。

结构 `evidence_matrix` 与视觉 `parity_cases` 严格分离。审阅记录按项目路径引用 layout-spec。

校验器只检查输入规格、所声明几何的算术关系及证据路径/标识字段，不连接 Flutter、不执行 test id，也不读取测量文件来证明其中数据与真实 Widget 一致。公共领域门在 fidelity 模式另核对目标身份及截图/测量文件存在且非空；这些检查仍不证明采集或测试真实发生。执行者须提供实际命令、原始输出和测量来源，用户人工确认实际组合画面。

真实叠层仍须登记语义边界、适用视口、遮挡策略和响应式回退。绝对坐标只能辅助诊断，不能替代关系。

## 相对布局节点

每个 region 必须声明真实 `parent_id`、唯一 `flutter_key` 和 `positioning: relative|absolute`，锚点必须引用已声明的 region 或固定根 `viewport`/`safe_area`。仅弹窗、浮窗、Toast 本体可声明对应的 `floating_root_kind` 并使用 absolute；本体须绑定同 ID、同 `body_kind` 的 overlay，内部节点保持相对并引用本体子树内的节点。实现信号和高保真测量须绑定相同的节点、父级、参照及 Widget key；详见[公共相对布局规范](../../app-ui-layout/references/relative-layout.md)。
