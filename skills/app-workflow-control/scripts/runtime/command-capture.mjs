import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { repoPath, requireFile, WorkflowError } from './io.mjs';
import { assertRunnableCommand } from './runnable-command.mjs';

/** 同一命令复验时保留原始输出。按尝试序号取最近一次，不能跳过最新失败回退到旧的成功日志。 */
export function capturedCommandPath(repo, work, unit, index, { next = false } = {}) {
  const root = repoPath(repo, `${work.evidenceRoot}/commands/${unit.unitId}`, '命令采集目录');
  let latest = 0;
  for (const name of existsSync(root.absolute) ? readdirSync(root.absolute) : []) {
    const match = /^([1-9]\d*)(?:-([1-9]\d*))?\.json$/.exec(name);
    if (match && Number(match[1]) === index) latest = Math.max(latest, Number(match[2] ?? 1));
  }
  const attempt = next ? latest + 1 : latest;
  return `${root.relative}/${index}${attempt > 1 ? '-' + attempt : ''}.json`;
}

/** 修改中预检和正式登记共用命令身份判断，不能将另一单元的通过结果归给本次修改。 */
export function matchesCapture(capture, work, unit, index) {
  return capture?.schemaVersion === 'command-capture-v1' && capture.command === unit.acceptanceCommands[index - 1]
    && capture.unitId === unit.unitId && capture.workItemId === work.workItemId && capture.commandIndex === index
    && capture.implementationPackageRef === work.implementationPackageRef.path;
}

/** 直接从真实采集结果归集验证事实，不推断证据类别、用户确认或质量结论。 */
export function capturedReport(repo, work, unit, digest) {
  const evidence = [];
  const commandOutputs = unit.acceptanceCommands.map((command, index) => {
    const outputFile = capturedCommandPath(repo, work, unit, index + 1);
    requireFile(repo, outputFile, `请先用 capture-command 采集第 ${index + 1} 条命令，当前记录`);
    const capture = readCommandCapture(repo, outputFile);
    if (!matchesCapture(capture, work, unit, index + 1)) {
      throw new WorkflowError('命令采集与本轮实际任务不一致：' + outputFile);
    }
    if (capture.inputDigest !== digest) throw new WorkflowError('采集后工程内容已变化，请重新运行受影响命令：' + command, 'VERIFICATION_STALE');
    if (capture.category !== undefined) evidence.push({ category: capture.category, path: outputFile });
    return { commandIndex: index + 1, outputFile };
  });
  return { commandOutputs, evidence, ...(work.workItemType === 'DISPLAY_LAYER' && { hostId: work.visual.hostId, layerType: work.visual.layerType }) };
}

/** 读取可识别的结构化采集，普通非空日志返回空值。 */
export function readCommandCapture(repo, path) {
  const text = readFileSync(repoPath(repo, path).absolute, 'utf8');
  if (!text.trim()) throw new WorkflowError('验收命令输出为空，必须提供真实非空日志或命令采集记录');
  let capture;
  try { capture = JSON.parse(text); } catch { return null; }
  if (!capture || typeof capture !== 'object' || Array.isArray(capture)) return null;
  if (!String(capture.schemaVersion ?? '').startsWith('command-capture') && !('stdout' in capture && 'stderr' in capture && 'command' in capture && 'exitCode' in capture)) return null;
  return capture;
}

/** 校验结构化命令采集，普通非空文本日志仍可作为输出。 */
export function validateCommandCapture(repo, path, entry, inputDigest) {
  assertRunnableCommand(entry.command, '结果命令');
  const capture = readCommandCapture(repo, path);
  if (!capture) return;
  // 另附报告时仍须核对自动采集的工程版本，避免用旧命令输出为新代码登记通过。
  if (capture.inputDigest !== undefined && capture.inputDigest !== inputDigest) {
    throw new WorkflowError('采集后工程内容已变化，请重新运行受影响命令：' + entry.command, 'VERIFICATION_STALE');
  }
  assertRunnableCommand(capture.command, '采集命令');
  if (capture.schemaVersion !== 'command-capture-v1' || capture.command !== entry.command || capture.exitCode !== entry.exitCode ||
      typeof capture.stdout !== 'string' || typeof capture.stderr !== 'string') {
    throw new WorkflowError('命令采集记录与实际验收命令或退出码不一致');
  }
}
