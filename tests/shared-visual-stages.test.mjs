import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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
    // 世界场景按实际维度验证，UI 不因项目使用 3D 而被强制增加白模步骤。
    assert.match(design, /3D 世界先白模，2D／UI 原型按需；世界场景先完成整体空间人工确认，纯 UI 沿原流程/);
    assert.match(tdd, /世界场景在整体空间人工确认后进入正式生产，纯 UI 沿原流程/);
    assert.doesNotMatch(design, /UI 原型按需）→ 本批整体空间人工确认/);
    assert.doesNotMatch(tdd, /不得注册正式入口或实现正式场景功能/);
    assert.match(assets, /V1→V2→V3→V4→V5/);
    const manifest = JSON.parse(templates.OPTIONAL_TEMPLATES.assets['visual-assets.json']);
    assert.deepEqual(Object.keys(manifest.visualStageEvidenceRefs).sort(), ['V3', 'V4', 'V5']);
  }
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
