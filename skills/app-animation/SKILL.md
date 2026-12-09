---
name: app-animation
description: "设计游戏动作、时间轴和按游戏元素定制的加载动效，按范围交付设计规格、制作与接入动画资产，或维护 Unity 2D 动画技术管线。"
---

# 动作设计、动画制作与接入

先按用户要求区分仅做动作设计、动画资产制作与接入、Unity 2D 动画技术管线支持。三个分支分别限定交付和写入范围。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。涉及制作或接入时，遵循所选原生适配的操作顺序、资源格式与平台边界，并按协议记录适用的用户确认。

## 输入

- 游戏项目中的动作先定位所属工作项和消费场景，复用仍有效的玩法与视觉记录。读取动作目的、触发与状态、关键事件及切换权限，再核对游戏实际镜头或 UI 显示层、目标显示尺寸与真实美术基线。
- 将已确认的玩法规则与当前生效配置和已有运行证据核对。发现会改变动作方案的冲突时，在工作项记录来源及版本、具体差异和受影响动作，并请用户确认采用的规则与版本。缺失且无法推导的关键信息同样按受影响动作确认；只暂停依赖该决定的动作，收到答复后将决定与用户消息引用写回原工件。
- 资产模式同时读取已有源资产、目标平台与引擎限制，并据游戏内表现推导帧率和输出尺寸。技术管线支持读取现有候选资产、生产约定、工具/校验器和诊断需求。

## 仅做动作设计

游戏启动、关卡切换或资源等待需要定制加载动效时，按[游戏加载动画设计](references/game-loading-animation.md)从游戏元素生成分镜，按项目全局视觉基线确定画风，并用加载状态定义进度与收尾。需要制作和接入时沿用本技能的资产模式与现有模块阶段。

用户只要求构思、评审或交付动作方案时，先查阅已有玩法状态、事件与美术基线。由目标感受推导关键姿态、空间路径、阶段节奏和连接条件，再安排时间轴。帧动画按适用的[意图推导方法](../app-domain-toolkit/references/frame-reference-intent-driven-design.md)与分类参考细化；其他路线只在项目约束影响设计时查阅对应技术栈规范。

交付可供制作的动作规格，包括玩法目的与表现意图、起止状态、关键姿态与阶段时长、已有输入/生效/取消/衔接窗口、设计取舍、待决规则和可观察的人工检查点。采用帧动画的多段攻击另按[多段攻击的输入窗口与分岔](../app-domain-toolkit/references/frame-reference-action-timing.md#多段攻击的输入窗口与分岔)记录各条路径。将已有规则与建议值分开记录；玩法规则新增或变更交[玩法／系统策划](../app-product-planning/SKILL.md)明确，再按[游戏玩法工作项](../app-gameplay-development/SKILL.md)接入。缺失且无法推导的玩法条件只阻塞受影响的动作。

有现行工作项时复用其设计工件，独立设计请求可直接交付方案。本分支在交付规格后结束。后续若进入制作，沿用原生流程对当前方案的确认要求及有效确认记录。

## 制作、接入与技术管线

<a id="character-animation-assignment"></a>

角色动作需要委派、宿主提供 `character_animator` 且任务满足委派条件时，使用该角色配置。动画师拥有动作规格、片段和关键事件，绑定师负责骨骼与权重，`worker` 负责正式运行时接入与事件消费。角色不可用时沿用本栈既有执行方案。通过[岗位与技能](../app-creator-workflow/references/game-team-skills.md)把实际版本和写入边界交给下游。

游戏特效的时间轴与素材按[交互反馈](../app-feedback/SKILL.md#自主判断特效与生产范围)交接。在宿主提供 `vfx_artist` 且满足委派条件时，独立特效制作使用该角色，实际图片生成或编辑由 `image_generator` 执行，正式事件消费与运行时接入交 `worker`。

1. 资产模式按所属对象的现有流程定位本次增量 V1 方案与 V2 已确认视觉目标，再选择资源路线；Unity 2D TA模式读取已有候选、制作约定和待解决的工具/校验问题，不接管具体角色资产。
2. 资产模式在 V3 先按[动画拆解清单](../app-domain-toolkit/references/frame-animation-execution.md#v3-animation-inventory)列出需动画的对象、状态和事件，再用同一份动作时间轴记录可见变化、关键姿势、时长、衔接和可观察的验收点。二维动画选用帧动画，每个动作在[生图与视频抽帧之间二选一](../app-domain-toolkit/references/frame-animation-execution.md#source-route-selection)，采样及正式播放不超过 24 FPS。正式制作前，向用户确认影响玩法体验的关键时点、分支、结束去向和待决项。TA 模式列清所需检查或工具的输入、输出、变更影响和可复现诊断。
3. 资产模式冻结源文件、导出序列/骨架、命名、帧序、透明边缘、尺寸、压缩、变体和资源归属；TA模式只围绕获准范围改造共用工具、导入导出规则或校验，不写角色动画资产。
4. 资产模式在 V4 按已确认的时间轴、来源路线和游戏显示条件制作、审阅并导入正式素材。生图先确认关键帧再补帧，视频路线需要新素材时通过[视频 MCP](../app-domain-toolkit/references/frame-animation-execution.md#video-mcp-generation)生成，验收实际输入后抽帧。需要逐帧对齐、重排或生成紧凑图集时，在正式导入前使用 [V4 帧动画调试器](../app-domain-toolkit/references/frame-atlas-editor.md)编辑、导出并回读。检查帧或骨架映射，并在目标尺寸和播放速度下审阅轮廓、节奏与衔接。TA 模式复用现有候选验证约束、工具结果和诊断能力，不创作 Clip、Controller 或角色动画内容。
5. 资产模式在 V5 按同一时间轴核对正式游戏中的触发、事件、循环和状态切换，按需检查暂停恢复、缩放与资源预算，并由用户在实际镜头、显示尺寸和播放速度下检查表现。将复现步骤、预期与实际结果、运行证据和用户视觉结论绑定到同一正式场景及当前动作版本，记入现有工作项。TA模式交付可复现的工程验证。
6. 交付对应模式所需的时间轴和源/导出映射，或工具/校验器改动及复现样例，并列出运行验证与待人工判断。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- 工作流内新增二维动作走帧动画资产模式，三维骨骼走对应原生路线。明确指定的既有 2D 骨骼资产维护沿用对应模式。Unity 2D TA 原生规范的写入范围限技术管线与验证支持。
- 结构和播放的技术检查不代替动作质量评审；序列或骨架细节见所选原生适配。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付当前模式的结果、涉及文件的实际路径及验证结论。仅动作设计可直接交付规格；资产模式保留动作时间轴、源／导出身份、状态接入及实际人工审查事实；TA模式保留获准的工具／校验改动、输入输出及代表性诊断。复用已有工件和记录，局部任务不强制新建全部材料；委派或跨角色交接时才明确分工。

## 当前技术栈的原生流程

先根据仓库实际依赖与项目配置确认当前 `app-stack-*`，再打开同目录的 [native-adapters.json](native-adapters.json)。按 `when` 选择 `mode`，从 `path` 指向的本栈原生手册中定位 `section` 章节，只读取该模式及其明确需要的脚本、模板和校验器；同栈同能力的多个模式在同一本手册内维护。

Three.js 的二维位图序列（包括采用 billboard 表现的角色）选择逐帧模式。三维骨骼动画（包括带蒙皮和动画片段的 GLB）按[三维模型与关卡管线](../app-stack-threejs/references/native-contracts.md#mode-threejs-game-model-pipeline--模型接入与优化)交接并用 `AnimationMixer` 接入。读取该模式使用 `node .agents/skills/app-skill-runtime/read-native-mode.mjs threejs app-3d-asset-pipeline threejs-game-model-pipeline`。

使用共用读取工具：`node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-animation [sourceSkill]`。单模式可省略来源，多模式必须指定清单中的 `sourceSkill`；输出所选章节、直接公共依赖及按需资源路径，不递归加载其他模式。维护本技能仓库时将 `.agents/skills/` 换为 `skills/`。
若 manifest 未列当前栈，继续使用该栈 `app-stack-*` 中的原生规范/索引及适用公共流程；这本身不代表能力缺失。仅当已声明并选中的原生手册或模式章节未随安装提供时才报告阻断。公共工作流只在 `sharedWorkflows[].stacks` 包含当前栈时读取；`onDemand: true` 的参考按当前任务选择，读取器仅列出路径。不要加载其他栈模式或臆造接口；栈未确认且会影响实现时先澄清。

