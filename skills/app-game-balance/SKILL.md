---
name: app-game-balance
description: "建立可检查的游戏数值模型，分析成长、资源循环、难度曲线和经济异常并提出校准方案。"
---

# 游戏数值与经济

固定初始资源与种子，回放保守、常规和高消耗策略。单次只改一个参数，记录首次枯竭、达标轮次和余量。多种子复算分布以识别系统性失衡。

V1 按[属性与资源](../app-domain-toolkit/references/module-design/mechanisms/attributes-resources.md)从节奏倒推初值与公式，追查关联影响。

委派 `game_designer` 时交接玩法、参数来源、情景和验收指标，收回可复算模型与建议。规则变更按[产品策划](../app-product-planning/SKILL.md)处理。

先读[公共执行协议](../app-creator-workflow/references/professional-execution.md)，遵守原生顺序、资源格式、平台与确认边界。

## 输入

- 玩法规则、目标节奏与玩家分层；数值表/配置和初始状态；掉落、消费、成长与失败数据；目标区间和限制。

按[心流与难度节奏](../app-gameplay-development/references/mechanism-validation.md#challenge-pacing)比较初学和熟练玩家的技能与压力，先排除反馈、输入和重试阻碍。

## 共用操作步骤

1. 列出影响结果的参数、单位、范围、默认值、读写入口和负责人；标出哪些为设计目标、观测值或暂定假设。
2. 写出玩家状态和资源的转移方程，包含产出、消耗、上限、刷新、保底、失败损失及离线/重试情形。
3. 对比快、慢、极端玩家及免费、广告、付费叠加情景。逐关或逐周期复算指标，检查单调性、可达性、死锁、负值、溢出和资源无限循环。
4. 比较相邻难度/成长节点，检查奖励与成本、时间投入和失败惩罚的比例，确认每次调整的目标与副作用。闯关游戏先确定成长与难度方向，用首关试玩校准。首关通过 V4 验收并归档后再生成后续关卡配置，复验批次衔接。
5. 用数据脚本或表格重算候选参数，并保留基线、变更差异和代表性情景，必要时对随机系统固定种子或使用批量模拟。
   波次、升级和离线收益按实际正式配置输出分周期收入、成本、敌人强度、重叠数量及关键资源余额；检查空波、收入不足、负值、数值溢出和配置引用缺失。重算候选后用相同初始状态和种子对比变化，参照[专项检查](../app-domain-toolkit/references/game-content-playtesting.md#tools)保留可重放反例。
6. 沿正式模块的代表路径回归体验，冻结版本化参数并复算所有关键情景，记录待观察指标和回滚阈值。按[人工试玩与调参闭环](../app-domain-toolkit/references/game-content-playtesting.md#playtest)关联实际观察、调整假设、配置差异及同条件复验。无玩家数据或明确目标时保留局限，不将模拟通过认定为体验或平衡通过。

## 关键边界

- 不虚构玩家行为数据或声称模拟能替代真实体验；没有定义目标区间时只报告曲线和决策缺口。
- 参数存储格式、随机数、热更新和资源约束必须使用当前栈的实际实现规则。

## 交付

- 带单位的参数表、公式/状态转移、情景计算、异常检查、调整理由和可回退的候选版本。

## 关卡数值工作台

用 `show_app_workshop`（`review: "game_balance"`）打开 `version: 2` 模型，传项目绝对路径 `projectPath` 和模型相对路径 `modelPath`。新建时指定未占用的 JSON 路径和项目内 Markdown 相对路径 `gddPath`，按首个可用章节生成草稿，保存才建文件。

在「配置数值模型」选读 GDD 章节，描述如「通关奖励从 40 金币开始，每关增加 3 金币，最多 60 金币」。点「保存前推断」生成字段、变量和曲线建议。应用到预览，核对后点「保存模型」写入制作源。已有制作源可独立导出候选，新建先保存。

曲线优先采用章节明确数值和规则。仅有方向时可调整线性、比例增长或固定值，核对起点、增幅等假设和未识别描述。高级配置可编辑标识与公式。

| 模型字段 | 配置方式 |
| --- | --- |
| `gdd` | `path` 相对于模型文件所在目录，`section` 填写项目内 Markdown 的实际一级或二级标题。卡片核对唯一章节，并在导出时记录所在文件路径和章节标题。 |
| `axis` | 定义横轴的变量 ID、名称、可选单位和节点。每个节点有稳定 ID、名称、严格递增的数值坐标及可选的同名输入字段。公式可引用轴变量、节点输入和从 1 开始的 `index`。 |
| `parameters` | 全局公式变量，卡片允许直接调值。 |
| `metrics` | 每项定义 ID、名称、单位、可选上下界和小数精度。有 `strategy` 的是可编辑的共享指标。用 `expression` 定义情景指标，`visibleWhen` 可按条件隐藏结果，内部仍参与计算。 |
| `scenarios` | 每种玩家情景定义 ID、名称、同一组命名参数和同一组初始状态。用 `initial` 为需要跨节点累积的情景指标提供初值，下一个节点用 `prev_<指标ID>` 读上个节点的值。 |

- 共享指标支持常量、公式、关键点和连续分段。关键点的 `stage` 与分段的 `from`、`to` 使用从 1 开始的节点序号。关键点支持阶梯与线性插值，首尾延续端点值。共享公式按声明顺序计算，情景公式可引用共享结果和之前已计算的情景指标。
- 公式支持 `+`、`-`、`*`、`/`、`^`、括号，以及 `min`、`max`、`abs`、`floor`、`ceil`、`round`、`sqrt`、`eq`、`lt`、`lte`、`gt`、`gte` 和 `choose`。比较函数返回 0 或 1，`choose` 的两个分支表达式都会求值。
- 横轴按数值间距绘图。拖动共享候选点预览情景，松手写入草稿，Esc 取消，可整次撤销、精确输入或恢复。基础值应用单点覆盖后按精度取整并检查边界。改结构后优先用无覆盖参考，保存后用已保存基线。
- 导出写入同目录的 `<名称>.candidate.game.json`，保留制作模型、GDD 引用及展开后的 `config`。游戏可以读取 `config.axis.points[].values` 获取确定的共享数值。工具可用 `evaluateBalanceConfig(config)` 独立复算情景。制作源、关联 GDD 章节或候选发生变化时，重新打开卡片以刷新基线和修订。

展开「体验分析」，选节点、指标和参照情景，比较候选与基线、上一节点、同节点其他情景。隐藏值不作零，选择不写入模型。[战斗模型](examples/arena/balance.json)第 5 关选「首领击杀时间」，以「不购买」为参照，升级后用时从 270/30 = 9 秒降到 270/45 = 6 秒。[远征模型](examples/expedition/balance.json)可比较三种补给的剩余体力。

缺指标时按项目规则新增情景公式与单位。仅当生命和每击伤害均为正且伤害固定时，击杀所需命中为 `ceil(hp / damagePerHit)` 次。若等额失误扣血、归零即败，可承受失误为 `ceil(playerLife / mistakeCost) - 1` 次。检查相邻节点效率不变时核对取整与投入，再试玩确认。

战斗样例将 `buy` 换为 `skip` 回放另一情景，省略 `--scenario` 可手动操作。

```sh
node skills/app-game-balance/examples/arena/game.mjs --scenario buy
node skills/app-game-balance/examples/arena/game.mjs --scenario buy --config skills/app-game-balance/examples/arena/balance.candidate.game.json
```

## 当前技术栈的原生流程

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-game-balance [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
