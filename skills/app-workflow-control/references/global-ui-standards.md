# 从选中 UI 原稿到公共规范

适用于所有实际交付图形界面的项目。按[阶段 4 审阅](stage4-style-review.md#选稿与基线确认)在同一基础工程内使用现有美术卡。每张卡使用独立且稳定的 `reviewId`。退回或局部修改都在原卡重交完整清单。下文的引用均为含项目相对路径 `path` 的对象。

## 只比较设计方向

先确认整体风格及草图。专项卡 `global-art-boards` 的 `sketchDecisionRef` 引用真实草图决定，按需要展示环境、材质、角色风格等专项。图形界面须有 `uiContext` 和独立图页 `ui-a`、`ui-b`、`ui-c`。只有这三页参加单选。三项都绑定相同的选中草图 `styleImageRef`、相同代表控件编号 `controlIds` 和同一份 `comparison`。依据已确认需求登记控件用途、必要状态和识别特征，暂不制作独立控件图。

例如，以下比较条件供三页共同使用。编号在后续任务和修改中保持稳定。可按需要用 `screens` 登记多张代表画面和各自所用控件，未列出时工坊默认生成一张完整代表画面。

```json
{
  "scene": "任务详情",
  "task": "核对内容并确认",
  "state": "可提交",
  "data": "共三项，已完成两项",
  "viewport": "同一 360 × 780 逻辑视口",
  "requirements": "显示进度并确认当前任务",
  "controls": [
    {"id":"confirm","role":"确认操作","states":["常态","按下","禁用"],"identity":"勾选标记"},
    {"id":"progress","role":"进度","states":["进行中","完成"],"identity":"分段刻度"}
  ],
  "screens": [
    {"id":"detail","title":"任务详情","controlIds":["progress","confirm"]},
    {"id":"summary","title":"完成反馈","controlIds":["progress"]}
  ]
}
```

每页实际展示代表控件，在选定画风内分别探索布局、层级和交互。逐稿提取 `features`，例如

```json
{
  "colors":"深蓝主色、灰蓝次色、绿色成功和橙色警告",
  "shape":"横向胶囊与短分隔线",
  "material":"哑光表面",
  "edges":"圆角、单线浅描边",
  "lighting":"左上柔光，底部浅阴影",
  "icons":"正视几何线性图标",
  "typography":"无衬线中黑标题，等宽数字",
  "decoration":"品牌斜切角标",
  "depth":"薄层浮起"
}
```

用户提交批准时，`choiceAnswers` 中 `q1` 的 `o1/o2/o3` 分别对应 A/B/C。不得根据顺序、推荐理由、草稿或勾选状态推定。确无 UI 时省略三图和 `uiContext`，在 `uiOmittedReason` 写明产品范围和无界面依据，随专项确认并跳过规范卡。已有界面需求不可按项目类型或工具能力省略。

## 单独制作规范

用户选定后，用 `global-ui-standards`、`stage: "4"`、`mode: "all"` 和专项决定 `artDecisionRef` 送审。顶层 `uiReference` 原样复制选中页的 `id/title/image/styleImageRef/features`，补充 `impact` 说明将影响的页面、组件和后续生产。每项提供稳定的 `id/title/category/description/image/controlIds/generationRef`。按类别展示，独立返修的控件分别成项，同一控件仅归一项。只覆盖真实需求，例如按钮及其状态、弹窗、容器、导航、图标、物品、进度、字体与数字、边框与阴影、尺寸间距和对齐、结果与奖励反馈。不要为填满模板添加功能。

从工坊的 `read_workshop_image_request` 取得 `target.uiGeneration`。读取原图并按返回顺序把 `referenced_image_paths` 传给实际绘制工具。第一张是已选 UI 原稿，第二张是整体风格原稿。使用 `promptInstructions`，保留 `recipe.prompt` 全文和九类特征，再补充本项的操作状态和功能要求。仅支持文本的工具无法单独完成此步骤。手工或编辑器路线也须使用原件，保存实际设计输入和导出结果。

每项按[生成记录 Schema](../schemas/global-ui-standards.schema.json)保存实际输入输出。以任务的 `kind/itemId/referenceImages/controls`、合成任务的 `standardInputs`、当前 `workItemId`、`schemaVersion: "1.0"`、实际 `prompt`、输出 `imageRef` 和下列 `checks` 组成 JSON。工坊回填时将该记录路径交给 `record_workshop_image` 的 `generationTaskPath`，把返回的 `generationRef` 和 `imageRef` 写入对应图页的 `generationRef` 和 `image`。直接送审也须冻结同一记录。

| 检查记录 | 应写明的对照依据与需人工核查的内容 |
| --- | --- |
| identity | 同功能图标、物品识别特征、状态与需求编号对应关系 |
| appearance | 对照原图的造型、颜色、材质、字体、边框、光影、厚度与品牌特征，指出任何疑似混用或未确认变化 |
| readability | 在目标视口核对字号、对比、遮挡和层级的位置 |
| interaction | 核对输入方式、操作区域、按下或禁用反馈、弹窗覆盖与恢复 |

自动检查文件、引用、实际记录的提示词、选项、控件身份和状态、缺项与依赖。视觉相似度、清晰度、手感和风格统一性由用户看原图对照确认。存在未经确认的新体系时退回原卡。生成成功或结构检查通过不产生人工结论。

## 合成、冻结与修订

完整画面 `global-visual-baseline` 使用同一 `uiReference`、`mode: "all"` 和公共规范决定 `uiStandardsDecisionRef`。其 `artDecisionRef` 引用专项决定，已提前确认角色时引用该角色决定。每张画面写明 `controlIds` 和 `generationRef`。生成记录按原顺序复制 `standardInputs`。直接交稿时使用控制器 `uiInputs` 生成该字段，逐项记录所用图页的 `id`、`image` 和 `generationRef`，另按 `controls` 核对控件覆盖范围。除前两张原图外，按顺序传入适用专项原稿、提前角色原稿和该画面使用的规范图。严禁附加未选候选。依据业务需要展示典型页面、主场景、关键状态、覆盖层和反馈。

只有合成卡获批后，才能将其决定作为 `baselineDecisionRef` 写入 `foundationVisualRef` 指向的冻结清单。图片及设计工具路线的选中预览必须对应该卡的真实图页，三维方向文件须为该图页的 `artifacts` 附件。已有独立基线选择、工具快照、调研和质量证据仍须核对。模块从同一冻结版本继承当前生效的视觉特征与控件原稿，按自身功能布局。

通过工坊原卡重置或退修。整体风格变更时重核受影响的专项，换选 UI 时旧规范与合成失效。控件局部改变时按 `controlIds` 查使用关系，保留未改的规范项及未引用该项的画面原图与生成记录，仅重制受影响项。重新绑定本轮已签上游决定并整卡确认。恢复会话时读回原审阅槽和决定，发现旧稿缺少选型、规范或合成依据时从第一处缺口补审，保留历史文件，不补写用户决定。
