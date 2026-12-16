# 布局卡片与工件

Cocos、Phaser、Three.js 正式二维显示在 V2 执行[布局推理](../../app-ui-layout/references/target-layout.md)。以下独立标注卡为按需补充材料。仅用户明确提出时展示中间稿件。运行时沿用本栈的可用性、适配和容差要求。

## 生成目录与产物

用户明确要求独立布局标注时，调用本栈的 `scripts/generate_layout_annotation.mjs`，把 `--output` 指向独立候选目录。同批保存标准 `layout.png`、唯一 `layout-nodes.json`、实际消费的 `layout-decision.json` 和 `generation-result.json`。修改后使用新候选目录；引用路径使用项目根相对路径。

`generation-result.json` 由生成器写入。stdout 额外返回 `generation_result_file` 和 `generation_result_sha256`，如需保存 stdout，写入独立日志。生成结果使用实际文件路径和摘要绑定同批工件。

## 送审卡片

仅用户明确要求时分别用 `production_decomposition_review` 或 `production_layout_review` 展示已有的结构与布局。默认按生产组记录结构、状态和实际来源，直接交给 V3。

## 数据和安全边界

同批 `layout-nodes.json` 是唯一布局事实源。导出图、卡片条目和派生快照都从原始资料表达。真实父级与定位参照必须在同一坐标空间内，关联不得自指或成环；按照本栈合同校验安全区、视口、裁切、边界和明确的溢出原因。布局变更更新对应布局决策并重新生成；分组、功能归属或父子关系属于上游拆解事实发生变化时，先更新所属组的结构记录。

## 身份绑定与独立确认

组内的目标、组件标识、父子关系、布局参照和输出使用同一来源。重复实例保留位置和变体。变更时沿依赖更新受影响的组，实际消费在 V3 核对，V4 由用户审阅正式结果。

## 可复现调用

> 适用技术栈：cocos、phaser、threejs。

以下命令保留现有入口和参数；`--output` 所在目录是本批唯一写入目录，`--layout-decision-file` 可以指向已准备的决策源文件，生成器会把实际消费的决策作为同目录 `layout-decision.json` 输出：

> 适用技术栈：cocos、phaser、threejs。

成功后同目录应有 `layout.png`、`layout-nodes.json`、`layout-decision.json` 和 `generation-result.json`。stdout 额外返回 `generation_result_file` 与 `generation_result_sha256`，调用方据实际路径读取生成结果。stdout 如需保存，使用独立日志路径。
