import { GAME_STACKS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { getWorkMonetization } from './work-source.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';

/** 一版游戏只占用一个验收槽。顺序同时决定卡片导航、评分对象及复验范围。 */
const sections = [
  ['scope', '7.1 需求与内容完整性', 'overall'],
  ['playthrough', '7.2 完整流程试玩', 'overall'],
  ['balance', '7.3 数值平衡与成长节奏', 'gameplay'],
  ['experience', '7.4 视觉与交互体验', 'ui'],
  ['operations', '7.5 盈利模式与运营体验', 'product'],
  ['performance', '7.6 性能与稳定性', 'engineering'],
  ['summary', '7.7 综合评估与确认'],
];
const signals = { fun: '核心乐趣', depth: '内容深度', dropoff: '可能流失的节点', replay: '继续游玩的动力' };
const states = { PASS: '已通过', HUMAN: '待人工体验', FAIL: '需修复', PENDING: '待验证', NA: '不适用' };

/** 阶段 6 和非游戏工作项沿用自己的工程验收要求。 */
export function isGameFinal(work) {
  return work?.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final' && GAME_STACKS.includes(work.stack);
}

/** 控制器和送审清单共用同一套编号，避免另设七个工程阶段。 */
export function gameAcceptancePlan(work) {
  if (!isGameFinal(work)) return;
  return { review: 'workflow_evidence_review', reviewId: 'final-acceptance', stage: '7', kind: 'final-acceptance',
    mode: 'all', checks: sections.map(([id, label, rubric]) => ({ id, label, ...(rubric && { rubric }) })),
    ...(work.integrationScopeRef && { integrationScopeRef: work.integrationScopeRef }),
    ...(work.integrationEvidenceRef && { integrationEvidenceRef: work.integrationEvidenceRef }) };
}

/** 缺少主观判断时只列检查点，不能把空结论展示为已验证。 */
function statement(value, label, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /^(?:-|待定|待补充|无|N\/A)$/iu.test(value.trim())) {
    throw new WorkflowError(label + '须填写具体依据');
  }
  return value.trim();
}

/** 只解析通过路径、摘要和大小校验的当前候选材料。 */
function record(repo, read, ref, work, label) {
  const { bytes } = read(repo, ref, label, 8 * 1024 * 1024);
  let value;
  try { value = JSON.parse(bytes); } catch { throw new WorkflowError(label + '须为有效 JSON'); }
  if (value?.schemaVersion !== '1.0' || value.workItemId !== work.workItemId || value.projectId !== work.projectId || value.stack !== work.stack) {
    throw new WorkflowError(label + '与当前游戏最终集成工作项不匹配');
  }
  return value;
}

/** 按冻结用例核对候选和独立运行记录，不能用同名的旧报告或其他用例替代。 */
function candidateCases(repo, read, work) {
  const scope = record(repo, read, work.integrationScopeRef, work, '阶段 7 最终集成范围');
  const report = record(repo, read, work.integrationEvidenceRef, work, '阶段 7 最终集成回归证据');
  if (!Array.isArray(scope.cases) || !scope.cases.length || !Array.isArray(report.cases)) {
    throw new WorkflowError('阶段 7 缺少冻结用例或回归结果');
  }
  const cases = new Map();
  for (const entry of scope.cases) {
    if (typeof entry?.caseId !== 'string' || !entry.caseId.trim() || cases.has(entry.caseId) || !Array.isArray(entry.objectIds) || !entry.objectIds.length) {
      throw new WorkflowError('阶段 7 冻结用例须唯一并指明覆盖对象');
    }
    cases.set(entry.caseId, { objects: JSON.stringify([...entry.objectIds].sort()) });
  }
  for (const entry of report.cases) {
    const expected = cases.get(entry?.caseId);
    if (!expected || expected.ref || !Array.isArray(entry.objectIds) || JSON.stringify([...entry.objectIds].sort()) !== expected.objects) {
      throw new WorkflowError('阶段 7 回归用例与冻结范围不一致');
    }
    const actual = record(repo, read, entry.evidenceRef, work, '阶段 7 用例 ' + entry.caseId);
    if (actual.caseId !== entry.caseId || !Array.isArray(actual.objectIds) || JSON.stringify([...actual.objectIds].sort()) !== expected.objects) {
      throw new WorkflowError('阶段 7 用例证据与对应对象不一致');
    }
    Object.assign(expected, { ref: entry.evidenceRef, passed: actual.status === 'PASS' });
  }
  return { cases, complete: report.status === 'PASS' && [...cases.values()].every(entry => entry.passed) };
}

/** 性能门槛由本项目给出，耗时上限和帧率下限按不同方向核算，不从得分推断通过。 */
function performanceMetrics(metrics, notes) {
  if (!Array.isArray(metrics) || !metrics.length || metrics.length > 32) throw new WorkflowError('7.6 须提供实际性能指标 metrics');
  let passed = true;
  for (const metric of metrics) {
    const name = statement(metric?.name, '7.6 指标名', 80);
    const unit = statement(metric.unit, '7.6 单位', 30);
    const { actual, limit, rule } = metric;
    if (!Number.isFinite(actual) || !Number.isFinite(limit) || actual < 0 || limit < 0 || !['min', 'max'].includes(rule)) {
      throw new WorkflowError('7.6 须填写非负实测值、预算和 min/max 方向');
    }
    const ok = rule === 'max' ? actual <= limit : actual >= limit;
    if (!ok) passed = false;
    notes.push(name + ' · ' + actual + ' ' + unit + '，要求 ' + (rule === 'max' ? '≤' : '≥') + ' ' + limit + ' ' + unit + (ok ? '' : '（未达标）'));
  }
  return passed;
}

/** 不适用必须有范围依据。试玩与视觉只可交给用户体验，程序不能替用户标记通过。 */
function checkSection(work, item, label, candidate, covered, notes, sameRef) {
  const { id, status, caseIds, artifacts } = item;
  if (typeof status !== 'string' || !Object.hasOwn(states, status)) throw new WorkflowError(label + ' 验收状态无效');
  const human = id === 'playthrough' || id === 'experience';
  const blocked = status === 'FAIL' || status === 'PENDING';
  if (status === 'NA') {
    if (!['balance', 'operations'].includes(id) || caseIds !== undefined || !artifacts?.length) {
      throw new WorkflowError(label + ' 不允许跳过或缺少不适用依据');
    }
    const mode = getWorkMonetization(work);
    if (id === 'operations' && mode && mode !== 'none') throw new WorkflowError('7.5 已选盈利方案不能标为不适用');
    return;
  }
  if (!blocked && human !== (status === 'HUMAN')) throw new WorkflowError(label + ' 人工体验项须为 HUMAN，不能代替用户确认');
  if (!Array.isArray(caseIds) || !caseIds.length || new Set(caseIds).size !== caseIds.length) {
    throw new WorkflowError(label + ' 须关联本轮用例 caseIds');
  }
  for (const caseId of caseIds) {
    const entry = candidate.cases.get(caseId);
    if (!entry) throw new WorkflowError(label + ' 引用了范围外用例 ' + caseId);
    if (!blocked && (!entry.passed || !artifacts?.some(ref => sameRef(ref, entry.ref)))) {
      throw new WorkflowError(label + ' 须在 artifacts 绑定本轮独立 PASS 用例证据 ' + caseId);
    }
    covered.add(caseId);
  }
  notes.push('关联用例 · ' + caseIds.join('、'));
  if (id === 'playthrough' && (!blocked || item.signals)) {
    for (const [key, title] of Object.entries(signals)) notes.push(title + ' · ' + statement(item.signals?.[key], label + ' ' + title));
  }
  if (id === 'performance' && (!blocked || item.metrics !== undefined)) {
    if (!performanceMetrics(item.metrics, notes) && !blocked) throw new WorkflowError('7.6 性能实测未达到预算，不能标记 PASS');
  }
  if (blocked) notes.push('下一步 · ' + statement(item.action, label + ' 修复或补证动作'));
}

/** 七项复用原审阅卡、退回和历史机制，7.7 的结论始终从前六项和回归证据重新计算。 */
export function gameAcceptance(repo, work, manifest, items, { read, display, sameRef }) {
  if (!isGameFinal(work) || manifest.kind !== 'final-acceptance') return;
  if (manifest.reviewId !== 'final-acceptance' || manifest.stage !== '7' || items.length !== sections.length
    || sections.some(([id], index) => items[index].id !== id)) {
    throw new WorkflowError('游戏整体验收须用固定 reviewId final-acceptance，按 7.1 至 7.7 提交七项');
  }
  for (const key of ['integrationScopeRef', 'integrationEvidenceRef']) {
    if (!sameRef(manifest[key], work[key])) throw new WorkflowError('阶段 7 验收未绑定当前候选 ' + key);
  }
  const source = candidateCases(repo, read, work);
  const checks = [];
  const covered = new Set();
  const blockers = [];
  for (const [index, [id, label]] of sections.entries()) {
    const item = manifest.items[index];
    statement(item.description, label + ' 结论或不适用原因', 4000);
    const notes = [];
    let status = item.status;
    if (id === 'summary') {
      if (item.status !== undefined) throw new WorkflowError('7.7 综合结论由系统计算，不得自行指定状态');
      if (!source.complete) blockers.push('最终回归尚未全部通过');
      const missing = [...source.cases.keys()].filter(key => !covered.has(key));
      if (missing.length) blockers.push('未覆盖用例 ' + missing.join('、'));
      status = blockers.length ? 'PENDING' : 'HUMAN';
      notes.push(blockers.length ? '尚不能确认 · ' + blockers.join('、') : '请实际试玩，核对视觉与操作手感后一次确认本版。');
    } else {
      checkSection(work, item, label, source, covered, notes, sameRef);
      if (status === 'FAIL' || status === 'PENDING') blockers.push(label);
    }
    checks.push({ id, label, status });
    if (display) {
      // 历史也存入用户看到的检查点，避免回看时读取新一版项目资料。
      items[index].title = label;
      items[index].description = [states[status], ...notes, items[index].description].join('\n\n');
      items[index].descriptionHtml = renderWorkshopMarkdown(items[index].description);
    }
  }
  return { checks, canApprove: !blockers.length, candidate: work.integrationEvidenceRef.sha256.slice(0, 12) };
}

/** 整体分复用评分卡的完整对象均分。不适用项不占分母，最终决定不参与评分。 */
export function checkAcceptanceQuality(acceptance, quality) {
  if (!acceptance || !quality) return;
  const applicable = acceptance.checks.filter(entry => entry.status !== 'NA' && entry.id !== 'summary');
  if (quality.items.length !== applicable.length || applicable.some(({ id }) => {
    const item = quality.items.find(entry => entry.id === id);
    return !item || item.rubric !== sections.find(section => section[0] === id)[2];
  })) throw new WorkflowError('阶段 7 评分须覆盖全部适用项，按 7.1 至 7.6 使用对应编号和量表，7.7 不重复计分');
  for (const item of quality.items) {
    // 只有用户能评实际手感和画面。自动测量可独立给分，不能替代人工评价。
    if (['playthrough', 'experience'].includes(item.id) && !item.criteria?.some(entry => entry.method === 'human' && entry.score === null)) {
      throw new WorkflowError('7.2 试玩和 7.4 视觉交互评分必须保留待用户填写的人工维度');
    }
    if (item.id === 'performance' && !item.criteria?.some(entry => entry.method === 'measured')) {
      throw new WorkflowError('7.6 性能评分必须保留实测维度，缺数据时填 null');
    }
  }
}
