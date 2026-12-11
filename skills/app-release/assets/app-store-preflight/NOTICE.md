# 内置 App Store 扫描规则来源

工坊的 [Node.js 扫描器](../../scripts/app-store-preflight)改编自 [Stringers 的 MIT 扫描器源码](https://github.com/komako-workshop/stringers/blob/c43a644a4865fd52ee4da3d54de94d18b4e6ad80/cli/stringer-preflight)，对应 Git blob `f1883283b89abc1105f32463bd5140264a2ae676`。原始版权和授权保留在同目录的 [LICENSE](LICENSE)。

迁移保留规则编号和项目扫描行为，报告和代码维护随工坊发布。项目配置文件名为 `.app-store-preflight.json`。扫描及报告均由[工坊本地入口](../../scripts/run-app-store-preflight.mjs)执行。
