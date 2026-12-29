import { GAME_STACKS } from './constants.mjs';
import { gameContentBrief } from './game-project.mjs';
import { liveOpsHandoff } from './game-live-ops.mjs';
import { moduleBaseline, moduleDeltaGuidance } from './module-design-delta.mjs';
import { applyRound, location, readRoundScope } from './requirement-rounds.mjs';
import { atomicWriteJson, readJson, WorkflowError } from './io.mjs';
import { getWorkMonetization } from './work-source.mjs';
import { withWorkLock } from './work-lock.mjs';
import { isLightModule } from './task-policy.mjs';

/** 阶段 5 一律执行 V0。轻量模块没有 V1 标签，不能按标签判断是否需要分析。 */
export function canExploreRequirements(work) {
  if (work?.stageId === 'scene-production') return true;
  return work?.workItemType === 'FOUNDATION' && work.stageId === 'foundation-engineering'
    && work.workflowMode !== 'light' && work.globalState === 'COMPLETE';
}

/** 轻量模块在实施计划冻结前完成分析，其他模块在 V1 完成。 */
function preparingModule(work) {
  return isLightModule(work) ? !work.planningRef : (work.visual?.stage ?? work.moduleStage) === 'V1';
}

/** 回放只依赖本地记录；是否提示首次分析由当前工作项的实际阶段决定。 */
function readScope(repo, work, scope, workItem) {
  return readRoundScope(repo, work, scope, workItem, work.workItemType === 'FOUNDATION' || preparingModule(work));
}

/** 采纳只生成设计交接。已有方案仍须评估差异，未采纳建议不写入正式需求和当前版文档。 */
export function handoff(view, later = false, conflict = false) {
  return ['project', 'module'].flatMap(scope => (view[scope]?.proposals ?? [])
    .filter(row => row.decision === 'accepted' && (row.delta?.kind === 'conflict') === conflict
      && (conflict || ((row.challenge ?? row.activity)?.timing === 'later') === later))
    .map(row => ({ scope, id: row.id, title: row.title, design: row.adjustment ?? row.design, userMessageRef: row.userMessageRef,
      ...(row.delta && { delta: row.delta }),
      ...(row.gameplayGroup && { gameplayGroup: row.gameplayGroup }),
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

/** 生产表填完也不能掩盖未分析、待选择或与正式需求冲突的项目。 */
export function requirementsPending(view) {
  return Boolean(view?.conflicts?.length || [view?.project, view?.module].some(row =>
    row && (row.error || needsAnalysis(row) || row.state === 'discussing')));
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
      throw new WorkflowError('V0 模块与已确认需求有未解决的冲突，请先评估影响并复核原决定');
    }
  }
}

/** 工坊与控制器共用只读投影。损坏记录可定位修复，不撤销既有审批。 */
export function requirementExploration(repo, work, workItem, { resolvePlan = false } = {}) {
  if (!repo || !canExploreRequirements(work)) return;
  const view = {};
  for (const scope of ['project', 'module']) {
    if (scope === 'module' && work.workItemType === 'FOUNDATION') continue;
    try { view[scope] = readScope(repo, work, scope, workItem).view; }
    catch (error) { view[scope] = { state: 'inactive', revision: 0, proposals: [], error: error.message }; }
  }
  if (resolvePlan) {
    // 保留原讨论供定位，项目依据失效时禁止提交模块审阅。
    try { moduleBaseline(repo, work); }
    catch (error) { view.project.error = error.message; }
  }
  view.handoff = handoff(view);
  if (view.module?.moduleOnly) view.conflicts = handoff(view, false, true);
  if (GAME_STACKS.includes(work.stack)) {
    view.future = handoff(view, true);
    try {
      // 本轮复核失败时不能回读先前缓存的内容计划。
      const content = !view.project.error && gameContentBrief(repo, work, resolvePlan);
      if (content) view.gameContent = content;
    } catch (error) {
      // 已签署的上游被重置时仍能核对原讨论，但不得将过期计划投影为有效数量。
      if (!(error instanceof WorkflowError)) throw error;
      view.gameContentIssue = error.message;
    }
  }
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
  if (view?.project?.state === 'inherited' && view.project.error) return;
  const waiting = [];
  if (view?.project?.state === 'discussing') waiting.push('项目');
  if (view?.module?.state === 'discussing') waiting.push('模块');
  if (waiting.length) return 'V0 ' + waiting.join('、') + '建议待确认。用 show_app_workshop（已有卡用 refresh_app_workshop）送审 review=v0_review，'
    + '传 projectPath、阶段 5 模块 workItemPath。等待用户勾选、修改并确认，暂停 V1 送审和冻结，也不得冻结轻量实施计划。'
    + (view.module?.proposals?.some(row => row.gameplayGroup && row.decision === 'pending') ? '核心玩法每组单选，停在 V0 等待用户选定，之后再制作灰盒。' : '')
    + '自定义想法和附件只作讨论资料，重评后把新增取舍列为可勾选建议。卡内确认自动保存，不重复登记。仅聊天答复时核对范围、revision、basisVersion 和建议 ID，用 decide 登记选择。未答复不代选、不自动暂缓。';
}

/** 给执行者的下一步以真实用户选择为准，不能从建议优先级推断采纳。 */
export function explorationInstruction(view, work, explicitScope) {
  if (!view) return;
  const waiting = pendingExploration(view);
  if (!explicitScope && waiting) return waiting;
  if (!explicitScope && work.workItemType !== 'FOUNDATION' && !preparingModule(work)) return;
  const gameplay = GAME_STACKS.includes(work?.stack) && explicitScope !== 'project'
    ? '按玩家目标推演本批选择、学习、变化与反馈。沿用已选玩法，仅新增独立玩法时在 V0 模块建议用 gameplayGroup 分组，2～3 案单选，按实选制作首版完整灰盒，跨模块联动不以验证重点或本批分工为限。' : '';
  if (view.project?.state === 'inherited') {
    if (waiting) return waiting;
    const business = view.module && !view.module.analysis && !view.project.error && getWorkMonetization(work)
      ? businessGuidance(work, 'module', true) : '';
    return moduleDeltaGuidance(view) + gameplay + business + liveOpsHandoff(view);
  }
  // 首先补缺，已有分析即使保留建议也不重复发问。讨论仅由显式入口继续。
  const scope = explicitScope ?? ['project', 'module'].find(key => view[key] && needsAnalysis(view[key]));
  const prefix = '按 skills/app-workflow-control/references/requirement-exploration.md 进行阶段 5 V0 需求拓展。';
  const context = (view.explicitChanges.length ? '沿用 metadata.requirementExploration.explicitChanges 的当前要求，区分已生效与待验证，不代签。' : '')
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
    + gameplay + '再用 explore-requirements --scope ' + scope + ' 记录 flow（2–7 个单行短节点，每项不超过 24 字）、monetization、analysis、recommendation 和 assistantMessageRef。'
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
    if (baseline && scope === 'project') throw new WorkflowError('已确认的正式需求只读，V0 只允许登记 --scope module 模块差异');
    const { data, view, assistantMessages } = readScope(repo, latest, scope, workItem);
    // 工坊只接受当前范围的整组选项。CLI 的部分答复仍可逐次登记，两个入口共用锁和过期检查。
    const { basisVersion, ...round } = cardDecision ?? readJson(repo, spec, '需求拓展输入') ?? {};
    if (basisVersion !== view.basisVersion) throw new WorkflowError('需求拓展依据已变化，请重新读取当前讨论');
    // 新玩法需要可试玩的正式模块。只在登记时检查，后续阶段仍能回读原决定。
    if (round.action === 'propose' && Array.isArray(round.proposals) && round.proposals.some(row => row?.gameplayGroup)
      && (isLightModule(latest) || latest.visual?.designIntent === 'proposal' || latest.gameMount === 'hud' || !preparingModule(latest))) {
      throw new WorkflowError('请在正式玩法模块的 V0 提交核心玩法候选，已进入制作时先评估变更范围');
    }
    if (cardDecision) {
      const pending = view.proposals.filter(row => row.decision === 'pending');
      if (round.action !== 'decide' || !Array.isArray(round.choices) || !pending.length || round.choices.length !== pending.length
        || round.choices.some((choice, i) => choice?.id !== pending[i].id || !['accepted', 'deferred'].includes(choice.decision))) {
        throw new WorkflowError('V0 审阅须逐项确认当前范围的全部待决建议');
      }
    }
    applyRound(view, round, assistantMessages, scope);
    data.rounds.push(round);
    await atomicWriteJson(repo, path, data);
    return latest;
  }
  const writing = Boolean(spec || cardDecision);
  const source = writing ? await withWorkLock(repo, workItem, () => withWorkLock(repo, path, save)) : work;
  // 写入时已在锁内校验同一个工作项的上游，并恢复游戏内容计划，无需再次读取整套项目材料。
  const view = requirementExploration(repo, source, workItem, { resolvePlan: !writing });
  if (view[scope].error) throw new WorkflowError(view[scope].error);
  // 普通写入后只提示未决范围，不把每次保存误作新一轮提问。
  const next = explorationInstruction(view, source, writing ? undefined : scope)
    ?? '保留当前进度，不重复询问。沿用 explicitChanges 和 handoff 中适用的已采纳项，已有模块的改动先 assess-change，原有生产分析和验收照常执行。';
  return { status: 'PASS', stage: source.stageId + '/' + source.globalState, changed: writing, blocking: [],
    next: [next], metadata: { requirementExploration: view, scope, workItemPath: workItem } };
}
