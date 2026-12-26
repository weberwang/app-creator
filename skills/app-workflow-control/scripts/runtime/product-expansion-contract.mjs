import { readFileSync } from 'node:fs';
import loadDependency from '../../../app-skill-runtime/dependencies.cjs';
import { WorkflowError } from './io.mjs';
import { designKey, validateSystems } from './product-system-flow.mjs';
import { validateSpace, validateFeasibility } from './product-design-space.mjs';

/** 资源保护按真实字节计费，不按产品系统数、分支层数或推演轮数截断。 */
export const expansionBytes = 16 * 1024 * 1024;
// 工作流的其他阶段也会引入本模块，仅在真的处理拓展记录时加载合同和校验器。
let catalog;
let validator;
const rules = new Map();

/** 单独编译当前操作，避免 oneOf 给出无关操作的错误。跨行、内容与业务约束另行核对。 */
export function checkContract(name, data) {
  let validate = rules.get(name);
  if (!validate) {
    catalog ??= JSON.parse(readFileSync(new URL('../../schemas/product-expansion.schema.json', import.meta.url), 'utf8'));
    const operation = name.startsWith('action:') && catalog.oneOf.find(rule => rule.properties.action.const === name.slice(7));
    if (!operation && !Object.hasOwn(catalog.$defs, name)) throw new WorkflowError('未知阶段 2.5 操作');
    if (!validator) {
      const Ajv = loadDependency('ajv/dist/2020.js');
      validator = new Ajv({ ownProperties: true, strictNumbers: true });
    }
    validate = validator.compile({
      $defs: catalog.$defs, ...(operation || { $ref: '#/$defs/' + name }),
    });
    rules.set(name, validate);
  }
  if (!validate(data)) {
    const { instancePath, keyword, params } = validate.errors[0];
    throw new WorkflowError('阶段 2.5 ' + name + instancePath + ' 输入不符合约定（' + keyword + '）'
      + (params.missingProperty ?? params.additionalProperty ?? '') + '。请按阶段顺序分开发散和首版裁剪。');
  }
}

/** 先按稳定编号合并增量，允许后续批次补齐引用。历史数组的位置永远不代表身份。 */
function mergeRows(previous, changes, name) {
  const byId = new Map((previous ?? []).map(entry => [entry.id, entry]));
  const seen = new Set();
  for (const patch of changes) {
    const id = designKey(patch.id, name + ' ID');
    if (seen.has(id)) throw new WorkflowError('同批次编号重复 ' + id);
    seen.add(id);
    const prior = byId.get(id);
    const updated = { ...prior, ...patch };
    // 局部重设分支说明时保留尚未变动的上游、停止依据及其余推演信息。
    if (name === 'items' && patch.branch) updated.branch = { ...prior?.branch, ...patch.branch };
    byId.set(id, updated);
  }
  return [...byId.values()];
}

/** 不允许把尚未审查的创意伪装成成本和交付方案，估算只读已审查的设计。 */
export function mergeBatch(previous, patch, planning = false) {
  const result = { ...previous, ...patch };
  for (const name of planning ? ['items'] : ['systems', 'items', 'visions', 'perspectives']) {
    result[name] = patch[name] ? mergeRows(previous?.[name], patch[name], name) : previous?.[name] ?? [];
  }
  if (patch.exploration) {
    result.exploration = { ...previous?.exploration, ...patch.exploration };
    if (patch.exploration.directions) result.exploration.directions = {
      ...previous?.exploration?.directions, ...patch.exploration.directions,
    };
  }
  // 首次出现的行必须完整；未到达的其他系统或前置候选留到封卷时统一检查。
  if (!planning) {
    for (const [list, rule] of [['items', 'idea'], ['systems', 'system'], ['visions', 'vision'], ['perspectives', 'perspective']]) {
      for (const entry of result[list]) checkContract(rule, entry);
    }
  }
  return result;
}

/** 单独核对发散结果，禁止在未通过独立审查时填写技术模块、成本、资源和版本去向。 */
export function checkSpace(space, source, fields, text) {
  checkContract('space', space);
  /** 节点可以跨页展示，限制单个标签而不限制流程长度。 */
  function flow(steps) {
    if (!Array.isArray(steps) || steps.length < 2 || steps.some(step => /[\r\n\u2028\u2029]/u.test(text(step, '流程节点', 160)))) {
      throw new WorkflowError('产品流程须有至少两个单行节点');
    }
  }
  flow(space.flow);
  const systems = validateSystems(space.systems, { fields, text, flow });
  const findings = new Set();
  if (space.dimensions.length !== source.labels.length) throw new WorkflowError('请完成阶段 2.5 十维复核');
  for (const [i, row] of space.dimensions.entries()) {
    if (row.label !== source.labels[i]) throw new WorkflowError('请按顺序分析 ' + source.labels[i]);
    findings.add(text(row.finding, row.label));
  }
  if (findings.size !== space.dimensions.length) throw new WorkflowError('各维度不能重复填充');
  const owners = new Set();
  const ids = new Set();
  for (const item of space.items) {
    designKey(item.id, '设计 ID');
    if (ids.has(item.id) || !systems.has(item.systemId)) throw new WorkflowError('请核对重复的设计 ID 或缺失的系统归属');
    ids.add(item.id);
    owners.add(item.systemId);
    for (const key of ['title', 'design', 'reason', 'rules', 'verification', 'dimension']) {
      text(item[key], key, key === 'title' ? 160 : 8000);
    }
  }
  if (space.systems.some(row => !row.existing && !owners.has(row.id))) throw new WorkflowError('新增系统须有独立候选');
  validateSpace(space, { fields, text, sourceId: source.identity });
}

/** 裁剪稿只能补上估算和分档，名单、规则、体验影响、依赖均从已审查的设计空间取得。 */
export function composeProposal(space, selection, fields, text) {
  checkContract('selection', selection);
  const plans = ['lean', 'standard', 'rich'];
  if (selection.plans.length !== plans.length || selection.plans.some((plan, i) => plan.id !== plans[i])) {
    throw new WorkflowError('三档须按 lean、standard、rich 排列');
  }
  for (const plan of selection.plans) {
    for (const key of ['title', 'summary', 'cost', 'risk']) text(plan[key], key);
  }
  text(selection.reason, '推荐理由');
  text(selection.roadmap, '长期发展路线', 8000);
  const estimates = new Map(selection.items.map(row => [row.id, row]));
  if (estimates.size !== space.items.length || estimates.size !== selection.items.length) throw new WorkflowError('每项设计须有唯一的可行性评估');
  const items = space.items.map(item => {
    const extra = estimates.get(item.id);
    if (!extra || new Set(extra.moduleIds).size !== extra.moduleIds.length) throw new WorkflowError('缺少对应设计或候选模块 ID 重复');
    for (const id of extra.moduleIds) designKey(id, '候选模块 ID');
    for (const key of ['assets', 'scale', 'parameters', 'cost', 'risk']) text(extra[key], key);
    return { ...item, ...extra };
  });
  const proposal = { ...space, ...selection, items };
  validateFeasibility(proposal, { fields, text });
  return proposal;
}
