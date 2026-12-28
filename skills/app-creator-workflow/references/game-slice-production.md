# AI 团队的可玩切片交付

当几个岗位共同推进一个游戏功能，或本批会把玩法、资产和界面接成一个可玩的结果时，用本页组织已有工作项。按[岗位与任务技能](game-team-skills.md)分工，继续使用[实施批次与证据](../../app-workflow-control/references/implementation-execution.md)记录依赖和验收。

## 确定本批可玩结果

闯关游戏按[关卡分批生产](../../app-domain-toolkit/references/level-assembly.md#level-batches)先生产正式首关及必要场景，首关通过 V4 人工验收并归档后再开后续关卡。在现有需求和 V1 方案里写清本批玩家从哪里进入、做什么、看到什么结果以及怎样重试。每个切片记录正式入口、初始状态、必要输入和可观察断言。长流程可用现有存档或测试入口辅助复现。主代理在原工程合并各切片，从统一正常入口连续跑通首版全部适用循环。单条代表路径或直达状态不能替代集成验证。

| 阶段 | 工作与交接 |
| --- | --- |
| V1 | 玩法负责人交接权威状态、事件与命令。按[完整灰盒](../../app-workflow-control/references/game-graybox.md)覆盖清单接通全部适用路径，集成后自动测试和实际运行，补齐复验后在工坊取得试玩确认或明确跳过授权。能复验的输入与结果留给 V3。 |
| V2 · 组与依赖 | 策划、关卡、界面与美术按已稳定的依据并行。UI 先确定所需状态和交互，正式绑定消费玩法的公开入口。显式安排资产规格、实际消费者、触发、锚点和适用碰撞。 |
| V2 · 制作与接入 | 正式素材按现有风险规则制作和试接，高风险首件通过后放行依赖批次。已选择付费且能回读供应商任务时，沿用[生成回执](../../app-asset-workflow/references/generation-receipts.md)恢复查单或取回。共享依据改动时，按[资产来源与消费者](../../app-asset-workflow/references/asset-provenance.md)核对受影响的派生项。 |
| V3 | 从当前正式入口以相同或可解释的等效初始状态重跑 V1 路径，再验证新资源和适用异常。完整游戏或关键体验重做时，按[正式内容试玩](../../app-domain-toolkit/references/complete-game-experience.md#formal-content-playtest)用接近成品质量的代表切片验证规则、操控、内容及适用音画的组合体验。Web 适用时按[隔离试玩](../../app-quality-review/references/web-playtest.md)复用项目预览和真实输入。 |
| V4 | 在正式宿主体验当前候选，按反馈修改并复验受影响范围。 |

主代理在已有实施包记录每个单元的目标、允许写入路径、前置产物和验收命令。共享玩法状态、正式场景和配置各有唯一写入者。按实际依赖安排批次，前置与消费者不能放在同一可提交批次。无需等待素材才能验证的规则可先实施，确认后的正式资产继续通过本栈导入及既有人工审阅。

## 完成与继续

只有正式入口、代表路径以及本批接受范围取得对应证据，才结束此切片。将实际失败、受影响依赖和剩余问题写回原工作项或 QA 证据。编译、状态断言、适用原生运行和用户显示确认各说明自己的范围。只修改上一批表现时，沿用仍匹配当前代码、输入和宿主的玩法证据并复验受影响消费者。

方法参考 [GameFactory-3A 的可玩切片流程](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/agent_skills/setting_overview.md)和 [OhMyGame 的试玩会话所有权](https://github.com/WhiteTowerAI/ohmygame/blob/12f7e671c7db48ec2e55f2d1d1e81435d21e82ed/src/daemon/owned-playtest.ts)。
