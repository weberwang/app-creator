import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { createFixture, putJson, readWork } from './controller-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { transitionWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { planWorkshopReset, commitWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';

/** 复现基础工程在首次提交工作计划之前重置，不能通过直接改写门禁来恢复。 */
test('阶段四提前重置后可补交首次计划，仍须通过 F1 并显式恢复方案阶段', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'FOUNDATION', stack: 'cocos' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const initial = loadWork(repo, workPath);
  assert.equal(initial.globalState, 'INTAKE');
  assert.equal(initial.implementationPackageRef, null);
  const reset = planWorkshopReset(repo, workPath, initial, 'foundation-engineering', '提前审阅了实体，回到风格选稿');
  await withWorkLock(repo, workPath, () => commitWorkshopReset(repo, workPath, reset));
  const returned = await readWork(repo, workPath);
  assert.equal(returned.globalState, 'RETURN');
  assert.equal(returned.returnRecord.affectedScope, 'stage:foundation-engineering');
  assert.equal(returned.returnRecord.returnState, 'PROPOSAL');
  assert.notEqual(returned.evidenceRoot, initial.evidenceRoot);

  // 未通过 F1 时拒绝恢复，且不消费这次返工记录。
  const recovery = { repo, workItem: workPath, to: 'PROPOSAL', args: { 'return-resolution': '范围已核实，恢复美术选稿' } };
  await assert.rejects(transitionWork(recovery), /F1/);
  assert.equal((await readWork(repo, workPath)).returnRecord.resolvedAt, null);
  const executionUnits = [{ unitId: 'foundation', owner: 'test-owner',
    paths: ['assets/scripts/foundation/CompositionRoot.ts'], acceptanceCommands: ['node --version'] }];
  const planPath = await putJson(repo, 'spec/first-plan.json', {
    executionUnits, systemCoverage: createSystemCoverage(repo, returned, executionUnits),
    gateAssessments: {
      F0: { status: 'PASS', reason: '仅建立本地 Cocos 启动入口，不触发宿主发布。' },
      F1: { status: 'PASS', reason: '核对模板、启动入口职责和本地验收范围。' },
    },
  });
  const result = await prepareWorkRecords({ repo, workItem: workPath, planPath });
  assert.equal(result.status, 'PASS');
  const planned = await readWork(repo, workPath);
  assert.equal(planned.globalState, 'RETURN');
  assert.equal(planned.gateStatus.F1, 'PASS');
  assert.ok(planned.implementationPackageRef);
  assert.equal((await transitionWork(recovery)).status, 'PASS');
  const recovered = await readWork(repo, workPath);
  assert.equal(recovered.globalState, 'PROPOSAL');
  assert.ok(recovered.returnRecord.resolvedAt);
  assert.equal(recovered.gateStatus.F2, 'NOT_RUN');
});
