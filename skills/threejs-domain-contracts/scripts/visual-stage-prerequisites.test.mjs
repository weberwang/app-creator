/** V1→V4 视觉阶段硬门回归；LAYOUT 来源、ASSETS 资源和 V3 运行验收必须绑定。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { classifyVisibleVisualProductionIntegration, structuredVisualStageFailure, validateVisualStageDeclaration, validateVisualStagePrerequisites } from './visual-stage-prerequisites.mjs';
import { bindVisualEvidenceFixture } from './workflow-visual-evidence-fixture.mjs';

const SHA = `sha256:${'a'.repeat(64)}`;
const HASH2 = `sha256:${'b'.repeat(64)}`;
const HASH3 = `sha256:${'d'.repeat(64)}`;

function sha(path) { return `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`; }
function writeJson(root, relative, value) {
  const path = join(root, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return { path: relative.replaceAll('\\', '/'), sha256: sha(path) };
}
/** 构造严格 LAYOUT 冻结计划，并复用工作流夹具生成无需草图的 ASSETS/V3 来源链。 */
function evidenceSet(root, overrides = {}) {
  const sceneId = 'main-scene';
  const artifactFiles = {
    sceneMaster: 'docs/reference.png',
    reconstructionContract: 'docs/reconstruction-contract.json',
    decompositionAnnotation: 'docs/decomposition-annotation.png',
    technicalDecomposition: 'docs/technical-decomposition.json',
    confirmation: 'docs/v2-confirmation.json',
  };
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, artifactFiles.sceneMaster), 'reference image pixels\n', 'utf8');
  writeFileSync(join(root, artifactFiles.decompositionAnnotation), 'confirmed annotation pixels\n', 'utf8');
  writeFileSync(join(root, artifactFiles.technicalDecomposition), '{"analysis":"visual layout source"}\n', 'utf8');
  writeFileSync(join(root, artifactFiles.confirmation), 'machine layout check\n', 'utf8');
  const targetSha = sha(join(root, artifactFiles.sceneMaster));
  const artifact = (file) => ({ file, sha256: sha(join(root, file)), sceneId });
  const sourceNode = { layout_node_id: 'source-node', parent_layout_node_id: 'viewport', region_id: 'source-region', target_bounds: { x: 1, y: 2, width: 3, height: 4 } };
  const viewport = { width: 390, height: 844 };
  const nodesRef = writeJson(root, 'docs/layout-nodes.json', { schema: 'threejs-layout-nodes/1.0', target_sha256: targetSha, scene_id: sceneId, state_id: 'default', viewport, layout_nodes: [sourceNode] });
  const contract = {
    target_conditions: { target_sha256: targetSha, scene_id: sceneId, state_id: 'default', viewport },
    layout_decomposition: { layout_nodes: [sourceNode], layout_annotation: { layout_nodes_file: nodesRef.path, layout_nodes_sha256: nodesRef.sha256 } },
  };
  writeFileSync(join(root, artifactFiles.reconstructionContract), `${JSON.stringify(contract, null, 2)}\n`, 'utf8');
  const v2 = {
    schemaVersion: 'threejs-scene-v2-reconstruction-plan/1.0', visualStageModel: 'module-four-phase-v1',
    workItemId: 'WI-VISUAL', status: 'COMPLETE', stage: 'LAYOUT', frozen: true, sceneId,
    targetSha256: targetSha, candidateSha256: HASH2, diffFingerprint: HASH2,
    sceneMaster: artifact(artifactFiles.sceneMaster),
    sceneReconstructionContract: artifact(artifactFiles.reconstructionContract),
    decompositionAnnotation: artifact(artifactFiles.decompositionAnnotation),
    technicalDecomposition: artifact(artifactFiles.technicalDecomposition),
    visualDecompositionConfirmation: {
      confirmationId: 'CONFIRM-LAYOUT', confirmationMode: 'machine', status: 'PASS',
      targetSha256: targetSha, candidateSha256: HASH2, diffFingerprint: HASH2,
      evidenceFile: artifactFiles.confirmation, evidenceSha256: sha(join(root, artifactFiles.confirmation)),
    },
    visualProductionContract: { contractId: 'CONTRACT-LAYOUT' },
    visualProductionUnits: [{ unitId: 'unit', owner: 'fixed-production-visual' }],
    displayLayerContexts: [],
  };
  const initialWork = {
    workItemId: 'WI-VISUAL', baselineHash: SHA, visualStageModel: 'module-four-phase-v1', visualStage: 'V3',
    visualStageEvidenceRefs: { LAYOUT: writeJson(root, 'evidence/LAYOUT.json', v2) },
  };
  const pkg = {};
  bindVisualEvidenceFixture({ repo: root, work: initialWork, pkg });
  const refs = { ...initialWork.visualStageEvidenceRefs };
  // 每次变体都重算文件引用 SHA，测试内容校验而非无关的旧引用哈希错误。
  for (const [stage, patch] of Object.entries(overrides)) {
    if (!refs[stage] || !patch) continue;
    const current = JSON.parse(readFileSync(join(root, refs[stage].path), 'utf8'));
    refs[stage] = writeJson(root, refs[stage].path, { ...current, ...patch });
  }
  return refs;
}
/** 创建指定视觉阶段的 Work Item，默认使用完整且可复核的 LAYOUT/ASSETS/V3 证据链。 */
function subject(root, options = {}) {
  const refs = options.refs ?? evidenceSet(root, options.evidence);
  const visualStage = options.visualStage ?? 'V3';
  const visualStageState = options.visualStageState ?? ({ ASSETS: 'assets-ready', V3: 'v3-runtime-integration-candidate' }[visualStage] ?? 'pending');
  const targetSha = sha(join(root, 'docs/reference.png'));
  return {
    workItemId: 'WI-VISUAL',
    domain: 'visual',
    stageId: options.stageId ?? 'production-entry',
    visualStageModel: 'module-four-phase-v1', visualStage,
    visualStageState,
    visualIntegration: options.visualIntegration ?? { registersFormalScene: true },
    baselineHash: SHA,
    targetSha256: targetSha,
    visualStageEvidenceRefs: refs,
    ...options,
  };
}
function tempFixture(options = {}) { const root = mkdtempSync(join(tmpdir(), 'threejs-visual-stage-')); return { root, work: subject(root, options) }; }
function errorCodes(result) { return result.errors.map((item) => item.errorCode); }

/** 修改当前真实 V3 来源文件中的人工验收，并同步刷新阶段引用。 */
function updateArtAcceptance(fixture, update) {
  const reference = fixture.work.visualStageEvidenceRefs.V3;
  const candidate = JSON.parse(readFileSync(join(fixture.root, reference.path), 'utf8'));
  candidate.artExperienceAcceptance = update(structuredClone(candidate.artExperienceAcceptance));
  fixture.work.visualStageEvidenceRefs.V3 = writeJson(fixture.root, reference.path, candidate);
}

/** 通过完整 V4 阶段门复核测试夹具中的美术体验证据。 */
function validateArtAcceptanceFixture(fixture) {
  fixture.work.visualStage = 'V4';
  fixture.work.visualStageState = 'reviewed';
  return validateVisualStagePrerequisites(fixture.work, { projectRoot: fixture.root });
}

/** 构造携带真实 LAYOUT 场景/显示层身份的 V3 工作项并运行完整阶段门。 */
function validateDisplayLayerAcceptanceFixture(fixture, { contexts, subjectSceneId, subjectHostSceneId, unitHostSceneId = 'main-scene' }) {
  fixture.work.visualStage = 'V4';
  fixture.work.visualStageState = 'reviewed';
  const v2Reference = fixture.work.visualStageEvidenceRefs.LAYOUT;
  const v2 = JSON.parse(readFileSync(join(fixture.root, v2Reference.path), 'utf8'));
  v2.displayLayerContexts = contexts;
  fixture.work.visualStageEvidenceRefs.LAYOUT = writeJson(fixture.root, v2Reference.path, v2);
  fixture.work.displayLayerId = 'pause-overlay';
  if (subjectSceneId !== undefined) fixture.work.sceneId = subjectSceneId;
  if (subjectHostSceneId !== undefined) fixture.work.hostSceneId = subjectHostSceneId;
  const implementationPackage = {
    executionUnits: [{ unitType: 'DISPLAY_LAYER', displayLayerId: 'pause-overlay', hostSceneId: unitHostSceneId }],
  };
  return validateVisualStagePrerequisites(fixture.work, { projectRoot: fixture.root, implementationPackage });
}

test('静态基线 global-static-baseline-frozen 不能冒充 LAYOUT', () => {
  const f = tempFixture({ visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'pending', globalStaticBaselineState: 'global-static-baseline-frozen' });
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, false);
  assert(errorCodes(result).includes('VISUAL_STAGE_NOT_READY'));
});

test('V2 全局冻结状态缺少三候选人工选择引用时拒绝', () => {
  const errors = validateVisualStageDeclaration({ workItemId: 'WI-GLOBAL', visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'global-static-baseline-frozen' });
  assert(errors.some((item) => item.errorCode === 'GLOBAL_VISUAL_BASELINE_SELECTION_MISSING'));
});

test('LAYOUT PASS 但 ASSETS/V3 缺失时正式运行硬门拒绝', () => {
  const f = tempFixture();
  delete f.work.visualStageEvidenceRefs.ASSETS; delete f.work.visualStageEvidenceRefs.V3;
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, false); assert.equal(result.disposition, 'revalidate'); assert(result.missingEvidence.some((item) => item.startsWith('ASSETS source evidence path'))); assert.equal(result.missingEvidence.some((item) => item.startsWith('V6 source evidence path')), false); assert(result.missingEvidence.some((item) => item.startsWith('V3 source evidence path')));
});

test('LAYOUT 技术拆解文件摘要变化不使 pending 过期', () => {
  const f = tempFixture();
  const v2 = JSON.parse(readFileSync(join(f.root, f.work.visualStageEvidenceRefs.LAYOUT.path), 'utf8'));
  writeFileSync(join(f.root, v2.technicalDecomposition.file), 'changed technical decomposition\n', 'utf8');
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, true);
  assert.notEqual(result.disposition, 'return');
  assert.equal(result.returnStage, null);
  assert.equal(errorCodes(result).includes('VISUAL_PENDING_STALE'), false);
});

test('ASSETS 资源验收后 V3 实现候选演进不触发阶段回退', () => {
  const f = tempFixture({ evidence: {
    V3: { contentHash: HASH3, diffFingerprint: HASH3, candidateIdentity: { sha256: HASH3, diffFingerprint: HASH3 } },
  } });
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, true);
  assert.notEqual(result.disposition, 'return');
  assert.equal(result.returnStage, null);
});

test('ASSETS 完成后可直接进入 V3 进行态，且不要求草图或 V3 预置引用', () => {
  const ready = tempFixture({ visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'assets-ready' });
  delete ready.work.visualStageEvidenceRefs.V3;
  const readyResult = validateVisualStagePrerequisites(ready.work, { projectRoot: ready.root });
  assert.equal(readyResult.ok, true);

  const implementation = tempFixture({ visualStageModel: 'module-four-phase-v1', visualStage: 'V3', visualStageState: 'in-progress' });
  delete implementation.work.visualStageEvidenceRefs.V3;
  const implementationResult = validateVisualStagePrerequisites(implementation.work, { projectRoot: implementation.root, implementationPackage: { executionUnits: [{ unitType: 'SCENE' }] } });
  assert.equal(implementationResult.ok, true);

  const removedStage = tempFixture({ visualStageModel: 'module-four-phase-v1', visualStage: 'V6', visualStageState: 'in-progress' });
  const removedStageResult = validateVisualStagePrerequisites(removedStage.work, { projectRoot: removedStage.root });
  assert.equal(removedStageResult.ok, false);
  assert(errorCodes(removedStageResult).includes('VISUAL_STAGE_DECLARATION_INVALID'));
});

test('ASSETS 资源缺失、未通过或来源错配均阻断 ASSETS→V3', () => {
  const missingLAYOUT = tempFixture({ visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'assets-ready' });
  delete missingLAYOUT.work.visualStageEvidenceRefs.ASSETS;
  const missingResult = validateVisualStagePrerequisites(missingLAYOUT.work, { projectRoot: missingLAYOUT.root });
  assert.equal(missingResult.ok, false);
  assert(missingResult.missingEvidence.some((item) => item.startsWith('ASSETS source evidence path')));

  const failedLAYOUT = tempFixture({ visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'assets-ready', evidence: { ASSETS: { status: 'FAIL' } } });
  assert.equal(validateVisualStagePrerequisites(failedLAYOUT.work, { projectRoot: failedLAYOUT.root }).ok, false);

  for (const mismatch of [
    (manifest) => { manifest.reference_target.original_file = 'docs/other-reference.png'; },
    (manifest) => { manifest.reference_target.scene_ids = ['other-scene']; },
    (manifest) => { manifest.reference_target.state_ids = ['other-state']; },
    (manifest) => { manifest.coverage_audit.canvases[0].width += 1; },
    (manifest) => { manifest.coverage_audit.canvases.push({ ...manifest.coverage_audit.canvases[0] }); },
  ]) {
    const fixture = tempFixture();
    const ref = fixture.work.visualStageEvidenceRefs.ASSETS;
    const v3 = JSON.parse(readFileSync(join(fixture.root, ref.path), 'utf8'));
    const manifestPath = join(fixture.root, v3.visualManifestFile);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    mismatch(manifest);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    const result = validateVisualStagePrerequisites(fixture.work, { projectRoot: fixture.root });
    assert.equal(result.ok, false);
  }
});

test('ASSETS 混合固定图片与原生实现来源均可闭合，不要求原生路线伪造 actual_assets', () => {
  const fixture = tempFixture();
  const v3Ref = fixture.work.visualStageEvidenceRefs.ASSETS;
  const v3 = JSON.parse(readFileSync(join(fixture.root, v3Ref.path), 'utf8'));
  const manifestPath = join(fixture.root, v3.visualManifestFile);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  mkdirSync(join(fixture.root, 'src'), { recursive: true });
  writeFileSync(join(fixture.root, 'src/native-renderer.js'), 'export const drawNativeRegion = true;\n', 'utf8');
  manifest.coverage_audit.regions = [{
    id: 'native-region',
    annotation_number: 2,
    production_method: 'threejs-graphics',
    runtime_implementation: { kind: 'threejs-graphics', integration_files: ['src/native-renderer.js'] },
  }];
  manifest.production_contract_audit.units.push({ annotation_number: 2, region_id: 'native-region', observed_method: 'threejs-graphics', status: 'passed' });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  v3.formalAssets.push({ id: 'native-region', region_id: 'native-region', status: 'accepted' });
  fixture.work.visualStageEvidenceRefs.ASSETS = writeJson(fixture.root, v3Ref.path, v3);
  const result = validateVisualStagePrerequisites(fixture.work, { projectRoot: fixture.root });
  assert.equal(result.ok, true, JSON.stringify(result.missingEvidence));
});

test('ASSETS visual manifest 经仓库外 symlink 引用时拒绝', (t) => {
  const fixture = tempFixture();
  const outsideRoot = mkdtempSync(join(tmpdir(), 'threejs-visual-manifest-outside-'));
  const v3Ref = fixture.work.visualStageEvidenceRefs.ASSETS;
  const v3 = JSON.parse(readFileSync(join(fixture.root, v3Ref.path), 'utf8'));
  const manifestPath = join(fixture.root, v3.visualManifestFile);
  const outsideFile = join(outsideRoot, 'manifest.json');
  const linkFile = join(fixture.root, 'docs', 'external-manifest.json');
  writeFileSync(outsideFile, readFileSync(manifestPath));
  try { symlinkSync(outsideFile, linkFile, 'file'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) { t.skip('当前 Windows 环境不允许创建文件 symlink'); return; }
    throw error;
  }
  v3.visualManifestFile = 'docs/external-manifest.json';
  fixture.work.visualStageEvidenceRefs.ASSETS = writeJson(fixture.root, v3Ref.path, v3);
  const result = validateVisualStagePrerequisites(fixture.work, { projectRoot: fixture.root });
  assert.equal(result.ok, false);
  assert(result.missingEvidence.some((item) => item.includes('ASSETS visual manifest source file/path')));
});

test('LAYOUT layout_nodes 来源必须是当前 schema 和完整节点事实，属性顺序不影响绑定', () => {
  const mutations = [
    (document) => { document.schema = 'unrelated-data/3.0'; },
    (document) => { document.scene_id = 'other-scene'; },
    (document) => { document.state_id = 'other-state'; },
    (document) => { document.viewport.width += 1; },
    (document) => { document.layout_nodes[0].target_bounds.x += 1; },
  ];
  for (const mutate of mutations) {
    const fixture = tempFixture();
    const v2 = JSON.parse(readFileSync(join(fixture.root, fixture.work.visualStageEvidenceRefs.LAYOUT.path), 'utf8'));
    const contract = JSON.parse(readFileSync(join(fixture.root, v2.sceneReconstructionContract.file), 'utf8'));
    const nodesPath = join(fixture.root, contract.layout_decomposition.layout_annotation.layout_nodes_file);
    const nodes = JSON.parse(readFileSync(nodesPath, 'utf8'));
    mutate(nodes);
    writeFileSync(nodesPath, `${JSON.stringify(nodes, null, 2)}\n`, 'utf8');
    const result = validateVisualStagePrerequisites(fixture.work, { projectRoot: fixture.root });
    assert.equal(result.ok, false);
  }

  const reordered = tempFixture();
  const v2 = JSON.parse(readFileSync(join(reordered.root, reordered.work.visualStageEvidenceRefs.LAYOUT.path), 'utf8'));
  const contract = JSON.parse(readFileSync(join(reordered.root, v2.sceneReconstructionContract.file), 'utf8'));
  const nodesPath = join(reordered.root, contract.layout_decomposition.layout_annotation.layout_nodes_file);
  const nodes = JSON.parse(readFileSync(nodesPath, 'utf8'));
  nodes.viewport = { height: nodes.viewport.height, width: nodes.viewport.width };
  nodes.layout_nodes = nodes.layout_nodes.map((node) => Object.fromEntries(Object.entries(node).reverse()));
  writeFileSync(nodesPath, `${JSON.stringify(nodes, null, 2)}\n`, 'utf8');
  const result = validateVisualStagePrerequisites(reordered.work, { projectRoot: reordered.root });
  assert.equal(result.ok, true, JSON.stringify(result.missingEvidence));
});

test('LAYOUT 目标摘要变化不要求回退；当前冻结场景仍通过真实来源链核对', () => {
  const f = tempFixture();
  const reference = f.work.visualStageEvidenceRefs.LAYOUT;
  const v2Path = join(f.root, reference.path);
  const v2 = JSON.parse(readFileSync(v2Path, 'utf8'));
  v2.targetSha256 = HASH3;
  writeFileSync(v2Path, `${JSON.stringify(v2, null, 2)}\n`, 'utf8');
  reference.sha256 = HASH2;
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, true);
  assert.notEqual(result.disposition, 'return');
  assert.equal(result.returnStage, null);
  assert.deepEqual(result.identityChanges, []);
});

test('标准 LAYOUT、accepted ASSETS 与 V3 允许正式运行验收', () => {
  const f = tempFixture();
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, true); assert.equal(result.required, true);
  assert.equal(result.stage, 'V3');
  assert.equal(JSON.parse(readFileSync(join(f.root, f.work.visualStageEvidenceRefs.LAYOUT.path), 'utf8')).schemaVersion, 'threejs-scene-v2-reconstruction-plan/1.0');
  assert.equal(Object.hasOwn(f.work.visualStageEvidenceRefs, 'V6'), false);
});

test('V4 定稿所需的持续游玩美术验收由真实候选证据完整闭合', () => {
  const fixture = tempFixture();
  const result = validateArtAcceptanceFixture(fixture);
  assert.equal(result.ok, true);
  const candidate = JSON.parse(readFileSync(join(fixture.root, fixture.work.visualStageEvidenceRefs.V3.path), 'utf8'));
  assert.equal(candidate.artExperienceAcceptance.status, 'passed');
  assert.equal(candidate.artExperienceAcceptance.scenarios.find((item) => item.kind === 'normal-play').applicability, 'required');
  assert(candidate.artExperienceAcceptance.scenarios.filter((item) => item.applicability === 'not-applicable').length > 0);
});

test('V4 美术验收缺失、未通过、身份不符或缺少用户原文都会阻断完整阶段门', () => {
  const variants = [
    ['failed', (acceptance) => ({ ...acceptance, status: 'failed' })],
    ['unverified', (acceptance) => ({ ...acceptance, status: 'unverified' })],
    ['缺少用户原文', (acceptance) => ({ ...acceptance, userOriginalText: '   ' })],
    ['错误 Work Item', (acceptance) => ({ ...acceptance, workItemId: 'WI-OTHER' })],
    ['错误候选', (acceptance) => ({ ...acceptance, candidateId: 'V3-OTHER' })],
    ['错误场景', (acceptance) => ({ ...acceptance, sceneId: 'other-scene' })],
  ];
  const missing = tempFixture();
  const missingRef = missing.work.visualStageEvidenceRefs.V3;
  const missingCandidate = JSON.parse(readFileSync(join(missing.root, missingRef.path), 'utf8'));
  delete missingCandidate.artExperienceAcceptance;
  missing.work.visualStageEvidenceRefs.V3 = writeJson(missing.root, missingRef.path, missingCandidate);
  // 同一份运行证据允许 V3 自动验收，进入 V4 定稿时才校验用户决定。
  assert.equal(validateVisualStagePrerequisites(missing.work, { projectRoot: missing.root }).ok, true);
  missing.work.visualStage = 'V4';
  missing.work.visualStageState = 'pending';
  assert.equal(validateVisualStagePrerequisites(missing.work, { projectRoot: missing.root }).ok, true);
  missing.work.visualStageState = 'stale';
  assert.equal(validateVisualStagePrerequisites(missing.work, { projectRoot: missing.root }).ok, false);
  const missingResult = validateArtAcceptanceFixture(missing);
  assert.equal(missingResult.ok, false);
  assert(missingResult.missingEvidence.some((item) => item.startsWith('V4 art experience acceptance:')));

  for (const [label, update] of variants) {
    const fixture = tempFixture();
    updateArtAcceptance(fixture, update);
    const result = validateArtAcceptanceFixture(fixture);
    assert.equal(result.ok, false, label);
    assert(result.missingEvidence.some((item) => item.startsWith('V4 art experience acceptance:')), label);
  }
});

test('V4 情境必须包含必需常态片段，且合法不适用事件不得伪造观看记录', () => {
  const missingNormalPlay = tempFixture();
  updateArtAcceptance(missingNormalPlay, (acceptance) => ({
    ...acceptance,
    scenarios: acceptance.scenarios.filter((item) => item.kind !== 'normal-play'),
  }));
  const missingResult = validateArtAcceptanceFixture(missingNormalPlay);
  assert.equal(missingResult.ok, false);
  assert(missingResult.missingEvidence.some((item) => item.includes('normal-play')));

  const falseNotApplicable = tempFixture();
  updateArtAcceptance(falseNotApplicable, (acceptance) => ({
    ...acceptance,
    scenarios: acceptance.scenarios.map((item) => item.kind === 'event-peak'
      ? { ...item, reason: '', recordingFile: 'docs/art-experience-normal-play.test-recording', observation: '已查看' }
      : item),
  }));
  const invalidResult = validateArtAcceptanceFixture(falseNotApplicable);
  assert.equal(invalidResult.ok, false);
  assert(invalidResult.missingEvidence.some((item) => item.startsWith('V4 art experience acceptance:')));
});

test('V4 必需片段拒绝缺失、越界或非普通文件录屏及非法时段和计数', () => {
  const variants = [
    ['缺失录屏', (scenario) => ({ ...scenario, recordingFile: 'docs/missing-recording.mp4' })],
    ['越界录屏', (scenario) => ({ ...scenario, recordingFile: '../outside-recording.mp4' })],
    ['非普通文件', (scenario) => ({ ...scenario, recordingFile: 'docs' })],
    ['非法时段', (scenario) => ({ ...scenario, endSeconds: scenario.startSeconds })],
    ['非法触发计数', (scenario) => ({ ...scenario, triggerCount: -1 })],
    ['非法并发计数', (scenario) => ({ ...scenario, peakConcurrent: 1.5 })],
  ];
  for (const [label, update] of variants) {
    const fixture = tempFixture();
    updateArtAcceptance(fixture, (acceptance) => ({
      ...acceptance,
      scenarios: acceptance.scenarios.map((item) => item.kind === 'normal-play' ? update(item) : item),
    }));
    const result = validateArtAcceptanceFixture(fixture);
    assert.equal(result.ok, false, label);
    assert(result.missingEvidence.some((item) => item.startsWith('V4 art experience acceptance:')), label);
  }
});

test('V4 不允许使用仓库外 symlink 录屏', (t) => {
  const fixture = tempFixture();
  const outsideRoot = mkdtempSync(join(tmpdir(), 'threejs-art-outside-'));
  const outsideFile = join(outsideRoot, 'recording.mp4');
  const linkFile = join(fixture.root, 'docs', 'external-recording.mp4');
  writeFileSync(outsideFile, 'external recording fixture\n');
  try { symlinkSync(outsideFile, linkFile, 'file'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) { t.skip('当前 Windows 环境不允许创建文件 symlink'); return; }
    throw error;
  }
  updateArtAcceptance(fixture, (acceptance) => ({
    ...acceptance,
    scenarios: acceptance.scenarios.map((item) => item.kind === 'normal-play' ? { ...item, recordingFile: 'docs/external-recording.mp4' } : item),
  }));
  const result = validateArtAcceptanceFixture(fixture);
  assert.equal(result.ok, false);
  assert(result.missingEvidence.some((item) => item.includes('仓库内')));
});

test('DISPLAY_LAYER 的美术验收可沿唯一 LAYOUT 显示层上下文绑定宿主场景', () => {
  const fixture = tempFixture();
  const result = validateDisplayLayerAcceptanceFixture(fixture, {
    contexts: [{ displayLayerId: 'pause-overlay', hostSceneId: 'main-scene' }],
    subjectHostSceneId: 'main-scene',
  });
  assert.equal(result.ok, true);
});

test('DISPLAY_LAYER 缺失或重复的 LAYOUT 显示层上下文不能通过完整 V3 门', () => {
  const context = { displayLayerId: 'pause-overlay', hostSceneId: 'main-scene' };
  for (const [label, contexts] of [['缺失', []], ['重复', [context, { ...context }]]]) {
    const fixture = tempFixture();
    const result = validateDisplayLayerAcceptanceFixture(fixture, { contexts, subjectHostSceneId: 'main-scene' });
    assert.equal(result.ok, false, label);
    assert(result.missingEvidence.some((item) => item.startsWith('V4 art experience acceptance:')), label);
  }
});

test('DISPLAY_LAYER 宿主必须与 LAYOUT.sceneId、LAYOUT 对应上下文及 Work Item 身份一致', () => {
  const context = { displayLayerId: 'pause-overlay', hostSceneId: 'main-scene' };
  const variants = [
    ['上下文宿主与 LAYOUT 场景不符', { ...context, hostSceneId: 'other-scene' }, 'other-scene', 'other-scene'],
    ['Work Item 宿主与对应上下文不符', context, 'other-scene', 'main-scene'],
    ['Work Item 场景与 LAYOUT 场景不符', context, 'main-scene', 'main-scene', 'other-scene'],
    ['实施单元宿主与 LAYOUT 上下文不符', context, 'main-scene', 'other-scene'],
  ];
  for (const [label, displayContext, subjectHostSceneId, unitHostSceneId, subjectSceneId] of variants) {
    const fixture = tempFixture();
    const result = validateDisplayLayerAcceptanceFixture(fixture, {
      contexts: [displayContext], subjectHostSceneId, unitHostSceneId, subjectSceneId,
    });
    assert.equal(result.ok, false, label);
    assert(result.missingEvidence.some((item) => item.startsWith('V4 art experience acceptance:')), label);
  }
});

test('LAYOUT 只接受标准冻结方案，拒绝旧 evidenceType 别名和额外根字段', () => {
  const alias = tempFixture({ evidence: { LAYOUT: { schemaVersion: null, evidenceType: 'v2-production-plan' } } });
  const aliasResult = validateVisualStagePrerequisites(alias.work, { projectRoot: alias.root });
  assert.equal(aliasResult.ok, false);
  assert(aliasResult.missingEvidence.some((item) => item.startsWith('LAYOUT')));

  const extra = tempFixture({ evidence: { LAYOUT: { evidenceType: 'v2-production-plan' } } });
  const extraResult = validateVisualStagePrerequisites(extra.work, { projectRoot: extra.root });
  assert.equal(extraResult.ok, false);
  assert(extraResult.missingEvidence.some((item) => item.startsWith('LAYOUT')));
});

test('灰盒隔离 A2 允许，注册正式入口仍拒绝', () => {
  const isolated = tempFixture({ stageId: 'graybox', visualIntegration: {}, graybox: true, isolatedPrototype: true, actionLevel: 'A2' });
  assert.equal(classifyVisibleVisualProductionIntegration(isolated.work).isVisibleVisualProductionIntegration, false);
  const formal = tempFixture({ stageId: 'graybox', visualIntegration: { registersFormalScene: true }, graybox: true, actionLevel: 'A2' });
  assert.equal(classifyVisibleVisualProductionIntegration(formal.work).isVisibleVisualProductionIntegration, true);
});

test('ASSETS Main 范围不因目标文字误判正式场景运行接入', () => {
  for (const objective of ['当前场景的正式资源生产与验收', '替换失败的正式图片资源', '实现当前主场景']) {
    const f = tempFixture({
      stageId: 'main', visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'in-progress',
      objective, inScope: ['正式资源目录'], visualIntegration: {},
    });
    const classification = classifyVisibleVisualProductionIntegration(f.work);
    assert.equal(classification.isVisibleVisualProductionIntegration, false, objective);
    const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
    assert.equal(result.ok, true, objective);
    assert.equal(result.required, false, objective);
    assert.deepEqual(result.errors, [], objective);
  }
});

test('ASSETS 明确正式入口、资源消费或 Boot→Scene 接入仍受阶段硬门阻断', () => {
  const cases = [
    {
      objective: '当前场景的正式资源生产与验收',
      visualIntegration: { registerFormalScene: true },
    },
    {
      objective: '当前场景的正式资源生产与验收',
      visualIntegration: { consumeVisibleAsset: true },
    },
    {
      objective: '正式 Boot→Scene 接入并消费正式图片资源',
      visualIntegration: {},
    },
    {
      objective: '生成正式资源并验收',
      inScope: ['注册正式主场景入口'],
      visualIntegration: {},
    },
  ];
  for (const options of cases) {
    const f = tempFixture({ stageId: 'main', visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'in-progress', ...options });
    const classification = classifyVisibleVisualProductionIntegration(f.work);
    assert.equal(classification.isVisibleVisualProductionIntegration, true, JSON.stringify(options));
    const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
    assert.equal(result.ok, false, JSON.stringify(options));
    assert.equal(result.required, true, JSON.stringify(options));
    assert(errorCodes(result).includes('VISUAL_STAGE_NOT_READY'), JSON.stringify(options));
  }
});

test('裸 frozen 在 Schema 阶段声明校验中失败', () => {
  const errors = validateVisualStageDeclaration({ domain: 'visual', stageId: 'LAYOUT', visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'frozen' });
  assert.equal(errors[0].errorCode, 'VISUAL_BARE_FROZEN');
});

/** 新 V3 只承接正式运行职责，不恢复已删除的草图确认状态。 */
test('V3 拒绝旧草图确认状态', () => {
  const errors = validateVisualStageDeclaration({ domain: 'visual', stageId: 'V3', visualStageModel: 'module-four-phase-v1', visualStage: 'V3', visualStageState: 'v4-page-sketch-confirmed' });
  assert(errors.some((item) => item.errorCode === 'VISUAL_STAGE_STATE_INVALID'));
});

test('自定义 stageId 不能替代显式视觉阶段', () => {
  const f = tempFixture({ stageId: 'main', visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'layout-ready' });
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, false); assert(errorCodes(result).includes('VISUAL_STAGE_NOT_READY'));
});

test('根 PASS 或顶层布尔值不能满足依赖', () => {
  const f = tempFixture({ visualStageEvidenceRefs: undefined, pass: true, visualPass: true });
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, false); assert(result.missingEvidence.some((item) => item.includes('source evidence path')));
});

test('上游来源摘要变化不使 pending stale', () => {
  const f = tempFixture();
  const first = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(first.ok, true);
  const v3Path = join(f.root, f.work.visualStageEvidenceRefs.ASSETS.path);
  const content = readFileSync(v3Path, 'utf8');
  writeFileSync(v3Path, `${content} \n`, 'utf8');
  f.work.visualStageEvidenceRefs.ASSETS.sha256 = 'stale-summary';
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root, pendingSnapshot: first.snapshot });
  assert.equal(result.ok, true);
  assert.notEqual(result.disposition, 'return');
  assert.equal(result.returnStage, null);
  assert.equal(errorCodes(result).includes('VISUAL_PENDING_STALE'), false);
  assert.equal(result.invalidatedDependencies.some((item) => item.includes('LAYOUTReferenceHash')), false);
});

test('缺少 LAYOUT 机器拆解记录时拒绝后续资源与运行检查', () => {
  const f = tempFixture({ evidence: { LAYOUT: { visualDecompositionConfirmation: null } } });
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, false); assert(result.missingEvidence.includes('LAYOUT machine decomposition record identity'));
});

test('planned/pending 正式资产或未批准替代时拒绝', () => {
  const f = tempFixture({ evidence: { ASSETS: { formalAssets: [{ id: 'pending', status: 'planned' }] } } });
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(result.ok, false); assert(errorCodes(result).includes('VISUAL_PENDING_ASSET'));
});

test('完整 V3 运行候选可供所有入口复用同一结果', () => {
  const f = tempFixture();
  const result = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  const output = structuredVisualStageFailure(result, 'route');
  assert.equal(result.ok, true); assert.equal(output.ok, true); assert.deepEqual(result.snapshot, validateVisualStagePrerequisites(f.work, { projectRoot: f.root }).snapshot);
});

test('非视觉 A4 与普通安全 A3 不被误伤', () => {
  assert.equal(classifyVisibleVisualProductionIntegration({ domain: 'architecture', stageId: 'integration', objective: '更新数据契约' }).isVisibleVisualProductionIntegration, false);
  assert.equal(classifyVisibleVisualProductionIntegration({ domain: 'code', stageId: 'G1', objective: '实现安全 A3' }).isVisibleVisualProductionIntegration, false);
});

test('当前没有控制目录或真实视觉证据时不能生成 Main Scene A4 pending', () => {
  const root = mkdtempSync(join(tmpdir(), 'threejs-no-control-'));
  const work = subject(root, { visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'layout-ready', visualStageEvidenceRefs: undefined, stageId: 'main' });
  const result = validateVisualStagePrerequisites(work, { projectRoot: root });
  assert.equal(result.ok, false); assert(result.missingEvidence.length > 0); assert.equal(readFileSync(join(root, 'evidence/LAYOUT.json'), 'utf8').length > 0, true);
});

test('四阶段声明将布局与资源就绪归入 V2，拒绝任务代码和旧阶段模型', () => {
  const base = { visualStageModel: 'module-four-phase-v1', visualStage: 'V2', visualStageState: 'layout-ready' };
  assert.deepEqual(validateVisualStageDeclaration(base), []);
  assert.deepEqual(validateVisualStageDeclaration({ ...base, visualStageState: 'assets-ready' }), []);
  for (const visualStage of ['LAYOUT', 'ASSETS', 'V5']) {
    assert(validateVisualStageDeclaration({ ...base, visualStage }).some(issue => issue.errorCode === 'VISUAL_STAGE_DECLARATION_INVALID'));
  }
  assert(validateVisualStageDeclaration({ ...base, visualStageModel: 'function-first-v1' })
    .some(issue => issue.errorCode === 'VISUAL_STAGE_MODEL_INVALID'));
});

test('原生布局身份更换只退回 V2，保留 V1 并作废实现与定稿', () => {
  const f = tempFixture();
  const current = validateVisualStagePrerequisites(f.work, { projectRoot: f.root });
  assert.equal(current.ok, true);
  // 对照已变更的真实场景身份，不能误把 LAYOUT 或 ASSETS 当作用户可达阶段。
  const pendingSnapshot = { ...current.snapshot, LAYOUTPlanSceneId: 'different-scene' };
  const changed = validateVisualStagePrerequisites(f.work, { projectRoot: f.root, pendingSnapshot });
  assert.equal(changed.ok, false);
  assert.equal(changed.returnStage, 'V2');
  assert.deepEqual(changed.invalidatedStages, ['V2', 'V3', 'V4']);
});

test('V1 功能阶段无需视觉基线，正式视觉集成不得借功能阶段绕过', () => {
  const work = { visualStageModel: 'module-four-phase-v1', visualStage: 'V1', visualStageState: 'in-progress', workItemId: 'feature-1' };
  assert.deepEqual(validateVisualStageDeclaration(work), []);
  assert.equal(validateVisualStagePrerequisites(work).ok, true);
  const invalid = { ...work, visualStageState: 'layout-ready' };
  assert(validateVisualStageDeclaration(invalid).some((item) => item.errorCode === 'VISUAL_STAGE_STATE_INVALID'));
  const visual = { ...work, visualIntegration: { formalRuntimeConsumption: true } };
  const result = validateVisualStagePrerequisites(visual);
  assert.equal(result.required, true);
  assert.equal(result.ok, false);
});


test('正式视觉基线不得在 V1 冻结', () => {
  for (const visualStage of ['V1']) {
    const work = { visualStageModel: 'module-four-phase-v1', visualStage, visualStageState: 'in-progress', globalStaticBaselineState: 'global-static-baseline-frozen' };
    assert(validateVisualStageDeclaration(work).some((item) => item.errorCode === 'VISUAL_BASELINE_TOO_EARLY'));
  }
});
