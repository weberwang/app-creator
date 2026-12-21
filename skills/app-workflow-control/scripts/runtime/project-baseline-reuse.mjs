import { STAGES, GAME_STACKS } from './constants.mjs';
import { digest, readReferenced } from './stage5-review-records.mjs';
import { reviewFacts } from './review-equivalence.mjs';

/** 阶段重置使旧记录失效。只有当前三阶段都已经正式完成才能生成生产依据。 */
function productSources(work) {
  const rows = STAGES.slice(0, 3).map(stage => work.transitionHistory?.findLast(row =>
    row.projectReviewStage === stage || row.resetProductStages?.includes(stage)));
  return [rows.map(row => row?.projectReviewRef ?? null), rows[0]?.grillingRef ?? null,
    rows[0]?.grillingAfterUserMessageRef ?? null];
}

/** 保留原始审阅摘要用于审计，单独计算生产使用的版本。授权和发布始终按实际版本核对。 */
function approvalHash(work) {
  const source = GAME_STACKS.includes(work.stack)
    ? [1, 2, 3].map(stage => work.gameStageRefs?.[stage]?.sha256) : productSources(work);
  return digest(JSON.stringify(source));
}

/** 只沿用与本次完整批准链精确绑定的生产版本，未完成或后续换稿时不采信历史结果。 */
export function projectBindingHash(work, consumer) {
  const actual = approvalHash(work);
  if (work.globalState !== 'COMPLETE' || consumer?.workItemType === 'RELEASE' || consumer?.action?.approval) return actual;
  const reuse = work.transitionHistory?.at(-1)?.baselineReuse;
  if (reuse?.approvalHash !== actual || !/^[a-f0-9]{64}$/.test(reuse.bindingHash)) return actual;
  // 复核结论必须能回查到最近一次重置前的原始记录，单独复制或损坏的结论不生效。
  const prior = beforeReset(work.transitionHistory);
  return prior && prior.approvalHash === reuse.previousApprovalHash && prior.bindingHash === reuse.bindingHash
    && prior.factsHash === reuse.factsHash && /^[a-f0-9]{64}$/.test(prior.factsHash) ? prior.bindingHash : actual;
}

/** 最近一次离开完成态时没有完整依据就停止，不能向前寻找更早的确认。 */
function beforeReset(history) {
  return history.findLast(row => row.baselineBeforeReset || row.from === 'COMPLETE')?.baselineBeforeReset;
}

/** 游戏的阶段记录还包含内容规划、架构配置与试玩依据。仅将签署引用映射为核验过的决定内容。 */
function gameFacts(repo, work, decision) {
  /** 保留已签署的选择与原始文本，分开比较确认记录和确认事件。 */
  function approval(value) {
    const { cardDecisionRef, userMessageRef, decisionSource, ...scope } = value;
    return { ...scope, cardDecisionRef: decision(cardDecisionRef) };
  }
  return [1, 2, 3].map(stage => {
    const spec = JSON.parse(readReferenced(repo, work.gameStageRefs[stage], '游戏阶段记录', 32 * 1024 * 1024).bytes);
    for (const name of ['approval', 'finalApproval', 'monetizationReview']) {
      if (spec[name]) spec[name] = approval(spec[name]);
    }
    if (spec.gddReviews) {
      spec.gddReviews = Object.fromEntries(Object.entries(spec.gddReviews).map(([key, value]) => [key, approval(value)]));
    }
    return spec;
  });
}

/** 任一旧材料缺失时正常执行重置，只取消免重审资格。不会用文件名或相似文本推断等价。 */
function baselineFacts(repo, work) {
  try {
    const game = GAME_STACKS.includes(work.stack);
    const { decision } = reviewFacts(repo, game ? work.gameStageRefs[2].sha256 : undefined);
    const [refs, ...grilling] = game ? [] : productSources(work);
    const facts = game ? gameFacts(repo, work, decision) : [refs.map(ref => ref && decision(ref)), ...grilling];
    return digest(JSON.stringify([work.projectId, work.workItemId, work.stack, facts]));
  } catch { return undefined; }
}

/** 清空阶段引用前保留核对依据，不保留可直接放行的旧授权。 */
export function captureProjectBaseline(repo, work) {
  if (work.globalState !== 'COMPLETE' || work.stageId !== STAGES[2]) return;
  const factsHash = baselineFacts(repo, work);
  if (factsHash) return { factsHash, bindingHash: projectBindingHash(work), approvalHash: approvalHash(work) };
}

/** 在新的阶段 3 正式通过后随本次迁移一并落盘。不同内容打断沿用链，不回溯更早的相似版本。 */
export function reconcileProjectBaseline(repo, work) {
  const game = GAME_STACKS.includes(work.stack);
  const history = work.transitionHistory ?? [];
  const prior = beforeReset(history);
  if (!prior || work.globalState !== 'COMPLETE' || prior.factsHash !== baselineFacts(repo, work)) return;
  const baselineReuse = { ...prior, previousApprovalHash: prior.approvalHash, approvalHash: approvalHash(work),
    reason: '重新核验全部项目决定、选择和材料，生产依据未变化' };
  if (game) history.push({ from: 'INTAKE', to: 'COMPLETE', revision: work.revision, operation: 'reuse-baseline', baselineReuse });
  else history.at(-1).baselineReuse = baselineReuse;
}
