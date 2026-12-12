# 布局卡片与工件

适用于 Cocos、Phaser、Three.js 的阶段 5 V3 图片及 UI 布局。先在工坊的 `decomposition` 卡片确认拆解图，再生成同批布局工件，在独立的 `layout` 卡片确认布局图。运行时仍依据本栈声明的可用性、适配和容差执行，只有明确采用 `exact` 的目标才执行精确差异门。

## 生成目录与产物

调用本栈的 `scripts/generate_layout_annotation.mjs`，把 `--output` 指向独立候选目录。同批保存标准 `layout.png`、唯一 `layout-nodes.json`、实际消费的 `layout-decision.json` 和 `generation-result.json`。修改后使用新候选目录；引用路径使用项目根相对路径。

`generation-result.json` 由生成器写入。stdout 额外返回 `generation_result_file` 和 `generation_result_sha256`，如需保存 stdout，写入独立日志。生成结果使用实际文件路径和摘要绑定同批工件。

## 送审卡片

先用 `show_app_workshop`（`review: "v3_decomposition_review"`） 确认编号拆解，再用 `show_app_workshop`（`review: "v3_layout_review"`） 展示带布局树和锚点的[布局卡片](../../app-workflow-control/references/stage5-review-cards.md#v3-layout-review)。展示标准布局 PNG，把布局节点、决策、生成结果和上游参考作为关联工件。读取卡片中调整的父级、停靠和相对尺寸，写入适用领域输入后重生成，再用新图取得独立布局确认。

## 数据和安全边界

同批 `layout-nodes.json` 是唯一布局事实源。导出图、卡片条目和派生快照都从原始资料表达。真实父级与定位参照必须在同一坐标空间内，关联不得自指或成环；按照本栈合同校验安全区、视口、裁切、边界和明确的溢出原因。布局变更更新 Stage B 决策并重新生成；分组、功能归属或父子关系属于上游拆解事实发生变化时，先回到 Stage A。

## 身份绑定与独立确认

> 适用技术栈：cocos、phaser。

| 身份 | 必须绑定 |
| --- | --- |
| 上游参考与拆解 | 冻结参考图/`target_sha256`、`scene_id`、`state_id`、拆解确认 ID、实际 proposal 文件；卡片展示及工件关联须使用同一参考图。 |
| 布局决策 | `layout_decision_file`、`layout_decision_id`；`layout_decision_sha256` 可省略；决策逐元素覆盖确认元素并与节点对齐字段一致。 |
| 标准标注图 | `layout_annotation_file`、`layout_annotation_sha256`、尺寸、metadata SHA 和 `layout_annotation_identity_sha256`。 |
| 节点快照 | `layout_nodes_file`；卡片关联本批实际节点内容，`layout_nodes_sha256` 可省略。 |
| 历史 HTML | 仅对已有引用核验 `layout_review_file` 与实际工件的绑定。 |

> 适用技术栈：cocos、phaser、threejs。

必要字段在独立 confirmation、decision record 和 user decision receipt 中一致。确认绑定用户在卡片查看的布局 PNG、同批工件和实际用户动作。源图、拆解、决策、节点或布局标注变化时，重新执行受影响的步骤和确认。

> 适用技术栈：cocos、phaser、threejs。

独立布局确认完成后继续 V3 合同回对和生产方案。V4／V5 复核当前工作项的正式接入和运行证据。

## 可复现调用

> 适用技术栈：cocos、phaser、threejs。

以下命令保留现有入口和参数；`--output` 所在目录是本批唯一写入目录，`--layout-decision-file` 可以指向已准备的决策源文件，生成器会把实际消费的决策作为同目录 `layout-decision.json` 输出：

> 适用技术栈：cocos、phaser、threejs。

成功后同目录应有 `layout.png`、`layout-nodes.json`、`layout-decision.json` 和 `generation-result.json`。stdout 额外返回 `generation_result_file` 与 `generation_result_sha256`，调用方据实际路径读取生成结果。stdout 如需保存，使用独立日志路径。
