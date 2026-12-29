import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { advanceVisual, initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { reuseVisualReviews, selectProductionGroups } from '../../skills/app-workflow-control/scripts/runtime/visual-reuse.mjs';
import { createFixture, readWork, prepareFormalVisualFixture, runEngineeringStage, put } from './controller-fixture.mjs';
import { approvePlan, moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';

test('只读复用按依赖闭包提取，拒绝空选择、未知和重复标识', () => {
  const groups = [{ id: 'base', dependsOn: [] }, { id: 'menu', dependsOn: ['base'] },
    { id: 'list', dependsOn: ['base', 'menu'] }, { id: 'other', dependsOn: [] }];
  assert.deepEqual(selectProductionGroups({ groups }, ['list']), groups.slice(0, 3));
  for (const ids of [[], ['missing'], ['base', 'base']]) assert.throws(() => selectProductionGroups({ groups }, ids));
});

test('跨模块复用不会继承人工决定，同路径更新后仍只提供复用依据', async t => {
  const context = await createFixture({ type: 'PAGE' });
  const { repo, workPath } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  await prepareImplementation(repo, workPath);
  await runEngineeringStage(context, 'V3');
  const binding = { repo, workItem: workPath };
  await advanceVisual({ ...binding, to: 'V4' });
  const final = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: final.path } });
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  const result = await initializeWork({ repo, args: { id: 'other', type: 'PAGE', stack: 'flutter', objective: '另一个页面' } });
  const target = result.metadata.workItemPath;
  const args = { repo, workItem: target, sourceWorkItem: workPath, reason: '复用基础组件', groupIds: ['main'] };
  await assert.rejects(reuseVisualReviews(args), /先完成 V1/);
  await prepareFormalVisualFixture({ repo, workPath: target });
  await approvePlan(repo, target);
  const before = await readWork(repo, target);
  const reused = await reuseVisualReviews(args);
  assert.equal(reused.changed, false);
  assert.deepEqual(await readWork(repo, target), before);
  assert.equal(before.moduleAcceptanceRef, undefined);
  await put(repo, reused.metadata.groups[0].sourceRef.path, '源组件已修改');
  assert.equal((await reuseVisualReviews(args)).changed, false);
});
