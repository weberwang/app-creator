# 字体效果、语言与包体

先按[各栈文本表现规则](../../app-domain-toolkit/references/ui-copy-principles.md#静态文本的可见表现)选表现形式，再用实际文案制作。保留已有项目的合适字族和品牌设计。仅在本栈允许且符合已确认样式时使用系统字体，不引入工具运行时。

## 选型与预算

| 场景 | 优先方案 | 容易漏掉的代价 |
| --- | --- | --- |
| 游戏分数、倒计时、伤害 | `bitmap`，共享单页 BMFont 描述与 PNG，按字号烘焙描边 | 确认负号、百分比、小数点、单位、地区数字和最大值，核算解码内存 |
| 固定短标题、徽记 | 手工设计或按语言用 `image` 导出单行透明 PNG | 每个版本都占纹理，保持文案键、无障碍名称和触摸区域独立 |
| 菜单、任务、物品、对白 | 能原生排版时用 `subset`，基础字形共享，剧情按需加载 | 字重、区域字形、行高、插值与字形整形，不按每个页面复制字库 |
| 工具、表单、聊天、用户内容 | `system`，品牌文字按需做小子集 | 用户输入不可穷举，验证系统缩放、回退与离线行为 |
| 阅读、编辑、设备 | 正文优先系统或按语言交付，确需 `full` 写明 `reason` 并计入预算 | 系统缺字、切换峰值、离线可用范围、Flash 和 RAM 限制 |

首包只计字体及配套文件，建议起点如下。实际产品按平台剩余额度收紧或明确调整。`budgets.<包名>.bytes` 按字节覆盖上限，`textureBytes` 另限纹理内存。分包不继承首包预算，未设上限只统计。优先复用角色、减少字重、拆剧情与语言，最后再权衡改用系统字体或调整美术。

| profile | mini-game | casual | game | story | app | reader | device |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 首包 KiB | 300 | 500 | 1024 | 2048 | 300 | 1024 | 必填实际字节 |

`bytes` 包含字体、描述文件、PNG 和许可的解压后文件长度，独立包内相同许可只存一次。`textureBytes` 按宽 × 高 × 4 估算单层 RGBA8。渠道压缩下载量、图集空白、mipmap、运行时字形缓存和切换期间两套资源并存的峰值须另测。

## 多语言交付

1. 复用阶段 2 的 `languageSelection` 对象或引用包含该对象内容的 JSON 文件。`languages` 列出支持的区域代码，`defaultLanguage` 取其中之一作为回退语言。`allowLanguageSwitch` 控制设置入口，不影响字形覆盖范围。`localeFiles` 为每种语言指定一份 UTF-8 JSON 或 ARB。仅系统字体也可检查译文。
2. `uses` 用真实消费者标识索引。`messages` 列出以 `/` 开头的精确译文路径，例如 `/menu/count`。`roles` 可以是所有语言共享的角色名，也可逐语言绑定。每个已登记键逐语言核对非空译文、简单占位符的名称和次数，允许换序。未登记的键不参与检查。翻译质量需人工确认。
3. `tokens` 给出格式化后所有可能字符，例如 `{"{n}":"0123456789,.-"}`。金额、日期、复数和单位按地区准备，注意不换行空格、全角标点等。复杂 ICU 消息先由项目本地化工具展开分支和边界值，再收集实际输出。昵称、聊天等用 `unbounded: true`，绑定 `system` 或带 `fallback: "system"` 的字体文件。在运行时确实注册回退，缺少系统字体的设备应另定可输入范围与替代显示。
4. 以角色的 `pack` 决定物理位置，省略时进入 `initial`。默认语言首屏所需资源和跨语言共用的分数图集留首包。按设备或手选语言启动时，在首屏显示前加载对应分包。设置中的语言自称要在切换前可读，切换失败时保留当前字体与文案。大章节按需加载。默认语言改变时同步调整分包，工具不会移动角色。示例的中文信件进入 `story`，英文信件复用 `english` 中的 Inter。
5. 运行时先准备目标译文、字族、图集及标题图，成功后一起切换并重新排版。若加载失败，保留当前完整语言或回到完整默认包。快速切换时仅接受最新请求，旧包无引用后释放。缓存按语言、包名和内容版本区分。首启离线、下载失败、切换后重进、跨章节返回都应覆盖。
6. 简繁中文、日文与韩文按目标区域选字形。阿拉伯文等连写、双向混排和组合符使用支持整形的原生文本与合适字体，禁用逐字拼图。工具会拦截部分不适合烘焙的码点。检查 Unicode 映射不能证明字形替换、断行、镜像、光标或辅助功能正确。示例仅验证简中和英文，不预设目录内字体覆盖所有语言。

## 配置与执行

从[双语示例](../templates/font-example/fonts.json)复制方案及其译文。文案和自备字体路径以方案目录为根，不允许向上跳转。`roles` 的 `id` 和 `pack` 使用小写英文开头的字母、数字、下划线或连字符。`uses` 中无译文键的固定消费者可直接写角色名。

- `texts` 提供固定示例。`inputs` 可附加文件，如 `[{"file":"items.json","select":"/items/*/name"},{"file":"units.txt"}]`。对 JSON、ARB 选择实际文案字段，通配符展开对象或数组。默认取全部字符串值，避免误收元数据。TXT 取正文。外部文件不做跨语言键对照，需要对照的内容放入 `messages`。
- `font` 使用[字体目录](../templates/font-library.json)中的标识。源文件及许可另存于制作库，用 `--library` 指定目录，按 SHA-256 核对版本。项目自备字体可在方案中声明 `"sources":{"brand":{"file":"brand.ttf","licenses":["OFL.txt"],"url":"项目授权记录地址"}}`，全部自备时省略 `--library`。只接收独立轮廓 TTF、OTF 和非空 UTF-8 TXT 许可。核实授权、保留字体名称和上游附加条款，禁止把源库整体加入产品资源目录。
- `subset` 使用 [FontTools](https://fonttools.readthedocs.io/en/latest/subset/index.html) 保留相关布局依赖和授权记录，另命名字族，按报告的 `family` 注册。可变字体仅需一个字重时设 `weight`，其余轴冻结在默认值。`bitmap` 和 `image` 必填 `sizePx`，可设 `strokePx`、`fill`、`stroke`。`image` 每个角色只接受一条固定单行文案。
- 使用 uv 和 Python 3.12 以上版本。首次运行会准备脚本声明的 FontTools 与 Pillow，缓存齐全后可在 `run` 后加 `--offline`。Node.js 用于核对候选目录。运行目录为含 `skills` 的根目录，示例源库路径按本地位置调整。

```powershell
$tool = 'skills/app-asset-workflow/scripts/font_pipeline.py'
$plan = 'skills/app-asset-workflow/templates/font-example/fonts.json'
$library = 'Artifacts/font-guide/open-fonts/fonts'
$out = 'Artifacts/font-build-01'
uv run --script $tool build $plan --library $library --out $out
uv run --script $tool check $plan --library $library --out $out
```

`build` 只写新目录，全部成功后生成 `font-report.json` 和各包。`check` 在相同工具环境中重新制作并比较输入、报告、文件集合和内容摘要。缺字、未消费角色、包内重复资产或超预算时修正来源后换新目录重建。仅复制相应包内的 `fonts/` 到对应候选根目录，保留 `fonts/licenses/`。报告、原始字库和制作工程留在公开目录之外。

```powershell
$verify = 'skills/app-domain-toolkit/scripts/build/validate-production-build.mjs'
node $verify --font-report "$out/font-report.json" dist/initial
node $verify --font-report "$out/font-report.json" --font-pack english dist/english
node $verify --font-report "$out/font-report.json" --font-pack story dist/story
```

将 `dist/*` 换成实际独立候选目录。该检查要求路径及解码后的字节不变，`fonts/` 专供清单资产使用。支持同路径 gzip、Brotli 副本。若引擎改名、合图、转码或写入容器，应提供构建映射、平台清单和最终包体证据，不能用制作目录自检代替候选验收。

## 阶段交接

阶段 5 新增、复用或返修可见文字时，先读取阶段 2 语言清单和阶段 4 已确认的[字体角色与组件样式](../../app-domain-toolkit/references/ui-copy-principles.md#typography-roles)。沿用已确认的字族、字重、字号、数字样式、描边、回退和预算。缺少适用样式时在原规格补齐，改变已确认目标时按原流程确认。不得用引擎默认字体、临时字体或未声明的系统回退代替目标。无可见文字时跳过。

- V1 按实际组件、状态和语言区分固定文案、动态数值、插值和用户输入，登记角色、最长文本及字符范围。复用同名样式，`roles[].id` 标识制作资源，同一字体文件可被多个样式引用，勿按字号重复裁剪。
- V2 按[文字样式交接与验收](../../app-domain-toolkit/references/ui-copy-principles.md#文字样式交接与验收)把角色和样式绑定到确认稿节点，随同批资源试排、制作并冻结。Cocos、Phaser、Three.js 静态文字用位图字体或独立文字图片，Unity 按 UniText 还原能力选择原生或图片并沿用本地化 JSON，其他栈按各自规范执行。动态内容保留运行时更新能力。制作自定义字体时按[配置与执行](#配置与执行)核对字形覆盖、来源、授权、报告和分包预算。
- V3 从正式运行节点回读实际字体或文字图片、字号、字重、行高、字距、颜色和效果，按适用属性逐状态对照冻结目标。位图字体同时核对描述文件与纹理。`uses` 只代表声明的消费关系，还须从真实节点追到资源。按[多语言交付](#多语言交付)核对缺字、回退、包加载与卸载、语言切换和布局尺寸。缺件、意外回退或样式不符时修复并复验，无法核实的项保留待验证。改动共享字体或样式时复验受影响的实例、语言和状态。
- V4 由用户检查最窄容器、最大数值、最长译文、区域字形、基线、描边、截断、换行、双向排版与切换前后效果。发布前复核正式文案与每个独立候选，按现有候选证据规则留存结果。
