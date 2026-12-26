import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { GAME_STACKS } from './constants.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { designDiagram, designKey, diagramSections, selectedSystems, systemDiagrams, validateSystems } from './product-system-flow.mjs';
import { checkDesignDependencies, designKinds, elementHints, explorationInstruction, methodLabels,
  validateDesignItem, validateDesignSpace } from './product-design-space.mjs';

/** 运营与盈利各自评估，不能仅用可售卖内容数量说明产品深度。 */
const dimensions = {
  game: ['核心玩法', '玩法组合', '内容规模', '成长体系', '长期目标', '经济系统', '社交互动', '运营与留存', '盈利模式', '差异化与创新'],
  app: ['核心任务', '功能组合', '内容规模', '使用进阶', '长期目标', '资源与成本', '协作互动', '运营与留存', '盈利模式', '差异化与创新'],
};
const plans = ['lean', 'standard', 'rich'];
const scopes = ['required', 'optional', 'later', 'reserve', 'reject'];
const labels = { required: '首版必做', optional: '首版可选', later: '后续版本', reserve: '仅预留能力' };
const verified = new WeakMap();

/** 版本绑定完整提案和决定，阶段 3 另按有效范围比较重审前后的实际差异。 */
export function expansionDigest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 游戏绑定含试玩的阶段记录，应用绑定最近一次重置后获批的 PRD 末组决定。 */
export function expansionSource(work) {
  const game = GAME_STACKS.includes(work.stack);
  const row = work.transitionHistory?.findLast(entry => entry.projectReviewStage === 'requirements-scope'
    || entry.resetProductStages?.includes('requirements-scope'));
  const product = game ? work.gameStageRefs?.[2] : row?.projectReviewStage === 'requirements-scope' && row.projectReviewRef;
  if (work.workItemType !== 'PROJECT' || !product?.path || !product.sha256) throw new WorkflowError('请先完成阶段 2 产品确认和适用的原型试玩');
  const identity = expansionDigest([work.projectId, work.stack, work.workItemId, product.path, product.sha256]);
  return { identity, game, product, labels: game ? dimensions.game : dimensions.app,
    path: '.workflow-control/product-expansion/' + identity + '.json' };
}

/** 候选不得自行提交审批状态、输出路径或既定的项目授权。 */
export function expansionFields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) {
    throw new WorkflowError('阶段 2.5 输入包含未知字段或格式错误');
  }
}

/** 避免把占位文本和空白当成已完成的十维分析。 */
export function expansionText(value, name, limit = 500) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > limit
    || /^(?:待定|待补充|同上|略|跳过|todo|tbd|[-—.。]+)$/iu.test(value) || value.includes('\0')) {
    throw new WorkflowError('请具体填写 ' + name + '，不超过 ' + limit + ' 字');
  }
  return value;
}

/** 产品主路径和系统路径共用短节点限制，避免把长文串成伪流程。 */
function checkFlow(flow) {
  if (!Array.isArray(flow) || flow.length < 2 || flow.length > 7 || flow.some(step =>
    /[\r\n\u2028\u2029]/u.test(expansionText(step, '流程节点', 24)))) throw new WorkflowError('产品流程须有 2–7 个单行短节点');
}

/** 三档共用系统和设计编号，模块映射用于后续分工，不能代替本阶段的系统规则。 */
export function validateExpansion(proposal, source) {
  expansionFields(proposal, ['flow', 'systems', 'dimensions', 'plans', 'recommended', 'reason', 'items', 'exploration']);
  if (!proposal.exploration) throw new WorkflowError('待补充开放推演。请先探索原型之外的系统和玩法，再比较首版方案。');
  const { flow, systems, dimensions: analysis, plans: variants, recommended, items } = proposal;
  checkFlow(flow);
  const systemIds = validateSystems(systems, { fields: expansionFields, text: expansionText, flow: checkFlow });
  if (!Array.isArray(analysis) || analysis.length !== source.labels.length) throw new WorkflowError('请完成阶段 2.5 十维分析');
  const findings = new Set();
  for (const [index, row] of analysis.entries()) {
    expansionFields(row, ['label', 'finding']);
    if (row.label !== source.labels[index]) throw new WorkflowError('请按顺序分析 ' + source.labels[index]);
    findings.add(expansionText(row.finding, row.label));
  }
  if (findings.size !== analysis.length) throw new WorkflowError('十维依据须分别说明，不能重复填充');
  if (!Array.isArray(variants) || variants.length !== 3 || !plans.includes(recommended)) {
    throw new WorkflowError('请比较三档首版方案并推荐其中一档');
  }
  expansionText(proposal.reason, '推荐理由');
  for (const [i, variant] of variants.entries()) {
    expansionFields(variant, ['id', 'title', 'summary', 'cost', 'risk']);
    if (variant.id !== plans[i]) throw new WorkflowError('三档须按 lean、standard、rich 排列');
    for (const key of ['title', 'summary', 'cost', 'risk']) expansionText(variant[key], key, key === 'title' ? 60 : 300);
  }
  if (!Array.isArray(items) || items.length > 40) throw new WorkflowError('请列出至多 40 项拓展建议，没有收益时可使用空清单');
  const ids = new Set();
  for (const item of items) {
    expansionFields(item, ['id', 'title', 'systemId', 'moduleIds', 'dimension', 'design', 'reason', 'core', 'assets',
      'rules', 'scale', 'parameters', 'verification', 'plans', 'kind', 'category', 'method', 'value', 'cost', 'risk', 'requires']);
    designKey(item.id, '设计 ID');
    if (!systemIds.has(item.systemId)) throw new WorkflowError('设计须指向已声明的系统 ID');
    validateDesignItem(item, systems.find(system => system.id === item.systemId), expansionText);
    if (!Array.isArray(item.moduleIds) || !item.moduleIds.length || item.moduleIds.length > 24
      || new Set(item.moduleIds).size !== item.moduleIds.length) throw new WorkflowError('请列出不重复的候选模块 ID');
    for (const id of item.moduleIds) designKey(id, '候选模块 ID');
    for (const key of ['title', 'design', 'reason', 'assets', 'rules', 'scale', 'parameters', 'verification']) {
      expansionText(item[key], key, key === 'design' ? 2000 : key === 'title' ? 80 : 500);
    }
    if (ids.has(item.id) || !source.labels.includes(item.dimension) || typeof item.core !== 'boolean') {
      throw new WorkflowError('拓展 ID 不能重复，须标明对应维度和是否改变核心体验');
    }
    ids.add(item.id);
    expansionFields(item.plans, plans);
    if (plans.some(plan => !scopes.includes(item.plans[plan]))) throw new WorkflowError('每个候选均须给出三档去向');
  }
  if (systems.some(system => !system.existing && !items.some(item => item.systemId === system.id))) {
    throw new WorkflowError('新增系统须有可独立选择的设计');
  }
  validateDesignSpace(proposal, { fields: expansionFields, text: expansionText });
  return proposal;
}

/** 按原 ID 及顺序逐项确认，拒绝空改写、漏项和带设计文字的拒绝票。 */
export function expansionDecision(proposal, plan, choices, userMessageRef) {
  if (!plans.includes(plan) || !Array.isArray(choices) || choices.length !== proposal.items.length) {
    throw new WorkflowError('请选择基础方案并逐项确认本轮全部候选');
  }
  expansionText(userMessageRef, '真实用户答复来源');
  for (const [i, choice] of choices.entries()) {
    expansionFields(choice, ['id', 'scope', 'adjustment']);
    if (choice.id !== proposal.items[i].id || !scopes.includes(choice.scope)) throw new WorkflowError('候选编号或范围与当前拓展不一致');
    if (choice.adjustment !== undefined) {
      if (choice.scope === 'reject') throw new WorkflowError('不采用的设计不能附带改写');
      expansionText(choice.adjustment, '改写后的完整设计', 2000);
    }
  }
  checkDesignDependencies(proposal.items, choices);
  return { plan, choices, userMessageRef };
}

/** 首版清单、能力预留和后续储备分开输出。改写时原美术数量与旧条件一并作废。 */
function projectScope(proposal, decision) {
  const result = { required: [], optional: [], later: [], reserve: [], excludedIds: [] };
  for (const [index, choice] of decision.choices.entries()) {
    if (choice.scope === 'reject') {
      result.excludedIds.push(choice.id);
      continue;
    }
    const { id, title, systemId, moduleIds, dimension, design, assets, core, rules, scale, parameters, verification,
      kind, category, requires } = proposal.items[index];
    result[choice.scope].push({ id, title, systemId, moduleIds, dimension, core, kind, category, design: choice.adjustment ?? design,
      ...(choice.adjustment ? { redesign: true } : { assets, rules, scale, parameters, verification, requires }) });
  }
  result.systems = selectedSystems(proposal.systems, result);
  return result;
}

/** 产品原路径始终不变。愿景包含全部候选，首版只按推荐档或用户实际决定投影。 */
function expansionDiagrams(proposal, scope) {
  const { systems, flow, items, recommended } = proposal;
  const preview = scope ?? projectScope(proposal, { choices: items.map(item => ({ scope: item.plans[recommended] })) });
  const diagrams = systemDiagrams(scope?.systems ?? systems, flow);
  const first = selectedSystems(preview.systems, preview, false);
  const selected = ['required', 'optional'].flatMap(key => preview[key].map(item => ({ ...item, scope: key })));
  return { ...diagrams, vision: designDiagram(systems, items), firstRelease: designDiagram(first, selected) };
}

/** 从原始答复重新投影，避免手改派生列表跳过核心体验复审。 */
export function expansionState(source, record) {
  const { identity, game, labels: dimensionLabels } = source;
  const version = expansionDigest([identity, record]);
  const base = { version, sourceId: identity, game, dimensionLabels, elementHints, methodLabels, designKinds };
  if (!record) return { ...base, status: 'missing' };
  expansionFields(record, ['identity', 'proposal', 'decision']);
  if (identity !== record.identity) throw new WorkflowError('产品拓展依据与本轮阶段 2 不一致');
  const proposal = validateExpansion(record.proposal, source);
  if (!record.decision) return { ...base, status: 'review', proposal, diagrams: expansionDiagrams(proposal) };
  const decision = expansionDecision(proposal, record.decision.plan, record.decision.choices, record.decision.userMessageRef);
  const scope = projectScope(proposal, decision);
  const replay = [...scope.required, ...scope.optional].some(item => item.core);
  return { ...base, status: replay ? 'replay' : 'confirmed', proposal, decision, scope, scopeHash: expansionDigest(scope),
    diagrams: expansionDiagrams(proposal, scope) };
}

/** 只读已批准的当前产品版本，产品重审换版后旧决定不会自动迁移。 */
export function readExpansion(repo, work) {
  const source = expansionSource(work);
  const file = repoPath(repo, source.path).absolute;
  if (existsSync(file)) {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new WorkflowError('产品拓展记录文件异常');
    const record = readJson(repo, source.path, '阶段 2.5 产品拓展');
    try { return expansionState(source, record); }
    catch (error) {
      // 尚未签署的缺项草稿允许按原版本补全。已确认、来源不符或带未知字段的记录不得被覆盖。
      if (record?.identity !== source.identity || !record.proposal || Object.hasOwn(record, 'decision') || !(error instanceof WorkflowError)) throw error;
      expansionFields(record, ['identity', 'proposal']);
      return { ...expansionState(source), version: expansionDigest([source.identity, record]),
        reworkReason: error.message, draftPath: source.path };
    }
  }
  return expansionState(source);
}

/** 送审、冻结和下游绑定都核对同一份范围，不能只在首次打开卡片时检查。 */
export function requireExpansion(repo, work, technicalBasis) {
  const result = readExpansion(repo, work);
  if (result.status !== 'confirmed') throw new WorkflowError(expansionStep(result));
  if (technicalBasis && technicalBasis.productExpansionHash !== result.scopeHash) {
    throw new WorkflowError('阶段 2.5 首版范围与技术方案批准依据不符，请复核');
  }
  verified.set(work, result.scope);
  return result;
}

/** 在本轮项目校验中复用已核准的清单。列表分页不读取项目正文。 */
export function bindExpansion(work, project) {
  const key = work.gameProjectRef ?? work.productProjectRef;
  if (key && verified.has(project)) verified.set(key, verified.get(project));
}

/** V0 只能消费已绑定的范围，不将活动和内容储备放入本批 handoff。 */
export function boundExpansion(work) {
  return verified.get(work.gameProjectRef ?? work.productProjectRef ?? work);
}

/** 分开首版与规划资料。开发批次不能把预留和后续储备当作待交付的功能。 */
export function expansionMarkdown(scope, { planning = false } = {}) {
  if (!scope) return '';
  const lines = diagramSections(scope, planning);
  for (const key of planning ? ['required', 'optional', 'reserve', 'later'] : ['required', 'optional']) {
    if (!scope[key].length) continue;
    lines.push('### ' + labels[key]);
    for (const item of scope[key]) {
      const entry = item.systemId + ' / ' + item.id + ' · ' + item.title + '（' + item.category + ' · ' + designKinds[item.kind] + '） — ' + item.design;
      const details = item.redesign ? '（规则、参数、美术与依赖需按改写重评）'
        : '。规则 ' + item.rules + '。规模 ' + item.scale + '。初步参数 ' + item.parameters + '。验证 ' + item.verification + '。美术需求 ' + item.assets;
      const dependencies = item.requires?.length ? '。必需设计 ' + item.requires.join('、') : '';
      lines.push('- ' + (entry + details + dependencies + '。候选模块 ' + item.moduleIds.join('、')).replace(/[\r\n]+/gu, ' '));
    }
  }
  return lines.length ? ['## 阶段 2.5 · 产品范围补充', ...lines].join('\n\n') : '';
}

/** 以最早待处理的决定为准，未确认或需重新试玩时不能同时指示技术方案送审。 */
export function expansionStep(result) {
  const prefix = '阶段 2.5 产品广度拓展。';
  if (result.status === 'missing') return prefix + '用 expand-product 读取本轮依据。'
    + (result.reworkReason ? '按 draftPath 核对待补草稿，保留原稿件编号并补齐缺项。' : '') + explorationInstruction;
  if (result.status === 'review') return prefix + '在工坊刷新产品拓展卡，等待用户选择方案、修改各项范围或补充意见。未确认不得开始技术方案。';
  if (result.status === 'replay') return prefix + '已选首版内容改变核心体验。保留原批准稿，回到阶段 2 修订产品定义，复审受影响分组和原型并重新试玩。新版本重新核对范围后才能进入技术方案。';
  return '按阶段 2.5 已确认的 scope 拟定技术方案。首版必做按批交付，可选项单列，reserve 只预留能力，later 只作后续储备。';
}
