import { evaluateBalance } from './balance-model.mjs';

/** 转换 GDD 常用的阿拉伯数字和简体中文数字。 */
function parseNumber(value) {
  if (/^\d+(?:\.\d+)?$/u.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const parts = value.split('点');
  if (parts.length > 2 || !parts[0]) return NaN;
  let total = 0;
  let current = 0;
  for (const char of parts[0]) {
    if (Object.hasOwn(digits, char)) current = digits[char];
    else if (char === '十' || char === '百') {
      total += (current || 1) * (char === '十' ? 10 : 100);
      current = 0;
    } else return NaN;
  }
  total = /[十百]/u.test(parts[0]) ? total + current : Number([...parts[0]].map((char) => digits[char]).join(''));
  if (parts[1]) {
    if ([...parts[1]].some((char) => !Object.hasOwn(digits, char))) return NaN;
    total += Number(`0.${[...parts[1]].map((char) => digits[char]).join('')}`);
  }
  return total;
}

/** 数值模式将单位「点」与中文小数点区分开。 */
const CHINESE_DIGIT = '[零〇一二两三四五六七八九]';
const NUMBER = `(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百]+(?:点${CHINESE_DIGIT}+)?)`;

/** 数值证据使用原始句子，方便策划在界面中核对。 */
function sentences(text) {
  return text.split(/[。！？\n]+/u).map((part) => part.trim()).filter(Boolean);
}

/** 仅从匹配的完整句子读取上下文明确的数值。 */
function findNumber(lines, pattern) {
  for (const line of lines) {
    const match = line.match(pattern);
    if (!match) continue;
    const value = parseNumber(match[1]);
    if (Number.isFinite(value) && value >= 0 && value <= 1_000_000_000) return { value, source: line };
  }
}

/** 根据明确的持续数量选择横轴，避免把首领所在关卡当成总关卡数。 */
function inferAxis(lines, defaults) {
  const context = lines.join(' ');
  const axes = [
    { id: 'stage', label: '关卡', unit: '关', pattern: new RegExp(`(?:共|总共|一共|依次挑战|包含|设计|设有|挑战)\\s*(${NUMBER})\\s*(?:个|个不同的)?\\s*(?:关卡|关)`, 'u') },
    { id: 'wave', label: '波次', unit: '波', pattern: new RegExp(`(?:共|总共|一共|包含|持续|抵御|挑战)\\s*(${NUMBER})\\s*(?:个|轮|次)?\\s*(?:波次|波)`, 'u') },
    { id: 'level', label: '等级', unit: '级', pattern: new RegExp(`(?:共|总共|一共|最高|达到|上限(?:为)?|包含)\\s*(${NUMBER})\\s*(?:个)?\\s*(?:等级|级)`, 'u') },
    { id: 'day', label: /远征/u.test(context) ? '远征日' : '日程', unit: '日',
      pattern: new RegExp(`(?:连续|持续|共|总共|一共|为期)(?:进行)?\\s*(${NUMBER})\\s*(?:个)?\\s*(?:天|日)`, 'u') },
  ];
  for (const item of axes) {
    const count = findNumber(lines, item.pattern);
    if (!count || !Number.isInteger(count.value) || count.value < 1 || count.value > 500) continue;
    defaults.push({ field: '横轴', status: 'explicit', detail: `按原文建立 ${count.value} 个${item.label}节点。`, source: count.source });
    return { ...item, count: count.value };
  }
  const found = axes.find((item) => new RegExp(item.id === 'stage' ? '关卡' : item.id === 'wave' ? '波次' : item.id === 'level' ? '等级' : '每日|每天|天数|远征日', 'u').test(context));
  const axis = found ?? { id: 'progress', label: '进度', unit: '' };
  defaults.push({ field: '横轴', status: 'placeholder', detail: `未识别明确范围，暂用 2 个${axis.label}节点，需确认。` });
  return { ...axis, count: 2 };
}

/** 构建带一致输入的横轴节点。 */
function makeAxis(axis, bossIndexes) {
  return { id: axis.id, label: axis.label, unit: axis.unit, points: Array.from({ length: axis.count }, (_, offset) => ({
    id: `${axis.id}-${String(offset + 1).padStart(2, '0')}`,
    label: `第 ${offset + 1} ${axis.unit || '项'}`,
    value: offset + 1,
    ...(bossIndexes ? { inputs: { boss: Number(bossIndexes.has(offset + 1)) } } : {}),
  })) };
}

/** 只识别与「首领」直接相连的关卡列表，排除同句中的教学或其他关卡。 */
function bossStages(lines, axis, defaults) {
  if (axis.id !== 'stage') return null;
  const positions = new Set();
  const evidence = [];
  const stage = `第\\s*${NUMBER}\\s*关`;
  const stages = `${stage}(?:\\s*(?:、|和|与|及|，|,)\\s*${stage})*`;
  const membership = new RegExp(`(${stages})\\s*(?:是|为|设为)\\s*(?:首领|boss)|(?:首领|boss)(?:关卡)?\\s*(?:为|是|：|:)\\s*(${stages})`, 'giu');
  const pattern = new RegExp(`第\\s*(${NUMBER})\\s*关`, 'gu');
  for (const line of lines) {
    for (const clause of line.matchAll(membership)) {
      for (const match of (clause[1] ?? clause[2]).matchAll(pattern)) {
        const value = parseNumber(match[1]);
        if (Number.isInteger(value) && value >= 1 && value <= axis.count) positions.add(value);
      }
      evidence.push(clause[0]);
    }
  }
  if (!positions.size) return null;
  defaults.push({ field: '首领节点', status: 'explicit', detail: `已标记第 ${[...positions].join('、')} 关。`,
    source: evidence.join('；') });
  return positions;
}

/** 从章节中的中文引号提取明确列举的情景名称。 */
function scenarioNames(lines, defaults) {
  for (const line of lines) {
    if (!/情景|场景|玩家类型|玩家分层/u.test(line)) continue;
    const labels = [...line.matchAll(/[「“《]([^」”》\n]{1,50})[」”》]/gu)].map((match) => match[1].trim()).filter(Boolean);
    if (labels.length && labels.length <= 16 && new Set(labels).size === labels.length) {
      defaults.push({ field: '玩家情景', status: 'explicit', detail: `已提取 ${labels.length} 个情景名称。`, source: line });
      return labels;
    }
  }
  defaults.push({ field: '玩家情景', status: 'placeholder', detail: '未明确列出情景，暂用一个默认玩家情景，需确认。' });
  return ['默认玩家'];
}

/** 给特定参数填入有句子支持的数值，缺失值必须标记。 */
function setParameter(parameters, defaults, field, id, found, fallback) {
  parameters[id] = found?.value ?? fallback;
  defaults.push(found
    ? { field, status: 'explicit', detail: `提取数值 ${found.value}。`, source: found.source }
    : { field, status: 'placeholder', detail: `原文未给出明确数值，暂用 ${fallback}，需确认。` });
}

/** 常量依据显式值填写，变化规则由策划检查后配置。 */
function sharedConstant(defaults, { id, label, unit, min = 0 }, found, fallback) {
  const explicit = found && found.value >= min;
  const value = explicit ? found.value : fallback;
  const decimals = String(value).split('.')[1]?.length ?? 0;
  defaults.push(explicit
    ? { field: label, status: 'explicit', detail: `提取数值 ${value}，先用常量预览。`, source: found.source }
    : { field: label, status: 'placeholder', detail: `未给出可用的明确数值，暂用 ${fallback}，需确认。` });
  return { id, label, unit, min, ...(decimals && { precision: Math.min(6, decimals) }),
    strategy: { kind: 'constant', value } };
}

/** 当章节明确描述战斗、购买、结算和时间关系时创建可复算的战斗指标。 */
function battleModel(lines, axis, labels, boss, defaults) {
  const text = lines.join(' ');
  if (axis.id !== 'stage' || !/奖励/u.test(text) || !/伤害/u.test(text) || !/金币/u.test(text)
    || !/升级/u.test(text) || !/生命|血量/u.test(text) || !/击杀时间/u.test(text)) return null;
  const parameters = {};
  setParameter(parameters, defaults, '基础每秒伤害', 'baseDps',
    findNumber(lines, new RegExp(`基础伤害(?:为|是|：|:)\\s*(?:每秒\\s*)?(${NUMBER})`, 'u')), 1);
  setParameter(parameters, defaults, '升级价格', 'upgradeCost',
    findNumber(lines, new RegExp(`升级(?:需要|花费|消耗|价格(?:为)?)\\s*(${NUMBER})\\s*(?:金币)`, 'u')), 0);
  setParameter(parameters, defaults, '升级伤害增量', 'upgradeDps',
    findNumber(lines, new RegExp(`(?:额外提供|增加|提升)\\s*(?:每秒\\s*)?(${NUMBER})\\s*(?:点)?伤害`, 'u')), 0);
  if (parameters.baseDps <= 0) {
    parameters.baseDps = 1;
    defaults.push({ field: '基础每秒伤害', status: 'placeholder', detail: '基础伤害必须大于零才能计算击杀时间，暂用 1，需确认。' });
  }
  const metrics = [
    sharedConstant(defaults, { id: 'reward', label: '关卡奖励', unit: '金币' },
      findNumber(lines, new RegExp(`(?:关卡奖励|通关奖励)(?:初始值|为|是|：|:|=|\\s)+(${NUMBER})\\s*(?:枚|点)?金币`, 'u')), 0),
    sharedConstant(defaults, { id: 'hp', label: '敌人血量', unit: '生命', min: 1 },
      findNumber(lines, new RegExp(`(?:敌人|敌方)(?:生命值|生命|血量)(?:初始值|为|是|：|:|=|\\s)+(${NUMBER})`, 'u')), 1),
  ];
  const hasPurchase = /进关前/u.test(text) && /购买一(?:次|个)/u.test(text)
    && /(?:挑战结束后|通关后|结算时).{0,12}(?:到账|获得|发放)|结算(?:金币|余额|奖励)/u.test(text);
  const semanticLabels = labels.includes('有钱即买') && labels.includes('不购买')
    && labels.every((label) => label === '有钱即买' || label === '不购买');
  let scenarios = labels.map((label, index) => ({ id: `scenario${index + 1}`, label, parameters: {}, initial: {} }));
  if (hasPurchase && semanticLabels) {
    metrics.push(
      { id: 'balanceBefore', label: '进关金币', unit: '金币', min: 0, expression: 'prev_balanceAfter' },
      { id: 'upgraded', label: '已升级', unit: '', min: 0, max: 1, expression: 'max(prev_upgraded, canBuy * gte(balanceBefore, upgradeCost))' },
      { id: 'spent', label: '升级花费', unit: '金币', min: 0, expression: '(upgraded - prev_upgraded) * upgradeCost' },
      { id: 'balanceAfter', label: '结算金币', unit: '金币', min: 0, expression: 'balanceBefore - spent + reward' },
      { id: 'dps', label: '每秒伤害', unit: '伤害/秒', min: 0, precision: 6,
        expression: 'baseDps + upgraded * upgradeDps' },
    );
    scenarios = labels.map((label, index) => ({ id: `scenario${index + 1}`, label,
      parameters: { canBuy: Number(label === '有钱即买') }, initial: { balanceAfter: 0, upgraded: 0 } }));
    defaults.push({ field: '情景初始状态', status: 'placeholder', detail: '初始金币和升级状态未明确，暂均用 0，需确认。' });
    defaults.push({ field: '购买及金币结算', status: 'inferred', detail: '按进关购买、通关后结算奖励构造状态转移，需核对失败和重试规则。',
      source: lines.find((line) => /进关前/u.test(line)) });
  }
  if (/生命除以每秒伤害|血量除以每秒伤害/u.test(text) && hasPurchase && semanticLabels) {
    metrics.push({ id: 'killSeconds', label: '首领击杀时间', unit: '秒', min: 0, precision: 6,
      expression: 'hp / dps', ...(boss ? { visibleWhen: 'boss' } : {}) });
    defaults.push({ field: '击杀时间', status: 'explicit', detail: '按原文使用生命除以每秒伤害。',
      source: lines.find((line) => /生命除以每秒伤害|血量除以每秒伤害/u.test(line)) });
  }
  return { parameters, metrics, scenarios };
}

/** 根据远征章节的体力与经验规则建立指标，缺少的具体值保留为占位。 */
function expeditionModel(lines, axis, labels, defaults) {
  const text = lines.join(' ');
  if (axis.id !== 'day' || !/体力/u.test(text) || !/经验/u.test(text)) return null;
  const metrics = [];
  if (/体力消耗|消耗[^。]{0,16}体力/u.test(text)) {
    metrics.push(sharedConstant(defaults, { id: 'energyCost', label: '体力消耗', unit: '体力' },
      findNumber(lines, new RegExp(`(?:体力消耗|消耗体力)(?:为|是|：|:|=|\\s)*(${NUMBER})`, 'u'))
        ?? findNumber(lines, new RegExp(`消耗\\s*(${NUMBER})\\s*(?:点)?体力`, 'u')), 0));
  }
  if (/获得经验|获得.*经验|经验.*获得/u.test(text)) {
    metrics.push(sharedConstant(defaults, { id: 'experience', label: '获得经验', unit: '经验' },
      findNumber(lines, new RegExp(`(?:获得经验(?:为|是|：|:|=|\\s)*|获得\\s*)(${NUMBER})(?=\\s*(?:点)?经验|[,，；;。]|$)`, 'u')), 0));
  }
  const hasCost = metrics.some(({ id }) => id === 'energyCost');
  const hasExperience = metrics.some(({ id }) => id === 'experience');
  if (!metrics.length) return null;
  const scenarioParameters = new Map(labels.map((label) => [label, {}]));
  const initial = {};
  if (hasCost && /体力剩余|剩余体力/u.test(text)) {
    metrics.push({ id: 'energyRemaining', label: '当日剩余体力', unit: '体力', min: 0, expression: 'max(0, dailyEnergy - energyCost)' });
    // 按情景标题匹配明确额度，公共额度只用于没有单独声明的情景。
    const common = findNumber(lines.filter((line) => !labels.some((label) => line.includes(label))),
      new RegExp(`每日(?:初始)?体力(?:额度|上限)?(?:为|是|：|:|=|\\s)+(${NUMBER})`, 'u'));
    for (const [label, parameters] of scenarioParameters) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      const own = findNumber(lines, new RegExp(`${escaped}[」”》]?(?:的)?(?:情景)?(?:每日|每天)(?:初始)?体力(?:额度|上限)?(?:为|是|：|:|=|\\s)*(${NUMBER})`, 'u'));
      setParameter(parameters, defaults, `${label}每日体力`, 'dailyEnergy', own ?? common, 0);
    }
    defaults.push({ field: '体力剩余公式', status: 'inferred', detail: '按每日额度减体力消耗、最低为零估算，需确认。',
      source: lines.find((line) => /体力剩余|剩余体力/u.test(line)) });
  }
  if (hasExperience && /经验.{0,8}(?:累计|累积)|(?:累计|累积).{0,8}经验/u.test(text)) {
    metrics.push({ id: 'totalExperience', label: '累计经验', unit: '经验', min: 0, expression: 'prev_totalExperience + experience' });
    setParameter(initial, defaults, '初始经验', 'totalExperience',
      findNumber(lines, new RegExp(`初始经验(?:为|是|：|:|=|\\s)+(${NUMBER})`, 'u')), 0);
    defaults.push({ field: '累计经验公式', status: 'inferred', detail: '按前日累计经验加当日获得经验推断。',
      source: lines.find((line) => /经验.{0,8}(?:累计|累积)|(?:累计|累积).{0,8}经验/u.test(line)) });
  }
  return { parameters: {}, metrics, scenarios: labels.map((label, index) => ({
    id: `scenario${index + 1}`, label, parameters: scenarioParameters.get(label), initial: { ...initial },
  })) };
}

/** 提取常见数值项的明确常量，无法明确匹配时以待确认空白策略提供编辑入口。 */
function genericModel(lines, labels, defaults) {
  const definitions = [
    { id: 'reward', label: '奖励', unit: '', pattern: /奖励/u },
    { id: 'hp', label: '生命值', unit: '生命', pattern: /生命值|血量/u },
    { id: 'energy', label: '体力', unit: '体力', pattern: /体力/u },
    { id: 'experience', label: '经验', unit: '经验', pattern: /经验/u },
    { id: 'attack', label: '攻击力', unit: '', pattern: /攻击力/u },
    { id: 'defense', label: '防御力', unit: '', pattern: /防御力/u },
  ];
  const metrics = [];
  for (const item of definitions) {
    const source = lines.find((line) => item.pattern.test(line));
    if (!source) continue;
    const found = source.match(new RegExp(`(?:${item.pattern.source})(?:初始值|初始|基础|为|是|：|:|=|\\s){1,5}(${NUMBER})(金币|点|体力|经验)?`, 'u'));
    const value = found ? parseNumber(found[1]) : NaN;
    const explicit = Number.isFinite(value) && value >= 0 && value <= 1_000_000_000;
    metrics.push({ id: item.id, label: item.label, unit: found?.[2] ?? item.unit, min: 0,
      strategy: { kind: 'constant', value: explicit ? value : 0 } });
    defaults.push(explicit
      ? { field: item.label, status: 'explicit', detail: `提取初始值 ${value}，变化规则需确认。`, source }
      : { field: item.label, status: 'placeholder', detail: '原文未给出可确定的常量，暂用 0，需确认。', source });
  }
  if (!metrics.length) {
    metrics.push({ id: 'value', label: '数值项', unit: '', strategy: { kind: 'constant', value: 0 } });
    defaults.push({ field: '数值项', status: 'placeholder', detail: '未识别到明确的数值项，暂用 0，需填写。' });
  }
  return { parameters: {}, metrics, scenarios: labels.map((label, index) => ({
    id: `scenario${index + 1}`, label, parameters: {}, initial: {},
  })) };
}

/** 从实际 GDD 章节提取模型与逐项依据，未给出的规则保留可编辑占位。 */
export function inferBalanceDefaults({ path, section, text }) {
  if (typeof path !== 'string' || !path.trim() || typeof section !== 'string' || !section.trim()
    || typeof text !== 'string' || !text.trim()) throw new Error('推断默认值需要 GDD 路径、章节和正文');
  const defaults = [];
  const lines = sentences(text);
  const axis = inferAxis(lines, defaults);
  const labels = scenarioNames(lines, defaults);
  const boss = bossStages(lines, axis, defaults);
  const countDefaults = defaults.length;
  const body = battleModel(lines, axis, labels, boss, defaults)
    ?? expeditionModel(lines, axis, labels, defaults)
    ?? genericModel(lines, labels, defaults);
  const model = { version: 2, gdd: { path, section }, axis: makeAxis(axis, boss), ...body };
  try {
    evaluateBalance(model);
    return { model, defaults };
  } catch {
    // 明示值可能超出推断公式的可计算范围，保留可用的横轴和情景供人工配置。
    defaults.length = countDefaults;
    defaults.push({ field: '派生公式', status: 'placeholder', detail: '推断结果未通过数值校验，需填写计算规则。' });
    return { model: { ...model, ...genericModel(lines, labels, defaults) }, defaults };
  }
}
