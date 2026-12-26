# 阶段 2.5 创意拓展

[阶段 2](game-project-stages.md#stage-2-product-review)登记后，游戏和应用沿用同一 `PROJECT`，在 `global-baseline` 开始技术方案前给用户一次补充创意的机会。以已签署的 GDD／PRD 和适用原型为基础。用户可输入关键词、零散想法或自然语言，点「帮我想创意」让 AI 自由发散，也可直接跳过。没有请求时不自行生成。

## 怎么联想

顺着用户感兴趣的内容往外想，按需挑选角度，不要求每类都有。不要按原型规模、已有模块或制作成本限制创意。尊重用户明确的限制、权益、安全和平台要求。

- **种类和变体**。用户说「想种草莓」，可以想到白草莓、四季草莓等品种。单纯增加种类或数量也可以，例如把果园从 10 块地扩到 30 块。
- **同类**。从草莓想到蓝莓、树莓。一个食谱应用里，从早餐食谱想到午餐便当或下午茶。
- **关联配套**。从种莓果想到采摘篮、果酱作坊。从食谱想到按食材整理的购物清单。
- **自然组合**。把已有的集市和新想法结合，让玩家在集市摆摊卖自制果酱。把食谱和已有日历结合，让用户把晚餐安排到周五。

每条都要能单独判断想不想要。相关点子放在同组，用短标题和一句话说清增加什么、能做什么。次数、统计、报表等辅助信息不默认单列为创意。按实际相关性收住，不凑数，不主动对每个新点子递归拓展。

## 怎么选择

工坊使用可折叠的分组列表。用户可逐条勾选、整组全选或取消、自己添加、修改和删除，也可对整份列表、某组或某条继续拓展。

- **分清意图**。「加个果酱作坊」是用户明确要求，默认勾选。「也许可以做果酱」仅供考虑，默认不勾选。AI 补充的想法一律默认不勾选。关键词能说明兴趣，不能据此把相关点子全部预选。
- **增量补充**。先读当前清单，按含义去重。沿用原组和已有编号，保留用户的文字、选择和删除。已删除的点子不要换个说法再加。只补本次请求范围内的新内容。
- **提示必要依赖**。只有缺少另一项确实无法成立时才提示用户手动选择前置项，或取消依赖它的创意。分组、联想来源和搭配建议都不构成依赖。不得自动加选。
- **处理明确冲突**。一句话指出和哪项已确认要求冲突、会改变什么。用户可放弃冲突项。若坚持改变核心玩法、关键流程或既有承诺，先回阶段 2 修订并复审受影响的分组和适用原型，游戏重新试玩受影响的循环。自行添加和改写的内容同样核对。

## 记录格式

在项目根用[控制器](task-details.md#控制器命令速查)执行 `expand-product --work-item <项目工作项相对路径>`，读取 `metadata.productExpansion`。核对 `productRef`、`sourceId`、`version` 和 `status`（`missing`、`review` 或 `confirmed`），查看 `request`、`groups`、`ideas` 及确认后的 `scope`。`deleted` 仅供内部去重。

写入另加 `--spec <项目相对 JSON 路径>`。每份文件只写一个[操作](../schemas/product-expansion.schema.json)，顶层带 `action` 和最新 `version`。下表列其余字段。写入后重新读取，版本过期先刷新，不覆盖他人修改。

| `action` | 其余字段与时机 |
| --- | --- |
| `request` | 工坊已登记请求时直接处理。聊天请求按原意登记 `request: {mode, text?, targetId?}`。取消本轮请求用 `request: null`。有待处理请求时只可取消或生成。 |
| `generate` | 只在有请求时提交新增 `groups: [{id, title}]` 和 `ideas: [{id, groupId, parentId?, title, description, source, selected?, requires?, conflict?}]`。已有组只引用 ID。 |
| `draft` | 保存用户操作，写 `draft: {edits: [{id, selected?, title?, description?, deleted?: true}], additions?: [{title, description?, groupId?}]}`。只写有变化的字段。 |
| `confirm` | 仅加真实的 `userMessageRef`，按用户明确确认时的勾选和修改交接。 |
| `skip` | 仅加真实的 `userMessageRef`，用户明确跳过时沿用阶段 2 原范围。 |

`mode` 用 `input` 时必须带 `text`，最多 4000 字。其他四种模式均省略 `text`。`free` 对应「帮我想创意」，`more` 补充整份清单。`group` 和 `idea` 必须带对应的 `targetId`。前者只补原组，后者只在目标所在组追加直接关联的创意，并将 `parentId` 设为目标创意 ID。

标题最多 60 字，描述最多 160 字。仅在 `input` 模式中将用户原意标为 `source: "user"`，默认选中，仅考虑时显式传 `selected: false`。AI 联想填 `ai`，保持未选。`requires` 只列必要前置创意 ID，`conflict` 只写明确冲突的具体理由。例如用户说「想加果酱作坊，也许可以做果干」，下面仅展示 `generate` 的新增内容，写入时补齐 `action` 和最新 `version`。

~~~json
{
  "groups": [{"id": "processing", "title": "水果加工"}],
  "ideas": [
    {"id": "jam", "groupId": "processing", "title": "果酱作坊", "description": "把收获的水果熬成果酱。", "source": "user"},
    {"id": "dried", "groupId": "processing", "title": "自制果干", "description": "将成熟的水果切片晒成果干。", "source": "user", "selected": false},
    {"id": "juice", "groupId": "processing", "title": "混合果汁", "description": "用两种当季水果调配新口味。", "source": "ai"}
  ]
}
~~~

## 交接与复核

只有用户明确确认或跳过、状态为 `confirmed` 后才进入[阶段 3](game-project-stages.md#stage-3-technical-plan-review)。默认勾选、保存草稿或请求继续拓展均不代表确认。保留已签署原件，按 `scope.ideas` 中的 `id`、`title`、`description`、`groupTitle`、`requires` 和适用的 `parentId` 交接。未选和已删除的创意不进入需求。阶段 2 依据变化后按新依据重新确认。

在技术方案的 `## 模块规划` 中，由代理为每条已确认创意指定实际负责的模块。正文写清职责和验收，每条创意另用一行隐藏注释绑定模块。下例将创意 `history` 分给 `orders` 和 `result` 两个模块。

~~~markdown
<!-- idea:history modules:orders,result -->
~~~

将注释直接写入正文，代码块中的示例不会绑定模块。使用实际创意 ID 和符合 `init --id` 规则的模块 ID。跨模块时用英文逗号在同一行列全，跳过时无需注释。送审、确认和冻结核对 `scopeHash` 与 `productExpansionHash`。游戏沿用[内容扩展规划](game-content-plan.md)。

[当前版需求](current-requirements.md)只补充用户确认的创意。[阶段 5 V0](requirement-exploration.md#首次进入阶段-5)按技术方案只读继承本模块的创意，沿用原 ID，只讨论新增、深化或冲突。
