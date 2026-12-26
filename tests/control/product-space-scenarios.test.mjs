import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { put } from './controller-fixture.mjs';
import { expansionAudit, prepareAudit, expansionProposal, splitExpansion, stageProposal } from './product-expansion-fixture.mjs';
import { routeFixture } from './stage3-route-fixture.mjs';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';
import { advanceExpansion, expansionMarkdown, expansionState } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';

/** 模拟每次单独提交、持久化和重新打开，防止后续修改测试输入时顺带篡改旧版本。 */
function session(proposal, game = true) {
  const source = { game, identity: 'a'.repeat(64), labels: proposal.dimensions.map(row => row.label) };
  let record;
  /** 拒绝的写入不能污染下一次审查的依据。 */
  return async function run(input) {
    const current = expansionState(source, record);
    if (!input) return current;
    const next = await advanceExpansion(source, structuredClone(record), { version: current.version, ...structuredClone(input) });
    const state = expansionState(source, next);
    record = JSON.parse(JSON.stringify(next));
    return state;
  };
}

/** 案例只提供测试输入，分别描述已验证路径、原稿以外的决策以及递归产生的长期目标。 */
const cases = {
  casual: {
    game: true, path: ['点按水面', '让石片落在浮标上'], element: '落点余波',
    system: '波纹接力', action: '借上一跳产生的波纹改变落点', result: '多次命中的水面留下涟漪',
    next: '水路编排', choice: '保留涟漪组成捷径或清空水面重新起跳', goal: '以尽量少的起跳次数穿过所有浮标',
  },
  management: {
    game: true, path: ['烘焙面包', '卖给顾客'], element: '保鲜窗口',
    system: '余货再制', action: '在打折出售和回收原料之间分配当日余货', result: '回收产生次日可用的原料',
    next: '社区预订', choice: '拿回收原料兑现预订或试做新口味', goal: '在减少浪费的同时保持街坊信任',
  },
  strategy: {
    game: true, path: ['派遣侦察队', '夺取据点'], element: '补给半径',
    system: '补给调度', action: '把有限运力分给前线或后方', result: '不同据点形成补给余量',
    next: '据点自治', choice: '授权据点自行调度或集中物资快速突进', goal: '在运力中断时维持多条防线',
  },
  mixed: {
    game: true, path: ['绘制轮廓', '沿轮廓滑行'], element: '墨迹共振',
    system: '声场塑形', action: '用线条曲率决定轨迹的音高', result: '连续拐点汇成有节奏的声场',
    next: '回声导航', choice: '让声场推动滑行或延迟反射以探明岔路', goal: '谱写能在黑暗中指路的曲线',
  },
  tool: {
    game: false, path: ['导入文本', '导出排版结果'], element: '格式意图',
    system: '样式归纳', action: '从人工修订中提炼一组排版规则', result: '得到可复用的本地规则集',
    next: '规则试验台', choice: '挑选代表样本预演改动或保留原规则', goal: '跨文档保持一致且可解释的格式',
  },
  workflow: {
    game: false, path: ['登记工单', '完成派单'], element: '交接责任',
    system: '负载调配', action: '根据当班余量选择承接人', result: '形成带时间窗口的责任清单',
    next: '交班演练', choice: '临时转派或为跨班工单设置接力节点', goal: '在轮班变化中减少遗漏的责任交接',
  },
  existing: {
    game: false, path: ['添加待办', '完成待办'], element: '中断成本',
    system: '任务分组', action: '按上下文批量整理未完成事项', result: '相近任务形成独立队列',
    next: '专注时段', choice: '保留整段专注时间或穿插处理紧急事项', goal: '从任务记录找出切换成本最低的工作节奏',
  },
};

/** 用同一份合同表达各自的原型、动态要素和发展方向，设计树父子关系与开发前置单独声明。 */
function scenario(data) {
  const { game, path, element, system, action, result, next, choice, goal } = data;
  const proposal = expansionProposal(game);
  const { exploration, systems, items } = proposal;
  const [original, added] = systems;
  const [root] = items;
  proposal.flow = path;
  Object.assign(exploration, {
    baseline: path.join('后可'), minimum: '保留' + path.join('和'), commitments: '可直接' + path[0],
    essence: action, opportunities: choice, vision: goal,
  });
  exploration.questions.push({ question: '如果已能自动' + path[1] + '，还需做哪些取舍？', answer: choice });
  exploration.elements.push({ name: element, opportunity: action, change: result, depth: goal,
    combination: system + '联动' + next, choice, outcome: goal, system });
  exploration.directions.context = element + '决定能否' + action;
  exploration.directions.horizontal = system + '带来独立的决策情境';
  exploration.directions.combination = result + '，使用户可以' + choice;
  exploration.rounds.push({ focus: next, result: choice });
  proposal.perspectives[0].finding = action;
  proposal.perspectives[1].finding = goal;
  proposal.dimensions[0].finding = path.join('后可');
  proposal.dimensions[1].finding = system + '和' + next + '共同改变' + element;
  proposal.dimensions[4].finding = goal;
  Object.assign(original, { title: path[0], flow: path, links: [{ to: added.id, label: path[1] }] });
  Object.assign(added, { title: system, flow: [path[1], action, result], links: [{ to: 'successor', label: result }] });
  systems.push({ id: 'successor', title: next, existing: false, flow: [result, choice],
    links: [{ to: original.id, label: '影响下次' + path[0] }] });
  Object.assign(root, { title: system, design: action, category: element, method: 'context', moduleIds: ['new-primary'], value: result,
    rules: action, reason: choice, verification: result, requires: [], relations: [],
    plans: { lean: 'reject', standard: 'required', rich: 'required' } });
  Object.assign(root.branch, { element, input: path[1], rule: action, output: result, subsystems: next,
    choice: action, needs: choice, growth: '从' + system + '发展为' + next, combination: result + '供' + next + '使用',
    potential: goal, stopReason: '已把后续选择交由' + next + '继续推演，当前分支只剩参数调整' });
  Object.assign(root.assessment, { value: result, decisions: action, synergy: '为' + next + '提供输入', longevity: goal });
  items.push({ ...structuredClone(root), id: 'fork', systemId: 'successor', title: next, design: choice,
    method: 'combination', moduleIds: ['new-secondary'], requires: [root.id], value: goal, verification: goal, rules: choice,
    assessment: { ...root.assessment, value: goal, decisions: choice, dependencies: '依赖' + system + '的产出' },
    branch: { ...root.branch, parentId: root.id, input: result, rule: choice, output: goal, choice,
      stopReason: '须观察首次遇到取舍时是否理解两条路径，再决定是否扩展' },
    relations: [{ type: 'feedback', to: root.id, reason: '根据结果重新决定是否' + action }],
    plans: { lean: 'reject', standard: 'later', rich: 'required' } });
  const routes = [
    { focus: path[1], behavior: path[0], trajectory: '通过反复尝试熟悉' + path[1], goal: '独立完成' + path[1],
      value: '立即得到' + path[1] + '的结果', systemIds: [original.id] },
    { focus: element, behavior: action, trajectory: '根据' + element + '改变下一次决策', goal: result,
      value: '掌控' + element, systemIds: [original.id, added.id] },
    { focus: next, behavior: choice, trajectory: result + '，再发展' + next, goal, value: goal, systemIds: systems.map(s => s.id) },
  ];
  proposal.visions = routes.map((route, index) => ({ id: 'route-' + index, title: route.focus, ...route }));
  proposal.preferredVisionId = 'route-2';
  proposal.visionReason = choice + '能推动长期目标。';
  proposal.roadmap = '先验证' + system + '，再让' + next + '影响' + path[0];
  proposal.reason = '先验证' + element + '能否改变决策，再扩充后续路径';
  const summaries = ['沿用' + path.join('和'), '引入' + system + '观察决策变化', '联通' + system + '和' + next];
  for (const [i, plan] of proposal.plans.entries()) plan.summary = summaries[i];
  return proposal;
}

/** 按设计 ID 记录本轮用户实际答复，拒绝项不能默认变为可选。 */
function answer(proposal, scopes) {
  return { action: 'confirm', plan: 'standard', userMessageRef: '测试用户确认本轮逐项选择',
    choices: proposal.items.map(({ id }, index) => ({ id, scope: scopes[index] })) };
}

test('简单休闲游戏允许只验证原型，完整愿景中的新决策不会自动纳入首版', async () => {
  const p = scenario(cases.casual);
  const run = session(p);
  const review = await stageProposal(run, p);
  assert.equal(review.status, 'review');
  assert.equal(review.scope, undefined);
  assert.equal(review.proposal.visions.find(v => v.id === review.proposal.preferredVisionId).goal, cases.casual.goal);
  const result = await run({ ...answer(p, ['reject', 'reject']), plan: 'lean' });
  assert.equal(result.status, 'confirmed');
  assert.deepEqual(result.scope.systems.map(row => row.title), [cases.casual.path[0]]);
  assert.doesNotMatch(expansionMarkdown(result.scope, { planning: true }), /波纹接力|水路编排/);
});

test('模拟经营的余货产生新原料，预订由此衍生，商业反馈不能变成循环开发依赖', async () => {
  const p = scenario(cases.management);
  const [root, fork] = p.items;
  root.relations.push({ type: 'feedback', to: fork.id, reason: '再制原料决定次日能够承诺的预订品种' });
  const run = session(p);
  const review = await stageProposal(run, p);
  const [base, child] = review.proposal.items;
  assert.equal(child.branch.parentId, base.id);
  assert.equal(child.branch.input, base.branch.output);
  assert.equal(child.relations[0].to, base.id);
  assert.deepEqual(base.requires, []);
  await assert.rejects(run(answer(p, ['optional', 'required'])), /依赖/);
  const result = await run(answer(p, ['required', 'required']));
  assert.deepEqual(result.scope.required.find(row => row.id === fork.id).requires, [root.id]);
  assert.deepEqual(result.scope.required.find(row => row.id === fork.id).paths,
    [{ choice: fork.branch.choice, outcome: fork.branch.output }]);
  assert.equal(result.scope.strategy.stages.length, 4);
  assert.match(expansionMarkdown(result.scope), /余货再制[\s\S]*社区预订/);
});

test('纠正产品定位或推荐路线时重新评估全部候选，保留用户排除意见', async () => {
  for (const patch of [
    { exploration: { essence: '经营烘焙门店，添置烤炉、扩充柜台并发展社区预订。' } },
    { preferredVisionId: 'route-1' },
    { visions: [{ id: 'route-2', goal: '从一间门店发展成服务多个社区的面包房' }] },
  ]) {
    const p = scenario(cases.management);
    const run = session(p);
    const original = await stageProposal(run, p);
    const draft = { edits: [{ id: p.items[1].id, scope: 'reject' }] };
    await run({ action: 'draft', draftVersion: original.draftVersion, draft });
    await run({ action: 'extend', patch });
    const frozen = await prepareAudit(run);
    const ready = await run({ action: 'assess', audit: expansionAudit(frozen.spaceHash, frozen.reviewIds) });
    assert.deepEqual(ready.draft, draft);
    assert.deepEqual(ready.estimates.items, []);
    // 即使候选没有改名，缺少新评估也不能直接恢复原来的三档去向。
    const { selection } = splitExpansion(p, original.sourceId);
    await assert.rejects(run({ action: 'propose', selection: { ...selection, items: [] } }), /可行性评估/);
  }
});

test('策略游戏的集中调度与据点自治互斥，可选联动不会被当成强制前置', async () => {
  const p = scenario(cases.strategy);
  const [root, fork] = p.items;
  const central = { ...structuredClone(fork), id: 'central', title: '统一指挥', design: '让总部直接指定运输队的下一个目的地',
    kind: 'extend', systemId: p.systems[0].id, requires: [],
    relations: [{ type: 'exclusive', to: fork.id, reason: '同一条补给线只能有一个最终指挥人' },
      { type: 'optional', to: root.id, reason: '有余量报告时可预先估算线路负载' }],
    plans: { lean: 'reject', standard: 'reject', rich: 'reject' } };
  fork.relations.push({ type: 'alternative', to: central.id, reason: '独立调度可替代总部统一决定线路' });
  p.items.push(central);
  const run = session(p);
  await stageProposal(run, p);
  await assert.rejects(run(answer(p, ['required', 'required', 'optional'])), /互斥/);
  const result = await run(answer(p, ['reject', 'reject', 'required']));
  assert.deepEqual(result.scope.required.map(row => row.id), ['central']);
  assert.deepEqual(result.scope.excludedIds, [root.id, fork.id]);
});

test('原创混合玩法允许独创推演方向、要素与候选模块，首版和后续规划分开传递', async () => {
  const p = scenario(cases.mixed);
  const run = session(p);
  const review = await stageProposal(run, p);
  assert.equal(review.proposal.exploration.directions.context, p.exploration.directions.context);
  assert.equal(review.proposal.items[1].branch.element, '墨迹共振');
  assert.deepEqual(review.proposal.items[1].moduleIds, ['new-secondary']);
  const result = await run(answer(p, ['required', 'later']));
  assert.match(expansionMarkdown(result.scope), /声场塑形/);
  assert.doesNotMatch(expansionMarkdown(result.scope), /回声导航/);
  assert.match(expansionMarkdown(result.scope, { planning: true }), /回声导航/);
});

/** 只改动一个结构或质量条件，避免一种错误掩盖另一种缺陷。 */
const invalidDesigns = [
  ['用三档规模包装同一愿景', p => {
    p.visions = p.visions.map(({ id }, i) => ({ ...p.visions[0], id, title: p.plans[i].title }));
  }, /愿景|发展方向/],
  ['以完成固定轮数为分支停止依据', p => { p.items[1].branch.stopReason = '已完成两轮推演'; }, /停止|轮数|停下/],
  ['新增系统未推演上游输入', p => { delete p.items[1].branch.input; }, /input|上游|输入/],
  ['树上出现跨层父子循环', p => { p.items[0].branch.parentId = p.items[1].id; }, /循环|成环|递归/],
];
for (const [name, mutate, message] of invalidDesigns) {
  test('拒绝' + name, async () => {
    const p = scenario(cases.mixed);
    mutate(p);
    const run = session(p);
    const { space } = splitExpansion(p, (await run()).sourceId);
    await assert.rejects(async () => {
      await run({ action: 'explore', space });
      await run({ action: 'submit-space' });
    }, message);
    assert.equal((await run()).scope, undefined);
  });
}

test('工具应用通过结构校验后仍可因高价值反例退修，补充单条分支后必须重新审查', async () => {
  const p = scenario(cases.tool);
  const run = session(p, false);
  const { space, selection } = splitExpansion(p, (await run()).sourceId);
  const [root, fork] = space.items;
  await run({ action: 'explore', space });
  const auditing = await prepareAudit(run);
  assert.equal(auditing.status, 'auditing');
  await assert.rejects(run({ action: 'propose', selection }));
  const pass = expansionAudit(auditing.spaceHash, auditing.reviewIds);
  const audit = { ...pass, verdict: 'revise', counterexamples: ['文档摘要格式合格但内部引文必须逐字保留'],
    summary: '试验台遗漏用户不愿改写的引用区，需继续推演', gaps: [{ targetId: fork.id,
    reason: '样本文档只覆盖普通段落，盲目批量应用会破坏引用格式', action: '让用户决定哪些特殊段落不参与归纳' }] };
  const returned = await run({ action: 'assess', audit });
  assert.equal(returned.status, 'exploring');
  assert.equal(returned.scope, undefined);
  await assert.rejects(run({ action: 'propose', selection }));
  const design = '在试验台标记不可改写的引用区，预演时对照保留区和可编辑区';
  await run({ action: 'extend', patch: { items: [{ id: fork.id, design }] } });
  await assert.rejects(run({ action: 'submit-space' }));
  const checked = await prepareAudit(run, { resolutions: [{ index: 0, change: '新增引用区保护与预演对照' }] });
  assert.notEqual(checked.spaceHash, auditing.spaceHash);
  await assert.rejects(run({ action: 'assess', audit: pass }));
  const ready = await run({ action: 'assess', audit: expansionAudit(checked.spaceHash, checked.reviewIds) });
  assert.equal(ready.status, 'ready');
  const review = await run({ action: 'propose', selection });
  assert.equal(review.proposal.items[1].design, design);
  assert.equal(review.proposal.items[0].design, root.design);
  assert.deepEqual(review.proposal.items[1].requires, [root.id]);
});

test('业务流程按部门分批探索，超过 24 个系统和 40 项设计后仍可引用第一批并交接末批', async () => {
  const p = scenario(cases.workflow);
  const run = session(p, false);
  const departments = ['设备', '仓储', '客服', '巡检', '物流', '清洁', '调度', '接待', '运输', '安保', '能源', '园林',
    '售后', '采购', '餐饮', '物业', '质量', '行政', '人事', '财务', '法务', '培训', '维修', '工程'];
  const [root, fork] = p.items;
  for (const [i, department] of departments.entries()) {
    const systemId = 'team-' + i;
    p.systems.push({ id: systemId, title: department + '交接', existing: false,
      flow: ['读取当班' + department + '工单', '确认接单责任'], links: [{ to: fork.systemId, label: '汇入交班演练' }] });
    for (const kind of ['接单', '转交']) {
      const id = systemId + '-' + kind;
      p.items.push({ ...structuredClone(fork), id, title: department + kind, category: department,
        systemId, moduleIds: [systemId], design: department + '值班人员按责任清单完成' + kind,
        branch: { ...fork.branch, parentId: fork.id, choice: '由' + department + '决定是否' + kind },
        requires: [root.id, fork.id], plans: { lean: 'reject', standard: 'reserve', rich: 'optional' } });
    }
  }
  const { space, selection } = splitExpansion(p, (await run()).sourceId);
  const initial = await run({ action: 'explore', space: { ...space, systems: space.systems.slice(0, 15), items: space.items.slice(0, 26) } });
  await run({ action: 'extend', patch: { systems: space.systems.slice(15), items: space.items.slice(26) } });
  await assert.rejects(run({ action: 'extend', version: initial.version, patch: { items: [{ id: root.id, design: '过期修改' }] } }));
  const audit = await prepareAudit(run);
  await run({ action: 'assess', audit: expansionAudit(audit.spaceHash, audit.reviewIds) });
  // 故意先评估末批，再补第一批，确保评估结果按稳定 ID 关联。
  await run({ action: 'estimate', selection: { items: selection.items.slice(26) } });
  const review = await run({ action: 'propose', selection: { ...selection, items: selection.items.slice(0, 26) } });
  assert.equal(review.proposal.systems.length, 27);
  assert.deepEqual(review.proposal.items.map(row => row.id), p.items.map(row => row.id));
  assert.deepEqual(review.proposal.items.at(-1).requires, [root.id, fork.id]);
  assert.deepEqual(review.proposal.items.at(-1).moduleIds, ['team-23']);
  const choices = p.items.map((_, i) => i < 2 || i === p.items.length - 1 ? 'required' : 'reject');
  const result = await run(answer(p, choices));
  assert.equal(result.scope.excludedIds.length, 47);
  assert.match(expansionMarkdown(result.scope), /工程转交/);
  assert.doesNotMatch(expansionMarkdown(result.scope), /设备接单/);
});

test('跨批次引用可在解析前纠错，已建立的依赖与系统联动不可被补探覆盖', async () => {
  const p = scenario(cases.workflow);
  const run = session(p, false);
  const { space } = splitExpansion(p, (await run()).sourceId);
  const [root, fork] = space.items;
  const opened = await run({ action: 'explore', space: { ...space, items: [{ ...fork, requires: ['pending'] }] } });
  await assert.rejects(run({ action: 'submit-space' }));
  await assert.rejects(run({ action: 'extend', patch: { items: [root, { id: fork.id, requires: [root.id] },
    { ...fork, id: 'loop', requires: ['loop'] }] } }), /循环依赖/);
  assert.equal((await run()).version, opened.version);
  await run({ action: 'extend', patch: { items: [root, { id: fork.id, requires: [root.id] }] } });
  await assert.rejects(run({ action: 'extend', patch: { items: [{ id: fork.id, requires: [] }] } }), /必需依赖/);
  const linked = space.systems.find(row => row.links.length);
  await assert.rejects(run({ action: 'extend', patch: { systems: [{ id: linked.id, links: [] }] } }), /已有系统联动/);
  assert.equal((await run({ action: 'submit-space' })).status, 'blind');
});

test('重新设计只允许替换指定绑定，复审沿用其他方向的真实证据', async () => {
  const p = scenario(cases.tool);
  const run = session(p, false);
  await stageProposal(run, p);
  const patch = { items: [{ id: 'fork', requires: [], design: '可以从外部导入样本并预演' }] };
  await assert.rejects(run({ action: 'extend', patch, redesign: { targetId: 'history', reason: '更改外部输入' } }));
  await run({ action: 'extend', patch, redesign: { targetId: 'fork', reason: '外部样本也能进入试验台' } });
  const pack = await prepareAudit(run);
  assert.deepEqual(pack.reviewIds, ['fork']);
  const ready = await run({ action: 'assess', audit: expansionAudit(pack.spaceHash, pack.reviewIds) });
  assert.deepEqual(ready.estimates.items.map(item => item.id), ['history']);
});

test('次数和验收不能独立成图，记录类目标需有独立定位依据，真实扩量无需新机制', async () => {
  const p = scenario(cases.tool);
  for (const title of ['连续完成三次', '完成指定轮次', '验证升级是否生效', '对比两次操作结果', '新手引导']) {
    const invalid = structuredClone(p);
    invalid.items[0].title = title;
    await assert.rejects(stageProposal(session(invalid, false), invalid), /规则或验证/);
  }
  const run = session(p, false);
  const { space } = splitExpansion(p, (await run()).sourceId);
  space.items[0].title = '趋势统计';
  delete space.items[0].purpose;
  await run({ action: 'explore', space });
  await assert.rejects(run({ action: 'submit-space' }), /purpose/);
  await run({ action: 'extend', patch: { items: [{ id: 'history', purpose: '用户依靠趋势识别排版规则的长期偏差' }] } });
  await prepareAudit(run);
  const growth = { ...p.items[0], id: 'more', title: '增加可保存的规则集容量', systemId: 'task',
    method: 'scale', kind: 'scale', value: '在更多文档之间复用自己的排版规则' };
  p.items.push(growth);
  assert.equal((await stageProposal(session(p, false), p)).status, 'review');
});

test('仅改变储备或预留不能伪装成首版差异', async () => {
  const p = scenario(cases.casual);
  p.items[0].plans = { lean: 'reject', standard: 'reserve', rich: 'later' };
  p.items[1].plans = { lean: 'later', standard: 'reject', rich: 'reserve' };
  await assert.rejects(stageProposal(session(p), p), /三档/);
});

test('充分探索后可以在估算阶段才决定三档都不采用新系统', async () => {
  const p = expansionProposal(false);
  const run = session(p, false);
  p.items[0].plans = { lean: 'reject', standard: 'reject', rich: 'reject' };
  p.exploration.limitedReason = '只允许用户完成一次操作并退出，无法跨次存储信息。';
  p.reason = '目标用户只需完成一次任务，保存历次结果的验证负担超过复盘价值。';
  const review = await stageProposal(run, p);
  assert.equal(review.status, 'review');
  assert.equal(review.proposal.exploration.noNewSystemReason, undefined);
  assert.equal(review.proposal.reason, p.reason);
  assert.equal(review.scope, undefined);
});

test('用户限定极简的一次性计数器允许不引入新系统，缩减愿景必须解释明确限制', async () => {
  const p = expansionProposal(false);
  const [original] = p.systems;
  p.flow = ['逐次计数', '读出总数', '清零'];
  p.systems = [{ ...original, title: '计数器', flow: p.flow, links: [] }];
  p.items = [];
  const reason = '用户明确只允许单次本地计数，禁止保存历史、联网和附加任务，其他发展方向会违背限制';
  Object.assign(p.exploration, { baseline: '可累加并读出总数', minimum: '离线计数可清零', commitments: '退出即清空',
    limits: reason, essence: '一手完成单次清点', vision: '在无网络时也能快速完成临时清点', noNewSystemReason: reason });
  p.visions = [{ ...p.visions[0], title: '临时清点', systemIds: [original.id], goal: '读数后立即结束' }];
  p.preferredVisionId = p.visions[0].id;
  p.visionReason = '用最短的现场操作完成临时清点，避免引入历史存储';
  p.roadmap = '保持临时计数，待实测清点效率再决定是否改进操作';
  p.reason = '单次读数已经满足明确目标，其他功能会干扰单手操作';
  const descriptions = ['直接计数和清零', '评估误触撤销，仅作为体验观察项', '评估连续计数舒适度，仍不保存历史'];
  for (const [i, plan] of p.plans.entries()) plan.summary = descriptions[i];
  p.recommended = 'lean';
  await assert.rejects(stageProposal(session(p, false), p), /愿景|limitedReason/);
  p.exploration.limitedReason = reason;
  const run = session(p, false);
  const review = await stageProposal(run, p);
  assert.deepEqual(review.proposal.items, []);
  const result = await run({ ...answer(p, []), plan: 'lean' });
  assert.equal(result.status, 'confirmed');
  assert.equal(result.scope.systems.length, 1);
  assert.deepEqual(result.scope.required, []);
});

test('已有完整待办工程允许提出新模块，重新打开后已签署需求和工程文件保持原样', async t => {
  const { repo, workPath } = await routeFixture(t, 'nodejs', { expand: false });
  const project = { repo, workItem: workPath };
  const paths = ['docs/product.md',
    await put(repo, 'package.json', JSON.stringify({ name: 'todo', type: 'module', scripts: { start: 'node index.js' } })),
    await put(repo, 'index.js', "import { tasks } from './tasks.js';\nconsole.log(tasks(process.argv.slice(2)));\n"),
    await put(repo, 'tasks.js', '/** 以勾选前缀表示已经完成的事项。 */\nexport function tasks(rows) { return rows.map(text => ({ text, done: text.startsWith("✓") })); }\n')];
  /** 对比原始字节，检测阶段 2.5 对已有工程的越权改写。 */
  const snapshot = () => Promise.all(paths.map(path => readFile(join(repo, path))));
  const before = await snapshot();
  /** 每次从真实工作项读取版本，检测跨请求的持久化。 */
  async function run(input) {
    const state = await productExpansion(project);
    return input ? productExpansion({ ...project, input: { version: state.version, ...input } }) : state;
  }
  const p = scenario(cases.existing);
  await stageProposal(run, p);
  await run(answer(p, ['required', 'reserve']));
  const reopened = await run();
  assert.equal(reopened.status, 'confirmed');
  assert.deepEqual(reopened.scope.required[0].moduleIds, ['new-primary']);
  assert.equal(reopened.scope.reserve[0].title, '专注时段');
  assert.deepEqual(await snapshot(), before);
});
