import { workshopMarkdownLabel, workshopMarkdownTables } from './app-workshop-markdown.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';

/** 两类产品规格共用章节和表头，其他正文表格不参与盈利决定。 */
const chapter = '「首版范围与产品决定」';
const scopeColumns = ['版本与渠道', '本版模式', '免费或已购承诺'];
const formatColumns = ['版本与渠道', '形式', '处理状态', '选择依据与不打断的任务', '复核条件或对应模块'];
/** 机会编号在渠道内稳定，供各模块逐条核对已采用的机会。 */
const opportunityColumns = ['版本与渠道', '机会编号', '用户场景', '额外价值', '形式', '处理决定', '负责模块', '取舍依据', '复核条件'];
/** 购买形式不参与广告形式表的启停评估。 */
const purchaseFormats = new Map([['内购', 'purchase'], ['付费下载', 'paid-download']]);
/** 机会决定与广告接入状态分别记录，同一形式可以评估多个场景。 */
const opportunityDecisions = new Map([['采用', 'adopted'], ['暂缓', 'deferred'], ['不适用', 'not-applicable']]);

/** 标准形式按展示顺序报告缺项，新增形式沿用项目原名。 */
const standardFormats = new Map([['rewarded', '激励视频'], ['interstitial', '插页'], ['banner', 'Banner 横幅']]);
/** 暂缓和不适用都算已评估，不能据此创建投放入口。 */
const decisions = new Map([
  ['本版模拟', 'simulated'], ['本版真实接入', 'live'], ['暂缓', 'deferred'], ['不适用', 'inapplicable'],
]);

/** 同一章节可分渠道列出表格，唯一性按版本与渠道及形式统一核对。 */
function rowsFor(tables, columns) {
  return tables.flatMap(([header, ...rows]) =>
    header.length === columns.length && header.every((name, index) => name === columns[index]) ? rows : []);
}

/** 只排除整格占位，承诺能否兑现及选择依据是否合理由产品审阅判断。 */
function requireDetail(value, location, expected) {
  const text = workshopMarkdownLabel(value).trim();
  if (!text || /^(?:[-—…./？?]+|无|暂无|待定|未定|待确认|待填写|待补充|不适用|暂缓|无合适机会|无盈利机会|无影响|占位|TODO|TBD|N\/?A|<[^>]+>)[。.！!]?$/iu.test(text)) {
    throw new WorkflowError(`${location}实际为「${value || '空'}」，须填写${expected}`);
  }
}

/** 形式别名先归一，避免同一渠道用不同叫法声明两种状态。 */
function formatId(name, location, expected = '广告形式') {
  requireDetail(name, location, expected);
  if (name === '激励视频') return 'rewarded';
  if (name === '插页' || name === '插页广告') return 'interstitial';
  if (/^(?:横幅|Banner(?:\s*横幅)?)$/iu.test(name)) return 'banner';
  if (purchaseFormats.has(name) || ['purchase', 'paid-download', 'rewarded', 'interstitial'].includes(name.toLowerCase())) {
    throw new WorkflowError(`${location}与保留标识冲突，须使用标准形式中文名或其他自定义名称`);
  }
  return name;
}

/** 模拟和真实接入均需有明确的负责模块和采用机会。 */
function enabledAd(status) {
  return status === 'simulated' || status === 'live';
}

/** 逐行绑定对应渠道，避免另一渠道的启用结论或复核条件被借用。 */
function recordFormat(scope, [channel, name, status, reason, followUp]) {
  const entry = scope.get(channel);
  const location = `${chapter}版本与渠道「${channel || '空'}」形式「${name || '空'}」`;
  if (!entry) {
    throw new WorkflowError(`${location}未列入范围表，版本与渠道须为 ${[...scope.keys()].join('、')}`);
  }
  const id = formatId(name, location);
  if (entry.formats.has(id)) throw new WorkflowError(`${location}重复，每种形式只填一行`);
  const decision = decisions.get(status);
  if (!decision) {
    throw new WorkflowError(`${location}处理状态为「${status || '空'}」，须选 ${[...decisions.keys()].join('、')}`);
  }
  const enabled = enabledAd(decision);
  if (enabled && !entry.ads) throw new WorkflowError(`${location}为「${status}」，本渠道不含广告，不得启用`);
  requireDetail(reason, location, '选择依据与不打断的任务，不适用时说明原因');
  if (enabled) requireDetail(followUp, location, '启用形式的对应模块');
  if (decision === 'deferred') requireDetail(followUp, location, '暂缓后的复核条件（恢复条件）');
  entry.formats.set(id, decision);
}

/** 已采用的购买须符合签署模式，广告须在同一渠道明确启用。 */
function assertAdoption(entry, option, name, format, location) {
  if (option.id === 'none') throw new WorkflowError(`${location}本版暂无商业化，不得采用盈利机会`);
  if (purchaseFormats.has(name)) {
    const mode = format === 'purchase' ? 'iap' : 'paid-download';
    if (option.id !== mode && option.id !== 'hybrid') {
      throw new WorkflowError(`${location}采用「${name}」与本版模式「${option.label}」冲突`);
    }
  } else if (!entry.ads || !enabledAd(entry.formats.get(format))) {
    throw new WorkflowError(`${location}「${name}」未在本渠道启用，只有本版模拟或本版真实接入的广告形式可采用`);
  }
}

/** 不适用也必须交代所评估的场景和取舍依据，避免为满足清单而虚构额外权益。 */
function recordOpportunity(scope, option, [channel, id, scenario, value, name, status, owner, reason, reviewWhen]) {
  const entry = scope.get(channel);
  const location = `${chapter}版本与渠道「${channel || '空'}」盈利机会「${id || '空'}」`;
  if (!entry) throw new WorkflowError(`${location}未列入范围表，版本与渠道须为 ${[...scope.keys()].join('、')}`);
  requireDetail(id, location, '机会编号');
  if (entry.opportunities.has(id)) throw new WorkflowError(`${location}重复，同一渠道的机会编号须唯一`);
  const decision = opportunityDecisions.get(status);
  if (!decision) throw new WorkflowError(`${location}处理决定为「${status || '空'}」，须选 ${[...opportunityDecisions.keys()].join('、')}`);
  requireDetail(scenario, location, '用户场景');
  requireDetail(reason, location, '取舍依据');
  if (decision !== 'not-applicable') requireDetail(value, location, '额外价值');
  if (decision === 'deferred') requireDetail(reviewWhen, location, '暂缓后的复核条件');
  const format = purchaseFormats.get(name) ?? formatId(name, location, '广告形式原名、内购或付费下载');
  if (decision === 'adopted') {
    assertAdoption(entry, option, name, format, location);
    // 此时模块尚未建档。保留视觉 objectId 或非视觉 workItemId 原文，进入模块后再核对归属。
    requireDetail(owner, location, '负责模块的稳定标识（视觉 objectId 或非视觉 workItemId）');
  } else if (!purchaseFormats.has(name) && !standardFormats.has(format) && !entry.formats.has(format)) {
    throw new WorkflowError(`${location}「${name}」须使用本渠道广告形式原名、内购或付费下载`);
  }
  entry.opportunities.set(id, { id, scenario, value, format, decision, owner, reason, reviewWhen });
}

/** 每个商业化渠道独立评估，只有已启用的广告形式需要覆盖到采用行。 */
function checkOpportunities(scope, option, tables) {
  for (const row of rowsFor(tables, opportunityColumns)) recordOpportunity(scope, option, row);
  const missing = [];
  for (const [channel, { formats, opportunities }] of scope) {
    if (option.id !== 'none' && !opportunities.size) {
      missing.push(`版本与渠道「${channel}」缺少盈利机会评估，没有合适机会时写明不适用及依据`);
    }
    const adopted = new Set([...opportunities.values()].filter(row => row.decision === 'adopted').map(row => row.format));
    for (const [format, status] of formats) {
      if (enabledAd(status) && !adopted.has(format)) {
        missing.push(`版本与渠道「${channel}」已启用的「${standardFormats.get(format) ?? format}」缺少采用的盈利机会`);
      }
    }
  }
  if (missing.length) throw new WorkflowError(`${chapter}${missing.join('；')}。请按表头 ${opportunityColumns.join(' | ')} 填写`);
}

/** 未签署时保留未决范围，不能从提案、示例或备注中推断用户允许广告。 */
export function readMonetizationScope(section, selectedId) {
  const option = STAGE2_MONETIZATION_OPTIONS.find(({ id }) => id === selectedId);
  if (!option) return undefined;
  const tables = workshopMarkdownTables(section);
  const scope = new Map();
  const modes = new Set([option.label]);
  if (selectedId === 'iap') modes.add('内购或订阅');
  if (selectedId === 'hybrid') modes.add('混合（不含广告）');
  for (const [channel, mode, promise] of rowsFor(tables, scopeColumns)) {
    requireDetail(channel, chapter, '版本与渠道');
    const location = `${chapter}版本与渠道「${channel}」`;
    if (scope.has(channel)) throw new WorkflowError(`${location}重复，每个版本与渠道只填一行`);
    if (!modes.has(mode)) {
      throw new WorkflowError(`${location}本版模式为「${mode || '空'}」，须与已签署选项一致，填写 ${[...modes].join(' 或 ')}`);
    }
    requireDetail(promise, location, '免费或已购承诺');
    const ads = selectedId === 'ads' || (selectedId === 'hybrid' && mode !== '混合（不含广告）');
    // 增量逐渠道继承模式与承诺。混合模式下仍用 ads 区分承诺无广告的已购渠道。
    scope.set(channel, { mode: selectedId, promise, ads, formats: new Map(), opportunities: new Map() });
  }
  if (!scope.size) {
    throw new WorkflowError(`${chapter}未读到盈利范围，须按表头 ${scopeColumns.join(' | ')} 填写至少一行`);
  }
  for (const row of rowsFor(tables, formatColumns)) recordFormat(scope, row);

  // 集中报告各渠道的完整缺项，停用且已说明原因的形式不必再补投放点位。
  const missing = [];
  for (const [channel, { ads, formats }] of scope) {
    if (!ads) continue;
    const names = [...standardFormats].filter(([id]) => !formats.has(id)).map(([, name]) => name);
    if (names.length) missing.push(`版本与渠道「${channel}」缺少${names.join('、')}评估`);
  }
  if (missing.length) {
    throw new WorkflowError(`${chapter}${missing.join('；')}。请按表头 ${formatColumns.join(' | ')} 逐项补齐`);
  }
  checkOpportunities(scope, option, tables);
  return scope;
}
