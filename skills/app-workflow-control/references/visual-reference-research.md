# 卡片按需联网

阶段 4 全局视觉方向卡和 V2 草图卡默认展示项目已有依据和本地案例。用户点「联网补充参考」时，由当前 Codex 对话调用可用的公开网页搜索工具。方案或草图的审阅、确认及交接在本地完成。此流程沿用[调研与复用规则](../../app-creator-workflow/references/professional-conventions.md#product-market-research)。

## 游戏风格方案生成前

默认根据现有资料生成方案并直接送审。只有需要用户指定参考来源时，才调用 `show_app_workshop`（`review: "stage4_style_review"`）省略方案路径，等待用户选择。收到 `stage4-style-source` 后读取 `payload.context.keywords`。此时还没有方案，无需核对方案摘要。

- 有关键词时，仅将其用作检索词，结合游戏题材与镜头搜索公开美术参考。不要发送私有文档、内部路径或未公开项目信息。记录可核实的来源、查询日期、可借鉴特征和适用理由。若搜索不可用或无有效结果，说明情况并根据已有资料推理。
- 关键词为空表示用户选择按文档推理。直接使用已有参考图、GDD、技术方案与视觉 brief，不联网。

两条路径都形成一套方案，再传入 `proposalPath` 调用原工具审阅。选来源不代表批准方案。后续修改直接更新方案，已有方案的「联网补充参考」按下文处理。

## 本地准备与审阅

先从 GDD、产品 brief、视觉 brief、现有调研和有效基线复用结论。游戏按[本地游戏界面案例](../../app-asset-workflow/references/game-ui-reference-cases.md)选择与玩法、状态和输入方式匹配的画面规则。游戏和非游戏可按[本地移动产品设计参考](../../app-creator-workflow/references/local-mobile-patterns.md#视觉与动效)补充布局、视觉令牌和动效做法。已有依据足够时，沿用阶段 4 或 V2 的正常确认／出稿流程。

阶段 4 把可核实的观察写入现有调研清单。采用随插件分发的原创案例时，把实际采纳的规则和案例 ID 写入项目的视觉 brief 或已有参考资料，再按现有 `fileRef` 合同引用项目内的文件版本。资料未齐时也可先展示推荐和缺口，缺口可由用户补提供的材料、既有研究或主动选择联网解决。V2 只写本模块需要使用的规则，在文字方案的 `referenceNotes` 中按 `{label,summary,source?}` 表达。`summary` 写当前设计采用的做法，`source` 可写本地案例 ID、项目文件路径或公开链接。已有全局调研引用随模块方案使用，模块新增参考保留在当轮方案。

## 处理用户请求

1. **核对当前版本。** 消息的 JSON `action` 为 `stage4-online-reference` 或 `v2-online-reference`。阶段 4 按项目、工作项和方案路径调用相应 `read_stage4_style_review` 或 `read_stage4_app_style_review`，核对 `PENDING` 与 `proposalSha256`。V2 读取实际工作项，核对正式 V2、`displayPlanDraftRef` 的路径和摘要、`displayPlanDraftRevision` 与消息中的 `planRef`、`reviewVersion` 一致，并确认当前无已登记的草图决定。核对所选 `state` 仍存在。若请求已过期，展示当前版本；已有确认继续有效。
2. **按当前目标查找。** 游戏阶段 4 根据题材、实际镜头、核心玩法、目标平台和制作预算，查找能改善或拓展当前方向的公开参考，同时补齐适用的调研缺口。优先比较轮廓、媒介、材质或光影怎样影响玩法可读性。非游戏阶段 4 优先查当前方案缺口和相关案例。V2 只查所选显示状态的布局、操作对象或反馈。查询使用公开描述，项目路径、内部文件和未公开信息留在本地。阅读实际来源，保留链接、查询日期、观察和适用依据。
3. **写回并展示。** 写入前重新核对方案摘要和审阅状态。阶段 4 将新增结论和仍有效的结论写入新版本调研清单，更新当前方案的 `visualResearchRef`。游戏把实际采用的特征与来源写入本版画面风格方案，更新相应理由。非游戏按有效选择保存 `previewChoice: {styleId,presentationId,paletteId}`，适用时保留用户的 `customDirection`。再用原阶段 4 工具展示新卡。V2 更新当前未确认文字方案的 `referenceNotes`，只修改确受影响的草图，再用 `show_app_workshop`（`review: "v2_sketch_review"`） 重新展示。用户在更新后的卡片决定是否采用。若没有可用的新证据，保留当前资料和确认状态，说明缺口并重新展示。

### 游戏方案采用的联网画法

根据实际查阅的公开参考整理可用于当前方案的画面特征。写清适用当前场景的理由与借鉴的具体做法，并将它们用于原创设计。若新资料确实改变了方案，更新卡片中的方案和理由，交用户整套确认。

采用联网画法时，在当前阶段 4 方案的 `onlineStyles` 数组填写 `id`（唯一、小写字母数字与连字符、以 `online-` 开头，最多 64 字符）、`label`（最多 40 字）、`description`（最多 600 字）和 `references`。`references` 有一到三项，每项包含 `label`（来源名称，最多 100 字）、`url`（实际公开 HTTP 或 HTTPS 页面）和 `purpose`（借鉴用途，最多 200 字）。将 `recommendedId` 指向实际采用的画法，正式出稿沿用整套方案确认后的流程。

V2 单状态用户可点「使用本地参考继续」。对于 `v2-use-local-reference` 消息，核对当前草图的路径、摘要和修订号后执行现有 `check-visual-draft` 并按正常流程出稿。单状态继续使用原有门禁，点击继续只交接出稿。多状态沿用用户真实提交的草图审阅决定。
