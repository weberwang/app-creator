# Taro 单目标视觉领域证据

Taro PAGE 与 DISPLAY_LAYER 按[正式模块命令](version-visual-gate.md#视觉工作项字段)执行。V2 关联平台配置和组件，V3 绑定运行记录，V4 由用户确认实际体验。引用使用项目相对路径与 SHA-256，显示层还绑定 `hostId` 和 `layerType`。

V1、V2.1 新设计稿和 V4 的真实决定由工坊取得。V2.2 至 V3 的平台材料用于生产和机器验证。

## V2 平台与目标

领域 JSON 的 `platformProfileRef` 指向真实配置记录，包含 `schemaVersion: "1.0"`、`platform: "weapp" | "h5"`、实际 `taroVersion`、`framework` 和 `buildTool`。V2 生产组关联同一 `platformProfileRef`；Figma 原稿、目标与确认按公共合同验证。

## V2 设计交接

`layoutSpecRef` 指向包含 `schemaVersion`、当前 `objectId`、同一 `platformProfileRef`、`figmaDesignRef` 和非空 `nodes` 的原生布局规格。按公共 Figma 合同提供 `figmaHandoffRef`、设计节点映射、布局层级及适配规则。布局规格的 `sourcePath` 在正式资源接入时指向真实源码。

## V2 正式源与资源

领域 JSON 的 `layoutSourceRef` 指向独立于可变源码的冻结快照，当前阶段要求快照和 `layout.sourcePath` 指向的正式源码内容一致。历史复核使用冻结快照身份，允许后续增量更新正式源。`assetManifestRef` 指向含 `schemaVersion`、`objectId`、同一 `platformProfileRef`、`layoutSpecRef` 和 `items` 的资源清单。每项含唯一 `id` 及 `sourceRef`、`runtimeRef`、`registrationRef`；无外部资源时用 `nativeOnlyReason` 说明。V2 生产组关联 `assetManifestRef` 与当前 Figma 设计。

## V3 构建与运行

`runtimeContextRef` 指向包含 `schemaVersion`、`workItemId`、`objectId`、`candidateId`、`platform`、`buildKind: "development" | "production"` 的运行记录。微信小程序环境选 `wechat-devtools` 或 `wechat-device`，H5 选 `web-browser`。同时绑定当前的 `platformProfileRef`、`layoutSpecRef`、`layoutSourceRef`、`assetManifestRef`、`buildIdentityRef`、`runEvidenceRef`、`interactionEvidenceRef`。构建身份记录相同平台、构建类型、四个引用、非空 `sourceRevision`、`artifactRef` 和 `buildLogRef`。V4 用户确认绑定 `runtimeContextRef` 与当前设计。

显示层运行记录绑定当前 `hostId`、`layerType`，并为 `open`、`close`、`focus-restore` 各提供唯一 `interactions` 项。通过时以 `evidenceRef` 引用实际证据；不适用时用 `NOT_APPLICABLE` 和非空 `reason` 说明。微信真机运行须绑定当前工作项针对设备目标的明确授权。运行记录和构建日志由真实执行产生，屏幕效果由用户确认。
