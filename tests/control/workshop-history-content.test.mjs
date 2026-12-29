import { readWorkshopHistory, recordWorkshopHistory } from '../../skills/app-workflow-control/scripts/runtime/workshop-history.mjs';
import { bindReviewQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { freezeReviewContent } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-content.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 直接返回测试归档收到的字节，以便逐项校验媒体内容。 */
function captureBytes(bytes) {
  return bytes;
}

test('项目历史保留原文、选项、原型源码和图表，丢弃令牌、定位和执行模板', async () => {
  const png = syntheticDesignPng('流程图', 56, 56);
  const snapshot = {
    conceptText: '构想', reviewText: '# 业务规则', reviewOverview: '概况', title: '产品方案',
    projectPath: '敏感项目', workItemPath: '敏感工作项', userMessageRef: '敏感消息', token: '敏感口令',
    prototypeHtml: '<main><button>开始</button></main>', reviewBodyHtml: '<b>敏感模板</b>',
    reviewDiagram: { title: '模块关系图', previewData: png.toString('base64'),
      previewRef: { path: '敏感目录' }, sourceRef: { path: '敏感源文件' } },
    options: [{ id: 'free', label: '免费' }], items: [{ id: 'section', title: '章节', children: [
      { title: '子章节', description: '原始说明', descriptionHtml: '敏感模板', session: '敏感会话' },
    ] }],
    globalEntities: [{ title: '存档', children: [{ fieldType: '整数', description: '上次通关编号' }] }],
  };
  const { content, assets } = await freezeReviewContent('', snapshot, captureBytes);
  assert.equal(content.reviewText, snapshot.reviewText);
  assert.equal(content.conceptText, snapshot.conceptText);
  assert.equal(content.prototypeHtml, snapshot.prototypeHtml);
  assert.deepEqual(content.options, snapshot.options);
  assert.deepEqual(content.globalEntities, snapshot.globalEntities);
  assert.equal(content.items[0].children[0].description, '原始说明');
  assert.doesNotMatch(JSON.stringify(content), /敏感|previewData/u);
  assert.deepEqual(assets, [{ id: captureBytes(png), mimeType: 'image/png', title: '模块关系图' }]);
  snapshot.reviewDiagram.previewData = 'invalid';
  const changed = await freezeReviewContent('', snapshot, captureBytes);
  assert.deepEqual(changed.assets, []);
  assert.match(changed.content.unavailable[0], /模块关系图.*无法核验/u);
});

test('选择题按真实答案归档，原稿评分只在材料与决定一致时沿用', async t => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const scope = { projectPath: repo, workItemPath: workPath };
  const input = { workItemPath: workPath, kind: 'concept', version: 'first' };
  const choiceGroups = [{ id: 'q1', title: '路线', multiple: false,
    options: [{ id: 'o1', label: '直达', recommended: true }, { id: 'o2', label: '沿海' }] },
  { id: 'q2', title: '交通', multiple: true, options: [{ id: 'o1', label: '船' }, { id: 'o2', label: '火车' }] }];
  const snapshot = { conceptText: '规划海岸旅行', choiceGroups, decision: 'PENDING' };
  const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }, { groupId: 'q2', optionIds: ['o1', 'o2'] }];
  const approved = { ...snapshot, decision: 'APPROVED', choiceAnswers };
  const criteria = [2, 1, 2, 1, 1].map(score => ({ score, reason: '需要具体路线' }));
  const quality = { items: [{ id: 'trip', label: '旅行构想', rubric: 'concept', criteria }] };
  /** 走公开历史读取入口，确保当前稿和已封存稿都能独立回看。 */
  const read = async recordId => (await readWorkshopHistory({ ...scope, recordId })).record;
  const id = await recordWorkshopHistory(repo, { ...input, snapshot });
  const panel = { ...scope, historyId: id };
  await bindReviewQuality(panel, quality);
  assert.equal(panel.quality.score, 7);
  assert.deepEqual((await read(id)).content, { conceptText: snapshot.conceptText, choiceGroups });
  const submitted = { ...input, snapshot: approved, changes: choiceAnswers };
  assert.equal(await recordWorkshopHistory(repo, submitted), id);
  assert.equal(await recordWorkshopHistory(repo, submitted), id);
  const record = await read(id);
  assert.deepEqual(record.content.choiceGroups, choiceGroups);
  assert.deepEqual(record.content.choiceAnswers, choiceAnswers);
  assert.deepEqual(record.events.map(event => event.changes), [undefined, choiceAnswers]);
  assert.deepEqual(record.quality, panel.quality);
  const inherited = { ...submitted, version: 'second', inheritedVersion: input.version,
    snapshot: { ...approved, inheritedFrom: { path: '敏感来源' } } };
  const second = await read(await recordWorkshopHistory(repo, inherited));
  assert.deepEqual(second.quality, panel.quality);
  assert.deepEqual(second.content.choiceAnswers, choiceAnswers);
  assert.doesNotMatch(JSON.stringify(second), /敏感来源/);
  const changed = [{ groupId: 'q1', optionIds: ['o1'] }, choiceAnswers[1]];
  const third = await read(await recordWorkshopHistory(repo, { ...inherited, version: 'third', inheritedVersion: 'second',
    snapshot: { ...inherited.snapshot, choiceAnswers: changed }, changes: changed }));
  assert.equal(third.quality, undefined);
  assert.deepEqual((await read(id)).content.choiceAnswers, choiceAnswers);
  // 即使上层错误复用了代次，也不能把首稿评分授予换过题目的方案。
  const historyId = await recordWorkshopHistory(repo, { ...input, version: 'fourth', snapshot });
  await bindReviewQuality({ ...scope, historyId }, quality);
  await recordWorkshopHistory(repo, { ...submitted, version: 'fourth', snapshot: { ...approved,
    choiceGroups: [{ ...choiceGroups[0], title: '回程路线' }, choiceGroups[1]] } });
  assert.equal((await read(historyId)).quality, undefined);
});

test('镜头回看分开保存推荐和主次选择，只有所有已选参数未修改时才保留评分', async t => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const scope = { projectPath: repo, workItemPath: workPath };
  const side = { id: 'side', label: '侧面', settings: { 运动: '向右', 显示范围: '六格' }, images: [] };
  const top = { id: 'top', label: '上方', settings: { 显示范围: '九格' }, images: [] };
  const free = { id: 'free', label: '自由', settings: { 显示范围: '全场', 访问密钥: '敏感值', 备注: 'D:/敏感目录' }, images: [] };
  const camera = { recommendedIds: ['top', 'side'], candidates: [side, top, free], specified: '需要观察矿区' };
  const snapshot = { reviewKind: 'game-camera', camera };
  const quality = { items: camera.candidates.map(({ id, label }) => ({ id, label, rubric: 'gameCamera',
    criteria: [1, 2, 2, 2, 2].map(score => ({ score, reason: '核对矿区可见范围' })) })) };
  /** 按实际送审顺序先给候选评分，再提交一次选择并回读这一轮的冻结结果。 */
  async function choose(version, main, extra, approvedCamera = camera) {
    const input = { workItemPath: workPath, kind: 'game-camera', version };
    const historyId = await recordWorkshopHistory(repo, { ...input, snapshot });
    await bindReviewQuality({ ...scope, historyId, camera }, quality);
    const selectionDetails = { settings: main.settings,
      ...(extra.length && { additionalViews: extra.map(({ id, settings }) => ({ id, settings })) }) };
    await recordWorkshopHistory(repo, { ...input, changes: selectionDetails, snapshot: {
      ...snapshot, camera: approvedCamera, decision: 'APPROVED', selectedId: main.id, selectionDetails,
    } });
    return (await readWorkshopHistory({ ...scope, recordId: historyId })).record;
  }
  const single = await choose('single', side, []);
  assert.equal(single.quality.score, 8.5);
  assert.ok(!Object.hasOwn(single.content.selectionDetails, 'additionalViews'));
  const multiple = await choose('multiple', free, [side, top]);
  assert.equal(multiple.selectedId, 'free');
  assert.deepEqual(multiple.content.camera.recommendedIds, ['top', 'side']);
  assert.deepEqual(multiple.content.selectionDetails.additionalViews.map(view => view.id), ['side', 'top']);
  assert.equal(multiple.quality.score, 8.5);
  const switched = await choose('switched', top, [side, free]);
  assert.equal(switched.quality.score, 8.5);
  assert.doesNotMatch(JSON.stringify(switched), /敏感/);
  const changed = await choose('extra-edit', top, [side, { ...free, settings: { ...free.settings, 显示范围: '半场' } }]);
  assert.equal(changed.quality, undefined);
  assert.deepEqual(changed.content.selectionDetails.additionalViews[1], { id: 'free', settings: [{ name: '显示范围', value: '半场' }] });
  assert.deepEqual(changed.events.at(-1).changes, { settings: top.settings,
    additionalViews: [{ id: side.id, settings: side.settings }, { id: free.id, settings: { 显示范围: '半场' } }] });
  assert.doesNotMatch(JSON.stringify(changed), /敏感/);
  const primary = await choose('main-edit', { ...top, settings: { 显示范围: '八格' } }, [side]);
  assert.equal(primary.quality, undefined);
  assert.deepEqual(primary.content.selectionDetails.settings, [{ name: '显示范围', value: '八格' }]);
  assert.equal((await choose('replaced', side, [free], { ...camera, recommendedIds: ['free'] })).quality, undefined);
});

test('实体、V2 草图与 V2 布局保留属性、标记及坐标，任意清单引用无权触发文件读取', async () => {
  const fields = [{ id: 'total', name: '总分', type: '整数', meaning: '当前得分' }];
  const attributes = [{ name: '来源', value: '计分' }, { name: '验收引用', value: { kind: 'flow', id: 'save' } }];
  const snapshot = {
    entities: [{ key: 'record:game', fields, attributes: [...attributes, { name: 'apiToken', value: '敏感字段' }] }],
    designSummary: '关卡结算', sketches: [{ id: 'result', name: '得分', stateId: 'end', state: '结束', viewport: { width: 320, height: 640 },
      regions: [{ label: '返回', x: 0, y: 20, width: 50, height: 15, showLabel: false }] }],
    sketchLabels: [{ number: 1, label: '返回', targets: [{ sketchId: 'result', regionIndex: 0 }] }],
    v3: { canvas: { width: 320, height: 640 }, nodes: [{ id: 'button', parentId: null, pivot: [0.5, 0.5], localScale: [1, 1, 1] }] },
    historyManifest: { items: [{ id: 'fake', image: { path: '敏感路径' } }] },
    items: [{ id: 'fake', title: '未绑定材料', hasImage: true, children: [{ artifacts: [
      { path: '敏感目录/report.md', html: '<p>完成 &amp; 核验</p>' },
    ] }] }],
  };
  const { content, assets } = await freezeReviewContent('', snapshot, captureBytes);
  assert.deepEqual(content.entities, [{ key: 'record:game', fields, attributes }]);
  assert.deepEqual(content.sketches, snapshot.sketches);
  assert.deepEqual(content.sketchLabels, snapshot.sketchLabels);
  assert.deepEqual(content.v3, snapshot.v3);
  assert.deepEqual(content.items[0].children[0].artifacts, [{ description: '完成 & 核验' }]);
  assert.doesNotMatch(JSON.stringify(content), /敏感/u);
  assert.deepEqual(assets, []);
  assert.match(content.unavailable[0], /未绑定材料/u);
});

test('风格卡归档当次预设图集与参考内容，外部链接不保留认证信息', async () => {
  const catalog = new URL('../../skills/app-workflow-control/assets/game-style-presets.json', import.meta.url);
  const { presets } = JSON.parse(await readFile(catalog, 'utf8'));
  const snapshot = { reviewKind: 'global-style', presets, onlineStyles: [{ label: '测试', references: [
    { url: 'https://example.com/ref?token=敏感#敏感' }, { url: 'https://敏感:敏感@example.com/' },
  ] }] };
  const { content, assets } = await freezeReviewContent('', snapshot, captureBytes);
  assert.deepEqual(content.presets, presets);
  assert.equal(content.onlineStyles[0].references[0].url, 'https://example.com/ref');
  assert.doesNotMatch(JSON.stringify(content), /敏感/u);
  assert.deepEqual(assets[0].id, captureBytes(await readFile(new URL('game-style-references.webp', catalog))));
  assert.equal(assets[0].mimeType, 'image/webp');
});

test('应用只归档一项推荐，按原图集行列核对该项身份', async () => {
  const catalog = new URL('../../skills/app-workflow-control/assets/app-style-presets.json', import.meta.url);
  const { presets } = JSON.parse(await readFile(catalog, 'utf8'));
  const item = { ...presets[5], column: 2, row: 1 };
  const snapshot = { reviewKind: 'global-style', presets: [item], recommendedId: item.id,
    presentations: [{ id: 'device-control' }], recommendedPresentationId: 'device-control', presentationReason: '突出时长' };
  const { content, assets } = await freezeReviewContent('', snapshot, captureBytes);
  assert.equal(content.presentationReason, '突出时长');
  assert.deepEqual(assets[0].id, captureBytes(await readFile(new URL('app-style-references.webp', catalog))));
  const invalid = await freezeReviewContent('', { ...snapshot, presets: [{ ...item, column: 0 }] }, captureBytes);
  assert.equal(invalid.assets.length, 0);
  assert.equal(invalid.content.unavailable.length, 1);
});

/** 使用不含外链资源的最小 glTF 容器，验证真实模型读取工具的返回格式。 */
function modelBytes() {
  const data = Buffer.from('{"asset":{"version":"2.0"},"scenes":[{"nodes":[]}]} '.padEnd(52));
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + data.length, 8);
  header.writeUInt32LE(data.length, 12);
  header.write('JSON', 16);
  return Buffer.concat([header, data]);
}

test('V2 仅冻结持有令牌的当轮预览，锁内读取不重入，来源被覆盖后拒绝使用新文件', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE' });
  const saved = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (saved === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = saved;
    await rm(repo, { recursive: true, force: true });
  });
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  work.visual.stage = 'V2';
  await putJson(repo, workPath, work);
  const png = syntheticDesignPng('首次', 56, 56);
  const model = modelBytes();
  const wave = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex');
  const image = await frozenReview(repo, await put(repo, 'review/p.png', png));
  const items = [{ id: 'pic', title: '初稿', image },
    { id: 'shape', title: '立体', model: await frozenReview(repo, await put(repo, 'review/m.glb', model)) },
    { id: 'music', title: '提示', media: await frozenReview(repo, await put(repo, 'review/s.wav', wave)) }];
  const manifestPath = await putJson(repo, 'review/list.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    stage: 'V2', kind: 'asset-review', reviewId: 'batch', title: '资源', mode: 'all', items });
  const card = await callStage5ReviewTool(repo, 'show_production_asset_review', { workItemPath: workPath, manifestPath });
  const frozen = await withWorkLock(repo, workPath, () => freezeReviewContent(repo, card, captureBytes));
  assert.deepEqual(frozen.assets.map(({ id, mimeType }) => [id, mimeType]), [
    [captureBytes(png), 'image/png'], [captureBytes(model), 'model/gltf-binary'], [captureBytes(wave), 'audio/wav'],
  ]);
  assert.ok(!JSON.stringify(frozen).includes(card.token));
  await put(repo, image.path, syntheticDesignPng('第二稿', 56, 56));
  const query = { projectPath: repo, workItemPath: workPath, recordId: card.historyId };
  const archived = (await readWorkshopHistory(query)).record;
  assert.deepEqual(archived.assets.map(asset => asset.mimeType), frozen.assets.map(asset => asset.mimeType));
  assert.equal(archived.workItemId, work.workItemId);
  for (const [index, bytes] of [png, model, wave].entries()) {
    const { dataUrl } = await readWorkshopHistory({ ...query, assetId: archived.assets[index].id });
    assert.equal(dataUrl.split(',')[1], bytes.toString('base64'));
  }
  await assert.rejects(readWorkshopHistory({ ...query, assetId: '0'.repeat(64) }), /不属于/);
  const changed = await freezeReviewContent(repo, card, captureBytes);
  assert.deepEqual(changed.assets.slice(1), frozen.assets.slice(1));
  assert.deepEqual(changed.assets[0].id, syntheticDesignPng('第二稿', 56, 56));
  assert.ok(!JSON.stringify(changed).includes(image.path));
});
