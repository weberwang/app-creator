import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { collectWorkReferencePaths, loadPackage } from './runtime/artifacts.mjs';
import { readJson, repoPath, WorkflowError } from './runtime/io.mjs';
import { changeDigest, engineeringChanges } from './runtime/deletion-baseline.mjs';
import { pathMatch } from './runtime/validation.mjs';
import { changeGroups, inspectWork, loadWork } from './runtime/workflow.mjs';
import { captureNotice, previewEdits } from './runtime/change-preview.mjs';
import { assertRunnableCommand } from './runtime/runnable-command.mjs';
import { withFoundationSubmission } from './runtime/foundation-evolution.mjs';
import { capturedCommandPath } from './runtime/command-capture.mjs';

/** 显式运行当前批次冻结命令，并将原始输出与退出码写入不可覆盖的采集文件。 */
function captureCommand(args) {
  if (![8, 10].includes(args.length) || args.slice(0, 8).filter((_, index) => index % 2 === 0).join(' ') !== '--repo --work-item --unit --index'
    || (args.length === 10 && (!['--output', '--category'].includes(args[8]) || !args[9].trim()))) {
    throw new WorkflowError('用法：--repo <目录> --work-item <路径> --unit <ID> --index <从 1 开始的序号> [--category <证据类别> 或 --output <路径>]');
  }
  const repo = resolve(args[1]);
  const work = loadWork(repo, args[3]);
  if (work.globalState !== 'IMPLEMENTING') throw new WorkflowError('只能采集 IMPLEMENTING 阶段的命令');
  // 采集发生在登记之前，只有当前活动批次可使用其已冻结的更名或移除声明。
  const pack = withFoundationSubmission(repo, args[3], { unitId: args[5] }, () => {
    const inspection = inspectWork(repo, work);
    if (inspection.blocking.length || !inspection.activeBatch?.includes(args[5])) throw new WorkflowError('执行单元不在有效的活动批次');
    return loadPackage(repo, work);
  });
  const unit = pack.executionUnits.find((item) => item.unitId === args[5]);
  const index = Number(args[7]);
  if (!unit || !Number.isSafeInteger(index) || index < 1 || index > unit.acceptanceCommands.length) throw new WorkflowError('无效的命令序号');
  const command = assertRunnableCommand(unit.acceptanceCommands[index - 1], '待采集命令');
  const output = repoPath(repo, args[8] === '--output' ? args[9] : capturedCommandPath(repo, work, unit, index, { next: true }), '命令输出路径');
  const binding = { workItemId: work.workItemId, implementationPackageRef: work.implementationPackageRef.path,
    unitId: unit.unitId, commandIndex: index, ...(args[8] === '--category' && { category: args[9].trim() }) };
  // 常规自动采集严格绑定命令运行前的工程内容。自定义输出仍由执行报告关联。
  if (args[8] !== '--output') {
    const state = readJson(repo, work.evidenceRoot + '/execution-state.json', '执行状态');
    const observed = engineeringChanges(repo, work, pack, state);
    binding.inputDigest = changeDigest(observed);
    // 在登记之前就指出遗漏，不额外运行下游命令或以预览结果替代正式校验。
    try {
      const preview = previewEdits(repo, args[3], work, changeGroups, { execution: { pack, state }, observed });
      const notice = captureNotice(preview, unit.unitId, index);
      if (notice) console.warn(notice);
    } catch {
      console.warn('本次未能完整核对关联修改，请在登记前执行 assess-change 补查。');
    }
  }
  if (!pathMatch(output.relative, `${repoPath(repo, work.evidenceRoot).relative}/**`)) throw new WorkflowError('命令输出必须位于 evidenceRoot');
  const key = (path) => process.platform === 'win32' ? path.toLowerCase() : path;
  const reserved = new Set([args[3], `${work.evidenceRoot}/execution-state.json`, `${work.evidenceRoot}/manifest.json`, ...collectWorkReferencePaths(work, repo), ...pack.executionUnits.map((item) => item.resultPath)].map((path) => key(repoPath(repo, path).relative)));
  if (reserved.has(key(output.relative))) throw new WorkflowError('命令输出不能占用工作流记录路径');
  mkdirSync(dirname(output.absolute), { recursive: true });
  // 先独占创建输出，确保不会执行命令后才发现已有记录被覆盖。
  const descriptor = openSync(output.absolute, 'wx', 0o600);
  let result;
  try {
    const options = { cwd: repo, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 };
    // PowerShell 默认把原生命令的非零退出码压成 1，这里保留真实退出码。
    const powershellCommand = `& {\n${command}\n}\n$__workflowSuccess = $?\nif ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }\nif (-not $__workflowSuccess) { exit 1 }`;
    result = process.platform === 'win32'
      ? spawnSync('pwsh.exe', ['-NoProfile', '-Command', powershellCommand], options)
      : spawnSync(command, { ...options, shell: true });
    const exitCode = Number.isSafeInteger(result.status) ? result.status : 1;
    writeFileSync(descriptor, `${JSON.stringify({ schemaVersion: 'command-capture-v1', ...binding, command, exitCode, stdout: result.stdout ?? '', stderr: `${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}` }, null, 2)}\n`);
    return result.error ? 1 : exitCode;
  } finally { closeSync(descriptor); }
}

try { process.exitCode = captureCommand(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
