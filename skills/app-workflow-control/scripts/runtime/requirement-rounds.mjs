import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { GAME_STACKS, STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { assessLiveOps, checkActivityScope, validateLiveActivity } from './game-live-ops.mjs';
import { evaluatePlayDepth } from './play-depth.mjs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { getWorkSource } from './work-source.mjs';

/** 讨论独立于工作项和审批。基础工程、首模块、后续模块按同一批准版本共享项目级记录。 */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 模块差异直接说明正式需求或模块规则，三类建议共用同一套依据字段。 */
function validateModuleDelta(delta) {
  if (!delta || !['new', 'deepen', 'conflict'].includes(delta.kind)) {
    throw new WorkflowError('模块建议须用 delta 区分新增 new、深化 deepen、冲突 conflict');
  }
  fields(delta, ['kind', 'reason']);
  concrete(delta.reason, '模块差异依据');
}

/** 模块按工作项与批次隔离，返修或证据目录轮换不重新发起整轮讨论。 */
export function location(repo, work, scope, workItem = getWorkSource(work)) {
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
function validateChallenge(challenge, view, row) {
  if ((!view.playDepth && !(view.gameModule && row.gameplayGroup)) || view.playDepth?.type === 'support' || row.decisionType !== 'core') {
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
function validateSuggestion(row, view, scope) {
  const keys = ['id', 'title', 'design', 'benefit', 'cost', 'impact', 'priority', 'decisionType'];
  if (!['suggestion', 'core', 'monetization', 'liveOps'].includes(row.decisionType)) {
    throw new WorkflowError('decisionType 须区分普通建议 suggestion、核心取舍 core、盈利策略 monetization 和运营活动 liveOps');
  }
  if (row.decisionType !== 'suggestion') keys.push('question');
  const business = row.decisionType === 'monetization';
  const activity = row.decisionType === 'liveOps';
  if (row.gameplayGroup !== undefined) {
    // 正式项目只补充模块差异，不能借单选把运营储备或产品冲突直接带入本批灰盒。
    if (scope !== 'module' || !(view.gameModule || view.playDepthRequired) || row.decisionType !== 'core'
      || row.challenge?.timing !== 'current' || row.delta?.kind === 'conflict') {
      throw new WorkflowError('核心玩法单选只适用于游戏模块本批的 core 建议，须提供 current 玩法验证，产品冲突另行处理');
    }
    keys.push('gameplayGroup');
  }
  fields(row, [...keys, ...(business ? ['offer'] : []), ...(activity ? ['activity'] : []),
    ...(row.challenge !== undefined ? ['challenge'] : []), ...(view.moduleOnly ? ['delta'] : [])]);
  for (const key of keys) concrete(row[key], key);
  if (view.moduleOnly) validateModuleDelta(row.delta);
  if (activity) validateLiveActivity(row.activity, view, { fields, concrete });
  if (row.challenge !== undefined) validateChallenge(row.challenge, view, row);
  if (!['essential', 'recommended', 'optional'].includes(row.priority)) throw new WorkflowError('需求拓展优先级无效');
  if (business) return validateOffer(row.offer);
}

/** 只把同一独立玩法的互斥方向编组。普通 core 建议可以分别采纳。 */
function checkGameplayGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.gameplayGroup) continue;
    if (!groups.has(row.gameplayGroup)) groups.set(row.gameplayGroup, []);
    groups.get(row.gameplayGroup).push(row);
  }
  for (const [name, group] of groups) {
    if (group.length < 2 || group.length > 3 || group.filter(row => row.priority === 'recommended').length !== 1
      || group.some(row => row.priority === 'essential')
      || new Set(group.map(row => row.title)).size !== group.length || new Set(group.map(row => row.design)).size !== group.length
      || new Set(group.map(row => row.question)).size !== 1) {
      throw new WorkflowError('核心玩法「' + name + '」须使用同一问题，提供 2～3 个名称与设计各异的方向且只推荐一个');
    }
    // CLI 允许分次答复普通建议，但一个玩法的全部候选必须同时确认，防止部分采纳提前交接。
    if (group.some(row => row.decision !== 'pending')
      && (group.some(row => row.decision === 'pending') || group.filter(row => row.decision === 'accepted').length !== 1)) {
      throw new WorkflowError('核心玩法「' + name + '」须整组答复且仅选一个方向');
    }
  }
}

/** 复用同一套规则处理新输入和历史回放。只有用户明确选择才进入下一步的候选清单。 */
export function applyRound(view, round, assistantMessages, scope) {
  const { action } = round ?? {};
  const byId = new Map(view.proposals.map(row => [row.id, row]));
  // 明确要求仍须简短告知处理方式，不为完成分析而虚构新增建议。
  if (action === 'analyze' || action === 'propose') recordRecommendation(view, round, assistantMessages, scope);
  if (action === 'analyze') {
    if (!view.proposals.length) view.state = 'settled';
  } else if (action === 'propose') {
    for (const row of unique(round.proposals)) {
      const modeLabel = validateSuggestion(row, view, scope);
      const prior = byId.get(row.id);
      if (prior && prior.gameplayGroup !== row.gameplayGroup) throw new WorkflowError('改稿不得改变已有建议的核心玩法分组');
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
      if (row.gameplayGroup && row.decision !== 'pending') throw new WorkflowError('已确认的核心玩法不能改写，请按变更范围重新评估');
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
  checkGameplayGroups(view.proposals);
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
export function readRoundScope(repo, work, scope, workItem, suggest = false) {
  const registered = work.gameProjectRef ?? work.productProjectRef;
  if (registered && scope === 'project') {
    // 正式需求已由项目基线冻结，V0 只讨论模块差异，不再建立项目级讨论记录。
    return { view: { state: 'inherited', revision: 0, proposals: [], basisSha256: registered.sha256 } };
  }
  const path = location(repo, work, scope, workItem);
  const data = existsSync(repoPath(repo, path).absolute) ? readJson(repo, path, '需求拓展记录') : { path, rounds: [] };
  if (data?.path !== path || !Array.isArray(data.rounds)) throw new WorkflowError('需求拓展记录与当前范围不一致');
  // 方案已绑定、登记增量或其他模块已开工，均不能替代本范围内的实际分析记录。
  const view = { state: suggest ? 'suggest' : 'inactive', revision: 0, proposals: [] };
  if (registered) {
    view.moduleOnly = true;
    view.gameModule = GAME_STACKS.includes(work.stack);
  } else if (GAME_STACKS.includes(work.stack)) view.playDepthRequired = true;
  // 保留本范围历次展示来源供登记选择时核对，原始消息引用不下发工坊。
  const assistantMessages = new Set();
  for (const round of data.rounds) applyRound(view, round, assistantMessages, scope);
  view.basisSha256 = digest([work, data]);
  return { data, view, assistantMessages };
}

/** 灰盒只认当前模块、当前批次的选择。直接回放本地记录，避免交付清点反向加载整份项目。 */
export function moduleGameplay(repo, work) {
  const { view } = readRoundScope(repo, work, 'module');
  return view.proposals.filter(row => row.gameplayGroup);
}
