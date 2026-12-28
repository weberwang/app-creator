# 专业技能公共执行规范

本参考是各技术栈专业技能唯一的公共执行接线。各技术栈的专业技能定义自己的 API、项目文件、资产身份、工具、构建和技术验收。全局 CLI、Work Item 状态机和审批由公共流程管理。

正式模块执行 V1–V4。游戏在 V1 按[完整灰盒要求](../../app-workflow-control/references/game-graybox.md)完成首版功能、跨模块联动和集成实测，原卡取得用户试玩确认或明确跳过授权后才进入正式美术与后续扩展。各栈技术路线不缩减覆盖。以下文本、布局、可见节点、输入命中和资源要求只用于客户端显示；Node.js 以逻辑、服务和数据分组执行对应接口、行为和恢复验证。

## 当前控制记录

- 任何修改前先做[影响评估](change-impact.md)。各栈按实际调用、数据和显示依赖确定同步修改与复验范围。发现新依赖先扩展评估，再继续修改。
- 游戏与非游戏任务在正式实施前按[系统与模块覆盖](system-module-coverage.md)核对原始需求、本批必要模块、设计及前置，将 `systemCoverage` 写入实际计划；模块实施或复用必须关联本批任务和验证。局部任务复用有效依据，纯查询及仅设计提案沿原边界处理，不以缺省或后置状态跳过本批必要系统。
- 输出文件按[输出文件与交付规范](output-files.md)分类、命名和保存，先采用当前栈及实际工具的路径约束。执行结果 JSON、命令输出及公共 Manifest 条目受当前 `evidenceRoot` 约束，`Execution Result.files` 则指向单元所有权内的实际交付；不可混用人工审阅目录，也不为采用目录规范迁移冻结记录或新增 Schema 字段。
- Unity 文本及国际化按 [UniText 安装检查与 JSON 配置](../../unity-development-workflow/references/text-and-localization.md)实施，异常时由用户选择修复或回退 TMP；Cocos、Phaser、Three.js 的静态文本按[静态文本的可见表现](../../app-domain-toolkit/references/ui-copy-principles.md#静态文本的可见表现)使用位图字体或独立文字图片。Flutter、Expo 与 ESP32 使用各自本栈原生文本规范。涉及客户端界面时同步本地化资源和可访问语义。
- 文本组件按[固定宽度与用途排版](../../app-ui-layout/references/relative-layout.md#文本宽度缩放与换行)实施：保持已确认基准字号与断行，按用途声明单行/换行及固定字号/有界缩小策略、触发条件和具体最小可读字号；正文不持续缩小。更新已有布局规格与正式配置，并在当前验证中分别核对基准还原、内容极值及字体放大。
- 新增或修改场景、页面、显示层、功能或机制，只要涉及可见表现，就执行[增量显示约束](../../app-domain-toolkit/references/reference-domain-display-ownership.md#新增显示元素的增量约束)。V1 确认范围、状态、依赖与验收，V2–V4 按实际影响设计、准备并完整实现验收。
- 场景、页面和显示层统一执行[节点最小化](../../app-domain-toolkit/references/reference-domain-display-ownership.md#节点最小化)。V2 拆解和布局优先复用已有节点，只保留有实际职责的节点。V3 按 V2 确定的最简层级还原并核对正式源与实际运行结构。
- 交互组件统一执行[可交互组件结构、命中与输入职责](../../app-domain-toolkit/references/ui-interaction.md)，每个操作绑定唯一语义控件，并按实际平台验证命中、焦点和事件竞争。
- 各栈项目采用可视化编辑器时统一遵守[编辑器优先](../../app-domain-toolkit/references/editor-display-authoring.md#编辑器优先)。能配置的功能优先在正式场景、Prefab 或原生 UI 源中实现并保存。代码负责业务规则与运行时行为，读取正式配置，启动时不重建已配置节点或覆盖布局。功能性位置调整按[编辑器位置关系的控制权](../../app-domain-toolkit/references/editor-display-authoring.md#编辑器位置关系的控制权)限定范围与结束策略。
- 功能函数实现后，将编辑器支持的事件按[编辑器事件绑定](../../app-domain-toolkit/references/editor-display-authoring.md#editor-event-binding)持久绑定到正式资产，保存回读后由实际事件触发验证。运行时不得用代码为该事件接线或替代触发。
- 新增能力或选择技术方案时，先按[技术方案选型顺序](professional-conventions.md#solution-selection)核实官方与社区能力，再确定实现路线；沿用已有计划记录来源、版本、适用性和自研缺口，不另建选型状态机。
- 纳入控制器的任务使用当前项目中的一个 Work Item，机器字段以 [Work Item Schema](../../app-workflow-control/schemas/work-item.schema.json) 和 [模板](../../app-workflow-control/templates/work-item.json) 为准。Work Item 绑定目标、技术栈、工作类型、阶段、允许/禁止路径、工程门状态、证据根和可选视觉/拷问引用。直接处理的任务按[任务编排](workflow.md#按任务选择编排)保存适用记录。
- 控制器工作项实施前，以 [Implementation Package Schema](../../app-workflow-control/schemas/implementation-package.schema.json) 冻结实施单元顺序、并行组与依赖、所有者、写入路径、结果文件路径和实际验收命令。并行组与依赖组的激活规则以[控制器实施执行参考](../../app-workflow-control/references/implementation-execution.md)为准。实施单元路径必须在 Work Item 允许范围内，并避开禁止范围；不要从 profile 的建议目录扩大工作项授权。
- 执行者实际运行单元中声明的命令，在报告中引用冻结命令的 1 起始序号及输出路径。结构化采集提供真实退出码，普通文本日志需在报告中填写退出码。控制器按计划补全命令并写入 [Execution Result](../../app-workflow-control/schemas/execution-result.schema.json)。正常非空原始日志可直接引用；静默命令使用标准采集 JSON 保存真实 `command`、`exitCode`、`stdout`、`stderr`，后两项允许为空，不能补写虚构成功文本。独立 [命令采集入口](../../app-workflow-control/scripts/capture-command.mjs) 会显式运行当前批次的冻结命令；`plan`、`record`、`unit-check` 均不代跑命令。`unit-check` 核对范围、命令绑定、结果和依赖，同一并行组结果齐备后才激活下一批。
- 结果的 `files` 列仍存在的实际交付，删除通过可选 `deletedFiles` 单独申报，两者至少一类非空。删除必须属于单元所有权、具有实施前冻结的真实文件基线，且登记时确已不存在；有效结果后重新创建该路径将使结果失效。控制记录与证据保护规则不因清理而放宽。
- [Evidence Manifest](../../app-workflow-control/schemas/evidence-manifest.schema.json) 逐项引用真实文件与 `PASS`/`FAIL`/`NOT_RUN`，须绑定当前 Work Item、技术栈、实施包和适用视觉阶段。机器控制器检查文件和业务关系，不证明它实际执行过命令，不自动判断运行画面、音质、手感或素材质量。

领域参考中的 `baselineHash`、原生 Work Item、Implementation Package 或 Evidence 等字段只属于独立领域输入；按对应 `app-stack-<stack>/references/domain-validation.md` 准备，不得塞回当前公共 Work Item、实施包或 Evidence Schema，也不得据此建立第二套状态权威。已明确覆盖同一目标和动作的真实用户批准应复用原消息引用，不重复索要相同批准。

## 状态、视觉与决定

游戏按[场景与关卡设计](../../app-domain-toolkit/references/game-design-exploration.md#explore)确定真实空间和场景内容。V1 确认方案后按风险选择代表性首件。

业务任务范围遵守[本地工具目录隔离](workflow.md#本地工具目录与项目范围)：普通源码/变更扫描、候选基线、工作量与提交判断排除项目根 `.agents/`，不因本地技能安装/更新要求业务返工。规范与工具仍从实际安装位置读取，工具自检不等于业务代码扫描；有效业务记录不得转存到该目录隐藏。

涉及可见内容设计时，先按共同权威[体验与视觉依据](../../app-asset-workflow/references/interface-intent.md#design-basis)复用或补齐本批行为、压力、状态、平台、关键取舍与可执行方向，区分硬约束和探索空间；局部任务不重做全产品分析。在草图、效果图、生图提示词或组件实现之前按[内容与装饰筛选](../../app-asset-workflow/references/interface-intent.md#在设计与输出前筛选内容)明确判断、线索、行动、反馈及精确信息，再决定文字、承载位置和状态显隐。生成图片前同时应用[图片制作约束](../../app-asset-workflow/references/style-and-production.md#生成前约束)，将适用分析转成当次实际发送的独立完整提示词，在原记录保留选择理由及来源；共用任务与视角不等于共用美术造型，不把灰模调试说明绘入正式稿。代理检查输入与技术事实，画面可读性、风格差异和视觉质量按既有人工及截图授权规则判断。

公共状态和转移以[控制面](../../app-workflow-control/SKILL.md)及[七阶段](workflow.md#七阶段)为准。研发止于模块集成与整体验收，委托的发布另建独立工作项。状态由控制器通过显式迁移校验，`run` 只推进符合条件的安全早期状态。

正式 SCENE、PAGE 和 DISPLAY_LAYER 绑定实际对象与宿主，标准 MODULE 绑定调用方与服务边界。V1 确认完整模块方案，V2 正式二维先建立完整视觉目标，再推理布局、按组生产并组合预览。V3 自主实现并验证，V4 用户对照审阅与定稿。详见[控制器命令](../../app-workflow-control/references/version-visual-gate.md#视觉工作项字段)。

只在需要用户对产品目标、行为、预算、视觉方向或其他实质取舍作决定时使用 [Grilling Record](../../app-workflow-control/schemas/grilling-record.schema.json)，并通过 Work Item 的 `grillingRef` 绑定。OPEN 的问题阻止其影响范围；回答、决定和 `userMessageRef` 必须来自实际用户消息。没有待决取舍时不要制造拷问或审批记录。

## 唯一公共 CLI

从目标仓库根目录运行控制器。将示例中的 `.agents/skills/` 替换为已加载的技能根目录，Codex 插件从插件的 `skills/` 中运行，源码仓库从仓库的 `skills/` 中运行。命令和参数以脚本 `OPTIONS` 为准。模块返工先按[控制器修改流程](../../app-workflow-control/references/change-impact.md)用 `assess-change` 预览，再用 `revise-module` 登记修改。

```text
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs init --repo <项目路径> --stack <unity|cocos|phaser|threejs|flutter|expo|esp32|nodejs|roblox|taro> --id <ID> --type <类型> --objective <目标>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs plan --repo <项目路径> --work-item <工作项相对路径> --spec <实际计划JSON相对路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs record --repo <项目路径> --work-item <工作项相对路径> --unit <单元ID> --report <真实执行报告JSON相对路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs assess-change --repo <项目路径> --work-item <项目相对 JSON 路径> --spec <修改范围文件>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs revise-module --repo <项目路径> --work-item <项目相对 JSON 路径> --spec <修改范围文件>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs status --repo <项目路径> --work-item <项目相对 JSON 路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs check --repo <项目路径> --work-item <项目相对 JSON 路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs run --repo <项目路径> --work-item <项目相对 JSON 路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs transition --repo <项目路径> --work-item <项目相对 JSON 路径> --to <状态>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs visual-stage --repo <项目路径> --work-item <项目相对 JSON 路径> --to V2 --decision <V1 决定路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs visual-stage --repo <项目路径> --work-item <项目相对 JSON 路径> --to V3 --groups <分组路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs visual-stage --repo <项目路径> --work-item <项目相对 JSON 路径> --to V4
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs unit-check --repo <项目路径> --work-item <项目相对 JSON 路径> --result <项目相对结果 JSON 路径>
node .agents/skills/app-workflow-control/scripts/workflow-control.mjs lint --repo <项目路径>
```

`status` 与 `check` 只读；`run` 不执行专业工作、测试或发布。`transition --to RETURN` 还必须带 `--reason` 与 `--affected-scope`，恢复时使用控制器要求的 `--return-resolution`；不要手写 Work Item 状态绕过门禁。项目内文件引用使用 `/` 分隔的相对路径。

`init --mode light` 仅用于一个本地 FOUNDATION/MODULE 执行单元，直接进入 REVIEW，仍须真实 F0–F3 与原生工程证据。`plan` 根据实际输入生成并绑定实施包/空清单，可转录有理由的 F0/F1/F2 自评；`record` 按冻结命令序号、合法输出记录及交付/删除清单生成真实单元结果并合并证据。两者不运行命令、不自动通过 F3/F4、不替代 `unit-check`。计划与报告字段见控制器的 `work-plan`、`execution-report` schemas/templates；冻结后不能覆盖记录，失败保持原报告供修复。

同一组件可复用实际来源和规格，V3 重验消费者，V4 复查真实体验。发布准备使用 `init --type RELEASE` 的默认 `prepare`，实际发布显式指定 `--release-intent publish`。

全局工程门 F0–F4 分别记录范围、目标与有效决定、领域质量、真实工程结果和受保护动作的精确授权事实。A0–A6 在产品流程中描述动作风险等级，不会因为等级本身产生新的 CLI 命令或审批阶段。普通任务范围内的本地工作依据当前用户请求和 Work Item 执行；`action.approval` 只绑定真实用户明确批准的具体副作用动作及对象。控制器只记录/校验状态，不执行真机、外部写入、签名、上传、付费、破坏性操作或发布。

## 验证与人工检查

代码改动后先推荐 T0–T3 等级，说明风险、覆盖和命令，再自动执行相应本地验证；普通测试不等待用户选择。T0 检查本次改动；T1 做最小相关测试、类型检查或 lint；T2 验证受影响模块并运行必要构建；T3 做全量测试、构建及已授权的关键流程冒烟。命令必须来自项目实际脚本、当前运行环境和对应技术栈规范；不得把不存在的命令写进计划。

运行失败先评估修复影响，修复后重验相关范围。候选与上游事实未变、仅验证材料失效时只重验受影响门；目标或上游事实发生真实变化时，按 `transition` 明确进入 `RETURN` 并给出最小受影响范围。每项命令保存真实退出码与合法原始输出记录（静默命令使用标准采集 JSON）；缺少工具或平台时记为未验证，不伪造 PASS。普通本地验证不得自动启动真机、Player/Standalone、签名、上传或发布。

截图可以采集并附上检查点，但默认由用户人工检查显示效果；代理不得自动分析截图并据此判为视觉通过。只有用户明确要求自动视觉验证时才执行该分析，并且结果仍不能伪装成用户确认。

视觉设计稿的[单次用户视角审查](../../app-asset-workflow/references/art-review.md#当前设计稿的单次用户视角审查)合入[主任务与适用异常推演](../../app-asset-workflow/references/interface-intent.md#bounded-review)，自动部分只核对可测设计结构、真实文本和已知需求，发现问题先诊断、评估影响并定向修改。修复后自主复验失败项和实际变化的行为、语义与结构，不等待用户另行要求。设计稿截图及运行截图默认均由用户人工检查，只有明确授权自动视觉分析才可分析。代理评议不得冒充人工确认，也不因修改稿自动重启全量审美评议。

工程验收后由控制器[自动本地提交](workflow.md#工作流记录与提交范围)代码与正式资源。手工提交及推送须用户明确要求。收尾按[精简交付](output-files.md#精简交付)简短反馈，不默认生成交付报告。各专业 Skill 只补充本栈的技术执行和证据要求，不重写这些公共职责。
