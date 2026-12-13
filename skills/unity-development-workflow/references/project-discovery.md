# 项目发现

## 何时读取

首次进入项目、环境变化、Unity 重启、切换项目或任何 Unity 写入之前读取。

## 输入

- Unity 项目绝对路径、活动 BuildTarget，以及用户需求中待确认或已批准的平台集合。
- [@Unity](plugin://unity@openai-curated-remote) 插件、Unity CLI、`com.unity.pipeline` 与目标 Editor 的命令目录；所选工序需要 Blender MCP 时再发现 Blender 能力，纯 2D 任务不依赖 Blender。
- 项目文件、包清单、目录树与当前 Editor 状态。

## 执行步骤

所有 Unity 项目都要按 [UniTask 必备依赖检查](../../app-stack-unity/references/engineering.md#unity-async)记录安装来源、版本和引用情况。未安装时立即提醒用户补装，即使本次任务不涉及异步代码。

涉及程序缓动时，按 [DOTween 缓动规范](../../app-stack-unity/references/engineering.md#unity-tween) 核实插件版本、模块、程序集引用和现有缓动的清理方式。缺失时提示补装。

涉及动画片段播放时，按 [Animancer Pro 播放规范](../../app-stack-unity/references/engineering.md#unity-animation-playback) 检查已安装的版本、程序集引用及现有播放组件，缺少 Pro 时明确提示补装。

1. 按 `unity:unity-cli` 的当前说明只读发现 Editor，并按规范化项目绝对路径绑定唯一目标；确认 Unity 6、URP、活动 BuildTarget 和现有平台配置，只记录事实，不从当前开发机或 BuildTarget 推断最终交付平台。
2. 检查包清单、Assets 目录、场景目录、测试目录、uGUI/UniText 资源及按需的 UI Toolkit 编辑器资源，以及现有模型/贴图/材质/骨架/动画/Prefab 目录、模型与动画导入约定和渲染相关包；仅在 3D 建模、贴图、绑定或动画生产任务中检查 Blender 源文件索引。文本任务同时按[UniText 与固定 JSON](text-and-localization.md)记录真实安装、依赖、编译和所需能力；未正确安装时提供修复或 TMP 回退选项，由用户选择，不静默采用旧方案。
3. 读取插件发现的项目状态命令，记录 Console 基线，确认编译、导入、域重载、PlayMode、连接陈旧状态是否正在运行或失败。
4. 只读检查并记录当前任务目标场景的未保存状态，以及可能阻塞自动化的对话框；发现阶段不保存，后续由持有实施包的单写者按[场景保存前置检查](./scene-save-recovery.md)在触发弹窗的命令之前处理。
5. 发现当前 Editor 的实际命令与参数 Schema，只调用当前阶段允许的项目登记命令；未发现的命令不得按名称猜测。
6. 所选工序需要 Blender MCP 时，只读发现工具能力与当前 Blender 实例，并记录 DCC 类型/版本、活动 `.blend`、对象/Collection、工程和外链资源路径、单位/轴向、源/导出目录、进程/文件占用与最近有效源版本；先识别可复用实例。按需发现材质节点、图像绘制/处理、Armature/静置姿势/权重/形态通道、控制 Rig、Actions/slots/NLA、曲线采样烘焙、保存和导出能力；角色任务另按[共同交接](./3d-character-handoff.md)核对骨架、Root、参考角色/Avatar 和 Clip 来源。发现阶段不启动 DCC、不保存、不导出。
7. 记录 [@Unity](plugin://unity@openai-curated-remote) 能力版本、Unity CLI 版本、`com.unity.pipeline` 包版本和目标选择方式，避免把执行层版本差异误判为项目缺陷；所选工序需要 Blender MCP 时另记录其能力与对应命令 Schema。
8. 任一只读检查失败时停止，禁止试探性写入。

## 子代理角色与并行边界

- 环境侦察代理可并行检查磁盘项目与 Unity CLI 命令能力。
- Unity Editor 状态由一个只读代理串行采样，避免状态快照互相覆盖。
- 主代理只汇总结果并选择唯一实例；存在歧义时不得猜测。

## 所需锁与 Unity 权限

- 仅使用项目文件和 Unity 状态的只读权限，不申请资源写锁。
- 绑定实例不是写入授权；只有发现通过后才能申请后续独占锁。
- DCC 路径发现同样只读；存在写进程、锁归属不明、源/导出路径越界或版本不明时不得申请 DCC 单写锁。

## 机器可读输出

输出 `project-discovery.json`，包含 `unity_version`、`render_pipeline`、`build_target`、`packages`、`unity_cli_version`、`pipeline_version`、`paths`、`console_baseline`、`editor_state`、`unsaved_scenes`、`unity_project_target`、`commands` 和 `status`；3D 生产任务另记录所选管线和已发现能力，使用 Blender 时记录其 MCP 能力与 Schema、DCC 类型/版本、单位/轴向、源/导出路径、占用状态和已验证能力，按角色任务需要附实际骨架/蒙皮、动作来源、导出器与 Avatar/Clip 映射，不虚构未存在的数据。

## 通过条件

- Unity 6、URP、活动 BuildTarget、已批准目标平台、包与目录检查全部有实际证据；所选工序需要 Blender MCP 时，还须能识别所需能力、可复用实例或无可复用进程的事实，以及源/导出路径，否则该工序保持 `BLOCKED`。纯 2D 任务不执行 Blender MCP 发现。
- Console、编译、导入、PlayMode 和未保存状态均已记录。
- Unity Editor 目标唯一、项目路径匹配，且插件发现结果已确认所需命令存在。

## 失败与恢复出口

- 环境缺失或状态不可读时标记 `BLOCKED` 并列出缺失项。
- 多实例歧义时请求用户指定实例；不得执行任何写调用。
- 等待编译、导入或 PlayMode 稳定后重新执行完整发现。
- 3D 建模、贴图、绑定或动画生产任务中，Blender 工程被占用、版本或所需 MCP 能力不支持、源/导出边界不可证明时标记 `BLOCKED`，由用户关闭/指定实例或处理路径后重新发现；不得强制结束进程或覆盖源文件，不自动改走外部绑定/动画服务或 Unity 源制作。纯 2D 任务不得因此阻断。
