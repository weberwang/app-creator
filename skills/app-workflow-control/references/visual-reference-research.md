# 卡片按需联网

阶段 4 全局视觉方向卡和 V2 草图卡默认展示项目已有依据和本地案例。仅当用户点「联网补充参考」时，由当前 Codex 对话调用可用的普通公开网页搜索工具。打开卡片、选择风格或状态、确认本地结果、随机配色及自动交接均沿用本地流程。此流程使用现有[调研与复用规则](../../app-creator-workflow/references/professional-conventions.md#product-market-research)，无需 GamRef 远程 MCP 或账号。

## 本地准备与审阅

先从 GDD、产品 brief、视觉 brief、现有调研和有效基线复用结论。游戏按[本地游戏界面案例](../../app-asset-workflow/references/game-ui-reference-cases.md)选择与玩法、状态和输入方式匹配的画面规则。游戏和非游戏可按[本地移动产品设计参考](../../app-creator-workflow/references/local-mobile-patterns.md#视觉与动效)补充布局、视觉令牌和动效做法。已有依据足够时，沿用阶段 4 或 V2 的正常确认／出稿流程。

阶段 4 把可核实的观察写入现有调研清单。采用随插件分发的原创案例时，把实际采纳的规则和案例 ID 写入项目的视觉 brief 或已有参考资料，再按现有 `fileRef` 合同引用项目内的文件版本。资料未齐时也可先展示推荐和缺口，缺口可由用户补提供的材料、既有研究或主动选择联网解决。V2 只写本模块需要使用的规则，在文字方案的 `referenceNotes` 中按 `{label,summary,source?}` 表达。`summary` 写当前设计采用的做法，`source` 可写本地案例 ID、项目文件路径或公开链接。已有全局调研引用随模块方案使用，模块新增参考保留在当轮方案。

## 处理用户请求

1. **核对当前版本。** 消息的 JSON `action` 为 `stage4-online-reference` 或 `v2-online-reference`。阶段 4 按项目、工作项和方案路径调用相应 `read_stage4_style_review` 或 `read_stage4_app_style_review`，核对 `PENDING` 与 `proposalSha256`。V2 读取实际工作项，核对正式 V2、`displayPlanDraftRef` 的路径和摘要、`displayPlanDraftRevision` 与消息中的 `planRef`、`reviewVersion` 一致，并确认当前无已登记的草图决定。核对所选 `state` 仍存在。若请求已过期，展示当前版本；已有确认继续有效。
2. **只补具体问题。** 阶段 4 优先查尚缺的项目级结论和与当前画法、承载方式相关的案例。V2 只查所选显示状态的布局、操作对象或反馈。搜索词使用公开的玩法、任务、设备和状态描述，项目路径、内部文件内容和未公开信息留在本地。阅读可追溯的公开资料，保留链接、查询日期、观察和适用依据。同一来源已查过时复用原证据，缺少可信结果时如实标记。
3. **写回并展示。** 写入前重新核对方案摘要和审阅状态。阶段 4 将新增结论和仍有效的已用结论写入新版本调研清单，只更新当前方案的 `visualResearchRef`。旧基线和其他方案继续引用原文件及摘要。按有效选择保存 `previewChoice: {styleId,presentationId,paletteId}`。若选了 `custom` 并已填写方向，保留用户的 `customDirection`。再用原阶段 4 工具展示新卡。V2 更新当前未确认文字方案的 `referenceNotes`，记录来源和用于当轮设计的规则，只修改确受影响的草图，再用 `show_v2_sketch_review` 重新展示。用户在更新后的卡片决定是否采用。本轮无可用新证据时保留当前资料和确认状态，说明缺口并重新展示当前卡片，恢复本地继续或重试入口。

V2 单状态用户可点「使用本地参考继续」。对于 `v2-use-local-reference` 消息，核对当前草图的路径、摘要和修订号后执行现有 `check-visual-draft` 并按正常流程出稿。单状态继续使用原有门禁，点击继续只交接出稿。多状态沿用用户真实提交的草图审阅决定。
