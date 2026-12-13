import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { validateDomainTarget } from '../../skills/app-workflow-control/scripts/runtime/domain-target-check.mjs';
import { assertFormalImageManifestRoute, assertFormalImageReviewRoute } from '../../skills/app-workflow-control/scripts/runtime/formal-image-route.mjs';
import { minimalPng, validAiManifest } from '../../skills/cocos-game-asset-integration/scripts/visual-manifest-test-fixtures.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';

/** 通过正式初始化入口建立带冻结路线的隔离项目。 */
async function fixture(t, method) {
  const repo = mkdtempSync(join(tmpdir(), 'formal-image-route-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const result = await initializeWork({ repo, args: {
    id: 'scene', stack: 'cocos', type: 'SCENE', objective: '验证正式单图路线',
    'design-route': 'game-ui', 'design-image-method': 'prompt-handoff', 'formal-image-method': method,
  } });
  const { workItemPath } = result.metadata;
  return { repo, workItemPath, work: JSON.parse(readFileSync(join(repo, workItemPath), 'utf8')) };
}

test('V4 只为冻结生产合同中的直接生图项发起候选，跨状态共用素材仅派发一次', async (t) => {
  const { repo, work, workItemPath } = await fixture(t, 'per-asset');
  /** 写入可回读的冻结生产依据。 */
  function put(path, value) {
    const file = join(repo, path);
    const bytes = typeof value === 'object' ? JSON.stringify(value) : value;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const document = manifest('image-generation');
  // 两个状态引用同一个按钮图标，进度由程序驱动。两条使用记录只对应一个制作请求。
  const [region] = document.coverage_audit.regions;
  document.coverage_audit.regions = ['ready', 'loading'].map((stateId) => ({ ...region, id: `button-${stateId}`, stateId }));
  document.assets.push({ ...manifest('image-generation', { origin: 'provided' }).assets[0], id: 'reuse' });
  const referenceTarget = put('design-target.png', '合成目标图身份');
  const review = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: 'scene', targetId: 'scene',
    candidateId: 'revision-1', stage: 'V3', decision: 'APPROVED', userMessageRef: '测试人工确认', targetRef: referenceTarget.path };
  Object.assign(work.visual, { stage: 'V4', objectId: 'scene', targets: [{ targetId: 'scene', candidateId: 'revision-1', referenceTarget,
    domainEvidenceRef: put('production.json', document), reviews: {
      V3Decomposition: put('decomposition.json', { ...review, purpose: 'decomposition' }),
      V3Layout: put('layout.json', { ...review, purpose: 'layout' }),
    } }] });
  put(workItemPath, work);
  const scope = { projectPath: repo, workItemPath, stageId: 'scene-production', visualStage: 'V4' };
  const { imageGeneration } = await callAppWorkshopTool('read_workshop_images', scope);
  assert.deepEqual(imageGeneration.targets.map(({ id }) => id), ['asset:scene:icon']);
  const result = await callAppWorkshopTool('request_workshop_image', { ...scope, targetId: 'asset:scene:icon', revision: imageGeneration.revision });
  const stateDirectory = join(repo, '.workflow-control', 'workshop-images');
  const statePath = join(stateDirectory, readdirSync(stateDirectory)[0]);
  const oldTime = new Date('2001-01-01T00:00:00Z');
  utimesSync(statePath, oldTime, oldTime);
  const bytes = readFileSync(statePath);
  const repeated = await callAppWorkshopTool('request_workshop_image', { ...scope, targetId: 'asset:scene:icon', revision: result.imageGeneration.revision });
  assert.equal(repeated.requestId, result.requestId);
  assert.equal(repeated.imageGeneration.revision, result.imageGeneration.revision);
  assert.deepEqual(readFileSync(statePath), bytes);
  assert.equal(statSync(statePath).mtimeMs, oldTime.getTime());
  await assert.rejects(callAppWorkshopTool('request_workshop_image', { ...scope, targetId: 'asset:scene:icon', revision: imageGeneration.revision }), /版本已变化/);
  const request = await callAppWorkshopTool('read_workshop_image_request', { ...scope, requestId: result.requestId });
  assert.equal(request.target.assetId, 'icon');
  assert.equal(request.target.method, 'direct-image-generation');
  assert.ok(request.target.sources.some(({ path }) => path === 'production.json'));
  const failed = await callAppWorkshopTool('record_workshop_image', { ...scope, requestId: result.requestId, status: 'failed', detail: '测试失败' });
  const retry = await callAppWorkshopTool('request_workshop_image', { ...scope, targetId: 'asset:scene:icon', revision: failed.imageGeneration.revision });
  assert.notEqual(retry.requestId, result.requestId);
  assert.equal(retry.imageGeneration.revision, failed.imageGeneration.revision + 1);
});

/** 建立组件级计划，同时模拟素材评审会读取的同一资源身份。 */
function manifest(method, { origin = 'generated', svg = false, route } = {}) {
  const expected = { asset_id: 'icon', source_file: 'art/icon.png', runtime_file: 'assets/icon.png' };
  if (svg) expected.svg_source_file = 'art/icon.svg';
  const image = method === 'image-generation';
  const production = { production_origin: 'independent-production', production_method: method,
    delivery_kind: 'raster-image', image_generation_required: image, expected_assets: [expected] };
  return {
    coverage_audit: { regions: [{ id: 'region', owner_type: 'fixed-production-visual', ...production }] },
    assets: [{ id: 'icon', origin, route, source_file: expected.source_file, output_file: expected.runtime_file, ...production }],
  };
}

test('初始化冻结 SVG 后 V3 到 V5 拒绝直接生图和缺少 SVG 来源的独立单图', async (t) => {
  const { repo, work } = await fixture(t, 'svg-to-png');
  const direct = manifest('image-generation');
  for (const stage of ['V3', 'V4', 'V5']) {
    assert.throws(() => assertFormalImageManifestRoute(repo, work, direct, stage), /冻结 SVG 转 PNG/);
    assert.throws(() => assertFormalImageManifestRoute(repo, work, manifest('authored-raster'), stage), /缺少.*svg_source_file/);
    assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, manifest('authored-raster', { svg: true }), stage));
  }
  assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, direct, 'V2'));
});

test('直接生图路线拒绝 SVG，评审中的明确 SVG 源同样受约束', async (t) => {
  const { repo, work } = await fixture(t, 'direct-image-generation');
  assert.throws(() => assertFormalImageManifestRoute(repo, work, manifest('authored-raster', { svg: true }), 'V3'), /冻结直接生图/);
  assert.throws(() => assertFormalImageManifestRoute(repo, work, manifest('authored-raster'), 'V3'), /冻结直接生图/);
  assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, manifest('image-generation'), 'V4'));
  const asset = { assetId: 'icon', assetType: 'image', sourceKind: 'hand-authored', sourceRef: 'art/icon.svg' };
  assert.throws(() => assertFormalImageReviewRoute(repo, work, asset), /冻结直接生图/);
  assert.doesNotThrow(() => assertFormalImageReviewRoute(repo, work, { ...asset, sourceKind: 'existing' }));
});

test('按素材选型允许同一模块混用 SVG 与直接生图，同一资源的路线必须一致', async (t) => {
  const { repo, work } = await fixture(t, 'per-asset');
  const mixed = manifest('authored-raster', { svg: true });
  const illustration = manifest('image-generation');
  const asset = illustration.assets[0];
  const region = illustration.coverage_audit.regions[0];
  asset.id = 'illustration';
  asset.source_file = 'art/illustration.png';
  asset.output_file = 'assets/illustration.png';
  region.id = 'illustration-region';
  Object.assign(region.expected_assets[0], {
    asset_id: asset.id, source_file: asset.source_file, runtime_file: asset.output_file,
  });
  mixed.coverage_audit.regions.push(region);
  mixed.assets.push(asset);
  for (const stage of ['V3', 'V4', 'V5']) {
    assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, mixed, stage));
  }
  assert.doesNotThrow(() => assertFormalImageReviewRoute(repo, work, {
    assetType: 'image', assetId: 'icon', sourceKind: 'hand-authored', sourceRef: 'art/icon.svg',
  }));

  const svg = mixed.coverage_audit.regions[0].expected_assets[0];
  delete svg.svg_source_file;
  assert.throws(() => assertFormalImageManifestRoute(repo, work, mixed, 'V3'), /icon.*缺少.*svg_source_file/);
  svg.svg_source_file = 'art/icon.svg';
  const iconAsset = mixed.assets[0];
  iconAsset.production_method = 'image-generation';
  iconAsset.image_generation_required = true;
  assert.throws(() => assertFormalImageManifestRoute(repo, work, mixed, 'V4'), /icon.*制作路线冲突/);
});

test('复用、提供资源、帧动画和文字资源沿原有专用合同', async (t) => {
  const { repo, work } = await fixture(t, 'svg-to-png');
  for (const options of [{ origin: 'provided' }, { origin: 'existing' }, { route: 'frame-animation' }]) {
    assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, manifest('image-generation', options), 'V4'));
  }
  const reused = manifest('image-generation');
  reused.coverage_audit.regions[0].implementation_plan = { mode: 'reuse-existing' };
  reused.assets[0].origin = 'existing';
  assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, reused, 'V4'));
  const text = manifest('image-generation');
  text.scene_reconstruction_contract = { text_decomposition: { text_nodes: [{ required_resources: [{ kind: 'image', path: 'assets/icon.png' }] }] } };
  assert.doesNotThrow(() => assertFormalImageManifestRoute(repo, work, text, 'V4'));
});

test('控制器在使用时复核冻结策略摘要', async (t) => {
  const { repo, work } = await fixture(t, 'svg-to-png');
  work.imageRoutesRef.sha256 = '0'.repeat(64);
  assert.throws(() => assertFormalImageManifestRoute(repo, work, manifest('image-generation'), 'V4'), /图片路线/);
});

test('Cocos 场景的 V3 领域入口拒绝偏离冻结路线的正式单图计划', async (t) => {
  const { repo, work } = await fixture(t, 'svg-to-png');
  const draft = validAiManifest();
  draft.workItemId = work.workItemId;
  draft.visualStage = 'V3';
  const conditions = draft.scene_reconstruction_contract.target_conditions;
  const original = draft.reference_target.original_file;
  const image = minimalPng(conditions.viewport.width, conditions.viewport.height);
  const referenceTarget = { path: original, sha256: createHash('sha256').update(image).digest('hex') };
  // 只生成文件身份一致的测试原图；路线冲突应在后续导入或文件检查前报告。
  mkdirSync(dirname(join(repo, original)), { recursive: true });
  writeFileSync(join(repo, original), image);
  const domainEvidenceRef = { path: 'visual-assets.json' };
  writeFileSync(join(repo, domainEvidenceRef.path), JSON.stringify(draft));
  const target = { targetId: 'scene-view', candidateId: draft.candidateVersion, sceneId: conditions.scene_id,
    stateId: conditions.state_id, viewport: conditions.viewport, referenceTarget, domainEvidenceRef };
  assert.throws(() => validateDomainTarget(repo, work, target, 'V3'), /冻结 SVG 转 PNG/);
});
