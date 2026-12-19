# 游戏与非游戏开源字体选用

先按[字体角色](ui-copy-principles.md#typography-roles)选 1 款正文字体，按风格可加 1 款标题字体。数字优先沿用正文，确有辨识、对齐或表现需求时再加 1 款。数量按项目调整，语言补字另计。艺术字只用于短标题、短提示等，不用于长篇正文。

以下搭配以简体中文界面为例，游戏与非游戏可跨组选用。标注「西文与数字」的字体仅用于覆盖的西文、数字或符号，混排时中文部分另配中文字体。其他语言和地区需重新核对字形与覆盖范围。

## 游戏

| 场景 | 字体与来源 | 适用位置 | 试排建议 |
| --- | --- | --- | --- |
| 像素冒险 | [缝合像素 Fusion Pixel 12px](https://github.com/TakWolf/fusion-pixel-font) · 中文 | 背包、道具名、战斗提示 | 简中选 zh_hans。先试 12、24、36 像素，避免非整数缩放造成笔画发虚。 |
| 竞速 · 动作 | [得意黑 Smiley Sans](https://github.com/atelier-anchor/smiley-sans) · 中文 | 挑战标题、关卡评价、结算 | 右倾字形适合有方向感的短标题，按钮右侧给斜笔留白。 |
| 休闲 · 经营 | [霞鹜漫黑 LXGW Marker Gothic](https://github.com/lxgw/LxgwMarkerGothic) · 中文 | 任务卡、角色气泡、手写便签 | 适合轻松语气。小尺寸先检查复杂汉字和标点是否清晰。 |
| 益智 · 派对 | [站酷快乐体 ZCOOL KuaiLe](https://github.com/googlefonts/zcool-kuaile) · 中文 | 活动标题、奖励弹窗、短口号 | 字形活泼，优先给一行短句。玩法规则另用清晰的正文字体。 |
| 武侠 · 国风 | [马善政毛笔楷书 Ma Shan Zheng](https://github.com/googlefonts/mashanzheng) · 中文 | 章节名、招式名、场景题签 | 保留笔锋和字间留白，长篇剧情改用宋体或文楷。 |
| 科幻 · 科技 | [Orbitron](https://github.com/google/fonts/tree/main/ofl/orbitron) · 西文与数字 | 能量值、计时器、机甲编号 | 适合短数字和英文。连续计时先检查各位宽度，必要时固定数字槽。 |
| 街机 · 运动 | [Bungee](https://github.com/google/fonts/tree/main/ofl/bungee) · 西文与数字 | 连击、胜负提示、英文徽章 | 粗重字面适合短词。先用最长连击数检查宽度，再决定是否加描边。 |
| 史诗 · 奇幻 | [Cinzel](https://github.com/google/fonts/tree/main/ofl/cinzel) · 西文与数字 | 英文主标题、地图名、阵营名 | 适合较大的拉丁字母标题。中文可配思源宋体，小字另选正文体。 |

**按游戏美术风格搭配**

| 风格 | 短标题 | 正文 | 数字 | 关键限制 |
| --- | --- | --- | --- | --- |
| 像素冒险 | 缝合像素 | 思源黑体 | 缝合像素排生命值 | 背包切到长篇帮助时，检查两种字体的行高与基线。 |
| 竞速 · 动作 | 得意黑 | 思源黑体 | Orbitron 排计时 | 用 `09:59` 跳到 `10:00`，检查分隔符和相邻单位是否移位。 |
| 休闲 · 经营 | 霞鹜漫黑 | 思源黑体 | 同正文 | 手写字留给任务名，订单明细和库存数量保持清晰。 |
| 益智 · 派对 | 站酷快乐体 | 思源黑体 | 同正文 | 奖励口号可用艺术字，多行规则和倒计时用正文字体。 |
| 武侠 · 国风 | 马善政毛笔楷书 | 霞鹜文楷 | 同正文 | 书信用文楷。物品属性若小而密，可将属性名和数值一起改用思源黑体。 |
| 科幻 · 科技 | 大号思源黑体 | 思源黑体 | Orbitron 排能量值 | 能量值和中文单位分开选字，检查基线与最大位数。 |
| 街机 · 运动 | 得意黑 | 思源黑体 | Bungee 排连击数 | 粗重数字只强调连击，密集的排行榜沿用正文。 |
| 史诗 · 奇幻 | 思源宋体，英文可用 Cinzel | 思源黑体 | 同正文 | Cinzel 留给大号英文标题，缩小的地图标签改用正文字体。 |

## 非游戏

| 场景 | 字体与来源 | 适用位置 | 试排建议 |
| --- | --- | --- | --- |
| 通用界面 | [思源黑体 Source Han Sans CN](https://github.com/adobe-fonts/source-han-sans) · 中文 | 导航、表单、设置、游戏菜单 | 简中界面可从 CN 常规体开始。游戏也可用于背包说明、帮助和长对白。 |
| 长文 · 编辑 | [思源宋体 Source Han Serif CN](https://github.com/adobe-fonts/source-han-serif) · 中文 | 电子书、文章、文化专题 | 适合有阅读节奏的段落，也可用于剧情旁白。小字号先检查细横画。 |
| 人文 · 教育 | [霞鹜文楷 LXGW WenKai](https://github.com/lxgw/LxgwWenKai) · 中文 | 日记、阅读批注、角色书信 | 适合带手写气息的内容。教学产品应另核对所需地区字形和笔形规范。 |
| 效率 · 商务 | [Inter](https://github.com/google/fonts/tree/main/ofl/inter) · 西文与数字 | 英文导航、表单、数据面板 | 中文可配思源黑体。表格对齐可试用等宽数字特性，并检查实际渲染支持。 |
| 开发 · 运维 | [JetBrains Mono](https://github.com/google/fonts/tree/main/ofl/jetbrainsmono) · 西文与数字 | 代码、日志、设备编号 | 适合按字符对齐的内容。中英文混排时另测中文回退的占位宽度。 |
| 易读性 · 设备 | [Atkinson Hyperlegible Next](https://github.com/google/fonts/tree/main/ofl/atkinsonhyperlegiblenext) · 西文与数字 | 英文提示、验证码、易混字符 | 适合比较易混字形。用目标设备和实际用户核实可读性，中文另配。 |

**按阅读任务搭配**

| 场景 | 短标题 | 正文 | 数字 | 关键限制 |
| --- | --- | --- | --- | --- |
| 通用界面 | 大号思源黑体 | 思源黑体 | 同正文 | 导航与表单先用字号和间距区分层级。 |
| 长文 · 编辑 | 思源黑体 | 思源宋体 | 同正文 | 目录用黑体，正文内的日期和页码保持与段落协调。 |
| 人文 · 教育 | 思源黑体 | 霞鹜文楷 | 同正文 | 日记和批注可用文楷，识字示范需另核对教学字形。 |
| 效率 · 商务 | 大号思源黑体 | 思源黑体 | Inter 排金额 | 用 `￥1,208.50`、`−12.8%` 检查符号回退、基线和列对齐。 |
| 开发 · 运维 | 大号思源黑体 | 思源黑体 | JetBrains Mono 排编号 | 编号保留前导零，日志含中文时检查各列是否错位。 |
| 易读性 · 设备 | 大号思源黑体 | 思源黑体 | Atkinson Hyperlegible Next 排验证码 | 在实际显示字号下比较 `I1l O0 B8`，确认易混字符可分辨。 |

## 交付前核对

选定字体后按[字体制作方案](../../app-asset-workflow/references/font-production.md)裁剪并核算包体。[制作目录](../../app-asset-workflow/templates/font-library.json)列出每款字体的标识、文件名、来源和许可摘要。[中英示例](../../app-asset-workflow/templates/font-example/fonts.json)演示共用数字图集、分语言标题和按章节加载字体。

1. 保留用户指定或项目已有的合适字体。选择简中、繁中等对应地区字形，逐一测试实际文案、人名、标点、货币符号和最长译文。单个样句不能证明完整字符覆盖。
2. 在目标字号、字重与最窄容器下核对可读性、换行、基线和裁切。小屏设备先核算字库或图集占用。可变字体需确认目标渲染器支持相应字重轴。
3. 上表选取的字体文件均采用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。随软件分发字体时保留对应版权声明和许可证，不单独出售字体文件。修改、转换或裁剪后分发字体时，核对各包的保留字体名称及附加许可，参阅 [OFL 常见问题](https://openfontlicense.org/ofl-faq/)。同仓库工具代码可能使用其他许可。
4. 在现有视觉规格中登记字体版本、字重、来源、许可和回退范围。具体实现沿用目标引擎的文本及本地化约定。
