# Steam 候选与 SteamPipe

选择 Steam 桌面发行后，先执行[渠道公共规范](../channel-platform-integration.md)，核对真实目标系统和已有可分发候选。Web 工程须先确定实际可运行的桌面宿主及构建能力。按需接入 Steamworks 功能，SDK 选择沿用现有确认结果。

## 准备与预检

1. 在现有发布材料记录候选标识、目标系统、AppID、各 depot ID、目录与启动入口、分发包和商店素材。依据 Steamworks 后台核对 depot 与系统和包的归属；缺身份保留待确认。
2. 用候选绝对路径和每个平台真实入口执行离线清点，核对输出文件清单、总字节和待排除文件。入口必须是候选内非空普通文件。此检查不解析 VDF，也不证明目标系统可运行。

   ```powershell
   node .agents/skills/app-release/scripts/channel-candidate-inventory.mjs --root "C:/build/game" --entry "Game.exe"
   ```

3. 基于 Steamworks SDK 的 ContentBuilder 样例准备 `app_build_<appid>.vdf` 和必要的 `depot_build_<id>.vdf`。核对 `AppID`、`Depots`、`ContentRoot`、`BuildOutput`、`FileMapping` 的 `LocalPath`、`DepotPath`、递归和排除规则。Windows 路径与相对路径按实际构建脚本目录解析，检查 depot 分配、匹配文件和输出目录，避免纳入密钥、日志和开发文件。
4. 常见 VDF 可先离线检查 AppID、depot、外部 depot 脚本、内容根和映射声明。支持内联或外部 depot，遇到条件或 include 等不支持的语法会退出并报告，需按项目实际脚本核对。为保持离线，工具拒绝 UNC、设备路径以及经符号链接或目录联接访问的路径；映射网络盘和挂载卷无法由工具识别，须使用已确认的本地存储。此检查不展开通配符、不核验排除规则或平台条件。

   ```powershell
   node .agents/skills/app-release/scripts/steam-vdf-preflight.mjs "C:/build/scripts/app_build_1000.vdf"
   ```

5. 工具可用且已获相应操作授权时，使用当前版本 SteamPipe 的 `Preview` 检查真实文件映射与日志。官方说明 Preview 输出清单和日志，不上传；SteamCMD 登录及联网能力按当前环境核实。没有执行 Preview 时标记未验证，不能以离线检查代替最终映射检查。

## 上传与发布

上传、将 BuildID 设置到测试分支、公开上线分别使用已有 `publish` 动作和对应授权。上传后核对 Steamworks 的 AppID、BuildID、depot 与处理结果。先验证已授权测试分支的实际候选和目标系统；`SetLive` 可指定 beta 分支，`default` 分支通过后台管理。商店资料、审核、上线与目标系统运行分别记录真实结果。账号、令牌和密码不写入清单或日志。

参考[SteamPipe 上传与脚本](https://partner.steamgames.com/doc/sdk/uploading)及[分支管理](https://partner.steamgames.com/doc/store/application/branches)。执行时复核当前 SDK 和后台。离线清点方法参照上游 [steam-publish](https://github.com/gamedev-skills/awesome-gamedev-agent-skills/tree/93d39af/skills/workflows/steam-publish)。
