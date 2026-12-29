import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { advanceVisual, initializeWork, inspectProductionDependencySource } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertVisualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-gate.mjs';
import { withProductionDependencyInspection } from '../../skills/app-workflow-control/scripts/runtime/production-dependency-inspector.mjs';
import { frozenReview, prepareExploration, put, putJson, readWork } from './controller-fixture.mjs';
import { acceptFirstLevel, approveLevelPlan, prepareFirstLevel, showLevelPlan } from './accepted-first-level-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';

test('首关经工坊 V4 验收并归档后，同一正式棋盘可一次追加两关数据', async t => {
  const context = await prepareFirstLevel(t);
  const { repo, workPath, args } = context;
  const dependencies = [{ batchId: 'first', workItemRef: { path: workPath } }];
  const expansion = await initializeWork({ repo, args: { ...args, id: 'board-more', type: 'MODULE', objective: '扩关',
    'production-batch': 'more', 'production-dependencies': await putJson(repo, 'spec/deps.json', dependencies) } });
  assert.equal(expansion.metadata.levelProductionBlocked, true);
  const nextPath = expansion.metadata.workItemPath;
  await prepareExploration(repo, nextPath);
  const next = await readWork(repo, nextPath);
  next.globalState = 'PROPOSAL';
  next.gateStatus.F0 = next.gateStatus.F1 = 'PASS';
  next.modulePlanRef = await frozenReview(repo, await putJson(repo, 'spec/more-plan.json', {
    schemaVersion: '1.0', workItemId: next.workItemId,
    productionAnalysis: productionAnalysisFixture('load'),
    entries: [{ kind: 'function', id: 'load', command: 'node --version', requirementId: 'fixture-requirement-1' }],
  }));
  await putJson(repo, nextPath, next);
  // 首关已在 V4 待验收，只能登记后续范围，不能对扩关方案正式送审。
  await assert.rejects(showLevelPlan(repo, nextPath), /首关.*V4/);
  const first = await acceptFirstLevel(context);
  assert.equal(first.globalState, 'COMPLETE');
  assert.equal(first.visual.stage, 'V4');
  // 工作项的阶段标记不变，只有原始验收决定恢复后，才能把首关作为正式来源。
  const decisionPath = first.moduleAcceptanceRef.path;
  const decision = await readFile(join(repo, decisionPath));
  // 同轮两张卡只复核一次首关，退出后即使工作项本身未变也要重新核验验收材料。
  withProductionDependencyInspection(() => {
    const result = inspectProductionDependencySource(repo, first, workPath);
    assert.equal(result.status, 'PASS');
    assert.strictEqual(inspectProductionDependencySource(repo, first, workPath), result);
    assert.throws(() => inspectProductionDependencySource(repo, { ...first, globalState: 'RETURN' }, workPath), /来源在检查期间变化/);
  });
  await putJson(repo, decisionPath, { decision: 'APPROVED' });
  assert.equal(inspectProductionDependencySource(repo, first, workPath).status, 'BLOCKED');
  await put(repo, decisionPath, decision);
  assert.equal(inspectProductionDependencySource(repo, first, workPath).status, 'PASS');
  const approved = await approveLevelPlan(repo, nextPath);
  assert.match(approved.next.join(' '), /data 组/);
  const v2 = await readWork(repo, nextPath);
  assert.equal(v2.moduleStage, 'V2');
  assert.deepEqual(v2.productionDependencies[0].workItemRef, await frozenReview(repo, workPath));
  // 通过首关验收后才创建扩关数据，全批复用既有实现，不为新关重复注册场景。
  const sourceRef = await frozenReview(repo, await putJson(repo, 'assets/more.json', [{ levelId: 'L02' }, { levelId: 'L03' }]));
  const groups = await putJson(repo, 'spec/more-groups.json', {
    schemaVersion: '1.0', workItemId: next.workItemId, modulePlanRef: next.modulePlanRef,
    groups: [{ id: 'more', name: '后续棋盘', kind: 'data', sourceRef, dependsOn: [], stateIds: [] }], states: [],
  });
  // 初次放行后仍须复查首关原始决定，仅保留工作项路径不能替代验收。
  const toV3 = { repo, workItem: nextPath, to: 'V3', groups };
  await putJson(repo, decisionPath, { decision: 'APPROVED' });
  await assert.rejects(advanceVisual(toV3), /首关.*V4/);
  assert.deepEqual(await readWork(repo, nextPath), v2);
  await put(repo, decisionPath, JSON.stringify(JSON.parse(decision), null, 4));
  await advanceVisual(toV3);
  const actual = await readWork(repo, nextPath);
  assert.equal(actual.moduleStage, 'V3');
  assert.equal(actual.visual, undefined);
  const target = (await readWork(repo, actual.productionGroupsRef.path)).visualTarget;
  const source = (await readWork(repo, first.productionGroupsRef.path)).visualTarget;
  assert.deepEqual(target, { mode: 'reuse', scope: 'template', templates: [{
    sceneId: 'board', sourceBatchId: 'first', sourceGroupsRef: first.productionGroupsRef, masterRef: source.masterRef, layoutRef: source.layoutRef,
  }] });
  const draft = await readWork(repo, groups);
  assert.throws(() => assertVisualTarget(repo, actual, {}, draft), /已验收视觉模板/);
  assert.throws(() => assertVisualTarget(repo, actual, {}, { ...draft, visualTarget: {
    mode: 'exempt', basisRef: next.modulePlanRef, reason: '只改数据',
  } }), /已验收视觉模板/);
});
