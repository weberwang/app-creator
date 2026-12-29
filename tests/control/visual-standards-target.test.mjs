import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { visualWorkshopTargets } from '../../skills/app-workflow-control/scripts/runtime/target-workshop.mjs';
import { readWorkshopImageRequest, recordWorkshopImage, requestWorkshopImage } from '../../skills/app-workflow-control/scripts/runtime/workshop-image-generation.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { approvePlan } from './module-phase-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { reviewTarget, safeArea, targetBrief, targetStep, viewport } from './target-fixture.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { visualStandardsFor } from '../../skills/app-workflow-control/scripts/runtime/visual-standards.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 模拟真实精调返修，检查新稿与原始任务的身份，不分析图像内容。 */
test('V2.1 采用本地调整 PNG，复用原任务和简报，重新确认才对后续生效', async t => {
  const fixture = await createFixture({ type: 'PAGE', designImageMethod: 'host-tool' });
  const { repo, workPath: workItem } = fixture;
  const before = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (before === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = before;
    await rm(repo, { recursive: true, force: true });
  });
  await prepareFormalVisualFixture(fixture);
  await approvePlan(repo, workItem);
  const context = { repo, workItem };
  const master = await targetBrief(context);
  const initial = await targetStep(context, 'master', master);
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', {
    workItemPath: workItem, manifestPath: initial.reviewManifestRef.path,
  });
  const saved = await callStage5ReviewTool(repo, 'save_stage5_visual_tuning', {
    token: card.token, itemId: 'master', scope: 'module',
    recipe: globalThis.WorkshopVisualTunerCore.normalize({ params: { contrast: -18 } }),
  });
  await reviewTarget(context, initial, '请使用本地调整记录 ' + saved.ref.path);
  const revised = await targetStep(context, 'master', { ...master, imageRef: saved.imageRef, tuningRef: saved.ref });
  assert.equal(visualStandardsFor(repo, loadWork(repo, workItem)), undefined);
  const manifest = await readWork(repo, revised.reviewManifestRef.path);
  assert.deepEqual(manifest.briefRef, master.briefRef);
  assert.deepEqual(await readFile(join(repo, manifest.items[0].image.path)), await readFile(join(repo, saved.imageRef.path)));
  const confirmed = await reviewTarget(context, revised);
  const [applied] = visualStandardsFor(repo, loadWork(repo, workItem));
  assert.deepEqual(applied.decisionRef, confirmed.decisionRef);
  assert.deepEqual(await readFile(join(repo, applied.imageRef.path)), await readFile(join(repo, saved.imageRef.path)));
  assert.match(applied.summary, /对比.*-18/);
  // 同一工作项换简报后，不能借用先前的批准身份。
  const { verifyTuningReference } = await import('../../skills/app-workflow-control/scripts/runtime/visual-tuning.mjs');
  assert.throws(() => verifyTuningReference(repo, loadWork(repo, workItem), manifest.items[0],
    { ...manifest, briefRef: saved.imageRef }), /上游设计版本已变化/);
});

/** 用独立合成件核对设定、主稿及差异稿的引用关系，不做图像内容判断。 */
test('已批控件规范随简报交接，主稿与差异稿分别向实际使用它的素材传递对象级设置', async t => {
  const context = await createFixture({ type: 'PAGE', designImageMethod: 'host-tool' });
  const { repo, workPath: workItem } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const binding = { repo, workItem };
  const { plan, planPath } = await prepareFormalVisualFixture(context);
  plan.artDirection = [{ assetId: 'panel', category: 'ui', usage: '确认面板' }];
  plan.entries.push({ ...plan.entries.find(row => row.kind === 'state'), id: 'busy', description: '正在处理' });
  const original = await readWork(repo, workItem);
  original.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, planPath, withModuleRules(plan)));
  await putJson(repo, workItem, original);
  await approvePlan(repo, workItem);
  const work = loadWork(repo, workItem);
  /** 对每次交稿生成独立的文件身份。 */
  const image = async name => frozenReview(repo, await put(repo, 'art/' + name + '.png', syntheticDesignPng(name, 320, 480)));
  const panel = await image('panel');
  const card = { schemaVersion: '1.0', stage: 'V2', kind: 'module-art-design', reviewId: 'module-art-design',
    workItemId: work.workItemId, mode: 'all', title: '面板设定', modulePlanRef: work.visual.modulePlanRef,
    globalVisualBaselineRef: work.globalVisualBaselineRef, items: [{ id: 'panel', title: '面板', description: '窗口样式',
      image: panel, visualSettings: [{ kind: 'controls', scope: 'module', values: { corners: 12, line: 2 } }] }] };
  const path = await putJson(repo, work.evidenceRoot + '/panel.json', card);
  const approved = await reviewTarget(binding, { reviewManifestRef: { path } });
  const spec = { mode: 'new', scope: 'page', stateId: 'ready', viewport, safeArea,
    composition: '完整页面', constraints: '窗口居中' };
  await assert.rejects(targetStep(binding, 'brief', { ...spec, visualStandards: [] }), /visualStandards/);
  const issued = await targetStep(binding, 'brief', spec);
  const brief = await readWork(repo, issued.briefRef.path);
  assert.deepEqual(issued.visualStandards, brief.visualStandards);
  assert.equal(brief.visualStandards.length, 1);
  const [standard] = brief.visualStandards;
  assert.deepEqual(standard.decisionRef, approved.decisionRef);
  assert.deepEqual(standard.values, { corners: 12, line: 2 });
  const scope = { stageId: 'scene-production', visualStage: 'V2', workItemPath: workItem };
  const { requestId } = await requestWorkshopImage(repo, { ...scope, targetId: 'visual:master:' + issued.requestId, revision: 0 });
  const { target, promptInstructions } = readWorkshopImageRequest(repo, { ...scope, requestId });
  assert.deepEqual(target.visualStandards, brief.visualStandards);
  assert.match(promptInstructions, /不重复调色/);
  for (const ref of [standard.artRef, standard.technicalRef, standard.decisionRef]) assert.ok(target.sources.some(row => row.path === ref.path));
  const copy = await put(repo, 'art/' + requestId + '.png', syntheticDesignPng('panel', 320, 480));
  await assert.rejects(recordWorkshopImage(repo, { ...scope, requestId, path: copy, status: 'completed' }), /视觉规范/);
  const master = { kind: 'visual-master', briefRef: issued.briefRef, requestId: issued.requestId, stateId: spec.stateId,
    workItemId: work.workItemId, objectId: work.visual.objectId, method: brief.method, artReferences: brief.artReferences,
    measurements: { source: 'annotation', regions: [spec.stateId, 'busy'].map(stateId =>
      ({ id: 'panel', stateId, role: 'asset', bounds: safeArea })) },
    prompt: '合成面板', imageRef: await image('master'), visualCategory: 'composition',
    visualSettings: [{ kind: 'controls', scope: 'object', values: { spacing: 18 } }],
    variants: [{ stateId: 'busy', difference: '展示进度', imageRef: await image('busy'), visualCategory: 'ui',
      visualSettings: [{ kind: 'controls', scope: 'object', values: { spacing: 24 } }] }] };
  await assert.rejects(targetStep(binding, 'master', { ...master, visualStandards: [] }), /visualStandards/);
  const ready = await targetStep(binding, 'master', master);
  const manifest = await readWork(repo, ready.reviewManifestRef.path);
  for (const [index, row] of [master, ...master.variants].entries()) {
    assert.deepEqual(manifest.items[index].visualSettings, row.visualSettings);
    assert.equal(manifest.items[index].visualCategory, row.visualCategory);
  }
  await reviewTarget(binding, ready);
  // 单一素材以差异稿为区域依据，不能带入只对主稿生效的间距设置。
  const layout = await targetStep(binding, 'layout', {
    components: [{ id: 'panel', name: '窗口', groupId: 'main', role: 'asset', artTarget: '面板', stateIds: ['ready', 'busy'],
      elementIds: ['open'], referenceStateId: 'busy', bounds: safeArea,
      production: { method: 'direct-image-generation', ...viewport, transparent: true, material: '木质', lighting: '柔光', state: '处理进度' } }],
    decisions: [{ id: 'panel', parentId: null, axisAlignment: { horizontal: 'center', vertical: 'center' }, zOrder: 0,
      clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '在安全区内居中' }],
  });
  assert.deepEqual(layout.visualStandards.map(row => row.itemId).sort(), ['master', 'panel', 'variant-1']);
  const current = loadWork(repo, workItem);
  const [asset] = visualWorkshopTargets(repo, current, { formalImageMethod: 'direct-image-generation' });
  assert.deepEqual(asset.visualStandards.map(row => row.itemId).sort(), ['panel', 'variant-1']);
  assert.deepEqual((await readWork(repo, issued.briefRef.path)).visualStandards, [standard]);
  await put(repo, standard.technicalRef.path, '');
  assert.throws(() => visualWorkshopTargets(repo, current, {}), /技术方案/);
});
