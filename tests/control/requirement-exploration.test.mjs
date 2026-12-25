import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFixture, putJson, runEngineeringStage } from './controller-fixture.mjs';
import { prepareImplementation } from './module-phase-fixture.mjs';
import { setup as reviewFixture } from './stage5-review-fixture.mjs';
import { advanceVisual, assessChange, initializeWork, inspect, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { explorationInstruction, exploreRequirements, requirementExploration } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { bindMonetizationSource } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { currentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements.mjs';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';
import { assertPendingContinuationTarget } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-review.mjs';

/** 一条可讨论的机制建议，优先级再高也没有批准效力。 */
function suggestion(id) {
  return { id, title: '满包处理 ' + id, priority: 'essential', decisionType: 'suggestion', design: '满包停手并自动返航',
    benefit: '避免丢矿', cost: '增加一次容量判断和导航', impact: '联动背包和矿脉' };
}

/** 模拟一次同时展示开发顺序和首模块推荐的助手消息，两个范围分别登记。 */
function presentation(scope) {
  const recommendation = scope === 'project' ? '先打通开采和回营出售，便于尽早验证收益循环。'
    : '建议满包即停并保留余矿，避免玩家丢失产出。';
  const flow = scope === 'project' ? ['采矿', '回营出售'] : ['按住开采', '矿石入包', '满包即停'];
  const monetization = { recommendation: '保留免费采矿', reason: '首轮应能靠卖矿完成升级' };
  return { flow, monetization, recommendation, assistantMessageRef: '助手展示采矿顺序和满包设计' };
}

/** 广告只作为待确认的候选，不预设渠道已经允许真实接入。 */
function adSuggestion() {
  return { ...suggestion('reward'), decisionType: 'monetization', title: '临时扩容',
    design: '自愿观看广告临时加一格', question: '是否增加自愿观看广告的扩容选项？',
    offer: { mode: 'ads', channel: '首版 Web', flow: ['背包满', '自愿观看', '确认完成', '临时加一格'],
      limits: '每次下矿一次，已购免广告用户不展示', fallback: '关闭或失败可直接回营', verification: '重复回调只扩容一次' } };
}

/** 隔离对话和实际 V1 决定目录，每次修改前从公共读取入口取得当前依据。 */
async function setup(t, options = {}) {
  const { repo, workPath: workItem, result } = await createFixture({ id: 'mining', type: 'MODULE', ...options });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'reviews');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  let index = 0;
  /** 保留可指定的旧摘要，以覆盖同一轮两个提交的竞争。 */
  async function run(scope, update, path = workItem) {
    const args = { repo, workItem: path, scope, loadWork };
    const before = await exploreRequirements(args);
    if (!update) return before;
    const basisSha256 = before.metadata.requirementExploration[scope].basisSha256;
    const shown = ['analyze', 'propose'].includes(update.action) ? presentation(scope) : {};
    const spec = await putJson(repo, 'round-' + ++index + '.json', { basisSha256, ...shown, ...update });
    return exploreRequirements({ ...args, spec });
  }
  /** 使用实际评估和登记入口，验证变更归档与文档同步不会改写讨论。 */
  async function register(change, extra = {}) {
    const plan = { reason: '落实用户明确要求', paths: ['lib/rule.dart'], changes: [change], ...extra };
    const spec = await putJson(repo, 'change.json', plan);
    const { impact } = assessChange({ repo, workItem, spec }).metadata;
    plan.assessment = { basisSha256: impact.basisSha256, noDisplayReason: '仅业务规则' };
    await putJson(repo, spec, plan);
    return reviseModule({ repo, workItem, spec });
  }
  return { repo, workItem, result, run, register };
}

/** 同一对象各版以不同编号登记，保留来源和真实复验条件。 */
function capacity(id, before, after) {
  return { id, kind: 'feature', object: '背包/容量', before, after, source: '用户要求 ' + id,
    consumers: ['开采'], verification: ['达到容量后停止入包'] };
}

test('首次启动主动推荐两级 V0，讨论和部分采纳不改工作项、正式文档或生产分析', async t => {
  const { repo, workItem, result, run } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  const initial = result.metadata.requirementExploration;
  assert.equal(initial.project.state, 'suggest');
  assert.equal(initial.module.state, 'suggest');
  assert.match(result.next.join(''), /项目全局.*开发顺序.*当前模块专项设计/);
  assert.match(result.next.join(''), /主动交流一次.*先向用户展示.*assistantMessageRef/);
  const original = await readFile(join(repo, workItem));
  const before = await run('project');
  assert.equal(before.changed, false);
  assert.equal(existsSync(join(repo, '.workflow-control/requirement-exploration')), false);
  await run('project', { action: 'propose', analysis: '先打通核心，再做任务', proposals: [suggestion('quests')] });
  const decided = await run('project', { action: 'decide', userMessageRef: '用户选择 1',
    choices: [{ id: 'quests', decision: 'deferred' }] });
  assert.equal(decided.metadata.requirementExploration.project.state, 'deferred');
  assert.match(decided.next.join(''), /当前模块.*跨模块联动/);
  const proposals = ['stop', 'auto', 'drop'].map(suggestion);
  const first = await run('module', { action: 'propose', analysis: '满包时保留矿脉', proposals });
  assert.deepEqual(first.metadata.requirementExploration.handoff, []);
  assert.match(first.next[0], /等待用户勾选、修改并确认/);
  await run('module', { action: 'propose', analysis: '更新推荐', proposals: [{ ...suggestion('stop'), design: '满包停手并标记营地' }] });
  const selection = { action: 'decide', userMessageRef: '用户选择 2',
    choices: [{ id: 'stop', decision: 'accepted', adjustment: '只停手，保留余矿' }, { id: 'auto', decision: 'declined' }] };
  const partial = await run('module', selection);
  const view = partial.metadata.requirementExploration;
  assert.equal(view.module.state, 'discussing');
  assert.match(partial.next[0], /模块建议待确认/);
  assert.equal(view.module.recommendation, presentation('module').recommendation);
  assert.equal(view.project.recommendation, presentation('project').recommendation);
  assert.ok(!JSON.stringify(view).includes('助手展示采矿顺序和满包设计'));
  assert.deepEqual(view.module.proposals.map(row => row.decision), ['accepted', 'declined', 'pending']);
  assert.deepEqual(view.handoff, [{ scope: 'module', id: 'stop', title: '满包处理 stop', design: '只停手，保留余矿', userMessageRef: '用户选择 2' }]);
  const final = await run('module', { action: 'decide', userMessageRef: '用户选择 3', choices: [{ id: 'drop', decision: 'deferred' }] });
  assert.equal(final.metadata.requirementExploration.module.state, 'settled');
  const check = inspect({ repo, workItem });
  assert.deepEqual(check.metadata.requirementExploration.handoff, view.handoff);
  assert.doesNotMatch(check.next.join(''), /主动分析当前模块/);
  const card = readAppWorkshopStage(repo, { stageId: 'scene-production', workItemPath: workItem, visualStage: 'V0' });
  assert.deepEqual(card.requirementExploration, check.metadata.requirementExploration);
  assert.deepEqual(card.requirementExploration.module.flow, presentation('module').flow);
  assert.deepEqual(card.reviews, []);
  assert.equal(card.productionAnalysis.status, 'missing');
  const formal = currentRequirements(repo, workItem, loadWork, verifyFoundation);
  assert.doesNotMatch(JSON.stringify(formal.metadata.markdown), /只停手|自动返航|满包处理/);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('流程节点须为两到七条短语，禁止缺项、占位、换行及超长内容', async t => {
  const { run } = await setup(t);
  const analysis = '核对矿石入包和返回营地';
  for (const flow of [undefined, '采矿→回营', ['采矿'], ['采矿', '待定'], ['采矿', '回\n营'],
    ['采矿', '矿'.repeat(25)], Array(8).fill('采矿')]) {
    await assert.rejects(run('module', { action: 'analyze', analysis, flow }), /flow/);
  }
  const flow = ['采矿', '回营', '💎'.repeat(24)];
  const saved = await run('module', { action: 'analyze', analysis, flow });
  assert.deepEqual(saved.metadata.requirementExploration.module.flow, flow);
});

test('只有内部结论、缺展示出处或使用占位内容均不满足两级 V0，失败不落盘', async t => {
  const { repo, run } = await setup(t);
  for (const scope of ['project', 'module']) {
    for (const round of [{ action: 'analyze' }, { action: 'propose', proposals: [suggestion('tip')] }]) {
      const input = { ...round, analysis: '核对可用容量和收取时机' };
      await assert.rejects(run(scope, { ...input, recommendation: undefined }), /recommendation/);
      await assert.rejects(run(scope, { ...input, recommendation: input.analysis }), /推荐及理由/);
      await assert.rejects(run(scope, { ...input, assistantMessageRef: undefined }), /assistantMessageRef/);
      await assert.rejects(run(scope, { ...input, assistantMessageRef: '已展示' }), /assistantMessageRef/);
    }
  }
  // 获取跨工作项锁可能创建父目录。拒绝的输入不得留下任何讨论记录。
  const directory = join(repo, '.workflow-control/requirement-exploration');
  assert.deepEqual(existsSync(directory) ? await readdir(directory) : [], []);
});

test('核心取舍和新盈利需要具体问题，助手推荐不能当作答复，未答复部分不进入交接', async t => {
  const { repo, workItem, run } = await setup(t);
  const analysis = '原版满包后停手，自动返航与广告扩容都需要用户取舍';
  await run('project', { action: 'analyze', analysis });
  const core = { ...suggestion('return'), decisionType: 'core', question: '满包后留在原地还是自动返航？' };
  const ad = adSuggestion();
  const propose = { action: 'propose', analysis, proposals: [core, ad] };
  for (const row of propose.proposals) {
    await assert.rejects(run('module', { ...propose, proposals: [{ ...row, question: undefined }] }), /question/);
  }
  await assert.rejects(run('module', { ...propose, proposals: [{ ...core, decisionType: 'auto' }] }), /decisionType/);
  const { metadata, next } = await run('module', propose);
  assert.deepEqual(metadata.requirementExploration.handoff, []);
  assert.doesNotMatch(next.join(''), /继续当前模块对话|主动分析当前模块/);
  const choice = { action: 'decide', choices: [{ id: 'return', decision: 'accepted' }] };
  // 后续展示不能让旧助手消息成为合法的用户答复，也不能替用户关闭问题。
  await run('module', { action: 'analyze', analysis: '补充回营路径断线恢复', assistantMessageRef: '助手第二轮补充恢复机制' });
  await assert.rejects(run('module', { ...choice, userMessageRef: presentation('module').assistantMessageRef }), /不能代替用户答复/);
  const accepted = await run('module', { ...choice, userMessageRef: '用户选择自动返航' });
  assert.deepEqual(accepted.metadata.requirementExploration.handoff.map(row => row.id), ['return']);
  const current = inspect({ repo, workItem });
  assert.doesNotMatch(current.next.join(''), /继续当前模块对话|主动分析当前模块/);
  assert.equal(current.metadata.requirementExploration.module.proposals[1].decision, 'pending');
  await run('module', { action: 'decide', choices: [{ id: 'reward', decision: 'declined' }], userMessageRef: '用户拒绝广告' });
  assert.deepEqual(inspect({ repo, workItem }).metadata.requirementExploration.handoff.map(row => row.id), ['return']);
});

test('项目讨论跨模块复用，模块、项目、技术栈和批准版本彼此隔离，并发结果不得相互覆盖', async t => {
  const { repo, workItem, run } = await setup(t);
  const other = await initializeWork({ repo, args: { type: 'MODULE', id: 'store', stack: 'flutter', objective: '出售矿石' } });
  const path = other.metadata.workItemPath;
  const project = { action: 'propose', analysis: '两端共用背包', proposals: [suggestion('bag')] };
  const saved = await run('project', project);
  const first = saved.metadata.requirementExploration.project;
  const second = (await run('project', undefined, path)).metadata.requirementExploration.project;
  assert.deepEqual(second.proposals, first.proposals);
  const decide = { action: 'decide', userMessageRef: '用户答复', choices: [{ id: 'bag', decision: 'accepted' }] };
  const results = await Promise.allSettled([run('project', { ...decide, basisSha256: first.basisSha256 }),
    run('project', { ...decide, basisSha256: second.basisSha256 }, path)]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  assert.match(results.find(row => row.status === 'rejected').reason.message, /依据已变化/);
  await run('module', { action: 'analyze', analysis: '开采后立即入包，满包时保持余矿' });
  const current = (await run('module', undefined, path)).metadata.requirementExploration;
  assert.equal(current.project.state, 'settled');
  assert.equal(current.module.state, 'suggest');
  assert.equal(current.handoff[0].scope, 'project');
  const work = loadWork(repo, workItem);
  for (const patch of [{ projectId: 'other' }, { stack: 'expo' }, { productProjectRef: { path: 'project.json', sha256: 'a'.repeat(64) } }]) {
    const isolated = requirementExploration(repo, { ...work, ...patch }, workItem);
    assert.deepEqual(isolated.handoff, []);
    assert.equal(isolated.module.revision, 0);
  }
});

test('登记、替换与撤回只更新当前明确要求，文档同步不重开探索或代签', async t => {
  const { repo, workItem, register, run } = await setup(t);
  await run('project', { action: 'analyze', analysis: '优先验证开采到入包的完整路径' });
  const first = { ...capacity('small', '初始容量', '容量八格'), kind: 'product', resolution: 'sync-only' };
  const result = await register(first);
  assert.ok(result.metadata.currentRequirements?.workingFiles?.PRD, result.metadata.documentSyncError);
  const view = inspect({ repo, workItem }).metadata.requirementExploration;
  assert.equal(view.project.state, 'settled');
  assert.equal(view.module.state, 'suggest');
  assert.deepEqual(view.handoff, []);
  assert.deepEqual(view.explicitChanges, [{ id: 'small', object: first.object, source: first.source, after: first.after,
    kind: first.kind, resolution: first.resolution, consumers: first.consumers, verification: first.verification, status: 'pending' }]);
  await run('module', { action: 'propose', analysis: '按当前容量检查满包处理', proposals: [suggestion('stop')] });
  const updated = { ...first, id: 'medium', before: first.after, after: '容量十格' };
  await register(updated);
  const next = inspect({ repo, workItem });
  assert.equal(next.metadata.requirementExploration.module.state, 'discussing');
  assert.doesNotMatch(next.next.join(''), /继续当前模块对话|主动分析项目全局/);
  assert.deepEqual(next.metadata.requirementExploration.explicitChanges.map(row => row.after), [updated.after]);
  assert.doesNotMatch(JSON.stringify(next.metadata.requirementExploration.explicitChanges), /容量八格/);
  await register({ ...capacity('remove', updated.after, updated.before), kind: 'withdraw' });
  const withdrawn = (await run('module')).metadata.requirementExploration;
  assert.deepEqual(withdrawn.explicitChanges, []);
  assert.equal(withdrawn.module.revision, 1);
  assert.deepEqual(withdrawn.handoff, []);
});

test('完成后同工作项新批次沿用采纳，当前要求优先展示待验证值，撤回后保留已生效版本', async t => {
  const { repo, workItem, register, run } = await setup(t);
  await run('module', { action: 'propose', analysis: '处理满包', proposals: [suggestion('stop')] });
  const accepted = await run('module', { action: 'decide', userMessageRef: '用户答复', choices: [{ id: 'stop', decision: 'accepted' }] });
  const binding = { repo, workItem };
  await prepareImplementation(repo, workItem);
  await register(capacity('base', '初始容量', '容量八格'));
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  await transitionWork({ ...binding, to: 'PASSED', args: {} });
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  const next = await register(capacity('extra', '容量八格', '容量十格'), { refreshPlan: true });
  assert.equal(next.metadata.route.action, 'new-batch');
  const current = inspect(binding);
  const view = current.metadata.requirementExploration;
  assert.equal(view.project.state, 'settled');
  assert.equal(view.module.state, 'settled');
  assert.deepEqual(view.handoff, accepted.metadata.requirementExploration.handoff);
  assert.deepEqual(view.explicitChanges.map(row => [row.after, row.status]), [['容量十格', 'pending']]);
  assert.doesNotMatch(current.next.join(''), /主动分析项目全局|主动分析当前模块/);
  await register({ ...capacity('remove', '容量十格', '容量八格'), kind: 'withdraw' });
  const restored = inspect(binding).metadata.requirementExploration;
  assert.deepEqual(restored.explicitChanges.map(row => [row.after, row.status]), [['容量八格', 'effective']]);
  assert.deepEqual(restored.handoff, view.handoff);
  const other = requirementExploration(repo, { ...loadWork(repo, workItem), productionBatchId: 'other' }, workItem);
  assert.deepEqual(other.handoff, []);
});

test('独立机制复用全局选择，未决时只提示等待且未采纳项不交接', async t => {
  const { repo, workItem, register, run } = await setup(t);
  await run('project', { action: 'analyze', analysis: '先跑通采矿，再补充任务进度' });
  const created = await register({ ...capacity('quests', '尚无任务', '追踪任务进度'), object: '任务/进度', kind: 'new-module' },
    { newModule: { id: 'quests', objective: '追踪独立任务进度' } });
  const path = created.metadata.workItemPath;
  assert.equal(created.metadata.requirementExploration.project.state, 'settled');
  assert.equal(created.metadata.requirementExploration.module.state, 'suggest');
  assert.match(created.next.join(''), /explicitChanges.*主动分析当前模块/);
  assert.match(created.next.join(''), /主动展示推荐设计及理由/);
  assert.equal(inspect({ repo, workItem }).metadata.requirementExploration.project.state, 'settled');
  await run('project', { action: 'propose', analysis: '规划共用能力', proposals: [suggestion('bag'), suggestion('reward')] });
  await run('project', { action: 'decide', userMessageRef: '用户答复', choices: [{ id: 'bag', decision: 'accepted' }] });
  const next = inspect({ repo, workItem: path });
  const view = next.metadata.requirementExploration;
  assert.equal(view.project.state, 'discussing');
  assert.deepEqual(view.handoff.map(row => row.id), ['bag']);
  assert.deepEqual(view.explicitChanges.map(row => row.id), ['quests']);
  assert.equal(next.next.length, 1);
  assert.match(next.next[0], /项目建议待确认/);
  assert.doesNotMatch(next.next[0], /继续项目全局对话|主动分析当前模块/);
  assert.match((await run('project', undefined, path)).next[0], /继续项目全局对话/);
  assert.deepEqual(inspect({ repo, workItem }).metadata.requirementExploration.explicitChanges, []);
});

test('明确要求保留功能、实体与复验关联，不夹带历史快照或审阅引用', async t => {
  const { repo, workItem } = await setup(t);
  const detail = { ...capacity('add', '仅重量', '按格计数'), kind: 'shared-add', entityId: 'Bag',
    functionIds: ['collect'], fields: ['slots'], status: 'effective' };
  const work = { ...loadWork(repo, workItem), moduleChanges: [{ ...detail, acceptanceRef: { path: 'private.json' } }] };
  const view = requirementExploration(repo, work, workItem);
  const { before, ...expected } = detail;
  assert.deepEqual(view.explicitChanges, [expected]);
  assert.deepEqual(view.handoff, []);
});

test('V0 两级都必须有盈利推荐，策略缺少流程、边界、验收或夹带授权一律不登记', async t => {
  const { run } = await setup(t);
  const analysis = '采矿中不打断，满包后再提供选择';
  for (const scope of ['project', 'module']) {
    for (const monetization of [undefined, { recommendation: '免费' }, { recommendation: '免费', reason: '免费' }]) {
      await assert.rejects(run(scope, { action: 'analyze', analysis, monetization }), /monetization|单独说明理由/);
    }
  }
  const row = adSuggestion();
  for (const patch of [{ mode: 'other' }, { channel: '' }, { flow: ['看广告'] }, { limits: '待定' },
    { fallback: undefined }, { verification: '' }, { live: true }]) {
    await assert.rejects(run('module', { action: 'propose', analysis,
      proposals: [{ ...row, offer: { ...row.offer, ...patch } }] }), /offer|flow|未知字段/);
  }
  await assert.rejects(run('module', { action: 'propose', analysis, proposals: [{ ...row, offer: undefined }] }), /offer/);
  await assert.rejects(run('module', { action: 'propose', analysis, proposals: [{ ...suggestion('tip'), offer: row.offer }] }), /未知字段/);
  assert.equal((await run('module')).metadata.requirementExploration.module.revision, 0);
});

test('V0 盈利候选在确认前只展示，采纳后只交接设计，改写后不复用旧流程和权益', async t => {
  const { repo, workItem, run } = await setup(t);
  const original = await readFile(join(repo, workItem));
  const row = adSuggestion();
  const monetization = { recommendation: '只在满包时提供自愿扩容', reason: '玩家可少跑一次', alternative: '插页会打断回营' };
  await run('project', { action: 'analyze', analysis: '先验证采矿回营', monetization });
  await run('module', { action: 'propose', analysis: '开采中不打断', monetization, proposals: [row] });
  const card = readAppWorkshopStage(repo, { stageId: 'scene-production', workItemPath: workItem, visualStage: 'V0' });
  const view = card.requirementExploration;
  assert.deepEqual(view.project.monetization, monetization);
  assert.deepEqual(view.module.proposals[0].offer, row.offer);
  assert.equal(view.module.proposals[0].modeLabel, '广告');
  assert.deepEqual(view.handoff, []);
  const choice = { id: row.id, decision: 'accepted' };
  const accepted = await run('module', { action: 'decide', choices: [choice], userMessageRef: '用户选择自愿扩容' });
  assert.deepEqual(accepted.metadata.requirementExploration.handoff[0].offer, row.offer);
  assert.match(accepted.next[0], /monetizationAssessment.*不自动改变授权/);
  const adjustment = '改成消耗游戏金币临时扩容';
  const revised = await run('module', { action: 'decide', choices: [{ ...choice, adjustment }], userMessageRef: '用户修改扩容条件' });
  const [selected] = revised.metadata.requirementExploration.handoff;
  assert.equal(selected.design, adjustment);
  assert.equal(selected.redesign, true);
  assert.equal(selected.offer, undefined);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('探索按已核验的商业模式保护免费承诺，未知时不推断，专项列出实体、依赖与验收', async t => {
  const { repo, workItem, result } = await setup(t);
  assert.match(result.next[0], /未知时不推断盈利机会/);
  assert.match(result.next[0], /比较适合的盈利模式.*推荐一个方向.*monetization.*offer/);
  const work = { ...loadWork(repo, workItem), productProjectRef: { path: 'project.json', sha256: 'b'.repeat(64) } };
  const view = requirementExploration(repo, work, workItem);
  bindMonetizationSource(work.productProjectRef, 'none');
  assert.match(explorationInstruction(view, work, 'module'), /本版暂无商业化.*不新增收费或广告/);
  bindMonetizationSource(work.productProjectRef, 'iap');
  assert.match(explorationInstruction(view, work, 'module'), /实体、依赖和验收条件.*已允许的商业模式.*盈利机会.*免费或已购承诺/);
  for (const [mode, pattern] of [['iap', /一次购买与订阅/], ['ads', /自愿激励与自然间隙/],
    ['hybrid', /互斥、已购免广告/], ['paid-download', /商店购买.*不重复收费/]]) {
    bindMonetizationSource(work.productProjectRef, mode);
    const next = explorationInstruction(view, work, 'module');
    assert.match(next, pattern);
    assert.match(next, /盈利点位.*触发时机.*用户所得/);
  }
});

test('拒绝未授权状态、陈旧决定及改写已选项，讨论文件损坏不阻断业务工作项', async t => {
  const { repo, workItem, run } = await setup(t);
  const row = suggestion('reward');
  const propose = { action: 'propose', analysis: '独立奖励', proposals: [row] };
  await assert.rejects(run('module', { ...propose, proposals: [{ ...row, decision: 'accepted' }] }), /未知字段/);
  await assert.rejects(run('module', { ...propose, proposals: [row, row] }), /重复/);
  await assert.rejects(run('module', { ...propose, gateStatus: 'PASS' }), /未知字段/);
  await run('module', propose);
  const accept = { action: 'decide', choices: [{ id: 'reward', decision: 'accepted' }] };
  await assert.rejects(run('module', accept), /userMessageRef/);
  await assert.rejects(run('module', { ...accept, userMessageRef: '原反馈', basisSha256: '0'.repeat(64) }), /依据已变化/);
  await run('module', { ...accept, userMessageRef: '用户反馈' });
  await assert.rejects(run('module', propose), /已决定/);
  const directory = '.workflow-control/requirement-exploration';
  const [file] = await readdir(join(repo, directory));
  await putJson(repo, directory + '/' + file, { path: 'other', rounds: [] });
  await assert.rejects(run('module'), /不一致/);
  const status = inspect({ repo, workItem });
  assert.equal(status.status, 'PASS');
  assert.match(status.metadata.requirementExploration.module.error, /不一致/);
  assert.deepEqual(status.metadata.requirementExploration.handoff, []);
});

test('两级分析均不可跳过，明确需求直接记录分析，V3 可按需重开且保留进度', async t => {
  const { repo, workItem, run } = await setup(t);
  for (const scope of ['project', 'module']) {
    await assert.rejects(run(scope, { action: 'skip', reason: '直接推进' }), /不允许跳过/);
    await assert.rejects(run(scope, { action: 'defer', reason: '尚未分析' }), /仅可暂缓/);
    await assert.rejects(run(scope, { action: 'analyze', analysis: '跳过' }), /分析结论/);
    await assert.rejects(run(scope, { action: 'analyze', analysis: '先做采矿', userMessageRef: '自动采纳' }), /未知字段/);
    const saved = await run(scope, { action: 'analyze', analysis: scope === 'project' ? '先验证采矿，再开放交易' : '满包时停止采矿，余矿留在原处' });
    assert.equal(saved.metadata.requirementExploration[scope].state, 'settled');
    assert.deepEqual(saved.metadata.requirementExploration.handoff, []);
  }
  assert.doesNotMatch(inspect({ repo, workItem }).next.join(''), /主动分析当前模块|主动分析项目全局/);
  const actual = await prepareImplementation(repo, workItem);
  assert.equal(actual.moduleStage, 'V3');
  const proposal = await run('module', { action: 'propose', analysis: '实测发现新机会', proposals: [suggestion('tip')] });
  assert.doesNotMatch(proposal.next[0], /继续当前模块对话/);
  assert.match((await run('module')).next[0], /继续当前模块对话/);
  await assert.rejects(run('module', { action: 'defer', reason: '下轮再考虑' }), /userMessageRef/);
  await run('module', { action: 'defer', reason: '下轮再考虑', userMessageRef: '用户要求暂缓' });
  assert.deepEqual(loadWork(repo, workItem), actual);
  assert.equal(inspect({ repo, workItem }).metadata.requirementExploration.module.state, 'deferred');
});

test('无界面模块不能通过直接冻结绕过 V0 建议确认', async t => {
  const { repo, workItem, run } = await setup(t);
  // 使用无界面模块隔离视觉基线，先满足推进到 V2 所需的独立质量门。
  const work = loadWork(repo, workItem);
  work.globalState = 'PROPOSAL';
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  await putJson(repo, workItem, work);
  await run('project', { action: 'analyze', analysis: '先打通采矿路径' });
  await run('module', { action: 'propose', analysis: '达到容量后停止采集', proposals: [suggestion('stop')] });
  await assert.rejects(advanceVisual({ repo, workItem, to: 'V2' }), /V0 当前模块建议待确认/);
  assert.deepEqual(loadWork(repo, workItem), work);
});

test('两级建议未确认时阻止送审，送审后出现新建议或丢失记录不能批准', async t => {
  const { repo, workPath: workItem, call, save } = await reviewFixture(t, { explore: false });
  const original = await readFile(join(repo, workItem));
  /** 直接走当前记录的摘要，避免夹具自动补齐掩盖缺失的前置。 */
  async function record(scope, round) {
    const args = { repo, workItem, scope, loadWork };
    const { metadata } = await exploreRequirements(args);
    const spec = await putJson(repo, 'analysis.json', { basisSha256: metadata.requirementExploration[scope].basisSha256,
      ...(['analyze', 'propose'].includes(round.action) && presentation(scope)), ...round });
    return exploreRequirements({ ...args, spec });
  }
  await assert.rejects(call('show_stage5_review'), /V0 项目全局.*scope project/);
  // 单独送审显示需求也不能先于 V0，防止绕过整卡的入口检查。
  const display = await save({ kind: 'display-requirements', reviewId: 'display' }, 'approval/requirements.json');
  await assert.rejects(call('show_stage5_review', { workItemPath: workItem, manifestPath: display }), /V0 项目全局/);
  await record('project', { action: 'propose', analysis: '优先采矿，联动背包', proposals: [suggestion('bag')] });
  await assert.rejects(call('show_stage5_review'), /V0 项目全局建议待确认/);
  await record('project', { action: 'defer', reason: '留待后续', userMessageRef: '用户暂缓项目建议' });
  await assert.rejects(call('show_stage5_review'), /V0 当前模块.*scope module/);
  await record('module', { action: 'propose', analysis: '达到容量后停止采集', proposals: [suggestion('stop')] });
  await assert.rejects(call('show_stage5_review'), /V0 当前模块建议待确认/);
  await record('module', { action: 'decide', userMessageRef: '用户调整范围',
    choices: [{ id: 'stop', decision: 'accepted', adjustment: '只停手' }] });
  const card = await call('show_stage5_review');
  await record('module', { action: 'propose', analysis: '新增提示', proposals: [suggestion('tip')] });
  await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /V0 当前模块建议待确认/);
  const directory = join(repo, '.workflow-control/requirement-exploration');
  const file = (await readdir(directory)).find(name => name.startsWith('module-'));
  const recordFile = JSON.parse(await readFile(join(directory, file), 'utf8'));
  delete recordFile.rounds[0].assistantMessageRef;
  await putJson(repo, recordFile.path, recordFile);
  await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /V0 当前模块.*assistantMessageRef/);
  await rm(join(directory, file));
  await assert.rejects(call('submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /V0 当前模块/);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
  await record('module', { action: 'analyze', analysis: '达到容量后停止采集，保留余矿' });
  await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
});

test('工坊从模块概览及 V0 详情打开待审卡，按范围保存，重连后核对版本并关闭待审', async t => {
  const { repo, workItem, run } = await setup(t);
  const target = { projectPath: repo, workItemPath: workItem };
  const stage = { ...target, stageId: 'scene-production' };
  const original = await readFile(join(repo, workItem));
  await run('project', { action: 'propose', analysis: '采矿联动背包', proposals: [suggestion('bag')] });
  const proposal = { action: 'propose', analysis: '满包后继续或返回', proposals: [adSuggestion(), suggestion('return')] };
  await run('module', proposal);
  const meta = { 'codex/thread-id': 'v0-test', 'codex/turn-id': 'v0-stage' };
  let previous;
  /** 只使用公开的工坊路由和子窗口权限，不直接调用保存函数。 */
  function client(call) {
    /** 原样保留协议错误，避免把缺失快照误报成表单异常。 */
    async function invoke(name, args) {
      const reply = await call(name, args, meta);
      assert.ok(!reply.isError, reply.content[0].text);
      return reply.structuredContent;
    }
    /** 审阅令牌和窗口身份必须成对使用。 */
    function submit(card, scope, choices, extra = {}) {
      return invoke('call_workshop_inline_review', { editorId: card.editorSession, name: 'submit_v0_review',
        arguments: { token: card.token, scope, choices, ...extra } });
    }
    return { invoke, submit };
  }
  await withWorkshopMcp(repo, async call => {
    const { invoke, submit } = client(call);
    const dashboard = await invoke('show_app_workshop', { ...target, review: 'v0_review' });
    const [entry] = dashboard.reviewEntries;
    assert.ok(entry?.openable && entry.id === dashboard.focusReviewId);
    assert.equal(entry.visualStage, 'V0');
    assert.equal(entry.decision, 'PENDING');
    assert.equal(entry.kind, 'requirement-exploration');
    assert.equal(entry.token, undefined);
    const current = { repo, workItemPath: workItem, work: loadWork(repo, workItem) };
    const receipt = { node: 'scene-production/V0/requirement-exploration', reviewVersion: entry.reviewVersion };
    assert.equal(assertPendingContinuationTarget(current, receipt).id, entry.id);
    const overview = await invoke('read_app_workshop_stage', { ...stage, moduleOverview: true });
    const item = overview.moduleOverview.find(row => row.workItemPath === workItem);
    assert.equal(item.visualStage, 'V1');
    assert.equal(item.workItemId, current.work.workItemId);
    assert.equal(item.reviews[0].id, entry.id);
    const detail = await invoke('read_app_workshop_stage', { ...stage, visualStage: 'V0' });
    assert.deepEqual(detail.reviews, [entry]);
    const open = { editorId: dashboard.editorSession, workItemPath: workItem, reviewId: entry.id };
    const { snapshot: card, html } = await invoke('open_workshop_inline_review', open);
    assert.equal(card.workItemId, current.work.workItemId);
    assert.match(html, /submit_v0_review/);
    assert.match(html, /function renderWorkshopRequirementExploration/);
    assert.doesNotMatch(html, /<!-- V0_EXPLORATION -->|<!-- V0_STYLES -->/);
    assert.equal(card.requirementExploration.module.proposals[0].offer.mode, 'ads');
    const choices = [{ id: 'bag', decision: 'deferred' }];
    await assert.rejects(submit(card, 'project', choices, { token: 'fake' }), /范围/);
    await assert.rejects(submit(card, 'module', [{ id: 'reward', decision: 'accepted' }]), /逐项确认/);
    assert.equal((await submit(card, 'project', choices)).decision, 'PENDING');
    assert.throws(() => assertPendingContinuationTarget(current, receipt), /审阅卡已变化/);
    await assert.rejects(submit(card, 'project', choices), /没有待确认/);
    await run('module', { ...proposal, analysis: '新版要求额外核实扩容' });
    const selected = [{ id: 'reward', decision: 'deferred' }, { id: 'return', decision: 'accepted', adjustment: '手动回营' }];
    await assert.rejects(submit(card, 'module', selected), /已变化/);
    await assert.rejects(invoke('open_workshop_inline_review', open), /已变化|失效/);
    const refresh = await invoke('refresh_app_workshop', { ...target, review: 'v0_review' });
    assert.ok(refresh.focusReviewId && refresh.focusReviewId !== entry.id);
    previous = refresh.focusReviewId;
  }, { compact: true });
  await withWorkshopMcp(repo, async call => {
    const { invoke, submit } = client(call);
    const dashboard = await invoke('show_app_workshop', target);
    assert.equal(dashboard.reviewEntries[0].id, previous);
    const { snapshot } = await invoke('open_workshop_inline_review', { editorId: dashboard.editorSession, workItemPath: workItem, reviewId: previous });
    const result = await submit(snapshot, 'module', [{ id: 'reward', decision: 'deferred' },
      { id: 'return', decision: 'accepted', adjustment: '手动回营' }]);
    assert.equal(result.decision, 'APPROVED');
    assert.match(result.instruction, /V1 仍须独立送审/);
    assert.doesNotMatch(result.instruction, /手动回营/);
    assert.deepEqual((await invoke('read_app_workshop', target)).reviewEntries, []);
    assert.deepEqual((await invoke('read_app_workshop_stage', { ...stage, visualStage: 'V0' })).reviews, []);
    await assert.rejects(invoke('refresh_app_workshop', { ...target, review: 'v0_review' }), /暂无待确认/);
  });
  const view = (await run('module')).metadata.requirementExploration;
  assert.equal(view.project.state, 'deferred');
  assert.deepEqual(view.handoff.map(row => row.design), ['手动回营']);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('CLI 支持读取和写入，轻量修复、设计提案及未完成基础工程没有拓展入口', async t => {
  const { repo, workItem, run } = await setup(t, { type: 'FOUNDATION' });
  await assert.rejects(run('project'), /正式模块/);
  for (const args of [{ type: 'MODULE', mode: 'light', id: 'fix' }, { type: 'PAGE', 'design-intent': 'proposal', id: 'design' }]) {
    const init = await initializeWork({ repo, args: { stack: 'flutter', objective: '限定交付', ...args } });
    assert.equal(init.metadata.requirementExploration, undefined);
    await assert.rejects(run('module', undefined, init.metadata.workItemPath), /正式模块/);
  }
  const init = await initializeWork({ repo, args: { type: 'MODULE', stack: 'flutter', id: 'new', objective: '新业务' } });
  const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
  /** 通过真实参数解析入口校验可选输入不会改变只读语义。 */
  const command = extra => JSON.parse(execFileSync(process.execPath, [cli, 'explore-requirements', '--repo', repo,
    '--scope', 'module', '--work-item', init.metadata.workItemPath, ...extra]));
  const read = command([]);
  assert.equal(read.changed, false);
  const spec = await putJson(repo, 'analysis.json', { action: 'analyze', analysis: '先处理入包，再核对余额更新',
    ...presentation('module'),
    basisSha256: read.metadata.requirementExploration.module.basisSha256 });
  const saved = command(['--spec', spec]);
  assert.equal(saved.changed, true);
  assert.equal(saved.metadata.requirementExploration.module.state, 'settled');
  assert.equal(loadWork(repo, workItem).workItemType, 'FOUNDATION');
});
