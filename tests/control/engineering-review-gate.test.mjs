import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createReviewIndex } from '../../skills/app-workflow-control/scripts/runtime/workshop-entry.mjs';
import { pendingReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/workshop-pending-review.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { foundationNext } from '../../skills/app-workflow-control/scripts/runtime/foundation-handoff.mjs';
import { exploreRequirements } from '../../skills/app-workflow-control/scripts/runtime/requirement-exploration.mjs';
import { initializeWork, inspect, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { createFixture, frozenReview, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';

/** 隔离工作项和用户决定，使用真实的证据送审路径建立每轮审阅。 */
async function fixture(t, integration) {
  const context = await createFixture();
  const { repo } = context;
  const oldTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  const directory = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = join(repo, 'continuations');
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (directory === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR;
    else process.env.WORKSHOP_CONTINUATION_STATE_DIR = directory;
    if (oldTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = oldTokens;
    await rm(repo, { recursive: true, force: true });
  });
  const final = integration === 'final';
  if (integration) {
    const created = await initializeWork({ repo, args: {
      id: 'cross', stack: 'flutter', type: 'INTEGRATION', 'integration-purpose': integration, objective: '跨模块实测',
    } });
    context.workPath = created.metadata.workItemPath;
  }
  const work = await readWork(repo, context.workPath);
  work.globalState = integration ? 'VALIDATING' : 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, context.workPath, work);
  /** 同一批次重送时沿用审阅标识，改变清单及关联的工件。 */
  async function send(version, reviewId = 'flow') {
    const path = await put(repo, `check/${reviewId}.txt`, version);
    const manifestPath = await putJson(repo, `check/${reviewId}.json`, {
      schemaVersion: '1.0', workItemId: work.workItemId, mode: 'all', reviewId, title: '核对完整流程 ' + version,
      stage: final ? '7' : integration ? '6' : '4', kind: final ? 'final-acceptance' : integration ? 'cross-module-review' : 'foundation-review',
      items: [{ id: 'input', title: '操作入口', artifacts: [await frozenReview(repo, path)] }],
    });
    return callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath: context.workPath, manifestPath });
  }
  /** 仅通过卡片专用提交接口生成决定，避免测试自行伪造用户记录。 */
  function submit(token, decision) {
    return callStage5ReviewTool(repo, 'submit_stage5_review',
      { token, decision, ...(decision === 'REJECTED' && { feedback: '请修复本批交互' }) });
  }
  return { ...context, send, submit };
}

test('工程检查自动进行，显式送审后只能以当前批次用户确认放行', async (t) => {
  const context = await fixture(t);
  const { repo, workPath, send, submit } = context;
  /** 使用控制器检查真实迁移，确保校验失败时不写入目标状态。 */
  const move = (to) => transitionWork({ repo, workItem: workPath, to, args: {} });
  await runEngineeringStage(context, 'foundation', { beforePassed: async () => {
    const first = await send('初稿');
    await assert.rejects(move('PASSED'), /待用户确认/);
    await submit(first.token, 'REJECTED');
    await assert.rejects(move('PASSED'), /已退回/);
    await putJson(repo, 'check/flow.json', {});
    await assert.rejects(move('PASSED'), /工程审阅清单与本轮送审范围不一致/);
    const next = await send('修订稿');
    await assert.rejects(move('PASSED'), /待用户确认/);
    await submit(next.token, 'APPROVED');
  } });
  const extra = await send('追加', 'extra');
  await assert.rejects(move('COMPLETE'), /待用户确认/);
  await submit(extra.token, 'APPROVED');
  await rm(join(repo, 'check/extra.txt'));
  await assert.rejects(move('COMPLETE'), /产物.*不存在|审阅依据已变化/);
  await put(repo, 'check/extra.txt', '确认后修改');
  await move('COMPLETE');
  assert.equal((await readWork(repo, workPath)).globalState, 'COMPLETE');
});

test('标准服务端基础工程交给非视觉模块，独立轻量修复和返工不扩展范围', () => {
  const work = { workItemType: 'FOUNDATION', stageId: 'foundation-engineering', stack: 'nodejs', globalState: 'COMPLETE' };
  assert.match(foundationNext(work), /非视觉 MODULE/);
  assert.equal(foundationNext({ ...work, workflowMode: 'light' }), undefined);
  assert.equal(foundationNext({ ...work, globalState: 'RETURN' }), undefined);
});

/** 普通实现可在原路径演进，但未经声明的更名和失效证据都会阻断复验。 */
test('基础工程下游复验拒绝无依据的更名，仍复核原审批与执行证据', async (t) => {
  const context = await fixture(t);
  const { repo, workPath: workItem, send, submit } = context;
  await runEngineeringStage(context, 'foundation');
  const original = join(repo, 'lib/sample.dart');
  const renamed = join(repo, 'lib/module.dart');
  await rename(original, renamed);
  await assert.rejects(transitionWork({ repo, workItem, to: 'COMPLETE', args: {} }), /交付文件/);
  await rename(renamed, original);
  const review = await send('验收范围');
  await submit(review.token, 'APPROVED');
  await transitionWork({ repo, workItem, to: 'COMPLETE', args: {} });
  const source = loadWork(repo, workItem);
  await put(repo, 'lib/sample.dart', '模块补全原路径业务实现');
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await rename(original, renamed);
  assert.throws(() => verifyFoundation(repo, source), /交付文件不存在/);
  assert.equal(inspect({ repo, workItem, check: true }).status, 'BLOCKED');
  await rename(renamed, original);
  await put(repo, 'check/flow.txt', '补充原验收范围说明');
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await rm(join(repo, 'check/flow.txt'));
  assert.throws(() => verifyFoundation(repo, source), /产物.*不存在|审阅依据已变化/);
  await put(repo, 'check/flow.txt', '验收范围');
  await rm(join(repo, source.evidenceRoot, 'execution-state.json'));
  assert.throws(() => verifyFoundation(repo, source), /execution-state|Execution State/);
});

test('没有工程卡时基础工程完成直接交给阶段 5，重读不重复创建模块或绕过失效证据', async (t) => {
  const context = await fixture(t);
  const { repo, workPath: workItem } = context;
  await runEngineeringStage(context, 'foundation');
  assert.match(inspect({ repo, workItem }).next.join(''), /transition --to COMPLETE/);
  const done = await transitionWork({ repo, workItem, to: 'COMPLETE', args: {} });
  assert.match(done.next.join(''), /自动进入阶段 5.*init.*PAGE.*V1/);
  assert.equal(done.metadata.requirementExploration.project.state, 'suggest');
  assert.equal(done.metadata.requirementExploration.module, undefined);
  assert.match(done.next.join(''), /V0 需求拓展.*项目全局.*开发顺序/);
  assert.match(done.next.join(''), /V1–V3 使用 Codex 持续模式/);
  assert.deepEqual(inspect({ repo, workItem, check: true }).next, done.next);
  const dashboard = readAppWorkshop(repo);
  assert.equal(dashboard.stages[3].status, 'completed');
  assert.equal(dashboard.stages[4].status, 'pending');
  assert.equal(dashboard.workItems.length, 1);
  await initializeWork({ repo, args: { id: 'other', stack: 'flutter', type: 'PAGE', 'project-id': 'other', objective: '其他项目' } });
  assert.equal(readAppWorkshop(repo, { workItemPath: workItem }).stages[4].status, 'pending');
  // 基础工程移交时先完成全局分析，首个真实页面只补模块专项。
  const spec = await putJson(repo, 'analyze-project.json', { action: 'analyze', analysis: '先实现首页入口，再联调详情和返回路径',
    monetization: { recommendation: '首页不增加付费入口', reason: '先让用户完整体验现有导航' },
    flow: ['首页', '详情', '返回首页'], recommendation: '优先打通首页到详情，便于尽早发现导航断点。', assistantMessageRef: '助手交接时推荐首页优先',
    basisVersion: done.metadata.requirementExploration.project.basisVersion });
  await exploreRequirements({ repo, workItem, loadWork, scope: 'project', spec });
  const home = await initializeWork({ repo, args: { id: 'home', stack: 'flutter', type: 'PAGE', objective: '首页' } });
  assert.equal(home.metadata.requirementExploration.project.state, 'settled');
  assert.equal(home.metadata.requirementExploration.module.state, 'suggest');
  assert.match(home.next.join(''), /主动分析当前模块/);
  const pinned = readAppWorkshop(repo, { workItemPath: workItem });
  assert.equal(pinned.current.path, workItem);
  assert.equal(pinned.stages[3].status, 'completed');
  assert.equal(pinned.stages[4].status, 'current');
  const work = await readWork(repo, workItem);
  await rm(join(repo, work.evidenceRoot, 'execution-state.json'));
  const blocked = inspect({ repo, workItem });
  assert.equal(blocked.status, 'BLOCKED');
  assert.doesNotMatch(blocked.next.join(''), /自动进入阶段 5/);
});

test('工程审阅确认后沿原续作接入阶段 5，退回、未完成和缺失证据不能跨阶段', async (t) => {
  const context = await fixture(t);
  const { repo, workPath, send, submit } = context;
  /** 使用真实工程卡的提交结果领取续作，保留原工作项身份。 */
  async function decide(decision) {
    const card = await send(decision);
    const result = await submit(card.token, decision);
    const output = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: result });
    const { requestId } = output.structuredContent.workshopContinuation;
    return callWorkshopContinuation('claim_workshop_continuation', { requestId, claimId: randomUUID() });
  }
  await runEngineeringStage(context, 'foundation');
  const rejected = await decide('REJECTED');
  assert.doesNotMatch(rejected.instruction, /自动进入阶段 5/);
  const approved = await decide('APPROVED');
  assert.match(approved.instruction, /foundation-review.*COMPLETE.*自动进入阶段 5.*refresh_app_workshop.*previousReview/);
  const previous = { workItemPath: workPath, requestId: approved.requestId, claimId: approved.claimId };
  const page = await initializeWork({ repo, args: { type: 'PAGE', id: 'home', stack: 'flutter', objective: '首页' } });
  /** 模拟已准备好的 V1 待审快照，验证服务端对原卡与目标卡的绑定。 */
  const receive = () => attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous, {
    _meta: { ui: { resourceUri: 'ui://test/module' } },
    structuredContent: { projectPath: repo, workItemPath: page.metadata.workItemPath, stage: 'V1', kind: 'module-plan', token: 'pending' },
  });
  await assert.rejects(receive(), /尚未核实下一张/);
  await transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} });
  await rm(join(repo, 'check/flow.txt'));
  await assert.rejects(receive(), /交接依据已失效/);
  await put(repo, 'check/flow.txt', '沿用原路径补充工程说明');
  assert.equal((await receive()).structuredContent.continuationReceipt.requestId, approved.requestId);
});

for (const [stage, purpose] of [['6', 'feature'], ['7', 'final']]) {
  test(`阶段 ${stage} 确认后可以交接下一批，禁止原卡、过期版本和返修串批`, async (t) => {
    const { repo, workPath, send, submit } = await fixture(t, purpose);
    /** 用实际提交决定领取交接，避免直接制造账本状态。 */
    async function decide(card, decision) {
      const result = await submit(card.token, decision);
      const output = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: result });
      const { requestId } = output.structuredContent.workshopContinuation;
      const claimId = randomUUID();
      await callWorkshopContinuation('claim_workshop_continuation', { requestId, claimId });
      return { requestId, claimId, workItemPath: workPath };
    }
    /** 按真实批次和版本登记打开回执。 */
    const receive = (previous, card) => attachWorkshopContinuationReceipt(repo, 'show_workflow_evidence_review', {}, previous,
      { _meta: { ui: { resourceUri: 'ui://test/integration' } }, structuredContent: card });
    const first = await send('首批', 'first');
    const approved = await decide(first, 'APPROVED');
    const old = await send('第二批', 'second');
    const current = await send('第二批更新', 'second');
    await assert.rejects(receive(approved, first), /尚未核实下一张/);
    assert.equal(old.reviewVersion, current.reviewVersion);
    await assert.rejects(receive(approved, { ...current, reviewVersion: randomUUID() }), /下一张审阅卡已变化/);
    const next = await receive(approved, old);
    assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', next.structuredContent.continuationReceipt)).status, 'opened');
    const rejected = await decide(current, 'REJECTED');
    await assert.rejects(receive(rejected, await send('第三批', 'third')), /返修审阅卡/);
    const revised = await receive(rejected, await send('第二批返修', 'second'));
    assert.equal(revised.structuredContent.continuationReceipt.requestId, rejected.requestId);
  });
}

test('集成不强制创建审阅，前一证据轮次已退回的历史决定不影响新轮次', async (t) => {
  const { repo, workPath, send, submit } = await fixture(t, 'feature');
  const work = loadWork(repo, workPath);
  assert.doesNotThrow(() => assertEngineeringReviews(repo, work));
  const card = await send('修正前');
  await submit(card.token, 'REJECTED');
  assert.throws(() => assertEngineeringReviews(repo, work), /已退回/);
  work.evidenceRoot += '-next';
  assert.doesNotThrow(() => assertEngineeringReviews(repo, work));
});

test('同路径附件更新保留会话，清单消失才剔除焦点，保留同类的其他批次及其重连入口', async (t) => {
  const { repo, workPath, send } = await fixture(t, 'feature');
  const index = createReviewIndex();
  const dashboard = readAppWorkshop(repo, { workItemPath: workPath });
  const owner = { snapshot: dashboard, scope: { view: 'project-workshop.html', projectPath: repo } };
  /** 模拟同一工坊连续送审两个批次，只有其中一个批次的附件发生变化。 */
  async function register(title, batch) {
    const snapshot = await send(title, batch);
    return index.register('show_workflow_evidence_review', {}, { snapshot, scope: { token: snapshot.token } }, dashboard);
  }
  const old = await register('第一批', 'first');
  const sibling = await register('第二批', 'second');
  assert.equal(index.decorate(dashboard, old).focusReviewId, old);
  await put(repo, 'check/first.txt', '未送审的内容');
  const fresh = index.decorate(dashboard, old);
  assert.equal(fresh.focusReviewId, old);
  assert.deepEqual(new Set(fresh.reviewEntries.map(entry => entry.id)), new Set([old, sibling]));
  assert.deepEqual(createReviewIndex().decorate(dashboard).reviewEntries.map(entry => entry.batchId).sort(), ['first', 'second']);
  assert.doesNotThrow(() => index.lookup(owner, dashboard, workPath, old));
  await rm(join(repo, 'check/second.json'));
  assert.deepEqual(index.decorate(dashboard).reviewEntries.map(entry => entry.id), [old]);
  assert.throws(() => index.lookup(owner, dashboard, workPath, sibling), /已变化/);
});

test('阶段 4 和 6 重连后按实际批次重开，服务端已有决定优先于旧窗口', async (t) => {
  for (const integration of [undefined, 'feature']) {
    const { repo, workPath, send, submit } = await fixture(t, integration);
    const work = await readWork(repo, workPath);
    work.globalState = 'VALIDATING';
    await putJson(repo, workPath, work);
    const first = await send('当前工程');
    const dashboard = readAppWorkshop(repo, { workItemPath: workPath });
    const index = createReviewIndex();
    const focus = index.register('show_workflow_evidence_review', {}, { snapshot: first, scope: { token: first.token } }, dashboard);
    assert.deepEqual(index.decorate(dashboard).reviewEntries.map((row) => row.id), [focus]);
    const [entry] = createReviewIndex().decorate(dashboard).reviewEntries;
    assert.equal(entry.openable, true);
    assert.equal(entry.stageId, dashboard.current.stageId);
    const owner = { snapshot: dashboard, scope: { view: 'project-workshop.html', projectPath: repo } };
    const target = { projectPath: repo, workItemPath: workPath, reviewId: entry.id };
    const { snapshot } = await pendingReviewSnapshot(owner, target);
    assert.equal(snapshot.reviewVersion, first.reviewVersion);
    await submit(snapshot.token, 'APPROVED');
    assert.equal(index.decorate(dashboard).reviewEntries.length, 0);
    await assert.rejects(pendingReviewSnapshot(owner, target));
  }
});
