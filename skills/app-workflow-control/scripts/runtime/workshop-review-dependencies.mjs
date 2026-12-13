import { STAGES, VISUAL_STAGES } from './constants.mjs';
import { readJson } from './io.mjs';
import { listProjectWorkshopReviewResults } from './project-review-card.mjs';
import { listGenericWorkshopReviewResults } from './stage5-review-tools.mjs';
import { listSpecialWorkshopReviewResults } from './workshop-special-review-results.mjs';
import { releaseResetBlocked } from './workshop-reset-state.mjs';
import { consumesReview } from './stage5-review-records.mjs';

/** 同一人工决定在交互槽和冻结依据中只显示一次，回退时两处必须同时处理。 */
export function reviewNodes(repo, path, work, scope) {
  // 工坊会单独解析活动依赖；普通单卡接口的全仓保守拦截不能用来判定本项是否要回退。
  const rows = [...listProjectWorkshopReviewResults(repo, path, work),
    ...listGenericWorkshopReviewResults(repo, path, work, { ...scope, dependenciesOnly: true })];
  const decisions = new Map(rows.filter((row) => row.userMessageRef)
    .map((row) => [row.visualStage + ':' + row.userMessageRef, row]));
  for (const row of listSpecialWorkshopReviewResults(repo, path, work)) {
    const owner = row.frozen && decisions.get(row.visualStage + ':' + row.userMessageRef);
    if (!owner) rows.push(row);
    else (owner.frozenRows ??= []).push(row);
  }
  return rows;
}

/** 不可核验的决定不能通过级联绕过材料校验。已冻结的有效决定可通过返工重新审阅。 */
export function resetRestriction(work, row) {
  if (releaseResetBlocked(work)) return '已经进入实际发布，保留发布记录，不能回滚。';
  if (!['APPROVED', 'REJECTED'].includes(row.decision)) return row.resetReason || row.reason || '当前没有可重置的决定。';
  if (row.sourceChanged) return row.reason || '材料已变化，请重新审阅。';
  if (row.visualStage && work.visual && VISUAL_STAGES.indexOf(row.visualStage) > VISUAL_STAGES.indexOf(work.visual.stage)) {
    return '请先完成当前视觉阶段。';
  }
  if (/无法完整核对|无法核对|超出检查上限|版本已变化/.test(row.resetReason)) return row.resetReason;
}

/** 用户看到的卡片与真实依赖分别按工作项路径、阶段及批次识别。 */
export function describeNode(row, workItemPath, work) {
  return { id: row.id, title: row.title, workItemPath, workItemId: work.workItemId,
    stage: row.visualStage ?? row.phaseId, decision: row.decision };
}

/** 返回该节点实际签发的确认身份，不以同一份输入材料判定两个审阅互相依赖。 */
export function nodeRefs(row) {
  const refs = [row.decisionRef, row.reviewRef, row.source, ...(row.frozenRows ?? []).map((item) => item.source)]
    .filter((ref) => ref?.path);
  return refs.map((ref) => row.userMessageRef ? { ...ref, userMessageRef: row.userMessageRef } : ref);
}

/** 仅在目标可识别时缩小范围。未标目标的整体验收仍依赖本模块全部输入。 */
function sameTarget(left, right) {
  const a = targets(left);
  const b = targets(right);
  return !a.length || !b.length || a.some((id) => b.includes(id));
}

/** 多目标确认可共用一张卡，范围取全部已核验的目标。 */
function targets(row) {
  return [row.targetId, ...(row.frozenRows ?? []).map((item) => item.targetId)].filter(Boolean);
}

/** HUD 局部修改不作废独立的三维世界模型及生产规格。 */
export function hudOnly(row) {
  return row.hud || (row.frozenRows?.length > 0 && row.frozenRows.every((item) => item.hud));
}

/** 必须整体重新确认的组合由实际工作流定义，同级素材、帧动画和独立目标不互相撤销。 */
function follows(upstream, row, manifest) {
  if (upstream.phaseId !== row.phaseId) return false;
  const refs = nodeRefs(upstream);
  if (consumesReview(row.decompositionDecisionRef, refs) || consumesReview(manifest, refs)) return true;
  const kind = upstream.kind;
  if (row.phaseId === STAGES[3]) {
    if (row.kind === 'global-style-sketches') return kind === 'global-style' && !manifest?.styleDecisionRef;
    if (row.kind === 'global-character-design') return kind === 'global-style-sketches' && !manifest?.sketchDecisionRef;
    if (row.kind === 'global-visual-baseline') return ['global-style', 'global-style-sketches', 'global-character-design'].includes(kind);
    return row.kind === 'foundation-review' && kind !== 'foundation-review';
  }
  if (!row.visualStage || !sameTarget(upstream, row)) return false;
  if (hudOnly(upstream) && ['native-handoff', 'model-breakdown'].includes(row.kind)) return false;
  if (row.visualStage !== upstream.visualStage) return VISUAL_STAGES.indexOf(row.visualStage) > VISUAL_STAGES.indexOf(upstream.visualStage);
  if (kind === 'entity-review') return row.kind === 'module-plan';
  if (upstream.reviewKey === 'spaceApprovalRef') return row.reviewKey !== 'spaceApprovalRef';
  if (kind === 'display-plan') return row.kind === 'formal-design' || (row.frozen && row.reviewKey !== 'spaceApprovalRef');
  if (upstream.reviewKey === 'V3Decomposition' || kind === 'decomposition') {
    if (row.decompositionDecisionRef) return false;
    return row.reviewKey === 'V3Layout' || (row.kind === 'layout' && upstream.reviewId === row.reviewId);
  }
  if (row.visualStage !== 'V4') return false;
  // 同阶段按资产区分；跨资产组合只有显式引用或未限定范围的整体验收会被联动。
  if (upstream.assetId && row.assetId && upstream.assetId !== row.assetId) return false;
  if (row.kind === 'integration-review' || row.reviewKey === 'V4') return kind !== 'integration-review' && !upstream.frozen;
  return kind === 'model-breakdown' && row.kind === 'asset-review' && upstream.reviewId === (row.assetId ?? row.reviewId);
}

/** 迭代到依赖闭包，不依赖目录遍历顺序，也不会重复处理多个父节点共享的下游。 */
export function affectedNodes(repo, rows, selected) {
  const manifests = new Map(rows.filter((row) => row.manifestRef)
    .map((row) => [row.id, readJson(repo, row.manifestRef.path, '当前审阅清单')]));
  const affected = new Set([selected]);
  for (const parent of affected) {
    for (const row of rows) {
      if (!affected.has(row) && follows(parent, row, manifests.get(row.id))) affected.add(row);
    }
  }
  return [...affected];
}
