# 候选交付与发布准备专项说明

## 候选冻结与发布核对

1. 先明确交付是检查/候选准备还是实际上线：RELEASE 默认 releaseIntent=prepare，以真实 release-preparation 材料及必需工程证据完成准备；实际发布显式使用 publish，并保留 F4、精确批准和实际 release-result。[公共收尾规则](../../app-creator-workflow/references/workflow.md#独立的发布任务)规定两类结果，准备完成不能标成已发布。
2. 阶段 8 打包前核对[清理和压缩执行记录](release-readiness.md#打包前执行记录)，两项各至少成功执行一次。冻结最终候选输入前，客户端按[内购 SDK 必要性与移除](../references/release-readiness.md#内购-sdk-必要性与移除)检查实际功能：没有内购功能时移除专用 SDK、依赖及相关接入，有功能时只保留实际所需依赖。按[项目清理任务](../../app-artifact-cleanup/references/project-cleanup.md#清理任务拆解与安排时机)核对本轮记录及实际项目内容的清理结果／保留项，确认本地续接、提交与发布去向；未知归属先核实，不为打包越权删除。再按[发布候选与证据约定](../../app-creator-workflow/references/professional-conventions.md#release-candidate-evidence)冻结源版本、依赖锁定、构建参数、内容版本与目标矩阵，保证验证绑定同一输入；后续清理改变候选输入时重建受影响产物并复验。
3. 盘点从代码与依赖、平台/渠道构建参数、环境覆盖和远程配置到最终产物的第三方参数生效链，逐项比较目标环境的批准配置并标明证据和不确定项；秘密只通过授权的安全配置通道核对。详细检查见[第三方与正式环境核对规范](../references/release-readiness.md)。
4. 汇总已有性能数据、已知瓶颈和资源情况，再提醒用户选择是否需要额外性能检查、性能优化、打包或更新图集；按[候选性能与图集决策](../references/release-readiness.md)继续，已有明确选择不重复询问。选中的性能工作遵循[性能预算、定位与优化复验](../../app-domain-toolkit/references/performance-optimization.md)，按当前候选同条件比较收益、副作用与受影响回归；性能优化本身不自动授权图集生成或图片改写。
5. 完成提醒后记录每项已选择、明确不做或待决定：已有明确答复时据此冻结最终输入；未答复时保留当前输入，仍按现有授权构建候选并执行必需验证，只暂停依赖未决选择的额外检查或改动。按[发布候选与证据约定](../../app-creator-workflow/references/professional-conventions.md#release-candidate-evidence)保存实际命令、工具版本、候选位置、输出校验值、警告和构建日志，不把本地开发服务当成发行包。
6. 验证干净安装、首次启动、核心流程、断网/异常恢复与目标尺寸/包体限制；仅在明确要求兼容/迁移时验证对应升级路径，平台差异分别记录结果。
   面向已选商店或游戏平台交付时，按[商店文案与展示素材制作](../references/store-marketing-assets.md#任务安排与完成条件)核对后台字段和槽位，准备可填写文案及所需封面、截图和宣传视频。正式采集绑定稳定版本，成品画面由用户人工确认。仅检查既有候选时核对有效材料与缺口。
   TapTap 候选同时按[发布准备专项](../references/taptap-release-preparation.md)完成当期字段与资质盘点、实际内容填写稿、适用材料及候选一致性核查，将必填缺口、后台审核状态和人工待确认项写入已有发布材料。
7. 为当前候选记录可恢复的备份和恢复步骤；仅当用户明确要求升级兼容或迁移时，才制定受支持版本范围、迁移、回滚及兼容窗口。不可逆或需外部写入时标记阻断并等待相应授权。
8. 在已有发布材料中汇总当前范围的结果、候选位置、验证及恢复入口；检查任务可直接交付检查结论，不因清单名称生成空的发布说明或矩阵。实际候选与发布的合同材料仍须齐备，按[发布候选与证据约定](../../app-creator-workflow/references/professional-conventions.md#release-candidate-evidence)区分准备与实际上线。
