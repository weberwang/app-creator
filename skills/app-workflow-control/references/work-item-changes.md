# 工作项文件版本恢复

修改或恢复前先[评估关联影响](change-impact.md)，核对同批文件、调用方及需同步调整的约束。需要对一批明确归属工作项的文件保留实施前后版本时，在修改前对列出的具体文件执行 `begin`，修改完成后执行 `seal`。记录保存在项目 `.workflow-control/work-item-changes/`，包含文件内容，交付和清理时按项目资料的实际保密要求处理。文件必须属于当前工作项允许的路径，控制目录、链接文件及单个超过 2 MiB 的文件不参与。每批最多 20 个文件。

以下命令中的工具路径按当前安装方式替换，`--work-item` 是已有工作项的项目相对路径，`--id` 使用 `begin` 返回的记录 ID。文件路径一项一个 `--path`，使用项目相对路径及 `/`。

```sh
node .agents/skills/app-workflow-control/scripts/work-item-changes.mjs begin --repo "/project" --work-item ".workflow-control/work-items/example.json" --path "src/a.ts" --path "src/b.ts"
node .agents/skills/app-workflow-control/scripts/work-item-changes.mjs seal --repo "/project" --work-item ".workflow-control/work-items/example.json" --id "<记录ID>"
node .agents/skills/app-workflow-control/scripts/work-item-changes.mjs preview --repo "/project" --work-item ".workflow-control/work-items/example.json" --id "<记录ID>" --direction undo
node .agents/skills/app-workflow-control/scripts/work-item-changes.mjs apply --repo "/project" --work-item ".workflow-control/work-items/example.json" --id "<记录ID>" --direction undo --path "src/a.ts"
node .agents/skills/app-workflow-control/scripts/work-item-changes.mjs apply --repo "/project" --work-item ".workflow-control/work-items/example.json" --id "<记录ID>" --direction reapply --path "src/a.ts"
```

`preview` 只读并显示冻结版本和当前版本的摘要、大小、模式与状态。UTF-8 文本显示最多 4096 个字符供核对，二进制文件显示摘要。`ready` 可应用，`already` 已处于目标版本，`conflict` 表示存在其他版本。执行前核对预览和受影响文件，实际恢复按受保护文件操作授权执行。`apply` 必须指定文件，先检查全部选定路径。冲突文件不覆盖，可以单独选择其余文件。

每个文件写入前登记待恢复信息，将原文件暂存于同目录，独占创建目标并回读核对。执行中断时调用 `recover --repo ... --work-item ... --id ...`。已有第三版时保留目标和暂存文件，检查后再处理。多文件操作可能部分完成，预览及中断记录提供实际状态。完成后由现有工作项流程登记复验结果。外部编辑器应在恢复期间停止写入对应文件，工作项锁用于协调工坊控制器。

命令收到 `SIGINT` 或 `SIGTERM` 时请求协作取消。已进入暂存日志临界区的文件先完成或保留中断记录，然后释放当前工作项锁。强制终止或崩溃可能遗留锁，持续竞争时 `recover` 返回 `BUSY`。

检查 `<工作项路径>.lock` 中的主机、进程号、操作和获取时间。确认是本机同一进程环境中已经退出的持有者后，执行 `app-workflow recover-lock --repo <项目目录> --work-item <工作项相对路径> --lock-id <锁文件中的 lockId>`。命令只清除指定锁，随后仍需预览并按需执行 `recover`。锁已更换、记录不完整、主机不符、进程仍存在或无法探测时均拒绝删除。请勿在共享主机名的容器之间使用该命令，也不要按锁龄推断进程已退出。
