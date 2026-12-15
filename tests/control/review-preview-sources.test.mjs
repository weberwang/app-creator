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

test('V1 设计图换源须重新导出，更新声明、覆盖原路径、重命名均不能复用旧图', async (t) => {
  const { diagramPath, file, call, manifest, save, image } = await stage(t, 'V1');
  const first = await call('show_stage5_review');
  const item = manifest.items[0];
  const source = await file(diagramPath, '<mxGraphModel><root id="new"/></mxGraphModel>');
  assert.throws(() => call('read_stage5_review_image', { token: first.token, itemId: item.id }), /源文件内容已变化/);
  item.artifacts[0] = source;
  await save();
  await assert.rejects(call('show_stage5_review'), /image.sourceHashes/);
  item.image = { ...await file('approval/copy.png', image), sourceHashes: [source.sha256] };
  await save();
  await assert.rejects(call('show_stage5_review'), /上一版预览/);
  const changed = syntheticDesignPng('修订后的设计图');
  item.image = { ...await file('approval/copy.png', changed), sourceHashes: [source.sha256] };
  await save();
  const next = await call('show_stage5_review');
  assert.notEqual(first.reviewVersion, next.reviewVersion);
  assert.equal(call('read_stage5_review_image', { token: next.token, itemId: item.id }).data, changed.toString('base64'));
  await assert.rejects(call('submit_stage5_review', { token: first.token, decision: 'APPROVED' }), /变化/);
});

test('V1 只改 drawio 末尾空白允许重新登记相同预览，摘要、附件和原决定仍按完整字节核验', async (t) => {
  const { repo, diagramPath, reportPath, file, call, manifest, save } = await stage(t, 'V1');
  const first = await call('show_stage5_review');
  await call('submit_stage5_review', { token: first.token, decision: 'APPROVED' });
  const item = manifest.items[0];
  const original = await readFile(join(repo, diagramPath), 'utf8');
  item.artifacts[0] = await file(diagramPath, original + '\r\n \t');
  await save();
  await assert.rejects(call('show_stage5_review'), /image.sourceHashes/);
  item.image.sourceHashes = [item.artifacts[0].sha256];
  await save();
  const next = await call('show_stage5_review');
  assert.notEqual(next.reviewVersion, first.reviewVersion);
  assert.equal(next.decision, 'PENDING');
  await assert.rejects(call('submit_stage5_review', { token: first.token, decision: 'APPROVED' }), /变化/);
  await file(reportPath, '附件已发生变化');
  await assert.rejects(call('submit_stage5_review', { token: next.token, decision: 'APPROVED' }), /产物内容已变化/);
  item.artifacts[1] = await frozenReview(repo, reportPath);
  // 内部空格和非 XML 空白均保留，不能用旧预览掩盖实质变化。
  for (const changed of [original.replace('进入模块', '进入模块 '), original + '\u00a0']) {
    item.artifacts[0] = await file(diagramPath, changed);
    item.image.sourceHashes = [item.artifacts[0].sha256];
    await save();
    await assert.rejects(call('show_stage5_review'), /上一版预览/);
  }
});

test('V1 多图源逐一核对，跨读取块的尾部空白可忽略，内部空白变化仍拒绝同图', async (t) => {
  const { work, file, call, manifest, save } = await stage(t, 'V1');
  const item = manifest.items[0];
  const source = item.artifacts[0];
  const spaces = ' '.repeat(512 * 1024);
  /** 同一条目同时引用两份图源，变更第二份时也必须阻止复用旧图。 */
  async function update(text) {
    const second = await file('approval/second.drawio', text);
    item.artifacts = [source, second, work.visual.modulePlanRef];
    item.image.sourceHashes = [second.sha256, source.sha256];
    await save();
    return call('show_stage5_review');
  }
  const first = await update(`<mxfile>${spaces}</mxfile>`);
  const renewed = await update(`<mxfile>${spaces}</mxfile>${spaces}`);
  assert.notEqual(renewed.reviewVersion, first.reviewVersion);
  await assert.rejects(update(`<mxfile> ${spaces}</mxfile>${spaces}`), /上一版预览/);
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
  assert.throws(() => call('read_stage5_review_image', { token: previous.token, itemId: item.id }), /变化/);
  const history = await readWorkshopHistory({ projectPath: repo, workItemPath: workPath, recordId: next.historyId });
  assert.deepEqual(history.record.assets.map(({ id }) => id), [item.image.sha256]);
  await file(item.image.path, syntheticDesignPng('再次改动'));
  await assert.rejects(call('submit_stage5_review', { token: next.token, decision: 'APPROVED' }), /内容已变化/);
});

test('V2 模型换源后旧 GLB 不可提交，重新导出后恢复，非模型报告可独立更新', async (t) => {
  const { file, save, call } = await stage(t, 'V2');
  const model = await file('approval/hero.glb', glb({}));
  const mesh = await file('approval/hero.fbx', '原始网格');
  const texture = { ...await file('approval/texture.bin', '贴图'), role: 'model-source' };
  const report = await file('approval/topology.json', '{}');
  const item = { id: 'hero', title: '主角', model, artifacts: [mesh, texture, report] };
  const card = { stage: 'V2', kind: 'asset-review', items: [item] };
  await save(card);
  await assert.rejects(call('show_production_asset_review'), /model.sourceHashes/);
  model.sourceHashes = [texture.sha256, mesh.sha256];
  await save(card);
  const first = await call('show_production_asset_review');
  const changes = await file(mesh.path, '重拓扑后的网格');
  assert.throws(() => call('read_stage5_review_model', { token: first.token, itemId: item.id }), /源文件内容已变化/);
  await assert.rejects(call('submit_stage5_review', { token: first.token, decision: 'APPROVED' }), /变化/);
  item.artifacts[0] = changes;
  await save(card);
  await assert.rejects(call('show_production_asset_review'), /model.sourceHashes/);
  model.sourceHashes = [changes.sha256, texture.sha256];
  await save(card);
  await assert.rejects(call('show_production_asset_review'), /上一版预览/);
  const latest = glb({ scenes: [{ name: '新模型', nodes: [] }] });
  item.model = { ...await file(model.path, latest), sourceHashes: model.sourceHashes };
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
  const slotPath = directory + '/' + (await readdir(join(repo, directory))).find((name) => /^[a-f0-9]{64}\.json$/.test(name));
  const slot = JSON.parse(await readFile(join(repo, slotPath)));
  assert.match(slot.displayedImageHash, /^[a-f0-9]{64}$/);
  // 模拟只绑定双图清单、未区分实际展示版本的决定。
  delete slot.displayedImageHash;
  await putJson(repo, slotPath, slot);
  assert.equal(call('read_stage5_review').decision, 'PENDING');
  const fresh = await call('show_production_asset_review');
  assert.equal(fresh.decision, 'PENDING');
  assert.notEqual(fresh.reviewVersion, panel.reviewVersion);
  assert.deepEqual(await frozenReview(repo, slot.decisionRef.path), slot.decisionRef);
});

test('V2 同批不同来源不得共用相同 GLB，精确登记的同一原件按摘要去重', () => {
  const mesh = { path: 'a.OBJ', sha256: 'a'.repeat(64) };
  const model = { path: 'preview.glb', sha256: 'b'.repeat(64), sourceHashes: [mesh.sha256] };
  const other = { path: 'c.blend', sha256: 'c'.repeat(64) };
  const card = { kind: 'asset-review', items: [{ model, artifacts: [mesh, mesh] }] };
  assert.deepEqual(Object.keys(collectPreviewSources(card)), [model.sha256]);
  card.items.push({ model: { ...model, sourceHashes: [other.sha256] }, artifacts: [other] });
  assert.throws(() => collectPreviewSources(card), /不同版本/);
});

test('V2 从本轮拆解数据选择修订图，忽略其他状态附件，阻止坐标、底图或摘要错配', async (t) => {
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
  assert.throws(() => call('read_stage5_review_image', args), /变化/);
  await assert.rejects(call('submit_stage5_review', { token: opened.token, decision: 'APPROVED' }), /变化/);
});
