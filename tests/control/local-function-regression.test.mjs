import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadWork, advanceVisual, assertFunctionBaseline, completeUnit, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareWorkRecords, recordWorkResult } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { approvePlan, prepareImplementation, moduleDecision } from './module-phase-fixture.mjs';
import { fixtureRestoration } from './target-fixture.mjs';
import { writeSingleDomainFixture } from './single-domain-fixture.mjs';
import { createFixture, put, putJson, readWork, putVisualReview, reviewRecord, frozenReview, prepareFormalVisualFixture, bindImplementation, submitPassingUnits, bindEvidence } from './controller-fixture.mjs';

/** 通过正式基础工程和 V2 门禁，建立等待 V3 执行的隔离模块。 */
async function prepareRegression(t) {
  const fixture = await createFixture({ id: 'local-regression', type: 'PAGE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  await prepareImplementation(fixture.repo, fixture.workPath);
  return fixture;
}

/** 在 V3 本轮实施包中完成实际校验单元，按需推进到冻结运行证据的 PASSED。 */
async function verifyImplementation(fixture, { additionalVisualEvidence = false, beforePassed } = {}) {
  const { repo, workPath } = fixture;
  let work = await readWork(repo, workPath);
  work.gateStatus.F2 = 'PASS';
  await putJson(repo, workPath, work);
  await transitionWork({ repo, workItem: workPath, to: 'REVIEW', args: {} });
  work = await readWork(repo, workPath);
  const { packPath, units } = await bindImplementation({ repo, work, workPath, stage: 'V3', unitPaths: ['lib/sample.dart', 'lib/visual.dart'] });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  work = await readWork(repo, workPath);
  await submitPassingUnits({ repo, work, workPath, packPath, units });
  for (const unit of units) await completeUnit({ repo, workItem: workPath, resultPath: unit.resultPath });
  work = await readWork(repo, workPath);
  await bindEvidence({ repo, work, workPath, packPath, stage: 'V3' });
  await transitionWork({ repo, workItem: workPath, to: 'VALIDATING', args: {} });
  if (additionalVisualEvidence) {
    // 视觉材料可在验证态补齐，真正冻结发生在本轮所有验收通过时。
    const manifest = await readWork(repo, work.evidenceRef.path);
    const path = await put(repo, `${work.evidenceRoot}/extra-visual.txt`, '后补合成视觉证据');
    manifest.items.push({ category: 'visual-supplement', status: 'PASS', path });
    await putJson(repo, work.evidenceRef.path, manifest);
  }
  if (beforePassed) await beforePassed(work, units);
  await advanceVisual({ repo, workItem: workPath, to: 'V4' });
  const ref = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ repo, workItem: workPath, to: 'PASSED', args: { decision: ref.path } });
  return { work: await readWork(repo, workPath), units };
}

test('V3 通过前可补视觉证据，通过后冻结交付源码、运行结果和原始命令输出', async (t) => {
  const fixture = await prepareRegression(t);
  const { repo, workPath } = fixture;
  const { work, units } = await verifyImplementation(fixture, { additionalVisualEvidence: true,
    async beforePassed(_, [unit]) {
      const result = await readWork(repo, unit.resultPath);
      const path = result.commandOutputs[0].outputFile;
      const original = await readFile(resolve(repo, path), 'utf8');
      await put(repo, path, '');
      await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V4' }), /验收命令.*输出/);
      await put(repo, path, original);
    },
  });
  const runtime = await readWork(repo, work.visual.moduleRuntimeRef.path);
  assert.ok(runtime.evidence.some((ref) => ref.path.endsWith('/extra-visual.txt')));
  const result = await readWork(repo, units[0].resultPath);
  const paths = ['lib/sample.dart', 'lib/visual.dart', units[0].resultPath, result.commandOutputs[0].outputFile];
  for (const path of paths) await t.test(path, async () => {
    const original = await readFile(resolve(repo, path), 'utf8');
    await put(repo, path, '冻结后修改内容');
    try {
      await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} }), /V3 模块验收证据已变化/);
      assert.equal((await readWork(repo, workPath)).globalState, 'PASSED');
    } finally {
      await put(repo, path, original);
    }
  });
  assert.doesNotThrow(() => assertFunctionBaseline(repo, loadWork(repo, workPath)));
});

test('修改 V3 实现后通过返修重新登记执行，沿用已冻结的模块设计', async (t) => {
  const fixture = await prepareRegression(t);
  const { repo, workPath } = fixture;
  const { work: passed } = await verifyImplementation(fixture);
  const previousManifest = await readWork(repo, passed.evidenceRef.path);
  await put(repo, 'lib/sample.dart', 'V3 实现返修后的源码');
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} }), /V3 模块验收证据已变化/);
  await transitionWork({ repo, workItem: workPath, to: 'RETURN', args: { reason: '本轮实现有误', 'affected-scope': 'implementation' } });
  let work = await readWork(repo, workPath);
  assert.equal(work.visual.stage, 'V3');
  assert.deepEqual(work.visual.versionDesignSnapshotRef, passed.visual.versionDesignSnapshotRef);
  assert.deepEqual(work.visual.moduleDesignReviewRef, passed.visual.moduleDesignReviewRef);
  assert.equal(work.visual.moduleRuntimeRef, undefined);
  assert.deepEqual(work.productionGroupsRef, passed.productionGroupsRef);
  await transitionWork({ repo, workItem: workPath, to: 'REVIEW', args: { 'return-resolution': '保留确认稿，重新执行 V3 验收' } });
  work = await readWork(repo, workPath);
  const executionUnits = [{ unitId: 'regression', type: 'PAGE', owner: 'executor', paths: ['lib/sample.dart'], acceptanceCommands: ['node --version'] }];
  const planPath = await putJson(repo, 'docs/v3-repair-plan.json', { executionUnits, systemCoverage: createSystemCoverage(repo, work, executionUnits) });
  await prepareWorkRecords({ repo, workItem: workPath, planPath });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  work = await readWork(repo, workPath);
  const pack = await readWork(repo, work.implementationPackageRef.path);
  assert.notEqual(work.evidenceRoot, passed.evidenceRoot);
  assert.notEqual(work.implementationPackageRef.path, passed.implementationPackageRef.path);
  const execution = spawnSync(process.execPath, ['--version'], { encoding: 'utf8', windowsHide: true });
  assert.equal(execution.status, 0, execution.stderr);
  const outputFile = await put(repo, `${work.evidenceRoot}/regression.log`, execution.stdout);
  // 新一轮证据由记录器归档到当前目录，旧报告仍保留原样。
  const evidence = await Promise.all(previousManifest.items.filter(item => item.category !== 'runtime-capture').map(async ({ category }) => ({
    category, path: await put(repo, `${work.evidenceRoot}/validated-${category}.txt`, '本轮回归证据'),
  })));
  const runtime = await readWork(repo, previousManifest.items.find(item => item.category === 'module-runtime').path);
  // 返修只沿用设计和生产输入。实测节点及画面必须绑定新执行目录，不能复制上一轮运行引用。
  const { visualTarget } = await readWork(repo, work.productionGroupsRef.path);
  const capture = [];
  const restoration = await fixtureRestoration(repo, work, visualTarget, capture);
  assert.notEqual(restoration.visualRestoration.runtimeImageRef.sha256, runtime.visualRestoration.runtimeImageRef.sha256);
  Object.assign(runtime, restoration);
  evidence.push(...capture.map(({ category, path }) => ({ category, path })));
  runtime.observations[0].outputRef = await frozenReview(repo, evidence[0].path);
  await putJson(repo, evidence.find(item => item.category === 'module-runtime').path, runtime);
  const reportPath = await putJson(repo, 'docs/v3-repair-report.json', { files: ['lib/sample.dart'], commandOutputs: [{ commandIndex: 1, exitCode: 0, outputFile }], evidence });
  await recordWorkResult({ repo, workItem: workPath, unitId: 'regression', reportPath });
  await completeUnit({ repo, workItem: workPath, resultPath: pack.executionUnits[0].resultPath });
  work = await readWork(repo, workPath);
  work.gateStatus.F3 = 'PASS';
  await putJson(repo, workPath, work);
  await transitionWork({ repo, workItem: workPath, to: 'VALIDATING', args: {} });
  await advanceVisual({ repo, workItem: workPath, to: 'V4' });
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V4');
  assert.deepEqual(await readWork(repo, passed.evidenceRef.path), previousManifest);
});

test('V3 按冻结方案拒绝遗漏验收命令，单元记录仍须绑定本轮所有权及命令输出', async (t) => {
  const { repo, workPath } = await prepareRegression(t);
  let work = await readWork(repo, workPath);
  work.gateStatus.F2 = 'PASS';
  await putJson(repo, workPath, work);
  await transitionWork({ repo, workItem: workPath, to: 'REVIEW', args: {} });
  work = await readWork(repo, workPath);
  await bindImplementation({ repo, work, workPath, stage: 'V3', commands: ['node --help'] });
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} }), /遗漏 V1 验收项/);
  const { packPath, units } = await bindImplementation({ repo, work, workPath, stage: 'V3' });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  work = await readWork(repo, workPath);
  await submitPassingUnits({ repo, work, workPath, packPath, units });
  const path = units[0].resultPath;
  const result = await readWork(repo, path);
  await put(repo, 'lib/outside.dart', '不属于该单元的源码');
  await putJson(repo, path, { ...result, files: ['lib/outside.dart'] });
  await assert.rejects(completeUnit({ repo, workItem: workPath, resultPath: path }), /越过单元/);
  await putJson(repo, path, { ...result, commandOutputs: [] });
  await assert.rejects(completeUnit({ repo, workItem: workPath, resultPath: path }), /输出必须与声明命令一一对应/);
  await putJson(repo, path, result);
  await completeUnit({ repo, workItem: workPath, resultPath: path });
});

test('已冻结 V1 方案的交付范围变化必须返修 V1', async (t) => {
  const fixture = await createFixture({ id: 'fixed-module-plan', type: 'PAGE' });
  const { repo, workPath } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  await prepareFormalVisualFixture(fixture);
  await approvePlan(repo, workPath);
  const work = await readWork(repo, workPath);
  const plan = await readWork(repo, work.visual.modulePlanRef.path);
  plan.dependencies.push('新的功能依赖');
  await putJson(repo, work.visual.modulePlanRef.path, plan);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V3' }), /V1|内容已变化|摘要/);
  assert.throws(() => assertFunctionBaseline(repo, work), /V1 模块方案内容已变化/);
  assert.deepEqual((await readWork(repo, workPath)).visual.functionBaselineRef, work.visual.functionBaselineRef);
});
