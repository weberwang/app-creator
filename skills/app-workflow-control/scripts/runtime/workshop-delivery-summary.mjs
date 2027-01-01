import { validateEvidence } from './artifacts.mjs';
import { inspectExecution } from './execution-state.mjs';
import { readJson, WorkflowError } from './io.mjs';

/** 未验证的操作保持独立，即使机器检查全部完成也不能代替人工体验。 */
const checks = { 'manual-visual': '人工视觉', 'manual-experience': '人工体验', 'physical-device': '真机', 'external-system': '外部系统' };

/** 汇总本轮结果，同一文件只列一次。某一单元无法确认归属时，其他单元不能替它认领。 */
function appendExecution(summary, repo, state) {
  const files = new Map();
  const uncertain = new Set();
  const commands = [];
  let passed = 0;
  for (const [index, unit] of state.units.entries()) {
    const { files: changed, deletedFiles, unattributedFiles } = unit.delivery;
    for (const file of changed) files.set(file, '新增或修改');
    for (const file of deletedFiles ?? []) files.set(file, '删除');
    for (const file of unattributedFiles ?? []) uncertain.add(file);
    const { resultPath } = state.executionPlan.units[index];
    const result = readJson(repo, resultPath, '单元验证结果');
    for (const output of result.commandOutputs) {
      commands.push([unit.unitId, output.command, '退出码 ' + output.exitCode, output.outputFile].join(' · '));
      if (output.exitCode === 0) passed++;
      else summary.issues.push(unit.unitId + ' 命令未通过，请核对 ' + output.outputFile);
    }
  }
  if (passed) summary.results.push('验证命令 · ' + passed + ' 条退出码为 0');
  if (!commands.length) summary.issues.push('缺少命令输出，待验证');
  if (uncertain.size) summary.issues.push(uncertain.size + ' 个文件归属不明，不自动提交或恢复。请在详情中核对。');
  summary.details.push(...commands);
  for (const [file, action] of files) {
    summary.details.push(action + (uncertain.has(file) ? ' · 归属不明' : '') + ' · ' + file);
  }
}

/** 只展示当前工作项可回读的事实。原卡即使缺少工程记录也能查看和退修，不新增审批条件。 */
export function workshopDeliverySummary(repo, work, experience) {
  const summary = { objective: work.objective, results: [], issues: [], details: [], pending: [] };
  if (experience) {
    const { entryPoint, entryRef, sessionId, coverage, unverified } = experience;
    summary.entry = entryPoint;
    const manual = new Set(['人工体验']);
    for (const item of unverified) {
      if (item === 'manual-experience' || item === 'manual-visual') manual.add(checks[item]);
      else summary.issues.push('本轮未验证 · ' + (checks[item] ?? item));
    }
    summary.pending = [...manual];
    summary.details.push('运行会话 · ' + sessionId, '入口文件 · ' + entryRef.path);
    for (const row of coverage) {
      summary.results.push([row.consumer, row.action, row.result].filter(Boolean).join(' · '));
      summary.details.push([row.groupId, row.stateId, row.action,
        row.durationMs + ' ms / ' + row.budgetMs + ' ms'].filter(Boolean).join(' · '));
    }
  }
  const statePath = work.evidenceRoot + '/execution-state.json';
  summary.details.push('执行记录 · ' + statePath);
  if (work.evidenceRef?.path) summary.details.push('验证证据 · ' + work.evidenceRef.path);
  if (work.gateStatus?.F3 !== 'PASS' || !work.evidenceRef?.path || !work.implementationPackageRef?.path) {
    summary.issues.push(work.gateStatus?.F3 === 'FAIL' ? '工程验证失败，请修复后复验。' : '工程验证记录不完整，待验证。');
    return summary;
  }
  try {
    // V4 开卡已核对运行、执行和证据，避免重新扫描工程。其他阶段可在证据不完整时先开卡。
    const state = experience ? readJson(repo, statePath, '执行记录')
      : inspectExecution(repo, work, { requireComplete: true }).state;
    const manifest = experience ? readJson(repo, work.evidenceRef.path, '验证证据') : validateEvidence(repo, work).manifest;
    for (const item of manifest.items) {
      if (!item?.category) continue;
      if (item.status !== 'PASS') summary.issues.push(item.category + (item.status === 'FAIL' ? ' 验证失败' : ' 待验证'));
      if (item.path) summary.details.push(item.category + ' · ' + item.path);
    }
    appendExecution(summary, repo, state);
  } catch (error) {
    // 投影失败不能让原卡失去退修入口，非业务异常也不直接暴露底层文件系统信息。
    const reason = error instanceof WorkflowError ? error.message : '无法读取完整的执行记录。';
    summary.issues.push('待验证，请核对本轮工程与证据后复验。' + reason);
  }
  return summary;
}
