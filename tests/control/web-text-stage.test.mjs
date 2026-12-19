import { formalIntegrationFixture } from './asset-formal-integration-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { validateWebTextStage, webTextReadbackOptions } from '../../skills/app-workflow-control/scripts/runtime/web-text-stage.mjs';

/** 固定与当前视觉单位绑定的 LAYOUT 文字、正式入口和原生组件根。 */
function freezeTarget(freeze, target, manifest, rootComponentPath, entryPath = 'assets/scene.scene') {
  const frozen = structuredClone(manifest);
  frozen.visualStage = 'LAYOUT';
  frozen.candidateVersion = target.candidateId;
  frozen.reference_target = { original_file: target.referenceTarget.path, target_sha256: target.referenceTarget.sha256 };
  frozen.scene_reconstruction_contract.target_conditions = { scene_id: target.sceneId, state_id: target.stateId };
  frozen.formalTarget = { entryPath, rootComponentPath };
  const layoutSpecRef = freeze('v3-target.json', frozen);
  target.reviews = { ...target.reviews, LAYOUTLayout: freeze('v3-layout-review.json', { layoutSpecRef }) };
}

test('Web ASSETS 文字试装使用资源评审冻结的实际文件', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'web-text-trial-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 写入测试产物并返回冻结身份。 */
  function freeze(path, value) {
    const bytes = JSON.stringify(value);
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const work = { workItemType: 'SCENE', workItemId: 'work', stack: 'cocos' };
  const target = { candidateId: 'current', sceneId: 'shop', stateId: 'loaded', referenceTarget: { path: 'target.png', sha256: 'a'.repeat(64) } };
  const scene = { scene_reconstruction_contract: { text_decomposition: { text_nodes: [{ text_node_id: 'price', layout_node_id: 'price-label' }] } } };
  freezeTarget(freeze, target, scene, 'Panel');
  /** 从试装阶段读取已有文字依据，供后续独立运行对照。 */
  const read = () => webTextReadbackOptions(repo, work, scene, target, 'ASSETS');
  /** 正式运行需重读当前消费者，不能直接沿用试装的测量结果。 */
  const readFinal = () => webTextReadbackOptions(repo, work, scene, target, 'V3');
  assert.throws(read, /资源评审.*缺少路径/);
  const trial = {
    schemaVersion: 'web-native-text-readback/1.0', measurementSource: 'runtime-component', visualStage: 'ASSETS', runId: 'trial-1',
    workItemId: work.workItemId, stack: work.stack, candidateId: target.candidateId, sceneId: target.sceneId, stateId: target.stateId,
    referenceTarget: target.referenceTarget, nodes: [{ textNodeId: 'price', layoutNodeId: 'price-label', componentPath: 'Panel/Price',
      measurement: { actual_content: '50', actual_visible: true } }],
    formalIntegration: { ...formalIntegrationFixture(repo, 'assets/scene.scene'), rootComponentPath: 'Panel' },
  };
  /** 按资源评审文档的流程冻结一个新的试装报告版本。 */
  function recordTrial(report, assets = [{ assetId: 'scene', assetType: 'native-component', output: 'assets/scene.scene' }]) {
    const ref = freeze('trial.json', report);
    target.assetReviewRef = freeze('assets.json', { schemaVersion: '1.0', visualStage: 'ASSETS',
      workItemId: work.workItemId, stack: work.stack, candidateId: target.candidateId, assets, textRestorationRef: ref });
    return ref;
  }
  const trialRef = recordTrial(trial);
  assert.deepEqual(read().textReadbackIdentity.runtimeEvidenceRef, trialRef);
  assert.equal(readFinal().textTrialRunId, trial.runId);
  freeze('trial.json', { visualStage: 'ASSETS', runId: 'replaced-trial' });
  assert.throws(read, /textRestorationRef.*冻结摘要不符/);
  recordTrial({ formalIntegration: trial.formalIntegration });
  assert.throws(readFinal, /试装未绑定/);
  recordTrial({ ...trial, stateId: 'wrong' });
  assert.throws(readFinal, /试装未绑定/);
  recordTrial({ ...trial, nodes: [] });
  assert.throws(readFinal, /节点范围/);
  recordTrial({ ...trial, formalIntegration: { ...trial.formalIntegration, entryRef: formalIntegrationFixture(repo, 'assets/wrong.scene').entryRef } });
  assert.throws(read, /当前视觉单位的正式源文件/);
  recordTrial({ ...trial, nodes: [{ ...trial.nodes[0], componentPath: 'Detached/Price' }] });
  assert.throws(read, /缺少本次试装的可见内容或实际组件/);
  const outputRef = freeze('shop-image.png', '当前正式图片');
  scene.assets = [{ id: 'shop-image', scene_id: target.sceneId, runtime_outputs: [outputRef.path] }];
  recordTrial(trial);
  assert.throws(read, /缺少当前领域清单图片/);
  const assets = [{ assetId: 'shop-image', assetType: 'image', output: outputRef.path }];
  const current = { ...trial, formalIntegration: { ...trial.formalIntegration, images: [{ assetId: 'shop-image', outputRef, componentPath: 'Detached/Image' }] } };
  recordTrial(current, assets);
  assert.throws(read, /图片消费者未绑定 LAYOUT 冻结的正式目标根/);
  current.formalIntegration.images[0].componentPath = 'Panel/Image';
  const currentRef = recordTrial(current, assets);
  assert.deepEqual(read().textReadbackIdentity.runtimeEvidenceRef, currentRef);
  assert.throws(() => webTextReadbackOptions(repo, work, {}, target, 'ASSETS'), /缺少 LAYOUT 目标或当前交接/);
  assert.equal(webTextReadbackOptions(repo, work, {}, { ...target, reviews: {} }, 'ASSETS').requireNativeTextReadback, false);
});

/** 价格和数量复用同一数字样式，内容、对齐和容器允许不同。 */
function numberStyle() {
  return { style_id: 'number.compact', font_identity: { status: 'resolved', family: 'sans' },
    font_size: 20, font_size_unit: 'logical-px', font_weight: 600, font_style: 'normal', line_height: 24,
    letter_spacing: 0, fill: '#ffffffff', stroke: { enabled: false }, shadow: { enabled: false } };
}

test('同一布局的命名样式逐属性一致，语言与状态变体独立冻结', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'web-style-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const target = { sceneId: 'shop', stateId: 'ready', candidateId: 'current', referenceTarget: { path: 'target.png', sha256: '0'.repeat(64) } };
  const nodes = [
    { text_node_id: 'price', semantic_role: 'price', typography_target: { ...numberStyle(), alignment: 'right' } },
    { text_node_id: 'amount', semantic_role: 'quantity', typography_target: { ...numberStyle(), alignment: 'center' } },
  ];
  const scene = { scene_reconstruction_contract: { text_decomposition: { text_nodes: nodes } } };
  /** 主动重新冻结，用于区分布局本身冲突和后续版本漂移。 */
  function freeze(path, value) {
    const bytes = JSON.stringify(value);
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  /** 读取真实确认引用，模拟同一目标后续的阶段检查。 */
  const check = () => validateWebTextStage(repo, scene, target.reviews.LAYOUTLayout, target);
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.doesNotThrow(check);
  nodes[1].semantic_role = 'title';
  assert.throws(check, /amount.*semantic_role.*偏离/);
  nodes[1].semantic_role = 'quantity';
  const style = nodes[1].typography_target;
  style.style_id = 'number.disabled';
  assert.throws(check, /amount.*typography_target.*偏离/);
  style.fill = '#ffffff99';
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.doesNotThrow(check);
  style.style_id = 'number.compact';
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.throws(check, /amount.*price.*number.compact.*fill/);
  style.fill = '#ffffffff';
  style.font_identity.family = 'serif';
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.throws(check, /number.compact.*font_family/);
  style.style_id = 'number.ja';
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.doesNotThrow(check);
  delete style.shadow;
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.throws(check, /缺少 shadow/);
  style.style_id = ' ';
  freezeTarget(freeze, target, scene, 'Canvas');
  assert.throws(check, /style_id/);
  nodes[1].text_node_id = 'price';
  assert.throws(check, /price 重复/);
});

test('Web V3 文字使用 LAYOUT 冻结目标，实际读数不能重定义预期样式', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'web-text-stage-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const target = { sceneId: 'shop', stateId: 'loaded', candidateId: 'current', referenceTarget: { path: 'target.png', sha256: '0'.repeat(64) } };
  const design = {
    visualStage: 'LAYOUT', candidateVersion: target.candidateId,
    formalTarget: { entryPath: 'assets/scene.scene', rootComponentPath: 'Canvas' },
    reference_target: { original_file: target.referenceTarget.path, target_sha256: target.referenceTarget.sha256 },
    scene_reconstruction_contract: {
      target_conditions: { scene_id: target.sceneId, state_id: target.stateId },
      text_decomposition: { text_nodes: [{ text_node_id: 'timer', typography_target: { font_size: 24, fill: '#FFFFFFFF' } }] },
    },
  };
  const bytes = JSON.stringify(design);
  writeFileSync(join(repo, 'v3.json'), bytes);
  writeFileSync(join(repo, 'review.json'), JSON.stringify({ layoutSpecRef: { path: 'v3.json', sha256: createHash('sha256').update(bytes).digest('hex') } }));
  const current = structuredClone(design);
  current.visualStage = 'V3';
  const nodes = current.scene_reconstruction_contract.text_decomposition.text_nodes;
  nodes[0].runtime_verification = { actual_typography: { font_size: 24, fill: '#FFFFFFFF' } };
  nodes[0].required_resources = [{ path: 'fonts/current.fnt' }];
  assert.doesNotThrow(() => validateWebTextStage(repo, current, { path: 'review.json' }, target));
  nodes[0].typography_target.font_size = 16;
  nodes[0].runtime_verification.actual_typography.font_size = 16;
  assert.throws(() => validateWebTextStage(repo, current, { path: 'review.json' }, target), /timer.*typography_target.*偏离/);
  nodes.pop();
  assert.throws(() => validateWebTextStage(repo, current, { path: 'review.json' }, target), /timer.*缺少/);
  assert.doesNotThrow(() => validateWebTextStage(repo, current, undefined, target));
});

test('Cocos 文字决议必须绑定已确认截图、资源评审及同批原生试装', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'approved-text-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 固定测试文件的真实路径和摘要。 */
  function freeze(path, value) {
    const bytes = typeof value === 'string' ? value : JSON.stringify(value);
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const screenshot = freeze('screen.png', '实际截图');
  const referenceTarget = freeze('target.png', '参考图');
  const work = { workItemType: 'SCENE', workItemId: 'work', stack: 'cocos', visual: { objectId: 'scene' } };
  const target = { targetId: 'view', candidateId: 'candidate', sceneId: 'scene', stateId: 'ready', referenceTarget };
  const review = { schemaVersion: '1.0', workItemId: 'work', objectId: 'scene', targetId: 'view', candidateId: 'candidate', stage: 'ASSETS',
    purpose: 'imported-assets', decision: 'APPROVED', userMessageRef: 'chat:1/message:2', referenceTarget,
    targetRef: screenshot.path, targetSha256: screenshot.sha256 };
  target.reviews = { ASSETS: freeze('review.json', review) };
  const contentSource = { key: 'price' };
  const contentCases = [{ case_id: 'price', locale: 'zh-CN', inputs: { value: 10 }, expected_content: '10', content_source: contentSource }];
  const scene = { scene_reconstruction_contract: { text_decomposition: { text_nodes: [{ text_node_id: 'price', layout_node_id: 'label', planned_test_id: 'test-price', content_cases: contentCases }] } } };
  freezeTarget(freeze, target, scene, 'Canvas');
  const fontResources = [freeze('font.fnt', '字体'), freeze('font.png', '图集')];
  scene.scene_reconstruction_contract.text_decomposition.text_nodes[0].required_resources = fontResources.map(({ path }) => ({ path }));
  const style = { fontFamily: 'Noto Sans SC SemiBold', renderedFontSize: 20, fontSizeUnit: 'logical-px', lineHeight: 24, letterSpacing: 0,
    fill: '#ffffffff', wrap: false, lineCount: 1, isBold: false, isItalic: false, outlineEnabled: false, shadowEnabled: false, horizontalAlign: 1, verticalAlign: 1 };
  const actualStyle = { font_family: style.fontFamily, font_size: 20, font_size_unit: 'logical-px', font_weight: 'semibold', font_style: 'normal',
    line_height: 24, letter_spacing: 0, alignment: { horizontal: 'center', vertical: 'center' }, fill: style.fill, stroke: 'none', shadow: 'none', wrap: false, line_count: 1 };
  const measurement = { actual_content: '10', actual_visible: true, font_loaded: true, fallback_detected: false,
    renderer: 'bitmap-text', actual_geometry_unit: 'logical-px', actual_coordinate_space: 'viewport-logical', actual_test_id: 'test-price',
    actual_font_resources: fontResources.map((ref) => ref.path), actual_typography: actualStyle,
    actual_bounds: { x: 1 }, glyph_bounds: { x: 2 }, baseline: { y: 3 },
    actual_locale: 'zh-CN', actual_inputs: { value: 10 }, actual_content_source: contentSource, content_case_id: 'price' };
  const formalIntegration = { ...formalIntegrationFixture(repo, 'assets/scene.scene'), rootComponentPath: 'Canvas' };
  const raw = { schemaVersion: 'cocos-native-text-trial/1.0', measurementSource: 'runtime-component', runId: 'run', formalIntegration,
    workItemId: 'work', sceneId: 'scene', stateId: 'ready', candidateId: 'candidate', referenceTarget, font: fontResources[0], fontTexture: fontResources[1],
    labels: { screenshot, results: [{ textNodeId: 'price', measurements: [{ caseId: 'price', content: '10', locale: 'zh-CN', inputs: { value: 10 },
      fixtureContentSource: contentSource, actualBounds: measurement.actual_bounds, glyphBounds: measurement.glyph_bounds, baseline: measurement.baseline,
      fontLoaded: true, fallbackDetected: false, visible: true, actualTypography: style }] }] } };
  const report = { schemaVersion: 'web-native-text-readback/1.0', measurementSource: 'runtime-component', visualStage: 'ASSETS', runId: 'run',
    workItemId: 'work', stack: 'cocos', sceneId: 'scene', stateId: 'ready', candidateId: 'candidate', referenceTarget,
    acceptedScreenshot: screenshot, rawReadback: freeze('raw.json', raw), fontResources,
    formalIntegration,
    nodes: [{ textNodeId: 'price', layoutNodeId: 'label', componentPath: 'Canvas/Price', measurement, cases: [measurement] }] };
  const reportRef = freeze('report.json', report);
  const ruleApprovalRef = freeze('rule.json', { schemaVersion: '1.0', stack: 'cocos', targetId: 'view', workItemId: 'work', candidateId: 'candidate',
    scope: 'verify-asset-original-prompts-and-approved-trial', decision: 'APPROVED',
    reviewRef: target.reviews.ASSETS, userMessageRef: 'chat:1/message:rules' });
  const acceptance = { schemaVersion: 'visual-text-acceptance/1.0', stack: 'cocos', targetId: 'view', workItemId: 'work', sceneId: 'scene', stateId: 'ready', candidateId: 'candidate',
    referenceTarget, userMessageRef: review.userMessageRef, reviewRef: target.reviews.ASSETS, textRestorationRef: reportRef, acceptedScreenshot: screenshot,
    ruleApprovalRef };
  const decisionRef = freeze('decision.json', acceptance);
  const asset = { schemaVersion: '1.0', visualStage: 'ASSETS', workItemId: 'work', stack: 'cocos', candidateId: 'candidate',
    userMessageRef: review.userMessageRef, technicalStatus: 'PASS', humanStatus: 'PASS', assets: [{ assetId: 'scene', assetType: 'native-component', output: 'assets/scene.scene' }], textRestorationRef: reportRef, textAcceptanceRef: decisionRef };
  target.assetReviewRef = freeze('asset.json', asset);
  /** 每次从当前绑定重新读取，确保失效的试装材料不能继续生效。 */
  const options = () => webTextReadbackOptions(repo, work, scene, target, 'ASSETS');
  assert.equal(options().approvedTextTrial.get('price').cases[0].actual_content, '10');
  delete acceptance.ruleApprovalRef;
  asset.textAcceptanceRef = freeze('decision.json', acceptance);
  target.assetReviewRef = freeze('asset.json', asset);
  assert.throws(options, /用户规则调整授权/);
  acceptance.ruleApprovalRef = ruleApprovalRef;
  const other = freeze('other.png', '另一张截图');
  acceptance.acceptedScreenshot = other;
  asset.textAcceptanceRef = freeze('decision.json', acceptance);
  target.assetReviewRef = freeze('asset.json', asset);
  assert.throws(options, /截图/);
  acceptance.acceptedScreenshot = screenshot;
  asset.textAcceptanceRef = freeze('decision.json', acceptance);
  target.assetReviewRef = freeze('asset.json', asset);
  work.invalidatedRefs = [target.reviews.ASSETS];
  assert.throws(options, /已作废/);
  delete work.invalidatedRefs;
  report.nodes[0].cases[0].actual_bounds = { x: 33 };
  acceptance.textRestorationRef = freeze('report.json', report);
  asset.textRestorationRef = acceptance.textRestorationRef;
  asset.textAcceptanceRef = freeze('decision.json', acceptance);
  target.assetReviewRef = freeze('asset.json', asset);
  assert.throws(options, /未绑定原始读数/);
});

for (const stack of ['phaser', 'threejs']) {
  test(`${stack} 文字试装决议绑定原始采集并在 V3 独立复验`, (t) => {
    const repo = mkdtempSync(join(tmpdir(), 'approved-web-text-'));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    /** 按真实文件内容冻结测试证据，支持工作项证据子目录。 */
    function freeze(path, value) {
      const bytes = typeof value === 'string' ? value : JSON.stringify(value);
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), bytes);
      return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
    }
    const screenshot = freeze('screen.png', '实际截图');
    const referenceTarget = freeze('target.png', '参考图');
    const work = { workItemType: 'SCENE', workItemId: 'work', stack, evidenceRoot: 'evidence/run', visual: { objectId: 'scene' } };
    const target = { targetId: 'view', candidateId: 'candidate', sceneId: 'scene', stateId: 'ready', referenceTarget };
    const identity = { stack, workItemId: work.workItemId, targetId: target.targetId, sceneId: target.sceneId,
      stateId: target.stateId, candidateId: target.candidateId, referenceTarget };
    const review = { schemaVersion: '1.0', ...identity, objectId: 'scene', stage: 'ASSETS', purpose: 'imported-assets',
      decision: 'APPROVED', userMessageRef: 'chat:1/message:2', targetRef: screenshot.path, targetSha256: screenshot.sha256 };
    target.reviews = { ASSETS: freeze('review.json', review) };
    const contentSource = { key: 'price' };
    const contentCases = [{ case_id: 'price', locale: 'zh-CN', inputs: { value: 10 }, expected_content: '10', content_source: contentSource }];
    const scene = { scene_reconstruction_contract: { text_decomposition: { text_nodes: [
      { text_node_id: 'price', semantic_role: 'price', typography_target: numberStyle(),
        layout_node_id: 'label', planned_test_id: 'test-price', content_cases: contentCases, required_resources: [] },
    ] } } };
    const entryPath = 'assets/scene.js';
    freezeTarget(freeze, target, scene, 'Canvas', entryPath);
    const measurement = { actual_content: '10', actual_visible: true, font_loaded: true, fallback_detected: false,
      renderer: 'native-text', actual_geometry_unit: 'logical-px', actual_coordinate_space: 'viewport-logical', actual_test_id: 'test-price',
      actual_font_resources: [], actual_typography: { font_family: 'sans', font_size: 20, font_size_unit: 'logical-px',
        font_weight: 600, font_style: 'normal', line_height: 24, letter_spacing: 0, fill: '#ffffffff',
        stroke: { enabled: false }, shadow: { enabled: false } },
      actual_bounds: { x: 1 }, glyph_bounds: { x: 2 }, baseline: { y: 3 },
      actual_locale: 'zh-CN', actual_inputs: { value: 10 }, actual_content_source: contentSource, content_case_id: 'price' };
    const nodes = [{ textNodeId: 'price', layoutNodeId: 'label', componentPath: 'Canvas/Price', measurement, cases: [measurement] }];
    const formalIntegration = { ...formalIntegrationFixture(repo, entryPath), rootComponentPath: 'Canvas' };
    const raw = { schemaVersion: 'visual-text-readback/1.0', ...identity, visualStage: 'ASSETS', measurementSource: 'runtime-component',
      runId: 'trial-run', screenshotRef: screenshot, formalIntegration, fontResources: [], nodes };
    const report = { schemaVersion: 'web-native-text-readback/1.0', ...identity, visualStage: 'ASSETS', measurementSource: 'runtime-component',
      runId: 'trial-run', acceptedScreenshot: screenshot, rawReadback: freeze('raw.json', raw), formalIntegration, fontResources: [], nodes };
    let reportRef = freeze('report.json', report);
    const consent = { schemaVersion: '1.0', stack, targetId: target.targetId, workItemId: work.workItemId, candidateId: target.candidateId,
      scope: 'verify-asset-original-prompts-and-approved-trial', decision: 'APPROVED', reviewRef: target.reviews.ASSETS, userMessageRef: 'chat:1/message:rules' };
    const acceptance = { schemaVersion: 'visual-text-acceptance/1.0', ...identity, userMessageRef: review.userMessageRef,
      reviewRef: target.reviews.ASSETS, textRestorationRef: reportRef, acceptedScreenshot: screenshot, ruleApprovalRef: freeze('rule.json', consent) };
    const asset = { schemaVersion: '1.0', visualStage: 'ASSETS', stack, workItemId: work.workItemId, candidateId: target.candidateId,
      userMessageRef: review.userMessageRef, technicalStatus: 'PASS', humanStatus: 'PASS', assets: [{ assetId: 'scene', assetType: 'native-component', output: entryPath }], textRestorationRef: reportRef };
    /** 重算决议和资源评审摘要，以测试字段身份而非仅测试文件篡改。 */
    function bind() {
      asset.textRestorationRef = reportRef;
      acceptance.textRestorationRef = reportRef;
      asset.textAcceptanceRef = freeze('decision.json', acceptance);
      target.assetReviewRef = freeze('assets.json', asset);
    }
    bind();
    /** 核对制作阶段使用的文字授权与试装版本。 */
    const readTrial = () => webTextReadbackOptions(repo, work, scene, target, 'ASSETS');
    /** 正式复验需重新采集读数，试装通过不代表当前版本通过。 */
    const readRuntime = () => webTextReadbackOptions(repo, work, scene, target, 'V3');
    assert.equal(readTrial().approvedTextTrial.get('price').cases[0].actual_content, '10');
    // 同时修改原始采集与报告也不能以次要语言用例绕过共享样式。
    nodes[0].cases.push({ ...measurement, actual_locale: 'en', content_case_id: 'price-en',
      actual_typography: { ...measurement.actual_typography, font_weight: 400 } });
    report.rawReadback = freeze('raw.json', raw);
    reportRef = freeze('report.json', report);
    bind();
    assert.throws(readTrial, /price-en.*font_weight.*number.compact/);
    nodes[0].cases.pop();
    report.rawReadback = freeze('raw.json', raw);
    // 各语言实际显示值都要检查，不能只核对主用例。
    nodes[0].cases.push({ ...measurement, actual_locale: 'en', content_case_id: 'price-en', actual_content: '10 (Mock)' });
    reportRef = freeze('report.json', report);
    bind();
    assert.throws(readTrial, /price.*en.*正式方案文案/);
    nodes[0].cases.pop();
    reportRef = freeze('report.json', report);
    consent.scope = 'accept-asset-text-trial';
    acceptance.ruleApprovalRef = freeze('rule.json', consent);
    bind();
    assert.equal(readTrial().approvedTextTrial.get('price').cases[0].actual_content, '10');
    // 仅核验历史生图的授权与旧阶段授权均不能用于文字试装。
    for (const scope of ['verify-asset-original-prompts', 'accept-v4-text-trial']) {
      consent.scope = scope;
      acceptance.ruleApprovalRef = freeze('rule.json', consent);
      bind();
      assert.throws(readTrial, /授权|范围/);
    }
    consent.scope = 'accept-asset-text-trial';
    acceptance.ruleApprovalRef = freeze('rule.json', consent);
    acceptance.stack = stack === 'phaser' ? 'threejs' : 'phaser';
    bind();
    assert.throws(readTrial, /绑定|不一致/);
    acceptance.stack = stack;
    consent.userMessageRef = review.userMessageRef;
    acceptance.ruleApprovalRef = freeze('rule.json', consent);
    bind();
    assert.throws(readTrial, /授权|确认/);
    consent.userMessageRef = 'chat:1/message:rules';
    acceptance.ruleApprovalRef = freeze('rule.json', consent);
    raw.nodes = structuredClone(nodes);
    raw.nodes[0].cases[0].actual_content = '被修改';
    report.rawReadback = freeze('raw.json', raw);
    reportRef = freeze('report.json', report);
    bind();
    assert.throws(readTrial, /读数|绑定/);
    raw.nodes = nodes;
    report.rawReadback = freeze('raw.json', raw);
    reportRef = freeze('report.json', report);
    bind();
    const current = { ...report, visualStage: 'V3', runId: 'runtime-run' };
    const currentRef = freeze('evidence/run/current.json', current);
    work.evidenceRef = freeze('evidence.json', { workItemId: work.workItemId, stack, visualStage: 'V3',
      items: [{ category: 'runtime-layout', status: 'PASS', targetId: target.targetId, path: currentRef.path }] });
    assert.equal(readRuntime().approvedTextTrial.get('price').cases[0].actual_content, '10');
    current.runId = report.runId;
    freeze(currentRef.path, current);
    assert.throws(readRuntime, /独立|复用/);
    current.runId = 'runtime-run';
    current.nodes = structuredClone(nodes);
    current.nodes[0].cases[0].actual_content = '错误';
    freeze(currentRef.path, current);
    assert.throws(readRuntime, /复验|读数/);
  });
}
