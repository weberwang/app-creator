import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { readFile, readdir, rm } from 'node:fs/promises';
import { readWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { collectPreviewSources } from '../../skills/app-workflow-control/scripts/runtime/review-preview-sources.mjs';
import { frozenReview, put, putJson } from './controller-fixture.mjs';
import { glb, setup } from './stage5-review-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 复用真实工作项与审阅槽，在隔离项目写入可追溯的合成材料。 */
async function stage(t, name) {
  const context = await setup(t);
  const { repo, work, workPath } = context;
  await putJson(repo, workPath, { ...work, visual: { ...work.visual, stage: name } });
  /** 按当前内容重算引用，用相同路径覆盖旧文件来模拟实际返修。 */
  const file = async (path, bytes) => frozenReview(repo, await put(repo, path, bytes));
  return { ...context, file };
}

test('V1 源图和预览原地更新可回读，缺失源文件仍阻断', async t => {
  const { repo, diagramPath, file, call, manifest, save, image } = await stage(t, 'V1');
  const first = await call('show_stage5_review');
  const item = manifest.items[0];
  const source = await file(diagramPath, '<mxGraphModel><root id="new"/></mxGraphModel>');
  assert.doesNotThrow(() => call('read_stage5_review_image', { token: first.token, itemId: item.id }));
  item.artifacts[0] = source;
  await save();
  item.image = { ...await file('approval/copy.png', image) };
  await save();
  assert.equal((await call('show_stage5_review')).reviewVersion, first.reviewVersion);
  const changed = syntheticDesignPng('修订后的设计图');
  item.image = { ...await file('approval/copy.png', changed) };
  await save();
  const next = await call('show_stage5_review');
  assert.equal(first.reviewVersion, next.reviewVersion);
  assert.equal(call('read_stage5_review_image', { token: next.token, itemId: item.id }).data, changed.toString('base64'));
  await rm(join(repo, diagramPath));
  assert.throws(() => call('read_stage5_review_image', { token: next.token, itemId: item.id }), /不存在/);
});

test('已批准的图源在原路径更新，决定与工作项绑定保持稳定', async t => {
  const { repo, diagramPath, reportPath, file, call, manifest, save } = await stage(t, 'V1');
  const first = await call('show_stage5_review');
  await call('submit_stage5_review', { token: first.token, decision: 'APPROVED' });
  const item = manifest.items[0];
  const original = await readFile(join(repo, diagramPath), 'utf8');
  item.artifacts[0] = await file(diagramPath, original + '\r\n \t');
  await save();
  const next = await call('show_stage5_review');
  assert.equal(next.reviewVersion, first.reviewVersion);
  assert.equal(next.decision, 'APPROVED');
  await file(reportPath, '附件已发生变化');
  assert.equal(call('read_stage5_review').decision, 'APPROVED');
  item.artifacts[1] = await frozenReview(repo, reportPath);
  for (const changed of [original.replace('进入模块', '进入模块 '), original + '\u00a0']) {
    item.artifacts[0] = await file(diagramPath, changed);
    await save();
    assert.equal((await call('show_stage5_review')).decision, 'APPROVED');
  }
});

test('V1 逐项核对多个图源，正文空白不更换审阅代次', async t => {
  const { work, file, call, manifest, save } = await stage(t, 'V1');
  const item = manifest.items[0];
  const source = item.artifacts[0];
  const spaces = ' '.repeat(512 * 1024);
  /** 同一条目同时引用两份图源，回读时二者均须存在。 */
  async function update(text) {
    const second = await file('approval/second.drawio', text);
    item.artifacts = [source, second, work.visual.modulePlanRef];
    await save();
    return call('show_stage5_review');
  }
  const first = await update(`<mxfile>${spaces}</mxfile>`);
  const renewed = await update(`<mxfile>${spaces}</mxfile>${spaces}`);
  assert.equal(renewed.reviewVersion, first.reviewVersion);
  assert.equal((await update('<mxfile>修改说明</mxfile>')).reviewVersion, first.reviewVersion);
});

test('V2 即使清单遗留已失效的缩略图，展示与归档也只读取当前正式图', async (t) => {
  const { repo, workPath, file, save, call } = await stage(t, 'V2');
  const item = { id: 'cover', title: '封面', image: await file('approval/cover.png', syntheticDesignPng('原图')),
    imagePreview: await file('approval/old.png', syntheticDesignPng('旧缩略图', 12, 12)) };
  const card = { stage: 'V2', kind: 'asset-review', items: [item] };
  await save(card);
  const previous = await call('show_production_asset_review');
  await rm(join(repo, item.imagePreview.path));
  const current = syntheticDesignPng('当前图', 52, 39);
  item.image = await file(item.image.path, current);
  await save(card);
  const next = await call('show_production_asset_review');
  assert.deepEqual(next.items[0].imageDimensions, { width: 52, height: 39 });
  assert.equal(call('read_stage5_review_image', { token: next.token, itemId: item.id }).data, current.toString('base64'));
  assert.equal(call('read_stage5_review_image', { token: previous.token, itemId: item.id }).data, current.toString('base64'));
  const history = await readWorkshopHistory({ projectPath: repo, workItemPath: workPath, recordId: next.historyId });
  assert.equal(history.record.assets.length, 1);
  assert.ok(history.record.assets[0].id);
  await file(item.image.path, syntheticDesignPng('再次改动'));
  assert.equal(call('read_stage5_review_image', { token: next.token, itemId: item.id }).data, syntheticDesignPng('再次改动').toString('base64'));
});

test('V2 模型引用稳定，源文件和报告可原地更新，读取最新 GLB', async t => {
  const { file, save, call } = await stage(t, 'V2');
  const model = await file('approval/hero.glb', glb({}));
  const mesh = await file('approval/hero.fbx', '原始网格');
  const texture = { ...await file('approval/texture.bin', '贴图'), role: 'model-source' };
  const report = await file('approval/topology.json', '{}');
  const item = { id: 'hero', title: '主角', model, artifacts: [mesh, texture, report] };
  const card = { stage: 'V2', kind: 'asset-review', items: [item] };
  await save(card);
  const first = await call('show_production_asset_review');
  const changes = await file(mesh.path, '重拓扑后的网格');
  assert.doesNotThrow(() => call('read_stage5_review_model', { token: first.token, itemId: item.id }));
  item.artifacts[0] = changes;
  await save(card);
  assert.equal((await call('show_production_asset_review')).reviewVersion, first.reviewVersion);
  const latest = glb({ scenes: [{ name: '新模型', nodes: [] }] });
  item.model = { ...await file(model.path, latest) };
  await save(card);
  const next = await call('show_production_asset_review');
  assert.equal(call('read_stage5_review_model', { token: next.token, itemId: item.id }).data, latest.toString('base64'));
  item.artifacts = [await file(report.path, '{"checked":true}'), texture, changes];
  await save(card);
  const final = await call('show_production_asset_review');
  assert.equal((await call('submit_stage5_review', { token: final.token, decision: 'APPROVED' })).decision, 'APPROVED');
});

test('V2 缺少实际展示版本的旧决定不可充当正式原图的确认，原始决定仍保留', async (t) => {
  const { repo, work, file, save, call } = await stage(t, 'V2');
  const image = await file('approval/current.png', syntheticDesignPng('正式'));
  const imagePreview = await file('approval/thumb.png', syntheticDesignPng('另一版本'));
  await save({ stage: 'V2', kind: 'asset-review', items: [{ id: 'hero', title: '角色', image, imagePreview }] });
  const panel = await call('show_production_asset_review');
  await call('submit_stage5_review', { token: panel.token, decision: 'APPROVED' });
  const directory = work.evidenceRoot + '/stage5-card-reviews';
  const slotPath = directory + '/' + (await readdir(join(repo, directory))).find((name) => !/-[a-f0-9-]{36}\.json$/.test(name) && /^[a-zA-Z0-9_-]+\.json$/.test(name));
  const slot = JSON.parse(await readFile(join(repo, slotPath)));
  assert.ok(slot.displayedImagePath.includes(image.path));
  // 模拟只绑定双图清单、未区分实际展示版本的决定。
  delete slot.displayedImagePath;
  await putJson(repo, slotPath, slot);
  assert.equal(call('read_stage5_review').decision, 'PENDING');
  const fresh = await call('show_production_asset_review');
  assert.equal(fresh.decision, 'PENDING');
  assert.notEqual(fresh.reviewVersion, panel.reviewVersion);
  assert.deepEqual(await frozenReview(repo, slot.decisionRef.path), slot.decisionRef);
});

test('V2 同批不同来源不得共用相同 GLB，精确登记的同一原件按路径去重', () => {
  const mesh = { path: 'a.OBJ' };
  const model = { path: 'preview.glb' };
  const other = { path: 'c.blend' };
  const card = { kind: 'asset-review', items: [{ model, artifacts: [mesh, mesh] }] };
  assert.deepEqual(Object.keys(collectPreviewSources(card)), [model.path]);
  card.items.push({ model: { ...model }, artifacts: [other] });
  assert.throws(() => collectPreviewSources(card), /不同的源文件/);
});

test('V2 从本轮拆解数据选择修订图，忽略其他状态附件，阻止坐标、底图或来源错配', async (t) => {
  const { repo, work, save, file, call, manifest } = await stage(t, 'V2');
  const original = manifest.items[0].image;
  const current = syntheticDesignPng('本轮', 120, 240);
  const source = await file('approval/target.png', current);
  const other = await file('approval/other.png', syntheticDesignPng('附图', 120, 240));
  const canvas = { width: 120, height: 240 };
  const elements = [{ id: 'home', title: '回大厅', number: '10', assembly: 'fixed',
    bounds: { x: 10, y: 10, width: 50, height: 26 } }];
  const draft = { stage: 'V2', workItemId: work.workItemId, targetId: manifest.reviewId, canvas, elements,
    originalV2Source: original, source };
  const facts = { role: 'decomposition', ...await frozenReview(repo, await putJson(repo, 'approval/draft.json', draft)) };
  const item = { id: 'approved-v2-source', image: original, title: '自由揉捏', artifacts: [other, facts] };
  const card = { stage: 'V2', kind: 'decomposition', v3: { canvas, elements }, items: [item] };
  await save({ ...card, items: [{ ...item, artifacts: [other] }, { id: 'detail', title: '误放', artifacts: [facts] }] });
  await assert.rejects(call('show_production_decomposition_review'), /approved-v2-source/);
  await save({ ...card, items: [{ ...item, artifacts: [facts, facts] }] });
  await assert.rejects(call('show_production_decomposition_review'), /只指定一份/);
  await save({ ...card, v3: { canvas, elements, revisionImage: other } });
  await assert.rejects(call('show_production_decomposition_review'), /source 不一致/);
  await save({ ...card, v3: { canvas, elements: [{ ...elements[0], number: '11' }] } });
  await assert.rejects(call('show_production_decomposition_review'), /编号或位置/);
  await save(card);
  const opened = await call('show_production_decomposition_review');
  assert.equal(opened.v3.revised, true);
  const args = { token: opened.token, itemId: item.id };
  assert.equal(call('read_stage5_review_image', args).data, current.toString('base64'));
  await save({ ...card, items: [{ ...item, artifacts: [other] }] });
  await assert.rejects(call('show_production_decomposition_review'), /明确指定本轮拆解底图/);
  await save(card);
  await file(source.path, syntheticDesignPng('篡改', 120, 240));
  assert.equal(call('read_stage5_review_image', args).data, syntheticDesignPng('篡改', 120, 240).toString('base64'));
  assert.equal((await call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' })).decision, 'APPROVED');
});
