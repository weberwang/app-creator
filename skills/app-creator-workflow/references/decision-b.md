# 立项、需求与可验证范围

先定位当前有效的用户决定及其审阅对象。游戏沿 GDD 到可玩原型，非游戏沿 PRD 到用户价值。两条路径只复用依据仍有效的决定。

<a id="decision-b01"></a>

## B01 从零立项

**判定** 游戏构想说明玩家、题材、核心行动及预期体验。非游戏构想说明目标用户、使用情境、要解决的问题和范围边界。

**核对** 阶段 1 确认构想，再按项目类型进入 GDD 或 PRD。

选一个具体场景，对照同类玩法或现有做法，说明目标玩家或用户在哪一步获得了什么新体验或实际好处。找出最可能推翻构想的假设，说明它若不成立，哪项核心价值就无法兑现。参见[立项审阅](../../app-workflow-control/references/game-project-stages.md#stage-1-concept-review)。

<a id="decision-b02"></a>

## B02 立项确认与关键决定

**判定** 游戏和非游戏在立项确认后，集中核对会影响方案的关键决定。引用真实答复关闭走查，构想实质变化时将修订稿与关键决定同卡确认。没有新决定或修订时不再送审。

**核对** 走查记录为 CLOSED 仍需核对问题、答案和答复来源，不能把立项批准当作走查回答。

沿用有效决定。若目标人群改变，复核关键假设、平台和首版范围。走查仍有未决问题时暂停推进。用户确认方向不等于假设成立，注明已有依据的来源，将待验证的假设带入阶段 2。参见[立项审阅](../../app-workflow-control/references/game-project-stages.md#stage-1-concept-review)。

<a id="decision-b03"></a>

## B03 确认首版盈利模式

**判定** 游戏与非游戏均在收敛首版范围前，由用户单选内购、付费下载、广告、混合或本版暂无商业化。写入当前 GDD 或 PRD。

**核对** 本版不变现仍须有对应决定。已明确的模式不自动授权接入 SDK 或真实交易。

阶段 2 确认商业化边界、免费体验和已购权益。到阶段 5 V1 再[按具体功能模块设计触发点和盈利功能点](domain-production.md#feature-monetization-impact)。

通过阶段 2 的 `monetization` 卡片说明推荐理由和体验代价。付费下载是独立选项，不能并入内购。游戏保留完整的 `monetizationReview`。 参见[产品审阅](../../app-workflow-control/references/game-project-stages.md#stage-2-product-review)和[选项定义](../../app-workflow-control/scripts/runtime/constants.mjs)。

<a id="decision-b04"></a>

## B04 盈利决定变化

**判定** 核对本轮盈利模式、语言和适用范围。逐项比较 GDD、HTML 试玩或 PRD，内容和适用范围未变时沿用原确认。

**核对** 局部修订可保留未受影响且依据仍有效的决定。旧原型批准不能覆盖新依据。

例如从暂无商业化改为广告，重新走查奖励来源、失败反馈与下一局体验。若只修改一处产品表述，先核对该章节及引用它的后续决定，不重复询问仍有效的盈利选择。 参见[产品审阅](../../app-workflow-control/references/game-project-stages.md#stage-2-product-review)和[游戏基线检查](../../app-workflow-control/scripts/runtime/game-project.mjs)。

<a id="decision-b05"></a>

## B05 游戏产品定义

**判定** 确认「产品方案」后，先勾选确认创意或跳过，再确认适用的游戏视角、「核心玩法与流程」「版本范围、成长与验收」。末组用四个标签核对内容与进程、持续游玩设计、首版范围与产品决定、试玩证据与验收，收集各章意见后一次提交。

**核对** 说明玩家何时愿意再玩、下一轮有哪些实际决策或变化，以及相应的时间负担。

用同一份 GDD 的正式章节送审，保留各组批准。区分预计规模和明确的最低交付数量。将立项假设对应到具体需求，在「试玩证据与验收」写清试玩路径、预期结果和反例。例如，首局解锁绳索后，下一局可改走悬崖捷径。若只亮起图标、仍只能走原路，就未兑现改变路线的承诺。参见[创意拓展](../../app-workflow-control/references/product-expansion.md)和[产品审阅](../../app-workflow-control/references/game-project-stages.md#stage-2-product-review)。

<a id="decision-b06"></a>

## B06 游戏循环原型定稿

**判定** 在 GDD 定稿后，最后送审自包含 HTML 原型。用户实际操作入口、行动、判定、反馈、结算与适用的继续或重开。

**核对** 按玩法覆盖关键失败、退出和局间变化。原型只证明实际试玩的路径，正式工程另验。

按创意确认或跳过后、玩法组送审前确认的[游戏视角](../../app-workflow-control/references/game-camera.md)，在原型中验证移动、遮挡和适用的模式切换。原型无法还原的镜头行为须记录限制。固定平面豁免以定位决定为准。

内联必要逻辑与素材，按说明中的可复现路径核对立项假设。承诺局间变化时进入下一局验证。记录实际观察，注明哪些判断还需在正式试玩中复核。用本轮卡片确认的目标引用登记原型。参见[产品审阅](../../app-workflow-control/references/game-project-stages.md#stage-2-product-review)。

<a id="decision-b07"></a>

## B07 非游戏产品定义

**判定** 确认「产品方案」后，先勾选确认创意或跳过，再审阅「用户流程与功能设计」「交付范围与验收」。用户问题与产品价值随产品方案确认，可在末组附上交互原型。

**核对** 指出哪个用户在哪一步获得什么价值，以及如何观察验证。以当前 PRD 的最后一项决定推进技术方案。

将立项假设对应到 PRD 的具体需求，说明成功表现、反例和取证路径。例如用户提交失败后可以直接重试，若仍要重填已确认的资料，就没有减少重复操作。尚无证据时，写清后续从哪个实际入口验证。非游戏流程不要求游戏循环原型。参见[创意拓展](../../app-workflow-control/references/product-expansion.md)和[产品审阅](../../app-workflow-control/references/game-project-stages.md#stage-2-product-review)。

<a id="decision-b08"></a>

## B08 主路径与技术交接图

**判定** 首次设计或实质调整主要路径时，在 GDD 的完整游戏循环或 PRD 的完整用户流程中配对提交可编辑 .drawio 和 PNG。技术方案按实际交接需要提供架构图或时序图。

**核对** 沿入口、决策、反馈、结果及适用的失败、退出和恢复走查。纯文字调整可复用仍有效的图件。

流程图随所在章节一起确认。跨模块交接图标明调用方向、实际参与方、状态权威和异常恢复，避免只有组件名称而看不到请求与结果。 参见[图件格式](../../app-workflow-control/references/game-project-stages.md#project-review-diagrams)。

<a id="decision-b09"></a>

## B09 检查审阅图件

**判定** 在项目内配对保存 .drawio 源图和同一画布导出的完整 PNG，按正文相对路径同时引用两份文件。检查文件内容、路径和当前审阅轮次。

**核对** 源图不超过 16 MiB，预览不超过 2 MiB。配对校验不能替代用户核对图中业务路径。

正文链接文字分别使用 `审阅图源文件`、`审阅图预览`。送审时核对本轮图件。批准后以正式正文为准，初审图件不再要求同步或重新签署。旧批准不能证明用户看过新图。参见[图件格式](../../app-workflow-control/references/game-project-stages.md#project-review-diagrams)和[图件校验](../../app-workflow-control/scripts/runtime/project-review-diagram.mjs)。

<a id="decision-b10"></a>

## B10 划分本批与后续需求

**判定** 按 current、later、excluded 标明本批、后续或排除范围及理由。界定本批必须验收的状态、受众、目标端和异常分支。

**核对** 从原始目标追到活跃模块和实际验收，保留未完成项与范围变更依据。

若本批仍承诺提交失败可恢复，不能把恢复所需的前置模块列为后续需求。先解决依赖或走原有范围变更流程。 参见[模块实施状态](system-module-coverage.md#module-disposition)。

<a id="decision-b11"></a>

## B11 非游戏工程的项目基线

**判定** 在需要绑定项目的工程入口查找同项目同栈的唯一 PROJECT，复核适用的立项、PRD 与技术方案决定。多个来源先明确唯一项目，已绑定的来源丢失时不能当作未登记。

**核对** 未登记 PROJECT 的既有工程可按增量范围进入。RELEASE 的 prepare 初始化跳过产品项目绑定，实际发布另查前置。

先区分初始化与实际执行。在准备发布材料时，不把准备工作的初始化结果当作生产或发布授权。 参见[产品阶段检查](../../app-workflow-control/scripts/runtime/product-stage-gates.mjs)和[初始化分支](../../app-workflow-control/scripts/runtime/work-initialization.mjs)。
