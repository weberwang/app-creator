/** 工作量维度按固定顺序展示，避免不同范围文件的字段顺序影响对照。 */
const dimensions = { mechanics: '机制', layout: '布局', assets: '资产', scene: '场景', feedback: '反馈', engineering: '工程', verification: '验证' };
/** 交付类型描述本轮的主要工作，与每个宿主采用的关卡装配方式分别展示。 */
const types = { data: '纯数据', 'light-mechanism': '轻机制', assembly: '装配', bespoke: '独立制作', complex: '复杂制作' };
/** 风险由规划者单独评估，不按工作量分数自动推断。 */
const risks = { low: '低', medium: '中', high: '高' };

/** V1 的共用范围和模块卡片从同一份已校验增量生成摘要，不接受另填的组内批次。 */
export function describeDelivery(plan) {
  if (!plan) return '';
  const workload = Object.entries(dimensions).map(([key, name]) => name + ' ' + plan.workload[key]).join('、');
  return [
    `**交付批次 ${plan.deliveryId}**　${types[plan.productionType]} · ${risks[plan.risk]}风险`,
    `- 生产批次　${plan.batchIds.join('、')}`,
    `- 工作量（各项 0–3）　${workload}`,
    `- 复用能力　${plan.sharedCapabilities.join('、') || '无'}`,
    `- 新增能力　${plan.newCapabilities.join('、') || '无'}`,
    `- 分组依据　${plan.groupingReason}`,
    `- 代表关　${plan.representativeLevels.join('、')}`,
  ].join('\n');
}

/** 关数只计本轮去重后的实际编号，任一宿主未通过或退修时整关均不计入验收。 */
export function deliveryProgress(result, statuses, incomplete, returned) {
  const pending = new Set(statuses.filter(row => row.status !== 'ACCEPTED').map(row => row.batchId));
  return [...new Set(result.deliveryPlans?.values())].map(plan => {
    const levels = new Set(plan.batchIds.flatMap(id => result.batches.get(id).levelContent?.levelIds ?? []));
    const pendingBatchIds = plan.batchIds.filter(id => pending.has(id));
    return { ...plan, total: levels.size, accepted: [...levels].filter(id => !incomplete.has(id)).length,
      pendingBatchIds, returnedBatchIds: pendingBatchIds.filter(id => returned.has(id)) };
  });
}
