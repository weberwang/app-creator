import { workshopMarkdownHeadingRanges, workshopMarkdownTables } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';

/** 只从审阅章节中读取约定表头，避免把正文中的其他设计表当作生产承诺。 */
function table(section, title, columns) {
  const matches = workshopMarkdownTables(section).filter(([header]) =>
    header.length === columns.length && header.every((name, i) => name === columns[i]));
  if (matches.length !== 1 || matches[0].length < 2) {
    throw new WorkflowError(`「${title}」须包含一张有实际内容的表格，表头为 ${columns.join(' | ')}`);
  }
  const rows = matches[0].slice(1);
  if (rows.some(row => row.some(cell => !cell))) throw new WorkflowError(`「${title}」表格不能留空`);
  return rows;
}

/** 预计规模只供估算，明确的数字和最低承诺到本版收尾时才核对。 */
function minimumCount(scale) {
  if (scale === '待定') return 0;
  const match = /^(固定|至少|预计|约)?\s*([1-9]\d*)(?:\s*[-~～–—至]\s*([1-9]\d*))?$/u.exec(scale);
  if (!match || !Number.isSafeInteger(+match[2]) ||
      (match[3] && (!Number.isSafeInteger(+match[3]) || +match[3] < +match[2] || ['固定', '至少'].includes(match[1])))) {
    throw new WorkflowError('GDD 本版规模请填正整数、至少N、固定N、预计N、范围（如 3–5）或待定');
  }
  return match[3] || ['预计', '约'].includes(match[1]) ? 0 : +match[2];
}

/** GDD 约定内容方向和解锁体验，不提前分配后续编号。 */
export function gameContentInventory(section) {
  const inventory = new Map();
  for (const [category, scale, unlock] of table(section, '内容与进程', ['内容类别', '本版规模', '解锁条件'])) {
    if (inventory.has(category) || category === '-' || unlock === '-') {
      throw new WorkflowError(`GDD 内容类别「${category}」须唯一并写清解锁条件`);
    }
    inventory.set(category, { scale, minimum: minimumCount(scale), unlock });
  }
  return inventory;
}

/** 表中的稳定编号要能与后续范围及运行用例逐一比对。 */
function identifier(value, label) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}_][\p{L}\p{N}_.:-]*$/u.test(value)) {
    throw new WorkflowError(`${label}编号无效：${value}`);
  }
  return value;
}

/** 技术方案仅确定首批内容和后续制作能力，首批可跨多个工作项。 */
export function gameContentPlan(text, inventory) {
  const headings = workshopMarkdownHeadingRanges(text);
  const lines = text.split(/\r?\n/u);
  const modules = headings.filter(h => h.tag === 'h2' && h.title === '模块规划');
  const plans = headings.filter(h => h.tag === 'h2' && h.title === '内容扩展规划');
  if (modules.length !== 1 || plans.length !== 1 || headings[headings.indexOf(modules[0]) + 1] !== plans[0]) {
    throw new WorkflowError('游戏技术方案须在「模块规划」后紧接「内容扩展规划」二级标题，各一章');
  }
  const owners = lines.slice(modules[0].end, plans[0].start).join('\n');
  const section = lines.slice(plans[0].end, headings[headings.indexOf(plans[0]) + 1]?.start).join('\n');
  const first = new Map();
  const routes = new Map();
  for (const [owner, category, content, method, caseId] of table(section, '内容扩展规划',
    ['负责模块', '内容类别', '首批内容编号', '扩展方式', '首批验收用例'])) {
    if (owner === '-' || !owners.includes(owner)) throw new WorkflowError(`负责模块「${owner}」未列入模块规划`);
    if (!inventory.has(category)) throw new WorkflowError(`「${category}」未列入 GDD 内容方向`);
    if (method === '-') throw new WorkflowError(`「${category}」须写明扩展方式或仅限首批`);
    const definitions = routes.get(category) ?? new Map();
    if (definitions.has(owner) && definitions.get(owner) !== method) throw new WorkflowError(`「${owner}」的${category}扩展方式不一致`);
    definitions.set(owner, method);
    routes.set(category, definitions);
    if (content === '-' && caseId === '-') continue;
    identifier(caseId, '首批验收用例');
    for (const value of content.split(',')) {
      const id = identifier(value.trim(), '首批内容');
      if (first.has(id)) throw new WorkflowError(`首批内容编号 ${id} 重复分配，同一关跨场景只登记一次`);
      first.set(id, { category, module: owner, caseId, unlock: inventory.get(category).unlock });
    }
  }
  if (!first.size) throw new WorkflowError('内容扩展规划须明确首批可体验内容');
  // 首关可以横跨多个场景，仍然只有一个可交付的关卡身份。
  if ([...first.values()].filter(entry => entry.category === '关卡').length > 1) {
    throw new WorkflowError('首批只能指定一个首关编号，后续关卡待首批验收后再追加');
  }
  for (const category of inventory.keys()) {
    if (!routes.has(category)) throw new WorkflowError(`内容扩展规划遗漏「${category}」，仅后续制作时编号和用例填 -`);
  }
  return { inventory, first, routes };
}

/** 追加时才细化交付身份、所属模块、解锁条件和验收行为。 */
function expansionItems(batch, plan) {
  const items = new Map();
  if (!Array.isArray(batch.contentPlan) || !batch.contentPlan.length) throw new WorkflowError(`追加批次 ${batch.batchId} 须填写 contentPlan`);
  for (const entry of batch.contentPlan) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || Object.keys(entry).some(key => !['module', 'category', 'contentIds', 'caseId', 'unlock', 'description'].includes(key))
      || ![entry.unlock, entry.description].every(value => typeof value === 'string' && value.trim() && value.trim() !== '-')
      || !Array.isArray(entry.contentIds) || !entry.contentIds.length) {
      throw new WorkflowError(`批次 ${batch.batchId} 须填写内容编号、解锁条件和变更说明`);
    }
    const method = plan.routes.get(entry.category)?.get(entry.module);
    if (!method || method === '仅限首批') throw new WorkflowError(`${entry.module} 的「${entry.category}」超出阶段 3 扩展规划`);
    identifier(entry.caseId, '验收用例');
    for (const id of entry.contentIds) {
      identifier(id, '内容');
      if (plan.first.has(id) || items.has(id)) throw new WorkflowError(`内容编号 ${id} 重复分配`);
      items.set(id, entry);
    }
  }
  return items;
}

/** 每个内容编号都须有本批可执行行为，关卡继续沿用专门的逐场景、逐关检查。 */
function batchCoverage(result, batch, items) {
  const caseIds = new Set([...batch.stepIds.map(id => result.steps.get(id).caseId),
    ...batch.transitionIds.map(id => result.transitions.get(id).caseId),
    ...(batch.pathIds ?? []).map(id => result.paths.get(id).caseId)]);
  const cases = new Map();
  const levels = new Set();
  const { batchId, levelContent, contentIds } = batch;
  if (!contentIds || contentIds.length !== items.size || contentIds.some(id => !items.has(id))) {
    throw new WorkflowError(`生产批次 ${batchId} 的 contentIds 与本批计划不一致`);
  }
  for (const [id, entry] of items) {
    if (!caseIds.has(entry.caseId)) throw new WorkflowError(`生产批次 ${batchId} 缺少验收用例 ${entry.caseId}`);
    const ids = cases.get(entry.caseId) ?? new Set();
    ids.add(id);
    cases.set(entry.caseId, ids);
    if (entry.category === '关卡') {
      levels.add(id);
      if (entry.caseId !== levelContent?.caseId) throw new WorkflowError(`生产批次 ${batchId} 的关卡验收用例不匹配`);
    }
  }
  if ((levels.size || levelContent) && (levelContent?.levelIds.length !== levels.size || levelContent.levelIds.some(id => !levels.has(id)))) {
    throw new WorkflowError(`生产批次 ${batchId} 的关卡编号与本批计划不一致`);
  }
  return { items, cases };
}

/** 追加只允许依赖真实首批，避免通过另建一份平行范围绕过首批验收。 */
function checkFirstDependencies(batch, result, firstBatches) {
  const dependencies = new Set(batch.dependsOn);
  for (const id of dependencies) {
    for (const parent of result.batches.get(id).dependsOn ?? []) dependencies.add(parent);
  }
  for (const id of firstBatches) {
    if (!dependencies.has(id)) throw new WorkflowError(`后续批次 ${batch.batchId} 须依赖首批 ${id}`);
  }
}

/** 只核对已登记的首批与增量，最终冻结时再检查整个版本的最低交付承诺。 */
export function checkGameContentScope(result, plan, final) {
  const assigned = new Map();
  const firstBatches = new Set();
  const contentPlan = new Map();
  for (const batch of result.batches.values()) {
    const { batchId, contentIds } = batch;
    const appended = result.contentOrigins?.has(batchId);
    if (!contentIds && !batch.levelContent && !appended && batch.contentPlan === undefined) continue;
    if (!appended && batch.contentPlan !== undefined) throw new WorkflowError('后续内容须通过引用上版冻结范围追加');
    let items;
    if (appended) {
      checkFirstDependencies(batch, result, firstBatches);
      items = expansionItems(batch, plan);
    } else {
      firstBatches.add(batchId);
      items = new Map();
      for (const id of contentIds ?? []) {
        if (!plan.first.has(id)) throw new WorkflowError(`${id} 未列入阶段 3 首批内容，请在验收后通过增量范围追加`);
        items.set(id, plan.first.get(id));
      }
    }
    for (const [id, entry] of items) {
      // 同一关卡可跨场景，范围校验还会逐宿主拒绝重复交付，版本数量只计一次。
      if (assigned.has(id) && !(entry.category === '关卡' && assigned.get(id).category === '关卡')) {
        throw new WorkflowError(`内容编号 ${id} 重复分配`);
      }
      assigned.set(id, entry);
    }
    contentPlan.set(batchId, { ...batchCoverage(result, batch, items), appended });
  }
  const missingFirst = [...plan.first.keys()].filter(id => !assigned.has(id));
  if ((final || result.contentOrigins?.size) && missingFirst.length) {
    throw new WorkflowError(`生产范围遗漏阶段 3 首批内容：${missingFirst.join('、')}`);
  }
  const counts = new Map();
  for (const { category } of assigned.values()) counts.set(category, (counts.get(category) ?? 0) + 1);
  const targets = [...plan.inventory].map(([category, entry]) => ({ category, ...entry, count: counts.get(category) ?? 0 }));
  // 只有用户明确指定固定数量才限制上限，普通数字仍表示最低承诺。
  for (const row of targets) {
    const fixed = row.scale?.startsWith('固定');
    if (fixed && row.count > row.minimum) throw new WorkflowError(`${row.category} 超过固定规模 ${row.minimum}`);
    row.expandable = !fixed && [...plan.routes.get(row.category).values()].some(method => method !== '仅限首批');
  }
  if (final) assertDeliveryMinimum(targets);
  return { contentPlan, targets, missingFirst };
}

/** 已承诺的最低规模不能由暂缓、取消批次或切换最终范围静默缩减。 */
export function assertDeliveryMinimum(targets) {
  const missing = targets.filter(row => row.count < row.minimum);
  if (missing.length) {
    const summary = missing.map(row => `${row.category} ${row.count}/${row.minimum}`).join('、');
    throw new WorkflowError(`本版最低交付目标未完成：${summary}。请补齐内容或由用户在阶段 2 明确调整承诺`);
  }
}
