# 布局卡片与工件

本栈 V2 先建立正式二维完整视觉目标，推理父级、参照、双轴停靠与适配，再按组生产组件，以实际素材组合预览并冻结。保留结构、状态变体与实际消费关系。[布局卡片](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md)只在用户明确要求查看时使用。

## 生成目录与产物

每批包含 `layout.png`、唯一 `layout-nodes.json`、`layout-decision.json` 和 `generation-result.json`。使用独立候选目录。布局 PNG 提供可复核的编号、父子框和说明，节点 JSON 保存唯一布局事实。

## 送审卡片

按[通用卡片清单](../../app-workflow-control/references/stage5-review-cards.md)提供布局标注图，并关联冻结参考、节点、决策及生成结果。需要解释父子关系时，在条目说明中指出图号、父级、定位参照和双轴对齐。在同一批证据中记录对应的视口、安全区、明确的溢出或文字适配要求。

## 数据和安全边界

按[本栈布局合同](layout-contract.md)校验节点身份、边界、父子及对齐关系。用户要求修改时更新负责该事实的上游工件，重新生成后送审。图中布局关系及候选状态都与当前实际工件绑定。

## 身份绑定与独立确认

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#身份绑定与独立确认)。

| 身份 | 必须绑定 |
| --- | --- |
| 上游参考与拆解 | 冻结参考图/`target_sha256`、`scene_id`、`state_id`、拆解确认 ID、实际 proposal 文件；卡片展示及工件关联须使用同一参考图。 |
| 布局决策 | `layout_decision_file`、`layout_decision_id`；`layout_decision_sha256` 可省略；决策逐元素覆盖 proposal 确认元素，并是重算节点对齐、center_alignment 与实际 safe-area bounds 的唯一来源。 |
| 标准标注图 | `layout_annotation_file`、`layout_annotation_sha256`、尺寸、metadata SHA 和 `layout_annotation_identity_sha256`。 |
| 节点快照 | `layout_nodes_file`；卡片关联本批实际节点内容，`layout_nodes_sha256` 可省略。 |
| 历史 HTML | 仅对已有引用核验 `layout_review_file` 与实际工件的绑定。 |

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#身份绑定与独立确认)。

## 可复现调用

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#可复现调用)。

```text
node skills/threejs-game-asset-integration/scripts/generate_layout_annotation.mjs docs/visual-assets.json --project-root . --scene-id <scene-id> --state-id <state-id> --output .workflow-control/evidence/<work-item-id>/<layout-version>/layout.png --decomposition-confirmation-id <confirmation-id> --decomposition-confirmation-sha256 sha256:<64-lowercase-hex> --proposal-sha256 sha256:<64-lowercase-hex> --layout-decision-file <decision-source.json> --layout-decision-sha256 sha256:<64-lowercase-hex>
```

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#可复现调用)。

## 本栈配套资料

- [功能语义分组约束](./functional-semantic-grouping.md)
- [正式场景视觉还原与校准](../../threejs-game-asset-integration/references/visual-alignment-authoring.md)
