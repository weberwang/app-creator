import { readFileSync } from 'node:fs';
import { fileIdentityKey, repoPath } from './io.mjs';
import { readReferenced, reviewStageRoot } from './stage5-review-records.mjs';
import { assertFrozenGrayboxScope, incomplete, validateGraybox } from './graybox-scope.mjs';
import { freezeProductionDependencies } from './production-scope.mjs';
import { inspectProductionDependencySource } from './production-dependency-inspector.mjs';

/** 适配器只提供输入，统计和审批始终由同一控制器计算。 */
const dimensions = {
  core: '核心玩法实现', playable: '必要功能可操作', paths: '核心操作路径', states: '关键状态',
  regions: '必要区域可达', links: '跨系统联动', combinations: '关键机制组合', recovery: '失败与恢复路径', loops: '完整游戏循环',
};
/** 空分母只能来自已核对的需求，运行端没有“不适用”字段。 */
const absent = {
  recovery: '已签玩法均无独立失败条件，且未登记存档恢复要求，仍实测下一轮入口',
  regions: '已绑定范围没有独立区域或场景对象', links: '没有跨系统交接、显式依赖或关联功能',
  combinations: '已确认规则未列出需要组合验证的机制', states: '方案无独立状态条目，仍逐操作验证状态变化',
};

/** 归档只读独立副本。正式版本可更换可编辑入口，V1 送审和推进必须仍匹配当前工程。 */
function evidence(repo, work, ref, label, limit) {
  const file = readReferenced(repo, ref, '灰盒' + label, limit);
  const root = fileIdentityKey(repo, reviewStageRoot(work, 'V1'));
  if (!fileIdentityKey(repo, file.path).startsWith(root + '/')) incomplete(label + '须在本轮 V1 证据目录内');
  if (!limit) return file;
  try { return JSON.parse(file.bytes); } catch { incomplete(label + '须为 JSON'); }
}

/** 同一轨迹有序匹配，允许中间操作及回环，但同一事件不能冒充两个步骤。 */
function ordered(events, path, match) {
  let cursor = 0;
  for (const event of events) {
    if (match(event, path[cursor]) && ++cursor === path.length) return true;
  }
  return false;
}

/** 一次正常启动后必须连续完成实际操作、结果与下一轮入口。 */
function completed(events, loop) {
  const actions = [];
  let result = false;
  for (const event of events) {
    if (event.kind === 'action') {
      if (result) return false;
      if (event.observations.some(obs => obs.id === 'function:' + event.functionId && obs.status === 'PASS')) actions.push(event);
    }
    if (event.kind === 'result') {
      result = ordered(actions, loop, (action, id) => action.functionId === id);
      actions.length = 0;
    }
    if (event.kind === 'next') {
      if (result) return true;
      actions.length = 0;
    }
  }
  return false;
}

/** 从不可混用的运行轨迹统计功能、用例、状态和闭环，不把文件或单元测试计入实现。 */
export function evaluateGraybox(scope, trace, automation, partial = false) {
  const { features, targets, paths, loops } = scope;
  const byId = new Map(features.map(row => [row.id, row]));
  const expected = new Map(targets.map(row => [row.id, row]));
  const passed = new Set(), failed = new Set(), sessions = new Set(), actions = new Map();
  const verified = [], gaps = [], observationsById = new Map();
  const cases = new Set(automation?.cases.filter(row => row.status === 'PASS').map(row => row.id));
  if (automation && (cases.size !== automation.cases.length)) incomplete('自动化用例失败或重复');
  for (const { sessionId, entry, events } of trace?.sessions ?? []) {
    if (sessions.has(sessionId)) incomplete('重复运行会话 ' + sessionId);
    sessions.add(sessionId);
    if (!partial && entry !== 'normal') continue;
    const obstacles = new Set();
    let segment = [];
    for (const [i, event] of events.entries()) {
      const { functionId, from, to, kind, observations } = event;
      if (!byId.has(functionId) || from === to || (i && events[i - 1].to !== from)) incomplete('运行轨迹不连续或没有状态变化 ' + sessionId);
      if (kind === 'obstacle') obstacles.add(functionId);
      segment.push(event);
      if (kind === 'action') actions.set(functionId, { sessionId, event: i, input: event.input, result: event.feedback });
      for (const observation of observations) {
        const { id, status } = observation;
        const target = expected.get(id);
        if (!target || (target.functionId && target.functionId !== functionId)) incomplete('观察项与功能不符 ' + id);
        if (id.startsWith('function:') && kind !== 'action') incomplete('缺少实际操作 ' + id);
        if (id.startsWith('retry:') && (kind !== 'recover' || !obstacles.has(functionId))) incomplete('没有连续受阻与恢复记录 ' + id);
        if (status === 'FAIL') failed.add(id);
        else {
          passed.add(id);
          observationsById.set(id, { sessionId, event: i, actual: observation.actual });
        }
      }
      // 结果后再次开始就是新轮次，即使会话编号相同也不能拼接互不相干的片段。
      if (kind === 'next') {
        verified.push(segment);
        segment = [];
        obstacles.clear();
      }
    }
    if (segment.length) verified.push(segment);
  }
  // 联动和组合必须由同一次运行证明。只有各自独立的成功片段不能计入。
  for (const path of paths) {
    const ok = verified.some(events => events.some(event => event.observations.some(obs => obs.id === path.id))
      && (path.unordered ? path.functions.every(id => events.some(event => event.kind === 'action' && event.functionId === id))
        : ordered(events, path.checks, (event, id) => event.observations.some(obs => obs.id === id))));
    if (!ok) passed.delete(path.id);
  }
  for (const feature of features) {
    for (const other of feature.related) {
      const link = 'link:' + feature.id + '→' + other;
      if (!verified.some(events => events.some(e => e.observations.some(obs => obs.id === link))
        && [feature.id, other].every(id => events.some(e => e.kind === 'action' && e.functionId === id)))) passed.delete(link);
    }
  }
  for (const id of failed) passed.delete(id);
  const counts = Object.fromEntries(Object.keys(dimensions).map(key => [key, { passed: 0, total: 0 }]));
  /** 每个适用项只计一次，以原始整数相等判定，不采用四舍五入后的百分比。 */
  function count(metric, ok, name) {
    counts[metric].total++;
    if (ok) counts[metric].passed++;
    else gaps.push(name);
  }
  const checklist = features.map(row => {
    const action = actions.get(row.id);
    const checks = targets.filter(target => target.functionId === row.id);
    const implemented = action && passed.has('function:' + row.id);
    const missing = checks.filter(target => !passed.has(target.id) || !cases.has(target.caseId)).map(target => target.id);
    if (row.core) count('core', implemented, '核心玩法 ' + row.name);
    count('playable', action, '玩家操作 ' + row.name);
    if (!implemented) gaps.push('缺少实现依据 ' + row.id);
    return { ...row, implementation: implemented ? '已实现' : trace ? '制作中' : '尚未制作',
      playability: action ? '可操作' : '待验证', verification: implemented && !missing.length ? '通过' : '待验证',
      evidence: action ?? null, missing: [!implemented && '缺少实际操作或判定', ...missing].filter(Boolean).join('、') };
  });
  for (const target of targets) {
    count(target.metric, passed.has(target.id), target.id + ' · ' + target.description);
    if (!cases.has(target.caseId)) gaps.push('未通过自动用例 ' + target.caseId);
  }
  for (const [i, loop] of loops.entries()) count('loops', !partial && verified.some(events => completed(events, loop)), '完整循环 ' + (i + 1));
  const metrics = Object.entries(counts).map(([key, result]) => ({ label: dimensions[key], ...result,
    ...(!result.total && { reason: absent[key] }) }));
  const flow = loops.map(loop => ['正常入口', ...loop.map(id => byId.get(id).name), '结果', '下一轮'].join(' → '));
  const results = targets.map(row => ({ id: row.id, caseId: row.caseId, observed: observationsById.get(row.id),
    runtime: failed.has(row.id) ? '失败' : passed.has(row.id) ? '通过' : '待验证', automation: cases.has(row.caseId) ? '通过' : '待验证' }));
  return { scopeVersion: scope.scopeVersion, results, checklist, metrics, gaps: [...new Set(gaps)], flow,
    links: targets.filter(t => t.metric === 'links' && passed.has(t.id)).map(t => t.description),
    coreCount: counts.core.total, total: features.length, implementedCount: checklist.filter(row => row.implementation === '已实现').length,
    playableCount: actions.size, automation: automation ? '通过 ' + cases.size + ' 个用例' : '待验证' };
}

/** 真实入口与送审副本必须逐字节一致，各份报告须指向同一可玩版本和范围。 */
export function verifyGraybox(repo, work, data, checkGameplay, diagnostic = false) {
  const run = evidence(repo, work, data.runRef, '运行记录', 1024 * 1024);
  const plan = work.visual?.modulePlanRef ?? work.modulePlanRef;
  if (run?.status !== 'PASS' || run.workItemId !== work.workItemId || run.projectId !== work.projectId || run.stack !== work.stack
    || run.productionBatchId !== work.productionBatchId || !plan || run.modulePlanRef?.path !== plan.path) {
    incomplete('运行记录与工作项、方案、批次不一致或未通过');
  }
  const gameplay = checkGameplay(run.gameplayIds);
  const sample = evidence(repo, work, run.sampleRef, '可玩样本');
  if (new Set([sample.path, run.logRef?.path, data.runRef.path, plan.path]).size !== 4
    || /\.(png|jpe?g|gif|webp|mp4|mov|md|pdf|txt|log|csv|svg|docx?)$/iu.test(sample.path)) {
    incomplete('须分别提供可玩灰盒样本和独立运行输出，不能用截图、视频或方案代替');
  }
  validateGraybox('run', run);
  const scope = assertFrozenGrayboxScope(repo, work);
  if (run.scopeVersion !== scope.scopeVersion || run.entryRef.path === sample.path ||
    new Set([run.automationRef.path, sample.path, run.logRef.path, data.runRef.path, plan.path]).size !== 5) {
    incomplete('范围、入口或证据版本不一致');
  }
  if ((work.visual?.stage ?? work.moduleStage) === 'V1') {
    freezeProductionDependencies(repo, { ...work }, inspectProductionDependencySource);
    const entry = readReferenced(repo, run.entryRef, '灰盒实际工程入口');
    // 入口与验收样本是不同文件。送审当下直接对照两者，后续仍从已归档的样本回放。
    if (!readFileSync(repoPath(repo, entry.path).absolute).equals(readFileSync(repoPath(repo, sample.path).absolute))) {
      incomplete('实际入口与可玩样本内容不一致');
    }
    if (fileIdentityKey(repo, entry.path).startsWith(fileIdentityKey(repo, reviewStageRoot(work, 'V1')) + '/')) {
      incomplete('请绑定工程中的用户可操作入口');
    }
  }
  const trace = evidence(repo, work, run.logRef, '运行输出', 16 * 1024 * 1024);
  const automation = evidence(repo, work, run.automationRef, '自动化报告', 8 * 1024 * 1024);
  for (const [kind, report] of Object.entries({ trace, automation })) {
    validateGraybox(kind, report);
    if (report.version !== run.version || report.scopeVersion !== scope.scopeVersion || report.samplePath !== sample.path) {
      incomplete('实际运行和自动化报告必须绑定同一版本、样本和范围');
    }
  }
  const partial = data.mode === 'partial';
  const result = evaluateGraybox(scope, trace, automation, partial);
  if (partial && (!result.implementedCount || !result.results.some(row => row.id.startsWith('function:')
    && row.runtime === '通过' && row.automation === '通过'))) incomplete('局部验证也须具备实际功能判定与对应的自动化用例');
  if (!diagnostic && (!result.playableCount || (!partial && result.gaps.length))) {
    incomplete(result.gaps.slice(0, 12).join('，') || '无玩家操作');
  }
  // 诊断报告还需展示范围，复用本次已核验的清单，避免再次读取全部项目文件。
  return { ...(diagnostic && scope), ...result, version: run.version, entry: run.entry + ' · ' + run.entryRef.path, controls: run.controls,
    gameplay, placeholders: data.implementation, sample: sample.path, log: run.logRef.path };
}
