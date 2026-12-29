import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';

/** 只从服务端发现当前版本，避免误把历史卡片作为待审目标。 */
async function pending(call, scope, kind) {
  const { reviews } = await call('read_workshop_chat', scope);
  const matches = reviews.filter((row) => row.kind === kind && row.pending);
  assert.equal(matches.length, 1, JSON.stringify(reviews));
  return { ...scope, targetId: matches[0].targetId, intent: 'approve' };
}

test('阶段 3 表单等待时改选路线使原请求过期，只有最新保存稿可签署且同步前不能推进', async (t) => {
  const { repo, scope, advance } = await routeFixture(t);
  const target = { projectPath: repo, ...scope };
  const goal = routeGoal('delivery', ['接口']);
  const body = '# 技术方案\n\n[技术路线](./routes.json)\n\n## 接口\n读取本地路径。';
  await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
  const architecturePath = await put(repo, 'docs/architecture.md', body);
  const card = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  const selectionDetails = { technicalRoutes: [{ targetId: goal.id, optionId: 'remote', note: '减少安装体积' }] };
  await withChatMcp(repo, async (call, enqueue) => {
    const original = await pending(call, target, 'technical-plan');
    let saved;
    // 在旧表单返回前通过原卡改选，验证服务端对同一轮次内不同草稿版本的隔离。
    enqueue(async (form) => {
      assert.match(form.message, /随包交付/);
      saved = await callStage3ReviewTool(repo, 'save_stage3_route_draft', {
        token: card.token, routeDraftVersion: card.routeDraftVersion, selectionDetails,
      });
      return { action: 'accept', content: { confirm: true } };
    });
    const stale = await call('request_workshop_chat_review', original);
    assert.equal(stale.status, 'stale');
    assert.equal(stale.recorded, false);
    const current = await pending(call, target, 'technical-plan');
    assert.notEqual(current.targetId, original.targetId);
    assert.equal((await call('request_workshop_chat_review', original)).status, 'stale');
    // 表单仅允许核对，拒绝在答复里夹带另一份选择。
    enqueue({ action: 'accept', content: { confirm: true, selectionDetails: card.selectionDetails } });
    await call('request_workshop_chat_review', current, /表单|字段|勾选/);
    assert.deepEqual(await pending(call, target, 'technical-plan'), current);
    enqueue((form) => {
      assert.ok(form.message.includes('第 ' + saved.routeDraftVersion + ' 版'));
      for (const text of ['确认以下路线并授权自动同步相关章节', '按需下载', '减少安装体积']) assert.ok(form.message.includes(text));
      return { action: 'accept', content: { confirm: true } };
    });
    const selected = await call('request_workshop_chat_review', current);
    assert.equal(selected.decision, 'ROUTES_SELECTED');
    assert.equal(selected.decisionSource, 'chat');
    assert.equal(selected.approval, undefined);
    assert.deepEqual(selected.selectionDetails, selectionDetails);
    assert.deepEqual(selected.routeSyncRequired, [goal.id]);
    await assert.rejects(advance(selected), /人工确认|当前轮次/);
    const claim = await call('claim_workshop_continuation', {
      ...target, requestId: selected.workshopContinuation.requestId, claimId: randomUUID(),
    });
    assert.equal(claim.intent, 'revise');
    assert.match(claim.instruction, /routeSyncRequired.*自动同步.*不再送审/);
    goal.applied = { optionId: 'remote' };
    goal.recommendedId = 'remote';
    await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
    await put(repo, architecturePath, body.replace('读取本地路径', '下载并校验资源'));
    const approved = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
    assert.equal(approved.decision, 'APPROVED');
    assert.equal(approved.decisionSource, 'chat');
    assert.equal(approved.userMessageRef, (await readWork(repo, selected.decisionRef.path)).userMessageRef);
    assert.deepEqual(approved.routeSelectionRef, selected.decisionRef);
    assert.deepEqual(approved.selectionDetails, selectionDetails);
  });
});

test('阶段 3 已选路线后另提修改，撤回原同步授权，新稿不能沿用原决定自动通过', async (t) => {
  const { repo, scope } = await routeFixture(t);
  const target = { projectPath: repo, ...scope };
  const goal = routeGoal('delivery', ['接口']);
  const body = '# 技术方案\n\n[技术路线](./routes.json)\n\n## 接口\n读取本地路径。';
  await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
  const architecturePath = await put(repo, 'docs/architecture.md', body);
  const card = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  await callStage3ReviewTool(repo, 'save_stage3_route_draft', { token: card.token, routeDraftVersion: card.routeDraftVersion,
    selectionDetails: { technicalRoutes: [{ targetId: goal.id, optionId: 'remote', note: '减少安装体积' }] } });
  await withChatMcp(repo, async (call, enqueue) => {
    enqueue({ action: 'accept', content: { confirm: true } });
    const selected = await call('request_workshop_chat_review', await pending(call, target, 'technical-plan'));
    assert.equal(selected.decision, 'ROUTES_SELECTED');
    const { reviews } = await call('read_workshop_chat', { ...target, purpose: 'revise' });
    const row = reviews.find((entry) => entry.kind === 'technical-plan');
    assert.equal(row.revisionIntent, 'revise');
    enqueue({ action: 'accept', content: { confirm: true } });
    const reset = await call('request_workshop_chat_review', { ...target, targetId: row.targetId,
      intent: row.revisionIntent, feedback: '下载需要支持断点续传' });
    assert.equal(reset.resubmit.review, 'stage3_review');
    goal.applied = { optionId: 'remote' };
    goal.recommendedId = 'remote';
    await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
    await put(repo, architecturePath, body.replace('读取本地路径', '下载并支持断点续传'));
    const revised = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
    assert.equal(revised.decision, 'PENDING');
    assert.equal(revised.routeSelectionRef, undefined);
  });
});

test('阶段 4 聊天退回阻断工程验收，新稿经本人确认后才能通过，同路径编辑沿用确认', async (t) => {
  const context = await createFixture();
  const { repo, workPath } = context;
  const scope = { projectPath: repo, workItemPath: workPath };
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, work);
  const artifact = 'check/entry.txt';
  /** 同一批次退回后按原路径重新送审。 */
  async function send(content) {
    await put(repo, artifact, content);
    const manifestPath = await putJson(repo, 'check/entry.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: '4', kind: 'foundation-review',
      mode: 'all', reviewId: 'entry', title: '基础入口核对',
      items: [{ id: 'entry', title: '入口行为', artifacts: [await frozenReview(repo, artifact)] }],
    });
    await callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath: workPath, manifestPath });
  }
  /** 让工作流控制器独立读取决定，避免只验证 MCP 的回执。 */
  const move = (to) => transitionWork({ repo, workItem: workPath, to, args: {} });
  await runEngineeringStage(context, 'foundation', { beforePassed: async () => {
    await send('打开首页');
    await withChatMcp(repo, async (call, enqueue) => {
      const original = await pending(call, scope, 'foundation-review');
      await assert.rejects(move('PASSED'), /待用户确认/);
      enqueue({ action: 'accept', content: { confirm: true, feedback: '缺少失败重试' } });
      const rejected = await call('request_workshop_chat_review', { ...original, intent: 'revise', feedback: '建议修改' });
      assert.equal(rejected.decision, 'REJECTED');
      assert.equal(rejected.feedback, '缺少失败重试');
      await assert.rejects(move('PASSED'), /已退回/);
      await send('打开首页，失败时允许重试');
      const updated = await pending(call, scope, 'foundation-review');
      assert.notEqual(updated.targetId, original.targetId);
      await assert.rejects(move('PASSED'), /待用户确认/);
      enqueue({ action: 'accept', content: { confirm: true } });
      const approved = await call('request_workshop_chat_review', updated);
      assert.equal(approved.decision, 'APPROVED');
      assert.equal(approved.decisionSource, 'chat');
      const inherited = await call('show_app_workshop', { ...scope, review: 'workflow_evidence_review', manifestPath: 'check/entry.json' });
      assert.equal(inherited.approvalSource, 'inherited');
      assert.deepEqual(inherited.decisionRef, approved.decisionRef);
    });
  } });
  await put(repo, artifact, '打开首页，失败后可重试');
  await move('COMPLETE');
  assert.equal((await readWork(repo, workPath)).globalState, 'COMPLETE');
});

test('阶段 6 聊天批准与原卡共用决定，阶段 7 最终验收必须返回原卡', async (t) => {
  const { repo, save, call: panel } = await setup(t, { type: 'FOUNDATION' });
  await withChatMcp(repo, async (call, enqueue) => {
    for (const [stage, purpose, kind] of [['6', 'feature', 'cross-module-review'], ['7', 'final', 'final-acceptance']]) {
      const { metadata: { workItemPath } } = await initializeWork({ repo, args: {
        id: 'integration-' + stage, stack: 'flutter', type: 'INTEGRATION',
        'integration-purpose': purpose, objective: '验证实际组合',
      } });
      const work = await readWork(repo, workItemPath);
      await putJson(repo, workItemPath, { ...work, globalState: 'VALIDATING' });
      const manifestPath = await save({ workItemId: work.workItemId, stage, kind, title: '正式入口检查',
        items: [{ id: 'flow', title: '正式入口', children: [{ id: 'sync', title: '状态同步' },
          { id: 'failure', title: '失败恢复' }] }] }, 'approval/stage-' + stage + '.json');
      const params = { workItemPath, manifestPath };
      const original = await panel('show_workflow_evidence_review', params);
      const scope = { projectPath: repo, workItemPath };
      const target = await pending(call, scope, kind);
      // 最终验收连确认表单都不应弹出，夹具会拒绝任何未排队的请求。
      if (stage === '6') enqueue({ action: 'accept', content: { confirm: true } });
      const result = await call('request_workshop_chat_review', target);
      const card = await panel('read_workflow_evidence_review', params);
      if (stage === '6') {
        assert.equal(result.decision, 'APPROVED');
        assert.equal(card.decision, 'APPROVED');
        assert.equal(card.decisionSource, 'chat');
        assert.ok(result.decisionRef?.path);
        assert.deepEqual(card.decisionRef, result.decisionRef);
      } else {
        assert.equal(result.status, 'card-required');
        assert.match(result.message, /原卡.*验收证据/);
        assert.equal(result.recorded, false);
        assert.equal(card.decision, 'PENDING');
        assert.equal(card.decisionRef, undefined);
        assert.deepEqual(await pending(call, scope, kind), target);
        // 阶段 7 须在原卡签署，签署后才可与其他工程证据一样沿用。
        await panel('submit_stage5_review', { token: original.token, decision: 'APPROVED' });
      }
      const inherited = await call('show_app_workshop', { ...scope, manifestPath, review: 'workflow_evidence_review' });
      assert.equal(inherited.approvalSource, 'inherited');
      assert.deepEqual(inherited.decisionRef, panel('read_workflow_evidence_review', params).decisionRef);
      assert.equal((await readWork(repo, workItemPath)).globalState, 'VALIDATING');
    }
  });
});
