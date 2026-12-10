# 供应商生成回执

V4 付费任务选择的实际供应商支持任务查询时，用工坊 MCP 的 `generation_receipt` 保存恢复所需身份。工具只保存标识与摘要，调用者负责已经授权的实际提交、查询和下载。生成候选继续按原 V4 流程回填和审阅。

所有调用使用相同的项目绝对路径 `projectPath`、项目相对 `workItemPath`、`assetId`、当前候选 `candidateId`、非秘密的 `provider` 与 `configVersion`，以及冻结输入文件的相对路径 `inputPath` 和其 SHA-256 `inputSha256`。优先引用冻结的生成依据文件，使文件覆盖模型版本、提示词或其修订身份、真实参考文件的版本与摘要，以及会改变内容或成本的参数。仅引用单张参考图不能覆盖提示词或其他参数的变化。回执只记录文件路径和摘要，密钥由现有安全来源管理。每次调用按这些身份读取同一回执。

1. 工作项在 V4 实施中时，付费提交前调用 `action: "start"`。只有返回 `next: "submit"` 的调用执行一次已获授权的供应商提交。返回 `unknown` 时先核实供应商是否接单。建立新候选表示用户或项目明确决定重新生成。已有回执按当前身份继续查询和恢复。
2. 收到供应商任务标识后立即调用 `action: "task"` 并传 `taskId`。再次读取或启动返回 `query`，按已选供应商的实际工具查询该任务。以 Meshy 为例，可查看当前连接的 `get_task` 工具定义后按实际参数查询。
3. 确认供应商结果可取回后，调用 `action: "result"` 并提供非秘密 `resultId`。若结果没有单独 ID，可复用已确认的任务 ID。再次读取返回 `fetch`，继续通过实际工具下载。
4. 取得项目内实际产物后，计算 SHA-256 并调用 `action: "artifact"`，传入 `artifactPath` 和 `artifactSha256`。再次读取时回读摘要，通过才返回 `completed`。`inspect` 用于查看当前建议动作。

重启、断网或保存失败后复用同一身份。任务 ID 无法取得且提交结果未知时，保留 `unknown` 并检查供应商侧记录。上游输入内容、供应商或配置版本发生变化时，应创建新候选后发起新任务。ID 字段使用短的字母、数字、点、横线和下划线，不能包含凭据或 URL。供应商无法查询任务、取回结果或提供本地产物时，如实记录未验证。

回执是执行恢复记录。它不替代已选路线、正式资产回填、模型检查或用户审阅。方法参考 [OhMyGame 的生成回执](https://github.com/WhiteTowerAI/ohmygame/blob/12f7e671c7db48ec2e55f2d1d1e81435d21e82ed/src/daemon/media-task-journal.ts)。

## CG 镜头单预检

开场、过场或宣传 CG 的实际交付选择付费视频生成时，先准备项目内 UTF-8 JSON。时间一律用整数毫秒，每镜头的末端取下一镜头的起点，末镜头到总时长。

```json
{
  "schemaVersion": "cg-shot-list-v1",
  "durationMs": 5000,
  "speakers": ["guide"],
  "references": [
    {"id": "gate", "path": "assets/gate.png", "sha256": "填写实际的 64 位十六进制 SHA-256"}
  ],
  "shots": [
    {"id": "approach", "startMs": 0, "description": "推进到入口", "referenceIds": ["gate"]},
    {"id": "open", "startMs": 2800, "description": "入口打开", "dialogue": [{"speakerId": "guide", "text": "出发。"}]}
  ]
}
```

将对应的提示词和影响内容或成本的制作参数写入同一冻结文件。可先在本机运行预检，取回文件本身的摘要和镜头数量。

```sh
node .agents/skills/app-workflow-control/scripts/runtime/cg-shot-list.mjs --repo /absolute/path/to/project --input assets/opening.json
```

V4 付费回执的 `inputPath` 使用同一镜头单，`inputSha256` 使用预检摘要，所有 `generation_receipt` 调用保持 `inputKind: "cg-shot-list"`。首次 `start` 会再核对时间顺序、引用、台词和实际参考文件摘要，通过后才分配提交资格。参考文件变化时重新冻结。已提交任务按原镜头单恢复查单或下载。其他场景可单独调用预检命令。在源码仓库调用时将 `.agents/skills/` 换成 `skills/`。

供应商的模型、格式和生成限制按该路线的实际合同校验。镜头单预检覆盖时间和文件引用，实际成片由用户审阅。参考 [GameFactory-3A 的镜头单校验器](https://github.com/OpenDCAI/GameFactory-3A/blob/4dbb8d63ff49c83c2a4534813a8cacff24578543/agent_skills/asset_qa/cg_video/game-cg-director/scripts/validate_output.py)。
