import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { historyScope, changeHistory, historyDigest } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-store.mjs';
import { readWorkshopHistory, recordWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { createFixture, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 统计实际文件读取及字节，耗时只作诊断，避免将机器负载引入断言。 */
async function measure(t, label, args) {
  const original = fs.readFileSync;
  const files = [];
  let size = 0;
  /** 历史索引、归档正文和媒体均通过受限的 JSON 读取入口取回。 */
  fs.readFileSync = function count(file, ...options) {
    const value = original.call(this, file, ...options);
    files.push(String(file).replaceAll('\\', '/'));
    size += Buffer.byteLength(value);
    return value;
  };
  syncBuiltinESMExports();
  const start = performance.now();
  try {
    const result = await readWorkshopHistory(args);
    const indexes = files.filter(path => path.includes('/indexes/'));
    const bodies = files.filter(path => path.includes('/records/'));
    const media = files.filter(path => path.includes('/media/'));
    t.diagnostic(`${label} 读取 ${files.length} 次，共 ${size} 字节，用时 ${(performance.now() - start).toFixed(1)} ms`);
    return { result, indexes, bodies, media };
  } finally {
    fs.readFileSync = original;
    syncBuiltinESMExports();
  }
}

test('历史按模块和 V 阶段分页，回看只读所属索引，换版局部失效', async t => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'home' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const other = await putJson(repo, '.workflow-control/work-items/detail.json', { ...work, workItemId: 'detail', objective: '详情' });
  const png = syntheticDesignPng('送审图片', 56, 56);
  const assetId = historyDigest(png);
  const diagram = { title: '归档图片', previewData: png.toString('base64'), previewRef: { path: 'review.png', sha256: assetId } };
  /** 同一审阅用途连续换稿，所有轮次都保留真实的决定和可回看原文。 */
  const save = (workItemPath, version, visualStage = 'V2') => recordWorkshopHistory(repo, {
    workItemPath, kind: 'display-plan', visualStage, version, decision: 'APPROVED',
    snapshot: { reviewText: '设计版本 ' + version, ...(version === 1 && { reviewDiagram: diagram }) },
  });
  const first = await save(workPath, 1);
  for (let version = 2; version <= 12; version += 1) await save(workPath, version);
  await save(workPath, 13, 'V3');
  await save(other, 14);
  // 同时刻的多条历史应按稳定 ID 分页，不能由文件枚举顺序决定。
  await changeHistory(historyScope(repo, workPath), rows => {
    for (const row of rows) row.createdAt = '2026-01-01T00:00:00.000Z';
    return true;
  });
  const scope = { projectPath: repo, workItemPath: other };
  const query = { ...scope, workItemId: work.workItemId, stageId: 'scene-production', visualStage: 'V2', status: 'APPROVED' };
  const initial = await measure(t, '首次按模块查询', query);
  assert.equal(initial.result.total, 12);
  assert.equal(initial.result.records.length, 10);
  assert.equal(initial.indexes.length, 1);
  assert.deepEqual([...initial.bodies, ...initial.media], []);
  const second = await measure(t, '同模块下一页', { ...query, offset: 10 });
  assert.deepEqual([...second.indexes, ...second.bodies, ...second.media], []);
  const records = [...initial.result.records, ...second.result.records];
  const ids = records.map(row => row.id);
  assert.equal(new Set(ids).size, 12);
  assert.deepEqual(ids, [...ids].sort());
  assert.ok(records.every(row => row.workItemId === 'home' && row.visualStage === 'V2' && !row.content && !row.events && !row.assets));
  const all = await measure(t, '整个项目', { ...scope, limit: 100 });
  assert.equal(all.result.total, 14);
  assert.equal(all.indexes.length, 1);
  assert.notEqual(all.indexes[0], initial.indexes[0]);
  const detail = await measure(t, '历史详情', { ...scope, recordId: first });
  assert.equal(detail.result.record.content.reviewText, '设计版本 1');
  assert.deepEqual(detail.indexes, initial.indexes);
  assert.equal(detail.bodies.length, 1);
  assert.equal(detail.media.length, 0);
  const asset = await measure(t, '点开原图', { ...scope, recordId: first, assetId });
  assert.deepEqual(asset.indexes, initial.indexes);
  assert.equal(asset.media.length, 1);
  assert.equal(asset.result.dataUrl, 'data:image/png;base64,' + png.toString('base64'));
  await assert.rejects(readWorkshopHistory({ ...scope, recordId: ids.find(id => id !== first), assetId }), /不属于/);
  await save(other, 15);
  const changed = await measure(t, '更新单项', scope);
  assert.equal(changed.result.total, 15);
  assert.deepEqual(changed.indexes, all.indexes);
  assert.deepEqual([...changed.bodies, ...changed.media], []);
  await assert.rejects(readWorkshopHistory({ ...query, visualStage: 'V9' }), /参数无效/);
  await assert.rejects(readWorkshopHistory({ ...query, workItemId: '' }), /参数无效/);
});
