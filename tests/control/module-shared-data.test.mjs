import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assertModuleGlobalData } from '../../skills/app-workflow-control/scripts/runtime/foundation-data.mjs';
import { callEntityPanelTool } from '../../skills/app-workflow-control/scripts/runtime/module-entity-panel-tools.mjs';
import { assertFinalizedModuleEntityReview } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review.mjs';
import { assertNewSharedIds, publishedModuleEntities } from '../../skills/app-workflow-control/scripts/runtime/module-shared-data.mjs';
import { advanceVisual, assessChange, initializeWork, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { bindImplementation, createFixture, frozenReview, prepareFormalVisualFixture, putFoundationDataFixture, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { approvePlan, moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { productionAnalysisFixture, withModuleEntityReview } from './module-rules-fixture.mjs';

/** 完整共享定义与阶段 4 使用同一组权威和恢复字段，验收落在本模块实际条目。 */
function orderRecord() {
  return { id: 'order', meaning: '提交后的订单', identity: '订单号', owner: '下单模块', source: '提交结果',
    access: '下单入口写入，订单列表只读', persistence: '订单库', lifecycle: '下单至归档', consumers: ['订单列表'],
    fields: [{ id: 'number', type: 'string', meaning: '订单号' }], verification: { kind: 'function', id: 'feature' } };
}

/** 每个用例都通过真实控制器创建独立工作项，审阅令牌只在临时项目中使用。 */
async function setup(t) {
  const { repo, workPath: workItem } = await createFixture({ type: 'MODULE', id: 'checkout' });
  const previous = process.env.V1_ENTITY_REVIEW_LINKS_DIR;
  process.env.V1_ENTITY_REVIEW_LINKS_DIR = join(repo, 'entity-tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.V1_ENTITY_REVIEW_LINKS_DIR;
    else process.env.V1_ENTITY_REVIEW_LINKS_DIR = previous;
    await rm(repo, { recursive: true, force: true });
  });
  const consumer = await initializeWork({ repo, args: { id: 'orders', type: 'MODULE', stack: 'flutter', objective: '展示订单' } });
  return { repo, workItem, consumer: consumer.metadata.workItemPath };
}

/** 只准备 V1 合同，逐项实体确认由真实的模块整卡审批产生。 */
async function preparePlan(repo, path, dataLayer) {
  const work = loadWork(repo, path);
  const plan = { schemaVersion: '1.0', workItemId: work.workItemId, productionAnalysis: productionAnalysisFixture('feature'),
    entries: [{ kind: 'function', id: 'feature', requirementId: 'fixture-requirement-1', command: 'node --version' }], dataLayer };
  work.modulePlanRef = await frozenReview(repo, await putJson(repo, work.workItemId + '/plan.json', plan));
  work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
  work.globalState = 'PROPOSAL';
  await putJson(repo, path, work);
  return plan;
}

/** 先执行实际影响分析，再通过锁内登记保留名称；不手写变更状态或历史事件。 */
async function register(repo, workItem, kind = 'shared-new') {
  const work = loadWork(repo, workItem);
  const plan = { reason: '订单列表需要回读', paths: ['lib/' + work.workItemId + '.dart'], changes: [{
    kind, id: 'share-order', entityId: 'order', object: '订单', source: '订单列表需求', consumers: ['订单列表'],
    before: '仅下单时可见', after: '订单列表可读', verification: ['提交后打开列表核实订单号'],
  }] };
  const spec = await putJson(repo, work.workItemId + '/change.json', plan);
  const { impact } = assessChange({ repo, workItem, spec }).metadata;
  if (kind === 'shared-add') {
    // 从消费方提交扩展时，即使提供方从未反向引用消费者，也必须复核原始定义。
    const source = await readWork(repo, work.modulePlanRef.path);
    assert.deepEqual(impact.relatedWorkItems.map(row => row.workItemPath), [source.dataLayer.moduleData[0].workItemPath]);
  }
  assert.equal(impact.route.level, 'L2');
  assert.equal(impact.route.phase, 'V1');
  plan.assessment = { basisVersion: impact.basisVersion, noDisplayReason: '数据服务内部交接', decisions: [],
    relatedWorkItems: impact.relatedWorkItems.map(item => ({ workItemPath: item.workItemPath, action: 'verify', reason: '复核读取' })) };
  await putJson(repo, spec, plan);
  await reviseModule({ repo, workItem, spec });
  return loadWork(repo, workItem);
}

/** 实体终审与来源核验分别检查用户决定和共享引用，正式页面沿用同一份有效引用。 */
async function verifyVisualConsumer(repo, layer) {
  const page = await initializeWork({ repo, args: { id: 'history', stack: 'flutter', type: 'PAGE', objective: '查询历史订单' } });
  const workPath = page.metadata.workItemPath;
  const { plan, planPath } = await prepareFormalVisualFixture({ repo, workPath });
  const reviewed = withModuleEntityReview({ ...plan, dataLayer: layer });
  const [ref] = layer.moduleData;
  const work = loadWork(repo, workPath);
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(reviewed));
  for (const [patch, reason] of [[{ id: 'local' }, /未生效/], [{ workItemPath: workPath }, /不能引用自身/]]) {
    const changed = { ...layer, moduleData: [{ ...ref, ...patch }] };
    assert.throws(() => assertModuleGlobalData(repo, work, { ...reviewed, dataLayer: changed }), reason);
  }
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, planPath, reviewed));
  await putJson(repo, workPath, work);
  await approvePlan(repo, workPath);
  assert.equal(loadWork(repo, workPath).visual.stage, 'V2');
}

test('新增共享定义必须经过 V1 真实批准和 V4 验收后才可按实体引用和扩展', async t => {
  const { repo, workItem, consumer } = await setup(t);
  const record = orderRecord();
  const plan = await preparePlan(repo, workItem, { records: [record, { ...record, id: 'local' }] });
  const pending = await register(repo, workItem);
  assert.deepEqual(publishedModuleEntities(repo, pending), []);
  const reference = { workItemPath: workItem, id: record.id };
  const layer = { records: [], noDataReason: '只读订单', moduleData: [reference] };
  const reader = loadWork(repo, consumer);
  /** 使用同一消费工作项逐个替换引用条件，避免误把另一门禁的报错判为匹配。 */
  const verify = (dataLayer, work = reader) => assertModuleGlobalData(repo, work, { dataLayer });
  assert.throws(() => verify(layer), /未通过来源模块 V4/);
  await prepareImplementation(repo, workItem);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  const decision = await moduleDecision(repo, workItem, 'V4');
  assert.throws(() => verify(layer), /未通过来源模块 V4/);
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: decision.path } });
  const accepted = loadWork(repo, workItem);
  assert.deepEqual(publishedModuleEntities(repo, accepted), [{ id: 'order', record }]);
  assert.doesNotThrow(() => verify(layer));
  assert.doesNotThrow(() => verify({ ...layer, moduleData: [{ ...reference, fields: ['number'], purpose: '展示订单号' }] }));
  for (const fields of [[], ['number', 'number'], ['missing'], 'number']) {
    assert.throws(() => verify({ ...layer, moduleData: [{ ...reference, fields }] }), /存在且不重复的字段/);
  }
  assert.throws(() => verify({ ...layer, moduleData: [{ ...reference, purpose: ' ' }] }), /用途须为非空/);
  assert.throws(() => verify({ ...layer, moduleData: [{ ...reference, workItemPath: consumer }] }), /不能引用自身/);
  const changed = { ...plan, dataLayer: { records: [{ ...record, meaning: '提交成功的订单' }] } };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, accepted, changed));
  changed.dataLayer.records[0].id = 'unregistered';
  assert.throws(() => assertModuleGlobalData(repo, accepted, changed), /唯一、同名的 V1 定义/);
  for (const patch of [{ projectId: 'elsewhere' }, { stack: 'expo' }, { productProjectRef: { path: 'project.json' } }]) {
    assert.throws(() => verify(layer, { ...reader, ...patch }), /同一基线/);
  }
  assert.throws(() => verify({ ...layer, records: [record] }), /与本地定义或全局引用冲突/);
  assert.throws(() => verify({ ...layer, globalData: { records: [{ id: 'order' }] } }), /与本地定义或全局引用冲突/);
  assert.throws(() => verify({ ...layer, moduleData: [reference, reference] }), /唯一实体 ID/);
  assert.doesNotThrow(() => verify(structuredClone(layer)));
  assert.throws(() => verify({ ...layer, moduleData: [{ ...reference, id: 'local' }] }), /未生效/);
  await preparePlan(repo, consumer, layer);
  const extension = await register(repo, consumer, 'shared-add');
  assert.throws(() => verify({ records: [] }, extension), /共享扩展必须引用/);
  await prepareImplementation(repo, consumer);
  assert.equal(loadWork(repo, consumer).moduleStage, 'V3');
  await verifyVisualConsumer(repo, layer);
  // 不能只凭 effective 放行，验收记录和批准决定也要保持有效。
  const run = await readWork(repo, accepted.moduleRunRef.path);
  await putJson(repo, accepted.moduleRunRef.path, { ...run, evidence: [] });
  assert.throws(() => verify(layer), /冻结记录缺少当前证据清单/);
  await putJson(repo, accepted.moduleRunRef.path, run);
  const approval = await readWork(repo, accepted.modulePlanDecisionRef.path);
  await putJson(repo, accepted.modulePlanDecisionRef.path, { ...approval, decision: 'REJECTED' });
  assert.throws(() => verify(layer), /与工坊实际提交记录不一致/);
  // 先验证单改决定会被回执识别，再模拟真实拒绝，确保共享定义确实需要批准。
  const slotPath = accepted.reviewStageRoots.V1 + '/stage5-card-reviews/' + approval.slotKey + '.json';
  const slot = await readWork(repo, slotPath);
  slot.submission.decision = 'REJECTED';
  await putJson(repo, slotPath, slot);
  assert.throws(() => verify(layer), /需要当前版本的人工确认/);
});

test('登记和冻结均拒绝重名、缺失定义、不完整契约和虚构的验收条目', async t => {
  const { repo, workItem, consumer } = await setup(t);
  const record = orderRecord();
  const plan = await preparePlan(repo, workItem, { records: [record] });
  const work = await register(repo, workItem);
  await assert.rejects(register(repo, consumer), /已由模块/);
  assert.throws(() => assertNewSharedIds(repo, work, ['order', 'order']), /重复/);
  /** 保持审批和登记依据不变，分别破坏定义中的必要字段。 */
  const verify = records => assertModuleGlobalData(repo, work, { ...plan, dataLayer: { records } });
  assert.throws(() => verify([]), /唯一、同名的 V1 定义/);
  assert.throws(() => verify([record, record]), /唯一、同名的 V1 定义/);
  assert.throws(() => verify([{ ...record, consumers: ['其他模块'] }]), /消费者与变更登记不一致/);
  assert.throws(() => verify([{ ...record, verification: { kind: 'function', id: 'missing' } }]), /验收条目/);
  assert.throws(() => verify([{ ...record, fields: [] }]), /字段必须登记/);
  for (const key of ['identity', 'source', 'owner', 'access', 'persistence', 'lifecycle']) {
    assert.throws(() => verify([{ ...record, [key]: '' }]), /缺少内容/);
  }
});

test('未声明 globalData 时也不能覆盖阶段 4 已冻结的同名实体', async t => {
  const { repo, workItem } = await setup(t);
  const created = await initializeWork({ repo, args: { id: 'core', stack: 'flutter', type: 'FOUNDATION', objective: '订单基础工程' } });
  const workPath = created.metadata.workItemPath;
  const work = loadWork(repo, workPath);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(repo, workPath, work);
  await bindImplementation({ repo, work, workPath, stage: 'foundation' });
  await putFoundationDataFixture(repo, work, [{ ...orderRecord(), verification: 'fixture-flow' }]);
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { token: card.token, reviewVersion: card.reviewVersion, action: 'finalize' });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  const frozen = loadWork(repo, workPath);
  await assert.rejects(register(repo, workItem), /已由阶段 4 定义/);
  assert.deepEqual(loadWork(repo, workPath), frozen);
  assert.equal(loadWork(repo, workItem).moduleChanges, undefined);
});

test('共享定义方新增可选字段后工程核验生效，只读旧字段的消费方保留原绑定', async t => {
  const { repo, workItem, consumer } = await setup(t);
  const record = orderRecord();
  const plan = await preparePlan(repo, workItem, { records: [record] });
  await register(repo, workItem);
  await prepareImplementation(repo, workItem);
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  const decision = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: decision.path } });
  const first = loadWork(repo, workItem);
  assert.deepEqual(publishedModuleEntities(repo, first), [{ id: record.id, record }]);
  const link = { id: record.id, workItemPath: workItem, fields: ['number'], purpose: '展示订单号' };
  const layer = { records: [], noDataReason: '只读订单', moduleData: [link] };
  await preparePlan(repo, consumer, layer);
  const reader = loadWork(repo, consumer);
  const input = { reason: '订单归档记录状态', paths: ['lib/checkout.dart'], changes: [{
    kind: 'shared-add', id: 'order-status', entityId: 'order', fields: ['status'], object: '订单归档状态',
    before: '未提供', after: '可读取', source: '订单归档需求', consumers: ['订单列表'], verification: ['核对归档状态'],
  }] };
  const spec = await putJson(repo, 'checkout/extend.json', input);
  const { impact } = assessChange({ repo, workItem, spec }).metadata;
  assert.deepEqual(impact.relatedWorkItems, []);
  input.assessment = { basisVersion: impact.basisVersion, noDisplayReason: '无显示变化', decisions: [], relatedWorkItems: [] };
  await putJson(repo, spec, input);
  await reviseModule({ repo, workItem, spec });
  const next = loadWork(repo, workItem);
  record.fields.push({ id: 'status', type: 'string', meaning: '归档状态', optional: true });
  next.modulePlanRef = await frozenReview(repo, await putJson(repo, 'checkout/next-plan.json', plan));
  await putJson(repo, workItem, next);
  await advanceVisual({ repo, workItem, to: 'V2' });
  const groups = await readWork(repo, first.productionGroupsRef.path);
  groups.modulePlanRef = next.modulePlanRef;
  await advanceVisual({ repo, workItem, to: 'V3', groups: await putJson(repo, 'checkout/next-groups.json', groups) });
  assert.doesNotThrow(() => assertModuleGlobalData(repo, reader, { dataLayer: layer }));
  await runEngineeringStage({ repo, workPath: workItem }, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  await transitionWork({ repo, workItem, to: 'PASSED', args: {} });
  const current = loadWork(repo, workItem);
  assert.ok(current.moduleIncrementRef && current.moduleVerificationRef);
  assert.equal(current.modulePlanDecisionRef, undefined);
  assert.equal(current.moduleAcceptanceRef, undefined);
  const [published] = publishedModuleEntities(repo, current);
  assert.deepEqual(published.record, record);
  assert.equal(published.id, record.id);
  assert.doesNotThrow(() => assertModuleGlobalData(repo, reader, { dataLayer: layer }));
  assert.deepEqual(loadWork(repo, consumer), reader);
  link.fields = ['status'];
  // 提供方已发布更新，消费者无需手动重建字段引用。
  assert.doesNotThrow(() => assertModuleGlobalData(repo, reader, { dataLayer: layer }));
});
