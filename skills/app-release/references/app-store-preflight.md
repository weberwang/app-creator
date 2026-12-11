# App Store 本地提审预检

阶段 8 的 App Store 标签页提供一次本地静态扫描。它覆盖扫描器能从 iOS 原生、Expo、React Native 或 Flutter 源码与配置识别的权限、隐私、账号、内购和发布风险，也可读取扫描目录中已有的 `fastlane/metadata`。Unity 等引擎项目优先使用本次已存在的 iOS 导出源码，报告仍只覆盖可读取的原生层和配置。实际权限流程、付费、商店后台状态和人工判断按现有验证办理。

## 执行与回填

1. 用卡片给出的 `projectPath`、`workItemPath`、`platformId`、`requestId` 调用 `read_platform_release_request`，确认操作是 `check-app-store-preflight`。使用当前工坊/项目安装的 `app-release` 技能目录定位脚本。工坊入口和扫描规则均随技能分发，复用工坊的 Node.js 运行环境，可离线使用。
2. 执行 `node "<技能目录>/scripts/run-app-store-preflight.mjs" "<项目绝对路径>" "<请求 ID>"`。如果实际 iOS 工程在产品子目录或已经导出的项目内目录，用 `--source "<项目内相对目录>"` 指定当前源码。尚无需要的本地导出时回报实际缺口，按原流程决定何时构建。
3. 成功时读取脚本输出的 `evidencePath` 和摘要。报告在 `.workflow-control/platform-release/preflight/<请求 ID>.json`，包含扫描范围、识别栈、规则发现及待人工核对事项。用同一请求 ID 调用 `record_platform_release_action`，回填 `status: "completed"` 及 `evidencePath`。报告中的 `scannerExitCode: 2` 表示扫描完成且有严重发现，仍登记完成并反馈修复建议。脚本退出为 `1` 时回填 `status: "failed"` 和实际失败原因。
4. 按实际扫描范围解释结果。识别栈为空时说明项目栈覆盖不足，零发现仅表示当次规则在已扫描文件中未命中。报告只反映本次扫描输入，修复或更新候选后发起新请求复验。将需要人工核对的事项交当前验收流程，发布操作沿用已有授权。

## 内置规则维护

扫描器使用 Node.js 标准库。规则、源码过滤、XML／二进制 plist 解析和商店元数据检查分别维护在同一[扫描目录](../scripts/app-store-preflight)。调整规则后按[规则来源说明](../assets/app-store-preflight/NOTICE.md)维护来源记录，复验扫描发现和报告回填。
