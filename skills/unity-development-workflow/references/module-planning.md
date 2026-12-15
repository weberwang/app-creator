# 模块与阶段任务规划

模块按可独立说明、实现、测试和替换的职责划分，不按文件夹或类名凑组。

目录与程序集按[项目结构约束](./project-structure.md)规划；先在 TDD 固定实际目录映射，再填写模块 manifest 和实施包，不建立重复的目录体系。

## 规划字段

每个模块记录职责、非目标、公开入口、输入/输出、状态与数据所有权、生命周期、失败与降级、资源/平台依赖、允许/禁止依赖、测试边界和消费者。每个阶段任务记录依赖、输入、输出、路径、Unity 对象、执行角色、非空 `acceptanceCommands` 与停止条件；完成事实写入绑定当前计划顺序的执行单元结果。

## 单元边界

- `SHARED`：最小共享骨架，强制串行。
- `MODULE`：场景无关能力；只有状态与路径互斥时可并行。
- `SCENE`：单场景 V1–V4 聚合，只拥有玩法、画面和常驻 HUD。
- `DISPLAY_LAYER`：独立 Work Item，负责 modal、popup、drawer、toast 等瞬态层；`hostSceneId` 只绑定运行上下文，不把实现和验收并入宿主场景。
- `INTEGRATION`：跨场景入口、Build Settings、Addressables、共享配置与联合验证，强制串行。
- `RELEASE`：独立 Work Item，处理候选包和获批外部动作。

国际化初始化在 `foundation-engineering` / S00 分配给真实的 Foundation 启动职责及 SHARED/MODULE 单元，按[阶段职责](text-and-localization.md#初始化时机与阶段职责)完成 UniText 检查、正式 JSON 加载和统一绑定。`INTEGRATION` 负责后续全部消费者与跨对象回归，不把初始配置或绑定实现延后到最终集成；单场景也适用，不伪造共享消费者。

`ProjectSettings/`、`Packages/`、共享 asmdef、场景列表、输入资产和全局 Addressables 不能分配给并行单元。`Assets` 资源与 `.meta` 必须同属一个单元；Prefab Variant 与基础 Prefab、Scene 与其共享 SubScene/资源的并行修改要显式证明互斥。

`unit.status` 只是冻结实施包中的计划快照，不作为实际完成状态，也不会被 `unit-check` 改写。`execution-state.units` 记录实际激活顺序和完成结果；每个结果绑定 Work Item、实施包、单元业务身份（`moduleId`、`scopeId`、`sceneId`、`layer`、`host`）及验收命令。所有单元完成后由 `VALIDATING` 重新校验执行状态，不得以修改计划状态代替结果证据。

视觉拆解 item 和 Prefab/Scene 节点必须绑定 `parentElementId`、`semanticGrouping` 与 `layoutBinding`。父子由定位、布局、交互、状态、裁切或复用依赖建立；共同信息没有这些依赖时声明同组同级，禁止按距离、bounds 或组件类型推断父级。屏幕 UI 额外遵守[节点树和 V2 布局字段](./ui-layout-and-hierarchy.md)。父级、分组或布局绑定改变时，V2 和所有下游结构/运行证据标记为 `stale`。

## 依赖原则

依赖必须单向；避免无边界 `Common`/`Utils`、全局事件、双向状态写入和绕过公开入口的访问。平台服务通过接口隔离，只有用户选择的平台进入实现与交付范围。
