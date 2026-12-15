# 汁水参数工作台

从技能目录打开[离线调参面板](../assets/feedback-tuner.html)。把当前效果放入 A，复制或导入同一份预设到 B，首次只改一个变量。用相同输入比较，先单次再连发。先判断是否更容易看出接触位置、方向和结果，再由用户确认力度和舒适度。离线面板只用于示意，不控制项目进程或实际设备。

## 预设与交接

用户只需调整一个现有参数时直接用项目调试工具。需要交换预设时导出单个槽位并保留原版。以下命令从已安装的 `app-feedback` 目录运行，替换为实际文件。

```powershell
node scripts/validate-feedback.mjs templates/feedback-profile.json
node scripts/validate-feedback.mjs templates/feedback-profile.json templates/feedback-event.json templates/feedback-timeline.json
```

[预设](../templates/feedback-profile.json)记录名称、事件、相对等级、通道开关及参数。参数使用毫秒、逻辑像素、赫兹、逻辑像素每秒和倍率。音量、触觉为归一化控制值。对象缩放相对原始外观，音高相对原音，连击倍率不参与业务计算。范围只适用于这个工具；项目原有单位和上限由接入层转换。

按需用[事件](../templates/feedback-event.json)描述事件所有者、触发、锚点、表现时钟、并发、取消和无障碍回退。`overlap` 选择 merge 合并、replace 替换、ignore 忽略或 parallel 并行。[时间轴](../templates/feedback-timeline.json)按一次确认事件的相对毫秒列出每个已开启通道的起点和持续时间。改变开关、停顿、震动衰减或粒子寿命后，同步修改时间轴与结束时间。多段曲线保留在引擎内部。工具退出 0 表示结构及所提供的关联检查通过，1 表示文件或配置无效。

## 项目回放

1. 按[原生接入](native-tuning.md)在开发构建内把通过校验的 A/B 交给已有消费者。保存当前项目配置，限制到本次事件。切换时清理旧实例，恢复时撤销调试覆盖。
2. 固定版本、场景、输入序列、帧率条件与随机种子。分别检查单次、连续、相反输入、暂停恢复、对象池复用和减弱动态。记录启用的实际通道，未接入项注明。
3. 按[实测与比较](feedback-validation.md)比较轨迹，记录目标与退化项。选定参数写入所属组的正式配置，移除临时入口，检查正式构建未引用开发预设与采集器。V3 复验正式配置，V4 由用户试玩确认，不单独审批预设。
