import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFixture, frozenReview, putJson, runEngineeringStage } from './controller-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { grayboxChoices, needsGraybox } from '../../skills/app-workflow-control/scripts/runtime/game-graybox.mjs';
import { engineeringIncrement } from '../../skills/app-workflow-control/scripts/runtime/module-increment.mjs';
import { bindingFor, readReferenced } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { isCurrentReviewBatch } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { grayboxSkip } from './graybox-fixture.mjs';
import { prepareImplementation } from './module-phase-fixture.mjs';
import { setup as reviewFixture } from './stage5-review-fixture.mjs';
import { advanceVisual, assessChange, initializeWork, inspect, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { explorationInstruction, exploreRequirements, requirementExploration } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { bindMonetizationSource } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';
import { gameLiveOpsStep } from '../../skills/app-workflow-control/scripts/runtime/game-live-ops.mjs';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';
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

/** 同一条采矿路线可以有不同的策略，数量本身不能当作试玩结论。 */
function miningDepth(overrides = {}) {
  const solved = overrides.choice === 'different';
  const exhausted = overrides.coverage === 'exhausted';
  return { type: 'simulation', boundary: 'prototype', baseline: '一处矿洞，解锁矿镐和背包',
    genres: overrides.type === 'levels' ? ['puzzle'] : ['simulation'],
    dimensions: {
      core: { status: solved ? 'enough' : 'unknown', finding: solved ? '玩家能主动完成订单' : '需观察独立采矿反馈' },
      strategy: { status: solved ? 'enough' : 'unknown', finding: solved ? '已会按交期改变路线' : '升级顺序有待观察' },
      content: { status: exhausted ? 'gap' : overrides.coverage ?? 'unknown',
        finding: exhausted ? '没有独立组合练习' : '核对两种订单是否覆盖核心目标' },
      growth: { status: 'na', finding: '不检验跨局属性积累' },
      goals: { status: 'na', finding: '本次只验证短订单' },
      replay: { status: 'na', finding: '当前不验证多周目' },
      monetization: { status: 'enough', finding: '免费订单没有付费前置' },
      retention: { status: 'unknown', finding: '需要观察玩家是否愿意再次接单' },
    },
    gap: '还不清楚升级次序是否改变返航时机', source: 'design', evidence: '仅核对了当前采矿流程，没有玩家记录',
    choice: 'unknown', coverage: 'unknown', arc: ['学会采矿', '选择扩包或升级矿镐', '按订单调整返程'],
    verification: '给相同起点和两张不同订单，观察升级顺序能否随目标改变', ...overrides };
}

/** 单局体验可以不增加签到，观察指标仍要能检验判断。 */
function launchAssessment(plan = 'none') {
  return { target: 'launch', plan, recommendation: plan === 'none' ? '不新增活动' : '用回营订单引导再次下矿',
    reason: '已有订单可以复用', metric: '观察结算后再次接单的比例',
    ...(plan !== 'none' && { flow: ['回营', '选择订单', '下矿', '领取报酬'] }) };
}

/** 独立于关卡增量和变现决定的运营选项。 */
function eventProposal(id, patch = {}) {
  return { id, title: '回营活动 ' + id, design: '完成指定订单领取矿石', decisionType: 'liveOps',
    question: '是否加入回营活动？', priority: 'recommended', cost: '新增领奖记录', benefit: '引导回访', impact: '影响矿石供给',
    activity: { type: 'daily', timing: 'current', unlock: '首次回营后开放', rule: '每个自然日最多完成一次',
      reset: '按服务器北京时间零点更新', reward: '一次发放一份矿石', economy: '每日额外产出不超过一份',
      verification: '跨日可接新单，原单不得再次领奖', recovery: '按订单编号去重，断线后补领',
      risk: '产出过高时关闭新订单', commercial: 'free', ...patch } };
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
    if (shown.flow && before.metadata.requirementExploration[scope].playDepthRequired) {
      shown.playDepth = miningDepth();
      if (update.playDepth?.type !== 'support') shown.liveOps = launchAssessment();
    }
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

test('游戏立项、产品、架构、基础工程和发布按当前阶段交接运营，不改变非游戏任务', () => {
  for (const [stageId, workItemType, expected] of [
    ['commercial-initiation', 'PROJECT', /回访的理由/], ['requirements-scope', 'PROJECT', /持续游玩设计.*回访假设/],
    ['global-baseline', 'PROJECT', /时间源.*幂等发奖/], ['foundation-engineering', 'FOUNDATION', /未确认的签到或转盘/],
    ['release', 'RELEASE', /未授权不开放活动/],
  ]) {
    const work = { stack: 'phaser', stageId, workItemType, globalState: stageId === 'release' ? 'RELEASING' : 'INTAKE' };
    assert.match(response({ status: 'PASS', work }).next.join(''), expected);
    assert.doesNotMatch(response({ status: 'PASS', work: { ...work, stack: 'flutter' } }).next.join(''), expected);
    assert.equal(gameLiveOpsStep({ ...work, workflowMode: 'light' }), undefined);
  }
});

test('游戏首版必须分析运营，但可不做活动，纯辅助模块可沿用全局判断', async t => {
  const { run, result } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  assert.match(result.next.join(''), /retention.*liveOps.*签到.*转盘/);
  const input = { action: 'analyze', analysis: '首版只验证采矿' };
  for (const scope of ['project', 'module']) {
    await assert.rejects(run(scope, { ...input, liveOps: undefined }), /liveOps/);
    for (const patch of [{ metric: '待定' }, { plan: 'skip' }, { target: 'other' }, { genreTips: ['用户已同意'] },
      { plan: 'existing' }, { reason: '不新增活动' }]) {
      await assert.rejects(run(scope, { ...input, liveOps: { ...launchAssessment(), ...patch } }), /liveOps|运营|未知字段|flow/);
    }
    const approved = await run(scope, input);
    const view = approved.metadata.requirementExploration[scope];
    assert.equal(view.state, 'settled');
    assert.equal(view.liveOps.plan, 'none');
    assert.match(view.liveOps.genreTips[0], /模拟经营.*订单/);
    assert.deepEqual(view.proposals, []);
  }
  const support = await run('module', { ...input, playDepth: { type: 'support', reason: '负责保存和读取矿石数量' } });
  assert.equal(support.metadata.requirementExploration.module.liveOps, undefined);
});

test('首版活动逐项校验，免费转盘仍要求概率、玩家保护和补领说明', async t => {
  const { run } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  const base = { analysis: '评估回营发奖', liveOps: launchAssessment('recommend') };
  await assert.rejects(run('project', { ...base, action: 'analyze' }), /本批可独立勾选/);
  const draw = { odds: '矿石与木材各占一半', protection: '展示奖池，无付费重抽' };
  /** 只替换活动设计，避免其它校验先于待测字段失败。 */
  const propose = patch => run('project', { ...base, action: 'propose', proposals: [eventProposal('wheel', { type: 'wheel', draw, ...patch })] });
  for (const patch of [{ type: 'bad' }, { timing: 'today' }, { timing: 'later' }, { recovery: '' }, { risk: '待定' },
    { commercial: 'unknown' }, { draw: undefined }, { draw: { ...draw, protection: '' } }, { draw: { ...draw, odds: '' } },
    { draw: { ...draw, enabled: true } }, { approval: true }]) {
    await assert.rejects(propose(patch), /活动|activity|未知字段|独立勾选/);
  }
  await assert.rejects(run('project', { action: 'propose', analysis: base.analysis, proposals: [eventProposal('daily')] }), /本批待决活动/);
  await propose({});
  await assert.rejects(run('project', { action: 'analyze', analysis: '直接跳过活动' }), /本批待决活动/);
  await assert.rejects(run('project', { action: 'propose', analysis: base.analysis, proposals: [suggestion('wheel')] }), /分开编号/);
  const declined = await run('project', { action: 'defer', userMessageRef: '本轮不做', reason: '本轮没有奖励预算' });
  assert.deepEqual(declined.metadata.requirementExploration.handoff, []);
  assert.equal(declined.metadata.requirementExploration.project.state, 'deferred');
});

test('游戏运营从 V0 正式卡交接，定制、改写、暂缓和后续奖励互不串用', async t => {
  const { run, repo, workItem } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  const original = await readFile(join(repo, workItem));
  await run('project', { action: 'analyze', analysis: '不新增全局任务' });
  const activity = eventProposal('draw', { type: 'wheel', commercial: 'ads',
    draw: { odds: '矿石七成，木材三成', protection: '展示概率，不允许付费重抽' } });
  const proposals = [eventProposal('custom', { type: 'custom' }), activity, eventProposal('daily-checkin', { type: 'checkin' }),
    eventProposal('later', { timing: 'later', type: 'season' })];
  const pending = await run('module', { action: 'propose', liveOps: launchAssessment('recommend'), analysis: '新增任务仅影响回营', proposals });
  assert.deepEqual(pending.metadata.requirementExploration.handoff, []);
  const target = { projectPath: repo, workItemPath: workItem };
  await withWorkshopMcp(repo, async call => {
    /** 用真实工具协议确认候选，禁止把活动规则或用户正文拼进通知。 */
    async function invoke(name, args) {
      const reply = await call(name, args, { 'codex/thread-id': 'v0-ops', 'codex/turn-id': 'ops' });
      assert.ok(!reply.isError, reply.content[0].text);
      return reply.structuredContent;
    }
    const home = await invoke('show_app_workshop', { ...target, review: 'v0_review' });
    const { snapshot } = await invoke('open_workshop_inline_review',
      { editorId: home.editorSession, workItemPath: workItem, reviewId: home.focusReviewId });
    assert.match(snapshot.title, /运营/);
    assert.equal(snapshot.requirementExploration.module.liveOps.target, 'launch');
    assert.deepEqual(snapshot.requirementExploration.module.proposals[1].activity, activity.activity);
    const choices = [{ id: 'custom', decision: 'accepted', adjustment: '换成限时收集印章' },
      { id: 'draw', decision: 'accepted' }, { id: 'daily-checkin', decision: 'deferred' }, { id: 'later', decision: 'accepted' }];
    const saved = await invoke('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_v0_review',
      arguments: { token: snapshot.token, scope: 'module', choices } });
    assert.equal(saved.decision, 'APPROVED');
    assert.match(saved.instruction, /运营储备.*不授权上线/);
    assert.doesNotMatch(saved.instruction, /印章|矿石七成/);
  });
  const read = await run('module');
  const v = read.metadata.requirementExploration;
  assert.deepEqual(v.handoff.map(row => row.id), ['custom', 'draw']);
  assert.equal(v.handoff[0].redesign, true);
  assert.equal(v.handoff[0].activity, undefined);
  assert.equal(v.handoff[0].design, '换成限时收集印章');
  assert.deepEqual(v.handoff[1].activity, activity.activity);
  assert.equal(v.future.length, 1);
  assert.equal(v.future[0].activity.type, 'season');
  assert.match(read.next[0], /防重复发奖.*改写.*奖池.*渠道权限/);
  for (const stage of ['V2', 'V3', 'V4']) {
    const work = { stageId: 'scene-production', visual: { stage } };
    assert.match(gameLiveOpsStep(work, v), /活动/);
    assert.equal(gameLiveOpsStep(work, { handoff: [], future: v.future }), undefined);
  }
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('首版不新增可保留后续储备，活动不影响内容扩量', async t => {
  const { run } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  const saved = await run('project', { action: 'propose', analysis: '后续考虑收集活动',
    proposals: [eventProposal('reserve', { type: 'custom', timing: 'later' })] });
  assert.equal(saved.metadata.requirementExploration.project.playDepth.decision, 'test');
  const accepted = await run('project', { action: 'decide', userMessageRef: '后续再做', choices: [
    { id: 'reserve', decision: 'accepted', adjustment: '改为周末探索' }] });
  const { future, handoff } = accepted.metadata.requirementExploration;
  assert.deepEqual(handoff, []);
  assert.equal(future[0].design, '改为周末探索');
  assert.equal(future[0].activity, undefined);
  assert.equal(future[0].redesign, true);
});

test('普通应用不能夹带游戏运营字段', async t => {
  const app = await setup(t);
  await assert.rejects(app.run('project', { action: 'analyze', analysis: '普通工具应用', liveOps: launchAssessment() }), /未知字段/);
  await assert.rejects(app.run('module', { action: 'propose', analysis: '普通应用模块', proposals: [eventProposal('daily-checkin')] }), /游戏 liveOps/);
});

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

test('CLI 支持读取和写入，轻量修复与设计提案均从 V0 开始，未完成基础工程没有拓展入口', async t => {
  const { repo, workItem, run } = await setup(t, { type: 'FOUNDATION' });
  await assert.rejects(run('project'), /正式模块/);
  for (const args of [{ type: 'MODULE', mode: 'light', id: 'fix' }, { type: 'PAGE', 'design-intent': 'proposal', id: 'design' }]) {
    const init = await initializeWork({ repo, args: { stack: 'flutter', objective: '限定交付', ...args } });
    assert.equal(init.metadata.requirementExploration.module.state, 'suggest');
    assert.equal(init.metadata.progress, '进度 5/V0·分析中');
    assert.match(init.next.join(' '), /V0/);
    const read = await run('module', undefined, init.metadata.workItemPath);
    assert.equal(read.metadata.requirementExploration.module.state, 'suggest');
    assert.equal(init.metadata.productionAnalysis.card.status, 'missing');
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

/** 每个候选说明哪次操作发生变化，后续方向不能自动成为本批交付。 */
function gameplayProposal(timing = 'current') {
  return { ...suggestion('route'), decisionType: 'core', priority: 'recommended',
    question: '是否加入近路和绕行的选择？', title: '根据订单选择路线', design: '送急单走捷径耗体力，送普通单绕路保留体力',
    challenge: { timing, trigger: '拿到不同交期的订单', choice: '赶时间走近路或绕行省力',
      outcome: '到达时间和剩余体力影响下一趟订单', verification: '同一开局切换订单，两条路都可交付且优势互换' } };
}

test('新增玩法先在 V0 实选再做灰盒，待审、错选与跳过申请不能冒充实际试玩', async t => {
  const { repo, workItem, run } = await setup(t, { type: 'MODULE', stack: 'phaser' });
  const route = { ...gameplayProposal(), gameplayGroup: '矿道', question: '交付途中怎样避险？' };
  const fuel = { ...route, id: 'fuel', priority: 'optional', title: '节约燃料', design: '控制油门在耗尽前到达',
    challenge: { ...route.challenge, choice: '爬坡减速还是冲刺', verification: '对照两种油量下的速度选择' } };
  const propose = { action: 'propose', analysis: '只改变本批运输判断' };
  await run('project', { action: 'analyze', analysis: '交付矿石后可升级' });
  for (const proposals of [[route], [route, { ...fuel, priority: 'recommended' }], [route, { ...fuel, design: route.design }],
    [route, { ...fuel, challenge: { ...fuel.challenge, timing: 'later' } }]]) {
    await assert.rejects(run('module', { ...propose, proposals }), /核心玩法/);
  }
  const pending = await run('module', { ...propose, proposals: [route, fuel] });
  assert.match(pending.next.join(''), /v0_review.*等待用户选定/);
  assert.equal(pending.metadata.requirementExploration.handoff.length, 0);
  const work = loadWork(repo, workItem);
  assert.equal(needsGraybox(repo, work), true);
  /** 用 V1 的正式校验入口模拟未决状态和带错 ID 的灰盒。 */
  function check(graybox) {
    const items = [{ description: '验证运输' }];
    grayboxChoices(repo, work, { kind: 'module-plan', graybox }, items);
    return items[0].description;
  }
  assert.throws(() => check(grayboxSkip), /V0/);
  const choose = { action: 'decide', userMessageRef: '用户决定' };
  const accepted = { id: 'route', decision: 'accepted' };
  const deferred = { id: 'fuel', decision: 'deferred' };
  for (const choices of [[accepted], [accepted, { ...deferred, decision: 'accepted' }], [{ ...accepted, decision: 'deferred' }, deferred]]) {
    await assert.rejects(run('module', { ...choose, choices }), /整组答复/);
  }
  await assert.rejects(run('module', { action: 'defer', userMessageRef: '本轮用户要求暂缓', reason: '先看灰盒' }), /整组答复/);
  const selection = await run('module', { ...choose, choices: [{ id: 'route', decision: 'deferred' },
    { id: 'fuel', decision: 'accepted', adjustment: '只在上坡时消耗燃料' }] });
  const rows = selection.metadata.requirementExploration.handoff;
  assert.deepEqual(rows.map(row => [row.gameplayGroup, row.id, row.redesign]), [['矿道', 'fuel', true]]);
  await assert.rejects(run('module', { ...choose, choices: [accepted, deferred] }), /不能改写/);
  assert.throws(() => check(grayboxSkip), /gameplayIds/);
  assert.throws(() => check({ ...grayboxSkip, gameplayIds: ['route'] }), /gameplayIds/);
  assert.match(check({ ...grayboxSkip, gameplayIds: ['fuel'] }), /矿道.*只在上坡时消耗燃料/);
  /** 测试夹具仅验证本地样本与回执绑定，不代表人工体验通过。 */
  async function evidence(file, value) {
    return frozenReview(repo, await putJson(repo, work.evidenceRoot + '/' + file, value));
  }
  work.modulePlanRef = await evidence('plan.json', { title: '上坡油耗' });
  const record = { schemaVersion: '1.0', status: 'PASS', executionMode: 'engine', workItemId: work.workItemId,
    projectId: work.projectId, stack: work.stack, modulePlanRef: work.modulePlanRef, sampleRef: await evidence('sample.json', { hill: 1 }),
    logRef: await evidence('log.json', { uphill: 1 }), entry: '运输起点', controls: '按住加速', result: '下坡时油量不变' };
  const graybox = { mode: 'play', scope: '上坡', reason: '油量限制', implementation: '坡道和油门',
    risks: '未覆盖长途', focus: ['何时耗油', '能否判断剩余路程'] };
  const wrong = await evidence('run.json', { ...record, gameplayIds: ['route'] });
  assert.throws(() => check({ ...graybox, runRef: wrong }), /gameplayIds/);
  const runRef = await evidence('run.json', { ...record, gameplayIds: ['fuel'] });
  assert.match(check({ ...graybox, runRef }), /只在上坡时消耗燃料[\s\S]*何时耗油[\s\S]*剩余路程/);
  assert.throws(() => check({ ...graybox, runRef, focus: [] }), /体验重点/);
  assert.throws(() => check({ ...graybox, runRef, focus: ['何时耗油', ' 何时耗油 '] }), /体验重点不能重复/);
});

test('同名工作项按原文件回看 V0 实选，新增玩法不能沿用工程增量自动验收', async t => {
  const { repo, workItem, run } = await setup(t, { type: 'MODULE', stack: 'phaser' });
  const original = loadWork(repo, workItem);
  const path = await putJson(repo, 'missions/transport.json', original);
  const route = { ...gameplayProposal(), gameplayGroup: '送货' };
  const price = { ...route, id: 'price', priority: 'optional', title: '订单竞价', design: '选择愿意承担的时限和风险',
    challenge: { ...route.challenge, choice: '按稳妥时限报价或压缩工期', outcome: '报价影响下一单的结算' } };
  await run('project', { action: 'analyze', analysis: '完成送货后再接单' }, path);
  await run('module', { action: 'propose', analysis: '送货时作出一次决策', proposals: [route, price] }, path);
  await run('module', { action: 'decide', userMessageRef: '用户选择按报价接单', choices: [
    { id: 'route', decision: 'deferred' }, { id: 'price', decision: 'accepted' },
  ] }, path);
  const work = loadWork(repo, path);
  // 其余条件完全一致，只有自定义路径的模块增加了玩法。
  original.moduleChanges = work.moduleChanges = [{ status: 'pending', kind: 'feature' }];
  assert.equal(engineeringIncrement(repo, original), true);
  assert.equal(engineeringIncrement(repo, work), false);
  const { item } = await createModuleDiagramFixture(repo);
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind: 'module-plan',
    reviewId: 'transport', title: '送货方案', mode: 'all', items: [item], graybox: { ...grayboxSkip, gameplayIds: ['price'] } };
  const ref = await frozenReview(repo, await putJson(repo, 'approval/transport.json', manifest));
  const binding = bindingFor(repo, path, work, ref, manifest);
  // JSON 历史快照没有来源路径。只能通过已核验的槽找回当时被选中的方向。
  const snapshot = structuredClone(work);
  assert.equal(isCurrentReviewBatch(binding, snapshot, {}, manifest, readReferenced, { historical: true }), true);
  assert.throws(() => isCurrentReviewBatch({ ...binding, workItemPath: workItem }, snapshot, {}, manifest,
    readReferenced, { historical: true }), /gameplayIds/);
});

test('V0 正式审阅只保存用户实选，未选、复选和过期稿不能交接后续制作', async t => {
  const { repo, workItem, run } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  await run('project', { action: 'analyze', analysis: '保留交付和回营流程' });
  const route = { ...gameplayProposal(), gameplayGroup: '返程', question: '返程如何决定风险？' };
  const cargo = { ...route, id: 'cargo', title: '分配负重', design: '根据货物重量决定是否返程', priority: 'optional' };
  const offer = { action: 'propose', analysis: '沿用采矿流程，返程增加操作取舍', proposals: [route, cargo] };
  await run('module', offer);
  await withWorkshopMcp(repo, async call => {
    const context = { 'codex/thread-id': 'v0-direction', 'codex/turn-id': 'choice' };
    /** 走工坊真实子卡入口，测试显式提交之前没有任何默认答案。 */
    async function openReview() {
      const home = await call('show_app_workshop', { projectPath: repo, workItemPath: workItem, review: 'v0_review' }, context);
      const { editorSession, focusReviewId } = home.structuredContent;
      const panel = await call('open_workshop_inline_review', {
        editorId: editorSession, workItemPath: workItem, reviewId: focusReviewId,
      }, context);
      return panel.structuredContent.snapshot;
    }
    /** 即便绕过前端禁用状态，后端也必须独立核对互斥组。 */
    function submit(snapshot, decisions) {
      const choices = decisions.map((decision, index) => ({ id: offer.proposals[index].id, decision }));
      return call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_v0_review',
        arguments: { token: snapshot.token, scope: 'module', choices } }, context);
    }
    const stale = await openReview();
    assert.match(stale.title, /核心玩法/);
    assert.equal(stale.decision, 'PENDING');
    await run('module', { ...offer, proposals: [route, { ...cargo, design: '重货走平路，轻货走陡坡' }] });
    assert.equal((await submit(stale, ['accepted', 'deferred'])).isError, true);
    const fresh = await openReview();
    for (const value of ['accepted', 'deferred']) {
      assert.equal((await submit(fresh, [value, value])).isError, true);
    }
    assert.equal((await run('module')).metadata.requirementExploration.module.state, 'discussing');
    const saved = await submit(fresh, ['deferred', 'accepted']);
    assert.equal(saved.structuredContent.decision, 'APPROVED');
    assert.match(saved.structuredContent.instruction, /gameplayIds/);
    assert.doesNotMatch(saved.structuredContent.instruction, /重货|轻货/);
  });
  assert.deepEqual((await run('module')).metadata.requirementExploration.handoff.map(row => row.id), ['cargo']);
});

test('V0 根据选择和试玩判断，立项样例少不自动扩量，已够用不新增审批', async t => {
  const { result, run } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  assert.match(result.next.join(''), /主动判断是否需要更多内容.*两关.*解锁点.*不按数量自动扩量/);
  const analyze = playDepth => run('project', { action: 'analyze', analysis: '核对已有两关的解法', playDepth });
  await assert.rejects(analyze(undefined), /playDepth/);
  const levels = { type: 'levels', baseline: '原型只有两关', arc: ['学会直线送货', '按订单切换路线'] };
  const initial = await analyze(miningDepth(levels));
  assert.equal(initial.metadata.requirementExploration.project.playDepth.decision, 'test');
  assert.equal(initial.metadata.requirementExploration.project.playDepth.genreChecks[0].label, '解谜');
  await assert.rejects(analyze(miningDepth({ dimensions: undefined })), /八维|dimensions|维度/);
  await assert.rejects(analyze(miningDepth({ decision: 'expand' })), /未知字段/);
  const predicted = await analyze(miningDepth({ ...levels, choice: 'different', coverage: 'exhausted' }));
  assert.equal(predicted.metadata.requirementExploration.project.playDepth.decision, 'test');
  const enough = await analyze(miningDepth({ ...levels, choice: 'different', coverage: 'enough',
    source: 'playtest', evidence: '两关试玩中玩家先直达，下一关主动绕路保存体力', gap: '已能理解普通单与急单的取舍' }));
  assert.equal(enough.metadata.requirementExploration.project.playDepth.decision, 'keep');
  assert.equal(enough.metadata.requirementExploration.project.state, 'settled');
  assert.deepEqual(enough.metadata.requirementExploration.future, []);
  await assert.rejects(analyze(miningDepth({ arc: ['第一关', '第二关'] })), /玩家做法/);
  await assert.rejects(analyze({ type: 'support', reason: '设置页' }), /项目全局/);
  const support = await run('module', { action: 'analyze', analysis: '只调整设置',
    playDepth: { type: 'support', reason: '音量设置不引入独立的关卡或解锁' } });
  assert.equal(support.metadata.requirementExploration.module.playDepth.type, 'support');
});

test('V0 模拟经营解锁后仍是相同操作，优先加深已有取舍，改写后不夹带原规则', async t => {
  const { run, repo, workItem } = await setup(t, { type: 'MODULE', stack: 'phaser' });
  const playDepth = miningDepth({ choice: 'same', gap: '升级矿镐和扩包都只让相同订单更快交付' });
  const analyze = { action: 'analyze', analysis: '玩家只需反复采矿', playDepth };
  await assert.rejects(run('module', analyze), /本批可勾选/);
  const proposal = gameplayProposal();
  await assert.rejects(run('module', { ...analyze, action: 'propose', proposals: [adSuggestion()] }), /本批可勾选/);
  await assert.rejects(run('module', { ...analyze, action: 'propose', proposals: [
    { ...proposal, challenge: { ...proposal.challenge, choice: '待定' } }] }), /choice/);
  const first = await run('module', { ...analyze, action: 'propose', proposals: [proposal] });
  assert.equal(first.metadata.requirementExploration.module.playDepth.decision, 'deepen');
  assert.deepEqual(first.metadata.requirementExploration.handoff, []);
  const card = await readAppWorkshopStage(repo, { stageId: 'scene-production', workItemPath: workItem, visualStage: 'V0' });
  assert.equal(card.requirementExploration.module.playDepth.decision, 'deepen');
  assert.equal(card.requirementExploration.module.playDepth.genreChecks[0].label, '模拟经营');
  assert.deepEqual(card.requirementExploration.module.playDepth.dimensions, playDepth.dimensions);
  assert.deepEqual(card.requirementExploration.module.proposals[0].challenge, proposal.challenge);
  const selected = await run('module', { action: 'decide', userMessageRef: '用户只保留时间取舍',
    choices: [{ id: proposal.id, decision: 'accepted', adjustment: '改成早交奖励和沿途采集二选一' }] });
  const [row] = selected.metadata.requirementExploration.handoff;
  assert.equal(row.redesign, true);
  assert.equal(row.challenge, undefined);
  assert.equal(row.design, '改成早交奖励和沿途采集二选一');
});

test('V0 只有试玩已验证策略且缺练习机会时才建议小步扩量，确认方向不进入本批 V1', async t => {
  const { run, repo, workItem } = await setup(t, { type: 'SCENE', stack: 'phaser' });
  const original = await readFile(join(repo, workItem));
  const facts = { type: 'levels', choice: 'different', coverage: 'exhausted', source: 'playtest',
    baseline: '两关各有一条路线教学', evidence: '试玩能按交期选路线，但教学结束后没有独立混用机会',
    gap: '缺少一次无提示的路线选择', arc: ['直达赶急单', '绕路省体力', '混合订单自主选路'] };
  const increment = { count: 1, unit: '关', proposalId: 'route', purpose: '复用原地图，检验无提示能否按订单切换路线' };
  /** 用同一组事实核对额外内容与范围限制。 */
  const propose = (extra, timing = 'later') => run('project', { action: 'propose',
    analysis: '教学后缺少无提示组合挑战', playDepth: miningDepth({ ...facts, ...extra }), proposals: [gameplayProposal(timing)] });
  await assert.rejects(propose({}), /最小增量/);
  await assert.rejects(propose({ increment }, 'current'), /后续方向/);
  await assert.rejects(propose({ increment, boundary: 'fixed' }), /限定规模/);
  await assert.rejects(propose({ increment, source: 'design' }), /试玩证实/);
  await assert.rejects(propose({ increment: { ...increment, count: 0 } }), /最小增量/);
  const fixed = await propose({ boundary: 'fixed' }, 'current');
  assert.equal(fixed.metadata.requirementExploration.project.playDepth.decision, 'deepen');
  const result = await propose({ increment });
  assert.equal(result.metadata.requirementExploration.project.playDepth.decision, 'expand');
  assert.deepEqual(result.metadata.requirementExploration.future, []);
  const accepted = await run('project', { action: 'decide', userMessageRef: '用户同意保留后续方向',
    choices: [{ id: 'route', decision: 'accepted' }] });
  const view = accepted.metadata.requirementExploration;
  assert.deepEqual(view.future[0].increment, increment);
  assert.equal(view.future[0].challenge.timing, 'later');
  assert.deepEqual(view.handoff, []);
  assert.match(accepted.next[0], /future.*后续方向/);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('非游戏 V0 沿用原有需求和盈利建议，不注入游戏判断或扩量字段', async t => {
  const { run } = await setup(t);
  const result = await run('project', { action: 'analyze', analysis: '核对现有采购流程' });
  assert.equal(result.metadata.requirementExploration.project.playDepthRequired, undefined);
  assert.equal(result.metadata.requirementExploration.future, undefined);
  assert.doesNotMatch(result.next[0], /playDepth/);
  await assert.rejects(run('module', { action: 'analyze', analysis: '普通服务模块', playDepth: miningDepth() }), /未知字段/);
});
