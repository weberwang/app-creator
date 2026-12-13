/** 真实控制器生命周期使用合成空间和人工记录，不执行引擎或声称人工验收。 */
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import test from 'node:test';
import { advanceVisual, initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { putJson, readWork } from './controller-fixture.mjs';
import { createWorld3DFixture } from './world3d-fixture.mjs';
import { finishWorldFoundation } from './module-world-fixture.mjs';
import { moduleDesignItems, withModuleRules } from './module-rules-fixture.mjs';

test('低风险三维模块可从 V1 直达正式设计，V2 无需灰模但仍须确认空间和方向', async (t) => {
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
  await advanceVisual({ repo, workItem: workPath, to: 'V2' });
  work = await readWork(repo, workPath);
  assert.equal(work.visual.stage, 'V2');
  assert.equal(work.evidenceRef, null);
  assert.equal(work.implementationPackageRef, null);

  const review = f.write('reviews/module-space-review.json', { ...context, kind: 'world-3d-design-review',
    rounds: 1, status: 'COMPLETE', basisRefs: [spatialSpecRef], issues: [] });
  const spaceApproval = f.write('reviews/module-space-approval.json', { ...context, stage: 'V2', purpose: 'space-baseline',
    decision: 'APPROVED', userMessageRef: 'test-only://space', subjectRef: spatialSpecRef, basisRefs: [review] });
  const directionApproval = f.write('reviews/module-direction-approval.json', { ...context, stage: 'V2', purpose: 'visual-direction',
    decision: 'APPROVED', userMessageRef: 'test-only://direction', subjectRef: direction, basisRefs: [spaceApproval] });
  work.visual.candidateId = context.candidateId;
  work.visual.domainEvidenceRef = f.write('spec/module-world-v2.json', { ...context, designRoute: 'world-3d', stage: 'V2',
    scopeIds: f.scopeIds, spatialSpecRef, reviewRef: review, spaceApprovalRef: spaceApproval,
    directionRef: direction, directionApprovalRef: directionApproval, functionBaselineRef: work.visual.functionBaselineRef });
  const stateDesign = f.write('spec/state-design.md', '合成状态的构图与反馈描述\n');
  const stepDesign = f.write('spec/step-design.md', '合成步骤的空间与时序描述\n');
  const design = f.write('spec/module-design.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    modulePlanRef: planRef, baselineRef: baseline, entries: moduleDesignItems(plan).map((entry) => ({
      ...entry, targetRef: entry.kind === 'step' ? spatialSpecRef : direction,
      designRef: entry.kind === 'step' ? stepDesign : stateDesign,
    })) });
  work.visual.moduleDesignRef = design;
  work.visual.moduleDesignReviewRef = f.write('reviews/module-design-confirm.json', { schemaVersion: '1.0',
    workItemId: work.workItemId, stage: 'V2', decision: 'approved', userMessageRef: 'test-only://design', subjectRef: design });
  assert.equal(f.read(work.visual.domainEvidenceRef).blockoutRunRef, undefined);
  work.visual.hud = { scopeIds: ['late-hud'] };
  await putJson(repo, workPath, work);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V3' }), /HUD.*存在.*V1/);
  delete work.visual.hud;
  const contract = f.read(work.visual.domainEvidenceRef);
  // 直接制作也要绑定 V1 的空间规格，不能在 V2 添加未经确认的灰模作为新依据。
  const extra = f.write('spec/late-blockout.ts', '// 合成临时灰模\n');
  work.visual.domainEvidenceRef = f.write('spec/module-world-late-blockout.json', { ...contract, blockoutRef: extra });
  await putJson(repo, workPath, work);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V3' }), /blockoutRef|灰模|空间依据/);
  const { spaceApprovalRef, ...withoutSpaceApproval } = contract;
  work.visual.domainEvidenceRef = f.write('spec/module-world-no-space-confirmation.json', withoutSpaceApproval);
  await putJson(repo, workPath, work);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V3' }), /spaceApprovalRef|空间确认/);
  const unapproved = f.write('reviews/unapproved-direction.json', { ...context, stage: 'V2', purpose: 'visual-direction',
    decision: 'REJECTED', userMessageRef: 'test-only://rejected', subjectRef: direction, basisRefs: [spaceApproval] });
  work.visual.domainEvidenceRef = f.write('spec/module-world-rejected.json', { ...contract, directionApprovalRef: unapproved });
  await putJson(repo, workPath, work);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V3' }), /确认|批准|APPROVED/);
  work.visual.domainEvidenceRef = f.identity('spec/module-world-v2.json');
  await putJson(repo, workPath, work);
  await advanceVisual({ repo, workItem: workPath, to: 'V3' });
  work = await readWork(repo, workPath);
  assert.equal(work.visual.stage, 'V3');
  assert.ok(work.visual.versionDesignSnapshotRef?.sha256);
});
