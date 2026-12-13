import { createHash } from 'node:crypto';
import { readJson } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { readEntityReviewReset } from './entity-review-reset.mjs';
import { assertFinalizedModuleEntityReview } from './module-entity-review.mjs';
import { needsFoundationData, readFoundationData } from './foundation-data.mjs';
import { validateSceneApproval } from './scene-design-contract.mjs';
import { needsSketchReview } from './v2-sketch-labels.mjs';

const visualReviews = {
  V2: ['V2', 'target', '正式稿选稿'],
  V3Decomposition: ['V3', 'decomposition', '拆解审阅'],
  V3Layout: ['V3', 'layout', '布局审阅'],
  V4: ['V4', 'imported-assets', '资源导入审阅'],
  V5: ['V5', 'runtime-acceptance', '模块运行验收'],
};

/** 标识符属于卡片，同批次的新决定通过指纹区分。 */
function specialRow(workItemPath, options) {
  const id = createHash('sha256').update(JSON.stringify([workItemPath, options.kind])).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify([options.decision, options.source])).digest('hex');
  return { id, workItemPath, phaseId: 'scene-production', fingerprint, ...options };
}

/** 专项结果必须仍绑定当前模块，且以工作项登记的实际文件摘要为准。 */
function boundRecord(repo, work, ref, label, requireObject = true) {
  if (!ref) return null;
  try {
    const path = productionIdentity(repo, ref, label);
    const record = readJson(repo, path, label);
    return record.workItemId === work.workItemId && (!requireObject || record.objectId === work.visual.objectId) ? record : null;
  } catch {
    return null;
  }
}

/** 没有交互槽的正式决定也展示出来，重置时只能通过回退计划撤销冻结引用。 */
function frozenVisualReviews(repo, workItemPath, work) {
  const visual = work.visual;
  const rows = [];
  const invalidated = new Set((work.invalidatedRefs ?? []).map((ref) => ref?.path));
  const sources = [{ reviews: visual.reviews, candidateId: visual.candidateId },
    ...(Array.isArray(visual.targets) ? visual.targets : []),
    ...(Array.isArray(visual.hud?.targets) ? visual.hud.targets : [])];
  for (const target of sources) {
    // 目标清单中的空位和无效条目无需审阅。
    if (!target || typeof target !== 'object') continue;
    const { reviews, targetId, candidateId } = target;
    for (const [name, [stage, purpose, title]] of Object.entries(visualReviews)) {
      const ref = reviews?.[name];
      if (!ref || invalidated.has(ref.path)) continue;
      const record = boundRecord(repo, work, ref, title);
      if (!record || record.stage !== stage || record.purpose !== purpose
        || record.targetId !== targetId || record.candidateId !== candidateId) continue;
      addFrozen(ref, record, stage, targetId ? `${targetId} · ${title}` : title, name, visual.hud?.targets?.includes(target));
    }
  }
  for (const [index, ref] of (visual.supplementalDecompositionReviews ?? []).entries()) {
    if (!ref?.path || invalidated.has(ref.path)) continue;
    const record = boundRecord(repo, work, ref, '补充稿拆解');
    if (record?.stage === 'V3' && record.purpose === 'decomposition' && record.targetId === visual.objectId
      && record.candidateId === visual.candidateId) addFrozen(ref, record, 'V3', '补充稿拆解 ' + (index + 1), 'supplemental');
  }
  const moduleDesign = visual.moduleDesignReviewRef;
  if (moduleDesign && visual.moduleDesignRef && !invalidated.has(moduleDesign.path)) {
    const record = boundRecord(repo, work, moduleDesign, '模块设计稿审阅', false);
    if (record?.stage === 'V2' && record.subjectRef?.path === visual.moduleDesignRef?.path
      && record.subjectRef?.sha256 === visual.moduleDesignRef.sha256) addFrozen(moduleDesign, record, 'V2', '模块设计稿审阅');
  }
  // 纯场景路线的人工确认由领域合同持有，不一定存在配套的交互卡。
  if (['world-2d', 'world-3d'].includes(visual.designRoute)) {
    const world = visual.designRoute === 'world-3d';
    const contract = boundRecord(repo, work, world ? visual.domainEvidenceRef : visual.sceneDesignRef, '场景合同');
    if (contract) {
      const spaceBasis = world ? [contract.blockoutRef, contract.blockoutRunRef] : [contract.layoutRef, contract.layoutRunRef];
      const approvals = [
        ['spaceApprovalRef', 'V2', '空间方案确认', 'space-baseline', contract.spatialSpecRef, [...spaceBasis, contract.reviewRef]],
        ['directionApprovalRef', 'V2', '场景视觉方向', 'visual-direction', contract.directionRef, [contract.spaceApprovalRef]],
        ['displayApprovalRef', 'V5', '正式场景运行验收', 'runtime-acceptance', contract.formalSceneRef, [contract.formalRunRef, work.assetReviewRef]],
      ];
      for (const [key, stage, title, purpose, subjectRef, basis] of approvals) {
        const ref = contract[key];
        if (!ref || invalidated.has(ref.path)) continue;
        try {
          validateSceneApproval(repo, work, ref, { stage, purpose, subjectRef, basisRefs: basis.filter(Boolean) });
          addFrozen(ref, readJson(repo, ref.path, title), stage, title, key);
        } catch { /* 无效的旧场景依据不能作为可重置的人工决定。 */ }
      }
    }
  }
  return rows;

  /** 核对决定格式并保留消息身份，供列表合并同一决定。 */
  function addFrozen(ref, record, visualStage, title, reviewKey = 'moduleDesignReviewRef', hud = false) {
    const decision = String(record.decision).toUpperCase();
    if (record.schemaVersion !== '1.0' || !['APPROVED', 'REJECTED'].includes(decision)
      || typeof record.userMessageRef !== 'string' || !record.userMessageRef.trim()) return;
    rows.push(specialRow(workItemPath, {
      kind: `frozen:${ref.path}`, visualStage, title, decision, resettable: false, frozen: true,
      resetReason: '此决定已登记为工作项的冻结依据。',
      source: ref, reviewPath: ref.path, userMessageRef: record.userMessageRef, reviewKey, targetId: record.targetId, hud,
      summary: record.userText, feedback: record.feedback, selectedId: record.candidateId,
    }));
  }
}

/** 阶段 4 只展示本轮实际清单和有效决定，冻结后以同一个引用供各模块读取。 */
function foundationDataReview(repo, workItemPath, work) {
  let contract;
  try { contract = readFoundationData(repo, work); } catch { return []; }
  const { plan, ref, reviewPath } = contract;
  const { records, noDataReason } = plan.dataLayer;
  let decision = 'PENDING';
  try {
    readFoundationData(repo, work, { requireApproved: true });
    decision = plan.entityReview ? 'APPROVED' : 'NOT_REQUIRED';
  } catch { /* 有无效回执的草案仍需继续审阅。 */ }
  const resettable = decision === 'APPROVED' && !work.globalDataRef && ['PROPOSAL', 'REVIEW'].includes(work.globalState);
  return [specialRow(workItemPath, {
    kind: 'foundation-data', phaseId: 'foundation-engineering', title: '全局数据实体审阅', decision, resettable,
    source: ref, reviewPath: plan.entityReview ? reviewPath : ref.path,
    summary: records.length ? records.map(({ name, id }) => name || id).join('、') : noDataReason,
    resetReason: decision === 'APPROVED' && !resettable ? '全局数据已经作为实施依据冻结。' : undefined,
  })];
}

/** 草图审阅和实体终审各有自己的登记合同，分别显示实际决定。 */
export function listSpecialWorkshopReviewResults(repo, workItemPath, work) {
  if (needsFoundationData(work)) return foundationDataReview(repo, workItemPath, work);
  if (work.stageId !== 'scene-production' || !work.visual) return [];
  const visual = work.visual;
  const rows = [];
  const plan = boundRecord(repo, work, visual.modulePlanRef, '模块方案');
  if (plan?.entityReview || plan?.dataLayer?.records?.length) {
    let sealed = false;
    try {
      assertFinalizedModuleEntityReview(plan);
      sealed = Boolean(plan.entityReview?.finalizationDecisionRef) && !readEntityReviewReset(repo, plan);
    } catch { /* 未封存或摘要对不上，不视为有效确认。 */ }
    const resettable = sealed && visual.stage === 'V1' && ['PROPOSAL', 'REVIEW', 'RETURN', 'BLOCKED'].includes(work.globalState);
    rows.push(specialRow(workItemPath, {
      kind: 'entity-review', visualStage: 'V1', title: '数据实体审阅', decision: sealed ? 'APPROVED' : 'PENDING',
      resettable, resetReason: sealed && !resettable ? '此实体决定已进入后续模块阶段。' : undefined,
      source: visual.modulePlanRef, reviewPath: visual.modulePlanRef.path,
      summary: `数据实体 ${Array.isArray(plan.dataLayer?.records) ? plan.dataLayer.records.length : 0} 项`,
    }));
  }
  const draft = boundRecord(repo, work, visual.displayPlanDraftRef, 'V2 草图');
  if (draft || visual.displayPlanReviewRef) {
    const record = boundRecord(repo, work, visual.displayPlanReviewRef, 'V2 草图审阅');
    const decision = record?.stage === 'V2' && record.purpose === 'display-plan'
      && ['APPROVED', 'REJECTED'].includes(record.decision) ? record.decision : 'PENDING';
    const requiresReview = needsSketchReview(draft);
    if (decision !== 'PENDING' || requiresReview) {
      const resettable = decision !== 'PENDING' && visual.stage === 'V2'
        && ['PROPOSAL', 'REVIEW'].includes(work.globalState) && !visual.moduleDesignReviewRef;
      rows.push(specialRow(workItemPath, {
        kind: 'display-plan', visualStage: 'V2', title: '多状态草图审阅', decision, resettable,
        resetReason: decision !== 'PENDING' && !resettable ? '草图决定已交给下一环或工作项当前不能重新送审。' : undefined,
        source: visual.displayPlanReviewRef ?? visual.displayPlanDraftRef, reviewPath: visual.displayPlanReviewRef?.path,
        feedback: decision === 'REJECTED' ? record.feedback : undefined,
      }));
    }
  }
  return rows.concat(frozenVisualReviews(repo, workItemPath, work));
}
