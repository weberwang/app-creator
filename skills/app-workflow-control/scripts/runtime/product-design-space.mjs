import { WorkflowError } from './io.mjs';

/** 推演视角是思考工具，不为具体品类预装系统或定义功能数量。 */
export const methodLabels = {
  horizontal: '横向', vertical: '纵向', combination: '关联', causal: '因果', reverse: '逆向', innovation: '创新',
};
export const elementHints = ['角色', '对象', '空间', '行为', '需求', '资源', '规则', '状态', '关系', '目标', '挑战', '时间', '反馈', '成长'];
export const designKinds = { newSystem: '新增系统', extend: '系统扩展', scale: '规模扩充' };

/** 初次提案、继续探索和阶段交接使用相同指令。当前技术和资产只在裁剪方案时用于评估成本。 */
export const explorationInstruction = '按 skills/app-workflow-control/references/product-expansion.md 先推演完整产品，再裁剪首版。'
  + '区分原型事实、交付下限、已确认设计、潜在机会与明确限制。不要把原型规模、已有模块、技术或资产当成上限。'
  + '从核心体验和实际设计要素出发，经横向、纵向、关联、因果、逆向、创新多轮推演，探索原稿之外的新系统和新模块，'
  + '比较价值、成本、风险后收敛。没有可采用的新增系统须说明原因。提示、文案与操作细节交给 V0。'
  + '展示当前主流程、完整愿景、系统联动、独立系统流程和首版预览，按稳定 ID 提交 exploration、十维复核与三档差异方案，等待用户确认。';

/** 每条意见都对应一次可检验的设计变化，不能把提示文案作为第四种系统候选。 */
export function validateDesignItem(item, system, text) {
  if (typeof item.kind !== 'string' || !Object.hasOwn(designKinds, item.kind)
    || (item.kind === 'newSystem') === system.existing) {
    throw new WorkflowError('新增系统须用 newSystem 关联拟新增系统，已有系统只可扩展 extend 或扩量 scale');
  }
  if (typeof item.method !== 'string' || !Object.hasOwn(methodLabels, item.method)) throw new WorkflowError('请标明候选的推演方向 method');
  if (/[\r\n]/u.test(text(item.category, '自定义分类', 60))) throw new WorkflowError('候选分类须为单行');
  for (const key of ['value', 'cost', 'risk']) text(item[key], '候选 ' + item.id + ' 的 ' + key);
  if (!Array.isArray(item.requires) || new Set(item.requires).size !== item.requires.length) {
    throw new WorkflowError('requires 必须是无重复的必需设计 ID 数组');
  }
}

/** 业务联动可以往返，制作前置条件必须能够按顺序满足。 */
function checkPrerequisites(items) {
  const byId = new Map(items.map(item => [item.id, item]));
  const visiting = new Set();
  const done = new Set();
  /** 从每个候选追到没有前置的设计，拒绝悬空、自引用和间接循环。 */
  function visit(id) {
    if (done.has(id)) return;
    if (visiting.has(id)) throw new WorkflowError('必需设计不能循环依赖：' + id);
    const item = byId.get(id);
    if (!item) throw new WorkflowError('requires 引用的候选设计不存在');
    visiting.add(id);
    for (const dependency of item.requires) visit(dependency);
    visiting.delete(id);
    done.add(id);
  }
  for (const id of byId.keys()) visit(id);
}

/** 首版必做的前置不能留给可选项。用户修改方案后也必须重算，不替用户增加任何内容。 */
export function checkDesignDependencies(items, choices) {
  const choicesById = new Map(choices.map(choice => [choice.id, choice.scope]));
  for (const item of items) {
    const scope = choicesById.get(item.id);
    if (scope !== 'required' && scope !== 'optional') continue;
    for (const id of item.requires) {
      const dependency = choicesById.get(id);
      if (dependency !== 'required' && !(scope === 'optional' && dependency === 'optional')) {
        throw new WorkflowError('设计 ' + item.id + ' 的必需依赖 ' + id + ' 未纳入对应首版范围，请调整去向或重新设计');
      }
    }
  }
}

/** 要素按项目自定义，轮次按收益收敛。空候选也要留下探索依据和停止原因。 */
export function validateDesignSpace(proposal, { fields, text }) {
  const { exploration, items, systems, plans } = proposal;
  const diagnosis = ['essence', 'baseline', 'minimum', 'commitments', 'opportunities', 'limits', 'vision', 'stopReason'];
  fields(exploration, [...diagnosis, 'elements', 'directions', 'rounds', 'noNewSystemReason']);
  for (const key of diagnosis) text(exploration[key], 'exploration.' + key, 1000);
  if (!systems.some(system => system.existing)) throw new WorkflowError('须标明已验证的原有系统，不能全部作为新增候选');
  const { elements, directions, rounds } = exploration;
  if (!Array.isArray(elements) || !elements.length) throw new WorkflowError('请提取与本产品有关的设计要素');
  const names = new Set();
  for (const entry of elements) {
    fields(entry, ['name', 'opportunity']);
    names.add(text(entry.name, '要素名称', 60));
    text(entry.opportunity, '要素拓展机会');
  }
  if (names.size !== elements.length) throw new WorkflowError('设计要素名称不能重复');
  const methods = Object.keys(methodLabels);
  fields(directions, methods);
  const findings = methods.map(key => text(directions[key], methodLabels[key] + '推演'));
  if (new Set(findings).size !== methods.length) throw new WorkflowError('六种推演方向须分别给出发现或不适用依据');
  if (!Array.isArray(rounds) || rounds.length < 2) throw new WorkflowError('须记录初步推演和进一步关联、取舍或收敛的结果');
  const results = new Set();
  for (const round of rounds) {
    fields(round, ['focus', 'result']);
    text(round.focus, '本轮推演重点', 120);
    results.add(text(round.result, '本轮发现或收敛依据', 1000));
  }
  if (results.size !== rounds.length) throw new WorkflowError('每轮推演须提供不同的发现或取舍');
  const proposed = items.some(item => item.kind === 'newSystem' && plans.some(({ id }) => item.plans[id] !== 'reject'));
  if (!proposed || exploration.noNewSystemReason !== undefined) {
    text(exploration.noNewSystemReason, '没有可采用新增系统的具体原因 noNewSystemReason');
  }
  checkPrerequisites(items);
  const differences = new Set();
  for (const { id } of plans) {
    const choices = items.map(item => ({ id: item.id, scope: item.plans[id] }));
    checkDesignDependencies(items, choices);
    differences.add(choices.map(choice => choice.scope).join(','));
  }
  if (new Set(plans.map(plan => plan.summary)).size !== plans.length || (items.length && differences.size !== plans.length)) {
    throw new WorkflowError('三档方案须分别说明体验差异，有候选时各档去向组合不能相同');
  }
}

/** 继续探索只扩充或修订原提案，保留可恢复的用户草稿身份。换版产品另从新的来源开始。 */
export function keepDesignIds(previous, next) {
  if (!previous) return;
  const systems = new Map(next.systems.map(entry => [entry.id, entry.existing]));
  const items = new Map(next.items.map(entry => [entry.id, entry.systemId]));
  if (previous.systems.some(system => systems.get(system.id) !== system.existing)
    || previous.items.some(item => items.get(item.id) !== item.systemId)) {
    throw new WorkflowError('继续拓展须保留原系统和设计 ID 及归属，不采用的候选可在三档中排除');
  }
}
