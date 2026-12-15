# Flutter 专业工具接入

公共阶段、实施包和证据使用 [统一控制器](../../app-workflow-control/SKILL.md)。产品规格、技术设计、实现计划、高保真、图集与布局等仍按[完整专业索引](specialist-skills.md)读取原名技能，不用栈概览替代。

## 具体工具与输入

| 工具 | 输入及用途 |
| --- | --- |
| [run-fixtures.js](../../adaptive-layout-implementation/scripts/run-fixtures.js) | 从现有 YAML 模板及夹具变更生成输入，检查规格是否按预期通过或失败；复算声明几何的关系，不运行 Flutter 或求解真实页面布局 |
| [adaptive-layout-implementation](native-contracts.md#mode-adaptive-layout-implementation) | 包含规格结构、约束和关系复算校验、错误信息及脚本；真实项目仍需对应 Flutter 实现和布局测量 |
| [validate-workflow.js](../../flutter-domain-contracts/tools/scripts/validate-workflow.js) | 维护时核对本栈完整技能、路由、引用及可复算风险场景；不证明 Flutter 工程通过 |
| [设计还原合同](../../flutter-domain-contracts/references/design-reconstruction.md) | 公共控制器 V2–V4 实际消费 designReconstructionRef、逐属性原始观测、确认范围及当前完整组合；全原生页面也不可绕过 |
| [flutter-project-init](native-contracts.md#mode-flutter-project-init) | 保留初始化脚本及生成到工程的完整 flutter-dev 技能模板，不把模板计为独立根入口 |

在技能仓库运行 `npm run test:flutter-layout`；安装到项目后可运行：

```powershell
node .agents/skills/adaptive-layout-implementation/scripts/run-fixtures.js
```

Node 专业工具需要依赖时，按仓库安装说明为 `.agents/skills/app-skill-runtime` 安装一次共享依赖。布局夹具通过仅说明规格校验符合夹具预期，无需启动 Flutter 服务，不证明工程或设备显示效果。

## 接入真实工程与公共证据

Flutter 工程仍按实际 FVM/Flutter 版本执行 `analyze`、定向 widget/unit/integration 测试与必要构建，并按高保真和自适应布局技能提供真实尺寸、SafeArea、文字缩放及交互证据。不能用技能仓库的静态校验替代应用测试。

V2 在现有设计拆解中逐节点及条件冻结可见文字的字体、字号、文字填色和透明度，以及设计中可核实的其他属性。字体或效果仅有位图且尚待确认时记录原因，保持未完成。V3 复用对应条件的 `flutter-runtime-capture-v1`，采集上下文用 `runId` 标识本次运行；`captureOutputRef` 指向 `flutter-text-readback-v1` JSON，绑定相同 `runId`、`runtimeRef`、`conditions` 和 `designReconstructionRef`。`entries` 逐设计项记录 `designItemId`、实际 `runtimeNodeId`、属性 `values`，以及每项实际组件或材质的 `propertySources`（`componentType`、`propertyPath`）。属性名使用 `fontFamily`、`fontSize`、`textFill`、`textOpacity` 和目标中存在的其他属性，实测值按目标单位和结构换算。无可见文字时不要求文字读数。截图由用户人工确认。

把领域工具实际命令、退出码、输入路径和结果保存在当前公共 `evidenceRoot` 的 `flutter-domain-checks.json`；成功后向公共 Evidence Manifest 的 `items` 添加 `category: "flutter-domain-checks"`、`status: "PASS"` 与项目相对 `path`。Manifest 保持当前公共工作项、实施包和视觉阶段绑定，由 Work Item 的 `evidenceRef.path` 引用；profile 要求的 `analyze/tests` 和实际视觉/导入类别仍单独提供。

截图由用户人工检查。未执行的真机、模拟器、发布和外部系统操作保持 `NOT_RUN`，不由此工具接入说明自动授权。
