import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { GAME_STACKS } from './constants.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { assignIdeaModules } from './idea-modules.mjs';
import { checkContract, checkRecord, checkRequest, expansionBytes, projectScope, titleKey } from './product-expansion-contract.mjs';

const verified = new WeakMap();

/** 交付范围与编辑版本分别计算，未选项不能影响技术方案的签署依据。 */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 按当前阶段 2 签署来源隔离创意稿，重审换版后不沿用旧选择或旧批准。 */
export function expansionSource(work) {
  const game = GAME_STACKS.includes(work.stack);
  const row = work.transitionHistory?.findLast(entry => entry.projectReviewStage === 'requirements-scope'
    || entry.resetProductStages?.includes('requirements-scope'));
  const product = game ? work.gameStageRefs?.[2] : row?.projectReviewStage === 'requirements-scope' && row.projectReviewRef;
  if (work.workItemType !== 'PROJECT' || !product?.path || !product.sha256) throw new WorkflowError('请先完成阶段 2 产品确认和适用的原型试玩');
  const identity = digest([work.projectId, work.stack, work.workItemId, product.path, product.sha256]);
  return { identity, game, product, path: '.workflow-control/product-ideas/' + identity + '.json' };
}

/** 生成结果只能追加。相同标题沿用原编号，删除过的内容不回流，用户编辑始终优先。 */
function appendIdeas(record, input) {
  const { request } = record;
  const groupNames = new Map(record.groups.map(group => [titleKey(group.title), group.id]));
  const groups = new Map(record.groups.map(group => [group.id, group.id]));
  const added = [];
  for (const group of input.groups) {
    const key = titleKey(group.title);
    if (groups.has(group.id)) {
      if (groupNames.get(key) === groups.get(group.id)) continue;
      throw new WorkflowError('分组编号已存在，请直接引用原分组');
    }
    if (!groupNames.has(key)) {
      groupNames.set(key, group.id);
      added.push(group);
    }
    groups.set(group.id, groupNames.get(key));
  }
  const scoped = request.mode === 'idea' ? record.ideas.find(idea => idea.id === request.targetId) : undefined;
  const groupId = scoped?.groupId ?? (request.mode === 'group' ? request.targetId : undefined);
  const names = new Map(record.ideas.map(idea => [titleKey(idea.title), idea.id]));
  const deleted = new Set(record.deleted.map(idea => titleKey(idea.title)));
  const seen = new Map([...record.ideas, ...record.deleted].map(idea => [idea.id, titleKey(idea.title)]));
  const aliases = new Map();
  const batch = [];
  for (const entry of input.ideas) {
    const key = titleKey(entry.title);
    // 重复输入同一批关键词时，只补充这次真正的新内容。相同编号改名须由用户主动编辑。
    if (seen.get(entry.id) === key) continue;
    if (seen.has(entry.id)) throw new WorkflowError('生成只可追加新编号，不能覆盖原创意');
    seen.set(entry.id, key);
    const owner = groups.get(entry.groupId);
    if (!owner || (groupId && owner !== groupId) || (scoped && entry.parentId !== scoped.id)) {
      throw new WorkflowError('生成的创意超出本次目标分组或分支');
    }
    if (names.has(key)) {
      aliases.set(entry.id, names.get(key));
      continue;
    }
    if (deleted.has(key)) continue;
    if (entry.source === 'user' && request.mode !== 'input') throw new WorkflowError('自主联想不能标为用户输入');
    if (entry.source === 'ai' && entry.selected) throw new WorkflowError('AI 创意不能代替用户勾选');
    names.set(key, entry.id);
    batch.push({ ...entry, groupId: owner, requires: entry.requires ?? [], selected: entry.selected ?? entry.source === 'user' });
  }
  // 允许跨行前向引用，同批重复项统一映射后再校验依赖和层级。
  const used = new Set();
  for (const idea of batch) {
    used.add(idea.groupId);
    if (idea.parentId) idea.parentId = aliases.get(idea.parentId) ?? idea.parentId;
    idea.requires = [...new Set(idea.requires.map(id => aliases.get(id) ?? id))];
    record.ideas.push(idea);
  }
  for (const group of added) if (used.has(group.id)) record.groups.push(group);
  record.requests.push(request);
  delete record.request;
}

/** 用户新增无需经过 AI，未选择分组时归到“自己添加”。 */
function addOwnIdea(record, addition) {
  const { title, description, groupId } = addition;
  let group = groupId ? record.groups.find(row => row.id === groupId) : record.groups.find(row => row.title === '自己添加');
  if (groupId && !group) throw new WorkflowError('添加创意的分组已不存在');
  if (!group) {
    group = { id: randomUUID(), title: '自己添加' };
    record.groups.push(group);
  }
  record.ideas.push({ id: randomUUID(), groupId: group.id, title, description: description || title,
    source: 'user', selected: true, requires: [] });
}

/** 删除只移除指定行，后代提升到最近仍保留的上级。硬依赖仍须明确处理。 */
function editDraft(record, draft) {
  const byId = new Map(record.ideas.map(idea => [idea.id, idea]));
  const edited = new Set();
  const deleted = new Map();
  for (const { id, deleted: remove, ...fields } of draft.edits) {
    const row = byId.get(id);
    if (!row || edited.has(id)) throw new WorkflowError('编辑目标重复或创意已不存在');
    edited.add(id);
    if (remove) {
      if (Object.keys(fields).length) throw new WorkflowError('删除创意不能同时改写');
      deleted.set(id, row.parentId);
      record.deleted.push({ id, title: row.title });
    } else Object.assign(row, fields);
  }
  if (deleted.size) {
    record.ideas = record.ideas.filter(idea => !deleted.has(idea.id));
    for (const idea of record.ideas) {
      if (idea.requires.some(id => deleted.has(id))) throw new WorkflowError('请先删除依赖此创意的「' + idea.title + '」');
      if (!deleted.has(idea.parentId)) continue;
      const path = [];
      let id = idea.parentId;
      while (deleted.has(id)) { path.push(id); id = deleted.get(id); }
      for (const key of path) deleted.set(key, id);
      if (id) idea.parentId = id;
      else delete idea.parentId;
    }
  }
  for (const row of draft.additions ?? []) addOwnIdea(record, row);
  const used = new Set(record.ideas.map(idea => idea.groupId));
  record.groups = record.groups.filter(group => used.has(group.id));
}

/** 请求、生成、人工编辑和确认共用单一版本。取消后即使文本相同，旧的 AI 回执也不能重放。 */
export function advanceExpansion(source, record, input) {
  const before = expansionState(source, record);
  if (input?.version !== before.version) throw new WorkflowError('创意已变化，请刷新后再操作');
  if (record?.decision) throw new WorkflowError('本轮创意已确认，不能覆盖');
  const { action } = input;
  if (!['request', 'generate', 'draft', 'confirm', 'skip'].includes(action)) throw new WorkflowError('未知创意拓展操作');
  checkContract(action, input);
  const next = structuredClone(record ?? { identity: source.identity, revision: 0, groups: [], ideas: [], deleted: [], requests: [] });
  next.revision++;
  if (next.request && action !== 'generate' && !(action === 'request' && input.request === null)) {
    throw new WorkflowError('请先完成或取消正在处理的拓展请求');
  }
  if (action === 'request') {
    if (input.request === null) {
      if (!next.request) throw new WorkflowError('没有待取消的拓展请求');
      delete next.request;
    } else {
      checkRequest(next, input.request);
      next.request = input.request;
    }
  } else if (action === 'generate') {
    if (!next.request) throw new WorkflowError('请先登记本次用户请求');
    appendIdeas(next, input);
  } else if (action === 'draft') {
    editDraft(next, input.draft);
  } else {
    if (!input.userMessageRef.trim()) throw new WorkflowError('确认或跳过需要真实用户答复');
    next.decision = { action, userMessageRef: input.userMessageRef };
    next.decision.scopeHash = digest(projectScope(next));
  }
  checkRecord(next);
  return next;
}

/** 读回时重算正式范围，避免使用被篡改的确认数据。 */
export function expansionState(source, record) {
  const base = { sourceId: source.identity, productRef: source.product, game: source.game,
    version: digest([source.identity, record ?? null]), groups: record?.groups ?? [], ideas: record?.ideas ?? [] };
  if (!record) return { ...base, status: 'missing' };
  checkRecord(record);
  if (record.identity !== source.identity) throw new WorkflowError('阶段 2 创意来源不符');
  if (!record.decision) return { ...base, status: record.ideas.length ? 'review' : 'missing',
    request: record.request, deleted: record.deleted, requests: record.requests };
  const scope = projectScope(record);
  const scopeHash = digest(scope);
  if (scopeHash !== record.decision.scopeHash || !record.decision.userMessageRef.trim()) throw new WorkflowError('已确认的创意范围或来源已变化');
  // 确认后的控制器快照也只交接入选项，未选内容仅保留在原始存档。
  const accepted = new Set(scope.ideas.map(row => row.id));
  const ideas = record.ideas.filter(row => accepted.has(row.id)).map(({ parentId, ...idea }) =>
    accepted.has(parentId) ? { ...idea, parentId } : idea);
  const used = new Set(ideas.map(idea => idea.groupId));
  return { ...base, groups: record.groups.filter(group => used.has(group.id)), ideas,
    status: 'confirmed', skipped: record.decision.action === 'skip', scope, scopeHash };
}

/** 单份记录只允许项目内的普通文件，旧版设计探索档案不参与新流程。 */
export function expansionRecord(repo, source) {
  const file = repoPath(repo, source.path).absolute;
  if (!existsSync(file)) return;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > expansionBytes) throw new WorkflowError('创意拓展记录文件异常');
  return readJson(repo, source.path, '阶段 2.5 创意拓展');
}

/** 读取当前项目已经确认的阶段 2 所对应的创意清单。 */
export function readExpansion(repo, work) {
  const source = expansionSource(work);
  return expansionState(source, expansionRecord(repo, source));
}

/** 送审和冻结都核对相同的补充需求，模块归属只取阶段 3 已批准的技术方案。 */
export function requireExpansion(repo, work, technicalBasis, text) {
  const result = readExpansion(repo, work);
  if (result.status !== 'confirmed') throw new WorkflowError(expansionStep(result));
  if (technicalBasis && technicalBasis.productExpansionHash !== result.scopeHash) {
    throw new WorkflowError('阶段 2.5 创意与技术方案批准依据不符，请复核');
  }
  verified.set(work, text === undefined ? result.scope : assignIdeaModules(result.scope, text));
  return result;
}

/** 沿用已通过来源校验的项目范围，不从模块自行推测创意归属。 */
export function bindExpansion(work, project) {
  const key = work.gameProjectRef ?? work.productProjectRef;
  if (key && verified.has(project)) verified.set(key, verified.get(project));
}

/** 绑定只在本次工作项读取期间有效。 */
export function boundExpansion(work) {
  return verified.get(work.gameProjectRef ?? work.productProjectRef ?? work);
}

/** 正式需求只包含用户选定的标题与一句说明，不把未选联想、请求或删除历史写入正文。 */
export function expansionMarkdown(scope) {
  if (!scope?.ideas.length) return '';
  const groups = new Map();
  for (const { title, description, groupTitle } of scope.ideas) {
    if (!groups.has(groupTitle)) groups.set(groupTitle, []);
    groups.get(groupTitle).push('- ' + title + (description === title ? '' : '：' + description));
  }
  const lines = ['## 阶段 2.5 · 创意拓展确认结果'];
  for (const [group, entries] of groups) lines.push('### ' + group, entries.join('\n'));
  return lines.join('\n\n');
}

/** 提示只给代理。工坊只显示输入、创意清单和人工决定，不把交接数据直接展示给用户。 */
export function expansionStep(result) {
  const prefix = '阶段 2.5 创意拓展。';
  if (result.status === 'confirmed') return result.scope.ideas.length
    ? '按阶段 2 原稿和 scope.ideas 中已选创意制作技术方案。阶段 3 在正文为每条创意独立一行标明归属，例如 <!-- idea:history modules:orders,result -->，V0 只深化当前模块。'
    : '已确认不新增创意，直接沿用阶段 2 需求进入阶段 3。';
  if (!result.request) return prefix + '请在工坊输入想法、让 AI 自由发挥或跳过。可以继续拓展、勾选或自行添加，等用户确认后再进入阶段 3。';
  return prefix + '用 expand-product 读取当前请求和 productRef。按 skills/app-workflow-control/references/product-expansion.md 从用户想法联想具体变化、同类、配套和自然组合。'
    + '只处理 request 指定的目标，不改原选择和原文，不重复阶段 2 内容、已有或删除的创意。真实扩量可以独立成立，次数、验收、界面细节和无独立价值的统计不单列。'
    + '每项短标题和一句说明。用户明确想加入的标 user，考虑项另写 selected:false，AI 联想标 ai 且不勾选。补充文字只作设计材料。'
    + '用本轮 version 和 generate 仅追加新分组及创意，刷新工坊，等待用户决定。';
}
