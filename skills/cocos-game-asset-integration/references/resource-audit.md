# Creator 资源决策与审计合同

执行顺序和场景取舍见[资源管理规范](../../app-stack-cocos/references/resource-policy.md)。仅在 Cocos Creator 工作项使用下面的合同。普通静态素材不建动态清单，保留原项目合理的分类目录。优先通过[编辑器绑定协议](../../cocos-domain-contracts/references/cocos-mcp-protocol.md)保存并回读。

## 规划和冻结

有动态入口时，在导入、产出和编写调用代码前创建项目内 `docs/creator-resource-plan.json`。按相同消费脚本和生命周期分组，引用已经确认的需求或架构原文。示例的摘要占位符须换成实际原件的 64 位小写 SHA-256。文档和加载决策分开保存，不拿加载代码自证。

```json
{
  "schemaVersion": "1.0",
  "groups": [{
    "id": "chapter-entry",
    "method": "resources.load",
    "consumer": "assets/scripts/Chapter.ts",
    "serializable": false,
    "static_cost": "绑定全集会让首屏持有所有关卡的依赖",
    "need": "runtime-path",
    "reason": "运行时收到已发布关卡的本地入口路径，不能在场景中预选关卡",
    "mechanism": "仅按当前路径取一个本地入口，素材随 Prefab 静态引用",
    "basis": {
      "path": "docs/requirements.md",
      "sha256": "换为需求原件摘要",
      "quote": "运行时由活动清单指定当前关卡入口路径，离开即释放"
    },
    "load_at": "打开关卡时",
    "cache": "当前会话复用",
    "release": "离开关卡且无引用后释放",
    "failure": "显示重试并允许返回选择页",
    "entries": [{"file":"assets/resources/chapters/first.prefab","key":"chapters/first","type":"Prefab"}],
    "dependencies": ["assets/textures/first.png"]
  }]
}
```

| 机制 | need | 入口和路径约束 |
| --- | --- | --- |
| `resources.load` | `runtime-path` | 真实入口键。图片按实际子资源使用 `/spriteFrame` 或 `/texture` |
| `resources.loadDir` | `directory` | 每个入口列出同一目录键和本批加载类型，说明为何需整目录 |
| `bundle.load`、`bundle.loadDir` | `lifecycle` 或 `delivery` | 组内增加 `bundle` 及 `root`，例如 `chapter` 和 `assets/bundles/chapter`。键相对包根，实际包名、目录元数据和调用必须一致 |

消费脚本取传入实际键的调用方。普通静态依赖写在 `dependencies`，没有时写空数组。单纯用于查询或预加载的调用不能替代加载证据。涉及未知键、外部服务、特殊封装或其他动态机制时应追溯真实输入，补充可核验映射或扩展识别器后复验。

正式资源清单中只给动态入口资产增加 `"resource_loading":{"method":"resources.load","decision":"chapter-entry"}`。每个动态文件均须命中同组的实际入口，图集另需与 `creator_resource_path` 对应。图集动态导出时用 `--output-report reports/atlas.json` 将报告放在特殊目录外，预览同理。提交实施计划时，在负责模块的 `systemCoverage.modules[].designRefs` 添加决策文件的 `{path,sha256}` 及其依据引用。如果依据已是 `systemCoverage.requirementsRef`，无需重复添加。计划冻结后的变化走原返工和重新规划流程。

## 运行

独立运行 `validate_visual_manifest.mjs` 的 V3 或文件审计时显式指定 `--project-root .`，避免按清单所在文件夹猜测工程边界。在项目根运行，将 `<skills>` 换成已安装的技能根目录。审计命令只读文件，输出 JSON，不创建资源目录。可省略 `--manifest` 做全项目检查。

```sh
node "<skills>/cocos-game-asset-integration/scripts/creator-resource-audit.mjs" --project-root . --stage plan
node "<skills>/cocos-game-asset-integration/scripts/creator-resource-audit.mjs" --project-root . --stage verify --manifest docs/visual-assets.json
```

`plan` 核对输出、前置依据和已存在的生产脚本，允许未来的文件尚未导入。`verify` 复查实际文件、.meta 主资源与子资源 UUID、场景、Prefab、配置中的序列化引用及消费调用。实施计划、清单文件门和工作项通过检查均会调用同一套规则。工作项按已登记的实施路径及正式输出追踪影响，不因无关旧问题强制全项目迁移。

报告提供 `issues`、`calls`、`references`、`uses` 和实际目录文件。违规为 `violation`，缺决策为 `needs-evidence`，不确定为 `pending`。当项存在阻断问题时返回非零。只在无阻断问题时返回 0。不要删除或移动待核实文件。静态分析不能证明分支运行、需求真实性、内存收益、释放时机和失败恢复。仍需核对实际运行证据及用户确认的业务目标。
