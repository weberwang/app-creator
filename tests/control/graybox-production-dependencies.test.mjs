import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertProductionDependencies, freezeProductionDependencies } from '../../skills/app-workflow-control/scripts/runtime/production-scope.mjs';
import { createFixture, frozenReview, putJson } from './controller-fixture.mjs';

/** 同一入口的场景、结算系统与功能联调分别登记，初始都没有人工验收材料。 */
async function fixture(t, type = 'SCENE', stack = 'phaser') {
  const { repo, workPath } = await createFixture({ id: 'loop', stack, type });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = loadWork(repo, workPath);
  const ids = ['start', 'score', 'retry'];
  const scope = { schemaVersion: '1.0', projectId: work.projectId, stack, scopeId: 'one-version',
    objects: [{ objectId: 'loop', workItemType: 'SCENE', targetIds: ['route'] }],
    regions: [{ regionId: 'gate', objectId: 'loop', description: '出发区' }],
    states: [{ stateId: 'ready', objectId: 'loop', description: '待出发', regionIds: ['gate'] }],
    steps: ids.map(id => ({ stepId: id, objectIds: ['loop'], stateIds: ['ready'], precondition: '进入场景',
      action: id, expectedResult: '回到出发区', caseId: id })),
    transitions: [], batches: [...ids.map(id => ({ batchId: id, objectIds: ['loop'], stepIds: [id], transitionIds: [] })),
      { batchId: 'loop', objectIds: ['loop'], stepIds: ids, transitionIds: [], dependsOn: ids }] };
  const scopePath = await putJson(repo, 'scope.json', scope);
  work.productionScopeRef = await frozenReview(repo, scopePath);
  work.productionBatchId = 'loop';
  work.productionDependencies = [];
  const sources = [];
  for (const [index, type] of ['SCENE', 'MODULE', 'INTEGRATION'].entries()) {
    const batchId = ids[index];
    const { metadata } = await initializeWork({ repo, args: { id: batchId, type, stack, objective: '联调游戏入口',
      'production-scope': scopePath, 'production-batch': batchId,
      ...(type === 'SCENE' && { 'object-id': 'loop', 'design-route': 'game-ui' }) } });
    const path = metadata.workItemPath;
    work.productionDependencies.push({ batchId, workItemRef: { path } });
    sources.push({ path, source: loadWork(repo, path) });
  }
  return { repo, work, sources, scope };
}

/** 灰盒协作不得触发历史完成材料验收。 */
function unexpectedInspection() {
  assert.fail('不应要求局部先验收');
}

test('游戏场景和非视觉模块都可在 V1 跨批联调，协作中的改动不锁定临时摘要', async t => {
  for (const [type, stack] of [['SCENE', 'phaser'], ['MODULE', 'cocos']]) {
    const { repo, work, sources } = await fixture(t, type, stack);
    assertProductionDependencies(repo, work, unexpectedInspection);
    freezeProductionDependencies(repo, work, unexpectedInspection);
    const { source, path } = sources[1];
    await putJson(repo, path, { ...source, revision: 2 });
    assertProductionDependencies(repo, work, unexpectedInspection);
    const updated = freezeProductionDependencies(repo, { ...work }, unexpectedInspection);
    assert.notEqual(updated.productionDependencies[1].workItemRef.sha256, work.productionDependencies[1].workItemRef.sha256);
  }
});

test('灰盒依赖拒绝跨项目、技术方案、范围、批次、冒用来源和重复身份', async t => {
  const { repo, work, sources, scope } = await fixture(t);
  const { path, source } = sources[0];
  const copy = await frozenReview(repo, await putJson(repo, 'copy.json', scope));
  for (const [change, message] of [
    [{ projectId: 'other' }, /不匹配/],
    [{ stack: 'unity' }, /不匹配/],
    [{ gameProjectRef: copy }, /不匹配/],
    [{ productionScopeRef: copy }, /不匹配/],
    [{ productionScopeRef: { ...copy, path: 'scope.json', sha256: '0'.repeat(64) } }, /不匹配/],
    [{ productionBatchId: 'score' }, /不匹配/],
    [{ visual: { ...source.visual, objectId: 'other' } }, /不在当前生产批次/],
    [{ visual: { ...source.visual, designIntent: 'proposal' } }, /不匹配/],
    [{ workItemId: work.workItemId }, /自身/],
    [{ workItemId: sources[1].source.workItemId }, /重复/],
  ]) {
    await putJson(repo, path, { ...source, ...change });
    assert.throws(() => freezeProductionDependencies(repo, { ...work }, unexpectedInspection), message);
  }
});

test('灰盒临时摘要在 V3 首次计划重新冻结，正式生产仍要求已完成来源及有效材料', async t => {
  const { repo, work, sources } = await fixture(t, 'MODULE');
  freezeProductionDependencies(repo, work, unexpectedInspection);
  work.moduleStage = 'V2';
  assert.throws(() => freezeProductionDependencies(repo, work, unexpectedInspection), /已完成的前置批次/);
  work.moduleStage = 'V3';
  assert.throws(() => freezeProductionDependencies(repo, work, unexpectedInspection), /已完成的前置批次/);
  // 只模拟前批归档。历史材料的真实复核另有控制器测试覆盖。
  for (const { path, source } of sources) {
    if (source.visual) source.visual.stage = 'V4';
    if (source.moduleStage) source.moduleStage = 'V4';
    source.globalState = 'COMPLETE';
    await putJson(repo, path, source);
  }
  assert.throws(() => freezeProductionDependencies(repo, { ...work }, () => ({ status: 'BLOCKED' })), /历史完成材料/);
  const inspected = [];
  freezeProductionDependencies(repo, work, (_, source) => {
    inspected.push(source.workItemId);
    return { status: 'PASS' };
  });
  assert.deepEqual(inspected, ['start', 'score', 'retry']);
  work.planningRef = { path: 'plan.json' };
  const { source, path } = sources[0];
  await putJson(repo, path, { ...source, revision: 3 });
  assert.throws(() => freezeProductionDependencies(repo, work, unexpectedInspection), /已变化/);
  assert.throws(() => assertProductionDependencies(repo, work, unexpectedInspection), /内容已变化/);
});
