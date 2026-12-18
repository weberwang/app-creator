# 修改前评估与联动处理

任何修改都先按[影响评估](../../app-creator-workflow/references/change-impact.md)查真实来源、上下游和共享约束，给出直接修改、同步修改、只复验及停止追踪的依据。适用于新旧项目、轻量任务、自动修复、退回重做和 V4 意见。只读查询无需此步骤。分析和登记本身无需用户确认。聊天改变已确认内容时，写入前执行[聊天改稿](chat-review.md#已确认后从聊天改稿)，改后重新送审。回退后按最新状态评估，避免重复回退。

## 日常任务与工程计划

小改在现有任务约定中说明影响和复验范围。正式计划与实施包统一使用 [systemCoverage.impact](../../app-creator-workflow/references/system-module-coverage.md)，在已有模块清单内标出 `directModuleIds`。其他需要同步实施的模块设为 `implement`，保留已有能力并在本批验证的模块设为 `reuse`。给出每个模块的 `reason`、依赖、证据和验证命令。不要把复验对象列为可写文件。修改让原范围失效时，先按实际影响重新规划。

任何有工作项的阶段都可以只读预览。尚无生产组时，修改文件可写成 `{"reason":"订单金额上限变化","paths":["lib/order/amount.dart"]}`。用项目相对路径，可指向即将创建的文件。已绑定实施包时，按路径回查执行单元、直接模块、供应方、下游和已有验证。控制器只能发现已登记的关联，AI 仍须查看实际代码、数据契约和布局约束。外部调用方、动态加载及运行时锚点要主动补查。

所有相关显示对象都按[显示五项](../../app-creator-workflow/references/change-impact.md#display)判断。将布局 `layout`、尺寸 `size`、位置 `position`、输入与命中 `input`、适配 `adaptation` 各放入 `display.adjust` 或 `display.verify` 一次，在 `display.reason` 写清约束、动作和复验条件。全部保留可用空的 `adjust`。确认没有显示影响的纯后台改动用 `noDisplayReason` 写明原因。

[数据容器与平台输入](ui-data-input.md)也参与影响评估。数据源的下游由 `dependsOn` 追踪，共享同一条目模板的其他组以 `same-template` 提示。复验长内容、增删重排、可见范围、滚动、点击和焦点恢复。共用一种设备不代表操作相互影响，手势竞争和跨状态锚点仍按实际关系核对。

## V4 意见先预览再修改

以下示例使用[生产分组模板](../templates/production-groups.json)。AI 在一份修改文件中完成两步。不需要用户逐个判断组、状态或显示项。

1. 写明 `reason`、`scope` 和直接修改的 `groupIds`，例如 `{"reason":"地址校验失败时增加一行说明","scope":"production","groupIds":["address"]}`。直接组也可由 `paths` 匹配当前正式源。新布局、尺寸、位置目标、生产结构、资源或配置变化用 `production` 回 V2。仅修复原定实现用 `implementation` 回 V3。实质业务变化通过 RETURN 回 V1，增删组通过 RETURN 重做 V2。
2. 执行 `assess-change`，从 `metadata.impact` 读取影响候选、状态及 `basisSha256`。按组和工作项填写判断后执行 `revise-module`。若选定同步修改后影响范围扩大，先用同一文件重算并补齐新增结论。文件、依赖、工作项或修改目标已变化时，同样先重算。

~~~sh
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs assess-change --repo . --work-item .workflow-control/work-items/checkout.json --spec changes/address.json
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs revise-module --repo . --work-item .workflow-control/work-items/checkout.json --spec changes/address.json
~~~

项目从其他位置加载技能时按[命令速查](task-details.md#控制器命令速查)替换路径。第二步的文件示意如下，摘要须使用预览返回的真实值。

~~~json
{
  "reason": "地址校验失败时增加一行说明",
  "scope": "production",
  "groupIds": ["address"],
  "assessment": {
    "basisSha256": "填入最新预览摘要",
    "decisions": [
      {"groupIds": ["shell"], "action": "verify", "reason": "外框高度固定，表单在可滚动区域内增高，复验底栏与键盘避让"}
    ],
    "relatedWorkItems": [],
    "display": {
      "adjust": ["layout", "size", "position"],
      "verify": ["input", "adaptation"],
      "reason": "错误说明撑高输入行并下移同组后续控件。沿用控件命中区与安全区规则，复验窄屏和大字"
    }
  }
}
~~~

## 如何判断范围

- `directGroupIds` 来自直接目标。其余候选在 `assessment.decisions` 中各出现一次。需要同步修改选 `modify`，保持原样并验证选 `verify`，同依据的组可以合写。无关联组可省略该数组。
- 自动查找下游消费者、直接依赖、同屏显示组、共用源文件、场景、目标和反馈功能。V2 的 UI、HUD 和世界组可声明 `layoutPeers` 表示跨状态或双向布局关联，不影响生产顺序。已知的新约束用顶层 `relatedGroupIds` 补充。预览中的 `stateIds` 反映直接改动和联动传播所及的状态，单纯复验父级不会使所有使用父级的步骤进入返工。
- `DISPLAY_LAYER` 同时核对宿主与同宿主的其他显示层。预览还追踪同对象、显式生产依赖、功能来源、复用关系和共享源。可用顶层 `relatedWorkItemPaths` 补充同项目的工作项，包括跨栈来源。对每个候选在 `assessment.relatedWorkItems` 写入 `workItemPath`、`action` 和 `reason`。无关联工作项可省略该数组。需联动的其他工作项在各自范围评估、实施和验证，当前修订不会自动改写它们。后台字段变化导致客户端重排时，标明需同步修改的显示工作项，由客户端处理布局，后台无需生产界面。
- 同步改动若影响新的使用方，继续向下游查证。仅使用公共父级或共用资源不意味着需要重新布局。若修改改变了共享约束，就扩展至实际受影响的所有步骤、关卡或场景。

## 写入与复验

控制器在工作项锁内重新核对依据和覆盖范围，缺项或过期时保留原工作项。成功后将原工作项、预览和结论归档，当前 `moduleRevision` 绑定归档与原生产清单。V2 仅允许更新直接和同步修改的组，共用文件或上一轮 V3 已更新的源可同步刷新摘要。V3 计划可以继承冻结的显示判断，复验组的独立源不可划入可写路径。再次提交运行验证时，控制器还会比对保留源文件与修改前的实际内容。对超出评估的新依赖，先更新受影响范围并按[返工规则](../../app-creator-workflow/references/decision-n.md)重新规划。

沿用 V1 和未改变部分的有效证据，核对受影响的消费者、状态转换、异常恢复与跨场景组合。工坊在 V2 至 V4 显示本轮修改影响。若修改主稿或任一差异稿，须回到 [V2.1 整批确认](visual-target.md#v21-设计稿人工确认)，获批后再拆解。原稿和有效决定均未变化时直接复用。V4 按现有入口集中验收，人工显示结果由用户确认。
