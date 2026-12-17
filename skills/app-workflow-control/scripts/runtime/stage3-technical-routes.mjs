import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { workshopMarkdownBodyLines, workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { repoPath, WorkflowError } from './io.mjs';
import { MAX_FEEDBACK_LENGTH } from './project-review-schema.mjs';
import { readTargetJson } from './target-records.mjs';

/** 技术路线和正文各沿用项目审阅单份材料的大小上限。 */
const MAX_BYTES = 64 * 1024;
/** 决定区由预览生成，始终是独立的末章，不占用项目原有章节。 */
const DECISION_TITLE = '技术路线决定';
/** 自定义仅为用户填写的实现保留，不能与项目内的普通选项混用。 */
const ID = /^[\da-zA-Z][\da-zA-Z._-]*$/u;
/** 同一份定义用于卡片参数声明及跨阶段回读。 */
const IMPACT = ['production', 'performance', 'maintenance', 'experience'];

/** 摘要始终基于实际 UTF-8 字节，不采用客户端提供的版本。 */
function sha(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** 严格限制对象的键，避免把误拼写的上下文静默丢弃。 */
function fields(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new WorkflowError(`${label}字段无效，仅接受 ${keys.join('、')}`);
  }
}

/** 先限原始长度，防止利用首尾空白规避 MCP 与存储的共同限制。 */
function string(value, label, blank = false) {
  if (typeof value !== 'string' || (!blank && !value.trim()) || value.length > MAX_FEEDBACK_LENGTH
    || value.includes('\0') || Buffer.from(value).toString() !== value) {
    throw new WorkflowError(`${label}须为${blank ? '' : '非空'} UTF-8 文本，最多 ${MAX_FEEDBACK_LENGTH} 字`);
  }
  return value.trim();
}

/** 同一目标下的选项可复用别的目标的名称，提交时必须在所属目标内核对。 */
function claimId(value, ids, label) {
  if (typeof value !== 'string' || !ID.test(value) || ids.has(value)) throw new WorkflowError(`${label} ID 缺失、非法或重复：${value}`);
  ids.add(value);
  return value;
}

/** 四项影响必须可供逐项对照，不能由展示端臆造未说明的成本。 */
function candidate(item, ids, goal) {
  const label = `技术目标「${goal}」的方案`;
  fields(item, ['id', 'title', 'description', 'advantages', 'disadvantages', 'impact'], label);
  const id = claimId(item.id, ids, label);
  if (id === 'custom') throw new WorkflowError(`${label}不能使用自定义保留 ID custom`);
  const name = `${label}「${id}」`;
  const title = string(item.title, name + '名称');
  const description = string(item.description, name + '实现方式');
  /** 比较项必须同时披露收益和代价。 */
  const list = (values, key) => {
    if (!Array.isArray(values) || !values.length) throw new WorkflowError(`${name}缺少${key}`);
    return values.map((value) => string(value, name + key));
  };
  fields(item.impact, IMPACT, name + '影响');
  const impact = Object.fromEntries(IMPACT.map((key) => [key, string(item.impact[key], name + '影响 ' + key)]));
  return { id, title, description, advantages: list(item.advantages, '优点'), disadvantages: list(item.disadvantages, '缺点'), impact };
}

/** applied 只描述本版正文使用的实现，不代表任何用户已经确认。 */
function appliedRoute(value, recommendedId, ids, title) {
  if (value === undefined) return { optionId: recommendedId };
  fields(value, ['optionId', 'customText'], '技术路线 applied');
  if (value.optionId === 'custom') return { optionId: 'custom', customText: string(value.customText, title + '自定义实现') };
  if (!ids.has(value.optionId) || value.customText !== undefined) throw new WorkflowError(`${title} 正文采用的技术路线不属于当前目标`);
  return { optionId: value.optionId };
}

/** 按实际导航标题定位影响范围，排除代码示例、兄弟章节和自动生成的决定区。 */
function sectionFingerprints(text) {
  const headings = workshopMarkdownHeadingRanges(text, true);
  const lines = text.split(/\r?\n/u);
  const byTitle = new Map();
  for (const [index, heading] of headings.entries()) {
    const { title, tag, end } = heading;
    const next = headings.slice(index + 1).find((row) => row.tag <= tag);
    const body = lines.slice(end, next?.start).join('\n').trim().replace(/\s+/gu, ' ');
    byTitle.set(title, byTitle.has(title) || !body ? null : sha(body));
  }
  return byTitle;
}

/** 对目标定义和受影响章节分别取指纹，改动无关章节或仅重排候选不影响已选路线。 */
function goalDefinition(item, ids, sections) {
  fields(item, ['id', 'title', 'description', 'recommendedId', 'recommendationReason', 'options', 'affectedSections', 'applied'], '技术目标');
  const id = claimId(item.id, ids, '技术目标');
  const title = string(item.title, id + ' 技术目标名称');
  const description = string(item.description, title + ' 目标说明');
  if (!Array.isArray(item.options) || item.options.length < 2) throw new WorkflowError(`技术目标「${title}」至少需要两个候选方案`);
  const optionIds = new Set();
  const options = item.options.map((value) => candidate(value, optionIds, title));
  const { recommendedId } = item;
  if (!optionIds.has(recommendedId)) throw new WorkflowError(`技术目标「${title}」的推荐项不属于当前候选方案`);
  const recommendationReason = string(item.recommendationReason, title + ' 推荐理由');
  if (!Array.isArray(item.affectedSections)) throw new WorkflowError(`${title} 缺少影响范围 affectedSections，仅影响取舍记录时请明确写 []`);
  const affectedSections = item.affectedSections.map((name) => string(name, title + ' 影响章节'));
  const hashes = affectedSections.map((name) => {
    const hash = sections.get(name);
    if (!hash || affectedSections.indexOf(name) !== affectedSections.lastIndexOf(name)) {
      throw new WorkflowError(`${title} 的影响章节「${name}」不存在、为空或不唯一`);
    }
    return [name, hash];
  });
  const applied = appliedRoute(item.applied, recommendedId, optionIds, title);
  const goal = { id, title, description, recommendedId, recommendationReason, options, affectedSections };
  // 未签署的预选依赖推荐值。已确认后的同步只核对目标和候选含义，允许推荐标签跟随用户选择。
  const sorted = [...options].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const fingerprint = sha(JSON.stringify({ ...goal, affectedSections: undefined, options: sorted }));
  const choiceFingerprint = sha(JSON.stringify({ id, title, description, options: sorted }));
  return { goal, binding: { id, fingerprint, choiceFingerprint, sections: hashes, applied } };
}

/** 分段绑定原文。父标题下的直属正文与子章节分开计算，避免一个子章节获准修改整个父章节。 */
export function routeSyncSections(plan) {
  const headings = workshopMarkdownHeadingRanges(plan.body, true);
  const lines = plan.body.split(/\r?\n/u);
  const parts = [['', '', sha(lines.slice(0, headings[0]?.start).join('\n'))]];
  for (const [index, { tag, title, end }] of headings.entries()) {
    parts.push([tag, title, sha(lines.slice(end, headings[index + 1]?.start).join('\n').trimEnd())]);
  }
  return parts;
}

/** 只从方案自身引用的项目内文件读取候选，不允许工具参数或浏览器替换候选来源。 */
function routeFile(repo, ref, link) {
  if (!link.trim() || link !== link.trim() || posix.isAbsolute(link) || /^[a-z][\w+.-]*:/iu.test(link) || link.includes('\\')) {
    throw new WorkflowError('技术路线须使用方案所在目录的项目内相对路径');
  }
  const { absolute, relative: path } = repoPath(repo, posix.join(posix.dirname(ref.path), link), '技术路线文件');
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > MAX_BYTES) throw new WorkflowError('技术路线文件不存在或超过 64 KiB');
  const bytes = readFileSync(absolute);
  let definition;
  try { definition = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new WorkflowError('技术路线文件必须为有效的 UTF-8 JSON'); }
  fields(definition, ['technicalRoutes'], '技术路线文件');
  if (!Array.isArray(definition.technicalRoutes) || !definition.technicalRoutes.length) {
    throw new WorkflowError('技术路线文件必须定义 technicalRoutes 目标，已无待选择项时请省略链接');
  }
  return { ref: { path, sha256: sha(bytes) }, items: definition.technicalRoutes };
}

/** 送审、草稿和冻结均重新解析同一来源，裸待选标志不能代替真实候选。 */
export function readTechnicalRoutes(repo, ref, source) {
  const text = source.replace(/^\uFEFF/u, '');
  if (!/待选路线|\[技术路线\]|技术路线决定/u.test(text)) return;
  const lines = workshopMarkdownBodyLines(text);
  const pending = new Map();
  const links = [];
  for (const [index, line] of lines.entries()) {
    const marker = /^[ \t]*[-*+][ \t]+待选路线[ \t]*[：:](.*)$/u.exec(line);
    if (!marker && /^[ \t]*[-*+][ \t]+待选路线(?:\s|$)/u.test(line)) {
      throw new WorkflowError('待选路线缺少有效目标 ID，请使用「- 待选路线：目标ID」并引用候选定义');
    }
    if (marker) pending.set(index, marker[1].trim());
    if (line.includes('[技术路线]')) {
      const match = /^\s*\[技术路线\]\(([^)\r\n]+)\)\s*$/u.exec(line);
      if (!match) throw new WorkflowError('技术路线须单独一行使用 [技术路线](./technical-routes.json) 引用候选定义');
      links.push(match[1]);
    }
  }
  const headings = workshopMarkdownHeadingRanges(text, true);
  const generated = headings.filter((heading) => heading.title === DECISION_TITLE && heading.tag === 'h2');
  // 手工记录已明确的路线无需出题，即使原文有同名章节也不接管它。
  if (!links.length && !pending.size) return;
  if (links.length !== 1) throw new WorkflowError(`须有唯一的 [技术路线](./technical-routes.json) 定义，未绑定的待选路线：${[...pending.values()].join('、')}`);
  if (generated.length > 1 || (generated.length && generated[0] !== headings.at(-1))) {
    throw new WorkflowError('技术路线决定由工坊管理，须为唯一的末章，请将其他章节放在它之前');
  }
  const file = routeFile(repo, ref, links[0]);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const original = text.split(/\r?\n/u);
  const end = generated[0]?.start;
  const body = original.slice(0, end).filter((_, index) => !pending.has(index)).join(eol).trimEnd();
  if (!body.includes('[技术路线](')) throw new WorkflowError('技术路线链接应位于技术方案正文');
  const sections = sectionFingerprints(body);
  const ids = new Set();
  const definitions = file.items.map((item) => goalDefinition(item, ids, sections));
  const marked = [...pending.values()];
  if (marked.some((id) => !ids.has(id)) || new Set(marked).size !== marked.length) {
    throw new WorkflowError(`待选路线须逐行对应唯一的技术目标 ID：${marked.join('、')}`);
  }
  // TextDecoder 会剥离 BOM。保留源稿的换行与 BOM，预览、写入和最终证据才能逐字节相同。
  const bom = sha('\uFEFF' + text) === ref.sha256 ? '\uFEFF' : '';
  return { ref: file.ref, body, eol, bom, sectionHashes: [...sections],
    ...(generated.length && { previousBlock: sha(original.slice(end).join(eol).trimEnd()) }),
    goals: definitions.map(({ goal }) => goal), bindings: definitions.map(({ binding }) => binding) };
}

/** 按服务端定义的顺序规范化，不能漏掉目标、重复投票、跨目标借用选项或夹带修改指令。 */
export function normalizeRouteChoices(value, { variant, decision }) {
  const plan = variant.routePlan;
  if (!plan && value === undefined) return;
  if (!plan) throw new WorkflowError('当前技术方案没有需要选择的技术路线');
  fields(value, ['technicalRoutes'], '技术路线选择');
  if (!Array.isArray(value.technicalRoutes) || value.technicalRoutes.length !== plan.goals.length) {
    throw new WorkflowError('每个技术目标必须且只能选择一条技术路线');
  }
  const selected = new Map();
  for (const item of value.technicalRoutes) {
    fields(item, ['targetId', 'optionId', 'customText', 'note'], '技术路线选择');
    if (selected.has(item.targetId)) throw new WorkflowError('重复的技术目标 ID');
    selected.set(item.targetId, item);
  }
  const technicalRoutes = plan.goals.map((goal) => {
    const item = selected.get(goal.id);
    if (!item) throw new WorkflowError(`技术目标「${goal.title}」缺少选择`);
    const { optionId } = item;
    const note = item.note === undefined ? '' : string(item.note, '技术路线补充说明', true);
    const choice = { targetId: goal.id, optionId };
    if (optionId === 'custom') {
      choice.customText = string(item.customText, '自定义方案', decision === 'PENDING');
    } else if (item.customText !== undefined || !goal.options.some((option) => option.id === optionId)) {
      throw new WorkflowError(`技术目标「${goal.title}」的选项不属于当前候选方案`);
    }
    if (note) choice.note = note;
    return choice;
  });
  return { technicalRoutes };
}

/** 将用户原文作为单行纯文本写进 Markdown，不能让补充意见生成标题、链接或新的工件声明。 */
function literal(value) {
  return value.replace(/\r\n?|\n/gu, ' ⏎ ').replace(/[\\`*_{}\[\]()<>#!|~&]/gu, '\\$&');
}

/** 正文的末章仅展示所选方案和依据，取舍与成本来自同一份受摘要保护的候选。 */
function routeLine(goal, choice) {
  const selected = goal.options.find((option) => option.id === choice.optionId);
  const title = selected ? selected.title : '自定义方案';
  const method = selected ? selected.description : choice.customText || '待填写';
  const reason = !selected ? '用户指定实现' : selected.id === goal.recommendedId ? goal.recommendationReason
    : `${selected.advantages.join('、')}，需承担${selected.disadvantages.join('、')}`;
  const explanation = [
    `**${literal(goal.title)}**（${goal.id}）选择 **${literal(title)}**（${choice.optionId}）`,
    '实现方式为' + literal(method), '选择依据为' + literal(reason),
    ...(choice.note ? ['补充说明为' + literal(choice.note)] : []),
    goal.affectedSections.length ? '涉及' + goal.affectedSections.map(literal).join('、') : '仅影响取舍记录',
  ];
  return '- ' + explanation.join('。');
}

/** 明确区分更改取舍记录与更改实现。正文未覆盖的改选只能生成同步请求。 */
export function routesNeedingSync(plan, details) {
  return plan.bindings.flatMap(({ id, applied, sections }, index) => {
    const choice = details.technicalRoutes[index];
    if (choice.optionId === 'custom') return applied.optionId === 'custom' && choice.customText === applied.customText && sections.length ? [] : [id];
    return (sections.length || applied.optionId === 'custom') && applied.optionId !== choice.optionId ? [id] : [];
  });
}

/** 所见与所签为同一份预览；未批准时既不改文件也不把预选当成人工确认。 */
export function technicalRoutePreview(plan, ref, details) {
  const { body, eol, bom, goals } = plan;
  const block = ['## ' + DECISION_TITLE, '', ...goals.map((goal, index) => routeLine(goal, details.technicalRoutes[index]))].join(eol);
  const reviewText = body + eol + eol + block + eol;
  if (Buffer.byteLength(bom + reviewText) > MAX_BYTES) throw new WorkflowError('写入路线决定后技术方案超过 64 KiB，请精简正文或说明');
  const routePreviewRef = { path: ref.path, sha256: sha(bom + reviewText) };
  return { reviewText, routePreviewRef, routeSyncRequired: routesNeedingSync(plan, details), blockSha256: sha(block) };
}

/** 游戏、非游戏及阶段 4 回读共享冻结校验，不能仅凭一个 APPROVED 字段放行。 */
export function assertTechnicalRouteApproval(repo, record, text) {
  const ref = record.targetRef;
  const plan = readTechnicalRoutes(repo, ref, text);
  const registered = record.basis?.technicalRoutesRef;
  if (!plan && !registered && record.selectionDetails === undefined) return;
  if (!plan || record.decision !== 'APPROVED' || !isDeepStrictEqual(registered, plan.ref)) {
    throw new WorkflowError('技术路线尚未正式确认或候选定义已变化');
  }
  const details = normalizeRouteChoices(record.selectionDetails, { variant: { routePlan: plan }, decision: record.decision });
  // 自动同步的最终决定须可追溯至同一用户的实际选择。重新按目标 ID 排序，避免展示顺序影响核验。
  if (record.routeSelectionRef) {
    const original = readTargetJson(repo, record.routeSelectionRef, '原技术路线决定');
    if (original.decision !== 'ROUTES_SELECTED' || !original.routeSyncScope || original.targetRef.path !== ref.path
      || ['stage', 'kind', 'projectId', 'workItemId', 'stack', 'userMessageRef', 'decisionSource'].some((key) => original[key] !== record[key])
      || !isDeepStrictEqual(details, normalizeRouteChoices(original.selectionDetails, { variant: { routePlan: plan }, decision: 'APPROVED' }))) {
      throw new WorkflowError('同步后的技术方案与原技术路线决定不符');
    }
  }
  const preview = technicalRoutePreview(plan, ref, details);
  if (preview.routeSyncRequired.length || !isDeepStrictEqual(details, record.selectionDetails)
    || preview.routePreviewRef.sha256 !== ref.sha256 || preview.reviewText !== text.replace(/^\uFEFF/u, '')
    || !plan.previousBlock || plan.previousBlock !== preview.blockSha256) {
    throw new WorkflowError('技术路线决定与最终技术方案不一致，请在原卡复审');
  }
}
