/** 三维历史版本测试使用隔离的合成证据，不运行引擎或代替用户验收。 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { captureWorld3DFileSnapshots, collectWorld3DMutableSourcePaths, withWorld3DFileSnapshots } from '../../skills/app-workflow-control/scripts/runtime/world3d-file-snapshots.mjs';
import { collectWorld3DReferences, validateWorld3DStage, world3dFile } from '../../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs';
import { inspectProductionDependencySource } from '../../skills/app-workflow-control/scripts/runtime/production-dependency-inspector.mjs';
import { assertModuleRuntime } from '../../skills/app-workflow-control/scripts/runtime/module-stages.mjs';
import { advanceVisual, assertFunctionBaseline, completeUnit, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { loadProfile } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { bindEvidence, bindImplementation, putJson, readWork, submitPassingUnits } from './controller-fixture.mjs';
import { attachWorld3DPhase, createWorld3DFixture, syntheticCallbacks } from './world3d-fixture.mjs';
import { createCompletedWorld3D, prepareWorld3DStage, runWorld3DEngineering } from './world3d-completed-fixture.mjs';

/** 为不同阶段提供同一隔离执行状态；正式流程由控制器创建该文件。 */
function stateFixture(fixture) {
  fixture.write(`${fixture.work.evidenceRoot}/execution-state.json`, {
    schemaVersion: '1.0', workItemId: fixture.work.workItemId, stack: fixture.work.stack,
  });
}

/** 恢复当前工作项的 ASSETS 封套，验证模型阶段的真实旧版本可被 V3 引用。 */
function archivedAssetWork(fixture) {
  const archive = fixture.read(fixture.work.visual.modelBaselineRef);
  const work = structuredClone(fixture.work);
  work.visual.stage = 'ASSETS';
  work.visual.domainEvidenceRef = archive.world3dModelBaseline.domainEvidenceRef;
  work.assetReviewRef = archive.world3dModelBaseline.assetReviewRef;
  return work;
}

/** 准备 V1、ASSETS 与 V3 的不同阶段快照，阶段记录和人工消息均为合成材料。 */
async function completedFixture(t, { productionRisk = 'low' } = {}) {
  const fixture = createWorld3DFixture(t, { stack: 'unity', productionRisk });
  stateFixture(fixture);
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  attachWorld3DPhase(fixture, 'V3');
  await captureWorld3DFileSnapshots(fixture.repo, archivedAssetWork(fixture));
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  return fixture;
}

test('低空间风险场景不生成灰模即可走完 V3，模型高风险首件与正式运行仍须验证', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity', spatialRisk: 'low', productionRisk: 'high' });
  const { work } = await createCompletedWorld3D(t, { fixture });
  assert.equal(work.globalState, 'COMPLETE');
  assert.equal(work.visual.stage, 'V4');
  assert.equal(fixture.paths.some((path) => path.includes('blockout')), false);
  const contract = fixture.read(work.visual.domainEvidenceRef);
  assert.ok(contract.sampleRef?.sha256);
  assert.equal(fixture.read(contract.formalRunRef).phase, 'formal');
  // 直接制作只免去灰模步骤，已完成的正式运行证据被改写时仍须阻断。
  fixture.write(contract.formalRunRef.path, { phase: 'formal' });
  assert.throws(() => validateWorld3DStage(fixture.repo, work, 'V3', syntheticCallbacks(fixture)), /内容已变化|SHA/);
});

test('同一路径更新灰模后，仅历史上下文可以验证真实 V1 版本', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity' });
  stateFixture(fixture);
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  fixture.write(fixture.contract.blockoutRef.path, '后续阶段的正式场景');
  assert.throws(() => validateWorld3DStage(fixture.repo, fixture.work, 'V1'), /内容已变化/);
  assert.doesNotThrow(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] },
    () => validateWorld3DStage(fixture.repo, fixture.work, 'V1')));
});

test('复用先前生产者的首件时，V3 可使用已验收的本批 ASSETS 场景快照', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity', productionRisk: 'high' });
  stateFixture(fixture);
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  attachWorld3DPhase(fixture, 'ASSETS');
  const sample = fixture.read(fixture.sampleRef);
  const run = fixture.read(sample.runtimeRef);
  const producer = 'previous-high-risk-producer';
  const root = `.workflow-control/evidence/${producer}`;
  // 保留原始观测字节，以更早生产者的证据根和身份登记同一场景与正式模型。
  const commandEvidenceRef = fixture.write(`${root}/command.txt`, readFileSync(resolve(fixture.repo, run.commandEvidenceRef.path)));
  const runtimeRef = fixture.write(`${root}/run.json`, {
    ...run, workItemId: producer, commandEvidenceRef,
    checks: run.checks.map((check) => ({ ...check, evidenceRef: commandEvidenceRef })),
  });
  fixture.sampleRef = fixture.write(`${root}/sample.json`, { ...sample, workItemId: producer, evidenceRoot: root, runtimeRef });
  fixture.assetReviewRef = fixture.write('reviews/reused-first-item.json', {
    ...fixture.read(fixture.assetReviewRef), modelSampleRef: fixture.sampleRef,
  });
  attachWorld3DPhase(fixture, 'V3');
  await captureWorld3DFileSnapshots(fixture.repo, archivedAssetWork(fixture));
  fixture.write(sample.sceneRef.path, 'ASSETS 首件场景路径后续已有新版本');
  assert.doesNotThrow(() => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture)));
});

test('正式场景与模型更新后，旧 V3 仍核验当时版本而当前 V3 必须失败', async (t) => {
  for (const target of ['scene', 'model']) {
    const fixture = await completedFixture(t);
    assert.doesNotThrow(() => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture)));
    const path = target === 'scene' ? fixture.contract.formalSceneRef.path : fixture.model.output;
    fixture.write(path, `后批更新的${target}`);
    assert.throws(() => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture)), /内容已变化/);
    assert.doesNotThrow(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1', 'ASSETS', 'V3'] },
      () => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture))));
  }
});

test('快照丢失或篡改及审批记录变化均阻断历史检查', async (t) => {
  for (const failure of ['missing', 'tampered', 'approval']) {
    const fixture = await completedFixture(t);
    const state = fixture.read({ path: `${fixture.work.evidenceRoot}/execution-state.json` });
    const snapshotPath = state.world3dFileSnapshots.V3[0].snapshotPath;
    if (failure === 'missing') unlinkSync(resolve(fixture.repo, snapshotPath));
    if (failure === 'tampered') writeFileSync(resolve(fixture.repo, snapshotPath), '被篡改的快照');
    if (failure === 'approval') fixture.write(fixture.contract.spaceApprovalRef.path, '被篡改的审批');
    assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1', 'ASSETS', 'V3'] },
      () => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture))), /快照|内容已变化/);
  }
});

test('另一工作项不能借用当前历史上下文的同路径旧文件', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity' });
  stateFixture(fixture);
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  const ref = structuredClone(fixture.contract.blockoutRef);
  const other = structuredClone(fixture.work);
  other.workItemId = 'other-work';
  fixture.write(ref.path, '其他工作项的当前场景');
  assert.doesNotThrow(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] },
    () => world3dFile(fixture.repo, ref, '本工作项灰模', fixture.work)));
  assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] },
    () => world3dFile(fixture.repo, ref, '其他工作项灰模', other)), /内容已变化/);
});

test('不能向执行状态注入审批或原始日志快照掩盖历史记录变化', async (t) => {
  for (const target of ['approval', 'log']) {
    const fixture = await completedFixture(t);
    const ref = target === 'approval' ? fixture.contract.spaceApprovalRef : fixture.logs.command;
    const statePath = `${fixture.work.evidenceRoot}/execution-state.json`;
    const state = fixture.read({ path: statePath });
    const snapshotPath = `${fixture.work.evidenceRoot}/world3d-file-snapshots/${ref.sha256}`;
    fixture.write(snapshotPath, readFileSync(resolve(fixture.repo, ref.path)));
    state.world3dFileSnapshots.V3.push({ ...ref, snapshotPath });
    fixture.write(statePath, state);
    assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1', 'ASSETS', 'V3'] },
      () => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture))), /快照.*(?:无效|业务来源)/);
  }
});

test('已完成阶段缺失 V3 快照时，当前源恰好未改变也不能冒充历史版本', async (t) => {
  const fixture = await completedFixture(t);
  fixture.work.globalState = 'COMPLETE';
  const statePath = `${fixture.work.evidenceRoot}/execution-state.json`;
  const state = fixture.read({ path: statePath });
  delete state.world3dFileSnapshots.V3;
  fixture.write(statePath, state);
  assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1', 'ASSETS', 'V3'] },
    () => validateWorld3DStage(fixture.repo, fixture.work, 'V3', syntheticCallbacks(fixture))), /快照缺少阶段版本/);
});

test('V1 与 ASSETS 完成后不得因当前源未改变而掩盖阶段快照缺失', async (t) => {
  for (const stage of ['V1', 'ASSETS']) {
    const fixture = createWorld3DFixture(t, { stack: 'unity' });
    stateFixture(fixture);
    if (stage === 'ASSETS') attachWorld3DPhase(fixture, stage);
    await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
    fixture.work.globalState = 'PASSED';
    const statePath = `${fixture.work.evidenceRoot}/execution-state.json`;
    const state = fixture.read({ path: statePath });
    delete state.world3dFileSnapshots[stage];
    fixture.write(statePath, state);
    assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: [stage] }, () => {}), /快照缺少阶段版本/);
  }
});

test('已绑定的快照文件及其执行状态受到工作项引用保护', async (t) => {
  const fixture = await completedFixture(t);
  const statePath = `${fixture.work.evidenceRoot}/execution-state.json`;
  const state = fixture.read({ path: statePath });
  const paths = collectWorld3DReferences(fixture.repo, fixture.work);
  assert.ok(paths.includes(statePath));
  for (const entries of Object.values(state.world3dFileSnapshots)) for (const entry of entries) assert.ok(paths.includes(entry.snapshotPath));
});

test('场景规划只把受控业务源列为可编辑，不放宽审批、消费证据和快照路径', async (t) => {
  const fixture = await completedFixture(t);
  const mutable = collectWorld3DMutableSourcePaths(fixture.repo, fixture.work);
  for (const path of [fixture.contract.blockoutRef.path, fixture.contract.formalSceneRef.path, fixture.model.sourceRef, fixture.model.output]) assert.ok(mutable.includes(path), path);
  for (const path of [fixture.contract.spaceApprovalRef.path, fixture.model.consumerEvidenceRef.path, fixture.contract.formalRunRef.path]) assert.ok(!mutable.includes(path), path);
  const state = fixture.read({ path: `${fixture.work.evidenceRoot}/execution-state.json` });
  assert.ok(!mutable.includes(state.world3dFileSnapshots.V3[0].snapshotPath));
});

test('额外试接材料与正式运行绑定不能自动获得规划写入权限', async (t) => {
  const fixture = await completedFixture(t, { productionRisk: 'high' });
  const sample = fixture.read(fixture.contract.sampleRef);
  sample.sourceRefs = [fixture.write('Assets/extra-source.bin', '额外来源')];
  sample.outputs = [fixture.write('Assets/extra-output.bin', '额外产物')];
  fixture.contract.sampleRef = fixture.write('spec/extra-sample.json', sample);
  const run = fixture.read(fixture.contract.formalRunRef);
  run.modelBindings.push({ assetId: '未验收模型', outputRef: fixture.write('Assets/extra-model.bin', '额外模型') });
  fixture.contract.formalRunRef = fixture.write('spec/extra-formal-run.json', run);
  fixture.work.visual.domainEvidenceRef = fixture.write('spec/extra-contract.json', fixture.contract);
  const mutable = collectWorld3DMutableSourcePaths(fixture.repo, fixture.work);
  for (const path of ['Assets/extra-source.bin', 'Assets/extra-output.bin', 'Assets/extra-model.bin', sample.sceneRef.path]) assert.ok(!mutable.includes(path), path);
});

test('同一检查链缓存已验证清单，后续独立检查和快照字节仍重新核验', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity' });
  stateFixture(fixture);
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  const statePath = `${fixture.work.evidenceRoot}/execution-state.json`;
  const state = fixture.read({ path: statePath });
  const snapshotPath = state.world3dFileSnapshots.V1[0].snapshotPath;
  const snapshotBytes = readFileSync(resolve(fixture.repo, snapshotPath));
  withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] }, () => {
    delete state.world3dFileSnapshots.V1;
    fixture.write(statePath, state);
    assert.doesNotThrow(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] },
      () => world3dFile(fixture.repo, fixture.contract.blockoutRef, '灰模', fixture.work)));
    writeFileSync(resolve(fixture.repo, snapshotPath), '损坏的快照');
    assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] },
      () => world3dFile(fixture.repo, fixture.contract.blockoutRef, '灰模', fixture.work)), /内容已变化/);
    writeFileSync(resolve(fixture.repo, snapshotPath), snapshotBytes);
  });
  fixture.work.globalState = 'PASSED';
  assert.throws(() => withWorld3DFileSnapshots(fixture.repo, fixture.work, { historical: true, stages: ['V1'] }, () => {}), /缺少阶段版本/);
});

test('发布冲突失败后只清理本次临时文件，修复冲突可重试', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity' });
  stateFixture(fixture);
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
  const state = fixture.read({ path: `${fixture.work.evidenceRoot}/execution-state.json` });
  const snapshot = state.world3dFileSnapshots.V1[0].snapshotPath;
  writeFileSync(resolve(fixture.repo, snapshot), '已损坏的既有副本');
  await assert.rejects(captureWorld3DFileSnapshots(fixture.repo, fixture.work), /内容已变化/);
  assert.ok(readdirSync(resolve(fixture.repo, fixture.work.evidenceRoot, 'world3d-file-snapshots')).every((name) => !name.endsWith('.tmp')));
  unlinkSync(resolve(fixture.repo, snapshot));
  await captureWorld3DFileSnapshots(fixture.repo, fixture.work);
});
