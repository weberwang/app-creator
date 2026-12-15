import { approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
import assert from 'node:assert/strict';
import { link, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { advanceVisual, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { progressCleanup } from '../../skills/app-workflow-control/scripts/runtime/workflow-cleanup.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';

/** 临时文件全部放在测试项目，覆盖控制器的标准证据目录及跨轮次回收。 */
async function fixture(t) {
  const f = await createFixture({ type: 'PAGE', id: 'cleanup-page' });
  t.after(() => rm(f.repo, { recursive: true, force: true }));
  const work = await readWork(f.repo, f.workPath);
  const entries = [];
  /** 清单摘要取自登记时的原文件，后续修改不能更新此身份。 */
  async function register(name, stage = 'V1', category = 'workflow') {
    const path = await put(f.repo, work.evidenceRoot + '/drafts/' + name, '草稿内容 ' + name);
    entries.push({ category, stage, kind: 'draft', ...await frozenReview(f.repo, path) });
    await putJson(f.repo, work.evidenceRoot + '/stage-reset-cleanup.json',
      { schemaVersion: '1.0', workItemId: work.workItemId, entries });
    return path;
  }
  return { ...f, work, register };
}

test('只有视觉阶段保存成功才直接删除已登记的过期草稿，保留其他阶段和所有在用文件', async (t) => {
  const f = await fixture(t);
  const { repo, workPath, register } = f;
  const expired = await register('retired.txt');
  const referenced = await register('shared.txt');
  const changed = await register('changed.txt');
  const linked = await register('linked.txt');
  const later = await register('later.txt', 'V2');
  const engineering = await register('code.ts', 'V1', 'engineering');
  const native = await register('level.prefab');
  const asset = await register('sprite.png');
  await put(repo, asset + '.meta', '资源身份');
  await put(repo, changed, '用户新内容');
  await link(join(repo, linked), join(repo, 'other.txt'));
  await putJson(repo, 'docs/reference.json', { title: '引用图稿', source: referenced });
  const args = { repo, workItem: workPath, to: 'V2' };
  await assert.rejects(advanceVisual(args));
  await readFile(join(repo, expired));
  await prepareFormalVisualFixture(f);
  const result = await approvePlan(repo, workPath);
  assert.deepEqual(result.metadata.cleanup?.removed, [expired], JSON.stringify(result.metadata.cleanup));
  await assert.rejects(readFile(join(repo, expired)), { code: 'ENOENT' });
  await assert.rejects(readFile(join(repo, '.workflow-control/reset-backups')), { code: 'ENOENT' });
  for (const file of [referenced, changed, linked, later, engineering, native, asset]) await readFile(join(repo, file));
});

test('回退保留冻结快照，恢复推进后直接删除失效副本，保留原方案和作废标记', async (t) => {
  const f = await fixture(t);
  const { repo, workPath } = f;
  const { planPath } = await prepareFormalVisualFixture(f);
  await approvePlan(repo, workPath);
  const before = await readWork(repo, workPath);
  const snapshot = before.visual.functionBaselineRef;
  await transitionWork({ repo, workItem: workPath, to: 'RETURN', args: { reason: '修订玩法', 'affected-scope': 'function' } });
  const returned = await readWork(repo, workPath);
  assert.equal(returned.invalidatedRefs.find((ref) => ref.path === snapshot.path).sha256, snapshot.sha256);
  await readFile(join(repo, snapshot.path));
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'REVIEW', args: {} }));
  await readFile(join(repo, snapshot.path));
  returned.gateStatus.F2 = 'PASS';
  await putJson(repo, workPath, returned);
  const result = await transitionWork({ repo, workItem: workPath, to: 'REVIEW', args: { 'return-resolution': '玩法修订完成' } });
  assert.deepEqual(result.metadata.cleanup?.removed, [snapshot.path], JSON.stringify(result.metadata.cleanup));
  await assert.rejects(readFile(join(repo, snapshot.path)), { code: 'ENOENT' });
  await readFile(join(repo, planPath));
  const after = await readWork(repo, workPath);
  assert.ok(after.invalidatedRefs.some((ref) => ref.path === snapshot.path));
  assert.deepEqual(progressCleanup(repo, workPath, after), {});
});

test('已作废的快照仍需核对所有权、摘要和活动引用，不能按目录或作废清单批量删除', async (t) => {
  const { repo, workPath, work } = await fixture(t);
  const paths = [];
  work.invalidatedRefs = [];
  for (let index = 0; index < 5; index++) {
    const path = await putJson(repo, work.evidenceRoot + '/module-plan-r' + index + '.json', {
      schemaVersion: '1.0', projectId: work.projectId, workItemId: index === 1 ? 'other' : work.workItemId,
      objectId: work.visual.objectId, mode: 'module-plan', revision: index,
    });
    paths.push(path);
    work.invalidatedRefs.push({ state: 'V1', ...await frozenReview(repo, path) });
  }
  await putJson(repo, paths[0], { edited: true });
  await putJson(repo, '.workflow-control/work-items/other.json', { dependency: work.invalidatedRefs[2] });
  work.planningRef = { path: paths[3] };
  const source = await put(repo, 'src/logic.ts', '用户代码');
  work.invalidatedRefs.push({ state: 'V1', ...await frozenReview(repo, source) });
  await putJson(repo, workPath, work);
  assert.deepEqual(progressCleanup(repo, workPath, work).cleanup.removed, [paths[4]]);
  for (const file of [...paths.slice(0, 4), source]) await readFile(join(repo, file));
});

test('恢复推进只回收作废且登记过的草稿，其他同阶段稿件留到阶段结束', async (t) => {
  const { repo, workPath, work, register } = await fixture(t);
  const expired = await register('discarded.md');
  const active = await register('editing.md');
  const conflict = await register('duplicate.md');
  await register('duplicate.md', 'V2');
  const unknown = await put(repo, work.evidenceRoot + '/drafts/unlisted.md', '未登记的草稿');
  work.invalidatedRefs = [expired, conflict, unknown].map((path) => ({ path, state: 'V1' }));
  await putJson(repo, workPath, work);
  assert.deepEqual(progressCleanup(repo, workPath, work).cleanup.removed, [expired]);
  for (const path of [active, conflict, unknown]) await readFile(join(repo, path));
  assert.deepEqual(progressCleanup(repo, workPath, work, 'V1').cleanup.removed, [active]);
});
