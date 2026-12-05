import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { finalizeEntityReview, inspectEntityReview } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review-store.mjs';
import { createFixture, frozenReview, putJson, readWork } from './controller-fixture.mjs';

/** 每个工作项在独立项目中创建审阅和重置令牌。 */
async function setup(t) {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'review-isolation' });
  const previous = {};
  for (const env of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR']) {
    previous[env] = process.env[env];
    process.env[env] = join(repo, 'test-tokens', env);
  }
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  await putJson(repo, workPath, work);
  /** 通过插件的真实入口读取阶段 5 和提交重置。 */
  const call = (name, args) => callAppWorkshopTool(name, { projectPath: repo, ...args });
  /** 只读取本模块 V1 的审阅。 */
  const list = () => call('read_app_workshop_stage', { workItemPath: workPath, stageId: 'scene-production', visualStage: 'V1' }).reviews;
  return { repo, workPath, work, call, list };
}

test('同一 V 阶段只重置所选审阅，阶段状态、兄弟审阅和原文件保留', async (t) => {
  const { repo, workPath, work, call, list } = await setup(t);
  const cards = [];
  for (const kind of ['module-plan', 'display-requirements']) {
    const manifestPath = await putJson(repo, `reviews/${kind}.json`, {
      schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V1', kind, reviewId: kind,
      mode: 'all', title: kind, items: [{ id: 'main', title: '当前设计' }],
    });
    const args = { workItemPath: workPath, manifestPath };
    const opened = await callStage5ReviewTool(repo, 'show_stage5_review', args);
    const decided = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: opened.token, decision: 'APPROVED' });
    cards.push({ opened, decided });
  }
  const active = list();
  assert.equal(active.length, 2);
  const target = active.find(({ title }) => title === 'module-plan');
  assert.equal(target.decision, 'APPROVED');
  const before = await readFile(join(repo, workPath));
  const pending = await call('preview_app_workshop_review_reset', {
    workItemPath: workPath, reviewId: target.id, reason: '重新评估模块技术取舍',
  });
  assert.equal(pending.review.id, target.id);
  assert.equal(pending.files[0].action, 'keep');
  await assert.rejects(call('apply_app_workshop_reset', { token: pending.token }), /只可用于重置指定审阅/);
  const result = await call('apply_app_workshop_review_reset', { token: pending.token });
  assert.equal(result.reviewId, target.id);
  assert.deepEqual(await call('apply_app_workshop_review_reset', { token: pending.token }), result);
  assert.deepEqual(await readFile(join(repo, workPath)), before);
  assert.deepEqual(Object.fromEntries(list().map(({ title, decision }) => [title, decision])),
    { 'module-plan': 'PENDING', 'display-requirements': 'APPROVED' });
  assert.equal(JSON.parse(await readFile(join(repo, cards[0].decided.decisionRef.path), 'utf8')).decision, 'APPROVED');
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', {
    token: cards[0].opened.token, decision: 'APPROVED',
  }), /变化/);
});

test('撤销数据实体决定后保留模块方案，旧表单版本不能重新确认', async (t) => {
  const { repo, workPath, work, call, list } = await setup(t);
  const planPath = await putJson(repo, 'reviews/entities.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    dataLayer: { records: [{ id: 'profile', meaning: '资料', fields: [{ id: 'name', meaning: '名称', type: '文本' }] }] },
  });
  const target = { planPath, reviewPath: 'reviews/entities-audit.json' };
  const first = inspectEntityReview(repo, target);
  const confirmed = await finalizeEntityReview(repo, target, {
    planSha256: first.planSha256, decisionRef: 'codex-panel:confirmed-entity', confirmAll: true,
  });
  work.visual.modulePlanRef = await frozenReview(repo, planPath);
  await putJson(repo, workPath, work);
  const row = list().find(({ title }) => title === '数据实体审阅');
  assert.equal(row.decision, 'APPROVED');
  const pending = await call('preview_app_workshop_review_reset', {
    workItemPath: workPath, reviewId: row.id, reason: '重看实体确认',
  });
  await call('apply_app_workshop_review_reset', { token: pending.token });
  assert.deepEqual(await frozenReview(repo, planPath), work.visual.modulePlanRef);
  assert.equal(list().find(({ id }) => id === row.id).decision, 'PENDING');
  const current = inspectEntityReview(repo, target);
  assert.equal(current.finalizedAt, null);
  assert.notEqual(current.planSha256, confirmed.planSha256);
  await assert.rejects(finalizeEntityReview(repo, target, {
    planSha256: confirmed.planSha256, decisionRef: 'codex-panel:old-entity-form', confirmAll: true,
  }), /已更新/);
  assert.ok((await finalizeEntityReview(repo, target, {
    planSha256: current.planSha256, decisionRef: 'codex-panel:new-entity-form', confirmAll: true,
  })).finalizedAt);
});

test('仅展示本模块有效的冻结人工决定，过滤绑定已失效的记录', async (t) => {
  const { repo, workPath, work, call } = await setup(t);
  const approved = {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    stage: 'V5', purpose: 'runtime-acceptance', decision: 'APPROVED', userMessageRef: 'chat:verified',
    userText: '已通过本模块运行验收',
  };
  const receipt = await putJson(repo, 'reviews/runtime.json', approved);
  work.visual.stage = 'V5';
  work.visual.reviews = { V5: await frozenReview(repo, receipt) };
  await putJson(repo, workPath, work);
  /** 通过同一个阶段入口加载登记的运行验收。 */
  const listRuntime = () => call('read_app_workshop_stage', {
    workItemPath: workPath, stageId: 'scene-production', visualStage: 'V5',
  }).reviews;
  const [review] = listRuntime();
  assert.equal(review.decision, 'APPROVED');
  assert.equal(review.summary, approved.userText);
  assert.equal(review.resettable, false);
  await assert.rejects(call('preview_app_workshop_review_reset', {
    workItemPath: workPath, reviewId: review.id, reason: '重新运行验收',
  }), /冻结依据/);
  await putJson(repo, receipt, { ...approved, workItemId: 'another-module' });
  assert.deepEqual(listRuntime(), []);
});
