/** 这些测试验证无图三维合同及冻结身份；合成记录不声称真实运行或人工确认。 */
import assert from 'node:assert/strict';
import { linkSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import {
  collectWorld3DReferences, readWorld3DContract, validateWorld3DBaseline, validateWorld3DProductionBasis,
  validateWorld3DModel, validateWorld3DStage, world3dScopeIds,
} from '../../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs';
import { createWorld3DFixture, attachWorld3DPhase, syntheticCallbacks } from './world3d-fixture.mjs';
import { validateProductionScope } from '../../skills/app-workflow-control/scripts/runtime/production-scope.mjs';
import { validateProductionIntegrationScope } from '../../skills/app-workflow-control/scripts/runtime/production-coverage.mjs';
import { invalidateWorld3DVisual } from '../../skills/app-workflow-control/scripts/runtime/world3d-lifecycle.mjs';
import { collectWorkReferencePaths } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { collectWorld3DMutableSourcePaths } from '../../skills/app-workflow-control/scripts/runtime/world3d-file-snapshots.mjs';

/** 以新文件重新冻结修改后的封套，避免仅测出封套本身的摘要变化。 */
function rebind(fixture, contract) {
  fixture.sequence += 1;
  fixture.work.visual.domainEvidenceRef = fixture.write(`mutations/contract-${fixture.sequence}.json`, contract);
}

/** 构造指向当前测试版本的人工确认变更，单独检查决定本身是否有效。 */
function changeApproval(fixture, field, change) {
  const contract = structuredClone(fixture.contract);
  const approval = { ...fixture.read(contract[field]), ...change };
  fixture.sequence += 1;
  contract[field] = fixture.write(`mutations/approval-${fixture.sequence}.json`, approval);
  rebind(fixture, contract);
}

test('V1 三维灰模和真实文件引用可独立通过合同检查，无需图片', (t) => {
  const f = createWorld3DFixture(t);
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V1'));
  assert.deepEqual(world3dScopeIds(f.repo, f.work), ['world-scope']);
  assert.ok(f.paths.every((path) => !/\.(?:png|jpe?g|webp)$/i.test(path)));
  assert.equal(f.work.visual.targets, undefined);
  assert.equal(f.work.visual.reviews, undefined);
});

test('V1 中风险可验证局部灰模或关键组件，验证文件必须来自当前证据目录', (t) => {
  const f = createWorld3DFixture(t, { spatialRisk: 'medium' });
  const { blockoutRef, ...withoutBlockout } = f.contract;
  assert.ok(blockoutRef?.sha256);
  assert.equal(f.contract.blockoutRunRef, undefined);
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V1'));
  rebind(f, withoutBlockout);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /componentCheckRef/);
  const spatial = f.read(withoutBlockout.spatialSpecRef);
  const log = f.write(`${f.work.evidenceRoot}/clearance.log`, '合成组件通行测量 2.4 m\n');
  // 验证文件必须与冻结内容一致，不能取用外部路径或拿控制记录代替运行观察。
  for (const componentCheckRef of [
    f.write('outside/clearance.log', '合成外部测量'),
    f.write(`${f.work.evidenceRoot}/spec-copy.json`, spatial),
    { ...log, sha256: '0'.repeat(64) },
  ]) {
    const spatialSpecRef = f.write('spec/bad-check.json', { ...spatial, componentCheckRef });
    rebind(f, { ...withoutBlockout, spatialSpecRef });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /componentCheckRef/);
  }
  const spatialSpecRef = f.write('spec/checked.json', { ...spatial, componentCheckRef: log });
  rebind(f, { ...withoutBlockout, spatialSpecRef });
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V1'));
  // 组件验证随空间规格交接，后续不得删除原始依据或重新改报为低风险。
  f.contract = { ...withoutBlockout, spatialSpecRef };
  attachWorld3DPhase(f, 'V2');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V2'));
  rebind(f, { ...f.contract, spatialSpecRef: f.write('spec/lower-risk.json', { ...spatial, spatialRisk: 'low' }) });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /功能基线空间依据/);
  rebind(f, f.contract);
  f.write(log.path, '其他批次的测量');
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /componentCheckRef/);
  const invalidated = [];
  invalidateWorld3DVisual(f.repo, f.work, 'visual:V1', invalidated);
  assert.ok(invalidated.some((ref) => ref.path === log.path));
});

test('V1 高风险必须有空间规格、灰模及真实运行，实际引擎运行不能用模拟声明替代', (t) => {
  for (const field of ['spatialSpecRef', 'blockoutRef', 'blockoutRunRef']) {
    const f = createWorld3DFixture(t);
    const contract = structuredClone(f.contract);
    delete contract[field];
    rebind(f, contract);
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), new RegExp(field), field);
  }
  const f = createWorld3DFixture(t);
  const run = { ...f.run, executionMode: 'simulation' };
  const contract = { ...f.contract, blockoutRunRef: f.write(`${f.work.evidenceRoot}/simulated-run.json`, run) };
  rebind(f, contract);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /引擎运行记录/);
});

test('仅 HUD 返修核对已冻结的真实空间依据', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'ASSETS');
  attachWorld3DPhase(f, 'V2');
  f.work.returnRecord = { affectedScope: 'hud:V2' };
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V2'));
  const space = f.read(f.contract.spatialSpecRef);
  space.camera.position[1] += 1;
  const spatialSpecRef = f.write('spec/changed-space-for-hud.json', space);
  rebind(f, { ...f.contract, spatialSpecRef });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /仅 HUD 返修须保留三维空间依据 spatialSpecRef/);
});

test('高空间风险的三维模型样本规划和正式运行验收均保留灰模依据', (t) => {
  const f = createWorld3DFixture(t, { productionRisk: 'high' });
  attachWorld3DPhase(f, 'ASSETS');
  const { blockoutRef, ...productionWithoutBlockout } = f.contract;
  rebind(f, productionWithoutBlockout);
  assert.throws(() => validateWorld3DProductionBasis(f.repo, f.work), /blockoutRef/);
  rebind(f, { ...productionWithoutBlockout, blockoutRef });
  attachWorld3DPhase(f, 'V3');
  const { blockoutRef: _blockoutRef, ...formalWithoutBlockout } = f.contract;
  rebind(f, formalWithoutBlockout);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /blockoutRef/);
});

test('灰模源、实际运行场景和命令证据必须绑定当前内容', (t) => {
  const f = createWorld3DFixture(t);
  const original = readFileSync(resolve(f.repo, f.contract.blockoutRef.path));
  writeFileSync(resolve(f.repo, f.contract.blockoutRef.path), '替换过的场景内容');
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /内容已变化/);
  writeFileSync(resolve(f.repo, f.contract.blockoutRef.path), original);

  const run = { ...f.run, sceneRef: f.write('src/game/other-scene.ts', '// 不同场景') };
  rebind(f, { ...f.contract, blockoutRunRef: f.write(`${f.work.evidenceRoot}/other-run.json`, run) });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /运行场景错绑/);
});

test('范围、三维空间与运行检查不得缺失或伪装', (t) => {
  for (const change of [
    { dimension: 2 }, { scopeIds: ['unapproved-region'] }, { regions: [] },
    { spatialRisk: undefined }, { spatialRisk: 'unknown' },
    { playerScale: [0, 1, 1] }, { camera: { position: [1, 1, 1], target: [1, 1, 1] } },
  ]) {
    const f = createWorld3DFixture(t);
    const spatial = { ...f.read(f.contract.spatialSpecRef), ...change };
    rebind(f, { ...f.contract, spatialSpecRef: f.write('mutations/spatial.json', spatial) });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /空间|区域|尺度|镜头/, JSON.stringify(change));
  }
  const f = createWorld3DFixture(t);
  const checks = f.run.checks.map((item) => item.id === 'camera' ? { id: 'camera', status: 'NOT_APPLICABLE', reason: '无' } : item);
  rebind(f, { ...f.contract, blockoutRunRef: f.write(`${f.work.evidenceRoot}/no-camera.json`, { ...f.run, checks }) });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /镜头检查不可省略/);
});

test('合同和空间记录必须绑定当前项目、工作项、场景和候选', (t) => {
  for (const field of ['projectId', 'workItemId', 'objectId', 'candidateId', 'stack']) {
    const f = createWorld3DFixture(t);
    rebind(f, { ...f.contract, [field]: 'wrong-identity' });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /不一致/, field);
  }
  const f = createWorld3DFixture(t);
  rebind(f, { ...f.contract, stage: 'V2' });
  assert.throws(() => readWorld3DContract(f.repo, f.work, 'V1'), /阶段错绑/);
});

test('V2 必须有一次联合审查、整体空间人工确认和方向人工确认', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'V2');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V2'));
  const baseline = f.read(f.baselineRef);
  assert.equal(baseline.candidates, undefined);
  assert.doesNotThrow(() => validateWorld3DBaseline(f.repo, f.work, baseline));
  for (const field of ['reviewRef', 'spaceApprovalRef', 'directionApprovalRef', 'functionBaselineRef']) {
    const missing = { ...f.contract };
    delete missing[field];
    rebind(f, missing);
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /合同|功能基线/, field);
  }
});

test('未确认、拒绝、缺用户消息或错绑候选都不能进入正式生产', (t) => {
  for (const [field, change] of [
    ['spaceApprovalRef', { decision: 'PENDING' }],
    ['spaceApprovalRef', { decision: 'REJECTED' }],
    ['spaceApprovalRef', { userMessageRef: '' }],
    ['spaceApprovalRef', { candidateId: 'other-candidate' }],
    ['directionApprovalRef', { decision: 'PENDING' }],
    ['directionApprovalRef', { userMessageRef: '' }],
  ]) {
    const f = createWorld3DFixture(t);
    attachWorld3DPhase(f, 'V2');
    changeApproval(f, field, change);
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /确认|不一致|userMessageRef/, `${field} ${JSON.stringify(change)}`);
  }
});

test('同一轮审查必须完整绑定灰模依据，阻断问题未解决不得确认', (t) => {
  for (const change of [
    { rounds: 2 }, { status: 'PENDING' }, { basisRefs: [] },
    { issues: [{ id: 'blocked-route', blocking: true, status: 'UNRESOLVED', reason: '尚未解决' }] },
  ]) {
    const f = createWorld3DFixture(t);
    attachWorld3DPhase(f, 'V2');
    const review = { ...f.read(f.contract.reviewRef), ...change };
    rebind(f, { ...f.contract, reviewRef: f.write('mutations/review.json', review) });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /审查|依据|尚未解决/, JSON.stringify(change));
  }
});

test('LAYOUT 使用真实模型规格，不要求图片目标或两项拆图确认', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'LAYOUT');
  assert.equal(f.work.visual.targets, undefined);
  assert.equal(f.work.visual.reviews, undefined);
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'LAYOUT'));
  const contract = { ...f.contract };
  delete contract.modelSpecRef;
  rebind(f, contract);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'LAYOUT'), /合同|路径|SHA/);
});

test('LAYOUT 模型规格覆盖每个模型，外部建模路线必须记录用户选择', (t) => {
  const f = createWorld3DFixture(t);
  const contract = attachWorld3DPhase(f, 'LAYOUT');
  const spec = f.read(contract.modelSpecRef);
  for (const [modelingRoutes, expected] of [
    [undefined, /逐件登记制作路线/],
    [[{ assetId: 'other', route: 'existing' }], /不属于当前模型规格/],
    [[{ assetId: 'building-a', route: 'blender' }], /用户选择来源/],
    [[{ assetId: 'building-a', route: 'meshy' }], /用户选择来源/],
    [[{ assetId: 'building-a', route: 'native' }], null],
  ]) {
    rebind(f, { ...contract, modelSpecRef: f.write('mutations/modeling-routes.json', { ...spec, modelingRoutes }) });
    /** 按当前空间范围检查布局来源，逐次隔离错误的绑定项。 */
    const check = () => validateWorld3DStage(f.repo, f.work, 'LAYOUT');
    if (expected) assert.throws(check, expected);
    else assert.doesNotThrow(check);
  }
});

test('ASSETS 选择 Meshy 后拒绝直接建模，只验收保留 Meshy 生成记录的模型', (t) => {
  const f = createWorld3DFixture(t);
  const v3 = attachWorld3DPhase(f, 'LAYOUT');
  const spec = f.read(v3.modelSpecRef);
  spec.modelingRoutes[0].route = 'meshy';
  // 在 ASSETS 构造冻结基线之前写好用户选定的路线。
  f.modelSpecRef = f.write('spec/meshy-models.json', spec);
  attachWorld3DPhase(f, 'ASSETS');
  assert.doesNotThrow(() => validateWorld3DProductionBasis(f.repo, f.work));
  /** 在固定运行回调下检查当前制作路线对应的模型交付。 */
  const check = () => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f));
  assert.throws(check, /hand-authored.*建模路线 meshy/);

  const review = f.read(f.assetReviewRef);
  const originalOutputRef = { path: f.model.sourceRef, sha256: f.model.sourceSha256 };
  const record = { provider: 'meshy', assetId: f.model.assetId, originalOutputRef };
  for (const [changes, expected] of [
    [{ provider: 'other' }, /Meshy 生成记录须标明/],
    [{ assetId: 'other-model' }, /生成记录未绑定当前资产/],
    [{ originalOutputRef: { path: f.model.output, sha256: f.model.outputSha256 } }, /原始网格与资源评审来源不一致/],
    [{}, null],
  ]) {
    const generation = f.write('mutations/generation.json', { ...record, ...changes });
    review.assets[0] = { ...f.model, sourceKind: 'ai-generated', generationRecord: generation.path, generationRecordSha256: generation.sha256 };
    f.work.assetReviewRef = f.write('mutations/meshy-review.json', review);
    if (expected) assert.throws(check, expected);
    else assert.doesNotThrow(check);
  }
});

test('低风险 ASSETS 无需首件，仍执行工程证据门和逐模型导入、消费者校验', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'ASSETS');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)));
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS'), /工程证据与资源评审/);

  for (const field of ['sourceSha256', 'outputSha256', 'importEvidenceRef', 'consumerEvidenceRef']) {
    const asset = { ...f.model };
    delete asset[field];
    assert.throws(() => validateWorld3DModel(f.repo, f.work, asset), /路径|SHA|证据/, field);
  }
  const review = f.read(f.assetReviewRef);
  review.assets[0].assetType = 'native-component';
  f.work.assetReviewRef = f.write('mutations/pretend-component.json', review);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /缺少唯一模型验收/);
});

test('高风险 ASSETS 必须绑定同一份首件、当前依据及实际消费者', (t) => {
  const f = createWorld3DFixture(t, { productionRisk: 'high' });
  const original = attachWorld3DPhase(f, 'ASSETS');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)));
  const { sampleRef, ...missing } = original;
  rebind(f, missing);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /sampleRef/);
  rebind(f, { ...original, productionRisk: 'low' });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /高风险/);
  rebind(f, original);
  const { modelSampleRef, ...review } = f.read(f.assetReviewRef);
  assert.deepEqual(modelSampleRef, sampleRef);
  f.work.assetReviewRef = f.write('mutations/missing-model-sample.json', review);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /未绑定当前首件证据/);
});

test('ASSETS 资源评审 Schema 保留模型来源与接入证据', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'ASSETS');
  const base = new URL('../../skills/app-workflow-control/schemas/', import.meta.url);
  const ajv = new Ajv2020({ strict: false });
  for (const name of ['work-item.schema.json', 'human-review.schema.json']) {
    ajv.addSchema(JSON.parse(readFileSync(new URL(name, base), 'utf8')), name);
  }
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('asset-review.schema.json', base), 'utf8')));
  const review = f.read(f.assetReviewRef);
  assert.equal(review.modelSampleRef, undefined);
  assert.equal(validate(review), true, JSON.stringify(validate.errors));
  for (const field of ['sourceRef', 'output', 'importEvidenceRef', 'consumerEvidenceRef']) {
    const asset = { ...review.assets[0] };
    delete asset[field];
    assert.equal(validate({ ...review, assets: [asset] }), false, `${field} 不应缺失`);
  }
  const imageReview = JSON.parse(readFileSync(new URL('../templates/asset-review.json', base), 'utf8'));
  assert.equal(validate(imageReview), true, JSON.stringify(validate.errors));
});

test('V3 必须绑定正式场景、已验收模型、运行记录和人工显示确认', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'V3');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)));
  for (const field of ['formalSceneRef', 'formalRunRef', 'displayApprovalRef']) {
    const contract = { ...f.contract };
    delete contract[field];
    rebind(f, contract);
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /合同|路径|SHA/, field);
  }
  rebind(f, f.contract);
  const run = f.read(f.contract.formalRunRef);
  run.modelBindings = [];
  rebind(f, { ...f.contract, formalRunRef: f.write(`${f.work.evidenceRoot}/no-model-binding.json`, run) });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /正式运行模型绑定.*不能为空/);
  rebind(f, f.contract);
  changeApproval(f, 'displayApprovalRef', { decision: 'PENDING' });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /尚未人工确认/);
});

test('回退作废的场景或确认材料不能靠更换封套重新绑定', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'V2');
  f.work.invalidatedRefs = [{ path: f.contract.spaceApprovalRef.path, state: 'V2' }];
  rebind(f, f.contract);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /已作废引用/);
  assert.ok(collectWorld3DReferences(f.repo, f.work).includes(f.contract.spaceApprovalRef.path));
});

test('合同 Schema 的阶段必需项与实际无图记录一致', (t) => {
  const f = createWorld3DFixture(t);
  const schema = JSON.parse(readFileSync(resolve('skills/app-workflow-control/schemas/world3d-scene.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  const template = JSON.parse(readFileSync(resolve('skills/app-workflow-control/templates/world3d-scene.json'), 'utf8'));
  assert.equal(validate(template), true);
  assert.equal(template.blockoutRef, undefined);
  for (const stage of ['V1', 'V2', 'LAYOUT', 'ASSETS', 'V3']) {
    const contract = stage === 'V1' ? f.contract : attachWorld3DPhase(f, stage);
    assert.equal(validate(contract), true, `${stage}: ${JSON.stringify(validate.errors)}`);
    const missing = { ...contract };
    delete missing[stage === 'V1' ? 'spatialSpecRef' : stage === 'V2' ? 'spaceApprovalRef' : stage === 'LAYOUT' ? 'modelSpecRef' : stage === 'ASSETS' ? 'productionRisk' : 'displayApprovalRef'];
    assert.equal(validate(missing), false, `${stage} 不应接受缺失前置`);
    const { blockoutRunRef, ...withoutRun } = contract;
    assert.equal(validate(withoutRun), true, `${stage} 灰模运行按风险安排`);
    const { blockoutRef, ...withoutBlockout } = withoutRun;
    assert.equal(validate(withoutBlockout), true, `${stage} 支持无灰模直接制作`);
    assert.equal(validate({ ...withoutBlockout, blockoutRunRef }), false, `${stage} 灰模运行必须对应灰模文件`);
  }
  const high = { ...f.contract, productionRisk: 'high' };
  assert.equal(validate(high), false);
  assert.equal(validate({ ...high, sampleRef: high.formalRunRef }), true);
  assert.equal(validate({ ...high, modelReuseRef: high.formalRunRef }), true);
  assert.equal(validate({ ...high, sampleRef: high.formalRunRef, modelReuseRef: high.formalRunRef }), false);
  assert.equal(validate({ ...f.contract, sampleRef: high.formalRunRef }), false);
});

test('生产范围使用三维空间 scopeIds，不接受未列入范围的场景区域', (t) => {
  const f = createWorld3DFixture(t);
  const scope = {
    schemaVersion: '1.0', scopeId: 'production', projectId: f.work.projectId, stack: f.work.stack,
    objects: [{ objectId: f.context.objectId, workItemType: 'SCENE', targetIds: ['world-scope'] }],
    states: [{ stateId: 'ready', objectId: f.context.objectId, description: '准备' }],
    steps: [{ stepId: 'walk', objectIds: [f.context.objectId], stateIds: ['ready'],
      precondition: '准备', action: '行走', expectedResult: '移动', caseId: 'walk-case' }],
    transitions: [], batches: [{ batchId: 'first', objectIds: [f.context.objectId], stepIds: ['walk'], transitionIds: [] }],
  };
  f.work.productionBatchId = 'first';
  f.work.productionScopeRef = f.write('spec/production.json', scope);
  assert.doesNotThrow(() => validateProductionScope(f.repo, f.work));
  scope.objects[0].targetIds = ['other-scope'];
  f.work.productionScopeRef = f.write('spec/production-other.json', scope);
  assert.throws(() => validateProductionScope(f.repo, f.work), /空间覆盖超出生产总范围/);
});

test('原始运行日志不能用阶段目录外文件或控制记录冒充', (t) => {
  for (const useControlRecord of [false, true]) {
    const f = createWorld3DFixture(t);
    const commandEvidenceRef = useControlRecord
      ? f.write(`${f.work.evidenceRoot}/fake-command.json`, f.read(f.contract.spatialSpecRef))
      : f.write(`${f.work.evidenceRoot}-sibling/command.log`, '错误目录的运行输出');
    const run = { ...f.run, commandEvidenceRef };
    const blockoutRunRef = f.write(`${f.work.evidenceRoot}/changed-run.json`, run);
    rebind(f, { ...f.contract, blockoutRunRef });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), /证据|原始|控制|evidenceRoot/);
  }
});

test('已冻结的用户确认文件被篡改后不能继续作为空间依据', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'V2');
  const approval = f.read(f.contract.spaceApprovalRef);
  approval.decision = 'REJECTED';
  f.write(f.contract.spaceApprovalRef.path, approval);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /内容已变化/);
});

test('V1 缺少环境目标或帧预算、LAYOUT 省略关闭理由时阻断', (t) => {
  const f = createWorld3DFixture(t, { spatialRisk: 'low' });
  const spec = f.read(f.contract.spatialSpecRef);
  for (const key of ['lighting', 'shadows', 'sky', 'tier', 'frameBudgetMs']) {
    const environment = { ...spec.environment, [key]: undefined };
    rebind(f, { ...f.contract, spatialSpecRef: f.write('mutations/goal.json', { ...spec, environment }) });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V1'), new RegExp('environment.' + key));
  }
  attachWorld3DPhase(f, 'LAYOUT');
  const models = f.read(f.contract.modelSpecRef);
  delete models.environmentPlan.sky.reason;
  rebind(f, { ...f.contract, modelSpecRef: f.write('mutations/plan.json', models) });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'LAYOUT'), /sky.reason/);
});

test('五栈 V3 可用封闭室内和接触阴影，移除环境输出后均阻断', (t) => {
  for (const stack of ['unity', 'cocos', 'threejs', 'roblox', 'phaser']) {
    const f = createWorld3DFixture(t, { stack });
    attachWorld3DPhase(f, 'V3');
    /** 从公开入口复验，确保环境检查不只存在于单独的校验函数。 */
    const verify = () => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f));
    assert.doesNotThrow(verify, stack);
    const run = f.read(f.contract.formalRunRef);
    assert.ok(collectWorld3DReferences(f.repo, f.work).includes(run.environmentRef.path));
    delete run.environmentRef;
    rebind(f, { ...f.contract, formalRunRef: f.write(f.contract.formalRunRef.path, run) });
    assert.throws(verify, /environmentRef/, stack);
  }
});

test('V3 回读拒绝跨版本、缺失配置、阴影丢失接收者、未测及超预算', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'V3');
  const run = f.read(f.contract.formalRunRef);
  const output = f.read(run.environmentRef);
  const { settings } = output;
  for (const [change, error] of [
    [{ engineSessionId: 'other' }, /运行会话/], [{ basisSha256: 'a'.repeat(64) }, /版本/],
    [{ status: 'FAIL' }, /未通过/], [{ camera: ' ' }, /机位/],
    [{ measurement: undefined }, /采样口径/],
    ...Object.keys(settings).map(key => [{ settings: { ...settings, [key]: undefined } }, new RegExp(key)]),
    [{ settings: { ...settings, shadows: { ...settings.shadows, receivers: '' } } }, /receivers/],
    [{ tier: 'other' }, /档位/], [{ frameTimeMs: 0 }, /帧时间/], [{ frameTimeMs: 50 }, /超过/],
  ]) {
    const environmentRef = f.write(run.environmentRef.path, { ...output, ...change });
    const formalRunRef = f.write(f.contract.formalRunRef.path, { ...run, environmentRef });
    rebind(f, { ...f.contract, formalRunRef });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), error);
  }
});

test('V3 局部返修作废运行与显示确认，保留空间和模型依据', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'V3');
  const old = structuredClone(f.contract);
  const invalidated = [];
  assert.equal(invalidateWorld3DVisual(f.repo, f.work, 'visual:V3', invalidated), 'V3');
  const paths = new Set(invalidated.map((entry) => entry.path));
  assert.ok(paths.has(old.formalRunRef.path));
  assert.ok(paths.has(f.read(old.formalRunRef).environmentRef.path));
  assert.ok(paths.has(old.displayApprovalRef.path));
  for (const ref of [old.spatialSpecRef, old.blockoutRef, old.spaceApprovalRef, old.modelSpecRef]) {
    assert.equal(paths.has(ref.path), false, ref.path);
  }
  assert.equal(f.work.assetReviewRef.path, f.assetReviewRef.path);
});

test('ASSETS 返修仍须作废当前 ASSETS 封套和模型评审', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'ASSETS');
  const contractRef = f.work.visual.domainEvidenceRef;
  const invalidated = [];
  assert.equal(invalidateWorld3DVisual(f.repo, f.work, 'visual:ASSETS', invalidated), 'ASSETS');
  const paths = new Set(invalidated.map((item) => item.path));
  assert.ok(paths.has(contractRef.path));
  assert.ok(paths.has(f.assetReviewRef.path));
});

test('作为 V2 条目设计引用的灰模成为只读输入，附加稿硬链接也受保护', (t) => {
  const f = createWorld3DFixture(t);
  const blockout = f.contract.blockoutRef;
  assert.ok(collectWorld3DMutableSourcePaths(f.repo, f.work).includes(blockout.path));
  const aliasPath = 'blockout-design-alias.txt';
  linkSync(resolve(f.repo, blockout.path), resolve(f.repo, aliasPath));
  for (const entry of [{ designRef: blockout }, { additionalTargets: [{ designRef: { ...blockout, path: aliasPath } }] }]) {
    f.work.visual.moduleDesignRef = f.write('spec/module-inputs.json', { entries: [entry] });
    assert.ok(!collectWorld3DMutableSourcePaths(f.repo, f.work).includes(blockout.path));
  }
});

test('非 JSON 后缀的控制封套仍保护嵌套文件，超限同样拒绝', (t) => {
  const f = createWorld3DFixture(t, { productionRisk: 'high' });
  attachWorld3DPhase(f, 'ASSETS');
  f.work.visual.domainEvidenceRef = f.write('spec/world.contract', f.contract);
  f.work.assetReviewRef = f.write('reviews/assets.txt', f.read(f.assetReviewRef));
  const paths = collectWorkReferencePaths(f.work, f.repo);
  const sample = f.read(f.sampleRef);
  for (const path of [f.contract.blockoutRef.path, sample.sceneRef.path, f.model.sourceRef, f.model.output, f.model.importEvidenceRef.path, f.model.consumerEvidenceRef.path]) {
    assert.ok(paths.includes(path), `${path} 未受保护`);
  }
  const tooLarge = 'x'.repeat(5 * 1024 * 1024 + 1);
  for (const field of ['domainEvidenceRef', 'assetReviewRef']) {
    const original = field === 'domainEvidenceRef' ? f.work.visual[field] : f.work[field];
    const oversized = f.write(`spec/${field}.txt`, { payload: tooLarge });
    if (field === 'domainEvidenceRef') f.work.visual[field] = oversized;
    else f.work[field] = oversized;
    assert.throws(() => collectWorkReferencePaths(f.work, f.repo), /控制记录超过安全读取上限/);
    if (field === 'domainEvidenceRef') f.work.visual[field] = original;
    else f.work[field] = original;
  }
});

test('最终集成要求三维空间范围与冻结生产目标精确相等', (t) => {
  for (const [actualIds, expectedIds, shouldPass] of [
    [['world-scope'], ['world-scope'], true],
    [['world-scope'], ['world-scope', 'missing'], false],
    [['world-scope', 'extra'], ['world-scope'], false],
  ]) {
    const f = createWorld3DFixture(t);
    const spatial = { ...f.read(f.contract.spatialSpecRef), scopeIds: actualIds };
    const spatialSpecRef = f.write('spec/integration-spatial.json', spatial);
    f.work.visual.domainEvidenceRef = f.write('spec/integration-contract.json', { ...f.contract, scopeIds: actualIds, spatialSpecRef });
    const scope = {
      schemaVersion: '1.0', scopeId: 'production', projectId: f.work.projectId, stack: f.work.stack,
      objects: [{ objectId: f.context.objectId, workItemType: 'SCENE', targetIds: expectedIds }],
      states: [{ stateId: 'ready', objectId: f.context.objectId, description: '准备' }],
      steps: [{ stepId: 'walk', objectIds: [f.context.objectId], stateIds: ['ready'],
        precondition: '准备', action: '行走', expectedResult: '移动', caseId: 'walk-case' }],
      transitions: [], batches: [{ batchId: 'first', objectIds: [f.context.objectId], stepIds: ['walk'], transitionIds: [] }],
    };
    const productionScopeRef = f.write('spec/integration-production.json', scope);
    f.work.productionScopeRef = productionScopeRef;
    const sourceRef = f.write('spec/integration-source.json', f.work);
    const integrationWork = { projectId: f.work.projectId, stack: f.work.stack,
      workItemType: 'INTEGRATION', integrationPurpose: 'final', productionScopeRef };
    const integration = { productionScopeRef, objects: [{ objectId: f.context.objectId, workItemRef: sourceRef }],
      cases: [{ caseId: 'walk-case', objectIds: [f.context.objectId] }] };
    if (shouldPass) assert.doesNotThrow(() => validateProductionIntegrationScope(f.repo, integrationWork, integration));
    else assert.throws(() => validateProductionIntegrationScope(f.repo, integrationWork, integration), /累计目标未覆盖总范围/);
  }
});

test('超五兆领域合同或资源评审拒绝读取，不能漏过结果路径保护', (t) => {
  const f = createWorld3DFixture(t);
  attachWorld3DPhase(f, 'ASSETS');
  const largeValue = 'x'.repeat(5 * 1024 * 1024 + 1);
  const protectedBlockout = f.write(`${f.work.evidenceRoot}/protected-blockout.txt`, '合成灰模源');
  const protectedOutput = f.write(`${f.work.evidenceRoot}/protected-model.txt`, '合成模型输出');
  const protectedSource = f.write(`${f.work.evidenceRoot}/protected-source.txt`, '合成模型来源');
  const previousContract = f.work.visual.domainEvidenceRef;
  f.work.visual.domainEvidenceRef = f.write('spec/large-contract.json', {
    ...f.contract, scopeIds: [largeValue], blockoutRef: protectedBlockout,
  });
  assert.throws(() => collectWorkReferencePaths(f.work, f.repo), /控制记录超过安全读取上限/);
  f.work.visual.domainEvidenceRef = previousContract;
  const review = f.read(f.assetReviewRef);
  review.assets[0].sourceRef = protectedSource.path;
  review.assets[0].output = protectedOutput.path;
  review.assets[0].padding = largeValue;
  f.work.assetReviewRef = f.write('reviews/large-assets.json', review);
  assert.throws(() => collectWorkReferencePaths(f.work, f.repo), /控制记录超过安全读取上限/);
  // 缩小后仍须识别嵌套的模型源和输出，确认上限不是简单跳过记录。
  delete review.assets[0].padding;
  f.work.assetReviewRef = f.write('reviews/small-assets.json', review);
  const protectedPaths = collectWorkReferencePaths(f.work, f.repo);
  for (const ref of [protectedSource, protectedOutput]) assert.ok(protectedPaths.includes(ref.path), ref.path);
});

test('V2 不能在功能基线之后重绑空间、灰模或灰模运行', (t) => {
  for (const field of ['spatialSpecRef', 'blockoutRef', 'blockoutRunRef']) {
    const f = createWorld3DFixture(t);
    attachWorld3DPhase(f, 'V2');
    const previous = f.contract[field];
    const value = field === 'blockoutRef' ? '合成的另一版灰模' : f.read(previous);
    const next = f.write(`${f.work.evidenceRoot}/changed-${field}.${field === 'blockoutRef' ? 'txt' : 'json'}`, value);
    rebind(f, { ...f.contract, [field]: next });
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V2'), /功能基线空间依据/);
  }
});

test('V3 不能重绑 ASSETS 模型评审、证据根、风险或高风险首件', (t) => {
  for (const changed of ['review', 'root', 'sample', 'risk']) {
    const f = createWorld3DFixture(t, { productionRisk: ['sample', 'risk'].includes(changed) ? 'high' : 'low' });
    attachWorld3DPhase(f, 'V3');
    if (changed === 'sample') {
      const sample = f.write(`${f.work.evidenceRoot}/different-sample.json`, f.read(f.contract.sampleRef));
      rebind(f, { ...f.contract, sampleRef: sample });
    } else if (changed === 'risk') {
      const { sampleRef: _sample, ...contract } = f.contract;
      rebind(f, { ...contract, productionRisk: 'low' });
    } else {
      const review = f.read(f.assetReviewRef);
      if (changed === 'root') review.evidenceRoot = `${review.evidenceRoot}-different`;
      f.work.assetReviewRef = f.write(`reviews/rebound-${changed}.json`, review);
    }
    assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /模型基线|生产风险|已验收的模型风险/);
  }
});
