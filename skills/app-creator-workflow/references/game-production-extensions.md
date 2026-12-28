# 游戏原型与设计维护

按照实际任务选读。竞赛和限时制作沿用项目既有范围、人工取舍和七阶段工作流。普通增量使用受影响的当前阶段。

<a id="game-jam"></a>

## 限时项目

先读取当届规则，记录绝对截止时间及其时区、允许的工具及预制素材、组队限制和提交形式。在原立项及实施计划中倒排首次可玩构建、内容冻结、最后可提交候选及提交缓冲。按是否影响核心循环区分必做和可裁范围，写明哪个时间点砍哪项。用最早能导出的版本核对目标入口、失败后重试和适用的页面运行；在截止前再用当前候选复核这些路径。用户决定影响已确认范围的取舍，签名、账户操作和正式提交分别沿用授权。

<a id="prototype-fast"></a>

## 单一问题原型

为一个待验证的设计判断记录玩家动作、预期结果、什么观察会推翻判断和试玩条件。第 2 阶段把它并入[核心循环验证](workflow.md#optional-core-gameplay-check)；第 5 阶段将该判断纳入 V1 灰盒试玩。假设适合隔离时用项目允许的现有原型入口，正式项目共享逻辑始终指向实际生产来源。仅独立研究、风险验证、局部返修或用户明确要求局部试玩时提供最小可执行切片，给出固定的起始状态和复现命令，不替代阶段 5 完整灰盒；收尾按真实观察记录保留、调整或放弃，并写明被验证的规则如何进入正式规格。按[实现路线](../../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)区分用户试玩与工程验证。

<a id="game-docs"></a>

## 游戏设计维护

沿用项目当前 GDD、功能索引和验证结果。GDD 保留核心循环、体验目标及指向真正来源的索引；功能规则、调参值和状态有各自的正式配置或设计来源。改变功能时以同一次差异更新受影响章节，核对旧引用、功能当前状态、维护该值的实现位置或配置，以及对应可验证的行为。现有材料没有功能索引时只在有导航需求的项目中添加。测试名称、原型或单个模拟结果不能证明未执行的正式运行与人工结论。

参考[限时项目](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/workflows/game-jam)、[单问题原型](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/workflows/prototype-fast)和[游戏设计文档](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/workflows/game-docs)。
