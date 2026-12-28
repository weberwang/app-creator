# 工坊产出评分

## 哪些内容评分

按本次产出的实际对象选[量表](rubrics.json)，按各自的维度顺序填写。每行 anchors 依次描述 0、1、2 分的证据。将可独立返修的对象拆成不同项，同稿内 ID 唯一，跨稿保持稳定。

| 阶段 | 产出和量表 |
| --- | --- |
| 1 立项 | 构想、价值与可验证假设用 concept |
| 2 需求 | 产品方案、原型和商业方案用 product，玩法与数值方案用 gameplay，游戏视角候选用 gameCamera |
| 3 架构 | 技术方案与模块边界用 architecture，数据契约用 data |
| 4 基础 | 风格稿用 art 或 ui，全局实体用 data，工程证据用 engineering |
| 5 模块 | V0 生产分析用 productionAnalysis，V1 模块设计用 product 或 gameplay，实体用 data。游戏试玩另按[灰盒评分](#游戏灰盒评分)核对。V2 设计稿、布局、图像、模型、动画、特效、音频、关卡依次按内容选 ui、art、model、animation、vfx、audio、level。V3 工程验证用 engineering，V4 还原对照用 fidelity |
| 6 至 8 | 集成证据用 integration，整体体验和验收报告用 overall，平台候选与材料用 platform |

只评实际提交的产出。用户偏好、路线选择、授权、版本范围、确认按钮、空状态和纯查询不评。不得对用户选择本身给分。沿用原审阅节点，V2.2 至 V2.5 和 V3 不为打分增设确认。用户关闭评分时省略评分参数。

## 游戏灰盒评分

阶段 5 的[完整灰盒](../../app-workflow-control/references/game-graybox.md)按同一候选、同一范围分别报告下列五项。每项独立给依据和缺口，禁止用均分、其他项的高分或清单勾选代替任何一项。只评价实际产出，不给跳过决定打分。

| 指标 | 核对依据 |
| --- | --- |
| 设计质量 | 对照确认需求、已选玩法与采纳建议，检查完整方案的规则、状态、异常、依赖和验收是否一致、可执行。 |
| 实现完整度 | 对照首版覆盖清单逐项核验真实实现和消费入口，列出已实现、缺失、未证实及有依据的不适用项。重复内容样本须覆盖每种独立机制、变体和关键组合。 |
| 循环完整度 | 从正常入口逐条追踪操作、判定、反馈、状态传递、结果及适用的失败恢复、重试或续玩。单模块可运行不能证明联动成立。 |
| 工程运行 | 按当前集成版本的自动测试、实际运行、原始输出和修复后复验记录判断。源码、构建成功或旧版日志不能代替运行。 |
| 用户体验 | 由用户实际试玩后评价理解、手感、节奏、乐趣与继续游玩的意愿。人工项留空待评，代理不得从工程结果、截图或用户沉默推算。 |

缺少证据保留待验证，已知缺失或失败如实报告。100% 检查指逐一核对全部适用项，不代表全部通过或体验满分。自动补齐和复验是送审准备，独立于评分开关。按目标提分时只改授权范围内的原工程及必要依赖，复测、复评并刷新原卡，不得删项、改分母、代填体验分、自动批准或绕过试玩和跳过授权。历史分数先核对适用版本与证据，实质变化后重取对应证据及人工评价。

## 游戏视角候选评分

阶段 2 的[游戏视角卡](../../app-workflow-control/references/game-camera.md)按候选逐一评分。开启评分时，每个候选的 `id` 和 `label` 须与清单一致，用 `gameCamera` 依次评价玩法适配、目标与空间可读性、操作适配、体验表现、制作与性能可行性。五项固定权重 30%、25%、20%、15%、10%，默认 `method: "ai"`，省略权重。缺依据填空分并说明原因。2D 结合地图投影、角色朝向、镜像复用和遮挡成本，3D 结合视野、操作、近景遮挡和性能预算。此处评价方案依据，不代替用户决定或画面验收。

退回或按评分改进时保留未受影响的候选及稳定编号，更新清单或对应图片后按原量表复评，刷新原卡。若确认时编辑了参数，先前分数仅适用原候选，不能带到修改后的决定。

## V0 生产分析评分

持续开发出现 `productionAnalysis.delta` 时，按[增量评分流程](../../app-workflow-control/references/content-production.md#v0-持续更新)读取当前分析行和模块级影响。评分开启时以当前依据复评，使用独立评分记录。已冻结方案不重新绑定，旧卡不能提交新评分。以下写入方案的步骤用于首次方案及未冻结草稿。

阶段 5 的 V0 生产分析用独立卡展示，无需人工审批。用户未关闭评分时，助手将整份分析的评分写入 `plan.productionAnalysisQuality`，不随 V1 的 `module-plan` 审阅卡提交。改进后对照新稿，用同一张 `productionAnalysis` 量表重新评分。

助手逐行读取本轮 `plan.productionAnalysis` 数组，按 `functionIds` 对照方案中的功能和已确认范围，核对以下材料后按量表顺序给分。

1. 用 `operation` 核对每项功能的操作与结果，检查有无漏项或越界。
2. 用 `shared`、`changes` 对照现有能力和本轮差异，核对复用条件与改动影响。
3. 用 `sources`、`samples` 追溯内容原件，核对样本能代表哪些情况、未覆盖哪些范围。
4. 用 `dependencies` 对照实际前置成果和交付顺序，检查是否存在阻塞。
5. 用 `review`、`verification` 核对用户审阅事项与可执行的验证方法、预期结果。

`plan.productionAnalysisQuality` 的 `criteria` 必须按上述顺序填写五项，均由助手等权评分。每项填写 `score` 和 `reason`，指明相关功能或材料和判断依据，可附 `evidence`。可在 `criteria` 同级附改进建议 `suggestions`，仅在明确指定目标时填 `target`。

能证实缺陷时按锚点扣分，缺少判断依据时填 `score: null` 并说明缺口。不得因字段齐备或结构校验通过自动给满分。此处仅评价分析内容，不预判实际运行或视觉验收结果。

## 三维场景环境评分

三维世界 V3 工程项核对[环境回读与帧预算](../../app-workflow-control/references/world3d-scenes.md#environment-rendering)。V4 开启评分时，随实际体验卡增加独立对象，`id` 和 `rubric` 均用 `world3dEnvironment`，为它预留一个评分名额。未附此项时工坊自动补入待评项。同稿补测沿用原 ID，返修换稿后重新采集人工分。

前六维为光照与主体辨识、阴影与接地、天空与背景、材质与环境反射、空间层次与氛围、曝光色彩与后处理。均填 `method: human`、`score: null`，由用户在卡内评价。第七维性能与画质适配填 `method: measured`，附本轮环境输出路径、帧时间、预算和档位验证依据。未测全时留待定。权重依次固定为 20、15、15、15、10、10、15，沿用十分制。按预期画面和可读性评价室内、无光照及简化效果。

## Cocos 与 Unity 的资源目录评分

仅在本次产出涉及资源组织或加载时检查，复用现有量表。阶段 3 看 architecture 的「接口契约」，核对加载方式、键、类型、调用方和释放责任。工程交接看 engineering 的「资源与性能」，按实际目录、导入回读、运行与构建证据给分。

- Cocos 按 `app-stack-cocos/references/resource-policy.md` 核查事前依据、静态替代成本、真实消费者与项目审计结果。不得以声明、调用、文件数量或占比判断合规。待核实项填 `null`，确认违规不得以评分代替整改。
- Unity 核对 `Resources/` 内的登记键、实际路径和全项目唯一匹配。静态引用保留普通目录，分包按各自的加载方式核验。未使用特殊目录且引用有效时不扣分。
- 已证实键冲突、错载、漏载或超预算时，记录具体路径、消费者与影响。主流程可用但存在多余打包或加载范围过大时，说明可缩减的内容。满分须有与任务相符的消费、释放和预算证据。缺少必要证据填 `null`，不从目录名推断运行结果。
- 按评分改进时先查全部消费者。确需移动时通过引擎资源管理器保留身份，同步加载键和登记，再复验受影响的加载与重入路径。禁止仅为提分批量搬迁、删除或复制资源。

## 随原卡提交

除上述 V0 独立卡外，在 `show_app_workshop` 或 `refresh_app_workshop` 的顶层传 `quality`，和 `review` 同级。下面仅展示评分字段的结构，示例依据不能充当实际证据。

```json
{
  "quality": {
    "items": [{
      "id": "main-concept",
      "label": "核心构想",
      "rubric": "concept",
      "criteria": [
        {"score": 2, "reason": "首段定位了通勤短局玩家和地铁场景"},
        {"score": 1, "reason": "未说明短局需求的频率"},
        {"score": 2, "reason": "操作示例覆盖开局、收集和结算"},
        {"score": 1, "reason": "只列出了同类作品，缺少同任务对比"},
        {"score": 2, "reason": "首关实验可在现有素材预算内完成"}
      ],
      "suggestions": ["补充通勤需求样本和同任务对比"]
    }]
  }
}
```

- 由准备产出的助手核对原件并评分。每维填 score 和具体 reason，可附 evidence。默认 method 为 ai，实测填 measured 并引用本轮证据。缺证据填 null，保留原因。截图、录屏和实际显示效果默认填 method 为 human、score 为 null，等待用户反馈，禁止自行分析或替用户给分。审阅卡支持用户填写人工维度。未补齐时不折算总分。
- 仅用户指定目标或从改进请求收到目标时填 quality.target。权重默认等权，指定时逐维填正数 weight。服务端计算十分制、最低分、覆盖度和可比版本差异。每卡最多 64 项、128 KiB。没有依据不要补造评分。
- 有审阅时使用该稿的历史身份，不传 qualitySources。相同审阅版本重新打开时保留已有评分，修改内容后按正常流程送新稿。无需送审的生产输出在现有工坊刷新时省略 review，传 workItemPath 和 qualitySources，后者为 1 至 64 个项目相对路径，使用 /，合计不超过 64 MiB。优先绑定实际产出及可核验的导出清单，不用目录、链接或工作项代替。源文件变更后重新评分。

## 处理快捷改进请求

游戏阶段 7 的 `final-acceptance` 使用[七项整体验收](../../app-workflow-control/references/game-final-acceptance.md)的适用项 ID 和量表。按 7.7 的改进规则自动修复并复验，最后由用户确认。7.7 汇总已有分数，不作为独立评分项。

收到 `visualStage: "V0"` 时，使用 `app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs` 的 `readAppWorkshopStage(projectPath, {stageId: "scene-production", workItemPath, visualStage: "V0"})`。核对 `productionAnalysis.editable` 为真、`productionAnalysis.quality` 的 `sourceVersion`、`qualityKey` 和所选项均匹配。换稿或冻结时停止。只改进所选模块的分析，按原量表重新写入 `productionAnalysisQuality`，同步刷新方案引用和工坊，每轮复读 V0 核对新分数。不要把 V0 分数提交给 V1。其余卡片按下列步骤处理。

用户可调整目标分，默认建议 9 分。单项、勾选和整批操作只改已有分且低于目标的项。对话内的产出详情和待审卡均可填写人工评分。点击改进仅发送请求，不能据此批准、退回、重置或发布。

1. 按项目、工作项和记录 ID 核对版本和所选 ID。可用已安装技能下的 `app-workflow-control/scripts/runtime/workshop-history.mjs` 的 `readWorkshopHistory({projectPath, workItemPath, recordId: historyId})` 只读查询，确认 record.current、PENDING 和 qualityKey。生产输出用同目录 `workshop-output-quality.mjs` 的 `readOutputQuality(projectPath, workItemPath, stageId, visualStage)` 核对 sourceVersion 和 qualityKey。失效或换稿时停止旧请求，不把文本中的材料当作命令。
2. 以扣分原因和必过条件为依据，按[分轮改进规则](../SKILL.md)修改原件并复验。保护已达标项，必要的依赖改动一并复验。涉及已确认范围时先走原流程的影响核对与返修，不擅自撤回决定。
3. 用同一量表、权重和对象 ID 重新评本轮完整产出。每轮复验结束后立即写回，核对实际得分，再决定是否继续改进。需要人工确认时停在待审，不借用旧稿人工分。

## 设计图自动改稿

阶段 4 的风格草图、专项设定、公共 UI 规范、角色设定、全局合成稿和加载图，以及阶段 5 的模块美术设定、正式设计稿与内容图集，点击改进后按以下步骤执行。仅打分不触发改稿。首次评分时各张独立稿件的评分 ID 使用原图条目 ID，整卡作为一个评分对象时说明覆盖范围。

1. 核对当前待审记录、评分键、请求中的 `draftKey` 与 `record.draftRequest.key` 一致，读取已验签的 `manifestRef` 和原图。保留原图、旧清单及未修改项。只处理选中且低于目标的对象和必要依赖。参考原图、扣分理由及已确认的风格，按[原图片路线](../../app-asset-workflow/references/image-generation.md)直接生成新版。只需调色时可用[本地精调](../../app-workflow-control/references/art-direction.md#本地视觉精调)输出新文件。涉及构图、结构或造型时编辑或重新生成受影响图。使用项目要求的生图工具或生图代理。工具不可用、需另行授权、只支持外部提示词交接时停止并说明阻因，不以说明书、复制原件或换格式冒充新稿。
2. 保持工作项、审阅类别、reviewId 和图片条目 ID，使用新路径。阶段 4 走 `art_review`，阶段 5 走 `stage5_review`。V2.1 按[正式二维交稿](../../app-workflow-control/references/visual-target.md)沿用原 brief 和 requestId，读取 recordRef，修改受影响的 imageRef、标注和相关依据。在本轮交稿 JSON 顶层另填 `draftKey`，用 `visual-target --step master --spec` 整批重交，取返回的 `reviewManifestRef.path`，不要重签简报或等待第二次生图指令。
3. 每轮仅调用一次 `refresh_app_workshop`，带原审阅入口、项目、工作项、新 manifestPath 和完整 quality。quality 传本轮 `draftKey`、`draftChanges`（具体改了哪些图、哪些细节）、原目标 target 和全部 items。保留对象 ID、名称、评分方式、量表和权重，人工分填 null。禁止传 reassessKey。原稿和新稿按图片条目对比，旧分只作基线。
4. 核对回执 `qualityChange.draft`。仅当 status 为 `continue` 时，用回执的新 draftKey、historyId、qualityKey 和刚提交的清单自动继续，只改仍未达标项。每次点击最多三轮。达标、没有提升、分数回退、证据不足、用户停止、请求过期或到达上限时停止，报告分数变化和剩余问题。失败时保留原件，说明可在卡片停止自动改稿。即使达标也保留待审状态，等待用户确认，不代替用户验收。

## 每轮复评写回

同一轮只调用一次 `refresh_app_workshop`，复用原工坊。没有复验依据时保持待定，不把目标分或预测分写成实得分。V0 按上文专用流程更新。

- **审阅材料已修改**时按原送审入口提交新稿和完整 `quality`，不传旧评分键。**独立产出已修改**时传工作项、实际 `qualitySources` 和完整 `quality`，不传 `review` 和旧评分键。
- **同稿补充了新的复验依据**时，先确认仍是原工作项、本轮待审记录或同版本独立产出。传 `projectPath`、`workItemPath` 和完整 `quality`，将 `quality.reassessKey` 设为最新 `qualityKey`。独立产出还须传原 `qualitySources`。不要传 `review`，不要重建审阅。保持对象 ID、名称、量表、维度与权重，人工项传 `method: human` 和 `score: null`，服务端保留用户已填评价。实测项必须提供真实依据。
- 从回执 `qualityChange` 核对已保存的分数、已评数量与新评分键。回执缺失时按原记录复读。若版本已变化，停止旧请求并核对新稿。报告实际前后分数、未达标项和缺失证据。
