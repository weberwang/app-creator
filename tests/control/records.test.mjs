import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { loadProfile } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { assessChange, completeUnit, initializeWork, inspect, inspectWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { prepareWorkRecords, recordWorkResult } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { validateEvidence } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { prepareImplementation } from './module-phase-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { putFoundationDataFixture } from './controller-fixture.mjs';

/** 创建独立临时项目并准备可冻结的工作项。 */
async function createFixture({ id = 'records-sample', type = 'FOUNDATION', state = 'REVIEW', stack = 'flutter', prepareVisual } = {}) {
  const repo = await mkdtemp(resolve(tmpdir(), 'app-workflow-records-'));
  const initialized = await initializeWork({
    repo,
    args: { id, stack, type, ...(type === 'SCENE' && { 'design-route': 'game-ui' }), objective: '验证自动生成计划与执行记录', ...(type === 'DISPLAY_LAYER' ? { 'host-id': 'home', 'layer-type': 'modal' } : {}) },
  });
  const workPath = initialized.metadata.workItemPath;
  if (prepareVisual) await prepareVisual(repo, workPath, await readJson(repo, workPath));
  const work = ['SCENE','PAGE','DISPLAY_LAYER'].includes(type)
    ? await prepareImplementation(repo, workPath) : await readJson(repo, workPath);
  if (type === 'FOUNDATION') await putFoundationDataFixture(repo, work);
  work.globalState = state;
  work.gateStatus.F0 = 'PASS';
  work.gateStatus.F1 = 'PASS';
  work.gateStatus.F2 = 'PASS';
  await putJson(repo, workPath, work);
  return { repo, workPath };
}

/** 读取临时项目中的 JSON 文件。 */
async function readJson(repo, path) {
  return JSON.parse(await readFile(resolve(repo, ...path.split('/')), 'utf8'));
}

/** 在临时项目内写入普通文件并创建父目录。 */
async function put(repo, path, content = '用于测试的非空文件\n') {
  const absolute = resolve(repo, ...path.split('/'));
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content, 'utf8');
  return path;
}

/** 将 JSON 记录写入临时项目并保留固定缩进。 */
async function putJson(repo, path, value) {
  return put(repo, path, `${JSON.stringify(value, null, 2)}\n`);
}

/** 生成最小计划单元，调用者可覆盖路径和批次字段。 */
function unit(unitId, overrides = {}) {
  return {
    unitId,
    owner: 'main-agent',
    paths: [`lib/${unitId}.dart`],
    acceptanceCommands: ['node --version'],
    ...overrides,
  };
}

/** 写入计划并调用 records API，返回新冻结的工作项。 */
async function prepare(fixture, executionUnits, extra = {}) {
  const planPath = 'docs/work-plan.json';
  await putPlan(fixture, planPath, executionUnits, extra);
  const result = await prepareWorkRecords({ repo: fixture.repo, workItem: fixture.workPath, planPath });
  return { result, planPath, work: await loadWork(fixture.repo, fixture.workPath) };
}

/** 显式为测试计划绑定合成需求与设计，以保留各用例原有校验目标。 */
async function putPlan(fixture, path, executionUnits, extra = {}) {
  const work = await readJson(fixture.repo, fixture.workPath);
  await putJson(fixture.repo, path, { executionUnits, systemCoverage: createSystemCoverage(fixture.repo, work, executionUnits), ...extra });
}

/** 启动已计划工作项并返回当前冻结单元。 */
async function start(fixture, executionUnits) {
  const prepared = await prepare(fixture, executionUnits);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'IMPLEMENTING', args: {} });
  const work = await loadWork(fixture.repo, fixture.workPath);
  return { ...prepared, work, pack: await readJson(fixture.repo, work.implementationPackageRef.path) };
}

/** 写入真实文件形状的报告输入与命令日志，供记录 API 校验。 */
async function writeReport(fixture, work, unitId, { exitCode = 0, evidence = [], reportPath = work.evidenceRoot + '/execution-report.json' } = {}) {
  const pack = await readJson(fixture.repo, work.implementationPackageRef.path);
  const plannedUnit = pack.executionUnits.find((entry) => entry.unitId === unitId);
  const outputFile = `${work.evidenceRoot}/command-${unitId}.log`;
  await put(fixture.repo, plannedUnit.paths[0].replace(/\/$/, '') + (plannedUnit.paths[0].includes('.') ? '' : '/actual.dart'));
  await put(fixture.repo, outputFile, 'node --version\nv22\n');
  const report = {
    files: [plannedUnit.paths[0].includes('.') ? plannedUnit.paths[0] : `${plannedUnit.paths[0]}/actual.dart`],
    commandOutputs: [{ commandIndex: 1, exitCode, outputFile }],
    evidence,
  };
  await putJson(fixture.repo, reportPath, report);
  return { reportPath, report, outputFile, unit: plannedUnit };
}

test('并行任务不填路径时共同核验未归属的差异，各自保留真实命令输出', async t => {
  const fixture = await createFixture({ id: 'observed-parallel' });
  const { repo, workPath: workItem } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const units = ['left', 'right'].map(id => unit(id, { type: 'MODULE', paths: undefined, parallelGroup: 'features' }));
  const { work } = await start(fixture, units);
  await put(repo, 'lib/entry.dart', 'entry');
  await put(repo, 'shared/loading.dart', 'helper');
  for (const { unitId } of units) {
    const outputFile = await put(repo, work.evidenceRoot + '/' + unitId + '.log', 'node --version\nv22\n');
    const reportPath = await putJson(repo, work.evidenceRoot + '/' + unitId + '.json',
      { commandOutputs: [{ commandIndex: 1, exitCode: 0, outputFile }], evidence: [] });
    const { metadata } = await recordWorkResult({ repo, workItem, unitId, reportPath });
    const result = await readJson(repo, metadata.resultPath);
    assert.deepEqual(result.unattributedFiles, ['lib/entry.dart', 'shared/loading.dart']);
    assert.deepEqual(result.files, result.unattributedFiles);
    await completeUnit({ repo, workItem, resultPath: metadata.resultPath });
  }
  assert.deepEqual(inspectWork(repo, loadWork(repo, workItem)).activeBatch, []);
});

test('实施中状态主动识别上下游和失效引用，预览不新增阻断或修改进度', async t => {
  const fixture = await createFixture({ id: 'preview' });
  const { repo, workPath: workItem } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const tasks = [unit('shared'), unit('consumer', { dependsOn: ['shared'], acceptanceCommands: ['node --check consumer.js'] }),
    unit('other', { acceptanceCommands: ['node --check other.js'] })];
  const work = loadWork(repo, workItem);
  const systemCoverage = createSystemCoverage(repo, work, tasks);
  systemCoverage.modules[1].dependsOn.push(systemCoverage.modules[0].moduleId);
  await put(repo, 'lib/shared.dart', 'old');
  await put(repo, 'lib/consumer.dart', "import 'shared.dart';");
  await prepare(fixture, tasks, { systemCoverage });
  assert.throws(() => assessChange({ repo, workItem }), /实施中的工程基线/);
  await transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} });
  const statePath = work.evidenceRoot + '/execution-state.json';
  const original = await readJson(repo, statePath);
  const before = await readJson(repo, workItem);
  assert.equal(assessChange({ repo, workItem }).metadata.changePreview.changedCount, 0);
  await rm(resolve(repo, 'lib/shared.dart'));
  const status = inspect({ repo, workItem });
  assert.equal(status.status, 'PASS');
  assert.equal(status.changed, false);
  const preview = status.metadata.changePreview;
  assert.equal(preview.incomplete, undefined);
  assert.equal(preview.deletedCount, 1);
  assert.equal(preview.verification.expanded, false);
  assert.deepEqual(preview.verification.commands, ['node --version', 'node --check consumer.js']);
  assert.match(preview.issues[0].reason, /仍被记录引用/);
  assert.match(status.next.join(' '), /不带 --spec/);
  const result = JSON.parse(execFileSync(process.execPath, [resolve('skills/app-workflow-control/scripts/workflow-control.mjs'),
    'assess-change', '--repo', repo, '--work-item', workItem], { encoding: 'utf8' }));
  const detail = result.metadata.changePreview;
  assert.deepEqual(detail.paths, ['lib/shared.dart']);
  assert.deepEqual(detail.consumers, ['lib/consumer.dart']);
  assert.deepEqual(detail.modules.map(row => row.relation), ['direct', 'consumer']);
  assert.ok(detail.issues.some(issue => issue.path === 'lib/consumer.dart' && issue.reason.includes('shared.dart')));
  assert.ok(detail.recordReferences.some(row => row.field === '/executionUnits/0/paths/0'));
  assert.deepEqual(await readJson(repo, workItem), before);
  assert.deepEqual(await readJson(repo, statePath), original);
  await put(repo, 'lib/shared.dart', 'old');
  assert.equal(inspect({ repo, workItem }).metadata.changePreview, undefined);
  // 恢复基线后再次改动超出原路径提示，扩大复验，不改变工作项授权或撤销决定。
  await put(repo, 'extra/adapter.dart');
  const expanded = inspect({ repo, workItem }).metadata.changePreview;
  assert.equal(expanded.verification.expanded, true);
  assert.ok(expanded.verification.commands.includes('node --check other.js'));
});

test('单任务从需求验证映射生成计划，零路径填报并按真实差异核验后续变动', async t => {
  const { repo, workPath: workItem } = await createFixture({ id: 'observed' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = loadWork(repo, workItem);
  const planPath = await putJson(repo, 'docs/feature.json', { systemCoverage: createSystemCoverage(repo, work, [unit('feature')]) });
  await put(repo, 'lib/remove.dart', 'old');
  await put(repo, 'lib/same.dart', 'unchanged');
  const plan = await prepareWorkRecords({ repo, workItem, planPath });
  assert.deepEqual(plan.metadata.unitIds, ['feature']);
  await transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} });
  await put(repo, 'lib/same.dart', 'unchanged');
  await rm(resolve(repo, 'lib/remove.dart'));
  await put(repo, 'shared/loading.dart', 'helper');
  await put(repo, 'lib/entry.dart', 'entry');
  await put(repo, 'lib/.env', 'private');
  const preview = assessChange({ repo, workItem }).metadata.changePreview;
  assert.deepEqual(preview.paths.sort(), ['lib/entry.dart', 'lib/remove.dart', 'shared/loading.dart']);
  assert.equal(preview.verification.expanded, true);
  assert.equal(preview.incomplete, undefined);
  const outputFile = await put(repo, work.evidenceRoot + '/check.log', '测试日志');
  const reportPath = await putJson(repo, 'docs/current-report.json', {
    commandOutputs: [{ commandIndex: 1, exitCode: 0, outputFile }], evidence: [],
  });
  const recorded = await recordWorkResult({ repo, workItem, reportPath });
  assert.deepEqual(recorded.metadata.verification, { expanded: true, moduleIds: ['fixture-module-1'], commands: ['node --version'] });
  await put(repo, 'lib/entry.dart', 'changed');
  assert.match(inspect({ repo, workItem }).metadata.changePreview.rechecks[0].reason, /登记后工程已变化/);
  await put(repo, 'lib/entry.dart', 'entry');
  assert.deepEqual(inspect({ repo, workItem }).metadata.changePreview.rechecks, []);
  const result = await readJson(repo, recorded.metadata.resultPath);
  assert.deepEqual(result.files.sort(), ['lib/entry.dart', 'shared/loading.dart']);
  assert.deepEqual(result.deletedFiles, ['lib/remove.dart']);
  assert.equal(result.unattributedFiles.length, 3);
  await completeUnit({ repo, workItem });
  assert.deepEqual((await readJson(repo, recorded.metadata.resultPath)).files, result.files);
  const active = loadWork(repo, workItem);
  await put(repo, 'lib/entry.dart', 'entry');
  assert.equal(inspectWork(repo, active).status, 'PASS');
  await put(repo, 'lib/entry.dart', 'other');
  assert.match(inspectWork(repo, active).blocking.join(' '), /验证后工程内容已变化.*entry.dart/);
});

test('报告按命令序号绑定冻结计划，拒绝缺失、重复、越界及不符的采集记录', async (t) => {
  const fixture = await createFixture({ id: 'indexed-commands' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const commands = ['node --version', 'node --check app.js'];
  const { work, pack } = await start(fixture, [unit('one', { acceptanceCommands: commands })]);
  await put(fixture.repo, 'lib/one.dart');
  const textOutput = `${work.evidenceRoot}/first.log`;
  const captureOutput = `${work.evidenceRoot}/second.json`;
  await put(fixture.repo, textOutput, '真实输出\n');
  await putJson(fixture.repo, captureOutput, { schemaVersion: 'command-capture-v1', command: commands[1], exitCode: 0, stdout: '', stderr: '' });
  const first = { commandIndex: 1, exitCode: 0, outputFile: textOutput };
  const second = { commandIndex: 2, outputFile: captureOutput };
  const reportPath = 'docs/indexed-report.json';
  const record = () => recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath });
  for (const outputs of [[first], [first, { ...second, commandIndex: 1 }], [first, { ...second, commandIndex: 3 }]]) {
    await putJson(fixture.repo, reportPath, { files: ['lib/one.dart'], commandOutputs: outputs, evidence: [] });
    await assert.rejects(record(), /一一对应|序号/);
  }
  await putJson(fixture.repo, reportPath, { files: ['lib/one.dart'], commandOutputs: [{ commandIndex: 1, outputFile: textOutput }, second], evidence: [] });
  await assert.rejects(record(), /必须提供 exitCode/);
  await put(fixture.repo, 'docs/outside-capture.txt', '不应读取的文件');
  await putJson(fixture.repo, reportPath, { files: ['lib/one.dart'], commandOutputs: [first, { commandIndex: 2, outputFile: 'docs/outside-capture.txt' }], evidence: [] });
  await assert.rejects(record(), /evidenceRoot/);
  await putJson(fixture.repo, captureOutput, { schemaVersion: 'command-capture-v1', command: commands[0], exitCode: 0, stdout: '', stderr: '' });
  await putJson(fixture.repo, reportPath, { files: ['lib/one.dart'], commandOutputs: [second, first], evidence: [] });
  await assert.rejects(record(), /采集记录/);
  await putJson(fixture.repo, captureOutput, { schemaVersion: 'command-capture-v1', command: commands[1], exitCode: 0, stdout: '', stderr: '' });
  await record();
  const result = await readJson(fixture.repo, pack.executionUnits[0].resultPath);
  assert.deepEqual(result.commandOutputs, [
    { command: commands[0], exitCode: 0, outputFile: textOutput },
    { command: commands[1], exitCode: 0, outputFile: captureOutput },
  ]);
});

test('从 Work Item 推导包身份、阶段、序号与结果路径，计划不改写项目权限', async (t) => {
  const fixture = await createFixture({ id: 'page-records', type: 'PAGE', state: 'PROPOSAL' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const workBefore = await loadWork(fixture.repo, fixture.workPath);
  workBefore.gateStatus.F0 = 'NOT_RUN';
  workBefore.gateStatus.F1 = 'FAIL';
  workBefore.gateStatus.F2 = 'NOT_RUN';
  await putJson(fixture.repo, fixture.workPath, workBefore);

  const { result, planPath, work } = await prepare(fixture, [unit('screen', { type: 'PAGE' })], {
    gateAssessments: { F0: { status: 'PASS', reason: '需求范围已核实' } },
  });
  const pack = await readJson(fixture.repo, work.implementationPackageRef.path);
  const manifest = await readJson(fixture.repo, work.evidenceRef.path);

  assert.equal(result.status, 'PASS');
  assert.equal(work.planningRef.path, planPath);
  assert.deepEqual(work.allowedPaths, workBefore.allowedPaths);
  assert.deepEqual(work.gateStatus, { F0: 'PASS', F1: 'FAIL', F2: 'NOT_RUN', F3: 'NOT_RUN', F4: 'NOT_RUN' });
  assert.equal(pack.workItemId, 'page-records');
  assert.equal(pack.stack, 'flutter');
  assert.equal(pack.workItemType, 'PAGE');
  assert.equal(pack.visualStage, 'V3');
  assert.equal(pack.executionUnits[0].sequence, 1);
  assert.equal(pack.executionUnits[0].type, 'PAGE');
  assert.equal(pack.executionUnits[0].resultPath, `${work.evidenceRoot}/unit-screen.json`);
  assert.equal(manifest.implementationPackageRef, work.implementationPackageRef.path);
  assert.deepEqual(manifest.items, []);
});

test('依赖路径别名不阻断计划、记录和执行单元迁移', async (t) => {
  const fixture = await createFixture({ id: 'alias-records', type: 'PAGE',
    // 依赖在确认前登记，路径别名仍指向同一依据，不能在 V3 新增未经核实的功能来源。
    async prepareVisual(repo, path, work) {
      await putJson(repo, 'deps/source.json', { workItemId: 'source' });
      await putJson(repo, 'deps/case.json', { caseId: 'case' });
      work.visual.functionDependencies = [{ caseId: 'case', workItemRef: { path: './deps//source.json' }, evidenceRef: { path: 'deps/unused/../case.json' } }];
      await putJson(repo, path, work);
    },
  });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const started = await start(fixture, [unit('screen', { type: 'PAGE' })]);
  const input = await writeReport(fixture, started.work, 'screen');
  await recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'screen', reportPath: input.reportPath });
  assert.equal((await completeUnit({ repo: fixture.repo, workItem: fixture.workPath, resultPath: started.pack.executionUnits[0].resultPath })).status, 'PASS');
});

test('显示层执行事实由报告明确绑定宿主，生成结果与 schema 一致', async (t) => {
  const fixture = await createFixture({ id: 'layer-records', type: 'DISPLAY_LAYER' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work, pack } = await start(fixture, [unit('layer', { type: 'DISPLAY_LAYER' })]);
  const input = await writeReport(fixture, work, 'layer');
  await assert.rejects(recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'layer', reportPath: input.reportPath }), /未绑定当前宿主/);
  await putJson(fixture.repo, input.reportPath, { ...input.report, hostId: 'other', layerType: 'modal' });
  await assert.rejects(recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'layer', reportPath: input.reportPath }), /未绑定当前宿主/);
  await putJson(fixture.repo, input.reportPath, { ...input.report, hostId: 'home', layerType: 'modal' });
  await recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'layer', reportPath: input.reportPath });
  const result = await readJson(fixture.repo, pack.executionUnits[0].resultPath);
  assert.equal(result.hostId, 'home');
  assert.equal(result.layerType, 'modal');
  for (const path of ['execution-result', 'execution-report']) {
    const schema = JSON.parse(await readFile(resolve('skills/app-workflow-control/schemas', `${path}.schema.json`), 'utf8'));
    assert.equal(schema.properties.hostId.type, 'string');
    assert.equal(schema.properties.layerType.type, 'string');
  }
});

test('拒绝身份注入、未知字段、越界路径和覆盖控制记录的单元路径', async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const maliciousPlan = {
    workItemId: 'spoofed',
    executionUnits: [unit('one')],
  };
  await putPlan(fixture, 'docs/spoofed-plan.json', maliciousPlan.executionUnits, { workItemId: maliciousPlan.workItemId });
  await assert.rejects(
    prepareWorkRecords({ repo: fixture.repo, workItem: fixture.workPath, planPath: 'docs/spoofed-plan.json' }),
    /未知字段/,
  );

  await putPlan(fixture, 'docs/unknown-plan.json', [unit('one', { resultPath: 'arbitrary.json' })]);
  await assert.rejects(
    prepareWorkRecords({ repo: fixture.repo, workItem: fixture.workPath, planPath: 'docs/unknown-plan.json' }),
    /未知字段/,
  );

  const restricted = loadWork(fixture.repo, fixture.workPath);
  restricted.allowedPaths = ['lib'];
  await putJson(fixture.repo, fixture.workPath, restricted);
  await putPlan(fixture, 'docs/outside-plan.json', [unit('one', { paths: ['outside/file.dart'] })]);
  await assert.rejects(
    prepareWorkRecords({ repo: fixture.repo, workItem: fixture.workPath, planPath: 'docs/outside-plan.json' }),
    /allowedPaths/,
  );

  await putPlan(fixture, 'docs/control-plan.json', [unit('one', { paths: [fixture.workPath] })]);
  await assert.rejects(
    prepareWorkRecords({ repo: fixture.repo, workItem: fixture.workPath, planPath: 'docs/control-plan.json' }),
    /控制记录/,
  );
  assert.equal((await loadWork(fixture.repo, fixture.workPath)).implementationPackageRef, null);
});

test('锁冲突和已占用目标不覆盖文件；冻结校验失败会回滚本次新建文件', async (t) => {
  const locked = await createFixture({ id: 'locked-records' });
  t.after(() => rm(locked.repo, { recursive: true, force: true }));
  await putPlan(locked, 'docs/work-plan.json', [unit('one')]);
  await put(locked.repo, `${locked.workPath}.lock`, 'another writer\n');
  await assert.rejects(
    prepareWorkRecords({ repo: locked.repo, workItem: locked.workPath, planPath: 'docs/work-plan.json' }),
    { code: 'BUSY' },
  );
  assert.equal((await loadWork(locked.repo, locked.workPath)).implementationPackageRef, null);

  const conflict = await createFixture({ id: 'conflict-records' });
  t.after(() => rm(conflict.repo, { recursive: true, force: true }));
  const occupiedPath = '.workflow-control/implementation-packages/conflict-records-r1.json';
  await put(conflict.repo, occupiedPath, 'leave this file unchanged\n');
  await putPlan(conflict, 'docs/work-plan.json', [unit('one')]);
  await assert.rejects(
    prepareWorkRecords({ repo: conflict.repo, workItem: conflict.workPath, planPath: 'docs/work-plan.json' }),
    { code: 'ALREADY_EXISTS' },
  );
  assert.equal(await readFile(resolve(conflict.repo, ...occupiedPath.split('/')), 'utf8'), 'leave this file unchanged\n');

  const duplicate = await createFixture({ id: 'duplicate-records' });
  t.after(() => rm(duplicate.repo, { recursive: true, force: true }));
  await putPlan(duplicate, 'docs/work-plan.json', [unit('same', { paths: ['lib/first.dart'] }), unit('same', { paths: ['lib/second.dart'] })]);
  await assert.rejects(
    prepareWorkRecords({ repo: duplicate.repo, workItem: duplicate.workPath, planPath: 'docs/work-plan.json' }),
    /unitId (?:不允许)?重复/,
  );
  await assert.rejects(readFile(resolve(duplicate.repo, '.workflow-control/implementation-packages/duplicate-records-r1.json')));
  await assert.rejects(readFile(resolve(duplicate.repo, '.workflow-control/evidence/duplicate-records/manifest.json')));

  const rollback = await createFixture({ id: 'rollback-records', type: 'PAGE' });
  t.after(() => rm(rollback.repo, { recursive: true, force: true }));
  const conflictingUnits = [
    unit('one', { type: 'PAGE', paths: ['lib/shared.dart'], parallelGroup: 'same-batch' }),
    unit('two', { type: 'PAGE', paths: ['lib/shared.dart'], parallelGroup: 'same-batch' }),
  ];
  await putPlan(rollback, 'docs/work-plan.json', conflictingUnits);
  await assert.rejects(prepareWorkRecords({ repo: rollback.repo, workItem: rollback.workPath, planPath: 'docs/work-plan.json' }), /冲突/);
  const rollbackWork = await loadWork(rollback.repo, rollback.workPath);
  assert.equal(rollbackWork.implementationPackageRef, null);
  assert.equal(rollbackWork.evidenceRef, null);
  await assert.rejects(readFile(resolve(rollback.repo, `.workflow-control/implementation-packages/rollback-records-r${rollbackWork.revision + 1}.json`)));
  await assert.rejects(readFile(resolve(rollback.repo, '.workflow-control/evidence/rollback-records/manifest.json')));
  await assert.rejects(readdir(resolve(rollback.repo, rollbackWork.evidenceRoot)), { code: 'ENOENT' });
  await putPlan(rollback, 'docs/work-plan.json', [unit('one')]);
  const retry = await prepareWorkRecords({ repo: rollback.repo, workItem: rollback.workPath, planPath: 'docs/work-plan.json' });
  assert.equal(retry.status, 'PASS');
  assert.equal((await loadWork(rollback.repo, rollback.workPath)).implementationPackageRef.path, `.workflow-control/implementation-packages/rollback-records-r${rollbackWork.revision + 1}.json`);
});

test('RETURN 后使用新计划源和 evidenceRoot 可冻结同一工作项的新包', async (t) => {
  const fixture = await createFixture({ id: 'return-replan' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const initial = await prepare(fixture, [unit('one')]);
  const oldPackagePath = initial.work.implementationPackageRef.path;
  const oldEvidenceRoot = initial.work.evidenceRoot;
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'IMPLEMENTING', args: {} });
  await transitionWork({
    repo: fixture.repo,
    workItem: fixture.workPath,
    to: 'RETURN',
    args: { reason: '实现范围需要修订', 'affected-scope': 'implementation' },
  });
  const returned = await loadWork(fixture.repo, fixture.workPath);
  assert.notEqual(returned.evidenceRoot, oldEvidenceRoot);
  assert.ok(returned.invalidatedRefs.some((reference) => reference.path === oldPackagePath));
  await transitionWork({
    repo: fixture.repo,
    workItem: fixture.workPath,
    to: 'REVIEW',
    args: { 'return-resolution': '修订范围已复核' },
  });

  const newPlanPath = 'docs/revised-work-plan.json';
  await putPlan(fixture, newPlanPath, [unit('one')]);
  await prepareWorkRecords({ repo: fixture.repo, workItem: fixture.workPath, planPath: newPlanPath });
  const replanned = await loadWork(fixture.repo, fixture.workPath);
  assert.equal(replanned.planningRef.path, newPlanPath);
  assert.notEqual(replanned.implementationPackageRef.path, oldPackagePath);
  assert.notEqual(replanned.evidenceRoot, oldEvidenceRoot);
  assert.equal((await readJson(fixture.repo, replanned.evidenceRef.path)).items.length, 0);
});

test('未作废的历史包不能被重新规划覆盖', async (t) => {
  const orphan = await createFixture({ id: 'orphan-replan' });
  t.after(() => rm(orphan.repo, { recursive: true, force: true }));
  const orphanWork = await loadWork(orphan.repo, orphan.workPath);
  orphanWork.revision = 1;
  await putJson(orphan.repo, orphan.workPath, orphanWork);
  const orphanPackPath = '.workflow-control/implementation-packages/orphan-replan-r1.json';
  await putJson(orphan.repo, orphanPackPath, {
    schemaVersion: '1.0', workItemId: 'orphan-replan', stack: 'flutter', workItemType: 'FOUNDATION',
    executionUnits: [{ unitId: 'old', sequence: 1, type: 'MODULE', owner: 'old-owner', paths: ['lib/old.dart'], resultPath: '.workflow-control/evidence/orphan-replan-old/unit-old.json', acceptanceCommands: ['node --version'] }],
  });
  await putPlan(orphan, 'docs/work-plan.json', [unit('new')]);
  await assert.rejects(
    prepareWorkRecords({ repo: orphan.repo, workItem: orphan.workPath, planPath: 'docs/work-plan.json' }),
    /未登记或未作废/,
  );
});

test('失败命令不能生成 PASS，原报告与日志保留', async (t) => {
  const fixture = await createFixture({ id: 'failed-command' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work } = await start(fixture, [unit('one')]);
  const { reportPath, outputFile, unit: planned } = await writeReport(fixture, work, 'one', { exitCode: 2 });
  const manifestBefore = await readFile(resolve(fixture.repo, ...work.evidenceRef.path.split('/')));
  await assert.rejects(
    recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath }),
    /命令失败/,
  );
  assert.equal((await loadWork(fixture.repo, fixture.workPath)).gateStatus.F3, 'NOT_RUN');
  assert.deepEqual(await readFile(resolve(fixture.repo, ...work.evidenceRef.path.split('/'))), manifestBefore);
  await assert.rejects(readFile(resolve(fixture.repo, ...planned.resultPath.split('/'))));
  assert.ok((await readFile(resolve(fixture.repo, ...reportPath.split('/')))).length > 0);
  assert.ok((await readFile(resolve(fixture.repo, ...outputFile.split('/')))).length > 0);
});

test('只允许当前批次单元登记，未来批次和已完成单元均拒绝', async (t) => {
  const fixture = await createFixture({ id: 'batch-records' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work, pack } = await start(fixture, [unit('one'), unit('two')]);
  await assert.rejects(
    recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'two', reportPath: 'docs/not-created.json' }),
    /当前活动批次/,
  );
  const firstReport = await writeReport(fixture, work, 'one');
  await recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath: firstReport.reportPath });
  await completeUnit({ repo: fixture.repo, workItem: fixture.workPath, resultPath: pack.executionUnits[0].resultPath });
  await assert.rejects(
    recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath: firstReport.reportPath }),
    /当前活动批次/,
  );
  assert.ok((await loadWork(fixture.repo, fixture.workPath)).evidenceRef.path.endsWith('/manifest.json'));
});

test('有效结果可被既有 unit-check 和 Evidence Manifest 校验器消费', async (t) => {
  const fixture = await createFixture({ id: 'valid-records' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work, pack } = await start(fixture, [unit('one')]);
  const profile = loadProfile(fixture.repo, work.stack);
  const evidence = [];
  for (const category of profile.evidenceRequirements.engineering) {
    const path = `${work.evidenceRoot}/evidence-${category}.txt`;
    await put(fixture.repo, path, `实际记录：${category}\n`);
    evidence.push({ category, path });
  }
  const report = await writeReport(fixture, work, 'one', { evidence });
  const recorded = await recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath: report.reportPath });
  assert.equal(recorded.metadata.recordedUnit, 'one');
  assert.equal((await loadWork(fixture.repo, fixture.workPath)).gateStatus.F3, 'NOT_RUN');

  const afterRecord = await loadWork(fixture.repo, fixture.workPath);
  const manifestResult = validateEvidence(fixture.repo, afterRecord);
  assert.equal(manifestResult.manifest.items.length, evidence.length);
  await completeUnit({ repo: fixture.repo, workItem: fixture.workPath, resultPath: pack.executionUnits[0].resultPath });
  assert.equal((await readJson(fixture.repo, `${work.evidenceRoot}/execution-state.json`)).units[0].status, 'PASS');
});

test('记录器保留逐目标证据绑定，拒绝未知场景目标', async (t) => {
  const fixture = await createFixture({ id: 'scene-evidence', type: 'SCENE', stack: 'cocos',
    // 多目标也从实际冻结入口进入，不在实施过程中补写范围。
    async prepareVisual(repo, path, work) {
      work.visual.targets = [{ targetId: 'view-one' }, { targetId: 'view-two' }];
      await putJson(repo, path, work);
    },
  });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work } = await start(fixture, [unit('scene', { type: 'SCENE', paths: ['assets/scene.ts'] })]);
  const path = `${work.evidenceRoot}/shared-snapshot.txt`;
  await put(fixture.repo, path, '同批真实运行证据');
  const report = await writeReport(fixture, work, 'scene', { evidence: [
    { category: 'runtime-layout', path, targetId: 'view-one' },
    { category: 'runtime-layout', path, targetId: 'view-two' },
  ] });
  const invalid = { ...report.report, evidence: [{ category: 'runtime-layout', path, targetId: 'unknown-view' }] };
  await putJson(fixture.repo, 'docs/invalid-view-report.json', invalid);
  await assert.rejects(recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'scene', reportPath: 'docs/invalid-view-report.json' }), /未绑定当前场景视觉目标/);
  await recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'scene', reportPath: report.reportPath });
  const manifest = await readJson(fixture.repo, work.evidenceRef.path);
  assert.deepEqual(manifest.items.map((item) => item.targetId), ['view-one', 'view-two']);
});

test('RELEASE.prepare 可用记录器合并正式准备材料并按既有门禁关闭', async (t) => {
  const fixture = await createFixture({ id: 'release-records', type: 'RELEASE' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work, pack } = await start(fixture, [unit('release', { type: 'RELEASE', paths: ['lib/release.dart'] })]);
  const profile = loadProfile(fixture.repo, work.stack);
  const evidence = [];
  for (const category of profile.evidenceRequirements.engineering) {
    const path = `${work.evidenceRoot}/evidence-${category}.txt`;
    await put(fixture.repo, path, `发布前真实记录：${category}\n`);
    evidence.push({ category, path });
  }
  const deliverablePath = `${work.evidenceRoot}/release-readiness.md`;
  const preparationEvidencePath = `${work.evidenceRoot}/release-checks.txt`;
  const preparationResultPath = `${work.evidenceRoot}/release-preparation.json`;
  await put(fixture.repo, deliverablePath, '目标环境、版本和回滚方案已逐项核对。\n');
  await put(fixture.repo, preparationEvidencePath, '签名、第三方参数与发布配置核对结果。\n');
  await putJson(fixture.repo, preparationResultPath, {
    schemaVersion: '1.0', status: 'PASS', workItemId: work.workItemId, stack: work.stack,
    stageId: 'release', deliverablePath, evidencePath: preparationEvidencePath,
  });
  evidence.push({ category: 'release-preparation', path: preparationResultPath });

  const report = await writeReport(fixture, work, 'release', { evidence });
  await recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'release', reportPath: report.reportPath });
  await completeUnit({ repo: fixture.repo, workItem: fixture.workPath, resultPath: pack.executionUnits[0].resultPath });
  const afterRecord = await loadWork(fixture.repo, fixture.workPath);
  afterRecord.gateStatus.F3 = 'PASS';
  await putJson(fixture.repo, fixture.workPath, afterRecord);
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'VALIDATING', args: {} });
  await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'PASSED', args: {} });
  const completed = await transitionWork({ repo: fixture.repo, workItem: fixture.workPath, to: 'COMPLETE', args: {} });

  assert.equal(completed.stage, 'release/COMPLETE');
  assert.equal(completed.metadata.workflowView.completionKind, 'release-prepared');
  const manifest = await readJson(fixture.repo, (await loadWork(fixture.repo, fixture.workPath)).evidenceRef.path);
  assert.ok(manifest.items.some((item) => item.category === 'release-preparation' && item.path === preparationResultPath));
});

test('提交前检测 Evidence Manifest 并发更新并保留另一写者的条目', async (t) => {
  const fixture = await createFixture({ id: 'manifest-race' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work, pack } = await start(fixture, [unit('one')]);
  const report = await writeReport(fixture, work, 'one');
  const concurrentEvidence = `${work.evidenceRoot}/concurrent-evidence.txt`;
  await put(fixture.repo, concurrentEvidence, '另一写者已保存的真实材料。\n');
  const manifestAbsolute = resolve(fixture.repo, ...work.evidenceRef.path.split('/'));
  const resultAbsolute = resolve(fixture.repo, ...pack.executionUnits[0].resultPath.split('/'));
  const originalLinkSync = fs.linkSync;
  const concurrentManifest = {
    ...(await readJson(fixture.repo, work.evidenceRef.path)),
    items: [{ category: 'tests', status: 'PASS', path: concurrentEvidence }],
  };
  const concurrentBytes = Buffer.from(`${JSON.stringify(concurrentManifest, null, 2)}\n`, 'utf8');
  let injected = false;
  fs.linkSync = function (...args) {
    const linked = originalLinkSync.apply(this, args);
    if (!injected && resolve(String(args[1])) === resultAbsolute) {
      injected = true;
      fs.writeFileSync(manifestAbsolute, concurrentBytes);
    }
    return linked;
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath: report.reportPath }),
      { code: 'CONCURRENT_MODIFICATION' },
    );
  } finally {
    fs.linkSync = originalLinkSync;
    syncBuiltinESMExports();
  }

  assert.equal(injected, true);
  assert.deepEqual(await readFile(manifestAbsolute), concurrentBytes);
  await assert.rejects(readFile(resultAbsolute));
  assert.ok((await readFile(resolve(fixture.repo, ...report.reportPath.split('/')))).length > 0);
});

test('报告不能把 manifest 当证据，也不能自我证明', async (t) => {
  const fixture = await createFixture({ id: 'self-reference' });
  t.after(() => rm(fixture.repo, { recursive: true, force: true }));
  const { work } = await start(fixture, [unit('one')]);
  await putJson(fixture.repo, 'docs/injected-report.json', {
    workItemId: 'spoofed', files: ['lib/one.dart'], commandOutputs: [], evidence: [],
  });
  await assert.rejects(
    recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath: 'docs/injected-report.json' }),
    /未知字段/,
  );
  const manifestPath = `${work.evidenceRoot}/manifest.json`;
  const { reportPath } = await writeReport(fixture, work, 'one', {
    evidence: [{ category: 'tests', path: manifestPath }],
  });
  await assert.rejects(
    recordWorkResult({ repo: fixture.repo, workItem: fixture.workPath, unitId: 'one', reportPath }),
    /不能引用工作流记录/,
  );
  await assert.rejects(readFile(resolve(fixture.repo, ...packResultPath(work, 'one').split('/'))));
});

/** 由当前 Work Item 证据根推导测试结果文件位置。 */
function packResultPath(work, unitId) {
  return `${work.evidenceRoot}/unit-${unitId}.json`;
}
