import { moduleDecision, approvePlan, prepareImplementation } from './module-phase-fixture.mjs';
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { advanceVisual, checkProtectedAction, completeUnit, initializeWork, inspect, inspectFunctionSource } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertOwnedPath, loadProfile, pathMatch } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { transitionWork, inferReturnState } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { reassessWork } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { WorkflowError } from '../../skills/app-workflow-control/scripts/runtime/io.mjs';
import { validateFeatureDependencies } from '../../skills/app-workflow-control/scripts/runtime/feature-dependencies.mjs';
import { minimalPng, validManifest } from '../../skills/cocos-game-asset-integration/scripts/visual-manifest-test-fixtures.mjs';
import { fixtureLayoutDocument } from '../../skills/cocos-domain-contracts/scripts/v2-layout-source-test-fixtures.mjs';
import { reuseVisualReviews } from '../../skills/app-workflow-control/scripts/runtime/visual-reuse.mjs';
import { writeSingleDomainFixture } from './single-domain-fixture.mjs';
import { attachFigmaBaselineFixture } from './figma-app-fixture.mjs';
import { collectIntegrationSystemSources } from '../../skills/app-workflow-control/scripts/runtime/integration-system-sources.mjs';
import { coverageMappings } from './integration-coverage-fixture.mjs';
import { moduleDesignItems } from './module-rules-fixture.mjs';

import { confirmDisplayPlanFixture, createFixture, put, readWork, putJson, createQualityChecks, reviewRecord, putVisualReview, frozenReview, bindImplementation, submitPassingUnits, bindEvidence, runEngineeringStage, readyForRelease, approveRelease, prepareFormalVisualFixture } from './controller-fixture.mjs';

const cliPath = resolve('skills/app-workflow-control/scripts/workflow-control.mjs');
const qualityDimensions = ['themeFit', 'audienceFit', 'taskReadability', 'viewingComfort', 'artCompletion'];

test('V1 方案完整且基础视觉就绪后进入 V2，方案变更阻断后续推进', async (t) => {
  const fixture = await createFixture({ id: 'function-first', type: 'PAGE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'REVIEW';
  work.gateStatus.F0 = 'PASS';
  work.gateStatus.F1 = 'PASS';
  work.gateStatus.F2 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);

  await assert.rejects(advanceVisual({ repo: fixture.repo, workItem: fixture.workPath, to: 'V2' }), /基础视觉冻结清单/);
  const prepared = await prepareFormalVisualFixture(fixture);
  await approvePlan(fixture.repo, fixture.workPath);
  work = await readWork(fixture.repo, fixture.workPath);
  assert.equal(work.visual.stage, 'V2');
  assert.deepEqual(work.globalVisualBaselineRef, prepared.baselineRef);
  assert.ok(work.visual.functionBaselineRef.sha256);
  const snapshot = JSON.parse(await readFile(resolve(fixture.repo, work.visual.functionBaselineRef.path), 'utf8'));
  assert.equal(snapshot.mode, 'module-plan');
  assert.equal(inspect({ repo: fixture.repo, workItem: fixture.workPath }).status, 'PASS');
  work.action = { actionId: 'module-design', effects: ['external-write'], target: 'figma:file123', approval: {
    workItemId: work.workItemId, stack: work.stack, stageId: work.stageId, actionId: 'module-design',
    effects: ['external-write'], target: 'figma:file123', userMessageRef: 'test://figma-approval',
  } };
  work.gateStatus.F2 = work.gateStatus.F4 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  assert.equal(checkProtectedAction({ repo: fixture.repo, workItem: fixture.workPath, actionId: 'module-design', effect: 'external-write', target: 'figma:file123' }).status, 'PASS');
  assert.throws(() => checkProtectedAction({ repo: fixture.repo, workItem: fixture.workPath, actionId: 'module-design', effect: 'external-write', target: 'figma:other' }), /不匹配/);
  await put(fixture.repo, prepared.planPath, '被改写的模块方案');
  assert.equal(inspect({ repo: fixture.repo, workItem: fixture.workPath }).status, 'BLOCKED');
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RETURN', args: { reason: '功能范围发生变化', 'affected-scope': 'function' } });
  const returned = await readWork(fixture.repo, fixture.workPath);
  assert.equal(returned.visual.stage, 'V1');
  assert.equal(returned.visual.functionBaselineRef, undefined);
  assert.equal(returned.modulePlanDecisionRef, undefined);
  assert.equal(returned.visual.modulePlanRef, undefined);
  assert.ok(returned.invalidatedRefs.some((ref) => ref.path === work.visual.functionBaselineRef.path));
});

test('早期功能集成不等待场景视觉完成', async (t) => {
  const fixture = await createFixture({ id: 'feature-integration', type: 'INTEGRATION' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readWork(fixture.repo, fixture.workPath);
  assert.equal(work.integrationPurpose, 'feature');
  assert.equal(work.stageId, 'cross-module-integration');
  work.globalState = 'REVIEW';
  work.gateStatus.F0 = work.gateStatus.F1 = work.gateStatus.F2 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  work = await runEngineeringStage(fixture, 'V3');
  assert.equal(work.globalState, 'PASSED');
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'COMPLETE', args: {} });

});

test('跨对象功能来源必须严格通过并绑定真实行为证据', async (t) => {
  const fixture = await createFixture({ id: 'purchase-module', type: 'MODULE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let source = await prepareImplementation(fixture.repo, fixture.workPath);
  source.globalState = 'REVIEW';
  source.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' };
  await putJson(fixture.repo, fixture.workPath, source);
  source = await runEngineeringStage(fixture, 'V3');
  const casePath = `${source.evidenceRoot}/purchase.json`;
  await putJson(fixture.repo, casePath, { schemaVersion: '1.0', workItemId: source.workItemId, projectId: source.projectId, stack: source.stack, caseId: 'purchase', status: 'PASS', objectIds: ['shop'] });
  const manifest = JSON.parse(await readFile(resolve(fixture.repo, source.evidenceRef.path), 'utf8'));
  manifest.items.push({ category: 'feature-case', status: 'PASS', path: casePath });
  await putJson(fixture.repo, source.evidenceRef.path, manifest);
  await advanceVisual({ repo: fixture.repo, workItem: fixture.workPath, to: 'V4' });
  const accepted = await moduleDecision(fixture.repo, fixture.workPath, 'V4');
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PASSED', args: { decision: accepted.path } });
  source = await readWork(fixture.repo, fixture.workPath);
  const initialized = await initializeWork({ repo: fixture.repo, args: { id: 'shop', stack: 'flutter', type: 'PAGE', objective: '商店', 'object-id': 'shop' } });
  const target = await readWork(fixture.repo, initialized.metadata.workItemPath);
  target.visual.functionDependencies = [{ workItemRef: { path: fixture.workPath }, caseId: 'purchase', evidenceRef: await frozenReview(fixture.repo, casePath) }];
  const verify = () => validateFeatureDependencies(fixture.repo, target, inspectFunctionSource);
  assert.equal(verify()[0].caseId, 'purchase');
  target.visual.functionDependencies[0].evidenceRef.sha256 = 'f'.repeat(64);
  assert.throws(verify, /摘要|变化/);
  target.visual.functionDependencies[0].evidenceRef = await frozenReview(fixture.repo, casePath);
  source.globalState = 'RETURN';
  await putJson(fixture.repo, fixture.workPath, source);
  assert.throws(verify, /尚未通过/);
});
test('视觉复用不能绕过当前工作项的 V1 方案确认', async (t) => {
  const fixture = await createFixture({ id: 'reuse-target', type: 'PAGE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const source = await initializeWork({ repo: fixture.repo, args: { id: 'reuse-source', stack: 'flutter', type: 'PAGE', objective: '复用来源', 'object-id': 'reuse-target' } });
  await assert.rejects(reuseVisualReviews({ repo: fixture.repo, workItem: fixture.workPath, sourceWorkItem: source.metadata.workItemPath, impact: 'implementation', reason: '检查不能跳过功能阶段' }), /先完成 V1/);
});

test('旧阶段含义未标记时拒绝误读，SCENE 的 V1 可没有视觉目标', async (t) => {
  const fixture = await createFixture({ id: 'scene-no-target', stack: 'cocos', type: 'SCENE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readWork(fixture.repo, fixture.workPath);
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);

  const current = await readWork(fixture.repo, fixture.workPath);
  assert.deepEqual(current.visual.targets, []);
  delete current.visual.stageModel;
  await putJson(fixture.repo, fixture.workPath, current);
  assert.throws(() => inspect({ repo: fixture.repo, workItem: fixture.workPath }), /旧工作项不能按新阶段解释/);
});

test('方案驱动的模块拒绝旧功能基线重绑并要求回到 V1', async (t) => {
  const fixture = await createFixture({ id: 'refresh-page', type: 'PAGE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'REVIEW';
  work.gateStatus.F0 = work.gateStatus.F1 = work.gateStatus.F2 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  await prepareFormalVisualFixture(fixture);
  await approvePlan(fixture.repo, fixture.workPath);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RETURN', args: { reason: '功能方案发生变化', 'affected-scope': 'function' } });
  const returned = await readWork(fixture.repo, fixture.workPath);
  assert.equal(returned.visual.stage, 'V1');
  assert.equal(returned.visual.functionBaselineRef, undefined);
});
test('五栈可初始化工作项；check 严格识别 F0 阻断且不写工作项', async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const before = await readFile(resolve(fixture.repo, fixture.workPath));
  const check = inspect({ repo: fixture.repo, workItem: fixture.workPath, check: true });
  assert.equal(check.status, 'BLOCKED');
  assert.ok(check.blocking.some((reason) => reason.includes('F0')));
  assert.deepEqual(await readFile(resolve(fixture.repo, fixture.workPath)), before);
});

test('项目授权路径可以超出技术栈默认根；禁止路径与跨单元文件仍会阻断', async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readWork(fixture.repo, fixture.workPath);
  work.allowedPaths = ['lib', 'shared-assets'];
  work.forbiddenPaths = ['shared-assets/private/**'];
  const profile = loadProfile(fixture.repo, 'flutter');
  assert.equal(assertOwnedPath(fixture.repo, work, profile, 'shared-assets/animation/source.json'), 'shared-assets/animation/source.json');
  assert.throws(() => assertOwnedPath(fixture.repo, work, profile, 'shared-assets/private/key.json'), { code: 'FORBIDDEN_PATH' });
  assert.equal(pathMatch('.git/config', '**/.git/**'), true);
  assert.equal(pathMatch('assets/source.png', '**/*.png'), true);
  const { packPath, units } = await bindImplementation({
    repo: fixture.repo, work, workPath: fixture.workPath, stage: 'V1',
    unitPaths: ['shared-assets/a.json', 'shared-assets/b.json'],
  });
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BASELINE', args: { } }).catch(() => {});
  work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'REVIEW';
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' };
  await putJson(fixture.repo, fixture.workPath, work);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'IMPLEMENTING', args: {} });
  work = await readWork(fixture.repo, fixture.workPath);
  await submitPassingUnits({ repo: fixture.repo, work, workPath: fixture.workPath, packPath, units, declaredPaths: [['shared-assets/b.json']] });
  await assert.rejects(
    completeUnit({ repo: fixture.repo, workItem: fixture.workPath, resultPath: units[0].resultPath }),
    /越过单元 unit-1 的文件所有权/,
  );
  const state = JSON.parse(await readFile(resolve(fixture.repo, work.evidenceRoot, 'execution-state.json'), 'utf8'));
  assert.equal(state.units[0].status, 'PENDING');
});

test('拒绝错栈、跳级和假 PASS 执行结果', async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'REVIEW';
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' };
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PASSED', args: {} }), /不合法状态迁移/);
  const pack = await bindImplementation({ repo: fixture.repo, work, workPath: fixture.workPath, stage: 'V1' });
  const badPack = JSON.parse(await readFile(resolve(fixture.repo, pack.packPath), 'utf8'));
  badPack.stack = 'unity';
  await putJson(fixture.repo, pack.packPath, badPack);
  await assert.rejects(transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'IMPLEMENTING', args: {} }), /技术栈错绑/);
});

test('RETURN 可记录未决拷问阻断，但恢复仍要解决拷问', async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const grillingPath = '.workflow-control/grilling/open.json';
  await putJson(fixture.repo, grillingPath, { schemaVersion: '1.0', workItemId: 'sample', status: 'OPEN', decisions: [{ question: '范围?', impact: '返工', options: ['甲', '乙'], recommendation: '甲' }] });
  let work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'PROPOSAL';
  work.gateStatus.F0 = 'PASS';
  work.gateStatus.F1 = 'PASS';
  work.grillingRef = { path: grillingPath };
  await putJson(fixture.repo, fixture.workPath, work);
  const returned = await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RETURN', args: { reason: '发现上游范围矛盾', 'affected-scope': 'stage:foundation-engineering' } });
  assert.ok(returned.stage.endsWith('/RETURN'));
  assert.equal(returned.metadata.returnState, 'PROPOSAL');
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PROPOSAL', args: { 'return-resolution': '已处理' } }),
    /未决拷问/,
  );
  const remainsReturned = await readWork(fixture.repo, fixture.workPath);
  assert.equal(remainsReturned.globalState, 'RETURN');
  assert.throws(() => inferReturnState('stage:not-a-stage', 'release'), { name: 'WorkflowError' });
});

test('需求 RETURN 清除旧门并要求重新确认 F0、F1', async (t) => {
  const fixture = await createFixture({ id: 'requirements-return' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'REVIEW';
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'PASS', F4: 'PASS' };
  await putJson(fixture.repo, fixture.workPath, work);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RETURN', args: { reason: '需求边界发生变化', 'affected-scope': 'requirements' } });
  work = await readWork(fixture.repo, fixture.workPath);
  assert.deepEqual(work.gateStatus, { F0: 'NOT_RUN', F1: 'NOT_RUN', F2: 'NOT_RUN', F3: 'NOT_RUN', F4: 'NOT_RUN' });
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BASELINE', args: { 'return-resolution': '补充需求证据' } }),
    /缺少已通过的质量门：F0/,
  );
  const specPath = await putJson(fixture.repo, 'docs/scope-review.json', {
    gateAssessments: { F0: { status: 'PASS', reason: '核对新需求范围与授权边界' } },
  });
  await reassessWork({ repo: fixture.repo, workItem: fixture.workPath, specPath });
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BASELINE', args: { 'return-resolution': '重新确认需求事实' } });
  const check = inspect({ repo: fixture.repo, workItem: fixture.workPath, check: true });
  assert.equal(check.status, 'BLOCKED');
  assert.ok(check.blocking.some((reason) => reason.includes('F1')));
});

test('全局基线 RETURN 后不能重绑旧选择记录', async (t) => {
  const fixture = await createFixture({ id: 'baseline-return', type: 'PAGE', objective: '更新全局视觉基线' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'REVIEW';
  await putJson(fixture.repo, 'reviews/global-baseline.json', { scope: 'synthetic' }); work.globalVisualBaselineRef = await frozenReview(fixture.repo, 'reviews/global-baseline.json');
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'PASS', F4: 'PASS' };
  await putJson(fixture.repo, fixture.workPath, work);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RETURN', args: { reason: '视觉基线变更', 'affected-scope': 'stage:global-baseline' } });
  const returned = await readWork(fixture.repo, fixture.workPath);
  assert.equal(returned.globalVisualBaselineRef, null);
  assert.equal(returned.visual.stage, 'V1');
  returned.globalVisualBaselineRef = await frozenReview(fixture.repo, 'reviews/global-baseline.json');
  await putJson(fixture.repo, fixture.workPath, returned);
  assert.throws(() => inspect({ repo: fixture.repo, workItem: fixture.workPath }), /globalVisualBaselineRef 重新绑定了 RETURN 已作废引用/);
});

test('RETURN 和 BLOCKED 期间不能推进视觉阶段', async (t) => {
  const fixture = await createFixture({ id: 'blocked-visual-stage', type: 'PAGE', objective: '验证视觉阶段恢复边界' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readWork(fixture.repo, fixture.workPath);
  work.visual.stage = 'V3';
  work.globalState = 'BLOCKED';
  work.blockedRecord = { reason: '等待解决', returnState: 'REVIEW', resolvedAt: null };
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(advanceVisual({ repo: fixture.repo, workItem: fixture.workPath, to: 'V4' }), /不能推进模块阶段|相邻推进/);
  work.globalState = 'RETURN';
  work.blockedRecord = null;
  work.returnRecord = { reason: '等待解决', affectedScope: 'visual:V3', returnState: 'REVIEW', resolvedAt: null, invalidatedRefs: [], evidenceRoot: work.evidenceRoot };
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(advanceVisual({ repo: fixture.repo, workItem: fixture.workPath, to: 'V4' }), /不能推进模块阶段|相邻推进/);
});

test('BLOCKED 只能恢复原状态；IMPLEMENTING 恢复保留并重验现有执行批次', async (t) => {
  const intake = await createFixture({ id: 'blocked-intake' });
  t.after(() => rm(intake.repo, { recursive: true, force: true }));
  await transitionWork({ repo: intake.repo, workItem: intake.workPath, to: 'BLOCKED', args: { reason: '等待澄清' } });
  await assert.rejects(
    transitionWork({ repo: intake.repo, workItem: intake.workPath, to: 'BASELINE', args: { 'return-resolution': '任意跳级' } }),
    /恢复入口由 affected-scope 推导/,
  );
  const restoredIntake = await transitionWork({ repo: intake.repo, workItem: intake.workPath, to: 'INTAKE', args: { 'return-resolution': '补充调查' } });
  assert.ok(restoredIntake.stage.endsWith('/INTAKE'));

  const implementation = await createFixture({ id: 'blocked-implementation' });
  t.after(() => rm(implementation.repo, { recursive: true, force: true }));
  let work = await readWork(implementation.repo, implementation.workPath);
  work.globalState = 'REVIEW';
  work.gateStatus = { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' };
  await putJson(implementation.repo, implementation.workPath, work);
  const { packPath, units } = await bindImplementation({ repo: implementation.repo, work, workPath: implementation.workPath, stage: 'base' });
  await transitionWork({ repo: implementation.repo, workItem: implementation.workPath, to: 'IMPLEMENTING', args: {} });
  work = await readWork(implementation.repo, implementation.workPath);
  await submitPassingUnits({ repo: implementation.repo, work, workPath: implementation.workPath, packPath, units });
  await completeUnit({ repo: implementation.repo, workItem: implementation.workPath, resultPath: units[0].resultPath });
  const executionPath = `${work.evidenceRoot}/execution-state.json`;
  const before = await readFile(resolve(implementation.repo, ...executionPath.split('/')));
  await transitionWork({ repo: implementation.repo, workItem: implementation.workPath, to: 'BLOCKED', args: { reason: '等待人工处理' } });
  const restoredImplementation = await transitionWork({ repo: implementation.repo, workItem: implementation.workPath, to: 'IMPLEMENTING', args: { 'return-resolution': '阻断已处理' } });
  assert.ok(restoredImplementation.stage.endsWith('/IMPLEMENTING'));
  assert.deepEqual(await readFile(resolve(implementation.repo, ...executionPath.split('/'))), before);
});

test('SCENE 从目标数组开始，不允许未规划目标或使用单目标字段推进', async (t) => {
  const fixture = await createFixture({ id: 'scene-targets', stack: 'cocos', type: 'SCENE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readWork(fixture.repo, fixture.workPath);
  assert.deepEqual(work.visual.targets, []);
  assert.equal(work.visual.reviews, undefined);
  work.visual.candidateId = 'single-old-target';
  await putJson(fixture.repo, fixture.workPath, work);
  assert.throws(() => inspect({ repo: fixture.repo, workItem: fixture.workPath }), /禁止使用单目标/);
});

test('RELEASE 在 F4 未运行时可进入批准等待态，但未批准不得进入 RELEASING', async (t) => {
  const fixture = await createFixture({ id: 'release-no-approval', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readyForRelease(fixture);
  assert.equal(work.globalState, 'RELEASE_APPROVAL_REQUIRED');
  assert.equal(work.gateStatus.F4, 'NOT_RUN');
  const check = inspect({ repo: fixture.repo, workItem: fixture.workPath, check: true });
  assert.equal(check.status, 'BLOCKED');
  assert.ok(check.blocking.some((reason) => reason.includes('精确用户批准')));
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} }),
    { code: 'APPROVAL_REQUIRED' },
  );
});

test('预先登记外部动作可完成本地准备，执行前按具体动作只读核对批准', async (t) => {
  const fixture = await createFixture({ id: 'external-preparation' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readWork(fixture.repo, fixture.workPath);
  work.action = { actionId: 'export-report', effects: ['external-write', 'upload'], target: 'remote-report' };
  work.gateStatus.F0 = 'PASS';
  work.gateStatus.F1 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BASELINE', args: {} });
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PROPOSAL', args: {} });
  work = await runEngineeringStage(fixture, 'external-preparation');
  assert.equal(work.globalState, 'PASSED');
  const action = { repo: fixture.repo, workItem: fixture.workPath, actionId: 'export-report', effect: 'external-write', target: 'remote-report' };
  assert.throws(() => checkProtectedAction(action), { code: 'APPROVAL_REQUIRED' });
  await assert.rejects(transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'COMPLETE', args: {} }), { code: 'APPROVAL_REQUIRED' });
  work.action.approval = { workItemId: work.workItemId, stack: work.stack, stageId: work.stageId,
    actionId: work.action.actionId, effects: ['external-write', 'upload'], target: work.action.target, userMessageRef: 'chat://approval' };
  await putJson(fixture.repo, fixture.workPath, work);
  assert.throws(() => checkProtectedAction(action), { code: 'GATE_BLOCKED' });
  work.gateStatus.F4 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  const before = await readFile(resolve(fixture.repo, fixture.workPath));
  assert.equal(checkProtectedAction(action).status, 'PASS');
  assert.equal(checkProtectedAction({ ...action, effect: 'upload' }).status, 'PASS');
  assert.throws(() => checkProtectedAction({ ...action, target: 'other-target' }), { code: 'ACTION_MISMATCH' });
  assert.throws(() => checkProtectedAction({ ...action, actionId: 'other-action' }), { code: 'ACTION_MISMATCH' });
  assert.throws(() => checkProtectedAction({ ...action, effect: 'device' }), { code: 'ACTION_MISMATCH' });
  assert.throws(() => checkProtectedAction({ ...action, effect: 'local-write' }), { code: 'ACTION_MISMATCH' });
  assert.deepEqual(await readFile(resolve(fixture.repo, fixture.workPath)), before);
  const cli = spawnSync(process.execPath, [cliPath, 'check-action', '--repo', fixture.repo, '--work-item', fixture.workPath,
    '--action-id', action.actionId, '--effect', action.effect, '--target', action.target], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).changed, false);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BLOCKED', args: { reason: '需要处理阻断' } });
  assert.throws(() => checkProtectedAction(action), { code: 'ACTION_NOT_READY' });
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PASSED', args: { 'return-resolution': '阻断已处理' } });
  work = await readWork(fixture.repo, fixture.workPath);
  work.action.approval.effects = ['external-write'];
  await putJson(fixture.repo, fixture.workPath, work);
  assert.throws(() => checkProtectedAction(action), { code: 'APPROVAL_REQUIRED' });
});

test('审批后改变发布目标会拒绝进入 RELEASING', async (t) => {
  const fixture = await createFixture({ id: 'release-target-change', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readyForRelease(fixture);
  approveRelease(work);
  work.action.target = 'different-store';
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} }),
    { code: 'APPROVAL_REQUIRED' },
  );
});

test('审批后增加受保护动作会拒绝进入 RELEASING', async (t) => {
  const fixture = await createFixture({ id: 'release-effect-change', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readyForRelease(fixture);
  approveRelease(work);
  work.action.effects.push('upload');
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} }),
    { code: 'APPROVAL_REQUIRED' },
  );
});

test('publish 即使有精确批准，F4 未通过也不能进入 RELEASING', async (t) => {
  const fixture = await createFixture({ id: 'release-no-f4', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readyForRelease(fixture);
  approveRelease(work);
  work.gateStatus.F4 = 'NOT_RUN';
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} }),
    { code: 'GATE_BLOCKED' },
  );
});

test('发布批准后仍须在进入 RELEASING 与执行前重验 F3 和工程证据', async (t) => {
  const fixture = await createFixture({ id: 'release-stale-preparation', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readyForRelease(fixture);
  approveRelease(work);
  work.gateStatus.F3 = 'NOT_RUN';
  await putJson(fixture.repo, fixture.workPath, work);
  await assert.rejects(transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} }), { code: 'GATE_BLOCKED' });

  work.gateStatus.F3 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  const manifest = JSON.parse(await readFile(resolve(fixture.repo, work.evidenceRef.path), 'utf8'));
  const evidencePath = manifest.items[0].path;
  const evidenceAbsolute = resolve(fixture.repo, evidencePath);
  const original = await readFile(evidenceAbsolute);
  await rm(evidenceAbsolute);
  await assert.rejects(transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} }), { code: 'NOT_FOUND' });
  await writeFile(evidenceAbsolute, original);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} });

  work = await readWork(fixture.repo, fixture.workPath);
  const action = { repo: fixture.repo, workItem: fixture.workPath, actionId: work.action.actionId, effect: 'publish', target: work.action.target };
  work.gateStatus.F3 = 'NOT_RUN';
  await putJson(fixture.repo, fixture.workPath, work);
  assert.throws(() => checkProtectedAction(action), { code: 'GATE_BLOCKED' });
  work.gateStatus.F3 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, work);
  await rm(evidenceAbsolute);
  assert.throws(() => checkProtectedAction(action), { code: 'NOT_FOUND' });
  await writeFile(evidenceAbsolute, original);
  assert.equal(checkProtectedAction(action).status, 'PASS');
});

test('合成发布材料验证 RELEASING 绑定和 COMPLETE 结果门，不代表实际发布', async (t) => {
  const fixture = await createFixture({ id: 'release-approved', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  let work = await readyForRelease(fixture);
  approveRelease(work);
  await putJson(fixture.repo, fixture.workPath, work);
  const releasing = await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: {} });
  assert.ok(releasing.stage.endsWith('/RELEASING'));
  const check = inspect({ repo: fixture.repo, workItem: fixture.workPath, check: true });
  assert.equal(check.status, 'BLOCKED');
  assert.ok(check.blocking.some((reason) => reason.includes('release-result')));
  await assert.rejects(
    transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'COMPLETE', args: {} }),
    { code: 'RELEASE_RESULT_REQUIRED' },
  );

  work = await readWork(fixture.repo, fixture.workPath);
  // 投递后的真实回执可能在暂停期间才到达。恢复只应读回原结果，不能重复发起同一个动作。
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BLOCKED', args: { reason: '正在核实原平台回执' } });
  const evidencePath = await put(fixture.repo, `${work.evidenceRoot}/release-proof.txt`, '模拟外部发布回执内容\n');
  const resultPath = `${work.evidenceRoot}/release-result.json`;
  await putJson(fixture.repo, resultPath, {
    schemaVersion: '1.0', status: 'PASS', workItemId: work.workItemId, stack: work.stack,
    stageId: work.stageId, actionId: work.action.actionId, target: work.action.target,
    userMessageRef: work.action.approval.userMessageRef, releaseIdentifier: 'release-2026.10.26', evidencePath,
  });
  const manifest = JSON.parse(await readFile(resolve(fixture.repo, ...work.evidenceRef.path.split('/')), 'utf8'));
  manifest.items.push({ category: 'release-result', status: 'PASS', path: resultPath });
  await putJson(fixture.repo, work.evidenceRef.path, manifest);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'RELEASING', args: { 'return-resolution': '原回执已核实' } });
  assert.throws(() => checkProtectedAction({ repo: fixture.repo, workItem: fixture.workPath,
    actionId: work.action.actionId, effect: 'publish', target: work.action.target }), /已有发布结果.*不得重复/);
  const complete = await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'COMPLETE', args: {} });
  assert.ok(complete.stage.endsWith('/COMPLETE'));
});

test('RELEASING 可以转 BLOCKED 并再次加载工作项', async (t) => {
  const fixture = await createFixture({ id: 'blocked-releasing', type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const work = await readWork(fixture.repo, fixture.workPath);
  work.globalState = 'RELEASING';
  work.action = { actionId: 'store-release', effects: ['publish'], target: 'production-store' };
  await putJson(fixture.repo, fixture.workPath, work);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'BLOCKED', args: { reason: '外部发布流程暂停' } });
  const blocked = await readWork(fixture.repo, fixture.workPath);
  assert.equal(blocked.globalState, 'BLOCKED');
  assert.equal(blocked.blockedRecord.returnState, 'RELEASING');
});
