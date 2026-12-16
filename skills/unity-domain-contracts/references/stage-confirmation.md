# 阶段 5 模块确认

## 阶段交付与确认

Unity 的 SCENE 和 DISPLAY_LAYER 分别建立工作项，按真实场景、显示层宿主及适用状态交接。

| 阶段 | 依据与操作 | 用户参与 |
| --- | --- | --- |
| V1 模块方案 | 玩法、状态、交互、空间与验收 | 确认方案 |
| V2 设计与生产 | 按 UI、HUD、世界、资源等组建立组件结构；定位实际 Scene、Prefab 和组件来源，必要时才拆图 | V2.1 整卡确认正式二维主稿与必要差异稿，再拆解生产 |
| V3 实现与验证 | 实际工程装配、运行轨迹、状态与消费者观测、自动修复和复验 | 可查看 |
| V4 审阅与定稿 | 正式运行入口、结果、检查要点及修改意见 | 用户确认当前版本 |

## 确认记录

V1 的 `module-plan`、适用的 [V2.1](../../app-workflow-control/references/visual-target.md) `formal-design` 和 V4 的 `runtime-acceptance` 绑定工坊的真实决定。公共控制器核对 V2.1 的 `designDecisionRef`，Unity 独立领域输入的 `stageReviews` 只登记 V1 与 V4，不重复送审。原样复用已确认稿免重审。按[分组与变体](../../app-workflow-control/references/version-visual-gate.md#v2-state-variants)保留组标识和来源。运行结果以真实消费者、工程输出和目标宿主为依据。截图和视觉结果交由用户检查，不将机器检查登记为人工通过。

## 阶段推进与失效

执行[四阶段命令](../../app-workflow-control/references/version-visual-gate.md#视觉工作项字段)。V4 需要修改时先用 `assess-change` [核对关联影响](../../app-workflow-control/references/change-impact.md)，再按组执行 `revise-module`，资源、结构和布局变化回 V2，纯实现问题回 V3，复验后重新送审。实质方案变化回 V1。独立授权不由阶段审批代替。
