/** 列表只携带评分摘要，逐项理由和证据留在当前产出或单篇归档。 */
export function qualitySummary(quality) {
  if (!quality) return;
  const { score, minimum, scored, total, target, met, previousScore } = quality;
  if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(scored) || scored < 0 || scored > total) return;
  const summary = { scored, total, ...(Number.isFinite(target) && { target, met }) };
  if (scored < total) return { ...summary, score: null, minimum: null };
  // 均分经过浮点累加，同分对象的最低分可能比均分大一个舍入误差。
  if (!Number.isFinite(score) || !Number.isFinite(minimum) || minimum < 0 || minimum > score + 1e-10 || score > 10) return;
  return { ...summary, score, minimum, ...(Number.isFinite(previousScore) && { previousScore }) };
}

/** 只广播已落盘的评分摘要和版本，不随刷新消息复制用户评价、证据或卡片凭据。 */
export function workshopScoreNotice(saved, workItemPath) {
  const { historyId, qualityKey } = saved;
  const summary = qualitySummary(saved.quality ?? saved);
  const { comparison, pendingKey } = saved.draftImprovement ?? {};
  const draft = comparison && { round: comparison.round, status: comparison.status, target: comparison.target,
    ...(pendingKey && { draftKey: pendingKey }) };
  if (qualityKey && summary) return { workItemPath, qualityKey, ...(historyId && { historyId }), ...summary, ...(draft && { draft }) };
}

/** 仅汇总已核验的本轮卡片。同稿可能同时来自审阅入口和阶段记录，按归档身份去重。 */
export function summarizeReviewQuality(reviews) {
  const cards = new Map();
  for (const row of reviews) {
    if (row.current === false || row.sourceChanged || row.recheck
      || ['STALE', 'RESET', 'SUPERSEDED', 'NOT_REQUIRED'].includes(row.status ?? row.decision)) continue;
    const summary = qualitySummary(row.quality);
    if (!summary) continue;
    const key = row.historyId ?? JSON.stringify([row.workItemPath, row.id]);
    cards.set(key, summary);
  }
  if (cards.size < 2) return cards.values().next().value;
  // 同卡内按对象平均，跨卡仍按对象数加权。缺分时只报告覆盖度，未评分的决定卡不计入分母。
  let points = 0, minimum = 10, scored = 0, total = 0;
  for (const card of cards.values()) {
    total += card.total;
    scored += card.scored;
    if (card.score === null) continue;
    points += card.score * card.total;
    minimum = Math.min(minimum, card.minimum);
  }
  return { score: scored === total ? points / total : null, minimum: scored === total ? minimum : null, scored, total };
}
