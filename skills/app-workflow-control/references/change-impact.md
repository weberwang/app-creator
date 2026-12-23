# 修改前评估与联动处理

任何修改都先按[影响评估](../../app-creator-workflow/references/change-impact.md)查真实来源、上下游和共享约束，给出直接修改、同步修改、只复验及停止追踪的依据。适用于新旧项目、轻量任务、自动修复、退回重做和 V4 意见。只读查询无需此步骤。分析和登记本身无需用户确认。聊天改变已确认内容时，写入前执行[聊天改稿](chat-review.md#已确认后从聊天改稿)，改后重新送审。回退后按最新状态评估，避免重复回退。

<a id="module-change"></a>
## 阶段 5 的模块变更归属

先定位当前模块、批次和用户已确认的约束。判断**新要求能否与原决定同时成立**。能同时成立就保留阶段 1–4，按本批实际变化更新模块方案、生产材料和验收。上游没有列出细节、使用同一个文件、多个模块需要适配，都不能单独作为撤回上游决定的依据。

| 实际变化 | 处理位置 |
| --- | --- |
| 已批准扩展范围内追加同类配置或内容 | 走[内容增量](content-production.md)，遵守批次、首批验收和交付承诺。新增行为或界面走正常模块流程。 |
| 新增可独立验收的道具、任务等机制，原有承诺和架构仍成立 | 优先在阶段 5 新建业务模块，独立走 V1–V4。原模块保留进度，接入点分别评估。 |
| 补充异常处理、反馈或私有字段，原业务决定仍成立 | 记入本批差异，复验实现。新增可见稿在 V2 集中确认，不重开 V1。 |
| 本模块扩展能力、改变用户可见行为或出现新的成本、风险取舍 | 合并到本批 V1 方案，关联需求、使用方和验收。未确认的草案直接补齐，改变已确认的模块决定时只修订对应项。 |
| 业务决定不变，新增组件、调整布局或替换素材 | 从本模块 V2 处理，复用未变部分。新设计稿和必要差异稿在 V2.1 集中确认。 |
| 实现偏离已确认方案，或仅调整内部实现 | 在实现阶段修复并复验受影响路径，保留方案决定和必要的 V4 验收。 |

例如给失败弹窗补充已允许的激励跳关入口，点位和奖励细节在 V1 定义，按钮在 V2 设计。若原决定明确全程无广告，先核对阶段 2 商业化决定。模块新增私有字段记入数据字典增量，修改共享存档的权威字段才需核对阶段 4 的全局实体决定。

确有冲突时，在现有影响评估中合并列明原决定、拟改差异和受影响的使用方。按归属定位阶段 1 项目目标、阶段 2 产品承诺、阶段 3 架构与模块职责或阶段 4 共享数据与全局视觉。一次整理本批已知差异，只提交实质改变的审阅项，沿[联动复核](review-reuse.md)处理依赖，不从阶段 1 顺序重走。范围不清时只澄清影响判断的分歧，继续独立工作。

实施前把本批需求与来源写入现有任务范围，用 `systemCoverage.requirementsRef` 绑定本批材料，保留原需求编号和适用的原始依据。不要为保持文档同步而覆盖已签署的 GDD、PRD、架构图、原型或阶段 4 回读。冻结依据缺失或摘要失配时先核实和恢复原件，不用模块说明代替批准或绕过原始来源校验。

### 一次登记本批差异

阶段 5 发现新增或改动时，先核对原文和实际使用方，按对象把同轮变化合并进 `changes`，用同一份文件执行 `assess-change` 和 `revise-module`。级别由控制器按下表中的业务事实推导。已有明确用户要求要记明来源，不重复提问，不代用户签署审阅或新增授权。

| 事实字段 kind | 级别和入口 |
| --- | --- |
| `fix` 按已确认稿纠正实现，不改变显示目标 | L0，V3 工程复验，沿用 V1、V2 |
| `detail` 原约束内补全、`private-data` 私有实体或字段 | L1，V3。已确认行为不变，不单独送审 |
| `design` 新增或修改显示物体（包括文案、配色、动画和状态）、`groups` 增删生产组 | L1，V2。只处理本轮设计及依赖，必要稿件合并到原 V2.1 |
| `content` 同类关卡或内容 | L1，已开始生产的批次转到 content-delta。新批次先核对内容计划、前置验收和承诺，按既有内容入口交付 |
| `feature` 扩展本模块能力、`decision` 行为或重要取舍变化、`shared-add` 共享实体非破坏性扩展 | L2，本模块 V1 集中呈现差异 |
| `new-module` 独立机制、`shared-new` 首次定义共享实体 | L2，新业务模块从自己的 V1 开始。已有模块新增共享实体时在所属模块 V1 登记 |
| `goal` 项目目标、`product` 产品承诺、`architecture` 架构和职责冲突 | L3，分别定位阶段 1、2、3 |
| `global-data` 共享含义、归属、生命周期或删除冲突，`global-visual` 全局视觉冲突，`foundation` 必备公共能力改变 | L3，仅复核阶段 4 的对应决定及依赖 |

例如在已有重试机制内增加私有计数。新文件也可先评估，若改已有组则提供 `groupIds`。

~~~json
{
  "reason": "复用原重试规则，记录本次连续失败次数",
  "paths": ["lib/retry.dart"],
  "changes": [{
    "id": "attempt-1", "kind": "private-data", "object": "重试/本轮失败次数",
    "source": "需求 R12 的失败重试规则", "before": "未保留次数", "after": "内存计数，退出本局清零",
    "consumers": ["本局重试逻辑"], "verification": ["连续失败两次后退出，重进为零"]
  }]
}
~~~

1. 读 `metadata.impact.route` 的 `level`、`phase`、`action`、`upstream` 和逐项 `rows`。每条有独立 id，object 取稳定对象名，后续修订从上次 after 接续。共享实体变化须提供 `entityId` 和非空 `consumers`，核对自动发现的同栈引用，并用 `relatedWorkItemPaths` 补齐动态或跨栈引用。可选字段作为增补记录，不改阶段 4 已签署的实体原件。若涉及定义冲突，按 `global-data` 处理。
2. `merge` 留当前进度，`revise` 按原有组局部返修，`return` 一次回到本模块最早受影响环节。按下文补齐 assessment 的摘要、联动与显示判断，执行 `revise-module`。无分组时可省略 decisions。使用 changes 时省略 scope。已按聊天决定回退的，先读状态，再登记剩余差异，避免重复回退。没有新增或修改显示物体、原稿仍适用且显示六项全部仅复验时，可在本轮 V2 简报使用 `mode: "reuse"` 和 `scope: "local"`，说明 reason。控制器复核本轮归档、原稿与决定，不能借此换图。
3. `review-upstream` 只读列出冲突，不能写入。合并复核相关决定，独立差异可拆开继续。`content-delta` 沿用内容路径，`new-batch` 从新工作项登记。三者均不在原批写入。
4. 尚未生效的提议可以用 `withdraw` 撤回，提供新 id、相同 object、反向的 before 和 after、来源及复验范围。退修不等于批准。审阅卡先列本轮差异，完整材料仍可查看。V1 只签署本轮方案，V4 绑定本批全部差异，真实验收通过后才把 pending 变为 effective。同对象旧版标记 superseded，撤回项标记 rejected。

### 从现有模块新增独立机制

例如战斗规则、胜负和存档归属不变，新增独立的任务进度和领奖规则。在当前模块上用以下计划评估。若领取奖励要改背包逻辑，在 `relatedWorkItemPaths` 列出背包工作项。

~~~json
{
  "reason": "依据现有战斗结果追踪任务，不改胜负规则",
  "newModule": {"id": "quests", "objective": "独立追踪任务和领取奖励"},
  "paths": ["src/quests.ts"],
  "changes": [{
    "id": "quest-tracking", "kind": "new-module", "object": "任务/领取",
    "source": "本批任务需求", "before": "无任务系统", "after": "完成条件后可领取一次",
    "verification": ["重进后仍显示领取状态", "重复提交不重复发放"]
  }]
}
~~~

每份计划只创建一个独立 `MODULE`，只填新增路径，允许同批附带 `shared-new`。新实体按[共享实体定义和引用](foundation-data.md)在新模块 V1 交付，真实验收后其他模块才可使用。新增显示对象仍通过 `init` 绑定宿主和生产批次，原模块已有文件、组、交互和入口单独评估。确实改变产品承诺时同时列出 `product`，控制器优先报告冲突。

核对 `assess-change` 的 `new-module` 路由。填入 `assessment.basisSha256` 及实际显示和联动判断后执行 `revise-module`，从返回的 `metadata.workItemPath` 继续新模块 V1。原工作项即使已归档也保留原状。若仅复验某个消费者，填 `verify` 并说明其输出为何不变，在此停止追踪。填 `modify` 后若新增下游，重算并补齐判断。关联项仍在自身工作项中修改或复验，不自动签署。

### 查看当前有效文档

执行 `current-requirements --repo . --work-item <当前模块路径>` 只读获取[四份当前版文档](current-requirements.md)。交付时加 `--write`，按正文摘要保存同一版本，保留原始批准材料。阶段 4 普通业务文件更名或移除按[基础文件接管](foundation-evolution.md)事前声明。

## 日常任务与工程计划

小改在现有任务约定中说明影响和复验范围。正式计划与实施包统一使用 [systemCoverage.impact](../../app-creator-workflow/references/system-module-coverage.md)，在已有模块清单内标出 `directModuleIds`。其他需要同步实施的模块设为 `implement`，保留已有能力并在本批验证的模块设为 `reuse`。给出每个模块的 `reason`、依赖、证据和验证命令。不要把复验对象列为可写文件。修改让原范围失效时，先按实际影响重新规划。

任何有工作项的阶段都可以只读预览。尚无生产组时，修改文件可写成 `{"reason":"订单金额上限变化","paths":["lib/order/amount.dart"]}`。用项目相对路径，可指向即将创建的文件。已绑定实施包时，按路径回查执行单元、直接模块、供应方、下游和已有验证。控制器只能发现已登记的关联，AI 仍须查看实际代码、数据契约和布局约束。外部调用方、动态加载及运行时锚点要主动补查。

所有相关显示对象都按[显示六项](../../app-creator-workflow/references/change-impact.md#display)判断。将布局 `layout`、尺寸 `size`、位置 `position`、输入与命中 `input`、适配 `adaptation`、可见内容与外观 `appearance` 各放入 `display.adjust` 或 `display.verify` 一次，在 `display.reason` 写清约束、动作和复验条件。全部保留可用空的 `adjust`。确认没有显示影响的纯后台改动用 `noDisplayReason` 写明原因。

[数据容器与平台输入](ui-data-input.md)也参与影响评估。数据源的下游由 `dependsOn` 追踪，共享同一条目模板的其他组以 `same-template` 提示。复验长内容、增删重排、可见范围、滚动、点击和焦点恢复。共用一种设备不代表操作相互影响，手势竞争和跨状态锚点仍按实际关系核对。

## V4 意见先预览再修改

在 V4 先判断是否仍属于已有组的局部修改。填入 changes 后，控制器按上表分流，业务方案变化、增删生产组分别走本模块 V1 或 V2 的 [RETURN 流程](task-details.md#返工和中断恢复)。下面展示只按已有组返修时的评估字段。

以下示例使用[生产分组模板](../templates/production-groups.json)。AI 在一份修改文件中完成两步。不需要用户逐个判断组、状态或显示项。

1. 写明 `reason`、`scope` 和直接修改的 `groupIds`，例如 `{"reason":"地址校验失败时增加一行说明","scope":"production","groupIds":["address"]}`。直接组也可由 `paths` 匹配当前正式源。新增或修改显示物体、调整布局、尺寸、位置、适配、生产结构或资源用 `production` 回 V2。即使布局不变，新增对象或仅换字、换色也须将 `appearance` 列入 `adjust`，先出设计稿并确认。仅修复原定实现用 `implementation` 回 V3。实质业务变化通过 RETURN 回 V1，增删组通过 RETURN 重做 V2。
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
      "adjust": ["layout", "size", "position", "appearance"],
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

沿用 V1 和未改变部分的有效证据，核对受影响的消费者、状态转换、异常恢复与跨场景组合。工坊在 V2 至 V4 显示本轮修改影响。任何新增或修改显示物体都须先出设计稿。二维回到 [V2.1 整批确认](visual-target.md#v21-设计稿人工确认)，获批后再拆解。原稿和有效决定均未变化时直接复用。V4 按现有入口集中验收，人工显示结果由用户确认。
