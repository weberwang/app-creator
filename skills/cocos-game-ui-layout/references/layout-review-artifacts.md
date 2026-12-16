# 布局卡片与工件

本栈 V2 先建立正式二维完整视觉目标，推理父级、参照、双轴停靠与适配，再按组生产组件，以实际素材组合预览并冻结。保留结构、状态变体与实际消费关系。[布局卡片](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md)只在用户明确要求查看时使用。

## 生成目录与产物

每批包含 `layout.png`、唯一 `layout-nodes.json`、`layout-decision.json` 和 `generation-result.json`。使用独立候选目录。布局 PNG 提供可复核的编号、父子框和说明，节点 JSON 保存唯一布局事实。

## 送审卡片

按[通用卡片清单](../../app-workflow-control/references/stage5-review-cards.md)提供布局标注图，并关联冻结参考、节点、决策及生成结果。需要解释父子关系时，在条目说明中指出图号、父级、定位参照和双轴对齐。在同一批证据中记录对应的视口、安全区、明确的溢出或文字适配要求。

## 数据和安全边界

按[本栈布局合同](layout-contract.md)校验节点身份、边界、父子及对齐关系。用户要求修改时更新负责该事实的上游工件，重新生成后送审。图中布局关系及候选状态都与当前实际工件绑定。

## 身份绑定与独立确认

布局生成结果、V2 场景根计划、布局合同和 `layout-annotation-confirmation/1.0` 共同保存以下同批身份。字段名以机器 Schema 为准，实际路径须指向可读取文件，SHA 仅作可选记录。节点元素/渲染类型、图片资产身份、独立容器理由和九点停靠决策属于本批布局事实；它们随对应节点 JSON、PNG metadata 和拆解确认身份绑定。额外纯结构容器若包裹可用底板与内容，机器只验证 `ui_layout.independent_container_reason` 是适用位置上的非空说明，不以该字符串代替人工对职责的判断。已有确认的元素/关系不因新默认策略自动删除或改写，确需调整时沿原确认流程更新受影响工件：

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#身份绑定与独立确认)。

## 可复现调用

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#可复现调用)。

```text
node skills/cocos-game-asset-integration/scripts/generate_layout_annotation.mjs docs/visual-assets.json --project-root . --scene-id <scene-id> --state-id <state-id> --output .workflow-control/evidence/<work-item-id>/<layout-version>/layout.png --decomposition-confirmation-id <confirmation-id> --decomposition-confirmation-sha256 sha256:<64-lowercase-hex> --proposal-sha256 sha256:<64-lowercase-hex> --layout-decision-file <decision-source.json> --layout-decision-sha256 sha256:<64-lowercase-hex>
```

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-ui-layout-review-artifacts.md#可复现调用)。
