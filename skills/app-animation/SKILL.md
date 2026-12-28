---
name: app-animation
description: "设计游戏动作、时间轴和按游戏元素定制的加载动效，按范围交付设计规格、制作与接入动画资产，或维护 Unity 2D 动画技术管线。"
---

# 动作设计、动画制作与接入

按岗位选读[角色动画师](references/roles/character_animator.md)。

按需求选模式。Cocos 资源先读 `app-stack-cocos/references/resource-policy.md`。

执行前阅读[公共执行协议](../app-creator-workflow/references/professional-execution.md)。涉及制作或接入时，遵循所选原生适配的操作顺序、资源格式与平台边界，并按协议记录适用的用户确认。

## 输入

- 游戏项目中的动作先定位所属工作项和消费场景，复用仍有效的玩法与视觉记录。读取动作目的、触发与状态、关键事件及切换权限，再核对游戏实际镜头或 UI 显示层、目标显示尺寸与真实美术基线。
- 将已确认的玩法规则与当前生效配置和已有运行证据核对。发现会改变动作方案的冲突时，在工作项记录来源及版本、具体差异和受影响动作，并请用户确认采用的规则与版本。缺失且无法推导的关键信息同样按受影响动作确认；只暂停依赖该决定的动作，收到答复后将决定与用户消息引用写回原工件。
- 资产模式同时读取已有源资产、目标平台与引擎限制，并据游戏内表现推导帧率和输出尺寸。技术管线支持读取现有候选资产、生产约定、工具/校验器和诊断需求。

## 仅做动作设计

阶段 4 全局视觉确定后，按[游戏加载动画设计](references/game-loading-animation.md)从玩法脑暴等待层与跳转进度页的成对创意，选定方向后分别出稿。场景内默认用透明紧凑组件，跳转稿展示独立背景、主体动效与进度的完整画面。

按[动作设计交接](references/task-details.md#动作设计交接)给出动作分段、节奏、事件、循环和中断条件，交代与玩法及绑定的接口。仅设计时不改运行资产。

V1 从[事件推导反馈](../app-domain-toolkit/references/module-design/common/event-feedback.md)，明确哪些动作变化必须能被玩家辨认、哪些中断会影响操作。

## 制作、接入与技术管线

<a id="character-animation-assignment"></a>

角色动作需要委派、宿主提供 `character_animator` 且任务满足委派条件时，使用该角色配置。动画师拥有动作规格、片段和关键事件，绑定师负责骨骼与权重，`worker` 负责正式运行时接入与事件消费。角色不可用时沿用本栈既有执行方案。通过[岗位与技能](../app-creator-workflow/references/game-team-skills.md)把实际版本和写入边界交给下游。

游戏特效的时间轴与素材按[交互反馈](../app-feedback/SKILL.md#自主判断特效与生产范围)交接。在宿主提供 `vfx_artist` 且满足委派条件时，独立特效制作使用该角色，实际图片生成或编辑由 `image_generator` 执行，正式事件消费与运行时接入交 `worker`。

1. 资产模式按所属对象的现有流程定位本次增量 V1 方案与 V2 已确定视觉目标，再选择资源路线；Unity 2D TA模式读取已有候选、制作约定和待解决的工具/校验问题，不接管具体角色资产。
2. 二维模块的动作沿用 V2.1 用户确认的[完整效果图](../app-workflow-control/references/visual-target.md)、角色基线与区域标注，固定原点、占位、比例和接触点。优化前评估对父级布局、碰撞体与命中区的影响。原稿不变免重审，改稿须重新整卡确认。资产模式在 V2 先按[动画拆解清单](../app-domain-toolkit/references/frame-animation-execution.md#animation-inventory)列出需动画的对象、状态和事件，再用同一份动作时间轴记录可见变化、关键姿势、时长、衔接和可观察的验收点。二维动画选用帧动画，每个动作在[生图与视频抽帧之间二选一](../app-domain-toolkit/references/frame-animation-execution.md#source-route-selection)，采样及正式播放不超过 24 FPS。影响玩法的关键时点、分支和结束去向在 V1 随模块方案确认。V2 按动作与事件分组复用，局部差异只记录一次。TA 模式列清所需检查或工具的输入、输出、变更影响和可复现诊断。
3. 资产模式冻结源文件、导出序列/骨架、命名、帧序、透明边缘、尺寸、压缩、变体和资源归属；TA模式只围绕获准范围改造共用工具、导入导出规则或校验，不写角色动画资产。
4. 资产模式在 V2 根据时间轴、来源路线和游戏显示条件自主制作并导入正式素材。生图按父图依赖核对真实来源再补帧，视频路线需要新素材时通过[视频 MCP](../app-domain-toolkit/references/frame-animation-execution.md#video-mcp-generation)生成，核对实际输入和时间映射后抽帧。只有用户明确要求专项审阅或手动编辑时使用 [V2 帧动画调试器](../app-domain-toolkit/references/frame-atlas-editor.md)编辑、导出并回读。核对帧或骨架映射。TA 模式复用现有候选验证约束、工具结果和诊断能力，不创作 Clip、Animancer 播放配置或角色动画内容。
5. 资产模式在 V3 按同一时间轴核对正式游戏中的触发、事件、循环和状态切换，按需检查暂停恢复、缩放与资源预算。V4 由用户在实际镜头、显示尺寸和播放速度下检查表现。将复现步骤、预期与实际结果、运行证据和用户视觉结论绑定到同一正式场景及当前动作版本，记入现有工作项。TA模式交付可复现的工程验证。
6. 列出运行验证和待人工判断项。

Unity、Cocos、Roblox 任务新增显示元素时，统一遵循[显示元素的编辑器还原](../app-domain-toolkit/references/editor-display-authoring.md)，同步交付正式可编辑源及适用的动态预览。

## 关键边界

- 工作流内新增二维动作走帧动画资产模式，三维骨骼走对应原生路线。明确指定的既有 2D 骨骼资产维护沿用对应模式。Unity 2D TA 原生规范的写入范围限技术管线与验证支持。
- 结构和播放的技术检查不代替动作质量评审；序列或骨架细节见所选原生适配。

## 交付

- 按[三项最小约定](../app-creator-workflow/references/output-files.md#每项任务的最小约定)交付结果、实际路径和验证结论。设计模式交付规格，资产模式保留时间轴、源与导出映射、状态接入及实际人工意见，TA 模式提供工具变更和复现样例。复用已有工件，委派或交接时明确分工。

## 当前技术栈的原生流程

Unity 统一用 [Animancer Pro](../app-stack-unity/references/engineering.md#unity-animation-playback) 播放正式动画片段。程序缓动统一使用 [DOTween](../app-stack-unity/references/engineering.md#unity-tween)。序列帧和原生 2D 骨骼使用 `NamedAnimancerComponent` 登记片段，3D 保留 Avatar 与 Animator 输出，运行时通过 Animancer 控制动作和过渡。

Three.js 的二维位图序列（包括采用 billboard 表现的角色）选择逐帧模式。三维骨骼动画（包括带蒙皮和动画片段的 GLB）按[三维模型与关卡管线](../app-stack-threejs/references/native-contracts.md#mode-threejs-game-model-pipeline--模型接入与优化)交接并用 `AnimationMixer` 接入。读取该模式使用 `node .agents/skills/app-skill-runtime/read-native-mode.mjs threejs app-3d-asset-pipeline threejs-game-model-pipeline`。

按实际栈和 [native-adapters.json](native-adapters.json) 的 when 选模式。运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs <技术栈> app-animation [sourceSkill]`，多模式指定 sourceSkill。只读适用章节和依赖，未列栈沿用本栈规范，选中资料缺失才阻断。
