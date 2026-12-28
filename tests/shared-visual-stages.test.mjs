import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import YAML from '../skills/app-skill-runtime/yaml.mjs';
import { validateDisplayLayerPlanning } from '../skills/app-domain-toolkit/scripts/visual/display-layer-planning-contract.mjs';
import { requiresVisualFileGate } from '../skills/app-domain-toolkit/scripts/visual/visual-file-gate.mjs';
import { earliestVisualReturnStage } from '../skills/app-domain-toolkit/scripts/visual/visual-human-review-contract.mjs';

test('资源和运行文件门只在统一 ASSETS、V3 启用', () => {
  const manifest = { effect_image_reconstruction: { applicability: 'effect-image' } };
  assert.equal(requiresVisualFileGate(manifest, 'LAYOUT'), false);
  assert.equal(requiresVisualFileGate(manifest, 'ASSETS'), true);
  assert.equal(requiresVisualFileGate(manifest, 'V3'), true);
});

test('显示层只在 V3 要求打开到恢复的运行轨迹', () => {
  const sceneMaster = { scene_id: 'scene', state_id: 'default', origin: 'provided', viewport: { width: 100, height: 100 }, persistent_layer_ids: [] };
  const layer = { layer_id: 'dialog', type: 'modal', host_scene_id: 'scene', persistence: 'transient', states: [{ state_id: 'open', required: false }], in_scene_master: false, trigger: 'open', dismiss: 'close', input_blocking: 'block', z_order: 1, backdrop: 'shade', focus_restore: 'restore', responsive: 'reflow', relations: { mutually_exclusive_layer_ids: [], coexists_with_layer_ids: [] } };
  const planning = { version: '1.0', scene_master: sceneMaster, inventory: [layer] };
  const target = { sceneId: 'scene', stateId: 'default', viewport: sceneMaster.viewport };
  assert(!validateDisplayLayerPlanning(planning, target, { stage: 'ASSETS' }).some((error) => error.includes('runtime_replay')));
  assert(validateDisplayLayerPlanning(planning, target, { stage: 'V3' }).some((error) => error.includes('runtime_replay')));
});

test('视觉错误回退使用统一阶段', () => {
  assert.equal(earliestVisualReturnStage('LAYOUT'), 'V2/PROPOSAL');
  assert.equal(earliestVisualReturnStage('ASSETS'), 'V2');
});

test('三栈项目模板先验证功能并声明完整 V1–V4', async () => {
  // 模板归属按实际发布目录选择，原生模式名称不决定文件路径。
  for (const owner of ['cocos-game-orchestrator', 'phaser4-game-orchestrator', 'app-stack-threejs']) {
    const templates = await import(`../skills/${owner}/scripts/project_doc_templates.mjs`);
    const design = templates.CORE_TEMPLATES['visual-design.md'];
    const tdd = templates.CORE_TEMPLATES['TDD.md'];
    const assets = templates.OPTIONAL_TEMPLATES.assets['asset-license-register.md'];
    // 用户体验确认与三维技术验证分开，纯数据批次也需明确本批灰盒决定。
    assert.match(design, /graybox-checklist.*跨模块制作完整玩法灰盒.*局部验证不放行/);
    assert.match(tdd, /统一正常入口连续实测完整循环、联动和恢复.*缺项留在 V1 补齐复验/);
    assert.match(design, /玩法、场景和每个新增关卡默认制作完整玩法灰盒.*玩法 UI 和纯数据扩关.*工坊确认试玩或明确同意跳过后进入相关 V2/);
    assert.match(tdd, /低风险可免额外空间灰模.*中风险验证关键组件或使用局部灰模.*高风险使用分区或完整灰模并在引擎中运行.*V2 先确认机位稿再制作正式场景/);
    assert.match(tdd, /空间、UI 与 HUD 分组复用/);
    assert.doesNotMatch(design, /UI 原型按需）→ 本批整体空间人工确认/);
    assert.doesNotMatch(tdd, /不得注册正式入口或实现正式场景功能/);
    assert.match(assets, /V1→V2→V3→V4/);
    const control = templates.CORE_TEMPLATES['control-plane.md'];
    assert.match(control, /visual-target --step master.*reviewManifestRef\.path.*人工确认前不得拆解/);
    assert.match(control, /--to V2 --decision[\s\S]*--to V3 --groups[\s\S]*--to V4[\s\S]*revise-module[\s\S]*--to PASSED --decision/);
    assert.match(control, /feedbackEvents.*Game Feel.*Juice.*module-runtime/);
    assert.match(control, /levelContent.*first.*一个首关.*V4 人工验收并归档后.*scene.*content.*MODULE/);
    assert.match(control, /level-extension\.json[\s\S]*level-scene-extension\.json[\s\S]*level-run\.schema\.json/);
    assert.match(assets, /LAYOUT 和 ASSETS 仅为 V2 内的专项工具代码/);
    assert.doesNotMatch([design, tdd, assets, control].join('\n'), /分别确认拆解与布局|负责拆解和布局确认|必须冻结当前 Work Item 的 highFidelityPrerequisite|V3 只验证|--to <V1/);
    const manifest = JSON.parse(templates.OPTIONAL_TEMPLATES.assets['visual-assets.json']);
    assert.deepEqual(Object.keys(manifest.visualStageEvidenceRefs).sort(), ['ASSETS', 'LAYOUT', 'V3']);
  }
});

test('Unity 桌面与移动模板将运行测量绑定到 V3，拒绝五阶段状态字段', () => {
  const root = new URL('../skills/unity-development-workflow/', import.meta.url);
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  ajv.addSchema(JSON.parse(readFileSync(new URL('schemas/common.schema.json', root), 'utf8')));
  // 运行证据经公共合同引用资源复用计划，两个模板必须使用完整的依赖集。
  ajv.addSchema(JSON.parse(readFileSync(new URL('schemas/reuse-resource-plan.schema.json', root), 'utf8')));
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('schemas/runtime-visual-evidence.schema.json', root), 'utf8')));
  for (const suffix of ['', '-mobile']) {
    const file = new URL('templates/runtime-visual-evidence' + suffix + '.yaml', root);
    const report = YAML.parse(readFileSync(file, 'utf8'));
    assert.equal(report.v3Status, 'NOT_RUN');
    assert.equal(validate(report), true, JSON.stringify(validate.errors));
    assert.equal(validate({ ...report, v5Status: 'PASS' }), false);
    // 工程执行结论不能替代正式的运行测量数据。
    assert.equal(validate({ ...report, v3Status: 'PASS' }), false);
    assert.ok(validate.errors.some(error => error.params.missingProperty === 'runtimeMeasurement'));
  }
});

test('Unity 场景报告只核对适用的空间灰模证据，不代替玩法灰盒确认', () => {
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

test('三栈 V4 审阅沿用布局、资源与运行三份证据，拒绝工作项使用任务代码', () => {
  for (const stack of ['cocos', 'phaser', 'threejs']) {
    const schema = JSON.parse(readFileSync(new URL(`../skills/${stack}-domain-contracts/references/visual-stage.schema.json`, import.meta.url), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    const refs = { LAYOUT: { path: 'layout.json' }, ASSETS: { path: 'assets.json' }, V3: { path: 'runtime.json' } };
    const work = { visualStageModel: 'module-four-phase-v1', visualStage: 'V4', visualStageState: 'reviewed', visualStageEvidenceRefs: refs };
    assert.equal(validate(work), true, JSON.stringify(validate.errors));
    for (const key of Object.keys(refs)) {
      const missing = structuredClone(work);
      delete missing.visualStageEvidenceRefs[key];
      assert.equal(validate(missing), false, stack + ' 缺 ' + key);
    }
    for (const visualStage of ['LAYOUT', 'ASSETS', 'V5']) {
      assert.equal(validate({ ...work, visualStage, visualStageState: 'pending' }), false);
    }
  }
});
