import assert from 'node:assert/strict';
import { elementHints } from '../../skills/app-workflow-control/scripts/runtime/product-design-space.mjs';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';

/** 每次创建独立提案，游戏结算与应用任务完成后都可选做结果回顾。 */
export function expansionProposal(game = true) {
  return {
    perspectives: [
      { id: 'task-view', role: '任务设计', author: '任务设计者', finding: '完成时需要知道下一步能尝试哪些动作。' },
      { id: 'return-view', role: '长期价值', author: '研究员', finding: '反复执行后可从自己的历史中总结差异。' },
    ],
    visions: [
      { id: 'personal', title: '个人复盘', focus: '回顾变化', behavior: '对照记录调整策略', trajectory: '反思到熟练', goal: '形成个人方法', value: '了解选择的代价', systemIds: ['task', 'report'] },
      { id: 'creative', title: '自由编排', focus: '创造表达', behavior: '设计和重排任务', trajectory: '从模仿到原创', goal: '提出自定义挑战', value: '表达个人偏好', systemIds: ['task'] },
      { id: 'practice', title: '专注训练', focus: '掌握节奏', behavior: '重复尝试同一技能', trajectory: '由慢到快', goal: '保持专注', value: '提高动作稳定性', systemIds: ['task'] },
    ],
    preferredVisionId: 'personal', visionReason: '保留自由重试，同时让经验转化为下一轮行动。',
    roadmap: '持续验证记录对选择的影响，再评价自由编排。',
    exploration: {
      essence: '让执行者逐次发现更合适的处理方式。', baseline: '已完成一次任务并查看结果。',
      minimum: '能独立完成并重新开始。', commitments: '保留直接重开的入口。',
      opportunities: '尝试后缺少选择下一次策略的依据。', limits: '记录不离开本机。',
      vision: '每次尝试都能形成下一次决策的参考。',
      questions: [{ question: '完成后还有哪些主动选择？', answer: '提出不同假设，验证下一次尝试。' }],
      elements: [{ name: '反馈', opportunity: '把单次结果转为跨次对照。', change:'加入时间参照', depth:'寻找偏差原因', combination:'反馈与决策联动', choice:'挑选参照对象', outcome:'下一步有依据', system:'独立回顾' }],
      exclusions: [{ names: elementHints.filter(name => name !== '反馈'), reason: '这轮集中核对完成时的判断，其他方向不改变当前研究结果。' }],
      directions: {
        horizontal: '在任务外探索复盘工具。', vertical: '允许逐步增加记录跨度。', combination: '把结果反馈到下一步策略。',
        crossDomain:'迁移训练日志的自我对照方法', theme:'让记录表达用户的经历', scale:'历史过多时归纳阶段成果',
        lifecycle:'初次看结果，熟练后追求稳定', control:'自选比较基准', counterfactual:'没有单一分数时可选择节奏目标',
        motivation:'通过回看解释成长', emergence:'不同选择顺序形成多种解法',
        causal: '连续失败需要找出差异。', reverse: '从调整策略反推需要保留哪些数据。', innovation: '让用户选择自己的参照而非固定排名。',
      },
      rounds: [{ focus: '直接推演', result: '任务结果可成为独立的回顾入口。' },
        { focus: '关联与收敛', result: '将回顾与下一次选择相连，单机保存即可。' }],
      stopReason: '跨设备共享超出已确认的单机约束。',
    },
    flow: ['选取任务', '执行操作', '查看结果', '再次开始'],
    systems: [
      { id: 'task', title: '任务系统', existing: true, flow: ['选取任务', '执行操作', '提交结果'], links: [{ to: 'report', label: '传递结果' }] },
      { id: 'report', title: '回顾系统', existing: false, flow: ['读取记录', '比较变化', '选择下一步'], links: [{ to: 'task', label: '再次尝试' }] },
    ],
    dimensions: [
      { label: game ? '核心玩法' : '核心任务', finding: '现有操作已能完成任务并展示结果。' },
      { label: game ? '玩法组合' : '功能组合', finding: '回顾上次结果可帮助用户调整下一次操作。' },
      { label: '内容规模', finding: '结果页仅展示当次记录，无法对照前次表现。' },
      { label: game ? '成长体系' : '使用进阶', finding: '完成次数可从本地记录统计，无需新增等级。' },
      { label: '长期目标', finding: '跨次对照能让用户追踪自己的最佳表现。' },
      { label: game ? '经济系统' : '资源与成本', finding: '查阅记录不涉及奖励发放或额度消耗。' },
      { label: game ? '社交互动' : '协作互动', finding: '个人记录只需本机访问，暂无分享需求。' },
      { label: '运营与留存', finding: '重开时可展示上次进度，降低再次使用的门槛。' },
      { label: '盈利模式', finding: '回顾入口不改变已确认的付费与免费权益。' },
      { label: '差异化与创新', finding: '在同一页标出两次结果差异，省去手动比对。' },
    ],
    plans: [
      { id: 'lean', title: '精简版', summary: '仅展示本次结果', cost: '沿用现有页面', risk: '无法回看记录' },
      { id: 'standard', title: '标准版', summary: '按需对照上一次结果', cost: '缓存最近一条记录', risk: '首次使用没有对照记录' },
      { id: 'rich', title: '丰富版', summary: '保存历史列表并支持任选两次对照', cost: '新增历史选择界面', risk: '需要限制存储容量' },
    ],
    recommended: 'standard',
    reason: '只保留上一次结果就能支持连续两次对照，存储成本可控。',
    items: [{
      relations: [], branch: { element: '反馈', input:'本次尝试', rule:'用同一目标作比较', output:'变化摘要', resources:'历史结果',
        growth:'从单次到趋势', choice:'选择参照', challenge:'解释差异', needs:'按目标分组', subsystems:'回放可独立发展',
        combination:'连接重试操作', potential:'形成个性化方法', stopReason:'须先验证用户是否会主动查看对照', uncertainty:'尚无复访记录' },
      assessment: {value:'帮助复盘',core:'支持重试',decisions:'增加参照选择',uniqueness:'个人基准',longevity:'跟踪变化',synergy:'结果回流',
        complexity:'单机记录',content:'无额外内容制作',media:'对照图符',maintenance:'清理策略',risk:'数据缺失',validation:'对照两次结果',
        dependencies:'需有本次结果',return:'以一次存储换取复盘能力'},
      category: '复盘与决策', kind: 'newSystem', method: 'horizontal', requires: [],
      value: '改变下一轮的策略选择。', cost: '增加本地存储与对照视图。', risk: '历史数据量需要控制。',
      id: 'history', title: '结果回顾', design: '从结果页打开上次记录，标注本次变化。', reason: '帮助用户判断下一次如何调整。',
      systemId: 'report', moduleIds: ['result', 'orders'], core: false, dimension: '内容规模', assets: '沿用结果页样式，新增变化方向图标。',
      rules: '完成后才能比较，首次只展示本次', scale: '首版只覆盖结果页', parameters: '初步只保存最近一条记录',
      verification: '连续完成两次后能看见差异',
      plans: { lean: 'reject', standard: 'optional', rich: 'required' },
    }],
  };
}

/** 夹具的设计和估算经两个独立输入传递，运行时不得直接保存合并稿。 */
export function splitExpansion(proposal, sourceId) {
  const { items, plans, recommended, reason, roadmap, ...space } = structuredClone(proposal);
  const selection = { plans, recommended, reason, roadmap, items: [] };
  // 各品类夹具使用自己的起点、业务传递和愿景，封卷前补齐绘图所需的短语。
  space.coreTitle ??= space.flow?.[0];
  for (const row of space.visions) row.stages ??= [space.coreTitle, row.behavior + '入门', row.trajectory, row.goal];
  for (const system of space.systems) {
    for (const link of system.links) {
      link.group ??= [system.id, link.to].sort().join('-');
      link.choice ??= system.flow[0];
      link.outcome ??= space.systems.find(row => row.id === link.to)?.flow.at(-1) || '待关联结果';
      link.feedback ??= link.to === space.systems[0].id;
    }
  }
  space.items = items.map(({ moduleIds, assets, scale, parameters, cost, risk, assessment, plans, ...idea }) => {
    selection.items.push({ id: idea.id, moduleIds, assets, scale, parameters, cost, risk, assessment, plans });
    idea.benefit ??= idea.kind === 'scale' ? 'scale' : 'choice';
    idea.stop ??= 'feedback';
    idea.purpose ??= '让用户根据自己定义的参照选择下一步策略。';
    return idea;
  });
  space.perspectives = space.perspectives.map(row => ({ ...row, sourceId }));
  return { space, selection };
}

/** 仅用于测试身份与状态流转的独立审查样本，不作产品质量结论。 */
export function expansionAudit(spaceHash, ids = []) {
  return { spaceHash, directions: ids.map(id => ({ id, finding: '已对照方向 ' + id + ' 的输入、成长路径与选择结果。' })), reviewer: '独立产品审查者', verdict: 'pass', gaps: [],
    summary: '已将独立决策与提示项分开，保留实际验证问题。', counterexamples: ['若不保存历史，依然可以通过改变行动顺序创造价值。'],
    checks: {
      graphs:'独立分支图已表达原路径和新增结果，联动图显示上下游选择。',
      prototype:'新增对照已超出单次原型', existing:'未沿用原始页面作为划分上限', cost:'允许讨论并未实现的能力',
      elements:'时间与反馈可以互相说明', systems:'考虑独立的记录使用场景', recursion:'回顾后还能带来再尝试的需求',
      combinations:'比较结果与重试产生回路', alternatives:'创作与专注方向提出了不同目标', choices:'能改变基准和选择',
      polish:'独立决策与文案区分', longevity:'复访时可以追踪趋势', potential:'自定义挑战提升体验上限', stopping:'更细规则等待真实观察',
    } };
}

/** 模拟与策划隔离的审查者按原始依据提交独立推演。 */
export function predictExpansion({ version, spaceHash, sourceId }) {
  return { action: 'predict', version, prediction: { spaceHash, sourceId, reviewer: '独立产品审查者',
    mature: '用户能够自主组织任务与目标', objects: '任务对象允许分组、共享与扩充',
    adjacent: '跨任务用户需要转交成果和集中管理', growth: '个人操作逐渐演进为批量调度', combinations: '将历史决策作为新目标的判断依据' } };
}

/** 先封卷再独立推演，禁止读测试稿后直接提交通过。 */
export async function prepareAudit(run, options) {
  const frozen = await run({ action: 'submit-space', ...options });
  assert.equal(frozen.status, 'blind');
  return run(predictExpansion(frozen));
}

/** 每一步使用上一步的真实版本及摘要，避免测试跳过正式门禁。 */
export async function stageProposal(run, proposal) {
  const initial = await run();
  const { space, selection } = splitExpansion(proposal, initial.sourceId);
  const opened = await run(initial.status === 'missing' ? { action: 'explore', space } : { action: 'extend', patch: space });
  const review = await prepareAudit(run, { version: opened.version });
  const ready = await run({ action: 'assess', version: review.version, audit: expansionAudit(review.spaceHash, review.reviewIds) });
  return run({ action: 'propose', version: ready.version, selection });
}

/** 以真实的阶段 2.5 决定保留原测试范围，重审后仅在原确认失效时重新提交。 */
export async function confirmExpansion(repo, workItem) {
  let current = await productExpansion({ repo, workItem });
  if (current.status === 'confirmed') return current;
  if (current.status === 'missing') {
    current = await stageProposal(input => productExpansion({ repo, workItem,
      input: input && { version: current.version, ...input } }), expansionProposal(current.game));
  }
  assert.equal(current.status, 'review');
  const choices = current.proposal.items.map(({ id }) => ({ id, scope: 'reject' }));
  const confirmed = await productExpansion({ repo, workItem, input: {
    // 阶段 2 换版可能带回仍有效的未签署选择，必须与工坊一样复核草稿版本。
    action: 'confirm', version: current.version, draftVersion: current.draftVersion, plan: 'lean', choices, userMessageRef: '测试用户确认保持原范围',
  } });
  assert.equal(confirmed.status, 'confirmed');
  return confirmed;
}
