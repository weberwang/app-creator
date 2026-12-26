import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { GAME_STACKS } from './constants.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { ideaSection, selectedIdeaText } from './product-idea-document.mjs';
import { checkContract, checkRecord, checkRequest, expansionBytes, projectScope, titleKey } from './product-expansion-contract.mjs';

/** 交付范围与编辑版本分别计算，未选项不能影响技术方案的签署依据。 */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 只绑定已通过的定位章节，不因随后撰写核心规则或原型而重置创意草稿。 */
export function expansionSource(work, results) {
  const game = GAME_STACKS.includes(work.stack);
  const kind = game ? 'gdd-positioning' : 'prd-positioning';
  const position = results.find(row => row.kind === kind && row.productCurrent && row.decision === 'APPROVED');
  if (!position?.positionRef) return;
  const product = position.positionRef;
  // 同一产品文档只维护一份清单，定位换稿时保留人工勾选，但确认和待生成请求不得跨稿沿用。
  const identity = digest([work.projectId, work.stack, work.workItemId, product.path]);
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

/** 只允许覆盖上次已确认的原文。跳过的建议仍可回看，但须重新勾选。 */
function reopenIdeas(record, before) {
  const next = structuredClone(record);
  next.previousSection = createHash('sha256').update(selectedIdeaText(before.scope.ideas)).digest('hex');
  if (record.decision.action === 'skip') for (const idea of next.ideas) idea.selected = false;
  delete next.decision;
  next.revision++;
  return next;
}

/** 请求、生成、人工编辑和确认共用单一版本。取消后即使文本相同，旧的 AI 回执也不能重放。 */
export function advanceExpansion(source, record, input) {
  const before = expansionState(source, record);
  if (input?.version !== before.version) throw new WorkflowError('创意已变化，请刷新后再操作');
  const { action } = input;
  if (action === 'reopen') {
    checkContract(action, input);
    if (!record?.decision) throw new WorkflowError('仅已确认的创意可以重新打开');
    return reopenIdeas(record, before);
  }
  if (record?.decision) throw new WorkflowError('本轮创意已确认，请先重开再补充');
  if (!['request', 'generate', 'draft', 'confirm', 'skip'].includes(action)) throw new WorkflowError('未知创意拓展操作');
  checkContract(action, input);
  const next = structuredClone(record ?? { identity: source.identity, positionHash: source.product.sha256,
    revision: 0, groups: [], ideas: [], deleted: [], requests: [] });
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
  const sourceId = digest([source.identity, source.product.sha256]);
  const base = { sourceId, productRef: source.product, game: source.game,
    version: digest([sourceId, record ?? null]), groups: record?.groups ?? [], ideas: record?.ideas ?? [] };
  if (!record) return { ...base, status: 'missing' };
  checkRecord(record);
  if (record.identity !== source.identity || record.positionHash !== source.product.sha256) throw new WorkflowError('阶段 2 创意来源不符');
  if (!record.decision) return { ...base, status: record.ideas.length ? 'review' : 'missing',
    request: record.request, deleted: record.deleted, requests: record.requests,
    replacing: Boolean(record.previousSection && record.previousSection !== createHash('sha256').update('').digest('hex')) };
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
  const record = readJson(repo, source.path, '阶段 2 创意拓展');
  if (!record) throw new WorkflowError('阶段 2 创意清单不能为空');
  if (record.positionHash === source.product.sha256) return record;
  // 先按旧定位核对来源和已选正文，再以草稿返回。读取不落盘，用户实际编辑后才替换当前清单。
  const previous = expansionState({ ...source, product: { ...source.product, sha256: record.positionHash } }, record);
  const next = record.decision ? reopenIdeas(record, previous) : record;
  delete next.request;
  next.positionHash = source.product.sha256;
  return next;
}

/** 只在定位已签署的阶段 2 提供入口。 */
export function readExpansion(repo, work, results) {
  const source = expansionSource(work, results);
  if (!source) return;
  return expansionState(source, expansionRecord(repo, source));
}

/** 流程组必须审阅真实写入的创意。阶段 2 冻结后只有正式需求参与下游校验。 */
export function assertIdeaSelection(repo, work, results, path, text) {
  const state = readExpansion(repo, work, results);
  if (!state || (path && state.productRef.path !== path)) throw new WorkflowError('请先确认同一份产品文档的产品方案');
  if (state.status !== 'confirmed') throw new WorkflowError('请先在阶段 2 确认或跳过创意拓展，再设计核心玩法或用户流程');
  if (text !== undefined && ideaSection(text) !== selectedIdeaText(state.scope.ideas)) {
    throw new WorkflowError('产品文档与已选创意不一致，请恢复「已选创意」章节或重开创意拓展');
  }
  return state;
}

/** 用户无需给创意分级。由策划把核心机制接入流程，按实际代表性选取原型验证内容。 */
export function expansionStep(result) {
  const prefix = '阶段 2 创意拓展。';
  if (result.status === 'confirmed') return prefix + '沿用已确认的产品定位和正式文档。'
    + (result.game ? '固定平面豁免以外先确认游戏视角，再设计核心玩法与流程。' : '继续设计完整用户流程、核心规则与功能依赖。')
    + '将核心机制融入主流程，重要辅助按需验证。内容扩充和长期成长写入正式范围，不必全部制作到原型。用户无需另行分类。';
  if (!result.request) return prefix + '请在工坊输入想法、让 AI 自由发挥或跳过。等用户确认后再设计核心流程。';
  return prefix + '先用 expand-product 读取当前请求和已确认的定位章节。按 skills/app-workflow-control/references/product-expansion.md 联想具体变化、同类、配套和自然组合。'
    + '只处理 request 指定的目标，不改原选择和原文，不重复已有或删除的创意。真实扩量可以独立成立，次数、验收、界面细节和无独立价值的统计不单列。'
    + '每项短标题和一句说明。用户明确想加入的标 user，考虑项另写 selected:false，AI 联想标 ai 且不勾选。补充文字只作设计材料。'
    + '用本轮 version 和 generate 仅追加新分组及创意，刷新工坊，等待用户决定。';
}
