/** 用合成场景验证关卡方案与拆解交接，运行结果仍以正式宿主为准。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { validateWork } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { validateLevelAssemblyPlan, assertLevelAssemblyHandoff, invalidateLevelAssembly } from '../../skills/app-workflow-control/scripts/runtime/level-assembly.mjs';

/** 每个用例单独持有临时工程，按真实路径校验后清理。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'level-assembly-test-'));
  t.after(() => {
    const target = realpathSync(repo);
    assert.equal(dirname(target), realpathSync(tmpdir()));
    assert.ok(basename(target).startsWith('level-assembly-test-'));
    rmSync(target, { recursive: true, force: true });
  });
  const write = (path, value) => {
    const absolute = join(repo, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, typeof value === 'string' ? value : JSON.stringify(value));
    return { path, sha256: createHash('sha256').update(readFileSync(absolute)).digest('hex') };
  };
  const work = { workItemId: 'level', visual: { objectId: 'world', designRoute: 'world-2d', levelAssemblyRequired: true, stage: 'V3' } };
  const plan = { levelAssembly: {
    scope: 'assembly', assemblySource: 'level-data', entryPath: 'src/level.ts', representativeLevelId: 'first',
    parts: [
      { partId: 'wall', kind: 'reusable', purpose: '阻挡', constraints: '统一接口与碰撞' },
      { partId: 'gate', kind: 'unique', purpose: '通关', constraints: '支持开关状态' },
    ],
  } };
  work.visual.modulePlanRef = write('spec/plan.json', plan);
  write('assets/wall.png', '已有墙面素材');
  const handoff = {
    schemaVersion: '1.0', workItemId: 'level', objectId: 'world', modulePlanRef: work.visual.modulePlanRef,
    bindings: [
      { partId: 'wall', assetId: 'wall-art', source: 'reuse', resourcePath: 'assets/wall.png', consumerPath: 'src/level.ts' },
      { partId: 'gate', assetId: 'gate-art', source: 'produce', resourcePath: 'assets/gate.png', consumerPath: 'src/level.ts' },
    ],
    placements: [{ placementId: 'wall-a', partId: 'wall' }, { placementId: 'wall-b', partId: 'wall' }],
  };
  const bind = (value) => { work.visual.levelAssemblyRef = write('spec/handoff.json', value); };
  bind(handoff);
  return { repo, work, plan, handoff, write, bind };
}

test('新世界场景需要装配方案，界面和既有历史维持各自入口', async (t) => {
  const f = fixture(t);
  for (const [id, route, expected] of [['world2d', 'world-2d', true], ['world3d', 'world-3d', true], ['menu', 'game-ui', false]]) {
    const result = await initializeWork({ repo: f.repo, args: { id, stack: 'threejs', type: 'SCENE', objective: '测试关卡分流', 'design-route': route } });
    const created = JSON.parse(readFileSync(join(f.repo, result.metadata.workItemPath), 'utf8'));
    assert.equal(Boolean(created.visual.levelAssemblyRequired), expected, route);
    if (expected) {
      delete created.visual.levelAssemblyRequired;
      created.visual.levelAssemblyRef = f.work.visual.levelAssemblyRef;
      assert.throws(() => validateWork(created, { repo: f.repo }), /关卡装配引用/);
    }
  }
  assert.doesNotThrow(() => validateLevelAssemblyPlan(f.repo, { visual: {} }, {}));
});

test('V1 关卡方案声明真实部件与装配入口，外观不变使用已有入口', (t) => {
  const { repo, work, plan, write } = fixture(t);
  work.visual.stage = 'V1';
  assert.throws(() => validateLevelAssemblyPlan(repo, work, {}), /levelAssembly/);
  assert.doesNotThrow(() => validateLevelAssemblyPlan(repo, work, plan));
  const duplicate = structuredClone(plan);
  duplicate.levelAssembly.parts.push(duplicate.levelAssembly.parts[0]);
  assert.throws(() => validateLevelAssemblyPlan(repo, work, duplicate), /重复/);
  assert.throws(() => validateLevelAssemblyPlan(repo, work, { levelAssembly: { scope: 'unchanged', entryPath: 'assets/old.scene', reason: '只替换纹理' } }));
  write('assets/old.scene', '正式场景');
  const unchanged = { levelAssembly: { scope: 'unchanged', entryPath: 'assets/old.scene', reason: '只替换纹理' } };
  assert.doesNotThrow(() => validateLevelAssemblyPlan(repo, work, unchanged));
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, unchanged), /未变化/);
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, { ...work, visual: { ...work.visual, levelAssemblyRef: undefined } }, unchanged));
});

test('V3 同一部件可有多个摆放，未制作的新部件可登记目标路径', (t) => {
  const { repo, work, plan } = fixture(t);
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, work, plan));
});

test('V4 必须读取同一工作项冻结的 V3 交接', (t) => {
  const { repo, work, plan, handoff, write, bind } = fixture(t);
  work.visual.levelAssemblySnapshotRef = write('spec/archive.json', {
    visualStage: 'V3', levelAssemblyWorkItemId: work.workItemId, levelAssemblyObjectId: work.visual.objectId,
    levelAssemblyRef: work.visual.levelAssemblyRef,
  });
  work.visual.stage = 'V4';
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, work, plan));
  bind({ ...handoff, placements: [{ placementId: 'replacement', partId: 'wall' }] });
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan), /冻结|变化/);
});

test('HUD 返工后的 V3 继续核对世界装配快照，拒绝重新绑定', (t) => {
  const { repo, work, plan, handoff, write, bind } = fixture(t);
  work.visual.designRoute = 'world-3d';
  work.returnRecord = { affectedScope: 'hud:V3' };
  work.visual.levelAssemblySnapshotRef = write('spec/hud-archive.json', {
    visualStage: 'V3', levelAssemblyWorkItemId: work.workItemId, levelAssemblyObjectId: work.visual.objectId,
    levelAssemblyRef: work.visual.levelAssemblyRef,
  });
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, work, plan));
  bind({ ...handoff, placements: [{ placementId: 'replaced', partId: 'wall' }] });
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan), /冻结|变化/);
});

test('V5 正式验收检查产物和消费者，历史引用不要求旧正式文件仍存在', (t) => {
  const { repo, work, plan, write } = fixture(t);
  work.visual.levelAssemblySnapshotRef = write('spec/v3-archive.json', {
    visualStage: 'V3', levelAssemblyWorkItemId: work.workItemId, levelAssemblyObjectId: work.visual.objectId,
    levelAssemblyRef: work.visual.levelAssemblyRef,
  });
  work.visual.stage = 'V5';
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan, { verifyOutputs: true }), /消费者/);
  write('src/level.ts', '正式关卡入口');
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan, { verifyOutputs: true }), /资源/);
  write('assets/gate.png', '正式门资源');
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, work, plan, { verifyOutputs: true }));
  rmSync(join(repo, 'assets/gate.png'));
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan, { verifyOutputs: true }), /资源/);
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, work, plan, { historical: true, verifyOutputs: true }));
});

test('工程与 HUD 返工保留装配交接，V1–V3 视觉或功能返工使其失效', (t) => {
  const { work, write } = fixture(t);
  work.visual.levelAssemblySnapshotRef = write('spec/frozen.json', '{}');
  for (const scope of ['implementation', 'engineering', 'hud:V2', 'hud:V5']) {
    const current = structuredClone(work);
    const invalidated = [];
    invalidateLevelAssembly(current, invalidated, scope);
    assert.ok(current.visual.levelAssemblyRef, scope);
    assert.ok(current.visual.levelAssemblySnapshotRef, scope);
    assert.deepEqual(invalidated, [], scope);
  }
  for (const scope of ['function', 'visual:V2', 'visual:V3', 'scene:all']) {
    const current = structuredClone(work);
    const invalidated = [];
    invalidateLevelAssembly(current, invalidated, scope);
    assert.equal(current.visual.levelAssemblyRef, undefined, scope);
    assert.equal(current.visual.levelAssemblySnapshotRef, undefined, scope);
    assert.deepEqual(invalidated.map(({ path }) => path), ['spec/handoff.json', 'spec/frozen.json'], scope);
  }
});

test('V3 图集可服务不同部件，同一资源身份的来源与路径须一致', (t) => {
  const { repo, work, plan, handoff, bind } = fixture(t);
  const atlas = structuredClone(handoff);
  atlas.bindings[1].assetId = 'gate-art';
  atlas.bindings[1].source = 'reuse';
  atlas.bindings[1].resourcePath = 'assets/wall.png';
  bind(atlas);
  assert.doesNotThrow(() => assertLevelAssemblyHandoff(repo, work, plan));
  atlas.bindings[1].assetId = atlas.bindings[0].assetId;
  atlas.bindings[1].resourcePath = 'assets/another.png';
  bind(atlas);
  assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan));
});

test('V3 拒绝错绑 V1、遗漏或重复部件、缺失复用资源与非法摆放', (t) => {
  const { repo, work, plan, handoff, bind, write } = fixture(t);
  const other = write('spec/other.json', plan);
  const cases = [
    { ...handoff, modulePlanRef: other },
    { ...handoff, bindings: handoff.bindings.slice(0, 1) },
    { ...handoff, bindings: [...handoff.bindings, handoff.bindings[0]] },
    { ...handoff, bindings: [{ ...handoff.bindings[0], partId: 'unknown' }, handoff.bindings[1]] },
    { ...handoff, bindings: [{ ...handoff.bindings[0], resourcePath: 'assets/missing.png' }, handoff.bindings[1]] },
    { ...handoff, placements: [{ placementId: 'one', partId: 'unknown' }] },
    { ...handoff, placements: [{ placementId: 'one', partId: 'wall' }, { placementId: 'one', partId: 'wall' }] },
  ];
  for (const candidate of cases) {
    bind(candidate);
    assert.throws(() => assertLevelAssemblyHandoff(repo, work, plan));
  }
});
