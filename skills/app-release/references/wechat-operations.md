# 微信小游戏运营实施方案

## 从选择到交付

| 阶段 | 交付与核对 |
| --- | --- |
| 1–2 立项与产品定义 | 确认微信小游戏是实际目标。按[运营与留存](../../app-workflow-control/references/game-live-ops.md#微信小游戏运营选择)填写主玩法，末组选择要做的能力或明确暂不接入。 |
| 3 技术方案 | 读取 `metadata.wechatOperations.steps`，逐项安排入口、所属模块、微信配置、服务端需求和失败退路。用正式 AppID 对应的后台核对开放条件，记录不可用项。 |
| 4 基础工程 | 复用[渠道实现](channel-sdk-reuse.md)，按已选能力准备配置、入口图、计分键和开放数据域。未取得授权的事件不上报。 |
| 5 模块制作 | V0 继承范围，V1 写明触发点、状态、退出与恢复，V2 确认实际界面，V3 接入代码，V4 验证异常和重复进入。 |
| 6–7 集成与验收 | 联测分享唤起和局内状态、结算和广告、跨日和重试。无法使用的平台入口可跳过，普通开局、重玩和已有权益保持可用。 |
| 8 发布准备 | 在微信小游戏详情逐项登记核对记录。独立项目可在此选择类型并保存计划。导出本地候选与正式发布分开。 |

阶段 2 签署后，阶段 8 只读继承。独立项目修改方案后重新核对证据。未选中的能力不要求补齐。菜单里的推荐只供取舍，不代表账号已开通、目标宿主已验证或用户允许发送消息。

## 按能力接入

按[渠道 SDK 安装说明](channel-sdk-reuse.md)接入项目。Cocos、Phaser、Three.js 从渠道目录的 [wechat/operations.ts](../assets/channel-sdks/typescript/wechat/operations.ts) 按需导入，传入就绪后的 `channel.api`。Unity 使用已有 [微信 C# 渠道接口](../assets/channel-sdks/unity/Generated/WechatMinigameSdk.g.cs) 和 [平台对象](../assets/channel-sdks/unity/WechatPlatformObjects.cs) 实现相同业务约定。TypeScript 工具函数不直接运行在 Unity 中。

| 能力 ID | 接线和验收重点 |
| --- | --- |
| `share` | 用 `createFriendShare` 指定可进入的关卡短名。玩家点击时 `share`，启动时 `listen`，退出前解绑。项目检查关卡开放条件、房间权限和链接时效。分享点击及返回前台均不发奖。 |
| `challenge` | 用微信后台的 `scoreKey` 及可选 `subScoreKey` 调用 `bindChallenges`。普通局调用 `create(稳定局号, 分数)`，上报成功才创建。应战由平台回调启动，结束调用 `finish` 或 `abort`，销毁前 `dispose`。单次绑定的去重不能代替服务端结算。 |
| `ranking` | 主域将已核实的最佳分数交给 `saveFriendBestScore`，调用 `showFriendRanking`。开放数据域按同一键调用 `readFriendRanking`，计时用 `asc`，计分用 `desc`。只在域内绘制返回的名次、昵称和分数，不向主域传好友数据。 |
| `favorite` | 用 `isAddedToMyMiniProgram` 查询是否已加入我的小程序。未添加才提供可关闭的手动指引，记录展示间隔。查询失败时跳过。 |
| `club` | 开通游戏圈后，按实际布局调用 `mountGameClubButton`，弹层覆盖或离开时销毁，返回时重新定位。 |
| `daily` | 对统一时区下的业务日和规则版本调用 `dailyChallengeSeed`。同一期复用相同随机数算法、关卡配置和规则。跨日保留在途局次，按玩家和期次去重。种子不证明成绩或奖励资格。 |
| `subscribe` | 核对模板和触发事件。玩家主动点击时调用 `requestReminder`，只有对应模板的 `accept` 结果表示同意。拒绝、模板异常和网络失败均不得自动重试。真实发送由可信服务端按授权和事件去重。 |
| `analytics` | 只用方案的 `events` 并按事件声明字段白名单，核对微信后台定义后调用 `createEventReporter`。调用返回不代表后台已入库。不得采集凭据、身份标识、好友数据、完整启动参数。 |
| `materials` | 方案的 `drafts` 按所选入口生成公告、攻略和分享文案模板，随本地物料 ZIP 的填写稿交付。用实际版本内容替换【待填内容】，人工确认文案和素材后另行发布。 |

## 发布前核对

在阶段 8 选中「微信小游戏」，展开运营面板。对每项已选能力按 `requires`、`check`、`fallback` 核实实际配置与正反用例。每项提交一个不超过 64 KiB 的项目内 JSON 文件。以下仅为字段示意，须替换为真实记录后才能提交。

```json
{
  "projectId": "当前项目标识",
  "operation": "share",
  "verified": false,
  "observation": "填写使用的版本、核对环境、实际入口和异常回退结果"
}
```

仅当核对确已完成才填写 `verified: true`。记录中不包含后台令牌、应用密钥、会话或玩家原始数据。文件被替换或删除时重新核对。工坊校验项目、能力、结果和文件版本，无法代替微信平台的实测。

Debug 可先导出用于核对。Release 要求所选能力有有效记录，分享、擂台赛或好友排行还需在 SDK 区确认「分享与社交」并核对实际开关。未完成的真机、外部配置、真实发奖、消息发送及发布操作须单独取得明确授权。不要将后台登录链接写入工程。
