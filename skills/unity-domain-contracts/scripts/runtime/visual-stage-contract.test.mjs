import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../../app-skill-runtime/ajv2020.mjs';
import addFormats from '../../../app-skill-runtime/ajv-formats.mjs';
import { validateVisibleEvidenceContract, validateVisibleImplementationPackage, validateVisibleWorkItemContract } from './visible-contract.mjs';
import { stageConfirmationBlockers, validateStageReviewsShape } from './stage-confirmation.mjs';
import { validateVisualBaseline } from './visual-baseline-contract.mjs';
import { ART_QUALITY_ITEMS } from './art-experience-contract.mjs';
import { deriveReturnState, deriveReturnVisualStage, invalidateStageReviews } from './return-disposition.mjs';

/** 构造不携带视觉目标的功能工作项，专门验证阶段边界。 */
function makeWork(stage) {
  return { visualStageModel: 'module-four-phase-v1', workItemType: 'SCENE', workItemId: 'scene-1', projectId: 'project-1', stageId: 'scene-production', globalState: 'REVIEW', scene: { sceneId: 'main', stage, status: 'PASS' } };
}

test('V1 只要求方案确认，无需视觉合同和选图', () => {
  const work = makeWork('V1');
  assert.deepEqual(validateVisibleWorkItemContract(work), []);
  const { visualStageModel, ...oldWork } = work;
  assert.match(validateVisibleWorkItemContract(oldWork).join('\n'), /visualStageModel/);
  assert.match(validateVisibleWorkItemContract({ ...work, visualStageModel: 'old' }).join('\n'), /visualStageModel/);
  assert.deepEqual(validateVisibleImplementationPackage({ workItemType: 'SCENE', executionUnits: [{ unitType: 'SCENE', unitId: 'u1', sceneId: 'main' }] }, work, process.cwd()), []);
  assert.deepEqual(validateVisualBaseline(work, {}, process.cwd()), []);
  assert.equal(stageConfirmationBlockers(work)[0].code, 'STAGE_CONFIRMATION_PENDING');
  const visualWork = makeWork('V2');
  assert.ok(validateVisibleWorkItemContract(visualWork).length > 0);
  assert.ok(validateVisualBaseline(visualWork, {}, process.cwd()).length > 0);
  visualWork.scene.status = 'IN_PROGRESS';
  assert.deepEqual(validateVisualBaseline(visualWork, {}, process.cwd()), []);
});

test('V2 资源证据不冒充 V3 运行验收，V3 不能缺少运行材料', () => {
  const evidence = { visualStageModel: 'module-four-phase-v1', workItemType: 'SCENE', visualStage: 'V2', verdict: 'PASS', contractVersions: { responsiveContract: '1' } };
  assert.deepEqual(validateVisibleEvidenceContract(evidence, makeWork('V2'), process.cwd()), []);
  const { visualStageModel, ...oldEvidence } = evidence;
  assert.match(validateVisibleEvidenceContract(oldEvidence, makeWork('V2'), process.cwd()).join('\n'), /visualStageModel/);
  assert.match(validateVisibleEvidenceContract({ ...evidence, visualStageModel: 'old' }, makeWork('V2'), process.cwd()).join('\n'), /visualStageModel/);
  const errors = validateVisibleEvidenceContract({ ...evidence, visualStage: 'V3' }, makeWork('V3'), process.cwd());
  assert.match(errors.join('\n'), /V3|responsiveEvidence/);
  assert.match(validateVisibleEvidenceContract(evidence, makeWork('V3'), process.cwd()).join('\n'), /阶段/);
});

test('Unity 图片基线可由单张推荐稿冻结，仍须具备五项结果和真实人工引用', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'unity-baseline-selection-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 仅向本测试的新建目录写入证据样例。 */
  const save = (name, data) => writeFileSync(join(repo, name), JSON.stringify(data));
  const budget = {
    brightnessContrast: '保持背景平缓', screenCoverage: '只显示局部反馈', duration: '按状态持续',
    triggerFrequency: '动作触发', maxConcurrent: 1, recovery: '恢复普通色调', blendPolicy: '限制叠加',
  };
  save('brief.json', {
    schemaVersion: '1.0', projectId: 'project-1', theme: '纸艺冒险', coreLoop: '寻找道路并拾取道具',
    viewingContext: '横屏', audience: { facts: ['通过图标寻找道具'], assumptions: [] },
    experienceGoals: ['轻松探索'], visualHierarchy: ['角色和可操作对象优先'],
    intensityBudget: { normal: budget, operation: budget, peak: budget, measurementMethod: '按代表状态人工查看' },
  });
  const conditions = { viewport: '1920x1080', state: '探索' };
  const candidate = {
    candidateId: 'recommended', source: 'generated', imagePath: 'recommended.png', generationRecordPath: 'generation.json',
    qualityResults: Object.fromEntries(ART_QUALITY_ITEMS.map((item) => [item, { status: 'PASS', reason: '隔离测试的人工质量样例' }])),
  };
  writeFileSync(join(repo, candidate.imagePath), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lxoAAAAASUVORK5CYII=', 'base64'));
  save(candidate.generationRecordPath, { workItemId: 'producer', candidateId: candidate.candidateId, imagePath: candidate.imagePath, prompt: '以剪纸表现森林', conditions });
  save('frozen.json', { baselineId: 'baseline-1', selectedCandidateId: candidate.candidateId });
  // 合成人工记录只用于测试机器绑定，不能作为实际视觉验收。
  const selection = { candidateId: candidate.candidateId, confirmedBy: 'reviewer', confirmedAt: '2026-10-28T00:00:00Z', userMessageRef: 'fixture-review' };
  const root = {
    schemaVersion: '1.0', baselineId: 'baseline-1', producerWorkItemId: 'producer', briefPath: 'brief.json',
    conditions, candidates: [candidate], selection, frozenBaselinePath: 'frozen.json',
  };
  const work = { ...makeWork('V2'), globalVisualBaselineSelectionRef: { path: 'selection.json' } };
  const schema = JSON.parse(readFileSync(new URL('../../schemas/global-visual-baseline.schema.json', import.meta.url), 'utf8'));
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  save('selection.json', root);
  assert.equal(validate(root), true, JSON.stringify(validate.errors));
  assert.deepEqual(validateVisualBaseline(work, {}, repo), []);
  save('selection.json', { ...root, candidates: [] });
  assert.equal(validate({ ...root, candidates: [] }), false);
  assert.match(validateVisualBaseline(work, {}, repo).join('\n'), /至少需要一张/);
  save('selection.json', { ...root, selection: { ...selection, userMessageRef: '' } });
  assert.match(validateVisualBaseline(work, {}, repo).join('\n'), /真实人工选择/);
  candidate.qualityResults.themeFit.status = 'NOT_RUN';
  save('selection.json', root);
  assert.match(validateVisualBaseline(work, {}, repo).join('\n'), /五项人工质量必须全部 PASS/);
});

test('视觉阶段身份在场景与显示层的 V1–V4 证据中均独立校验', () => {
  for (const type of ['SCENE', 'DISPLAY_LAYER']) {
    for (const stage of ['V1', 'V2', 'V3', 'V4']) {
      const work = type === 'SCENE' ? makeWork(stage) : { ...makeWork(stage), workItemType: type, scene: undefined, displayLayer: { displayLayerId: 'popup', hostSceneId: 'main', type: 'popup', stage, status: 'IN_PROGRESS' } };
      const evidence = { workItemType: type, visualStageModel: 'module-four-phase-v1', visualStage: stage === 'V4' ? 'V3' : stage, verdict: 'NOT_RUN', contractVersions: { responsiveContract: '1' } };
      assert.deepEqual(validateVisibleEvidenceContract(evidence, work, process.cwd()), [], `${type} ${stage}`);
      if (stage === 'V4') assert.match(validateVisibleEvidenceContract({ ...evidence, visualStage: 'V4', verdict: 'PASS' }, work, process.cwd()).join(''), /阶段/);
      const { visualStageModel, ...oldEvidence } = evidence;
      assert.match(validateVisibleEvidenceContract(oldEvidence, work, process.cwd()).join('\n'), /visualStageModel/, `${type} ${stage}`);
      assert.match(validateVisibleEvidenceContract({ ...evidence, visualStageModel: 'old' }, work, process.cwd()).join('\n'), /visualStageModel/, `${type} ${stage}`);
    }
  }
});

test('Unity 领域 stageReviews 只登记 V1 与 V4，不接受手填的 V2.1 设计稿批准', () => {
  /** 构造两个端点使用的人工确认。 */
  const review = (stage) => ({ stage, confirmation: { workItemId: 'scene-1', stage, confirmedBy: 'user', confirmedAt: '2026-10-28T00:00:00Z', userMessageRef: 'example' } });
  for (const stage of ['V2', 'V3']) {
    assert.match(validateStageReviewsShape({ ...makeWork(stage), stageReviews: [review(stage)] }).join(''), /只能是 V1/);
    assert.deepEqual(stageConfirmationBlockers({ ...makeWork(stage), stageReviews: [review('V1')] }, null, 'PASSED'), []);
  }
  assert.equal(stageConfirmationBlockers(makeWork('V3'), null, 'COMPLETE')[0].code, 'STAGE_COMPLETE_REQUIRES_V4');
  const work = { ...makeWork('V4'), stageReviews: [review('V1')] };
  assert.equal(stageConfirmationBlockers(work, null, 'COMPLETE')[0].code, 'STAGE_CONFIRMATION_PENDING');
  work.stageReviews.push(review('V4'));
  assert.deepEqual(validateStageReviewsShape(work), []);
  assert.deepEqual(stageConfirmationBlockers(work, null, 'COMPLETE'), []);
  work.stageReviews[1].confirmation.extra = true;
  assert.equal(stageConfirmationBlockers(work, null, 'COMPLETE')[0].code, 'STAGE_CONFIRMATION_STALE');
});

test('Unity 场景与显示层 schema 均接受 V1–V4，V1 不需要响应式视觉合同', () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/work-item.schema.json', import.meta.url), 'utf8'));
  const ajv = new Ajv2020({ strict: false });
  const scene = ajv.compile(schema.properties.scene);
  const layer = ajv.compile({ $defs: schema.$defs, $ref: '#/$defs/displayLayer' });
  for (const stage of ['V1', 'V2', 'V3', 'V4']) {
    assert.equal(scene({ sceneId: 'main', stage, status: 'IN_PROGRESS' }), true, stage);
    assert.equal(layer({ displayLayerId: 'popup', hostSceneId: 'main', type: 'popup', stage, status: 'IN_PROGRESS' }), true, stage);
  }
  assert.equal(scene({ sceneId: 'main', stage: 'V0', status: 'IN_PROGRESS' }), false);
  assert.equal(layer({ displayLayerId: 'popup', hostSceneId: 'main', type: 'popup', stage: 'V0', status: 'IN_PROGRESS' }), false);
  const projectStage = ajv.compile(schema.properties.stageId);
  for (const stage of ['commercial-initiation', 'requirements-scope', 'global-baseline', 'foundation-engineering', 'scene-production', 'cross-module-integration', 'global-integration-validation']) {
    assert.equal(projectStage(stage), true, stage);
  }
  const constraints = ajv.compile({ allOf: schema.allOf.filter((rule) => ['SCENE', 'DISPLAY_LAYER'].includes(rule.if?.properties?.workItemType?.const)) });
  assert.equal(constraints(makeWork('V1')), true, JSON.stringify(constraints.errors));
  const identity = ajv.compile({ properties: { visualStageModel: schema.properties.visualStageModel }, allOf: schema.allOf.filter((rule) => rule.then?.required?.includes('visualStageModel')) });
  for (const type of ['SCENE', 'DISPLAY_LAYER']) {
    assert.equal(identity({ workItemType: type, visualStageModel: 'module-four-phase-v1' }), true);
    assert.equal(identity({ workItemType: type }), false);
    assert.equal(identity({ workItemType: type, visualStageModel: 'old' }), false);
  }
  assert.equal(identity({ workItemType: 'PROJECT' }), true);
  assert.equal(constraints(makeWork('V2')), false);
});

test('Evidence Schema 在 V1 不要求视觉版本，V3 必须具备运行证据', () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/evidence-manifest.schema.json', import.meta.url), 'utf8'));
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const evidence = { visualStageModel: 'module-four-phase-v1', schemaVersion: '1.0', evidenceId: 'e', workItemId: 'w', packageId: 'p', workItemType: 'SCENE', visualStage: 'V1', baselineHash: 'baseline', recordedAt: '2026-10-28T00:00:00Z', verdict: 'PASS', gateResults: Object.fromEntries(['F0', 'F1', 'F2', 'F3', 'F4'].map((gate) => [gate, { status: 'PASS' }])) };
  assert.equal(validate(evidence), true, JSON.stringify(validate.errors));
  const { visualStageModel, ...oldEvidence } = evidence;
  assert.equal(validate(oldEvidence), false);
  assert.equal(validate({ ...evidence, visualStageModel: 'old' }), false);
  assert.equal(validate({ ...oldEvidence, workItemType: 'PROJECT' }), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...evidence, visualStage: 'V2' }), false);
  assert.equal(validate({ ...evidence, visualStage: 'V4', contractVersions: { responsiveContract: '1' } }), false);
  assert.equal(validate({ ...evidence, visualStage: 'V3', contractVersions: { responsiveContract: '1' } }), false);
});

test('功能变化退回 V1；纯运行修复保留 V1 方案确认', () => {
  const work = makeWork('V3');
  const functional = { returnState: deriveReturnState(['stage:V1']), affectedScope: ['stage:V1'] };
  assert.equal(deriveReturnVisualStage(work, functional), 'V1');
  assert.equal(deriveReturnVisualStage(work, { returnState: 'IMPLEMENTING', affectedScope: ['artifact:Assets/test.cs'] }), 'V3');
  assert.equal(deriveReturnState(['stage:commercial-initiation']), 'BASELINE');
  assert.equal(deriveReturnState(['stage:cross-module-integration']), 'IMPLEMENTING');
  assert.throws(() => deriveReturnState(['stage:V0']), /未知阶段/);
});


test('实现与生产返修仅保留 V1 确认', () => {
  const work = { ...makeWork('V4'), stageReviews: [{ stage: 'V1' }, { stage: 'V4' }] };
  for (const scope of ['stage:V2', 'stage:V3', 'artifact:Assets/test.cs']) {
    const record = { affectedScope: [scope], returnState: deriveReturnState([scope]) };
    assert.deepEqual(invalidateStageReviews(work, record), [{ stage: 'V1' }]);
  }
});
