# 其他游戏引擎的按需参考

用户明确选择或目标模块的实际入口证实使用下列引擎时，读取匹配的一组上游参考，先核对项目版本、正式入口、实际启用的包和当前可用的编辑器或工具链。共享的需求、玩法、素材和验证方法继续沿用现有工作流；原生操作依据实际版本及适用的官方文档。下列引擎和渲染库处于参考范围，安装器与原生证据合同的支持以已登记的实际能力为准。

无论引擎和平台，阶段 5 均按[完整灰盒规则](../../app-workflow-control/references/game-graybox.md)执行。适配仅改变实现、启动与取证方式。接入测试的最小入口不能替代首版完整循环。工具或运行条件缺失时标待验证，不能降低范围、虚报平台支持或代替用户决定。

| 引擎或库 | 识别入口 | 首次使用先核对 |
| --- | --- | --- |
| Godot | `project.godot` 和本轮场景或脚本入口 | 场景、脚本类型、资源引用、无头导入或测试入口。 [Godot 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/godot) |
| Unreal Engine | `.uproject` 及游戏模块 | 实际 EngineAssociation、Blueprint 与 C++ 责任、打包入口。 [Unreal 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/unreal) |
| Ebitengine | `go.mod` 实际依赖和 `RunGame` | 逻辑步进、平台构建和规则测试。 [Ebitengine 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/ebitengine/ebitengine-game) |
| PixiJS | 已解析的依赖及创建 Pixi 渲染器的游戏入口 | 加载、显示对象生命周期、实际游戏循环归属。 [PixiJS 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/web-engines/pixijs-rendering) |
| Bevy | `Cargo.toml` 实际依赖及应用启动入口 | 插件、调度顺序、Rust 工具链及无显示运行测试。 [Bevy 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/other-engines/bevy-ecs) |
| pygame | 项目依赖及 pygame 游戏循环 | 事件、逻辑步进、显示后端及本地最小测试。 [pygame 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/other-engines/pygame-core) |
| LÖVE | `main.lua` 中的 LÖVE 生命周期入口 | 版本、帧时序、显示缩放、资源与存档位置。 [LÖVE 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/other-engines/love2d-core) |
| Defold | `game.project` 及实际集合入口 | 配置、资源路径、输入与消息、游戏对象生命周期和构建入口。 [Defold 专项](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/other-engines/defold-core) |

确实需要成为正式技术栈时，每次接入一个真实工程样本，依次交付识别、独立安装与分发、最小可玩入口、原生资源导入、目标工具链构建、失败夹具和可复现运行验证。用实际项目范围明确模式和证据，完成后再登记到安装清单及默认支持列表。
