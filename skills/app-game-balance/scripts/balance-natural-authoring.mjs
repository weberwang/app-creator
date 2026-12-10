import { evaluateBalance } from './balance-model.mjs';
import { inferBalanceDefaults } from './balance-gdd-defaults.mjs';

/** 中文数字与单位「点」分开处理，防止把单位吞进小数。 */
const DIGIT = '[零〇一二两三四五六七八九]';
const NUMBER = `(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百]+(?:点${DIGIT}+)?)`;
const FIELD = '[\\p{Script=Han}A-Za-z][\\p{Script=Han}A-Za-z0-9_]{0,19}';
const UNIT = '(?:金币|经验|体力|生命|点|秒|个|次|级|%)?';
const BOUND = 1_000_000_000;

/** 将明确数字转成有限值，不从无法解释的文字猜测。 */
function number(value) {
  if (/^\d+(?:\.\d+)?$/u.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const [integer, fraction] = value.split('点');
  let total = 0;
  let current = 0;
  for (const char of integer) {
    if (Object.hasOwn(digits, char)) current = digits[char];
    else {
      total += (current || 1) * (char === '百' ? 100 : 10);
      current = 0;
    }
  }
  if (!/[十百]/u.test(integer)) total = Number([...integer].map((char) => digits[char]).join(''));
  else total += current;
  if (fraction) total += Number(`0.${[...fraction].map((char) => digits[char]).join('')}`);
  return total;
}

/** 将数值与原句绑定，所有正则只接收程序构造的白名单。 */
function capture(source, pattern) {
  const match = source.match(pattern);
  if (!match) return undefined;
  const value = number(match[1]);
  return Number.isFinite(value) && value >= 0 && value <= BOUND ? value : undefined;
}

/** 所有公式变量共用命名空间，新建标识不遮盖节点输入或其他情景参数。 */
function nextId(model, prefix) {
  const names = new Set([model.axis.id, 'index', ...Object.keys(model.parameters),
    ...model.metrics.map(({ id }) => id), ...model.axis.points.flatMap((point) => Object.keys(point.inputs ?? {})),
    ...model.scenarios.flatMap((scenario) => Object.keys(scenario.parameters))]);
  let index = 1;
  while (names.has(`${prefix}${index}`)) index++;
  return `${prefix}${index}`;
}

/** 中文名称与现有曲线对齐，遇到非共享指标只创建新项。 */
function findMetric(model, label) {
  const exact = model.metrics.find((item) => item.strategy && item.label === label);
  if (exact) return exact;
  const aliases = [
    ['奖励', /^(?:通关|关卡)?奖励$/u],
    ['血量', /^(?:(?:敌人|敌方))?(?:血量|生命|生命值)$/u],
    ['经验', /^(?:获得|通关|关卡)?经验$/u],
    ['体力消耗', /^(?:体力消耗|消耗体力)$/u],
    ['敌人强度', /^(?:敌人|敌方)?强度$/u],
  ];
  const category = aliases.find(([, pattern]) => pattern.test(label))?.[0];
  if (!category) return undefined;
  return model.metrics.find((item) => item.strategy && (
    (category === '奖励' && /奖励/u.test(item.label))
    || (category === '血量' && /血量|生命/u.test(item.label))
    || (category === '经验' && /经验/u.test(item.label))
    || (category === '体力消耗' && /体力消耗/u.test(item.label))
    || (category === '敌人强度' && /敌人强度|敌方强度/u.test(item.label))
  ));
}

/** 原文末尾标识为单位的字样用于输出，避免变成名称的一部分。 */
function unit(value) {
  const match = value.match(/(?:金币|经验|体力|生命|秒|点|次|级|%)/u);
  return match?.[0] ?? '';
}

/** 将中文变量引用转换成已经登记的安全标识。 */
function operand(model, raw) {
  const label = raw.replace(/^[「『“]|[」』”]$/gu, '');
  const id = Object.keys(model.authoring.parameterLabels ?? {}).find((key) =>
    model.authoring.parameterLabels[key] === label && Object.hasOwn(model.parameters, key));
  if (id) return { code: id, value: model.parameters[id] };
  if (!new RegExp(`^${NUMBER}$`, 'u').test(raw)) return undefined;
  const value = number(raw);
  return Number.isFinite(value) && value >= 0 && value <= BOUND ? { code: String(value), value } : undefined;
}

/** 连续增长表达式仅包含明确的数值、已有变量与节点序号。 */
function curveRule(sentence, model) {
  const known = Object.entries(model.authoring.parameterLabels ?? {})
    .filter(([id, label]) => Object.hasOwn(model.parameters, id) && typeof label === 'string' && label)
    .map(([, label]) => label).sort((a, b) => b.length - a.length)
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  const term = [NUMBER, `[「『“]${FIELD}[」』”]`, ...known].join('|');
  const startMatch = sentence.match(new RegExp(`^(.{1,28}?)(?:从|起始(?:值)?(?:为|是)?|初始(?:值)?(?:为|是)?)\\s*(${term})\\s*(${UNIT})(?:开始|起步)?`, 'u'));
  if (!startMatch) return undefined;
  const label = startMatch[1].replace(/^(?:每关|每波|每天|每级|各关卡|每个关卡|新增|增加)/u, '').trim();
  if (!new RegExp(`^${FIELD}$`, 'u').test(label)) return undefined;
  const start = operand(model, startMatch[2]);
  if (!start) return undefined;
  const tail = sentence.slice(startMatch[0].length);
  const growth = '(?:每关|每波|每天|每日|每级|每次|逐关|逐波)(?:增长|增加|提升|上涨|提高)';
  const percent = capture(tail, new RegExp(`${growth}\\s*(${NUMBER})\\s*%`, 'u'));
  const stepMatch = tail.match(new RegExp(`${growth}\\s*(${term})`, 'u'));
  const step = stepMatch && operand(model, stepMatch[1]);
  const ceiling = capture(tail, new RegExp(`(?:最多|上限(?:为)?|最高)\\s*(${NUMBER})`, 'u'));
  const floor = capture(tail, new RegExp(`(?:最低|下限(?:为)?)\\s*(${NUMBER})`, 'u'));
  const end = capture(tail, new RegExp(`(?:最终|末尾|最后)(?:为|达到|是)?\\s*(${NUMBER})`, 'u'));
  if ((ceiling !== undefined && start.value > ceiling) || (floor !== undefined && start.value < floor)) return undefined;
  let expression;
  if (percent !== undefined) expression = `${start.code} * (1 + ${percent} / 100) ^ (index - 1)`;
  else if (step) expression = `${start.code} + ${step.code} * (index - 1)`;
  else if (end !== undefined) expression = { start: start.value, end };
  else return undefined;
  if (typeof expression === 'string' && ceiling !== undefined) expression = `min(${ceiling}, ${expression})`;
  if (typeof expression === 'string' && floor !== undefined) expression = `max(${floor}, ${expression})`;
  return { label, unit: unit(startMatch[3]), expression };
}

/** 从普通数值声明得到名称和值，显式变量与曲线分开生成。 */
function constantRule(sentence) {
  const match = sentence.match(new RegExp(`^(?:新增|设置|修改)?(?:变量)?[「『“]?(${FIELD})[」』”]?(?:的)?(?:初始值|初始|基础值|基础|数值|值)?(?:为|设为|等于|是|：|:)\\s*(${NUMBER})\\s*(${UNIT})$`, 'u'));
  if (!match) return undefined;
  return { label: match[1], value: number(match[2]), unit: unit(match[3]), variable: /变量/u.test(sentence) };
}

/** 仅给出字段名称时保留可编辑的新字段，数值仍标记为待核对。 */
function declaredField(sentence) {
  const matched = sentence.match(new RegExp(`^(?:新增|添加|增加)\\s*[「『“](${FIELD})[」』”]\\s*(?:作为)?\\s*(变量|字段|数值项)$`, 'u'));
  return matched && { label: matched[1], variable: matched[2] === '变量', value: 0, unit: '', assumed: true };
}

/** 根据用户明示的曲线规则更新对应指标，其他曲线与覆盖保持原样。 */
function setCurve(model, rule, source, defaults) {
  let metric = findMetric(model, rule.label);
  if (!metric) {
    metric = { id: nextId(model, 'metric'), label: rule.label, unit: rule.unit, min: 0 };
    model.metrics.push(metric);
  }
  const previous = metric.strategy;
  const overrides = previous?.overrides ? { overrides: previous.overrides } : {};
  if (typeof rule.expression === 'object') {
    const last = model.axis.points.length;
    metric.strategy = { kind: 'points', interpolation: 'linear',
      points: last === 1 ? [{ stage: 1, value: rule.expression.start }]
        : [{ stage: 1, value: rule.expression.start }, { stage: last, value: rule.expression.end }], ...overrides };
  } else metric.strategy = { kind: 'formula', expression: rule.expression, ...overrides };
  if (rule.unit) metric.unit = rule.unit;
  defaults.push({ field: metric.label, status: 'explicit', detail: '按描述生成可调节曲线。', source });
}

/** 用生成的变量标识保存中文名称，卡片可直接显示中文。 */
function setConstant(model, rule, source, defaults) {
  if (rule.variable) {
    model.authoring.parameterLabels ??= {};
    const id = Object.keys(model.authoring.parameterLabels).find((key) =>
      model.authoring.parameterLabels[key] === rule.label && Object.hasOwn(model.parameters, key))
      ?? nextId(model, 'parameter');
    model.parameters[id] = rule.value;
    model.authoring.parameterLabels[id] = rule.label;
  } else {
    let metric = findMetric(model, rule.label);
    if (!metric) {
      metric = { id: nextId(model, 'metric'), label: rule.label, unit: rule.unit, min: 0 };
      model.metrics.push(metric);
    }
    const overrides = metric.strategy?.overrides ? { overrides: metric.strategy.overrides } : {};
    metric.strategy = { kind: 'constant', value: rule.value, ...overrides };
    if (rule.unit) metric.unit = rule.unit;
  }
  defaults.push(rule.assumed
    ? { field: rule.label, status: 'placeholder', detail: '描述只有名称，暂用 0，请核对后调整。', source }
    : { field: rule.label, status: 'explicit', detail: `按描述设置为 ${rule.value}${rule.unit}。`, source });
}

/** 只添加具名情景并复制已有情景字段，不推断未描述的玩家行为。 */
function addScenario(model, sentence, defaults) {
  const match = sentence.match(/^(?:新增|添加|增加)[「『“]([^」』”\n]{1,50})[」』”](?:玩家)?(?:情景|场景)$/u);
  if (!match) return false;
  const label = match[1].trim();
  if (!label || model.scenarios.some((item) => item.label === label)) return Boolean(label);
  let index = model.scenarios.length + 1;
  while (model.scenarios.some(({ id }) => id === `scenario${index}`)) index++;
  const first = model.scenarios[0];
  model.scenarios.push({ id: `scenario${index}`, label,
    parameters: { ...first.parameters }, initial: { ...first.initial } });
  defaults.push({ field: label, status: 'placeholder', detail: '已新增情景，暂沿用第一种情景的参数与初始状态，需核对。', source: sentence });
  return true;
}

/** 轴范围调整保留已有节点及覆盖，避免隐式丢失策划单点。 */
function changeAxis(model, sentence, path, section, defaults) {
  const suggested = inferBalanceDefaults({ path, section, text: sentence });
  const evidence = suggested.defaults.find((entry) => entry.field === '横轴' && entry.status === 'explicit');
  if (!evidence) return false;
  const target = suggested.model.axis;
  const old = model.axis.points;
  const removed = new Set(old.slice(target.points.length).map(({ id }) => id));
  if (model.metrics.some(({ strategy }) => Object.keys(strategy?.overrides ?? {}).some((id) => removed.has(id)))) {
    defaults.push({ field: '横轴', status: 'placeholder', detail: '缩短横轴会移除已有单点覆盖，请先处理受影响节点。', source: sentence });
    return true;
  }
  if (target.id !== model.axis.id && old.some(({ inputs }) => Object.keys(inputs ?? {}).length)) {
    defaults.push({ field: '横轴', status: 'placeholder', detail: '改变横轴类型需要先核对节点输入和规则引用。', source: sentence });
    return true;
  }
  const used = new Set(old.map(({ id }) => id));
  const commonInputs = old[0].inputs;
  model.axis.points = target.points.map((point, index) => {
    if (old[index]) return { ...old[index], label: point.label, value: point.value };
    let id = point.id;
    let suffix = 1;
    while (used.has(id)) id = `${point.id}_${suffix++}`;
    used.add(id);
    return { ...point, id, ...(commonInputs && { inputs: Object.fromEntries(Object.keys(commonInputs).map((key) => [key, 0])) }) };
  });
  model.axis.label = target.label;
  model.axis.unit = target.unit;
  defaults.push({ field: '横轴', status: 'explicit', detail: `已按描述设置 ${target.points.length} 个${target.label}节点。`, source: sentence });
  return true;
}

/** 缺少设计公式时生成温和的可编辑基础曲线，并清楚标明假设。 */
function basicCurves(model, defaults) {
  for (const metric of model.metrics) {
    if (metric.strategy?.kind !== 'constant') continue;
    const evidence = defaults.find((entry) => entry.status === 'placeholder'
      && (entry.field === metric.label || (metric.id === 'reward' && /奖励/u.test(entry.field))
        || (metric.id === 'hp' && /血量|生命/u.test(entry.field))));
    if (!evidence) continue;
    let expression;
    let detail;
    if (/奖励|经验/u.test(metric.label)) {
      expression = '10 + 2 * (index - 1)';
      detail = '基础版先从 10 开始逐节点增加 2，数值和节奏需确认。';
    } else if (/生命|血量|强度|难度/u.test(metric.label)) {
      expression = '100 + 10 * (index - 1)';
      detail = '基础版先从 100 开始逐节点增加 10，数值和节奏需确认。';
    }
    if (!expression) continue;
    const original = metric.strategy;
    metric.strategy = { kind: 'formula', expression };
    try {
      evaluateBalance(model);
      Object.assign(evidence, { status: 'inferred', detail });
    } catch {
      metric.strategy = original;
    }
  }
}

/** 将 GDD 和补充描述合成为可校验草稿，不覆盖已有独立配置。 */
export function inferNaturalBalance({ path, section, text, description = '', model }) {
  if (typeof description !== 'string' || description.length > 8000) throw new Error('自然语言说明不能超过 8000 字');
  const seed = inferBalanceDefaults({ path, section, text });
  const next = model ? structuredClone(model) : seed.model;
  next.gdd = { path, section };
  const conventionalLabels = { baseDps: '基础每秒伤害', upgradeCost: '升级费用', upgradeDps: '升级伤害增量',
    initialGold: '初始金币', rewardStep: '奖励增量', hpStep: '血量增量', growth: '成长增量' };
  next.authoring = { ...(next.authoring ?? {}), description, parameterLabels: {
    ...Object.fromEntries(Object.entries(conventionalLabels).filter(([key]) => Object.hasOwn(next.parameters, key))),
    ...next.authoring?.parameterLabels,
  } };
  const defaults = model ? [] : seed.defaults;
  if (!model) {
    basicCurves(next, defaults);
    // 对 GDD 中明确写出的变化量优先使用原文规则，而不是基础版假设。
    for (const line of text.split(/[。！？；;\n]+/u).map((item) => item.trim()).filter(Boolean)) {
      const rule = curveRule(line.replace(/[，,]\s*/gu, '，'), next);
      if (rule) setCurve(next, rule, line, defaults);
    }
  }
  // 逗号常连接一个完整曲线规则，以句号和换行划分才能保留同一规则的上下文。
  const sentences = description.split(/[。！？；;\n]+/u).map((item) => item.trim()).filter(Boolean);
  const variableSentences = new Set();
  // 先解析变量声明，使曲线可以引用后文才说明初值的中文变量。
  for (const sentence of sentences) {
    const rule = constantRule(sentence) ?? declaredField(sentence);
    if (!rule?.variable) continue;
    setConstant(next, rule, sentence, defaults);
    variableSentences.add(sentence);
  }
  for (const sentence of sentences) {
    if (variableSentences.has(sentence)) continue;
    const normalized = sentence.replace(/[，,]\s*/gu, '，');
    if (changeAxis(next, normalized, path, section, defaults)) continue;
    const rule = curveRule(normalized, next);
    if (rule) {
      setCurve(next, rule, sentence, defaults);
      continue;
    }
    const constant = constantRule(normalized) ?? declaredField(normalized);
    if (constant) {
      setConstant(next, constant, sentence, defaults);
      continue;
    }
    if (addScenario(next, normalized, defaults)) continue;
    defaults.push({ field: '补充描述', status: 'placeholder',
      detail: '这句话尚未转换成数值，请补充起始值、变化方式或字段名称。', source: sentence });
  }
  if (!model && next.metrics.length > 1 && next.metrics[0].id === 'value'
    && next.metrics[0].label === '数值项' && next.metrics[0].strategy?.kind === 'constant') {
    next.metrics.shift();
    const placeholder = defaults.findIndex((entry) => entry.field === '数值项' && entry.status === 'placeholder');
    if (placeholder >= 0) defaults.splice(placeholder, 1);
  }
  evaluateBalance(next);
  return { model: next, defaults };
}
