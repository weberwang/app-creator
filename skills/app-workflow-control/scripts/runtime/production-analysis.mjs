import { createHash } from 'node:crypto';
import { fileIdentityKey, readReference, WorkflowError } from './io.mjs';
import { normalizeQuality } from './workshop-scoring.mjs';
import { qualitySummary } from './workshop-quality-overview.mjs';

/** V0 只投影分析表，避免把方案中的其他技术字段或审阅材料带入卡片。 */
const fields = {
  operation: '用户操作', shared: '共用能力与模板', changes: '独有变化', sources: '内容来源和集合',
  samples: '代表样本与边界', dependencies: '生产依赖', review: '本次要确认的差异', verification: '验证范围',
};

/** 没有独有变化等情况应说明沿用范围和理由，单个占位词不能代替分析。 */
function meaningful(value) {
  return typeof value === 'string' && value.trim()
    && !/^(?:无|不适用|待定|待补充|待确认|暂无|通过|同上|tbd|todo|n\/?a|null|[-—.。…]+)[。！!]?$/iu.test(value.trim());
}

/** 只允许分析量表的五项等权判断，总分从本次依据重新计算。 */
function analysisQuality(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['criteria', 'suggestions', 'target'].includes(key))
    || !Array.isArray(input.criteria) || input.criteria.some(row =>
      (row?.method !== undefined && row.method !== 'ai') || (row?.weight !== undefined && row.weight !== 1))) {
    throw new WorkflowError('productionAnalysisQuality 仅接受五项等权 AI 评分、建议和可选目标');
  }
  const { target, ...item } = input;
  return normalizeQuality({ ...(target !== undefined && { target }),
    items: [{ id: 'productionAnalysis', label: 'V0 生产分析', rubric: 'productionAnalysis', ...item }] });
}

/** 草稿展示与正式送审共用同一检查，允许多个同类功能共用一行，禁止漏项和重复归属。 */
function inspectProductionAnalysis(plan) {
  const issues = [];
  /** 限制错误列表长度，避免批量错误挤占工坊消息。 */
  function issue(message) {
    if (issues.length < 20) issues.push(message.slice(0, 300));
    else if (issues.length === 20) issues.push('还有其他缺口，请补齐后重新检查。');
  }
  const functions = new Set();
  for (const entry of Array.isArray(plan?.entries) ? plan.entries : []) {
    if (entry?.kind !== 'function') continue;
    if (typeof entry.id !== 'string' || !entry.id.trim() || functions.has(entry.id)) issue('方案功能编号为空或重复');
    else functions.add(entry.id);
  }
  if (!functions.size) issue('请在 entries 中列出本次功能');
  const source = Array.isArray(plan?.productionAnalysis) ? plan.productionAnalysis : [];
  if (!source.length) issue('请补齐 productionAnalysis 分析表');
  const seen = new Set();
  const covered = new Set();
  const rows = source.map((row, index) => {
    const name = '第 ' + (index + 1) + ' 行';
    const ids = Array.isArray(row?.functionIds) ? row.functionIds : [];
    const functionIds = ids.filter(id => typeof id === 'string' && id.trim());
    let valid = functionIds.length > 0 && functionIds.length === ids.length;
    if (!valid) issue(name + '须提供有效的 functionIds');
    for (const id of functionIds) {
      if (!functions.has(id) || seen.has(id)) {
        issue(name + (seen.has(id) ? '重复关联功能 ' : '引用未知功能 ') + id);
        valid = false;
        covered.delete(id);
      }
      seen.add(id);
    }
    const result = { functionIds };
    const values = new Set();
    for (const [key, label] of Object.entries(fields)) {
      const value = typeof row?.[key] === 'string' ? row[key].trim() : '';
      result[key] = value;
      if (!meaningful(value) || values.has(value)) {
        issue(name + '「' + label + '」须填写独立的具体说明');
        valid = false;
      }
      values.add(value);
    }
    if (valid) for (const id of functionIds) covered.add(id);
    return result;
  });
  for (const id of functions) if (!seen.has(id)) issue('未覆盖功能 ' + id);
  let quality;
  if (plan?.productionAnalysisQuality !== undefined) {
    try { quality = analysisQuality(plan.productionAnalysisQuality); }
    catch (error) { issue('专项评分无效，' + error.message); }
  }
  const status = !source.length ? 'missing' : issues.length ? 'incomplete' : 'ready';
  return { status, issues, rows, functionCount: functions.size, coveredCount: covered.size,
    ...(status === 'ready' && quality && { quality }) };
}

/** V0 无需人工审批，只有分析缺口或无效输入会阻止 V1 送审。 */
export function assertProductionAnalysis(plan) {
  const { issues } = inspectProductionAnalysis(plan);
  if (issues.length) throw new WorkflowError('V0 生产分析未完成，请打开阶段 5 对应模块的 V0 卡片。' + issues.slice(0, 3).join('，'));
}

/** 从已绑定方案的同一份字节核对来源和评分。旧版本、撤销或跨模块引用不能继续显示分数。 */
export function readProductionAnalysis(repo, work) {
  const stage = work.visual?.stage ?? work.moduleStage;
  if (!stage || work.workflowMode === 'light') return;
  const ref = work.visual?.modulePlanRef ?? work.modulePlanRef;
  const empty = { rows: [], coveredCount: 0, functionCount: 0, editable: false };
  if (!ref) return { ...empty, status: 'missing', issues: ['请先填写生产分析并绑定模块方案 modulePlanRef。'] };
  const stale = { ...empty, status: 'stale', issues: ['模块方案已变化、失效或无法读取，请核对并重新绑定当前方案。'] };
  try {
    const invalidated = new Set((work.invalidatedRefs ?? []).map(item => fileIdentityKey(repo, item.path)));
    const file = ref.sha256 && readReference(repo, ref, invalidated);
    if (!file) return stale;
    const plan = JSON.parse(file.bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if ((plan.workItemId !== undefined && plan.workItemId !== work.workItemId)
      || (plan.projectId !== undefined && plan.projectId !== work.projectId)
      || (plan.stack !== undefined && plan.stack !== work.stack)
      || (plan.objectId !== undefined && plan.objectId !== work.visual?.objectId)) return stale;
    const analysis = inspectProductionAnalysis(plan);
    if (Buffer.byteLength(JSON.stringify(analysis)) > 4 * 1024 * 1024) {
      return { ...stale, issues: ['生产分析超出卡片容量，请精简说明后重新绑定。'] };
    }
    if (analysis.quality) {
      const qualityKey = createHash('sha256').update(JSON.stringify([
        work.projectId, work.workItemId, work.evidenceRoot, file.path, ref.sha256, analysis.quality,
      ])).digest('hex');
      Object.assign(analysis.quality, { sourceVersion: ref.sha256, qualityKey });
    }
    const editable = stage === 'V1' && !work.modulePlanDecisionRef
      && ['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW'].includes(work.globalState);
    return { ...analysis, editable };
  } catch { return stale; }
}

/** 概览只显示独立的 V0 进度和评分，不计入 V1 审阅均分。 */
export function productionAnalysisSummary(analysis) {
  if (!analysis) return;
  const { status, functionCount, coveredCount, quality } = analysis;
  return { status, functionCount, coveredCount, ...(quality && { quality: qualitySummary(quality) }) };
}
