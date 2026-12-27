import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { prepareExploration } from './controller-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { advanceVisual, canVerifyEngineering, initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertWorkflowPolicy } from '../../skills/app-workflow-control/scripts/runtime/task-policy.mjs';
import { STAGES } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';

const CLI = resolve('skills/app-workflow-control/scripts/workflow-control.mjs');

test('自动工程复验仅覆盖验证中的非视觉工程任务，不代办操作、验收或发布', () => {
  const work = { globalState: 'VALIDATING', workItemType: 'FOUNDATION' };
  assert.equal(canVerifyEngineering(work), true);
  assert.equal(canVerifyEngineering({ ...work, workItemType: 'INTEGRATION' }), true);
  for (const change of [{ globalState: 'REVIEW' }, { action: { approval: true } }, { visual: { stage: 'V4' } },
    { workItemType: 'RELEASE' }, { workItemType: 'MODULE' }, { workItemType: 'PROJECT' }]) {
    assert.equal(canVerifyEngineering({ ...work, ...change }), false);
  }
});

/** 建立独占临时工程，所有本地验证写入均在该目录内。 */
function temporaryProject(t) {
  const repo = mkdtempSync(join(tmpdir(), 'light-workflow-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  return repo;
}

/** 写入测试事实或合成合同材料，不代表真实 Flutter 应用经过测试。 */
function put(repo, path, content) {
  const target = join(repo, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  return target;
}

/** 从实际文件读取工作项，避免测试只检查内存中的未保存状态。 */
function read(repo, path) {
  return JSON.parse(readFileSync(join(repo, path), 'utf8'));
}

/** 通过真实 CLI 执行编排操作；不会在测试内启动开发服务或引擎。 */
function call(repo, command, args = [], expectedExit = 0) {
  const result = spawnSync(process.execPath, [CLI, command, '--repo', repo, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, expectedExit, result.stderr || result.stdout);
  return JSON.parse(result.stdout || result.stderr);
}

test('普通模式按工作项进入研发阶段，RELEASE 默认只准备', async (t) => {
  const repo = temporaryProject(t);
  for (const [id, type, phase] of [['normal', 'MODULE', 'scene-production'], ['project', 'PROJECT', 'commercial-initiation'], ['release', 'RELEASE', 'release']]) {
    const result = await initializeWork({ repo, args: { id, type, stack: 'flutter', objective: '验证控制器任务分流',
      ...(type === 'PROJECT' ? { 'design-image-method': 'prompt-handoff' } : {}) } });
    const work = read(repo, result.metadata.workItemPath);
    assert.equal(work.workflowMode, 'standard');
    assert.equal(work.globalState, 'INTAKE');
    assert.equal(work.stageId, phase);
    if (type === 'RELEASE') assert.equal(work.releaseIntent, 'prepare');
  }
});

test('八阶段入口支持明确的产品阶段并保留独立发布工作项', async (t) => {
  const repo = temporaryProject(t);
  assert.deepEqual(STAGES, ['commercial-initiation', 'requirements-scope', 'global-baseline', 'foundation-engineering', 'scene-production', 'cross-module-integration', 'global-integration-validation', 'release']);
  for (const [index, stage] of ['commercial-initiation', 'requirements-scope'].entries()) {
    const result = call(repo, 'init', ['--id', `project-${index}`, '--type', 'PROJECT', '--stack', 'flutter', '--objective', '阶段入口', '--stage', stage,
      '--design-image-method', 'prompt-handoff', '--project-id', index ? 'existing' : 'default-project']);
    assert.equal(read(repo, result.metadata.workItemPath).stageId, stage);
  }
  for (const stack of ['flutter', 'phaser']) {
    await assert.rejects(initializeWork({ repo, args: { id: 'hidden', type: 'PROJECT', stack, objective: '项目', 'work-item': 'docs/hidden.json' } }), /默认工作项目录/);
  }
  await assert.rejects(initializeWork({ repo, args: { id: 'tech', type: 'PROJECT', stack: 'flutter', objective: '技术', stage: 'global-baseline' } }), /PRD/);
  await assert.rejects(initializeWork({ repo, args: { id: 'early-feature', type: 'INTEGRATION', stack: 'flutter', objective: '跨模块' } }), /尚未完成/);
  const feature = await initializeWork({ repo, args: { id: 'feature', type: 'INTEGRATION', stack: 'flutter', objective: '跨模块', 'project-id': 'independent-project' } });
  assert.equal(read(repo, feature.metadata.workItemPath).stageId, 'cross-module-integration');
  await assert.rejects(initializeWork({ repo, args: { id: 'bad-stage', type: 'MODULE', stack: 'flutter', objective: '错误阶段', stage: 'requirements-scope' } }), /只有 PROJECT/);
  const schema = JSON.parse(readFileSync(resolve('skills/app-workflow-control/schemas/work-item.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  const work = read(repo, feature.metadata.workItemPath);
  assert.equal(validate(work), true, JSON.stringify(validate.errors));
  work.stageId = 'foundation-engineering';
  assert.equal(validate(work), false);
});

test('视觉工作项从 V1 开始且 V0 不能作为推进目标', async (t) => {
  const repo = temporaryProject(t);
  const result = await initializeWork({ repo, args: { id: 'page', type: 'PAGE', stack: 'flutter', objective: '验证视觉入口' } });
  assert.equal(read(repo, result.metadata.workItemPath).visual.stage, 'V1');
  await assert.rejects(advanceVisual({ repo, workItem: result.metadata.workItemPath, to: 'V0' }), /--to/);
});

test('轻量初始化直接进入REVIEW，但没有质量门和实施包不能开始实施', async (t) => {
  const repo = temporaryProject(t);
  const result = await initializeWork({ repo, args: { id: 'small', type: 'MODULE', mode: 'light', stack: 'flutter', objective: '单模块本地修复' } });
  const work = read(repo, result.metadata.workItemPath);
  assert.equal(work.globalState, 'REVIEW');
  assert.equal(work.workflowMode, 'light');
  assert.equal(result.metadata.progress, '进度 5/V0·分析中');
  assert.equal(result.metadata.requirementExploration.project.state, 'suggest');
  assert.equal(result.metadata.requirementExploration.module.state, 'suggest');
  assert.ok(Object.values(work.gateStatus).every((status) => status === 'NOT_RUN'));
  const check = call(repo, 'check', ['--work-item', result.metadata.workItemPath], 2);
  assert.equal(check.status, 'BLOCKED');
  const run = call(repo, 'run', ['--work-item', result.metadata.workItemPath], 2);
  assert.equal(run.status, 'BLOCKED');
  const workItem = result.metadata.workItemPath;
  await assert.rejects(transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} }), /V0.*项目/);
  // 即使完成 V0 并生成实施包，未评估的工程质量门仍独立阻止开工。
  await prepareExploration(repo, workItem);
  const executionUnits = [{ unitId: 'fix', owner: 'test', paths: ['lib/fix.dart'], acceptanceCommands: ['node --version'] }];
  const planPath = 'spec/small.json';
  put(repo, planPath, { executionUnits, productionAnalysis: productionAnalysisFixture('fix'), systemCoverage: createSystemCoverage(repo, work, executionUnits) });
  await prepareWorkRecords({ repo, workItem, planPath });
  await assert.rejects(transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} }), /F0.*F1.*F2/);
  assert.ok(!existsSync(join(repo, work.evidenceRoot, 'execution-state.json')));
});

test('阶段 4 轻量基础工程无需提交阶段 5 的需求或生产分析即可冻结计划', async t => {
  const repo = temporaryProject(t);
  const { metadata } = await initializeWork({ repo, args: { id: 'base', type: 'FOUNDATION', mode: 'light', stack: 'nodejs', objective: '本地工程配置' } });
  const workItem = metadata.workItemPath;
  const work = read(repo, workItem);
  assert.equal(metadata.requirementExploration, undefined);
  const executionUnits = [{ unitId: 'setup', owner: 'test', paths: ['src/config.mjs'], acceptanceCommands: ['node --version'] }];
  const planPath = 'spec/setup.json';
  put(repo, planPath, { executionUnits, systemCoverage: createSystemCoverage(repo, work, executionUnits) });
  await prepareWorkRecords({ repo, workItem, planPath });
  assert.equal(read(repo, workItem).planningRef.path, planPath);
});

test('标准 REVIEW 汇报未决拷问和损坏实施包，正常待规划时仍停在审查', (t) => {
  const repo = temporaryProject(t);
  const initialized = call(repo, 'init', ['--id', 'review', '--type', 'MODULE', '--stack', 'flutter', '--objective', '验证标准审查']);
  const workPath = initialized.metadata.workItemPath;
  const args = ['--work-item', workPath];
  const work = read(repo, workPath);
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  put(repo, workPath, work);
  assert.equal(call(repo, 'run', args).status, 'STOPPED');
  work.globalState = 'REVIEW';

  // 真正阻断时，三种诊断入口都应给出原因，且不提示直接进入实施。
  const path = 'docs/grilling.json';
  put(repo, path, { schemaVersion: '1.0', workItemId: work.workItemId, status: 'OPEN' });
  for (const [refs, reason] of [
    [{ grillingRef: { path } }, /未决拷问/],
    [{ implementationPackageRef: { path: 'docs/missing-plan.json' } }, /Implementation Package.*不存在/],
  ]) {
    put(repo, workPath, { ...work, ...refs });
    for (const [command, exit] of [['run', 2], ['check', 2], ['status', 0]]) {
      const result = call(repo, command, args, exit);
      assert.equal(result.status, 'BLOCKED');
      assert.ok(result.blocking.some((item) => reason.test(item)));
      assert.ok(result.next.every((item) => !item.includes('IMPLEMENTING')));
    }
    assert.equal(read(repo, workPath).globalState, 'REVIEW');
  }
});

test('登记的阻断原因、当前进度和恢复入口在三种诊断中一致', (t) => {
  const repo = temporaryProject(t);
  const initialized = call(repo, 'init', ['--id', 'paused', '--type', 'MODULE', '--stack', 'nodejs', '--objective', '验证阻断状态']);
  const args = ['--work-item', initialized.metadata.workItemPath];
  const reason = '等待上游交付';
  call(repo, 'transition', [...args, '--to', 'BLOCKED', '--reason', reason]);
  for (const [command, exit] of [['run', 2], ['check', 2], ['status', 0]]) {
    const result = call(repo, command, args, exit);
    assert.equal(result.status, 'BLOCKED');
    assert.deepEqual(result.blocking, [reason]);
    assert.equal(result.metadata.progress, '进度 5/V1·阻断');
    assert.match(result.next.join(' '), /return-resolution.*INTAKE/);
  }
  assert.equal(call(repo, 'transition', [...args, '--to', 'INTAKE', '--return-resolution', '上游交付已核对']).status, 'PASS');
});

test('轻量模式拒绝视觉、项目、集成、发布、外部动作及多单元计划', async (t) => {
  const repo = temporaryProject(t);
  for (const type of ['PROJECT', 'SCENE', 'PAGE', 'INTEGRATION', 'RELEASE']) {
    // 先匹配技术栈的对象类型，确保断言验证的是轻量模式限制。
    const stack = type === 'SCENE' ? 'unity' : 'flutter';
    await assert.rejects(initializeWork({ repo, args: { id: type.toLowerCase(), type, mode: 'light', stack, objective: '不适用轻量模式的任务' } }), /light/);
  }
  const basic = { workflowMode: 'light', workItemType: 'MODULE', visualBaselineRequired: false };
  assert.throws(() => assertWorkflowPolicy({ ...basic, action: { effects: ['external-write'] } }), /受保护/);
  assert.throws(() => assertWorkflowPolicy(basic, { executionUnits: [{}, {}] }), /一个独立/);
  assert.throws(() => assertWorkflowPolicy(basic, { executionUnits: [{ parallelGroup: 'group' }] }), /并行/);
  assert.throws(() => assertWorkflowPolicy(basic, { executionUnits: [{ dependsOn: ['other'] }] }), /依赖/);
  assert.throws(() => assertWorkflowPolicy({ ...basic, workflowMode: 'unknown' }), /workflowMode/);
  await assert.rejects(initializeWork({ repo, args: { id: 'wrong-intent', type: 'MODULE', 'release-intent': 'publish', stack: 'flutter', objective: '错误参数' } }), /只有 RELEASE/);
});

test('轻量模块冻结前逐项检查两级 V0、未决建议及唯一单元的八栏分析，实施前复核新建议', async t => {
  const repo = temporaryProject(t);
  const args = { id: 'retry', type: 'MODULE', mode: 'light', stack: 'flutter', objective: '失败后允许手动重试' };
  const { metadata: { workItemPath: workItem } } = await initializeWork({ repo, args });
  const work = read(repo, workItem);
  const planPath = 'spec/retry-plan.json';
  const executionUnits = [{ unitId: 'retry', owner: 'test', paths: ['lib/retry.dart'], acceptanceCommands: ['node --version'] }];
  const productionAnalysis = productionAnalysisFixture('retry');
  const plan = { executionUnits, systemCoverage: createSystemCoverage(repo, work, executionUnits), productionAnalysis,
    gateAssessments: Object.fromEntries(['F0', 'F1', 'F2'].map(gate => [gate, { status: 'PASS', reason: '核对单次重试的范围与验收条件' }])) };
  /** 计划拒绝时不应留下冻结引用或占用下次提交的生成路径。 */
  async function rejectPlan(reason, changes = {}) {
    put(repo, planPath, { ...plan, ...changes });
    await assert.rejects(prepareWorkRecords({ repo, workItem, planPath }), reason);
    assert.deepEqual(read(repo, workItem), work);
    assert.ok(!existsSync(join(repo, work.evidenceRoot, 'manifest.json')));
  }
  /** 每一轮都从 CLI 读取当前摘要，待选项必须由独立的用户决定解除。 */
  function discuss(scope, round) {
    const flags = ['--work-item', workItem, '--scope', scope];
    const { basisSha256 } = call(repo, 'explore-requirements', flags).metadata.requirementExploration[scope];
    const spec = 'spec/' + scope + '.json';
    put(repo, spec, { ...round, basisSha256 });
    return call(repo, 'explore-requirements', [...flags, '--spec', spec]).metadata.requirementExploration[scope];
  }
  const proposal = { action: 'propose', analysis: '失败时保留输入，连续重试须避免重复提交。', recommendation: '建议重试期间锁定提交入口，减少重复请求。',
    flow: ['请求失败', '点按重试', '核对结果'], assistantMessageRef: '测试展示重试方案',
    monetization: { recommendation: '沿用已有权益', reason: '重试不改变服务范围' },
    proposals: [{ id: 'lock', title: '锁定提交', priority: 'recommended', decisionType: 'suggestion', design: '等待响应时锁定提交入口',
      benefit: '避免重复提交', cost: '增加等待状态', impact: '影响重试操作' }] };
  await rejectPlan(/V0.*项目/);
  // 同项目共用全局结论，但其他模块的分析和选择不能替代本模块。
  const peer = await initializeWork({ repo, args: { ...args, id: 'other' } });
  await prepareExploration(repo, peer.metadata.workItemPath);
  await rejectPlan(/V0.*模块/);
  assert.equal(discuss('module', proposal).state, 'discussing');
  await rejectPlan(/V0.*待确认/);
  assert.equal(discuss('module', { action: 'defer', userMessageRef: '测试用户暂缓锁定', reason: '这次先解决手动重试' }).state, 'deferred');
  await rejectPlan(/V0.*productionAnalysis/, { productionAnalysis: undefined });
  await rejectPlan(/V0.*未知功能 other/, { productionAnalysis: productionAnalysisFixture('other') });
  await rejectPlan(/V0.*验证范围/, { productionAnalysis: [{ ...productionAnalysis[0], verification: '待定' }] });
  put(repo, planPath, plan);
  await prepareWorkRecords({ repo, workItem, planPath });
  const frozen = read(repo, workItem);
  // 计划冻结后项目讨论仍可重开。未决期间不可依靠旧实施包跳过复核。
  assert.equal(discuss('project', proposal).state, 'discussing');
  await assert.rejects(transitionWork({ repo, workItem, to: 'IMPLEMENTING', args: {} }), /V0.*项目.*待确认/);
  assert.deepEqual(read(repo, workItem), frozen);
  assert.ok(!existsSync(join(repo, work.evidenceRoot, 'execution-state.json')));
});

test('轻量任务通过plan与record生成关联记录，实际命令结果仍经既有单元与工程门完成', async (t) => {
  const repo = temporaryProject(t);
  const initialized = call(repo, 'init', ['--id', 'local-fix', '--stack', 'flutter', '--type', 'MODULE', '--mode', 'light', '--objective', '验证轻量编排的机器记录闭环']);
  const workPath = initialized.metadata.workItemPath;
  await prepareExploration(repo, workPath);
  const planPath = '.workflow-control/input/local-fix-plan.json';
  const command = 'node --version';
  const executionUnits = [{ unitId: 'fix', owner: 'test', paths: ['lib/fix.dart'], acceptanceCommands: [command] }];
  put(repo, planPath, {
    productionAnalysis: productionAnalysisFixture('fix'),
    gateAssessments: {
      F0: { status: 'PASS', reason: '合成工程中只允许当前测试文件' },
      F1: { status: 'PASS', reason: '验收控制记录引用与真实版本命令输出' },
      F2: { status: 'PASS', reason: '本夹具仅证明控制协议，不证明Flutter功能' },
    },
    executionUnits, systemCoverage: createSystemCoverage(repo, read(repo, workPath), executionUnits),
  });
  call(repo, 'plan', ['--work-item', workPath, '--spec', planPath]);
  let work = read(repo, workPath);
  assert.deepEqual(work.allowedPaths, ['lib/fix.dart']);
  assert.equal(work.planningRef.path, planPath);
  assert.equal(work.gateStatus.F3, 'NOT_RUN');
  assert.deepEqual(read(repo, work.evidenceRef.path).items, []);
  const stopped = call(repo, 'run', ['--work-item', workPath]);
  assert.equal(stopped.status, 'STOPPED');
  call(repo, 'transition', ['--work-item', workPath, '--to', 'IMPLEMENTING']);

  const executed = spawnSync(process.execPath, ['--version'], { encoding: 'utf8', windowsHide: true });
  assert.equal(executed.status, 0);
  const logPath = `${work.evidenceRoot}/node-version.txt`;
  put(repo, logPath, executed.stdout);
  put(repo, 'lib/fix.dart', '// 合成工程文件，仅用于验证路径与记录绑定。\n');
  const reportPath = '.workflow-control/input/local-fix-report.json';
  put(repo, reportPath, {
    files: ['lib/fix.dart'],
    commandOutputs: [{ commandIndex: 1, exitCode: executed.status, outputFile: logPath }],
    evidence: [{ category: 'analyze', path: logPath }, { category: 'tests', path: logPath }],
  });
  call(repo, 'record', ['--work-item', workPath, '--unit', 'fix', '--report', reportPath]);
  work = read(repo, workPath);
  assert.equal(work.gateStatus.F3, 'NOT_RUN');
  const packageFile = read(repo, work.implementationPackageRef.path);
  const unitResult = packageFile.executionUnits[0].resultPath;
  call(repo, 'unit-check', ['--work-item', workPath, '--result', unitResult]);
  // F3仍是实施者对当前工程事实的结论，记录工具不会用模板自动提升门禁。
  work = read(repo, workPath);
  work.gateStatus.F3 = 'PASS';
  put(repo, workPath, work);
  call(repo, 'transition', ['--work-item', workPath, '--to', 'VALIDATING']);
  // 修改已登记的日志时，自动复验必须和普通通过入口一样拒绝，不能直接改写状态。
  const validating = read(repo, workPath);
  put(repo, logPath, '替换后的命令输出');
  assert.match(JSON.stringify(call(repo, 'run', ['--work-item', workPath], 2)), /工程验证输入已变化/);
  assert.deepEqual(read(repo, workPath), validating);
  put(repo, logPath, executed.stdout);
  const delivery = readFileSync(join(repo, 'lib/fix.dart'), 'utf8');
  put(repo, 'lib/fix.dart', '提交验证后被替换的交付文件');
  assert.match(JSON.stringify(call(repo, 'run', ['--work-item', workPath], 2)), /工程验证输入已变化/);
  assert.deepEqual(read(repo, workPath), validating);
  put(repo, 'lib/fix.dart', delivery);
  assert.equal(call(repo, 'run', ['--work-item', workPath]).changed, true);
  const passed = read(repo, workPath);
  assert.equal(passed.globalState, 'PASSED');
  assert.equal(passed.transitionHistory.at(-1).verificationSource, 'automatic');
  assert.match(passed.transitionHistory.at(-1).engineeringInputHash, /^[a-f0-9]{64}$/);
  assert.equal(passed.transitionHistory.at(-1).engineeringInputHash, validating.transitionHistory.at(-1).engineeringInputHash);
  assert.equal(passed.transitionHistory.at(-1).evidence.path, work.evidenceRef.path);
  assert.equal(call(repo, 'run', ['--work-item', workPath]).changed, false);
  assert.deepEqual(read(repo, workPath), passed);
  call(repo, 'transition', ['--work-item', workPath, '--to', 'COMPLETE']);
  const closed = call(repo, 'status', ['--work-item', workPath]);
  assert.equal(closed.metadata.workflowView.completionKind, 'task-complete');
  assert.equal(read(repo, workPath).globalState, 'COMPLETE');
});
