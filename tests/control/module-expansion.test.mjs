import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createFixture, putJson, frozenReview, prepareExploration, runEngineeringStage } from './controller-fixture.mjs';
import { prepareRuntimeReview, prepareImplementation, moduleDecision } from './module-phase-fixture.mjs';
import { advanceVisual, assessChange, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { currentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements.mjs';
import { exportCurrentRequirements } from '../../skills/app-workflow-control/scripts/runtime/current-requirements-export.mjs';
import { verifyFoundation } from '../../skills/app-workflow-control/scripts/runtime/artifacts.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';

/** 按实际来源建立临时项目，所有判断、登记和验收都通过控制器。 */
async function setup(t, type = 'MODULE', stack = 'flutter') {
  const { repo, workPath: workItem } = await createFixture({ type, stack, id: 'battle' });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'reviews');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  /** 保留原有逐项判断以覆盖 modify 之后重新预览的场景。 */
  async function preview(plan, name = 'delta') {
    const spec = await putJson(repo, name + '.json', plan);
    const impact = assessChange({ repo, workItem, spec }).metadata.impact;
    plan.assessment = { basisSha256: impact.basisSha256, noDisplayReason: '独立业务规则',
      relatedWorkItems: impact.relatedWorkItems.map(({ workItemPath }) =>
        plan.assessment?.relatedWorkItems.find(row => row.workItemPath === workItemPath)
        ?? { workItemPath, action: 'verify', reason: '仅复验接入路径' }) };
    /** 允许在预览后改变计划，验证锁内按实际目标重算。 */
    async function apply() {
      await putJson(repo, spec, plan);
      return reviseModule({ repo, workItem, spec });
    }
    return { impact, apply };
  }
  return { repo, workItem, preview };
}

/** 一个独立能力可附带由该模块首次定义的共享实体。 */
function expansion(id = 'quests', shared = false) {
  const entry = { id, kind: 'new-module', object: id + '/进度', source: '本批需求', before: '无独立机制',
    after: '新增任务追踪与领奖', verification: ['完成后只领取一次'] };
  return { newModule: { id, objective: '记录独立任务' }, reason: '原战斗规则不变', paths: ['lib/' + id + '.dart'],
    changes: [entry, ...(shared ? [{ ...entry, id: id + '-item', kind: 'shared-new', entityId: 'item',
      object: id + '/道具', consumers: ['背包'], after: '新增道具登记' }] : [])] };
}

test('V4 页面发起独立机制只创建业务 V1，新机制验收后才进入当前版，原页面字节不变', async t => {
  const { repo, workItem, preview } = await setup(t, 'PAGE');
  await prepareRuntimeReview(repo, workItem);
  const original = await readFile(join(repo, workItem));
  const { impact, apply } = await preview(expansion());
  const path = impact.route.newModule.workItemPath;
  assert.equal(impact.route.action, 'new-module');
  assert.equal(impact.displayRequired, false);
  assert.deepEqual(impact.relatedWorkItems, []);
  assert.ok(!existsSync(join(repo, path)));
  const { metadata } = await apply();
  assert.equal(metadata.workItemPath, path);
  assert.equal(metadata.origin.workItemPath, workItem);
  const target = loadWork(repo, path);
  assert.equal(target.globalState, 'INTAKE');
  assert.equal(target.moduleStage, 'V1');
  assert.equal(target.moduleChanges[0].status, 'pending');
  assert.ok(Object.values(target.gateStatus).every(state => state === 'NOT_RUN'));
  assert.equal(target.modulePlanDecisionRef, undefined);
  await assert.rejects(apply(), /已存在/);
  /** 使用原工作项汇总，验证新增工作项的实际生效边界。 */
  const documents = () => currentRequirements(repo, workItem, loadWork, verifyFoundation);
  await prepareImplementation(repo, path);
  assert.doesNotMatch(documents().metadata.markdown.PRD, /新增任务追踪与领奖/);
  await runEngineeringStage({ repo, workPath: path }, 'V3');
  await advanceVisual({ repo, workItem: path, to: 'V4' });
  const decision = await moduleDecision(repo, path, 'V4');
  await transitionWork({ repo, workItem: path, to: 'PASSED', args: { decision: decision.path } });
  const output = exportCurrentRequirements(repo, documents());
  assert.equal(output.changed, true);
  assert.match(output.metadata.markdown.PRD, /新增任务追踪与领奖/);
  assert.match(output.metadata.markdown.architecture, /新增任务追踪与领奖/);
  assert.equal(exportCurrentRequirements(repo, documents()).changed, false);
  await putJson(repo, output.metadata.files.PRD, { manual: true });
  assert.throws(() => exportCurrentRequirements(repo, documents()), /拒绝覆盖/);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

/** 新增无界面模块无需借用原模块的方案票，也不应伪造新的审批。 */
test('独立道具模块自动冻结、工程交付并同步规则，来源工作项保持不变', async t => {
  const { repo, workItem, preview } = await setup(t);
  const original = await readFile(join(repo, workItem));
  const draft = expansion('shield');
  draft.changes.push({ kind: 'product', resolution: 'sync-only', id: 'price', object: '护盾/消耗',
    source: '用户要求护盾消耗金币', before: '未定义', after: '消耗 100 金币获得护盾', verification: ['余额低于 100 时不能扣费'] });
  const batch = await preview(draft);
  const path = (await batch.apply()).metadata.workItemPath;
  const binding = { repo, workItem: path };
  const work = loadWork(repo, path);
  const plan = { schemaVersion: '1.0', workItemId: 'shield', productionAnalysis: productionAnalysisFixture('feature'),
    entries: [{ kind: 'function', id: 'feature', requirementId: 'fixture-requirement-1', command: 'node --version' }] };
  work.modulePlanRef = await frozenReview(repo, await putJson(repo, 'shield.json', plan));
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  work.globalState = 'PROPOSAL';
  await putJson(repo, path, work);
  await assert.rejects(advanceVisual({ ...binding, to: 'V2' }), /V0 .*需求拓展分析未完成/);
  assert.deepEqual(loadWork(repo, path), work);
  await prepareExploration(repo, path);
  const approved = await advanceVisual({ ...binding, to: 'V2' });
  assert.equal(approved.metadata.documentSyncError, undefined);
  await prepareImplementation(repo, path);
  await runEngineeringStage({ repo, workPath: path }, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  const passed = await transitionWork({ ...binding, to: 'PASSED', args: {} });
  assert.equal(passed.metadata.documentSyncError, undefined);
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  const result = loadWork(repo, path);
  assert.equal(result.modulePlanDecisionRef, undefined);
  assert.equal(result.moduleAcceptanceRef, undefined);
  assert.ok(result.moduleIncrementRef && result.moduleVerificationRef);
  assert.match(currentRequirements(repo, workItem, loadWork, verifyFoundation).metadata.markdown.PRD, /消耗 100 金币获得护盾/);
  assert.deepEqual(await readFile(join(repo, workItem)), original);
});

test('已归档游戏可独立扩展，同名共享声明并发仅登记一次，失败不遗留工作项', async t => {
  const { repo, workItem, preview } = await setup(t, 'MODULE', 'cocos');
  await prepareImplementation(repo, workItem);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  const decision = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: decision.path } });
  await transitionWork({ repo, workItem, to: 'COMPLETE', args: {} });
  const before = loadWork(repo, workItem);
  const a = await preview({ ...expansion('inventory', true), paths: ['assets/inventory.ts'] }, 'a');
  const b = await preview({ ...expansion('quests', true), paths: ['assets/quests.ts'] }, 'b');
  const results = await Promise.allSettled([a.apply(), b.apply()]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1, results.map(row => row.reason).join());
  assert.match(results.find(row => row.status === 'rejected').reason.message, /已由模块/);
  const paths = [a, b].map(row => row.impact.route.newModule.workItemPath).filter(path => existsSync(join(repo, path)));
  assert.equal(paths.length, 1);
  const work = loadWork(repo, paths[0]);
  assert.equal(work.stack, before.stack);
  assert.equal(work.projectId, before.projectId);
  assert.deepEqual(work.moduleChanges.map(row => row.kind), ['new-module', 'shared-new']);
  assert.deepEqual(loadWork(repo, workItem), before);
});

test('拒绝改目标、越界写入和混入原模块调整，冲突只定位对应阶段', async t => {
  const { repo, preview } = await setup(t);
  const plan = expansion();
  const batch = await preview(plan);
  plan.newModule.id = 'swapped';
  await assert.rejects(batch.apply(), /依据已变化/);
  assert.ok(!existsSync(join(repo, '.workflow-control/work-items/swapped.json')));
  await assert.rejects(preview({ ...expansion('../outside'), paths: ['lib/new.dart'] }), /newModule/);
  await assert.rejects(preview(expansion('battle')), /拒绝覆盖/);
  await assert.rejects(preview({ ...expansion(), paths: ['delta.json'] }), /新增路径/);
  plan.changes.push({ ...plan.changes[0], id: 'edit', object: '战斗规则', kind: 'feature' });
  await assert.rejects(preview(plan), /拆开评估/);
  plan.changes[1].kind = 'product';
  const conflict = await preview(plan);
  assert.deepEqual(conflict.impact.route.upstream, [2]);
  await assert.rejects(conflict.apply(), /仅复核阶段 2/);
});

test('直接消费者只复验时停止追踪，改为同步修改后重新核对下游，不写入关联模块', async t => {
  const { repo, workItem, preview } = await setup(t);
  const base = loadWork(repo, workItem);
  /** 合成一条单向依赖链，不把同目录的旁支加入范围。 */
  async function peer(id, source) {
    return putJson(repo, '.workflow-control/work-items/' + id + '.json', { ...base, workItemId: id,
      productionDependencies: [{ workItemRef: { path: source } }] });
  }
  const first = await peer('inventory', workItem);
  const second = await peer('quests', first);
  const original = await readFile(join(repo, first));
  const plan = expansion();
  delete plan.newModule;
  plan.changes[0].kind = 'feature';
  const batch = await preview(plan);
  assert.deepEqual(batch.impact.relatedWorkItems.map(row => row.workItemPath), [first]);
  plan.assessment.relatedWorkItems[0].action = 'modify';
  await assert.rejects(batch.apply(), /范围扩大/);
  const expanded = await preview(plan);
  assert.deepEqual(expanded.impact.relatedWorkItems.map(row => row.workItemPath), [first, second]);
  const { metadata } = await expanded.apply();
  assert.deepEqual(metadata.impact.assessment.relatedWorkItems.map(row => row.action), ['modify', 'verify']);
  assert.deepEqual(await readFile(join(repo, first)), original);
});

test('共享实体按同版实际引用发现，其他实体、旧版本和未冻结的无关缺稿不参与', async t => {
  const { repo, workItem, preview } = await setup(t);
  const base = loadWork(repo, workItem);
  for (const id of ['inventory', 'old', 'quest', 'draft']) {
    const plan = { dataLayer: { moduleData: [{ workItemPath: workItem, id: id === 'quest' ? 'other' : 'item' }] } };
    const modulePlanRef = id === 'draft' ? { path: 'missing.json' } : await frozenReview(repo, await putJson(repo, id + '.json', plan));
    await putJson(repo, '.workflow-control/work-items/' + id + '.json', { ...base, workItemId: id, modulePlanRef,
      ...(id === 'old' && { productProjectRef: { path: 'old.json', sha256: 'a'.repeat(64) } }) });
  }
  const plan = expansion('quests', true);
  delete plan.newModule;
  plan.changes = [{ ...plan.changes[1], kind: 'shared-add' }];
  const { impact } = await preview(plan);
  assert.deepEqual(impact.relatedWorkItems.map(row => row.workItemId), ['inventory']);
});
