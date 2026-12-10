# 动画与蒙皮数值回读

同一角色、LOD 和 Clip 需要比较绑定修订或导出导入前后的动作时，先复用项目已有的逐帧采样和测试。需要检查具体顶点变形或骨骼轨迹且已有能力不足时，使用本页的数值比较工具。工具读取已经采好的数据，结果记录在当前工作项及原有 QA 证据中。

## 取得可比较的采样

1. 确定源与候选文件和版本、对应 Clip、帧率与时长、需覆盖的关键时刻、角色根变换、单位和坐标空间。每个数据集的 `source` 写实际可追溯路径或标识，`clip` 写实际动作名称。对照应使用同一动作与时间点，关节按稳定名称一一对应。
2. 骨骼轨迹从正式 Blender 源及对应 FBX 在目标 Unity 项目中的实际导入和采样结果获得。Blender 可通过当前依赖图读取姿态骨骼变换。Unity 使用项目已验证的 Clip 采样入口读取对应 `Transform`。按导入轴向、单位与根运动策略转换到同一空间后再记录位置和可选四元数，四元数顺序为 `[x,y,z,w]`。检查实际 root 位移和需消费的关键骨骼。缺少可比映射或真实读数时，记录待验证。
3. 表面变形与关节轨迹可以分开比较。表面比较需采集同一网格、LOD、顶点顺序和三角拓扑的静置坐标与姿态坐标。Blender 可在当前依赖图上读取 evaluated mesh，使用后释放临时网格。Unity 可在实际 `SkinnedMeshRenderer` 上使用 `BakeMesh`，采集后销毁临时 `Mesh`。按双方对象变换转换到同一单位与空间，再核对顶点索引和三角形一致。拓扑改变、导入重排顶点、混合形态或采样配置不一致时，先建立并验证对应关系，再做表面比较。
4. 所有数值使用统一长度单位，`time` 使用秒。采样覆盖当前任务中的极限姿态、接触和代表动作，不能用单一静置帧代表完整动作。容差来自项目要求，明确时间误差、位置偏差、旋转角度，以及允许的边长比。保留源/候选和采样配方供复验。

边长比例为每一姿态边长除以该数据集自身的静置边长。工具合并各采样帧的唯一边比例，输出 P99、最大值、P01、最小值和跳过的零长度边。`maxStretch` 和 `minCompression` 分别检查候选的最大、最小比例。它们只反映实际采样的局部长度变化，不证明体积、穿插、角色轮廓或动作体验。轨迹比较报告每帧同名关节的最大位置差与可选最短旋转角。

## 文件与调用

按以下格式在任务临时目录写入实际采样的 JSON。仅检查关节时，省略 `geometry`、各帧的 `vertices` 及网格容差。仅检查表面时，省略各帧的 `joints`、位置和旋转容差。每帧需要提供所选类别的完整数据，两组时间点须递增且数量相同。

```json
{
  "unit": "m",
  "space": "character_root",
  "tolerances": {"timeSec": 0.0001, "position": 0.005, "angleDegrees": 1, "maxStretch": 1.5, "minCompression": 0.5},
  "geometry": {
    "triangles": [[0, 1, 2]],
    "referenceRest": [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    "candidateRest": [[0, 0, 0], [1, 0, 0], [0, 1, 0]]
  },
  "reference": {
    "source": "character-source.blend",
    "clip": "walk",
    "samples": [{"time": 0, "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "joints": {"root": {"position": [0, 0, 0], "rotation": [0, 0, 0, 1]}}}]
  },
  "candidate": {
    "source": "character-imported.fbx",
    "clip": "walk",
    "samples": [{"time": 0, "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "joints": {"root": {"position": [0, 0, 0], "rotation": [0, 0, 0, 1]}}}]
  }
}
```

```sh
node .agents/skills/unity-game-3d-animation/scripts/animation-readback.mjs path/to/samples.json
```

在工坊源码仓库执行时，将 `.agents/skills/` 换成 `skills/`。结果为 JSON，`ok` 为 `false` 或输入无效时退出码为 1。工具校验输入的 Clip 名称、采样时间、顶点数量、三角索引和关节集合，无法自行核实文本来源、网格拓扑对应或数据是否来自 FBX。若提供旋转，每个关节的每一帧均需同时提供两组旋转和角度容差。

对高风险动作按同一配置保留修改前后结果及差异。分别记录实际导入和运行的检查范围。视觉和动作观感交用户人工检查。此方法参考 [GameFactory-3A 的网格边长指标](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/operators/gen_motion/funcs/vibe_motion_utils/motion_utils/mesh_checks.py#L65)和 [GLB 动画回读测试](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/test/test_vibe_motion.py#L693)。

## 用骨骼轨迹建议拖尾时段

Unity 骨骼动作需要手部、刀尖或脚部拖尾时，用上文同一份候选 `candidate.samples` 计算建议。采样使用角色根空间和一致的长度单位，覆盖需要检查的完整动作，并按层级路径区分同名关节。

```sh
node .agents/skills/unity-game-3d-animation/scripts/animation-vfx-windows.mjs --samples samples.json --joint root/arm/hand --min-speed 2.5 --min-duration 0.08 --max-sample-gap 0.034
```

`min-speed` 使用采样长度单位每秒，其余阈值用秒。阈值取自本动作的采样密度和表现目标。工具以相邻位置差除以实际时间差，合并相邻快速段并过滤短段，报告建议起止、持续和峰值。过大的采样间隔会中止计算。建议触及首末采样时结合全片和循环设置核对。采样估计随频率变化，极短动作可加密采样再比对。

动画师核对实际骨骼、拉伸方向、开始和清理时间，再将已确认事件交给运行时实现者。正式 Unity 场景用相同 Clip 检查重复播放、动画打断和对象回收。伤害、命中等结算继续使用玩法事件，用户在正式镜头下确认效果。建议时窗的思路来自 [GameFactory-3A 绑点请求](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/engine_adapters/ue5/vfx/action_binding.py)。
