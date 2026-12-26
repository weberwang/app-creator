import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { DISPLAY_CHECKS } from '../../skills/app-workflow-control/scripts/runtime/change-display.mjs';
import { readTargetSteps } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { isRepairedTarget, needsRemeasure, repairHistory } from '../../skills/app-workflow-control/scripts/runtime/target-repair.mjs';
import { advanceVisual, assessChange, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation, prepareRuntimeReview } from './module-phase-fixture.mjs';
import { targetBrief, targetStep } from './target-fixture.mjs';

/** 使用正式的交稿、卡片审批与冻结入口，所有输入均在单独的合成项目中生成。 */
async function fixture(t, stage) {
  const { repo, workPath: workItem } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const prepare = stage === 'V3' ? prepareImplementation : prepareRuntimeReview;
  const work = await prepare(repo, workItem);
  const steps = readTargetSteps(repo, work);
  const { components } = await readWork(repo, steps.layout.result.decompositionRef.path);
  const { decisions } = await readWork(repo, steps.layout.result.layoutRef.path);
  return { repo, workItem, work, steps, layout: { components, decisions }, groups: steps.assets.result.groupsRef.path };
}

/** 先取实际影响摘要，补全显示评估，再经工作项锁重算，避免测试绕过变更确认。 */
async function assess({ repo, workItem }, repairCause, adjust = []) {
  const body = { repairCause, reason: '复核原稿并纠正 ' + repairCause, groupIds: ['main'] };
  const spec = await putJson(repo, 'repair.json', body);
  const { impact } = assessChange({ repo, workItem, spec }).metadata;
  const display = { adjust, verify: DISPLAY_CHECKS.filter(key => !adjust.includes(key)), reason: '核对原图和正式分组' };
  body.assessment = { basisSha256: impact.basisSha256, display };
  await putJson(repo, spec, body);
  return { repo, workItem, spec };
}

/** 每轮使用控制器本次生成的正式组交接，旧 V2.5 文件只用于检查失效行为。 */
async function freeze(binding) {
  const { repo, workItem } = binding;
  const { productionGroupsRef } = await targetStep(binding, 'freeze');
  await advanceVisual({ repo, workItem, to: 'V3', groups: productionGroupsRef.path });
  return loadWork(repo, workItem);
}

test('V4 同稿重拆保留原批准，拒绝改变根因、跨组换稿、恢复下游和冒用失效批准', async t => {
  const binding = await fixture(t, 'V4');
  const { repo, workItem, steps, work, groups, layout } = binding;
  const args = await assess(binding, 'layout', ['layout']);
  const body = await readWork(repo, args.spec);
  for (const patch of [{ repairCause: 'unknown' }, { scope: 'implementation' }, { changes: [] }]) {
    await putJson(repo, args.spec, { ...body, ...patch });
    assert.throws(() => assessChange(args), /repairCause/);
  }
  await putJson(repo, args.spec, { ...body, repairCause: 'assets' });
  await assert.rejects(reviseModule(args), /重新执行 assess-change/);
  await putJson(repo, args.spec, body);
  assert.equal((await reviseModule(args)).metadata.nextStep, 'layout');
  const revised = loadWork(repo, workItem);
  assert.equal(revised.visual.stage, 'V2');
  assert.deepEqual(revised.visual.targetProgressRef, steps.master.ref);
  assert.equal(revised.reviewStageRoots.V2, work.reviewStageRoots.V2);
  assert.equal(revised.productionGroupsRef, undefined);
  assert.equal(revised.moduleRunRef, undefined);
  assert.equal(revised.visual.moduleRuntimeRef, undefined);
  assert.equal(revised.implementationPackageRef, null);
  assert.equal(revised.evidenceRef, null);
  for (const ref of [steps.layout.ref, steps.layout.result.layoutRef, steps.assets.ref, steps.assets.result.manifestRef,
    steps.preview.ref, steps.preview.result.assembledPreviewRef, steps.preview.result.fidelityRef, steps.freeze.ref, work.productionGroupsRef,
    work.moduleRunRef, work.evidenceRef, work.implementationPackageRef]) {
    assert.ok(revised.invalidatedRefs.some(row => row.path === ref.path), ref.path);
  }
  const tampered = structuredClone(revised);
  tampered.visual.targetProgressRef = steps.preview.ref;
  await putJson(repo, workItem, tampered);
  assert.throws(() => loadWork(repo, workItem), /失效|作废/);
  await putJson(repo, workItem, revised);
  const approval = steps.layout.result.designDecisionRef;
  const original = await readFile(join(repo, approval.path));
  await putJson(repo, approval.path, { decision: 'APPROVED' });
  assert.throws(() => loadWork(repo, workItem), /摘要|用户决定|不一致/);
  await put(repo, approval.path, original);
  for (const step of ['brief', 'master', 'remeasure']) await assert.rejects(targetStep(binding, step, {}), /同稿返修/);
  const changed = structuredClone(layout);
  changed.components[0].elementIds = ['other'];
  await assert.rejects(targetStep(binding, 'layout', changed), /同稿|要素/);
  layout.decisions[0].axisAlignment.horizontal = 'left';
  const rebuilt = await targetStep(binding, 'layout', layout);
  assert.deepEqual(rebuilt.designDecisionRef, approval);
  const changedGroups = await readWork(repo, groups);
  changedGroups.groups[0].art[0].color = '#ff0000';
  const replacement = await putJson(repo, 'changed-groups.json', changedGroups);
  await assert.rejects(targetStep(binding, 'assets', { assets: [] }, replacement), /同稿/);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  const next = await freeze(binding);
  assert.notDeepEqual(next.productionGroupsRef, work.productionGroupsRef);
  assert.deepEqual(readTargetSteps(repo, next).master.ref, steps.master.ref);
  for (const cause of ['implementation', 'capture']) {
    await reviseModule(await assess(binding, cause));
    const active = loadWork(repo, workItem);
    assert.equal(active.visual.stage, 'V3');
    assert.deepEqual(active.visual.targetProgressRef, next.visual.targetProgressRef);
    assert.deepEqual(active.productionGroupsRef, next.productionGroupsRef);
    assert.equal(isRepairedTarget(repo, active), true);
  }
  assert.deepEqual(repairHistory(repo, loadWork(repo, workItem)).map(row => row.cause), ['layout', 'implementation', 'capture']);
});

test('V3 测量返修只在原图上持续更正几何，要求重测后再拆解并交接', async t => {
  const binding = await fixture(t, 'V3');
  const { repo, workItem, steps, layout, groups } = binding;
  await reviseModule(await assess(binding, 'measurement', ['position', 'size']));
  const revised = loadWork(repo, workItem);
  assert.equal(needsRemeasure(repo, revised, steps.master.result), true);
  await assert.rejects(targetStep(binding, 'layout', layout), /重测|remeasure/);
  const { measurements } = await readWork(repo, steps.master.result.measurementsRef.path);
  const invalid = structuredClone(measurements);
  invalid.regions[0].id = 'unrelated';
  await assert.rejects(targetStep(binding, 'remeasure', { measurements: invalid, reason: '更换内容' }), /同稿|换件|对象/);
  for (const offset of [4, 8]) {
    const bounds = { ...layout.components[0].bounds, x: offset, width: layout.components[0].bounds.width - offset };
    measurements.regions[0].bounds = bounds;
    measurements.regions[0].visibleBounds = bounds;
    await targetStep(binding, 'remeasure', { measurements, reason: '修正左边缘' });
  }
  const now = loadWork(repo, workItem);
  const current = readTargetSteps(repo, now);
  assert.equal(needsRemeasure(repo, now, current.master.result), false);
  assert.deepEqual(current.master.result.masterRef, steps.master.result.masterRef);
  assert.deepEqual(current.master.result.reviewManifestRef, steps.master.result.reviewManifestRef);
  layout.components[0].bounds = measurements.regions[0].bounds;
  const fixed = await targetStep(binding, 'layout', layout);
  assert.deepEqual(fixed.designDecisionRef, steps.layout.result.designDecisionRef);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  assert.equal((await freeze(binding)).visual.stage, 'V3');
});

test('已验收模块按预览、素材各自的前序恢复，改设计则清除旧链并要求新稿', async t => {
  const binding = await fixture(t, 'V4');
  const { repo, workItem, steps, groups } = binding;
  const decision = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: decision.path } });
  await transitionWork({ repo, workItem, to: 'COMPLETE', args: {} });
  await reviseModule(await assess(binding, 'preview'));
  const preview = loadWork(repo, workItem);
  assert.equal(preview.moduleAcceptanceRef, undefined);
  assert.ok(preview.invalidatedRefs.some(row => row.path === decision.path));
  assert.deepEqual(preview.visual.targetProgressRef, steps.assets.ref);
  await assert.rejects(targetStep(binding, 'assets', { assets: [] }, groups), /同稿返修/);
  await targetStep(binding, 'preview');
  await freeze(binding);
  await reviseModule(await assess(binding, 'assets'));
  assert.deepEqual(loadWork(repo, workItem).visual.targetProgressRef, steps.layout.ref);
  await assert.rejects(targetStep(binding, 'layout', binding.layout), /同稿返修/);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  await freeze(binding);
  await reviseModule(await assess(binding, 'design', ['appearance']));
  const fresh = loadWork(repo, workItem);
  assert.equal(fresh.visual.targetProgressRef, undefined);
  assert.equal(fresh.reviewStageRoots.V2, undefined);
  assert.equal(isRepairedTarget(repo, fresh), false);
  await assert.rejects(targetBrief(binding, { mode: 'reuse', scope: 'local', reason: '尝试沿用' }), /mode=new/);
  const master = await targetStep(binding, 'master', await targetBrief(binding));
  assert.equal(master.nextStep, 'review');
  assert.notDeepEqual(master.masterRef, steps.master.result.masterRef);
});
