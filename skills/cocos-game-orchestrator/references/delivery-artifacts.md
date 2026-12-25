# 项目交付物规范

公共 Work Item、实施结果、真实证据、拷问、人工确认、受保护动作和 Git 验证规则统一见[当前公共专业执行规范](../../app-creator-workflow/references/professional-execution.md)。下文只保留本技术栈的产物路径与领域工件职责。
## 产物落盘

目录与流转按[产物存放与证据边界](../../cocos-game-architecture/references/artifact-storage.md)执行：未送审候选和中间文件使用 `output/candidates/`、`output/intermediate/`；已确认非运行成果使用 `docs/confirmed/<owner>/<artifact-id>/<version>/`；源输入和正式资源分别使用 `assets-source/<owner>/`、Creator `assets/` 内已声明的所有权目录。领域审阅与验证文件放根级 `evidence/<workItemId>/reviews/`、`evidence/<workItemId>/validation/`；机器记录保持 `.workflow-control/` 的实际布局。根级 evidence 不是机器 evidenceRoot；受 evidenceRoot 约束的 Manifest、files[]、outputFile 仍写入控制根，领域清单通过自身允许的引用关联外部文件。

> 通用工作流步骤见[完整规范](../../app-domain-toolkit/references/reference-orchestration-delivery-artifacts.md#产物落盘)。

游戏资源在记录 V2 `accepted` 前安装到计划中的正式路径，经 AssetDB 导入核验 UUID、所需子资源和 `.meta`，更新尚未冻结的生产/归一化记录并重验实际文件；安装到通过之间不得进入正式场景消费、构建或发布。Creator 的目录导入或构建排除必须按实际版本和构建配置验证，不能仅靠命名隐藏候选。通过后冻结路径，返修用新版本，不覆盖仍被有效确认引用的资源，也不在通过后再搬迁文件。

## 最小入库范围

工程验收后由控制器按[最小 Git 提交集](../../cocos-domain-contracts/references/minimal-git.md)自动提交本批工程代码、正式资源和必要配置及测试。工作流记录、审阅材料、文档和证据暂不提交，仍须在本地完整保留其依赖和原始引用。下表仅说明工件职责，不要求全部创建或入库。正式资源和对应的 `.meta` 一起登记。

## 领域工件

| 文件 | 领域权威内容 |
| --- | --- |
| `docs/project-profile.yaml` | 项目身份、渠道和约束 |
| `docs/GDD.md` | 已批准需求、完整功能/场景清单、范围、玩法、验收与端到端追踪；分开内部规则与[玩家可见表达](../../cocos-game-ui-layout/references/game-copy.md#工作流接入)，供生成与界面实现共用 |
| `docs/visual-baseline.md` | 不可变冻结全局视觉规则正文；完整文件 SHA-256 形成风格指纹 |
| `docs/visual-design.md` | 可追加的方向探索、基线索引与 V2–V4 阶段证据，不参与风格指纹 |
| `docs/TDD.md` | 模块、公共基础、场景依赖/实施序列、分项完成事实、能力、平台和服务边界 |
| `docs/balance.md` | 数值模型与验证 |
| `docs/game-feel.md`（按需） | 当前任务需要独立记录动态反馈意图、事件语义或组合规则时使用；也可复用 GDD/视觉设计文档，不是默认工件或机器必需字段，参考[汁水感设计指南](../../cocos-game-juice/references/design-guide.md) |
| `docs/asset-license-register.md` | 资源/音频来源、授权与发布资格 |
| `docs/visual-assets.json` | 含场景或 shared 归属的视觉资源机器清单，不驱动全局状态 |
| `assets-source/<owner>/<asset-id>/<version>/`（3D 建模按需） | 可编辑 `.blend` 及依赖、模型配方和[模型交接](../../app-stack-cocos/references/model-handoff.md)；正式模型/材质与资源级 Prefab 位于规划的 Creator `assets/` 目录，Blender 自检、导出回读、Creator 导入与用户显示结果分别作为实际证据引用 |
| `docs/confirmed/scenes/<scene-id>/<artifact-id>/<version>/`（显示层使用 `display-layers/<displayLayerId>`） | 同批 `layout.png`、`layout-nodes.json`、`layout-decision.json`、`generation-result.json`，在工坊布局卡片中审阅同批 PNG；在展示前固定引用路径，卡片及证据规则见[布局卡片与工件](../../cocos-game-ui-layout/references/layout-review-artifacts.md) |
| `docs/qa-plan.md` | 测试策略，不得自填通过状态 |
| `docs/platform-matrix.md` | 分层平台证据；不自动触发真机 |
| `docs/release-checklist.md` | 独立发布工作项的候选清单，不是发布授权 |


## 留痕

公共状态、返工、证据和人工作业记录只按[当前公共专业执行规范](../../app-creator-workflow/references/professional-execution.md)处理。清单中的领域工件仅按实际需要创建；被引用的实际资源、规格、结果和证据必须保留完整依赖。除工程验收触发的本地提交外，未经明确请求不另行提交或推送 Git，也不自动回滚、合并、发布或清理共享工作区。
