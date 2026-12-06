const fs = require('node:fs');
const path = require('node:path');

// 仅拦截测试模拟的 CLI 子进程，MCP 服务器继续正常启动。
const command = path.basename(process.argv[1] || '');
if (['agent', 'worktree', 'plugin'].includes(command)) {
  const args = [command, ...process.argv.slice(2)];
  fs.appendFileSync(process.env.WORKSHOP_TEST_CLI_LOG, `${JSON.stringify(args)}\n`);
  let result;
  if (command === 'agent') {
    result = { kind: 'chat', orcaSessionId: args[args.indexOf('--id') + 1].replace(/^orca_session_id:/, ''),
      places: [{ hostId: 'local', worktreeId: 'workspace-1' }] };
  } else if (command === 'worktree') {
    result = { worktree: { id: 'workspace-1', hostId: 'local', path: process.env.WORKSHOP_TEST_PROJECT } };
  } else {
    result = {};
  }
  const ok = command !== 'plugin' || process.env.WORKSHOP_TEST_PANEL_OPEN !== 'false';
  process.stdout.write(JSON.stringify({ ok, result }));
  process.exit(0);
}
