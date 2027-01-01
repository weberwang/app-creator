import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createFixture, readWork, put, putJson, runEngineeringStage } from './controller-fixture.mjs';
import { prepareImplementation, moduleDecision } from './module-phase-fixture.mjs';
import { advanceVisual, inspect, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { canAdvance } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { assertGroupCapabilities } from '../../skills/app-workflow-control/scripts/runtime/production-integrity.mjs';

test('工作范围、实际交付和原始结果缺一不可，补齐后手动推进和自动续作沿用同一判断', async t => {
  const fixture = await createFixture({ type: 'MODULE' });
  const { repo, workPath: workItem } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const request = { repo, workItem };
  const w = await prepareImplementation(repo, workItem);
  await runEngineeringStage(fixture, 'V3');
  const work = loadWork(repo, workItem);
  const plan = w.modulePlanRef.path;
  const groups = w.productionGroupsRef.path;
  const runtime = work.evidenceRoot + '/runtime.json';
  /** 原地逐次注入故障；不能写入新阶段，也不能消耗原有批准。 */
  async function block(message) {
    const status = inspect({ ...request, check: true });
    assert.equal(status.status, 'BLOCKED');
    assert.match(status.blocking.join(' '), message);
    await assert.rejects(advanceVisual({ ...request, to: 'V4' }), message);
    assert.deepEqual(await readWork(repo, workItem), work);
  }
  assert.equal(inspect({ ...request, check: true }).status, 'PASS');
  const original = await readWork(repo, plan);
  await putJson(repo, plan, { ...original, entries: original.entries.map(entry => ({ ...entry, id: 'replaced' })) });
  await block(/V1.*feature/);
  await putJson(repo, plan, original);
  const data = await readWork(repo, groups);
  await putJson(repo, groups, { ...data, groups: data.groups.map(row => ({ ...row, kind: 'service' })) });
  await block(/V2.*main/);
  await putJson(repo, groups, data);
  // 已验证后才出现的新输入必须重新核验，与是否提前登记路径无关。
  const extra = await put(repo, 'assets/unreported.txt', '独立文件');
  await block(/验证后工程内容已变化.*unreported/);
  await rm(join(repo, extra));
  const report = await readWork(repo, runtime);
  const failed = { ...report, observations: report.observations.map(row => ({ ...row, status: 'FAIL' })) };
  await putJson(repo, runtime, failed);
  await block(/不允许人工决定或自填 status/);
  await putJson(repo, runtime, report);
  await advanceVisual({ ...request, to: 'V4' });
  /** 与真实续作相同，从当前文件读入带来源的正式工作项。 */
  function resume() {
    const current = loadWork(repo, workItem);
    return canAdvance({ node: 'scene-production/V1/module-plan', intent: 'advance' },
      'scene-production/V4/runtime-acceptance', true, current, repo, current);
  }
  assert.equal(resume(), true);
  await assert.rejects(transitionWork({ ...request, to: 'PASSED', args: {} }), /验收|审阅|确认/);
  await putJson(repo, runtime, failed);
  assert.equal(resume(), false);
  await putJson(repo, runtime, report);
  assert.equal(resume(), true);
  // 报告和原始观测一起改成另一场运行，也不能把原交接当成这次运行的依据。
  const manifest = await readWork(repo, work.evidenceRef.path);
  const rawPath = manifest.items.find(row => row.category === 'module-observations').path;
  const raw = await readWork(repo, rawPath);
  await putJson(repo, runtime, { ...report, sessionId: 'different-run' });
  await putJson(repo, rawPath, { ...raw, sessionId: 'different-run' });
  assert.equal(resume(), false);
  await assert.rejects(moduleDecision(repo, workItem, 'V4'), /会话/);
  await putJson(repo, runtime, report);
  await putJson(repo, rawPath, raw);
  const approved = await moduleDecision(repo, workItem, 'V4');
  const decision = await readWork(repo, approved.path);
  const slotPath = work.evidenceRoot + '/stage5-card-reviews/' + decision.slotKey + '.json';
  const slot = await readWork(repo, slotPath);
  await putJson(repo, slotPath, { ...slot, submission: undefined });
  const pass = { ...request, to: 'PASSED', args: { decision: approved.path } };
  await assert.rejects(transitionWork(pass), /人工确认/);
  await putJson(repo, slotPath, slot);
  assert.equal((await transitionWork(pass)).status, 'PASS');
});

test('同一模块的空间、界面和服务分别核对，单项豁免不能扩散到其他对象或能力', () => {
  const basisRef = { path: 'plans/objects.json' };
  const plan = { entries: [{ kind: 'state', id: 'active' }] };
  const item = { objectId: 'space', capability: 'display', check: 'layout', reason: '空间对象走三维制作', basisRef };
  const groups = [
    { id: 'space', kind: 'world', stateIds: ['active'], dependsOn: [], exemptions: [item] },
    { id: 'screen', kind: 'hud', stateIds: ['active'], dependsOn: [], art: [{ kind: 'asset' }] },
    { id: 'storage', kind: 'service', stateIds: [], dependsOn: [] },
  ];
  for (const stack of ['threejs', 'unity', 'roblox']) {
    const work = { stack, visual: { modulePlanRef: basisRef, designRoute: 'world-3d' } };
    assertGroupCapabilities(work, plan, { groups });
    assert.throws(() => assertGroupCapabilities(work, plan, { groups, exemptions: [item] }), /模块级豁免/);
    for (const exemption of [item, { ...item, objectId: 'screen' },
      { ...item, objectId: 'screen', capability: 'resource', check: 'import' }]) {
      assert.throws(() => assertGroupCapabilities(work, plan, { groups: [groups[0],
        { ...groups[1], exemptions: [exemption] }, groups[2]] }), /豁免/);
    }
    assert.throws(() => assertGroupCapabilities(work, plan, { groups: [groups[0], { ...groups[1], kind: 'logic' }] }), /分类/);
    assert.throws(() => assertGroupCapabilities(work, plan, { groups, noAssetsReason: '无需制作' }), /无素材/);
  }
});
