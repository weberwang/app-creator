import { meaningful } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { getWorkChannels, getWorkMonetization } from './work-source.mjs';

/** 同一模块可以有多种取舍，摘要优先显示需要实际交付或影响相邻模块的决定。 */
const priority = ['adopted', 'indirect', 'deferred', 'not-applicable'];

/** 拒绝整格占位。场景是否真实、收益是否合理仍由原模块审阅判断。 */
function requireDetail(value, label) {
  if (!meaningful(value) || /^(?:[-—…./？?]+|无|暂无|未定|待定|待确认|待补充|不适用|暂缓|无合适机会|无盈利机会|无影响|无需|占位|N\/?A)[。.！!]?$/iu.test(value.trim())) {
    throw new WorkflowError(`${label} 须写明具体内容`);
  }
}

/** 只从已核验的渠道查找机会，不能拿其他版本的同名机会或不同模块的点位抵扣。 */
function matchOpportunity(channels, owner, row, point, label) {
  const opportunity = channels.get(point.channel)?.opportunities.get(row.opportunityId);
  if (opportunity?.decision !== 'adopted' || opportunity.owner !== owner || opportunity.format !== point.format) {
    throw new WorkflowError(`${label} 的 ${point.channel} / ${row.opportunityId} 须由阶段 2 采用并匹配负责模块 ${owner} 和形式 ${point.format}`);
  }
  return opportunity;
}

/** 本模块只对自己的采用项负责。最终组合再检查从未进入制作的模块。 */
function assertCovered(channels, covered, owner) {
  const missing = [];
  for (const [channel, scope] of channels) {
    for (const item of scope.opportunities.values()) {
      if (item.decision !== 'adopted' || (owner !== undefined && item.owner !== owner) || covered.has(item)) continue;
      missing.push(`${channel} / ${item.id}（负责模块 ${item.owner}）`);
    }
  }
  if (missing.length) throw new WorkflowError(`${owner === undefined ? '最终集成' : 'V1'} 盈利评估遗漏已采用机会 ${missing.join('、')}，请补齐实际点位或复审产品决定`);
}

/** 未采用的候选不得声明已启用的入口，间接影响需能追到具体消费者或权益。 */
function assertDisposition(row, owner, label) {
  requireDetail(row.reason, label + '.reason');
  if (row.placementId !== undefined) throw new WorkflowError(label + ' 未采用的机会不能绑定 placementId');
  if (row.decision === 'deferred') requireDetail(row.reviewWhen, label + '.reviewWhen');
  if (row.decision === 'indirect') {
    if (row.benefitId !== undefined) requireDetail(row.benefitId, label + '.benefitId');
    if (row.relatedModuleId !== undefined || row.benefitId === undefined) {
      requireDetail(row.relatedModuleId, label + '.relatedModuleId 或 benefitId');
      if (row.relatedModuleId.trim() === owner) throw new WorkflowError(label + ' 间接影响须指向相邻模块');
    }
  }
}

/** 送审与冻结共用同一检查。未确定模式的独立工作只推进免费部分，不能借空点位跳过已知的商业决定。 */
export function assertMonetizationAssessment(work, plan, points) {
  const bound = getWorkMonetization(work);
  const channels = getWorkChannels(work);
  const assessment = plan.monetizationAssessment;
  const label = 'V1 盈利评估 monetizationAssessment';
  if (!bound && (work.gameProjectRef || work.productProjectRef)) {
    // 只读回放可能没有重新加载项目；正式 V1 提交不能用方案自报的模式代替产品决定。
    if ((work.visual?.stage ?? work.moduleStage) === 'V1') throw new WorkflowError(label + ' 缺少已核验的阶段 2 盈利决定');
    return;
  }
  const mode = bound ?? plan.monetization?.mode;
  if (!mode && plan.monetization === undefined && assessment === undefined && !points.size) return;
  // 本地轻量修复未改动业务决定时沿用已确认方案，不让该豁免放行新增入口。
  if (work.workflowMode === 'light' && !points.size && assessment === undefined && plan.monetization === undefined) return;
  if (!STAGE2_MONETIZATION_OPTIONS.some(option => option.id === mode)) throw new WorkflowError(label + ' 缺少有效的盈利模式');
  if (bound && plan.monetization?.mode !== undefined && plan.monetization.mode !== bound) {
    throw new WorkflowError(label + ' 的自报模式与阶段 2 盈利决定冲突');
  }
  if (!bound) requireDetail(plan.monetization.basis, label + ' 独立增量 monetization.basis');
  if (mode === 'none') {
    // 明确的全版本免费决定本身已覆盖模块，不要求每个页面重复填空表。
    const rows = assessment?.opportunities;
    if (points.size || (assessment !== undefined && assessment?.decision !== 'disabled') ||
        (rows !== undefined && (!Array.isArray(rows) || rows.length))) {
      throw new WorkflowError(label + ' 暂无商业化时仅可登记 disabled，不填机会或点位');
    }
    return;
  }
  const rows = assessment?.opportunities;
  if (!Array.isArray(rows) || !rows.length) throw new WorkflowError(label + ' 须逐项填写非空 opportunities，未采用时写明取舍');
  const owner = work.visual?.objectId ?? work.workItemId;
  const covered = new Set();
  const used = new Set();
  const decisions = new Set();
  for (const [index, row] of rows.entries()) {
    const path = `${label}.opportunities[${index}]`;
    if (!priority.includes(row?.decision)) throw new WorkflowError(path + '.decision 须为 ' + priority.join('、'));
    decisions.add(row.decision);
    requireDetail(row.type, path + '.type');
    requireDetail(row.scenario, path + '.scenario');
    if (row.decision !== 'adopted') {
      assertDisposition(row, owner, path);
      continue;
    }
    requireDetail(row.value, path + '.value');
    requireDetail(row.opportunityId, path + '.opportunityId');
    const point = points.get(row.placementId);
    if (!point || used.has(point.id)) throw new WorkflowError(`${path}.placementId 缺失、重复或没有实际点位 ${row.placementId ?? ''}`);
    used.add(point.id);
    if (channels) covered.add(matchOpportunity(channels, owner, row, point, path));
  }
  const expected = priority.find(item => decisions.has(item));
  if (assessment.decision !== expected) throw new WorkflowError(label + '.decision 须与明细一致，期望 ' + expected);
  for (const id of points.keys()) if (!used.has(id)) throw new WorkflowError(label + ' 未覆盖点位 ' + id);
  if (channels) assertCovered(channels, covered, owner);
}

/** 只汇总已通过严格检查的当前来源。历史批次、孤立的模块名和没有实际入口的评估均不能证明交付。 */
export function assertFinalOpportunities(work, sources) {
  const channels = getWorkChannels(work);
  if (!channels) {
    if (work.gameProjectRef || work.productProjectRef) throw new WorkflowError('最终集成盈利评估缺少已核验的阶段 2 渠道范围');
    return;
  }
  const covered = new Set();
  for (const { owner, plan } of sources) {
    const points = new Map((plan.placements ?? []).map(point => [point.id, point]));
    for (const row of plan.monetizationAssessment?.opportunities ?? []) {
      if (row.decision !== 'adopted') continue;
      const point = points.get(row.placementId);
      if (!point) throw new WorkflowError(`最终集成盈利评估 ${owner} 缺少点位 ${row.placementId}`);
      covered.add(matchOpportunity(channels, owner, row, point, '最终集成盈利评估'));
    }
  }
  assertCovered(channels, covered);
}
