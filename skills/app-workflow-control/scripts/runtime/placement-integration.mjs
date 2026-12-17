import { WorkflowError } from './io.mjs';
import { assertPurchaseRun, assertRewardRun, assertRewardSettlements, rewardSettlementKey } from './placement-observations.mjs';

/** 项目内的点位标识应能独立定位入口。共享权益可以有不同的点位标识。 */
function collectPoints(plans) {
  const points = new Map();
  for (const [objectId, placements] of plans) {
    for (const point of placements) {
      const previous = points.get(point.id);
      if (previous) throw new WorkflowError('最终集成点位 ' + point.id + ' 在 ' + previous.objectId + ' 和 ' + objectId + ' 重名，请区分入口');
      points.set(point.id, { ...point, objectId });
    }
  }
  return points;
}

/** 仅要求在不同对象间流转的已启用权益。单模块内的去重、撤下及拦截已在 V3 检查。 */
export function placementLinks(plans, cases) {
  const points = collectPoints(plans);
  const rewards = new Set();
  const removals = new Map();
  for (const point of points.values()) {
    if (point.format !== 'rewarded' && !point.removesAds) continue;
    const peers = [...points.values()].filter(peer => peer.objectId !== point.objectId && peer.channel === point.channel);
    /** 两页必须出现在同一个已冻结的用例中，才能观察权益在切页后的结果。 */
    const covered = peer => cases.some(row => row.objectIds.includes(point.objectId) && row.objectIds.includes(peer.objectId));
    if (point.format === 'rewarded') {
      const shared = peers.filter(peer => peer.format === 'rewarded' && point.benefit.id === peer.benefit.id);
      if (!shared.length) continue;
      if (!shared.some(covered)) throw new WorkflowError('最终集成缺少点位 ' + point.id + ' 跨对象共用权益 ' + point.benefit.id + ' 的用例');
      rewards.add(point.id);
    } else {
      const ads = peers.filter(peer => !['purchase', 'paid-download'].includes(peer.format)
        && (point.removesAds === 'all' || point.removesAds.includes(peer.format)));
      for (const ad of ads) {
        if (!covered(ad)) throw new WorkflowError('最终集成缺少去广告点位 ' + point.id + ' 与 ' + ad.id + ' 切页后的回归用例');
      }
      if (ads.length) removals.set(point.id, ads);
    }
  }
  return { points, rewards, removals };
}

/** 复用 V3 实测字段，只有同一用例、同一环境和同一业务结算的不同页面才能证明跨入口去重。 */
export function assertLinkedPlacementRuns({ points, rewards, removals }, cases) {
  const pending = new Set(rewards);
  const missing = new Map([...removals].map(([id, ads]) => [id, new Set(ads.map(ad => ad.id))]));
  // 用例编号不是去重依据。重放到另一用例仍是原结算，独立样本须使用不同的结算号。
  const settlements = new Map();
  for (const row of cases) {
    if (row.placementRuns === undefined) continue;
    if (!Array.isArray(row.placementRuns)) throw new WorkflowError('最终用例 ' + row.caseId + ' 的 placementRuns 须为数组');
    const claims = new Map();
    for (const run of row.placementRuns) {
      const point = points.get(run?.placementId);
      const label = '最终用例 ' + row.caseId + ' 点位 ' + (run?.placementId ?? '缺失');
      if (!point || !row.objectIds.includes(point.objectId)) throw new WorkflowError(label + ' 未绑定本用例对象');
      if (run.source !== point.delivery) throw new WorkflowError(label + ' 来源实际 ' + run.source + '，期望 ' + point.delivery);
      if (rewards.has(point.id)) {
        assertRewardRun(label, point, run, settlements);
        if (!run.confirmed) continue;
        const key = rewardSettlementKey(point, run);
        if (!claims.has(key)) claims.set(key, { entries: new Set(), credited: false });
        const claim = claims.get(key);
        claim.entries.add(point);
        if (run.grants === 1) claim.credited = true;
      } else if (removals.has(point.id)) {
        const events = point.format === 'paid-download' ? ['owned', 'restored'] : ['purchased', 'restored'];
        if (!events.includes(run.event) || run.entitled !== true) {
          throw new WorkflowError(label + ' 期望购买或恢复后确认权益，实际 ' + run.event + ' / ' + run.entitled);
        }
        const ads = removals.get(point.id).filter(ad => row.objectIds.includes(ad.objectId));
        assertPurchaseRun(label, point, run, ads);
        for (const ad of ads) missing.get(point.id).delete(ad.id);
      } else throw new WorkflowError(label + ' 不属于跨页面共享权益或去广告回归');
    }
    for (const { entries, credited } of claims.values()) {
      // 跨页联测的入账和去重须在同一用例中同时得到验证，不能借用另一个用例的入账。
      if (!credited || new Set([...entries].map(point => point.objectId)).size < 2) continue;
      for (const point of entries) pending.delete(point.id);
    }
  }
  assertRewardSettlements(settlements);
  if (pending.size) throw new WorkflowError('最终集成 placementRuns 缺少不同页面对同一权益的同次结算 ' + [...pending].join('、'));
  for (const [id, ads] of missing) {
    if (ads.size) throw new WorkflowError('最终集成点位 ' + id + ' 缺少切页后撤下及拦截的 adChecks ' + [...ads].join('、'));
  }
}
