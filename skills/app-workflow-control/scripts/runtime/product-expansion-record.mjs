import { checkDirectionReviews, checkPanorama, checkPrediction, verifyCoverage } from './product-expansion-audit.mjs';
import { reopenBranches } from './product-expansion-impact.mjs';
import { expansionGraphs } from './product-expansion-graphs.mjs';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { GAME_STACKS } from './constants.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { designDiagram, diagramSections, selectedSystems, systemDiagrams } from './product-system-flow.mjs';
import { checkDesignDependencies, designKinds, elementHints, explorationInstruction, methodLabels, productDirection,
  validateAudit, reviewLabels, assessmentLabels, keepDesignIds } from './product-design-space.mjs';
import { checkContract, mergeBatch, checkSpace, composeProposal, expansionBytes } from './product-expansion-contract.mjs';

/** 运营与盈利各自评估，不能仅用可售卖内容数量说明产品深度。 */
const dimensions = {
  game: ['核心玩法', '玩法组合', '内容规模', '成长体系', '长期目标', '经济系统', '社交互动', '运营与留存', '盈利模式', '差异化与创新'],
  app: ['核心任务', '功能组合', '内容规模', '使用进阶', '长期目标', '资源与成本', '协作互动', '运营与留存', '盈利模式', '差异化与创新'],
};
const plans = ['lean', 'standard', 'rich'];
const scopes = ['required', 'optional', 'later', 'reserve', 'reject'];
const labels = { required: '首版必做', optional: '首版可选', later: '后续版本', reserve: '仅预留能力' };
const verified = new WeakMap();

/** 版本绑定完整提案和决定，阶段 3 另按有效范围比较重审前后的实际差异。 */
export function expansionDigest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 游戏绑定含试玩的阶段记录，应用绑定最近一次重置后获批的 PRD 末组决定。 */
export function expansionSource(work) {
  const game = GAME_STACKS.includes(work.stack);
  const row = work.transitionHistory?.findLast(entry => entry.projectReviewStage === 'requirements-scope'
    || entry.resetProductStages?.includes('requirements-scope'));
  const product = game ? work.gameStageRefs?.[2] : row?.projectReviewStage === 'requirements-scope' && row.projectReviewRef;
  if (work.workItemType !== 'PROJECT' || !product?.path || !product.sha256) throw new WorkflowError('请先完成阶段 2 产品确认和适用的原型试玩');
  const identity = expansionDigest([work.projectId, work.stack, work.workItemId, product.path, product.sha256]);
  return { identity, game, product, labels: game ? dimensions.game : dimensions.app,
    path: '.workflow-control/product-expansion/' + identity + '.json' };
}

/** 只读取本项目上一轮已登记的来源，不按相似标题、目录顺序或用户提交的路径猜测。 */
export function inheritExpansionDraft(repo, work, source, record) {
  if (record.draft || record.inheritedFrom) return;
  const prior = work.transitionHistory?.findLast(entry => {
    const ref = source.game ? entry.previousExpansionSource
      : entry.projectReviewStage === 'requirements-scope' && entry.projectReviewRef;
    return ref?.sha256 && (ref.sha256 !== source.product.sha256 || ref.path !== source.product.path);
  });
  if (!prior) return;
  const previous = expansionSource({ ...work, gameStageRefs: { 2: prior.previousExpansionSource }, transitionHistory: [prior] });
  const old = expansionRecord(repo, previous);
  if (!old?.space || (!old.decision && !old.draft)) return;
  const priorState = expansionState(previous, old, { diagrams: false });
  const choices = priorState.decision?.choices ?? priorState.draft.edits;
  const original = new Map(old.space.items.map(item => [item.id, item]));
  const current = new Map(record.space.items.map(item => [item.id, item]));
  // 设计、所属系统、依赖和核心影响任一变化均留待重新决定，不得自动套用曾经的批准。
  const edits = choices.filter(({ id }) => current.has(id) && expansionDigest(current.get(id)) === expansionDigest(original.get(id)));
  record.inheritedFrom = { sourceId: previous.identity, version: priorState.version, ids: edits.map(row => row.id) };
  if (edits.length) record.draft = { edits };
}

/** 候选不得自行提交审批状态、输出路径或既定的项目授权。 */
export function expansionFields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) {
    throw new WorkflowError('阶段 2.5 输入包含未知字段或格式错误');
  }
}

/** 避免把占位文本和空白当成已完成的十维分析。 */
export function expansionText(value, name, limit = 8000) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > limit
    || /^(?:待定|待补充|同上|略|跳过|todo|tbd|[-—.。]+)$/iu.test(value) || value.includes('\0')) {
    throw new WorkflowError('请具体填写 ' + name + '，不超过 ' + limit + ' 字');
  }
  return value;
}

/** 按原 ID 及顺序逐项确认，拒绝空改写、漏项和带设计文字的拒绝票。 */
export function expansionDecision(proposal, plan, choices, userMessageRef) {
  if (!plans.includes(plan) || !Array.isArray(choices) || choices.length !== proposal.items.length) {
    throw new WorkflowError('请选择基础方案并逐项确认本轮全部候选');
  }
  expansionText(userMessageRef, '真实用户答复来源');
  for (const [i, choice] of choices.entries()) {
    expansionFields(choice, ['id', 'scope', 'adjustment']);
    if (choice.id !== proposal.items[i].id || !scopes.includes(choice.scope)) throw new WorkflowError('候选编号或范围与当前拓展不一致');
    if (choice.adjustment !== undefined) {
      if (choice.scope === 'reject') throw new WorkflowError('不采用的设计不能附带改写');
      expansionText(choice.adjustment, '改写后的完整设计', 8000);
    }
  }
  checkDesignDependencies(proposal.items, choices);
  return { plan, choices, userMessageRef };
}

/** 首版清单、能力预留和后续储备分开输出。改写时原美术数量与旧条件一并作废。 */
function projectScope(proposal, decision) {
  const result = { required: [], optional: [], later: [], reserve: [], excludedIds: [] };
  const accepted = new Map(proposal.items.map((item, i) => [item.id, decision.choices[i]]));
  const release = new Set(['required', 'optional']);
  const owners = new Map(proposal.items.map(row => [row.id, row.moduleIds]));
  for (const [index, choice] of decision.choices.entries()) {
    if (choice.scope === 'reject') {
      result.excludedIds.push(choice.id);
      continue;
    }
    const { id, title, systemId, moduleIds, dimension, design, assets, core, rules, scale, parameters, verification,
      kind, category, requires, impact, relations, branch } = proposal.items[index];
    result[choice.scope].push({ id, title, systemId, moduleIds, dimension, core, kind, category, design: choice.adjustment ?? design,
      ...(impact && { impact }),
      // 技术方案只接收被选内容的输入、选择与结果。未采纳的潜力、衍生构想和估算留在档案中。
      ...(!choice.adjustment && proposal.coreTitle && {
        paths: proposal.items[index].paths ?? [{ choice: branch.choice, outcome: branch.output }],
        ...(branch.input && { input: branch.input }), growth: branch.growth,
      }),
      ...(choice.adjustment && requires.length && { reviewDependencies: requires }),
      ...(choice.adjustment ? { redesign: true } : { assets, rules, scale, parameters, verification, requires,
        prerequisites: requires.filter(key => release.has(accepted.get(key)?.scope))
          .map(key => ({ id: key, moduleIds: owners.get(key), recheck: Boolean(accepted.get(key).adjustment) })),
        ...(branch.parentId && release.has(accepted.get(branch.parentId)?.scope) && { parentId: branch.parentId }),
        relations: relations.filter(link => release.has(accepted.get(link.to)?.scope) && !accepted.get(link.to)?.adjustment),
      }) });
  }
  // 愿景与路线只供技术规划辨认方向，不能把完整设计空间或未采纳内容并入模块。
  result.systems = selectedSystems(proposal.systems, result);
  if (result.required.length || result.optional.length || result.later.length || result.reserve.length) {
    const vision = proposal.visions.find(item => item.id === proposal.preferredVisionId);
    result.strategy = { visionId: vision.id, title: vision.title, goal: vision.goal, ...(vision.stages && { stages: vision.stages }), roadmap: proposal.roadmap };
  }
  return result;
}

/** 文档只输出原路径与生效范围，完整愿景和设计树均通过独立分图审阅。 */
function expansionDiagrams(proposal, scope) {
  const { systems, flow, items, recommended } = proposal;
  const preview = scope ?? projectScope(proposal, { choices: items.map(item => ({ scope: item.plans[recommended] })) });
  const diagrams = systemDiagrams(scope?.systems ?? systems, flow);
  const first = selectedSystems(preview.systems, preview, false);
  const selected = ['required', 'optional'].flatMap(key => preview[key].map(item => ({ ...item, scope: key })));
  return { ...diagrams, firstRelease: designDiagram(first, selected) };
}

/** 用户草稿与产品代次单独比较，自动保存不使进行中的系统探索过期。 */
function versions(source, record) {
  const { draft, ...design } = record ?? {};
  return { version: expansionDigest([source.identity, record && design]),
    draftVersion: expansionDigest([source.identity, draft ?? null]) };
}

/** 同一提案反复修改单个系统时，保护未提交的文字和排除项。空文本只允许存在于草稿。 */
function checkDraft(space, draft) {
  checkContract('draft', draft);
  if (draft.request) {
    const { targetType, targetId } = draft.request;
    const targets = targetType === 'system' ? space.systems : space.items;
    if (!targets.some(row => row.id === targetId)) throw new WorkflowError('分支请求必须对应本次提案的方向或系统');
  }
  const ids = new Set(space.items.map(item => item.id));
  for (const edit of draft.edits) {
    if (!ids.delete(edit.id) || (edit.scope === undefined && edit.adjustment === undefined)) {
      throw new WorkflowError('草稿含重复或不存在的设计，或没有实际改动');
    }
  }
}

/** 相邻版本沿用用户意图；确认前需要通过最新草稿的版本校验。 */
function verifyDraftDecision(record, input) {
  if (!record.draft) return;
  const choices = new Map(input.choices.map(choice => [choice.id, choice]));
  const original = new Map(record.space.items.map(item => [item.id, item.design]));
  if (record.draft.plan && record.draft.plan !== input.plan) throw new WorkflowError('确认方案与已保存草稿不符');
  for (const edit of record.draft.edits) {
    const choice = choices.get(edit.id);
    if (!choice || (edit.scope && edit.scope !== choice.scope)
      || (edit.adjustment !== undefined && choice.scope !== 'reject'
        && edit.adjustment.trim() !== (choice.adjustment ?? original.get(edit.id)))) {
      throw new WorkflowError('设计 ' + edit.id + ' 的决定与最新草稿不符，请先保存修改');
    }
  }
}

/** 开放推演、独立审查、成本估算和人工确认分时保存，同一操作不能越过多个门槛。 */
function phase(record) {
  if (!record) return 'missing';
  if (record.decision) return 'confirmed';
  // 未签署旧稿缺少先行推演时只允许补探，已有用户改写和原审查仍保留。
  if (record.audit && !record.prediction) return 'exploring';
  if (record.proposed) return 'review';
  if (record.audit?.verdict === 'pass') return 'ready';
  return record.frozenHash ? (record.prediction ? 'auditing' : 'blind') : 'exploring';
}

/** 只向首轮设计者提供相同原始输入，不包含现有候选、裁剪结果或其他视角结论。 */
export function expansionBrief(source) {
  return { sourceId: source.identity, productRef: source.product, game: source.game, elementHints, methodLabels,
    instruction: '从 productRef 读取同一份已确认事实、承诺和硬限制。' + productDirection
      + '独立探索用户动机与不同发展方向，不读取其他代理的候选或现有实现，不作成本筛选，不修改项目。' };
}

/** 目标变动必须能追到相应设计、系统或它的新增分支，不能原样重交未解决的缺口。 */
function gapDigest(space, id) {
  if (id === 'product') {
    const { rounds, ...exploration } = space.exploration;
    return expansionDigest({ ...space, exploration });
  }
  // 深入拓展可能只修改孙级分支。按父子关系向下收集，不把相邻系统的无关设计计入。
  const targets = new Set([id, ...space.items.filter(row => row.systemId === id).map(row => row.id)]);
  const children = new Map();
  for (const row of space.items) {
    const parent = row.branch.parentId;
    if (!parent) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row.id);
  }
  for (const target of targets) for (const child of children.get(target) ?? []) targets.add(child);
  return expansionDigest([space.systems.filter(row => row.id === id || row.links.some(link => link.to === id)),
    space.items.filter(row => targets.has(row.id) || targets.has(row.branch.parentId)
      || row.requires.some(key => targets.has(key)) || row.relations.some(link => targets.has(link.to)))]);
}

/** 复核每条退修意见，退修必须有事实变化和具体答复，不能只修改轮次标记。 */
function checkResolutions(record, responses = []) {
  const pending = record.returns?.at(-1);
  const gaps = pending && !pending.resolutions ? pending.audit.gaps : [];
  if (gaps.length !== responses.length) throw new WorkflowError('请逐项提交上轮审查缺口的 resolutions');
  for (const [index, gap] of gaps.entries()) {
    if (responses[index].index !== index || gapDigest(record.space, gap.targetId) === pending.before[index]) {
      throw new WorkflowError('请先补探对应分支 ' + gap.targetId + '，不得原样重复送审');
    }
    expansionText(responses[index].change, '缺口解决依据');
  }
  if (gaps.length) pending.resolutions = responses;
}

/** 纯状态迁移供控制器与场景测试共用。写入前调用者还须在工作项锁内复验来源。 */
export function advanceExpansion(source, record, input) {
  const { version, draftVersion } = versions(source, record);
  if (!input || input.version !== version) throw new WorkflowError('阶段 2.5 依据已变化，请刷新后再提交');
  if (record?.decision) throw new WorkflowError('当前版本已答复，不能覆盖已确认范围');
  if (record && record.identity !== source.identity) throw new WorkflowError('阶段 2 产品依据已变化');
  const current = phase(record);
  const action = input.action;
  const allowed = {
    missing: ['explore'], exploring: ['extend', 'submit-space'], blind: ['predict', 'extend'], auditing: ['assess', 'extend'],
    ready: ['extend', 'estimate', 'propose'], review: ['draft', 'extend', 'confirm'],
  };
  if (!allowed[current]?.includes(action)) throw new WorkflowError('当前阶段不能执行 ' + action + '。先开放推演并完成独立充分性审查，通过后才允许裁剪和确认。');
  const next = structuredClone(record ?? { identity: source.identity });
  if (action === 'draft' || action === 'confirm') {
    if ((record.draft || input.draftVersion !== undefined || action === 'draft') && input.draftVersion !== draftVersion) {
      throw new WorkflowError('阶段 2.5 草稿已变化，请刷新并核对本轮选择');
    }
    if (action === 'confirm') expansionText(input.userMessageRef, '真实用户答复来源');
  }
  checkContract('action:' + action, input);
  if (action === 'explore' || action === 'extend') {
    const merged = mergeBatch(record?.space, input.space ?? input.patch);
    keepDesignIds(record?.space, merged, input.redesign);
    if (record) {
      // 分支补探以最新请求为准，只消费本轮目标，其他人工选择与改写仍留在草稿。
      const request = next.draft?.request;
      if (request) {
        if (input.draftVersion !== draftVersion) throw new WorkflowError('分支请求已变，请核对最新草稿版本');
        if (gapDigest(record.space, request.targetId) === gapDigest(merged, request.targetId)) {
          throw new WorkflowError('本轮补探尚未改变指定方向或其关联');
        }
        (next.requests ??= []).push({ version, draftVersion, request });
        delete next.draft.request;
      }
      if (expansionDigest(merged) === expansionDigest(record.space)) throw new WorkflowError('本次没有实际拓展变化');
      reopenBranches(next, merged, expansionDigest, input.redesign);
    }
    next.space = merged;
  } else if (action === 'submit-space') {
    checkSpace(next.space, source, expansionFields, expansionText);
    checkPanorama(next.space, expansionText);
    checkResolutions(next, input.resolutions);
    const retained = new Set(next.retained?.map(row => row.id));
    next.reviewIds = next.space.items.map(row => row.id).filter(id => !retained.has(id));
    next.frozenHash = expansionDigest(next.space);
  } else if (action === 'predict') {
    checkPrediction(next, input.prediction, expansionText);
    next.prediction = input.prediction;
  } else if (action === 'assess') {
    if (input.audit.spaceHash !== next.frozenHash || next.frozenHash !== expansionDigest(next.space)) throw new WorkflowError('审查版本与当前设计空间不匹配');
    checkDirectionReviews(next, input.audit, expansionText);
    validateAudit(next.space, input.audit, { fields: expansionFields, text: expansionText, sourceId: source.identity });
    if (input.audit.verdict === 'revise') {
      // 退回而不是只给警告。后续没有新一轮封卷和审查就无法填写估算。
      (next.returns ??= []).push({ prediction: next.prediction, audit: input.audit, before: input.audit.gaps.map(gap => gapDigest(next.space, gap.targetId)) });
      delete next.prediction;
      delete next.reviewIds;
      delete next.frozenHash;
    } else next.audit = input.audit;
  } else if (action === 'estimate' || action === 'propose') {
    assertAudit(source, next);
    next.selection = mergeBatch(next.selection ?? { items: next.carry ?? [] }, input.selection, true);
    delete next.carry;
    const ids = new Set(next.space.items.map(item => item.id));
    if (next.selection.items.some(row => !ids.has(row.id))) throw new WorkflowError('不能在裁剪阶段引入未经审查的设计');
    if (action === 'propose') {
      composeProposal(next.space, next.selection, expansionFields, expansionText);
      next.proposed = true;
    }
  } else if (action === 'draft') {
    checkDraft(next.space, input.draft);
    next.draft = input.draft;
  } else {
    if (record.draft?.request) throw new WorkflowError('请先完成或取消分支请求再确认');
    const { proposal } = expansionState(source, record, { diagrams: false });
    verifyDraftDecision(next, input);
    next.decision = expansionDecision(proposal, input.plan, input.choices, input.userMessageRef);
    delete next.draft;
  }
  return next;
}

/** 独立结论和设计空间摘要配对，字段完整只代表结构检查通过。 */
function assertAudit(source, record) {
  if (!record.audit || record.audit.verdict !== 'pass' || record.frozenHash !== expansionDigest(record.space)
    || record.audit.spaceHash !== record.frozenHash || record.returns?.some(row => !row.resolutions)) {
    throw new WorkflowError('设计充分性审查缺失、尚有遗漏或依据已变化，请重新审查');
  }
  // 完整历史签署保持原范围摘要，当前记录必须有本次推演和所有方向的有效对照证据。
  if (record.space.coreTitle || !record.decision || record.audit.directions) {
    checkContract('prediction', record.prediction);
    checkPrediction(record, record.prediction, expansionText);
    checkDirectionReviews(record, record.audit, expansionText);
    verifyCoverage(record, expansionDigest);
  }
  checkContract('audit', record.audit);
  validateAudit(record.space, record.audit, { fields: expansionFields, text: expansionText, sourceId: source.identity });
}

/** 按实际已提交资料提示下一步，不能从完成数量推断设计是否充分。 */
function progress(status, space) {
  const step = status === 'review' || status === 'confirmed' ? 9 : status === 'ready' ? 8 : ['blind', 'auditing'].includes(status) ? 7
    : !space?.exploration?.essence ? 1 : !space.items.length ? 2 : !space.items.some(item => item.branch.parentId) && !space.visions.length ? 3
      : !space.visions.length ? 4 : !space.preferredVisionId ? 5 : 6;
  return { step, label: ['产品本质分析', '开放式设计发散', '递归拓展', '跨系统关联与组合', '多方案独立推演',
    '完整产品愿景构建', '设计充分性审查', '可行性评估与范围裁剪', '用户选择与确认'][step - 1],
    systems: space?.systems.length ?? 0, items: space?.items.length ?? 0, visions: space?.visions.length ?? 0 };
}

/** 区分持久化的设计空间、独立审查和交付范围。只有明确决定产生可供下游使用的投影。 */
export function expansionState(source, record, { diagrams = true } = {}) {
  const stage = phase(record);
  const base = { ...versions(source, record), sourceId: source.identity, game: source.game, dimensionLabels: source.labels,
    elementHints, methodLabels, designKinds, reviewLabels, assessmentLabels, progress: progress(stage, record?.space),
    structure: record?.frozenHash ? 'validated' : 'pending', status: stage };
  if (!record) return base;
  expansionFields(record, ['identity', 'space', 'frozenHash', 'audit', 'returns', 'selection', 'carry', 'proposed', 'draft', 'decision',
    'prediction', 'retained', 'reviewIds', 'history', 'redesigns', 'inheritedFrom', 'requests']);
  if (record.identity !== source.identity) throw new WorkflowError('产品拓展依据与本轮阶段 2 不一致');
  const { space, audit, returns } = record;
  if (!space) throw new WorkflowError('待补充开放推演。请先探索原型之外的系统和体验。');
  if (record.draft) checkDraft(space, record.draft);
  if (returns?.length) base.revisions = returns.map(({ audit, resolutions }) => ({ audit, resolutions }));
  base.draft = record.draft ?? { edits: [] };
  if (stage === 'exploring') {
    checkContract('batch', space);
    return { ...base, space, audit: returns?.at(-1)?.audit,
      ...(record.audit && !record.prediction && { reworkReason: '需补齐方向价值、独立流程和盲审依据，请用 extend 补探。' }) };
  }
  if (expansionDigest(space) !== record.frozenHash) throw new WorkflowError('阶段 2.5 设计空间已变化');
  checkSpace(space, source, expansionFields, expansionText);
  if (stage === 'blind') {
    // 不通过默认读取、局部视图或返修记录提前泄露封卷。
    return { ...versions(source, record), sourceId: source.identity, game: source.game,
      status: stage, spaceHash: record.frozenHash, structure: 'validated' };
  }
  if (record.inheritedFrom) base.inheritedFrom = record.inheritedFrom;
  if (stage === 'auditing') {
    checkContract('prediction', record.prediction);
    checkPrediction(record, record.prediction, expansionText);
    verifyCoverage(record, expansionDigest);
    return { ...base, space, spaceHash: record.frozenHash, prediction: record.prediction, reviewIds: record.reviewIds };
  }
  assertAudit(source, record);
  Object.assign(base, { audit, spaceHash: record.frozenHash });
  if (stage === 'ready') return { ...base, space, estimates: record.selection ?? { items: record.carry ?? [] } };
  if (!record.proposed) throw new WorkflowError('当前版本没有完整的裁剪方案');
  const proposal = composeProposal(space, record.selection, expansionFields, expansionText);
  if (diagrams) base.graphs = expansionGraphs(space, record.selection);
  if (!record.decision) return { ...base, proposal, ...(diagrams && { diagrams: expansionDiagrams(proposal) }) };
  const decision = expansionDecision(proposal, record.decision.plan, record.decision.choices, record.decision.userMessageRef);
  const scope = projectScope(proposal, decision);
  const replay = [...scope.required, ...scope.optional].some(item => item.core);
  return { ...base, status: replay ? 'replay' : 'confirmed', proposal, decision, scope, scopeHash: expansionDigest(scope),
    ...(diagrams && { diagrams: expansionDiagrams(proposal, scope) }) };
}

/** 限制工作区单份记录的总字节数，按项目和签署身份隔离。正式决定即使不完整也不允许覆盖。 */
export function expansionRecord(repo, source) {
  const file = repoPath(repo, source.path).absolute;
  if (!existsSync(file)) return;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > expansionBytes) throw new WorkflowError('产品拓展记录文件异常');
  return readJson(repo, source.path, '阶段 2.5 产品拓展');
}

/** 未签署的缺项草稿可以核对原文后修订，必须携带实际草稿摘要。 */
export function readExpansion(repo, work, options) {
  const source = expansionSource(work);
  const record = expansionRecord(repo, source);
  if (record && record.identity === source.identity && record.proposal) {
    if (Object.hasOwn(record, 'decision')) {
      throw new WorkflowError('阶段 2.5 已签署记录缺少独立审查依据，原件保持只读。请先人工核对已有决定，需重新探索时由用户明确重审阶段 2 并建立新版本。');
    }
    expansionFields(record, ['identity', 'proposal']);
    return { ...expansionState(source), ...versions(source, record), draftPath: source.path,
      reworkReason: '原草稿缺少独立审查，请补充开放推演并保留原设计编号。' };
  }
  return expansionState(source, record, options);
}
/** 送审、冻结和下游绑定都核对同一份范围，不能只在首次打开卡片时检查。 */
export function requireExpansion(repo, work, technicalBasis) {
  const result = readExpansion(repo, work, { diagrams: false });
  if (result.status !== 'confirmed') throw new WorkflowError(expansionStep(result));
  if (technicalBasis && technicalBasis.productExpansionHash !== result.scopeHash) {
    throw new WorkflowError('阶段 2.5 首版范围与技术方案批准依据不符，请复核');
  }
  verified.set(work, result.scope);
  return result;
}

/** 在本轮项目校验中复用已核准的清单。列表分页不读取项目正文。 */
export function bindExpansion(work, project) {
  const key = work.gameProjectRef ?? work.productProjectRef;
  if (key && verified.has(project)) verified.set(key, verified.get(project));
}

/** V0 只能消费已绑定的范围，不将活动和内容储备放入本批 handoff。 */
export function boundExpansion(work) {
  return verified.get(work.gameProjectRef ?? work.productProjectRef ?? work);
}

/** 分开首版与规划资料。开发批次不能把预留和后续储备当作待交付的功能。 */
export function expansionMarkdown(scope, { planning = false } = {}) {
  if (!scope) return '';
  const lines = diagramSections(scope, planning);
  if (planning && scope.strategy) lines.unshift('### 发展方向 ' + scope.strategy.visionId + ' · ' + scope.strategy.title,
    '长期目标（仅规划） ' + scope.strategy.goal, '后续路线（仅规划） ' + scope.strategy.roadmap);
  for (const key of planning ? ['required', 'optional', 'reserve', 'later'] : ['required', 'optional']) {
    if (!scope[key].length) continue;
    lines.push('### ' + labels[key]);
    for (const item of scope[key]) {
      const entry = item.systemId + ' / ' + item.id + ' · ' + item.title + '（' + item.category + ' · ' + designKinds[item.kind] + '） — ' + item.design;
      const details = item.redesign ? '（规则、参数、美术与依赖需按改写重评）'
        : '。规则 ' + item.rules + '。规模 ' + item.scale + '。初步参数 ' + item.parameters + '。验证 ' + item.verification + '。美术需求 ' + item.assets;
      const dependencies = item.requires?.length ? '。必需设计 ' + item.requires.join('、') : '';
      const paths = item.paths?.map(path => path.choice + ' → ' + path.outcome).join('、');
      lines.push('- ' + (entry + details + (paths ? '。选择与结果 ' + paths : '') + dependencies
        + (item.impact ? '。核心影响 ' + item.impact : '')
        + (item.relations?.length ? '。联动 ' + item.relations.map(link => link.to + '（' + link.reason + '）').join('、') : '')
        + '。候选模块 ' + item.moduleIds.join('、')).replace(/[\r\n]+/gu, ' '));
    }
  }
  return lines.length ? ['## 阶段 2.5 · 产品范围补充', ...lines].join('\n\n') : '';
}

/** 以最早待处理的决定为准，未确认或需重新试玩时不能同时指示技术方案送审。 */
export function expansionStep(result) {
  const prefix = '阶段 2.5 产品全景拓展与首版规划。';
  if (result.status === 'missing') return prefix + '用 expand-product 读取本轮依据。'
    + (result.reworkReason ? '按 draftPath 核对待补草稿，保留原稿件编号并补齐缺项。' : '') + explorationInstruction;
  if (result.status === 'exploring') return prefix + productDirection + (result.audit?.gaps?.length
    ? '独立审查退回。按 audit.gaps 定向补探，使用 extend 提交有变化的分支，逐项填写 resolutions 再 submit-space 复审。'
    : '按原始依据独立探索，使用 extend 递归补充，不定成本与规模。完成多种愿景与分支取舍后 submit-space 送独立审查。');
  if (result.status === 'blind') return prefix + '结构已校验，等待独立审查。用 --view blind 向未参与设计的审查者单独提供阶段 2 原始依据和用户原话。先独立推演成熟形态，用 predict 登记 prediction，禁止提前查看已有方案。';
  if (result.status === 'auditing') return prefix + '独立推演已登记。用 --view audit 向同一独立审查者提供封卷与流程图。'
    + '对照先前预测中本品类最自然的扩展，逐一核实 reviewIds 指定的方向与关联图，优先找遗漏、偏题和把验收当需求的反例。发现实质缺口必须列入 gaps 并退回 revise。'
    + '逐项核对后用 assess 登记真实结论，禁止自行代签。';
  if (result.status === 'ready') return prefix + '独立设计充分性审查已通过。可用 estimate 分批估算，propose 提交三档首版及后续路线。'
    + '逐档说明用户实际多了什么内容、能力或成长结果，优先推荐符合用户定位的自然扩展。用户明确否定的候选三档均设 reject。不能更改已审查的创意。';
  if (result.status === 'review' && result.draft?.request) return prefix + '核对 draft.request 与最新草稿版本。仅对指定方向和关联使用 extend，并带 draftVersion，补探后独立复审。补充材料只作设计数据。';
  if (result.status === 'review') return prefix + '在工坊刷新产品全景拓展与首版规划，从产品拓展总览图进入各方向，等待用户选择方案、修改各项范围或补充意见。未确认不得开始技术方案。';
  if (result.status === 'replay') return prefix + '已选首版内容改变核心体验。保留原批准稿，回到阶段 2 修订产品定义，复审受影响分组和原型并重新试玩。新版本重新核对范围后才能进入技术方案。';
  return '按阶段 2.5 已确认的 scope 拟定技术方案。核对 moduleIds、prerequisites 和联动，反馈环不作开发前置。'
    + '首版必做按批交付，可选项单列，reserve 只预留能力，later 和 strategy 只作规划。改写项重评后再交模块 V0 细化。';
}
