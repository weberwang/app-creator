/** 无图 3D 路线使用合成文件验证控制协议，不运行游戏或代替人工验收。 */
import assert from 'node:assert/strict';
import { visualResearchFixture } from './visual-research-fixture.mjs';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { advanceVisual, completeUnit, initializeWork, inspect, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { validateWork } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { reuseVisualReviews } from '../../skills/app-workflow-control/scripts/runtime/visual-reuse.mjs';
import { validateWorld3DProductionBasis, validateWorld3DStage } from '../../skills/app-workflow-control/scripts/runtime/world3d-contract.mjs';
import { bindEvidence, bindImplementation, frozenReview, put, putJson, readWork, submitPassingUnits } from './controller-fixture.mjs';
import { attachWorld3DPhase, attachWorld3DPreflight, createWorld3DFixture, syntheticCallbacks } from './world3d-fixture.mjs';
import { attachLevelAssembly, attachWorldModuleDesign, prepareWorld3DStage, prepareWorldModule } from './world3d-completed-fixture.mjs';
import { finishWorldFoundation } from './module-world-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';

function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'world3d-workflow-'));
  t.after(() => {
    assert.equal(dirname(resolve(repo)), resolve(tmpdir()));
    assert.ok(basename(repo).startsWith('world3d-workflow-'));
    rmSync(repo, { recursive: true, force: true });
  });
  return repo;
}

/** 经真实入口创建工作项；测试替身不会产生真实用户批准。 */
async function initialize(repo, stack, type, options = {}) {
  const args = { id: `${stack}-${type.toLowerCase()}`, stack, type, objective: '验证三维路线隔离', ...options };
  const result = await initializeWork({ repo, args });
  return loadWork(repo, result.metadata.workItemPath);
}

test('无图 3D 仅由五个游戏栈显式选择且限定为 SCENE', async (t) => {
  for (const stack of ['unity', 'cocos', 'phaser', 'threejs', 'roblox']) {
    const repo = fixture(t);
    const work = await initialize(repo, stack, 'SCENE', { 'design-route': 'world-3d' });
    assert.equal(work.visual.designRoute, 'world-3d');
    assert.equal(work.visual.stage, 'V1');
    assert.equal(work.workItemType, 'SCENE');
    assert.ok(!work.visual.targets?.length);
    assert.equal(work.visual.reviews, undefined);
    assert.doesNotThrow(() => validateWork(work, { repo }));
  }
});

test('错误栈、页面、显示层及仅设计提案在建立控制文件前被拒绝', async (t) => {
  for (const [stack, type, intent] of [
    ['unity', 'PAGE'], ['threejs', 'DISPLAY_LAYER'], ['cocos', 'MODULE'],
    ['flutter', 'PAGE'], ['expo', 'SCENE'], ['nodejs', 'SCENE'],
    ['unity', 'SCENE', 'proposal'],
  ]) {
    const repo = fixture(t);
    await assert.rejects(initialize(repo, stack, type, {
      'design-route': 'world-3d', ...(intent ? { 'design-intent': intent } : {}),
    }), /world-3d|游戏场景设计路线/);
    assert.equal(existsSync(join(repo, '.workflow-control')), false);
  }
});

test('游戏场景默认二维世界并保留图片目标，App 页面仍采用 Figma', async (t) => {
  const gameRepo = fixture(t);
  const game = await initialize(gameRepo, 'threejs', 'SCENE');
  assert.equal(game.visual.designRoute, 'world-2d');
  assert.deepEqual(game.visual.targets, []);
  assert.equal(game.visual.reviews, undefined);

  const appRepo = fixture(t);
  const app = await initialize(appRepo, 'flutter', 'PAGE');
  assert.equal(app.visual.designRoute, 'figma-app');
  assert.deepEqual(app.visual.reviews, {});
});

test('3D 路线不得夹带图片目标、旧确认、覆盖或复用记录', async (t) => {
  const repo = fixture(t);
  const base = await initialize(repo, 'threejs', 'SCENE', { 'design-route': 'world-3d' });
  for (const [field, value] of [
    ['targets', [{ targetId: 'image' }]],
    ['reviews', { V2: { path: 'other.json' } }],
    ['coverageRef', { path: 'coverage.json' }],
    ['integrationEvidenceRef', { path: 'integration.json' }],
    ['reuse', { sourceWorkItemRef: { path: 'old.json' }, impact: 'target', reason: '复用', inheritedReviews: [] }],
  ]) {
    const work = structuredClone(base);
    work.visual[field] = value;
    assert.throws(() => validateWork(work, { repo }), /world-3d/, field);
  }
});

test('工作项 Schema 与运行校验同时拒绝跨类型或跨栈伪装路线', async (t) => {
  const repo = fixture(t);
  const work = await initialize(repo, 'unity', 'SCENE', { 'design-route': 'world-3d' });
  const schema = JSON.parse(readFileSync(resolve('skills/app-workflow-control/schemas/work-item.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.equal(validate(work), true, JSON.stringify(validate.errors));
  for (const change of [{ stack: 'flutter' }, { workItemType: 'PAGE' }, { workItemType: 'DISPLAY_LAYER' }]) {
    const invalid = { ...structuredClone(work), ...change };
    assert.equal(validate(invalid), false, JSON.stringify(change));
    // 非游戏 SCENE 可能先被原有对象类型门拒绝；两种入口都必须无法通过。
    assert.throws(() => validateWork(invalid, { repo }), Error, JSON.stringify(change));
  }
});
