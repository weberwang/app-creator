import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { setup } from './stage5-review-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { frozenReview, prepareFormalVisualFixture, putJson, readWork } from './controller-fixture.mjs';
import { advanceVisual, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { finalizeEntityReview, inspectEntityReview, prepareEntityDeletion, recordEntityDecision, resolveEntityDecision } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review-store.mjs';
import { assertFinalizedModuleEntityReview } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review.mjs';
import { applyWorkshopReviewReset, listWorkshopReviewResults, previewWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab, withWorkshopTabSubmission } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';

/** 使用实际模块入口和临时审批目录，业务模块覆盖没有独立视觉对象的情形。 */
async function fixture(t, type = 'MODULE') {
  const context = await setup(t, { type });
  const { repo, workPath, manifest, call, save } = context;
  const prior = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = join(repo, 'tabs');
  t.after(() => {
    if (prior === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = prior;
  });
  const plan = type === 'PAGE' ? (await prepareFormalVisualFixture(context)).plan : {
    schemaVersion: '1.0', workItemId: context.work.workItemId,
    productionAnalysis: productionAnalysisFixture('open'),
    entries: [{ kind: 'function', id: 'open', command: 'node --version', requirementId: 'fixture-requirement-1' }],
  };
  delete plan.entityReview;
  plan.dataLayer = { records: [{
    id: 'wallet', name: '钱包', meaning: '当前账户资产', identity: '账户编号', owner: '余额服务',
    fields: [{ id: 'coins', name: '金币', type: '整数', meaning: '已到账数量', constraints: '不得为负数' }],
    verification: { kind: 'function', id: 'open' },
  }] };
  const work = await readWork(repo, workPath);
  const target = { planPath: 'approval/combined.json', reviewPath: 'approval/combined-audit.json' };
  /** 每次换稿都让真实工作项和模块图引用当前方案。 */
  async function bind() {
    await putJson(repo, target.planPath, plan);
    const ref = await frozenReview(repo, target.planPath);
    (work.visual ?? work).modulePlanRef = ref;
    work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
    work.globalState = 'PROPOSAL';
    await putJson(repo, workPath, work);
    manifest.items[0].artifacts.splice(-1, 1, ref);
    await save();
    return ref;
  }
  const ref = await bind();
  return { ...context, work, plan, target, ref, bind,
    list: () => listWorkshopReviewResults(repo, workPath, loadWork(repo, workPath), 'scene-production', 'V1'),
    approve: token => call('submit_stage5_review', { token, decision: 'APPROVED' }) };
}

for (const type of ['PAGE', 'MODULE']) {
  test(type + ' 模块与实体同卡确认，保留已签署方案并实际推进 V2', async t => {
    const { call, approve, repo, workPath, plan, ref, target, list } = await fixture(t, type);
    const card = await call('show_stage5_review');
    assert.deepEqual(card.items.map(item => item.id), ['module-design-diagram', 'module-entity:wallet']);
    const [entity, field] = card.items[1].children;
    assert.match(entity.description, /余额服务/);
    assert.match(field.description, /已到账数量.*\n\n不得为负数/);
    assert.equal(list().filter(row => row.kind === 'entity-review').length, 0);
    const result = await approve(card.token);
    assert.equal(result.entityReview.finalizationDecisionRef, result.userMessageRef);
    assert.equal(result.entityReview.confirmations[0].decisionRef, result.userMessageRef);
    assert.deepEqual((await approve(card.token)).entityReview, result.entityReview);
    const record = await readWork(repo, result.decisionRef.path);
    assert.deepEqual(record.entityReview, result.entityReview);
    assertFinalizedModuleEntityReview({ ...plan, objectId: plan.objectId ?? plan.workItemId, entityReview: result.entityReview });
    assert.equal(call('read_stage5_review').entityReview.finalizationPlanVersion, card.reviewVersion);
    assert.deepEqual(await frozenReview(repo, target.planPath), ref);
    assert.ok(inspectEntityReview(repo, target).finalizedAt);
    await assert.rejects(finalizeEntityReview(repo, target, { reviewVersion: card.reviewVersion, decisionRef: 'codex-panel:duplicate', confirmAll: true }), /已封存/);
    assert.deepEqual(await frozenReview(repo, target.planPath), ref);
    await advanceVisual({ repo, workItem: workPath, to: 'V2', decision: result.decisionRef.path });
    const advanced = await readWork(repo, workPath);
    assert.equal(advanced.visual?.stage ?? advanced.moduleStage, 'V2');
    assert.ok(inspectEntityReview(repo, target).finalizedAt);
  });
}

test('字段反馈能随整卡退回，换稿后必须重新审批，不能复用旧卡令牌', async t => {
  const { call, approve, repo, workPath, bind, target, plan } = await fixture(t);
  const card = await call('show_stage5_review');
  await attachWorkshopReviewTabs(card, [repo, workPath, 'stage5']);
  const { id } = card.items[1].children[1];
  const { edits: [edit] } = await saveWorkshopReviewTab({ token: card.token, id, operation: 'edit', description: '需排除冻结金额' });
  const args = { token: card.token, decision: 'APPROVED' };
  await assert.rejects(withWorkshopTabSubmission(args, () => approve(card.token)), /标签意见/);
  args.decision = 'REJECTED';
  args.feedback = `修改「${edit.label}」[${id}]：${edit.description}`;
  const rejected = await withWorkshopTabSubmission(args, () => call('submit_stage5_review', args));
  assert.equal(rejected.feedback, args.feedback);
  assert.equal(rejected.entityReview, undefined);
  assert.equal(inspectEntityReview(repo, target).finalizedAt, null);
  plan.dataLayer.records[0].fields[0].meaning = '已到账且未冻结的数量';
  await bind();
  const revised = await call('show_stage5_review');
  await assert.rejects(approve(card.token), /变化/);
  assert.equal(revised.decision, 'PENDING');
  assert.ok((await approve(revised.token)).entityReview);
});

test('专用卡的实体删除不能借模块整卡批准跳过，撤销请求后才能通过', async t => {
  const { call, repo, target, approve } = await fixture(t);
  const card = await call('show_stage5_review');
  const state = inspectEntityReview(repo, target);
  const { key } = state.entities[0];
  const input = { reviewVersion: state.reviewVersion, key };
  const pending = await recordEntityDecision(repo, target, { ...input, deleteEntity: true }, 'codex-panel:delete');
  await assert.rejects(approve(card.token), /待处理请求/);
  assert.equal(call('read_stage5_review').decision, 'PENDING');
  await recordEntityDecision(repo, target, { ...input, cancelRequest: pending.state.pendingRequests[0].id }, 'codex-panel:cancel');
  assert.ok((await approve(card.token)).entityReview);
});

test('实体附件不能替代 V0 生产分析，绑定同一份方案后才可正式送审和批准', async t => {
  const { work, workPath, repo, ref, call, approve } = await fixture(t);
  delete work.modulePlanRef;
  await putJson(repo, workPath, work);
  await assert.rejects(call('show_stage5_review'), /V0 生产分析.*modulePlanRef/);
  work.modulePlanRef = ref;
  await putJson(repo, workPath, work);
  const card = await call('show_stage5_review');
  assert.equal(card.items[1].id, 'module-entity:wallet');
  assert.equal((await approve(card.token)).entityReview.finalizationPlanVersion, card.reviewVersion);
});

test('整卡退回后不得直接移除实体，完成影响确认与回写后可随整卡封存空清单', async t => {
  const { repo, plan, call, approve, target, bind } = await fixture(t);
  const card = await call('show_stage5_review');
  await call('submit_stage5_review', { token: card.token, decision: 'REJECTED', feedback: '把钱包职责交给共享账户' });
  const records = plan.dataLayer.records;
  plan.dataLayer = { records: [], noDataReason: '由共享账户提供余额' };
  await bind();
  await assert.rejects(approve((await call('show_stage5_review')).token), /确认影响方案/);
  plan.dataLayer = { records };
  await bind();
  const { reviewVersion, entities: [{ key }] } = inspectEntityReview(repo, target);
  const input = { reviewVersion, key };
  const pending = await recordEntityDecision(repo, target, { ...input, deleteEntity: true }, 'codex-panel:delete');
  const requestId = pending.state.pendingRequests[0].id;
  const proposal = await prepareEntityDeletion(repo, target, { reviewVersion, requestId, impacts: [{
    id: 'balance', function: '查询余额', design: '读取共享余额', acceptance: '打开时仍能看到余额', takeover: '由账户模块提供',
    entries: [{ kind: 'function', id: 'open' }],
  }] });
  const planVersion = proposal.pendingRequests[0].deletionPlan.version;
  await recordEntityDecision(repo, target, { ...input, requestId, approveDeletion: true, planVersion, cancelImpactIds: [] }, 'codex-panel:impact');
  plan.dataLayer = { records: [], noDataReason: '由共享账户提供余额' };
  await bind();
  const revised = await call('show_stage5_review');
  assert.equal(revised.items[1].id, 'module-entity:empty');
  await assert.rejects(approve(revised.token), /待处理请求/);
  await resolveEntityDecision(repo, target, { requestId, keys: [key] });
  assert.deepEqual((await approve(revised.token)).entityReview.confirmations, []);
  assert.ok(inspectEntityReview(repo, target).finalizedAt);
});

test('整个 V1 重置同步撤回实体决定，重开同一稿件须由用户重新提交', async t => {
  const { call, repo, target, approve, list, workPath } = await fixture(t);
  const card = await call('show_stage5_review');
  const before = await approve(card.token);
  const row = list().find(item => item.kind === 'module-plan');
  const preview = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: row.id, reason: '核对余额字段' });
  await applyWorkshopReviewReset(repo, preview.token);
  assert.equal(inspectEntityReview(repo, target).finalizedAt, null);
  await assert.rejects(approve(card.token), /变化/);
  const after = await approve((await call('show_stage5_review')).token);
  assert.notEqual(after.entityReview.finalizationDecisionRef, before.entityReview.finalizationDecisionRef);
});

test('决定文件和引用即使同时更新，也不得替换真实用户绑定的逐项确认', async t => {
  const { repo, workPath, target, approve, call } = await fixture(t);
  const result = await approve((await call('show_stage5_review')).token);
  const record = await readWork(repo, result.decisionRef.path);
  const slotPath = result.decisionRef.path.replace(/[^/]+$/, record.slotKey + '.json');
  const slot = await readWork(repo, slotPath);
  record.entityReview.confirmations[0].decisionRef = 'codex-panel:other';
  await putJson(repo, result.decisionRef.path, record);
  slot.decisionRef = await frozenReview(repo, result.decisionRef.path);
  await putJson(repo, slotPath, slot);
  assert.throws(() => call('read_stage5_review'), /未绑定本次数据实体确认/);
  assert.equal(inspectEntityReview(repo, target).finalizedAt, null);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V2', decision: result.decisionRef.path }), /未绑定本次数据实体确认/);
});
