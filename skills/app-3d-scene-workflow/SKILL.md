---
name: app-3d-scene-workflow
description: "指导 3D 场景布局、灰模验证、建模与材质、引擎装配和光影环境渲染，适用于搭景、首件贯通与续作。"
---

# 正式三维场景搭建与验证

按岗位选读[三维关卡设计师](references/roles/level_designer_3d.md)。

讲解时用一个场景说明各步操作、理由与完成条件。执行或续作时复用已有成果，保留待确认项。独立道具走[建模](../app-3d-modeling/SKILL.md)，上色走[材质与贴图](../app-3d-texturing/SKILL.md)。纯概念问答直接回答。

第 5 阶段按当前 V 阶段选读，结果记回原工作项及实施包。

<a id="stage-v1"></a>

## V1 正式布局与空间风险

按[关卡装配方案](../app-domain-toolkit/references/level-assembly.md#v1-plan)确定正式入口、代表关卡、共用与独有部件。闯关游戏只搭首关，全部必要场景通过 V4 人工验收并归档后再扩关。沿[内容制作方式](../app-domain-toolkit/references/level-assembly.md#authoring-route)用现有编辑器制作空间及连接点。多关共用房间时配置按锚点引用机关或出生点，跨场景标明出入口与返回条件。

确定玩家入口、目标、途中必须看见或操作的对象。布局表约定单位、坐标轴、原点和地面高度。固定部件记录位置、尺寸、朝向及枢轴，程序化内容记录生成边界、组合限制和可玩性条件。为门槛、拼接端和交互点保留锚点，写清主相机和实际通行净宽。

按[关卡技能](references/task-details.md#场景交接与续作)推演视线、空间和挑战。用出生朝向、通路和明暗做[无文字引导](../app-domain-toolkit/references/ui-game-copy.md#表达选择)，如让拉杆和受控闸门同时入镜。

在空间规格 `environment` 冻结[灯光、阴影与天空目标](../app-workflow-control/references/environment-rendering.md#v1)及主目标画质档位的帧预算。

按[可玩灰盒与空间验证](../app-domain-toolkit/references/game-design-exploration.md#implementation-routes)分析路线和交互，按[完整灰盒清单](../app-workflow-control/references/game-graybox.md)与其他模块接通首版全部适用机制和跨区路径，集成后从正常入口逐项测试并实跑。灰盒按实际操作、碰撞和玩家视野定尺度与路线，直接用基础体块试错，不依赖概念图或机位设计稿。工坊确认试玩或明确同意跳过后再进 V2。另按风险验证空间，低风险可免额外灰模，中风险用局部灰模或验证关键组件，高风险在引擎运行分区或完整灰模。技术记录不代替用户确认。保留有效结构、接口和逻辑。

核对工程路径，复用编辑器并保护未保存编辑。补齐人物尺度、碰撞和目标相机，以世界包围盒量净距。用真实输入验证移动、镜头、阻挡与恢复。静态胶囊只证明比例。交接空间规格和实测结果，沿用单次审查和人工空间确认。

由数据摆放的旋转部件或坡地组合有穿插、悬空风险时，按[占地与地面接触](../app-domain-toolkit/references/level-assembly.md#placement-check)复用正式实例和地面测量。V3 用同一方法复验受影响的变式。

<a id="stage-v2"></a>

## V2 设计与生产

三维显示物体增改先出[世界机位设计稿](../app-workflow-control/references/world3d-scenes.md#world-camera-designs)，覆盖本轮范围，V2 确认后再制作。低风险和原生构件也适用。HUD 独立分组，不能代替世界稿。

将[六项环境方案与降级策略](../app-workflow-control/references/environment-rendering.md#v2)写入生产分组文件的 `environmentPlan`。模型专用合同用 `LAYOUT` 模型规格。

### 拆分资产并选定制作路线

先按冻结的[装配方案及交接](../app-domain-toolkit/references/level-assembly.md#group-handoff)列出唯一部件、已可复用资源及本批缺口，再对照正式空间和 V2 方向细化模型及接口。后续各关按自身方案放置同一部件。

从确认的空间与设计逐件或按组团区分可复用资产、当前栈原生资产和新制外部网格，并列出交互部件与实际消费者。逐件交接单位、尺寸、原点、接口、碰撞、材质槽与预算。重复件指定模板，活动部件指定转轴。对新制外部网格按[模型来源与交接](../app-3d-modeling/SKILL.md#模型来源与交接)沿用用户已选路线；尚未选择时集中提供 Meshy 生成和 Blender MCP 直接建模的推荐与影响，取得用户答复。把选择、适用资产及决定来源写入本批 V2 模型规格和实施包。按风险选能暴露遮挡、拼接或材质问题的代表件，冻结规格后在 V2 制作。

采用 Meshy 制作的游戏资产可按[3D 游戏资产预设](../app-3d-modeling/references/meshy-game-asset-preset.md)确定起始面数、贴图尺寸与首件验收范围，并在现有 V2 规格中登记实际值。


### 制作、试接与扩批

1. **整理主体拆解。** 按[建模技能](../app-3d-modeling/SKILL.md#模型来源与交接)交接部件、来源、[建模参考图](../app-3d-modeling/SKILL.md#建模参考图)和装配关系。
2. **按清单制作并回装。** Blender 按部件编号组织可编辑对象，Meshy 按授权和分件范围生成游戏低模并保留原始网格。按[网格检查与修整流程](../app-3d-modeling/SKILL.md#meshy-生成与优化)在 Blender 整理拓扑、展开 UV 并导出。Meshy 原始低模和 Blender 导出低模分别用[第一、第二张工坊审阅卡](../app-workflow-control/references/stage5-review-cards.md#meshy-production-reviews)，逐步确认再继续。提供无贴图视图供用户检查缺件、异常凸起和轮廓等造型问题。导出后回读实际顶点数、三角面数、尺寸和轴向。
3. **按风险试接。** 在目标引擎的约定位置试装无贴图网格或基础材质版，保留锚点、碰撞和交互。与人物或相邻实例比较；拼接件连续摆几段并检查收尾柱。高风险批次先复测首件影响的路径和接口，修复并通过后再扩批。
4. **完成材质。** 沿用实际网格版本，按[贴图制作路线](../app-3d-texturing/SKILL.md#贴图制作路线)交接 UV、材质槽和纹理。

<a id="stage-v3"></a>

## V3 正式装配与路线回归

在既有 V3 验收中按[首关与变式](../app-domain-toolkit/references/level-assembly.md#production-runtime)验证正式装配入口及可复用部件。修改连接点时保存并重开场景，用正式入口加载关联配置，核对落点、朝向、碰撞和返回路径。扩关时复用适用证据并重验变化的路径。

按空间规格的锚点在正式宿主布置资产、灯光与装饰，替换适用的灰模占位。保存后回读场景、实例、材质、碰撞及交互引用，再用原相机沿 V1 的路线检查往返、遮挡、阻挡和适用的邻区衔接。

用 `module-runtime` 的 `environmentRef` 绑定[环境配置、机位与性能实测](../app-workflow-control/references/environment-rendering.md#v3)，模型专用合同用 `formalRun.environmentRef`。密度或预算变化时按需加测内存或加载。游戏视角与必要近景由用户确认，分别记录实测、人工结论和未验证范围。

<a id="stage-v4"></a>

## V4 审阅与定稿

交付正式场景、体验路径、已知限制及[代表机位截图与人工核验要点](../app-workflow-control/references/environment-rendering.md#v4)。按反馈分组调整，复验受影响的镜头、路线、交互和世界组合后重新提交。

## 与项目工作流配合

按[场景交接与续作](references/task-details.md#场景交接与续作)确定唯一场景写入者，核对[三维场景合同](../app-workflow-control/references/world3d-scenes.md)、资产版本和接手点。上传、付费、真机和发布需明确授权。
