import { existsSync } from 'node:fs';
import { changeDigest, engineeringChanges } from './deletion-baseline.mjs';
import { inspectExecution } from './execution-state.mjs';
import { buildChangeScope } from './change-scope.mjs';
import { recordReferenceLocations } from './change-peers.mjs';
import { capturedCommandPath, matchesCapture, readCommandCapture } from './command-capture.mjs';
import { fileIdentityKey, pathMatch, repoPath, WorkflowError } from './io.mjs';
import { assertOwnedPath } from './validation.mjs';
import { previewProjectLinks } from './preview-project-links.mjs';
import { readUnitDelivery } from './system-coverage.mjs';

/** 本轮命令已运行但证据失效时直接给出重跑入口。尚未运行的命令仍是正常待办。 */
function rechecks(repo, work, pack, state, digest) {
  const checks = [];
  for (const unit of pack.executionUnits) {
    if (!state.activeBatch.includes(unit.unitId) || state.units.some(row => row.unitId === unit.unitId && row.status === 'PASS')) continue;
    // record 到 unit-check 之间仍可能改动工程。已形成结果时核对该版本，不以新采集覆盖旧结果的依据。
    let pending;
    try { pending = readUnitDelivery(repo, work, unit, { optional: true }); }
    catch {
      checks.push({ unitId: unit.unitId, reason: '待核验结果不完整或归属不符，核实原记录后再继续' });
      continue;
    }
    if (pending) {
      if (pending.inputDigest && pending.inputDigest !== digest) {
        checks.push({ unitId: unit.unitId, reason: '登记后工程已变化，保留原结果，按返工流程复验' });
      }
      continue;
    }
    for (const [offset, command] of unit.acceptanceCommands.entries()) {
      const index = offset + 1;
      const path = capturedCommandPath(repo, work, unit, index);
      if (!existsSync(repoPath(repo, path).absolute)) continue;
      let reason;
      try {
        const capture = readCommandCapture(repo, path);
        if (!matchesCapture(capture, work, unit, index)) reason = '命令记录不匹配';
        else if (typeof capture.stdout !== 'string' || typeof capture.stderr !== 'string') reason = '命令记录不完整';
        else if (capture.exitCode !== 0) reason = '命令未通过';
        else if (capture.inputDigest !== digest) reason = '采集后工程已变化';
      } catch { reason = '命令记录不完整'; }
      if (reason) checks.push({ unitId: unit.unitId, index, command, reason });
    }
  }
  return checks;
}

/** 使用实际交付和已登记文档定位消费者。新文件不能可靠归属时扩大复验，不把路径当作修改许可。 */
function verification(repo, paths, pack, records, impact) {
  const mapped = new Set((impact?.documents ?? []).map(row => fileIdentityKey(repo, row.path)));
  const patterns = [];
  for (const unit of pack.executionUnits) {
    const delivery = records.get(unit.resultPath);
    const sources = delivery ? [...delivery.files, ...(delivery.deletedFiles ?? [])] : unit.paths ?? [];
    for (const source of sources) patterns.push(fileIdentityKey(repo, source));
  }
  const expanded = !impact || paths.some(path => {
    const key = fileIdentityKey(repo, path);
    return !mapped.has(key) && !patterns.some(pattern => pathMatch(key, pattern));
  });
  const modules = expanded ? pack.systemCoverage.modules.filter(row => ['implement', 'reuse'].includes(row.status)) : impact.modules;
  const commands = new Set(modules.flatMap(row => row.verifications.map(check => check.command)));
  // 每个模块的覆盖声明可能只列了单元的一部分命令，实际复验须同时核对该单元完整验收条件。
  const unitIds = new Set(impact?.unitIds);
  for (const row of modules) for (const check of row.verifications) unitIds.add(check.unitId);
  for (const unit of pack.executionUnits) {
    if (expanded || unitIds.has(unit.unitId)) for (const command of unit.acceptanceCommands) commands.add(command);
  }
  return { expanded, moduleIds: modules.map(row => row.moduleId), commands: [...commands] };
}

/** 提前检查显式授权边界及会影响当前实现的缺项。检查本身不写项目、不执行计划命令。 */
function editIssues(repo, work, paths, changes, impact) {
  const issues = [];
  const referenced = new Set(impact?.recordReferences?.map(row => fileIdentityKey(repo, row.sourcePath)));
  for (const path of paths) {
    try { assertOwnedPath(repo, work, undefined, path); }
    catch (error) { issues.push({ path, reason: error.message, action: '核对已有授权，隔离无关改动，不自动扩大权限' }); }
    if (changes[path] === null && referenced.has(fileIdentityKey(repo, path))) {
      issues.push({ path, reason: '删除或移动前的路径仍被记录引用', action: '核对实际使用方，更新有效引用并复验，保留历史决定' });
    }
  }
  return issues;
}

/** 从开工时的工程内容回查本轮改动。无基线时如实说明缺口，不能从当前文件反推改前状态。 */
export function previewEdits(repo, workItem, work, readGroups, { detailed = false, execution, observed } = {}) {
  if (work.globalState !== 'IMPLEMENTING' || !work.implementationPackageRef?.path) {
    if (detailed) throw new WorkflowError('当前没有实施中的工程基线，修改前请用 assess-change --spec 按路径或需求评估');
    return;
  }
  const { pack, state } = execution ?? inspectExecution(repo, work);
  if (!state.activeBatch.length && !detailed) return;
  const changes = observed ?? engineeringChanges(repo, work, pack, state);
  const paths = Object.keys(changes);
  const retry = rechecks(repo, work, pack, state, changeDigest(changes));
  if (!paths.length && !retry.length) {
    if (detailed) return { changedCount: 0, next: '尚未发现工程差异。修改前按实际需求检查使用方，修改后再核对。' };
    return;
  }
  const records = new Map();
  const links = previewProjectLinks(repo, work, pack, state, changes, detailed);
  // 使用方参与联动核查，但不写入实际差异、文件认领、验收结果或授权记录。
  const affected = [...paths, ...links.consumers];
  let impact, incomplete;
  if (paths.length) {
    try {
      const groups = readGroups(repo, work, records);
      const changedKeys = new Set(paths.map(path => fileIdentityKey(repo, path)));
      const scope = buildChangeScope(repo, workItem, work, { paths: affected, reason: '核对实施中的实际修改和使用方' }, groups, records, changedKeys);
      impact = { ...scope, recordReferences: recordReferenceLocations(repo, affected, records) };
    } catch (error) {
      // 编辑中允许出现暂时缺失的引用。保留能确定的检查项，不能把解析不完整当作没有下游。
      incomplete = error.message;
    }
  }
  incomplete = [incomplete, links.incomplete].filter(Boolean).join('。');
  const checks = verification(repo, affected, pack, records, incomplete ? undefined : impact);
  const issues = [...editIssues(repo, work, paths, changes, impact), ...links.issues];
  const references = impact?.recordReferences ?? [];
  const related = impact?.relatedWorkItems ?? [];
  const next = [
    ...(incomplete ? ['影响分析不完整，先修复失效引用并重新核对'] : []),
    ...(issues.length ? ['先核对 ' + issues.length + ' 项风险'] : []),
    ...(links.status === 'pending' ? ['请用 assess-change 核对源码、配置和资源引用'] : []),
    ...(references.length || related.length || impact?.groupIds.length || links.consumers.length
      ? ['同步受影响的引用和消费者，保留无关决定'] : []),
    ...(checks.expanded && paths.length ? ['有差异无法准确定位模块，扩大回归'] : []),
    ...(retry.some(row => !row.index) ? ['先核对待验结果，保留原记录并按需复验'] : []),
    ...(retry.some(row => row.index) ? ['重新采集未通过或过期的命令'] : []),
    '立即完成受影响的验证，按实际结果修复后再继续',
  ].join('。') + '。';
  return {
    changedCount: paths.length, deletedCount: paths.filter(path => changes[path] === null).length,
    ...(incomplete && { incomplete }), issueCount: issues.length, issues: detailed ? issues : issues.slice(0, 3),
    ...(links.status && { resourceCheck: links.status }),
    referenceCount: references.length, relatedWorkItemCount: related.length, groupIds: impact?.groupIds ?? [],
    ...(impact?.displayRequired && { displayChecks: impact.displayChecks }),
    verification: checks, rechecks: retry, next,
    ...(detailed && { paths, consumers: links.consumers, recordReferences: references, relatedWorkItems: related,
      modules: impact?.modules ?? [], stateIds: impact?.stateIds ?? [] }),
  };
}

/** 普通采集沿用已读的工程差异。只提示当前命令不能自行解决的风险，不改命令输出、退出码或执行顺序。 */
export function captureNotice(preview, unitId, index) {
  if (!preview) return;
  const retry = preview.rechecks.filter(check => check.unitId !== unitId || check.index !== index);
  const items = [
    ...(preview.incomplete ? ['部分引用暂无法核实'] : []),
    ...preview.issues.map(issue => issue.reason + (issue.path ? '（' + issue.path + '）' : '')),
    ...retry.slice(0, 3).map(check => check.unitId + (check.index ? ' 第 ' + check.index + ' 条命令须复验（' + check.reason + '）' : ' ' + check.reason)),
    ...(preview.relatedWorkItemCount ? ['核对 ' + preview.relatedWorkItemCount + ' 个关联工作项的使用方'] : []),
  ];
  if (items.length) return '登记前请先处理：' + items.join('、') + '。用 assess-change 查看联动范围。';
}
