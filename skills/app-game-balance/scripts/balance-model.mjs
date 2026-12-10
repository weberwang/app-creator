import { evaluateFormula } from './balance-formula.mjs';

/** 全局限制约束公式运算、展开配置和浏览器预览的最大规模。 */
const MAX_VALUE = 1_000_000_000;
const MAX_POINTS = 500;
const MAX_METRICS = 64;
const MAX_SCENARIOS = 16;
const MAX_SCENARIO_VALUES = 60_000;
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor', 'index',
  'min', 'max', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'eq', 'lt', 'lte', 'gt', 'gte', 'choose']);
for (const key of Object.getOwnPropertyNames(Object.prototype)) FORBIDDEN.add(key);

/** 拒绝空值和数组，所有业务集合使用显式对象。 */
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}必须是对象`);
  return value;
}

/** 限制数值范围，保证序列化和后续公式使用有限数值。 */
function number(value, label, min = -MAX_VALUE, max = MAX_VALUE) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label}数值无效`);
  }
  return value;
}

/** 标识符同时作为公式变量与对象键，保留内部累计变量前缀。 */
function name(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(value)
    || FORBIDDEN.has(value) || value.startsWith('prev_')) throw new Error(`${label}标识无效：${value}`);
  return value;
}

/** 横轴节点和情景标识可包含连字符，不作为公式变量。 */
function identity(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)
    || Object.hasOwn(Object.prototype, value) || value === 'prototype') throw new Error(`${label}标识无效：${value}`);
  return value;
}

/** 标签用于卡片与导出元数据，避免静默展示无名称项目。 */
function label(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\u0000-\u001f]/u.test(value)) {
    throw new Error(`${field}无效`);
  }
}

/** 检查变量映射并返回确定的键集合。 */
function numericMap(value, field) {
  object(value, field);
  const entries = Object.entries(value);
  if (entries.length > 100) throw new Error(`${field}不能超过 100 项`);
  for (const [key, value] of entries) {
    name(key, field);
    number(value, `${field} ${key}`);
  }
  return entries.map(([key]) => key).sort();
}

/** 校验各节点或情景使用同一组输入，避免部分位置才暴露未定义变量。 */
function sameKeys(expected, actual, field) {
  if (expected.length !== actual.length || expected.some((key, index) => key !== actual[index])) {
    throw new Error(`${field}的字段必须一致`);
  }
}

/** 把不同来源的变量注册到同一命名空间，避免隐式遮盖。 */
function register(names, values, field) {
  for (const key of values) {
    if (names.has(key)) throw new Error(`公式变量重复：${key}（${field}）`);
    names.add(key);
  }
}

/** 为指标定义统一的上下限和小数精度。 */
function metricBounds(metric) {
  const min = metric.min === undefined ? -MAX_VALUE : number(metric.min, `${metric.id} 下限`);
  const max = metric.max === undefined ? MAX_VALUE : number(metric.max, `${metric.id} 上限`);
  const precision = metric.precision ?? 0;
  if (min > max || !Number.isInteger(precision) || precision < 0 || precision > 6) {
    throw new Error(`${metric.id} 的范围或精度无效`);
  }
  return { min, max, precision };
}

/** 结果统一舍入并检查区间，避免负零影响配置对比。 */
function roundValue(raw, metric, context) {
  number(raw, context);
  const { min, max, precision } = metricBounds(metric);
  const factor = 10 ** precision;
  const result = Math.round(raw * factor) / factor || 0;
  return number(result, context, min, max);
}

/** 控制公式上下文，便于定位节点、情景及指标错误。 */
function formula(expression, variables, context) {
  try {
    return evaluateFormula(expression, variables);
  } catch (error) {
    throw new Error(`${context}公式无效：${error.message}`, { cause: error });
  }
}

/** 校验策略与完整连续分段，索引从 1 起并保持原关键点语义。 */
function validateStrategy(strategy, count, ids, nested = false) {
  object(strategy, '曲线策略');
  if (nested && strategy.overrides !== undefined) throw new Error('分段内不能设置单点覆盖');
  if (strategy.overrides !== undefined) {
    object(strategy.overrides, '单点覆盖');
    for (const [id, value] of Object.entries(strategy.overrides)) {
      if (!ids.has(id)) throw new Error(`覆盖引用未知节点：${id}`);
      number(value, `节点 ${id} 覆盖值`);
    }
  }
  if (strategy.kind === 'constant') number(strategy.value, '常量');
  else if (strategy.kind === 'formula') {
    if (typeof strategy.expression !== 'string' || !strategy.expression.trim()) throw new Error('公式不能为空');
  } else if (strategy.kind === 'points') {
    if (!['linear', 'step'].includes(strategy.interpolation) || !Array.isArray(strategy.points)
      || !strategy.points.length || strategy.points.length > count) throw new Error('关键点或插值方式无效');
    let previous = 0;
    for (const point of strategy.points) {
      object(point, '关键点');
      if (!Number.isInteger(point.stage) || point.stage <= previous || point.stage > count) {
        throw new Error('关键点必须按节点严格递增');
      }
      number(point.value, '关键点数值');
      previous = point.stage;
    }
  } else if (strategy.kind === 'segments' && !nested) {
    if (!Array.isArray(strategy.segments) || !strategy.segments.length || strategy.segments.length > count) {
      throw new Error('分段不能为空');
    }
    let next = 1;
    for (const segment of strategy.segments) {
      object(segment, '分段');
      if (!Number.isInteger(segment.from) || !Number.isInteger(segment.to)
        || segment.from !== next || segment.to < segment.from || segment.to > count) {
        throw new Error('分段必须按顺序完整覆盖节点且不能重叠');
      }
      validateStrategy(segment.strategy, count, ids, true);
      next = segment.to + 1;
    }
    if (next !== count + 1) throw new Error('分段必须覆盖全部节点');
  } else throw new Error('不支持的曲线策略');
}

/** 关键点外保持最近端值，内部依据插值配置计算。 */
function pointValue(strategy, index) {
  const points = strategy.points;
  if (index <= points[0].stage) return points[0].value;
  for (let i = 1; i < points.length; i++) {
    const left = points[i - 1];
    const right = points[i];
    if (index <= right.stage) {
      if (strategy.interpolation === 'step') return index === right.stage ? right.value : left.value;
      return left.value + (right.value - left.value) * (index - left.stage) / (right.stage - left.stage);
    }
  }
  return points[points.length - 1].value;
}

/** 按节点生成基础值、手调覆盖值和最后采用的结果。 */
function curveValue(metric, point, index, variables) {
  const { strategy } = metric;
  const selected = strategy.kind === 'segments'
    ? strategy.segments.find(({ from, to }) => index >= from && index <= to).strategy : strategy;
  const context = `节点 ${point.id} 的 ${metric.label}（${metric.id}）`;
  let base;
  if (selected.kind === 'constant') base = selected.value;
  else if (selected.kind === 'points') base = pointValue(selected, index);
  else base = formula(selected.expression, variables, context);
  number(base, `${context}基础值`);
  const override = strategy.overrides && Object.hasOwn(strategy.overrides, point.id) ? strategy.overrides[point.id] : null;
  const value = roundValue(override === null ? base : override, metric, context);
  return { base, override, value };
}

/** 校验横轴节点，累计各节点 ID 与固定的输入字段。 */
function validateAxis(axis, withValues = false) {
  object(axis, '横轴');
  name(axis.id, '横轴');
  label(axis.label, '横轴名称');
  if (axis.unit !== undefined && (typeof axis.unit !== 'string' || axis.unit.length > 100
    || /[\u0000-\u001f]/u.test(axis.unit))) throw new Error('横轴单位无效');
  if (!Array.isArray(axis.points) || !axis.points.length || axis.points.length > MAX_POINTS) {
    throw new Error(`横轴节点数量必须为 1 至 ${MAX_POINTS}`);
  }
  let previous = -Infinity;
  let inputs;
  const ids = new Set();
  for (const point of axis.points) {
    object(point, '横轴节点');
    identity(point.id, '节点');
    label(point.label, '节点名称');
    if (ids.has(point.id)) throw new Error(`节点标识重复：${point.id}`);
    ids.add(point.id);
    number(point.value, `节点 ${point.id} 横轴值`);
    if (point.value <= previous) throw new Error('横轴值必须严格递增');
    previous = point.value;
    const keys = numericMap(point.inputs ?? {}, `节点 ${point.id} 输入`);
    if (inputs) sameKeys(inputs, keys, '节点输入');
    else inputs = keys;
    if (withValues) numericMap(point.values, `节点 ${point.id} 展开值`);
  }
  return { ids, inputs };
}

/** 指标元数据同时约束卡片显示和导出场景公式。 */
function validateMetric(metric) {
  object(metric, '数值项');
  name(metric.id, '数值项');
  label(metric.label, '数值项名称');
  if (typeof metric.unit !== 'string' || metric.unit.length > 100 || /[\u0000-\u001f]/u.test(metric.unit)) {
    throw new Error(`${metric.id} 单位无效`);
  }
  metricBounds(metric);
  if (metric.strategy !== undefined) {
    if (metric.expression !== undefined || metric.visibleWhen !== undefined) throw new Error(`${metric.id} 不能同时定义策略与情景公式`);
  } else {
    if (typeof metric.expression !== 'string' || !metric.expression.trim()) throw new Error(`${metric.id} 情景公式不能为空`);
    if (metric.visibleWhen !== undefined && (typeof metric.visibleWhen !== 'string' || !metric.visibleWhen.trim())) {
      throw new Error(`${metric.id} 显示条件无效`);
    }
  }
}

/** 验证情景字段与共享命名空间，初始值只能指向实际场景指标。 */
function validateScenarios(scenarios, names, scenarioMetricIds) {
  if (!Array.isArray(scenarios) || !scenarios.length || scenarios.length > MAX_SCENARIOS) {
    throw new Error(`情景数量必须为 1 至 ${MAX_SCENARIOS}`);
  }
  const ids = new Set();
  let paramKeys;
  let initialKeys;
  for (const scenario of scenarios) {
    object(scenario, '情景');
    identity(scenario.id, '情景');
    label(scenario.label, '情景名称');
    if (ids.has(scenario.id)) throw new Error(`情景标识重复：${scenario.id}`);
    ids.add(scenario.id);
    const params = numericMap(scenario.parameters, `情景 ${scenario.id} 参数`);
    const initial = numericMap(scenario.initial, `情景 ${scenario.id} 初始值`);
    if (paramKeys) sameKeys(paramKeys, params, '情景参数');
    else paramKeys = params;
    if (initialKeys) sameKeys(initialKeys, initial, '情景初始值');
    else initialKeys = initial;
    for (const key of initial) {
      if (!scenarioMetricIds.has(key)) throw new Error(`初始值引用未知情景指标：${key}`);
    }
  }
  register(names, paramKeys, '情景参数');
}

/** 模型定义在游戏领域外复用同一套横轴、指标和情景语义。 */
function validateModel(model) {
  object(model, '数值模型');
  if (model.version !== 2) throw new Error('数值模型版本无效');
  object(model.gdd, 'GDD 来源');
  label(model.gdd.path, 'GDD 路径');
  label(model.gdd.section, 'GDD 章节');
  const { ids, inputs } = validateAxis(model.axis);
  const names = new Set(['index']);
  register(names, [model.axis.id], '横轴');
  register(names, inputs, '节点输入');
  register(names, numericMap(model.parameters, '全局参数'), '全局参数');
  if (!Array.isArray(model.metrics) || !model.metrics.length || model.metrics.length > MAX_METRICS) {
    throw new Error(`数值项数量必须为 1 至 ${MAX_METRICS}`);
  }
  const shared = [];
  const scenario = [];
  for (const metric of model.metrics) {
    validateMetric(metric);
    register(names, [metric.id], '数值项');
    if (metric.strategy !== undefined) {
      validateStrategy(metric.strategy, model.axis.points.length, ids);
      shared.push(metric);
    } else scenario.push(metric);
  }
  validateScenarios(model.scenarios, names, new Set(scenario.map(({ id }) => id)));
  if (model.axis.points.length * model.scenarios.length * scenario.length > MAX_SCENARIO_VALUES) {
    throw new Error(`节点、情景和情景指标组合不能超过 ${MAX_SCENARIO_VALUES}`);
  }
  return { shared, scenario };
}

/** 校验独立导出配置，防止游戏入口读取损坏或不完整的展开数据。 */
export function validateBalanceConfig(config) {
  object(config, '数值配置');
  if (config.version !== 2) throw new Error('数值配置版本无效');
  const { inputs } = validateAxis(config.axis, true);
  const names = new Set(['index']);
  register(names, [config.axis.id], '横轴');
  register(names, inputs, '节点输入');
  register(names, numericMap(config.parameters, '全局参数'), '全局参数');
  const firstKeys = numericMap(config.axis.points[0].values, '展开指标');
  if (firstKeys.length > MAX_METRICS) throw new Error('展开指标数量无效');
  register(names, firstKeys, '展开指标');
  for (const point of config.axis.points) sameKeys(firstKeys, numericMap(point.values, `节点 ${point.id} 展开值`), '展开指标');
  if (!Array.isArray(config.scenarioMetrics) || config.scenarioMetrics.length > MAX_METRICS - firstKeys.length) {
    throw new Error('情景指标数量无效');
  }
  if (!firstKeys.length && !config.scenarioMetrics.length) throw new Error('展开配置必须包含数值项');
  for (const metric of config.scenarioMetrics) {
    validateMetric(metric);
    if (metric.strategy !== undefined) throw new Error('展开配置的情景指标不能定义曲线策略');
    register(names, [metric.id], '情景指标');
  }
  validateScenarios(config.scenarios, names, new Set(config.scenarioMetrics.map(({ id }) => id)));
  if (config.axis.points.length * config.scenarios.length * config.scenarioMetrics.length > MAX_SCENARIO_VALUES) {
    throw new Error(`节点、情景和情景指标组合不能超过 ${MAX_SCENARIO_VALUES}`);
  }
  return config;
}

/** 在共享指标展开后沿横轴逐点计算每个情景，跨点仅继承明确声明的状态。 */
export function evaluateBalance(model) {
  const { shared, scenario: scenarioMetrics } = validateModel(model);
  const points = model.axis.points.map((point, offset) => {
    const index = offset + 1;
    const variables = { ...model.parameters, ...point.inputs, [model.axis.id]: point.value, index };
    const metrics = {};
    for (const metric of shared) {
      const result = curveValue(metric, point, index, variables);
      metrics[metric.id] = result;
      variables[metric.id] = result.value;
    }
    return { id: point.id, label: point.label, value: point.value, metrics };
  });
  const config = {
    version: 2,
    axis: { ...model.axis, points: model.axis.points.map((point, i) => ({ ...point,
      values: Object.fromEntries(shared.map(({ id }) => [id, points[i].metrics[id].value])) })) },
    parameters: { ...model.parameters },
    scenarios: model.scenarios.map((item) => ({ ...item, parameters: { ...item.parameters }, initial: { ...item.initial } })),
    scenarioMetrics: scenarioMetrics.map((metric) => ({ ...metric })),
  };
  return { config, points, scenarios: evaluateBalanceConfig(config) };
}

/** 复算游戏读取的展开配置，无需制作源或图表。 */
export function evaluateBalanceConfig(config) {
  validateBalanceConfig(config);
  return config.scenarios.map((entry) => {
    let previous = { ...entry.initial };
    const rows = config.axis.points.map((point, offset) => {
      const variables = { ...config.parameters, ...entry.parameters, ...point.inputs,
        [config.axis.id]: point.value, index: offset + 1, ...point.values };
      for (const [key, value] of Object.entries(previous)) variables[`prev_${key}`] = value;
      const values = {};
      const next = { ...previous };
      for (const metric of config.scenarioMetrics) {
        const context = `情景 ${entry.id} 节点 ${point.id} 的 ${metric.label}（${metric.id}）`;
        const value = roundValue(formula(metric.expression, variables, context), metric, context);
        variables[metric.id] = value;
        if (Object.hasOwn(previous, metric.id)) next[metric.id] = value;
        values[metric.id] = metric.visibleWhen === undefined || formula(metric.visibleWhen, variables, `${context}显示条件`)
          ? value : null;
      }
      previous = next;
      return { id: point.id, values };
    });
    return { id: entry.id, label: entry.label, rows };
  });
}
