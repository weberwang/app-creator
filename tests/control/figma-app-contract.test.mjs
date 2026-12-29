import test from 'node:test';
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { prepareExploration, prepareReviewAnalysis } from './controller-fixture.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertFigmaControls, isFigmaApp, readFigmaSnapshot, validateFigmaBaseline, validateFigmaAppStage } from '../../skills/app-workflow-control/scripts/runtime/figma-app-contract.mjs';
import { initializeWork, advanceVisual, transitionWork, loadWork, inspectWork, checkProtectedAction } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertVisualReview, validateGlobalBaseline } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { attachFigmaAppFixture, figmaSnapshotFixture, writeFigmaFixture as write } from './figma-app-fixture.mjs';
import { encodePngRgba } from '../../skills/app-asset-workflow/scripts/png-raster.mjs';
import { assessDesignSize } from '../../skills/app-domain-toolkit/scripts/visual/design-size.mjs';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { attachFlutterDesignFixture } from './flutter-design-fixture.mjs';
import { assertDesignControls } from '../../skills/app-workflow-control/scripts/runtime/control-design.mjs';
import { checkDesign, issueDesignBrief } from '../../skills/app-workflow-control/scripts/runtime/target-design.mjs';
import { newStepDirectory, recordTargetStep } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';

/** 全部远端和批准事实均为本地测试替身，不创建实际设计或代表真实视觉通过。 */
function fixture(t, stack = 'flutter', stage = 'V2') {
  const repo = mkdtempSync(join(tmpdir(), 'figma-app-contract-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const work = { workItemId: 'page-work', projectId: 'project-a', stack, workItemType: 'PAGE', visual: { objectId: 'page-a', candidateId: 'direction-a', stage, reviews: {} } };
  const referenceTarget = write(repo, 'preview.png', encodePngRgba(390, 844, Buffer.alloc(390 * 844 * 4)));
  const doc = { referenceTarget, visualStage: stage };
  const data = attachFigmaAppFixture(repo, work, doc, { designOnly: true });
  return { repo, work, doc, ...data };
}

/** 构造人工质量记录的合成形状，工具和测试本身不作审美判断。 */
function checks(f) {
  const evidence = write(f.repo, 'synthetic-quality.txt', '合成确认材料，仅用于测试协议');
  return ['themeFit', 'audienceFit', 'taskReadability', 'viewingComfort', 'artCompletion'].map((dimension) => ({ dimension, status: 'PASS', evidenceRef: evidence.path }));
}

/** 图片路线默认比较三稿，合成图片彼此不同且共用同一任务书。 */
function baseline(f, count = 3) {
  const candidates = [{ candidateId: 'direction-a', path: f.doc.referenceTarget.path, visualSourceRef: f.snapshot.reconstruction.visualSourceRef, qualityChecks: checks(f) }];
  for (let index = 1; index < count; index++) {
    const image = write(f.repo, `direction-${index}.png`, encodePngRgba(2, 2, Buffer.alloc(16, index)));
    const { snapshot } = figmaSnapshotFixture(f.repo, f.work, { prefix: `direction-${index}`, previewRef: image, candidateId: `direction-${index}`, variant: index, briefRef: f.snapshot.briefRef });
    candidates.push({ candidateId: `direction-${index}`, path: image.path, visualSourceRef: snapshot.reconstruction.visualSourceRef, qualityChecks: checks(f) });
  }
  const selectionReviewRef = write(f.repo, 'baseline-review.json', { schemaVersion: '1.0', objectId: 'baseline-a', stage: 'BASELINE', purpose: 'visual-baseline',
    decision: 'APPROVED', userMessageRef: 'test-only://selected', candidateId: 'direction-a', targetRef: f.doc.referenceTarget.path,
    visualSourceRef: candidates[0].visualSourceRef, qualityChecks: checks(f) });
  return { schemaVersion: '1.0', baselineId: 'baseline-a', projectId: f.work.projectId, stack: f.work.stack, visualResearchRef: visualResearchFixture(f.repo, f.work.projectId, f.work.stack), designRoute: 'figma-app', exploration: { kind: 'initial' }, candidates, selectedCandidateId: 'direction-a', selectionReviewRef };
}

/** 变异节点后同时更新原始采集，区分格式一致性和语义门禁。 */
function snapshotRef(f, value) {
  const version = f.snapshotSequence = (f.snapshotSequence ?? 0) + 1;
  const raw = JSON.parse(readFileSync(join(f.repo, value.captureRef.path), 'utf8'));
  for (const key of ['fileKey', 'nodeId', 'stateId', 'viewport', 'nodes', 'variables', 'assets']) raw[key] = value[key];
  value.captureRef = write(f.repo, `mutated-capture-${version}.json`, raw);
  return write(f.repo, `mutated-snapshot-${version}.json`, value);
}

/** 直接设计只读取可见节点，不访问 Figma 网络或分析预览图。 */
test('Figma 按控件实际子树核对文字、广告标识和读屏，不能用手填清单覆盖错误节点', t => {
  const f = fixture(t);
  const snapshot = structuredClone(f.snapshot);
  const { stateId, previewRef: imageRef } = snapshot;
  const iconMeaning = '激励广告';
  const brief = { method: 'figma-direct', controlSpecs: [{ id: 'claim', stateId, placementId: 'result.double',
    semantic: { action: 'claim', object: '金币' }, presentation: { icons: [iconMeaning], visibleText: ['x{value}'], stateFeedback: 'press' },
    condition: 'ad', baseVisible: true, accessibleName: '观看广告领取{multiplier}金币',
    benefit: { type: '金币', operation: 'multiply', value: 2 } }] };
  const title = snapshot.nodes.find(node => node.type === 'TEXT');
  title.characters = '双倍领取';
  brief.controlSpecs.push({ id: 'title', stateId, interactive: false, semantic: { action: 'display', object: 'offer' },
    presentation: { icons: [], visibleText: ['双倍领取'], stateFeedback: 'none' }, accessibleName: '双倍领取' });
  const button = { id: '2:1', type: 'FRAME', name: '领取', parentId: snapshot.nodeId, x: 30, y: 100, width: 160, height: 50, layoutMode: 'HORIZONTAL' };
  const text = { ...title, parentId: button.id, id: '2:2', name: '倍率', characters: 'x2', designItemId: 'multiplier', width: 50 };
  const icon = { id: '2:3', type: 'VECTOR', name: '广告标识', parentId: button.id, x: 4, y: 4, width: 24, height: 24,
    vectorPaths: [{ data: 'M0 0 L24 0 L24 24 L0 24 Z' }] };
  snapshot.nodes.push(button, text, icon, { ...text, id: '2:4', characters: 'x3', visible: false, designItemId: 'other' });
  snapshot.controls = [{ id: 'claim', nodeId: button.id, iconNodeId: icon.id, placementId: 'result.double',
    benefitType: '金币', iconMeaning, accessibleName: '观看广告领取双倍金币', visibleText: ['x2'] },
  { id: 'title', nodeId: title.id, accessibleName: '双倍领取' }];
  /** 同步更新采集原件，单独验证节点内容错误。 */
  const verify = () => assertDesignControls(f.repo, f.work, brief, { stateId, imageRef, figmaDesignRef: snapshotRef(f, snapshot) });
  assert.doesNotThrow(verify);
  // 正式交稿回读也要允许仅有 Figma 采集原件的设计，不能要求虚构 prompt。
  const identity = { requestId: 'design-only', workItemId: f.work.workItemId, objectId: f.work.visual.objectId, stateId, method: brief.method };
  const task = { ...brief, ...identity, viewport: snapshot.viewport };
  const briefRef = write(f.repo, 'control-brief.json', task);
  const recordRef = write(f.repo, 'control/source.json', { kind: 'visual-master', ...identity, briefRef, imageRef, figmaDesignRef: snapshotRef(f, snapshot) });
  // 直接采集的 Figma 稿无需生图输入，但交稿回读仍须核对已冻结的原尺寸映射。
  const masterRef = write(f.repo, 'control/master.png', readFileSync(join(f.repo, imageRef.path)));
  const design = { masterRef, variants: [], recordRef };
  assert.throws(() => checkDesign(f.repo, f.work, task, briefRef, design), /完整效果图视口映射/);
  const designMapping = assessDesignSize(snapshot.viewport, snapshot.viewport, { exact: true });
  assert.doesNotThrow(() => checkDesign(f.repo, f.work, task, briefRef, { ...design, designMapping }));
  text.characters = 'x3';
  assert.throws(verify, /claim.*Figma.*实际.*x3.*期望.*x2/);
  text.characters = 'x2';
  icon.visible = false;
  assert.throws(verify, /claim.*iconNodeId/);
  icon.visible = true;
  snapshot.controls[0].iconNodeId = button.id;
  assert.throws(verify, /claim.*iconNodeId/);
  snapshot.controls[0].iconNodeId = [icon.id];
  assert.throws(verify, /claim.*iconNodeId/);
  snapshot.controls[0].iconNodeId = icon.id;
  button.opacity = 0;
  assert.throws(verify, /claim.*Figma 可见节点.*缺失/);
  button.opacity = 1;
  snapshot.controls[0].accessibleName = '直接领取';
  assert.throws(verify, /claim.*accessibleName.*直接领取.*观看广告/);
});

/** 每个身份须有独立的可见图形，不能借用旁边的状态展示或把父子图层重复计数。 */
test('Figma 多图标按顺序绑定实际节点，纯状态反馈省略图标映射', () => {
  const stateId = 'preview';
  const specs = [
    { id: 'swap', stateId, semantic: { action: 'preview', object: 'skin' }, condition: 'ordinary', accessibleName: '预览下一款',
      presentation: { icons: ['下一款', '外观'], visibleText: ['换款'], stateFeedback: 'press' } },
    { id: 'loading', stateId, semantic: { action: 'load', object: 'skin' }, condition: 'ordinary', accessibleName: '正在加载外观',
      presentation: { icons: [], visibleText: [], stateFeedback: 'loading' } },
  ];
  const swap = { id: 'swap', nodeId: '2:1', iconMeaning: ['下一款', '外观'], iconNodeId: ['2:2', '2:3'], accessibleName: '预览下一款' };
  const loading = { id: 'loading', nodeId: '3:1', accessibleName: '正在加载外观' };
  const nodes = [
    { id: '2:1', type: 'FRAME' }, { id: '2:2', type: 'GROUP', parentId: '2:1' },
    { id: '2:3', type: 'VECTOR', parentId: '2:1' }, { id: '2:4', type: 'VECTOR', parentId: '2:2' },
    { id: '2:5', type: 'TEXT', parentId: '2:1', characters: '换款' }, { id: '3:1', type: 'VECTOR' },
  ];
  /** 使用已采集的结构测试节点归属，避免把手写文字当作实际标签。 */
  const verify = () => assertFigmaControls({ stateId, controls: [swap, loading], nodes }, specs);
  verify();
  nodes.push({ id: '3:2', type: 'TEXT', characters: '等待中' });
  assert.throws(verify, /未登记的文字节点/);
  nodes.pop();
  loading.iconNodeId = '3:1';
  assert.throws(verify, /loading.*iconNodeId/);
  delete loading.iconNodeId;
  swap.iconMeaning.reverse();
  assert.throws(verify, /swap.*iconMeaning/);
  swap.iconMeaning.reverse();
  for (const invalid of ['2:2', ['2:2'], ['2:2', '2:2'], ['2:3', '2:2'], ['2:2', '2:4'], ['2:2', '2:5'], ['2:2', '3:1']]) {
    swap.iconNodeId = invalid;
    assert.throws(verify, /swap.*iconNodeId/);
  }
});

test('Figma 路线仅默认适用 Flutter/Expo App，ESP32显式选择，游戏和Node隔离', () => {
  for (const stack of ['flutter', 'expo']) for (const workItemType of ['PAGE', 'DISPLAY_LAYER']) assert.equal(isFigmaApp({ stack, workItemType }), true);
  for (const stack of ['unity', 'roblox', 'cocos', 'phaser', 'threejs', 'nodejs']) for (const workItemType of ['PAGE', 'DISPLAY_LAYER', 'MODULE']) assert.equal(isFigmaApp({ stack, workItemType }), false);
  assert.equal(isFigmaApp({ stack: 'esp32', workItemType: 'PAGE' }), false);
  assert.equal(isFigmaApp({ stack: 'esp32', workItemType: 'PAGE', visual: { designRoute: 'figma-app' } }), true);
});

test('设计任务书拒绝空条目，但不将数值零或布尔约束当作缺失', (t) => {
  const f = fixture(t);
  const original = JSON.parse(readFileSync(join(f.repo, f.snapshot.briefRef.path), 'utf8'));
  let version = 0;
  // 同步冻结新的任务书引用，只检查真实结构门，不借用或改写历史用户批准。
  const checkBrief = (brief) => {
    const snapshot = structuredClone(f.snapshot);
    snapshot.briefRef = write(f.repo, `brief-values-${++version}.json`, brief);
    return () => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot));
  };
  for (const key of ['realContent', 'keyStates', 'platformConstraints', 'hardConstraints', 'explorationSpace']) {
    for (const empty of ['', '  ', null, {}, [], { nested: ['', null, {}] }]) {
      assert.throws(checkBrief({ ...original, [key]: [empty] }), /包含空内容/);
    }
  }
  assert.doesNotThrow(checkBrief({ ...original, realContent: [{ count: 0 }], platformConstraints: [{ hover: false }], explorationSpace: [] }));
});

test('App 图片路线首次设计和改版默认比较三张草图，指定数量须有用户消息', (t) => {
  const f = fixture(t);
  for (const kind of ['initial', 'redesign']) {
    const record = baseline(f);
    record.exploration = { kind };
    assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
    for (const count of [1, 2, 4]) {
      const custom = baseline(f, count);
      custom.exploration = { kind };
      assert.throws(() => validateFigmaBaseline(f.repo, f.work, custom), /3 个方向/);
      custom.exploration = { kind, requestedCount: count, userMessageRef: 'test-only://requested-count' };
      assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, custom));
    }
  }
});

test('图片选择不伪造未评价维度，重建节点仍需独立结构检查', (t) => {
  const f = fixture(t); const record = baseline(f);
  f.work.globalVisualBaselineRef = write(f.repo, 'single-baseline.json', record);
  assert.doesNotThrow(() => validateGlobalBaseline(f.repo, f.work, { required: true }));
  record.candidates[0].qualityChecks[0].status = 'NOT_RUN';
  f.work.globalVisualBaselineRef = write(f.repo, 'single-not-reviewed.json', record);
  assert.doesNotThrow(() => validateGlobalBaseline(f.repo, f.work, { required: true }));
  const snapshot = structuredClone(f.snapshot); snapshot.nodes[1].font.available = false;
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /字体不可用/);
});

test('多方向图片在重建前可选择，视觉差异仍需人工判断', (t) => {
  const f = fixture(t); const record = baseline(f, 2);
  record.exploration = { kind: 'initial', requestedCount: 2, userMessageRef: 'test-only://compare-two-directions' };
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  assert.ok(record.candidates.every((candidate) => !candidate.figmaSnapshotRef));
  const duplicate = JSON.parse(readFileSync(join(f.repo, record.candidates[1].visualSourceRef.path), 'utf8'));
  duplicate.imageRef = f.doc.referenceTarget;
  record.candidates[1].path = duplicate.imageRef.path; record.candidates[1].visualSourceRef = write(f.repo, 'duplicate-source.json', duplicate);
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /完全相同的图片/);
});

/** 直接设计独立使用已确认的节点基线，恢复签发过的简报时不再要求生图。 */
test('直接 Figma 在 V2 续做时交付节点导出图', async t => {
  const f = fixture(t);
  const { repo, work, snapshot, doc } = f;
  work.visual.designSource = { kind: 'figma-direct', userMessageRef: 'test-only://direct', scope: '当前页面' };
  const review = write(repo, 'direct-review.json', { decision: 'APPROVED', userMessageRef: 'test-only://selection',
    figmaDesignRef: doc.figmaDesignRef, targetRef: snapshot.previewRef.path });
  const record = { ...baseline(f, 1), selectionReviewRef: review,
    candidates: [{ candidateId: 'direction-a', path: snapshot.previewRef.path, figmaSnapshotRef: doc.figmaDesignRef }] };
  validateFigmaBaseline(repo, work, record);
  Object.assign(work, { evidenceRoot: 'evidence', revision: 1, stageId: 'scene-production', globalState: 'PROPOSAL',
    globalVisualBaselineRef: write(repo, 'direct-baseline.json', record), modulePlanDecisionRef: null });
  const plan = { entries: [{ kind: 'state', id: 'ready' }] };
  work.visual.modulePlanRef = write(repo, 'plan.json', plan);
  work.visual.functionBaselineRef = null;
  const directory = newStepDirectory(work);
  const result = await issueDesignBrief(repo, work, plan, { mode: 'new', scope: 'page', stateId: 'ready',
    viewport: snapshot.viewport, safeArea: { x: 0, y: 0, ...snapshot.viewport }, composition: '表单', constraints: '标签可见' }, directory);
  work.visual.targetProgressRef = await recordTargetStep(repo, work, directory, 'brief', null, result);
  work.revision++;
  const direct = response({ status: 'PASS', repo, work }).next.join(' ');
  assert.match(direct, /Figma 节点.*实际节点导出图/);
  assert.doesNotMatch(direct, /写进实际提示词/);
});

test('直接 Figma 多方向保留真实圆角及描边差异，重复预览不能凑数', (t) => {
  const f = fixture(t);
  f.work.visual.designSource = { kind: 'figma-direct', userMessageRef: 'test-only://direct', scope: '当前页面' };
  const secondImage = write(f.repo, 'second-direction.png', encodePngRgba(2, 2, Buffer.alloc(16, 27)));
  const second = figmaSnapshotFixture(f.repo, f.work, { prefix: 'direct-second', previewRef: secondImage, candidateId: 'direction-b', briefRef: f.snapshot.briefRef });
  second.snapshot.nodes[0].rectangleCornerRadii = [32, 32, 0, 0];
  second.snapshot.nodes[0].strokeWeight = 4;
  second.snapshot.nodes[0].strokes = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }];
  const secondRef = snapshotRef(f, second.snapshot);
  const review = write(f.repo, 'direct-review.json', { decision: 'APPROVED', userMessageRef: 'test-only://selection', figmaDesignRef: f.doc.figmaDesignRef, targetRef: f.snapshot.previewRef.path });
  const record = { schemaVersion: '1.0', baselineId: 'direct', projectId: f.work.projectId, stack: f.work.stack, designRoute: 'figma-app',
    exploration: { kind: 'initial', requestedCount: 2, userMessageRef: 'test-only://compare' },
    candidates: [{ candidateId: 'direction-a', path: f.snapshot.previewRef.path, figmaSnapshotRef: f.doc.figmaDesignRef }, { candidateId: 'direction-b', path: second.snapshot.previewRef.path, figmaSnapshotRef: secondRef }],
    selectedCandidateId: 'direction-a', selectionReviewRef: review };
  const direct = { ...record, exploration: { kind: 'initial' } };
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, direct), /1 个方向/);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, { ...direct, candidates: [direct.candidates[0]] }));
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  second.snapshot.previewRef = f.snapshot.previewRef;
  record.candidates[1].path = f.snapshot.previewRef.path;
  record.candidates[1].figmaSnapshotRef = snapshotRef(f, second.snapshot);
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /完全相同的预览/);
});

test('真实直线与按需变量通过快照及 Schema，非直线坏几何和错误绑定仍被拒绝', (t) => {
  const f = fixture(t); const snapshot = structuredClone(f.snapshot);
  snapshot.variables = [];
  snapshot.nodes[0].bindings = [];
  snapshot.nodes.push({ id: '1:3', type: 'LINE', name: '分隔线', parentId: '1:1', x: 20, y: 100, width: 100, height: 0, rotation: 90, strokeWeight: 1, strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] });
  const schema = JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/schemas/figma-app-design.schema.json', import.meta.url), 'utf8'));
  const check = new Ajv2020({ strict: false }).compile(schema);
  assert.equal(check(snapshot), true, JSON.stringify(check.errors));
  assert.doesNotThrow(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)));
  const badLine = structuredClone(snapshot); badLine.nodes[2].width = 0;
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, badLine)), /1:3.*width/);
  const missingRotation = structuredClone(snapshot); delete missingRotation.nodes[2].rotation;
  assert.equal(check(missingRotation), false);
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, missingRotation)), /1:3.*旋转角度/);
  const badFrame = structuredClone(snapshot); badFrame.nodes[0].height = 0;
  assert.equal(check(badFrame), false);
  const badVector = structuredClone(snapshot); badVector.nodes[2].type = 'VECTOR'; badVector.nodes[2].height = 0;
  assert.equal(check(badVector), false);
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, badVector)), /1:3.*height/);
});

test('用户指定多方案必须有真实消息引用，并仍核对比较条件', (t) => {
  const f = fixture(t); const record = baseline(f, 2); record.exploration.requestedCount = 2;
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /用户明确指定/);
  record.exploration.userMessageRef = 'test-only://two-directions';
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  const mismatch = baseline(f, 2); mismatch.exploration = { kind: 'initial', requestedCount: 2, userMessageRef: 'test-only://two-directions' };
  const second = JSON.parse(readFileSync(join(f.repo, mismatch.candidates[1].visualSourceRef.path), 'utf8'));
  const otherBrief = JSON.parse(readFileSync(join(f.repo, second.briefRef.path), 'utf8')); otherBrief.primaryTask = '不同任务';
  second.briefRef = write(f.repo, 'different-brief.json', otherBrief); mismatch.candidates[1].visualSourceRef = write(f.repo, 'different-source.json', second);
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, mismatch), /相同任务/);
});

test('效果图必须有完整生成事实、可解码图片和真实选稿', (t) => {
  const f = fixture(t); const record = baseline(f);
  const candidate = record.candidates[0];
  const source = JSON.parse(readFileSync(join(f.repo, candidate.visualSourceRef.path), 'utf8'));
  for (const key of ['prompt', 'generator', 'generatorVersion', 'generationMethod']) {
    const missing = structuredClone(source); delete missing[key];
    candidate.visualSourceRef = write(f.repo, `missing-${key}.json`, missing);
    assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /来源 Schema/);
  }
  for (const key of ['version', 'prompt', 'generator', 'generatorVersion']) for (const placeholder of ['TODO', 'TBD', 'replace-value', '待填写', '<实际内容>']) {
    const missing = { ...source, [key]: placeholder }; candidate.visualSourceRef = write(f.repo, `placeholder-${key}.json`, missing);
    assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /缺少/);
  }
  const versionUnavailable = { ...source, generatorVersion: 'not-provided' };
  candidate.visualSourceRef = write(f.repo, 'unavailable-version.json', versionUnavailable);
  const selection = JSON.parse(readFileSync(join(f.repo, record.selectionReviewRef.path), 'utf8')); selection.visualSourceRef = candidate.visualSourceRef;
  record.selectionReviewRef = write(f.repo, 'unavailable-version-review.json', selection);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  const brief = JSON.parse(readFileSync(join(f.repo, source.briefRef.path), 'utf8')); delete brief.keyStates;
  const missingBrief = { ...source, briefRef: write(f.repo, 'brief-without-states.json', brief) };
  candidate.visualSourceRef = write(f.repo, 'source-without-states.json', missingBrief);
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /keyStates/);
  // 恢复已选来源后仅损坏原图，避免任务书缺项提前拦截解码检查。
  candidate.visualSourceRef = selection.visualSourceRef;
  const original = readFileSync(join(f.repo, source.imageRef.path));
  write(f.repo, source.imageRef.path, '不是图片');
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /图片解码失败/);
  write(f.repo, source.imageRef.path, original);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  const invalidImage = write(f.repo, 'fake.png', '不是图片');
  const invalid = { ...source, imageRef: invalidImage }; candidate.path = invalidImage.path;
  candidate.visualSourceRef = write(f.repo, 'bad-image-source.json', invalid);
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /图片解码失败/);
  candidate.path = source.imageRef.path; candidate.visualSourceRef = f.snapshot.reconstruction.visualSourceRef;
  delete record.selectionReviewRef;
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /人工选择/);
});

test('同一图片替换任务书或来源后，旧选择与重建授权不能继续使用', (t) => {
  // 指定单稿，避免多稿的同任务书检查提前拦截，确保触达旧授权校验。
  const f = fixture(t); const record = baseline(f, 1); const oldRef = record.candidates[0].visualSourceRef;
  record.exploration = { kind: 'initial', requestedCount: 1, userMessageRef: 'test-only://single-direction' };
  const source = JSON.parse(readFileSync(join(f.repo, oldRef.path), 'utf8'));
  const brief = JSON.parse(readFileSync(join(f.repo, source.briefRef.path), 'utf8')); brief.realContent = ['实质改变后的业务内容'];
  source.briefRef = write(f.repo, 'changed-business-brief.json', brief);
  const changedRef = write(f.repo, 'changed-business-source.json', source);
  record.candidates[0].visualSourceRef = changedRef;
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /来源任务书/);
  const snapshot = structuredClone(f.snapshot); snapshot.briefRef = source.briefRef; snapshot.reconstruction.visualSourceRef = changedRef;
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /未获授权/);
});

test('反馈修订保留原图并绑定反馈，未改目标可继续复用原图', (t) => {
  const f = fixture(t); const record = baseline(f);
  const originalRef = record.candidates[0].visualSourceRef;
  const original = JSON.parse(readFileSync(join(f.repo, originalRef.path), 'utf8'));
  const revisedImage = write(f.repo, 'revision.png', encodePngRgba(2, 2, Buffer.alloc(16, 42)));
  const revision = { ...original, version: 'v2', imageRef: revisedImage, revisionOf: originalRef, feedbackMessageRef: 'test-only://requested-change' };
  const revisedRef = write(f.repo, 'revision-source.json', revision);
  record.candidates[0] = { ...record.candidates[0], path: revisedImage.path, visualSourceRef: revisedRef };
  const review = JSON.parse(readFileSync(join(f.repo, record.selectionReviewRef.path), 'utf8'));
  review.targetRef = revisedImage.path;
  review.visualSourceRef = revisedRef;
  record.selectionReviewRef = write(f.repo, 'revision-selection.json', review);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  delete revision.feedbackMessageRef; record.candidates[0].visualSourceRef = write(f.repo, 'revision-no-feedback.json', revision);
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /来源 Schema/);
  const reused = baseline(f); assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, reused));
  assert.deepEqual(reused.candidates[0].visualSourceRef, originalRef);
  const provided = { ...original, origin: 'provided', sourceMessageRef: 'test-only://provided-image' };
  delete provided.prompt; delete provided.generator; delete provided.generatorVersion; delete provided.generationMethod;
  reused.candidates[0].visualSourceRef = write(f.repo, 'provided-image-source.json', provided);
  const providedReview = JSON.parse(readFileSync(join(f.repo, reused.selectionReviewRef.path), 'utf8'));
  providedReview.visualSourceRef = reused.candidates[0].visualSourceRef; reused.selectionReviewRef = write(f.repo, 'provided-selection.json', providedReview);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, reused));
});

test('默认使用效果图，其他路线须明确来源指令与适用范围', async (t) => {
  const f = fixture(t);
  const common = { stack: 'flutter', type: 'PAGE', objective: '测试视觉路线' };
  const initial = await initializeWork({ repo: f.repo, args: { ...common, id: 'default-image-route' } });
  assert.equal(loadWork(f.repo, initial.metadata.workItemPath).visual.designSource.kind, 'imagegen');
  await assert.rejects(initializeWork({ repo: f.repo, args: { ...common, id: 'missing-explicit-route', 'design-source': 'figma-direct' } }), /design-source-message/);
  const selected = await initializeWork({ repo: f.repo, args: { ...common, id: 'explicit-route', 'design-source': 'figma-direct', 'design-source-message': 'test-only://user-request', 'design-source-scope': '单页设计' } });
  assert.equal(loadWork(f.repo, selected.metadata.workItemPath).visual.designSource.scope, '单页设计');
});

test('已确认效果图且授权忠实重建可进入 LAYOUT，预览无需第二次人工选稿', (t) => {
  const f = fixture(t); const preview = write(f.repo, 'rebuilt-preview.png', encodePngRgba(2, 2, Buffer.alloc(16, 9)));
  const snapshot = structuredClone(f.snapshot); snapshot.previewRef = preview;
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  Object.assign(f.doc, { schemaVersion: '1.0', workItemId: f.work.workItemId, projectId: f.work.projectId, stack: f.work.stack,
    workItemType: f.work.workItemType, visualStageModel: 'module-four-phase-v1', visualStage: 'V2', objectId: f.work.visual.objectId, candidateId: f.work.visual.candidateId });
  f.work.visual.domainEvidenceRef = write(f.repo, 'v2-domain.json', f.doc);
  const review = JSON.parse(readFileSync(join(f.repo, f.work.visual.reviews.V2.path), 'utf8'));
  assert.equal(review.figmaDesignRef, undefined);
  assert.notEqual(snapshot.previewRef.path, f.doc.referenceTarget.path);
  assert.doesNotThrow(() => assertVisualReview(f.repo, f.work, 'V2'));
  assert.equal(review.qualityChecks, undefined);
  assert.equal(f.work.visual.reviews.V3, undefined);
  const changed = write(f.repo, 'different-target.png', encodePngRgba(2, 2, Buffer.alloc(16, 10)));
  const changedDoc = { ...f.doc, referenceTarget: changed };
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', changedDoc), /未绑定源效果图/);
  snapshot.previewRef = f.doc.referenceTarget; f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /预览须保存为独立文件/);
  snapshot.previewRef = write(f.repo, 'same-bytes-separate-preview.png', readFileSync(join(f.repo, f.doc.referenceTarget.path)));
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc));
});

test('全局代表稿的重建授权可与模块 V2 稿确认分开记录', (t) => {
  const f = fixture(t);
  const review = JSON.parse(readFileSync(join(f.repo, f.work.visual.reviews.V2.path), 'utf8'));
  const authorization = { ...review, stage: 'BASELINE', userMessageRef: 'test-only://foundation-selected' };
  const snapshot = structuredClone(f.snapshot);
  snapshot.reconstruction.authorizationRef = write(f.repo, 'foundation-authorization.json', authorization);
  delete review.rebuildAuthorization;
  f.work.visual.reviews.V2 = write(f.repo, 'module-v2-confirmation.json', review);
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc));

  // 其他对象的批准不能为当前稿件提供重建授权。
  snapshot.reconstruction.authorizationRef = write(f.repo, 'other-object-authorization.json', { ...authorization, objectId: 'other-page' });
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /未绑定源效果图和忠实还原授权/);
});

test('有效方向的局部增量直接复用，并防止无来源或循环复用', (t) => {
  const f = fixture(t); const source = baseline(f); const sourceRef = write(f.repo, 'source-baseline.json', source);
  const local = { ...source, baselineId: 'increment', candidates: [source.candidates[0]], exploration: { kind: 'increment', sourceBaselineRef: sourceRef } };
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, local));
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, { ...local, candidates: source.candidates }), /1 个方向/);
  delete local.exploration.sourceBaselineRef;
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, local), /方向来源/);
});

test('同一逻辑基线的不同冻结版本可沿已选方向新增局部目标', (t) => {
  const f = fixture(t); const source = baseline(f); const sourceRef = write(f.repo, 'old-version.json', source);
  const localTarget = figmaSnapshotFixture(f.repo, f.work, { prefix: 'local-target', previewRef: f.doc.referenceTarget, candidateId: 'direction-a', variant: 1, briefRef: f.snapshot.briefRef });
  const local = { ...source, exploration: { kind: 'increment', sourceBaselineRef: sourceRef, changeScope: 'local', changeReason: '沿用选定方向补本批局部内容' },
    candidates: [{ ...source.candidates[0], visualSourceRef: localTarget.snapshot.reconstruction.visualSourceRef, directionSourceRef: source.candidates[0].visualSourceRef }] };
  const review = JSON.parse(readFileSync(join(f.repo, source.selectionReviewRef.path), 'utf8')); review.visualSourceRef = localTarget.snapshot.reconstruction.visualSourceRef;
  local.selectionReviewRef = write(f.repo, 'local-version-selection.json', review);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, local));
});

test('用户明确要求比较并组合时可冻结组合节点，不新增探索方向', (t) => {
  const f = fixture(t); const record = baseline(f, 2); record.exploration = { kind: 'initial', requestedCount: 2, userMessageRef: 'test-only://compare-and-combine' };
  const selected = figmaSnapshotFixture(f.repo, f.work, { prefix: 'combined', previewRef: f.doc.referenceTarget, candidateId: 'combined', variant: 2, briefRef: f.snapshot.briefRef });
  record.selectedCandidateId = 'combined'; record.combination = { candidateId: 'combined', path: f.doc.referenceTarget.path, visualSourceRef: selected.snapshot.reconstruction.visualSourceRef,
    sourceCandidateIds: ['direction-a', 'direction-1'], userMessageRef: 'test-only://combine-parts', qualityChecks: checks(f) };
  const review = JSON.parse(readFileSync(join(f.repo, record.selectionReviewRef.path), 'utf8')); review.candidateId = 'combined'; review.visualSourceRef = selected.snapshot.reconstruction.visualSourceRef;
  record.selectionReviewRef = write(f.repo, 'combination-review.json', review);
  assert.doesNotThrow(() => validateFigmaBaseline(f.repo, f.work, record));
  record.combination.sourceCandidateIds = ['unknown'];
  assert.throws(() => validateFigmaBaseline(f.repo, f.work, record), /组合来源/);
});

test('Figma真实节点、预览和MCP原始导出逐级校验，损坏后不能沿用旧确认', (t) => {
  const f = fixture(t);
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc));
  write(f.repo, f.snapshot.captureRef.path, 'changed');
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /原始结构采集.*JSON|JSON.*原始结构采集/);
});

test('全页图片冒充、不可用字体及未绑定变量不能通过可编辑设计检查', (t) => {
  const f = fixture(t); const original = structuredClone(f.snapshot);
  for (const mode of ['image', 'font', 'unbound']) {
    const snapshot = structuredClone(original);
    if (mode === 'image') snapshot.nodes[0].type = 'IMAGE';
    if (mode === 'font') snapshot.nodes[1].font.available = false;
    if (mode === 'unbound') snapshot.nodes[0].bindings = [];
    assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)), /可编辑 Frame|字体不可用|未绑定的装饰性变量/);
  }
});

test('变量缺失值与不存在的属性不能以 undefined 相等伪装实际绑定', (t) => {
  const f = fixture(t); const snapshot = structuredClone(f.snapshot);
  for (const variable of snapshot.variables) delete variable.value;
  for (const binding of snapshot.nodes[0].bindings) binding.field = 'missing-property';
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)), /真实名称或已解析值/);
  const other = structuredClone(f.snapshot); other.nodes[0].bindings[0].field = 'missing-property';
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, other)), /真实节点属性/);
});

test('独立全屏照片保留可编辑前景时允许，素材范围必须是真实数组', (t) => {
  const f = fixture(t); const snapshot = structuredClone(f.snapshot);
  snapshot.nodes.push({ id: '1:3', type: 'RECTANGLE', name: '独立摄影背景', parentId: '1:1', x: 0, y: 0, width: 390, height: 844, imageFills: [{ assetId: 'photo', scaleMode: 'FILL' }] });
  snapshot.assets.push({ id: 'photo', role: 'photo', nodeIds: ['1:3'], sourceRef: write(f.repo, 'independent-photo.png', encodePngRgba(2, 2, Buffer.alloc(16, 23))) });
  assert.doesNotThrow(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)));
  snapshot.assets[0].nodeIds = 'prefix-1:3-suffix';
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)), /nodeIds.*唯一数组/);
});

test('原始 fills 图片也必须独立溯源，不能将整页效果图放进根节点', (t) => {
  const f = fixture(t); const snapshot = structuredClone(f.snapshot);
  snapshot.nodes[0].fills = [{ type: 'IMAGE', imageHash: 'full-page', scaleMode: 'FILL' }];
  snapshot.assets.push({ id: 'background', imageHash: 'full-page', role: 'photo', nodeIds: ['1:1'], sourceRef: f.doc.referenceTarget });
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)), /整页图片/);
  delete snapshot.nodes[0].fills;
  snapshot.nodes.push({ id: '1:3', type: 'RECTANGLE', name: '效果图背景', parentId: '1:1', x: 0, y: 0, width: 390, height: 844,
    fills: [{ type: 'IMAGE', imageHash: 'full-page', scaleMode: 'FILL' }] });
  snapshot.assets[0].nodeIds = ['1:3'];
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)), /效果图或重建预览/);
});

test('原始导出与节点声明不符被阻止，截图不替代实际可编辑结构', (t) => {
  const f = fixture(t); const snapshot = structuredClone(f.snapshot); snapshot.nodes[1].width = 320;
  const ref = write(f.repo, 'unverified-structure.json', snapshot);
  assert.throws(() => readFigmaSnapshot(f.repo, ref), /原始采集 nodes/);
  snapshot.nodes = [];
  assert.throws(() => readFigmaSnapshot(f.repo, snapshotRef(f, snapshot)), /节点、变量/);
});

test('已选Figma稿直接形成LAYOUT交接，无需独立拆解和布局批准', (t) => {
  const f = fixture(t, 'expo', 'LAYOUT');
  const layout = { nodes: [{ id: 'screen', parentId: null, x: 0, y: 0, width: 390, height: 844 }, { id: 'title', parentId: 'screen', x: 16, y: 32, width: 240, height: 48 }] };
  f.doc.layoutSpecRef = write(f.repo, 'native-layout.json', layout);
  attachFigmaAppFixture(f.repo, f.work, f.doc);
  assert.equal(f.work.visual.reviews.LAYOUTDecomposition, undefined); assert.equal(f.work.visual.reviews.LAYOUTLayout, undefined);
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'LAYOUT', f.doc));
  const handoff = JSON.parse(readFileSync(join(f.repo, f.doc.figmaHandoffRef.path), 'utf8')); handoff.mappings.pop();
  f.doc.figmaHandoffRef = write(f.repo, 'missing-native-node.json', handoff);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'LAYOUT', f.doc), /原生布局节点交接/);
});

test('Expo交接须保留源节点字体和组件形态，几何相同也不能只换色或用默认字形', (t) => {
  const f = fixture(t, 'expo', 'LAYOUT');
  f.doc.layoutSpecRef = write(f.repo, 'native-layout.json', { nodes: [{ id: 'screen', parentId: null, x: 0, y: 0, width: 390, height: 844 }, { id: 'title', parentId: 'screen', x: 16, y: 32, width: 240, height: 48 }] });
  attachFigmaAppFixture(f.repo, f.work, f.doc);
  const handoff = JSON.parse(readFileSync(join(f.repo, f.doc.figmaHandoffRef.path), 'utf8'));
  handoff.mappings.find((item) => item.designItemId === 'title').nativeStyle.typography.size = 12;
  f.doc.figmaHandoffRef = write(f.repo, 'old-default-style.json', handoff);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'LAYOUT', f.doc), /字体、颜色或形态/);
});

test('Figma节点的尺寸和字体必须进入原生规格，旧页面规格不能只换节点ID', (t) => {
  const f = fixture(t, 'flutter', 'LAYOUT'); f.doc.layoutSpecRef = write(f.repo, 'layout.yaml', '合成布局规格');
  attachFlutterDesignFixture(f.repo, f.work, f.doc); attachFigmaAppFixture(f.repo, f.work, f.doc);
  delete f.work.visual.reviews.LAYOUTDecomposition; delete f.work.visual.reviews.LAYOUTLayout;
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'LAYOUT', f.doc));
  for (const property of ['size', 'typography']) {
    const snapshot = structuredClone(f.snapshot);
    if (property === 'size') snapshot.nodes[1].width = 300;
    else snapshot.nodes[1].font.size = 30;
    f.doc.figmaDesignRef = snapshotRef(f, snapshot);
    attachFigmaAppFixture(f.repo, f.work, f.doc);
    assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'LAYOUT', f.doc), property === 'size' ? /heading.*(?:size|目标区域)/ : /heading\.typography.*不一致/);
  }
});

test('Figma中仍有未映射的可见元素时不能只交付一个旧标题', (t) => {
  const f = fixture(t, 'flutter', 'LAYOUT'); f.doc.layoutSpecRef = write(f.repo, 'layout.yaml', '合成布局规格');
  attachFlutterDesignFixture(f.repo, f.work, f.doc);
  const snapshot = structuredClone(f.snapshot); snapshot.nodes.push({ id: '1:3', type: 'VECTOR', name: '必要功能图标', parentId: '1:1', x: 16, y: 100, width: 24, height: 24, vectorPaths: [{ data: 'M0 0L24 24' }] });
  f.doc.figmaDesignRef = snapshotRef(f, snapshot);
  attachFigmaAppFixture(f.repo, f.work, f.doc);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'LAYOUT', f.doc), /可见元素 1:3.*覆盖/);
});

test('机器结构成功不能代替V2人工选择，样本范围不能提升为整页', (t) => {
  const f = fixture(t); const review = JSON.parse(readFileSync(join(f.repo, f.work.visual.reviews.V2.path), 'utf8'));
  for (const mutation of ['decision', 'message', 'sample']) {
    const bad = structuredClone(review);
    if (mutation === 'decision') bad.decision = 'REJECTED';
    if (mutation === 'message') bad.userMessageRef = '';
    if (mutation === 'sample') bad.scope.kind = 'representative-sample';
    f.work.visual.reviews.V2 = write(f.repo, `${mutation}.json`, bad);
    assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /人工选择/);
  }
});

test('ESP32采用Figma时必须绑定真实分辨率、输入、字体、色深和预算', (t) => {
  const f = fixture(t, 'esp32'); f.work.visual.designRoute = 'figma-app';
  const board = { screen: { width: 390, height: 844, colorFormat: 'RGB565' }, inputMethods: ['touch'], fonts: ['Noto Sans'], resourceBudget: { flashBytes: 100000, ramBytes: 32000 } };
  f.doc.boardProfileRef = write(f.repo, 'board.json', board);
  f.snapshot.hardware = { boardProfileRef: f.doc.boardProfileRef, colorFormat: 'RGB565', inputMethods: ['touch'], fonts: ['Noto Sans'], resourceBudget: board.resourceBudget };
  f.doc.figmaDesignRef = snapshotRef(f, f.snapshot);
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc));
  f.snapshot.hardware.inputMethods = ['mouse']; f.doc.figmaDesignRef = snapshotRef(f, f.snapshot);
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /inputMethods/);
});

test('ESP32 不可使用板卡外字体或虚构PSRAM预算', (t) => {
  const f = fixture(t, 'esp32'); f.work.visual.designRoute = 'figma-app';
  const board = { screen: { width: 390, height: 844, colorFormat: 'RGB565' }, inputMethods: ['touch'], fonts: ['Noto Sans'], resourceBudget: { flashBytes: 100000, ramBytes: 32000 } };
  f.doc.boardProfileRef = write(f.repo, 'board.json', board);
  for (const mode of ['font', 'psram']) {
    const snapshot = structuredClone(f.snapshot);
    snapshot.hardware = { boardProfileRef: f.doc.boardProfileRef, colorFormat: 'RGB565', inputMethods: ['touch'], fonts: ['Noto Sans'], resourceBudget: { ...board.resourceBudget } };
    if (mode === 'font') snapshot.nodes[1].font.platformFamily = 'Unavailable Font';
    else snapshot.hardware.resourceBudget.psramBytes = 1000000;
    if (mode === 'font') snapshot.nodes[1].font.substitutionReason = '合成错误替代，用于负向测试';
    f.doc.figmaDesignRef = snapshotRef(f, snapshot);
    assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /设备可用字体|PSRAM/);
  }
});

test('ESP32额外状态同样受实际分辨率、字体与预算约束', (t) => {
  const f = fixture(t, 'esp32'); f.work.visual.designRoute = 'figma-app';
  const board = { screen: { width: 390, height: 844, colorFormat: 'RGB565' }, inputMethods: ['touch'], fonts: ['Noto Sans'], resourceBudget: { flashBytes: 100000, ramBytes: 32000 } };
  f.doc.boardProfileRef = write(f.repo, 'extra-board.json', board);
  const hardware = { boardProfileRef: f.doc.boardProfileRef, colorFormat: 'RGB565', inputMethods: ['touch'], fonts: ['Noto Sans'], resourceBudget: board.resourceBudget };
  f.snapshot.hardware = hardware; f.doc.figmaDesignRef = snapshotRef(f, f.snapshot);
  for (const mode of ['resolution', 'font', 'psram']) {
    const extra = figmaSnapshotFixture(f.repo, f.work, { prefix: `extra-${mode}`, previewRef: f.doc.referenceTarget, briefRef: f.snapshot.briefRef, stateId: 'expanded', hardware: structuredClone(hardware) });
    if (mode === 'resolution') { extra.snapshot.viewport.width = 400; extra.snapshot.nodes[0].width = 400; }
    if (mode === 'font') { extra.snapshot.nodes[1].font.platformFamily = 'Desktop Only'; extra.snapshot.nodes[1].font.substitutionReason = '用于负向测试'; }
    if (mode === 'psram') extra.snapshot.hardware.resourceBudget.psramBytes = 1000;
    const ref = snapshotRef(f, extra.snapshot); f.doc.additionalTargets = [{ referenceTarget: f.doc.referenceTarget, figmaDesignRef: ref }];
    assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /分辨率和色深|设备可用字体|PSRAM/);
  }
});

test('同一个可编辑节点稿不能重复登记为另一张状态稿', (t) => {
  const f = fixture(t);
  f.work.visual.designSource = { kind: 'figma-direct', userMessageRef: 'test://direct', scope: '当前模块' };
  f.doc.referenceTarget = f.snapshot.previewRef;
  const current = f.work.visual.reviews.V2;
  const review = JSON.parse(readFileSync(join(f.repo, current.path), 'utf8'));
  f.work.visual.reviews.V2 = write(f.repo, 'direct-review.json', { ...review, figmaDesignRef: f.doc.figmaDesignRef });
  f.doc.additionalTargets = [{ referenceTarget: f.doc.referenceTarget, figmaDesignRef: f.doc.figmaDesignRef }];
  assert.throws(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc), /同一可编辑稿不能重复登记/);
});

test('Figma V2 正式模块先核对基础视觉，设计提案按精确批准执行', async (t) => {
  const f = fixture(t);
  const created = await initializeWork({ repo: f.repo, args: { id: 'authorized-design', stack: 'flutter', type: 'PAGE', objective: '合成设计动作', 'design-intent': 'proposal' } });
  const path = created.metadata.workItemPath; const work = loadWork(f.repo, path);
  work.visual.stage = 'V2'; work.globalState = 'PROPOSAL';
  for (const gate of ['F0', 'F1', 'F2', 'F4']) work.gateStatus[gate] = 'PASS';
  work.action = { actionId: 'edit-design', effects: ['external-write'], target: 'figma:fixtureFile', approval: {
    workItemId: work.workItemId, stack: work.stack, stageId: work.stageId, actionId: 'edit-design', effects: ['external-write'], target: 'figma:fixtureFile', userMessageRef: 'test-only://prior-approval',
  } }; write(f.repo, path, work);
  assert.throws(() => checkProtectedAction({ repo: f.repo, workItem: path, actionId: 'edit-design', effect: 'external-write', target: 'figma:fixtureFile' }), /全局视觉产品调研与美术参考/);
  work.visual.visualResearchRef = visualResearchFixture(f.repo, work.projectId, work.stack);
  write(f.repo, path, work);
  assert.equal(checkProtectedAction({ repo: f.repo, workItem: path, actionId: 'edit-design', effect: 'external-write', target: 'figma:fixtureFile' }).status, 'PASS');
  work.visual.designIntent = 'implementation';
  work.visual.candidateId = 'confirmed-candidate';
  write(f.repo, path, work);
  assert.throws(() => checkProtectedAction({ repo: f.repo, workItem: path, actionId: 'edit-design', effect: 'external-write', target: 'figma:fixtureFile' }), /基础视觉冻结清单/);
  work.visual.designIntent = 'proposal';
  for (const effect of ['device', 'payment']) {
    work.action.effects = [effect]; work.action.approval.effects = [effect]; write(f.repo, path, work);
    assert.throws(() => checkProtectedAction({ repo: f.repo, workItem: path, actionId: 'edit-design', effect, target: 'figma:fixtureFile' }), /尚未到达可执行/);
  }
});

test('游戏基线支持单稿与按需多稿，仍要求人工选择和质量证据', (t) => {
  const f = fixture(t); const record = baseline(f, 1); record.stack = 'cocos'; delete record.designRoute;
  record.visualResearchRef = visualResearchFixture(f.repo, f.work.projectId, 'cocos');
  f.work.stack = 'cocos'; f.work.workItemType = 'DISPLAY_LAYER';
  let version = 0;
  // 每次写入新引用，确保冻结校验覆盖本次测试的实际内容。
  const validate = (value) => {
    f.work.globalVisualBaselineRef = write(f.repo, `game-baseline-${++version}.json`, value);
    return validateGlobalBaseline(f.repo, f.work, { required: true });
  };
  assert.doesNotThrow(() => validate(record));
  assert.throws(() => validate({ ...record, candidates: [] }), /确认图必须绑定已选择的候选/);
  assert.throws(() => validate({ ...record, selectionReviewRef: null }), /人工|确认/);
  const failed = structuredClone(record);
  failed.candidates[0].qualityChecks[0].status = 'NOT_RUN';
  assert.throws(() => validate(failed), /尚未 PASS/);
  const many = baseline(f, 4);
  record.candidates = many.candidates;
  assert.doesNotThrow(() => validate(record));
  record.candidates[2].candidateId = record.candidates[1].candidateId;
  assert.throws(() => validate(record), /唯一身份/);
  assert.equal(validateFigmaAppStage(f.repo, { stack: 'nodejs', workItemType: 'MODULE' }, 'V2', {}), null);
});

test('Schema接受可编辑Figma快照并拒绝缺节点身份，模板不预写批准', (t) => {
  const f = fixture(t); const schema = JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/schemas/figma-app-design.schema.json', import.meta.url), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.equal(validate(f.snapshot), true, JSON.stringify(validate.errors));
  delete f.snapshot.nodeId; assert.equal(validate(f.snapshot), false);
  const template = JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/templates/figma-app-baseline.json', import.meta.url), 'utf8'));
  assert.deepEqual(template.candidates.map((candidate) => candidate.candidateId), ['direction-a', 'direction-b', 'direction-c']);
  assert.equal(new Set(template.candidates.map((candidate) => candidate.path)).size, 3);
  assert.equal(new Set(template.candidates.map((candidate) => candidate.visualSourceRef.path)).size, 3);
  assert.ok(template.candidates.every((candidate) => candidate.qualityChecks.every((item) => item.status === 'NOT_RUN')));
});

test('基线 Schema 区分图片三稿、直接设计单稿、局部增量和游戏基线', (t) => {
  const f = fixture(t); const base = new URL('../../skills/app-workflow-control/schemas/', import.meta.url);
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  for (const name of ['work-item.schema.json', 'human-review.schema.json']) ajv.addSchema(JSON.parse(readFileSync(new URL(name, base), 'utf8')), name);
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('global-visual-baseline.schema.json', base), 'utf8')));
  const images = baseline(f);
  assert.equal(validate(images), true, JSON.stringify(validate.errors));
  images.exploration = { kind: 'redesign' };
  assert.equal(validate(images), true, JSON.stringify(validate.errors));
  const single = baseline(f, 1);
  assert.equal(validate(single), false);
  const local = { ...single, exploration: { kind: 'increment', sourceBaselineRef: write(f.repo, 'source.json', images) } };
  assert.equal(validate(local), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...local, candidates: images.candidates }), false);
  const direct = structuredClone(single);
  delete direct.candidates[0].visualSourceRef;
  direct.candidates[0].figmaSnapshotRef = f.doc.figmaDesignRef;
  assert.equal(validate(direct), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...direct, candidates: Array(3).fill(direct.candidates[0]) }), false);
  const multiple = baseline(f, 2); assert.equal(validate(multiple), false);
  multiple.exploration = { kind: 'initial', requestedCount: 2 };
  assert.equal(validate(multiple), false);
  multiple.exploration.userMessageRef = 'test-only://requested-two';
  assert.equal(validate(multiple), true, JSON.stringify(validate.errors));
  const game = baseline(f, 1); game.stack = 'cocos'; delete game.designRoute;
  assert.equal(validate(game), true, JSON.stringify(validate.errors));
  game.candidates = [];
  assert.equal(validate(game), false);
  game.candidates = baseline(f, 4).candidates;
  assert.equal(validate(game), true, JSON.stringify(validate.errors));
});

test('仅设计提案沿现有控制器V2交付，不预建工程且不能进入正式实现', async (t) => {
  const f = fixture(t);
  const created = await initializeWork({ repo: f.repo, args: { id: 'proposal', stack: 'flutter', type: 'PAGE', objective: '仅设计提案', 'design-intent': 'proposal', 'object-id': 'page-a', 'project-id': 'project-a' } });
  const path = created.metadata.workItemPath; let work = loadWork(f.repo, path);
  work.gateStatus.F0 = 'PASS'; work.gateStatus.F1 = 'PASS'; work.globalState = 'PROPOSAL'; write(f.repo, path, work);
  await assert.rejects(advanceVisual({ repo: f.repo, workItem: path, to: 'V2' }), /全局视觉产品调研与美术参考/);
  work.visual.visualResearchRef = visualResearchFixture(f.repo, work.projectId, work.stack);
  write(f.repo, path, work);
  // 提案不生成实施包，但调研材料也不能替代两项 V0 分析。
  await assert.rejects(advanceVisual({ repo: f.repo, workItem: path, to: 'V2' }), /V0 项目全局/);
  await prepareExploration(f.repo, path);
  await assert.rejects(advanceVisual({ repo: f.repo, workItem: path, to: 'V2' }), /V0 生产分析/);
  await prepareReviewAnalysis(f.repo, path, work);
  await advanceVisual({ repo: f.repo, workItem: path, to: 'V2' });
  work = loadWork(f.repo, path); work.visual.candidateId = 'direction-a';
  const doc = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: 'flutter', workItemType: 'PAGE', visualStageModel: 'module-four-phase-v1', visualStage: 'V2', objectId: work.visual.objectId, candidateId: 'direction-a', referenceTarget: f.doc.referenceTarget };
  attachFigmaAppFixture(f.repo, work, doc, { designOnly: true });
  const proposalFixture = { ...f, work, doc, snapshot: JSON.parse(readFileSync(join(f.repo, doc.figmaDesignRef.path), 'utf8')) };
  work.globalVisualBaselineRef = write(f.repo, 'proposal-baseline.json', baseline(proposalFixture));
  work.visual.domainEvidenceRef = write(f.repo, 'proposal-domain.json', doc); write(f.repo, path, work);
  assert.equal(work.implementationPackageRef, null); assert.equal(work.visual.functionBaselineRef, undefined);
  const next = inspectWork(f.repo, work, { strict: true }).next.join(' ');
  assert.match(next, /transition --to COMPLETE/);
  assert.doesNotMatch(next, /visual-stage --to LAYOUT|IMPLEMENTING/);
  await assert.rejects(advanceVisual({ repo: f.repo, workItem: path, to: 'V3' }), /设计提案/);
  await assert.rejects(transitionWork({ repo: f.repo, workItem: path, to: 'REVIEW', args: {} }).then(() => transitionWork({ repo: f.repo, workItem: path, to: 'IMPLEMENTING', args: {} })), /F2|提案/);
  const original = readFileSync(join(f.repo, work.visual.modulePlanRef.path));
  write(f.repo, work.visual.modulePlanRef.path, { ...JSON.parse(original), productionAnalysis: [] });
  await assert.rejects(transitionWork({ repo: f.repo, workItem: path, to: 'COMPLETE', args: {} }), /V0 生产分析/);
  write(f.repo, work.visual.modulePlanRef.path, original);
  await transitionWork({ repo: f.repo, workItem: path, to: 'COMPLETE', args: {} });
  work = loadWork(f.repo, path); assert.equal(work.visual.stage, 'V2'); assert.equal(work.globalState, 'COMPLETE'); assert.equal(inspectWork(f.repo, work, { strict: true }).status, 'PASS');
});
