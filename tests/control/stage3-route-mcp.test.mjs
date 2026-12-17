import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { frozenReview, put, putJson } from './controller-fixture.mjs';
import { routeFixture, routeGoal } from './stage3-route-fixture.mjs';
import { withWorkshopMcp } from './workshop-mcp-fixture.mjs';

/** 所有操作都经 JSON-RPC 工坊入口执行，子卡只使用宿主签发的会话与令牌。 */
function workshop(call, workItemPath, meta) {
  /** 保留服务端的具体拒绝原因，避免快照缺失掩盖协议问题。 */
  async function invoke(name, args) {
    const reply = await call(name, args, meta);
    assert.ok(!reply.isError, name + ' ' + reply.content[0].text);
    return reply.structuredContent;
  }
  /** 重启后使用总览重新发现的入口，不能沿用旧进程的子会话。 */
  async function open(editorId, reviewId) {
    const { snapshot, html } = await invoke('open_workshop_inline_review', { editorId, reviewId, workItemPath });
    assert.match(html, /technical-route-navigation/);
    return snapshot;
  }
  /** 使用真实子卡授权范围，不直接调用底层保存或提交函数。 */
  function inline(card, name, args) {
    return invoke('call_workshop_inline_review', { editorId: card.editorSession, name, arguments: { token: card.token, ...args } });
  }
  /** 用户点击一次整卡确认，提交准确对应最近一次保存的路线预览。 */
  function submit(card) {
    return inline(card, 'submit_stage3_review', { decision: 'APPROVED', routeDraftVersion: card.routeDraftVersion,
      selectionDetails: card.selectionDetails });
  }
  return { invoke, open, inline, submit };
}

test('技术路线跨连接恢复，改选后刷新自动同步，同一领取者无需第二次审阅即可推进', async (t) => {
  const { repo, workPath } = await routeFixture(t);
  const target = { projectPath: repo, workItemPath: workPath };
  const goal = routeGoal('delivery', ['接口']);
  const source = '# 技术方案\n\n[技术路线](./routes.json)\n\n## 接口\n读取本地路径。';
  await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
  const architecturePath = await put(repo, 'docs/architecture.md', source);
  const args = { ...target, review: 'stage3_review', architecturePath };
  const meta = { 'codex/thread-id': randomUUID(), 'codex/turn-id': randomUUID() };
  const selectionDetails = { technicalRoutes: [{ targetId: goal.id, optionId: 'remote', note: '降低初次安装体积' }] };
  let draft;
  await withWorkshopMcp(repo, async (call) => {
    const { invoke, open, inline } = workshop(call, workPath, meta);
    const first = await invoke('show_app_workshop', args);
    const card = await open(first.editorSession, first.focusReviewId);
    assert.equal(card.decision, 'PENDING');
    assert.equal(card.selectionDetails.technicalRoutes[0].optionId, 'local');
    draft = await inline(card, 'save_stage3_route_draft', { routeDraftVersion: card.routeDraftVersion, selectionDetails });
    assert.deepEqual(draft.routeSyncRequired, [goal.id]);
    assert.equal(draft.decisionRef, undefined);
    const reopened = await open(first.editorSession, first.focusReviewId);
    assert.deepEqual(reopened.selectionDetails, selectionDetails);
    assert.equal(reopened.routeDraftVersion, draft.routeDraftVersion);
  });

  // 完整退出并重启服务，防止测试只覆盖会话内缓存。
  await withWorkshopMcp(repo, async (call) => {
    const { invoke, open, inline, submit } = workshop(call, workPath, meta);
    const dashboard = await invoke('show_app_workshop', target);
    const entry = dashboard.reviewEntries.find((item) => item.kind === 'technical-plan' && item.openable);
    assert.ok(entry);
    const restored = await open(dashboard.editorSession, entry.id);
    assert.equal(restored.reviewVersion, draft.reviewVersion);
    assert.deepEqual(restored.selectionDetails, selectionDetails);
    assert.deepEqual((await inline(restored, 'save_stage3_route_draft', {})).selectionDetails, selectionDetails);
    const selected = await submit(restored);
    assert.equal(selected.decision, 'ROUTES_SELECTED');
    assert.equal(selected.approval, undefined);
    assert.equal(selected.feedback, undefined);
    // 用户点击的是确认，但改选路线需要同步方案，回读不能将其提升为批准。
    const recovered = await inline(restored, 'read_project_review_submission', {});
    assert.equal(recovered.decision, 'ROUTES_SELECTED');
    assert.deepEqual(recovered.selectionDetails, selectionDetails);
    assert.equal(recovered.workshopContinuation.requestId, selected.workshopContinuation.requestId);
    const previousReview = { workItemPath: workPath, claimId: randomUUID(), requestId: selected.workshopContinuation.requestId };
    const revise = await invoke('claim_workshop_continuation', { projectPath: repo, ...previousReview });
    assert.equal(revise.intent, 'revise');
    assert.match(revise.instruction, /routeSyncRequired.*自动同步.*不再送审/);

    goal.applied = { optionId: 'remote' };
    await putJson(repo, 'docs/routes.json', { technicalRoutes: [goal] });
    await put(repo, architecturePath, source.replace('读取本地路径', '请求下载地址，校验资源摘要'));
    const before = await frozenReview(repo, architecturePath);
    const wrong = await call('refresh_app_workshop', { ...args, previousReview: { ...previousReview, claimId: randomUUID() } }, meta);
    assert.equal(wrong.isError, true);
    assert.match(wrong.content[0].text, /领取凭据/);
    assert.deepEqual(await frozenReview(repo, architecturePath), before);
    const refresh = await invoke('refresh_app_workshop', { ...args, previousReview });
    assert.equal(refresh.reused, true);
    assert.equal(refresh.editorSession, undefined);
    assert.equal(refresh.focusReviewId, undefined);
    assert.equal(refresh.decision, 'APPROVED');
    assert.equal(refresh.requestId, previousReview.requestId);
    const approved = await invoke('read_stage3_review', { ...target, architecturePath });
    assert.equal(approved.decision, 'APPROVED');
    assert.deepEqual(refresh.decisionRef, approved.decisionRef);
    assert.equal(approved.userMessageRef, selected.userMessageRef);
    assert.deepEqual(approved.routeSelectionRef, selected.decisionRef);
    assert.deepEqual(approved.approval.targetRef, await frozenReview(repo, architecturePath));
    assert.deepEqual(approved.selectionDetails, selectionDetails);
    // 同步回执丢失后再次刷新只恢复原交接，不允许另一领取者重复消费。
    const duplicate = await invoke('refresh_app_workshop', { ...args, previousReview });
    const { requestId } = refresh;
    assert.deepEqual(duplicate.decisionRef, approved.decisionRef);
    assert.equal(duplicate.requestId, requestId);
    assert.equal(requestId, previousReview.requestId);
    const advance = await invoke('claim_workshop_continuation', { ...target, ...previousReview });
    assert.equal(advance.intent, 'advance');
    assert.deepEqual(advance.source, approved.decisionRef);
    assert.match(advance.instruction, /不.*重复送审/);
    assert.equal((await invoke('claim_workshop_continuation', { ...target, requestId, claimId: randomUUID() })).claimed, false);
    const current = await invoke('read_app_workshop', target);
    assert.equal(current.reviewEntries.some((item) => item.kind === 'technical-plan' && item.openable), false);
  });
});
