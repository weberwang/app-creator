import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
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

/** 一次可见消息可同时覆盖两个范围。引用只用于追溯，不能作为用户已读或采纳的凭据。 */
function recordRecommendation(view, round, assistantMessages) {
  const keys = ['action', 'analysis', 'recommendation', 'assistantMessageRef'];
  if (round.action === 'propose') keys.push('proposals');
  fields(round, keys);
  const analysis = concrete(round.analysis, 'analysis 分析结论');
  const recommendation = concrete(round.recommendation, 'recommendation');
  const ref = concrete(round.assistantMessageRef, 'assistantMessageRef');
  if (analysis === recommendation) throw new WorkflowError('recommendation 须单独说明面向用户的推荐及理由');
  if (view.proposals.some(row => row.userMessageRef === ref)) throw new WorkflowError('用户选择不能充当助手展示推荐的消息');
  assistantMessages.add(ref);
  view.analysis = analysis;
  view.recommendation = recommendation;
}

/** 业务优先级不代表必须提问。只为实质取舍和新盈利策略登记面向用户的具体问题。 */
function validateSuggestion(row) {
  const keys = ['id', 'title', 'design', 'benefit', 'cost', 'impact', 'priority', 'decisionType'];
  if (!['suggestion', 'core', 'monetization'].includes(row.decisionType)) {
    throw new WorkflowError('decisionType 须区分普通建议 suggestion、核心取舍 core 和盈利策略 monetization');
  }
  if (row.decisionType !== 'suggestion') keys.push('question');
  fields(row, keys);
  for (const key of keys) concrete(row[key], key);
  if (!['essential', 'recommended', 'optional'].includes(row.priority)) throw new WorkflowError('需求拓展优先级无效');
}

/** 复用同一套规则处理新输入和历史回放。只有用户明确选择才进入下一步的候选清单。 */
function applyRound(view, round, assistantMessages) {
  const { action } = round ?? {};
  const byId = new Map(view.proposals.map(row => [row.id, row]));
  // 明确要求仍须简短告知处理方式，不为完成分析而虚构新增建议。
  if (action === 'analyze' || action === 'propose') recordRecommendation(view, round, assistantMessages);
  if (action === 'analyze') {
    if (!view.proposals.length) view.state = 'settled';
  } else if (action === 'propose') {
    for (const row of unique(round.proposals)) {
      validateSuggestion(row);
      const prior = byId.get(row.id);
      if (prior && prior.decision !== 'pending') throw new WorkflowError('已决定的建议不得通过重新提议改写 ' + row.id);
      byId.set(row.id, { ...row, decision: 'pending' });
    }
    view.proposals = [...byId.values()];
    view.state = 'discussing';
  } else if (action === 'decide') {
    fields(round, ['action', 'userMessageRef', 'choices']);
    const source = concrete(round.userMessageRef, 'userMessageRef');
    if (assistantMessages.has(source)) throw new WorkflowError('助手展示推荐的消息不能代替用户答复');
    for (const choice of unique(round.choices)) {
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
  } else if (action === 'defer') {
    fields(round, ['action', 'reason']);
    if (!view.proposals.some(row => row.decision === 'pending')) throw new WorkflowError('仅可暂缓已分析的待决建议，V0 不允许跳过');
    view.reason = text(round.reason, 'reason');
    for (const row of view.proposals) if (row.decision === 'pending') row.decision = 'deferred';
    view.state = 'deferred';
  } else throw new WorkflowError('V0 不允许跳过，需求拓展 action 须为 analyze、propose、decide 或 defer');
  if (action === 'propose' || action === 'decide') delete view.reason;
  view.revision++;
}

/** 按轮次回放，绑定当前工作项快照和讨论内容，拒绝跨模块误用与陈旧选择。 */
function readScope(repo, work, scope, workItem) {
  const path = location(repo, work, scope, workItem);
  const data = existsSync(repoPath(repo, path).absolute) ? readJson(repo, path, '需求拓展记录') : { path, rounds: [] };
  if (data?.path !== path || !Array.isArray(data.rounds)) throw new WorkflowError('需求拓展记录与当前范围不一致');
  // 方案已绑定、登记增量或其他模块已开工，均不能替代本范围内的实际分析记录。
  const suggest = work.workItemType === 'FOUNDATION' || (work.visual?.stage ?? work.moduleStage) === 'V1';
  const view = { state: suggest ? 'suggest' : 'inactive', revision: 0, proposals: [] };
  // 保留本范围历次展示来源供登记选择时核对，原始消息引用不下发工坊。
  const assistantMessages = new Set();
  for (const round of data.rounds) applyRound(view, round, assistantMessages);
  view.basisSha256 = digest([work, data]);
  return { data, view, assistantMessages };
}

/** 采纳只生成设计交接。已有方案仍须评估差异，未采纳建议不写入正式需求和当前版文档。 */
function handoff(view) {
  return ['project', 'module'].flatMap(scope => (view[scope]?.proposals ?? [])
    .filter(row => row.decision === 'accepted')
    .map(row => ({ scope, id: row.id, title: row.title, design: row.adjustment ?? row.design, userMessageRef: row.userMessageRef })));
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

/** 送审、批准和自动冻结都重新回放两级分析，未决建议不妨碍按明确范围推进。 */
export function assertRequirementExploration(repo, work) {
  if (!canExploreRequirements(work) || work.stageId !== 'scene-production') return;
  for (const scope of ['project', 'module']) {
    const label = scope === 'project' ? '项目全局' : '当前模块';
    let view;
    try { ({ view } = readScope(repo, work, scope)); }
    catch (error) { throw new WorkflowError('V0 ' + label + '分析记录无效，请核对原记录。' + error.message); }
    if (!view.analysis || !view.recommendation) throw new WorkflowError('V0 ' + label + '需求拓展分析未完成，请先在聊天中展示推荐和理由，再用 explore-requirements --scope '
      + scope + ' 登记分析、推荐及消息出处，无需用户审批。');
  }
}

/** 工坊与控制器共用只读投影。损坏记录可定位修复，不撤销既有审批。 */
export function requirementExploration(repo, work, workItem) {
  if (!repo || !canExploreRequirements(work)) return;
  const view = {};
  for (const scope of ['project', 'module']) {
    if (scope === 'module' && work.workItemType === 'FOUNDATION') continue;
    try { view[scope] = readScope(repo, work, scope, workItem).view; }
    catch (error) { view[scope] = { state: 'inactive', revision: 0, proposals: [], error: error.message }; }
  }
  view.handoff = handoff(view);
  view.explicitChanges = explicitChanges(work);
  return view;
}

/** 只以已核验的产品选择提示探索方向，实际渠道与后续明确变化仍须回查当前版。 */
function businessGuidance(work) {
  const mode = getWorkMonetization(work);
  if (!mode) return '先核对当前版商业模式与免费或已购承诺，未知时不推断盈利机会。';
  if (mode === 'none') return '本版暂无商业化，核对免费路径和已购权益，不新增收费或广告。';
  return '按当前版已允许的商业模式和渠道推演盈利机会，守住免费或已购承诺，说明跳过、失败恢复及权益验收。';
}

/** 给执行者的下一步以真实用户选择为准，不能从建议优先级推断采纳。 */
export function explorationInstruction(view, work, explicitScope) {
  if (!view) return;
  if (!explicitScope && work.workItemType !== 'FOUNDATION' && (work.visual?.stage ?? work.moduleStage) !== 'V1') return;
  // 首先补缺，已有分析即使保留建议也不重复发问。讨论仅由显式入口继续。
  const scope = explicitScope ?? ['project', 'module'].find(key => view[key] && !view[key].analysis);
  const prefix = '按 skills/app-workflow-control/references/requirement-exploration.md 进行阶段 5 V0 需求拓展。';
  const context = view.explicitChanges.length ? '沿用 metadata.requirementExploration.explicitChanges 的当前要求，区分已生效与待验证，不代签。' : '';
  if (!scope) return view.handoff.length ? context + '按 metadata.requirementExploration.handoff 读取已采纳范围，只将适用项带入 V1，不重复询问。' : context || undefined;
  const current = view[scope];
  const subject = scope === 'project' ? '项目全局' : '当前模块';
  if (current.error) return prefix + subject + '分析记录无效，修复后再送审或冻结 V1。' + current.error;
  if (current.state === 'discussing') return prefix + context + '继续' + subject + '对话，沿用原有选择，只讨论未决建议。核心取舍和新盈利策略由用户决定。未明确采纳不扩范围，继续独立工作。'
    + (scope === 'project' && view.module?.state === 'suggest' ? '本模块可在同轮单独给出具体机制与联动建议。' : '');
  if (current.analysis) return explicitScope
    ? context + '沿用' + subject + '已有选择，仅在用户要求或发现新机会时按需重开 V0。只将 handoff 的适用范围带入方案，已有实现先评估影响。' : undefined;
  return prefix + context + '先结合当前有效需求与已完成内容，主动分析' + subject + '，'
    + (scope === 'project' ? '首次在聊天中主动交流一次，说明现状、缺口和推荐开发顺序，区分必要、推荐、可选。'
      : '新模块必须主动展示推荐设计及理由，说明操作反馈、异常恢复和跨模块联动。')
    + '沿用适用的全局结论，列明实体、依赖和验收条件。' + businessGuidance(work)
    + '先向用户展示，再用 explore-requirements --scope ' + scope + ' 记录 analysis、recommendation 和 assistantMessageRef。'
    + '明确要求或直接制作时简短告知后用 analyze，继续执行。有价值的新增建议必须展示收益、成本及影响并用 propose。'
    + 'decisionType 按普通建议 suggestion、核心分歧 core、新增或改变盈利策略 monetization 区分，后两类须当轮询问并记录 question。'
    + '未获明确采纳沿用原范围，只暂停确实依赖答复的部分。V0 无需审批。'
    + (scope === 'project' && view.module?.state === 'suggest' ? '同轮可一并展示当前模块专项设计，分别记录两个范围。' : '');
}

/** 显式命令支持在开发中重开探索，讨论只写独立记录，永不调用生产、回退或审批入口。 */
export async function exploreRequirements({ repo, workItem, scope, spec, loadWork }) {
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
    const { data, view, assistantMessages } = readScope(repo, latest, scope, workItem);
    const { basisSha256, ...round } = readJson(repo, spec, '需求拓展输入') ?? {};
    if (basisSha256 !== view.basisSha256) throw new WorkflowError('需求拓展依据已变化，请重新读取当前讨论');
    applyRound(view, round, assistantMessages);
    data.rounds.push(round);
    await atomicWriteJson(repo, path, data);
    return latest;
  }
  const source = spec ? await withWorkLock(repo, workItem, () => withWorkLock(repo, path, save)) : work;
  const view = requirementExploration(repo, source, workItem);
  if (view[scope].error) throw new WorkflowError(view[scope].error);
  // 写入前已向用户展示本轮建议。持久化和普通查询都不要求再次询问，只在显式讨论时重新展开。
  const next = explorationInstruction(view, source, spec ? undefined : scope)
    ?? '保留当前进度，不重复询问。沿用 explicitChanges 和 handoff 中适用的已采纳项，已有模块的改动先 assess-change，原有生产分析和验收照常执行。';
  return { status: 'PASS', stage: source.stageId + '/' + source.globalState, changed: Boolean(spec), blocking: [],
    next: [next], metadata: { requirementExploration: view, scope, workItemPath: workItem } };
}
