import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { STAGES, VISUAL_STAGES } from './constants.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { loadWork } from './workflow.mjs';
import { validateWork } from './validation.mjs';
import { planEntityReviewReset } from './entity-review-reset.mjs';
import { consumesReview, previewFields, readReferenced } from './stage5-review-records.mjs';
import { planWorkshopReset, releaseResetBlocked } from './workshop-reset-state.mjs';
import { planProjectReviewReset, planStyleReviewReset } from './workshop-project-reset.mjs';
import { findReviewConsumers, isReviewFrozen } from './workshop-review-consumers.mjs';
import { affectedNodes, describeNode, hudOnly, nodeRefs, resetRestriction, reviewNodes } from './workshop-review-dependencies.mjs';

/** 只给已核实的活动槽换代。保留原决定文件供历史回看，清除旧导出和临时选择。 */
function pendingSlot(repo, row) {
  const path = row.evidenceRoot + '/stage5-card-reviews/' + row.id + '.json';
  const old = readJson(repo, path, '审阅槽');
  const fingerprint = createHash('sha256').update(JSON.stringify(old)).digest('hex');
  if (fingerprint !== row.fingerprint) throw new WorkflowError('审阅决定已变化，请重新预览');
  const generation = createHash('sha256').update('reset:' + fingerprint).digest('hex').slice(0, 32)
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  return { path, value: { schemaVersion: old.schemaVersion, slotKey: old.slotKey, generation, manifestRef: old.manifestRef,
    ...previewFields(old),
    reviewStage: old.reviewStage, reviewKind: row.kind, reviewId: row.reviewId, resetStage: row.visualStage ?? String(STAGES.indexOf(row.phaseId) + 1),
    ...(old.invalidInputs?.length && { invalidInputs: old.invalidInputs }),
    ...(old.decompositionDecisionRef && { decompositionDecisionRef: old.decompositionDecisionRef }) } };
}

/** 把仍有效的上游引用移出本轮作废清单，不动更早的历史。 */
function preserve(next, object, key, ref) {
  if (!ref || !object) return;
  object[key] = structuredClone(ref);
  next.invalidatedRefs = next.invalidatedRefs.filter((entry) => entry.path !== ref.path);
}

/** 普通阶段回退按层清除，单项回退需精确保留仍有效的同级目标和上游草图。 */
function preserveVisualInputs(work, next, affected, keepFrozen) {
  const original = work.visual;
  const visual = next.visual;
  if (!visual) return;
  const invalid = new Set(affected.flatMap(nodeRefs).map((ref) => ref.path));
  // 空间确认在标准 V2 方向返工中沿用；明确选择空间本身时须同时解除原冻结记录。
  for (const row of affected.flatMap((card) => [card, ...(card.frozenRows ?? [])])) {
    if (row.reviewKey !== 'spaceApprovalRef') continue;
    for (const ref of [row.source, visual.sceneDesignRef]) {
      if (ref && !next.invalidatedRefs.some((item) => item.path === ref.path)) next.invalidatedRefs.push({ path: ref.path, state: 'V2' });
    }
    delete visual.sceneDesignRef;
  }
  /** 只恢复与失效节点无关的同一份引用。 */
  function keep(object, key, ref) {
    if (ref && !invalid.has(ref.path)) preserve(next, object, key, ref);
  }
  if (original.supplementalDecompositionReviews) {
    const retained = [];
    for (const ref of original.supplementalDecompositionReviews) {
      if (keepFrozen.has(ref.path)) keep(retained, retained.length, ref);
      else if (!next.invalidatedRefs.some((entry) => entry.path === ref.path)) {
        next.invalidatedRefs.push({ path: ref.path, state: 'V3Decomposition' });
      }
    }
    if (retained.length) visual.supplementalDecompositionReviews = retained;
    else delete visual.supplementalDecompositionReviews;
  }
  if (visual.stage === 'V1' && (affected.some((row) => row.kind === 'entity-review') || keepFrozen.has(original.modulePlanRef?.path))) {
    preserve(next, visual, 'modulePlanRef', original.modulePlanRef);
  }
  if (visual.stage === 'V2') {
    preserve(next, visual, 'displayPlanDraftRef', original.displayPlanDraftRef);
    keep(visual, 'displayPlanReviewRef', original.displayPlanReviewRef);
    // 仅正式稿返工时，原草图决定的身份包含目录和草案版本，两者都要保留。
    if (visual.displayPlanReviewRef) {
      visual.displayPlanDraftRevision = original.displayPlanDraftRevision;
      (next.reviewStageRoots ??= {}).V2 = work.reviewStageRoots?.V2 ?? work.evidenceRoot;
    } else if (visual.displayPlanDraftRef) visual.displayPlanDraftRevision = next.revision;
  }
  // 场景、页面和 HUD 各自保存决定；布局返工不撤销同目标的拆解。
  const pairs = [[original, visual]];
  for (const [before, after] of [[original.targets, visual.targets], [original.hud?.targets, visual.hud?.targets]]) {
    for (const target of before ?? []) pairs.push([target, after?.find((item) => item.targetId === target.targetId)]);
  }
  for (const [before, after] of pairs) {
    if (!after) continue;
    for (const [key, ref] of Object.entries(before.reviews ?? {})) {
      if (!ref) continue;
      if (invalid.has(ref.path)) {
        // 部分路线将 HUD 与场景分开保存，组合回退时同样要撤销命中的界面决定。
        delete after.reviews?.[key];
        if (!next.invalidatedRefs.some((item) => item.path === ref.path)) next.invalidatedRefs.push({ path: ref.path, state: key });
        continue;
      }
      // 不复活缺失或无法核验、未出现在保留列表中的冻结决定。
      if (!after.reviews?.[key] && !keepFrozen.has(ref.path)) continue;
      keep(after.reviews ??= {}, key, ref);
      if (key === 'V2' && before.candidateId) after.candidateId = before.candidateId;
      if (key === 'V4') keep(after, 'assetReviewRef', before.assetReviewRef);
    }
  }
}

/** 冻结的全局实体重新编辑时把草案和审计拷入新轮次，避免覆盖历史合同。 */
function copyGlobalDraft(repo, row, next, writes) {
  for (const [name, source] of [['global-data.json', row.source.path], ['global-data-review.json', row.reviewPath]]) {
    if (name === 'global-data-review.json' && source === row.source.path) continue;
    if (!source || !existsSync(repoPath(repo, source).absolute)) continue;
    const path = next.evidenceRoot + '/' + name;
    if (existsSync(repoPath(repo, path).absolute)) throw new WorkflowError('重置目标已存在，请核对全局数据目录');
    writes.push({ path, value: readJson(repo, source, '全局数据草案') });
  }
}

/** 决定被执行、冻结或后续阶段消费时，重建最早受影响的工作项状态。 */
function rewindItem(repo, item, target, reason, selected) {
  const { work, workItemPath, rows, affected, writes } = item;
  const plan = planWorkshopReset(repo, workItemPath, work, target, reason, { hud: selected && hudOnly(selected) });
  const next = plan.nextWork;
  item.next = next;
  item.stages = plan.affectedStages;
  if (plan.archive) writes.push({ path: plan.archive.path, value: plan.archive.state });
  // 证据目录独立轮换，原签名保持有效；已失效的槽在同一事务中换代。
  if (work.reviewStageRoots) next.reviewStageRoots = { ...work.reviewStageRoots };
  for (const row of rows) {
    if (row.manifestRef) (next.reviewStageRoots ??= {})[row.visualStage ?? String(STAGES.indexOf(row.phaseId) + 1)] = row.evidenceRoot;
  }
  if (work.workItemType === 'FOUNDATION') {
    next.foundationStyleReviewRoot = work.foundationStyleReviewRoot ?? work.evidenceRoot;
    const data = rows.find((row) => row.kind === 'foundation-data');
    if (data && (affected.includes(data) || !work.globalDataRef)) copyGlobalDraft(repo, data, next, writes);
    else if (work.globalDataRef && selected) preserve(next, next, 'globalDataRef', work.globalDataRef);
    const visual = !selected || affected.some((row) => row.kind.startsWith('global-'));
    if (visual) {
      delete next.foundationVisualRef;
      delete next.globalVisualBaselineRef;
    } else preserve(next, next, 'foundationDesignPreviewRef', work.foundationDesignPreviewRef);
  }
  if (work.visual) {
    const keepFrozen = new Set(rows.filter((row) => !affected.includes(row)).flatMap(nodeRefs).map((ref) => ref.path));
    preserveVisualInputs(work, next, affected, keepFrozen);
  }
  if (work.integrationEvidenceRef) delete next.integrationEvidenceRef;
  if (!selected && work.finalIntegrationRef) {
    // 仅保留追溯路径，重新验收并显式绑定前不得当作有效发布依据。
    next.returnRecord.previousFinalIntegrationRef = work.finalIntegrationRef;
    delete next.finalIntegrationRef;
  }
  next.returnRecord.invalidatedRefs = next.invalidatedRefs;
}

/** V1 实体封存、V2 草图和通用卡片使用各自原有的存储合同。 */
function prepareWrites(repo, item, input) {
  const { affected, writes, work, workItemPath } = item;
  for (const row of affected) {
    if (row.manifestRef) writes.push(pendingSlot(repo, row));
    if (row.kind === 'global-style') writes.push(...planStyleReviewReset(repo, workItemPath, work, row));
    if (row.decision !== 'APPROVED' && row.decision !== 'REJECTED') continue;
    if (row.kind === 'foundation-data' || row.kind === 'entity-review') {
      item.locks.push(row.source.path);
      const plan = readJson(repo, row.source.path, '实体决定');
      writes.push(planEntityReviewReset(repo, plan, input.reason, input.resetAt));
    }
    if (row.kind === 'display-plan' && item.next === work) {
      const next = item.next = structuredClone(work);
      (next.invalidatedRefs ??= []).push({ path: row.source.path, state: 'V2' });
      delete next.visual.displayPlanReviewRef;
      next.visual.displayPlanDraftRevision = ++next.revision;
    }
  }
}

/** 只向消费者传播本次真正失效的引用，不通过项目编号或阶段先后猜测关联。 */
function invalidRefs(item) {
  const { work, next, affected, workItemPath } = item;
  const refs = affected.flatMap(nodeRefs);
  if (work === next) return refs;
  refs.push({ path: workItemPath });
  for (const [key, value] of Object.entries(work)) {
    if (value?.path && !isDeepStrictEqual(value, next[key])) refs.push(value);
  }
  for (const [key, value] of Object.entries(work.visual ?? {})) {
    if (value?.path && !isDeepStrictEqual(value, next.visual?.[key])) refs.push(value);
  }
  for (const [key, value] of Object.entries(work.gameStageRefs ?? {})) {
    if (value?.path && !next.gameStageRefs?.[key]) refs.push(value);
  }
  return refs;
}

/** 处于已通过、冻结或实际执行状态的工作项不能只删除卡片决定。 */
function needsRewind(repo, workItemPath, work, selected, affected) {
  if (work.visual && selected.visualStage !== work.visual.stage) return true;
  if (['PASSED', 'COMPLETE', 'INTEGRATING', 'RELEASE_APPROVAL_REQUIRED'].includes(work.globalState)) return true;
  if (affected.some((row) => row.frozen || row.frozenRows?.length)) return true;
  if (affected.some((row) => row.decision !== 'PENDING' && row.resettable === false)) return true;
  if (isReviewFrozen(repo, workItemPath, work, affected.filter((row) => row.manifestRef))) return true;
  if (selected.kind === 'global-style' && work.planningRef) return true;
  return selected.kind === 'module-plan' && !work.visual && !['PROPOSAL', 'REVIEW'].includes(work.globalState);
}

/** 计划阶段不落盘；确认必须重新加载所有决定、消费关系及回退计划。 */
export function planReviewReset(repo, input) {
  const { workItemPath, reviewId, reason } = input;
  const work = loadWork(repo, workItemPath);
  const rows = reviewNodes(repo, workItemPath, work);
  const selected = rows.find((row) => row.id === reviewId);
  if (!selected) throw new WorkflowError('指定审阅已变化，请刷新工坊后重新预览');
  const restriction = resetRestriction(work, selected);
  if (restriction) throw new WorkflowError(restriction);
  const origin = { workItemPath, work, rows, next: work, writes: [], locks: [workItemPath], stages: [] };
  if (work.workItemType === 'PROJECT') {
    const project = planProjectReviewReset(repo, workItemPath, work, rows, selected, reason);
    origin.next = project.nextWork;
    origin.affected = rows.filter((row) => project.affectedIds.includes(row.id));
    origin.writes = project.writes;
    if (work !== origin.next) origin.stages = origin.next.transitionHistory.at(-1).resetProductStages;
  } else {
    origin.affected = affectedNodes(repo, rows, selected);
    if (needsRewind(repo, workItemPath, work, selected, origin.affected)) {
      rewindItem(repo, origin, work.visual?.stage ? selected.visualStage : work.stageId, reason, selected);
    }
    prepareWrites(repo, origin, input);
  }
  const items = [origin];
  const warnings = [];
  const refs = invalidRefs(origin);
  for (const consumer of findReviewConsumers(repo, workItemPath, work, refs)) {
    const { work: dependent, workItemPath: path, targetStage } = consumer;
    if (releaseResetBlocked(dependent)) {
      if (dependent.globalState !== 'COMPLETE') throw new WorkflowError('下游正在发布，请待发布结束后重新预览。');
      warnings.push('保留已发布的工作项「' + dependent.workItemId + '」和实际发布记录。');
      continue;
    }
    const cards = reviewNodes(repo, path, dependent);
    if (consumer.reviewIds?.length) {
      const roots = cards.filter((row) => consumer.reviewIds.includes(row.id));
      if (roots.length !== consumer.reviewIds.length) throw new WorkflowError('关联审阅已变化，请重新预览');
      const affected = [...new Set(roots.flatMap((row) => affectedNodes(repo, cards, row)))];
      const item = { ...consumer, next: dependent, rows: cards, affected, writes: [], locks: [path], stages: [] };
      prepareWrites(repo, item, input);
      items.push(item);
      continue;
    }
    const affected = cards.filter((row) => !dependent.visual
      || VISUAL_STAGES.indexOf(row.visualStage) >= VISUAL_STAGES.indexOf(targetStage));
    const item = { ...consumer, rows: cards, affected, writes: [], locks: [path] };
    rewindItem(repo, item, targetStage, reason);
    if (dependent.foundationVisualRef && refs.some((ref) => ref.path === dependent.foundationVisualRef.path)) {
      delete item.next.foundationVisualRef;
      delete item.next.globalVisualBaselineRef;
      if (item.next.visual?.hud) delete item.next.visual.hud.globalVisualBaselineRef;
    }
    prepareWrites(repo, item, input);
    items.push(item);
  }
  const withdrawn = items.flatMap((item) => item.affected.flatMap(nodeRefs));
  for (const item of items) {
    // 旧决定文件保留供回看，但不能再作为另一张卡的放行凭据。
    for (const { value } of item.writes) {
      if (!value.resetStage || !value.slotKey) continue;
      const manifest = JSON.parse(readReferenced(repo, value.manifestRef, '受影响的清单', 1024 * 1024).bytes);
      const inputs = withdrawn.filter((ref) => consumesReview(manifest, [ref]));
      if (inputs.length) value.invalidInputs = [...(value.invalidInputs ?? []), ...inputs];
    }
    if (item.next === item.work) continue;
    validateWork(item.next, { repo });
    item.writes.push({ path: item.workItemPath, value: item.next });
  }
  const affectedReviews = [];
  const retainedReviews = [];
  for (const item of items) {
    for (const row of item.rows) {
      const group = item.affected.includes(row) ? affectedReviews : retainedReviews;
      group.push(describeNode(row, item.workItemPath, item.work));
    }
  }
  const locks = [...new Set(items.flatMap((item) => item.locks))].sort();
  const hash = createHash('sha256').update(JSON.stringify([input, items, warnings])).digest('hex');
  return { items, selected, affectedReviews, retainedReviews, warnings, locks, hash };
}
