import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { describeDelivery } from '../../skills/app-workflow-control/scripts/runtime/delivery-plan.mjs';
import { checkGameContentScope } from '../../skills/app-workflow-control/scripts/runtime/game-content-plan.mjs';
import { reviewModuleContent } from '../../skills/app-workflow-control/scripts/runtime/game-content-review.mjs';
import { expansionGroup, gameContentProgress } from '../../skills/app-workflow-control/scripts/runtime/game-content-status.mjs';
import { deliveryForWork, readBoundProductionScope } from '../../skills/app-workflow-control/scripts/runtime/production-scope.mjs';
import { bindingFor, reviewSlotWrite } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { newReviewDecisionIdentity } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-decision.mjs';
import { frozenReview, putJson } from './controller-fixture.mjs';

/** 使用实际随包模板，保证示例的交付计划可直接嵌入扩关文件。 */
function example(path) {
  return JSON.parse(readFileSync(new URL('../../skills/app-workflow-control/' + path + '.json', import.meta.url), 'utf8'));
}

/** 公开合同与运行时需要同时拒绝非法字段、类型和工作量。 */
const valid = new Ajv2020({ strict: false }).compile(example('schemas/production-scope.schema'));

/** 临时项目保留真实文件身份，复用多宿主首关及其正式装配来源。 */
async function fixture(t) {
  const repo = await mkdtemp(join(tmpdir(), 'level-delivery-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  /** 按实际落盘字节冻结引用。 */
  const save = async (path, value) => frozenReview(repo, await putJson(repo, path, value));
  const base = example('templates/level-production-scope');
  const layer = example('templates/level-extension');
  layer.extendsLevelScopeRef = await save('first.json', base);
  layer.deliveryPlan = example('templates/level-delivery-plan');
  const [batch] = layer.batches;
  const work = { projectId: base.projectId, stack: base.stack, workItemType: 'MODULE', productionBatchId: batch.batchId,
    productionDependencies: batch.dependsOn.map(batchId => ({ batchId, workItemRef: { path: batchId + '.json' } })) };
  /** 每次修改模板都重新生成引用，确保错误来自范围本身。 */
  async function read(input, overrides) {
    return deliveryForWork(repo, { ...work, productionScopeRef: await save('next.json', input), ...overrides });
  }
  return { repo, save, base, layer, work, read };
}

test('扩关规划校验七项工作量与纯数据边界，不按总分或关数硬卡', async t => {
  const { layer, read, base } = await fixture(t);
  const { deliveryPlan: plan, batches: [batch] } = layer;
  assert.ok(valid(layer), JSON.stringify(valid.errors));
  assert.deepEqual(await read(layer), { ...plan, batchIds: [batch.batchId], levelIdsByBatch: { [batch.batchId]: ['L04', 'L05'] } });
  assert.equal(await read({ ...layer, deliveryPlan: undefined }), undefined);
  assert.equal(valid({ ...base, deliveryPlan: plan }), false);
  await assert.rejects(read({ ...base, deliveryPlan: plan }), /不支持字段/);
  const high = { ...plan, workload: Object.fromEntries(Object.keys(plan.workload).map(key => [key, 3])) };
  assert.deepEqual((await read({ ...layer, deliveryPlan: high })).workload, high.workload);
  for (const changes of [{ deliveryId: ' ' }, { productionType: 'other' }, { productionType: 'complex' }, { risk: 'other' },
    { newCapabilities: ['新触发器'] }, { sharedCapabilities: ['重复', '重复'] }, { groupingReason: '' }, { representativeLevels: [] },
    { batchIds: ['前批'] }, { workload: {} }, ...[4, -1, 0.2, '2'].map(layout => ({ workload: { ...plan.workload, layout } }))]) {
    const invalid = { ...layer, deliveryPlan: { ...plan, ...changes } };
    assert.equal(valid(invalid), false, JSON.stringify(changes));
    await assert.rejects(read(invalid), /交付|delivery|workload|Capabilities|groupingReason|representativeLevels/);
  }
  await assert.rejects(read({ ...layer, deliveryPlan: { ...plan, representativeLevels: ['L01'] } }), /代表关/);
});

test('跨层禁止复用交付编号或借新范围绑定原批次', async t => {
  const { layer, read, save } = await fixture(t);
  const next = structuredClone(layer);
  next.extendsLevelScopeRef = await save('more.json', layer);
  next.batches[0].batchId = 'six';
  next.batches[0].levelContent.levelIds = ['L06'];
  next.deliveryPlan.representativeLevels = ['L06'];
  await assert.rejects(read(next), /deliveryId 重复/);
  next.deliveryPlan.deliveryId = 'islands-06';
  await assert.rejects(read(next), /原交付增量范围/);
  assert.deepEqual((await read(next, { productionBatchId: 'six' })).batchIds, ['six']);
});

test('独立扩关的 V1 方案卡只在当前展示副本补充已冻结的交付摘要', async t => {
  const { layer, work, save, repo } = await fixture(t);
  work.productionScopeRef = await save('next.json', layer);
  const manifest = { productionBatchId: work.productionBatchId };
  const first = { artifacts: [work.productionScopeRef], description: '本批变化' };
  reviewModuleContent(repo, work, manifest, first, { historical: true });
  assert.equal(first.description, '本批变化');
  reviewModuleContent(repo, work, manifest, first, {});
  assert.match(first.descriptionHtml, /islands-04-05[\s\S]*islands-expansion[\s\S]*L05[\s\S]*本批变化/);
});

test('V1 复用同层交付摘要，多个宿主只计一关，退修保留其他关卡的验收', async t => {
  const { repo, save, base, layer, work } = await fixture(t);
  const connection = base.batches.pop();
  const hosts = base.batches.slice();
  for (const batch of hosts) batch.contentIds = ['L01'];
  // 跨宿主往返仍由连接批次负责，首关只携带各自场景的行为。
  delete connection.levelContent;
  base.batches.push({ ...connection, batchId: 'connection' });
  const first = await save('first.json', base);
  const owner = { category: '关卡', module: '群岛', caseId: 'island-run', unlock: '首关通过' };
  const batches = hosts.map(({ objectIds, stepIds }, i) => {
    const contentIds = i === 0 ? ['L04', 'L05'] : ['L05'];
    return { batchId: objectIds[0], objectIds, stepIds, transitionIds: [], dependsOn: hosts.map(batch => batch.batchId),
      levelContent: { kind: 'content', mode: 'configured', caseId: owner.caseId, levelIds: contentIds }, contentIds,
      contentPlan: [{ ...owner, contentIds, description: '新增采集任务' }] };
  });
  const scope = { schemaVersion: '1.0', extendsContentScopeRef: first, deliveryPlan: layer.deliveryPlan, batches };
  assert.ok(valid(scope), JSON.stringify(valid.errors));
  const productionScopeRef = await save('shared.json', scope);
  const gameProjectRef = await save('project.json', { id: base.projectId });
  Object.assign(work, { gameProjectRef, productionScopeRef, productionBatchId: 'shore' });
  const result = readBoundProductionScope(repo, work);
  Object.assign(result, checkGameContentScope(result, { inventory: new Map([['关卡', { minimum: 1 }]]),
    first: new Map([['L01', owner]]), routes: new Map([['关卡', new Map([['群岛', '配置']])]]) }));
  const group = expansionGroup(repo, result, productionScopeRef);
  assert.equal(group.shared, true);
  assert.deepEqual(group.deliveryPlan.batchIds, group.batches);
  assert.match(describeDelivery(group.deliveryPlan), /islands-04-05.*纯数据.*低风险[\s\S]*shore、reef[\s\S]*验证 2[\s\S]*港口任务牌[\s\S]*本章只剩两关[\s\S]*L05/);
  /** 以正式审阅槽记录当前决定，撤回时只改受影响的工作项。 */
  async function archive(id) {
    const path = '.workflow-control/work-items/' + id + '.json';
    const source = { ...work, workItemId: id, productionBatchId: id, evidenceRoot: id, globalState: 'COMPLETE', moduleStage: 'V4' };
    for (const key of ['modulePlanRef', 'moduleRunRef', 'productionGroupsRef', 'evidenceRef']) source[key] = await save(id + '/' + key + '.json', { id });
    for (const kind of ['content-plan', 'module-plan', 'runtime-acceptance']) {
      if (kind === 'content-plan' && id !== 'shore') continue;
      const stage = kind === 'runtime-acceptance' ? 'V4' : 'V1';
      const manifest = { workItemId: id, stage, kind, reviewId: kind, productionScopeRef, productionBatchId: id,
        productionGroupsRef: source.productionGroupsRef, evidenceRef: source.evidenceRef, items: [{ artifacts: [productionScopeRef, source.modulePlanRef] }] };
      const manifestRef = await save(id + '/' + kind + '.json', manifest);
      const binding = bindingFor(repo, path, source, manifestRef, manifest);
      const slot = reviewSlotWrite(binding, { manifest });
      const decisionRef = await save(id + '/' + kind + '-decision.json', { ...slot.value, workItemId: id, kind, stage, reviewId: kind,
        decision: 'APPROVED', ...newReviewDecisionIdentity(), ...(kind === 'content-plan' && { selectedId: 'approve' }) });
      await putJson(repo, slot.path, { ...slot.value, decisionRef });
      if (stage === 'V4') source.moduleAcceptanceRef = decisionRef;
      if (kind === 'module-plan') source.modulePlanDecisionRef = decisionRef;
    }
    await putJson(repo, path, source);
    return { path, source };
  }
  /** 进度每次从当前工作项重新推导，不能复用历史完成状态。 */
  const progress = () => gameContentProgress(repo, work, result).deliveries[0];
  assert.deepEqual(progress().pendingBatchIds, ['shore', 'reef']);
  await archive('shore');
  assert.equal(progress().accepted, 1);
  const { path, source } = await archive('reef');
  assert.deepEqual(progress(), { ...group.deliveryPlan, total: 2, accepted: 2, pendingBatchIds: [], returnedBatchIds: [] });
  await putJson(repo, path, { ...source, globalState: 'RETURN' });
  assert.deepEqual(progress(), { ...group.deliveryPlan, total: 2, accepted: 1, pendingBatchIds: ['reef'], returnedBatchIds: ['reef'] });
});
