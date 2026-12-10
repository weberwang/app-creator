# 动作镜头同轨迹回归

适用于本批修改的镜头跟随、动作冲击及其暂停或关闭反馈行为。先复用正式宿主、项目测试入口和已有的相机状态读取能力。这些能力不足以暴露问题时，再在现有测试中增加最小采样。让正式镜头控制器统一合成基础姿态与临时偏移，并用基础瞄准方向执行命中查询，避免震动改变瞄准结果。

## 同帧检查

1. 固定正式内容版本、初始状态、控制输入及作用目标，选择一次正在发生的冲击。分别运行含冲击和无冲击基线，除该冲击外沿用相同状态和输入。将版本、初始状态与输入轨迹的可复验身份写入两次采样记录。
2. 在冲击生效、位姿明显偏离基线的同一时刻读取两次 `before`。分别触发同一个 `pause` 或 `disable_feedback`，在操作返回后立即读取 `after`，这两次采样之间不推进仿真帧或时间。两条轨迹必须覆盖相同时间和帧。若冲击未超出项目容差，换一个有明显冲击的时刻。
3. 以同一坐标空间比较位置、朝向及透视相机垂直视野。项目明确位置的世界单位、弧度和度数容差。两份 `after` 超过任一容差时，检查控制器是否只停止更新而保留已有偏移。分别覆盖暂停与关闭反馈及其恢复，可复用相同范围的现有测试。
4. 按相关风险在 30、60、120 Hz 重放到同一实际时间点，分别记录采样帧和结果。在正式宿主检查目标瞬移、切换、退出和失焦后的生命周期。镜头避障用目标引擎的体积查询或等效能力，覆盖拐角、顶棚及近裁剪面。
5. 将参数、采样及测试报告关联项目版本和现有 QA 证据。画面遮挡、构图和镜头手感交用户人工检查。不同帧率或不同版本的结果按实际驱动和时间比较，结论限定在已采样范围。

## 可复用数值比较

项目测试可以自行比较采样，也可以把两份真实快照写成下列 JSON。`position` 是同一坐标空间的三维位置，`quaternion` 使用 `[x, y, z, w]`，`fov` 使用角度。两次记录的身份字段、时刻、帧及操作必须一致。字段描述两个测试分支的同一次操作前后位姿，不能用手写示例冒充项目运行结果。

```json
{
  "tolerances": {"position": 0.001, "rotationRadians": 0.001, "fovDegrees": 0.01},
  "baseline": {
    "revision": "build-1", "initialState": "state-1", "inputTrace": "trace-1",
    "timeSeconds": 3.05, "frame": 183, "action": "pause",
    "before": {"position": [1, 2, 3], "quaternion": [0, 0, 0, 1], "fov": 55},
    "after":  {"position": [1, 2, 3], "quaternion": [0, 0, 0, 1], "fov": 55}
  },
  "impact": {
    "revision": "build-1", "initialState": "state-1", "inputTrace": "trace-1",
    "timeSeconds": 3.05, "frame": 183, "action": "pause",
    "before": {"position": [1.01, 2, 3], "quaternion": [0, 0, 0, 1], "fov": 55.2},
    "after":  {"position": [1, 2, 3], "quaternion": [0, 0, 0, 1], "fov": 55}
  }
}
```

将采样保存为项目临时文件，再用已安装技能的脚本比较。

```powershell
node .agents/skills/app-gameplay-development/scripts/camera-regression.mjs ./camera-take.json
```

工具输出 `PASS`、`FAIL` 或 `ERROR` 和数值，后两者以非零退出码结束。四元数归一化后按正负等价比较，采样来源和时点由项目入口保证。维护本技能仓库时将 `.agents/skills/` 换为 `skills/`。示例容差仅展示格式，实际使用由项目提供阈值。

方法参考 [GameFactory-3A 的同帧清理比较](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/engine_adapters/three_js/examples/camera-comparison/evaluate.js#L101)。
