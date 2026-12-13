import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import YAML from '../skills/app-skill-runtime/yaml.mjs';
import { validateDisplayLayerPlanning } from '../skills/app-domain-toolkit/scripts/visual/display-layer-planning-contract.mjs';
import { requiresVisualFileGate } from '../skills/app-domain-toolkit/scripts/visual/visual-file-gate.mjs';
import { earliestVisualReturnStage } from '../skills/app-domain-toolkit/scripts/visual/visual-human-review-contract.mjs';

test('资源和运行文件门只在统一 V4、V5 启用', () => {
  const manifest = { effect_image_reconstruction: { applicability: 'effect-image' } };
  assert.equal(requiresVisualFileGate(manifest, 'V3'), false);
  assert.equal(requiresVisualFileGate(manifest, 'V4'), true);
  assert.equal(requiresVisualFileGate(manifest, 'V5'), true);
});

test('显示层只在 V5 要求打开到恢复的运行轨迹', () => {
  const sceneMaster = { scene_id: 'scene', state_id: 'default', origin: 'provided', viewport: { width: 100, height: 100 }, persistent_layer_ids: [] };
  const layer = { layer_id: 'dialog', type: 'modal', host_scene_id: 'scene', persistence: 'transient', states: [{ state_id: 'open', required: false }], in_scene_master: false, trigger: 'open', dismiss: 'close', input_blocking: 'block', z_order: 1, backdrop: 'shade', focus_restore: 'restore', responsive: 'reflow', relations: { mutually_exclusive_layer_ids: [], coexists_with_layer_ids: [] } };
  const planning = { version: '1.0', scene_master: sceneMaster, inventory: [layer] };
  const target = { sceneId: 'scene', stateId: 'default', viewport: sceneMaster.viewport };
  assert(!validateDisplayLayerPlanning(planning, target, { stage: 'V4' }).some((error) => error.includes('runtime_replay')));
  assert(validateDisplayLayerPlanning(planning, target, { stage: 'V5' }).some((error) => error.includes('runtime_replay')));
});

test('视觉错误回退使用统一阶段', () => {
  assert.equal(earliestVisualReturnStage('V3'), 'V2/PROPOSAL');
  assert.equal(earliestVisualReturnStage('V4'), 'V3/V4');
});

test('三栈项目模板先验证功能并声明完整 V1–V5', async () => {
  // 模板归属按实际发布目录选择，原生模式名称不决定文件路径。
  for (const owner of ['cocos-game-orchestrator', 'phaser4-game-orchestrator', 'app-stack-threejs']) {
    const templates = await import(`../skills/${owner}/scripts/project_doc_templates.mjs`);
    const design = templates.CORE_TEMPLATES['visual-design.md'];
    const tdd = templates.CORE_TEMPLATES['TDD.md'];
    const assets = templates.OPTIONAL_TEMPLATES.assets['asset-license-register.md'];
    // 世界场景按空间风险选用灰模，不给纯界面增加空间确认要求。
    assert.match(design, /3D 世界默认直接制作正式场景，按空间风险选用灰模，2D／UI 原型按需；世界场景先完成整体空间人工确认，纯 UI 沿原流程/);
    assert.match(tdd, /低风险直接制作正式场景，中风险验证关键组件或使用局部灰模，高风险使用分区或完整灰模并在引擎中运行/);
    assert.match(tdd, /世界场景在整体空间人工确认后进入正式生产，纯 UI 沿原流程/);
    assert.doesNotMatch(design, /UI 原型按需）→ 本批整体空间人工确认/);
    assert.doesNotMatch(tdd, /不得注册正式入口或实现正式场景功能/);
    assert.match(assets, /V1→V2→V3→V4→V5/);
    const manifest = JSON.parse(templates.OPTIONAL_TEMPLATES.assets['visual-assets.json']);
    assert.deepEqual(Object.keys(manifest.visualStageEvidenceRefs).sort(), ['V3', 'V4', 'V5']);
  }
});

test('Unity 正式场景报告允许直接制作，已使用的灰模仍需通过验证', () => {
  const root = new URL('../skills/unity-development-workflow/', import.meta.url);
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  ajv.addSchema(JSON.parse(readFileSync(new URL('schemas/common.schema.json', root), 'utf8')));
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('schemas/scene-report.schema.json', root), 'utf8')));
  const report = YAML.parse(readFileSync(new URL('templates/scene-report.yaml', root), 'utf8'));
  assert.equal(Object.hasOwn(report, 'greybox'), false);
  report.reportPurpose = 'SCENE_COMPLETION';
  report.status = 'PASS';
  // 固定其余验收结果，只改变灰模的适用性和证据。
  for (const key of ['gameVisual', 'implementation', 'uiVisual', 'editorComparison', 'tests', 'performance']) {
    report[key].status = 'PASS';
    report[key].evidence = [{ type: 'test-report', path: `Artifacts/${key}.json` }];
  }
  assert.equal(validate(report), true, JSON.stringify(validate.errors));
  report.greybox = { id: 'scene.greybox', status: 'NOT_RUN', evidence: [] };
  assert.equal(validate(report), false);
  report.greybox.status = 'PASS';
  assert.equal(validate(report), false);
  report.greybox.evidence.push({ type: 'test-report', path: 'Artifacts/greybox.json' });
  assert.equal(validate(report), true, JSON.stringify(validate.errors));
});

test('游戏项目初始化预留三张风格草图，选择证据草稿版本与领域合同一致', async () => {
  // 初始化仅预留候选位置，不能提前登记生成文件或人工决定。
  const owners = { cocos: 'cocos-game-orchestrator', phaser: 'phaser4-game-orchestrator', threejs: 'app-stack-threejs' };
  for (const [stack, owner] of Object.entries(owners)) {
    const { OPTIONAL_TEMPLATES } = await import(`../skills/${owner}/scripts/project_doc_templates.mjs`);
    const draft = JSON.parse(OPTIONAL_TEMPLATES.assets['global-visual-baseline-selection.json']);
    const schema = JSON.parse(readFileSync(new URL(`../skills/${stack}-domain-contracts/references/global-visual-baseline-selection.schema.json`, import.meta.url), 'utf8'));
    assert.equal(draft.schemaVersion, schema.properties.schemaVersion.const, stack);
    assert.deepEqual(draft.candidates.map(({ candidateId }) => candidateId), ['A', 'B', 'C'], stack);
    for (const candidate of draft.candidates) {
      assert.equal(candidate.status, 'PENDING', stack);
      assert.equal(candidate.image.path, null, stack);
      assert.equal(candidate.generationRecord.path, null, stack);
    }
    assert.deepEqual(draft.humanSelection.presentedCandidateIds, [], stack);
    assert.deepEqual(draft.humanSelection.candidateAssessments, [], stack);
    assert.equal(draft.humanSelection.status, 'PENDING', stack);
    assert.equal(draft.humanSelection.selectedCandidateId, null, stack);
  }
});
