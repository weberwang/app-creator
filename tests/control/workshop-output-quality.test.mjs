import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { link, readdir, rm, symlink, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readWorkshopStageStamp } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { historyRows, historyScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-store.mjs';
import { rateOutputQuality, readOutputQuality, saveOutputQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-output-quality.mjs';
import { createFixture, put, putJson, readWork } from './controller-fixture.mjs';

/** 使用真实工作项和两份临时产出，避免依赖本机工坊与审批记录。 */
async function fixture(t, type = 'PAGE') {
  const { repo, workPath } = await createFixture({ type });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const scope = historyScope(repo, workPath);
  const sources = [await put(repo, 'src/main.txt', '初稿'), await put(repo, 'src/detail.txt', '说明')];
  return { repo, workPath, work: scope.work, scope, sources };
}

/** 固定量表和对象，测试时仅改变分数与产出版本。 */
function input(points) {
  return { target: 9, items: [{ id: 'main', label: '主页', rubric: 'ui',
    criteria: Array.from({ length: 5 }, () => ({ score: points, reason: '核对交互说明' })) }] };
}

test('产出评分只读不建档，写入不改工作项与审批，换稿后复评保留上一候选', async (t) => {
  const { repo, workPath, work, scope, sources } = await fixture(t);
  const dashboard = { project: { path: repo }, selection: 'selected', current: { path: workPath } };
  /** 本次读取固定在当前工作项的 V1，防止阶段参数缺失导致串用。 */
  const read = () => readOutputQuality(repo, workPath, work.stageId, 'V1');
  const before = readWorkshopStageStamp(dashboard);
  assert.equal(read(), undefined);
  assert.equal(existsSync(join(repo, scope.dir, 'outputs')), false);
  const first = await saveOutputQuality(repo, workPath, sources, input(1));
  assert.equal(first.score, 5);
  assert.equal(first.previousScore, undefined);
  assert.match(first.sourceVersion, /^[A-Za-z0-9_-]+$/);
  assert.match(first.qualityKey, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(read(), first);
  assert.equal(readOutputQuality(repo, workPath, work.stageId, 'V2'), undefined);
  assert.equal(readOutputQuality(repo, workPath, 'foundation-engineering', 'V1'), undefined);
  const saved = readWorkshopStageStamp(dashboard);
  assert.notEqual(saved, before);
  await put(repo, sources[1], '说明与交互步骤');
  assert.notEqual(readWorkshopStageStamp(dashboard), saved);
  assert.deepEqual(read(), first);
  sources[1] = await put(repo, 'src/revised.txt', '另一路径的新稿');
  await assert.rejects(saveOutputQuality(repo, workPath, sources, { ...input(2), reassessKey: first.qualityKey }), /已变化/);
  const updated = await saveOutputQuality(repo, workPath, sources, input(2));
  assert.equal(updated.score, 10);
  assert.notEqual(updated.sourceVersion, first.sourceVersion);
  assert.notEqual(updated.qualityKey, first.qualityKey);
  assert.equal(updated.previousScore, 5);
  assert.equal(updated.items[0].previousScore, 5);
  assert.deepEqual(read(), updated);
  assert.deepEqual(await saveOutputQuality(repo, workPath, [...sources].reverse(), input(2)), updated);
  assert.deepEqual(await saveOutputQuality(repo, workPath, sources, input(1.8)), updated);
  const reassessment = { ...input(1.8), reassessKey: updated.qualityKey };
  const amended = await saveOutputQuality(repo, workPath, sources, reassessment);
  assert.equal(amended.sourceVersion, updated.sourceVersion);
  assert.notEqual(amended.qualityKey, updated.qualityKey);
  assert.equal(amended.score, 9);
  assert.equal(amended.previousScore, 5);
  assert.equal(amended.items[0].previousScore, 5);
  await assert.rejects(saveOutputQuality(repo, workPath, sources, reassessment), /已变化/);
  assert.deepEqual(read(), amended);
  const dir = scope.dir + '/outputs';
  const [name] = await readdir(join(repo, dir));
  assert.equal('reassessKey' in (await readWork(repo, dir + '/' + name)).record.input, false);
  await rm(join(repo, sources[0]));
  assert.equal(read(), undefined);
  assert.deepEqual(await readWork(repo, workPath), work);
  assert.deepEqual(historyRows(scope), []);
});

test('产出复评绑定最新人工分，重发不能删项，换稿不得搬用人工分', async t => {
  const { repo, workPath, work, sources } = await fixture(t);
  const draft = input(1);
  draft.items[0].criteria[0] = { method: 'human', score: null, reason: '待用户核对' };
  const saved = await saveOutputQuality(repo, workPath, sources, draft);
  const session = { scope: { projectPath: repo, view: 'project-workshop.html' },
    snapshot: { current: { projectId: work.projectId }, workItems: [{ path: workPath, id: work.workItemId, projectId: work.projectId }] } };
  const rated = await rateOutputQuality(session, { workItemPath: workPath, key: saved.qualityKey, id: 'main',
    ratings: [{ index: 0, score: 1.5, reason: '本轮入口仍不够醒目' }] });
  assert.equal(rated.score, 5.5);
  const improved = input(2);
  improved.items[0].criteria[0] = draft.items[0].criteria[0];
  await assert.rejects(saveOutputQuality(repo, workPath, sources, { ...improved, reassessKey: saved.qualityKey }), /已变化/);
  const updated = await saveOutputQuality(repo, workPath, sources, { ...improved, reassessKey: rated.qualityKey });
  assert.deepEqual(updated.items[0].criteria[0], rated.items[0].criteria[0]);
  assert.equal(updated.score, 9.5);
  assert.equal(updated.previousScore, undefined);
  assert.deepEqual(await saveOutputQuality(repo, workPath, sources, draft), updated);
  sources[0] = await put(repo, 'src/next.txt', '下一稿');
  const next = await saveOutputQuality(repo, workPath, sources, draft);
  assert.equal(next.score, null);
  assert.equal(next.items[0].criteria[0].score, null);
});

test('视觉阶段独立存放，证据轮次重置后不可借用原候选', async (t) => {
  const { repo, workPath, work, scope, sources } = await fixture(t);
  await saveOutputQuality(repo, workPath, sources, input(1));
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  assert.equal(readOutputQuality(repo, workPath, work.stageId, 'V1'), undefined);
  const next = await saveOutputQuality(repo, workPath, sources, input(2));
  assert.equal(next.previousScore, undefined);
  assert.equal((await readdir(join(repo, scope.dir, 'outputs'))).length, 2);
  work.evidenceRoot += '-return-2';
  await putJson(repo, workPath, work);
  assert.equal(readOutputQuality(repo, workPath, work.stageId, 'V2'), undefined);
  await put(repo, sources[0], '重置后的版本');
  assert.equal((await saveOutputQuality(repo, workPath, sources, input(1))).previousScore, undefined);
});

test('项目同阶段重置后版本失效，同项目其他工作项路径也不能借用原评分', async (t) => {
  const { repo, workPath, work, sources } = await fixture(t, 'PROJECT');
  const result = await saveOutputQuality(repo, workPath, sources, input(1));
  assert.deepEqual(readOutputQuality(repo, workPath, work.stageId), result);
  const other = await putJson(repo, 'other.json', work);
  assert.equal(readOutputQuality(repo, other, work.stageId), undefined);
  work.revision++;
  await putJson(repo, workPath, work);
  assert.equal(readOutputQuality(repo, workPath, work.stageId), undefined);
});

test('拒绝缺失、越界、链接、重复和超限的来源，失败不覆盖已保存的评分', async (t) => {
  const { repo, workPath, work, sources } = await fixture(t);
  const original = await saveOutputQuality(repo, workPath, sources, input(1));
  const other = await put(repo, 'extra.txt');
  await link(join(repo, other), join(repo, 'linked.txt'));
  await symlink(join(repo, 'src'), join(repo, 'alias'), 'junction');
  const large = await put(repo, 'large.dat');
  await truncate(join(repo, large), 64 * 1024 * 1024 + 1);
  for (const invalid of [undefined, [], 'src/main.txt', [null], ['../secret'], [join(repo, other)],
    ['src'], ['missing.txt'], ['linked.txt'], ['alias/main.txt'], [sources[0], sources[0]],
    Array(65).fill(sources[0]), [large], ['a'.repeat(1025)]]) {
    await assert.rejects(saveOutputQuality(repo, workPath, invalid, input(2)));
  }
  await assert.rejects(saveOutputQuality(repo, '@project', sources, input(2)));
  assert.deepEqual(readOutputQuality(repo, workPath, work.stageId, 'V1'), original);
});

test('记录损坏不阻塞读取和重新评分，记录被硬链接替换时拒绝写入', async (t) => {
  const { repo, workPath, work, scope, sources } = await fixture(t);
  await saveOutputQuality(repo, workPath, sources, input(1));
  const dir = scope.dir + '/outputs';
  const [name] = await readdir(join(repo, dir));
  const path = dir + '/' + name;
  const data = await readWork(repo, path);
  data.record.input = { items: [] };
  await putJson(repo, path, data);
  assert.equal(readOutputQuality(repo, workPath, work.stageId, 'V1'), undefined);
  await put(repo, path, '{');
  assert.equal(readOutputQuality(repo, workPath, work.stageId, 'V1'), undefined);
  const updated = await saveOutputQuality(repo, workPath, sources, input(2));
  assert.equal(updated.previousScore, undefined);
  await link(join(repo, path), join(repo, 'linked.json'));
  assert.equal(readOutputQuality(repo, workPath, work.stageId, 'V1'), undefined);
  await assert.rejects(saveOutputQuality(repo, workPath, sources, input(1)), /普通文件/);
});
