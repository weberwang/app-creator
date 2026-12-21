/** 本文件只构造控制器合同测试替身，不运行引擎，也不代表真实人工验收。 */
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { slotKey } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

/** 低成本室内场景覆盖关闭效果和以接触阴影代替实时投影的合法选择。 */
export function environmentPlanFixture() {
  return {
    lighting: { mode: 'baked', details: '窗侧暖光和冷色漫反射' },
    shadows: { mode: 'contact', details: '脚底贴片', reason: '移动端限制阴影通道' },
    sky: { mode: 'interior', details: '封闭墙面', reason: '相机不可见室外' },
    reflections: { mode: 'probe', details: '室内静态探针' },
    atmosphere: { mode: 'off', details: '保持通透', reason: '小房间没有远景' },
    postProcessing: { mode: 'enabled', details: '固定曝光与抗锯齿' },
    fallback: '低档减少探针分辨率',
  };
}

/** 同一份协议替身用于原生模块和模型专项场景，仅验证控制器。 */
export function environmentReadbackFixture(work, basis, engineSessionId) {
  return {
    workItemId: work.workItemId, basisSha256: basis.sha256, engineSessionId, status: 'PASS',
    camera: '入口相机', tier: 'mobile', frameTimeMs: 14,
    measurement: '合成移动端 1280x720，入口行走，预热后 300 帧 P95',
    settings: {
      lighting: { mode: 'baked', value: '窗侧光 3500K，亮度 1.2' },
      shadows: { mode: 'contact', value: '半径 0.3m', casters: 'Player', receivers: 'Floor' },
      sky: { mode: 'interior', value: 'Room/Walls' },
      reflections: { mode: 'probe', value: 'Room/Probe 128px' },
      atmosphere: { mode: 'off', value: 'fog=false' },
      postProcessing: { mode: 'enabled', value: 'EV 0，FXAA' },
    },
  };
}

/** 构建隔离项目，文件摘要与用户消息均仅用于测试协议。 */
export function createWorld3DFixture(t, { stack = 'threejs', repo: sharedRepo, workItemId = 'world-task', controlPrefix = '', spatialRisk = 'high', productionRisk = 'low', modelRoute = 'blender' } = {}) {
  const repo = sharedRepo ?? mkdtempSync(join(tmpdir(), 'world3d-contract-'));
  if (!sharedRepo) t.after(() => {
    // 只删除本测试创建且确认位于系统临时目录下的独占目录。
    assert.equal(dirname(resolve(repo)), resolve(tmpdir()));
    assert.ok(basename(repo).startsWith('world3d-contract-'));
    rmSync(repo, { recursive: true, force: true });
  });
  const work = {
    schemaVersion: '1.0', workItemId, projectId: 'world-project',
    stack, workItemType: 'SCENE', evidenceRoot: `.workflow-control/evidence/${workItemId}`,
    visual: { objectId: 'world-scene', designRoute: 'world-3d', stageModel: 'module-four-phase-v1', stage: 'V1', candidateId: 'world-candidate' },
  };
  const paths = [];

  /** 同项目后批使用独立控制记录；控制器证据目录已按工作项隔离，不重复加前缀。 */
  function fixturePath(path) {
    return controlPrefix && !path.startsWith(`${controlPrefix}/`) && !path.startsWith('.workflow-control/') ? `${controlPrefix}/${path}` : path;
  }

  /** 保存指定路径的合成材料并返回真实内容摘要。 */
  function write(path, data) {
    path = fixturePath(path);
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`);
    const full = join(repo, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, bytes);
    paths.push(path);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  /** 读取当前文件的内容与实际摘要，供测试构造合法或失效引用。 */
  function identity(path) {
    path = fixturePath(path);
    const bytes = readFileSync(join(repo, ...path.split('/')));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  /** 读取合成 JSON，调用者可用 write 明确生成新版本。 */
  function read(ref) {
    return JSON.parse(readFileSync(join(repo, ...ref.path.split('/')), 'utf8'));
  }

  const context = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, objectId: work.visual.objectId, candidateId: work.visual.candidateId };
  const scopeIds = ['world-scope'];
  const spatialSpecRef = write('spec/world-space.json', {
    ...context, dimension: 3, units: 'm', scopeIds, spatialRisk,
    environment: { lighting: '窗侧暖光', shadows: '角色脚底接地', sky: '封闭房间', tier: 'mobile', frameBudgetMs: 16.7 },
    regions: [{ id: 'entry' }],
    camera: { position: [0, 5, 10], target: [0, 0, 0] }, playerScale: [0.6, 1.8, 0.6],
  });
  const contract = { ...context, designRoute: 'world-3d', stage: 'V1', scopeIds, spatialSpecRef };
  // 低风险用例连灰模文件都不生成，避免控制器暗中依赖未绑定的灰模路径。
  const logs = {};
  let run;
  if (spatialRisk !== 'low') {
    contract.blockoutRef = write('src/game/blockout-source.ts', '// 合成测试用三维灰模源，不代表真实场景\n');
  }
  if (spatialRisk === 'high') {
    for (const name of ['command', 'camera', 'navigation', 'collision', 'interaction']) {
      logs[name] = write(`${work.evidenceRoot}/blockout-${name}.txt`, `仅测试合同引用：${name}\n`);
    }
    run = {
      ...context, phase: 'blockout', executionMode: 'engine', engineSessionId: 'synthetic-session',
      startedAt: '2026-11-15T00:00:00Z', completedAt: '2026-11-15T00:01:00Z',
      sceneRef: contract.blockoutRef, commandEvidenceRef: logs.command,
      checks: ['camera', 'navigation', 'collision', 'interaction'].map((id) => ({ id, status: 'PASS', evidenceRef: logs[id] })),
    };
    contract.blockoutRunRef = write(`${work.evidenceRoot}/blockout-run.json`, run);
  }
  work.visual.domainEvidenceRef = write('spec/world-V1.json', contract);
  return { repo, work, paths, context, scopeIds, contract, run, logs, write, read, identity, productionRisk, modelRoute, sequence: 0 };
}

/** 创建指定阶段的合成引擎日志和关联检查，每个阶段独立记录来源。 */
function writeRun(fixture, work, phase, sceneRef, extra = {}) {
  const logs = {};
  for (const name of ['command', 'camera', 'navigation', 'collision', 'interaction']) {
    logs[name] = fixture.write(`${work.evidenceRoot}/${phase}-${name}.txt`, `仅用于控制器协议测试：${phase}/${name}\n`);
  }
  return fixture.write(`${work.evidenceRoot}/${phase}-run.json`, {
    ...fixture.context, phase, executionMode: 'engine', engineSessionId: `synthetic-${phase}`,
    startedAt: '2026-11-15T00:00:00Z', completedAt: '2026-11-15T00:01:00Z', sceneRef,
    commandEvidenceRef: logs.command,
    checks: ['camera', 'navigation', 'collision', 'interaction'].map((id) => ({ id, status: 'PASS', evidenceRef: logs[id] })),
    ...extra,
  });
}

/** 按当前场景和候选记录合成确认，测试消息不表示真实用户批准。 */
function writeApproval(fixture, name, stage, purpose, subjectRef, basisRefs) {
  return fixture.write(`reviews/${name}.json`, {
    ...fixture.context, stage, purpose, decision: 'APPROVED', userMessageRef: `test-only://${name}`,
    subjectRef, basisRefs,
  });
}

/** 建立不含图片候选的方向依据，并冻结其合成人工记录。 */
function attachBaseline(fixture, work) {
  if (fixture.directionRef) return;
  fixture.directionRef = fixture.write('spec/world-direction.md', '测试用风格与模型方向；不代表真实审美确认。\n');
  const selectionReviewRef = fixture.write('reviews/baseline.json', {
    schemaVersion: '1.0', projectId: work.projectId, stack: work.stack, objectId: 'world-baseline',
    stage: 'BASELINE', purpose: 'visual-baseline', decision: 'APPROVED',
    userMessageRef: 'test-only://baseline', subjectRef: fixture.directionRef,
  });
  fixture.baselineRef = fixture.write('spec/world-baseline.json', {
    schemaVersion: '1.0', designRoute: 'world-3d', baselineId: 'world-baseline',
    projectId: work.projectId, stack: work.stack, directionRef: fixture.directionRef, selectionReviewRef, visualResearchRef: visualResearchFixture(fixture.repo, work.projectId, work.stack),
  });
}

/** 建立空间联合审查、当前空间确认和正式方向确认的冻结关系。 */
function attachDesign(fixture, work, contract) {
  if (!fixture.reviewRef) {
    fixture.reviewRef = fixture.write('reviews/design-review.json', {
      ...fixture.context, kind: 'world-3d-design-review', rounds: 1, status: 'COMPLETE',
      basisRefs: [contract.spatialSpecRef, contract.blockoutRef, contract.blockoutRunRef].filter(Boolean), issues: [],
    });
    fixture.spaceApprovalRef = writeApproval(fixture, 'space', 'V2', 'space-baseline', contract.spatialSpecRef,
      [contract.blockoutRef, contract.blockoutRunRef, fixture.reviewRef].filter(Boolean));
  }
  attachBaseline(fixture, work);
  fixture.directionApprovalRef ??= writeApproval(fixture, 'direction', 'V2', 'visual-direction', fixture.directionRef,
    [fixture.spaceApprovalRef]);
}

/** 仅模拟一次空间联合审查与用户确认；方向仍留待 V2。 */
export function attachWorld3DPreflight(fixture, work) {
  fixture.reviewRef = fixture.write('reviews/design-review.json', {
    ...fixture.context, kind: 'world-3d-design-review', rounds: 1, status: 'COMPLETE',
    basisRefs: [fixture.contract.spatialSpecRef, fixture.contract.blockoutRef, fixture.contract.blockoutRunRef].filter(Boolean), issues: [],
  });
  fixture.spaceApprovalRef = writeApproval(fixture, 'space', 'V2', 'space-baseline', fixture.contract.spatialSpecRef,
    [fixture.contract.blockoutRef, fixture.contract.blockoutRunRef, fixture.reviewRef].filter(Boolean));
  const contract = { ...fixture.contract, stage: 'V1', reviewRef: fixture.reviewRef, spaceApprovalRef: fixture.spaceApprovalRef };
  work.visual.domainEvidenceRef = fixture.write('spec/world-preflight.json', contract);
}

/** 在模型制作之前冻结尺寸与接口规格。 */
function attachModelSpec(fixture) {
  if (fixture.modelSpecRef) return;
  fixture.modelSpecRef = fixture.write('spec/world-models.json', {
    environmentPlan: environmentPlanFixture(),
    ...fixture.context, units: 'm', models: [{ assetId: 'building-a', dimensions: [3, 4, 5], pivot: [0, 0, 0], interfaces: [{ id: 'door', position: [0, 0, 2] }] }],
    modelingRoutes: [{ assetId: 'building-a', route: fixture.modelRoute,
      ...(['blender', 'meshy'].includes(fixture.modelRoute) && { userMessageRef: 'test-only://modeling-route' }) }],
  });
}

/** 建模前只提供参考图、分件清单和规格，不能依赖模型成品。 */
export function buildingBreakdown(fixture) {
  return {
    schemaVersion: '1.0', workItemId: fixture.context.workItemId, stage: 'V2', kind: 'model-breakdown',
    reviewId: 'building-a', mode: 'all', title: '建筑主体拆解',
    items: [
      { id: 'parts', title: '部件拆解图', image: fixture.write('spec/parts.png', syntheticDesignPng('拆解', 16, 16)),
        artifacts: [fixture.modelSpecRef], children: [
          { id: 'body', title: '01 房体', description: '正面主体，保留门洞，以底面中心为原点。' },
          { id: 'door', title: '02 门板', description: '正面门洞内单独制作，左侧铰链接房体。' },
        ] },
      { id: 'views', title: '正面与侧面', image: fixture.write('spec/views.png', syntheticDesignPng('参考', 16, 16)) },
    ],
  };
}

/** 合成已审阅的两件式建筑，真实卡片提交与退回另由集成测试覆盖。 */
function attachBreakdown(fixture, work) {
  const { workItemId } = work;
  const evidenceRoot = work.reviewStageRoots?.V2 ?? work.evidenceRoot;
  const workItemPath = `.workflow-control/work-items/${workItemId}.json`;
  const manifest = buildingBreakdown(fixture);
  const { schemaVersion, stage, kind, reviewId } = manifest;
  const identity = { schemaVersion, workItemId, stage, kind, reviewId };
  const key = slotKey({ ...identity, workItemPath, evidenceRoot });
  const root = `${evidenceRoot}/stage5-card-reviews/${key}`;
  const generation = 'c41e2b00-3a40-4d50-b458-98acc48fe099';
  const manifestRef = fixture.write('spec/building-parts.json', manifest);
  const slot = { schemaVersion: '1.0', slotKey: key, generation, manifestRef };
  const decisionRef = fixture.write(`${root}-${generation}.json`, {
    ...identity, ...slot, workItemPath, decision: 'APPROVED', userMessageRef: `codex-panel:${generation}`,
  });
  // 合成槽也必须声明活动批次，不能只凭历史决定文件通过建模前的审阅门。
  fixture.write(`${root}.json`, { ...slot, reviewStage: stage, reviewKind: kind, reviewId, decisionRef });
  return decisionRef;
}

/** 建立模型导入与消费证据，高风险时另建首件验证记录。 */
function attachModel(fixture, work) {
  if (fixture.model) return;
  attachModelSpec(fixture);
  const source = fixture.write('assets-source/building.blend', '合成模型源；不代表实际 Blender 文件。\n');
  const output = fixture.write('public/assets/building.glb', '合成模型；不代表实际 glTF 资产。\n');
  const sceneRef = fixture.write('src/game/sample-scene.ts', '// 合成代表模块试接场景源。\n');
  const importLog = fixture.write(`${work.evidenceRoot}/model-import.log`, '合成模型导入命令输出\n');
  const importEvidenceRef = fixture.write(`${work.evidenceRoot}/model-import.json`, {
    ...fixture.context, assetId: 'building-a', status: 'PASS', importer: 'synthetic-importer',
    outputRef: output, commandEvidenceRef: importLog,
  });
  const consumerEvidenceRef = fixture.write(`${work.evidenceRoot}/model-consumer.json`, {
    ...fixture.context, assetId: 'building-a', status: 'PASS', nodeId: 'World/Building', sceneRef, outputRef: output,
  });
  // 原生和已有资产不进入拆解流程，纯三维场景仍可全程不引入图片。
  const route = fixture.read(fixture.modelSpecRef).modelingRoutes?.[0]?.route;
  fixture.model = {
    assetType: 'model', assetId: 'building-a', sourceKind: 'hand-authored', sourceRef: source.path,
    sourceSha256: source.sha256, output: output.path, outputSha256: output.sha256,
    importEvidenceRef, consumerEvidenceRef,
    ...(['blender', 'meshy'].includes(route) && { breakdownDecisionRef: fixture.breakdownDecisionRef ?? attachBreakdown(fixture, work) }),
  };
  const qualityChecks = ['themeFit', 'audienceFit', 'taskReadability', 'viewingComfort', 'artCompletion'].map((dimension) => {
    const ref = fixture.write(`${work.evidenceRoot}/model-quality-${dimension}.txt`, `合成审阅记录：${dimension}\n`);
    return { dimension, status: 'PASS', evidenceRef: ref.path };
  });
  if (fixture.productionRisk === 'high') {
    const runtimeRef = writeRun(fixture, work, 'sample', sceneRef, {
      modelBindings: [{ assetId: 'building-a', nodeId: 'World/Building', outputRef: output }],
    });
    fixture.sampleRef = fixture.write(`${work.evidenceRoot}/sample.json`, {
      ...fixture.context, kind: 'production-sample', phase: 'sample', assetId: 'building-a',
      scopeIds: ['building-a'], basisRef: fixture.modelSpecRef, evidenceRoot: work.evidenceRoot,
      sceneRef, runtimeRef, sourceRefs: [source], outputs: [output],
    });
  }
  fixture.assetReviewRef = fixture.write('reviews/assets.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack, visualStage: 'ASSETS',
    candidateId: work.visual.candidateId, technicalStatus: 'PASS', humanStatus: 'PASS',
    userMessageRef: 'test-only://model-approval', qualityChecks, assets: [fixture.model],
    evidenceRoot: work.evidenceRoot, ...(fixture.sampleRef ? { modelSampleRef: fixture.sampleRef } : {}),
  });
}

/** 使用同一灰模与空间依据建立当前阶段的新冻结合同，不覆盖历史阶段文件。 */
export function attachWorld3DPhase(fixture, stage, work = fixture.work) {
  const index = ['V1', 'V2', 'LAYOUT', 'ASSETS', 'V3'].indexOf(stage);
  assert.ok(index >= 0);
  if (stage === 'V3' && !work.visual.modelBaselineRef) {
    // 仅单元测试构造合成 ASSETS 归档；公共流程由控制器自行冻结真实阶段归档。
    attachWorld3DPhase(fixture, 'ASSETS', work);
    work.visual.modelBaselineRef = fixture.write('spec/synthetic-v4-archive.json', {
      visualStage: 'ASSETS', revision: 1,
      world3dModelBaseline: {
        workItemId: work.workItemId, projectId: work.projectId, stack: work.stack,
        objectId: work.visual.objectId, candidateId: work.visual.candidateId,
        evidenceRoot: work.evidenceRoot, assetReviewRef: work.assetReviewRef,
        domainEvidenceRef: work.visual.domainEvidenceRef,
      },
    });
  }
  work.visual.stage = stage;
  work.visual.candidateId = fixture.context.candidateId;
  const contract = { ...fixture.contract, stage };
  if (index >= 1) {
    attachDesign(fixture, work, contract);
    work.globalVisualBaselineRef = fixture.baselineRef;
    work.visual.functionBaselineRef ??= fixture.write(`${work.evidenceRoot}/synthetic-function-baseline.json`, {
      ...fixture.context, mode: 'local', designRoute: 'world-3d',
      world3dBlockoutEvidenceRoot: fixture.work.evidenceRoot,
      world3dBlockoutRefs: { spatialSpecRef: contract.spatialSpecRef, blockoutRef: contract.blockoutRef, blockoutRunRef: contract.blockoutRunRef },
      work: { ...structuredClone(fixture.work), globalState: 'PASSED', visual: { ...fixture.work.visual, stage: 'V1' } },
    });
    Object.assign(contract, {
      reviewRef: fixture.reviewRef, spaceApprovalRef: fixture.spaceApprovalRef,
      directionRef: fixture.directionRef, directionApprovalRef: fixture.directionApprovalRef,
      functionBaselineRef: work.visual.functionBaselineRef,
    });
  }
  if (index >= 2) {
    attachModelSpec(fixture);
    contract.modelSpecRef = fixture.modelSpecRef;
    contract.productionRisk = fixture.productionRisk;
  }
  if (index >= 3) {
    attachModel(fixture, work);
    if (fixture.sampleRef) contract.sampleRef = fixture.sampleRef;
    work.assetReviewRef = fixture.assetReviewRef;
  }
  if (index >= 4) {
    const formalSceneRef = fixture.write('src/game/formal-scene.ts', '// 合成最终场景源。\n');
    const formalRunRef = writeRun(fixture, work, 'formal', formalSceneRef, {
      environmentRef: fixture.write(`${work.evidenceRoot}/formal-environment.json`,
        environmentReadbackFixture(work, formalSceneRef, 'synthetic-formal')),
      modelBindings: [{ assetId: fixture.model.assetId, nodeId: 'World/Building', outputRef: { path: fixture.model.output, sha256: fixture.model.outputSha256 } }],
    });
    const displayApprovalRef = writeApproval(fixture, 'display', 'V3', 'runtime-acceptance', formalSceneRef,
      [formalRunRef, fixture.assetReviewRef]);
    Object.assign(contract, { formalSceneRef, formalRunRef, displayApprovalRef });
  }
  fixture.contract = contract;
  fixture.sequence += 1;
  work.visual.domainEvidenceRef = fixture.write(`spec/world-${stage}-${fixture.sequence}.json`, contract);
  if (index >= 3 && !work.visual.modelProductionBasisRef) {
    // 直接构造 ASSETS/V3 的合同测试没有经过真实 LAYOUT 推进，单独补齐同形状的合成归档。
    const previous = { ...contract, stage: 'LAYOUT' };
    for (const name of ['sampleRef', 'modelReuseRef', 'formalSceneRef', 'formalRunRef', 'displayApprovalRef']) delete previous[name];
    const domainEvidenceRef = fixture.write(`spec/synthetic-world-v3-${fixture.sequence}.json`, previous);
    work.visual.modelProductionBasisRef = fixture.write(`spec/synthetic-production-basis-${fixture.sequence}.json`, {
      visualStage: 'LAYOUT',
      world3dModelProductionBasis: {
        workItemId: work.workItemId, projectId: work.projectId, stack: work.stack,
        objectId: work.visual.objectId, candidateId: work.visual.candidateId, domainEvidenceRef,
      },
    });
  }
  fixture.work = work;
  return contract;
}

/** 模拟领域模块的必要回调，正式控制器闭环测试另行执行真实工程证据门。 */
export function syntheticCallbacks(fixture) {
  return {
    validateEvidence: () => ({ manifest: { synthetic: true } }),
    validateAssetReview: (_repo, work) => fixture.read(work.assetReviewRef),
  };
}
