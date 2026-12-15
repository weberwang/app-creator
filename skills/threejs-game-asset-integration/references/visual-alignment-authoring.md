# 正式场景视觉还原与校准

V3 在正式 ThreeJS Scene 中完成视觉还原、布局校准和运行验收，直接组合 V2 冻结的拆解结构与目标布局、V2 验收通过的正式资源。布局、资源和画面差异在正式运行场景中定位并修复，再对受影响范围复验。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-alignment-authoring.md#正式场景视觉还原与校准)。

## 正式场景实现

1. 将 V2 的二维节点与布局关系映射到正式 `Object3D`/`Group`、`Mesh`/`Sprite`、DOM Overlay 和项目显示层配置。保留结构化场景，不用整屏截图、隐藏覆盖层或绝对叠层伪造目标画面。
2. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-alignment-authoring.md#正式场景实现)。

4. 在真实 ThreeJS viewport 中实现安全区、缩放、方向和 resize 行为。布局重算应由明确的布局入口完成；Scene 创建、唤醒、resize 等生命周期不得累积重复偏移或重复注册监听器。
5. 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-alignment-authoring.md#正式场景实现)。

二维布局几何遵守[UI 布局合同](../../threejs-game-ui-layout/references/layout-contract.md)与[Three.js 显示对象锚点及显示层分层](../../threejs-game-ui-layout/references/display-object-layering.md)。V2 `anchor` 表达布局关系；three.js `Sprite.center` 表达 Sprite 锚点，`Mesh` 的枢轴由几何局部坐标或父级 `Group` 表达，两者均不能与布局锚点互相替代。子节点局部变换须按父级 world matrix 转换目标关系，正确处理旋转、缩放和祖先变换，祖先偏移只累计一次。

## 运行校准与验收

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-asset-visual-alignment-authoring.md#运行校准与验收)。

## 本栈配套资料

- [视觉生产管线](./visual-production-pipeline.md)
