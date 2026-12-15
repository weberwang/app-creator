import { approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
/** 真实控制器生命周期使用合成空间和人工记录，不执行引擎或声称人工验收。 */
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import test from 'node:test';
import { advanceVisual, initializeWork, inspect, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { putJson, readWork } from './controller-fixture.mjs';
import { createWorld3DFixture } from './world3d-fixture.mjs';
import { finishWorldFoundation } from './module-world-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { prepareWorld3DStage, runWorld3DEngineering } from './world3d-completed-fixture.mjs';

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

  // 无需灰模和逐张审图，但不能漏掉 V1 确定的关卡装配关系。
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
