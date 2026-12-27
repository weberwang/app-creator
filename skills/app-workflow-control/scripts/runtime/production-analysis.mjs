import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, readReference, repoPath, WorkflowError } from './io.mjs';
import { normalizeQuality } from './workshop-scoring.mjs';
import { qualitySummary } from './workshop-quality-overview.mjs';
import { projectAnalysis } from './production-analysis-delta.mjs';
import { validateModuleChanges } from './module-change-history.mjs';
import { isLightModule } from './task-policy.mjs';
import { assertRequirementExploration, requirementExploration, requirementsPending } from './requirement-exploration.mjs';

/** V0 只投影分析表，避免把方案中的其他技术字段或审阅材料带入卡片。 */
const fields = {
  operation: '用户操作', shared: '共用能力与模板', changes: '独有变化', sources: '内容来源和集合',
  samples: '代表样本与边界', dependencies: '生产依赖', review: '本次要确认的差异', verification: '验证范围',
};

/** 没有独有变化等情况应说明沿用范围和理由，单个占位词不能代替分析。 */
function meaningful(value) {
  return typeof value === 'string' && value.trim()
    && !/^(?:无|不适用|待定|待补充|待确认|暂无|通过|同上|跳过|略|暂缓|无须分析|无需分析|skip|tbd|todo|n\/?a|null|[-—.。…]+)[。！!]?$/iu.test(value.trim());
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

/** 概览、文档及方案检查复用同一份分析，待验证事实只进入工作版。 */
export function currentProductionAnalysis(repo, work, plan, options = {}) {
  const { plan: projected, delta, facts } = projectAnalysis(repo, work, plan, options);
  const analysis = inspectProductionAnalysis(projected);
  if (!delta) return analysis;
  const analysisBasis = createHash('sha256').update(JSON.stringify([
    work.projectId, work.stack, work.workItemId, analysis.rows, delta.removedIds, facts,
    delta.items.map(({ status, ...item }) => item),
  ])).digest('hex');
  if (delta.qualityStale) delete analysis.quality;
  // 专项评分按分析内容单独保存。登记转为生效不换分，撤回或修改后只读匹配的依据。
  const path = ratingPath(analysisBasis);
  if (!options.localOnly && analysis.status === 'ready' && existsSync(repoPath(repo, path).absolute)) {
    try {
      const saved = readJson(repo, path);
      if (saved.analysisBasis !== analysisBasis) throw new WorkflowError('专项评分依据不匹配');
      analysis.quality = analysisQuality(saved.productionAnalysisQuality);
      delta.qualityStale = false;
    } catch {
      delete analysis.quality;
      delta.qualityStale = true;
    }
  }
  return { ...analysis, delta, analysisBasis };
}

/** 存储位置只由内部计算的摘要决定，不允许评分请求指定输出路径。 */
function ratingPath(basis) {
  return '.workflow-control/production-analysis/' + basis + '.json';
}

/** 仅登记 AI 对当前增量的评分，不触碰方案、工作项、批准记录或验收状态。 */
export async function rateProductionAnalysis(repo, work, spec) {
  const card = readProductionAnalysis(repo, work);
  if (!card?.analysisBasis || !(work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef)
    || card.status !== 'ready' || spec.analysisBasis !== card.analysisBasis
    || Object.keys(spec).some(key => !['analysisBasis', 'productionAnalysisQuality'].includes(key))) {
    throw new WorkflowError('V0 评分须单独提交并匹配当前已完成的增量分析依据，请重新读取 status');
  }
  analysisQuality(spec.productionAnalysisQuality);
  await atomicWriteJson(repo, ratingPath(card.analysisBasis), spec, { maxBytes: 256 * 1024 });
}

/** 轻量任务只有一个执行单元，用其真实编号覆盖本次工作，不另造 V1 功能清单。 */
function lightAnalysisPlan(plan) {
  return { entries: plan.executionUnits?.map(unit => ({ kind: 'function', id: unit.unitId })),
    productionAnalysis: plan.productionAnalysis };
}

/** 轻量计划必须同时具备需求结论与完整生产分析，冻结前不写任何实施记录。 */
export function assertLightAnalysis(repo, work, plan) {
  assertRequirementExploration(repo, work);
  assertProductionAnalysis(lightAnalysisPlan(plan));
}

/** 轻量实施和设计提案没有标准模块冻结步骤，实际推进时复核同一份已绑定材料。 */
export function assertBoundAnalysis(repo, work) {
  assertRequirementExploration(repo, work);
  const card = readProductionAnalysis(repo, work);
  if (card?.status !== 'ready') throw new WorkflowError('V0 生产分析未完成。' + (card?.issues[0] ?? '请先绑定本次分析。'));
}

/** 生产分析自动检查，建议确认由两级需求拓展入口单独核对。 */
export function assertProductionAnalysis(plan, repo, work) {
  const { issues } = repo && work?.moduleChanges?.length
    ? currentProductionAnalysis(repo, work, plan, { working: true, localOnly: true }) : inspectProductionAnalysis(plan);
  if (issues.length) throw new WorkflowError('V0 生产分析未完成，请打开阶段 5 对应模块的 V0 卡片。' + issues.slice(0, 3).join('，'));
}

/** 从已绑定方案的同一份字节核对来源和评分。旧版本、撤销或跨模块引用不能继续显示分数。 */
export function readProductionAnalysis(repo, work, options = {}) {
  const stage = work.visual?.stage ?? work.moduleStage;
  const light = isLightModule(work);
  if (!light && (!stage || work.workflowMode === 'light')) return;
  const ref = light ? work.planningRef : work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef;
  const pending = (light || stage === 'V1') && requirementsPending(options.exploration
    ?? requirementExploration(repo, work, options.workItemPath));
  const empty = { rows: [], coveredCount: 0, functionCount: 0, editable: false, ...(pending && { requirementsPending: true }) };
  const stale = { ...empty, status: 'stale', issues: ['模块方案已变化、失效或无法读取，请核对并重新绑定当前方案。'] };
  try {
    // 工坊可直接读取未经过控制器加载的工作项。先核验变更归档，避免展示手改的生效状态。
    if (work.moduleChanges?.length) validateModuleChanges(repo, work);
    if (!ref) {
      if (light) return { ...empty, status: 'missing', issues: ['请在轻量实施计划中填写 productionAnalysis，关联本次执行单元。'] };
      const provisional = currentProductionAnalysis(repo, work, undefined, { ...options, working: true });
      if (provisional?.delta) return { ...empty, ...provisional };
      return { ...empty, status: 'missing', issues: ['请先填写生产分析并绑定模块方案 modulePlanRef。'] };
    }
    const invalidated = new Set((work.invalidatedRefs ?? []).map(item => fileIdentityKey(repo, item.path)));
    const file = ref.sha256 && readReference(repo, ref, invalidated);
    if (!file) return stale;
    const plan = JSON.parse(file.bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if ((plan.workItemId !== undefined && plan.workItemId !== work.workItemId)
      || (plan.projectId !== undefined && plan.projectId !== work.projectId)
      || (plan.stack !== undefined && plan.stack !== work.stack)
      || (plan.objectId !== undefined && plan.objectId !== work.visual?.objectId)) return stale;
    const analysis = light ? inspectProductionAnalysis(lightAnalysisPlan(plan))
      : currentProductionAnalysis(repo, work, plan, { ...options, working: true });
    if (Buffer.byteLength(JSON.stringify(analysis)) > 4 * 1024 * 1024) {
      return { ...stale, issues: ['生产分析超出卡片容量，请精简说明后重新绑定。'] };
    }
    if (analysis.quality) {
      const qualityKey = createHash('sha256').update(JSON.stringify([
        work.projectId, work.workItemId, file.path, ref.sha256, analysis.analysisBasis, analysis.quality,
      ])).digest('hex');
      Object.assign(analysis.quality, { sourceVersion: ref.sha256, qualityKey });
    }
    const editable = stage === 'V1' && !work.modulePlanDecisionRef && !work.moduleIncrementRef
      && ['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW'].includes(work.globalState);
    return { ...analysis, editable, ...(pending && { requirementsPending: true }) };
  } catch { return stale; }
}

/** 概览只显示独立的 V0 进度和评分，不计入 V1 审阅均分。 */
export function productionAnalysisSummary(analysis) {
  if (!analysis) return;
  const { status, functionCount, coveredCount, quality } = analysis;
  const { items, ...summary } = analysis.delta ?? {};
  return { status, functionCount, coveredCount, ...(analysis.requirementsPending && { requirementsPending: true }),
    ...(items && { delta: summary, analysisBasis: analysis.analysisBasis }),
    ...(quality && { quality: qualitySummary(quality) }) };
}
