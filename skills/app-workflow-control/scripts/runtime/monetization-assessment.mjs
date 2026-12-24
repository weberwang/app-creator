import { meaningful } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { getWorkChannels, getWorkMonetization } from './work-source.mjs';

/** 同一模块可以有多种取舍，摘要优先显示需要实际交付或影响相邻模块的决定。 */
const priority = ['adopted', 'indirect', 'deferred', 'not-applicable'];

/** 购买不走广告的形式表，混合渠道仍需逐项检查广告形式。 */
const purchaseModes = new Map([['purchase', 'iap'], ['paid-download', 'paid-download']]);

/** 拒绝整格占位。场景是否真实、收益是否合理仍由原模块审阅判断。 */
function requireDetail(value, label) {
  if (!meaningful(value) || /^(?:[-—…./？?]+|无|暂无|未定|待定|待确认|待补充|不适用|暂缓|无合适机会|无盈利机会|无影响|无需|占位|N\/?A)[。.！!]?$/iu.test(value.trim())) {
    throw new WorkflowError(`${label} 须写明具体内容`);
  }
}

/** 模块、机会增量和最终集成都核对同一渠道的模式和接入范围。 */
export function assertChannelFormat(scope, mode, point, label) {
  const channel = scope?.get(point.channel);
  if (scope && !channel) throw new WorkflowError(`${label}.channel 实际为 ${point.channel}，期望产品范围内的 ${[...scope.keys()].join('、')}`);
  const selected = channel?.mode ?? mode;
  if (!['hybrid', purchaseModes.get(point.format) ?? 'ads'].includes(selected)) {
    throw new WorkflowError(`${label} 的 ${point.format} 与已选模式 ${selected ?? '未决'} 冲突，须先核对产品决定`);
  }
  if (!channel || purchaseModes.has(point.format)) return;
  const expected = channel.formats.get(point.format);
  if (!channel.ads || !['live', 'simulated'].includes(expected) || expected !== point.delivery) {
    const choice = { deferred: '暂缓', inapplicable: '不适用' }[expected] ?? expected ?? '未评估';
    throw new WorkflowError(`${label} ${point.channel} 的 ${point.format} 实际为 ${point.delivery}，有效决定为 ${choice}，请核对点位和本轮明确要求`);
  }
}

/** 方案内一句“已允许”不能改变承诺。只复用同一模块实际登记且尚有效的产品指令。 */
function applyUserDecision(source, decision, channel, point, label) {
  for (const key of ['source', 'request', 'safeguards']) requireDetail(decision?.[key], label + '.userDecision.' + key);
  if (Object.keys(decision).some(key => !['source', 'request', 'mode', 'safeguards'].includes(key))
      || !STAGE2_MONETIZATION_OPTIONS.some(option => option.id === decision.mode)
      || [decision.source, decision.request].some(text => /^(?:用户|用户要求|用户同意|同意|已允许|已确认|代理建议)$/u.test(text.trim()))
      || !source?.moduleChanges?.some(row => row.kind === 'product' && row.resolution === 'sync-only'
        && ['pending', 'effective'].includes(row.status) && row.source === decision.source && row.after === decision.request)) {
    throw new WorkflowError(label + '.userDecision 须有明确模式并对应本模块已登记的产品决定来源和原始要求');
  }
  // 本轮需求只改变指定形式的产品设计，不能顺带把其他广告、内购或真实 SDK 接入变为已授权。
  if (point && point.delivery !== 'simulated') throw new WorkflowError(label + ' 改变产品决定仅可验证 simulated，真实接入须另行授权');
  channel.mode = decision.mode;
  channel.promise = decision.safeguards;
  if (!point) {
    if (decision.mode !== 'none') throw new WorkflowError(label + ' 下线机会不得借机扩大商业化权限');
    channel.ads = false;
    channel.formats.clear();
  } else if (!purchaseModes.has(point.format)) {
    channel.ads = true;
    channel.formats.set(point.format, 'simulated');
  }
}

/** 只从同一计划的采用行和真实点位生成产品项，禁止另填一套归属、场景或收益。 */
function opportunityInput(plan, change, label) {
  const assessment = plan.monetizationAssessment;
  if (!Array.isArray(assessment.opportunities) || !Array.isArray(plan.placements)) {
    throw new WorkflowError(label + ' 缺少机会评估或实际点位');
  }
  const points = new Map(plan.placements.map(point => [point?.id, point]));
  const row = assessment.opportunities.find(item => item?.decision === 'adopted'
    && item.opportunityId === change.opportunityId && points.get(item.placementId)?.channel === change.channel);
  if (!row) throw new WorkflowError(label + ' 须关联本渠道的采用行和实际点位 ' + change.opportunityId);
  const point = points.get(row.placementId);
  for (const key of ['scenario', 'value', 'placementId']) requireDetail(row[key], label + '.' + key);
  requireDetail(point.format, label + '.format');
  return { row, point };
}

/** 每个渠道的同一编号只允许一次净变更，顺序不能决定保留哪一份权益。 */
function applyOpportunityChange(channels, original, touched, decisions, input, change, index) {
  const { owner, plan, source } = input;
  const label = `盈利评估 monetizationAssessment.changes[${index}]（${owner}）`;
  if (!['add', 'replace', 'retire'].includes(change?.action)) throw new WorkflowError(label + '.action 须为 add、replace 或 retire');
  const { action, channel, opportunityId: id, replaces, reason, userDecision } = change;
  const fields = ['channel', 'opportunityId', 'reason'];
  if (action === 'replace') fields.push('replaces');
  if (action !== 'add') fields.push('benefitDisposition');
  for (const key of fields) requireDetail(change[key], label + '.' + key);
  fields.push('action', 'userDecision');
  if (Object.keys(change).some(key => !fields.includes(key))) throw new WorkflowError(label + ' 含多余字段，负责方取实际模块');
  const entry = channels.get(channel);
  if (!entry) throw new WorkflowError(label + ' 未登记渠道 ' + channel);
  for (const key of action === 'replace' ? [replaces, id] : [id]) {
    const identity = JSON.stringify([channel, key]);
    if (key !== key.trim() || touched.has(identity)) throw new WorkflowError(`${label} ${channel} / ${key} 编号重复变更或含首尾空格`);
    touched.add(identity);
  }
  if (action !== 'add') {
    const old = entry.opportunities.get(replaces ?? id);
    if (old?.decision !== 'adopted' || old.owner !== owner) {
      throw new WorkflowError(label + ' 只能取代或下线本模块已采用的机会 ' + (replaces ?? id));
    }
    entry.opportunities.delete(old.id);
  }
  const { row, point } = action === 'retire' ? {} : opportunityInput(plan, change, label);
  const prior = entry.opportunities.get(id);
  if (prior && (prior.decision === 'adopted' || !userDecision || prior.format !== point.format)) {
    throw new WorkflowError(label + ' 不能重复采用或擅自改变原机会决定 ' + id);
  }
  if (userDecision !== undefined) {
    const previous = decisions.get(channel);
    if (previous && (previous.mode !== userDecision?.mode || previous.safeguards !== userDecision?.safeguards)) {
      throw new WorkflowError(label + ' 同渠道的模式或保障条件冲突 ' + channel);
    }
    applyUserDecision(source, userDecision, entry, point, label);
    decisions.set(channel, userDecision);
  } else if (point) {
    // 即使同批另一机会改变了产品承诺，这一行也不能借用对方的授权。
    assertChannelFormat(original, entry.mode, point, label);
    if (purchaseModes.has(point.format) && point.delivery !== 'simulated') {
      throw new WorkflowError(label + ' 新增购买仅可验证 simulated，真实交易须另行授权');
    }
  }
  if (!point) return;
  assertChannelFormat(channels, entry.mode, point, label);
  entry.opportunities.set(id, { id, scenario: row.scenario, value: row.value, format: point.format,
    decision: 'adopted', owner, reason, reviewWhen: '', ...(purchaseModes.has(point.format) && { delivery: 'simulated' }) });
}

/** 同一工作项多次改版时，归档仅恢复已交付的产品决定，绝不把老点位计为本轮覆盖。 */
function deliveredChanges(repo, { source, owner }) {
  const history = [];
  if (!repo || !source?.moduleChanges) return history;
  const archives = new Set();
  // 仅变更说明而沿用同一计划时，不把该计划再当成上一版增量重放。
  const plans = new Set([(source.moduleIncrementRef ?? source.visual?.modulePlanRef ?? source.modulePlanRef)?.sha256]);
  for (const row of source.moduleChanges) {
    if (row.status === 'rejected' || !row.archiveRef || archives.has(row.archiveRef.sha256)) continue;
    archives.add(row.archiveRef?.sha256);
    const before = readJson(repo, productionIdentity(repo, row.archiveRef, '盈利变更归档')).work;
    if (before?.workItemId !== source.workItemId || before.projectId !== source.projectId || before.stack !== source.stack
        || before.revision + 1 !== row.revision || (before.visual?.objectId ?? before.workItemId) !== owner) {
      throw new WorkflowError('盈利变更归档未绑定原工作项、负责模块和修改前版本');
    }
    if (!['COMPLETE', 'PASSED'].includes(before.globalState) || before.moduleChanges?.some(item => item.status === 'pending')) continue;
    const ref = before.moduleIncrementRef ?? before.visual?.modulePlanRef ?? before.modulePlanRef;
    if (!ref || plans.has(ref.sha256)) continue;
    plans.add(ref.sha256);
    const plan = readJson(repo, productionIdentity(repo, ref, '上次交付的盈利方案'));
    if (plan.monetizationAssessment?.changes !== undefined) history.push({ owner, plan, source: before });
  }
  return history;
}

/** 每次只允许一个来源处置同一机会。按批次形成快照，避免遍历顺序影响扩展权限。 */
function mergeChanges(channels, inputs) {
  const previous = structuredClone(channels);
  const touched = new Set();
  const decisions = new Map();
  for (const input of inputs) {
    const changes = input.plan?.monetizationAssessment?.changes;
    if (changes === undefined) continue;
    if (!Array.isArray(changes) || !changes.length) throw new WorkflowError('盈利评估 monetizationAssessment.changes 必须是非空变更数组');
    requireDetail(input.owner, '盈利评估负责模块');
    for (const [index, change] of changes.entries()) applyOpportunityChange(channels, previous, touched, decisions, input, change, index);
  }
  for (const [channel, decision] of decisions) {
    if (decision.mode === 'none' && [...channels.get(channel).opportunities.values()].some(row => row.decision === 'adopted')) {
      throw new WorkflowError('盈利评估 ' + channel + ' 改为暂无商业化须明确处置全部已采用机会');
    }
  }
}

/** 在签署原件的副本上合并本版计划，不污染同一基线的其他查询或历史回放。 */
export function effectiveMonetizationScope(work, sources, repo) {
  const original = getWorkChannels(work);
  if (!original) return;
  const channels = structuredClone(original);
  const current = [...sources];
  // 前一轮新增的机会必须由本轮继续兑现或明确下线。批次之间可复用编号，批次内只能变更一次。
  for (const input of current.flatMap(item => deliveredChanges(repo, item))) mergeChanges(channels, [input]);
  if (current.some(input => input.plan?.monetizationAssessment?.changes !== undefined)) mergeChanges(channels, current);
  return channels;
}

/** 只从已核验的渠道查找机会，不能拿其他版本的同名机会或不同模块的点位抵扣。 */
function matchOpportunity(channels, owner, row, point, label) {
  const opportunity = channels.get(point.channel)?.opportunities.get(row.opportunityId);
  if (opportunity?.decision !== 'adopted' || opportunity.owner !== owner || opportunity.format !== point.format) {
    throw new WorkflowError(`${label} 的 ${point.channel} / ${row.opportunityId} 须在当前版采用并匹配负责模块 ${owner} 和形式 ${point.format}`);
  }
  // 同一机会可以有多个点位，后续批次也不得借另一个入口升级到真实扣费。
  if (opportunity.delivery && point.delivery !== opportunity.delivery) throw new WorkflowError(label + ' 新增购买仅可验证 simulated');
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
  if (missing.length) throw new WorkflowError(`${owner === undefined ? '最终集成' : 'V1'} 盈利评估遗漏已采用机会 ${missing.join('、')}，请补齐实际点位或登记取代、下线关系`);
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
export function assertMonetizationAssessment(work, plan, points,
  channels = effectiveMonetizationScope(work, [{ owner: work.visual?.objectId ?? work.workItemId, plan, source: work }])) {
  const bound = getWorkMonetization(work);
  const assessment = plan.monetizationAssessment;
  const label = 'V1 盈利评估 monetizationAssessment';
  if (!bound && (work.gameProjectRef || work.productProjectRef)) {
    // 只读回放可能没有重新加载项目；正式 V1 提交不能用方案自报的模式代替产品决定。
    if ((work.visual?.stage ?? work.moduleStage) === 'V1') throw new WorkflowError(label + ' 缺少已核验的阶段 2 盈利决定');
    return;
  }
  if (!channels && assessment?.changes !== undefined) throw new WorkflowError(label + '.changes 缺少已核验的产品渠道');
  // 纯免费项目只有本轮已核对的明确决定才能开放相应渠道，其他渠道沿用各自的原模式。
  const modes = new Set([...(channels?.values() ?? [])].map(entry => entry.mode ?? bound));
  const mode = modes.size === 1 ? [...modes][0] : bound ?? plan.monetization?.mode;
  if (!mode && plan.monetization === undefined && assessment === undefined && !points.size) return;
  // 本地轻量修复未改动业务决定时沿用已确认方案，不让该豁免放行新增入口。
  if (work.workflowMode === 'light' && !points.size && assessment === undefined && plan.monetization === undefined) return;
  if (!STAGE2_MONETIZATION_OPTIONS.some(option => option.id === mode)) throw new WorkflowError(label + ' 缺少有效的盈利模式');
  if (bound && plan.monetization?.mode !== undefined && plan.monetization.mode !== mode) {
    throw new WorkflowError(label + ' 的自报模式与有效盈利决定冲突');
  }
  if (!bound) requireDetail(plan.monetization.basis, label + ' 独立增量 monetization.basis');
  if (mode === 'none' && modes.size <= 1) {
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
export function assertFinalOpportunities(work, sources, repo) {
  const current = [...sources];
  const channels = effectiveMonetizationScope(work, current, repo);
  if (!channels) {
    if (work.gameProjectRef || work.productProjectRef) throw new WorkflowError('最终集成盈利评估缺少已核验的阶段 2 渠道范围');
    return;
  }
  const covered = new Set();
  const used = new Set();
  for (const { owner, plan } of current) {
    const points = new Map((plan.placements ?? []).map(point => [point.id, point]));
    if (points.size !== (plan.placements?.length ?? 0)) throw new WorkflowError('最终集成盈利评估点位重复 ' + owner);
    for (const row of plan.monetizationAssessment?.opportunities ?? []) {
      if (row.decision !== 'adopted') continue;
      const point = points.get(row.placementId);
      if (!point) throw new WorkflowError(`最终集成盈利评估 ${owner} 缺少点位 ${row.placementId}`);
      if (used.has(point.id)) throw new WorkflowError('最终集成盈利评估点位重复 ' + point.id);
      used.add(point.id);
      points.delete(point.id);
      covered.add(matchOpportunity(channels, owner, row, point, '最终集成盈利评估'));
      assertChannelFormat(channels, getWorkMonetization(work), point, '最终集成盈利评估 ' + point.id);
    }
    if (points.size) throw new WorkflowError('最终集成盈利评估未覆盖点位 ' + [...points.keys()].join('、'));
  }
  assertCovered(channels, covered);
}
