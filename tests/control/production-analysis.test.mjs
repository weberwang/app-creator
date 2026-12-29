import assert from 'node:assert/strict';
import test from 'node:test';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { assertProductionAnalysis, readProductionAnalysis } from '../../skills/app-workflow-control/scripts/runtime/production-analysis.mjs';
import { productionAnalysis } from '../../skills/app-workflow-control/scripts/runtime/content-production.mjs';
import { takeWorkshopQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { modulePlan } from '../../skills/app-workflow-control/scripts/runtime/module-production.mjs';
import { frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { moduleCardPlanFixture, productionAnalysisFixture } from './module-rules-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';

/** 仅改变第一个维度，用于核对切换稿件后卡片刷新的是重算分。 */
function quality(score) {
  return { criteria: [score, 2, 2, 2, 2].map((score, index) => ({ score, reason: '本轮操作分析依据 ' + index })),
    target: 9, suggestions: ['补充连续操作的结果'] };
}

/** 用工坊实际使用的方案引用同时更新工作项和送审清单。 */
async function bind(fixture, plan) {
  const { repo, workPath, work, manifest, save } = fixture;
  const ref = await frozenReview(repo, await putJson(repo, 'approval/feature.json', plan));
  (work.visual ?? work).modulePlanRef = ref;
  const artifacts = manifest.items[0].artifacts;
  artifacts[artifacts.length - 1] = ref;
  await putJson(repo, workPath, work);
  await save();
  return ref;
}

test('V0 允许同组功能共用一行，遗漏、重复、未知和占位均给出具体缺口', () => {
  const plan = moduleCardPlanFixture('a', '方案');
  plan.entries.push({ kind: 'state', id: 'idle' }, { kind: 'function', id: 'b' });
  assert.throws(() => assertProductionAnalysis(plan), /未覆盖功能 b/);
  plan.productionAnalysis = productionAnalysisFixture('a', 'b');
  assert.doesNotThrow(() => assertProductionAnalysis(plan));
  for (const [change, message] of [
    [{ verification: '跳过' }, /验证范围/], [{ operation: 'skip' }, /用户操作/],
    [{ functionIds: ['a', 'b', 'a'] }, /重复关联功能 a/], [{ functionIds: ['idle'] }, /未知功能 idle/],
    [{ samples: '待定' }, /代表样本与边界/], [{ dependencies: null }, /生产依赖/],
    [{ verification: plan.productionAnalysis[0].review }, /验证范围/],
  ]) assert.throws(() => assertProductionAnalysis({ ...plan, productionAnalysis: [{ ...plan.productionAnalysis[0], ...change }] }), message);
  for (const wrong of [{ ...quality(2), score: 10 }, { criteria: [] }, { criteria: quality(2).criteria.map(c => ({ ...c, weight: 2 })) }]) {
    assert.throws(() => assertProductionAnalysis({ ...plan, productionAnalysisQuality: wrong }), /专项评分/);
  }
  assert.throws(() => takeWorkshopQuality({ review: 'stage5_review', quality: { items: [
    { id: 'v0', label: '生产分析', rubric: 'productionAnalysis', criteria: quality(1).criteria },
  ] } }), /productionAnalysisQuality/);
});

test('V0 独立详情与概览按当前方案显示分数，不占用 V1 审阅或写入工作项', async t => {
  const fixture = await setup(t);
  const { repo, workPath, work } = fixture;
  const args = { stageId: 'scene-production', workItemPath: workPath };
  /** 从工坊入口读取当前模块的分析，避免仅检查内部构造函数。 */
  const read = () => readAppWorkshopStage(repo, { ...args, visualStage: 'V0' });
  const plan = { ...moduleCardPlanFixture('a', '方案'), workItemId: work.workItemId, productionAnalysisQuality: quality(1) };
  const ref = await bind(fixture, plan);
  const detail = read();
  assert.equal(detail.visualStage, 'V0');
  assert.equal(detail.requirementExploration.module.state, 'settled');
  assert.deepEqual(detail.reviews, []);
  assert.equal(detail.productionAnalysis.quality.score, 9);
  assert.equal(detail.productionAnalysis.quality.sourceVersion, ref.path);
  assert.equal(detail.productionAnalysis.editable, true);
  assert.deepEqual(detail.productionAnalysis.rows, plan.productionAnalysis);
  const summary = readAppWorkshopStage(repo, { ...args, moduleOverview: true }).moduleOverview.find(item => item.workItemPath === workPath);
  assert.equal(summary.productionAnalysis.quality.score, 9);
  assert.equal(summary.visualStage, 'V1');
  assert.equal(summary.skipAnalysis, undefined);
  assert.equal(summary.productionAnalysis.rows, undefined);
  assert.equal(summary.quality, undefined);
  assert.equal(readAppWorkshopStage(repo, { ...args, visualStage: 'V1' }).productionAnalysis, undefined);
  assert.deepEqual(await readWork(repo, workPath), work);
  plan.productionAnalysisQuality = quality(2);
  await putJson(repo, ref.path, plan);
  const updated = read().productionAnalysis;
  assert.equal(updated.status, 'ready');
  assert.equal(updated.quality.score, 10);
  assert.equal(updated.quality.sourceVersion, ref.path);
  assert.equal(updated.quality.qualityKey, detail.productionAnalysis.quality.qualityKey);
  assert.equal(readAppWorkshopStage(repo, { ...args, moduleOverview: true }).moduleOverview
    .find(item => item.workItemPath === workPath).productionAnalysis.quality.score, 10);
  assert.equal(readProductionAnalysis(repo, { ...work, invalidatedRefs: [ref] }).status, 'stale');
  assert.equal(readProductionAnalysis(repo, { ...work, modulePlanDecisionRef: ref }).editable, false);
  assert.equal(readProductionAnalysis(repo, { ...work, workflowMode: 'light' }), undefined);
  await bind(fixture, { ...plan, workItemId: 'another' });
  assert.equal(read().productionAnalysis.status, 'stale');
});

test('分析未完成可查看缺口，阻止已绑定的 V1 方案送审，补齐后无需 V0 确认', async t => {
  const fixture = await setup(t);
  const { work, repo, call } = fixture;
  const plan = moduleCardPlanFixture('a', '方案');
  await bind(fixture, { ...plan, productionAnalysis: [] });
  assert.equal(productionAnalysis(repo, work, 'V1').card.status, 'missing');
  await assert.rejects(call('show_stage5_review'), /V0 生产分析/);
  await bind(fixture, { ...plan, productionAnalysis: [{ ...plan.productionAnalysis[0], operation: '-' }], productionAnalysisQuality: quality(2) });
  const partial = readProductionAnalysis(repo, work);
  assert.equal(partial.status, 'incomplete');
  assert.equal(partial.coveredCount, 0);
  assert.equal(partial.quality, undefined);
  await assert.rejects(call('show_stage5_review'), /用户操作/);
  await bind(fixture, plan);
  assert.equal(readProductionAnalysis(repo, work).quality, undefined);
  assert.ok((await call('show_stage5_review')).token);
});

test('无视觉模块同样提供 V0，数据缺口不能绕过业务方案校验', async t => {
  const fixture = await setup(t, { type: 'MODULE' });
  const { repo, work, workPath } = fixture;
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId,
    entries: [{ kind: 'function', id: 'save', requirementId: 'req', command: 'node --version' }] };
  await bind(fixture, plan);
  assert.throws(() => modulePlan(repo, work), /V0 生产分析/);
  await bind(fixture, { ...plan, productionAnalysis: productionAnalysisFixture('save'), productionAnalysisQuality: quality(null) });
  assert.doesNotThrow(() => modulePlan(repo, work));
  const { productionAnalysis: card } = readAppWorkshopStage(repo, { stageId: 'scene-production', workItemPath: workPath, visualStage: 'V0' });
  assert.equal(card.status, 'ready');
  assert.equal(card.coveredCount, 1);
  assert.equal(card.quality.score, null);
});

test('V1 卡片确认后即刻锁定 V0 改进，无需等待推进到 V2', async t => {
  const fixture = await setup(t);
  const { call, repo, workPath } = fixture;
  await bind(fixture, { ...moduleCardPlanFixture('a', '方案'), productionAnalysisQuality: quality(1) });
  const card = await call('show_stage5_review');
  const args = { stageId: 'scene-production', workItemPath: workPath, visualStage: 'V0' };
  assert.equal(readAppWorkshopStage(repo, args).productionAnalysis.editable, true);
  await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  const { productionAnalysis: locked } = readAppWorkshopStage(repo, args);
  assert.equal(locked.editable, false);
  assert.equal(locked.quality.score, 9);
});
