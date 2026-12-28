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
  const rows = [...listProjectWorkshopReviewResults(repo, path, work, scope?.phaseId),
    ...listGenericWorkshopReviewResults(repo, path, work, { ...scope, dependenciesOnly: true })];
  const decisions = new Map(rows.filter((row) => row.userMessageRef)
    .map((row) => [row.visualStage + ':' + row.userMessageRef, row]));
  for (const row of listSpecialWorkshopReviewResults(repo, path, work, scope)) {
    const owner = row.frozen && decisions.get(row.visualStage + ':' + row.userMessageRef);
    if (!owner) rows.push(row);
    else (owner.frozenRows ??= []).push(row);
  }
  return rows;
}

/** 不可核验的决定不能通过级联绕过材料校验。已冻结的有效决定可通过返工重新审阅。 */
export function resetRestriction(work, row) {
  if (releaseResetBlocked(work)) return '已经进入实际发布，保留发布记录，不能回滚。';
  if (!['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(row.decision)) return row.resetReason || row.reason || '当前没有可重置的决定。';
  if (row.sourceChanged) return row.reason || '材料已变化，请重新审阅。';
  if (row.visualStage && (work.visual || work.moduleStage) && VISUAL_STAGES.indexOf(row.visualStage) > VISUAL_STAGES.indexOf(work.visual?.stage ?? work.moduleStage)) {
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

/** 目标、资产和生产批次是不同维度，任一已知范围不相交就不能凭流程关系推导消费。 */
function overlappingScope(left, right) {
  if (left.productionBatchId && right.productionBatchId && left.productionBatchId !== right.productionBatchId) return false;
  const leftAsset = asset(left);
  const rightAsset = asset(right);
  if (leftAsset && rightAsset && leftAsset !== rightAsset) return false;
  const a = targets(left);
  const b = targets(right);
  return !a.length || !b.length || a.some((id) => b.includes(id));
}

/** 模型拆分合同将审阅号固定为资产编号，其他卡的审阅号只是本卡身份。 */
function asset(row) {
  return row.assetId ?? (row.kind === 'model-breakdown' ? row.reviewId : undefined);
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
export function follows(upstream, row, manifest) {
  if (upstream.phaseId !== row.phaseId) return false;
  const refs = nodeRefs(upstream);
  if (consumesReview(row.decompositionDecisionRef, refs) || consumesReview(manifest, refs)) return true;
  const kind = upstream.kind;
  if (row.phaseId === STAGES[3]) {
    // 独立的实体、风格和加载稿仅按上方的真实引用相连。撤销整份数据决定后仍须重验基础工程。
    if (kind === 'foundation-data') return row.kind === 'foundation-review';
    if (row.kind === 'global-style-sketches') return kind === 'global-style' && !manifest?.styleDecisionRef;
    if (row.kind === 'global-art-boards') return kind === 'global-style-sketches' && !manifest?.sketchDecisionRef;
    if (['global-character-design', 'global-ui-standards'].includes(row.kind)) return kind === 'global-art-boards' && !manifest?.artDecisionRef;
    if (row.kind === 'global-visual-baseline') return !manifest?.artDecisionRef
      && ['global-style', 'global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design'].includes(kind);
    return row.kind === 'foundation-review' && kind !== 'foundation-review';
  }
  if (!row.visualStage || !upstream.visualStage) return false;
  // V4 整卡绑定本轮执行证据和生产分组。回退原生产输入后，不能用旧的整体验收放行。
  if (row.kind === 'runtime-acceptance' && upstream.visualStage !== 'V4') return true;
  if (!overlappingScope(upstream, row)) return false;
  if (hudOnly(upstream) && ['native-handoff', 'model-breakdown'].includes(row.kind)) return false;
  if (row.visualStage !== upstream.visualStage) {
    // 草图与控制器交稿链都冻结 V1 方案。其余跨阶段材料只沿上面核实的决定引用传播。
    return kind === 'module-plan' && row.visualStage === 'V2'
      && (row.kind === 'module-art-design' || row.kind === 'display-plan' || (row.kind === 'formal-design' && row.reviewId === 'visual-target'));
  }
  // 同一工作项的方案消费批次选择，事后收尾消费原 V4 验收，反向重置不能撤回上游。
  if (kind === 'content-plan') return row.kind === 'module-plan';
  if (kind === 'runtime-acceptance') return row.kind === 'version-scope';
  if (kind === 'entity-review') return row.kind === 'module-plan';
  if (kind === 'display-plan') return row.kind === 'formal-design';
  if (kind === 'decomposition') return row.kind === 'layout' && !row.decompositionDecisionRef && upstream.reviewId === row.reviewId;
  if (row.visualStage !== 'V2') return false;
  // 内容图集须先核实母稿。拆解卡的指定底图可以证明使用了原稿，普通共享附件不能。
  if (kind === 'formal-design') {
    if (row.kind === 'formal-design') return upstream.reviewId === 'visual-target' && row.reviewId === 'content-design';
    if (row.kind === 'decomposition') {
      const source = manifest?.items?.find(item => item.id === 'approved-v2-source')?.image;
      return Boolean(source?.sha256 && upstream.items?.some(item => item.image?.path === source.path && item.image.sha256 === source.sha256));
    }
  }
  if (row.kind === 'integration-review') {
    // 未限定范围的接入验收覆盖全部生产结果；指定资产或目标时，必须能定位到对应的生产输入。
    if ((asset(row) && !asset(upstream)) || (targets(row).length && !targets(upstream).length && !asset(row))) return false;
    return kind !== 'integration-review' && !upstream.frozen;
  }
  return kind === 'model-breakdown' && row.kind === 'asset-review' && upstream.reviewId === (row.assetId ?? row.reviewId);
}

/** 迭代到依赖闭包，不依赖目录遍历顺序，也不会重复处理多个父节点共享的下游。 */
export function affectedNodes(repo, rows, selected) {
  const manifests = new Map(rows.filter((row) => row.manifestRef)
    .map((row) => [row.id, readJson(repo, row.manifestRef.path, '当前审阅清单')]));
  const affected = new Set([selected]);
  for (const parent of affected) {
    const batch = manifests.get(parent.id)?.productionBatchId;
    const source = batch ? { ...parent, productionBatchId: batch } : parent;
    for (const row of rows) {
      if (affected.has(row)) continue;
      const manifest = manifests.get(row.id);
      const target = manifest?.productionBatchId ? { ...row, productionBatchId: manifest.productionBatchId } : row;
      if (follows(source, target, manifest)) affected.add(row);
    }
  }
  return [...affected];
}
