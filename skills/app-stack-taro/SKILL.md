---
name: app-stack-taro
description: 在 Taro 应用或小程序项目中规划与实现页面、业务、跨端能力、资源、测试和本地构建，并区分微信小程序与 H5 等实际运行宿主。
---

# Taro 技术栈

正式二维显示按[视觉生产合同](../app-workflow-control/references/visual-target.md)由用户在 V2.1 整卡确认主稿与必要差异稿，再按组拆解、推理布局、生产素材、组合预览并冻结。V3 按[本栈还原要求](references/native-contracts.md#视觉目标与运行还原)核对实际消费，V4 由用户对照三图验收。

先读公共 [app-creator-workflow](../app-creator-workflow/SKILL.md) 与 [app-workflow-control](../app-workflow-control/SKILL.md)，共用七阶段、工作项和 V1–V4。页面使用 `PAGE`，独立瞬态层使用 `DISPLAY_LAYER` 并绑定真实页面宿主，业务与平台适配使用 `MODULE`。

识别工程时同时核对 `package.json` 中的 `@tarojs/taro` 或 `@tarojs/cli`、实际的 `config/index.js` 或 `config/index.ts`、入口和目标平台；通用配置文件不能单独证明 Taro。沿用项目锁定的 Taro、Node、包管理器、框架和编译器。新项目可按 [Taro 4.x 官方安装文档](https://docs.taro.zone/docs/GETTING-STARTED)优先选择 React 与 TypeScript；已有 Vue 等工程沿用其真实方案。

明确本批实际目标与入口。微信小程序按 `weapp` 编译并使用对应开发者工具，H5 按 `h5` 编译和运行；其他端按项目实际配置及对应宿主文档核实。检查[编译配置](https://docs.taro.zone/docs/config)中的 `sourceRoot`、`outputRoot`，以及微信开发者工具配置的 `miniprogramRoot` 是否指向目标产物，避免把源码目录、其他端产物或旧构建当作当前结果。

按公共能力读取[原生技术合同](references/native-contracts.md)中对应模式。项目安装技能时可运行 `node .agents/skills/app-skill-runtime/read-native-mode.mjs taro <公共能力>`，维护技能源码时将 `.agents/skills/` 换为 `skills/`。页面与显示层按项目的实际组件树、平台安全区、导航和输入处理，V2 可从已确认的 Figma 设计提取布局与状态。V2–V4 按[控制器 Taro 领域合同](../app-workflow-control/references/taro-domain-validation.md)登记证据；用户人工检查截图与实际显示效果。

复用已有运行实例和项目脚本。小程序构建结果、开发者工具预览、H5 浏览器运行和真机结果分别记录；用户明确授权后才进行真机、上传或发布。控制器视觉门支持 `weapp` 与 `h5`，其他目标按实际工程核实并说明当前控制器覆盖范围。工程证据和截图不能代替用户的视觉结论。
