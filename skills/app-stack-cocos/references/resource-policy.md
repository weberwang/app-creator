# Cocos Creator 资源管理规范

本文件是新建、续作和迁移 Creator 工程时选择加载方式、目录及验收依据的唯一规范。任务涉及资源时，在设计、派工、生成代码或选择导入目标前先读本页。字段、命令和工作项接线见[资源审计合同](../../cocos-game-asset-integration/references/resource-audit.md)，实际编辑器操作见[Creator MCP 协议](../../cocos-domain-contracts/references/cocos-mcp-protocol.md)。

## 先定消费者与加载方式，再定目录

1. 先看谁持有资源、何时进入和退出。在 Scene、Prefab、Component 上直接序列化引用，随所属对象的依赖加载。
2. 需要代码访问、实例化或切换时，优先暴露 `@property` 资源属性、数组或资源配置组件。
3. 多处选择同一组资源时，使用含序列化引用的配置资产或资源集合，把业务 ID 映射到已绑定的资源。
4. 静态持有会造成不合理的首包、内存峰值或常驻成本，或内容有独立分包和生命周期时，评估 Asset Bundle。核对实际 Bundle 配置、边界、键与加载、释放责任。不得为规避目录约束改用 Bundle 或其他动态加载机制。
5. 本地内容确实必须运行时按路径寻址，且前述方式不适用，才考虑 `resources.load`。只有需要同一目录的一批内容时才用 `resources.loadDir`，收窄目录和类型，核对实际批次。

优先级用于比较合理成本。不要让常驻节点持有所有关卡，也不要为了方便 AI 生成代码、统一管理、便于扩展或省去编辑器绑定而引入字符串路径或通用 ResourceManager。已有 `resources`、配置驱动、按 ID 查找或“运行时需要”均不足以支持动态加载。不得先定目录，再补调用或声明。

## 场景决策表

| 使用场景 | 默认实现方式 |
| --- | --- |
| 场景背景图片 | Sprite 静态引用 |
| 按钮、面板、装饰图片 | Prefab 或 Scene 静态引用 |
| 固定字体 | Label 或组件属性引用 |
| 固定背景音乐 | AudioClip 属性引用 |
| 固定音效 | AudioClip 属性或数组引用 |
| 固定弹窗 | Prefab 属性引用后 instantiate |
| 子弹、敌人、道具 | Prefab 属性或资源配置引用 |
| 有限数量的角色头像 | SpriteFrame 数组或配置引用 |
| 有限数量的状态切换图片 | SpriteFrame 属性或数组引用 |
| 固定动画 | AnimationClip 序列化引用 |
| Spine 角色 | SkeletonData 属性或配置引用 |
| 固定 JSON 配置 | JsonAsset 属性引用 |
| 大规模按需加载内容 | 根据生命周期评估 Asset Bundle |
| 独立关卡资源 | 场景依赖或 Asset Bundle |
| 必须按运行时路径寻址的本地资源 | resources.load |
| 明确需要按目录批量加载的资源 | resources.loadDir |

运行时使用或播放资源、实例化已引用的 Prefab、切换已绑定的帧都无需再加载文件。按 ID 选择只决定用哪一项。按路径加载还要有真实的加载入口。入口 Prefab 引用的图标、材质、音效等仍是静态依赖，除非另有独立的动态消费者。

## 实现示例

背景直接在 Sprite 绑定 SpriteFrame。下例的按钮事件接在已有组件上，弹窗挂到已规划的宿主。示例采用从零连续的头像 ID，稀疏 ID 由配置映射到资源项。Inspector 中逐项绑定并保存，缺项按项目错误策略处理。

```ts
import { _decorator, AudioClip, AudioSource, Component, instantiate, JsonAsset, Node, Prefab, Sprite, SpriteFrame } from 'cc';
const { ccclass, property } = _decorator;

/** 本场景持有的固定资源，随场景退出清理。 */
@ccclass('ProfilePanel')
export class ProfilePanel extends Component {
  @property(Sprite) portrait!: Sprite;
  @property([SpriteFrame]) avatars: SpriteFrame[] = [];
  @property(JsonAsset) settings!: JsonAsset;
  @property(Prefab) popup!: Prefab;
  @property(Node) popupLayer!: Node;
  @property(AudioSource) audio!: AudioSource;
  @property(AudioClip) click!: AudioClip;

  /** 从已绑定的配置读取默认头像，只在本地集合中选帧。 */
  showAvatar(id?: number): boolean {
    const key = id ?? this.settings.json?.defaultAvatarId;
    if (typeof key !== 'number' || !Number.isInteger(key)) return false;
    const frame = this.avatars[key];
    if (!frame) return false;
    this.portrait.spriteFrame = frame;
    return true;
  }

  /** 由弹窗宿主管理实例的关闭和销毁。 */
  openPopup(): void {
    this.audio.playOneShot(this.click);
    this.popupLayer.addChild(instantiate(this.popup));
  }
}
```

## 规划和派工

- 需求与架构阶段标明消费者、内容规模、切换方式、首包和驻留约束。普通静态资源在现有任务包或资源清单写明所有者、绑定位置和输出即可，无需逐项决策表。
- 采用动态加载前，按[审计合同](../../cocos-game-asset-integration/references/resource-audit.md)在 `docs/creator-resource-plan.json` 记录决策。消费者和生命周期相同的资源可按组记录。明确实际消费者、能否序列化、静态方案的加载和内存成本、必须动态加载的业务依据、为何选该机制、入口代码与键及类型、加载时机与缓存、释放和失败处理、入口文件和静态依赖。用真实需求或测量作依据，不能只写方法名。
- 任务拆分时把同一决策编号、资源身份、消费者、目标、绑定和验收责任交给制作、导入、代码与编辑器执行者。动态入口按合同关联 `resource_loading.method` 与 `decision`。生产输出、图集键、加载代码本身都不能证明动态加载必要。变更机制需先复查需求和成本，再同步方案、清单和实现。
- 初始化或迭代若获准编写项目 `AGENTS.md`，写明“涉及 Creator 资源，先从实际技能根读 `app-stack-cocos/references/resource-policy.md`。默认编辑器序列化引用和普通目录。动态入口先决策，再导入并核查真实消费者。”保留其他项目约束，不为本规范单独创建或覆盖该文件。

## 生产、导入与迁移

1. 先按消费者分类，按需在 `assets/` 使用 `scenes/`、`scripts/`、`prefabs/`、`textures/{ui,characters,environments}/`、`animations/`、`audio/{music,sfx}/`、`fonts/`、`materials/`、`spine/`、`data/` 或功能域。已有合理结构继续使用，不强制重排或创建空目录。默认不创建 `assets/resources/` 或 `assets/bundles/`。
2. 仅为已论证的路径入口使用 `assets/resources/`，仅为分包需求配置对应 Bundle 目录。动态入口的静态依赖仍放普通目录。禁止把 `assets/resources/` 当成资产总目录或生成器、转换器、批量导入器的统一输出根。旧项目即使混用，新资源仍独立判断。
3. 迁移时保留合理静态关系，将源工程路径、GUID、配置 ID 映射到实际 Creator 资产与消费者，禁止直接转成 `resources` 路径。动态本地键相对 `assets/resources/`，无扩展名、使用正斜杠并保留大小写。区分文件键与子资源键，例如已导入的图片可能以 `icons/a/spriteFrame` 获取帧，须按目标版本和 AssetDB 回读确认。
4. 由单个写入者按 [MCP 协议](../../cocos-domain-contracts/references/cocos-mcp-protocol.md)完成导入，回读 UUID、真实类型及 SpriteFrame 等子资源。绑定组件属性、数组各项和 Prefab 引用，保存并重开 Scene/Prefab，逐项对照实际消费者、UUID、类型与顺序。缺能力先补齐或报告阻塞，不猜 UUID、不手改序列化文件、不静默退回动态加载。
5. 迁移已有资源前查全静态与动态消费者，授权范围内经 AssetDB 移动并保留身份，同步受影响的键与清单，复读主资源、子资源和所有受影响引用，检查丢失绑定及重入。来源不明不得擅自移动或删除。

## 验证与验收

按[审计命令与控制器合同](../../cocos-game-asset-integration/references/resource-audit.md)在生产前运行 `plan`，绑定和代码完成后运行 `verify`。质量审核、评分和发布复核同版结果，检查决策、正式清单、实际文件、生成导入脚本、加载代码和编辑器回读能否互证。核查新增动态调用是否仅用于迁就路径。覆盖失败、切场后回调、重入、缓存与释放，必要时检查包体、内存与打包依赖。不能用数量、占比或统一上限判断合规。

- 确认违规阻止对应工作项通过。缺必要性依据时补充证据或改为合适的静态方案后复验。
- 动态拼接、封装、外部配置、条件分支或缺少编辑器证据导致静态分析无法确定时，标为待核实，保留原文件。回读映射和绑定，追踪真实加载、类型及生命周期，未核实不得放行。
- 同时具有静态和动态消费者时独立审查动态依据和成本。不能仅凭静态引用或一次加载命中下结论。业务必要性、成本取舍和未覆盖的运行路径须结合实际证据人工判断。视觉显示由用户验收，真机及外部写入须另获授权。
