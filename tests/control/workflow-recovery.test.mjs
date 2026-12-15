import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { approveRelease, createFixture, prepareFormalVisualFixture, putJson, readWork, readyForRelease, runEngineeringStage } from './controller-fixture.mjs';
import { prepareFlutterModuleV4, prepareFlutterModuleV5 } from './module-design-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { initializeWork, inspect, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { commitWorkshopReset, planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';

/** 通过实际 CLI 读写临时项目，拒绝以直接修改门值模拟恢复。 */
function command({ repo, workPath }, name, args = [], exitCode = 0) {
  const cli = resolve('skills/app-workflow-control/scripts/workflow-control.mjs');
  const result = spawnSync(process.execPath, [cli, name, '--repo', repo, '--work-item', workPath, ...args],
    { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, exitCode, result.stderr || result.stdout);
  return JSON.parse(result.stdout || result.stderr);
}

/** 仅评估本轮范围、基线和方案，外部动作与工程通过仍走独立证据门。 */
function assessments(...gates) {
  return Object.fromEntries(gates.map((gate) => [gate, { status: 'PASS', reason: '核对本轮范围、依赖、验收标准和本地执行边界' }]));
}

/** 使用不同文件保留往轮计划和覆盖证据。 */
async function plan(context, name) {
  const { repo, workPath } = context;
  const executionUnits = [{ unitId: 'scope', owner: 'test', paths: ['lib/scope.dart'], acceptanceCommands: ['node --version'] }];
  const path = await putJson(repo, 'docs/' + name + '.json', {
    executionUnits, gateAssessments: assessments('F0', 'F1', 'F2'),
    systemCoverage: createSystemCoverage(repo, loadWork(repo, workPath), executionUnits),
  });
  return command(context, 'plan', ['--spec', path]);
}

/** 通过控制器提交复核结论，避免手写门值绕过状态检查。 */
async function assess(context, gateAssessments) {
  const spec = await putJson(context.repo, 'docs/reassess.json', { gateAssessments });
  command(context, 'reassess', ['--spec', spec]);
}

test('需求返工只能从唯一入口恢复，补交计划不替代显式解决或重用旧执行记录', async (t) => {
  const c = await createFixture({ type: 'MODULE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  await plan(c, 'original');
  command(c, 'run');
  command(c, 'transition', ['--to', 'IMPLEMENTING']);
  const previous = loadWork(c.repo, c.workPath);
  command(c, 'transition', ['--to', 'RETURN', '--affected-scope', 'requirements', '--reason', '输入范围变化']);
  const blocked = command(c, 'check', [], 2);
  assert.match(blocked.blocking.join(' '), /F0/);
  assert.equal(blocked.next.length, 1);
  assert.match(blocked.next[0], /--return-resolution.*BASELINE/);
  assert.doesNotMatch(blocked.next[0], /PROPOSAL|REVIEW/);
  command(c, 'transition', ['--to', 'BASELINE', '--return-resolution', '证据尚缺'], 2);
  await plan(c, 'revised');
  const pending = loadWork(c.repo, c.workPath);
  assert.equal(pending.globalState, 'RETURN');
  assert.notEqual(pending.evidenceRoot, previous.evidenceRoot);
  assert.equal(pending.gateStatus.F3, 'NOT_RUN');
  assert.equal(pending.gateStatus.F4, 'NOT_RUN');
  assert.equal(command(c, 'check', [], 2).status, 'BLOCKED');
  command(c, 'transition', ['--to', 'REVIEW', '--return-resolution', '跳过基线'], 2);
  command(c, 'transition', ['--to', 'BASELINE', '--return-resolution', '重新核对目标、范围和权限']);
  assert.equal(command(c, 'run').status, 'STOPPED');
  command(c, 'transition', ['--to', 'IMPLEMENTING']);
  assert.equal((await readWork(c.repo, pending.evidenceRoot + '/execution-state.json')).units[0].status, 'PENDING');
});

test('V2 返工无需提前冻结实施包，显式补交 F2 后 run 与状态只引导相邻视觉阶段', async (t) => {
  const c = await createFixture({ type: 'PAGE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  await prepareFormalVisualFixture(c);
  command(c, 'visual-stage', ['--to', 'V2']);
  assert.equal(command(c, 'run').status, 'STOPPED');
  assert.equal(loadWork(c.repo, c.workPath).globalState, 'PROPOSAL');
  command(c, 'transition', ['--to', 'RETURN', '--affected-scope', 'visual:V2', '--reason', '修改画面方案']);
  const result = command(c, 'check', [], 2);
  assert.match(result.blocking.join(' '), /F2/);
  assert.match(result.next.join(' '), /reassess.*--return-resolution.*REVIEW/);
  const pending = loadWork(c.repo, c.workPath);
  for (const gateAssessments of [assessments('F4'), assessments('F3'), {}, { F2: { status: 'PASS', reason: ' ' } }]) {
    const spec = await putJson(c.repo, 'recheck.json', { gateAssessments });
    command(c, 'reassess', ['--spec', spec], 2);
    assert.deepEqual(loadWork(c.repo, c.workPath), pending);
  }
  const spec = await putJson(c.repo, 'recheck.json', { gateAssessments: assessments('F2') });
  command(c, 'reassess', ['--spec', spec]);
  const returned = loadWork(c.repo, c.workPath);
  assert.equal(returned.globalState, 'RETURN');
  assert.equal(returned.implementationPackageRef, null);
  assert.deepEqual(returned.transitionHistory.at(-1).gateAssessments, assessments('F2'));
  command(c, 'transition', ['--to', 'REVIEW', '--return-resolution', '按本轮已评估方案恢复出稿']);
  for (const name of ['status', 'run', 'check']) {
    const next = command(c, name).next.join(' ');
    assert.match(next, /visual-stage --to V3/);
    assert.doesNotMatch(next, /IMPLEMENTING|VALIDATING|Implementation Package/);
  }
  for (const target of ['IMPLEMENTING', 'VALIDATING']) command(c, 'transition', ['--to', target], 2);
});

test('V4 通过后拒绝误入集成、发布和关闭，原状态仍能直接进入 V5', async (t) => {
  const c = await createFixture({ type: 'PAGE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  await prepareFlutterModuleV5(c, { beforeAdvance: async (passed) => {
    const advice = command(c, 'status').next.join(' ');
    assert.match(advice, /visual-stage --to V5/);
    assert.doesNotMatch(advice, /INTEGRATING|RELEASE_APPROVAL_REQUIRED|COMPLETE/);
    for (const to of ['INTEGRATING', 'RELEASE_APPROVAL_REQUIRED', 'COMPLETE']) {
      await assert.rejects(transitionWork({ repo: c.repo, workItem: c.workPath, to, args: {} }), /V5/);
      assert.deepEqual(loadWork(c.repo, c.workPath), passed);
    }
  } });
  assert.equal(loadWork(c.repo, c.workPath).visual.stage, 'V5');
  // 回退链每轮只补交被清空的结论。V5/V4 仍须实施，V3/V1 继续下一设计阶段。
  for (const [stage, advice] of [['V5', /Implementation Package/], ['V4', /Implementation Package/],
    ['V3', /visual-stage --to V4/], ['V1', /visual-stage --to V2/]]) {
    command(c, 'transition', ['--to', 'RETURN', '--affected-scope', 'visual:' + stage, '--reason', '复核当前阶段的输入']);
    const pending = loadWork(c.repo, c.workPath);
    assert.equal(pending.visual.stage, stage);
    if (pending.gateStatus.F2 !== 'PASS') {
      const spec = await putJson(c.repo, 'recheck-' + stage + '.json', { gateAssessments: assessments('F2') });
      command(c, 'reassess', ['--spec', spec]);
    }
    command(c, 'transition', ['--to', 'REVIEW', '--return-resolution', '已核对本轮恢复条件']);
    const result = command(c, 'status');
    assert.equal(result.status, 'PASS', result.blocking.join(' '));
    assert.match(result.next.join(' '), advice);
    if (stage === 'V3') {
      assert.match(command(c, 'run').next.join(' '), advice);
      // V2 归档只能帮助恢复审阅，缺少新拆解材料时不能直接推进或写回旧证据。
      command(c, 'visual-stage', ['--to', 'V4'], 2);
      const current = loadWork(c.repo, c.workPath);
      assert.equal(current.visual.stage, 'V3');
      assert.equal(current.visual.domainEvidenceRef, undefined);
    }
  }
});

test('未启动的模块提前重置后仍须先调查范围，不能只补交 F1 越过 F0', async (t) => {
  const c = await createFixture({ type: 'MODULE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  const work = loadWork(c.repo, c.workPath);
  await commitWorkshopReset(c.repo, c.workPath, planWorkshopReset(c.repo, c.workPath, work, work.stageId, '提前调整方案'));
  assert.match(command(c, 'check', [], 2).next[0], /F0.*F1.*PROPOSAL/);
  const spec = await putJson(c.repo, 'baseline.json', { gateAssessments: assessments('F1') });
  command(c, 'reassess', ['--spec', spec]);
  const resume = ['--to', 'PROPOSAL', '--return-resolution', '核对实施方案'];
  assert.match(command(c, 'transition', resume, 2).blocking.join(' '), /F0/);
  const scope = await putJson(c.repo, 'scope.json', { gateAssessments: assessments('F0') });
  command(c, 'reassess', ['--spec', scope]);
  command(c, 'transition', resume);
  assert.equal(loadWork(c.repo, c.workPath).globalState, 'PROPOSAL');
});

test('上游结论撤回后，状态、检查和实际迁移都停在原阶段，复核后可继续', async (t) => {
  const c = await createFixture({ type: 'MODULE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  await assess(c, assessments('F0', 'F1', 'F2'));
  for (const [state, gate, to] of [['BASELINE', 'F0', 'PROPOSAL'], ['PROPOSAL', 'F1', 'REVIEW']]) {
    command(c, 'transition', ['--to', state]);
    await assess(c, { [gate]: { status: 'FAIL', reason: '核对发现上游范围已经变化' } });
    const before = loadWork(c.repo, c.workPath);
    for (const name of ['status', 'check', 'run']) {
      const result = command(c, name, [], name === 'status' ? 0 : 2);
      assert.equal(result.status, 'BLOCKED');
      assert.match(result.blocking.join(' '), new RegExp(gate));
      assert.match(result.next.join(' '), /reassess/);
      assert.doesNotMatch(result.next.join(' '), /可按门禁显式迁移/);
    }
    assert.match(command(c, 'transition', ['--to', to], 2).blocking.join(' '), new RegExp(gate));
    assert.deepEqual(loadWork(c.repo, c.workPath), before);
    await assess(c, assessments(gate));
  }
  command(c, 'transition', ['--to', 'REVIEW']);
});

test('V1 至 V3 材料齐备后撤回 F1，出稿与相邻推进都不能跳过复核', async (t) => {
  const c = await createFixture({ type: 'PAGE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  const final = await prepareFlutterModuleV4(c, { beforeDesignAdvance: async (to) => {
    if (to === 'V2') command(c, 'run');
    await assess(c, { F1: { status: 'NOT_RUN', reason: '本次基线需要重新核对' } });
    const before = loadWork(c.repo, c.workPath);
    assert.match(command(c, 'check', [], 2).blocking.join(' '), /F1/);
    if (to === 'V3') assert.match(command(c, 'check-visual-draft', [], 2).blocking.join(' '), /F1/);
    assert.match(command(c, 'visual-stage', ['--to', to], 2).blocking.join(' '), /F1/);
    assert.deepEqual(loadWork(c.repo, c.workPath), before);
    await assess(c, assessments('F1'));
  } });
  assert.equal(final.visual.stage, 'V4');
});

test('V1 已启动执行时先完成验证，推进 V2 前重验已通过的证据', async (t) => {
  const c = await createFixture({ type: 'PAGE' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  await prepareFormalVisualFixture(c);
  command(c, 'run');
  const passed = await runEngineeringStage(c, 'V1', { beforePassed: async (validating) => {
    assert.match(command(c, 'visual-stage', ['--to', 'V2'], 2).blocking.join(' '), /PASSED/);
    assert.deepEqual(loadWork(c.repo, c.workPath), validating);
  } });
  const path = passed.evidenceRef.path;
  const evidence = await readWork(c.repo, path);
  await putJson(c.repo, path, { ...evidence, items: [] });
  command(c, 'visual-stage', ['--to', 'V2'], 2);
  assert.deepEqual(loadWork(c.repo, c.workPath), passed);
  await putJson(c.repo, path, evidence);
  command(c, 'visual-stage', ['--to', 'V2']);
});

test('轻量任务在补门前暂停可原路恢复，恢复不会批准任何门或直接开放实施', async (t) => {
  const { repo } = await createFixture({ type: 'MODULE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const result = await initializeWork({ repo, args: { type: 'MODULE', id: 'light', stack: 'flutter', mode: 'light', objective: '独立修复' } });
  const c = { repo, workPath: result.metadata.workItemPath };
  const initial = loadWork(repo, c.workPath);
  command(c, 'transition', ['--to', 'BLOCKED', '--reason', '等待范围说明']);
  command(c, 'transition', ['--to', 'REVIEW', '--return-resolution', '已收到说明']);
  assert.deepEqual(loadWork(repo, c.workPath).gateStatus, initial.gateStatus);
  assert.match(command(c, 'check', [], 2).blocking.join(' '), /F0/);
  command(c, 'transition', ['--to', 'IMPLEMENTING'], 2);
});

test('游戏项目从暂停发起普通 RETURN 不写坏工作项，保留专用回退路径', async (t) => {
  const c = await createFixture({ type: 'PROJECT', stack: 'phaser' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  command(c, 'transition', ['--to', 'BLOCKED', '--reason', '等待立项意见']);
  const pending = loadWork(c.repo, c.workPath);
  const result = command(c, 'transition', ['--to', 'RETURN', '--reason', '更改需求', '--affected-scope', 'requirements'], 2);
  assert.match(result.blocking.join(' '), /game-stage --return-to/);
  assert.deepEqual(loadWork(c.repo, c.workPath), pending);
  command(c, 'transition', ['--to', 'INTAKE', '--return-resolution', '收到意见']);
  command(c, 'game-stage', ['--return-to', '1', '--reason', '调整构想']);
  assert.equal(loadWork(c.repo, c.workPath).gameReturnReason, '调整构想');
});

test('发布中断只能恢复同一已批准动作，重验 F4 与工程依据，禁止通用回滚', async (t) => {
  const c = await createFixture({ type: 'RELEASE', releaseIntent: 'publish' });
  t.after(() => rm(c.repo, { recursive: true, force: true }));
  const work = await readyForRelease(c);
  approveRelease(work);
  await putJson(c.repo, c.workPath, work);
  const input = { repo: c.repo, workItem: c.workPath };
  await transitionWork({ ...input, to: 'RELEASING', args: {} });
  await transitionWork({ ...input, to: 'BLOCKED', args: { reason: '平台回执延迟' } });
  const pending = loadWork(c.repo, c.workPath);
  assert.match(inspect(input).next.join(' '), /核实.*RELEASING/);
  assert.match(command(c, 'rebind-upstream', ['--reason', '替换发布依据'], 2).blocking.join(' '), /发布/);
  await assert.rejects(transitionWork({ ...input, to: 'RETURN', args: { reason: '更改目标', 'affected-scope': 'implementation' } }), /发布/);
  assert.deepEqual(loadWork(c.repo, c.workPath), pending);
  const resume = { ...input, to: 'RELEASING', args: { 'return-resolution': '已核实平台记录，继续等待原动作的回执' } };
  for (const edit of [
    (value) => { value.action.target = value.action.approval.target = 'other-store'; },
    (value) => { value.action.approval.userMessageRef = 'chat://other'; },
    (value) => { value.gateStatus.F4 = 'NOT_RUN'; },
    (value) => { value.gateStatus.F3 = 'FAIL'; },
  ]) {
    const changed = structuredClone(pending);
    edit(changed);
    await putJson(c.repo, c.workPath, changed);
    await assert.rejects(transitionWork(resume), /发布|F4|F3/);
    assert.deepEqual(loadWork(c.repo, c.workPath), changed);
  }
  await putJson(c.repo, c.workPath, pending);
  const result = await transitionWork(resume);
  assert.match(result.next.join(' '), /回执.*不得重复/);
  const recovered = loadWork(c.repo, c.workPath);
  assert.equal(recovered.globalState, 'RELEASING');
  assert.equal(recovered.blockedRecord, null);
  assert.deepEqual(recovered.action, work.action);
  assert.equal(recovered.evidenceRoot, work.evidenceRoot);
  assert.match(command(c, 'run').next.join(' '), /release-result.*不得重复发布/);
  assert.equal(inspect({ ...input, check: true }).status, 'BLOCKED');
});
