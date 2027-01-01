import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { inspectExecution } from '../../skills/app-workflow-control/scripts/runtime/execution-state.mjs';
import { prepareWorkRecords, recordWorkResult } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { advanceVisual, assessChange, completeUnit, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { bindEvidence, createFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';

/** 基础工程实际交付和阶段 5 计划中的承接文件。 */
const original = 'lib/foundation.dart';
const replacement = 'lib/module.dart';

/** 通过正式视觉基线、V1 审阅和 V2 生产建立可登记实施包的阶段 5 页面。 */
async function fixture(t) {
  const { repo, workPath: workItem } = await createFixture({ id: 'feature', type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await prepareImplementation(repo, workItem);
  work.gateStatus.F2 = 'PASS';
  await putJson(repo, workItem, work);
  await transitionWork({ repo, workItem, to: 'REVIEW', args: {} });
  const { foundationWorkItemPath } = await readWork(repo, work.foundationVisualRef.path);
  const source = loadWork(repo, foundationWorkItemPath);
  const unit = { unitId: 'main', type: 'PAGE', owner: 'fixture', acceptanceCommands: ['node --version'] };
  const systemCoverage = createSystemCoverage(repo, work, [unit]);
  /** 让实施包由计划正式生成，在首次启动时采集删除前基线。 */
  async function start(changes) {
    if (changes) unit.foundationChanges = changes;
    const planPath = await putJson(repo, 'docs/plan.json', { executionUnits: [unit], systemCoverage });
    await prepareWorkRecords({ repo, workItem, planPath });
    await transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} });
    return loadWork(repo, workItem);
  }
  /** 原始输出和结果分别保存，允许在同一路径提交修正后的报告。 */
  async function record(files, deletedFiles, outputFile) {
    const reportPath = await putJson(repo, 'docs/report.json', {
      files, deletedFiles, commandOutputs: [{ commandIndex: 1, exitCode: 0, outputFile }], evidence: [],
    });
    return recordWorkResult({ repo, workItem, unitId: 'main', reportPath });
  }
  return { repo, workItem, source, unit, systemCoverage, start, record };
}

test('仅当前活动批次可先采集、登记再核验更名，完成后持续核对接管和冻结证据', async (t) => {
  const { repo, workItem, source, start, record } = await fixture(t);
  const change = { path: original, replacement, reason: '正式模块接管临时页面实现' };
  const work = await start([change]);
  const statePath = `${work.evidenceRoot}/execution-state.json`;
  const state = await readWork(repo, statePath);
  assert.deepEqual(state.executionPlan.units[0].foundationChanges, [change]);
  await rename(join(repo, original), join(repo, replacement));
  assert.throws(() => verifyFoundation(repo, source), /交付文件不存在/);
  assert.throws(() => inspectExecution(repo, source, { historical: true }), /交付文件不存在/);
  const outputFile = `${work.evidenceRoot}/capture.json`;
  const capture = spawnSync(process.execPath, [resolve('skills/app-workflow-control/scripts/capture-command.mjs'),
    '--repo', repo, '--work-item', workItem, '--unit', 'main', '--index', '1', '--output', outputFile],
  { encoding: 'utf8', windowsHide: true });
  assert.equal(capture.status, 0, capture.stderr);
  const result = await record(undefined, undefined, outputFile);
  const resultPath = result.metadata.resultPath;
  const actual = await readWork(repo, resultPath);
  assert.ok(actual.files.includes(replacement));
  assert.ok(actual.deletedFiles.includes(original));
  assert.ok(!actual.unattributedFiles?.some(path => [original, replacement].includes(path)));
  assert.throws(() => verifyFoundation(repo, source), /交付文件不存在/);
  await completeUnit({ repo, workItem, resultPath });
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  const done = await readWork(repo, statePath);
  await putJson(repo, statePath, { ...done, deletionBaselines: {} });
  assert.throws(() => verifyFoundation(repo, source), /删除操作缺少/);
  await putJson(repo, statePath, done);
  const reported = await readWork(repo, resultPath);
  await putJson(repo, resultPath, { ...reported, deletedFiles: [] });
  assert.throws(() => verifyFoundation(repo, source), /deletedFiles/);
  await putJson(repo, resultPath, reported);
  const current = await readWork(repo, workItem);
  await putJson(repo, workItem, { ...current, projectId: 'other' });
  assert.throws(() => verifyFoundation(repo, source), /交付文件不存在/);
  await putJson(repo, workItem, { ...current, productProjectRef: { path: 'other.json' } });
  assert.throws(() => verifyFoundation(repo, source), /交付文件不存在/);
  await putJson(repo, workItem, current);
  await bindEvidence({ repo, work: current, workPath: workItem, packPath: current.implementationPackageRef.path, stage: 'V3' });
  await transitionWork({ repo, workItem, to: 'VALIDATING', args: {} });
  await advanceVisual({ repo, workItem, to: 'V4' });
  const decision = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: decision.path } });
  await transitionWork({ repo, workItem, to: 'COMPLETE', args: {} });
  await put(repo, replacement, '后续模块继续演进实现');
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await rm(join(repo, replacement));
  assert.throws(() => verifyFoundation(repo, source), /替代交付/);
  await put(repo, replacement);
  await rm(join(repo, outputFile));
  assert.throws(() => verifyFoundation(repo, source), /验收命令真实输出/);
});

test('工作项有目录权限仍不能擅自删除基础文件，启动后补写实施包也无效', async (t) => {
  const { repo, source, start, record } = await fixture(t);
  const work = await start();
  await rename(join(repo, original), join(repo, replacement));
  const output = await put(repo, `${work.evidenceRoot}/log.txt`);
  await assert.rejects(record([replacement], [original], output), /交付文件不存在/);
  const pack = await readWork(repo, work.implementationPackageRef.path);
  pack.executionUnits[0].foundationChanges = [{ path: original, replacement, reason: '事后补写' }];
  await putJson(repo, work.implementationPackageRef.path, pack);
  assert.throws(() => verifyFoundation(repo, source), /冻结计划/);
});

test('明确移除须引用本单元冻结依据，路径精确且不能借用控制记录', async (t) => {
  const { repo, workItem, source, systemCoverage, start, record, unit } = await fixture(t);
  const change = { path: original, replacement: null, reason: '已确认需求删除临时示例页' };
  await assert.rejects(start([change]), /removalRef/);
  await assert.rejects(start([{ ...change, path: 'lib/*' }]), /精确/);
  unit.paths = [original];
  await assert.rejects(start([{ ...change, replacement: '.workflow-control/replacement.json' }]), /allowedPaths|精确|forbiddenPaths|控制记录/);
  const work = await start([{ ...change, removalRef: systemCoverage.requirementsRef }]);
  await rm(join(repo, original));
  const output = await put(repo, `${work.evidenceRoot}/remove.txt`);
  const result = await record([], [original], output);
  await completeUnit({ repo, workItem, resultPath: result.metadata.resultPath });
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await put(repo, systemCoverage.requirementsRef.path, '补充已确认的临时示例页移除依据');
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await rm(join(repo, systemCoverage.requirementsRef.path));
  assert.throws(() => verifyFoundation(repo, source), /不存在|移除依据/);
});

test('V4 局部返修后仍可追踪已通过的更名，核对当前输出和接管快照', async (t) => {
  const { repo, workItem, source, start, record } = await fixture(t);
  const work = await start([{ path: original, replacement, reason: '首页接管临时实现' }]);
  await rename(join(repo, original), join(repo, replacement));
  const output = await put(repo, `${work.evidenceRoot}/result.txt`, '初次运行记录');
  const { metadata } = await record([replacement], [original], output);
  await completeUnit({ repo, workItem, resultPath: metadata.resultPath });
  const current = await readWork(repo, workItem);
  await bindEvidence({ repo, work: current, workPath: workItem, packPath: current.implementationPackageRef.path, stage: 'V3' });
  await transitionWork({ repo, workItem, to: 'VALIDATING', args: {} });
  await advanceVisual({ repo, workItem, to: 'V4' });
  const change = { scope: 'implementation', reason: '纠正首页逻辑，保持已确认的布局', groupIds: ['main'] };
  const spec = await putJson(repo, 'change.json', change);
  const { impact } = assessChange({ repo, workItem, spec }).metadata;
  change.assessment = { basisVersion: impact.basisVersion, display: {
    adjust: [], verify: ['layout', 'size', 'position', 'input', 'adaptation', 'appearance'], reason: '复验现有布局和交互',
  } };
  await putJson(repo, spec, change);
  await reviseModule({ repo, workItem, spec });
  const revised = loadWork(repo, workItem);
  assert.equal(revised.implementationPackageRef, null);
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await put(repo, output, '补充上轮运行记录');
  assert.doesNotThrow(() => verifyFoundation(repo, source));
  await rm(join(repo, output));
  assert.throws(() => verifyFoundation(repo, source), /历史接管证据|验收命令真实输出/);
  await put(repo, output, '初次运行记录');
  const event = revised.transitionHistory.find((entry) => entry.foundationChangeRef);
  await put(repo, event.foundationChangeRef.path, '{}');
  assert.throws(() => verifyFoundation(repo, source), /接管快照/);
});
