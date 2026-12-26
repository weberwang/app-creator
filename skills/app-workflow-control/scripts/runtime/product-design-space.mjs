import { WorkflowError } from './io.mjs';
import { designKey } from './product-system-flow.mjs';

/** 推演方法可以按项目扩充，内置方向只要求说明发现或不适用的依据。 */
export const methodLabels = {
  horizontal: '横向', vertical: '纵向', combination: '关联', causal: '因果', reverse: '逆向', innovation: '创新',
  crossDomain: '跨领域', theme: '世界观与主题', scale: '极限规模', lifecycle: '生命周期',
  control: '控制权', counterfactual: '反事实', motivation: '用户动机', emergence: '涌现式',
};

/** 要素提示用于检查盲点，不能据此要求用户采纳一套预置系统。 */
export const elementHints = [
  '角色', '对象', '空间', '行为', '需求', '资源', '规则', '状态', '关系', '目标', '挑战', '时间', '反馈', '成长',
  '环境', '内容', '经济', '交互', '情绪', '叙事', '创造', '探索', '策略', '协作', '竞争', '自动化', '个性化', '长期发展',
];

/** 区分新系统、既有系统的新规则与单纯扩量，便于审查时分别判断。 */
export const designKinds = { newSystem: '新增系统', extend: '系统扩展', scale: '规模扩充' };

/** 独立审查须围绕具体设计提出反例和判断，不能用布尔勾选替代。 */
export const reviewLabels = {
  prototype: '对照用户原话和产品定位，哪些设想延续了核心体验，哪些把原型验收步骤误当成用户目标？',
  existing: '从本品类的成熟形态倒推，哪些自然扩展被当前原型或已有模块遮蔽？',
  cost: '哪些方向因实现成本或工期被过早舍弃？',
  elements: '用户点名的对象与同一场景中自然需要的内容、配套和上下游，哪些已覆盖，哪些遗漏或有依据排除？',
  systems: '哪些独立需求值得发展成新系统？',
  recursion: '哪些重要新增系统仍有未推演的上下游或衍生需求？',
  combinations: '哪些跨系统组合、取舍或反馈尚未探索？',
  alternatives: '同一定位下有哪些不同的发展路线？有无为凑愿景而更换品类、用户身份或主要目标？',
  choices: '扩量能否带来可见成长、容量、效率或选择的变化？哪项只是机械增加次数？',
  polish: '拿掉提示、计数、统计和复盘，用户还能实际做成什么？若记录本身就是目标，有什么需求依据？',
  longevity: '中后期与长期用户还能追求什么？',
  potential: '什么机会可能改变产品的体验上限？',
  stopping: '每条重要分支为何停止，还有什么不确定性？',
  graphs: '逐方向核对图能否独立说明新增能力、成长分支、选择及后果，联动图和各愿景是否遗漏真实取舍？',
};

/** 审查通过后再权衡各候选，价值、协同与交付负担分开记录。 */
export const assessmentLabels = {
  value: '用户价值', core: '核心体验贡献', decisions: '新增决策价值', uniqueness: '差异化程度',
  longevity: '长期发展价值', synergy: '系统协同收益', complexity: '实现复杂度', content: '内容制作成本',
  media: '美术与音频成本', maintenance: '维护成本', risk: '技术风险', validation: '验证成本',
  dependencies: '前置依赖', return: '投入产出关系',
};

/** 主代理、独立构思和断点续作共用定位要求，避免原型的验收动作取代产品目标。 */
export const productDirection = '先从用户最新要求与已确认原稿提炼品类、主题、用户身份、核心活动和长期成果，区分明确要求与推测。'
  + '依次拓展核心对象、同品类内容与自然配套、上下游、递归分支、跨系统组合、规模成长、自动化与控制权，最后再考虑创新。'
  + '对每个新方向追问还能增加什么、不同形态、配套、衍生需求、可组合系统、扩张后的变化、用户新选择和成果。'
  + '有独立价值就继续推演，规模扩充可以独立成立。只有重复、参数或实现细节、须实测或明确硬约束才停。'
  + '先比较同一定位下的不同发展路线。跨界设想单列，不能挤掉本品类的自然扩展。'
  + '验收步骤、重复次数、升级验证、简单对比、提示和改名调数归入规则或验证。记录、统计和复盘须有独立用户目标与定位依据。';

/** 初次提案与定向补探共享同一时序，避免在开放推演时暗示交付规模。 */
export const explorationInstruction = '按 skills/app-workflow-control/references/product-expansion.md 先探索完整产品，独立审查通过后才评估可行性、裁剪首版。'
  + productDirection
  + '区分原型事实、交付下限、已确认承诺、明确限制、未探索空间和创新机会。遵守权益、安全和平台硬限制，用户未提及不代表禁止。'
  + '从产品本质提出具体问题，检查要素与推演方向并按需补充。不以原型、模块、技术、资产、进度、复用或成本封顶。'
  + '以相同原始依据独立构思，再合并去重。把新系统与衍生需求继续作为起点，探索跨系统组合，记录各分支停止依据和不确定性。'
  + '比较实质不同的发展方向，给出推荐完整愿景，单列核心影响。先由独立审查者只看原始需求推演成熟形态，登记 predict 后对照各方向流程图审查，发现缺口先返回相应分支补探。'
  + '通过后逐项权衡，提交三档首版与后续路线。用户纠正整体方向时重审受影响的愿景、候选和推荐，明确否定的候选保留 ID、三档均设 reject。'
  + '沿用稳定 ID 和用户选择，不代选、不覆盖已确认决定。';

/** 只消除排版差异，不改变原稿或跨批次引用使用的编号。 */
function normalized(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}\s]/gu, '');
}

/** 只排除明显占位与机械填充，语义上的遗漏和反例由独立审查判断。 */
function evidence(value, name, text) {
  const key = normalized(text(value, name));
  if (!key || /^(?:是|否|无|没有|无遗漏|无反例|未发现|不适用|已检查|已完成|通过|合格|充分|足够|没问题|无问题|ok|yes|no|pass|na)$/u.test(key)) {
    throw new WorkflowError('请说明' + name + '的具体依据');
  }
  return key;
}

/** 不以候选数量、轮次或能否开始制作首版作为终止条件。 */
function checkStop(value, name, text) {
  const key = evidence(value, name, text).replace(/^(?:因为|由于)?(?:已经|已)?/u, '')
    .replace(/(?:所以)?(?:可以停止|停止探索|停止推演)$/u, '').replace(/[\d零一二两三四五六七八九十百千万亿]+/gu, '#');
  // 只拦截单独充当依据的配额或首版状态，允许在具体收益分析中提及轮次和数量。
  if (/^(?:达到|完成|已有|共|已|规定|递归|探索|拓展|深度|固定|有|系统数|系统数量|已达|了)*(?:#(?:个)?系统|#层|#级)(?:递归|深度|达标|足够|已满)?$/u.test(key)
    || /^(?:完成|达到|满足|做完|做了|推演了?)?(?:最低|规定|要求的|足够的|至少)?(?:推演|探索)?(?:#轮|轮数|轮次)(?:推演|探索)?(?:已?足够|够了|已?达标|已满)?$/u.test(key)
    || /^(?:达到|满足|生成|提出|提供|产出|有)?了?(?:足够(?:数量)?的?|#(?:项|个|条)?)?候选(?:数量|数|方案|设计|项)?(?:已?足够了?|够了|已?达标|已满)?$/u.test(key)
    || /^(?:能|能够|可以|足够|足以)(?:开始)?(?:做|制作|开发|交付|实现)(?:首版|第#版|mvp)了?$/u.test(key)) {
    throw new WorkflowError(name + '不能仅以推演轮数、候选数量或能做首版为依据');
  }
  if (/^(?:简单|精简|受限|有限|产品简单|保持精简|用户要求|没有必要|无需拓展|无须拓展|已足够)$/u.test(key)) {
    throw new WorkflowError('请解释' + name + '涉及的具体限制或继续探索的收益');
  }
}

/** 先记录本质问题，再区分值得深化的要素与可合并说明的其余方向。 */
function validateElements({ questions, elements, exclusions }, { fields, text }) {
  if (!Array.isArray(questions) || !questions.length) throw new WorkflowError('请补充产品本质问题和答案');
  const asked = new Set();
  for (const entry of questions) {
    fields(entry, ['question', 'answer']);
    const question = normalized(text(entry.question, '产品本质问题'));
    if (asked.has(question)) throw new WorkflowError('产品本质问题不能重复');
    asked.add(question);
    evidence(entry.answer, '产品本质分析', text);
  }
  if (!Array.isArray(elements) || !elements.length) throw new WorkflowError('请提取与本产品有关的设计要素');
  const names = new Set();
  const aspects = ['opportunity', 'change', 'depth', 'combination', 'choice', 'outcome', 'system'];
  for (const entry of elements) {
    fields(entry, ['name', ...aspects]);
    const name = text(entry.name, '要素名称');
    if (names.has(name)) throw new WorkflowError('设计要素名称不能重复');
    names.add(name);
    const answers = aspects.map(key => text(entry[key], '要素 ' + name + ' 的 ' + key));
    if (new Set(answers.map(normalized)).size === 1) throw new WorkflowError('请分别说明要素的改变、选择和衍生系统');
  }
  if (!Array.isArray(exclusions)) throw new WorkflowError('请分组说明未单独深化的要素 exclusions');
  const covered = new Set(names);
  for (const entry of exclusions) {
    fields(entry, ['names', 'reason']);
    if (!Array.isArray(entry.names) || !entry.names.length) throw new WorkflowError('要素分组须列出名称');
    evidence(entry.reason, '未单独深化的原因', text);
    for (const name of entry.names) {
      text(name, '未单独深化的要素');
      if (covered.has(name)) throw new WorkflowError('设计要素不能重复归类：' + name);
      covered.add(name);
    }
  }
  const missing = elementHints.filter(name => !covered.has(name));
  if (missing.length) throw new WorkflowError('仍有设计要素未检查：' + missing.join('、'));
  return names;
}

/** 保留实际探索过程，允许一轮形成结论，也允许按需追加方向和轮次。 */
function validateExploration(exploration, helpers) {
  const { fields, text } = helpers;
  const diagnosis = ['essence', 'baseline', 'minimum', 'commitments', 'opportunities', 'limits', 'vision'];
  fields(exploration, [...diagnosis, 'stopReason', 'questions', 'elements', 'exclusions', 'directions', 'rounds',
    'limitedReason', 'noNewSystemReason']);
  // 只排除明显占位，具体品类和题材是否吻合由独立审查者对照原稿判断。
  for (const key of diagnosis) {
    if (key === 'essence') evidence(exploration[key], '产品定位与核心体验 exploration.essence', text);
    else text(exploration[key], 'exploration.' + key);
  }
  checkStop(exploration.stopReason, '推演停止原因', text);
  if (exploration.limitedReason !== undefined) checkStop(exploration.limitedReason, '愿景受限原因 limitedReason', text);
  if (exploration.noNewSystemReason !== undefined) evidence(exploration.noNewSystemReason, '不新增系统的原因 noNewSystemReason', text);
  const elements = validateElements(exploration, helpers);
  const { directions, rounds } = exploration;
  if (!directions || typeof directions !== 'object' || Array.isArray(directions)) throw new WorkflowError('请提供推演方向 directions');
  const methods = new Set([...Object.keys(methodLabels), ...Object.keys(directions)]);
  const findings = new Set();
  for (const key of methods) {
    designKey(key, '推演方法');
    const label = Object.hasOwn(methodLabels, key) ? methodLabels[key] : key;
    const result = evidence(directions[key], label + '推演', text);
    if (findings.has(result)) throw new WorkflowError('不同推演方向须分别说明发现或不适用依据：' + label);
    findings.add(result);
  }
  if (!Array.isArray(rounds) || !rounds.length) throw new WorkflowError('请记录初步推演及实际后续探索的结果');
  const results = new Set();
  for (const round of rounds) {
    fields(round, ['focus', 'result']);
    text(round.focus, '本轮推演重点');
    const result = normalized(text(round.result, '本轮发现或收敛依据'));
    if (results.has(result)) throw new WorkflowError('每轮推演须提供不同的发现或取舍');
    results.add(result);
  }
  return elements;
}

/** 比较体验而非名称、系统数量或列表顺序，过滤仅改数字的同一愿景。 */
function validateVisions(space, { fields, text }) {
  const { visions, preferredVisionId, visionReason, exploration, systems } = space;
  if (!Array.isArray(visions) || !visions.length || (visions.length < 3 && !exploration.limitedReason)) {
    throw new WorkflowError('请比较至少三种产品愿景，方向确实受限时须给出 limitedReason');
  }
  const systemIds = new Set(systems.map(system => system.id));
  const ids = new Set();
  const experiences = new Set();
  const aspects = ['focus', 'behavior', 'trajectory', 'value', 'goal'];
  for (const vision of visions) {
    fields(vision, ['id', 'title', 'systemIds', 'stages', ...aspects]);
    const id = designKey(vision.id, '愿景 ID');
    if (ids.has(id)) throw new WorkflowError('愿景 ID 不能重复');
    ids.add(id);
    text(vision.title, '产品愿景名称');
    if (!Array.isArray(vision.systemIds) || !vision.systemIds.length || new Set(vision.systemIds).size !== vision.systemIds.length
      || vision.systemIds.some(key => !systemIds.has(key))) {
      throw new WorkflowError('愿景须列出所含系统，不能重复或引用不存在的系统 ID');
    }
    const signature = aspects.map(key => normalized(text(vision[key], '愿景 ' + id + ' 的 ' + key))
      .replace(/(?:[\p{N}零一二两三四五六七八九十百千万亿]+(?:项|个|种|条|组|套|次)?|少量|适量|大量|更多|更少)/gu, ''));
    const experience = JSON.stringify(signature);
    if (experiences.has(experience)) throw new WorkflowError('产品愿景须有实质差异，不能只改名、换编号或调整数量');
    experiences.add(experience);
  }
  if (!ids.has(preferredVisionId)) throw new WorkflowError('推荐愿景 preferredVisionId 不存在');
  evidence(visionReason, '推荐完整愿景的理由', text);
}

/** 作者须基于同一原始产品依据独立构思，多个署名不能共用同一份发现。 */
function validatePerspectives(perspectives, { fields, text, sourceId }) {
  if (!Array.isArray(perspectives) || perspectives.length < 2) throw new WorkflowError('请提供至少两个独立设计视角');
  const ids = new Set();
  const authors = new Set();
  const roles = new Set();
  const findings = new Set();
  for (const entry of perspectives) {
    fields(entry, ['id', 'role', 'author', 'finding', 'sourceId']);
    const id = designKey(entry.id, '设计视角 ID');
    const author = normalized(text(entry.author, '设计视角作者'));
    const role = normalized(text(entry.role, '设计视角职责'));
    const finding = evidence(entry.finding, '独立设计发现', text);
    if (!sourceId || entry.sourceId !== sourceId) throw new WorkflowError('独立设计视角须基于同一阶段 2 来源 sourceId');
    if (!author || !role || authors.has(author) || roles.has(role) || ids.has(id) || findings.has(finding)) {
      throw new WorkflowError('独立设计视角的 ID、作者、职责和发现不能重复');
    }
    ids.add(id);
    authors.add(author);
    roles.add(role);
    findings.add(finding);
  }
}

/** 每个分支都说明停止依据。新增系统即便没有子节点，仍要写明衍生需求和后续潜力。 */
function validateBranch(item, elements, { fields, text }) {
  const { branch, kind, id } = item;
  const aspects = ['input', 'rule', 'output', 'resources', 'growth', 'choice', 'challenge',
    'needs', 'subsystems', 'combination', 'potential'];
  fields(branch, ['element', 'parentId', 'stopReason', 'uncertainty', ...aspects]);
  if (!elements.has(branch.element)) throw new WorkflowError('分支 ' + id + ' 引用的设计要素不存在');
  if (branch.parentId !== undefined) designKey(branch.parentId, '上游分支 ID');
  checkStop(branch.stopReason, '分支 ' + id + ' 的停止原因', text);
  text(branch.uncertainty, '分支 ' + id + ' 的不确定性');
  for (const key of aspects) {
    if (kind !== 'newSystem' && branch[key] === undefined) continue;
    const label = designKinds[kind] + ' ' + id + ' 的 ' + key;
    if (key === 'needs' || key === 'subsystems') evidence(branch[key], label, text);
    else text(branch[key], label);
  }
}

/** 业务关系与硬性前置分开存储，反馈回路仅在业务关系图中允许闭环。 */
function validateRelations(item, ids, { fields, text }) {
  if (!Array.isArray(item.requires) || new Set(item.requires).size !== item.requires.length) {
    throw new WorkflowError('requires 必须是无重复的必需设计 ID 数组');
  }
  if (!Array.isArray(item.relations)) throw new WorkflowError('请列出设计关联 relations，无关联时用空数组');
  const seen = new Set();
  for (const relation of item.relations) {
    fields(relation, ['type', 'to', 'reason']);
    if (!['optional', 'alternative', 'exclusive', 'feedback'].includes(relation.type)) throw new WorkflowError('设计关联类型无效');
    if (!ids.has(relation.to) || relation.to === item.id) throw new WorkflowError('设计关联目标不存在或指向自身');
    text(relation.reason, '设计关联依据');
    const key = relation.type + ':' + relation.to;
    if (seen.has(key)) throw new WorkflowError('同一设计关联不能重复');
    seen.add(key);
  }
}

/** 逐层剥离未被引用的节点。分支与制作依赖分别判环，长链不会耗尽调用栈。 */
function checkAcyclic(items, edges, label, partial = false) {
  const incoming = new Map(items.map(item => [item.id, 0]));
  const byId = new Map(items.map(item => [item.id, item]));
  for (const item of items) {
    for (const id of edges(item)) {
      // 未封卷的跨批引用暂不入图；已能闭合的循环须在写入前纠正，不能锁成永久依赖。
      if (partial && !byId.has(id)) continue;
      if (!incoming.has(id)) throw new WorkflowError(label + '引用的设计不存在：' + item.id);
      incoming.set(id, incoming.get(id) + 1);
    }
  }
  const pending = items.filter(item => !incoming.get(item.id));
  while (pending.length) {
    const item = pending.pop();
    incoming.delete(item.id);
    for (const id of edges(item)) {
      if (!byId.has(id)) continue;
      incoming.set(id, incoming.get(id) - 1);
      if (!incoming.get(id)) pending.push(byId.get(id));
    }
  }
  if (incoming.size) throw new WorkflowError(label + '不能循环依赖：' + incoming.keys().next().value);
}

/** 本步骤只核对探索材料及引用完整性，不能据此推断独立审查已通过。 */
export function validateSpace(space, helpers) {
  const { items, systems, exploration, perspectives } = space;
  const { text } = helpers;
  const elements = validateExploration(exploration, helpers);
  validatePerspectives(perspectives, helpers);
  validateVisions(space, helpers);
  if (!systems.some(system => system.existing)) throw new WorkflowError('须标明已验证的原有系统，不能全部作为新增候选');
  if (!items.some(item => item.kind === 'newSystem')) {
    evidence(exploration.noNewSystemReason, '没有新增系统的具体原因 noNewSystemReason', text);
  }
  const bySystem = new Map(systems.map(system => [system.id, system]));
  const ids = new Set(items.map(item => item.id));
  for (const item of items) {
    const system = bySystem.get(item.systemId);
    if (!system || typeof item.kind !== 'string' || !Object.hasOwn(designKinds, item.kind)
      || (item.kind === 'newSystem') === system.existing) {
      throw new WorkflowError('新增系统须用 newSystem 关联拟新增系统，已有系统只可扩展 extend 或扩量 scale');
    }
    if (typeof item.method !== 'string' || !Object.hasOwn(exploration.directions, item.method)) {
      throw new WorkflowError('候选 method 须指向已记录发现的推演方向');
    }
    if (/[\r\n\u2028\u2029]/u.test(text(item.category, '自定义分类'))) throw new WorkflowError('候选分类须为单行');
    evidence(item.reason, '候选 ' + item.id + ' 的推演依据', text);
    evidence(item.value, '候选 ' + item.id + ' 的用户价值', text);
    if (item.core || item.impact !== undefined) evidence(item.impact, '候选 ' + item.id + ' 的核心体验影响 impact', text);
    validateBranch(item, elements, helpers);
    validateRelations(item, ids, helpers);
  }
  checkAcyclic(items, item => item.requires, '必需设计');
  checkAcyclic(items, item => item.branch.parentId === undefined ? [] : [item.branch.parentId], '拓展分支');
  return space;
}

/** 独立审查是另一次提交。发现缺口时须明确退回目标及补探动作，不能带着缺口签发通过。 */
export function validateAudit(space, audit, { fields, text, sourceId }) {
  fields(audit, ['verdict', 'reviewer', 'summary', 'counterexamples', 'gaps', 'checks', 'spaceHash', 'directions']);
  if (!sourceId || space.perspectives.some(entry => entry.sourceId !== sourceId)) {
    throw new WorkflowError('充分性审查须基于相同的阶段 2 来源 sourceId');
  }
  const reviewer = normalized(text(audit.reviewer, '独立审查人'));
  if (!reviewer || space.perspectives.some(entry => normalized(entry.author) === reviewer)) {
    throw new WorkflowError('须由独立审查人完成充分性审查，设计作者不能自审');
  }
  text(audit.spaceHash, '被审查设计空间摘要 spaceHash');
  evidence(audit.summary, '充分性审查结论', text);
  if (!Array.isArray(audit.counterexamples) || !audit.counterexamples.length) throw new WorkflowError('独立审查须主动提出反例');
  const findings = new Set();
  for (const example of audit.counterexamples) {
    const key = evidence(example, '审查反例', text);
    if (findings.has(key)) throw new WorkflowError('审查反例不能重复');
    findings.add(key);
  }
  fields(audit.checks, Object.keys(reviewLabels));
  for (const [key, label] of Object.entries(reviewLabels)) {
    if (key === 'graphs' && !audit.directions && !audit.checks.graphs) continue;
    const result = evidence(audit.checks[key], '独立审查 ' + label, text).replace(/\p{N}+/gu, '#');
    if (result === normalized(label) || findings.has(result)) throw new WorkflowError('独立审查各项须分别判断，不能重复填充：' + label);
    findings.add(result);
  }
  if (!Array.isArray(audit.gaps) || !['pass', 'revise'].includes(audit.verdict)
    || (audit.verdict === 'revise') !== Boolean(audit.gaps.length)) {
    throw new WorkflowError('审查有缺口 gaps 时须退回 revise 补探，只有无缺口时才能通过 pass');
  }
  const targets = new Set(['product', ...space.systems.map(system => system.id), ...space.items.map(item => item.id)]);
  for (const gap of audit.gaps) {
    fields(gap, ['targetId', 'reason', 'action']);
    if (!targets.has(gap.targetId)) throw new WorkflowError('审查缺口引用的系统或设计不存在，产品级缺口用 product');
    evidence(gap.reason, '审查缺口原因', text);
    evidence(gap.action, '缺口补探动作', text);
  }
  return audit;
}

/** 首版必做的前置不能留给可选项。互斥只需任一端声明，用户改动后也必须重算。 */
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
    for (const relation of item.relations) {
      if (relation.type === 'exclusive' && ['required', 'optional'].includes(choicesById.get(relation.to))) {
        throw new WorkflowError('互斥设计 ' + item.id + ' 与 ' + relation.to + ' 不能同时纳入首版');
      }
    }
  }
}

/** 评估通过审查的同一批设计。确实无法取舍时允许维持精简，不强迫首版吸收候选。 */
export function validateFeasibility(proposal, { fields, text }) {
  const { items, plans, exploration } = proposal;
  for (const item of items) {
    fields(item.assessment, Object.keys(assessmentLabels));
    const answers = new Set();
    for (const [key, label] of Object.entries(assessmentLabels)) {
      answers.add(normalized(text(item.assessment[key], '候选 ' + item.id + ' 的 assessment.' + key + ' ' + label)));
    }
    if (answers.size === 1) throw new WorkflowError('请分别评估候选 ' + item.id + ' 的价值、成本和依赖');
  }
  // 没有发现新系统要解释探索结论。探索后才决定全部排除时，依据应在裁剪稿，不能让作者预判首版。
  const additions = items.filter(item => item.kind === 'newSystem');
  if (additions.length && !additions.some(item => plans.some(({ id }) => item.plans[id] !== 'reject'))) {
    evidence(proposal.reason, '三档均不采纳新系统的取舍', text);
  }
  const differences = new Set();
  for (const { id } of plans) {
    const choices = items.map(item => ({ id: item.id, scope: item.plans[id] }));
    checkDesignDependencies(items, choices);
    // 只改变预留、后续或排除的去向不会改变首版体验。
    differences.add(choices.map(choice => !proposal.coreTitle || ['required', 'optional'].includes(choice.scope) ? choice.scope : '-').join(','));
  }
  const unchanged = items.every(item => plans.every(({ id }) => item.plans[id] === 'reject'));
  // 已签署原件不因新分档规则失效，新封卷必须提交核心标题和受限依据。
  const limited = differences.size === 1 && (!items.length || (proposal.coreTitle
    ? unchanged && exploration.limitedReason : unchanged || exploration.limitedReason));
  if (new Set(plans.map(plan => normalized(plan.summary))).size !== plans.length || (!limited && differences.size !== plans.length)) {
    throw new WorkflowError('三档方案须分别说明体验差异，去向组合不能相同，确实只能维持精简时须说明依据');
  }
  return proposal;
}

/** 跨批次只追加身份与关联，描述可修订。保留原分支和有效依赖，避免局部补探破坏其他用户选择。 */
export function keepDesignIds(previous, next, redesign) {
  checkAcyclic(next.items, item => item.requires, '必需设计', true);
  checkAcyclic(next.items, item => item.branch.parentId === undefined ? [] : [item.branch.parentId], '拓展分支', true);
  if (!previous) return;
  const priorSystems = new Set(previous.systems.map(entry => entry.id));
  const priorItems = new Set(previous.items.map(entry => entry.id));
  const systems = new Map(next.systems.map(entry => [entry.id, entry]));
  const items = new Map(next.items.map(entry => [entry.id, entry]));
  if (previous.systems.some(system => systems.get(system.id)?.existing !== system.existing)
    || previous.items.some(item => !items.has(item.id) || (priorSystems.has(item.systemId) && items.get(item.id).systemId !== item.systemId))) {
    throw new WorkflowError('继续拓展须保留原系统和设计 ID 及归属，不采用的候选可在三档中排除');
  }
  // 保护已经解析的联动，允许更正前一批尚未落地的编号及重述传递内容。
  for (const system of previous.systems) {
    if (redesign?.targetId === system.id) continue;
    const targets = new Set(systems.get(system.id).links.map(link => link.to));
    if (system.links.some(link => link.to !== system.id && priorSystems.has(link.to) && !targets.has(link.to))) {
      throw new WorkflowError('继续拓展须保留已有系统联动：' + system.id);
    }
  }
  for (const item of previous.items) {
    if (redesign?.targetId === item.id) continue;
    const current = items.get(item.id);
    const requires = new Set(current.requires);
    const relations = new Set(current.relations.map(entry => entry.type + ':' + entry.to));
    if ((priorItems.has(item.branch.parentId) && current.branch.parentId !== item.branch.parentId)
      || item.requires.some(id => priorItems.has(id) && !requires.has(id))
      || item.relations.some(entry => entry.to !== item.id && priorItems.has(entry.to) && !relations.has(entry.type + ':' + entry.to))) {
      throw new WorkflowError('继续拓展须保留已有分支、必需依赖和设计关联：' + item.id);
    }
  }
}
