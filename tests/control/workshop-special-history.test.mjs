import { approvePlan } from './module-phase-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { callEntityPanelTool } from '../../skills/app-workflow-control/scripts/runtime/module-entity-panel-tools.mjs';
import { callV2SketchReviewTool, reopenV2SketchReview } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-review-tools.mjs';
import { bindReviewQuality, qualityAction } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { createFixture, prepareFormalVisualFixture, putFoundationDataFixture, putJson, readWork } from './controller-fixture.mjs';

/** 每次测试使用独立的本机令牌目录，不依赖实际插件数据和上一次测试的历史。 */
async function isolatedHistory(t, repo, workItemPath) {
  const dir = await mkdtemp(join(tmpdir(), 'workshop-special-history-'));
  const previous = { V1_ENTITY_REVIEW_LINKS_DIR: process.env.V1_ENTITY_REVIEW_LINKS_DIR,
    WORKSHOP_RESET_PREVIEWS_DIR: process.env.WORKSHOP_RESET_PREVIEWS_DIR,
    V2_SKETCH_REVIEW_TOKENS_DIR: process.env.V2_SKETCH_REVIEW_TOKENS_DIR };
  process.env.V1_ENTITY_REVIEW_LINKS_DIR = join(dir, 'entity');
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(dir, 'reset');
  process.env.V2_SKETCH_REVIEW_TOKENS_DIR = join(dir, 'sketch');
  t.after(async () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await Promise.all([dir, repo].map((path) => rm(path, { recursive: true, force: true })));
  });
  return (recordId) => callAppWorkshopTool('read_workshop_history', { projectPath: repo, workItemPath, recordId });
}

/** 模块和全局实体共用同一组字段，便于核对历史快照与最初稿一致。 */
function signupRecord() {
  return { id: 'signup', name: '报名记录', meaning: '记录提交情况', identity: '报名编号', owner: '活动模块',
    source: '报名表', access: '报名接口', persistence: '本机存档', lifecycle: '报名至活动结束',
    verification: 'fixture-flow', consumers: ['报名页', '报名结果页'],
    fields: [{ id: 'status', name: '状态', type: '字符串', meaning: '当前提交状态' }] };
}

test('独立实体的链接和整卡共享原稿，修改、撤销、封存和重开保留真实事件', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'standalone-entity-'));
  const history = await isolatedHistory(t, repo, '@project');
  const target = { planPath: 'plan.json', reviewPath: 'reviews/entity.json' };
  await putJson(repo, target.planPath, { schemaVersion: '1.0', workItemId: 'signup', objectId: 'form',
    dataLayer: { records: [signupRecord()] } });
  const card = await callEntityPanelTool(repo, 'show_v1_entity', target);
  assert.deepEqual(await readdir(repo), ['plan.json']);
  const { key, sha256 } = card.entities[0];
  const link = await callEntityPanelTool(repo, 'create_v1_entity_review_link', { ...target, key });
  const common = { token: link.token, planSha256: card.planSha256, sha256 };
  const edited = await callEntityPanelTool(repo, 'submit_v1_entity_panel',
    { ...common, action: 'edit_field', fieldId: 'status', description: '显示最近一次提交结果' });
  const submitted = await history();
  assert.equal(submitted.total, 1);
  const [row] = submitted.records;
  assert.equal(card.historyId, row.id);
  assert.equal(Object.hasOwn(edited, 'historyId'), false);
  assert.equal(row.status, 'REJECTED');
  // 列表只传状态摘要，点开同一轮次后才返回当时的完整修改意见。
  assert.equal(Object.hasOwn(row, 'feedback'), false);
  assert.match((await history(row.id)).record.feedback, /报名记录.*状态.*显示最近一次提交结果/u);
  assert.equal((await callEntityPanelTool(repo, 'show_v1_entity', { linkToken: link.token })).historyId, row.id);
  await callEntityPanelTool(repo, 'submit_v1_entity_panel',
    { ...common, action: 'cancel_request', requestId: edited.entity.pendingFieldChanges[0].requestId });
  assert.equal((await history()).records[0].status, 'PENDING');
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { ...common, action: 'finalize' });
  await callEntityPanelTool(repo, 'show_v1_entity', target);
  assert.equal((await history()).total, 1);
  // 删除源稿后依然能读回原始清单与已经从当前卡撤销的意见。
  await rm(join(repo, target.planPath));
  const { record } = await history(row.id);
  assert.equal(record.content.entities[0].fields[0].meaning, '当前提交状态');
  assert.equal(record.status, 'APPROVED');
  assert.deepEqual(record.events.map((event) => event.status), ['PENDING', 'REJECTED', 'PENDING', 'APPROVED']);
  assert.equal(record.events[1].changes.fieldChange.description, '显示最近一次提交结果');
  assert.equal(record.events[2].changes.operation, 'cancel');
  assert.ok(!JSON.stringify(record).includes(link.token) && !JSON.stringify(record).includes(card.token));
});

test('阶段 4 空清单免审，封存重开沿用原轮次，重置后编辑和再确认归到新轮', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'global-history' });
  const history = await isolatedHistory(t, repo, workPath);
  const work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, work);
  const show = () => callEntityPanelTool(repo, 'show_stage4_global_entities', { workItemPath: workPath });
  await show();
  const empty = (await history()).records.find((row) => row.kind === 'foundation-data');
  assert.equal(empty.status, 'NOT_REQUIRED');
  await putFoundationDataFixture(repo, work, [signupRecord()]);
  const card = await show();
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: card.token, planSha256: card.planSha256, action: 'finalize',
  });
  await show();
  const records = (await history()).records.filter((row) => row.kind === 'foundation-data');
  assert.equal(records.length, 2);
  assert.equal(records.find((row) => row.current).id, card.historyId);
  assert.equal(records.find((row) => row.current).status, 'APPROVED');
  assert.match((await history(empty.id)).record.content.noDataReason, /无需/u);
  assert.deepEqual(await readWork(repo, workPath), work);

  // 重置后首次修改会从方案删除旧封存元数据，此时方案字节恰好恢复到第一次送审时的内容。
  const stage = await callAppWorkshopTool('read_app_workshop_stage', {
    projectPath: repo, workItemPath: workPath, stageId: 'foundation-engineering',
  });
  const reviewId = stage.reviews.find((row) => row.title === '全局数据实体审阅').id;
  const preview = await callAppWorkshopTool('preview_app_workshop_review_reset', {
    projectPath: repo, workItemPath: workPath, reviewId, reason: '重查提交状态',
  });
  await callAppWorkshopTool('apply_app_workshop_review_reset', { projectPath: repo, token: preview.token });
  const reopened = await show();
  const { key, sha256 } = reopened.entities[0];
  const edited = await callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: reopened.token, planSha256: reopened.planSha256, key, sha256, action: 'edit_field',
    fieldId: 'status', description: '记录提交时间',
  });
  const current = { token: reopened.token, planSha256: edited.planSha256, key, sha256 };
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    ...current, action: 'cancel_request', requestId: edited.entities[0].pendingFieldChanges[0].requestId,
  });
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { ...current, action: 'finalize' });
  await show();
  const after = (await history()).records.filter((row) => row.kind === 'foundation-data');
  assert.equal(after.length, 3);
  assert.equal(after.find((row) => row.id === card.historyId).status, 'RESET');
  assert.equal(after.find((row) => row.current).id, reopened.historyId);
  const { record } = await history(reopened.historyId);
  assert.deepEqual(record.events.map((event) => event.status), ['PENDING', 'REJECTED', 'PENDING', 'APPROVED']);
  assert.match(record.events[1].feedback, /记录提交时间/u);
});

test('单状态草图可从免审退回，改稿后新轮次的确认不会覆盖上一版', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'sketch-history', designImageMethod: 'host-tool' });
  const history = await isolatedHistory(t, repo, workPath);
  await prepareFormalVisualFixture({ repo, workPath });
  await approvePlan(repo, workPath);
  const work = await readWork(repo, workPath);
  const planPath = 'fixtures/sketch.json';
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    modulePlanRef: work.visual.modulePlanRef,
    designSummary: '报名页初稿',
    sketches: [{ id: 'ready', name: '报名页', stateId: 'ready', state: '可提交', regions: [{ label: '报名表单', x: 5, y: 10, width: 90, height: 65 }] }],
    entities: [{ id: 'form', name: '报名表单', fields: [{ id: 'name', name: '姓名', type: '文本', meaning: '显示填写的姓名' }] }] };
  /** 使用真实工坊入口重开生产材料，检查返修前后的历史归属。 */
  const show = () => callV2SketchReviewTool(repo, 'show_production_sketch_review', { workItemPath: workPath, planPath });
  await putJson(repo, planPath, plan);
  const first = await show();
  assert.equal((await show()).historyId, first.historyId);
  await callV2SketchReviewTool(repo, 'submit_production_sketch_review',
    { token: first.token, decision: 'REJECTED', feedback: '补充提交中的状态' });
  await putJson(repo, planPath, { ...plan, designSummary: '报名页修订稿',
    sketches: [...plan.sketches, { ...plan.sketches[0], id: 'loading', state: '提交中' }] });
  const revised = await show();
  await bindReviewQuality(revised, { items: [{ id: 'form', label: '表单结构', rubric: 'ui',
    criteria: Array.from({ length: 5 }, () => ({ score: 1, reason: '待补表单说明' })) }] });
  const snapshot = reopenV2SketchReview(repo, workPath);
  await bindReviewQuality(snapshot);
  assert.equal(snapshot.quality.score, 5);
  const change = await qualityAction({ scope: { token: snapshot.token }, snapshot }, {
    action: 'optimize', token: snapshot.token, key: snapshot.qualityKey, ids: ['form'], target: 8 });
  assert.ok(change.structuredContent.message.includes(revised.historyId));
  const accepted = await callV2SketchReviewTool(repo, 'submit_production_sketch_review', { token: revised.token, decision: 'APPROVED' });
  assert.equal(Object.hasOwn(accepted, 'historyId'), false);
  assert.equal((await show()).historyId, revised.historyId);
  const records = (await history()).records.filter((row) => row.kind === 'display-plan');
  assert.equal(records.length, 2);
  assert.equal(records.find((row) => row.current).status, 'APPROVED');
  assert.equal(records.find((row) => !row.current).id, first.historyId);
  const { record } = await history(first.historyId);
  assert.equal(record.feedback, '补充提交中的状态');
  assert.equal(record.content.designSummary, '报名页初稿');
  assert.deepEqual(record.content.sketches, plan.sketches);
  assert.deepEqual(record.events.map((event) => event.status), ['NOT_REQUIRED', 'REJECTED']);
  assert.ok(!JSON.stringify(record).includes(first.token));
});
