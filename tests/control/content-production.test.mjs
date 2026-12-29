import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareModuleReviewV4, prepareReviewV2, setup } from './stage5-review-fixture.mjs';
import { frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { productionAnalysis, reviewCollections } from '../../skills/app-workflow-control/scripts/runtime/content-production.mjs';
import { assertModuleDecision } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { bindWorkSource } from '../../skills/app-workflow-control/scripts/runtime/work-source.mjs';

/** 两个页面分别生产，审阅时取同一份冻结范围中的图集。所有文件仅存在于临时项目。 */
async function pair(t, otherGroup = '主题') {
  const fixture = await setup(t);
  const { repo, work, workPath, save, manifest } = fixture;
  const ids = [work.visual.objectId, 'other'];
  const scope = { schemaVersion: '1.0', scopeId: 'themes', projectId: work.projectId, stack: work.stack,
    transitions: [], objects: ids.map(objectId => ({ objectId, workItemType: 'PAGE' })),
    states: ids.map(objectId => ({ objectId, stateId: objectId, description: '打开主题列表' })),
    steps: ids.map(id => ({ stepId: id, objectIds: [id], stateIds: [id], precondition: '进入页面',
      action: '选择主题', expectedResult: '更新预览', caseId: id })),
    batches: ids.map((id, i) => ({ batchId: id, objectIds: [id], stepIds: [id], transitionIds: [],
      reviewGroup: i ? otherGroup : '主题', collections: [{ category: '主题', minimum: 2, mode: 'expandable',
        itemIds: [i ? 'sea' : 'tree'], source: '设计资源', caseId: id }] })),
  };
  const scopePath = await putJson(repo, 'spec/themes.json', scope);
  const ref = await frozenReview(repo, scopePath);
  const paths = [workPath, (await initializeWork({ repo, args: { id: 'other', type: 'PAGE',
    stack: work.stack, objective: '配置主题' } })).metadata.workItemPath];
  const cards = [];
  for (const [i, id] of ids.entries()) {
    const current = await readWork(repo, paths[i]);
    Object.assign(current, { productionScopeRef: ref, productionBatchId: id });
    await putJson(repo, paths[i], current);
    // 两页的步骤与状态各自归属本批，方案和流程必须在确认前同步到范围中的标识。
    await prepareReviewV2(repo, paths[i], (_, plan) => {
      for (const entry of plan.entries) if (['state', 'step'].includes(entry.kind)) entry.id = id;
      return withModuleRules(plan);
    });
    const manifestPath = 'approval/' + id + '.json';
    await save({ workItemId: id, stage: 'V2', kind: 'formal-design', reviewId: 'content-design',
      items: [{ id, title: '主题外观', description: '只核对新增主题的预览图', image: manifest.items[0].image }] }, manifestPath);
    cards.push({ workItemPath: paths[i], manifestPath });
  }
  const lead = await readWork(repo, workPath);
  return { ...fixture, lead, cards };
}

test('页面图集集中展示并独立退修，图集决定不能放行母稿', async t => {
  const { repo, call, lead, cards } = await pair(t);
  const analysis = productionAnalysis(repo, lead, 'V1');
  assert.equal(analysis.collections[0].count, 2);
  assert.equal(analysis.batchIds.length, 2);
  const card = await call('show_stage5_review', { ...cards[0], deliveryManifests: [cards[1]] });
  assert.deepEqual(card.delivery.contentIds, ['tree']);
  const [peer] = card.delivery.peers;
  assert.deepEqual(peer.contentIds, ['sea']);
  const signed = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED',
    deliveryDecisions: [{ key: peer.key, decision: 'REJECTED', feedback: '修改海洋主题' }] });
  assert.equal(signed.decision, 'APPROVED');
  assert.equal(signed.deliveryResults[0].decision, 'REJECTED');
  assert.throws(() => assertModuleDecision(repo, bindWorkSource(lead, cards[0].workItemPath),
    'V2', 'formal-design', signed.decisionRef), /审阅阶段或当前模块方案无效/);
});

test('普通批次不能跨组送审，清单展示须绑定真实范围', async t => {
  const { repo, call, lead, cards } = await pair(t, '独立组');
  await assert.rejects(call('show_stage5_review', { ...cards[0], deliveryManifests: [cards[1]] }), /同一交付范围/);
  const item = { description: '验收主题' };
  const manifest = { kind: 'runtime-acceptance' };
  assert.throws(() => reviewCollections(repo, lead, manifest, item, true), /绑定当前/);
  item.artifacts = [lead.productionScopeRef];
  reviewCollections(repo, lead, manifest, item, true);
  assert.match(item.description, /tree/);
  assert.match(item.description, /还需补充/);
  assert.doesNotMatch(item.description, /sea/);
  assert.throws(() => reviewCollections(repo, lead, { ...manifest, stage: 'V4', mode: 'all',
    completeCategories: ['主题'] }, item, true), /全部就绪/);
});

test('应用集合由 V4 真实决定确认，重新打开已确认的工作项不会提示补充', async t => {
  const { repo, work, workPath, save, call } = await setup(t, { type: 'MODULE' });
  /** 只在隔离目录生成工作项引用，模拟已经完成的主题模块。 */
  const ref = async (path, data) => frozenReview(repo, await putJson(repo, path, data));
  const productionScopeRef = await ref('themes.json', { schemaVersion: '1.0', scopeId: 'theme',
    projectId: work.projectId, stack: work.stack, objects: [{ objectId: 'home', workItemType: 'PAGE' }],
    states: [{ stateId: 'preview', objectId: 'home', description: '预览' }], transitions: [],
    steps: [{ stepId: 'preview', objectIds: ['home'], stateIds: ['preview'], caseId: 'switch',
      precondition: '进入页面', action: '点选', expectedResult: '预览主题' }],
    batches: [{ batchId: 'theme', objectIds: ['home'], stepIds: ['preview'], transitionIds: [],
      collections: [{ category: '主题', source: '内置', minimum: 1, mode: 'expandable', itemIds: ['tree'], caseId: 'switch' }] }] });
  // 移除卡片专用的简略草稿，让正式夹具生成可实施方案并冻结本批实际运行材料。
  delete work.modulePlanRef;
  Object.assign(work, { productionScopeRef, productionBatchId: 'theme' });
  await putJson(repo, workPath, work);
  const { evidenceRef, productionGroupsRef } = await prepareModuleReviewV4(repo, workPath, {
    scopeId: 'theme', caseId: 'switch', objectIds: ['home'], stepIds: ['preview'], stateIds: ['preview'],
    contentIds: ['tree'], output: { selected: 'tree', preview: 'tree' },
  });
  await save({ stage: 'V4', kind: 'runtime-acceptance', reviewId: 'runtime', completeCategories: ['主题'],
    evidenceRef, productionGroupsRef, items: [{ id: 'theme', title: '主题', artifacts: [productionScopeRef] }] });
  const card = await call('show_stage5_review');
  assert.match(card.items[0].description, /主题」已完整/);
  const result = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  await transitionWork({ repo, workItem: workPath, to: 'PASSED', args: { decision: result.decisionRef.path } });
  await transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} });
  const analysis = productionAnalysis(repo, await readWork(repo, workPath), 'V4');
  assert.equal(analysis.collections[0].confirmed, true);
  assert.equal(analysis.collections[0].acceptedCount, 1);
  assert.equal(analysis.instruction, '');
});

test('普通首批不能声明纯增量免交方案图，内容图集拒绝漏图', async t => {
  const { call, repo, workPath, save } = await setup(t);
  const items = [{ id: 'content-delta', title: '变化', description: '只补主题' }];
  await save({ items });
  await assert.rejects(call('show_stage5_review'), /content-delta/);
  await prepareReviewV2(repo, workPath);
  await save({ stage: 'V2', kind: 'formal-design', reviewId: 'content-design', items });
  await assert.rejects(call('show_stage5_review'), /内容图集/);
});
