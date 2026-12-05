import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { commitWorkshopReset, planWorkshopReset, resetTargets } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';

test('视觉工作项从所选阶段开始回退，预览不改写文件且保留上游引用', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.globalState = 'IMPLEMENTING';
  work.visual.stage = 'V4';
  const ref = (path) => ({ path, sha256: 'a'.repeat(64) });
  work.visual.reviews = { V2: ref('review/v2.json'), V3Decomposition: ref('review/v3.json'), V4: ref('review/v4.json') };
  await putJson(repo, workPath, work);
  await putJson(repo, `${work.evidenceRoot}/execution-state.json`, { active: true });
  await put(repo, 'review/v2.json', '上游记录');
  const original = await readFile(join(repo, workPath), 'utf8');
  const plan = planWorkshopReset(repo, workPath, loadWork(repo, workPath), 'V3', '调整布局');
  assert.deepEqual(plan.affectedStages, ['V3', 'V4']);
  assert.equal(plan.nextWork.globalState, 'RETURN');
  assert.equal(plan.nextWork.visual.stage, 'V3');
  assert.equal(plan.nextWork.visual.reviews.V2.path, 'review/v2.json');
  assert.equal(plan.nextWork.visual.reviews.V3Decomposition, undefined);
  assert.notEqual(plan.nextWork.evidenceRoot, work.evidenceRoot);
  assert.equal(await readFile(join(repo, workPath), 'utf8'), original);
  await withWorkLock(repo, workPath, () => commitWorkshopReset(repo, workPath, plan));
  assert.equal(loadWork(repo, workPath).visual.stage, 'V3');
  assert.equal(JSON.parse(await readFile(join(repo, plan.archive.path), 'utf8')).active, true);
  assert.equal(await readFile(join(repo, 'review/v2.json'), 'utf8'), '上游记录');
});

test('目标阶段限定在当前工作项，禁止发布和未来阶段，返工时可以重新预览', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = loadWork(repo, workPath);
  assert.deepEqual(resetTargets(work).map(({ id }) => id), ['foundation-engineering']);
  assert.deepEqual(resetTargets({ ...work, workItemType: 'RELEASE' }), []);
  assert.deepEqual(resetTargets({ ...work, globalState: 'RETURN' }).map(({ id }) => id), ['foundation-engineering']);
  assert.throws(() => planWorkshopReset(repo, workPath, work, 'V5', '重新设计'), /不能重置/);
  const plan = planWorkshopReset(repo, workPath, work, 'foundation-engineering', '重做基础工程');
  await withWorkLock(repo, workPath, () => commitWorkshopReset(repo, workPath, plan));
  assert.equal(loadWork(repo, workPath).returnRecord.affectedScope, 'stage:foundation-engineering');
});
