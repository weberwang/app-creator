import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { freezeTarget } from './target-fixture.mjs';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { readAppWorkshopStage } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-stage-output.mjs';
import { workshopUIPlan } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-preview-summary.mjs';
import { groupChangeScope } from '../../skills/app-workflow-control/scripts/runtime/change-groups.mjs';
import { assertUIObservations, assertUIPlan, assertUIProduction, uiGuidance } from '../../skills/app-workflow-control/scripts/runtime/module-ui.mjs';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';
import { continuationInstruction } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { loadManifest, loadReviewForWorkshop } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { advanceVisual, assessChange, inspect, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { moduleDecision } from './module-phase-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';

/** 方案片段与生产分组模板使用同一组元素和输入目标。 */
function pagePlan() {
  return {
    entries: [{ kind: 'element', id: 'confirm', assembly: 'dynamic-container' }],
    inputTargets: [{ id: 'phone', platform: 'mobile', primary: 'touch', interaction: '点击选择，纵向滑动时取消点击' }],
  };
}

/** 同一条目模板可跨多个状态复用，不按样本数建立正式组件组。 */
function cart(id = 'confirm', source = 'orders') {
  return { id, name: '商品行', kind: 'ui', stateIds: ['ready'], dependsOn: source === id ? [] : [source],
    assembly: 'dynamic-container', inputTargets: ['phone'], dynamic: {
      source: 'data', container: '可复用纵向列表', dataSource: source, rule: '按稳定键更新并保留选中行',
      templates: [{ collection: '/lines', templateId: 'order-line', itemKey: 'lineId' }],
    } };
}

/** 从控制器和工坊续作两个入口验证，避免规则只在独立参考资料中可见。 */
test('显示层在方案、交接和实现阶段区分编辑器制作与按需实例化', () => {
  const base = { workItemType: 'DISPLAY_LAYER', stageId: 'scene-production', globalState: 'IMPLEMENTING', workflowMode: 'standard' };
  /** 模拟接手不同进度的工作项，只读取执行者实际收到的提示。 */
  function guide(stack, stage, changes = {}) {
    return response({ status: 'PASS', work: { ...base, stack, visual: { stage }, ...changes } }).next.join(' ');
  }
  for (const stack of ['unity', 'cocos', 'roblox']) {
    assert.match(guide(stack, 'V1', { globalState: 'PROPOSAL' }), /固定节点.*动态部分的依据/);
    assert.match(guide(stack, 'V2'), /模板内部层级与宿主挂载点/);
    assert.match(guide(stack, 'V3'), /禁止运行时逐个拼装固定控件.*保存并重开回读.*editorSources/);
    assert.doesNotMatch(guide(stack, 'V4'), /editorSources/);
    assert.doesNotMatch(guide(stack, 'V3', { visual: undefined, moduleStage: 'V3', workItemType: 'MODULE' }), /editor-display-authoring/);
  }
  assert.doesNotMatch(guide('phaser', 'V3'), /editorSources/);
  assert.doesNotMatch(guide('flutter', 'V3', { visual: { stage: 'V3', designIntent: 'proposal' } }), /editor-display-authoring/);
  const record = { stage: 'V2', kind: 'formal-design', reviewId: 'visual-target' };
  const entry = { node: 'scene-production/V2/formal-design', source: {}, intent: 'advance' };
  const work = { ...base, stack: 'unity', visual: { stage: 'V2' } };
  assert.match(continuationInstruction(entry, work, record), /按需实例化模板/);
  assert.doesNotMatch(continuationInstruction({ ...entry, intent: 'revise' }, work, record), /按需实例化模板/);
});

test('平台惯例按设备选择，可记录真实例外，静态展示和非视觉服务无额外要求', () => {
  const plan = pagePlan();
  assert.doesNotThrow(() => assertUIPlan(plan));
  const target = plan.inputTargets[0];
  for (const [platform, primary] of [['mobile', 'touch'], ['desktop', 'pointer'], ['desktop', 'keyboard'],
    ['tv', 'remote'], ['tv', 'gamepad'], ['console', 'gamepad'], ['device', 'hardware'], ['device', 'touch']]) {
    assert.doesNotThrow(() => assertUIPlan({ entries: [], inputTargets: [{ ...target, platform, primary }] }));
  }
  /** 只替换目标，其他方案保持不变，便于定位非法输入。 */
  function check(patch) {
    assertUIPlan({ ...plan, inputTargets: [{ ...target, ...patch }] });
  }
  for (const patch of [{ primary: 'pointer' }, { primary: 'keyboard', reason: ' ' }, { platform: 'other' }]) {
    assert.throws(() => check(patch), /reason/);
  }
  for (const patch of [{ platform: '__proto__' }, { primary: 'unknown' }, { id: ' pad' }, { interaction: '' }]) {
    assert.throws(() => check(patch));
  }
  assert.doesNotThrow(() => check({ primary: 'gamepad', reason: '仅用于插入手柄的专用掌机' }));
  assert.throws(() => assertUIPlan({ ...plan, inputTargets: [target, target] }), /唯一/);
  assert.throws(() => assertUIPlan({ ...plan, inputTargets: [] }), /实际操作设备/);
  assert.throws(() => assertUIPlan({ entries: [], inputTargets: [target] }, false), /可见模块/);
  assert.throws(() => assertUIPlan({ entries: [{ kind: 'state', assembly: 'dynamic-container' }] }), /element/);
  assert.throws(() => assertUIPlan({ entries: [{ kind: 'element', assembly: 'list' }] }), /assembly/);
  assert.doesNotThrow(() => assertUIPlan({ entries: [{ kind: 'element', id: 'score' }] }));
  assert.doesNotThrow(() => assertUIPlan({ entries: [{ kind: 'function', id: 'save' }] }, false));
  assert.equal(uiGuidance({ stack: 'nodejs', workItemType: 'MODULE' }, 'V2'), undefined);
  assert.equal(uiGuidance({ visual: { designIntent: 'proposal' } }, 'V1'), undefined);
});

test('工坊送审前发现输入方案错误，避免批准后再为同一方案返工', async t => {
  const { repo, work, workPath, manifest, call, save } = await setup(t);
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, ...pagePlan() };
  plan.entries.push({ kind: 'function', id: 'select' });
  plan.productionAnalysis = productionAnalysisFixture('select');
  const item = manifest.items[0];
  /** 送审时将原有设计图与本轮编辑的方案重新绑定。 */
  async function preview() {
    const ref = await frozenReview(repo, await putJson(repo, 'approval/device.json', plan));
    work.visual.modulePlanRef = ref;
    await putJson(repo, workPath, work);
    await save({ items: [{ ...item, artifacts: [...item.artifacts.slice(0, -1), ref] }] });
    return call('show_stage5_review');
  }
  plan.inputTargets[0].primary = 'pointer';
  await assert.rejects(preview(), /主要输入的依据/);
  plan.inputTargets[0].primary = 'touch';
  plan.entries[0].kind = 'step';
  await assert.rejects(preview(), /element/);
  plan.entries[0].kind = 'element';
  const card = await preview();
  assert.match(card.items[0].description, /数据容器 1 组.*移动端.*触摸/);
});

test('V2 同名容器必须声明可追踪的数据源，平台输入由实际显示组承接', () => {
  const plan = pagePlan();
  const data = { id: 'orders', kind: 'data' };
  /** 在同一计划上测试各种来源和分组归属。 */
  const check = (group, upstream = data) => assertUIProduction('.', plan, { groups: [group, upstream] });
  assert.doesNotThrow(() => check(cart()));
  assert.doesNotThrow(() => check({ ...cart(), kind: 'hud' }));
  assert.doesNotThrow(() => check(cart('confirm', 'confirm')));
  for (const kind of ['logic', 'service', 'world']) assert.doesNotThrow(() => check(cart(), { ...data, kind }));
  for (const group of [cart('wrong'), { ...cart(), assembly: 'fixed' }, { ...cart(), assembly: undefined }]) {
    assert.throws(() => check(group), /同名/);
  }
  assert.throws(() => check({ ...cart(), dependsOn: [] }), /dataSource/);
  assert.throws(() => check(cart(), { ...data, kind: 'asset' }), /dataSource/);
  assert.throws(() => check({ ...cart(), kind: 'world' }), /关卡合同/);
  assert.throws(() => check({ id: 'confirm', kind: 'ui', inputTargets: ['phone'] }), /缺少.*数据容器/);
  assert.throws(() => check({ id: 'confirm', kind: 'ui', instanceId: 'one' }), /动态实例/);
  assert.throws(() => check({ ...cart(), inputTargets: ['mouse'] }), /未登记输入目标/);
  assert.throws(() => check({ ...cart(), inputTargets: ['phone', 'phone'] }), /不重复/);
  assert.throws(() => check({ ...cart(), inputTargets: undefined }), /缺少负责操作/);
  assert.throws(() => check(cart(), { ...data, inputTargets: ['phone'] }), /实际操作/);
  assert.doesNotThrow(() => assertUIProduction('.', { ...plan, entries: [] }, { groups: [
    { id: 'board', kind: 'world', inputTargets: ['phone'] }, { id: 'status', kind: 'hud' },
  ] }));
});

test('V3 数据与输入观察可跨状态合并，不能借用其他组的运行结果', () => {
  const groups = [cart(), { id: 'header', kind: 'ui', inputTargets: ['phone'] }];
  groups[0].inputTargets.push('desktop');
  const empty = { groupId: 'confirm', itemCounts: [0], inputTargets: ['desktop'] };
  const full = { groupId: 'confirm', itemCounts: [1, 20, 19], inputTargets: ['phone'] };
  const header = { groupId: 'header', inputTargets: ['phone'] };
  /** 此处专测汇总，组、状态和真实输出的绑定由原生报告测试覆盖。 */
  const check = (...rows) => assertUIObservations({ groups }, rows);
  assert.doesNotThrow(() => check(empty, full, header));
  assert.throws(() => check(empty, header), /实际生成/);
  assert.throws(() => check(full, header), /缺少实际输入.*desktop/);
  assert.throws(() => check(empty, full), /header.*缺少实际输入/);
  assert.throws(() => check(empty, full, { ...header, itemCounts: [1] }), /itemCounts/);
  for (const invalid of [[-1], [1.5], ['2'], [Number.MAX_SAFE_INTEGER + 1], [], 1, null]) {
    assert.throws(() => check({ ...empty, itemCounts: invalid }, full, header), /itemCounts/);
  }
  for (const invalid of [['phone', 'phone'], ['desktop'], [], 'phone']) {
    assert.throws(() => check(empty, full, { ...header, inputTargets: invalid }), /inputTargets|未登记输入/);
  }
});

test('分组模板与机器合同一致，固定项、世界装配和服务不能接收界面实例字段', async () => {
  const base = new URL('../../skills/app-workflow-control/', import.meta.url);
  const schema = JSON.parse(await readFile(new URL('schemas/production-groups.schema.json', base), 'utf8'));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  const data = JSON.parse(await readFile(new URL('templates/production-groups.json', base), 'utf8'));
  assert.ok(validate(data), JSON.stringify(validate.errors));
  assert.doesNotThrow(() => assertUIProduction('.', pagePlan(), data, { producing: true }));
  const dynamic = data.groups.find(group => group.assembly === 'dynamic-container').dynamic;
  for (const patch of [{ assembly: undefined }, { assembly: 'fixed' }, { dynamic: undefined }, { instances: [] },
    { kind: 'world' }, { kind: 'data' }, { inputTargets: ['phone', 'phone'] }, { inputTargets: [] },
    { dynamic: { ...dynamic, container: '  ' } }, { dynamic: { ...dynamic, source: 'level-data' } },
    { dynamic: { ...dynamic, samples: [] } }, { dynamic: { ...dynamic, templates: [] } },
    ...[{ itemKey: 'Index' }, { itemKey: '$INDEX' }, { templateId: undefined }, { collection: 'items' }, { collection: '/~2' }]
      .map(change => ({ dynamic: { ...dynamic, templates: [{ ...dynamic.templates[0], ...change }] } }))]) {
    const modified = structuredClone(data);
    Object.assign(modified.groups.at(-1), patch);
    assert.equal(validate(modified), false, JSON.stringify(patch));
  }
});

test('修改供数和条目模板追踪跨状态消费者，单纯共用输入设备不扩散影响', async t => {
  const { repo } = await createFixture({ type: 'PAGE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const groups = [
    { id: 'orders', stateIds: [], kind: 'data', dependsOn: [] }, cart(),
    { ...cart('recent', 'recent'), stateIds: ['history'] },
    { id: 'unrelated', kind: 'ui', inputTargets: ['phone'], stateIds: ['help'], dependsOn: [] },
  ].map(group => ({ ...group, sourceRef: { path: 'src/' + group.id + '.ts' } }));
  const states = groups.slice(1).map(group => ({ stateId: group.stateIds[0], groupIds: [group.id] }));
  const initial = groupChangeScope(repo, { groups, states }, ['orders']);
  assert.deepEqual(initial.groupIds, ['orders', 'confirm', 'recent']);
  assert.deepEqual(initial.groups.at(-1).relations, ['same-template']);
  assert.deepEqual(initial.stateIds, ['ready']);
  const expanded = groupChangeScope(repo, { groups, states }, ['orders'], ['recent']);
  assert.deepEqual(expanded.stateIds, ['ready', 'history']);
});

test('正式页面从 V1 集合进入 V2，V3 拒绝缺失的观察，V4 沿原卡验收并可追踪数据影响', async t => {
  const context = await createFixture({ id: 'checkout', type: 'PAGE' });
  const { repo, workPath } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const binding = { repo, workItem: workPath };
  await prepareFormalVisualFixture(context);
  const work = await readWork(repo, workPath);
  work.globalState = 'PROPOSAL';
  const planPath = work.visual.modulePlanRef.path;
  const plan = await readWork(repo, planPath);
  const ui = pagePlan();
  plan.entries.push({ ...ui.entries[0], description: '按订单快照生成列表', acceptance: '商品和选择一致',
    requirementId: 'fixture-requirement-1', command: 'node --version' });
  plan.inputTargets = ui.inputTargets;
  // 自由文本和文件信息只留在正式方案，不进入工坊的自动摘要。
  plan.inputTargets[0].interaction += '，详见 private/example.md';
  await putJson(repo, planPath, plan);
  work.visual.modulePlanRef = await frozenReview(repo, planPath);
  await putJson(repo, workPath, work);
  assert.match(inspect(binding).next.join(' '), /dynamic-container.*inputTargets.*触摸/);
  const first = await moduleDecision(repo, workPath, 'V1');
  const v1 = loadManifest(repo, work, (await readWork(repo, first.path)).manifestRef.path, 'module-plan');
  assert.match(v1.items[0].description, /数据容器 1 组.*移动端.*触摸/);
  assert.doesNotMatch(v1.items[0].description, /private/);
  assert.doesNotMatch(v1.manifest.items[0].description ?? '', /数据容器 1 组/);
  const v2 = await advanceVisual({ ...binding, to: 'V2', decision: first.path });
  assert.match(v2.next.join(' '), /稳定键/);
  const snapshot = await putJson(repo, 'orders.json', { lines: [{ lineId: 'a' }] });
  const items = { ...cart(), art: [], sourceRef: await frozenReview(repo, await put(repo, 'lib/cart.dart')) };
  items.dynamic.samples = [await frozenReview(repo, snapshot)];
  const orders = { id: 'orders', name: '订单数据', kind: 'data', dependsOn: [], stateIds: [],
    sourceRef: await frozenReview(repo, await put(repo, 'lib/order.dart')) };
  const input = {
    schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual.modulePlanRef,
    groups: [orders, items], states: [{ stateId: 'ready', groupIds: ['confirm'] }], noAssetsReason: '原生列表',
  };
  const groups = await putJson(repo, 'production.json', input);
  // 同路径更新订单样本不用重写分组，缺失样本仍应在进入视觉目标校验前拦截。
  await rm(join(repo, snapshot));
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups }), /confirm 的配置样本不存在/);
  await putJson(repo, snapshot, { lines: [{ lineId: 'b' }] });
  const v3 = await advanceVisual({ ...binding, to: 'V3', groups: await freezeTarget(binding, groups) });
  assert.match(v3.next.join(' '), /itemCounts.*inputTargets/);
  const ready = await runEngineeringStage(context, 'V3');
  const runtime = (await readWork(repo, ready.evidenceRef.path)).items.find(item => item.category === 'module-runtime');
  const report = await readWork(repo, runtime.path);
  for (const [field, reason] of [['itemCounts', /实际生成/], ['inputTargets', /缺少实际输入/]]) {
    const missing = structuredClone(report);
    delete missing.observations.find(row => row.groupId === 'confirm')[field];
    await putJson(repo, runtime.path, missing);
    await assert.rejects(advanceVisual({ ...binding, to: 'V4' }), reason);
  }
  await putJson(repo, runtime.path, report);
  await advanceVisual({ ...binding, to: 'V4' });
  // V4 送审会沿真实工作项路径复查 V1 决定和运行证据。
  const active = loadWork(repo, workPath);
  const options = { stageId: 'scene-production', workItemPath: workPath, visualStage: 'V4' };
  const detail = await readAppWorkshopStage(repo, options);
  const notes = detail.summaries.filter(row => row.title === '数据展示与操作');
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /数据容器 1 组.*移动端.*触摸/);
  assert.doesNotMatch(JSON.stringify(notes), /private/);
  const spec = await putJson(repo, 'change.json', { scope: 'production', reason: '增加商品说明', groupIds: ['orders'] });
  const impact = assessChange({ ...binding, spec }).metadata.impact;
  assert.ok(impact.groups.some(row => row.id === 'confirm' && row.relations.includes('consumer')));
  const final = await moduleDecision(repo, workPath, 'V4');
  const card = loadReviewForWorkshop(repo, active, (await readWork(repo, final.path)).manifestRef.path, 'runtime-acceptance');
  assert.equal(card.items.length, 1);
  assert.match(card.items[0].descriptionHtml, /数据容器 1 组.*移动端.*触摸/);
  assert.doesNotMatch(card.items[0].description, /private/);
  assert.equal(card.manifest.items[0].description, '验证各操作状态及恢复');
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: final.path } });
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  assert.equal(inspect(binding).status, 'PASS');
  assert.equal(workshopUIPlan(repo, { ...active, invalidatedRefs: [{ path: planPath }] }), null);
  await putJson(repo, planPath, { ...plan, inputTargets: [] });
  assert.equal(workshopUIPlan(repo, active), null);
});
