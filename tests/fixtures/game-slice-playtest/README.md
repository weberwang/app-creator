# Phaser 可玩切片样板

样板用 Phaser 输入处理拾取规则，依次走查进入、失败、重试、完成、重复输入和再次重试。两份可加载的资源配置使用同一个拾取槽。轨迹对照资源版本，并用相同操作断言两份样板的玩法结果。

依赖只为开发验证准备。可以把本目录复制到临时项目后执行 `npm install --ignore-scripts`。复用现有样板预览时传实际 `--url`。确认没有可复用的服务再选 `--serve`，确认没有可复用的调试浏览器再用 `--channel msedge` 启动本机 Edge。已有可用的项目调试浏览器时使用 `--cdp-url`。

```sh
node verify.mjs --runner <工坊仓库>/skills/app-quality-review/scripts/web-playtest.mjs --serve --channel msedge
```

脚本输出基线和候选两份试玩报告。浏览器事件与状态断言覆盖已列出的行为。显示、观感和真机证据由具体项目按自身范围采集。
