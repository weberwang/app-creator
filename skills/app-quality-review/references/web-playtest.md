# Web 隔离试玩

Phaser 与 Three.js 的正式页面已有可用状态接口时，复用它并在同一项目中重放 V1 和 V5 的代表路径。先确认当前预览服务所属项目、构建版本和端口，复用有效运行实例。工具需要项目自己的 Playwright 或 playwright-core，由项目依赖解析。它使用现有本地 HTTP 预览，不启动项目服务。

正式游戏可通过项目已批准的测试入口暴露 `globalThis.__WORKSHOP_PLAYTEST__.snapshot()`。该函数返回可 JSON 序列化的权威状态，加载和关键初始化完成后返回 `ready: true`。项目继续负责真实规则、状态与输入处理。快照应只读取状态，生产环境是否启用该接口由项目原有验证约定决定。

在项目已有测试目录保存实际轨迹，覆盖进入、操作、结果和适用的重试。以下示例读取一个带 `phase` 和 `score` 的游戏快照。

```json
{
  "candidate": "git:example",
  "owner": "work-item-1",
  "url": "http://127.0.0.1:5173/",
  "channel": "msedge",
  "readyTimeoutMs": 15000,
  "steps": [
    { "type": "assert", "path": ["phase"], "equals": "start" },
    { "type": "key", "key": "Enter" },
    { "type": "assert", "path": ["phase"], "equals": "playing" },
    { "type": "click", "selector": "#finish" },
    { "type": "assert", "path": ["score"], "equals": 1 },
    { "type": "wait", "ms": 100 }
  ]
}
```

命令由当前工作项的已冻结验收命令或项目测试入口调用，标准输出可由现有命令采集器保存。

```sh
node .agents/skills/app-quality-review/scripts/web-playtest.mjs --project /absolute/path/to/game --trace /absolute/path/to/trace.json
```

在工坊源码仓库调用时，用 `skills/` 替换 `.agents/skills/`。Windows 的项目路径须使用实际绝对路径。项目须已安装 `playwright` 或 `playwright-core` 及匹配的浏览器。`channel` 可省略以使用 Playwright 配置的 Chromium，也可选 `msedge` 或 `chrome` 调用已安装的对应浏览器。

已确认可复用的本机 CDP 浏览器可在轨迹中填写 `cdpUrl`，例如 `http://127.0.0.1:9222`。它与 `channel` 分别用于连接共享浏览器和启动当前任务的浏览器。每个会话创建独立的浏览器上下文，清理时只关闭本任务的上下文。CDP 连接随本次命令结束而断开，共享浏览器及其已有页面继续运行。URL 须为无凭据和查询参数的本机地址，试玩页面的顶层导航限于预览来源。

工具记录项目路径、候选、会话身份、HTTP 状态、游戏快照就绪、每次输入后的快照和断言结果。诊断分别记录页面错误、网络传输失败和 HTTP 4xx／5xx 响应。判断资源响应是否影响本次验收时，结合实际消费者及资源用途核对。只有预览入口 HTTP 成功且项目快照就绪后才执行输入。缺少项目依赖、接口、可用浏览器或服务时，按实际报错记录未完成范围。V1 与 V5 引用同一轨迹，并按实际候选和适用初始状态复验。状态通过覆盖的是该轨迹中的断言，画面、可读性和游戏体验交用户人工检查。

会话所有权和打开中取消的处理参考 [OhMyGame 试玩会话隔离](https://github.com/WhiteTowerAI/ohmygame/blob/12f7e671c7db48ec2e55f2d1d1e81435d21e82ed/src/daemon/owned-playtest.ts)。

## 双客户端同步试玩

多人游戏需要同时验证竞争、共享状态或断线重连时，可复用同一项目、候选和本机预览，以两个独立上下文执行双端轨迹。每条 `act` 同时派发两个玩家的真实输入，记录派发与结束的相对时间及各端快照。`assert` 可等待指定玩家状态收敛，`assertSame` 比较两端指定字段，`reconnect` 重载原玩家页面并采集重连前后状态。轨迹的会话仅由创建者访问，命令结束只关闭本次创建的上下文。

```json
{
  "owner": "multiplayer-work-item",
  "candidate": "revision-1",
  "url": "http://127.0.0.1:5173/",
  "channel": "msedge",
  "rounds": [
    { "type": "act", "players": [{ "type": "click", "selector": "#claim" }, { "type": "click", "selector": "#claim" }] },
    { "type": "assert", "player": 0, "path": ["claims"], "equals": 1, "timeoutMs": 5000 },
    { "type": "assert", "player": 1, "path": ["claims"], "equals": 1 },
    { "type": "assertSame", "path": ["winner"] },
    { "type": "reconnect", "player": 0 },
    { "type": "assert", "player": 0, "path": ["claims"], "equals": 1 }
  ]
}
```

```sh
node .agents/skills/app-quality-review/scripts/web-playtest-together.mjs --project /absolute/path/to/game --trace /absolute/path/to/together.json
```

两个玩家的身份、服务端结算及重连由实际项目提供。并发派发时间用于评估本次执行条件，不能证明精确同时到达服务端。按项目的网络协议及权限另外验证越权、服务重启等行为。游戏画面与手感由用户人工检查。
