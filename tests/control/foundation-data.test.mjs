import assert from 'node:assert/strict';
import { readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callEntityPanelTool } from '../../skills/app-workflow-control/scripts/runtime/module-entity-panel-tools.mjs';
import { readEntityPanelLink } from '../../skills/app-workflow-control/scripts/runtime/module-entity-panel-links.mjs';
import { inspectEntityReview, prepareEntityDeletion, resolveEntityDecision } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review-store.mjs';
import { assessFoundationDataEdit, assertFrozenFoundationData, assertModuleGlobalData, currentFoundationEntities, needsFoundationData, readFoundationData } from '../../skills/app-workflow-control/scripts/runtime/foundation-data.mjs';
import { sharedConsumers } from '../../skills/app-workflow-control/scripts/runtime/module-change-policy.mjs';
import { assessChange, initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { bindImplementation, createFixture, frozenReview, put, putFoundationDataFixture, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';

/** 使用隔离项目和令牌目录验证真实阶段 4 审阅流程。 */
async function setup(t, { bind = true } = {}) {
  const context = await createFixture({ type: 'FOUNDATION', id: 'shared-data', stack: 'flutter' });
  const previous = process.env.V1_ENTITY_REVIEW_LINKS_DIR;
  const previousReset = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.V1_ENTITY_REVIEW_LINKS_DIR = join(context.repo, 'entity-tokens');
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(context.repo, 'reset-tokens');
  t.after(async () => {
    if (previous === undefined) delete process.env.V1_ENTITY_REVIEW_LINKS_DIR;
    else process.env.V1_ENTITY_REVIEW_LINKS_DIR = previous;
    if (previousReset === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previousReset;
    await rm(context.repo, { recursive: true, force: true });
  });
  const work = await readWork(context.repo, context.workPath);
  work.globalState = 'REVIEW';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  await putJson(context.repo, context.workPath, work);
  if (bind) await bindImplementation({ repo: context.repo, work, workPath: context.workPath, stage: 'foundation' });
  return { ...context, work, dataPath: `${work.evidenceRoot}/global-data.json` };
}

/** 构造跨模块实体与实际核对的数据流，供权限及确认测试复用。 */
function sharedRecord() {
  return { id: 'player', name: '玩家进度', meaning: '持久化关卡进度', identity: '玩家标识',
    owner: '进度模块', source: '关卡结算', access: '进度接口', persistence: '本机存档',
    lifecycle: '登录至删除存档', verification: 'fixture-flow', consumers: ['大厅', '关卡'],
    fields: [{ id: 'level', type: 'number', meaning: '已完成关卡' }] };
}

test('正式基础工程实施前必须走查全局数据，空清单冻结后持续校验', async (t) => {
  const { repo, workPath, dataPath, work } = await setup(t);
  await unlink(join(repo, dataPath));
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} }), /缺少 global-data/);
  await putFoundationDataFixture(repo, work);
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  const frozen = await readWork(repo, workPath);
  assert.deepEqual(frozen.globalDataRef, await frozenReview(repo, dataPath));
  assert.doesNotThrow(() => assertFrozenFoundationData(repo, frozen));
  await putFoundationDataFixture(repo, frozen, [sharedRecord()]);
  assert.throws(() => assertFrozenFoundationData(repo, frozen), /已变化/);
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'VALIDATING', args: {} }), /已变化/);
});

/** 无共享实体只免去首次逐项审阅，仍需能追溯走查过程与当前工作项。 */
test('D10 空清单拒绝缺失走查、无效流程、错误归属及矛盾理由', async (t) => {
  const { repo, work, dataPath } = await setup(t);
  assert.equal(needsFoundationData(work), true);
  assert.equal(needsFoundationData({ ...work, workflowMode: 'light' }), false);
  const { plan } = readFoundationData(repo, work, { requireApproved: true });
  const [flow] = plan.checkedFlows;
  // 每个反例只覆盖原始清单的一处，避免前一个错误掩盖后续校验。
  for (const [patch, expected] of [
    [{ checkedFlows: [] }, /数据流必须登记条目/],
    [{ checkedFlows: [flow, flow] }, /ID 重复/],
    [{ checkedFlows: [{ ...flow, id: ' flow' }] }, /带空格/],
    [{ checkedFlows: [{ ...flow, description: ' ' }] }, /核对结果缺少内容/],
    [{ dataLayer: { records: [] } }, /无需独立全局实体的理由/],
    [{ dataLayer: { ...plan.dataLayer, records: [sharedRecord()] } }, /移除 noDataReason/],
    ...['schemaVersion', 'scope', 'projectId', 'stack', 'workItemId', 'objectId']
      .map((key) => [{ [key]: 'wrong' }, /未绑定当前基础工程/]),
  ]) {
    await putJson(repo, dataPath, { ...plan, ...patch });
    assert.throws(() => readFoundationData(repo, work), expected);
  }
});

/** 在送审前按实体本身判断，避免把共享广告服务的瞬时过程登记为全局契约。 */
test('阶段 4 全局清单排除广告运行过程，保留广告投放和频控数据', async (t) => {
  const { repo, work } = await setup(t);
  for (const patch of [
    { id: 'RewardedAdRequest' }, { id: 'interstitial-ad-cache' },
    { name: '广告加载实体' }, { name: '广告互斥锁' }, { meaning: '激励视频请求状态。' },
  ]) {
    await putFoundationDataFixture(repo, work, [{ ...sharedRecord(), ...patch }]);
    assert.throws(() => readFoundationData(repo, work), {
      code: 'GLOBAL_DATA_REQUIRED', message: /广告服务维护临时状态.*原任务结算/,
    });
  }
  await putFoundationDataFixture(repo, work, [
    { ...sharedRecord(), id: 'AdRequestStats', name: '广告请求统计', meaning: '按日记录广告请求次数用于频控' },
    { ...sharedRecord(), id: 'AdCampaign', name: '广告投放数据', meaning: '活动期间的广告展示记录' },
  ]);
  assert.equal(readFoundationData(repo, work).plan.dataLayer.records.length, 2);
});

/** 全局定义比模块定义多出必填的来源、访问、保存、生命周期和消费者。 */
test('D11 全局实体逐项拒绝缺失的必填信息和无效引用', async (t) => {
  const { repo, work } = await setup(t);
  const record = sharedRecord();
  const [field] = record.fields;
  // 每次从有效定义覆盖一个条件，避免误把审阅未完成当成结构检查失败。
  for (const [patch, expected] of [
    [{ id: ' ' }, /全局实体 ID缺少内容/],
    [{ id: 'player ' }, /ID 重复或带空格/],
    ...['meaning', 'identity', 'owner', 'source', 'access', 'persistence', 'lifecycle', 'verification']
      .map((key) => [{ [key]: undefined }, `全局实体 player.${key}缺少内容`]),
    [{ owner: ' ' }, /owner缺少内容/],
    [{ verification: 'missing' }, /缺少已核对的数据流引用/],
    [{ verification: { kind: 'flow', id: 'fixture-flow' } }, /verification缺少内容/],
    ...[undefined, [], [' '], ['大厅', ' 大厅 ']].map((consumers) => [{ consumers }, /缺少有效消费者/]),
    [{ fields: [] }, /字段必须登记条目/],
    [{ fields: [field, field] }, /字段 ID 重复/],
    [{ fields: [{ ...field, id: ' level' }] }, /字段 ID 重复或带空格/],
    [{ fields: [{ ...field, type: undefined }] }, /类型缺少内容/],
    [{ fields: [{ ...field, meaning: ' ' }] }, /含义缺少内容/],
  ]) {
    await putFoundationDataFixture(repo, work, [{ ...record, ...patch }]);
    assert.throws(() => readFoundationData(repo, work), {
      code: 'GLOBAL_DATA_REQUIRED', message: expected,
    });
  }
});

/** 字段标识在单个实体内去重，同一走查流程可覆盖多个有不同身份的实体。 */
test('D11 允许单一消费者和跨实体同名字段，拒绝重复实体 ID', async (t) => {
  const { repo, work } = await setup(t);
  const player = { ...sharedRecord(), consumers: ['大厅'] };
  const companion = { ...player, id: 'companion', name: '伙伴进度', identity: '伙伴标识' };
  await putFoundationDataFixture(repo, work, [player, companion]);
  assert.deepEqual(readFoundationData(repo, work).plan.dataLayer.records, [player, companion]);
  await putFoundationDataFixture(repo, work, [player, { ...companion, id: player.id }]);
  assert.throws(() => readFoundationData(repo, work), /全局实体 ID 重复/);
});

test('全局实体必须通过阶段 4 卡片统一确认，冻结后旧卡不能修改', async (t) => {
  const { repo, workPath, work } = await setup(t);
  await putFoundationDataFixture(repo, work, [sharedRecord()]);
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} }), /尚未统一确认/);
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  assert.equal(card.reviewScope, 'global');
  assert.equal(card.entities[0].name, '玩家进度');
  const confirmed = await callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: card.token, planSha256: card.planSha256, action: 'finalize',
  });
  assert.ok(confirmed.finalizedAt);
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  const frozen = await readWork(repo, workPath);
  assert.equal(readFoundationData(repo, frozen, { requireApproved: true }).plan.entityReview.finalizedAt, confirmed.finalizedAt);
  await assert.rejects(callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: card.token, planSha256: confirmed.planSha256, sha256: card.entities[0].sha256,
    key: card.entities[0].key, action: 'edit_field', fieldId: 'level', description: '更新等级含义',
  }), /冻结|实施|阶段/);
});

test('阶段 4 清单允许 UTF-8 BOM，确认后仍按真实文件摘要冻结', async (t) => {
  const { repo, workPath, work, dataPath } = await setup(t);
  await putFoundationDataFixture(repo, work, [sharedRecord()]);
  const filePath = join(repo, dataPath);
  const original = await readFile(filePath);
  await writeFile(filePath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original]));
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  assert.equal(card.entities[0].name, '玩家进度');
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: card.token, planSha256: card.planSha256, action: 'finalize',
  });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  assert.deepEqual((await readWork(repo, workPath)).globalDataRef, await frozenReview(repo, dataPath));
});

test('全局实体可新增、修改或删除属性，最后一个实体移除后仍可统一确认', async (t) => {
  const { repo, workPath, work } = await setup(t);
  await putFoundationDataFixture(repo, work, [sharedRecord()]);
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  const { token, entities: [entity] } = card;
  const binding = readEntityPanelLink(token);
  const submit = (args) => callEntityPanelTool(repo, 'submit_v1_entity_panel', { token, ...args });
  const waiting = await submit({
    planSha256: card.planSha256, key: entity.key, sha256: entity.sha256,
    action: 'edit_field', fieldId: 'level', description: '明确重启可以恢复关卡',
  });
  assert.equal(waiting.pendingCount, 1);
  assert.equal(waiting.canFinalize, false);
  await assert.rejects(submit({ planSha256: waiting.planSha256, action: 'finalize' }), /待回写/);

  // 管理端更新真实定义后结清请求，卡片刷新时使用更新后的摘要。
  const { target } = binding;
  const [request] = inspectEntityReview(repo, target).pendingRequests;
  const { plan } = readFoundationData(repo, work);
  plan.dataLayer.records[0].fields[0].meaning = '重启可恢复的关卡';
  await putJson(repo, target.planPath, plan);
  await resolveEntityDecision(repo, target, { requestId: request.id, keys: [entity.key] }, { binding });
  let refreshed = await callEntityPanelTool(repo, 'read_v1_entity_panel', { token });
  assert.equal(refreshed.entities[0].fields[0].meaning, '重启可恢复的关卡');
  assert.equal(refreshed.pendingCount, 0);
  assert.equal(refreshed.canFinalize, true);
  const addition = await submit({
    planSha256: refreshed.planSha256, key: entity.key, sha256: refreshed.entities[0].sha256,
    action: 'add_field', description: '记录首次通关时间，用于计算通关排名。',
  });
  const [addRequest] = addition.entities[0].pendingFieldChanges;
  assert.equal(addRequest.action, 'add');
  assert.equal(addition.canFinalize, false);
  await assert.rejects(resolveEntityDecision(repo, target, {
    requestId: addRequest.requestId, keys: [entity.key], fieldIds: ['firstClearAt'],
  }, { binding }), /尚未写回/);
  plan.dataLayer.records[0].fields.push({ id: 'firstClearAt', type: '时间', meaning: '首次通关时间，用于计算排名' });
  await putJson(repo, target.planPath, plan);
  await assert.rejects(resolveEntityDecision(repo, target, {
    requestId: addRequest.requestId, keys: [entity.key], fieldIds: ['level'],
  }, { binding }), /实际写回/);
  await resolveEntityDecision(repo, target, {
    requestId: addRequest.requestId, keys: [entity.key], fieldIds: ['firstClearAt'],
  }, { binding });
  refreshed = await callEntityPanelTool(repo, 'read_v1_entity_panel', { token });
  assert.equal(refreshed.entities[0].fields[1].id, 'firstClearAt');
  assert.equal(refreshed.canFinalize, true);
  const deletion = await submit({
    planSha256: refreshed.planSha256, key: entity.key, sha256: refreshed.entities[0].sha256,
    action: 'delete_entity',
  });
  assert.equal(deletion.entities[0].pendingEntityChange.operation, 'delete');
  assert.equal(deletion.canFinalize, false);
  const [deleteRequest] = inspectEntityReview(repo, target).pendingRequests;
  const planned = await prepareEntityDeletion(repo, target, { requestId: deleteRequest.id, planSha256: deletion.planSha256,
    impacts: [{ id: 'progress', function: '恢复关卡进度', design: '读写玩家进度', acceptance: '重启可恢复关卡',
      takeover: '由关卡模块保存和恢复存档', entries: [{ kind: 'flow', id: plan.dataLayer.records[0].verification }] }],
  }, { binding });
  await submit({ planSha256: deletion.planSha256, key: entity.key, sha256: refreshed.entities[0].sha256,
    action: 'approve_entity_deletion', requestId: deleteRequest.id,
    planVersion: planned.pendingRequests[0].deletionPlan.version, cancelImpactIds: [],
  });
  // 删除末个实体后登记空清单理由，再按原实体标识结清已回写请求。
  plan.dataLayer = { records: [], noDataReason: '关卡进度由关卡模块独立管理' };
  await putJson(repo, target.planPath, plan);
  await resolveEntityDecision(repo, target, { requestId: deleteRequest.id, keys: [entity.key] }, { binding });
  const empty = await callEntityPanelTool(repo, 'read_v1_entity_panel', { token });
  assert.deepEqual(empty.entities, []);
  assert.equal(empty.canFinalize, true);
  // 删除最后一个实体后仍有历史回执，不得套用首次空清单的免审条件。
  assert.throws(() => readFoundationData(repo, work, { requireApproved: true }), /尚未统一确认/);
  const confirmed = await submit({ planSha256: empty.planSha256, action: 'finalize' });
  assert.equal(readFoundationData(repo, work, { requireApproved: true }).plan.entityReview.finalizedAt, confirmed.finalizedAt);
});

test('阶段 4 单卡重置只撤销全局实体决定，重新确认后才能冻结', async (t) => {
  const { repo, workPath, work } = await setup(t);
  await putFoundationDataFixture(repo, work, [sharedRecord()]);
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  const confirmed = await callEntityPanelTool(repo, 'submit_v1_entity_panel', { token: card.token, planSha256: card.planSha256, action: 'finalize' });
  const call = (name, args) => callAppWorkshopTool(name, { projectPath: repo, ...args });
  const list = () => call('read_app_workshop_stage', { workItemPath: workPath, stageId: 'foundation-engineering' }).reviews;
  const row = list().find(({ title }) => title === '全局数据实体审阅');
  assert.equal(row.decision, 'APPROVED');
  assert.equal(row.resettable, true);
  const preview = await call('preview_app_workshop_review_reset', { workItemPath: workPath, reviewId: row.id, reason: '重新核对权威所有者' });
  await call('apply_app_workshop_review_reset', { token: preview.token });
  assert.equal(list().find(({ id }) => id === row.id).decision, 'PENDING');
  await assert.rejects(callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: card.token, planSha256: confirmed.planSha256, action: 'finalize',
  }), /更新|变更/);
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} }), /尚未统一确认/);
  const current = await callEntityPanelTool(repo, 'read_v1_entity_panel', { token: card.token });
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { token: card.token, planSha256: current.planSha256, action: 'finalize' });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  // 冻结后改走影响预览和阶段返工，原合同不覆盖，新草案须再次确认。
  const frozen = await readWork(repo, workPath);
  const original = await readFile(join(repo, frozen.globalDataRef.path));
  const renewed = list().find(({ id }) => id === row.id);
  assert.equal(renewed.resettable, true);
  const cascade = await call('preview_app_workshop_review_reset', { workItemPath: workPath, reviewId: row.id, reason: '修订共享契约' });
  await call('apply_app_workshop_review_reset', { token: cascade.token });
  const returned = await readWork(repo, workPath);
  assert.equal(returned.globalState, 'RETURN');
  assert.equal(returned.globalDataRef, undefined);
  assert.deepEqual(await readFile(join(repo, frozen.globalDataRef.path)), original);
  assert.equal(list().find(({ id }) => id === row.id).decision, 'PENDING');
  assert.throws(() => readFoundationData(repo, returned, { requireApproved: true }), /尚未统一确认/);
});

test('已审阅的全局清单可先存于证据目录，再通过正式 plan 进入实施', async (t) => {
  const { repo, workPath, work, dataPath } = await setup(t, { bind: false });
  await putFoundationDataFixture(repo, work, [sharedRecord()]);
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', {
    token: card.token, planSha256: card.planSha256, action: 'finalize',
  });
  const auditPath = `${work.evidenceRoot}/global-data-review.json`;
  const originalData = await readFile(join(repo, dataPath));
  const originalAudit = await readFile(join(repo, auditPath));
  const units = [{ unitId: 'foundation', owner: 'test-owner', paths: ['lib/foundation.dart'],
    acceptanceCommands: ['node --version'] }];
  const planPath = await putJson(repo, 'spec/foundation-plan.json', {
    executionUnits: units, systemCoverage: createSystemCoverage(repo, work, units),
  });
  const strayPath = await put(repo, `${work.evidenceRoot}/old.txt`, '已有证据不能被覆盖');
  await assert.rejects(prepareWorkRecords({ repo, workItem: workPath, planPath }), /evidenceRoot/);
  assert.equal(await readFile(join(repo, strayPath), 'utf8'), '已有证据不能被覆盖');
  await unlink(join(repo, strayPath));
  const result = await prepareWorkRecords({ repo, workItem: workPath, planPath });
  assert.equal(result.status, 'PASS');
  assert.deepEqual(await readFile(join(repo, dataPath)), originalData);
  assert.deepEqual(await readFile(join(repo, auditPath)), originalAudit);
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  assert.deepEqual((await readWork(repo, workPath)).globalDataRef, await frozenReview(repo, dataPath));
});

test('仅全局数据返工时失效数据引用并保留阶段 4 风格的证据轮次', async (t) => {
  const { repo, workPath } = await setup(t);
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  const before = await readWork(repo, workPath);
  const visualPath = await putJson(repo, 'fixtures/visual-preview.json', { title: '当前全局视觉' });
  before.foundationDesignPreviewRef = await frozenReview(repo, visualPath);
  await putJson(repo, workPath, before);
  const originalData = before.globalDataRef;
  await transitionWork({ repo, workItem: workPath, to: 'RETURN',
    args: { reason: '共享数据契约改变', 'affected-scope': 'global-data' } });
  const after = await readWork(repo, workPath);
  assert.equal(after.globalDataRef, undefined);
  assert.equal(after.foundationStyleReviewRoot, before.evidenceRoot);
  assert.deepEqual(after.foundationDesignPreviewRef, before.foundationDesignPreviewRef);
  assert.ok(after.invalidatedRefs.some(({ path }) => path === originalData.path));
  assert.notEqual(after.evidenceRoot, before.evidenceRoot);
  assert.equal(after.returnRecord.returnState, 'PROPOSAL');
});

test('V1 发现共享需求后可以定向重开已经完成的基础工程', async (t) => {
  const context = await setup(t, { bind: false });
  const { repo, workPath, dataPath } = context;
  await runEngineeringStage(context, 'foundation');
  await transitionWork({ repo, workItem: workPath, to: 'COMPLETE', args: {} });
  await assert.rejects(transitionWork({ repo, workItem: workPath, to: 'RETURN',
    args: { reason: '整项重开', 'affected-scope': 'engineering' } }), /不合法状态迁移/);
  await transitionWork({ repo, workItem: workPath, to: 'RETURN',
    args: { reason: '模块新增共享恢复需求', 'affected-scope': 'global-data' } });
  const returned = await readWork(repo, workPath);
  assert.equal(returned.returnRecord.returnState, 'PROPOSAL');
  assert.equal(returned.globalDataRef, undefined);
  assert.ok(returned.invalidatedRefs.some(({ path }) => path === dataPath));
  assert.ok((await readFile(join(repo, dataPath))).length);
});

/** 以真实卡片确认并冻结数据，工程阶段结果用夹具预置。 */
async function freezeSharedFixture(repo, workPath, records) {
  let work = await readWork(repo, workPath);
  if (work.globalState === 'RETURN') {
    await transitionWork({ repo, workItem: workPath, to: 'PROPOSAL', args: { 'return-resolution': '更新共享契约' } });
    work = await readWork(repo, workPath);
    work.gateStatus.F2 = 'PASS';
    await putJson(repo, workPath, work);
    await transitionWork({ repo, workItem: workPath, to: 'REVIEW', args: {} });
    work = await readWork(repo, workPath);
  }
  // 回退轮次必须使用新实施包路径，避免重新绑定控制器已作废的引用。
  await bindImplementation({ repo, work, workPath, stage: work.returnRecord ? 'foundation-refreeze' : 'foundation' });
  await putFoundationDataFixture(repo, work, records);
  const card = await callEntityPanelTool(repo, 'show_stage4_global_entities', { projectPath: repo, workItemPath: workPath });
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { token: card.token, planSha256: card.planSha256, action: 'finalize' });
  await transitionWork({ repo, workItem: workPath, to: 'IMPLEMENTING', args: {} });
  const foundation = await readWork(repo, workPath);
  foundation.globalState = 'COMPLETE';
  await putJson(repo, workPath, foundation);
  return { foundation, records: card.entities.map(({ key, sha256 }) => ({ id: key.slice('record:'.length), sha256 })) };
}

/** 在独立模块中保留真实计划的冻结摘要，不需创建视觉卡或消耗新审阅令牌。 */
async function registerReader(repo, id, foundationWorkItemPath, ref) {
  const { metadata: { workItemPath } } = await initializeWork({ repo, args: { id, type: 'MODULE', stack: 'flutter', objective: '只读数据' } });
  const work = await readWork(repo, workItemPath);
  const layer = { records: [], globalData: { foundationWorkItemPath, records: [ref] } };
  work.modulePlanRef = await frozenReview(repo, await putJson(repo, id + '/plan.json', { workItemId: id, dataLayer: layer }));
  await putJson(repo, workItemPath, work);
  return workItemPath;
}

test('阶段 4 取消、等价保存与字段修改只读分流，同名异源及无关字段不受影响', async t => {
  const { repo, workPath } = await setup(t);
  const player = sharedRecord();
  player.fields.push({ id: 'coins', type: 'integer', meaning: '金币', default: 0, constraints: { min: 0 } });
  const audio = { ...sharedRecord(), id: 'audio', fields: [{ id: 'volume', type: 'number', meaning: '音量' }] };
  const { foundation, records } = await freezeSharedFixture(repo, workPath, [player, audio]);
  const [progress, settings] = records;
  const shop = await registerReader(repo, 'shop', workPath, { ...progress, fields: ['coins'], purpose: '结算' });
  const unknown = await registerReader(repo, 'dynamic', workPath, progress);
  const lobby = await registerReader(repo, 'lobby', workPath, { ...progress, fields: ['level'] });
  const sound = await registerReader(repo, 'sound', workPath, settings);
  const other = await registerReader(repo, 'other', 'other/foundation.json', progress);
  const paths = [workPath, foundation.globalDataRef.path, shop, unknown, lobby, sound, other];
  /** 对比原始字节，避免相同内容被重写为另一种排版。 */
  const snapshot = () => Promise.all(paths.map(path => readFile(join(repo, path))));
  const original = await snapshot();
  const { plan } = assertFrozenFoundationData(repo, foundation);
  /** 每次只传入独立编辑稿，原清单仍按审阅摘要读取。 */
  const assess = draft => assessFoundationDataEdit(repo, workPath, foundation, draft);
  assert.deepEqual(assess(null), { action: 'retain', changes: [], relatedWorkItems: [] });
  const draft = structuredClone(plan);
  draft.dataLayer.records.reverse();
  draft.dataLayer.records[1].fields.reverse();
  draft.dataLayer.records[1].consumers.reverse();
  draft.dataLayer.records[1].meaning += ' ';
  assert.equal(assess(draft).action, 'retain');
  draft.dataLayer.records[1].fields[0].default = 100;
  const result = assess(draft);
  assert.equal(result.action, 'revalidate');
  const spec = await putJson(repo, 'edits/spec.json', { entityDraft: await putJson(repo, 'edits/draft.json', draft) });
  assert.deepEqual(assessChange({ repo, workItem: workPath, spec }).metadata.impact, result);
  await putJson(repo, spec, { entityDraft: null });
  assert.deepEqual(assessChange({ repo, workItem: workPath, spec }).metadata.impact, assess(null));
  assert.deepEqual(result.relatedWorkItems, [unknown, shop].sort());
  assert.deepEqual(result.changes[0].fields, ['coins']);
  assert.equal(result.changes[0].consumers.find(row => row.workItemPath === shop).purpose, '结算');
  assert.equal(result.changes[0].consumers.find(row => row.workItemPath === unknown).dynamic, true);
  const reader = await readWork(repo, shop);
  assert.deepEqual(sharedConsumers(repo, shop, reader, [{ kind: 'global-data', entityId: 'player', fields: ['coins'] }]), [unknown]);
  draft.dataLayer.records[1].fields.shift();
  assert.deepEqual(assess(draft).changes[0].removedFields, ['coins']);
  draft.dataLayer.records[1].owner = '新存档服务';
  assert.deepEqual(assess(draft).relatedWorkItems, [shop, unknown, lobby].sort());
  draft.dataLayer.records[1] = player;
  draft.dataLayer.records[0].fields[0].type = 'integer';
  assert.deepEqual(assess(draft).relatedWorkItems, [sound]);
  assert.deepEqual(await snapshot(), original);
});

test('阶段 5 共享演进投影原地更新当前实体，禁止漏报变更或在旧字段仍被使用时冻结删除', async t => {
  const { repo, workPath } = await setup(t);
  const record = sharedRecord();
  const { foundation, records: [ref] } = await freezeSharedFixture(repo, workPath, [record]);
  const { plan: frozen, ref: original } = assertFrozenFoundationData(repo, foundation);
  const reader = await registerReader(repo, 'lobby', workPath, { ...ref, fields: ['level'] });
  const updated = structuredClone(record);
  updated.fields.push({ id: 'score', type: 'integer', meaning: '积分', optional: true });
  const link = { ...ref, fields: ['score'], purpose: '只读得分', record: updated };
  const plan = { dataLayer: { records: [], globalData: { foundationWorkItemPath: workPath, records: [link] } } };
  const change = { kind: 'shared-add', entityId: 'player', status: 'pending', fields: ['score'] };
  const work = { projectId: foundation.projectId, stack: foundation.stack, moduleChanges: [change] };
  const input = { plan, effective: [change], summary: { workItemPath: 'modules/score.json' } };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, work, plan));
  const current = currentFoundationEntities(repo, workPath, frozen, [input]);
  assert.equal(current.length, 1);
  assert.equal(current[0].record.fields.length, 2);
  assert.notEqual(current[0].sha256, ref.sha256);
  assert.equal(frozen.dataLayer.records[0].fields.length, 1);
  assert.throws(() => currentFoundationEntities(repo, workPath, frozen, [input, input]), /多处当前定义/);
  change.fields = ['level'];
  assert.throws(() => assertModuleGlobalData(repo, work, plan), /未覆盖实际定义/);
  updated.fields.shift();
  change.fields = ['level', 'score'];
  assert.throws(() => assertModuleGlobalData(repo, work, plan), /global-data/);
  change.kind = 'global-data';
  assert.doesNotThrow(() => assertModuleGlobalData(repo, work, plan));
  assert.throws(() => assertModuleGlobalData(repo, work, plan, { freeze: true }), error => error.message.includes(reader));
  assert.deepEqual((await frozenReview(repo, original.path)), original);
});

test('V1 仅引用实际消费的已冻结实体，拒绝错误版本、重复 ID 和重复定义', async (t) => {
  const { repo, workPath } = await setup(t);
  const { foundation, records } = await freezeSharedFixture(repo, workPath, [sharedRecord()]);
  const created = await initializeWork({ repo, args: { id: 'page', stack: 'flutter', type: 'PAGE',
    objective: '显示进度', 'project-id': foundation.projectId } });
  const module = await readWork(repo, created.metadata.workItemPath);
  const reference = { foundationWorkItemPath: workPath, records };
  const plan = { dataLayer: { records: [], globalData: reference } };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, plan));
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, { dataLayer: { records: [] } }));
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [], globalData: { ...reference, records: [] } },
  }), /无共享依赖时省略/);
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [], globalData: { ...reference, records: [{ ...records[0], id: 'missing' }] } },
  }), /未登记的全局实体 missing/);
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [], globalData: { ...reference, records: [{ ...records[0], sha256: '0'.repeat(64) }] } },
  }), /冻结版本不一致/);
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [], globalData: { ...reference, records: [...records, ...records] } },
  }), /ID 重复/);
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [{ id: 'player' }], globalData: reference },
  }), /已由阶段 4 定义/);
  assert.throws(() => assertModuleGlobalData(repo, { ...module, projectId: 'other-project' }, plan), /同项目/);
});

/** 即使实体摘要正确，也必须来自当前模块所绑定的已完成基础工程。 */
test('D12 拒绝跨栈、架构引用不一致、未完成或未冻结的来源', async (t) => {
  const { repo, workPath } = await setup(t);
  const { foundation, records } = await freezeSharedFixture(repo, workPath, [sharedRecord()]);
  const module = { projectId: foundation.projectId, stack: foundation.stack };
  const plan = { dataLayer: { records: [], globalData: { foundationWorkItemPath: workPath, records } } };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, plan));
  assert.throws(() => assertModuleGlobalData(repo, { ...module, stack: 'expo' }, plan), /同架构/);
  const gameProjectRef = { path: 'other-project.json', sha256: 'a'.repeat(64) };
  assert.throws(() => assertModuleGlobalData(repo, { ...module, gameProjectRef }, plan), /同架构/);

  // 每次只改变一项来源条件，模块始终持有同一份有效的实体摘要。
  for (const [patch, expected] of [
    [{ globalState: 'IMPLEMENTING' }, /已完成的基础工程/],
    [{ workflowMode: 'light' }, /基础工程/],
    [{ globalDataRef: undefined }, /尚未冻结全局数据清单/],
  ]) {
    await putJson(repo, workPath, { ...foundation, ...patch });
    assert.throws(() => assertModuleGlobalData(repo, module, plan), expected);
  }
});

/** 模块仅引用消费的子集，但本地命名须避开整个来源清单。 */
test('D12 区分清单与实体摘要，未引用的全局 ID 也不能在模块重定义', async (t) => {
  const { repo, workPath } = await setup(t);
  const settings = { ...sharedRecord(), id: 'settings', meaning: '音量设置' };
  const { foundation, records } = await freezeSharedFixture(repo, workPath, [sharedRecord(), settings]);
  const module = { projectId: foundation.projectId, stack: foundation.stack };
  const player = records.find(({ id }) => id === 'player');
  const globalData = { foundationWorkItemPath: workPath, records: [player] };
  const dataLayer = { records: [], noDataReason: '大厅只读取全局玩家进度', globalData };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, { dataLayer }));
  for (const sha256 of [undefined, foundation.globalDataRef.sha256, records.find(({ id }) => id === 'settings').sha256]) {
    const invalid = { ...globalData, records: [{ ...player, sha256 }] };
    assert.throws(() => assertModuleGlobalData(repo, module, {
      dataLayer: { ...dataLayer, globalData: invalid },
    }), /冻结版本不一致/);
  }
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [settings], globalData },
  }), /settings 已由阶段 4 定义/);
});

test('共享清单重新冻结后，只失效发生变化的实体引用', async (t) => {
  const { repo, workPath } = await setup(t);
  const player = sharedRecord();
  const settings = { ...sharedRecord(), id: 'settings', name: '设置', meaning: '记录音量' };
  const initial = await freezeSharedFixture(repo, workPath, [player, settings]);
  const module = { projectId: initial.foundation.projectId, stack: initial.foundation.stack };
  const plan = { dataLayer: { records: [], globalData: { foundationWorkItemPath: workPath, records: [initial.records[0]] } } };
  const extension = { ...module, moduleChanges: [{ kind: 'shared-add', entityId: initial.records[0].id, status: 'pending' }] };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, extension, plan));
  assert.throws(() => assertModuleGlobalData(repo, extension, { dataLayer: { records: [] } }), /共享扩展必须引用原冻结实体/);
  await transitionWork({ repo, workItem: workPath, to: 'RETURN',
    args: { reason: '调整共享设置', 'affected-scope': 'global-data' } });
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, { dataLayer: { records: [] } }));
  assert.throws(() => assertModuleGlobalData(repo, module, plan), /已完成的基础工程/);
  const updated = await freezeSharedFixture(repo, workPath, [player, { ...settings, meaning: '记录音量和字幕' }]);
  assert.notEqual(updated.foundation.globalDataRef.path, initial.foundation.globalDataRef.path);
  assert.notEqual(updated.foundation.globalDataRef.sha256, initial.foundation.globalDataRef.sha256);
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, plan));
  assert.throws(() => assertModuleGlobalData(repo, module, {
    dataLayer: { records: [], globalData: { foundationWorkItemPath: workPath, records: [initial.records[1]] } },
  }), /全局实体 settings 与阶段 4 冻结版本不一致/);
});

test('V1 使用共享数据时核对基础视觉来源，无共享依赖时可省略引用', async (t) => {
  const { repo, workPath } = await setup(t);
  const { foundation: work, records } = await freezeSharedFixture(repo, workPath, [sharedRecord()]);
  const other = await initializeWork({ repo, args: { id: 'other-foundation', stack: work.stack, type: 'FOUNDATION',
    objective: '另一基础工程', 'project-id': work.projectId } });
  const otherPath = other.metadata.workItemPath;
  const visualPath = await putJson(repo, 'fixtures/foundation-visual.json', {
    schemaVersion: '1.0', foundationWorkItemPath: workPath, projectId: work.projectId, stack: work.stack, baselines: [],
  });
  const module = { projectId: work.projectId, stack: work.stack, foundationVisualRef: await frozenReview(repo, visualPath) };
  const reference = { foundationWorkItemPath: otherPath, records };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, { dataLayer: { records: [] } }));
  assert.throws(() => assertModuleGlobalData(repo, module, { dataLayer: { records: [], globalData: reference } }), /基础工程|视觉/);
  assert.doesNotThrow(() => assertModuleGlobalData(repo, module, { dataLayer: { records: [], globalData: {
    ...reference, foundationWorkItemPath: workPath,
  } } }));

  const customPath = 'custom/foundation.json';
  await putJson(repo, customPath, work);
  await putJson(repo, visualPath, { schemaVersion: '1.0', foundationWorkItemPath: customPath,
    projectId: work.projectId, stack: work.stack, baselines: [] });
  const customModule = { ...module, foundationVisualRef: await frozenReview(repo, visualPath) };
  assert.doesNotThrow(() => assertModuleGlobalData(repo, customModule, { dataLayer: { records: [] } }));
  assert.doesNotThrow(() => assertModuleGlobalData(repo, customModule, { dataLayer: { records: [], globalData: {
    ...reference, foundationWorkItemPath: customPath,
  } } }));
});
