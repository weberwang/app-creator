#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs, WorkflowError } from './runtime/io.mjs';
import { applyChanges, beginChanges, previewChanges, recoverChanges, sealChanges } from './runtime/work-item-changes.mjs';

/** 将重复的 --path 统一为显式文件清单。 */
function list(value) {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/** 按同一工作项执行冻结、预览和指定文件恢复。 */
async function main(argv, signal) {
  const [command, ...tokens] = argv;
  const args = parseArgs(tokens);
  const options = { begin: ['repo', 'work-item', 'path'], seal: ['repo', 'work-item', 'id'],
    preview: ['repo', 'work-item', 'id', 'direction'], apply: ['repo', 'work-item', 'id', 'direction', 'path'],
    recover: ['repo', 'work-item', 'id'] };
  if (!options[command]) throw new WorkflowError('命令须为 begin、seal、preview、apply 或 recover');
  if (args._.length || Object.keys(args).some((key) => key !== '_' && !options[command].includes(key))) throw new WorkflowError('命令参数无效');
  const repo = resolve(args.repo ?? process.cwd());
  const input = { workItemPath: args['work-item'], id: args.id, direction: args.direction, paths: list(args.path) };
  if (command === 'begin') return beginChanges(repo, input, signal);
  if (command === 'seal') return sealChanges(repo, input, signal);
  if (command === 'preview') return previewChanges(repo, input);
  if (command === 'recover') return recoverChanges(repo, input, signal);
  return applyChanges(repo, input, signal);
}

const cancellation = new AbortController();
/** 中断信号只请求协作取消，让已取得的工作项锁进入 finally。 */
function requestCancellation(signalName) {
  process.exitCode = signalName === 'SIGINT' ? 130 : 143;
  cancellation.abort();
}
process.on('SIGINT', () => requestCancellation('SIGINT'));
process.on('SIGTERM', () => requestCancellation('SIGTERM'));

main(process.argv.slice(2), cancellation.signal).then((result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)).catch((error) => {
  process.stderr.write(`${error.code ?? 'ERROR'}: ${error.message}\n`);
  if (!cancellation.signal.aborted) process.exitCode = 1;
});
