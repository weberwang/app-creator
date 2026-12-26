import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeFixture } from './stage3-route-fixture.mjs';
import { expansionProposal, splitExpansion, expansionAudit, predictExpansion, prepareAudit, stageProposal } from './product-expansion-fixture.mjs';
import { miningPlan } from './stage2-gdd-fixture.mjs';
import { put, putJson } from './controller-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { productExpansion } from '../../skills/app-workflow-control/scripts/runtime/product-expansion.mjs';
import { expansionSource, expansionMarkdown, expansionState, advanceExpansion, inheritExpansionDraft } from '../../skills/app-workflow-control/scripts/runtime/product-expansion-record.mjs';
import { planGameProjectReturn } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { initializeWork, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertRequirementExploration, exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { v0ReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/v0-review.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { PROJECT_WORKSHOP_UI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 独立输入从头经过全部门禁，避免负例共享上一份未通过的草稿。 */
function validateFixture(source, proposal) {
  let record;
  /** 逐步提交真实操作，只有通过独立审查的版本才具有估算资格。 */
  function apply(input) {
    record = advanceExpansion(source, record, { version: expansionState(source, record).version, ...input });
    return expansionState(source, record);
  }
  const { space, selection } = splitExpansion(proposal, source.identity);
  apply({ action: 'explore', space });
  const sent = apply(predictExpansion(apply({ action: 'submit-space' })));
  apply({ action: 'assess', audit: expansionAudit(sent.spaceHash, sent.reviewIds) });
  return apply({ action: 'propose', selection });
}

/** 从真实阶段 2 结束处开始。独立的写入函数允许模拟两个窗口竞争同一版本。 */
async function setup(t, stack) {
  const { repo, workPath, scope, advance } = await routeFixture(t, stack, { expand: false });
  const work = loadWork(repo, workPath);
  const game = stack === 'phaser';
  const architecturePath = await put(repo, 'docs/architecture.md', game ? miningPlan : '## 模块规划\n结果页复用既有记录。');
  const target = { repo, workItem: workPath };
  const args = { projectPath: repo, workItemPath: workPath, projectId: work.projectId };
  /** 默认使用一次真实读取的版本，也允许调用方指定已过期的版本。 */
  async function run(input) {
    if (!input) return productExpansion(target);
    const before = await productExpansion(target);
    return productExpansion({ ...target, input: { version: before.version, ...input } });
  }
  return { repo, workPath, game, target, args, work, run, advance,
    show: () => callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath }) };
}

for (const stack of ['phaser', 'flutter']) {
  test(stack + ' 在产品确认后先做 2.5，工坊只确认本轮选择，技术方案冻结后仍复核范围', async t => {
    const { repo, workPath, game, run, show, advance, target, work, args } = await setup(t, stack);
    const original = await readFile(join(repo, 'docs/product.md'));
    const initial = await run();
    assert.equal(initial.status, 'missing');
    assert.equal(initial.game, game);
    // 两个独立视角都应从品类内的实际需求出发，避免盲包把设计引向替代产品。
    const brief = await productExpansion({ ...target, view: 'brief' });
    assert.match(brief.instruction, /品类.*用户身份.*自然配套.*规模成长.*验收步骤/);
    assert.match(brief.tasks[0].focus, game ? /玩家身份.*核心对象/ : /目标用户.*业务对象/);
    assert.match(brief.tasks[1].focus, game ? /资源取舍/ : /上下游需求/);
    assert.match(initial.instruction, /整体纠偏重新核对全案/);
    assert.match(inspect(target).next[0], /2\.5/);
    await assert.rejects(show(), /2\.5/);
    const proposal = expansionProposal(game);
    const { space, selection } = splitExpansion(proposal, initial.sourceId);
    await assert.rejects(run({ action: 'propose', selection }), /独立充分性审查/);
    const exploring = await run({ action: 'explore', space });
    assert.match(exploring.instruction, /同一定位.*验收步骤/);
    const frozen = await prepareAudit(run);
    const auditView = await productExpansion({ ...target, view: 'audit' });
    assert.match(auditView.instruction, /自然的扩展.*偏题.*revise/);
    assert.match(auditView.reviewLabels.elements, /用户点名.*配套/);
    assert.match(auditView.reviewLabels.polish, /记录本身就是目标/);
    await assert.rejects(show(), /独立.*审查/);
    const ready = await run({ action: 'assess', audit: expansionAudit(frozen.spaceHash, frozen.reviewIds) });
    assert.match(ready.instruction, /成长结果.*明确否定.*reject/);
    const spec = await putJson(repo, 'fixtures/expand.json', { action: 'propose', version: ready.version, selection });
    const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
    const result = JSON.parse(execFileSync(process.execPath, [cli, 'expand-product', '--repo', repo,
      '--work-item', workPath, '--spec', spec], { encoding: 'utf8', windowsHide: true }));
    assert.equal(result.metadata.productExpansion.status, 'review');
    assert.match(result.metadata.productExpansion.diagrams.journey, /执行操作.*-->/);
    assert.match(result.metadata.productExpansion.diagrams.relations, /传递结果[\s\S]*再次尝试/);
    assert.match(result.metadata.productExpansion.diagrams.systems[1].diagram, /读取记录.*比较变化/);
    await assert.rejects(show(), /等待用户/);
    const choices = [{ id: proposal.items[0].id, scope: 'required', adjustment: '仅存一条本地成绩' }];
    await withWorkshopMcp(repo, async call => {
      const board = await call('read_product_expansion', args);
      assert.ok(!board.isError, board.content[0].text);
      const { version } = board.structuredContent;
      assert.equal(board.structuredContent.graphs[0].kind, 'overview');
      assert.equal(board.structuredContent.graphs.filter(graph => graph.kind === 'plan').length, 3);
      assert.equal(board.structuredContent.proposal.exploration, undefined);
      assert.equal(board.structuredContent.proposal.items[0].assessment, undefined);
      assert.deepEqual(board.structuredContent.audit, { verdict: 'pass' });
      assert.equal(version, result.metadata.productExpansion.version);
      const answer = { ...args, plan: 'standard', version, choices };
      for (const patch of [{ version: initial.version }, { choices: [] }, { projectId: 'other' }, { choices: [{ id: 'other', scope: 'reject' }] }]) {
        assert.ok((await call('confirm_product_expansion', { ...answer, ...patch })).isError);
      }
      const approved = await call('confirm_product_expansion', answer);
      assert.ok(!approved.isError, approved.content[0].text);
      assert.equal(approved.structuredContent.status, 'confirmed');
      assert.doesNotMatch(approved.structuredContent.instruction, /本地成绩/);
      assert.ok((await call('confirm_product_expansion', answer)).isError);
    });
    const current = await run();
    assert.equal(current.scope.required[0].design, '仅存一条本地成绩');
    assert.equal(current.scope.required[0].assets, undefined);
    assert.ok(current.scope.required[0].redesign);
    assert.equal(current.scope.required[0].rules, undefined);
    assert.equal(current.scope.required[0].parameters, undefined);
    assert.equal(current.diagrams.systems[1].diagram, '');
    assert.doesNotMatch(current.diagrams.relations, /传递结果/);
    assert.deepEqual(await readFile(join(repo, 'docs/product.md')), original);
    const review = await show();
    const decision = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: review.token, decision: 'APPROVED' });
    await advance(decision);
    assert.equal(inspect(target).status, 'PASS');
    const path = expansionSource(work).path;
    const record = JSON.parse(await readFile(join(repo, path), 'utf8'));
    record.decision.choices[0].adjustment = '篡改为永久云同步';
    await putJson(repo, path, record);
    assert.equal(inspect(target).status, 'BLOCKED');
  });
}

/** 只使用输入要素与系统关系，验证没有预置品类也能提出独立系统和跨系统组合。 */
function mixedProposal() {
  const proposal = expansionProposal();
  const base = proposal.items[0];
  proposal.exploration = { ...proposal.exploration, essence: '通过改变回声次序探索不可见的通路',
    baseline: '目前只有一段可重复的节奏', minimum: '玩家能完成一轮回声匹配',
    elements: [...proposal.exploration.elements, { ...proposal.exploration.elements[0], name: '相位偏移', opportunity: '不同轮次的回声叠合能开启新的岔路' }],
    vision: '利用过去的声音构造另一条行进路径' };
  for (const vision of proposal.visions) vision.systemIds = ['echo'];
  proposal.flow = ['发出声音', '匹配回声'];
  proposal.systems = [
    { id: 'echo', existing: true, title: '回声', flow: proposal.flow, links: [{ to: 'memory', label: '采集片段' }] },
    { id: 'memory', existing: false, title: '声音记忆', flow: ['选取片段', '保存相位'], links: [{ to: 'weave', label: '提供片段' }] },
    { id: 'weave', existing: false, title: '时间编织', flow: ['重排片段', '开启新路'], links: [{ to: 'echo', label: '反馈新节奏' }] },
  ];
  proposal.items = [
    { ...base, id: 'clip', systemId: 'memory', moduleIds: ['new-memory'], category: '声音创作',
      title: '采样轨', design: '从已完成的节奏截取片段', plans: { lean: 'reject', standard: 'required', rich: 'required' } },
    { ...base, id: 'reshape', systemId: 'weave', moduleIds: ['new-weave'], category: '空间变化',
      title: '重构通路', method: 'combination', design: '将多个记忆片段叠放并改变通路', requires: ['clip'],
      plans: { lean: 'reject', standard: 'later', rich: 'optional' } },
    { ...base, id: 'length', systemId: 'echo', moduleIds: ['echo'], kind: 'scale', title: '延长节奏',
      design: '提供多种长度的回声', plans: { lean: 'reject', standard: 'optional', rich: 'required' } },
  ];
  return proposal;
}

test('原创混合玩法先画完整愿景再裁剪首版，原型数量和模块列表不成为上限', async t => {
  const { run } = await setup(t, 'phaser');
  const initial = await run();
  assert.equal(initial.elementHints.length, 28);
  assert.equal(Object.keys(initial.methodLabels).length, 14);
  assert.match(initial.instruction, /完整产品.*裁剪首版.*新系统/);
  const proposal = mixedProposal();
  const draft = await stageProposal(run, proposal);
  assert.equal(draft.sourceId, initial.sourceId);
  assert.doesNotMatch(draft.diagrams.journey, /声音记忆|时间编织/);
  assert.equal(draft.diagrams.vision, undefined);
  const direction = draft.graphs.find(graph => graph.itemId === 'reshape');
  assert.equal(direction.title, '重构通路');
  assert.ok(direction.edges.some(edge => edge.label === '前置'));
  assert.match(draft.diagrams.firstRelease, /采样轨 · 必做[\s\S]*延长节奏 · 可选/);
  assert.doesNotMatch(draft.diagrams.firstRelease, /重构通路|时间编织/);
  const answer = { action: 'confirm', plan: 'lean', userMessageRef: '独立选择组合',
    choices: [{ id: 'clip', scope: 'optional' }, { id: 'reshape', scope: 'required' }, { id: 'length', scope: 'reject' }] };
  await assert.rejects(run(answer), /必需依赖/);
  answer.choices[0].scope = 'required';
  const decided = await run(answer);
  assert.match(decided.diagrams.firstRelease, /重构通路/);
  assert.doesNotMatch(decided.diagrams.firstRelease, /延长节奏/);
  assert.match(expansionMarkdown(decided.scope), /必需设计 clip。候选模块 new-weave/);
  assert.doesNotMatch(expansionMarkdown(decided.scope), /延长节奏|相位偏移/);
});

test('无新增系统须说明取舍，极简产品允许保留原型，禁止空洞推演和无效依赖', () => {
  const source = { game: true, identity: 'f'.repeat(64), labels: expansionProposal().dimensions.map(row => row.label) };
  /** 每个反例独立变更一份输入。 */
  function check(change) {
    const proposal = mixedProposal();
    change(proposal);
    return validateFixture(source, proposal);
  }
  assert.throws(() => check(p => { delete p.exploration; }), /exploration|开放推演/);
  assert.throws(() => check(p => { p.exploration.essence = '已完成'; }), /产品定位与核心体验/);
  assert.throws(() => check(p => { p.items[0].reason = '无'; }), /推演依据/);
  assert.throws(() => check(p => { p.items[0].value = '通过'; }), /用户价值/);
  assert.throws(() => check(p => { delete p.exploration.directions.reverse; }), /逆向/);
  assert.throws(() => check(p => { p.exploration.rounds = []; }), /初步推演/);
  assert.throws(() => check(p => { p.items[2].kind = 'hint'; }), /kind|新增系统/);
  assert.throws(() => check(p => { p.items[0].requires = ['reshape']; }), /循环依赖/);
  assert.throws(() => check(p => { p.items[1].requires = ['ghost']; }), /不存在/);
  assert.throws(() => check(p => { p.items[1].plans.lean = 'required'; }), /必需依赖/);
  assert.throws(() => check(p => { for (const item of p.items) item.plans.rich = item.plans.standard; }), /三档方案/);
  /** 单系统可以只增量，也可以完全不加，均须交代原因。 */
  function minimal(p) {
    p.systems = [{ ...p.systems[0], links: [] }];
    p.items = p.items.slice(2);
  }
  assert.throws(() => check(minimal), /noNewSystemReason/);
  const result = check(p => {
    minimal(p);
    p.items = [];
    p.exploration.noNewSystemReason = '单次听觉实验以辨识相位为唯一目标，新系统会干扰测量。';
  });
  assert.equal(result.proposal.items.length, 0);
  assert.match(result.diagrams.firstRelease, /回声/);
});

test('缺少独立审查依据的签署原件保持只读，不能按未签署草稿重开', async t => {
  const { repo, target, work, run } = await setup(t, 'flutter');
  const source = expansionSource(work);
  const initial = await run();
  await putJson(repo, source.path, { identity: source.identity, proposal: expansionProposal(false),
    decision: { plan: 'lean', choices: [{ id: 'history', scope: 'reject' }], userMessageRef: '用户保持原范围' } });
  const original = await readFile(join(repo, source.path));
  await assert.rejects(run(), /已签署.*只读/);
  await assert.rejects(productExpansion({ ...target, input: { action: 'explore', version: initial.version, space: {} } }));
  assert.deepEqual(await readFile(join(repo, source.path)), original);
});

test('待补草稿能按已有版本重新推演，持续拓展保留设计身份并拦截过期操作', async t => {
  const { run, repo, work, show } = await setup(t, 'flutter');
  const source = expansionSource(work);
  const partial = expansionProposal(false);
  delete partial.exploration;
  await putJson(repo, source.path, { identity: source.identity, proposal: partial });
  const missing = await run();
  assert.match(missing.reworkReason, /开放推演/);
  assert.equal(missing.draftPath, source.path);
  await assert.rejects(show(), /2\.5/);
  const proposal = expansionProposal(false);
  const first = await stageProposal(run, proposal);
  await assert.rejects(run({ action: 'extend', patch: { items: [{ id: 'history', systemId: 'lost' }] } }), /保留原系统和设计 ID/);
  proposal.items.push({ ...proposal.items[0], id: 'batch', title: '并行比较', category: '自定义任务对照',
    method: 'reverse', kind: 'extend', systemId: 'task', moduleIds: ['compare-batches'] });
  const second = await stageProposal(run, proposal);
  assert.notEqual(first.version, second.version);
  assert.equal(first.sourceId, second.sourceId);
  await assert.rejects(run({ action: 'confirm', version: first.version }), /已变化/);
  assert.equal(second.status, 'review');
});

test('五种范围分别交接，储备与预留不进入首版正文，拒绝项不产出', async t => {
  const { run, work } = await setup(t, 'flutter');
  const proposal = expansionProposal(false);
  const scopes = ['required', 'optional', 'later', 'reserve', 'reject'];
  proposal.items = scopes.map((scope, i) => ({ ...proposal.items[0], id: 'id-' + i, title: '功能' + i,
    design: '范围' + i, core: i > 1, ...(i > 1 && { impact: '增加新的任务目的' }) }));
  const review = await stageProposal(run, proposal);
  const answer = { action: 'confirm', version: review.version, plan: 'rich', userMessageRef: '用户逐项选择',
    choices: proposal.items.map((item, i) => ({ id: item.id, scope: scopes[i] })) };
  const concurrent = await Promise.allSettled([run(answer), run(answer)]);
  assert.equal(concurrent.filter(x => x.status === 'fulfilled').length, 1);
  const result = await run();
  assert.equal(result.status, 'confirmed');
  const body = expansionMarkdown(result.scope);
  assert.match(body, /范围0[\s\S]*范围1/);
  assert.doesNotMatch(body, /范围[234]/);
  const planned = expansionMarkdown(result.scope, { planning: true });
  assert.match(planned, /后续版本[\s\S]*范围2/);
  assert.match(planned, /仅预留能力[\s\S]*范围3/);
  assert.doesNotMatch(planned, /范围4/);
  await assert.rejects(run({ action: 'propose', proposal }), /已答复/);
});

test('缺维度、伪造审批、乱序、缺范围或没有用户依据一律拒绝，核心变化须重审', async t => {
  const { run, show, target, work: targetWork } = await setup(t, 'phaser');
  const proposal = expansionProposal();
  const item = { ...proposal.items[0], core: true, impact: '改变首次任务的进入条件' };
  for (const patch of [{ dimensions: [] }, { recommended: 'skip' }, { plans: proposal.plans.slice(1) },
    { flow: ['空'] }, { items: [item, item] }, { items: [{ ...item, plans: { lean: 'reject' } }] },
    { items: [{ ...item, core: undefined }] }, { decision: 'APPROVED' }]) {
    assert.throws(() => validateFixture(expansionSource(targetWork), { ...proposal, ...patch }));
  }
  const review = await stageProposal(run, { ...proposal, items: [item] });
  const answer = { action: 'confirm', version: review.version, plan: 'standard', choices: [{ id: item.id, scope: 'optional' }] };
  await assert.rejects(run(answer), /真实用户/);
  await assert.rejects(run({ ...answer, userMessageRef: '本轮', choices: [{ id: item.id, scope: 'reject', adjustment: '仍然加入' }] }), /不采用/);
  assert.equal((await run({ ...answer, userMessageRef: '用户选择改变核心' })).status, 'replay');
  assert.match(inspect(target).next[0], /复审.*试玩/);
  await assert.rejects(show(), /核心体验/);
  await put(target.repo, 'prototype.html', '旧原型已经改写');
  await assert.rejects(run(), /依据已变化/);
});

test('工坊正式资源装配 2.5 卡和附件客户端', async () => {
  const result = await readAppWorkshopResource(PROJECT_WORKSHOP_UI.resourceUri, { sharedCardClient: true });
  assert.match(result.contents[0].text, /id="workshop-expansion"/);
  assert.match(result.contents[0].text, /window.mountWorkshopExpansion = function/);
  assert.match(result.contents[0].text, /confirm_product_expansion/);
  assert.match(result.contents[0].text, /save_product_expansion_draft/);
  assert.match(result.contents[0].text, /window\.expansionPlan = expansionPlan/);
  assert.match(result.contents[0].text, /window\.createExpansionCanvas/);
  assert.match(result.contents[0].text, /window\.createExpansionSelection/);
});

test('原始盲包隔离既有候选，独立审查必须基于同一版且不能自审，发散中不能提前定成本', async t => {
  const { run, target, show } = await setup(t, 'flutter');
  const initial = await run();
  const brief = () => productExpansion({ ...target, view: 'brief' });
  const raw = await brief();
  const { space, selection } = splitExpansion(expansionProposal(false), initial.sourceId);
  await assert.rejects(run({ action: 'explore', space: { ...space, plans: selection.plans } }), /plans/);
  await assert.rejects(run({ action: 'explore', space: { ...space, items: [{ ...space.items[0], cost: '先按成本删减' }] } }), /cost/);
  await run({ action: 'explore', space });
  assert.deepEqual(await brief(), raw);
  assert.doesNotMatch(JSON.stringify(raw), /回顾系统|回顾变化|重试操作/);
  await assert.rejects(run({ action: 'estimate', selection }), /独立充分性审查/);
  const frozen = await run({ action: 'submit-space' });
  assert.equal(frozen.status, 'blind');
  assert.equal(frozen.space, undefined);
  await assert.rejects(productExpansion({ ...target, view: 'audit' }));
  await assert.rejects(productExpansion({ ...target, view: 'branch', id: 'history' }));
  const blind = await productExpansion({ ...target, view: 'blind' });
  assert.deepEqual(blind.productRef, raw.productRef);
  assert.doesNotMatch(JSON.stringify(blind), /回顾系统|回顾变化|重试操作/);
  await assert.rejects(run({ action: 'assess', audit: expansionAudit(frozen.spaceHash, frozen.reviewIds) }));
  const self = predictExpansion(blind);
  self.prediction.reviewer = space.perspectives[0].author;
  await assert.rejects(run(self), /设计作者/);
  const sent = await run(predictExpansion(blind));
  assert.equal(sent.structure, 'validated');
  assert.equal(sent.status, 'auditing');
  assert.equal(sent.audit, undefined);
  const pack = await productExpansion({ ...target, view: 'audit' });
  assert.deepEqual(pack.productRef, raw.productRef);
  assert.equal(pack.spaceHash, sent.spaceHash);
  assert.equal(pack.selection, undefined);
  const audit = expansionAudit(sent.spaceHash, sent.reviewIds);
  for (const patch of [{ reviewer: space.perspectives[0].author }, { reviewer: '中途替换的审查者' }, { directions: [] },
    { counterexamples: [] }, { spaceHash: '1'.repeat(64) },
    { checks: Object.fromEntries(Object.keys(audit.checks).map(id => [id, '一切符合要求'])) },
    { gaps: [{ targetId: 'product', reason: '存在未展开方向', action: '继续推演' }] }]) {
    await assert.rejects(run({ action: 'assess', audit: { ...audit, ...patch } }));
  }
  await assert.rejects(show(), /独立审查/);
  await run({ action: 'assess', audit });
  await assert.rejects(run({ action: 'propose', selection: { ...selection, items: [{ ...selection.items[0], core: true }] } }), /core/);
  assert.equal((await run()).status, 'ready');
  assert.equal((await run({ action: 'propose', selection })).status, 'review');
});

test('真实工坊跨版本保存草稿、定向补探、恢复已排除和改写，旧窗口不能覆盖', async t => {
  const { run, args, target, repo, show } = await setup(t, 'phaser');
  const proposal = mixedProposal();
  const first = await stageProposal(run, proposal);
  const draft = { plan: 'rich', edits: [{ id: 'length', scope: 'reject' }, { id: 'clip', scope: 'required', adjustment: '只储存一个自选片段' }] };
  const payload = { ...args, version: first.version, draftVersion: first.draftVersion, draft };
  await withWorkshopMcp(repo, async call => {
    const saved = await call('save_product_expansion_draft', payload);
    assert.ok(!saved.isError, saved.content[0].text);
    assert.notEqual(saved.structuredContent.draftVersion, payload.draftVersion);
    assert.doesNotMatch(saved.structuredContent.instruction, /draftVersion|version|\{|\}/);
    assert.ok((await call('save_product_expansion_draft', payload)).isError);
    assert.ok((await call('save_product_expansion_draft', { ...payload, projectId: 'other' })).isError);
  });
  assert.deepEqual((await run()).draft, draft);
  const local = await productExpansion({ ...target, view: 'branch', id: 'clip' });
  assert.deepEqual(local.items.map(row => row.id), ['clip', 'reshape']);
  assert.deepEqual(local.draft.edits, [draft.edits[1]]);
  assert.doesNotMatch(local.diagrams.local, /延长节奏/);
  const system = await productExpansion({ ...target, view: 'system', id: 'memory', limit: 1 });
  assert.deepEqual(system.items.map(row => row.id), ['clip']);
  assert.deepEqual(system.systems.map(row => row.id), ['echo', 'memory', 'weave']);
  assert.match(system.diagrams.local, /采集片段[\s\S]*提供片段/);
  assert.deepEqual(system.draft.edits, [draft.edits[1]]);
  await assert.rejects(productExpansion({ ...target, view: 'system', id: 'clip' }), /系统 ID/);
  const page = await productExpansion({ ...target, view: 'page', offset: 2, limit: 1 });
  assert.deepEqual(page.items.map(row => row.id), ['length']);
  const request = { targetType: 'item', targetId: 'reshape', action: '继续拓展', note: '拓展新路径' };
  const requested = await run({ action: 'draft', draft: { ...draft, request }, draftVersion: page.draftVersion });
  assert.match((await run()).instruction, /draft.request/);
  const extension = { action: 'extend', patch: { items: [{ id: 'reshape', design: '进一步推演节奏如何改变路径' }] } };
  await assert.rejects(run(extension), /草稿版本/);
  await assert.rejects(run({ action: 'extend', draftVersion: requested.draftVersion,
    patch: { items: [{ id: 'length', design: '修改了其他方向' }] } }), /指定方向/);
  const opened = await run({ ...extension, draftVersion: requested.draftVersion });
  assert.equal(opened.status, 'exploring');
  assert.equal(opened.proposal, undefined);
  assert.equal(opened.estimates, undefined);
  assert.deepEqual(opened.draft, draft);
  await assert.rejects(show(), /2\.5/);
  const frozen = await prepareAudit(run);
  const ready = await run({ action: 'assess', audit: expansionAudit(frozen.spaceHash, frozen.reviewIds) });
  assert.deepEqual(frozen.reviewIds, ['reshape']);
  assert.deepEqual(ready.estimates.items.map(row => row.id), ['clip', 'length']);
  const selection = splitExpansion(proposal, first.sourceId).selection;
  const result = await run({ action: 'propose', selection: { ...selection, items: [selection.items[1]] } });
  assert.deepEqual(result.draft, draft);
  const choices = [draft.edits[1], { id: 'reshape', scope: 'optional' }, draft.edits[0]];
  const answer = { ...args, version: result.version, plan: 'rich', choices };
  await withWorkshopMcp(repo, async call => {
    const read = (await call('read_product_expansion', args)).structuredContent;
    assert.deepEqual(read.draft, draft);
    assert.ok((await call('confirm_product_expansion', answer)).isError);
    const reply = await call('confirm_product_expansion', { ...answer, draftVersion: read.draftVersion });
    assert.ok(!reply.isError, reply.content[0].text);
    assert.equal(reply.structuredContent.status, 'confirmed');
    assert.deepEqual(reply.structuredContent.scope.excludedIds, ['length']);
    assert.equal(reply.structuredContent.scope.required[0].design, draft.edits[1].adjustment);
    assert.equal(reply.structuredContent.scope.optional[0].prerequisites[0].recheck, true);
  });
  await assert.rejects(run({ action: 'extend', patch: { items: [] } }), /已答复/);
});

test('阶段 2 换版只带回内容与归属相同的真实决定，不继承原签署及失效设计', async t => {
  const { run, repo, work } = await setup(t, 'phaser');
  const proposal = mixedProposal();
  const first = await stageProposal(run, proposal);
  const choices = [{ id: 'clip', scope: 'required', adjustment: '选取一个完整乐句' },
    { id: 'reshape', scope: 'later' }, { id: 'length', scope: 'reject' }];
  await run({ action: 'confirm', plan: 'lean', choices, userMessageRef: '正式选择' });
  const next = planGameProjectReturn(repo, work, 2, '修订核心操作');
  next.gameStageRefs[2] = { ...work.gameStageRefs[2], sha256: 'a'.repeat(64) };
  const source = expansionSource(next);
  const { space } = splitExpansion(proposal, source.identity);
  space.items[1].design = '改用手势绘制路径';
  const record = { space };
  inheritExpansionDraft(repo, next, source, record);
  assert.deepEqual(record.draft.edits, [choices[0], choices[2]]);
  assert.equal(record.inheritedFrom.sourceId, first.sourceId);
  assert.equal(record.decision, undefined);
  assert.equal((await run()).status, 'confirmed');
});

test('系统图保留分支和回路，过滤未采用系统，拒绝悬空关系与缺少系统规则的提案', async t => {
  const { run, work } = await setup(t, 'flutter');
  const source = expansionSource(work);
  const proposal = expansionProposal(false);
  const [task, report] = proposal.systems;
  const [item] = proposal.items;
  for (const systems of [[], [task, task], [task], [task, { ...report, links: [{ to: 'lost', label: '无效目标' }] }],
    [task, { ...report, flow: ['只有一步'] }]]) {
    assert.throws(() => validateFixture(source, { ...proposal, systems }), { name: 'WorkflowError' });
  }
  for (const patch of [{ rules: '' }, { scale: '' }, { parameters: '待定' }, { verification: '' },
    { systemId: 'not-real' }, { moduleIds: [] }, { moduleIds: ['orders', 'orders'] }]) {
    assert.throws(() => validateFixture(source, { ...proposal, items: [{ ...item, ...patch }] }), { name: 'WorkflowError' });
  }
  task.links.push({ to: 'bonus', label: '计入奖励' });
  proposal.systems.push({ id: 'bonus', title: '额外积分', existing: false, flow: ['计算奖励', '更新余额'], links: [] });
  proposal.items.push({ ...item, id: 'coin', systemId: 'bonus', title: '额外奖励' });
  const draft = await stageProposal(run, proposal);
  assert.match(draft.diagrams.relations, /S0 -->.*S1[\s\S]*S0 -->.*S2[\s\S]*S1 -->.*S0/);
  const approved = await run({ action: 'confirm', plan: 'standard', userMessageRef: '只保留结果回顾',
    choices: [{ id: 'history', scope: 'required' }, { id: 'coin', scope: 'reject' }] });
  assert.doesNotMatch(approved.diagrams.relations, /奖励|积分/);
  const markdown = expansionMarkdown(approved.scope);
  assert.match(markdown, /~~~mermaid[\s\S]*回顾系统[\s\S]*初步参数/);
  assert.doesNotMatch(markdown, /额外奖励|更新余额/);
});

test('绑定 2.5 后只核对模块差异，继承设计不重复询问，冲突不能流入制作', async t => {
  const { repo, run, show, advance } = await setup(t, 'phaser');
  const proposal = expansionProposal();
  const item = proposal.items[0];
  const scopes = ['required', 'optional', 'later', 'reserve', 'reject', 'required'];
  proposal.items = scopes.map((scope, i) => ({ ...item, id: 'D-' + i, design: '独立设计内容' + i,
    moduleIds: i === 5 ? ['elsewhere'] : item.moduleIds }));
  await stageProposal(run, proposal);
  await run({ action: 'confirm', plan: 'standard', userMessageRef: '确认各项', choices: scopes.map((scope, i) => ({ id: 'D-' + i, scope })) });
  const card = await show();
  await advance(await callStage3ReviewTool(repo, 'submit_stage3_review', { token: card.token, decision: 'APPROVED' }));
  const init = await initializeWork({ repo, args: { id: 'orders', type: 'MODULE', stack: 'phaser', objective: '查看订单变动' } });
  const workItem = init.metadata.workItemPath;
  const work = loadWork(repo, workItem);
  const args = { repo, workItem, loadWork };
  const analysis = { action: 'analyze', flow: ['查看结果', '返回订单'], analysis: '沿用已确认的对照设计',
    recommendation: '在订单页细化首次无记录状态', assistantMessageRef: '已展示订单模块的差异' };
  /** 每次按实际版本写入，确保错误来自归属判断。 */
  async function update(row, scope = 'module') {
    const current = await exploreRequirements({ ...args, scope });
    const basisSha256 = current.metadata.requirementExploration[scope].basisSha256;
    const spec = await putJson(repo, 'fixtures/module-only.json', { ...row, basisSha256 });
    return (await exploreRequirements({ ...args, scope, spec })).metadata.requirementExploration;
  }
  const initial = init.metadata.requirementExploration;
  assert.equal(initial.project.state, 'inherited');
  assert.deepEqual(initial.module.inherited.map(row => row.id), ['D-0', 'D-1']);
  assert.equal(initial.module.playDepthRequired, undefined);
  assert.throws(() => assertRequirementExploration(repo, work), /当前模块/);
  await assert.rejects(update(analysis, 'project'), /只读/);
  const settled = await update(analysis);
  assert.equal(settled.module.state, 'settled');
  assert.doesNotThrow(() => assertRequirementExploration(repo, work));
  const detail = { id: 'M-1', title: '首次无记录', design: '首次隐藏对比列', decisionType: 'suggestion',
    priority: 'recommended', benefit: '避免误读', cost: '一个状态', impact: '仅订单页',
    delta: { kind: 'deepen', designId: 'D-0', reason: '原设计没有明确首局行为' } };
  /** 展示一项待确认差异。 */
  const propose = change => update({ ...analysis, action: 'propose', proposals: [{ ...detail, ...change }] });
  for (const invalid of [{ id: 'D-0' }, { id: 'D-4' }, { delta: undefined }, { design: '独立设计内容0。' },
    ...['D-2', 'D-3', 'D-4', 'D-5'].map(designId => ({ delta: { ...detail.delta, designId } }))]) await assert.rejects(propose(invalid));
  await propose({});
  const snapshot = v0ReviewSnapshot(readAppWorkshop(repo, { workItemPath: workItem }));
  assert.equal(snapshot.requirementExploration.module.proposals[0].delta.designId, 'D-0');
  const picked = await update({ action: 'decide', userMessageRef: '接受首次隐藏', choices: [{ id: 'M-1', decision: 'accepted' }] });
  assert.equal(picked.handoff[0].delta.kind, 'deepen');
  await propose({ id: 'M-2', design: '只在云端保留成绩', delta: { ...detail.delta, kind: 'conflict' } });
  const conflict = await update({ action: 'decide', userMessageRef: '确认有冲突', choices: [{ id: 'M-2', decision: 'accepted' }] });
  assert.deepEqual(conflict.handoff.map(row => row.id), ['M-1']);
  assert.equal(conflict.conflicts[0].id, 'M-2');
  assert.throws(() => assertRequirementExploration(repo, work), /冲突/);
});
