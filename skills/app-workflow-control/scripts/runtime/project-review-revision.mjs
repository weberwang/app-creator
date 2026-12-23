/** 工作项修订号记录每次迁移，审阅轮次只在同一阶段原路解除等待时延续。 */
export function projectReviewRevision(work) {
  // 暂停不追加迁移历史，扣除本次暂停即可找到上一次真实迁移，包括连续多次等待。
  const revision = work.revision - Number(work.globalState === 'BLOCKED');
  if (work.workItemType !== 'PROJECT') return revision;
  const last = work.transitionHistory?.at(-1);
  // 重置也可能从 BLOCKED 返回 INTAKE，只有显式登记的同版本恢复记录可以复用原轮次。
  return last?.from === 'BLOCKED' && last.revision === revision && !last.resetProductStages
    && Number.isSafeInteger(last.reviewRevision) && last.reviewRevision >= 0 && last.reviewRevision < revision
    ? last.reviewRevision : revision;
}

/** 保留已有确认的阶段仍需重新检查准入，但不把它们列入待用户重审的范围。 */
export function retainedReviewStages(transition, rows) {
  return transition.resetProductStages.filter(stage => {
    if (stage === transition.recheckStage) return false;
    const cards = rows.filter(row => row.phaseId === stage);
    return cards.length && cards.every(row => row.decision === 'APPROVED' && !row.sourceChanged);
  });
}
