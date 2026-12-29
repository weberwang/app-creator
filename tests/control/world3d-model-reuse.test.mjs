/** 使用真实控制器完成的合成来源，验证既有模型证据和当前运行的边界。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { after } from 'node:test';
import { validateWorld3DStage } from '../../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs';
import { world3DModelReuse } from '../../skills/app-workflow-control/scripts/runtime/world3d-model-reuse.mjs';
import { inspectProductionDependencySource } from '../../skills/app-workflow-control/scripts/runtime/production-dependency-inspector.mjs';
import { inspect, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createCompletedWorld3D } from './world3d-completed-fixture.mjs';
import { attachWorld3DPhase, createWorld3DFixture, syntheticCallbacks } from './world3d-fixture.mjs';

// 完整来源只建立一次；各用例使用独立当前工作项，故障注入在本用例结束时恢复。
let sourcePromise;
let targetSequence = 0;
const sourceCleanups = [];
// 在文件级注册清理，避免异步初始化时把共享来源误绑定到首个用例的生命周期。
after(() => { for (const cleanup of sourceCleanups) cleanup(); });

/** 收集共享来源的清理动作，所有当前工作项验证完毕后统一执行。 */
function preserveSourceUntilFileEnds(cleanup) {
  sourceCleanups.push(cleanup);
}

/** 复用不可变的已完成测试来源，清理仍由节点测试文件的最终钩子负责。 */
function completedSource() {
  sourcePromise ??= createCompletedWorld3D({ after: preserveSourceUntilFileEnds });
  return sourcePromise;
}

/** 同一项目中的每个当前用例使用独立控制记录与执行证据目录。 */
function currentFixture(t, source, productionRisk = 'low') {
  const id = `world-next-${++targetSequence}`;
  return createWorld3DFixture(t, { repo: source.repo, stack: 'unity', workItemId: id, controlPrefix: id, productionRisk });
}

/** 当前批直接引用模型证据来源，保留当前合同身份和评审。 */
function bindReuse(f, sourceRef) {
  f.assetReviewRef = f.work.assetReviewRef;
  f.contract = { ...f.contract, modelReuseRef: sourceRef };
  f.work.visual.domainEvidenceRef = f.write('spec/reused-domain.json', f.contract);
}

/** 后批控制记录与原记录分离，实际模型和方向仍消费同一份源。 */
async function reuseFixture(t, existing, productionRisk = 'low', route) {
  const source = existing ?? await completedSource();
  const f = currentFixture(t, source, productionRisk);
  f.directionRef = source.fixture.directionRef;
  f.baselineRef = source.fixture.baselineRef;
  if (route) {
    const v3 = attachWorld3DPhase(f, 'LAYOUT');
    const spec = f.read(v3.modelSpecRef);
    spec.modelingRoutes[0].route = route;
    f.modelSpecRef = f.write('spec/chosen-model-route.json', spec);
  }
  attachWorld3DPhase(f, 'ASSETS');
  delete f.contract.sampleRef;
  delete f.sampleRef;
  const assets = source.fixture.read(source.work.assetReviewRef).assets;
  const review = { ...f.read(f.work.assetReviewRef), assets: structuredClone(assets) };
  delete review.modelSampleRef;
  f.work.assetReviewRef = f.write(`${f.work.evidenceRoot}/reuse-review.json`, review);
  f.assetReviewRef = f.work.assetReviewRef;
  f.model = structuredClone(assets.find((asset) => asset.assetType === 'model'));
  bindReuse(f, source.ref);
  return { f, source };
}

test('同场景空间增量可复用常规导入和消费证据，当前 V3 仍需正式运行和模型绑定', async (t) => {
  const { f, source } = await reuseFixture(t);
  const before = readFileSync(resolve(f.repo, source.workPath));
  assert.equal(f.contract.sampleRef, undefined);
  assert.deepEqual(f.contract.modelReuseRef, source.ref);
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)));
  assert.deepEqual(readFileSync(resolve(f.repo, source.workPath)), before);
  attachWorld3DPhase(f, 'V3');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)));
  const contract = structuredClone(f.contract);
  delete contract.formalRunRef;
  f.work.visual.domainEvidenceRef = f.write('spec/missing-current-run.json', contract);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /formalRunRef|路径/);
});

test('历史 Blender 模型仅能按既有资产或兼容原路线复用，不能当作 Meshy 产物', async (t) => {
  const { f: reused } = await reuseFixture(t, undefined, 'low', 'existing');
  assert.doesNotThrow(() => validateWorld3DStage(reused.repo, reused.work, 'ASSETS', syntheticCallbacks(reused)));
  const { f: meshy } = await reuseFixture(t, undefined, 'low', 'meshy');
  assert.throws(() => validateWorld3DStage(meshy.repo, meshy.work, 'ASSETS', syntheticCallbacks(meshy)), /hand-authored.*建模路线 meshy/);
});

test('历史来源有效也不能放行当前正式场景或模型为空', async (t) => {
  const { f, source } = await reuseFixture(t);
  attachWorld3DPhase(f, 'V3');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)));
  const formal = f.contract.formalSceneRef;
  const original = readFileSync(resolve(f.repo, formal.path));
  f.write(formal.path, '');
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /为空/);
  f.write(formal.path, original);
  const oldModel = readFileSync(resolve(f.repo, f.model.output));
  t.after(() => source.fixture.write(f.model.output, oldModel));
  source.fixture.write(f.model.output, '');
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'V3', syntheticCallbacks(f)), /为空/);
});

test('模型规格、资源条目或方向变化必须重新验证', async (t) => {
  const { f, source } = await reuseFixture(t);
  const original = structuredClone(f.contract);
  const spec = f.read(original.modelSpecRef);
  spec.models[0].dimensions[0] += 1;
  f.contract.modelSpecRef = f.write('spec/changed-models.json', spec);
  f.work.visual.domainEvidenceRef = f.write('spec/changed-model-domain.json', f.contract);
  assert.throws(() => world3DModelReuse(f.repo, f.work), /需要当前导入验证/);
  f.contract = original;
  bindReuse(f, source.ref);
  const review = f.read(f.work.assetReviewRef);
  review.assets[0].sourceKind = 'existing';
  f.work.assetReviewRef = f.write(`${f.work.evidenceRoot}/changed-asset-review.json`, review);
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /资源版本或导入来源已变化/);
  f.work.globalVisualBaselineRef = f.write('spec/another-baseline.json', f.read(f.work.globalVisualBaselineRef));
  assert.throws(() => world3DModelReuse(f.repo, f.work), /全局视觉方向已变化/);
});

test('V3 不得在 ASSETS 已验收后保留同一模型身份却更换尺寸或接口', async (t) => {
  const source = await completedSource();
  const f = source.fixture;
  const work = structuredClone(source.work);
  work.visual.stage = 'V3';
  const contract = structuredClone(f.contract);
  const spec = f.read(contract.modelSpecRef);
  spec.models[0].dimensions[0] += 1;
  contract.modelSpecRef = f.write('mutations/unreviewed-models.json', spec);
  work.visual.domainEvidenceRef = f.write('mutations/unreviewed-runtime.json', contract);
  assert.throws(() => validateWorld3DStage(f.repo, work, 'V3', syntheticCallbacks(f)), /模型规格|验收规格/);
});

test('正式模型绑定不能夹带未验收文件并获得可写资产身份', async (t) => {
  const source = await completedSource();
  const f = source.fixture;
  const work = structuredClone(source.work);
  work.visual.stage = 'V3';
  const contract = structuredClone(f.contract);
  const run = f.read(contract.formalRunRef);
  run.modelBindings.push({ assetId: 'extra', nodeId: 'World/Extra', outputRef: f.identity('spec/world-direction.md') });
  contract.formalRunRef = f.write(`${work.evidenceRoot}/extra-binding-run.json`, run);
  const approval = { ...f.read(contract.displayApprovalRef), basisRefs: [contract.formalRunRef, work.assetReviewRef] };
  contract.displayApprovalRef = f.write('mutations/extra-binding-approval.json', approval);
  work.visual.domainEvidenceRef = f.write('mutations/extra-binding-runtime.json', contract);
  assert.throws(() => validateWorld3DStage(f.repo, work, 'V3', syntheticCallbacks(f)), /已验收模型规格/);
});

test('低风险常规导入记录不能作为高风险首件来源', async (t) => {
  const { f } = await reuseFixture(t, undefined, 'high');
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /来源未通过高风险首件验证/);
});

test('已完成高风险来源有效首件可复用，灰模或空间变化会阻止高风险复用', async (t) => {
  const fixture = createWorld3DFixture(t, { stack: 'unity', productionRisk: 'high', workItemId: 'high-risk-source' });
  const source = await createCompletedWorld3D(t, { fixture });

  assert.equal(inspectProductionDependencySource(source.repo, source.work, source.ref.path).status, 'PASS');
  const { f } = await reuseFixture(t, source, 'high');
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)));
  const blockout = f.contract.blockoutRef;
  f.contract.blockoutRef = f.write('spec/separate-blockout.ts', '// 本批修改了碰撞范围');
  bindReuse(f, source.ref);
  assert.throws(() => world3DModelReuse(f.repo, f.work), /灰模或空间条件已变化/);
  f.contract.blockoutRef = blockout;
  const space = f.read(f.contract.spatialSpecRef);
  space.playerScale[1] += 0.1;
  f.contract.spatialSpecRef = f.write('spec/changed-clearance.json', space);
  bindReuse(f, source.ref);
  assert.throws(() => world3DModelReuse(f.repo, f.work), /灰模或空间条件已变化/);
});

test('模型复用来源必须是同项目同对象的真实已完成 V4，不能手写 COMPLETE 冒充', async (t) => {
  const { f, source } = await reuseFixture(t);
  const variants = [
    ['项目', (work) => { work.projectId = 'other-project'; }],
    ['技术栈', (work) => { work.stack = 'threejs'; }],
    ['对象', (work) => { work.visual.objectId = 'other-world'; }],
    ['工作项', (work) => { work.workItemId = f.work.workItemId; }],
    ['阶段', (work) => { work.visual.stage = 'ASSETS'; }],
    ['未定稿的实现阶段', (work) => { work.visual.stage = 'V3'; }],
    ['完成状态', (work) => { work.globalState = 'PASSED'; }],
    ['真实执行', (work) => { work.implementationPackageRef = { path: 'missing-pack.json' }; }],
  ];
  for (const [label, mutate] of variants) {
    const changed = structuredClone(source.work);
    mutate(changed);
    // 原路径参与工坊确认身份，原地注入异常以便真正触达执行包校验。
    try {
      const ref = source.fixture.write(source.ref.path, changed);
      bindReuse(f, ref);
      assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /模型复用|不存在|来源|阶段|工作项|实际|执行|路径|读取|实施包|引用|文件/, label);
    } finally {
      source.fixture.write(source.ref.path, source.work);
    }
  }
  bindReuse(f, source.ref);
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)));
});

test('复用来源必须指向现有工作项，失败不会污染后续校验', async (t) => {
  const { f, source } = await reuseFixture(t);
  bindReuse(f, { path: 'missing-work.json' });
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /不存在|缺少/);
  bindReuse(f, source.ref);
  assert.doesNotThrow(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)));
  const originalRun = readFileSync(resolve(f.repo, source.fixture.contract.formalRunRef.path));
  t.after(() => source.fixture.write(source.fixture.contract.formalRunRef.path, originalRun));
  source.fixture.write(source.fixture.contract.formalRunRef.path, '被改写的原始运行记录');
  assert.throws(() => validateWorld3DStage(f.repo, f.work, 'ASSETS', syntheticCallbacks(f)), /JSON|历史完成材料/);
});
