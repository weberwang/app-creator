import { createHash } from 'node:crypto';
import { readJson, WorkflowError } from './io.mjs';
import { workshopLevelPlan } from './app-workshop-preview-summary.mjs';
import { workshopDesignStatus } from './app-workshop-state.mjs';
import { listWorkshopCardReviews } from './workshop-review-results.mjs';
import { qualitySummary, summarizeReviewQuality } from './workshop-quality-overview.mjs';
import { readOutputQuality } from './workshop-output-quality.mjs';
import { productionAnalysisSummary, readProductionAnalysis } from './production-analysis.mjs';
import { requirementExploration } from './requirement-exploration.mjs';
import { v0ReviewRecord } from './v0-review.mjs';
import { findEntityPanelToken } from './module-entity-panel-links.mjs';
import { persistentModulePhase } from './task-policy.mjs';
import { getWorkSource } from './work-source.mjs';

/** 绑定本轮全部有效拒绝，卡片排序变化不影响返修身份，同批次重审也不会沿用旧决定。 */
function repairKeyFor(work, visualStage, rejected) {
  // 通用卡的已提交版本通过历史身份和独立决定路径区分，草图卡另有工作项登记的版本。
  const decisions = rejected.map((row) => JSON.stringify([
    row.id, row.kind, row.historyId, row.reviewVersion, row.reviewPath, row.batchId,
    row.kind === 'display-plan' ? [work.visual?.displayPlanDraftRevision, work.visual?.displayPlanReviewRef?.sha256] : null,
  ])).sort();
  return createHash('sha256').update(JSON.stringify([
    work.projectId, work.workItemId, work.revision, work.stageId, visualStage, work.globalState,
    work.evidenceRoot, work.returnRecord, decisions,
  ])).digest('hex');
}

/** 概览和详情共用本次已核验的审阅，旧阶段的决定只能回看。 */
export function moduleRepair(item, work, visualStage, reviews, batchId) {
  if (item.stageId !== 'scene-production' || work.stageId !== item.stageId || work.projectId !== item.projectId
    || work.workItemId !== item.id || work.globalState !== item.state || (item.visualStage ?? undefined) !== visualStage
    || (work.visual?.stage ?? work.moduleStage) !== visualStage) return;
  const identity = { workItemId: item.id, title: item.title, ...(visualStage && { visualStage }) };
  if (work.globalState === 'RETURN') {
    const record = work.returnRecord;
    // 回退后的历史审阅没有按当前材料复核，不能为其签发批次入口。
    if (record?.resolvedAt !== null || batchId !== undefined) return;
    return { ...identity, repairKey: repairKeyFor(work, visualStage, []),
      ...(typeof record.reason === 'string' && record.reason && { reason: record.reason }),
      ...(typeof record.returnState === 'string' && record.returnState && { returnState: record.returnState }) };
  }
  // 仅这些状态会核验当前批次。PASSED 后仍可追加验收，原意见由 reviews.feedback 展示。
  if (!['PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING', 'PASSED'].includes(work.globalState)) return;
  let invalidated;
  const rejected = [];
  for (const row of reviews) {
    if (row.decision !== 'REJECTED' || row.visualStage !== visualStage || row.sourceChanged || row.recheck) continue;
    if (row.reviewPath && Array.isArray(work.invalidatedRefs)) {
      invalidated ??= new Set(work.invalidatedRefs.map((ref) => ref?.path));
      if (invalidated.has(row.reviewPath)) continue;
    }
    rejected.push(row);
  }
  if (!rejected.length || (batchId !== undefined && !rejected.some((row) => row.batchId === batchId))) return;
  return { ...identity, repairKey: repairKeyFor(work, visualStage, rejected) };
}

/** 登记、投递与领取均重新核对实际工作项，客户端只能指定已展示的指纹和可选批次。 */
export function verifyModuleRepair(root, workItemPath, work, repairKey, batchId, options) {
  if (work.stageId !== 'scene-production' || getWorkSource(work) !== workItemPath) {
    throw new WorkflowError('返修消息须绑定阶段 5 的原工作项');
  }
  const visualStage = work.visual?.stage ?? work.moduleStage;
  const item = { id: work.workItemId, title: work.objective, projectId: work.projectId,
    stageId: work.stageId, state: work.globalState, visualStage };
  const reviews = listWorkshopCardReviews(root, workItemPath, work, work.stageId, visualStage, undefined, options);
  // 新审阅和上游阻断可能在卡片打开后出现，旧按钮不能越过这些操作。
  if (reviews.some((row) => row.recheck || ['PENDING', 'ROUTES_SELECTED'].includes(row.decision))) {
    throw new WorkflowError('审阅状态已变化，请刷新工坊后核对返修进度');
  }
  const repair = moduleRepair(item, work, visualStage, reviews, batchId);
  if (!repair || repair.repairKey !== repairKey) throw new WorkflowError('返修依据已变化，请刷新工坊后重试');
  return repair;
}

/** 聚焦只在本项目摘要中定位，不能把外部路径当作待打开的工作项。 */
export function readModulePage(root, dashboard, { offset = 0, limit = 10, focusPath } = {}) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 30) {
    throw new WorkflowError('模块偏移量须为非负整数，每页须为 1 至 30 项');
  }
  const modules = dashboard.current ? dashboard.workItems.filter(item => item.stageId === 'scene-production'
    && item.projectId === dashboard.current.projectId) : [];
  // 先按工作项文件的修改时间全局倒序，再定位和分页。同一时间按标识和路径固定顺序，避免跨页跳动。
  modules.sort((left, right) => right.updatedAt - left.updatedAt
    || left.id.localeCompare(right.id, 'en') || left.path.localeCompare(right.path, 'en'));
  const total = modules.length;
  const focus = focusPath ? modules.findIndex(item => item.path === focusPath) : -1;
  // 原末页随删除操作消失时回到最后一个有效页，避免只剩空列表而无法返回。
  if (focus >= 0) offset = Math.floor(focus / limit) * limit;
  else if (offset >= total) offset = Math.floor(Math.max(0, total - 1) / limit) * limit;
  const page = modules.slice(offset, offset + limit);
  // 仅当前页可以打开工作项、方案和审阅槽。缓存的摘要不能授权读取刚替换的其他模块。
  const loaded = new Map();
  for (const item of page) {
    try {
      const work = readJson(root, item.path, '工作项');
      if (work.projectId === item.projectId && work.workItemId === item.id && work.stageId === item.stageId
        && (work.visual?.stage ?? work.moduleStage ?? null) === (item.visualStage ?? null)) loaded.set(item.path, work);
    } catch { /* 下方按单项不可用处理。 */ }
  }
  const sources = [...loaded.values()].filter(work => work?.moduleChanges?.length);
  // 归档决定变更实际影响了谁。页外同栈来源尚未核对时，不能把局部依据算出的分数当作当前评分。
  const incompleteStacks = new Set(modules.filter(item => item.hasModuleChanges && !loaded.has(item.path)).map(item => item.stack));
  const moduleOverview = page.map((item) => {
    try {
      const work = loaded.get(item.path);
      if (!work) throw new WorkflowError('工作项已变化，请刷新工坊');
      const levelPlan = workshopLevelPlan(root, work);
      const stage = item.visualStage || undefined;
      // 与阶段详情共用本轮校验结果，避免再扫描一次所有模块清单和审阅槽。
      const reviews = listWorkshopCardReviews(root, item.path, work, 'scene-production', stage)
        .filter((review) => review.decision !== 'PENDING' || !['PASSED', 'COMPLETE'].includes(item.state));
      const repair = moduleRepair(item, work, stage, reviews);
      const entries = reviews.map(({ id, historyId, title, decision, summary, feedback, kind, batchId, reviewVersion, quality }) => {
        const openable = decision === 'PENDING' && Boolean((batchId && reviewVersion)
          || (kind === 'display-plan' && Number.isSafeInteger(work.visual?.displayPlanDraftRevision))
          || (kind === 'entity-review' && findEntityPanelToken(root, item.path, work.visual?.modulePlanRef?.path)));
        return { id, historyId, title, decision, openable, ...(kind && { kind, visualStage: stage }),
          ...(batchId && { batchId }), ...(quality && { quality: qualitySummary(quality) }),
          ...(summary && { summary: summary.slice(0, 500) }),
          ...(feedback && { feedback: feedback.slice(0, 500) }) };
      });
      // V0 与当前 V 阶段并列展示，优先处理会阻止正式送审的建议，不改工作项的实际进度。
      const exploration = requirementExploration(root, work, item.path);
      const v0 = v0ReviewRecord(root, item, work, exploration);
      if (v0) entries.unshift(v0);
      // 轻量模块没有 V1 至 V4，仍需独立读取 V0 的需求和生产分析。
      const productionAnalysis = productionAnalysisSummary(readProductionAnalysis(root, work, { sources, workItemPath: item.path, exploration }));
      if (productionAnalysis && incompleteStacks.has(item.stack)) {
        delete productionAnalysis.quality;
        delete productionAnalysis.delta;
        delete productionAnalysis.analysisBasis;
        productionAnalysis.partial = true;
      }
      const summary = dashboard.visualStages?.find(({ id }) => id === stage)?.summary || '继续当前工作项';
      const guidance = persistentModulePhase(work) ? '使用持续模式（/persistent）。' + summary : summary;
      const autonomous = stage === 'V2' || stage === 'V3';
      const nextStep = item.state === 'COMPLETE' ? '本工作项已完成'
        : v0 ? '等待确认 V0 需求与盈利建议'
        : productionAnalysis?.requirementsPending ? '请先在 V0 核对需求分析与待确认建议。'
        : productionAnalysis && productionAnalysis.status !== 'ready' ? '请先在 V0 补齐生产分析。'
        : autonomous ? guidance
        : entries.some(({ decision, openable }) => decision === 'PENDING' && !openable)
        ? '待审材料尚未建立可打开的审阅卡，请继续送审' : entries.some(({ decision }) => decision === 'PENDING')
        ? '等待审阅' : item.state === 'REVIEW' ? '等待送审' : guidance;
      // 生产产出可独立于审阅交付，不能与审阅卡重复计入均分。
      const quality = summarizeReviewQuality(reviews);
      const outputQuality = qualitySummary(readOutputQuality(root, item.path, item.stageId, stage));
      const stateLabel = workshopDesignStatus(root, work).label ?? item.stateLabel;
      return { workItemPath: item.path, workItemId: item.id, title: item.title, state: item.state, stateLabel,
        ...(productionAnalysis && { productionAnalysis }),
        ...(quality && { quality }), ...(outputQuality && { outputQuality }),
        ...(levelPlan && { levelPlan }), ...(repair && { repair }),
        ...(stage && { visualStage: stage }), ...(item.blocking?.length && { blockedReason: item.blocking[0] }), nextStep, reviews: entries };
    } catch {
      return { workItemPath: item.path, workItemId: item.id, title: item.title, state: item.state, stateLabel: item.stateLabel,
        ...(item.visualStage && { visualStage: item.visualStage }), unavailable: true, reviews: [] };
    }
  });
  return { moduleOverview, modulePage: { offset, limit, total } };
}
