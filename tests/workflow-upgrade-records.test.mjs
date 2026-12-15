/** 验证升级前盘点真实工作项及引用，不修改项目或泄露正文。 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { inspectUpgradeRecords } from '../packages/installer/workflow-upgrade-records.mjs';

/** 创建独占项目，清理时核实临时目录的实际归属。 */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-upgrade-records-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), realpathSync(tmpdir()));
    assert.ok(basename(actual).startsWith('workflow-upgrade-records-'));
    rmSync(actual, { recursive: true, force: true });
  });
  return root;
}

/** 按项目相对路径写入夹具。 */
function write(root, path, contents) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

test('空项目及空工作项目录均返回空结果', (t) => {
  const root = fixture(t);
  assert.deepEqual(inspectUpgradeRecords(root), { workItems: [], issues: [] });
  mkdirSync(join(root, '.workflow-control', 'work-items'), { recursive: true });
  assert.deepEqual(inspectUpgradeRecords(root), { workItems: [], issues: [] });
});

test('盘点进行中与历史工作项的已声明引用，保护原记录和正文', (t) => {
  const root = fixture(t);
  const file = '.workflow-control/work-items/current.json';
  const current = {
    workItemId: 'current', globalState: 'IMPLEMENTING',
    objective: '此正文不应出现在盘点结果',
    planningRef: { path: 'plans/work.json', sha256: 'fixture' },
    implementationPackageRef: { path: 'plans/package.json' },
    visual: {
      moduleDesignRef: { path: 'design/goal.json' },
      confirmedTargets: [{ evidenceRef: { path: 'evidence/check.json' } }],
      designSource: { userMessageRef: '用户私密信息' },
    },
    gameStageRefs: { 1: { path: 'plans/stage.json', sha256: 'fixture' } },
  };
  write(root, file, JSON.stringify(current));
  write(root, '.workflow-control/work-items/done.json', JSON.stringify({ workItemId: 'done', globalState: 'COMPLETE', evidenceRef: { path: 'evidence/archived.json' } }));
  for (const target of ['plans/work.json', 'plans/package.json', 'plans/stage.json', 'design/goal.json', 'evidence/check.json']) write(root, target, '{}');
  const before = readFileSync(join(root, file));
  const result = inspectUpgradeRecords(root);
  assert.equal(result.issues.length, 0);
  assert.deepEqual(result.workItems.map(({ state, scope }) => [state, scope]), [['IMPLEMENTING', 'active'], ['COMPLETE', 'history']]);
  assert.deepEqual(result.workItems[1].references, [{ path: 'evidence/archived.json', kind: 'evidenceRef' }]);
  assert.deepEqual(result.workItems[0].references, [
    { path: 'plans/work.json', kind: 'planningRef' },
    { path: 'plans/package.json', kind: 'implementationPackageRef' },
    { path: 'design/goal.json', kind: 'moduleDesignRef' },
    { path: 'evidence/check.json', kind: 'evidenceRef' },
    { path: 'plans/stage.json', kind: 'gameStageRefs' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /正文|私密|fixture/);
  assert.deepEqual(readFileSync(join(root, file)), before);
});

test('坏文件、未知状态、缺失引用与越界引用分别报告，其他工作项仍可盘点', (t) => {
  const root = fixture(t);
  const base = '.workflow-control/work-items';
  write(root, `${base}/bad.json`, '{ secret text');
  write(root, `${base}/unknown.json`, JSON.stringify({ workItemId: 'wrong', globalState: 'UNKNOWN' }));
  write(root, `${base}/good.json`, JSON.stringify({
    workItemId: 'good', globalState: 'BLOCKED',
    planningRef: { path: 'plans/missing.json' },
    evidenceRef: { path: '../secret.txt' },
  }));
  const result = inspectUpgradeRecords(root);
  assert.equal(result.workItems.length, 1);
  assert.equal(result.workItems[0].scope, 'active');
  assert.deepEqual(result.workItems[0].references, [{ path: 'plans/missing.json', kind: 'planningRef' }]);
  assert.equal(result.issues.length, 4);
  assert.ok(result.issues.some((issue) => issue.path === 'plans/missing.json'));
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test('拒绝通过工作项或引用目录链接读取文件', (t) => {
  const root = fixture(t);
  const base = '.workflow-control/work-items';
  write(root, `${base}/good.json`, JSON.stringify({
    workItemId: 'good', globalState: 'REVIEW', planningRef: { path: 'linked/plan.json' },
  }));
  mkdirSync(join(root, 'real'));
  write(root, 'real/plan.json', '{}');
  try {
    symlinkSync(join(root, 'real'), join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('当前环境无法创建链接');
    throw error;
  }
  const result = inspectUpgradeRecords(root);
  assert.equal(result.workItems.length, 1);
  assert.equal(result.workItems[0].references.length, 0);
  assert.match(result.issues[0].reason, /链接|联接/);
});

test('RETURN 工作项保留当前规划引用，作废清单和历史记录不作为当前依赖', (t) => {
  const root = fixture(t);
  write(root, '.workflow-control/work-items/return.json', JSON.stringify({
    workItemId: 'return', globalState: 'RETURN',
    planningRef: { path: 'plans/current.json' },
    invalidatedRefs: [{ path: 'old/deleted.json', kind: 'planningRef', reason: '返工' }],
    returnRecord: { planningRef: { path: 'old/plan.json' } },
    transitionHistory: [{ evidenceRef: { path: 'old/evidence.json' } }],
  }));
  write(root, 'plans/current.json', '{}');
  const result = inspectUpgradeRecords(root);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.workItems[0].references, [{ path: 'plans/current.json', kind: 'planningRef' }]);
});

test('按四阶段合同收集模块记录、目标和原生任务，并忽略无关对象中的 path', (t) => {
  const root = fixture(t);
  /** 构造盘点所需的路径身份，摘要由运行时校验。 */
  const identity = (path) => ({ path, sha256: 'fixture' });
  const moduleRefs = ['modulePlanDecisionRef', 'productionGroupsRef', 'moduleRunRef', 'moduleAcceptanceRef'];
  const visualRefs = ['modulePlanRef', 'versionDesignSnapshotRef', 'moduleRuntimeRef'];
  write(root, '.workflow-control/work-items/visual.json', JSON.stringify({
    workItemId: 'visual', globalState: 'VALIDATING',
    ...Object.fromEntries(moduleRefs.map(key => [key, identity(key + '.json')])),
    visual: {
      ...Object.fromEntries(visualRefs.map(key => [key, identity(key + '.json')])),
      reviews: { V2: identity('reviews/v2.json'), ASSETS: identity('reviews/assets.json') },
      targets: [{
        referenceTarget: identity('design/reference.png'),
        reviews: { LAYOUTLayout: identity('reviews/layout.json'), V3: identity('reviews/runtime.json') },
        unrelated: { path: 'unexpected/omitted.json' },
      }],
      hud: { targets: [{
        referenceTarget: identity('design/hud.png'),
        reviews: { LAYOUTDecomposition: identity('reviews/split.json') },
      }] },
      unrelated: { reviews: { V2: identity('unexpected/other.json') } },
    },
  }));
  for (const key of [...moduleRefs, ...visualRefs]) write(root, key + '.json', '{}');
  for (const path of ['reviews/v2.json', 'reviews/assets.json', 'reviews/layout.json', 'reviews/runtime.json', 'reviews/split.json', 'design/reference.png', 'design/hud.png']) write(root, path, '{}');
  const result = inspectUpgradeRecords(root);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.workItems[0].references, [
    ...[...moduleRefs, ...visualRefs].map(kind => ({ path: kind + '.json', kind })),
    { path: 'reviews/v2.json', kind: 'reviews.V2' },
    { path: 'reviews/assets.json', kind: 'reviews.ASSETS' },
    { path: 'design/reference.png', kind: 'referenceTarget' },
    { path: 'reviews/layout.json', kind: 'reviews.LAYOUTLayout' },
    { path: 'reviews/runtime.json', kind: 'reviews.V3' },
    { path: 'design/hud.png', kind: 'referenceTarget' },
    { path: 'reviews/split.json', kind: 'reviews.LAYOUTDecomposition' },
  ]);
});
