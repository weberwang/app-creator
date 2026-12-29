import assert from 'node:assert/strict';
import { readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { currentSlot, bindingFor } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { listGenericWorkshopReviewResults, reopenStage5Review, resetGenericWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { waitForReviewCleanup } from '../../skills/app-workflow-control/scripts/runtime/review-submission.mjs';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { applyWorkshopReviewReset, previewWorkshopReviewReset, listWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';

test('V1 整卡和子项按真实选择确认，同批副本保留答案，修改候选后须重新作答', async t => {
  const { repo, call, save, manifest, workPath } = await setup(t);
  const entry = { id: 'routes', title: '入口', description: '请先看设计图。\n\n### 单选：进入方式\n- 自动（推荐）\n- 手动',
    children: [{ id: 'buttons', title: '按钮', description: '### 多选：操作\n- 返回\n- 继续\n- 保存' }] };
  const patch = { items: [...manifest.items, entry] };
  await save(patch);
  const card = await call('show_stage5_review');
  assert.deepEqual(card.choiceGroups.map(row => row.title), ['入口 · 进入方式', '按钮 · 操作']);
  assert.equal(card.items[1].description, '请先看设计图。');
  assert.equal(card.items[1].children[0].descriptionHtml, '');
  const approval = { token: card.token, decision: 'APPROVED' };
  await assert.rejects(call('submit_stage5_review', approval), /选择/);
  const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }, { groupId: 'q2', optionIds: ['o1', 'o3'] }];
  const result = await call('submit_stage5_review', { ...approval, choiceAnswers });
  const record = JSON.parse(await readFile(join(repo, result.decisionRef.path), 'utf8'));
  assert.match(record.userText, /手动.*返回、保存/su);
  assert.deepEqual(result.choiceAnswers, choiceAnswers);
  await assert.rejects(call('submit_stage5_review', { ...approval,
    choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }, choiceAnswers[1]] }), /已有审阅决定/);
  await waitForReviewCleanup();
  const copy = await call('show_stage5_review', { workItemPath: workPath, manifestPath: await save(patch, 'approval/copy.json') });
  assert.deepEqual(copy.choiceAnswers, choiceAnswers);
  assert.deepEqual(copy.decisionRef, result.decisionRef);
  entry.description = entry.description.replace('手动', '点击启动');
  await save(patch);
  const changed = await call('show_stage5_review');
  assert.equal(changed.decision, 'PENDING');
  assert.equal(changed.choiceAnswers, undefined);
});

/** 真实提交原稿，在另一路径生成字节一致的副本。 */
async function approvedCopy(t) {
  const fixture = await setup(t);
  const { call, save, workPath } = fixture;
  const card = await call('show_stage5_review');
  const approved = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  await waitForReviewCleanup();
  const copy = { workItemPath: workPath, manifestPath: await save({}, 'approval/copy.json') };
  return { ...fixture, card, approved, copy };
}

test('同批副本展示和查询均沿用原决定、清单与代次，底层槽仍只认原路径', async (t) => {
  const { repo, work, workPath, manifest, manifestPath, card, approved, call, copy } = await approvedCopy(t);
  const original = await frozenReview(repo, manifestPath);
  const directory = join(repo, work.evidenceRoot, 'stage5-card-reviews');
  const before = await readdir(directory);
  const [row] = listGenericWorkshopReviewResults(repo, workPath, work);
  const shown = await call('show_stage5_review', copy);
  for (const result of [shown, call('read_stage5_review', copy), call('read_stage5_review', { ...copy, overviewOnly: true })]) {
    assert.equal(result.decision, 'APPROVED');
    assert.deepEqual(result.manifestRef, original);
    assert.deepEqual(result.decisionRef, approved.decisionRef);
    assert.equal(result.userMessageRef, approved.userMessageRef);
    assert.equal(result.reviewVersion, card.reviewVersion);
  }
  assert.deepEqual(await readdir(directory), before);
  assert.deepEqual(listGenericWorkshopReviewResults(repo, workPath, work), [row]);
  assert.equal(currentSlot(bindingFor(repo, workPath, work, await frozenReview(repo, copy.manifestPath), manifest)), null);
  await assert.rejects(reopenStage5Review(repo, { ...copy, generation: card.reviewVersion }, manifest.kind), /审阅已变化/);
  // 副本被移除后，原令牌和本次返回的令牌仍应绑定原件，工程放行继续检查原槽。
  await unlink(join(repo, copy.manifestPath));
  for (const token of [shown.token, card.token]) {
    assert.deepEqual((await call('submit_stage5_review', { token, decision: 'APPROVED' })).decisionRef, approved.decisionRef);
  }
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workPath)));
});

test('原件丢失或原决定被替换时，副本必须重新送审', async (t) => {
  const { repo, manifestPath, call, copy, approved, save } = await approvedCopy(t);
  await unlink(join(repo, manifestPath));
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  await save();
  await put(repo, approved.decisionRef.path, '{}');
  assert.equal((await call('show_stage5_review', copy)).decision, 'PENDING');
});

test('附件原地更新和清单格式调整可沿用，角色与任务目标仍需匹配', async (t) => {
  const { repo, workPath, work, manifest, reportPath, call, copy, save } = await approvedCopy(t);
  const report = await readFile(join(repo, reportPath));
  await put(repo, reportPath, '材料已变化');
  assert.equal((await call('show_stage5_review', copy)).decision, 'APPROVED');
  assert.equal(call('read_stage5_review', { ...copy, overviewOnly: true }).decision, 'APPROVED');
  await put(repo, reportPath, report);
  await putJson(repo, workPath, { ...work, objective: '改变本轮目标' });
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  await putJson(repo, workPath, work);
  assert.equal(call('read_stage5_review', copy).decision, 'APPROVED');
  await put(repo, copy.manifestPath, JSON.stringify(manifest));
  assert.equal(call('read_stage5_review', copy).decision, 'APPROVED');
  manifest.items[0].artifacts.find(ref => ref.path === reportPath).role = 'reference';
  await save({}, copy.manifestPath);
  assert.equal((await call('show_stage5_review', copy)).decision, 'PENDING');
});

test('重置、待审与退回决定均不能借副本恢复早先的批准', async (t) => {
  const { repo, work, workPath, call, copy, approved } = await approvedCopy(t);
  const [row] = listGenericWorkshopReviewResults(repo, workPath, work);
  await withWorkLock(repo, workPath, () => resetGenericWorkshopReview(repo, workPath, work, row));
  assert.equal(call('read_stage5_review', copy).decision, 'PENDING');
  const pending = await call('show_stage5_review', copy);
  assert.equal(pending.decision, 'PENDING');
  assert.notEqual(pending.reviewVersion, approved.reviewVersion);
  await call('submit_stage5_review', { token: pending.token, decision: 'REJECTED', feedback: '更新方案' });
  const next = await call('show_stage5_review');
  assert.equal(next.decision, 'PENDING');
  assert.notEqual(next.reviewVersion, pending.reviewVersion);
});

/** 同批素材和接入卡通过资产编号联动，接入清单没有显式写入上游决定路径。 */
async function resetAsset(t) {
  const fixture = await setup(t);
  const { repo, work, workPath, call, save, reportPath } = fixture;
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  const source = { workItemPath: workPath, manifestPath: 'approval/source.json' };
  const target = { workItemPath: workPath, manifestPath: 'approval/target.json' };
  const asset = { stage: 'V2', assetId: 'tree', kind: 'asset-review', reviewId: 'tree',
    items: [{ id: 'asset', title: '树木', artifacts: [await frozenReview(repo, reportPath)] }] };
  await save(asset, source.manifestPath);
  await save({ ...asset, kind: 'integration-review', reviewId: 'scene', title: '场景接入' }, target.manifestPath);
  /** 重新打开源卡后始终由用户明确决定。 */
  async function submitAsset(decision = 'APPROVED') {
    const panel = await call('show_production_asset_review', source);
    assert.equal(panel.decision, 'PENDING');
    return call('submit_stage5_review', { token: panel.token, decision, ...(decision === 'REJECTED' && { feedback: '更换树木' }) });
  }
  await submitAsset();
  const original = await call('show_stage5_review', target);
  const approved = await call('submit_stage5_review', { token: original.token, decision: 'APPROVED' });
  await waitForReviewCleanup();
  const row = listGenericWorkshopReviewResults(repo, workPath, work).find(entry => entry.kind === 'asset-review');
  const reset = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: row.id, reason: '核对需求' });
  assert.equal(reset.affectedReviews.length, 2);
  await applyWorkshopReviewReset(repo, reset.token);
  return { ...fixture, source, target, original, approved, submitAsset };
}

test('联动同稿仅在上游重新确认后由工坊送审沿用，旧令牌、重置后令牌及只读查询均不能完成继承', async t => {
  const { repo, workPath, call, source, target, original, approved, submitAsset } = await resetAsset(t);
  const pending = await call('show_stage5_review', target);
  assert.equal(pending.decision, 'PENDING');
  const revised = await readWork(repo, source.manifestPath);
  revised.items[0].description = '根据新需求补充树木摆放说明';
  await putJson(repo, source.manifestPath, revised);
  await submitAsset();
  assert.equal(call('read_stage5_review', target).decision, 'PENDING');
  await withChatMcp(repo, async request => {
    const args = { projectPath: repo, review: 'stage5_review', ...target };
    const result = await request('show_app_workshop', args);
    assert.equal(result.decision, 'APPROVED');
    assert.equal(result.approvalSource, 'inherited');
    assert.equal(result.editorSession, undefined);
    assert.equal(result.token, undefined);
    assert.deepEqual(result.inheritedFrom, approved.decisionRef);
    assert.equal(result.userMessageRef, approved.userMessageRef);
    assert.notDeepEqual(result.decisionRef, approved.decisionRef);
    const record = await readWork(repo, result.decisionRef.path);
    assert.deepEqual(record.inheritedFrom, approved.decisionRef);
    assert.equal(record.userMessageRef, approved.userMessageRef);
    assert.deepEqual((await request('show_app_workshop', args)).decisionRef, result.decisionRef);
  });
  for (const { token } of [original, pending]) {
    await assert.rejects(call('submit_stage5_review', { token, decision: 'APPROVED' }), /版本已变化/);
  }
  const work = loadWork(repo, workPath);
  const rows = listWorkshopReviewResults(repo, workPath, work, work.stageId, 'V2');
  const inherited = rows.find(row => row.kind === 'integration-review');
  assert.equal(inherited.approvalSource, 'inherited');
  const reset = await previewWorkshopReviewReset(repo, { workItemPath: workPath, reviewId: inherited.id, reason: '明确重审接入卡' });
  await applyWorkshopReviewReset(repo, reset.token);
  assert.equal((await call('show_stage5_review', target)).decision, 'PENDING');
});

test('上游退回或变更适用资产后重新确认，均不能复用原接入决定', async t => {
  const { repo, call, source, target, submitAsset } = await resetAsset(t);
  await submitAsset('REJECTED');
  assert.equal((await call('show_stage5_review', target)).decision, 'PENDING');
  await putJson(repo, source.manifestPath, { ...await readWork(repo, source.manifestPath), assetId: 'pine' });
  await submitAsset();
  assert.equal((await call('show_stage5_review', target)).decision, 'PENDING');
});

test('任务目标改变时不跨范围继承，恢复后同路径更新不撤销已有确认', async t => {
  const { repo, workPath, work, call, target, reportPath, submitAsset } = await resetAsset(t);
  await submitAsset();
  await putJson(repo, workPath, { ...work, objective: '新增交互' });
  assert.equal((await call('show_stage5_review', target)).decision, 'PENDING');
  await putJson(repo, workPath, work);
  const report = await readFile(join(repo, reportPath));
  await put(repo, reportPath, '变化后的材料');
  assert.equal((await call('show_stage5_review', target)).decision, 'APPROVED');
  await put(repo, reportPath, report);
  await putJson(repo, target.manifestPath, { ...await readWork(repo, target.manifestPath), title: '另一种接入方式' });
  assert.equal((await call('show_stage5_review', target)).decision, 'APPROVED');
});

test('上游尚待确认时对联动卡明确退修，原批准不能再次生效', async t => {
  const { call, target, submitAsset } = await resetAsset(t);
  const { token } = await call('show_stage5_review', target);
  await call('submit_stage5_review', { token, decision: 'REJECTED', feedback: '调整接入' });
  await submitAsset();
  assert.equal((await call('show_stage5_review', target)).decision, 'PENDING');
});

test('候选引用的原决定遭替换后不能仅凭槽记录自动批准', async t => {
  const { repo, call, target, approved, submitAsset } = await resetAsset(t);
  await submitAsset();
  await putJson(repo, approved.decisionRef.path, {});
  const next = await call('show_stage5_review', target);
  assert.equal(next.decision, 'PENDING');
  assert.equal(next.decisionRef, undefined);
});
