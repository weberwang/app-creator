import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { bindImplementation, createFixture, frozenReview, putJson, readWork, prepareFormalVisualFixture, runEngineeringStage } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation, prepareRuntimeReview } from './module-phase-fixture.mjs';
import { targetBrief, targetStep } from './target-fixture.mjs';
import { advanceVisual, assessChange, inspect, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { DISPLAY_CHECKS } from '../../skills/app-workflow-control/scripts/runtime/change-display.mjs';
import { planWorkshopReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-reset-state.mjs';

/** 隔离真实控制器、工坊决定与令牌，所有文件均为临时夹具。 */
async function setup(t, type = 'MODULE') {
  const { repo, workPath: workItem } = await createFixture({ type, id: 'checkout' });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const binding = { repo, workItem };
  /** 用当前影响范围生成逐项复验结论，不把同组消费者默认为可改。 */
  async function preview(changes, target = { paths: ['lib/new.dart'] }) {
    const plan = { ...target, reason: '按本批反馈调整', changes };
    const spec = await putJson(repo, 'changes.json', plan);
    const result = assessChange({ ...binding, spec });
    const { impact } = result.metadata;
    plan.assessment = { basisSha256: impact.basisSha256,
      decisions: impact.groupIds.filter(id => !impact.directGroupIds.includes(id))
        .map(id => ({ groupIds: [id], action: 'verify', reason: '保留邻组' })),
      relatedWorkItems: impact.relatedWorkItems.map(row => ({ workItemPath: row.workItemPath, action: 'verify', reason: '复核关联入口' })),
      ...(impact.displayRequired ? { display: { adjust: [], verify: DISPLAY_CHECKS, reason: '检查尺寸与交互' } }
        : { noDisplayReason: '内部逻辑' }) };
    await putJson(repo, spec, plan);
    return { spec, impact, plan, apply: () => reviseModule({ ...binding, spec }) };
  }
  /** 从 CLI 验证有效文档，不直接读取工作项缓存来冒充汇总结果。 */
  function documents() {
    const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
    return JSON.parse(execFileSync(process.execPath, [cli, 'current-requirements', '--repo', repo, '--work-item', workItem])).metadata.documents;
  }
  return { ...binding, binding, preview, documents, current: () => loadWork(repo, workItem) };
}

/** 提供真实变更语义，测试只改变本次涉及的字段。 */
function change(kind, id = kind, fields = {}) {
  return { id, kind, object: '订单/' + id, source: '需求 R1', before: '原状态', after: '新状态',
    verification: ['验证订单回读'], ...fields };
}

test('阶段 4 可以只读分析不同决定的实际归属，不能通过模块登记改动上游', async t => {
  const { preview, current } = await setup(t, 'FOUNDATION');
  const before = current();
  const { impact, apply } = await preview([change('architecture'), change('global-data', 'records', { entityId: 'Record', consumers: ['订单模块'] })]);
  assert.equal(impact.route.action, 'assess-only');
  assert.deepEqual(impact.impactPlan.rows.filter(row => row.action === 'review').map(row => row.target.slice(0, 4)), ['阶段 3', '阶段 4']);
  await assert.rejects(apply(), /仅评估影响/);
  assert.deepEqual(current(), before);
});

test('L3 合并定位真正冲突的上游，不写项目、模块或审批，纯内容沿用独立批次', async t => {
  const { preview, current, repo, workItem } = await setup(t);
  await prepareImplementation(repo, workItem);
  const before = current();
  const { impact, apply } = await preview(['goal', 'product', 'architecture', 'global-visual', 'foundation'].map(kind => change(kind)));
  assert.deepEqual(impact.route.upstream, [1, 2, 3, 4]);
  assert.equal(impact.route.action, 'review-upstream');
  await assert.rejects(apply(), /仅复核阶段/);
  const content = await preview([change('content')]);
  assert.equal(content.impact.route.action, 'content-delta');
  await assert.rejects(content.apply(), /content-delta/);
  assert.deepEqual(current(), before);
});

test('L1 私有字段和 L0 修复共用一批，未验收不生效，拒绝过期预览和手改状态', async t => {
  const { repo, workItem, current, preview, documents, binding } = await setup(t);
  const before = await prepareImplementation(repo, workItem);
  const batch = await preview([change('private-data'), change('fix')]);
  assert.equal(batch.impact.route.level, 'L1');
  assert.equal(batch.impact.route.action, 'merge');
  batch.plan.changes[0].after = '预览之后改变';
  await putJson(repo, batch.spec, batch.plan);
  await assert.rejects(batch.apply(), /依据已变化/);
  await (await preview([change('private-data'), change('fix')])).apply();
  const pending = current();
  const plan = inspect(binding).metadata.impactPlan;
  assert.ok(plan.rows.some(row => row.action === 'keep' && row.target.includes('V1')));
  assert.ok(plan.rows.some(row => row.aspect === 'acceptance' && row.action === 'verify'));
  assert.ok(!plan.rows.some(row => row.action === 'review'));
  assert.doesNotMatch(JSON.stringify(plan), /\.workflow-control|[a-f\d]{64}/u);
  assert.equal(pending.moduleStage, 'V3');
  assert.deepEqual(pending.modulePlanDecisionRef, before.modulePlanDecisionRef);
  assert.deepEqual(pending.productionGroupsRef, before.productionGroupsRef);
  assert.deepEqual(documents().dataDictionary, []);
  await putJson(repo, workItem, { ...pending, moduleChanges: [] });
  assert.throws(current, /归档/);
  await putJson(repo, workItem, pending);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  const ref = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: ref.path } });
  const final = current();
  assert.ok(final.moduleChanges.every(row => row.status === 'effective'));
  const summary = documents();
  assert.deepEqual(summary.dataDictionary.map(row => row.kind), ['private-data']);
  assert.deepEqual(summary.engineering.map(row => row.kind), ['fix']);
  const schema = JSON.parse(await readFile(new URL('../../skills/app-workflow-control/schemas/work-item.schema.json', import.meta.url)));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.ok(validate(final), JSON.stringify(validate.errors));
  const reset = planWorkshopReset(repo, workItem, final, 'V4', '明确撤回本批验收');
  await putJson(repo, workItem, reset.nextWork);
  assert.ok(current().moduleChanges.every(row => row.status === 'pending'));
  assert.deepEqual(documents().dataDictionary, []);
  await putJson(repo, final.moduleChanges[0].archiveRef.path, { changed: true });
  assert.throws(current, /归档/);
});

test('V3 活动单元内的实现纠偏保留执行进度，未计划的路径须重新规划', async t => {
  const { repo, workItem, binding, preview, current } = await setup(t);
  const work = await prepareImplementation(repo, workItem);
  work.gateStatus.F2 = 'PASS';
  await putJson(repo, workItem, work);
  await transitionWork({ ...binding, to: 'REVIEW', args: {} });
  await bindImplementation({ repo, workPath: workItem, work: current(), stage: 'V3' });
  await transitionWork({ ...binding, to: 'IMPLEMENTING', args: {} });
  const before = current();
  const batch = await preview([change('fix')], { paths: ['lib/sample.dart'] });
  assert.equal(batch.impact.route.action, 'merge');
  await batch.apply();
  assert.equal(current().globalState, 'IMPLEMENTING');
  assert.deepEqual(current().implementationPackageRef, before.implementationPackageRef);
  const outside = await preview([change('fix', 'other')]);
  assert.equal(outside.impact.route.action, 'return');
});

test('V4 已有组的布局调整只退 V2，修复只退 V3，未改的批准和工程边界保持有效', async t => {
  for (const [kind, phase] of [['design', 'V2'], ['fix', 'V3']]) {
    const { repo, workItem, current, preview } = await setup(t, 'PAGE');
    const before = await prepareRuntimeReview(repo, workItem);
    const batch = await preview([change(kind)], { groupIds: ['main'] });
    assert.equal(batch.impact.route.action, 'revise');
    await batch.apply();
    const after = current();
    assert.equal(after.visual.stage, phase);
    assert.deepEqual(after.modulePlanDecisionRef, before.modulePlanDecisionRef);
    assert.deepEqual(after.moduleChanges[0].archiveRef, after.moduleRevision.archiveRef);
    if (phase === 'V3') assert.deepEqual(after.productionGroupsRef, before.productionGroupsRef);
    else await assert.rejects(targetBrief({ repo, workItem }, { mode: 'reuse', scope: 'button', reason: '仅改外观' }), /mode=new/);
  }
});

test('V4 新功能合并一次只退本模块 V1，新增生产组只退 V2，未改项目来源', async t => {
  for (const [kind, phase] of [['feature', 'V1'], ['groups', 'V2']]) {
    const { repo, workItem, current, preview } = await setup(t, 'PAGE');
    const before = await prepareRuntimeReview(repo, workItem);
    const batch = await preview([change(kind), change('detail')]);
    assert.equal(batch.impact.route.action, 'return');
    await batch.apply();
    const work = current();
    assert.equal(work.visual.stage, phase);
    assert.equal(work.globalState, 'RETURN');
    assert.equal(work.revision, before.revision + 1);
    assert.equal(work.moduleChanges.length, 2);
    assert.deepEqual(work.globalVisualBaselineRef, before.globalVisualBaselineRef);
    assert.deepEqual(work.modulePlanDecisionRef, phase === 'V1' ? undefined : before.modulePlanDecisionRef);
    // 仅增删非显示组时，原主稿已获批，不能再要求用户签署相同的图。
    if (kind === 'groups') {
      const binding = { repo, workItem };
      await transitionWork({ ...binding, to: 'REVIEW', args: { 'return-resolution': '仅增补逻辑分组，原显示依据有效' } });
      await assert.rejects(targetBrief(binding, { mode: 'reuse', scope: 'local', reason: '保留原显示目标', composition: '新增可见的任务按钮' }), /mode=new/);
      await targetBrief(binding, { mode: 'reuse', scope: 'local', reason: '保留原显示目标' });
      const master = await targetStep(binding, 'master');
      const previous = await readWork(repo, before.productionGroupsRef.path);
      const { visualTarget, ...groups } = previous;
      assert.deepEqual(master.reviewManifestRef, visualTarget.reviewManifestRef);
      // 确认原样复用可交接到实施，但在最后一步换掉纯色填充也须重新出稿。
      await targetStep(binding, 'layout');
      const altered = structuredClone(groups);
      altered.groups[0].art[0].color = '#123456';
      const path = await putJson(repo, 'retained.json', altered);
      await assert.rejects(targetStep(binding, 'assets', undefined, path), /mode=new/);
      await putJson(repo, path, groups);
      await targetStep(binding, 'assets', undefined, path);
      await targetStep(binding, 'preview');
      const frozen = await targetStep(binding, 'freeze');
      await advanceVisual({ ...binding, to: 'V3', groups: frozen.productionGroupsRef.path });
      assert.equal(current().visual.stage, 'V3');
    }
  }
});

test('L2 旧方案票不能批准新差异，工坊集中展示，撤回与被替代的对象不进入本版', async t => {
  const { repo, workItem, current, preview, binding } = await setup(t, 'PAGE');
  await prepareFormalVisualFixture({ repo, workPath: workItem });
  const original = current();
  original.globalState = 'PROPOSAL';
  await putJson(repo, workItem, original);
  const old = await moduleDecision(repo, workItem, 'V1');
  const manifestPath = (await readWork(repo, old.path)).manifestRef.path;
  const first = change('feature');
  await (await preview([first, change('detail')])).apply();
  await assert.rejects(advanceVisual({ ...binding, to: 'V2', decision: old.path }), /确认|审阅/);
  const args = { workItemPath: workItem, manifestPath };
  const stale = await callStage5ReviewTool(repo, 'show_stage5_review', args);
  assert.equal(stale.moduleChangeSummary.impactPlan.rows.filter(row => row.action === 'review').length, 1);
  assert.deepEqual(stale.moduleChangeSummary.groups.map(row => row.title), ['待确认', '自动同步']);
  await (await preview([{ ...first, id: 'second', before: first.after, after: '新决定' }])).apply();
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: stale.token, decision: 'APPROVED' }));
  await (await preview([change('withdraw', 'remove', { object: '订单/detail', before: '新状态', after: '原状态' })])).apply();
  assert.deepEqual(current().moduleChanges.map(row => row.status), ['superseded', 'rejected', 'pending']);
  const fresh = await moduleDecision(repo, workItem, 'V1');
  await advanceVisual({ ...binding, to: 'V2', decision: fresh.path });
  assert.equal(current().visual.stage, 'V2');
});

test('共享实体增加可选字段追踪已登记消费者，改变实体语义只定位阶段 4', async t => {
  const { repo, workItem, current, preview } = await setup(t);
  const ref = await frozenReview(repo, await putJson(repo, 'peer-plan.json', { dataLayer: { globalData: { records: [{ id: 'account' }] } } }));
  const peer = await putJson(repo, '.workflow-control/work-items/other.json', { ...current(), workItemId: 'other', modulePlanRef: ref });
  const entity = { entityId: 'account', consumers: ['用户页'] };
  const batch = await preview([change('shared-add', 'nickname', entity)]);
  assert.equal(batch.impact.route.level, 'L2');
  assert.deepEqual(batch.impact.relatedWorkItems.map(row => row.workItemPath), [peer]);
  batch.plan.assessment.relatedWorkItems[0].action = 'keep';
  await putJson(repo, batch.spec, batch.plan);
  const before = current();
  await assert.rejects(batch.apply(), /keep.*other/);
  assert.deepEqual(current(), before);
  batch.plan.assessment.relatedWorkItems = [];
  await putJson(repo, batch.spec, batch.plan);
  await assert.rejects(batch.apply(), /尚未判断关联工作项/);
  assert.deepEqual((await preview([change('global-data', 'identity', entity)])).impact.route.upstream, [4]);
  await assert.rejects(preview([change('shared-add')]), /entityId/);
});
