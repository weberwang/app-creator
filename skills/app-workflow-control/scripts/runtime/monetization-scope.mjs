import { workshopMarkdownLabel, workshopMarkdownTables } from './app-workshop-markdown.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { WorkflowError } from './io.mjs';

/** 两类产品规格共用章节和表头，其他正文表格不参与盈利决定。 */
const chapter = '「首版范围与产品决定」';
const scopeColumns = ['版本与渠道', '本版模式', '免费或已购承诺'];
const formatColumns = ['版本与渠道', '形式', '处理状态', '选择依据与不打断的任务', '复核条件或对应模块'];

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
  if (!text || /^(?:[-—…./？?]+|无|暂无|待定|未定|待确认|待填写|待补充|不适用|暂缓|占位|TODO|TBD|N\/?A|<[^>]+>)[。.！!]?$/iu.test(text)) {
    throw new WorkflowError(`${location}实际为「${value || '空'}」，须填写${expected}`);
  }
}

/** 形式别名先归一，避免同一渠道用不同叫法声明两种状态。 */
function formatId(name, location) {
  requireDetail(name, location, '广告形式');
  if (name === '激励视频') return 'rewarded';
  if (name === '插页' || name === '插页广告') return 'interstitial';
  if (/^(?:横幅|Banner(?:\s*横幅)?)$/iu.test(name)) return 'banner';
  if (['purchase', 'paid-download', 'rewarded', 'interstitial'].includes(name.toLowerCase())) {
    throw new WorkflowError(`${location}与保留标识冲突，须使用标准形式中文名或其他自定义名称`);
  }
  return name;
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
  const enabled = decision === 'simulated' || decision === 'live';
  if (enabled && !entry.ads) throw new WorkflowError(`${location}为「${status}」，本渠道不含广告，不得启用`);
  requireDetail(reason, location, '选择依据与不打断的任务，不适用时说明原因');
  if (enabled) requireDetail(followUp, location, '启用形式的对应模块');
  if (decision === 'deferred') requireDetail(followUp, location, '暂缓后的复核条件（恢复条件）');
  entry.formats.set(id, decision);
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
    scope.set(channel, { ads, formats: new Map() });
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
  return scope;
}
