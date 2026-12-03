# itch.io 候选与 butler

选择 itch.io 发行后，先执行[渠道公共规范](../channel-platform-integration.md)，确认页面身份、桌面／Android／HTML 类型和实际目标平台。使用真实引擎产物，核对入口、运行路径和页面类型。

## 准备与预检

1. 在现有发布材料记录候选、`user/game`、目标频道、用户版本、目标平台、包体和真实入口。HTML 项目按当前页面设置确认可播放入口和浏览器宿主能力。
2. 不需要凭据的本地清点检查目录、入口和文件清单；各平台分别以真实入口执行。为保持离线，工具拒绝 UNC、设备路径以及经符号链接或目录联接访问的路径；映射网络盘和挂载卷无法由工具识别，须使用已确认的本地存储。输出反映候选目录，不能证明页面配置或目标设备运行。

   ```powershell
   node .agents/skills/app-release/scripts/channel-candidate-inventory.mjs --root "C:/build/web" --entry "index.html"
   ```

3. 已有 butler 时核对实际版本及 `butler validate --help` 和 `butler push --help`，对适用的构建或 `.itch.toml` 执行 `butler validate`，用 `butler push <目录> <user/game>:<channel> --dry-run` 核对将发送的文件及排除规则。缺少工具时报告未运行，不自动安装。
4. `butler push-preview` 与远端频道比较，需要认证及联网；只有已授权的只读连接才执行。无远端比较时只报告本地清单。

## 上传与发布

实际推送按已有 `publish` 合同取得明确授权后使用 `butler push <目录> <user/game>:<channel> --userversion <版本>`。推送可能立即使频道内容可用，提前核对页面可见性、频道与授权范围。核实实际构建号、平台标签及页面类型，分别记录测试与公开结果。登录凭据保留在授权的安全通道，不进入交付记录。

参考[butler 推送与预览](https://itch.io/docs/butler/pushing.html)及[验证构建与清单](https://itch.io/docs/itch/integrating/manifest/validating-your-manifest.html)。执行时复核当前工具行为。离线清点方法参照上游 [itch-publish](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/workflows/itch-publish)。
