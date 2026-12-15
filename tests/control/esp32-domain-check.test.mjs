import { formalIntegrationFixture } from './asset-formal-integration-fixture.mjs';
/** 验证 ESP32 阶段证据的文件身份、设备边界及宿主绑定。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { validateSingleDomainTarget } from '../../skills/app-workflow-control/scripts/runtime/single-domain-check.mjs';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { validateEsp32 } from '../../skills/app-workflow-control/scripts/runtime/esp32-domain-check.mjs';
import { validateFigmaAppStage } from '../../skills/app-workflow-control/scripts/runtime/figma-app-contract.mjs';
import { attachFigmaAppFixture, attachFigmaLineFixture } from './figma-app-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 写入当前测试独占的真实文件并返回摘要引用。 */
function write(repo, path, content) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(typeof content === 'string' ? content : JSON.stringify(content));
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), bytes);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** 构造完整阶段输入，数据仅是合成夹具，不代表用户验收。 */
function fixture(t, { stage = 'V3', layer = false } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'esp32-domain-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const visual = { objectId: 'home', candidateId: 'candidate-a', stage, reviews: {} };
  const work = { workItemId: 'work-a', projectId: 'project-a', stack: 'esp32', workItemType: layer ? 'DISPLAY_LAYER' : 'PAGE', stageId: 'scene-production', visual };
  if (layer) Object.assign(visual, { hostId: 'host-a', layerType: 'modal' });
  const referenceTarget = write(repo, 'target.bin', '合成目标');
  const board = { chip: 'ESP32-S3', board: 'fixture', screen: { width: 320, height: 240, colorFormat: 'RGB565' }, sdk: { name: 'ESP-IDF', version: '5.x' }, gui: { name: 'LVGL', version: '9.x' } };
  const boardProfileRef = write(repo, 'board.json', board);
  const host = layer ? { hostId: visual.hostId, layerType: visual.layerType } : {};
  visual.reviews.V2 = write(repo, 'review-V2.json', { referenceTarget, boardProfileRef, ...host });
  visual.reviews.LAYOUTDecomposition = write(repo, 'review-LAYOUTDecomposition.json', { referenceTarget, ...host });
  const doc = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, workItemType: work.workItemType, visualStageModel: 'module-four-phase-v1', visualStage: stage, objectId: visual.objectId, candidateId: visual.candidateId, referenceTarget, boardProfileRef, ...host };
  write(repo, 'ui.c', '合成布局源码');
  doc.layoutSourceRef = write(repo, 'snapshots/ui-before.c', '合成布局源码');
  const registrationRef = write(repo, 'asset-registration.c', '合成资源注册');
  const textAppearance = { sourceRef: referenceTarget, stateId: 'default', fontFamily: 'Noto Sans', fontSize: 18, textFill: '#224466FF', textOpacity: 0.8 };
  const nodes = [{ id: 'screen', parentId: null, x: 0, y: 0, width: 320, height: 240, positioning: 'relative', references: ['viewport'], textAppearance: null }];
  if (layer) nodes.push({ id: visual.objectId, parentId: 'screen', x: 8, y: 8, width: 200, height: 120, positioning: 'absolute', references: ['screen'], floatingKind: 'popup', textAppearance: null });
  nodes.push({ id: 'title', parentId: layer ? visual.objectId : 'screen', x: 8, y: 8, width: 100, height: 20, positioning: 'relative', references: [layer ? visual.objectId : 'screen'], textAppearance });
  const layout = { schemaVersion: '1.0', objectId: visual.objectId, boardProfileRef, screen: { width: 320, height: 240 }, sourcePath: 'ui.c', decompositionRef: visual.reviews.LAYOUTDecomposition, rootId: 'screen', nodes };
  doc.layoutSpecRef = write(repo, 'layout.json', layout);
  visual.reviews.LAYOUTLayout = write(repo, 'review-LAYOUTLayout.json', { referenceTarget, layoutSpecRef: doc.layoutSpecRef, ...host });
  const resource = write(repo, 'resource.bin', '合成资源');
  const assets = { schemaVersion: '1.0', objectId: visual.objectId, boardProfileRef, layoutSpecRef: doc.layoutSpecRef, budgetFlashBytes: 100, items: [{ id: 'icon', sourceRef: resource, generatedRef: resource, registrationRef, flashBytes: 10 }] };
  doc.assetManifestRef = write(repo, 'assets.json', assets);
  visual.reviews.ASSETS = write(repo, 'review-ASSETS.json', { referenceTarget, assetManifestRef: doc.assetManifestRef, ...host });
  const evidence = write(repo, 'run.log', '合成运行、交互与资源证据');
  const build = { schemaVersion: '1.0', sourceRevision: 'fixture-commit', boardProfileRef, layoutSpecRef: doc.layoutSpecRef, layoutSourceRef: doc.layoutSourceRef, assetManifestRef: doc.assetManifestRef, binaryRef: write(repo, 'app.bin', '合成构建产物'), buildLogRef: write(repo, 'build.log', '合成构建输出') };
  const runtime = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: visual.objectId, candidateId: visual.candidateId, boardProfileRef, layoutSpecRef: doc.layoutSpecRef, layoutSourceRef: doc.layoutSourceRef, assetManifestRef: doc.assetManifestRef, buildIdentityRef: write(repo, 'build.json', build), environment: 'host-simulator', runEvidenceRef: evidence, interactionEvidenceRef: evidence, performanceEvidenceRef: evidence, ...host };
  const textReadback = { schemaVersion: '1.0', source: 'esp32-native', runId: 'synthetic-runtime', buildIdentityRef: runtime.buildIdentityRef, runEvidenceRef: evidence,
    entries: [{ targetPath: doc.layoutSpecRef.path, targetSha256: doc.layoutSpecRef.sha256, nodeId: 'title', runtimeNodeId: 'home.title', ...textAppearance,
      actualContent: '合成文字', visible: true,
      propertySources: Object.fromEntries(['fontFamily', 'fontSize', 'textFill', 'textOpacity', 'actualContent', 'visible'].map((name) => [name, { componentType: 'lv_label', propertyPath: name }])) }] };
  runtime.textReadbackRef = write(repo, 'text-readback.json', textReadback);
  const v4Text = { ...textReadback, visualStage: 'ASSETS', workItemId: work.workItemId, candidateId: visual.candidateId, runId: 'synthetic-v4', formalIntegration: formalIntegrationFixture(repo, 'ui.c') };
  work.assetReviewRef = write(repo, 'v4-asset-review.json', { schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack,
    visualStage: 'ASSETS', candidateId: visual.candidateId, assets: [{ assetId: 'ui', assetType: 'native-component', output: 'ui.c' }], textRestorationRef: write(repo, 'v4-text.json', v4Text) });
  if (layer) runtime.interactions = ['open', 'close', 'focus-restore'].map((action) => ({ action, status: 'PASS', evidenceRef: evidence }));
  /** 同步上下文、V3 用户确认与外层证据，模拟绑定后的最终输入。 */
  function save() {
    doc.runtimeContextRef = write(repo, 'runtime.json', runtime);
    visual.reviews.V3 = write(repo, 'review-V3.json', { referenceTarget, runtimeContextRef: doc.runtimeContextRef, ...host });
    visual.domainEvidenceRef = write(repo, 'domain.json', doc);
  }
  save();
  return { repo, work, doc, board, layout, assets, runtime, textReadback, v4Text, build, host, referenceTarget, save };
}

test('ESP32 ASSETS 文字试装必须覆盖实际文字和可见性', (t) => {
  const f = fixture(t, { stage: 'ASSETS' });
  const originalRef = f.work.assetReviewRef;
  delete f.work.assetReviewRef;
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'ASSETS'), /资源评审.*缺少/);
  f.work.assetReviewRef = originalRef;
  /** 固定本次试装报告和对应资源评审。 */
  function check() {
    const review = JSON.parse(readFileSync(join(f.repo, f.work.assetReviewRef.path), 'utf8'));
    review.textRestorationRef = write(f.repo, 'v4-text-change.json', f.v4Text);
    f.work.assetReviewRef = write(f.repo, 'v4-asset-review-change.json', review);
    return validateSingleDomainTarget(f.repo, f.work, 'ASSETS');
  }
  assert.equal(check(), true);
  f.v4Text.visualStage = 'V3';
  assert.throws(check, /文字试装读数未绑定/);
  f.v4Text.visualStage = 'ASSETS';
  const item = f.v4Text.entries[0];
  item.actualContent = '';
  assert.throws(check, /actualContent.*为空/);
  item.actualContent = '合成文字';
  item.visible = false;
  assert.throws(check, /visible.*true/);
  item.visible = true;
  f.v4Text.entries.shift();
  assert.throws(check, /文字.*缺少/);
});

test('ESP32 页面可分别校验 V2 至 V3 阶段材料', (t) => {
  for (const stage of ['V2', 'LAYOUT', 'ASSETS', 'V3']) {
    const f = fixture(t, { stage });
    assert.equal(validateSingleDomainTarget(f.repo, f.work, stage), true);
  }
});

test('ESP32 要求冻结文字目标并核对同次运行的颜色与透明度', (t) => {
  const v3 = fixture(t, { stage: 'LAYOUT' });
  delete v3.layout.nodes[1].textAppearance.textOpacity;
  v3.doc.layoutSpecRef = write(v3.repo, 'layout.json', v3.layout);
  v3.save();
  assert.throws(() => validateSingleDomainTarget(v3.repo, v3.work, 'LAYOUT'), /布局文字 title.*缺少有效的文字透明度/);
  const runtimeCase = fixture(t);
  runtimeCase.textReadback.entries[0].textOpacity = 0.4;
  runtimeCase.runtime.textReadbackRef = write(runtimeCase.repo, 'text-readback.json', runtimeCase.textReadback);
  runtimeCase.save();
  assert.throws(() => validateSingleDomainTarget(runtimeCase.repo, runtimeCase.work, 'V3'), /实际读数.*文字透明度.*不一致/);
  runtimeCase.textReadback.entries[0].textOpacity = 0.8;
  delete runtimeCase.textReadback.entries[0].textFill;
  runtimeCase.runtime.textReadbackRef = write(runtimeCase.repo, 'text-readback.json', runtimeCase.textReadback);
  runtimeCase.save();
  assert.throws(() => validateSingleDomainTarget(runtimeCase.repo, runtimeCase.work, 'V3'), /实际读数.*缺少完整的字体颜色/);
});

test('ESP32 V3 拒绝文字组件未显示或内容为空', (t) => {
  const f = fixture(t);
  /** 固定当前读数并调用正式阶段入口。 */
  function check() {
    f.runtime.textReadbackRef = write(f.repo, 'text-presence.json', f.textReadback);
    f.save();
    return validateSingleDomainTarget(f.repo, f.work, 'V3');
  }
  assert.equal(check(), true);
  // V3 需重新采集正式组合，不能沿用 ASSETS 的文字运行批次。
  f.textReadback.runId = f.v4Text.runId;
  assert.throws(check, /绑定当前构建和运行/);
  f.textReadback.runId = 'synthetic-runtime';
  f.textReadback.visualStage = 'ASSETS';
  assert.throws(check, /绑定当前构建和运行/);
  delete f.textReadback.visualStage;
  const entry = f.textReadback.entries[0];
  entry.actualContent = '';
  assert.throws(check, /actualContent.*为空/);
  entry.actualContent = '合成文字';
  entry.visible = false;
  assert.throws(check, /visible.*true/);
  entry.visible = true;
  const originalOpacity = entry.textOpacity;
  entry.textOpacity = 0;
  assert.throws(check, /整体文字透明度为 0/);
  entry.textOpacity = originalOpacity;
  delete entry.propertySources.actualContent;
  assert.throws(check, /actualContent.*回读来源/);
  entry.propertySources.actualContent = { componentType: 'lv_label', propertyPath: 'text' };
  f.textReadback.entries.shift();
  assert.throws(check, /文字.*缺少/);
});

test('ESP32 样式绑定当前目标、状态和字体实际读数', (t) => {
  const v3 = fixture(t, { stage: 'LAYOUT' });
  delete v3.layout.nodes[1].textAppearance.fontSize;
  v3.doc.layoutSpecRef = write(v3.repo, 'layout-missing-size.json', v3.layout);
  v3.save();
  assert.throws(() => validateSingleDomainTarget(v3.repo, v3.work, 'LAYOUT'), /title.*fontSize.*缺失/);
  const f = fixture(t);
  /** 每次变更后固定当前读数供公共阶段门读取。 */
  function check() {
    f.runtime.textReadbackRef = write(f.repo, 'changed-text.json', f.textReadback);
    f.save();
    return validateSingleDomainTarget(f.repo, f.work, 'V3');
  }
  assert.equal(check(), true);
  f.textReadback.entries[0].fontSize = 14;
  assert.throws(check, /title.*fontSize.*不一致/);
  f.textReadback.entries[0].fontSize = 18;
  delete f.textReadback.entries[0].propertySources.fontFamily;
  assert.throws(check, /title.*fontFamily.*回读来源/);
  f.textReadback.entries[0].propertySources.fontFamily = { componentType: 'lv_label', propertyPath: 'font' };
  f.textReadback.entries[0].targetSha256 = '0'.repeat(64);
  assert.throws(check, /title.*实际读数/);
  f.textReadback.entries[0].targetSha256 = f.doc.layoutSpecRef.sha256;
  f.textReadback.runEvidenceRef = write(f.repo, 'old-run.log', '历史运行');
  assert.throws(check, /绑定当前构建和运行/);
});

test('ESP32 LAYOUT 可交接真实待确认项，V3 保持未完成', (t) => {
  const v3 = fixture(t, { stage: 'LAYOUT' });
  const target = v3.layout.nodes.find((node) => node.id === 'title').textAppearance;
  delete target.fontFamily;
  target.pending = { fontFamily: '仅有位图，字形需人工确认', shadow: '位图无法识别阴影参数' };
  v3.doc.layoutSpecRef = write(v3.repo, 'layout-pending.json', v3.layout);
  v3.work.visual.reviews.LAYOUTLayout = write(v3.repo, 'review-v3-pending.json', { ...v3.host, layoutSpecRef: v3.doc.layoutSpecRef });
  v3.save();
  assert.equal(validateSingleDomainTarget(v3.repo, v3.work, 'LAYOUT'), true);
  const runtimeCase = fixture(t);
  const current = runtimeCase.layout.nodes.find((node) => node.id === 'title').textAppearance;
  delete current.fontFamily;
  current.pending = { fontFamily: '仅有位图，字形需人工确认' };
  runtimeCase.doc.layoutSpecRef = write(runtimeCase.repo, 'layout-pending.json', runtimeCase.layout);
  runtimeCase.save();
  assert.throws(() => validateSingleDomainTarget(runtimeCase.repo, runtimeCase.work, 'V3'), /title.*fontFamily.*待人工确认.*字形/);
});

test('ESP32 运行门验证九宫源帧、倍率与最小显示框', async (t) => {
  const f = fixture(t);
  const imageRef = write(f.repo, 'panel.png', syntheticDesignPng('panel', 16, 12));
  const slice = { implementation: 'project-gui', sourcePath: imageRef.path, sourceSize: { width: 16, height: 12 }, border: { left: 4, right: 5, top: 3, bottom: 4 }, minimumSize: { width: 20, height: 16 } };
  f.layout.nodes.find((node) => node.id === 'title').nineSlice = slice;
  f.doc.layoutSpecRef = write(f.repo, 'layout-slice.json', f.layout);
  f.work.visual.reviews.LAYOUTLayout = write(f.repo, 'review-v3-slice.json', { ...f.host, layoutSpecRef: f.doc.layoutSpecRef });
  f.assets.layoutSpecRef = f.doc.layoutSpecRef; f.assets.items[0].sourceRef = imageRef;
  f.doc.assetManifestRef = write(f.repo, 'assets-slice.json', f.assets);
  f.work.visual.reviews.ASSETS = write(f.repo, 'review-v4-slice.json', { ...f.host, assetManifestRef: f.doc.assetManifestRef });
  Object.assign(f.build, { layoutSpecRef: f.doc.layoutSpecRef, assetManifestRef: f.doc.assetManifestRef });
  Object.assign(f.runtime, { layoutSpecRef: f.doc.layoutSpecRef, assetManifestRef: f.doc.assetManifestRef, buildIdentityRef: write(f.repo, 'build-slice.json', f.build) });
  f.textReadback.buildIdentityRef = f.runtime.buildIdentityRef;
  f.textReadback.entries[0].targetPath = f.doc.layoutSpecRef.path;
  f.textReadback.entries[0].targetSha256 = f.doc.layoutSpecRef.sha256;
  f.v4Text.entries[0].targetPath = f.doc.layoutSpecRef.path;
  f.v4Text.entries[0].targetSha256 = f.doc.layoutSpecRef.sha256;
  const trialReview = JSON.parse(readFileSync(join(f.repo, f.work.assetReviewRef.path), 'utf8'));
  trialReview.textRestorationRef = write(f.repo, 'v4-text-slice.json', f.v4Text);
  f.work.assetReviewRef = write(f.repo, 'v4-asset-review-slice.json', trialReview);
  f.runtime.textReadbackRef = write(f.repo, 'text-slice.json', f.textReadback);
  const sample = { nodeId: 'title', conditionId: 'minimum', runtimeNodeId: 'screen.panel', sourcePath: imageRef.path, sourceSize: slice.sourceSize, border: slice.border,
    displaySize: slice.minimumSize, scale: 1, transformScaleX: 1, transformScaleY: 1 };
  f.runtime.nineSliceMeasurements = [sample];
  /** 使用真实文件摘要替身校验设备领域入口，测试不会启动设备。 */
  const identity = (_repo, ref) => {
    const data = readFileSync(join(f.repo, ref.path));
    assert.equal(createHash('sha256').update(data).digest('hex'), ref.sha256);
    return ref.path;
  };
  async function run() {
    f.doc.runtimeContextRef = write(f.repo, 'runtime-slice.json', f.runtime);
    f.work.visual.reviews.V3 = write(f.repo, 'review-runtime-slice.json', { runtimeContextRef: f.doc.runtimeContextRef });
    return validateEsp32(f.repo, f.work, 'V3', f.doc, identity);
  }
  await assert.doesNotReject(run);
  sample.scale = 1.000000001; await assert.rejects(run, /倍率.*严格/);
  sample.scale = 1; sample.displaySize = { width: 20, height: 7 }; await assert.rejects(run, /中心/);
  sample.displaySize = { width: 20, height: 17 }; await assert.rejects(run, /最小显示框/);
  slice.sourceSize = { width: 24, height: 12 }; f.doc.layoutSpecRef = write(f.repo, 'layout-slice-large.json', f.layout);
  await assert.rejects(() => validateEsp32(f.repo, f.work, 'LAYOUT', f.doc, identity), /不得大于显示框/);
});

test('ESP32 按像素网格包络 Figma 直线，V2 源几何与 LAYOUT 原生容器保持可追溯', async (t) => {
  const f = fixture(t, { stage: 'LAYOUT' });
  f.work.visual.designRoute = 'figma-app';
  f.board.inputMethods = ['touch']; f.board.fonts = ['Noto Sans']; f.board.resourceBudget = { flashBytes: 1024, ramBytes: 512 };
  f.doc.boardProfileRef = write(f.repo, 'line/board.json', f.board);
  f.layout.boardProfileRef = f.doc.boardProfileRef;
  f.doc.referenceTarget = write(f.repo, 'line/target.png', syntheticDesignPng('esp32-line'));
  f.work.visual.reviews.V2 = write(f.repo, 'line/review-v2.json', { referenceTarget: f.doc.referenceTarget, boardProfileRef: f.doc.boardProfileRef });
  attachFigmaAppFixture(f.repo, f.work, f.doc, { designOnly: true, nativeLayout: { nodes: f.layout.nodes } });
  const { bounds } = attachFigmaLineFixture(f.repo, f.work, f.doc, f.layout);
  f.save();
  // 源线宽仍为 1，整数容器向外覆盖 149.5–150.5；偏移由真实源点推导。
  assert.deepEqual(bounds, { x: 120, y: 149, width: 100, height: 2, origin: { x: 0, y: 1 } });
  assert.doesNotThrow(() => validateFigmaAppStage(f.repo, f.work, 'V2', f.doc));
  assert.equal(validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), true);
  const handoff = JSON.parse(readFileSync(join(f.repo, f.doc.figmaHandoffRef.path), 'utf8'));
  const mapping = handoff.mappings.find((item) => item.designItemId === 'separator');
  assert.equal(mapping.nativeStyle.designFacts.normalized.border.width.value, 1);
  assert.equal(mapping.nativeStyle.designFacts.raw.other.rotation, 0);
  mapping.nativeStyle.designFacts.raw.other.rotation = 90;
  f.doc.figmaHandoffRef = write(f.repo, 'line/wrong-style.json', handoff);
  f.work.visual.domainEvidenceRef = write(f.repo, 'line/wrong-domain.json', f.doc);
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /字体、颜色或形态/);
  f.layout.nodes.find((node) => node.id === 'title').height = 0;
  f.doc.layoutSpecRef = write(f.repo, 'line/invalid-text-layout.json', f.layout);
  const identity = (_repo, ref) => {
    const bytes = readFileSync(join(f.repo, ref.path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
    return ref.path;
  };
  await assert.rejects(() => validateEsp32(f.repo, f.work, 'LAYOUT', f.doc, identity), /布局节点 height 无效/);
});

test('ESP32 可选 Figma 路线复用已选设计，仍核对实际屏幕与资源预算', async (t) => {
  for (const layer of [false, true]) {
    const f = fixture(t, { stage: 'LAYOUT', layer });
    f.work.visual.designRoute = 'figma-app';
    f.doc.figmaDesignRef = write(f.repo, 'figma-design.json', { nodeId: '1:2' });
    f.layout.figmaDesignRef = f.doc.figmaDesignRef;
    delete f.layout.decompositionRef;
    const sourceRef = f.doc.layoutSourceRef;
    delete f.layout.sourcePath;
    delete f.doc.layoutSourceRef;
    delete f.work.visual.reviews.LAYOUTDecomposition;
    delete f.work.visual.reviews.LAYOUTLayout;
    f.doc.layoutSpecRef = write(f.repo, 'figma-layout.json', f.layout);
    /** 本地身份替身只验证领域适配，设备操作与视觉通过均未执行。 */
    const identity = (_repo, ref) => {
      const bytes = readFileSync(join(f.repo, ref.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
      return ref.path;
    };
    await assert.doesNotReject(() => validateEsp32(f.repo, f.work, 'LAYOUT', f.doc, identity));
    f.layout.screen.width = 319;
    f.doc.layoutSpecRef = write(f.repo, 'figma-layout-wrong-screen.json', f.layout);
    await assert.rejects(() => validateEsp32(f.repo, f.work, 'LAYOUT', f.doc, identity), /分辨率/);
    f.layout.screen.width = 320;
    f.layout.sourcePath = 'ui.c';
    f.doc.layoutSourceRef = sourceRef;
    f.doc.layoutSpecRef = write(f.repo, 'figma-layout-ok.json', f.layout);
    f.assets.layoutSpecRef = f.doc.layoutSpecRef;
    f.assets.items[0].flashBytes = 101;
    f.doc.assetManifestRef = write(f.repo, 'figma-assets-over-budget.json', f.assets);
    await assert.rejects(() => validateEsp32(f.repo, f.work, 'ASSETS', f.doc, identity), /超出 Flash 预算/);
  }
});

test('ESP32 拒绝错对象、设备尺寸、失效布局源与拆解来源', (t) => {
  const f = fixture(t, { stage: 'LAYOUT' });
  f.layout.objectId = 'other'; f.doc.layoutSpecRef = write(f.repo, 'layout.json', f.layout); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /当前对象/);
  f.layout.objectId = 'home'; f.layout.screen.width = 319; f.doc.layoutSpecRef = write(f.repo, 'layout.json', f.layout); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /分辨率/);
  f.layout.screen.width = 320; f.layout.nodes[1].parentId = 'title'; f.doc.layoutSpecRef = write(f.repo, 'layout.json', f.layout); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /父子关系/);
  f.layout.nodes[1].parentId = 'screen'; f.doc.layoutSpecRef = write(f.repo, 'layout.json', f.layout); f.save();
  write(f.repo, 'snapshots/ui-before.c', '快照被更改');
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /正式布局源快照.*内容/);
  f.doc.layoutSourceRef = write(f.repo, 'snapshots/ui-before.c', '快照被更改'); f.layout.decompositionRef = write(f.repo, 'unrelated.json', { other: true }); f.doc.layoutSpecRef = write(f.repo, 'layout.json', f.layout); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /拆解确认.*当前文件/);
});

test('ESP32 资源必须绑定真实文件与预算，允许说明无外部资产', (t) => {
  const f = fixture(t, { stage: 'ASSETS' });
  f.assets.items[0].flashBytes = 101; f.doc.assetManifestRef = write(f.repo, 'assets.json', f.assets); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'ASSETS'), /超出 Flash 预算/);
  f.assets.items = []; f.doc.assetManifestRef = write(f.repo, 'assets.json', f.assets); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'ASSETS'), /无外部资源原因/);
  f.assets.nativeOnlyReason = '仅使用内建控件'; f.doc.assetManifestRef = write(f.repo, 'assets.json', f.assets); f.save();
  f.work.visual.reviews.ASSETS = write(f.repo, 'review-ASSETS.json', { referenceTarget: f.referenceTarget, assetManifestRef: f.doc.assetManifestRef });
  assert.equal(validateSingleDomainTarget(f.repo, f.work, 'ASSETS'), true);
});

test('ESP32 V3 缺少运行材料或用户对上下文的确认时不得通过', (t) => {
  const f = fixture(t);
  f.runtime.performanceEvidenceRef = write(f.repo, 'performance.log', '合成资源结果'); f.save();
  write(f.repo, 'performance.log', '已变更');
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /performanceEvidenceRef.*内容/);
  f.runtime.performanceEvidenceRef = write(f.repo, 'performance.log', '已变更'); f.save();
  f.work.visual.reviews.V3 = write(f.repo, 'review-V3.json', { runtimeContextRef: write(f.repo, 'other.json', { other: true }) });
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /V3 用户确认运行上下文.*当前文件/);
});

test('ESP32 显示层须绑定宿主，并记录实际交互或不适用理由', (t) => {
  const f = fixture(t, { layer: true });
  assert.equal(validateSingleDomainTarget(f.repo, f.work, 'V3'), true);
  f.runtime.hostId = 'other'; f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /宿主/);
  f.runtime.hostId = 'host-a'; f.runtime.interactions[2] = { action: 'focus-restore', status: 'NOT_APPLICABLE', reason: '设备无焦点导航' }; f.save();
  assert.equal(validateSingleDomainTarget(f.repo, f.work, 'V3'), true);
  f.runtime.interactions[2].reason = ''; f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /不适用原因/);
  f.runtime.interactions[2].reason = '设备无焦点导航'; f.save();
  f.work.visual.reviews.LAYOUTLayout = write(f.repo, 'other-review.json', { hostId: 'other', layerType: 'modal', layoutSpecRef: f.doc.layoutSpecRef });
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /显示层确认.*宿主/);
});

test('ESP32 已确认设备、布局和资源不可整体换新后沿用旧用户确认', (t) => {
  const board = fixture(t, { stage: 'V2' });
  const changedBoard = structuredClone(board.board);
  changedBoard.screen.width = 240;
  board.doc.boardProfileRef = write(board.repo, 'new-board.json', changedBoard); board.save();
  assert.throws(() => validateSingleDomainTarget(board.repo, board.work, 'V2'), /V2 确认 boardProfileRef.*当前文件/);

  const layout = fixture(t, { stage: 'LAYOUT' });
  const changedLayout = structuredClone(layout.layout);
  changedLayout.nodes[1].width = 120;
  write(layout.repo, 'new-ui.c', '替换后的正式源码'); changedLayout.sourcePath = 'new-ui.c';
  layout.doc.layoutSpecRef = write(layout.repo, 'new-layout.json', changedLayout); layout.save();
  assert.throws(() => validateSingleDomainTarget(layout.repo, layout.work, 'LAYOUT'), /LAYOUTLayout 确认 layoutSpecRef.*当前文件/);

  const assets = fixture(t, { stage: 'ASSETS' });
  const changedAssets = structuredClone(assets.assets);
  changedAssets.items[0].flashBytes = 20;
  changedAssets.items[0].generatedRef = write(assets.repo, 'new-resource.bin', '替换后的资源');
  assets.doc.assetManifestRef = write(assets.repo, 'new-assets.json', changedAssets); assets.save();
  assert.throws(() => validateSingleDomainTarget(assets.repo, assets.work, 'ASSETS'), /ASSETS 确认 assetManifestRef.*当前文件/);
});

test('ESP32 相对布局限制普通页面及显示层内部定位', (t) => {
  const page = fixture(t, { stage: 'LAYOUT' });
  page.layout.nodes[1].positioning = 'absolute'; page.doc.layoutSpecRef = write(page.repo, 'layout-invalid-absolute.json', page.layout); page.save();
  assert.throws(() => validateSingleDomainTarget(page.repo, page.work, 'LAYOUT'), /普通 UI 必须相对布局/);
  page.layout.nodes[1].floatingKind = 'popup'; page.doc.layoutSpecRef = write(page.repo, 'layout-invalid-body.json', page.layout); page.save();
  assert.throws(() => validateSingleDomainTarget(page.repo, page.work, 'LAYOUT'), /PAGE 不能声明浮层本体/);
  delete page.layout.nodes[1].floatingKind; page.layout.nodes[1].positioning = 'relative'; page.layout.nodes[1].references = ['invented-root']; page.doc.layoutSpecRef = write(page.repo, 'layout-invalid-reference.json', page.layout); page.save();
  assert.throws(() => validateSingleDomainTarget(page.repo, page.work, 'LAYOUT'), /定位参照不存在/);

  const layer = fixture(t, { stage: 'LAYOUT', layer: true });
  layer.layout.nodes[2].references = ['viewport']; layer.doc.layoutSpecRef = write(layer.repo, 'layout-invalid-escape.json', layer.layout); layer.save();
  assert.throws(() => validateSingleDomainTarget(layer.repo, layer.work, 'LAYOUT'), /浮层内部定位参照.*逃出/);
  layer.layout.nodes[2].references = ['home']; layer.layout.nodes[1].floatingKind = 'toast'; layer.doc.layoutSpecRef = write(layer.repo, 'layout-invalid-kind.json', layer.layout); layer.save();
  assert.throws(() => validateSingleDomainTarget(layer.repo, layer.work, 'LAYOUT'), /唯一浮层本体/);
});

test('ESP32 运行证据须绑定当前材料构建身份及未篡改构建产物', (t) => {
  const f = fixture(t);
  f.build.sourceRevision = ''; f.runtime.buildIdentityRef = write(f.repo, 'build-invalid.json', f.build); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /构建源码版本/);
  f.build.sourceRevision = 'fixture-commit'; f.build.layoutSpecRef = write(f.repo, 'other-layout.json', { other: true }); f.runtime.buildIdentityRef = write(f.repo, 'build-stale.json', f.build); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /构建身份 layoutSpecRef.*当前文件/);
  f.build.layoutSpecRef = f.doc.layoutSpecRef; f.runtime.buildIdentityRef = write(f.repo, 'build-valid.json', f.build); f.save();
  write(f.repo, 'app.bin', '替换后的构建产物');
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /构建 binaryRef.*内容/);
});

test('仅变更实现时保留旧源码快照和布局确认，历史及当前工作项均可复验', (t) => {
  const f = fixture(t);
  const historical = structuredClone(f.work);
  const originalLayoutRef = structuredClone(f.doc.layoutSpecRef);
  const originalReviewRef = structuredClone(f.work.visual.reviews.LAYOUTLayout);
  write(f.repo, 'ui.c', '只修改事件逻辑后的正式源码');
  const nextSource = write(f.repo, 'snapshots/ui-after.c', '只修改事件逻辑后的正式源码');
  assert.equal(validateSingleDomainTarget(f.repo, historical, 'V3'), true, '旧工作项应继续引用自己的源码快照');

  const doc = { ...f.doc, layoutSourceRef: nextSource };
  const work = structuredClone(f.work);
  const v3 = { ...doc, visualStage: 'LAYOUT' };
  work.visual.domainEvidenceRef = write(f.repo, 'new-domain-v3.json', v3);
  assert.equal(validateSingleDomainTarget(f.repo, work, 'LAYOUT'), true);
  assert.deepEqual(doc.layoutSpecRef, originalLayoutRef);
  assert.deepEqual(work.visual.reviews.LAYOUTLayout, originalReviewRef);

  const build = { ...f.build, layoutSourceRef: nextSource, sourceRevision: 'fixture-next' };
  const runtime = { ...f.runtime, layoutSourceRef: nextSource, buildIdentityRef: write(f.repo, 'new-build.json', build) };
  runtime.textReadbackRef = write(f.repo, 'new-text-readback.json', { ...f.textReadback, buildIdentityRef: runtime.buildIdentityRef });
  doc.runtimeContextRef = write(f.repo, 'new-runtime.json', runtime);
  work.visual.reviews.V3 = write(f.repo, 'new-review-V3.json', { referenceTarget: f.referenceTarget, runtimeContextRef: doc.runtimeContextRef });
  work.visual.domainEvidenceRef = write(f.repo, 'new-domain-runtime.json', doc);
  assert.equal(validateSingleDomainTarget(f.repo, work, 'V3'), true);
  assert.equal(validateSingleDomainTarget(f.repo, historical, 'V3'), true, '新工作项不能覆盖历史证据');

  const stale = { ...build, layoutSourceRef: f.doc.layoutSourceRef };
  runtime.buildIdentityRef = write(f.repo, 'stale-build.json', stale);
  doc.runtimeContextRef = write(f.repo, 'stale-runtime.json', runtime);
  work.visual.reviews.V3 = write(f.repo, 'stale-review-V3.json', { referenceTarget: f.referenceTarget, runtimeContextRef: doc.runtimeContextRef });
  work.visual.domainEvidenceRef = write(f.repo, 'stale-domain-runtime.json', doc);
  assert.throws(() => validateSingleDomainTarget(f.repo, work, 'V3'), /构建身份 layoutSourceRef.*当前文件/);
});

test('ESP32 正式源与快照应分别存在，布局几何和正式源位置变化仍需新确认', (t) => {
  const f = fixture(t, { stage: 'LAYOUT' });
  f.doc.layoutSourceRef = write(f.repo, 'ui.c', '可变正式源码'); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /快照不能指向可变/);
  f.doc.layoutSourceRef = write(f.repo, 'snapshots/next.c', '可变正式源码');
  const altered = structuredClone(f.layout);
  altered.nodes[1].width += 1;
  f.doc.layoutSpecRef = write(f.repo, 'altered-layout.json', altered); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /LAYOUTLayout 确认 layoutSpecRef.*当前文件/);
  altered.nodes[1].width -= 1; altered.sourcePath = 'elsewhere.c';
  write(f.repo, 'elsewhere.c', '可变正式源码');
  f.doc.layoutSpecRef = write(f.repo, 'moved-layout.json', altered); f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'LAYOUT'), /LAYOUTLayout 确认 layoutSpecRef.*当前文件/);
});

test('人工确认 schema 允许三个有摘要的 ESP32 文件引用并拒绝缺失摘要', () => {
  const schema = JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/schemas/human-review.schema.json', import.meta.url), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  const ref = { path: 'evidence.json', sha256: 'a'.repeat(64) };
  const review = { schemaVersion: '1.0', objectId: 'home', stage: 'V3', purpose: 'runtime-acceptance', decision: 'APPROVED', userMessageRef: '用户消息', boardProfileRef: ref, layoutSpecRef: ref, assetManifestRef: ref };
  assert.equal(validate(review), true, JSON.stringify(validate.errors));
  for (const key of ['boardProfileRef', 'layoutSpecRef', 'assetManifestRef']) {
    assert.equal(validate({ ...review, [key]: { path: 'evidence.json' } }), false, `${key} 必须包含摘要`);
  }
});

test('设备运行结果须引用当前设备动作的精确授权', (t) => {
  const f = fixture(t);
  f.runtime.environment = 'device'; f.runtime.deviceTarget = 'board-a'; f.runtime.approvalUserMessageRef = '用户消息'; f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /明确 device 授权/);
  f.work.action = { actionId: 'test-device', effects: ['device'], target: 'board-a', approval: { workItemId: f.work.workItemId, stack: 'esp32', stageId: f.work.stageId, actionId: 'test-device', effects: ['device'], target: 'board-a', userMessageRef: '用户消息' } };
  assert.equal(validateSingleDomainTarget(f.repo, f.work, 'V3'), true);
  f.runtime.deviceTarget = 'board-b'; f.save();
  assert.throws(() => validateSingleDomainTarget(f.repo, f.work, 'V3'), /明确 device 授权/);
});
