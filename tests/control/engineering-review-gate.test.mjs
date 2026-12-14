import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createReviewIndex } from '../../skills/app-workflow-control/scripts/runtime/workshop-entry.mjs';
import { pendingReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/workshop-pending-review.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { initializeWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { createFixture, frozenReview, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';

/** 隔离工作项和用户决定，使用真实的证据送审路径建立每轮审阅。 */
async function fixture(t, integration = false) {
  const context = await createFixture();
  const { repo } = context;
  const oldTokens = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (oldTokens === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = oldTokens;
    await rm(repo, { recursive: true, force: true });
  });
  if (integration) {
    const created = await initializeWork({ repo, args: {
      id: 'cross', stack: 'flutter', type: 'INTEGRATION', 'integration-purpose': 'feature', objective: '跨模块实测',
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
      stage: integration ? '6' : '4', kind: integration ? 'cross-module-review' : 'foundation-review',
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
    await assert.rejects(move('PASSED'), /工程审阅清单内容已变化/);
    const next = await send('修订稿');
    await assert.rejects(move('PASSED'), /待用户确认/);
    await submit(next.token, 'APPROVED');
  } });
  const extra = await send('追加', 'extra');
  await assert.rejects(move('COMPLETE'), /待用户确认/);
  await submit(extra.token, 'APPROVED');
  await put(repo, 'check/extra.txt', '确认后修改');
  await assert.rejects(move('COMPLETE'), /工程审阅附件内容已变化/);
  await put(repo, 'check/extra.txt', '追加');
  await move('COMPLETE');
});

test('集成不强制创建审阅，前一证据轮次已退回的历史决定不影响新轮次', async (t) => {
  const { repo, workPath, send, submit } = await fixture(t, true);
  const work = loadWork(repo, workPath);
  assert.doesNotThrow(() => assertEngineeringReviews(repo, work));
  const card = await send('修正前');
  await submit(card.token, 'REJECTED');
  assert.throws(() => assertEngineeringReviews(repo, work), /已退回/);
  work.evidenceRoot += '-next';
  assert.doesNotThrow(() => assertEngineeringReviews(repo, work));
});

test('附件换稿或清单消失时剔除旧会话和焦点，保留同类的其他批次及其重连入口', async (t) => {
  const { repo, workPath, send } = await fixture(t, true);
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
  assert.equal(fresh.focusReviewId, undefined);
  assert.deepEqual(fresh.reviewEntries.map((entry) => entry.id), [sibling]);
  assert.deepEqual(createReviewIndex().decorate(dashboard).reviewEntries.map((entry) => entry.batchId), ['second']);
  assert.throws(() => index.lookup(owner, dashboard, workPath, old), /已变化/);
  await rm(join(repo, 'check/second.json'));
  assert.deepEqual(index.decorate(dashboard).reviewEntries, []);
  assert.throws(() => index.lookup(owner, dashboard, workPath, sibling), /已变化/);
});

test('阶段 4 和 6 重连后按实际批次重开，服务端已有决定优先于旧窗口', async (t) => {
  for (const integration of [false, true]) {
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
