import assert from 'node:assert/strict';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { rm, readFile } from 'node:fs/promises';
import test from 'node:test';
import { freezeTarget } from './target-fixture.mjs';
import { advanceVisual, assessChange, inspect, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { assertGroupDomains, checkGroupCoverage, revisionImpact } from '../../skills/app-workflow-control/scripts/runtime/module-production.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { loadReviewForWorkshop } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { approvePlan, moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';

/** 共享导航和两个互斥内容区，按引用组合，不复制整页。 */
function groupData(sourceRef) {
  return {
    groups: [
      { id: 'base', name: '共用骨架', kind: 'ui', stateIds: ['a', 'b'], dependsOn: [], sourceRef, variants: [{ stateId: 'b', difference: '第二步显示返回' }] },
      ...['a', 'b'].map(id => ({ id, name: '步骤 ' + id, kind: 'ui', stateIds: [id], dependsOn: ['base'], sourceRef })),
    ],
    states: ['a', 'b'].map(stateId => ({ stateId, groupIds: ['base', stateId] })),
  };
}

test('多步流程按组分批，局部变化只影响单步，共享变化覆盖全部消费者', () => {
  const plan = { entries: ['a', 'b'].map(id => ({ id, kind: 'state' })) };
  const data = groupData({ path: 'main.ts' });
  assert.deepEqual(checkGroupCoverage(plan, data), [['base'], ['a', 'b']]);
  assert.deepEqual(revisionImpact(data, ['a']), { groupIds: ['a'], stateIds: ['a'] });
  assert.deepEqual(revisionImpact(data, ['base']).stateIds, ['a', 'b']);
  assert.throws(() => checkGroupCoverage(plan, { ...data, states: data.states.slice(1) }), /覆盖/);
  data.groups[0].dependsOn.push('a');
  assert.throws(() => checkGroupCoverage(plan, data), /循环/);
  data.groups[0].dependsOn = [];
  data.groups[1].stateIds.push('b');
  assert.throws(() => checkGroupCoverage(plan, data), /双向/);
});

/** 推进、恢复和返修均从控制器响应读取模式要求，不把要求误当客户端开关。 */
function assertPersistentStep(result, stage) {
  assert.equal(result.metadata.workflowView.moduleStage, stage);
  assert.equal(result.metadata.workflowView.requestedExecutionMode, 'persistent');
  assert.match(result.next.join(''), new RegExp(stage + ' 使用 Codex 持续模式.*?/persistent'));
}

for (const type of ['PAGE', 'MODULE']) {
  test(type + ' 仅两端人工决定，运行交接冻结证据，退回后旧决定无效', async t => {
    const context = await createFixture({ type });
    const { repo, workPath } = context;
    t.after(() => rm(repo, { recursive: true, force: true }));
    const binding = { repo, workItem: workPath };
    if (type === 'PAGE') {
      const { plan } = await prepareFormalVisualFixture(context);
      assert.equal(plan.entries.find(row => row.kind === 'function').design.feedbackCases, undefined);
    } else {
      const work = await readWork(repo, workPath);
      work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
      const path = await putJson(repo, 'module.json', { schemaVersion: '1.0', workItemId: work.workItemId,
        productionAnalysis: productionAnalysisFixture('submit'),
        entries: [{ kind: 'function', id: 'submit', command: 'node --version', requirementId: 'fixture-requirement-1' }] });
      work.modulePlanRef = await frozenReview(repo, path);
      await putJson(repo, workPath, work);
    }
    assertPersistentStep(inspect(binding), 'V1');
    assertPersistentStep(await approvePlan(repo, workPath), 'V2');
    const work = await readWork(repo, workPath);
    const sourceRef = await frozenReview(repo, await put(repo, 'lib/component.dart'));
    const states = work.visual ? [{ stateId: 'ready', groupIds: ['main'] }] : [];
    const groups = await putJson(repo, 'production.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual?.modulePlanRef ?? work.modulePlanRef,
      groups: [{ id: 'main', name: '主体', kind: work.visual ? 'ui' : 'logic', ...(work.visual && { art: [] }), dependsOn: [], sourceRef, stateIds: states.map(row => row.stateId) }],
      states, noAssetsReason: '完全由原生组件实现',
    });
    await assert.rejects(advanceVisual({ ...binding, to: 'V4' }), /相邻/);
    assertPersistentStep(await advanceVisual({ ...binding, to: 'V3', groups: await freezeTarget(binding, groups) }), 'V3');
    await runEngineeringStage(context, 'V3');
    await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: {} }), /V4/);
    const review = await advanceVisual({ ...binding, to: 'V4' });
    assert.equal(review.metadata.workflowView.requestedExecutionMode, undefined);
    assert.doesNotMatch(review.next.join(''), /\/persistent/);
    assert.match(review.next.join(''), /停止自主推进.*用户确认/);
    assert.equal(inspect(binding).status, 'PASS');
    await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: {} }));
    const rejected = await moduleDecision(repo, workPath, 'V4', '请修改主体');
    const change = { scope: 'implementation', groupIds: ['main'], reason: '请修改主体' };
    const spec = await putJson(repo, 'revise.json', change);
    await assert.rejects(reviseModule({ ...binding, spec }), /assess-change/);
    const { basisVersion } = assessChange({ ...binding, spec }).metadata.impact;
    change.assessment = { basisVersion, ...(type === 'PAGE' ? {
      display: { adjust: [], verify: ['layout', 'size', 'position', 'input', 'adaptation', 'appearance'], reason: '修正已有交互，保留原布局约束' },
    } : { noDisplayReason: '内部逻辑调整，保持业务输出不变' }) };
    await putJson(repo, spec, change);
    assertPersistentStep(await reviseModule({ ...binding, spec }), 'V3');
    const revised = await readWork(repo, workPath);
    assert.equal(revised.visual?.stage ?? revised.moduleStage, 'V3');
    assert.equal(revised.modulePlanDecisionRef.path, work.modulePlanDecisionRef.path);
    await runEngineeringStage(context, 'V3');
    await advanceVisual({ ...binding, to: 'V4' });
    await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: { decision: rejected.path } }));
    const approved = await moduleDecision(repo, workPath, 'V4');
    await transitionWork({ ...binding, to: 'PASSED', args: { decision: approved.path } });
    await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
    assert.equal(inspect(binding).status, 'PASS');
    const done = await readWork(repo, workPath);
    await put(repo, done.evidenceRoot + '/runtime.json', '{}');
    assert.equal(inspect(binding).status, 'BLOCKED');
  });
}

test('两步表单模板符合分组合同，游戏场景与 HUD 独立交付', async () => {
  const base = new URL('../../skills/app-workflow-control/', import.meta.url);
  const schema = JSON.parse(await readFile(new URL('schemas/production-groups.schema.json', base), 'utf8'));
  const data = JSON.parse(await readFile(new URL('templates/production-groups.json', base), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.ok(validate(data), JSON.stringify(validate.errors));
  const [shell] = data.groups;
  const original = shell.art;
  for (const invalid of [undefined, [{ ...original[0], gradient: 'linear' }], [{ ...original[0], kind: 'shader' }],
    [{ ...original[0], color: '#FFFF' }], [{ target: '宝箱', kind: 'asset' }]]) {
    shell.art = invalid;
    assert.equal(validate(data), false);
  }
  shell.art = original;
  assert.deepEqual(checkGroupCoverage({ entries: data.states.map(({ stateId }) => ({ kind: 'state', id: stateId })) }, data),
    [['shell'], ['address', 'confirm']]);
  const world = { visual: { designRoute: 'world-3d', hud: { scopeIds: ['health'] } } };
  assert.throws(() => assertGroupDomains(world, data), /world/);
  data.groups[0].kind = 'world';
  assert.throws(() => assertGroupDomains(world, data), /hud/);
  data.groups[1].kind = 'hud';
  assert.doesNotThrow(() => assertGroupDomains(world, data));
  // 单独维护 HUD 时，分组仍须能识别 HUD，但世界与关卡不得随界面再次交付。
  const overlay = { gameMount: 'hud', visual: { designRoute: 'game-ui' } };
  assert.throws(() => assertGroupDomains(overlay, data), /world/);
  data.groups[0].kind = 'ui';
  assert.doesNotThrow(() => assertGroupDomains(overlay, data));
  data.groups[1].kind = 'ui';
  assert.throws(() => assertGroupDomains(overlay, data), /hud/);
  assert.throws(() => assertGroupDomains({}, data), /非视觉/);
  data.groups[1].stateIds = [];
  assert.equal(validate(data), false);
});

test('多步业务只返修指定组，保留共用组和 V1 决定，并重验新组合', async t => {
  const context = await createFixture({ type: 'MODULE' });
  const { repo, workPath } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const binding = { repo, workItem: workPath };
  const work = await readWork(repo, workPath);
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  const entries = ['flow', 'a', 'b'].map(id => ({
    id, kind: id === 'flow' ? 'function' : 'state', command: 'node --version', requirementId: 'fixture-requirement-1',
  }));
  work.modulePlanRef = await frozenReview(repo, await putJson(repo, 'plan.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, entries,
    productionAnalysis: productionAnalysisFixture('flow'),
  }));
  await putJson(repo, workPath, work);
  await approvePlan(repo, workPath);
  const original = await readWork(repo, workPath);
  const data = { schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.modulePlanRef,
    ...groupData(await frozenReview(repo, await put(repo, 'lib/flow.dart'))) };
  for (const group of data.groups) group.kind = 'logic';
  // 同一状态有两个逻辑组，明确由共享组执行流程，局部组只消费结果。
  data.groups[0].entryKeys = ['function:flow'];
  const groups = await putJson(repo, 'v2.json', data);
  await advanceVisual({ ...binding, to: 'V3', groups });
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  const stale = await moduleDecision(repo, workPath, 'V4');
  const change = { scope: 'production', groupIds: ['b'], reason: '第二步增加校验' };
  const spec = await putJson(repo, 'revise.json', change);
  const preview = assessChange({ ...binding, spec }).metadata.impact;
  assert.deepEqual(preview.groupIds, ['base', 'a', 'b']);
  // 三组共用文件，但只改第二步，其他两组仅需复验，禁止改动其分组记录。
  change.assessment = { basisVersion: preview.basisVersion, noDisplayReason: '校验逻辑保留返回值和界面状态',
    decisions: [{ groupIds: ['base', 'a'], action: 'verify', reason: '共用实现文件，复验路由和第一步' }] };
  await putJson(repo, spec, change);
  const result = await reviseModule({ ...binding, spec });
  assert.deepEqual(result.metadata.impact.assessment.directGroupIds, ['b']);
  assert.deepEqual(result.metadata.impact.stateIds, ['b']);
  const next = await readWork(repo, workPath);
  assert.equal(next.moduleStage, 'V2');
  assert.deepEqual(next.modulePlanDecisionRef, original.modulePlanDecisionRef);
  assert.equal(next.productionGroupsRef, undefined);
  data.groups[1].name = '未登记修改';
  const revision = await putJson(repo, 'v2-r2.json', data);
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: revision }), /超出本轮生产组范围/);
  data.groups[1].name = '步骤 a';
  data.groups[2].sourceRef = await frozenReview(repo, await put(repo, 'lib/validation.dart'));
  await putJson(repo, revision, data);
  await advanceVisual({ ...binding, to: 'V3', groups: revision });
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  await assert.rejects(transitionWork({ ...binding, to: 'PASSED', args: { decision: stale.path } }));
  const confirmed = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: confirmed.path } });
});

test('游戏场景从 V1 反馈决定到 V4 一次试玩，工坊给出关注点并保留原清单', async t => {
  const context = await createFixture({ type: 'SCENE', stack: 'cocos', designRoute: 'game-ui' });
  const { repo, workPath } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const binding = { repo, workItem: workPath };
  const { plan } = await prepareFormalVisualFixture(context);
  const { design } = plan.entries.find(row => row.kind === 'function' && row.id === 'open');
  assert.deepEqual(design.feedbackCases, [{
    event: 'enter', trigger: '玩家确认进入', targets: ['step:enter'], notice: 'none', mode: 'new', checks: [],
  }]);
  const production = await approvePlan(repo, workPath);
  assert.match(production.next.join(' '), /Game Feel.*Juice/);
  assert.match(production.next.join(' '), /游戏 App 禁用 SaaS.*均匀纯色.*gameStyle/);
  const handoff = await prepareImplementation(repo, workPath);
  assert.equal(handoff.visual.stage, 'V3');
  const groups = await readWork(repo, handoff.productionGroupsRef.path);
  assert.deepEqual(groups.groups[0].feedbackEvents.map(({ functionId, event }) => [functionId, event]), [['open', 'enter']]);
  assert.match(inspect(binding).next.join(' '), /module-runtime.*feedbackEvents/);
  const ready = await runEngineeringStage(context, 'V3');
  const runtime = (await readWork(repo, ready.evidenceRef.path)).items.find(item => item.category === 'module-runtime');
  const report = await readWork(repo, runtime.path);
  assert.deepEqual(report.observations[0].feedbackEvents, ['enter']);
  const painted = structuredClone(report);
  painted.observations[0].art[0].kind = 'gradient';
  await putJson(repo, runtime.path, painted);
  await assert.rejects(advanceVisual({ ...binding, to: 'V4' }), /只能登记纯色/);
  // 模拟主操作有结果却未观测到表现事件，不得以一般动作验证代替事件验证。
  const missing = structuredClone(report);
  delete missing.observations[0].feedbackEvents;
  await putJson(repo, runtime.path, missing);
  await assert.rejects(advanceVisual({ ...binding, to: 'V4' }), /缺少反馈事件/);
  await putJson(repo, runtime.path, report);
  await advanceVisual({ ...binding, to: 'V4' });
  const approval = await moduleDecision(repo, workPath, 'V4');
  const record = await readWork(repo, approval.path);
  // 工坊展示实测入口，原始审阅清单仍保留用户提交的说明。
  const work = loadWork(repo, workPath);
  const { items, manifest } = loadReviewForWorkshop(repo, work, record.manifestRef.path, 'runtime-acceptance');
  assert.equal(items.length, 1);
  assert.equal(manifest.items[0].description, '验证各操作状态及恢复');
  assert.match(items[0].deliverySummary.entry, /从首页进入测试模块/);
  assert.doesNotMatch(items[0].description, /从首页进入测试模块/);
  assert.match(items[0].descriptionHtml, /试玩关注点[\s\S]*接收输入后立即切换.*入口高亮.*保留状态文字/);
  assert.equal((items[0].description.match(/试玩关注点/g) ?? []).length, 1);
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: approval.path } });
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  assert.equal(inspect(binding).status, 'PASS');
});
