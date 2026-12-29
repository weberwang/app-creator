# 资源加载与序列帧交接

在 V2 正式资源导入交接、V3 消费者接入或资源路径/动画变更时读取。沿用资源总表、Implementation Package 和 Evidence Manifest，不新增阶段、确认账本或动画生产岗位。

## 加载方式与实际路径

`docs/asset-register.yaml` 仍是唯一总表。正式 `IMPORTED`/`VALIDATED` 条目在 `loading` 声明实际方式；一般 `address` 继续表示项目定位约定，不能证明动态加载已配置。

| loading.mode | 声明与实际核对 |
| --- | --- |
| SERIALIZED | 使用序列化引用，不声明 key，资源不能因方便被放入 Resources。具体消费者引用仍按装配合同回读。 |
| RESOURCES | 仅用于按路径动态加载。每个文件路径恰好经过一层 `Resources/`。项目可有多个这样的目录，所有目录共用键空间，同一键只允许一个主资源。 |
| ADDRESSABLES | 声明显式 key，读取项目现有 Addressables entry 的地址和分组；没有包、配置或 entry 时不得认定通过，不自动安装或配置。 |

例如启动代码按键读取 `Assets/Game/Resources/Bootstrap/Defaults.json`，总表写 `"loading": {"mode":"RESOURCES","key":"Bootstrap/Defaults"}`，调用 `Resources.Load<TextAsset>("Bootstrap/Defaults")`。按 [Unity 加载 API](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/Resources.Load.html)使用正斜杠，省略根目录和扩展名。运行时查询不区分大小写，登记与回读仍须保留文件的实际大小写。另一目录下的 `Assets/DLC/Resources/bootstrap/defaults.bytes` 也会造成键冲突。禁止嵌套 `Resources` 或依靠类型差异规避项目的唯一键检查。

固定场景中的 Prefab 放在 `Assets/Prefabs/`，仅由其引用的材质、贴图等留在 `Assets/Art/Runtime/` 等普通目录。按 [Unity Resources 构建规则](https://docs.unity3d.com/6000.0/Documentation/Manual/LoadingResourcesatRuntime.html)，运行时 Resources 中未引用的资产也会进入 Player。仅在确有按键加载需求时创建该目录，不放候选稿、测试文件、生成报告或整套关卡资源。需要独立下载或内容更新时评估现有分包方案，避免同一资产在 Resources 和分包内重复交付。

移动、重命名、改加载方式时由资源所有者经 AssetDatabase 操作，保留真实 GUID，同步总表、动态键和所有消费者。检查器只读，不自动搬目录。导入后核对 `resourcesKey`、`resourcesMatches` 中唯一匹配的路径和 GUID。运行时验证类型、缺键返回空值的处理、场景退出后的引用清理及重入，按实际构建报告核对包体。

总表仍可按 YAML 维护；文件 CLI 只读取 JSON。使用现有项目工具导出总表当前内容的 JSON 执行快照，或以 JSON 语法维护该 YAML 文件；快照不得作为另一份长期总表，不手抄部分字段替代当前来源。

## 序列帧合同

从已确认的原始序列制作紧凑图集时，可用 [V2 帧动画调试器](../../app-domain-toolkit/references/frame-atlas-editor.md)导出 Unity 预设，再用随包的编辑器导入器生成下述原生资产。导入后仍按本节记录和读回实际身份。

视觉资产生产者交付[序列帧合同模板](../templates/frame-animation-handoff.json)，按实际动作独立声明 FPS、时长、循环、帧序与停留时间，不要求动作等长。每个实际关键帧记录时间、正式路径、GUID、字符串 localId、归一化 Pivot 和 PPU。同图集多个 Sprite 共用 GUID，必须同时使用 localId，不能只凭文件名或 GUID 判断帧身份。

模板中的路径、GUID 和 localId 均为格式示例，必须替换为当前正式资源的实际身份，不可作为验收事实。

Pivot 使用 `Sprite.pivot / Sprite.rect.size` 的比例，允许画外枢轴；不将源像素 Pivot 与归一化坐标混用。时间严格递增，首帧为零，关键帧在声明的 FPS 网格内且不超过实际 Clip 时长；合法停帧不自动补图或改速。

合同绑定正式独立 `.anim` 主资产的路径/GUID/localId、`m_Sprite` 曲线的 bindingPath 与 SpriteRenderer/Image 类型，以及真实 Prefab 上的 Animancer Pro 播放组件。帧率和时长必须为正值；不遍历任意自定义资产容器加载 Clip 子资产。可选 SpriteAtlas 核对实际身份和每帧 CanBindTo；这只能证明可绑定成员，不表示平台图集打包或播放表现已验收。工具不接管抽帧、动画制作，也不扩展 2D 骨骼 TA 的岗位职责。

计划的 `consumer.componentType` 和检查请求的 `consumerComponent` 均填写 `NamedAnimancerComponent`。按 [Animancer Pro 播放规范](../../app-stack-unity/references/engineering.md#unity-animation-playback) 核对同节点 Animator、空 Controller 和 Animations 内真实的非 Legacy Clip 引用。检查器直接读取 Prefab 资产层级，不实例化 Prefab 内容，以免触发用户脚本的编辑器生命周期；实际播放仍在既有 V3 验收中验证。

## 真实读回与同源校验

按[读回请求模板](../templates/resource-handoff-inspection.json)填入本次总表正式条目和动画，编译后调用 Toolkit：

```powershell
node .\.agents\skills\unity-development-workflow\scripts\workflow-files.mjs compile-json --project-root . --kind resource-handoff-inspection --source docs/resource-inspection.json --output Artifacts/Jobs/resource-inspection-1.json
unity command uwt_inspect_resource_handoff --caller plugin --skill unity-cli --project-path <当前工程> --job_path Artifacts/Jobs/resource-inspection-1.json
```

执行前检查可复用 Editor，使用实际目标工程。通用编译命令只封装 JSON；请求字段按[Schema](../schemas/resource-handoff-inspection.schema.json)准备，实际事实由 Editor 读取。报告输出使用当前工作项 evidenceRoot 下的新文件名，禁止覆盖已有报告。

采集器从 AssetDatabase 读取实际路径/GUID、项目全局 Resources 同 key 主资产、已有 Addressables 配置、Clip 的帧率/时长/循环和指定 Sprite 曲线、每帧 Sprite 身份/Pivot/PPU，以及 Prefab 实际引用与绑定。缺失资产、空曲线、未接入 Clip 或绑定不成立时不得当作有效交接；不能把预期数据复制成读回报告。

```powershell
node .\.agents\skills\unity-development-workflow\scripts\workflow-files.mjs resource-loading-check --project-root . --register Artifacts/Jobs/asset-register-current.json --source .workflow-control/evidence/WI-ASSET/resource-readback-1.json
node .\.agents\skills\unity-development-workflow\scripts\workflow-files.mjs frame-animation-check --project-root . --plan docs/frame-animation.json --source .workflow-control/evidence/WI-ASSET/resource-readback-1.json
```

显式运行文件工具，读取传入的登记或帧动画合同与资源报告，核对输入中声明的覆盖、来源元数据、身份与加载键、Clip 和消费者关系。报告 `FAIL`、缺失、未知或重复条目均不能被静态 `PASS` 覆盖；工具不能证明报告确由 Unity 采集，执行者须核实来源。数值误差仅处理实际 float 序列化，不是视觉容差。

## 融入现有交接

涉及本项交接的实施包绑定：

```json
{
  "resourceHandoff": {
    "assetRegisterRef": {"path": "Artifacts/Jobs/asset-register-current.json"},
    "frameAnimationPlanRef": {"path": "docs/frame-animation.json"}
  }
}
```

两项按需至少声明一项；没有序列帧的工作不虚构动画合同。Unity 原生证据可用 `resourceHandoffInspectionRef: {path}` 引用当前 evidenceRoot 中的报告；执行者应核对 taskId 对应当前 Work Item、outputPath 与实际路径一致，并显式运行上述适用的文件检查命令、保留结果。公共 Evidence Manifest 不提供该字段，公共控制器 `check/status/run` 和状态迁移目前不会自动读取并验证这条原生资源交接链；原生引用字段形状通过也不能证明实际报告已检查。无资源交接的工作项不扩大范围。

V2 核对正式导入与资源事实，V3 再核对正式消费者及运行表现。失败按实际所有权修复并重新读回，不自动退回 V2 或改写历史确认；公共控制器对受影响的冻结目标和确认引用仍按合同核对实际路径与归属。工具夹具与工程通过不能替代正式游戏播放、独立 QA 或用户对显示效果的人工验收。
