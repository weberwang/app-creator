# 简化工作流视图

本文件是用户入口，只投影控制面已经记录的事实，不替代状态、门禁、实施包或证据。七阶段顺序固定；阶段内仍以 Work Item 的 `globalState` 为唯一可执行状态。

## 图片优先的确认方式

正式模块按[四阶段确认](stage-confirmation.md)推进。V2.1 正式二维主稿与必要差异稿由用户整卡确认。后续制作与集成连续执行，按需提供素材、动作或模型中间材料。V4 将实际体验入口、必要的画面和验收要点交给用户。独立素材委托按委托范围展示实际候选。

## 七阶段项目视图

| 阶段 ID | 用户阶段 | 聚合产物 | 内部落点 |
| --- | --- | --- | --- |
| `commercial-initiation` | 玩法与题材立项 | 人工确认构想后做一次 Grilling | `game-stage` |
| `requirements-scope` | 产品定义 | GDD 与当前 Game Loop 的人工通过 | `game-stage` |
| `global-baseline` | 制作技术方案 | 固定架构模板、TDD、模块契约和质量预算 | `game-stage` |
| `foundation-engineering` | 基础工程与架构实现 | 工程和显示树的结构回读，适用的全局视觉确认 | `REVIEW`、`IMPLEMENTING`、`VALIDATING`、`PASSED` |
| `scene-production` | 模块实现与体验整合 | 完整功能、整版 V2 稿件及正式 Scene/Prefab/UI | `REVIEW`、`IMPLEMENTING`、`VALIDATING`、`PASSED` |
| `cross-module-integration` | 跨模块集成 | 本批跨场景和状态回归证据 | `INTEGRATING` |
| `global-integration-validation` | 模块集成与整体验收 | 同一候选上的目标版本验收 | `INTEGRATING`、`COMPLETE` |

另行明确委托的发布使用独立 RELEASE 工作项。

## 单场景 V1–V4

V1 确认方案与可达状态。V2 使用稳定生产组标识复用布局和资源，按组建立 Scene、Prefab 和实际消费者。V3 在正式宿主逐态验证并复验受影响的消费者。V4 由用户体验、反馈和定稿。详见[模块确认](stage-confirmation.md)。

## 场景与显示层

场景 Work Item 只负责自身玩法、场景画面和场景自有常驻 HUD。`modal`、`popup`、`drawer`、`toast` 等瞬态层建立独立 `DISPLAY_LAYER` Work Item，携带 `displayLayerId` 和 `hostSceneId`，并独立完成资源、接线、输入、关闭、恢复和 V3 运行轨迹。`hostSceneId` 是上下文，不是宿主场景完成依赖。

可见 Work Item 实施前用 Unity 原生 `responsiveContract` 明确目标；它覆盖 Unity UI 系统、逻辑空间、backbuffer/Panel/RenderTexture、CanvasScaler/PanelSettings/Camera、安全区、InputSystem/EventSystem、resize/方向、文本本地化、资源源密度、性能预算、代表性视口和所需运行证据。实施包通过 `responsiveContractRef` 的 `path`、`version` 记录合同来源；包含 `SCENE` 与 `DISPLAY_LAYER` 的包拒绝执行。验收依据用户要求和实际完成情况，中途调整无需回改合同，不校验 SHA。

## 输出投影

CLI 的 `stage` 为 `${stageId}/${globalState}`。`metadata.workflowView` 提供 `phaseId`、`phaseLabel`、`sceneStepId`、`sceneStepLabel` 四个稳定字段。缺少可识别的场景阶段时，场景字段为 `null`，不伪造进度。
