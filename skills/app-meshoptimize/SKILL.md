---
name: app-meshoptimize
description: "对已有静态 GLB 离线减面，按三角形保留比例生成单档或多档 LOD 并报告实际面数。"
---

# 静态 GLB 减面

当用户点名本技能，或当前工作项明确要求对已有静态 GLB 减面、生成 LOD 网格时使用。普通建模、导入已有 LOD、配置切换距离和排查帧率沿用对应工作流。

从项目根目录运行随技能安装的脚本，用实际输入路径、各档保留比例和输出目录替换示例。维护本仓库时将 `.agents/skills/` 换成 `skills/`。脚本只依赖 Node.js 标准库。

```powershell
node .agents/skills/app-meshoptimize/scripts/cli.mjs "assets/tree.glb" --keep "100%,50%,20%" --out "artifacts/tree-lods"
```

- `--keep` 是相对原模型的三角形保留比例。例如“减掉 70%”用 `30%`。单档可只传一个比例，需保留原始档时加入 `100%`。
- 输入须为自包含的 glTF 2.0 静态三角网格 GLB。遇到蒙皮、动画、形变目标、扩展、稀疏访问器或外部贴图时，向用户说明输入限制。输出目录已有同名文件时，另选目录保留已有结果。
- 交付生成的 GLB 和 `report.json`。按档报告目标与实际面数；`constraints` 表示在保护约束及面数预算下已无法继续折叠。多档实际面数相同时明确指出。需要视觉验收时，把模型交给用户检查轮廓、接缝和材质。
