import { formalIntegrationFixture } from './asset-formal-integration-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import addFormats from '../../skills/app-skill-runtime/ajv-formats.mjs';
import { validateBoundVisualManifest, validateDomainTarget } from '../../skills/app-workflow-control/scripts/runtime/domain-target-check.mjs';
import { validateMultiVisualStage } from '../../skills/app-workflow-control/scripts/runtime/multi-visual-contract.mjs';
import { unityGameViewCaptureFixture, unityLayoutFixture, unityLayoutMeasurement } from './unity-text-fixture.mjs';
import { assertAssetReview } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { minimalPng, validManifest } from '../../skills/cocos-game-asset-integration/scripts/visual-manifest-test-fixtures.mjs';
import { fixtureLayoutDocument } from '../../skills/cocos-domain-contracts/scripts/v2-layout-source-test-fixtures.mjs';
import { validManifest as phaserManifest, minimalPng as phaserPng } from '../../skills/phaser4-game-asset-integration/scripts/visual-manifest-test-fixtures.mjs';
import { validManifest as threeManifest, minimalPng as threePng } from '../../skills/threejs-game-asset-integration/scripts/visual-manifest-test-fixtures.mjs';
import { createFixture, putJson, readWork } from './controller-fixture.mjs';

/** 将测试工件写入独立临时项目，避免污染真实工作区。 */
function put(repo, path, value) {
  const file = join(repo, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.isBuffer(value) ? value : JSON.stringify(value));
}

test('独立领域清单入口拒绝跨栈、错阶段及未绑定清单', async (t) => {
  const { repo, workPath } = await createFixture({ id: 'bound-manifest', stack: 'phaser', type: 'SCENE' });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const manifest = Buffer.from(JSON.stringify({ visualStage: 'ASSETS' }));
  put(repo, 'visual/manifest.json', manifest);
  put(repo, 'visual/other.json', manifest);
  const work = await readWork(repo, workPath);
  work.visual.stage = 'V2';
  work.visual.targets = [{ targetId: 'view', candidateId: 'candidate', domainEvidenceRef: { path: 'visual/manifest.json', sha256: createHash('sha256').update(manifest).digest('hex') } }];
  await putJson(repo, workPath, work);
  const binding = { schemaVersion: '1.0', workItemPath: workPath, targetId: 'view' };
  const check = (path, stage, stack) => validateBoundVisualManifest(repo, join(repo, path), binding, stage, stack);
  await assert.rejects(check('visual/manifest.json', 'ASSETS', 'cocos'), /技术栈|阶段|绑定/);
  await assert.rejects(check('visual/manifest.json', 'V3', 'phaser'), /阶段|绑定/);
  await assert.rejects(check('visual/other.json', 'ASSETS', 'phaser'), /绑定|领域文件/);
  await assert.rejects(check('visual/manifest.json', 'LAYOUT', 'phaser'), /阶段|绑定/);
  await assert.rejects(check('visual/manifest.json', 'ASSETS', 'phaser'), /assetReviewRef|资源评审|素材评审/);
  const failedReview = { schemaVersion: '1.0', visualStage: 'ASSETS', workItemId: work.workItemId, stack: 'phaser',
    candidateId: 'candidate', technicalStatus: 'FAIL', humanStatus: 'PASS' };
  const bytes = Buffer.from(JSON.stringify(failedReview));
  put(repo, 'visual/assets.json', bytes);
  work.visual.targets[0].assetReviewRef = { path: 'visual/assets.json', sha256: createHash('sha256').update(bytes).digest('hex') };
  await putJson(repo, workPath, work);
  await assert.rejects(check('visual/manifest.json', 'ASSETS', 'phaser'), /technicalStatus|技术.*通过/);
});

/** 使用正式 Cocos 测试夹具建立同一目标与实际 PNG 文件。 */
function webFixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'domain-target-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const image = minimalPng(390, 844);
  const sha256 = createHash('sha256').update(image).digest('hex');
  const manifest = validManifest();
  manifest.visualStage = 'V2';
  manifest.visualStageState = 'in-progress';
  put(repo, 'evidence/visual/mockup.png', image);
  put(repo, manifest.scene_reconstruction_contract.layout_decomposition.layout_source.nodes_file, fixtureLayoutDocument(manifest.scene_reconstruction_contract));
  put(repo, 'docs/visual-assets.json', manifest);
  return {
    repo, manifest,
    work: { workItemId: manifest.workItemId, workItemType: 'SCENE', stack: 'cocos' },
    target: { targetId: 'view-1', candidateId: manifest.candidateVersion, sceneId: 'main-gameplay', stateId: 'default', viewport: { width: 390, height: 844 }, referenceTarget: { path: 'evidence/visual/mockup.png', sha256 }, domainEvidenceRef: { path: 'docs/visual-assets.json' } },
  };
}

test('V2 调用 Cocos 场景目标合同并拒绝目标身份错绑', (t) => {
  const fixture = webFixture(t);
  const { repo, work, target, manifest } = fixture;
  assert.equal(validateDomainTarget(repo, work, target, 'V2'), true);
  assert.throws(() => validateDomainTarget(repo, work, target, 'V1'), /不支持的领域校验阶段/);
  assert.throws(() => validateDomainTarget(repo, work, { ...target, candidateId: 'wrong' }, 'V2'), /候选/);
  assert.throws(() => validateDomainTarget(repo, work, { ...target, sceneId: 'wrong' }, 'V2'), /场景/);
  assert.throws(() => validateDomainTarget(repo, work, { ...target, viewport: { width: 1, height: 844 } }, 'V2'), /viewport/);
  assert.throws(() => validateDomainTarget(repo, work, { ...target, referenceTarget: { ...target.referenceTarget, sha256: '0'.repeat(64) } }, 'V2'), /绑定/);
  put(repo, 'docs/visual-assets.json', { ...manifest, visualStage: 'V3' });
  assert.throws(() => validateDomainTarget(repo, work, target, 'V2'), /阶段.*不匹配/);
  const bad = structuredClone(manifest);
  delete bad.scene_reconstruction_contract.reference_technical_conflicts;
  put(repo, 'docs/visual-assets.json', bad);
  assert.throws(() => validateDomainTarget(repo, work, target, 'V2'), /reference_technical_conflicts/);
  delete bad.visualStageModel;
  put(repo, 'docs/visual-assets.json', bad);
  assert.throws(() => validateDomainTarget(repo, work, target, 'V2'), /阶段语义标记/);
});

test('V2 不要求尚未生成的 LAYOUT 布局节点文件', (t) => {
  const { repo, work, target, manifest } = webFixture(t);
  const v1 = structuredClone(manifest);
  v1.scene_reconstruction_contract.layout_decomposition = {};
  put(repo, 'docs/visual-assets.json', v1);
  assert.equal(validateDomainTarget(repo, work, target, 'V2'), true);
});

test('公共 LAYOUT 不以结构 PASS 代替真实文件门且拒绝不存在的领域文件', (t) => {
  const { repo, work, target, manifest } = webFixture(t);
  put(repo, 'docs/visual-assets.json', { ...manifest, visualStage: 'LAYOUT', visualStageState: 'layout-ready' });
  assert.throws(() => validateDomainTarget(repo, work, target, 'LAYOUT'), /清单失败|文件不存在|未通过/);
  assert.throws(() => validateDomainTarget(repo, work, { ...target, domainEvidenceRef: { path: 'docs/missing.json' } }, 'LAYOUT'), /不存在/);
  assert.throws(() => validateDomainTarget(repo, { ...work, stack: 'unknown' }, target, 'V2'), /不支持/);
});

test('未安装当前栈领域脚本时明确阻断而非跳过', (t) => {
  const { repo, work, target } = webFixture(t);
  const runtime = join(repo, 'isolated', 'skills', 'app-workflow-control', 'scripts', 'runtime');
  mkdirSync(runtime, { recursive: true });
  // 隔离工程只缺目标技术栈的校验器，保留公共文案检查的静态依赖，确保能执行到领域门禁。
  const shared = join('skills', 'app-domain-toolkit', 'scripts', 'visual');
  mkdirSync(join(repo, 'isolated', shared), { recursive: true });
  copyFileSync(resolve(shared, 'control-copy.mjs'), join(repo, 'isolated', shared, 'control-copy.mjs'));
  for (const name of ['domain-target-check.mjs', 'visual-confirmation-domain.mjs', 'io.mjs', 'art-experience.mjs', 'timestamp-contract.mjs', 'runtime-layout-evidence.mjs', 'web-text-stage.mjs', 'asset-text-restoration.mjs', 'visual-acceptance-evidence.mjs', 'visual-text-acceptance.mjs', 'visual-prompt-acceptance.mjs', 'unity-image-acceptance.mjs', 'unity-trial-capture-evidence.mjs', 'multi-visual-contract.mjs']) copyFileSync(resolve('skills/app-workflow-control/scripts/runtime', name), join(runtime, name));
  const moduleUrl = pathToFileURL(join(runtime, 'domain-target-check.mjs')).href;
  const script = `import {validateDomainTarget} from ${JSON.stringify(moduleUrl)}; const [repo,work,target]=JSON.parse(process.argv[1]); try {validateDomainTarget(repo,work,target,'V2'); process.exitCode=1;} catch(e) {process.stdout.write(e.message);}`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify([repo, work, target])], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /缺少 cocos 场景领域校验器/);
});

test('Phaser 与 Three.js 使用各自的实际 V2 合同，且不能跨候选冒充', (t) => {
  for (const [stack, makeManifest, makePng] of [['phaser', phaserManifest, phaserPng], ['threejs', threeManifest, threePng]]) {
    const repo = mkdtempSync(join(tmpdir(), `domain-target-${stack}-`));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    const manifest = makeManifest();
    manifest.visualStage = 'V2';
    manifest.visualStageState = 'in-progress';
    const targetPath = manifest.reference_target.original_file;
    const size = manifest.scene_reconstruction_contract.target_conditions.viewport;
    const image = makePng(size.width, size.height);
    const sha256 = createHash('sha256').update(image).digest('hex');
    const target = { targetId: 'view-1', candidateId: manifest.candidateVersion, sceneId: manifest.scene_reconstruction_contract.target_conditions.scene_id, stateId: manifest.scene_reconstruction_contract.target_conditions.state_id, viewport: size, referenceTarget: { path: targetPath, sha256 }, domainEvidenceRef: { path: 'docs/visual-assets.json' } };
    put(repo, targetPath, image);
    put(repo, 'docs/visual-assets.json', manifest);
    const work = { workItemId: manifest.workItemId, workItemType: 'SCENE', stack };
    assert.equal(validateDomainTarget(repo, work, target, 'V2'), true, stack);
    assert.throws(() => validateDomainTarget(repo, work, { ...target, candidateId: 'wrong' }, 'V2'), /候选/);
  }
});

/** Unity 原生响应式合同最小有效夹具，基于正式 Unity 合同字段。 */
function unityContract() {
  return {
    version: 'unity-responsive/1.0', uiSystem: 'UGUI',
    logicalSpace: { mode: 'Canvas', referenceResolution: { width: 1920, height: 1080 }, unit: 'Unity logical units' },
    backbuffer: { source: 'Display', policy: 'measured', measuredAtRuntime: true },
    panel: { mode: 'Overlay', panelId: 'Canvas', runtimePanel: false },
    renderTexture: { enabled: false, format: 'none', resolutionPolicy: 'measured' },
    canvasScaler: { status: 'configured', enabled: true, mode: 'Scale With Screen Size', screenMatchMode: 'MatchWidthOrHeight', referenceResolution: { width: 1920, height: 1080 }, matchWidthOrHeight: 1 },
    panelSettings: { status: 'not-applicable', reason: 'UGUI' },
    camera: { id: 'Camera', renderMode: 'ScreenSpaceCamera', viewport: { width: 1920, height: 1080 }, projection: 'Orthographic', measuredAtRuntime: true },
    safeArea: { source: 'Screen.safeArea', policy: 'inset', measuredAtRuntime: true },
    inputCoordinates: { inputSystem: 'InputSystem', eventSystem: 'EventSystem', screenToLocal: 'RectTransformUtility', cameraRaycast: 'Camera' },
    resize: { mode: 'reflow', events: ['resize'], sameProcess: true },
    orientation: { supported: ['landscape'], runtimeReflow: true },
    textLocalization: { programmatic: false },
    resourceResolution: { sourceScale: 1, runtimeScalePolicy: 'platform', platformMeasured: true },
    performanceBudget: { frameTimeMs: 16, uiDrawCalls: 80, renderTexturePixels: 1000, memoryMb: 100, degradationPolicy: 'tier' },
    representativeViewports: [{ id: 'a', width: 1920, height: 1080, orientation: 'landscape' }, { id: 'b', width: 1280, height: 720, orientation: 'landscape' }],
    requiredRuntimeEvidence: ['gameView', 'screen', 'backbuffer', 'canvasScalerOrPanelSettings', 'camera', 'screenSafeArea', 'inputHit', 'resizeOrientationTrajectory', 'screenshot', 'supportedOrientations'],
  };
}

test('Unity 使用真实响应式合同并拒绝错误包装或伪造原生运行记录', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'unity-domain-target-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const image = Buffer.from('冻结目标内容');
  const referenceTarget = { path: 'visual/target.png', sha256: createHash('sha256').update(image).digest('hex') };
  const target = { targetId: 'view-1', candidateId: 'c1', sceneId: 'Main', stateId: 'default', viewport: { width: 1920, height: 1080 }, referenceTarget, domainEvidenceRef: { path: 'docs/unity-domain.json' } };
  const work = { workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stack: 'unity' };
  const native = { schemaVersion: '1.0', visualStageModel: 'module-four-phase-v1', workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stageId: 'scene-production', globalState: 'REVIEW', scene: { sceneId: 'Main', stage: 'V2', status: 'IN_PROGRESS' }, responsiveContract: unityContract(), baselineHash: 'sha256:abc', revision: 0, objective: '场景验收', moduleIds: ['scene'], allowedPaths: ['Assets/**'], forbiddenPaths: ['Library/**'], allowedActions: ['unity-code-change'], actionLevel: 'A3', actionType: 'unity-code-change', gateStatus: { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' } };
  const envelope = { ...target, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: 'docs/native-evidence.json' } };
  put(repo, referenceTarget.path, image);
  put(repo, 'docs/native-work.json', native);
  put(repo, target.domainEvidenceRef.path, envelope);
  assert.equal(validateDomainTarget(repo, work, target, 'V2'), true);
  assert.throws(() => validateDomainTarget(repo, work, { ...target, stateId: 'other' }, 'V2'), /stateId/);
  put(repo, 'docs/native-work.json', { ...native, projectId: 'another-project' });
  assert.throws(() => validateDomainTarget(repo, work, target, 'V2'), /项目.*错绑/);
  const oldNative = { ...native };
  delete oldNative.visualStageModel;
  put(repo, 'docs/native-work.json', oldNative);
  assert.throws(() => validateDomainTarget(repo, work, target, 'V2'), /visualStageModel|语义标记/);
  put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, stage: 'V1' } });
  assert.throws(() => validateDomainTarget(repo, work, target, 'V2'), /阶段错绑/);
  put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, stage: 'LAYOUT' } });
  put(repo, 'docs/native-evidence.json', { visualStageModel: 'module-four-phase-v1', workItemId: 'WI-1', workItemType: 'SCENE', visualStage: 'LAYOUT', verdict: 'PASS', contractVersions: { responsiveContract: '1' } });
  assert.throws(() => validateDomainTarget(repo, work, target, 'LAYOUT'), /未通过/);
  put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, stage: 'V3' } });
  put(repo, 'docs/native-evidence.json', { visualStageModel: 'module-four-phase-v1', workItemId: 'WI-1', workItemType: 'SCENE', visualStage: 'V3', verdict: 'PASS', candidateId: 'c1', contractVersions: { responsiveContract: '1' } });
  assert.throws(() => validateDomainTarget(repo, work, target, 'V3'), /未通过/);
});

/** 构造结构合法的合成证据，验证字段及实际文件门，不代表真实运行验收。 */
function unityEvidence(stage, candidateId) {
  const evidence = {
    schemaVersion: '1.0', visualStageModel: 'module-four-phase-v1', evidenceId: 'ev-1', workItemId: 'WI-1', packageId: 'pkg-1',
    workItemType: 'SCENE', visualStage: stage === 'V3' ? 'V3' : 'V2', contractVersions: { responsiveContract: 'unity-responsive/1.0' },
    baselineHash: 'sha256:abc', recordedAt: '2026-10-26T00:00:00.000Z', verdict: 'PASS',
    gateResults: Object.fromEntries(['F0', 'F1', 'F2', 'F3', 'F4'].map((gate) => [gate, { status: gate === 'F4' ? 'NOT_RUN' : 'PASS', summary: '合成夹具', evidenceRefs: [] }])),
    unityEvidence: { editorStable: 'PASS', compile: 'PASS', domainReload: 'PASS', console: 'PASS', scenePrefabImporterGuid: 'PASS' },
    candidateId,
  };
  if (stage === 'V3') {
    const artifact = (source) => ({ source, measured: true, path: 'evidence/synthetic.bin' });
    evidence.responsiveEvidence = {
      gameView: artifact('GameView'), screen: artifact('Screen'), backbuffer: artifact('backbuffer'),
      canvasScaler: artifact('CanvasScaler'), camera: artifact('Camera'), screenshot: artifact('Screenshot'),
      safeArea: { source: 'Screen.safeArea', measured: true, rect: { x: 0, y: 0, width: 1920, height: 1080 } },
      inputHit: { system: 'InputSystem', eventSystem: 'EventSystem', hit: true, coordinates: { x: 1, y: 1 } },
      resizeOrientationTrajectory: { sameProcess: true, events: [{ type: 'resize' }, { type: 'resize' }] }, supportedOrientations: ['landscape'],
    };
    evidence.productionContractAudit = { status: 'PASS', contractVersion: '1', staticDeclarationOnly: false, buildOnly: false, singleScreenshotOnly: false };
  }
  return evidence;
}

/** 写入 V3 美术验收所需的结构化测试材料；不把合成数据视为实际人工结论。 */
function putUnityArtFixture(repo, candidateId, target) {
  const budget = { brightnessContrast: 'test', screenCoverage: 'test', duration: 'test', triggerFrequency: 'test', maxConcurrent: 1, recovery: 'test', blendPolicy: 'test' };
  put(repo, 'evidence/brief.json', { schemaVersion: '1.0', projectId: 'p1', theme: 'test', audience: { facts: ['test'], assumptions: [] }, coreLoop: 'test', experienceGoals: ['test'], viewingContext: 'test', visualHierarchy: ['test'], intensityBudget: { normal: budget, operation: budget, peak: budget, measurementMethod: 'test' } });
  put(repo, 'evidence/synthetic.bin', Buffer.from('synthetic test artifact'));
  put(repo, 'evidence/synthetic.mp4', Buffer.from('synthetic test recording'));
  put(repo, 'evidence/acceptance.json', {
    schemaVersion: '1.0', workItemId: 'WI-1', candidateId, candidateVersion: 'version-1', sceneId: 'Main', artBriefRef: 'evidence/brief.json',
    qualityResults: Object.fromEntries(['themeFit', 'audienceFit', 'gameplayReadability', 'viewingComfort', 'artCompletion'].map((key) => [key, { status: 'PASS', reason: '合成夹具' }])),
    scenarios: [
      { id: 'normal-play', required: true, reason: '合成夹具', status: 'PASS', recordingPath: 'evidence/synthetic.mp4', durationSeconds: 10, startSeconds: 0, endSeconds: 10, eventCount: 1, peakConcurrency: 1, viewport: { width: 1920, height: 1080 }, targetId: target.targetId, stateId: target.stateId, referenceTarget: target.referenceTarget, observations: '合成夹具' },
      ...['repeated-feedback', 'event-peak', 'overlap-peak'].map((id) => ({ id, required: false, reason: '合成夹具', status: 'NOT_APPLICABLE' })),
    ], confirmedBy: 'test', confirmedAt: '2026-10-26T00:00:00.000Z', userMessageRef: 'test', userText: '合成夹具',
  });
}

test('Unity LAYOUT–V3 经领域门接受完整合同，并拒绝候选、场景和运行文件错绑', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'unity-domain-stages-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const image = Buffer.from('合成目标');
  const referenceTarget = { path: 'visual/target.png', sha256: createHash('sha256').update(image).digest('hex') };
  const target = { targetId: 'view-1', candidateId: 'c1', sceneId: 'Main', stateId: 'default', viewport: { width: 1920, height: 1080 }, referenceTarget, domainEvidenceRef: { path: 'docs/unity-domain.json' } };
  const work = { workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stack: 'unity', evidenceRoot: 'evidence', evidenceRef: { path: 'evidence/manifest.json' } };
  const save = (path, value) => { put(repo, path, value); return { path, sha256: createHash('sha256').update(readFileSync(join(repo, path))).digest('hex') }; };
  const layout = unityLayoutFixture(save, target, { prefix: 'docs/single' });
  target.reviews = { LAYOUTLayout: save('docs/single-review.json', { layoutSpecRef: layout.planRef }) };
  const native = { schemaVersion: '1.0', visualStageModel: 'module-four-phase-v1', workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stageId: 'scene-production', globalState: 'REVIEW', scene: { sceneId: 'Main', stage: 'V2', status: 'IN_PROGRESS' }, responsiveContract: unityContract(), baselineHash: 'sha256:abc', revision: 0, objective: '场景验收', moduleIds: ['scene'], allowedPaths: ['Assets/**'], forbiddenPaths: ['Library/**'], allowedActions: ['unity-code-change'], actionLevel: 'A3', actionType: 'unity-code-change', gateStatus: { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' } };
  put(repo, referenceTarget.path, image);
  put(repo, target.domainEvidenceRef.path, { ...target, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: 'docs/native-evidence.json' } });
  putUnityArtFixture(repo, target.candidateId, target);
  put(repo, 'evidence/manifest.json', { workItemId: work.workItemId, stack: work.stack, visualStage: 'V3', items: [{ category: 'art-experience-acceptance', status: 'PASS', targetId: target.targetId, path: 'evidence/acceptance.json' }] });
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const schema = JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/schemas/art-experience-acceptance.schema.json', import.meta.url), 'utf8'));
  const validateAcceptance = ajv.compile(schema);
  const acceptance = JSON.parse(readFileSync(join(repo, 'evidence/acceptance.json'), 'utf8'));
  assert.equal(validateAcceptance(acceptance), true, JSON.stringify(validateAcceptance.errors));
  const incompleteAcceptance = structuredClone(acceptance);
  delete incompleteAcceptance.scenarios[0].stateId;
  assert.equal(validateAcceptance(incompleteAcceptance), false, '目标情境不得缺少状态绑定');
  for (const stage of ['LAYOUT', 'ASSETS', 'V3']) {
    put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, stage: stage === 'V3' ? 'V3' : 'V2' } });
    const evidence = unityEvidence(stage, target.candidateId);
    put(repo, 'docs/native-evidence.json', evidence);
    assert.equal(validateDomainTarget(repo, work, target, stage), true, stage);
    put(repo, 'docs/native-evidence.json', { ...evidence, candidateId: 'other' });
    assert.throws(() => validateDomainTarget(repo, work, target, stage), /候选|candidateId/, stage);
    put(repo, 'docs/native-evidence.json', evidence);
    put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, sceneId: 'Other', stage: stage === 'V3' ? 'V3' : 'V2' } });
    assert.throws(() => validateDomainTarget(repo, work, target, stage), /场景|sceneId/, stage);
  }
  put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, stage: 'V3' } });
  put(repo, 'docs/native-evidence.json', unityEvidence('V3', target.candidateId));
  // 包装字段与目标同时变化时，不能冒充已经人工验收过的运行情境。
  for (const changed of [{ ...target, stateId: 'other' }, { ...target, viewport: { width: 37, height: 41 } }]) {
    put(repo, target.domainEvidenceRef.path, { ...changed, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: 'docs/native-evidence.json' } });
    assert.throws(() => validateDomainTarget(repo, work, changed, 'V3'), /状态和视口|stateId/);
  }
  const alternative = Buffer.from('其他目标');
  put(repo, 'visual/other.png', alternative);
  const changedTarget = { ...target, referenceTarget: { path: 'visual/other.png', sha256: createHash('sha256').update(alternative).digest('hex') } };
  put(repo, target.domainEvidenceRef.path, { ...changedTarget, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: 'docs/native-evidence.json' } });
  assert.throws(() => validateDomainTarget(repo, work, changedTarget, 'V3'), /未唯一绑定/);
  put(repo, target.domainEvidenceRef.path, { ...target, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: 'docs/native-evidence.json' } });
  const missing = unityEvidence('V3', target.candidateId);
  missing.responsiveEvidence.screen.path = 'evidence/missing.bin';
  put(repo, 'docs/native-evidence.json', missing);
  assert.throws(() => validateDomainTarget(repo, work, target, 'V3'), /不存在/);
});

test('Unity ASSETS 从资源评审核对文字试装，V3 使用新的正式运行批次', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'unity-v4-text-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const save = (path, value) => { put(repo, path, value); return { path, sha256: createHash('sha256').update(readFileSync(join(repo, path))).digest('hex') }; };
  const image = Buffer.from('确认稿');
  const referenceTarget = save('visual/target.png', image);
  const target = { targetId: 'view-1', candidateId: 'c1', sceneId: 'Main', stateId: 'default', viewport: { width: 1920, height: 1080 }, referenceTarget, domainEvidenceRef: { path: 'docs/unity-domain.json' } };
  const work = { workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stack: 'unity', evidenceRoot: 'evidence', evidenceRef: { path: 'evidence/manifest.json' } };
  const layout = unityLayoutFixture(save, target, { prefix: 'docs/text', withText: true });
  target.reviews = { LAYOUTLayout: save('docs/text-review.json', { layoutSpecRef: layout.planRef }) };
  const native = { schemaVersion: '1.0', visualStageModel: 'module-four-phase-v1', workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stageId: 'scene-production', globalState: 'REVIEW', scene: { sceneId: 'Main', stage: 'V2', status: 'IN_PROGRESS' }, responsiveContract: unityContract(), baselineHash: 'sha256:abc', revision: 0, objective: '场景验收', moduleIds: ['scene'], allowedPaths: ['Assets/**'], forbiddenPaths: ['Library/**'], allowedActions: ['unity-code-change'], actionLevel: 'A3', actionType: 'unity-code-change', gateStatus: { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' } };
  put(repo, 'docs/native-work.json', native);
  put(repo, 'docs/native-evidence.json', unityEvidence('ASSETS', target.candidateId));
  put(repo, target.domainEvidenceRef.path, { ...target, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: 'docs/native-evidence.json' } });
  const report = unityLayoutMeasurement(layout.plan, layout.planRef, { workItemId: work.workItemId, candidateId: target.candidateId, outputPath: 'evidence/v4-text.json' });
  report.textOnly = true;
  report.formalIntegration = formalIntegrationFixture(repo, layout.plan.scenePath);
  const assetReview = { schemaVersion: '1.0', workItemId: work.workItemId, stack: 'unity', visualStage: 'ASSETS', candidateId: target.candidateId, assets: [{ assetId: 'scene', assetType: 'native-component', output: layout.plan.scenePath }] };
  const updateReport = () => {
    assetReview.textRestorationRef = save(report.outputPath, report);
    target.assetReviewRef = save('docs/assets.json', assetReview);
  };
  target.assetReviewRef = save('docs/assets.json', assetReview);
  assert.throws(() => validateDomainTarget(repo, work, target, 'ASSETS'), /textRestorationRef/);
  updateReport();
  assert.equal(validateDomainTarget(repo, work, target, 'ASSETS'), true);
  const measurement = report.measurements[0];
  measurement.componentSnapshot.textStyle.find((item) => item.name === 'visible').actualValue = 'false';
  updateReport();
  assert.throws(() => validateDomainTarget(repo, work, target, 'ASSETS'), /visible.*不一致/);
  measurement.componentSnapshot.textStyle.find((item) => item.name === 'visible').actualValue = 'true';
  measurement.componentSnapshot.textStyle.find((item) => item.name === 'content').actualValue = '';
  updateReport();
  assert.throws(() => validateDomainTarget(repo, work, target, 'ASSETS'), /content.*不一致/);
  measurement.componentSnapshot.textStyle.find((item) => item.name === 'content').actualValue = '确认';
  measurement.componentSnapshot.active = false;
  updateReport();
  assert.throws(() => validateDomainTarget(repo, work, target, 'ASSETS'), /缺少活动的实际组件/);
  measurement.componentSnapshot.active = true;
  updateReport();
  putUnityArtFixture(repo, target.candidateId, target);
  const finalReport = unityLayoutMeasurement(layout.plan, layout.planRef, { workItemId: work.workItemId, candidateId: target.candidateId, outputPath: 'evidence/runtime-layout.json' });
  put(repo, finalReport.outputPath, finalReport);
  put(repo, 'evidence/manifest.json', { workItemId: work.workItemId, stack: work.stack, visualStage: 'V3', items: [
    { category: 'runtime-layout', status: 'PASS', targetId: target.targetId, path: finalReport.outputPath },
    { category: 'art-experience-acceptance', status: 'PASS', targetId: target.targetId, path: 'evidence/acceptance.json' },
  ] });
  put(repo, 'docs/native-work.json', { ...native, scene: { ...native.scene, stage: 'V3' } });
  const evidence = unityEvidence('V3', target.candidateId);
  evidence.uiLayoutMeasurementRef = { path: finalReport.outputPath };
  put(repo, 'docs/native-evidence.json', evidence);
  assert.throws(() => validateDomainTarget(repo, work, target, 'V3'), /不能复用 ASSETS/);
  finalReport.runId = 'final-run';
  put(repo, finalReport.outputPath, finalReport);
  assert.equal(validateDomainTarget(repo, work, target, 'V3'), true);
  measurement.componentSnapshot.textStyle.find((item) => item.name === 'content').actualValue = '';
  updateReport();
  assert.throws(() => validateDomainTarget(repo, work, target, 'V3'), /content.*不一致/);

  // 原生领域入口也必须实际消费共用决议，不能只在独立辅助校验里通过。
  measurement.componentSnapshot.textStyle.find((item) => item.name === 'content').actualValue = '确认';
  work.visual = { objectId: target.sceneId, stage: 'V3' };
  const trialImage = Buffer.from('已确认试装');
  const acceptedScreenshot = save('visual/trial.png', trialImage);
  const userMessageRef = 'chat:thread/message:review';
  target.reviews.ASSETS = save('docs/v4-review.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    objectId: target.sceneId, targetId: target.targetId, candidateId: target.candidateId, stage: 'ASSETS',
    purpose: 'imported-assets', decision: 'APPROVED', referenceTarget, userMessageRef,
    targetRef: acceptedScreenshot.path, targetSha256: acceptedScreenshot.sha256 });
  const approvalIdentity = { stack: work.stack, workItemId: work.workItemId, targetId: target.targetId,
    candidateId: target.candidateId, reviewRef: target.reviews.ASSETS };
  const ruleApprovalRef = save('docs/trial-rule.json', { schemaVersion: '1.0', ...approvalIdentity,
    scope: 'accept-asset-text-trial', decision: 'APPROVED', userMessageRef: 'chat:thread/message:rule' });
  assetReview.technicalStatus = assetReview.humanStatus = 'PASS';
  assetReview.userMessageRef = userMessageRef;
  assetReview.textRestorationRef = save(report.outputPath, report);
  const gameViewCaptureRef = unityGameViewCaptureFixture(save, acceptedScreenshot, assetReview.textRestorationRef, report, trialImage.length);
  assetReview.textAcceptanceRef = save('docs/trial-acceptance.json', { schemaVersion: 'visual-text-acceptance/1.0',
    ...approvalIdentity, referenceTarget, sceneId: target.sceneId, stateId: target.stateId, acceptedScreenshot,
    userMessageRef, ruleApprovalRef, gameViewCaptureRef, textRestorationRef: assetReview.textRestorationRef });
  target.assetReviewRef = save('docs/assets.json', assetReview);
  assert.equal(validateDomainTarget(repo, work, target, 'V3'), true);
});

/** 使用真实领域和公共合同校验器，构造两目标的合成合同数据。 */
function unityMultiFixture(t, stage) {
  const repo = mkdtempSync(join(tmpdir(), 'unity-multi-stages-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const save = (path, value) => {
    put(repo, path, value);
    return { path, sha256: createHash('sha256').update(readFileSync(join(repo, path))).digest('hex') };
  };
  save('evidence/quality.txt', Buffer.from('合成测试数据'));
  const qualityChecks = ['themeFit', 'audienceFit', 'taskReadability', 'viewingComfort', 'artCompletion'].map((dimension) => ({ dimension, status: 'PASS', evidenceRef: 'evidence/quality.txt' }));
  const work = { workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stack: 'unity', evidenceRoot: 'evidence', evidenceRef: { path: 'evidence/manifest.json' }, visual: { objectId: 'Main', targets: [] } };
  const native = { schemaVersion: '1.0', visualStageModel: 'module-four-phase-v1', workItemId: 'WI-1', projectId: 'p1', workItemType: 'SCENE', stageId: 'scene-production', globalState: 'REVIEW', scene: { sceneId: 'Main', stage: stage === 'V3' ? 'V3' : 'V2', status: 'IN_PROGRESS' }, responsiveContract: unityContract(), baselineHash: 'sha256:abc', revision: 0, objective: '测试', moduleIds: ['scene'], allowedPaths: ['Assets/**'], forbiddenPaths: ['Library/**'], allowedActions: ['unity-code-change'], actionLevel: 'A3', actionType: 'unity-code-change', gateStatus: { F0: 'PASS', F1: 'PASS', F2: 'PASS', F3: 'NOT_RUN', F4: 'NOT_RUN' } };
  save('docs/native-work.json', native);
  const manifest = { workItemId: work.workItemId, stack: work.stack, visualStage: 'V3', items: [] };
  const visualCategories = ['runtime-layout', 'runtime-interaction'];
  for (const id of ['left', 'right']) {
    const candidateId = `candidate-${id}`;
    const referenceTarget = save(`visual/${id}.png`, Buffer.from(`合成目标 ${id}`));
    const target = { targetId: id, candidateId, sceneId: 'Main', stateId: 'default', viewport: { width: 1920, height: 1080 }, scope: id, referenceTarget, domainEvidenceRef: { path: `docs/domain-${id}.json` }, reviews: {} };
    putUnityArtFixture(repo, candidateId, target);
    const acceptancePath = `evidence/acceptance-${id}.json`;
    copyFileSync(join(repo, 'evidence/acceptance.json'), join(repo, acceptancePath));
    const evidence = unityEvidence(stage, candidateId);
    if (stage === 'V3') manifest.items.push({ category: 'art-experience-acceptance', status: 'PASS', targetId: id, path: acceptancePath });
    save(`docs/evidence-${id}.json`, evidence);
    save(target.domainEvidenceRef.path, { ...target, workItemId: work.workItemId, nativeWorkItemRef: { path: 'docs/native-work.json' }, nativeEvidenceRef: { path: `docs/evidence-${id}.json` } });
    const message = `synthetic-user-${id}`;
    target.assetReviewRef = save(`docs/assets-${id}.json`, { schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack, visualStage: 'ASSETS', candidateId, technicalStatus: 'PASS', humanStatus: 'PASS', userMessageRef: message, qualityChecks, assets: [{ assetId: id, assetType: 'image', output: referenceTarget.path, sourceRef: 'synthetic', sourceKind: 'hand-authored' }] });
    for (const [name, reviewStage, purpose] of [['V2', 'V2', 'target'], ['LAYOUTDecomposition', 'LAYOUT', 'decomposition'], ['LAYOUTLayout', 'LAYOUT', 'layout'], ['ASSETS', 'ASSETS', 'imported-assets'], ['V3', 'V3', 'runtime-acceptance']]) {
      const review = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: 'Main', targetId: id, candidateId, stage: reviewStage, purpose, decision: 'APPROVED', userMessageRef: message, referenceTarget, targetRef: referenceTarget.path, targetSha256: referenceTarget.sha256, ...(name === 'V2' ? { qualityChecks } : {}) };
      if (name === 'LAYOUTLayout') {
        review.decompositionReviewRef = target.reviews.LAYOUTDecomposition;
        review.layoutSpecRef = unityLayoutFixture(save, target, { prefix: `docs/${id}` }).planRef;
      }
      target.reviews[name] = save(`docs/review-${id}-${name}.json`, review);
    }
    work.visual.targets.push(target);
    for (const category of visualCategories) manifest.items.push({ category, status: 'PASS', targetId: id, path: 'evidence/synthetic.bin' });
  }
  const ids = work.visual.targets.map((target) => target.targetId);
  work.visual.coverageRef = save('docs/coverage.json', { workItemId: work.workItemId, sceneId: 'Main', status: 'CONFIRMED', userMessageRef: 'synthetic', targetIds: ids, targets: work.visual.targets.map(({ targetId, candidateId, sceneId, stateId, viewport, scope, referenceTarget }) => ({ targetId, candidateId, sceneId, stateId, viewport, scope, referenceTarget })) });
  work.visual.integrationEvidenceRef = save('docs/integration.json', { workItemId: work.workItemId, sceneId: 'Main', status: 'APPROVED', userMessageRef: 'synthetic', targetIds: ids });
  save('evidence/manifest.json', manifest);
  return { repo, work, manifest, options: { validateDomainTarget, validateAssetReview: assertAssetReview, manifest, visualCategories } };
}

test('Unity 多目标公共 ASSETS 与 V3 执行真实领域和素材校验，缺失单目标证据则失败', (t) => {
  for (const stage of ['ASSETS', 'V3']) {
    const f = unityMultiFixture(t, stage);
    assert.equal(validateMultiVisualStage(f.repo, f.work, stage, f.options).length, 2, stage);
    const bad = structuredClone(f.work);
    bad.visual.targets[1].domainEvidenceRef.path = bad.visual.targets[0].domainEvidenceRef.path;
    assert.throws(() => validateMultiVisualStage(f.repo, bad, stage, f.options), /绑定|targetId|candidateId/, stage);
    if (stage === 'V3') {
      f.manifest.items = f.manifest.items.filter((item) => !(item.targetId === 'right' && item.category === 'runtime-interaction'));
      assert.throws(() => validateMultiVisualStage(f.repo, f.work, stage, f.options), /right 缺少 V3 运行证据/);
    } else {
      delete bad.visual.targets[1].reviews.ASSETS;
      bad.visual.targets[1].domainEvidenceRef = f.work.visual.targets[1].domainEvidenceRef;
      assert.throws(() => validateMultiVisualStage(f.repo, bad, stage, f.options), /缺少 ASSETS 确认/);
    }
  }
});

test('多个场景目标可共享验收文件，但条目和候选必须逐目标唯一绑定', (t) => {
  const f = unityMultiFixture(t, 'V3');
  const left = JSON.parse(readFileSync(join(f.repo, 'evidence/acceptance-left.json'), 'utf8'));
  const right = JSON.parse(readFileSync(join(f.repo, 'evidence/acceptance-right.json'), 'utf8'));
  left.scenarios.push({ ...right.scenarios[0], candidateId: right.candidateId, candidateVersion: right.candidateVersion });
  left.scenarios = left.scenarios.filter((scenario) => scenario.id !== 'event-peak');
  left.scenarios.push({ id: 'event-peak', required: false, reason: '左目标不适用', status: 'NOT_APPLICABLE', targetId: 'left' });
  left.scenarios.push({ id: 'event-peak', required: false, reason: '右目标不适用', status: 'NOT_APPLICABLE', targetId: 'right', candidateId: right.candidateId, candidateVersion: right.candidateVersion });
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const schema = JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/schemas/art-experience-acceptance.schema.json', import.meta.url), 'utf8'));
  const validateAcceptance = ajv.compile(schema);
  assert.equal(validateAcceptance(left), true, JSON.stringify(validateAcceptance.errors));
  put(f.repo, 'evidence/shared.json', left);
  for (const item of f.manifest.items.filter((item) => item.category === 'art-experience-acceptance')) item.path = 'evidence/shared.json';
  put(f.repo, 'evidence/manifest.json', f.manifest);
  for (const target of f.work.visual.targets) assert.equal(validateDomainTarget(f.repo, f.work, target, 'V3'), true);
  const wrongState = structuredClone(left);
  wrongState.scenarios = wrongState.scenarios.filter((scenario) => scenario.id !== 'repeated-feedback');
  wrongState.scenarios.push({ ...wrongState.scenarios[0], id: 'repeated-feedback', stateId: 'wrong' });
  put(f.repo, 'evidence/shared.json', wrongState);
  assert.throws(() => validateDomainTarget(f.repo, f.work, f.work.visual.targets[0], 'V3'), /状态、视口或目标内容错绑/);
  put(f.repo, 'evidence/shared.json', left);
  const absent = structuredClone(left);
  absent.scenarios = absent.scenarios.filter((scenario) => !(scenario.id === 'event-peak' && scenario.targetId === 'right'));
  put(f.repo, 'evidence/shared.json', absent);
  assert.throws(() => validateDomainTarget(f.repo, f.work, f.work.visual.targets[1], 'V3'), /逐目标登记/);
  put(f.repo, 'evidence/shared.json', left);
  const duplicate = structuredClone(f.manifest);
  duplicate.items.push({ ...duplicate.items.find((item) => item.category === 'art-experience-acceptance') });
  put(f.repo, 'evidence/manifest.json', duplicate);
  assert.throws(() => validateDomainTarget(f.repo, f.work, f.work.visual.targets[0], 'V3'), /唯一/);
  put(f.repo, 'evidence/manifest.json', f.manifest);
  left.scenarios.at(-1).candidateId = left.candidateId;
  put(f.repo, 'evidence/shared.json', left);
  assert.throws(() => validateDomainTarget(f.repo, f.work, f.work.visual.targets[1], 'V3'), /候选/);
  f.manifest.items.find((item) => item.targetId === 'left' && item.category === 'art-experience-acceptance').path = 'docs/native-work.json';
  put(f.repo, 'evidence/manifest.json', f.manifest);
  assert.throws(() => validateDomainTarget(f.repo, f.work, f.work.visual.targets[0], 'V3'), /越出 evidenceRoot/);
});
