# V2.4 组合预览与布局标注

控制器按[布局推理结果](target-layout.md)和 V2.3 正式资源自动生成两张 PNG。组合时不读设计稿、流程图或运行截图，也不补画图标、轮廓、纹理或光影。

| 产物 | 用途 |
| --- | --- |
| 组合预览 `assembled` | 按目标视口原尺寸输出代表状态，供 V4 与原始设计稿、真实运行画面对照 |
| 布局标注 `annotation` | 在预览副本上标记安全区、容器与组件边界。右栏按拆解原序列出编号、父级、定位参照、停靠、偏移、尺寸、层序与裁切策略 |

## 组件与资源

只组合 `stateIds` 包含代表 `stateId` 的组件。所有框均使用视口坐标，位于真实父级内。按全局 `zOrder` 从小到大叠加，计划内遮挡沿用布局的 `overlaps` 声明。

| 组件角色 | 数据来源 |
| --- | --- |
| `container` | 只参与布局和标注。数据容器保留模板及数量约束，子项使用代表状态的实际数据 |
| `solid` | 以 `groupId` 和 `artTarget` 查生产组的纯色记录，按框填充 `#RRGGBB` 或 `#RRGGBBAA` |
| `text` | 由组件 `text` 提供 `value`、`fontFamily`、像素 `fontSize` 和 `color`。可指定 `align` 为 `left`、`center` 或 `right`，默认居中。按生产机已安装字体排版，换行写入文案，超框时需调整布局 |
| `asset` | 在对应生产组按 `artTarget` 找到正式图片。素材清单按 `componentId` 绑定唯一一行，`assetRef` 的项目相对路径和 SHA-256 须与生产组、实际文件一致 |

## 正式图片的装配参数

下例只列出素材行中用于组合的字段。生产与复用记录、尺寸要求和设计来源沿用 V2.3 清单。选取图集中一帧，按关卡配置落在六格中的第一、第四和第六格。

```json
{
  "componentId": "jelly-blue",
  "assetRef": { "path": "assets/board/jelly.png", "sha256": "<正式文件摘要>" },
  "transparent": true,
  "frame": { "x": 64, "y": 0, "width": 64, "height": 64 },
  "grid": { "columns": 3, "rows": 2, "gapX": 4, "gapY": 4, "cells": [0, 3, 5] },
  "fit": "contain"
}
```

- `frame` 按原图左上角选取整数像素区域。省略时使用整图。位图支持 PNG、JPEG、WebP 和 GIF，动图只取首帧，其他动作应提供代表帧或图集。
- `transparent: true` 要求选中帧的外边存在透明或半透明像素。全透明、越界或缩放裁切后完全不可见的图层会阻断组合。
- `grid` 省略时只放一份资源。间距默认零。格子按行从零编号，省略 `cells` 时填满。设置的索引必须有效、不重复且非空。禁止为每格重复拆解模板。不同格子使用不同素材时按素材及帧分组，按实际数据填入各自索引。
- [游戏满幅底图](../../app-workflow-control/references/visual-target.md#background-adaptation)始终按冻结的焦点与落点等比覆盖，额外画幅输出独立裁切预览。基准画幅有[独立背景装饰](../../app-workflow-control/references/visual-target.md#background-decomposition)时，另看纯底图、透明单层和按状态组合的环境。背景预览不含玩法与 HUD，不能替代实际布局验证。
- 普通素材的 `fit` 默认 `contain`，等比完整显示并透明补边。`cover` 等比居中裁切，`stretch` 拉伸到目标框。九宫格先冻结[组件切片规格](../../app-workflow-control/references/visual-target.md#九宫格制作与实测)，素材行 `nineSlice` 原样填写 `production.slicePolicy.border`，省略 `fit`。按选中帧像素切分，逐格核对源帧不大于显示框、中心倍率不超限、胶囊等高和固定角边不缩放。
- 单张正式位图不超过 64 MiB，单个网格最多 4096 格。视口每边最多 16384 像素，源图、组合图及含右栏的标注图各不超过 4000 万像素，输出每张最多 16 MiB。

V2.4 只校验结构和尺寸。文字、透明边缘、材质、遮罩、动画与动态装配在 V3 按实际工程验证，视觉结果留到 V4 由用户集中确认。更改前先检查关联框、父子层级、锚点、热区、状态和尺寸影响，按最早受影响步骤修正并重建预览。
