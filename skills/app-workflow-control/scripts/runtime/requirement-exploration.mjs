import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { getWorkSource } from './work-source.mjs';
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

/** 首次筹备时主动推荐。已有方案、退修、执行中或已归档模块可按需重开，不反复询问。 */
function fresh(work) {
  return (work.visual?.stage ?? work.moduleStage) === 'V1'
    && ['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work.globalState)
    && !work.visual?.modulePlanRef && !work.modulePlanRef && !work.modulePlanDecisionRef
    && !work.planningRef && !work.invalidatedRefs?.length
    && !work.transitionHistory?.some(row => row.to === 'RETURN' || row.from === 'RETURN');
}

/** 旧项目已进入实施时不追补首次对话，主动请求仍可使用同一入口。 */
function firstProject(repo, work, path) {
  if (work.workItemType !== 'FOUNDATION' && !fresh(work)) return false;
  return !projectWorkItems(repo, work, ['MODULE', 'PAGE', 'SCENE', 'DISPLAY_LAYER'])
    .some(({ work: other }) => canExploreRequirements(other) && !fresh(other) && location(repo, other, 'project') === path);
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

/** 复用同一套规则处理新输入和历史回放。只有用户明确选择才进入下一步的候选清单。 */
function applyRound(view, round) {
  const { action } = round ?? {};
  const byId = new Map(view.proposals.map(row => [row.id, row]));
  if (action === 'propose') {
    fields(round, ['action', 'analysis', 'proposals']);
    view.analysis = text(round.analysis, 'analysis');
    for (const row of unique(round.proposals)) {
      const keys = ['id', 'title', 'design', 'benefit', 'cost', 'impact', 'priority'];
      fields(row, keys);
      for (const key of keys) text(row[key], key);
      if (!['essential', 'recommended', 'optional'].includes(row.priority)) throw new WorkflowError('需求拓展优先级无效');
      const prior = byId.get(row.id);
      if (prior && prior.decision !== 'pending') throw new WorkflowError('已决定的建议不得通过重新提议改写 ' + row.id);
      byId.set(row.id, { ...row, decision: 'pending' });
    }
    view.proposals = [...byId.values()];
    view.state = 'discussing';
  } else if (action === 'decide') {
    fields(round, ['action', 'userMessageRef', 'choices']);
    const source = text(round.userMessageRef, 'userMessageRef');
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
  } else if (action === 'skip' || action === 'defer') {
    fields(round, ['action', 'reason']);
    view.reason = text(round.reason, 'reason');
    for (const row of view.proposals) if (row.decision === 'pending') row.decision = 'deferred';
    view.state = action === 'skip' ? 'skipped' : 'deferred';
  } else throw new WorkflowError('需求拓展 action 须为 propose、decide、skip 或 defer');
  if (action === 'propose' || action === 'decide') delete view.reason;
  view.revision++;
}

/** 按轮次回放，绑定当前工作项快照和讨论内容，拒绝跨模块误用与陈旧选择。 */
function readScope(repo, work, scope, workItem) {
  const path = location(repo, work, scope, workItem);
  const data = existsSync(repoPath(repo, path).absolute) ? readJson(repo, path, '需求拓展记录') : { path, rounds: [] };
  if (data?.path !== path || !Array.isArray(data.rounds)) throw new WorkflowError('需求拓展记录与当前范围不一致');
  const suggest = !data.rounds.length && (scope === 'project' ? firstProject(repo, work, path) : fresh(work));
  const view = { state: suggest ? 'suggest' : 'inactive', revision: 0, proposals: [] };
  for (const round of data.rounds) applyRound(view, round);
  view.basisSha256 = digest([work, data]);
  return { data, view };
}

/** 采纳只生成设计交接。已有方案仍须评估差异，未采纳建议不写入正式需求和当前版文档。 */
function handoff(view) {
  return ['project', 'module'].flatMap(scope => (view[scope]?.proposals ?? [])
    .filter(row => row.decision === 'accepted')
    .map(row => ({ scope, id: row.id, title: row.title, design: row.adjustment ?? row.design, userMessageRef: row.userMessageRef })));
}

/** 工坊与控制器共用只读投影。可选讨论损坏时报告问题，不能阻塞原有 V1–V4 或将其误判为新对话。 */
export function requirementExploration(repo, work, workItem) {
  if (!repo || !canExploreRequirements(work)) return;
  const view = {};
  for (const scope of ['project', 'module']) {
    if (scope === 'module' && work.workItemType === 'FOUNDATION') continue;
    try { view[scope] = readScope(repo, work, scope, workItem).view; }
    catch (error) { view[scope] = { state: 'inactive', revision: 0, proposals: [], error: error.message }; }
  }
  view.handoff = handoff(view);
  return view;
}

/** 给执行者的下一步以真实用户选择为准，不能从建议优先级推断采纳。 */
export function explorationInstruction(view, work, explicitScope) {
  if (!view) return;
  if (!explicitScope && work.workItemType !== 'FOUNDATION' && !fresh(work)) return;
  const scope = explicitScope ?? ['project', 'module'].find(key => ['suggest', 'discussing'].includes(view[key]?.state));
  const prefix = '按 skills/app-workflow-control/references/requirement-exploration.md 进行阶段 5 V0 需求拓展。';
  if (!scope) return view.handoff.length ? '按 metadata.requirementExploration.handoff 读取已采纳范围，只将适用项带入 V1，不重复询问。' : undefined;
  const current = view[scope];
  const subject = scope === 'project' ? '项目全局' : '当前模块';
  if (current.state === 'discussing') return prefix + '继续' + subject + '对话，沿用原有选择，只讨论未决建议。未明确采纳不扩范围，继续独立工作。'
    + (scope === 'project' && view.module?.state === 'suggest' ? '本模块可在同轮单独给出具体机制与联动建议。' : '');
  if (current.state !== 'suggest') return explicitScope
    ? '沿用' + subject + '已有选择，仅在用户要求或发现新机会时按需重开 V0。只将 handoff 的适用范围带入方案，已有实现先评估影响。' : undefined;
  return prefix + '先结合当前有效需求与已完成内容，主动分析' + subject + '，'
    + (scope === 'project' ? '找出缺失系统，区分必要、推荐、可选，给出开发顺序。' : '具体设计机制、操作反馈、异常恢复和跨模块联动，比较可行方案。')
    + '用 explore-requirements --scope ' + scope + ' 记录并在聊天推荐，说明收益、成本及影响。已明确的直接沿用，允许跳过，不设审批门。'
    + (scope === 'project' && view.module?.state === 'suggest' ? '同轮再做当前模块专项设计，分别记录两种范围。' : '');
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
    const { data, view } = readScope(repo, latest, scope, workItem);
    const { basisSha256, ...round } = readJson(repo, spec, '需求拓展输入') ?? {};
    if (basisSha256 !== view.basisSha256) throw new WorkflowError('需求拓展依据已变化，请重新读取当前讨论');
    applyRound(view, round);
    data.rounds.push(round);
    await atomicWriteJson(repo, path, data);
    return latest;
  }
  const source = spec ? await withWorkLock(repo, workItem, () => withWorkLock(repo, path, save)) : work;
  const view = requirementExploration(repo, source, workItem);
  if (view[scope].error) throw new WorkflowError(view[scope].error);
  const next = explorationInstruction(view, source, !spec || view[scope].state === 'discussing' ? scope : undefined)
    ?? '保留当前进度。只按 handoff 中适用的已采纳内容准备 V1，已有模块的改动先 assess-change，原有生产分析和验收照常执行。';
  return { status: 'PASS', stage: source.stageId + '/' + source.globalState, changed: Boolean(spec), blocking: [],
    next: [next], metadata: { requirementExploration: view, scope, workItemPath: workItem } };
}
