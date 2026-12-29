import assert from 'node:assert/strict';
import { link, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assertNativeModule } from '../../skills/app-domain-toolkit/scripts/visual/module-contract.mjs';
import { moduleEntryCoverage } from '../../skills/app-domain-toolkit/scripts/visual/module-observations.mjs';
import { advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';

/** 通过真实阶段入口准备隔离项目，仅用合成运行数据验证证据合同。 */
async function runtimeFixture(t) {
  const context = await createFixture({ type: 'MODULE', stack: 'nodejs' });
  const { repo, workPath } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  await prepareImplementation(repo, workPath);
  const work = await runEngineeringStage(context, 'V3');
  const manifest = await readWork(repo, work.evidenceRef.path);
  const runtime = manifest.items.find(row => row.category === 'module-runtime').path;
  const output = manifest.items.find(row => row.category === 'module-observations').path;
  const report = await readWork(repo, runtime);
  const raw = await readWork(repo, output);
  const groups = await readWork(repo, work.productionGroupsRef.path);
  const plan = await readWork(repo, work.modulePlanRef.path);
  /** 复验当前磁盘上独立的实测材料，避免用旧调用返回的数据替换。 */
  function experience() {
    return assertNativeModule(repo, work, 'V3', groups, manifest, plan);
  }
  return { repo, workPath, manifest, runtime, output, report, raw, experience };
}

test('无显示模块在 V3 拒绝逐行失败、工程附件、自报通过和旧包，恢复真实结构后进入 V4', async t => {
  const { repo, workPath, manifest, runtime, output, report, raw, experience } = await runtimeFixture(t);
  const [row] = report.observations;
  const engineering = { path: manifest.items[0].path };
  /** 故意在同一轮提交失败记录，拒绝后仍须留在 V3 允许修复。 */
  async function advance() {
    return advanceVisual({ repo, workItem: workPath, to: 'V4' });
  }
  for (const patch of [{ status: 'FAIL', outputRef: engineering }, { outputRef: engineering }, { status: 'FAIL' },
    { verdict: 'PASS' }, { result: 'PASS' }, { consumer: '其他模块' }]) {
    await putJson(repo, runtime, { ...report, observations: [{ ...row, ...patch }] });
    await assert.rejects(advance(), /独立 PASS|结论|原始观测/);
    assert.equal((await readWork(repo, workPath)).moduleStage, 'V3');
  }
  await putJson(repo, runtime, report);
  await putJson(repo, output, { status: 'PASS' });
  await assert.rejects(advance(), /结论/);
  await putJson(repo, output, { ...raw, implementationPackageRef: { path: 'old-package.json' } });
  await assert.rejects(advance(), /执行包/);
  await putJson(repo, output, raw);
  assert.deepEqual(experience(), { sessionId: report.sessionId, entryRef: raw.entryRef, entryPoint: raw.entryPoint, unverified: [],
    coverage: [{ groupId: 'main', consumer: row.consumer, action: row.action, result: row.result,
      sourceRef: raw.observations[0].sourceRef, entryKeys: ['function:feature'], durationMs: 10, budgetMs: 16 }] });
  await advance();
  assert.equal((await readWork(repo, workPath)).moduleStage, 'V4');
  // 阶段推进通过后也不得用同路径的篡改记录送审，修复后才可用临时项目的模拟决定。
  await putJson(repo, output, { ...raw, observations: [{ ...raw.observations[0], status: 'FAIL' }] });
  await assert.rejects(moduleDecision(repo, workPath, 'V4'), /结论/);
  await putJson(repo, output, raw);
  assert.ok((await moduleDecision(repo, workPath, 'V4')).path);
});

test('原始记录逐项核对来源、会话、条目、操作、性能和未验证范围，拒绝重复文件', async t => {
  const { repo, output, manifest, raw, experience } = await runtimeFixture(t);
  const [sample] = raw.observations;
  for (const patch of [{ status: 'FAIL' }, { workItemId: 'other' }, { stack: 'other' }, { objectId: 'other' }, { hostId: 'other' }, { productionGroupsRef: { path: 'old' } },
    { sessionId: 'other' }, { entryPoint: 'PASS' }, { entryRef: { path: 'missing-file' } }, { unverified: ['performance'] }, { unverified: undefined },
    { observations: [] }, { observations: [sample, sample] }, { visualRestoration: {} }]) {
    await putJson(repo, output, { ...raw, ...patch });
    assert.throws(experience, /V3/);
  }
  for (const patch of [{ status: 'FAIL' }, { groupId: 'unknown' }, { stateId: 'other' }, { sourceRef: { path: 'wrong' } },
    { action: '替换触发' }, { result: '没有收到回调' }, { entryKeys: [] }, { entryKeys: ['function:other'] },
    { startMs: -1 }, { endMs: 0 }, { endMs: 17 }, { budgetMs: '16' }, { budgetMs: undefined }]) {
    await putJson(repo, output, { ...raw, observations: [{ ...sample, ...patch }] });
    assert.throws(experience, /V3/);
  }
  await putJson(repo, output, raw);
  const item = manifest.items.find(row => row.category === 'module-observations');
  for (const category of ['module-observations', 'tests', 'runtime-capture']) {
    manifest.items.push({ ...item, category });
    assert.throws(experience, /独立 PASS/);
    manifest.items.pop();
  }
  await link(join(repo, output), join(repo, 'also-engineering.json'));
  assert.throws(experience, /独立 PASS/);
  await rm(join(repo, 'also-engineering.json'));
  assert.doesNotThrow(experience);
});

test('冻结组按状态、转换两端、控件与反馈确定 V1 条目，多组歧义须在交接时消除', () => {
  const plan = { groups: [
    { id: 'shell', entryKeys: ['transition:open'] }, { id: 'button', feedbackEvents: [{ event: 'click', functionId: 'show' }] },
  ], states: [{ stateId: 'a', groupIds: ['shell', 'button'] }, { stateId: 'b', groupIds: ['shell'] }] };
  const modulePlan = { entries: [
    { kind: 'state', id: 'a' }, { kind: 'state', id: 'b' },
    { kind: 'transition', id: 'open', fromStateId: 'a', toStateId: 'b' },
    { kind: 'element', id: 'button' }, { kind: 'function', id: 'show', stateId: 'a' },
  ], controls: [{ id: 'button', stateId: 'a' }] };
  const coverage = moduleEntryCoverage('', plan, modulePlan);
  assert.deepEqual(coverage.get('["shell","a"]'), ['state:a', 'transition:open']);
  assert.deepEqual(coverage.get('["shell","b"]'), ['state:b', 'transition:open']);
  assert.deepEqual(coverage.get('["button","a"]'), ['state:a', 'element:button', 'function:show']);
  plan.groups[0].entryKeys = ['function:show'];
  assert.throws(() => moduleEntryCoverage('', plan, modulePlan), /entryKeys|覆盖/);
  plan.groups[0].entryKeys = ['transition:open'];
  modulePlan.entries.push({ kind: 'step', id: 'confirm', stateId: 'a' });
  assert.throws(() => moduleEntryCoverage('', plan, modulePlan), /step:confirm.*entryKeys/);
  plan.groups[0].entryKeys.push('step:confirm');
  assert.doesNotThrow(() => moduleEntryCoverage('', plan, modulePlan));
});
