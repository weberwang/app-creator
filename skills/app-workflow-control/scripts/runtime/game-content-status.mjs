import { existsSync, readdirSync } from 'node:fs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { bindingFor, consumesReview, currentDecision, currentSlot, readReferenced, readReviewSlotFiles, reviewStageRoot, slotKey } from './stage5-review-records.mjs';
import { assertDeliveryMinimum } from './game-content-plan.mjs';
import { deliveryProgress } from './delivery-plan.mjs';
import { assertBatchGraybox } from './game-graybox.mjs';
import { CONTENT_REVIEW, VERSION_REVIEW } from './constants.mjs';
import { bindWorkSource } from './work-source.mjs';

/** 范围批准、暂缓和取消均须由用户明确选择。 */
export const CONTENT_CHOICES = Object.freeze({ approve: '确认本批制作', defer: '暂缓本批', cancel: '取消本批' });

/** 路径和字节版本共同确定来源，复制一份相同 JSON 也不能代替当前卡片所签材料。 */
export function sameContentRef(repo, a, b) {
  return Boolean(a?.path && b?.path && a.sha256 && a.sha256 === b.sha256 &&
    fileIdentityKey(repo, a.path) === fileIdentityKey(repo, b.path));
}

/** 判断生产来源是否属于当前版本的原始范围或明确引用的前一版。 */
export function matchesProductionSource(repo, work, source, definition) {
  const actual = source.productionScopeRef;
  if (!work.productionScopeRef?.path || !actual?.path || !actual.sha256) return false;
  if (sameContentRef(repo, actual, work.productionScopeRef)) return true;
  const origin = definition?.levelOrigins?.get(fileIdentityKey(repo, actual.path));
  return Boolean(origin && origin.ref.sha256 === actual.sha256
    && definition.batchPositions.get(source.productionBatchId) < origin.count);
}

/** 只读取本轮有效决定，不用历史卡片、项目文件中的自填状态或已失效的令牌推断批准。 */
function activeReviews(repo, path, work, { choicesOnly, replacingClose } = {}) {
  const reviews = [];
  const stages = choicesOnly || work.globalState !== 'COMPLETE' ? ['V1'] : ['V1', 'V4'];
  const roots = new Set(stages.map(stage => reviewStageRoot(work, stage)));
  for (const root of roots) {
    const folder = root + '/stage5-card-reviews';
    const dir = repoPath(repo, folder, '批次审阅目录').absolute;
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json$/u.test(name)) continue;
      const file = folder + '/' + name;
      const current = readJson(repo, file, '内容批次审阅槽');
      const group = current.reviewKind === CONTENT_REVIEW;
      if (!stages.includes(current.reviewStage) || root !== reviewStageRoot(work, current.reviewStage)) continue;
      if (!group && (choicesOnly || !current.decisionRef || ![VERSION_REVIEW, 'module-plan', 'runtime-acceptance'].includes(current.reviewKind))) continue;
      if (current.reviewKind === VERSION_REVIEW && replacingClose === work.workItemId) continue;
      // 重新验收可在原路径交稿。只读归档所引用的 V4，避免旧稿在覆盖时阻塞新卡。
      if (current.reviewKind === 'runtime-acceptance' && !sameContentRef(repo, current.decisionRef, work.moduleAcceptanceRef)) continue;
      if (current.reviewKind === VERSION_REVIEW && !sameContentRef(repo, current.versionAcceptanceRef, work.moduleAcceptanceRef)) continue;
      const { slot, manifest } = readReviewSlotFiles(repo, file);
      const binding = bindingFor(repo, path, work, slot.manifestRef, manifest);
      if (manifest.workItemId !== work.workItemId || name !== slotKey(binding) + '.json' || consumesReview(manifest, slot.invalidInputs ?? [])) {
        throw new WorkflowError(`批次审阅来源与工作项 ${work.workItemId} 不符`);
      }
      const decision = currentDecision(binding, currentSlot(binding));
      // 已经打开批次选择时，即使是单模块，也不能用新的待审稿或退回稿覆盖用户的取舍。
      if (group && decision?.decision !== 'APPROVED' && sameContentRef(repo, manifest.productionScopeRef, work.productionScopeRef)) {
        reviews.push({ manifest, pending: true });
        continue;
      }
      if (decision?.decision !== 'APPROVED' || decision.reviewId !== manifest.reviewId) continue;
      if (manifest.kind === 'module-plan') {
        // 已授权的局部试验没有生产效力，不能计为整批方案，也不阻塞后续完整稿。
        if (manifest.graybox?.mode === 'partial') continue;
        if (manifest.productionBatchId !== work.productionBatchId || !manifest.items[0].artifacts?.some(ref =>
          sameContentRef(repo, ref, work.productionScopeRef))) continue;
        const planRef = work.visual?.modulePlanRef ?? work.modulePlanRef;
        if (!manifest.items[0].artifacts.some(ref => sameContentRef(repo, ref, planRef))) continue;
        readReferenced(repo, planRef, '已确认的模块方案');
        // 批次清点直接读磁盘，文件名可能不同于工作项 ID。灰盒必须核对该文件对应的玩法选择。
        assertBatchGraybox(repo, bindWorkSource(work, path), manifest, decision);
      } else if (manifest.kind === 'runtime-acceptance') {
        // 同一份工作项可重跑。清单、分组或证据换版后不能仅凭 COMPLETE 继续计入交付。
        if (!sameContentRef(repo, current.moduleRunRef, work.moduleRunRef) ||
            !sameContentRef(repo, manifest.productionGroupsRef, work.productionGroupsRef) ||
            !work.evidenceRef?.path || fileIdentityKey(repo, manifest.evidenceRef.path) !== fileIdentityKey(repo, work.evidenceRef.path) ||
            (work.evidenceRef.sha256 && work.evidenceRef.sha256 !== manifest.evidenceRef.sha256)) continue;
        readReferenced(repo, work.moduleRunRef, '已验收的运行冻结记录');
        readReferenced(repo, manifest.productionGroupsRef, '已验收的生产分组');
        readReferenced(repo, manifest.evidenceRef, '已验收的运行证据');
      } else if (!sameContentRef(repo, manifest.productionScopeRef, work.productionScopeRef)) continue;
      reviews.push({ manifest, decision, ref: slot.decisionRef });
    }
  }
  return reviews;
}

/** 同项目可有未采用的建议稿，只把具有实际范围的正式工作项列入本轮候选。 */
function contentSources(repo, work, options = {}) {
  return projectWorkItems(repo, work, ['SCENE', 'DISPLAY_LAYER', 'MODULE']).flatMap(({ path, work: source }) => {
    if (!sameContentRef(repo, source.gameProjectRef, work.gameProjectRef) || !source.productionScopeRef ||
        source.visual?.designIntent === 'proposal' || !source.productionBatchId) return [];
    if (options.choicesOnly && !sameContentRef(repo, source.productionScopeRef, work.productionScopeRef)) return [];
    // 退修可能已清空原审批引用，保留同一冻结范围的提示，不把该工作项作为批准或验收来源。
    if (source.globalState === 'RETURN' && options.returned &&
        sameContentRef(repo, source.productionScopeRef, options.origins?.get(source.productionBatchId))) {
      options.returned.add(source.productionBatchId);
    }
    const reviews = activeReviews(repo, path, source, options);
    const plans = reviews.filter(row => row.manifest.kind === 'module-plan');
    const shared = reviews.find(row => row.manifest.kind === CONTENT_REVIEW);
    const choice = shared?.pending ? 'pending' : shared?.decision.selectedId;
    if (options.choicesOnly && !choice) return [];
    // 草稿不产生制作承诺。已批复时先核对原件，不能通过删除 contentIds 隐藏已确认的旁支。
    if (!plans.length && !choice && !source.modulePlanDecisionRef) return [];
    if (plans.length || choice) {
      readReferenced(repo, source.productionScopeRef, '已确认的工作项生产范围');
    } else {
      // 未绑定内容编号的辅助 HUD 可独立交付，不能拿它的批准抵扣内容。
      const scope = readJson(repo, source.productionScopeRef.path, '工作项生产范围');
      if (!scope.batches?.some(batch => batch.batchId === source.productionBatchId && batch.contentIds?.length)) return [];
    }
    const approved = plans.some(row => sameContentRef(repo, row.ref, source.modulePlanDecisionRef));
    const acceptance = reviews.find(row => row.manifest.kind === 'runtime-acceptance' &&
      sameContentRef(repo, row.ref, source.moduleAcceptanceRef));
    const complete = approved && acceptance && source.globalState === 'COMPLETE' && (source.visual?.stage ?? source.moduleStage) === 'V4';
    const close = reviews.find(row => row.manifest.kind === VERSION_REVIEW)
      ?? (acceptance?.manifest.closeVersion && sameContentRef(repo, acceptance.manifest.productionScopeRef, source.productionScopeRef) ? acceptance : undefined);
    return [{ path, source, plans, approved, complete: Boolean(complete), close, choice,
      completeCategories: complete && Array.isArray(acceptance.manifest.completeCategories)
        && sameContentRef(repo, acceptance.manifest.productionScopeRef, source.productionScopeRef)
        ? acceptance.manifest.completeCategories : [] }];
  });
}

/** 同一份增量只有一项有效的整体决定，多个模块不能分别作出冲突的取舍。 */
function scopeChoice(repo, ref, sources) {
  const reviewed = sources.filter(row => row.choice && sameContentRef(repo, row.source.productionScopeRef, ref));
  if (reviewed.length > 1) throw new WorkflowError('同一增量范围存在多个批次决定，请仅保留牵头工作项的有效决定');
  return reviewed[0]?.choice;
}

/** 只有一批一个模块时，模块设计卡同时承担范围确认，不再增加一张批次卡。 */
export function expansionGroup(repo, result, ref) {
  const batches = [...(result.contentOrigins ?? [])].filter(([, current]) => sameContentRef(repo, current, ref)).map(([id]) => id);
  const owners = new Set(batches.flatMap(id => [...result.contentPlan.get(id).items.values()].map(entry => entry.module)));
  const deliveryPlan = result.deliveryPlans?.get(batches[0]);
  return { batches, shared: batches.length > 1 || owners.size > 1, ...(deliveryPlan && { deliveryPlan }) };
}

/** 发起 V1 或正式制作前核对范围取舍。暂缓和取消属于有效人工决定，但不授权生产。 */
export function assertBatchChoice(repo, work, result) {
  const origin = result.contentOrigins?.get(work.productionBatchId);
  if (!origin) return;
  if (!sameContentRef(repo, origin, work.productionScopeRef)) throw new WorkflowError('请在本批所属的原增量范围送审');
  const choice = scopeChoice(repo, origin, contentSources(repo, work, { choicesOnly: true }));
  if (choice === 'pending') throw new WorkflowError('已送审的 content-plan 须先由用户明确确认本批制作');
  if (choice && choice !== 'approve') throw new WorkflowError(`当前批次已选择「${CONTENT_CHOICES[choice]}」，请重新确认范围后再制作`);
  if (!choice && expansionGroup(repo, result, origin).shared) {
    // 待决批次暂不下发常规 V1 提示，仍要指出牵头工作项的分析前置。
    throw new WorkflowError('跨模块追加须先通过牵头工作项的 content-plan 统一确认范围，再分别审阅各模块差异。牵头模块送审前须完成 V0 项目与本批模块需求拓展分析、生产分析，已有记录直接复用。');
  }
}

/** 已通过 V4 的非视觉模块代表全批，视觉工作项只代表当前对象。 */
function fullyCovered(batch, sources) {
  return batch.objectIds.every(id => sources.some(row => row.complete && (!row.source.visual || row.source.visual.objectId === id)));
}

/** 非游戏集合按冻结的整版范围核对，只有该范围中有效的 V4 决定可计数。预览时仅投影当前一项。 */
export function staticContentProgress(repo, work, result, includeCurrent = false) {
  const sources = [];
  for (const { path, work: source } of projectWorkItems(repo, work, ['PAGE', 'SCENE', 'DISPLAY_LAYER', 'MODULE'])) {
    if (source.globalState !== 'COMPLETE' || (source.visual?.stage ?? source.moduleStage) !== 'V4'
      || !source.moduleAcceptanceRef || !result.batches.get(source.productionBatchId)?.collections
      || !sameContentRef(repo, source.productionScopeRef, work.productionScopeRef)
      || ((work.productProjectRef || source.productProjectRef) && !sameContentRef(repo, work.productProjectRef, source.productProjectRef))) continue;
    const acceptance = activeReviews(repo, path, source).find(row => row.manifest.kind === 'runtime-acceptance'
      && sameContentRef(repo, row.ref, source.moduleAcceptanceRef));
    if (!acceptance?.manifest.items[0].artifacts?.some(ref => sameContentRef(repo, ref, work.productionScopeRef))) continue;
    sources.push({ source, complete: true, categories: acceptance.manifest.completeCategories ?? [] });
  }
  if (includeCurrent) sources.push({ source: work, complete: true, categories: [] });
  const counts = new Map();
  for (const batch of result.batches.values()) {
    const rows = sources.filter(row => row.source.productionBatchId === batch.batchId);
    if (!batch.collections || !fullyCovered(batch, rows)) continue;
    for (const row of batch.collections) counts.set(row.category, (counts.get(row.category) ?? 0) + row.itemIds.length);
  }
  return result.collections.map(row => {
    const acceptedCount = counts.get(row.category) ?? 0;
    const ready = acceptedCount === row.count && acceptedCount >= row.minimum;
    const confirmed = ready && sources.some(item => Array.isArray(item.categories) && item.categories.includes(row.category)
      && result.batches.get(item.source.productionBatchId).collections.some(entry => entry.category === row.category));
    return { ...row, acceptedCount, remainingMinimum: Math.max(0, row.minimum - acceptedCount),
      confirmed, needsDecision: ready && row.mode === 'expandable' && !confirmed };
  });
}

/** 从本轮决定及真实工作项推导状态，任何后续范围都不能悄悄丢弃已确认的平行批次。 */
export function gameContentProgress(repo, work, result, { closing = false, includeCurrent = false, replacingClose } = {}) {
  const returned = new Set();
  const sources = contentSources(repo, work, { replacingClose, returned, origins: result.contentOrigins });
  const statuses = [];
  const accepted = new Map();
  const incomplete = new Set();
  const active = sources.filter(row => matchesProductionSource(repo, work, row.source, result));
  const omitted = sources.find(row => {
    if (active.includes(row)) return false;
    const choice = scopeChoice(repo, row.source.productionScopeRef, sources);
    return (choice === 'approve' || row.plans.length || row.source.modulePlanDecisionRef) &&
      (row.approved || !['cancel', 'defer'].includes(choice));
  });
  if (closing) {
    if (result.missingFirst.length) throw new WorkflowError(`本版遗漏首批内容：${result.missingFirst.join('、')}`);
    assertDeliveryMinimum(result.targets);
    if (omitted) throw new WorkflowError(`本版遗漏已确认批次 ${omitted.source.productionBatchId}，请核对原范围、暂缓或取消决定`);
  }
  for (const [id, plan] of result.contentPlan) {
    const batch = result.batches.get(id);
    const origin = result.contentOrigins?.get(id);
    const choice = origin && scopeChoice(repo, origin, sources);
    const rows = active.filter(row => row.source.productionBatchId === id);
    const done = rows.map(row => includeCurrent && row.source.workItemId === work.workItemId && row.approved ? { ...row, complete: true } : row);
    const stopped = choice === 'cancel' || choice === 'defer';
    const needsChoice = choice === 'pending' || (origin && expansionGroup(repo, result, origin).shared && choice !== 'approve');
    const status = stopped ? (choice === 'cancel' ? 'CANCELLED' : 'DEFERRED')
      : needsChoice ? 'PROPOSED'
      : fullyCovered(batch, done) ? 'ACCEPTED'
      : rows.some(row => row.approved) ? 'IN_PROGRESS'
      : choice === 'approve' || rows.some(row => row.plans.length) || !plan.appended ? 'APPROVED' : 'PROPOSED';
    if (closing && needsChoice && !stopped) throw new WorkflowError(`批次 ${id} 缺少有效的 content-plan 范围确认`);
    if (closing && status !== 'ACCEPTED') throw new WorkflowError(`本版批次 ${id} 尚未完成 V4 验收或已暂缓、取消，请核对本版范围`);
    for (const [contentId, entry] of plan.items) {
      if (status === 'ACCEPTED') accepted.set(contentId, entry.category);
      else incomplete.add(contentId);
    }
    statuses.push({ batchId: id, status, contentIds: [...plan.items.keys()] });
  }
  // 查看旧工作项时也要展示当前事实，后续已确认批次、回退及撤销都会使旧收尾失效。
  const frozen = !omitted && !result.missingFirst.length && result.targets.every(row => row.count >= row.minimum)
    && statuses.every(row => row.status === 'ACCEPTED')
    && active.some(row => row.complete && row.close && sameContentRef(repo, work.productionScopeRef, row.source.productionScopeRef));
  // 同一关分布在多个场景时，只有全部宿主通过才能计入已交付数量。
  const counts = new Map();
  for (const [id, category] of accepted) {
    if (!incomplete.has(id)) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const targets = result.targets.map(row => {
    const acceptedCount = counts.get(row.category) ?? 0;
    return { ...row, acceptedCount, remainingMinimum: Math.max(0, row.minimum - acceptedCount) };
  });
  // 只继承原决定已覆盖的类别。后续新增同类对象会重新打开该类别，不影响其他已确认的集合。
  const confirmedCategories = new Set();
  for (const { source, completeCategories } of active) {
    if (!completeCategories.length) continue;
    const current = sameContentRef(repo, source.productionScopeRef, work.productionScopeRef);
    const limit = current ? result.batches.size : result.levelOrigins?.get(fileIdentityKey(repo, source.productionScopeRef.path))?.count;
    for (const category of completeCategories) {
      const inScope = current || [...result.contentPlan].every(([id, plan]) => result.batchPositions?.get(id) < limit
        || ![...plan.items.values()].some(item => item.category === category));
      if (inScope && targets.some(row => row.category === category && row.acceptedCount === row.count && !row.remainingMinimum)) {
        confirmedCategories.add(category);
      }
    }
  }
  // 已达最低数量的集合仍可以补充；尚在制作的集合先完成已确认内容。
  const reviewCollections = frozen ? [] : targets.filter(row => row.expandable && row.acceptedCount === row.count
    && row.remainingMinimum === 0 && row.count > 0 && !confirmedCategories.has(row.category)).map(row => row.category);
  return { batches: statuses, targets, frozen, reviewCollections, confirmedCategories: [...confirmedCategories],
    deliveries: deliveryProgress(result, statuses, incomplete, returned) };
}
