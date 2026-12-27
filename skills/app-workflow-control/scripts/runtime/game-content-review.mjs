import { WorkflowError } from './io.mjs';
import { deliveryForWork, validateProductionScope } from './production-scope.mjs';
import { assertLevelRelease } from './level-production.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { describeDelivery } from './delivery-plan.mjs';
import { CONTENT_REVIEW, VERSION_REVIEW } from './constants.mjs';
import { assertBatchChoice, CONTENT_CHOICES, expansionGroup, gameContentProgress, sameContentRef } from './game-content-status.mjs';

/** 项目回退及已撤销的建议不下发制作任务，内容规划只从当前确认和实际批次推导。 */
export function contentGuidance(repo, work, levelTask) {
  if (!repo || !work?.gameProjectRef || !work.productionScopeRef || work.stageId !== 'scene-production'
      || ['RETURN', 'BLOCKED'].includes(work.globalState)) return;
  let progress;
  try {
    const result = validateProductionScope(repo, work);
    const current = result.contentPlan?.get(work.productionBatchId);
    if (!current) return;
    progress = gameContentProgress(repo, work, result);
    if (work.globalState === 'COMPLETE') {
      const instruction = progress.frozen
        ? '本版范围已确认，使用已冻结的生产范围进入跨模块联调和整体验收。'
        : '按 skills/app-workflow-control/references/game-content-plan.md 核对已验收内容和最低目标。先处理已确认但未交付的内容和缺口。'
          + (progress.reviewCollections.length ? '按 reviewCollections 汇总可扩充项，结合本批实际试玩复核 V0 玩法深度和 future。'
            + '先判断是否需要更多内容并给出理由，重复操作先加深玩法，证据不足先验证，已够用建议收尾；确需扩量只提最小一批和停止条件。'
            + '只询问尚未决定的类别是否完整或继续补充，汇总差异后集中送审。' : '')
          + '用户决定收尾时用 version-scope 确认本版范围。';
      return { progress, instruction };
    }
    const phase = work.visual?.stage ?? work.moduleStage;
    if (phase === 'V1') {
      if (current.appended) {
        // 同一条响应的关卡提示已经递归核对过来源，沿用该结果，避免再次回读整个首关。
        if (levelTask?.pending) return { progress, pending: true, instruction: levelTask.instruction };
        if (!levelTask?.plan) assertLevelRelease(repo, work);
        assertBatchChoice(repo, work, result);
      }
      return { progress, instruction: '按本批范围细化 V1。module-plan 清单用 productionBatchId 和首项 artifacts 绑定生产范围，复用已确认共同范围。' };
    }
    if (phase === 'V4') return { progress, instruction: '按分类列出已验收、当前待验收与缺口。可扩充项集中询问是否补充，已确认或固定数量不重复询问。确定本批是末批时，可在验收卡附 productionScopeRef 并设 closeVersion 为 true，一并确认本版范围。' };
    return { progress };
  } catch (error) {
    // 状态和重绑入口保持可用，推进时由阶段门重新核验原始依据。
    return { progress, pending: true, instruction: error.message };
  }
}

/** 一条摘要只投影同一批的相同定义，避免角色数量大时逐个重复解锁规则。 */
function describeBatch(result, batchId) {
  const definition = result.contentPlan.get(batchId);
  const batch = result.batches.get(batchId);
  const groups = new Map();
  for (const [id, entry] of definition.items) {
    const label = `${entry.module} · ${entry.category}，解锁条件为${entry.unlock}，验收用例 ${entry.caseId}${entry.description ? '。' + entry.description : ''}`;
    const ids = groups.get(label) ?? [];
    ids.push(id);
    groups.set(label, ids);
  }
  return [`**${definition.appended ? '追加批次' : '首批'} ${batchId}**　前置批次 ${batch.dependsOn?.join('、') || '无'}`,
    ...[...groups].map(([label, ids]) => `- ${ids.join('、')}　${label}`)].join('\n');
}

/** 摘要从实际冻结范围生成，避免手填说明和用户批准的交付编号不一致。 */
function prepend(item, summary) {
  item.description = [summary, item.description].filter(Boolean).join('\n\n');
  item.descriptionHtml = renderWorkshopMarkdown(item.description);
}

/** 模块方案同时确认本批范围。仅跨模块扩展需要在这里之前取得一次公共范围批准。 */
export function reviewModuleContent(repo, work, manifest, first, { historical, reader }) {
  if (!work.productionScopeRef) return false;
  // 独立扩关仍由关卡方案卡核对附件与批次，不参与游戏项目的内容审批。
  if (!work.gameProjectRef) {
    if (!reader && !historical && manifest.productionBatchId === work.productionBatchId) {
      const delivery = deliveryForWork(repo, work);
      if (delivery) prepend(first, describeDelivery(delivery));
    }
    return false;
  }
  const result = validateProductionScope(repo, work);
  if (!result.contentPlan?.has(work.productionBatchId)) return false;
  if (manifest.productionBatchId !== work.productionBatchId ||
      !first.artifacts?.some(ref => sameContentRef(repo, ref, work.productionScopeRef))) {
    throw new WorkflowError('V1 模块方案须写明 productionBatchId，并在首项 artifacts 绑定本批 productionScopeRef');
  }
  if (!reader && !historical) {
    assertBatchChoice(repo, work, result);
    prepend(first, [describeDelivery(result.deliveryPlans?.get(work.productionBatchId)), describeBatch(result, work.productionBatchId)]
      .filter(Boolean).join('\n\n'));
  }
  return true;
}

/** 共用范围、暂缓和取消仅由牵头工作项发起，单模块正常制作可直接确认 V1。 */
function reviewGroup(repo, work, result, manifest, items, live) {
  const group = expansionGroup(repo, result, work.productionScopeRef);
  if (manifest.stage !== 'V1' || manifest.reviewId !== CONTENT_REVIEW || group.batches[0] !== work.productionBatchId
      || manifest.mode !== 'select-one' || items.length !== Object.keys(CONTENT_CHOICES).length
      || items.some(item => item.title !== CONTENT_CHOICES[item.id] || !Object.hasOwn(CONTENT_CHOICES, item.id))) {
    throw new WorkflowError('content-plan 须在增量首个工作项按 select-one 提供 approve 确认本批制作、defer 暂缓本批、cancel 取消本批');
  }
  if (live) {
    const summary = [describeDelivery(group.deliveryPlan), ...group.batches.map(id => describeBatch(result, id))]
      .filter(Boolean).join('\n\n');
    for (const item of items) prepend(item, summary);
  }
}

/** 已确定结束扩展时随末批 V4 一起确认。事后决定时，可在已完成的末批补审完整版本范围。 */
export function reviewGameScope(repo, work, manifest, items, { reader, historical }) {
  if (manifest.completeCategories !== undefined && work.gameProjectRef) {
    const categories = manifest.completeCategories;
    if (manifest.stage !== 'V4' || manifest.kind !== 'runtime-acceptance'
      || manifest.mode !== 'all' || manifest.closeVersion !== undefined || !Array.isArray(categories) || !categories.length
      || new Set(categories).size !== categories.length || !sameContentRef(repo, manifest.productionScopeRef, work.productionScopeRef)) {
      throw new WorkflowError('completeCategories 仅用于绑定本批范围的 V4 整卡验收，须明确列出不重复的类别，不能同时收尾');
    }
    if (!reader && !historical) {
      const result = validateProductionScope(repo, work);
      const progress = gameContentProgress(repo, work, result, { includeCurrent: true });
      // 只允许当次验收能补齐的本批类别，不能顺带关闭其他未决定的范围。
      const current = new Set([...result.contentPlan.get(work.productionBatchId).items.values()].map(item => item.category));
      const rows = categories.map(category => {
        if (!current.has(category) || !progress.reviewCollections.includes(category)) {
          throw new WorkflowError('只能确认本批中已补齐最低数量且全部就绪的可扩充类别');
        }
        const ids = [...result.contentPlan.values()].flatMap(plan => [...plan.items]
          .filter(([, item]) => item.category === category).map(([id]) => id));
        return `- ${category}（${new Set(ids).size} 项）　${[...new Set(ids)].join('、')}`;
      });
      prepend(items[0], ['**本次确认同时认可以下类别已完整。仍需补充时请写明修改意见。**', ...rows].join('\n'));
    }
  }
  if (manifest.kind === 'final-acceptance' && work.gameProjectRef && !reader && !historical) {
    const result = validateProductionScope(repo, work);
    if (!result) throw new WorkflowError('游戏最终验收必须绑定本版生产总范围');
    prepend(items[0], ['**本版已确认交付清单**', ...[...result.contentPlan.keys()].map(id => describeBatch(result, id))].join('\n\n'));
  }
  const group = manifest.kind === CONTENT_REVIEW;
  const closing = manifest.kind === VERSION_REVIEW;
  if (!group && !closing && manifest.closeVersion === undefined) return;
  if (!work.gameProjectRef || !sameContentRef(repo, manifest.productionScopeRef, work.productionScopeRef)) {
    throw new WorkflowError('内容审阅须绑定本项目当前生产范围 productionScopeRef');
  }
  const result = validateProductionScope(repo, work);
  if (!result.contentPlan?.has(work.productionBatchId)) throw new WorkflowError('仅正式内容批次可发起范围审阅');
  const live = !reader && !historical;
  if (group && manifest.closeVersion === undefined) return reviewGroup(repo, work, result, manifest, items, live);
  const onAcceptance = manifest.kind === 'runtime-acceptance' && manifest.closeVersion === true;
  if (manifest.stage !== 'V4' || manifest.mode !== 'all' ||
      !(onAcceptance || (closing && manifest.reviewId === VERSION_REVIEW && manifest.closeVersion === undefined))) {
    throw new WorkflowError('本版范围须在 V4 的 runtime-acceptance 设 closeVersion 为 true，或单独用 version-scope 整卡确认');
  }
  if (live) {
    const progress = gameContentProgress(repo, work, result, { closing: true, includeCurrent: onAcceptance,
      ...(closing && { replacingClose: work.workItemId }) });
    const counts = progress.targets.map(row => `${row.category} ${row.count} 项（规划 ${row.scale}）`).join('、');
    const summary = [...result.contentPlan.keys()].map(id => describeBatch(result, id)).join('\n\n');
    prepend(items[0], `**确认本版交付范围并结束内容扩展**\n\n${counts}\n\n${summary}`);
  }
}
