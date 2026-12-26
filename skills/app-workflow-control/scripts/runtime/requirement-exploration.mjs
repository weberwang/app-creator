import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { GAME_STACKS, STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { gameContentBrief } from './game-project.mjs';
import { assessLiveOps, checkActivityScope, liveOpsHandoff, validateLiveActivity } from './game-live-ops.mjs';
import { evaluatePlayDepth } from './play-depth.mjs';
import { boundExpansion } from './product-expansion-record.mjs';
import { selectedSystems } from './product-system-flow.mjs';
import { moduleBaseline, moduleDesigns, moduleDeltaGuidance, validateModuleDelta } from './module-design-delta.mjs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { getWorkMonetization, getWorkSource } from './work-source.mjs';
import { withWorkLock } from './work-lock.mjs';

/** 讨论独立于工作项和审批。基础工程、首模块、后续模块按同一批准版本共享项目级记录。 */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 只有成功移交的基础工程与正式模块有需求拓展入口，设计提案和轻量修复保持原边界。 */
export function canExploreRequirements(work) {
  if (!work || work.workflowMode === 'light' || work.visual?.designIntent === 'proposal') return false;
  if (work.workItemType === 'FOUNDATION') return work.stageId === 'foundation-engineering' && work.globalState === 'COMPLETE';
  return work.stageId === 'scene-production' && Boolean(work.visual?.stage ?? work.moduleStage);
}

/** 模块按工作项与批次隔离，返修或证据目录轮换不重新发起整轮讨论。 */
function location(repo, work, scope, workItem = getWorkSource(work)) {
  const ref = work.gameProjectRef ?? work.productProjectRef;
  const project = digest([work.projectId, work.stack, ref && fileIdentityKey(repo, ref.path), ref?.sha256]);
  const key = scope === 'project' ? project : digest([project, work.workItemId, work.productionBatchId,
    fileIdentityKey(repo, workItem ?? '.workflow-control/work-items/' + work.workItemId + '.json')]);
  return '.workflow-control/requirement-exploration/' + scope + '-' + key + '.json';
}

/** 严格限制进入对话记录的字段，不能从提议注入审批、阶段或工作项输出路径。 */
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new WorkflowError('V0 需求拓展记录含未知字段或格式错误');
  }
}

/** 记录可追溯的业务结论，不把空白、对象或消息数组当作用户选择。 */
function text(value, name) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) throw new WorkflowError('需求拓展须提供有效的 ' + name);
  return value;
}

/** 每轮同一建议只能出现一次，避免前后相反的选择被最后一行覆盖。 */
function unique(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new WorkflowError('须至少列出一项建议或选择');
  const ids = new Set();
  for (const row of rows) {
    const id = text(row?.id, 'id');
    if (ids.has(id)) throw new WorkflowError('同轮建议 ID 重复 ' + id);
    ids.add(id);
  }
  return rows;
}

/** 不把空白、占位或跳过声明当作已经分析、推荐或沟通的依据。 */
function concrete(value, name) {
  const result = text(value, name);
  if (/^(?:跳过|略|暂缓|无|无须分析|无需分析|待定|待补充|待确认|同上|通过|已完成|已展示|已发送|已沟通|已告知|skip|todo|tbd|n\/a|null|[-—.。…]+)[。！!]?$/iu.test(result)) {
    throw new WorkflowError('V0 不允许跳过，' + name + ' 须提供具体内容');
  }
  return result;
}

/** 节点由作者按实际顺序给出，不能把并列建议、长段落或任意标点推断为流程。 */
function flowSteps(flow) {
  if (!Array.isArray(flow) || flow.length < 2 || flow.length > 7) throw new WorkflowError('V0 flow 须包含 2–7 个流程节点');
  for (const step of flow) {
    concrete(step, 'flow 流程节点');
    if (/[\r\n\u2028\u2029]/u.test(step) || [...step].length > 24) throw new WorkflowError('V0 flow 每个节点须为不超过 24 字的单行短语');
  }
  return flow;
}

/** 每个范围都要给出盈利判断。维持免费或不在此处设置入口也是有效结论，不自动生成待确认项。 */
function businessRecommendation(value) {
  if (!value) throw new WorkflowError('V0 须提供 monetization 盈利模式推荐和理由');
  fields(value, ['recommendation', 'reason', 'alternative']);
  const recommendation = concrete(value.recommendation, 'monetization.recommendation');
  const reason = concrete(value.reason, 'monetization.reason');
  if (reason === recommendation) throw new WorkflowError('盈利推荐须单独说明理由');
  if (value.alternative !== undefined) concrete(value.alternative, 'monetization.alternative');
  return value;
}

/** 候选方案描述用户路径和边界，不携带渠道授权、真实交易开关或 V1 点位决定。 */
function validateOffer(offer) {
  if (!offer) throw new WorkflowError('盈利建议须提供 offer 设计');
  fields(offer, ['mode', 'channel', 'flow', 'limits', 'fallback', 'verification']);
  const option = STAGE2_MONETIZATION_OPTIONS.find(option => option.id === offer.mode);
  if (!option) throw new WorkflowError('offer.mode 须使用有效的盈利模式');
  for (const key of ['channel', 'limits', 'fallback', 'verification']) concrete(offer[key], 'offer.' + key);
  flowSteps(offer.flow);
  return option.label;
}

/** 游戏的成长路线独立于研发顺序和付费流程。纯辅助模块仅说明它如何支撑主循环。 */
function validatePlayDepth(depth, scope) {
  if (!depth) throw new WorkflowError('游戏 V0 须提供 playDepth，说明当前玩法、重复点、递进和试玩验收');
  if (depth.type === 'support') {
    if (scope !== 'module') throw new WorkflowError('项目全局须分析核心玩法，不能作为辅助模块');
    fields(depth, ['type', 'reason']);
    concrete(depth.reason, '辅助模块与核心玩法的关系');
    return depth;
  }
  fields(depth, ['type', 'genres', 'customGenre', 'dimensions', 'boundary', 'baseline', 'gap', 'arc', 'verification',
    'source', 'evidence', 'choice', 'coverage', 'increment']);
  if (!['levels', 'simulation', 'mixed', 'other'].includes(depth.type)
    || !['prototype', 'fixed', 'planned'].includes(depth.boundary)) {
    throw new WorkflowError('playDepth 须指定玩法类型和原型、限定范围或已有规划');
  }
  if (!['design', 'playtest'].includes(depth.source) || !['unknown', 'same', 'different'].includes(depth.choice)
    || !['unknown', 'enough', 'exhausted'].includes(depth.coverage)) {
    throw new WorkflowError('playDepth 须标明判断来自设计还是试玩，说明玩家选择是否变化、内容是否足够');
  }
  const facts = ['baseline', 'gap', 'evidence', 'verification'].map(key => concrete(depth[key], 'playDepth.' + key));
  if (new Set(facts).size !== facts.length) throw new WorkflowError('玩法现状、判断理由、事实依据和试玩验收须分别说明');
  const arc = flowSteps(depth.arc);
  // 只有关卡编号或倍率，无法解释后一次操作为何不同。具体策略是否成立仍交给用户试玩判断。
  if (arc.length > 5 || new Set(arc).size !== arc.length
    || arc.some(step => /^(?:第?[一二三四五六七八九十百\d]+关|关卡\s*\d+|解锁点\s*\d+|[\d.]+[倍x×])$/iu.test(step))) {
    throw new WorkflowError('playDepth.arc 须用 2–5 个不同短节点说明玩家做法的变化，不能只写关号、解锁编号或倍率');
  }
  const assessment = evaluatePlayDepth(depth, { fields, concrete });
  if (assessment.decision === 'expand') {
    const step = depth.increment;
    if (!Number.isSafeInteger(step?.count) || step.count < 1) throw new WorkflowError('试玩后建议扩量须写明最小增量 increment.count');
    fields(step, ['count', 'unit', 'purpose', 'proposalId']);
    for (const key of ['unit', 'purpose', 'proposalId']) concrete(step[key], 'increment.' + key);
  } else if (depth.increment !== undefined) {
    throw new WorkflowError('只有试玩证实策略有变化且内容已耗尽、用户未限定规模时才能建议扩量');
  }
  return { ...depth, ...assessment };
}

/** 一条建议只决定一处变化，后续方向单独保留，绝不视为本批扩量指令。 */
function validateChallenge(challenge, view, decisionType) {
  if (!view.playDepth || view.playDepth.type === 'support' || decisionType !== 'core') {
    throw new WorkflowError('玩法拓展 challenge 须属于游戏玩法的核心取舍 core，并附本轮问题');
  }
  fields(challenge, ['timing', 'trigger', 'choice', 'outcome', 'verification']);
  if (!['current', 'later'].includes(challenge.timing)) throw new WorkflowError('玩法建议须区分本批 current 和后续方向 later');
  const parts = ['trigger', 'choice', 'outcome', 'verification'].map(key => concrete(challenge[key], 'challenge.' + key));
  if (new Set(parts).size !== parts.length) throw new WorkflowError('玩法建议须分别说明触发、玩家取舍、结果和验收');
}

/** 一次可见消息可同时覆盖两个范围。引用只用于追溯，不能作为用户已读或采纳的凭据。 */
function recordRecommendation(view, round, assistantMessages, scope) {
  const keys = ['action', 'analysis', 'recommendation', 'assistantMessageRef', 'flow', 'monetization'];
  if (round.action === 'propose') keys.push('proposals');
  if (view.playDepthRequired || view.gameModule) keys.push('playDepth', 'liveOps');
  fields(round, keys);
  const analysis = concrete(round.analysis, 'analysis 分析结论');
  const recommendation = concrete(round.recommendation, 'recommendation');
  const ref = concrete(round.assistantMessageRef, 'assistantMessageRef');
  if (analysis === recommendation) throw new WorkflowError('recommendation 须单独说明面向用户的推荐及理由');
  if (view.proposals.some(row => row.userMessageRef === ref)) throw new WorkflowError('用户选择不能充当助手展示推荐的消息');
  view.flow = flowSteps(round.flow);
  if (view.moduleOnly && round.monetization === undefined) delete view.monetization;
  else view.monetization = businessRecommendation(round.monetization);
  if (view.moduleOnly) {
    // 只有模块内确有玩法或运营变化才补做专项，不要求重填整个系统的八维分析。
    delete view.playDepth;
    delete view.liveOps;
    if (round.playDepth !== undefined) view.playDepth = validatePlayDepth(round.playDepth, scope);
    if (round.liveOps !== undefined) view.liveOps = assessLiveOps(round.liveOps, view.playDepth, { fields, concrete, flowSteps });
  } else if (view.playDepthRequired) {
    view.playDepth = validatePlayDepth(round.playDepth, scope);
    // 纯支撑模块可直接沿用全局结论。涉及独立活动时，和玩法模块一样说明运营取舍。
    if (view.playDepth.type === 'support' && round.liveOps === undefined) delete view.liveOps;
    else view.liveOps = assessLiveOps(round.liveOps, view.playDepth, { fields, concrete, flowSteps });
  }
  assistantMessages.add(ref);
  view.analysis = analysis;
  view.recommendation = recommendation;
}

/** 将活动、核心玩法和盈利决定分别提问，避免用勾选活动替代其他授权。 */
function validateSuggestion(row, view, baseline) {
  const keys = ['id', 'title', 'design', 'benefit', 'cost', 'impact', 'priority', 'decisionType'];
  if (!['suggestion', 'core', 'monetization', 'liveOps'].includes(row.decisionType)) {
    throw new WorkflowError('decisionType 须区分普通建议 suggestion、核心取舍 core、盈利策略 monetization 和运营活动 liveOps');
  }
  if (row.decisionType !== 'suggestion') keys.push('question');
  const business = row.decisionType === 'monetization';
  const activity = row.decisionType === 'liveOps';
  fields(row, [...keys, ...(business ? ['offer'] : []), ...(activity ? ['activity'] : []),
    ...(row.challenge !== undefined ? ['challenge'] : []), ...(view.moduleOnly ? ['delta'] : [])]);
  for (const key of keys) concrete(row[key], key);
  if (view.moduleOnly) validateModuleDelta(row, baseline, view.inherited, { fields, concrete });
  if (activity) validateLiveActivity(row.activity, view, { fields, concrete });
  if (row.challenge !== undefined) validateChallenge(row.challenge, view, row.decisionType);
  if (!['essential', 'recommended', 'optional'].includes(row.priority)) throw new WorkflowError('需求拓展优先级无效');
  if (business) return validateOffer(row.offer);
}

/** 复用同一套规则处理新输入和历史回放。只有用户明确选择才进入下一步的候选清单。 */
function applyRound(view, round, assistantMessages, scope, baseline) {
  const { action } = round ?? {};
  const byId = new Map(view.proposals.map(row => [row.id, row]));
  // 明确要求仍须简短告知处理方式，不为完成分析而虚构新增建议。
  if (action === 'analyze' || action === 'propose') recordRecommendation(view, round, assistantMessages, scope);
  if (action === 'analyze') {
    if (!view.proposals.length) view.state = 'settled';
  } else if (action === 'propose') {
    for (const row of unique(round.proposals)) {
      const modeLabel = validateSuggestion(row, view, baseline);
      const prior = byId.get(row.id);
      if (prior && prior.decision !== 'pending') throw new WorkflowError('已决定的建议不得通过重新提议改写 ' + row.id);
      if (prior && Boolean(prior.activity) !== Boolean(row.activity)) throw new WorkflowError('运营活动与其他建议须分开编号');
      const increment = view.playDepth?.increment;
      byId.set(row.id, { ...row, ...(modeLabel && { modeLabel }),
        ...(increment?.proposalId === row.id && { increment }), decision: 'pending' });
    }
    view.proposals = [...byId.values()];
    view.state = 'discussing';
  } else if (action === 'decide' || action === 'defer') {
    // 全部暂缓也会解除 V1 的等待条件，须和逐项确认一样有用户答复。
    const defer = action === 'defer';
    fields(round, ['action', 'userMessageRef', defer ? 'reason' : 'choices']);
    const pending = view.proposals.filter(row => row.decision === 'pending');
    if (defer && !pending.length) throw new WorkflowError('仅可暂缓已分析的待决建议，V0 不允许跳过');
    const source = concrete(round.userMessageRef, 'userMessageRef');
    if (assistantMessages.has(source)) throw new WorkflowError('助手展示推荐的消息不能代替用户答复');
    if (defer) view.reason = text(round.reason, 'reason');
    const choices = defer ? pending.map(({ id }) => ({ id, decision: 'deferred' })) : unique(round.choices);
    for (const choice of choices) {
      fields(choice, ['id', 'decision', 'adjustment']);
      const row = byId.get(choice.id);
      if (!row || !['accepted', 'deferred', 'declined'].includes(choice.decision)) throw new WorkflowError('未知建议或选择 ' + choice.id);
      if (choice.adjustment !== undefined) {
        if (choice.decision !== 'accepted') throw new WorkflowError('仅采纳时可填写调整后的实际范围');
        text(choice.adjustment, 'adjustment');
      }
      // 调整后的范围整体替代原建议，不将用户明确排除的部分带入 V1。
      row.decision = choice.decision;
      row.userMessageRef = source;
      if (choice.adjustment !== undefined) row.adjustment = choice.adjustment;
      else delete row.adjustment;
    }
    view.state = view.proposals.some(row => row.decision === 'pending') ? 'discussing'
      : view.proposals.every(row => row.decision === 'deferred') ? 'deferred' : 'settled';
  } else throw new WorkflowError('V0 不允许跳过，需求拓展 action 须为 analyze、propose、decide 或 defer');
  if (action === 'analyze' || action === 'propose') checkActivityScope(view);
  // 推荐加深或扩量时必须给出能独立选择的设计。用户已经拒绝或暂缓时不再强制重问。
  const depth = view.playDepth;
  if (depth?.decision === 'deepen' && !view.proposals.some(row => row.challenge?.timing === 'current')) {
    throw new WorkflowError('请用 propose 提出本批可勾选的玩法变化 challenge，不能只增加数量或盈利点位');
  }
  if (depth?.decision === 'expand' && (byId.get(depth.increment.proposalId)?.challenge?.timing !== 'later'
    || !isDeepStrictEqual(byId.get(depth.increment.proposalId).increment, depth.increment))) {
    throw new WorkflowError('扩量建议必须绑定单独勾选的后续方向，不能直接加入当前批次');
  }
  if (action === 'propose' || action === 'decide') delete view.reason;
  view.revision++;
}

/** 按轮次回放，绑定当前工作项快照和讨论内容，拒绝跨模块误用与陈旧选择。 */
function readScope(repo, work, scope, workItem) {
  const registered = Boolean(work.gameProjectRef || work.productProjectRef);
  if (registered && scope === 'project') {
    // 2.5 是系统取舍的唯一来源，V0 没有第二份项目选票或独立的系统写入入口。
    return { view: { state: 'inherited', revision: 0, proposals: [], basisSha256: digest([work, '2.5']) } };
  }
  const path = location(repo, work, scope, workItem);
  const data = existsSync(repoPath(repo, path).absolute) ? readJson(repo, path, '需求拓展记录') : { path, rounds: [] };
  if (data?.path !== path || !Array.isArray(data.rounds)) throw new WorkflowError('需求拓展记录与当前范围不一致');
  // 方案已绑定、登记增量或其他模块已开工，均不能替代本范围内的实际分析记录。
  const suggest = work.workItemType === 'FOUNDATION' || (work.visual?.stage ?? work.moduleStage) === 'V1';
  const view = { state: suggest ? 'suggest' : 'inactive', revision: 0, proposals: [] };
  const baseline = boundExpansion(work);
  if (registered) {
    view.moduleOnly = true;
    view.gameModule = GAME_STACKS.includes(work.stack);
    view.inherited = baseline ? moduleDesigns(baseline, work.workItemId) : [];
  } else if (GAME_STACKS.includes(work.stack)) view.playDepthRequired = true;
  // 保留本范围历次展示来源供登记选择时核对，原始消息引用不下发工坊。
  const assistantMessages = new Set();
  for (const round of data.rounds) applyRound(view, round, assistantMessages, scope, baseline);
  view.basisSha256 = digest([work, data]);
  return { data, view, assistantMessages };
}

/** 采纳只生成设计交接。已有方案仍须评估差异，未采纳建议不写入正式需求和当前版文档。 */
function handoff(view, later = false, conflict = false) {
  return ['project', 'module'].flatMap(scope => (view[scope]?.proposals ?? [])
    .filter(row => row.decision === 'accepted' && (row.delta?.kind === 'conflict') === conflict
      && (conflict || ((row.challenge ?? row.activity)?.timing === 'later') === later))
    .map(row => ({ scope, id: row.id, title: row.title, design: row.adjustment ?? row.design, userMessageRef: row.userMessageRef,
      ...(row.delta && { delta: row.delta }),
      ...(row.challenge && { decisionType: 'core', ...(row.adjustment ? { redesign: true }
        : { challenge: row.challenge, ...(row.increment && { increment: row.increment }) }) }),
      ...(row.activity && { decisionType: 'liveOps', ...(row.adjustment ? { redesign: true } : { activity: row.activity }) }),
      // 改写后旧流程、频控和权益可能已经失效，只交接用户改写的全文并要求重新设计。
      ...(row.offer && { decisionType: 'monetization', ...(row.adjustment ? { redesign: true } : { offer: row.offer }) }) })));
}

/** 变更与对话分别展示。同对象待验证的新值优先，撤回后只可回到仍生效的值，不回放被替换的草案。 */
function explicitChanges(work) {
  const current = new Map();
  // 工坊预览直接读取工作项，异常清单不应中断其他记录的展示。
  if (!Array.isArray(work.moduleChanges)) return [];
  for (const row of work.moduleChanges) {
    if (!['pending', 'effective'].includes(row?.status)) continue;
    const { id, kind, object, after, status, source, consumers, verification, entityId, fields, functionIds, resolution } = row;
    // 不下发 before、历史原因或归档正文，避免代理把旧要求当成本次设计输入。
    current.set(object, { id, kind, object, after, status, source, consumers, verification,
      ...(entityId && { entityId }), ...(fields && { fields }), ...(functionIds && { functionIds }), ...(resolution && { resolution }) });
  }
  return [...current.values()];
}

/** 对话可以分轮补齐，已作出的选择与尚缺的分析独立判断。 */
function needsAnalysis(view) {
  if (view.state === 'inherited') return false;
  return !view.analysis || !view.recommendation || (view.playDepthRequired && !view.playDepth);
}

/** 送审、批准和自动冻结都重新回放两级记录，防止在预览之后新增的建议漏过确认。 */
export function assertRequirementExploration(repo, work) {
  if (!canExploreRequirements(work) || work.stageId !== 'scene-production') return;
  const baseline = moduleBaseline(repo, work);
  for (const scope of baseline ? ['module'] : ['project', 'module']) {
    const label = scope === 'project' ? '项目全局' : '当前模块';
    let view;
    try { ({ view } = readScope(repo, work, scope)); }
    catch (error) { throw new WorkflowError('V0 ' + label + '分析记录无效，请核对原记录。' + error.message); }
    if (needsAnalysis(view)) throw new WorkflowError('V0 ' + label + '需求拓展分析未完成，请先在聊天中展示推荐和理由，再用 explore-requirements --scope '
      + scope + ' 登记流程、分析、推荐及消息出处。');
    if (view.state === 'discussing') throw new WorkflowError('V0 ' + label + '建议待确认，请等待用户勾选、修改并确认后再推进 V1。');
    if (view.proposals.some(row => row.decision === 'accepted' && row.delta?.kind === 'conflict')) {
      throw new WorkflowError('V0 模块与系统设计有未解决的冲突，请先评估影响并复核原决定');
    }
  }
}

/** 工坊与控制器共用只读投影。损坏记录可定位修复，不撤销既有审批。 */
export function requirementExploration(repo, work, workItem, { resolvePlan = false } = {}) {
  if (!repo || !canExploreRequirements(work)) return;
  const view = {};
  if (resolvePlan) {
    try { moduleBaseline(repo, work); }
    catch (error) { view.productExpansionIssue = error.message; }
  }
  for (const scope of ['project', 'module']) {
    if (scope === 'module' && work.workItemType === 'FOUNDATION') continue;
    try { view[scope] = readScope(repo, work, scope, workItem).view; }
    catch (error) { view[scope] = { state: 'inactive', revision: 0, proposals: [], error: error.message }; }
  }
  view.handoff = handoff(view);
  if (view.module?.moduleOnly) view.conflicts = handoff(view, false, true);
  if (GAME_STACKS.includes(work.stack)) {
    view.future = handoff(view, true);
    try {
      const content = gameContentBrief(repo, work, resolvePlan);
      if (content) view.gameContent = content;
    } catch (error) {
      // 已签署的上游被重置时仍能核对原讨论，但不得将过期计划投影为有效数量。
      if (!(error instanceof WorkflowError)) throw error;
      view.gameContentIssue = error.message;
    }
  }
  const expansion = boundExpansion(work);
  // V0 只交接用户选定的首版设计与有效联动，完整愿景、候选成本和远期路线留给阶段 3。
  if (expansion) view.productExpansion = { required: expansion.required, optional: expansion.optional,
    systems: selectedSystems(expansion.systems, expansion, false) };
  view.explicitChanges = explicitChanges(work);
  return view;
}

/** 以实际产品选择为起点，逐渠道核对后续变更。可比较的候选方向不代表已授权接入。 */
function businessGuidance(work, scope, inherited = false) {
  const mode = getWorkMonetization(work);
  const focus = {
    ads: '广告优先比较自愿激励与自然间隙，限定渠道形式、频次和发奖条件。',
    iap: '内购比较一次购买与订阅，说明持续价值、权益期限和恢复购买。',
    hybrid: '混合模式区分免费、观看和购买所得，处理互斥、已购免广告及替代权益。',
    'paid-download': '付费下载设计商店购买后的资格核验、离线和重装恢复，应用内不重复收费。',
    none: '本版暂无商业化，核对免费路径和已购权益，不新增收费或广告。',
  }[mode];
  const direction = scope === 'project'
    ? '结合核心用户、使用频率和持续成本比较适合的盈利模式，推荐一个方向，说明相对备选的取舍。'
    : '沿模块实际操作设计盈利点位，说明触发时机、用户所得、限制、失败恢复及验收；不适用时说明原因。';
  return (inherited ? '仅当本模块涉及变现差异时，列明实体、依赖和验收条件。' : '单列盈利设计和推荐。')
    + '核对当前版已允许的商业模式与各渠道盈利机会，守住免费或已购承诺。'
    + (focus ?? '未知时不推断盈利机会已获许可，可比较待核实方向。')
    + (mode === 'none' ? '' : direction)
    + (inherited ? '' : '两级均填写 monetization 的 recommendation 和 reason，备选放 alternative。')
    + '新增或变更策略用 monetization 建议附 offer 流程和边界，等待勾选确认。';
}

/** 先判断玩家还缺哪种选择，再讨论是否需要扩量。初始数量不构成扩量证据。 */
function playDepthGuidance(view, scope) {
  if (!view[scope]?.playDepthRequired) return '';
  const baseline = view.gameContentIssue ? '本版内容依据待核对，先复核上游。'
    : view.gameContent ? '核对 gameContent 的本版规模、解锁条件和首批编号，区分规划、实装与已验收。'
    : '从原始目标、现有场景和实际试玩记录核对范围。';
  return baseline + (scope === 'project'
    ? '主动判断是否需要更多内容，立项或首试玩只有一景、两关或几个解锁点很正常，不按数量自动扩量。'
    : '本模块只分析它改变的操作和取舍，纯支撑模块用 support 说明，不重复提问全局规模。')
    + '关卡看原策略何时需要改变，模拟经营看解锁后产生的新取舍和下一目标。填写 playDepth，区分设计推演和真实试玩。'
    + '按 requirement-exploration.md 选 genres 主副玩法，未列出的用 other 和 customGenre。按类型举例，逐项写 dimensions 的核心玩法、策略、内容、成长、长期目标、重玩和商业化依据。'
    + '选择重复先加深机制，证据不足先设计最小试玩，已够用则保留。仅试玩证实有新策略但缺应用机会时建议最小增量。'
    + '加深或扩量用 core 建议附 challenge，等待勾选。扩量只记后续方向，不预制后续关卡。'
    + '第八维 retention 判断为何回访。按 skills/app-workflow-control/references/game-live-ops.md 填 liveOps，区分原型、首版和上线后。'
    + '按类型比较签到、每日任务、转盘等与不做活动的取舍，首版只推荐能支持核心玩法的最小组合。新增活动用 liveOps 建议附 question、activity，区分本批与储备，补充文字或附件只用于重评。';
}

/** 非交互查询仅提示等待，不重复发起讨论。两级选择分别确认，避免用模块答复代替全局决定。 */
export function pendingExploration(view) {
  const waiting = [];
  if (view?.project?.state === 'discussing') waiting.push('项目');
  if (view?.module?.state === 'discussing') waiting.push('模块');
  if (waiting.length) return 'V0 ' + waiting.join('、') + '建议待确认。用 show_app_workshop（已有卡用 refresh_app_workshop）送审 review=v0_review，'
    + '传 projectPath、阶段 5 正式模块 workItemPath。等待用户勾选、修改并确认，暂停 V1 送审和冻结。'
    + '自定义想法和附件只作讨论资料，重评后把新增取舍列为可勾选建议。卡内确认自动保存，不重复登记。仅聊天答复时核对范围、revision、basisSha256 和建议 ID，用 decide 登记选择。未答复不代选、不自动暂缓。';
}

/** 给执行者的下一步以真实用户选择为准，不能从建议优先级推断采纳。 */
export function explorationInstruction(view, work, explicitScope) {
  if (!view) return;
  const waiting = pendingExploration(view);
  if (!explicitScope && waiting) return waiting;
  if (!explicitScope && work.workItemType !== 'FOUNDATION' && (work.visual?.stage ?? work.moduleStage) !== 'V1') return;
  if (view.project?.state === 'inherited') {
    if (waiting) return waiting;
    const business = view.module && !view.module.analysis && !view.productExpansionIssue && getWorkMonetization(work)
      ? businessGuidance(work, 'module', true) : '';
    return moduleDeltaGuidance(view) + business + liveOpsHandoff(view);
  }
  // 首先补缺，已有分析即使保留建议也不重复发问。讨论仅由显式入口继续。
  const scope = explicitScope ?? ['project', 'module'].find(key => view[key] && needsAnalysis(view[key]));
  const prefix = '按 skills/app-workflow-control/references/requirement-exploration.md 进行阶段 5 V0 需求拓展。';
  const context = (view.productExpansion ? '先对照阶段 2.5 productExpansion，沿用已确认的首版范围，仅分析本批差异。可选项不自动制作，预留与储备不进本批。' : '')
    + (view.explicitChanges.length ? '沿用 metadata.requirementExploration.explicitChanges 的当前要求，区分已生效与待验证，不代签。' : '')
    + (view.future?.length ? 'future 仅保留后续方向，等首批验收和批次确认，不写入本批 V1。' : '') + liveOpsHandoff(view);
  if (!scope) return view.handoff.length ? context + '按 metadata.requirementExploration.handoff 读取已采纳范围，只将适用项带入 V1，不重复询问。'
    + (view.handoff.some(row => row.decisionType === 'monetization')
      ? '盈利建议按当前渠道核对权益和权限，redesign 项按改写全文重新设计，交接 monetizationAssessment，不自动改变授权或发起交易。' : '') : context || undefined;
  const current = view[scope];
  const subject = scope === 'project' ? '项目全局' : '当前模块';
  if (current.error) return prefix + subject + '分析记录无效，修复后再送审或冻结 V1。' + current.error;
  if (current.state === 'discussing') return prefix + context + '继续' + subject + '对话，只更新未决建议。'
    + (explicitScope ? playDepthGuidance(view, scope) + businessGuidance(work, scope) : '') + waiting;
  if (!needsAnalysis(current)) return explicitScope
    ? context + '沿用' + subject + '已有选择，仅在用户要求或发现新机会时按需重开 V0。只将 handoff 的适用范围带入方案，已有实现先评估影响。'
      + (current.playDepth?.decision === 'test' ? '先按 playDepth.verification 试玩，有新证据再判断是否扩量。' : '') : undefined;
  return prefix + context + '先结合当前有效需求与已完成内容，主动分析' + subject + '，'
    + (scope === 'project' ? '首次在聊天中主动交流一次，说明现状、缺口和推荐开发顺序，区分必要、推荐、可选。'
      : '新模块必须主动展示推荐设计及理由，说明操作反馈、异常恢复和跨模块联动。')
    + '沿用适用的全局结论，列明实体、依赖和验收条件。' + playDepthGuidance(view, scope) + businessGuidance(work, scope)
    + (work.visual ? '按操作路径核对角色、场景与 UI 的复用或新增需求，正式专项设定留到 V2.0。' : '')
    + '先向用户展示简短流程图和带编号的勾选清单，每项只写建议和简短理由，详细分析留在工坊折叠区。'
    + '再用 explore-requirements --scope ' + scope + ' 记录 flow（2–7 个单行短节点，每项不超过 24 字）、monetization、analysis、recommendation 和 assistantMessageRef。'
    + '无新增建议用 analyze 继续。有建议用 propose 记录收益、成本及影响，送审 review=v0_review，等待用户勾选、修改并确认。'
    + 'decisionType 区分普通建议 suggestion、核心分歧 core、新增或改变盈利策略 monetization'
    + (current.playDepthRequired ? '、运营活动 liveOps' : '') + '。除普通建议外须当轮询问并记录 question。'
    + (scope === 'project' && view.module?.state === 'suggest' ? '同轮可一并展示当前模块专项设计，分别记录两个范围。' : '');
}

/** 显式命令支持在开发中重开探索，讨论只写独立记录，永不调用生产、回退或审批入口。 */
export async function exploreRequirements({ repo, workItem, scope, spec, loadWork, cardDecision }) {
  if (!['project', 'module'].includes(scope)) throw new WorkflowError('--scope 须为 project 或 module');
  const work = loadWork(repo, workItem);
  if (!canExploreRequirements(work) || (scope === 'module' && work.workItemType === 'FOUNDATION')) {
    throw new WorkflowError('需求拓展仅适用于已完成基础工程的项目交接或阶段 5 正式模块');
  }
  const path = location(repo, work, scope, workItem);
  /** 同一项目可从不同工作项发起对话。按实际讨论记录串行复核，工作项锁防止同时推进后沿用旧预览。 */
  async function save() {
    const latest = loadWork(repo, workItem);
    if (!canExploreRequirements(latest) || location(repo, latest, scope, workItem) !== path) throw new WorkflowError('需求拓展来源已变化，请重新读取');
    const baseline = moduleBaseline(repo, latest);
    if (baseline && scope === 'project') throw new WorkflowError('阶段 2.5 系统决定只读，V0 只允许登记 --scope module 模块差异');
    const { data, view, assistantMessages } = readScope(repo, latest, scope, workItem);
    // 工坊只接受当前范围的整组选项。CLI 的部分答复仍可逐次登记，两个入口共用锁和过期检查。
    const { basisSha256, ...round } = cardDecision ?? readJson(repo, spec, '需求拓展输入') ?? {};
    if (basisSha256 !== view.basisSha256) throw new WorkflowError('需求拓展依据已变化，请重新读取当前讨论');
    if (cardDecision) {
      const pending = view.proposals.filter(row => row.decision === 'pending');
      if (round.action !== 'decide' || !Array.isArray(round.choices) || !pending.length || round.choices.length !== pending.length
        || round.choices.some((choice, i) => choice?.id !== pending[i].id || !['accepted', 'deferred'].includes(choice.decision))) {
        throw new WorkflowError('V0 审阅须逐项确认当前范围的全部待决建议');
      }
    }
    applyRound(view, round, assistantMessages, scope, baseline);
    data.rounds.push(round);
    await atomicWriteJson(repo, path, data);
    return latest;
  }
  const writing = Boolean(spec || cardDecision);
  const source = writing ? await withWorkLock(repo, workItem, () => withWorkLock(repo, path, save)) : work;
  const view = requirementExploration(repo, source, workItem, { resolvePlan: !cardDecision });
  if (view[scope].error) throw new WorkflowError(view[scope].error);
  // 普通写入后只提示未决范围，不把每次保存误作新一轮提问。
  const next = explorationInstruction(view, source, writing ? undefined : scope)
    ?? '保留当前进度，不重复询问。沿用 explicitChanges 和 handoff 中适用的已采纳项，已有模块的改动先 assess-change，原有生产分析和验收照常执行。';
  return { status: 'PASS', stage: source.stageId + '/' + source.globalState, changed: writing, blocking: [],
    next: [next], metadata: { requirementExploration: view, scope, workItemPath: workItem } };
}
