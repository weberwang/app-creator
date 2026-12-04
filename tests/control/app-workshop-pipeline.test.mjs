import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appWorkshopTools, callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { createFixture, frozenReview, put, putJson, readWork } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 经首页工具入口查询实际工作项已登记的阶段输出。 */
function preview(repo, stageId, workItemPath) {
  return callAppWorkshopTool(repo, 'read_app_workshop_stage', { stageId, workItemPath });
}

test('阶段输出预览读取当前项目登记的方案和图片，跳过已失效和越界引用', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'registration' });
  const outside = await mkdtemp(join(tmpdir(), 'workshop-pipeline-outside-'));
  t.after(() => Promise.all([repo, outside].map((path) => rm(path, { recursive: true, force: true }))));
  const work = await readWork(repo, workPath);

  const plan = await put(repo, 'spec/module-plan.md', `报名模块已经登记的文字方案。\n${'文'.repeat(17_000)}`);
  const image = await put(repo, 'visual/registration.png', syntheticDesignPng('stage-preview', 32, 32));
  const imageRef = await frozenReview(repo, image);
  const retired = await put(repo, 'visual/retired.json', '{}');
  await put(outside, 'other.png', syntheticDesignPng('other-project', 32, 32));
  await symlink(outside, join(repo, 'linked-project'), 'junction');
  const review = await putJson(repo, 'visual/v2-review.json', {
    schemaVersion: '1.0', stage: 'V2', purpose: 'target', decision: 'APPROVED',
    workItemId: work.workItemId, objectId: work.visual.objectId,
    userMessageRef: 'test-only://confirmed-design',
    targetRef: imageRef.path, targetSha256: imageRef.sha256, referenceTarget: imageRef,
    approvedTargetRefs: [imageRef, { ...imageRef, path: 'linked-project/other.png' }],
  });
  const unrelated = await putJson(repo, 'visual/unrelated-review.json', {
    schemaVersion: '1.0', workItemId: 'other-work', referenceTarget: imageRef,
  });
  work.visual.modulePlanRef = await frozenReview(repo, plan);
  work.visual.stage = 'V2';
  work.visual.moduleDesignRef = await frozenReview(repo, retired);
  work.visual.reviews.V2 = await frozenReview(repo, review);
  work.visual.reviews.V3Decomposition = await frozenReview(repo, unrelated);
  work.visual.targets = [null];
  work.invalidatedRefs = [{ path: retired, state: 'V2' }];
  await putJson(repo, workPath, work);
  const before = await readFile(join(repo, workPath));

  const result = await preview(repo, 'scene-production', workPath);
  assert.equal(result.stageId, 'scene-production');
  assert.ok(result.outputs.some((entry) => entry.path === plan && entry.kind === 'text'
    && entry.text.includes('报名模块已经登记') && entry.truncated));
  const imagePreviews = result.outputs.filter((entry) => entry.path === image);
  assert.equal(imagePreviews.length, 1);
  assert.equal(imagePreviews[0].kind, 'image');
  assert.match(imagePreviews[0].imageData, /^data:image\/png;base64,/);
  assert.ok(!result.outputs.some(({ path }) => path === retired || path === unrelated || path.startsWith('linked-project/')));
  assert.deepEqual((await preview(repo, 'requirements-scope', workPath)).outputs, []);
  assert.deepEqual(await readFile(join(repo, workPath)), before);
  assert.equal(appWorkshopTools.find(({ name }) => name === 'read_app_workshop_stage').annotations.readOnlyHint, true);
});

test('同一个游戏项目推进后，阶段一仍可预览已冻结的立项输出', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT', stack: 'threejs', id: 'game-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  const concept = await put(repo, 'spec/concept.md', '城市运送构想。\n');
  const stageRecord = await putJson(repo, 'spec/stage1.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId,
    stack: work.stack, stage: 1, conceptRef: await frozenReview(repo, concept),
  });
  work.stageId = 'requirements-scope';
  work.gameStageRefs = { 1: await frozenReview(repo, stageRecord) };
  await putJson(repo, workPath, work);

  const result = await preview(repo, 'commercial-initiation', workPath);
  assert.ok(result.outputs.some((entry) => entry.path === concept && entry.text.includes('城市运送构想')));
  const overview = () => callAppWorkshopTool(repo, 'read_app_workshop', { workItemPath: workPath });
  assert.equal((await overview()).stages[0].status, 'completed');
  await put(repo, stageRecord, '{}');
  assert.equal((await overview()).stages[0].status, 'pending');
  assert.deepEqual((await preview(repo, 'commercial-initiation', workPath)).outputs, []);
});

test('基础工程和整体验收只在对应的阶段节点展示登记产物', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', id: 'foundation-preview' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const foundation = await readWork(repo, workPath);
  const template = await put(repo, 'spec/baseline.md', '已冻结的视觉方向。');
  const frozen = await putJson(repo, 'spec/foundation-visual.json', {
    schemaVersion: '1.0', projectId: foundation.projectId, stack: foundation.stack,
    foundationWorkItemPath: workPath, baselines: [{ route: 'figma-app', ref: await frozenReview(repo, template) }],
  });
  foundation.foundationVisualRef = await frozenReview(repo, frozen);
  await putJson(repo, workPath, foundation);

  const integrationPath = '.workflow-control/work-items/final.json';
  const integration = {
    ...foundation, workItemId: 'final', workItemType: 'INTEGRATION', foundationVisualRef: undefined,
    stageId: 'global-integration-validation', objective: '整体验收', integrationPurpose: 'final',
  };
  const report = await putJson(repo, 'spec/final-validation.json', {
    schemaVersion: '1.0', workItemId: 'final', result: '最终验收记录',
  });
  integration.integrationEvidenceRef = await frozenReview(repo, report);
  await putJson(repo, integrationPath, integration);

  const baseline = await preview(repo, 'foundation-engineering', workPath);
  assert.ok(baseline.outputs.some(({ path }) => path === template));
  assert.ok(!baseline.outputs.some(({ path }) => path === report));
  const final = await preview(repo, 'global-integration-validation', integrationPath);
  assert.ok(final.outputs.some(({ path, text }) => path === report && text.includes('最终验收记录')));
  assert.ok(!final.outputs.some(({ path }) => path === template));
});
