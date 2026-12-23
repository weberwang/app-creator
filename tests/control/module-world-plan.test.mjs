import { approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
/** 真实控制器生命周期使用合成空间和人工记录，不执行引擎或声称人工验收。 */
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import test from 'node:test';
import { advanceVisual, initializeWork, inspect, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { putJson, readWork } from './controller-fixture.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { bindReviewQuality, qualityAction, takeWorkshopQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { validateProductionData } from '../../skills/app-workflow-control/scripts/runtime/module-production.mjs';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createWorld3DFixture } from './world3d-fixture.mjs';
import { finishWorldFoundation } from './module-world-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { attachWorldModuleDesign, prepareWorld3DStage, prepareWorld3DValidation, runWorld3DEngineering } from './world3d-completed-fixture.mjs';

test('原生三维场景逐阶段拦截环境缺项，V4 只收本轮截图，评分与审阅决定分离', async t => {
  const context = await prepareWorld3DStage(t, 'V3');
  const { repo, workPath, fixture: f, work } = context;
  const plan = f.read(work.visual.modulePlanRef);
  const data = f.read(work.productionGroupsRef);
  delete data.environmentPlan;
  assert.throws(() => validateProductionData(repo, work, plan, data), /environmentPlan/);
  const current = await prepareWorld3DValidation(context, 'V3');
  const evidence = f.read(current.evidenceRef);
  const runtime = evidence.items.find(item => item.category === 'module-runtime');
  const report = f.read(runtime);
  /** 实际推进前故意去掉环境输出，避免只验证独立函数。 */
  const advance = () => advanceVisual({ repo, workItem: workPath, to: 'V4' });
  f.write(runtime.path, { ...report, environmentRef: undefined });
  await assert.rejects(advance(), /environmentRef/);
  f.write(runtime.path, report);
  const capture = evidence.items.find(row => ['runtime-capture', 'world-capture'].includes(row.category));
  const original = readFileSync(join(repo, capture.path));
  f.write(capture.path, '错误的文本附件');
  await assert.rejects(advance(), /审阅图片/);
  f.write(capture.path, original);
  await advance();
  const accepted = await readWork(repo, workPath);
  const evidenceRef = f.identity(accepted.evidenceRef.path);
  const item = { id: 'scene', title: '三维入口', artifacts: [evidenceRef] };
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V4', mode: 'all', title: '正式场景',
    kind: 'runtime-acceptance', reviewId: 'world', evidenceRef, productionGroupsRef: work.productionGroupsRef, items: [item] };
  const old = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (old === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = old;
  });
  /** 用真实送审入口检查图片和版本，使用隔离项目中的合成图片。 */
  const show = () => callStage5ReviewTool(repo, 'show_stage5_review', {
    workItemPath: workPath, manifestPath: f.write('reviews/environment.json', manifest).path,
  });
  await assert.rejects(async () => show(), /代表机位截图/);
  item.image = f.identity(capture.path);
  const quality = { items: [{ id: 'main', rubric: 'fidelity', label: '还原',
    criteria: Array.from({ length: 5 }, () => ({ score: 1, reason: '合成记录' })) }] };
  const request = { projectPath: repo, workItemPath: workPath, review: 'stage5_review', quality };
  const full = Array.from({ length: 64 }, (_, index) => ({ ...quality.items[0], id: 'obj' + index }));
  assert.throws(() => takeWorkshopQuality({ ...request, quality: { items: full } }), /maxItems/);
  const { input } = takeWorkshopQuality(request);
  const panel = await show();
  assert.match(panel.items[0].description, /三维环境验收.*14 毫秒.*阴影接地/);
  await bindReviewQuality(panel, input);
  const environment = panel.quality.items.find(row => row.rubric === 'world3dEnvironment');
  assert.equal(environment.score, null);
  const criteria = environment.criteria.map(({ label, ...rest }) => rest);
  criteria[6] = { method: 'measured', score: 2, reason: '合成档位达标', evidence: report.environmentRef.path };
  await bindReviewQuality(panel, { items: [{ id: environment.id, label: environment.label, rubric: environment.rubric, criteria }] });
  const session = { snapshot: panel, scope: { token: panel.token } };
  const ratings = Array.from({ length: 6 }, (_, index) => ({ index, score: 1, reason: '模拟人工测试' }));
  await qualityAction(session, { token: panel.token, action: 'rate', key: panel.qualityKey, id: environment.id, ratings });
  assert.equal(panel.quality.items[1].score, 5.75);
  const update = await qualityAction(session, { token: panel.token, action: 'optimize', key: panel.qualityKey,
    target: 9, ids: [environment.id] });
  assert.match(update.structuredContent.message, /world3dEnvironment.*阴影与接地/);
  const reopened = await show();
  await bindReviewQuality(reopened);
  assert.equal(reopened.quality.items[1].score, 5.75);
  assert.equal(reopened.decision, 'PENDING');
});

test('低风险三维模块沿用全局方向与 V1 空间方案，V2 无需灰模但须交接关卡装配', async (t) => {
  const f = createWorld3DFixture(t, { spatialRisk: 'low' });
  const { repo, context } = f;
  const direction = f.write('spec/global-direction.md', '仅供测试的全局方向\n');
  const selection = f.write('reviews/global-selection.json', { schemaVersion: '1.0', projectId: context.projectId,
    stack: context.stack, objectId: 'baseline', stage: 'BASELINE', purpose: 'visual-baseline', decision: 'APPROVED',
    userMessageRef: 'test-only://global', subjectRef: direction });
  const baseline = f.write('spec/global-baseline.json', { schemaVersion: '1.0', designRoute: 'world-3d',
    baselineId: 'baseline', projectId: context.projectId, stack: context.stack, visualResearchRef: visualResearchFixture(repo, context.projectId, context.stack), directionRef: direction, selectionReviewRef: selection });
  const foundation = await finishWorldFoundation(f, baseline);
  const initialized = await initializeWork({ repo, args: { id: context.workItemId, stack: context.stack, type: 'SCENE',
    objective: '验证三维模块设计阶段', 'project-id': context.projectId, 'object-id': context.objectId, 'design-route': 'world-3d' } });
  const workPath = initialized.metadata.workItemPath;
  let work = await readWork(repo, workPath);
  const plan = withModuleRules({ schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, dependencies: [],
    levelAssembly: { scope: 'assembly', assemblySource: 'editor', entryPath: 'src/game/level.ts',
      representativeLevelId: 'first-level', parts: [{ partId: 'walkway', kind: 'reusable', purpose: '可通行区域', constraints: '保持路径与碰撞' }] },
    entries: ['function', 'state', 'step'].map((kind) => ({ kind, id: `${kind}-one`, description: `测试 ${kind}`,
      acceptance: '满足方案', requirementId: 'world-requirement', command: 'node --version' })) });
  const planRef = f.write('spec/module-plan.json', plan);
  work.foundationVisualRef = foundation.visual;
  work.globalVisualBaselineRef = baseline;
  work.visual.modulePlanRef = planRef;
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  const { spatialSpecRef } = f.contract;
  work.visual.candidateId = context.candidateId;
  work.visual.domainEvidenceRef = f.work.visual.domainEvidenceRef;
  await putJson(repo, workPath, work);
  await approvePlan(repo, workPath);
  work = await readWork(repo, workPath);
  assert.equal(work.visual.stage, 'V2');
  assert.equal(work.evidenceRef, null);
  assert.equal(work.implementationPackageRef, null);

  // 即便已提供世界机位稿，仍须交接 V1 确定的关卡装配关系。
  attachWorldModuleDesign(f, work);
  await putJson(repo, workPath, work);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V3' }), /装配/);
  f.write('src/game/level.ts', '关卡入口');
  f.write('assets/walkway.glb', '测试关卡资源');
  work.visual.levelAssemblyRef = f.write('spec/level.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, modulePlanRef: planRef,
    bindings: [{ partId: 'walkway', assetId: 'walkway-art', source: 'produce', resourcePath: 'assets/walkway.glb', consumerPath: 'src/game/level.ts' }],
    placements: [{ placementId: 'left', partId: 'walkway' }],
  });
  await putJson(repo, workPath, work);
  const current = await prepareImplementation(repo, workPath);
  assert.equal(current.visual.stage, 'V3');
  assert.ok(current.visual.levelAssemblySnapshotRef.sha256);
});

test('三维原生场景沿用 V1 空间规格，分组实施到 V4 无需额外模型审阅或第二份运行报告', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity', spatialRisk: 'low' });
  const context = await prepareWorld3DStage(t, 'V2', { fixture });
  const { repo, workPath, work } = context;
  const binding = { repo, workItem: workPath };
  // 新规格即使文件和摘要都有效，也不能替换已批准的空间范围。
  const original = work.visual.domainEvidenceRef;
  const envelope = fixture.read(original);
  const spec = fixture.read(envelope.spatialSpecRef);
  const spatialSpecRef = fixture.write('spec/wider-world.json', { ...spec, playerScale: [1, 2, 1] });
  work.visual.domainEvidenceRef = fixture.write('spec/other-world.json', { ...envelope, spatialSpecRef });
  await putJson(repo, workPath, work);
  await assert.rejects(prepareImplementation(repo, workPath), /空间依据.*spatialSpecRef.*V1/);
  work.visual.domainEvidenceRef = original;
  await putJson(repo, workPath, work);

  // 原生场景只复用 V1 空间依据，提交生产分组不能绕过世界稿。
  await assert.rejects(prepareImplementation(repo, workPath), /模块设计稿清单|世界机位设计稿/);
  attachWorldModuleDesign(fixture, work);
  await putJson(repo, workPath, work);
  const handoff = await prepareImplementation(repo, workPath);
  assert.equal(handoff.visual.stage, 'V3');
  assert.deepEqual(handoff.visual.domainEvidenceRef, original);
  assert.equal(handoff.visual.modelBaselineRef, undefined);
  const accepted = await runWorld3DEngineering(context, 'V3');
  assert.equal(accepted.visual.stage, 'V4');
  assert.ok(accepted.moduleRunRef.sha256);
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  assert.equal(inspect(binding).status, 'PASS');
  // 通用运行证据仍按真实文件冻结，省去专项模型报告不能放松验收。
  const runtime = fixture.read(accepted.evidenceRef).items.find(item => item.category === 'module-runtime');
  fixture.write(runtime.path, {});
  assert.equal(inspect(binding).status, 'BLOCKED');
});
