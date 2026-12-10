# 部件关系与包围盒接合

面向需要反复调整尺寸或旋转的刚性装配，可用部件的实际局部包围盒、父子关系与接合面计算摆放。模型负责人仍在已选的 Blender MCP 或 Meshy 流程中制作与导出，计算结果进入现有模型规格并与可编辑源核对。方法参考 [GameFactory-3A 部件关系求解](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/operators/gen_3d_object/funcs/code_asset.py)。

以下示例保存为 `assembly.json`，在仓库根目录执行。安装插件后将路径替换为已安装技能中的 `app-3d-modeling/scripts/part-assembly.mjs`。

```json
{
  "units": "m",
  "parts": [
    {
      "id": "base",
      "bounds": {"min": [-0.5, -0.1, -0.3], "max": [0.5, 0.1, 0.3]},
      "position": [0, 0.1, 0],
      "rotation": [0, 0, 0],
      "triangles": 12,
      "triangleBudget": 20
    },
    {
      "id": "post",
      "bounds": {"min": [-0.1, 0, -0.1], "max": [0.1, 0.8, 0.1]},
      "parent": "base",
      "position": [0, 0, 0],
      "rotation": [0, 0, 0],
      "attach": {"to": "base", "axis": "y", "my": "min", "their": "max", "gap": 0},
      "minThickness": 0.05
    }
  ]
}
```

```powershell
node skills/app-3d-modeling/scripts/part-assembly.mjs assembly.json
```

顶层单位固定为米。`bounds` 是部件自身坐标系下、应用尺寸后的包围盒，`position` 和 `rotation` 相对父级，缺省为零。旋转使用右手坐标和角度值，矩阵 `Rz · Ry · Rx` 作用于列向量，父级矩阵外乘。模型有缩放或剪切时，先按正式源转换为等效的局部几何和位置。

`attach.axis` 指世界坐标轴，`my` 和 `their` 可取 `min`、`mid`、`max`。求解后两侧在该轴对齐，`gap` 沿 `my` 为 `max` 时的负方向或其他情况的正方向施加。其他两轴仍由 `position` 和父级变换决定。结果按输入顺序提供 `localPosition`、`localRotation`、`worldPosition`、`worldRotation` 矩阵和 `worldBounds`，以便在正式编辑器核对。父级、接合目标缺失、重复身份和依赖环均会退出并报告。调整任一输入后重新运行可获得新的接合位置。

按需要填写部件实测 `triangles` 和 `triangleBudget`，或依据项目指定的 `minThickness` 检查局部包围盒最小尺寸。超限时 JSON 报告列出全部检查失败并以非零状态退出。包围盒厚度不能证明网格处处具有足够壁厚，预算只覆盖所填部件，不推断整个资产开销。结果仅代表声明的旋转后轴对齐包围盒，不能证明旋转斜面、曲面或实际网格相接，更不能代替拓扑、碰撞和目标引擎验证。

读取实际导出模型的尺寸、轴向和层级，比较其变换与本次规格，再用现有审阅卡或正式首件流程提供带相机轴标注的正交视图与检查要点。按资产用途覆盖正面、侧面、背面、顶部及必要底部，提示用户检查面向、落地、意外底板、缺面和部件接缝。将用户确认、文件版本和实际引擎回读关联到现有记录，由用户判断显示效果。
