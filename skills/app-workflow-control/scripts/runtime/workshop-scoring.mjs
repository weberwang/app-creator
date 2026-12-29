import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { WorkflowError } from './io.mjs';

/** 技能和工坊共用一份量表，按版本和固定顺序解释各维度。 */
const rubrics = JSON.parse(readFileSync(new URL('../../../app-score-to-target/references/rubrics.json', import.meta.url), 'utf8'));
/** 限制整卡的 UTF-8 体积，避免长证据随审阅历史反复复制。 */
const maxBytes = 128 * 1024;

/** 短文本只用于展示，不接受空白、控制字符或内嵌文件。 */
function shortText(maxLength) {
  return { type: 'string', minLength: 1, maxLength, pattern: /^(?!\s*[dD][aA][tT][aA]:)(?=.*\S)[^\x00-\x1f\x7f]+$/.source };
}

/** 维度名称和顺序由量表确定，模型只提供判断、依据和可选权重。 */
const criterionSchema = {
  type: 'object', additionalProperties: false, required: ['score', 'reason'],
  properties: {
    score: { type: ['number', 'null'], minimum: 0, maximum: 2, description: '缺少必要证据时填 null，尤其是待人工验收的视觉效果。' },
    reason: shortText(500),
    method: { type: 'string', enum: ['ai', 'measured', 'human'], default: 'ai' },
    evidence: { ...shortText(500), description: '实测给分须引本轮测量记录。人工维度传 human 和 null，留给用户在卡内填写。' },
    weight: { type: 'number', exclusiveMinimum: 0, description: '普通量表默认等权，gameCamera 和 world3dEnvironment 按固定权重计算，可省略此字段。' },
  },
};

/** 与 MCP 工具共用内联约束，不接受调用方指定总分、历史分、维度名或达标状态。 */
export const qualitySchema = {
  type: 'object', additionalProperties: false, required: ['items'],
  description: '展示或刷新实际产出时按 app-score-to-target/references/rubrics.json 顺序评分。普通量表五维，world3dEnvironment 七维，前六项 human 留空分数填 null，末项 measured 缺实测证据填 null。仅选择或授权时省略。整卡最多 128 KiB。仅在指定目标时传 target。',
  properties: {
    draftKey: { type: 'string', pattern: '^[A-Za-z0-9_-]+$', description: '自动改稿专用。每轮使用改进请求或上一轮 qualityChange.draft 返回的新键。' },
    draftChanges: { ...shortText(500), description: '自动改稿时必填，说明本轮实际修改的图和内容。' },
    reassessKey: { type: 'string', pattern: '^[A-Za-z0-9_-]+$',
      description: '仅同稿完整复评时传最新 qualityKey。保留全部对象、量表与权重，人工维度传 human 和 null。新稿不传。' },
    target: { type: 'number', minimum: 0, maximum: 10 },
    items: {
      type: 'array', minItems: 1, maxItems: 64,
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label', 'rubric', 'criteria'],
        properties: {
          id: { type: 'string', maxLength: 96, pattern: /^[A-Za-z0-9_\u4e00-\u9fff][A-Za-z0-9_.:\u4e00-\u9fff-]*$/.source,
            description: '同一对象跨轮保持稳定且卡内唯一。' },
          label: shortText(120),
          rubric: { type: 'string', enum: Object.keys(rubrics) },
          criteria: { type: 'array', minItems: 5, maxItems: 7, items: criterionSchema },
          suggestions: { type: 'array', maxItems: 10, items: shortText(500) },
        },
        // 限制每种量表的确切项数，避免普通量表也能传入六至七项。
        if: { properties: { rubric: { const: 'world3dEnvironment' } } },
        then: { properties: { criteria: { type: 'array', minItems: 7 } } },
        else: { properties: { criteria: { type: 'array', maxItems: 5 } } },
      },
    },
  },
};

/** 只在收到评分时才加载运行依赖并编译校验器。 */
let validate;

/** 直接调用与工具输入共用约束，特别排除 NaN、Infinity 和隐式类型转换。 */
function validateInput(input) {
  if (!validate) {
    const dependency = createRequire(import.meta.url)('../../../app-skill-runtime/dependencies.cjs');
    const Ajv = dependency('ajv/dist/2020.js');
    validate = new Ajv({ strictNumbers: true, ownProperties: true }).compile(qualitySchema);
  }
  if (!validate(input)) {
    const { instancePath, keyword, params } = validate.errors[0];
    const field = params.missingProperty ?? params.additionalProperty;
    throw new WorkflowError(`quality${instancePath}${field ? '/' + field : ''} 不符合评分约束（${keyword}）`);
  }
  if (Buffer.byteLength(JSON.stringify(input)) > maxBytes) throw new WorkflowError('quality 评分输入超过 128 KiB');
}

/** 每个维度满分为 2。常规权重直接求和，仅在可能上溢或下溢时等比缩放。 */
function itemScore(criteria) {
  const largest = Math.max(...criteria.map(({ weight }) => weight));
  const scale = largest > Number.MAX_VALUE / 100 || largest < 2 ** -1022 ? largest : 1;
  let points = 0;
  let weights = 0;
  for (const { score, weight } of criteria) {
    // 证据未齐就保留待定，不能删掉这一维后按剩余维度折算。
    if (score === null) return null;
    const ratio = weight / scale;
    points += score * ratio;
    weights += ratio;
  }
  return weights === 5 ? points : Math.min(10, points * 5 / weights);
}

/** 仅接受相同版本、维度与权重的上一候选，历史分同样从维度重算。 */
function comparableScore(item, earlier) {
  if (item.score === null || !Number.isFinite(earlier?.score) || earlier.rubric !== item.rubric
      || earlier.rubricVersion !== item.rubricVersion || !Array.isArray(earlier.criteria)
      || earlier.criteria.length !== item.criteria.length) return;
  for (const [index, criterion] of item.criteria.entries()) {
    const old = earlier.criteria[index];
    if (old?.label !== criterion.label || old.weight !== criterion.weight
        || !Number.isFinite(old.score) || old.score < 0 || old.score > 2) return;
  }
  return itemScore(earlier.criteria);
}

/** 人工或实测结论需要同一候选的证据，纯文本引用不会触发读取文件或访问链接。 */
function normalizeItem(source, earlier) {
  const rubric = rubrics[source.rubric];
  const criteria = source.criteria.map(({ score, reason, method = 'ai', weight, evidence }, index) => {
    const label = rubric.criteria[index];
    // 工坊入口拒绝助手代填人工分。此处还要复算用户补分后的记录，始终校验量表规定的来源和权重。
    const fixedWeight = rubric.weights?.[index];
    if (rubric.methods && method !== rubric.methods[index]) {
      throw new WorkflowError(`quality 对象 ${source.id} 的「${label}」须使用 ${rubric.methods[index]} 评分`);
    }
    if (fixedWeight !== undefined && weight !== undefined && weight !== fixedWeight) {
      throw new WorkflowError(`quality 对象 ${source.id} 的「${label}」固定权重为 ${fixedWeight}`);
    }
    if (method !== 'ai' && score !== null && !evidence) {
      throw new WorkflowError(`quality 对象 ${source.id} 的「${label}」须提供 evidence 或将 score 设为 null`);
    }
    return { label, score, reason: reason.trim(), method, weight: fixedWeight ?? weight ?? 1, ...(evidence && { evidence: evidence.trim() }) };
  });
  const score = itemScore(criteria);
  const item = {
    id: source.id, label: source.label.trim(), rubric: source.rubric, rubricVersion: rubric.version, criteria,
    ...(source.suggestions && { suggestions: source.suggestions.map((text) => text.trim()) }),
    score, status: score === null ? 'pending' : 'scored',
  };
  const previousScore = comparableScore(item, earlier);
  if (previousScore !== undefined) item.previousScore = previousScore;
  return item;
}

/** 逐项计算并保留原始分母。整卡均分只在对象全部已评分时提供，比较还要求两次对象集合一致。 */
export function normalizeQuality(input, previous) {
  validateInput(input);
  const earlier = Array.isArray(previous?.items) ? previous.items : [];
  const byId = new Map(earlier.map((item) => [item?.id, item]));
  const ids = new Set();
  const items = input.items.map((source) => {
    if (ids.has(source.id)) throw new WorkflowError(`quality 对象 id 重复：${source.id}`);
    ids.add(source.id);
    return normalizeItem(source, byId.get(source.id));
  });
  const scores = items.map(({ score }) => score).filter((score) => score !== null);
  const complete = scores.length === items.length;
  const result = {
    items, scored: scores.length, total: items.length,
    score: complete ? scores.reduce((sum, score) => sum + score, 0) / items.length : null,
    minimum: complete ? Math.min(...scores) : null,
  };
  if (input.target !== undefined) {
    result.target = input.target;
    result.met = scores.filter((score) => score >= input.target).length;
  }
  if (earlier.length === items.length && items.every((item) => item.previousScore !== undefined)) {
    result.previousScore = items.reduce((sum, item) => sum + item.previousScore, 0) / items.length;
  }
  return result;
}

/** 工坊提交不能代替用户打分；存档复算和卡内人工补分仍使用原始计分函数。 */
export function normalizeWorkshopQuality(input) {
  const normalized = normalizeQuality(input);
  if (normalized.items.some(item => item.criteria.some(c => c.method === 'human' && c.score !== null))) {
    throw new WorkflowError('人工评分只能由用户在本轮卡片中填写');
  }
  return normalized;
}

/** 还原原始输入，避免把展示字段作为新一轮评分依据。 */
function scoringInput(quality) {
  const items = quality.items.map(({ id, label, rubric, suggestions, criteria }) => ({
    id, label, rubric, ...(suggestions && { suggestions }), criteria: criteria.map(({ label, ...criterion }) => criterion),
  }));
  return { ...(quality.target != null && { target: quality.target }), items };
}

/** 同稿可以补齐缺失的实测证据。已填写的人工评价不允许通过刷新覆盖或删掉。 */
export function supplementQuality(current, input) {
  const saved = scoringInput(current);
  let changed = false;
  for (const item of saved.items) {
    const next = input.items.find(entry => entry.id === item.id && entry.rubric === item.rubric);
    if (!next) continue;
    for (const [index, old] of item.criteria.entries()) {
      const candidate = next.criteria[index];
      if (old.score !== null || old.method === 'human' || candidate.method !== 'measured' || candidate.score === null) continue;
      item.criteria[index] = { ...candidate, weight: old.weight };
      changed = true;
    }
  }
  return changed ? saved : undefined;
}

/** 调用方在锁内核实稿件和评分键。写回只取评分输入，避免把复评键或同稿旧分带入下轮比较。 */
export function workshopQualityInput(current, input) {
  const next = normalizeWorkshopQuality(input);
  if (!current) return input;
  if (input.reassessKey === undefined) return supplementQuality(current, input);

  const saved = scoringInput(current);
  if (input.target !== undefined) saved.target = input.target;
  const byId = new Map(next.items.map((item, index) => [item.id, index]));
  if (saved.items.length !== byId.size) throw new WorkflowError('同稿复评须保留全部评分对象');
  for (const [index, item] of saved.items.entries()) {
    const position = byId.get(item.id);
    const replacement = next.items[position];
    if (!replacement || replacement.label !== item.label || replacement.rubric !== item.rubric
      || replacement.rubricVersion !== current.items[index].rubricVersion) {
      throw new WorkflowError('同稿复评须保留原对象的 id、名称和量表');
    }
    if (replacement.suggestions) item.suggestions = replacement.suggestions;
    for (const [i, old] of item.criteria.entries()) {
      const candidate = input.items[position].criteria[i];
      const method = candidate.method ?? 'ai';
      if (candidate.weight !== undefined && candidate.weight !== old.weight) {
        throw new WorkflowError('同稿复评不能更改维度权重');
      }
      if ((old.method === 'human') !== (method === 'human') || (old.method === 'measured' && method !== 'measured')) {
        throw new WorkflowError('同稿复评须保留人工和实测维度的评分方式');
      }
      // 人工结论完整沿用。缺少本次证据也不能清空同一稿件已有的有效评分。
      if (old.method === 'human' || (candidate.score === null && old.score !== null)) continue;
      item.criteria[i] = { ...candidate, weight: old.weight };
    }
  }
  return saved;
}

/** 重新从量表输入计算，不接受前端提供的合计、历史分或人工身份。 */
export function inputWithRatings(quality, args) {
  const { id, ratings } = args;
  const { items } = scoringInput(quality);
  const item = items.find(entry => entry.id === id);
  if (!item || !Array.isArray(ratings) || !ratings.length || ratings.length > item.criteria.length) throw new WorkflowError('请选择本轮待评价维度');
  for (const rating of ratings) {
    const { index, score, reason } = rating ?? {};
    const criterion = item.criteria[index];
    if (!Number.isInteger(index) || criterion?.method !== 'human' || criterion.score !== null
      || !Number.isFinite(score) || score < 0 || score > 2 || !Number.isInteger(score * 10)
      || typeof reason !== 'string' || !reason.trim()) throw new WorkflowError('仅可为待人工评价维度填写 0 到 2 分及理由');
    Object.assign(criterion, { score, reason, evidence: '用户在本轮工坊卡片中填写' });
  }
  return { ...(quality.target != null && { target: quality.target }), items };
}
