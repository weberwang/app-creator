import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertFinalizedModuleEntityReview } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review.mjs';
import { finalizeEntityReview, inspectEntityReview, recordEntityDecision, resolveEntityDecision } from '../../skills/app-workflow-control/scripts/runtime/module-entity-review-store.mjs';
import { initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';

const sourceRoot = fileURLToPath(new URL('../../', import.meta.url));
const entry = resolve(sourceRoot, 'skills/app-workflow-control/scripts/module-entity-review-mcp.mjs');

/** 使用隔离令牌目录启动短生命周期 MCP 连接。 */
function request(cwd, messages) {
  const initialize = { method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } };
  const input = [initialize, ...messages].map((message, id) =>
    JSON.stringify({ jsonrpc: '2.0', id, ...message })).join('\n') + '\n';
  const output = execFileSync(process.execPath, [entry], {
    cwd, input, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, V1_ENTITY_REVIEW_LINKS_DIR: join(dirname(cwd), 'tokens') },
  });
  const replies = new Map(output.trim().split('\n').map((line) => {
    const packet = JSON.parse(line);
    return [packet.id, packet.result ?? packet.error];
  }));
  assert.equal(replies.get(0).serverInfo.name, 'app-creator-workshop');
  return messages.map((_, index) => {
    const result = replies.get(index + 1);
    const token = result?.structuredContent?.entityLinkToken;
    if (!token) return result;
    // 使用实体专用回读核对实际卡片内容，不从工坊的阶段摘要推断实体字段。
    const read = request(cwd, [tool('read_v1_entity_panel', { token })])[0];
    return { ...result, structuredContent: { ...read.structuredContent, token } };
  });
}

/** 组装公开 MCP 工具调用，测试使用和宿主相同的路径。 */
function tool(name, args = {}) {
  if (name === 'show_v1_entity') return tool('show_app_workshop', { review: 'v1_entity', ...args });
  return { method: 'tools/call', params: { name, arguments: args } };
}

/** 隔离当前工作目录和同级项目，覆盖完整路径与真实目录跳转。 */
async function workspaces(t) {
  const root = await mkdtemp(join(tmpdir(), 'workshop-readonly-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = await mkdtemp(join(root, 'current-'));
  const other = await mkdtemp(join(root, 'outside-'));
  return { repo, other };
}

/** 构造用于只读展示及插件外登记的 V1 实体。 */
function registrationPlan() {
  return {
    schemaVersion: '1.0', workItemId: 'registration', objectId: 'form', purpose: '处理报名',
    dataLayer: {
      records: [{ id: 'registration', name: '报名记录', meaning: '记录提交情况',
        fields: [{ id: 'status', name: '状态', type: '字符串', meaning: '当前提交状态' }] }],
    },
  };
}

/** 读取成功工具结果，失败时显示返回的诊断。 */
function success(result) {
  assert.ok(result && !result.isError, JSON.stringify(result));
  return result.structuredContent;
}

/** 按原链接登记影响，再模拟用户在卡片明确选择并确认。 */
function approveDeletion(repo, token, state, entity, impacts = [], cancelImpactIds = []) {
  const requestId = entity.pendingEntityChange.id;
  const registered = success(request(repo, [tool('prepare_v1_entity_deletion', {
    linkToken: token, requestId, reviewVersion: state.reviewVersion, impacts,
    ...(!impacts.length && { noImpactReason: '此夹具没有关联功能、设计和验收。' }),
  })])[0]);
  const { deletionPlan } = registered.pendingRequests.find(({ id }) => id === requestId);
  return success(request(repo, [tool('submit_v1_entity_panel', {
    token, key: entity.key, reviewVersion: state.reviewVersion, action: 'approve_entity_deletion',
    requestId, planVersion: deletionPlan.version, cancelImpactIds,
  })])[0]);
}

test('插件展示 V1 交互卡片并限制项目内路径', { timeout: 15000 }, async (t) => {
  const { repo, other } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = JSON.stringify(registrationPlan());
  await writeFile(join(repo, target.planPath), plan);
  await writeFile(join(other, 'plan.json'), plan.replace('报名记录', '外部项目数据'));
  await writeFile(join(repo, 'broken.json'), '不应回显的流程外内容');
  await symlink(other, join(repo, 'outside'), 'junction');

  const [{ tools }, list, card, ...rejected] = request(repo, [
    { method: 'tools/list' },
    tool('list_v1_entities', target),
    tool('show_v1_entity', { ...target, key: 'record:registration' }),
    ...['outside/plan.json', '../plan.json', join(other, 'plan.json'), 'broken.json']
      .map((planPath) => tool('list_v1_entities', { ...target, planPath })),
    tool('list_v1_entities', { ...target, reviewPath: 'outside/plan.json' }),
    tool('show_v1_entity', { linkToken: 'a'.repeat(32) }),
  ]);
  assert.deepEqual(tools.find(({ name }) => name === 'submit_v1_entity_panel')._meta.ui.visibility, ['app']);
  const panelActions = tools.find(({ name }) => name === 'submit_v1_entity_panel').inputSchema.properties.action.enum;
  assert.deepEqual(panelActions, ['edit_field', 'delete_field', 'add_field', 'delete_entity', 'approve_entity_deletion', 'cancel_request', 'finalize']);
  assert.deepEqual(success(list).entities.map(({ name }) => name), ['报名记录']);
  assert.equal(success(card).entity.fields[0].name, '状态');
  assert.equal(card._meta.ui.resourceUri, 'ui://app-workshop/v5/project-workshop.html');
  assert.match(card.structuredContent.token, /^[A-Za-z0-9_-]{32}$/);
  for (const result of rejected) {
    assert.equal(result.isError, true);
    assert.doesNotMatch(result.content[0].text, /外部项目数据|不应回显的流程外内容/);
  }
  assert.equal(await readFile(join(repo, target.planPath), 'utf8'), plan);
  assert.deepEqual((await readdir(repo)).sort(), ['broken.json', 'outside', 'plan.json']);
});

test('卡片动作通过 MCP 写入数据属性请求', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const actions = [
    { action: 'edit_field', fieldId: 'status', description: '加入处理中状态' },
    { action: 'delete_field', fieldId: 'status' },
    { action: 'add_field', description: '记录首次报名提交的时间，用于按先后顺序分配名额。' },
  ];
  for (const args of actions) {
    const target = { planPath: `${args.action}.json`, reviewPath: `evidence/${args.action}.json` };
    await writeFile(join(repo, target.planPath), JSON.stringify(registrationPlan()));
    const card = success(request(repo, [tool('show_v1_entity', { ...target, key: 'record:registration' })])[0]);
    const outcome = success(request(repo, [tool('submit_v1_entity_panel', {
      token: card.token, reviewVersion: card.reviewVersion, ...args,
    })])[0]);
    assert.equal(outcome.entity.status, 'change-requested');
    assert.equal(outcome.pendingCount, 1);
    const state = inspectEntityReview(repo, target);
    assert.equal(state.pendingRequests[0].fieldChange.action, args.action.replace('_field', ''));
    if (args.action === 'add_field') {
      assert.deepEqual(state.pendingRequests[0].fieldChange, { action: 'add', description: args.description });
      assert.deepEqual(outcome.entity.fields.map(({ id }) => id), ['status']);
    }
  }
});

test('模块卡片一次统一确认并封存所有实体', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  plan.dataLayer.records.push({ id: 'payment', name: '支付记录', meaning: '记录付款情况',
    fields: [{ id: 'amount', name: '金额', type: '数字', meaning: '支付金额' }] });
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const card = success(request(repo, [tool('show_v1_entity', target)])[0]);
  assert.deepEqual(card.entities.map(({ key }) => key), ['record:registration', 'record:payment']);
  assert.equal(card.canFinalize, true);
  const submit = (args) => request(repo, [tool('submit_v1_entity_panel', { token: card.token, ...args })])[0];
  assert.equal(submit({ action: 'finalize', reviewVersion: 'a'.repeat(64) }).isError, true);
  const state = success(submit({ action: 'finalize', reviewVersion: card.reviewVersion }));
  assert.ok(state.finalizedAt);
  const frozen = JSON.parse(await readFile(join(repo, target.planPath), 'utf8'));
  assert.equal(frozen.entityReview.confirmations.length, 2);
  assert.equal(frozen.entityReview.confirmations[0].decisionRef, frozen.entityReview.finalizationDecisionRef);
  assert.equal(frozen.entityReview.confirmations[1].decisionRef, frozen.entityReview.finalizationDecisionRef);
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(frozen));
});

/** 无原生表单时显式代理逐项确认，封存仍需独立核对当前版本和完整性。 */
test('MCP 代理只确认指定实体并按当前版本封存，未授权仍需原生表单', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const file = join(repo, target.planPath);
  await writeFile(file, JSON.stringify(registrationPlan()));
  const decide = 'request_v1_entity_decision';
  const finalize = 'finalize_v1_entity_review';
  const [{ tools }, listed] = request(repo, [{ method: 'tools/list' }, tool('list_v1_entities', target)]);
  for (const name of [decide, finalize]) {
    const { properties } = tools.find((item) => item.name === name).inputSchema;
    assert.equal(properties.delegated.type, 'boolean');
    assert.equal(properties.reviewVersion.type, 'string');
  }
  const { reviewVersion, entities: [{ key }] } = success(listed);
  const confirm = { ...target, reviewVersion, key, action: 'confirm' };
  const delegated = { ...target, reviewVersion, delegated: true };
  const [native, early, ...invalid] = request(repo, [
    tool(decide, confirm),
    tool(finalize, delegated),
    tool(decide, { ...confirm, delegated: true, reviewVersion: 'stale' }),
    ...['edit_field', 'delete_field'].map((action) => tool(decide, { ...delegated, key, action, fieldId: 'status' })),
  ]);
  assert.match(native.content[0].text, /MCP_CLIENT_ELICITATION_UNAVAILABLE/);
  assert.match(early.content[0].text, /尚未全部确认/);
  assert.ok(invalid.every((result) => result.isError));
  assert.equal(inspectEntityReview(repo, target).entities[0].status, 'pending');

  success(request(repo, [tool(decide, { ...confirm, delegated: true })])[0]);
  assert.equal(inspectEntityReview(repo, target).entities[0].status, 'confirmed');
  // 在逐项确认完成后检查版本，防止前面的完整性校验掩盖版本遗漏。
  const [manual, missing, stale] = request(repo, [
    tool(finalize, target),
    tool(finalize, { ...target, delegated: true }),
    tool(finalize, { ...delegated, reviewVersion: 'stale' }),
  ]);
  assert.match(manual.content[0].text, /MCP_CLIENT_ELICITATION_UNAVAILABLE/);
  assert.ok(missing.isError && stale.isError);
  assert.equal(inspectEntityReview(repo, target).finalizedAt, null);
  success(request(repo, [tool(finalize, delegated)])[0]);
  const frozen = JSON.parse(await readFile(file, 'utf8'));
  assertFinalizedModuleEntityReview(frozen);
  const { confirmations, finalizationDecisionRef } = frozen.entityReview;
  const agentRef = /^codex-agent:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  assert.deepEqual(confirmations.map((item) => item.key), [key]);
  assert.match(confirmations[0].decisionRef, agentRef);
  assert.match(finalizationDecisionRef, agentRef);
  assert.notEqual(confirmations[0].decisionRef, finalizationDecisionRef);
});

/** 实体卡可直接读取草案，在生成审阅行之前也要拒绝广告临时状态。 */
test('独立实体审阅不接受广告请求或展示状态', async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  const [record] = plan.dataLayer.records;
  for (const patch of [{ id: 'RewardedAdRequest' }, { name: '插页广告展示状态' }, { meaning: '激励视频请求状态' }]) {
    plan.dataLayer.records = [{ ...record, ...patch }];
    await writeFile(join(repo, target.planPath), JSON.stringify(plan));
    assert.throws(() => inspectEntityReview(repo, target), {
      code: 'V1_ENTITY_REVIEW_REQUIRED', message: /广告服务维护临时状态.*原任务结算/,
    });
  }
});

/** 在相同工作项内封存两条定义，为增量确认和整卡顺序检查提供共同起点。 */
async function prepareConfirmedEntities(t) {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const file = join(repo, target.planPath);
  const plan = registrationPlan();
  plan.dataLayer.records.push({ id: 'payment', meaning: '支付记录',
    fields: [{ id: 'status', type: '枚举', meaning: '支付状态', constraints: '待支付或已支付' }] });
  await writeFile(file, JSON.stringify(plan));
  const first = inspectEntityReview(repo, target);
  await finalizeEntityReview(repo, target, {
    reviewVersion: first.reviewVersion, confirmAll: true, decisionRef: 'codex-panel:first',
  });
  return { repo, target, file, frozen: JSON.parse(await readFile(file, 'utf8')) };
}

/** 封存后保留原决定，重复提交旧面板时不得覆盖现有证据。 */
test('D20 封存后拒绝使用确认前的面板重提', async (t) => {
  const { repo, target, file, frozen } = await prepareConfirmedEntities(t);
  const reviewVersion = frozen.entityReview.finalizationPlanVersion;
  assert.match(reviewVersion, /^[A-Za-z0-9_-]+$/);
  assert.equal(inspectEntityReview(repo, target).reviewVersion, reviewVersion);
  const evidence = join(repo, target.reviewPath);
  const before = await readFile(evidence, 'utf8');
  await assert.rejects(finalizeEntityReview(repo, target, {
    reviewVersion, confirmAll: true, decisionRef: 'codex-panel:stale',
  }), /已封存/);
  assert.equal(await readFile(evidence, 'utf8'), before);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), frozen);
});

/** 无数据反馈时允许独立展示调整，仍须逐项校验最终确认凭据。 */
test('D20 数据确认独立校验时间、决定来源和数据归属', async (t) => {
  const { frozen } = await prepareConfirmedEntities(t);
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview({ ...frozen, purpose: '调整显示说明' }));
  const removed = structuredClone(frozen);
  removed.dataLayer.records.pop();
  assert.throws(() => assertFinalizedModuleEntityReview(removed), /确认删除影响/);
  for (const invalid of [
    { finalizedAt: 'invalid' }, { finalizationDecisionRef: 'self' },
  ]) {
    const entityReview = { ...frozen.entityReview, ...invalid };
    assert.throws(() => assertFinalizedModuleEntityReview({ ...frozen, entityReview }), /缺少有效的最终确认/);
  }
});

/** 新一轮保留全部标签，只有新增实体需要绑定本轮决定。 */
test('D17 同卡展示未变、已改和新增实体，仅补确认新增实体', async (t) => {
  const { repo, target, file, frozen } = await prepareConfirmedEntities(t);
  const records = frozen.dataLayer.records;
  // 只改变对象键顺序不影响报名记录，同一实体的约束变化也沿用原确认。
  records[0] = Object.fromEntries(Object.entries(records[0]).reverse());
  records[1].fields[0].constraints = '待支付、已支付或已退款';
  records.push({ id: 'invoice', meaning: '发票记录', fields: [{ id: 'number', type: '字符串', meaning: '发票号' }] });
  await writeFile(file, JSON.stringify(frozen, null, 2));
  const next = { ...target, reviewPath: 'evidence/next.json' };
  const current = inspectEntityReview(repo, next);
  assert.deepEqual(current.entities.map(({ key, status }) => [key, status]), [
    ['record:registration', 'confirmed'], ['record:payment', 'confirmed'], ['record:invoice', 'pending'],
  ]);
  assert.equal(current.finalizedAt, null);
  await finalizeEntityReview(repo, next, {
    reviewVersion: current.reviewVersion, confirmAll: true, decisionRef: 'codex-panel:second',
  });
  const updated = JSON.parse(await readFile(file, 'utf8'));
  assertFinalizedModuleEntityReview(updated);
  // 历史决定仍可保留，只比较各实体标识对应的决定。
  const decisions = current.entities.map(({ key }) => updated.entityReview.confirmations
    .filter((item) => item.key === key).map((item) => item.decisionRef));
  assert.deepEqual(decisions, [['codex-panel:first'], ['codex-panel:first'], ['codex-panel:second']]);
});

/** 调整标签顺序不改变归属，逐项决定仍然有效。 */
test('D17 实体重排后无需重新封存，原有逐项确认保持不变', async (t) => {
  const { repo, target, file, frozen } = await prepareConfirmedEntities(t);
  frozen.dataLayer.records.reverse();
  await writeFile(file, JSON.stringify(frozen));
  assertFinalizedModuleEntityReview(frozen);
  const current = inspectEntityReview(repo, target);
  assert.equal(current.finalizedAt, frozen.entityReview.finalizedAt);
  assert.deepEqual(current.entities.map(({ status }) => status), ['confirmed', 'confirmed']);
});

test('同一实体的属性请求可独立撤销，全部处理后统一确认', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  plan.dataLayer.records[0].fields.push({ id: 'date', name: '时间', type: '字符串', meaning: '报名时间' });
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const card = success(request(repo, [tool('show_v1_entity', target)])[0]);
  const entity = card.entities[0];
  const submit = (args) => request(repo, [tool('submit_v1_entity_panel', {
    token: card.token, reviewVersion: card.reviewVersion, key: entity.key, ...args,
  })])[0];
  let state = success(submit({ action: 'delete_field', fieldId: 'status' }));
  state = success(submit({ action: 'edit_field', fieldId: 'date', description: '记录确认时间' }));
  assert.equal(state.pendingCount, 2);
  assert.equal(submit({ action: 'finalize' }).isError, true);
  const changes = state.entities[0].pendingFieldChanges;
  state = success(submit({ action: 'cancel_request', requestId: changes[0].requestId }));
  assert.equal(state.pendingCount, 1);
  assert.equal(state.entities[0].pendingFieldChanges[0].fieldId, 'date');
  assert.equal(submit({ action: 'cancel_request', requestId: changes[0].requestId }).isError, true);
  state = success(submit({ action: 'cancel_request', requestId: changes[1].requestId }));
  assert.equal(state.canFinalize, true);
  state = success(submit({ action: 'finalize' }));
  assert.ok(state.finalizedAt);
  const frozen = JSON.parse(await readFile(join(repo, target.planPath), 'utf8'));
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(frozen));
});

test('模块令牌保留所有实体的待回写请求，单实体令牌不能操作其他实体', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  plan.dataLayer.records.push({ id: 'payment', name: '支付记录', meaning: '付款情况',
    fields: [{ id: 'amount', name: '金额', type: '数字', meaning: '支付金额' }] });
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const module = success(request(repo, [tool('show_v1_entity', target)])[0]);
  const single = success(request(repo, [tool('show_v1_entity', { ...target, key: 'record:registration' })])[0]);
  assert.equal(module.workItemId, 'registration');
  assert.equal(single.workItemId, module.workItemId);
  assert.equal(single.scopeName, 'form');
  const payment = module.entities[1];
  const forbidden = request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: module.reviewVersion, key: payment.key,
    action: 'edit_field', fieldId: 'amount', description: '越界修改',
  })])[0];
  assert.equal(forbidden.isError, true);
  assert.equal(request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: module.reviewVersion, action: 'finalize',
  })])[0].isError, true);
  for (const action of ['confirm', 'confirm_all']) {
    assert.equal(request(repo, [tool('submit_v1_entity_panel', {
      token: module.token, reviewVersion: module.reviewVersion, key: payment.key, action,
    })])[0].isError, true);
  }
  const changed = success(request(repo, [tool('submit_v1_entity_panel', {
    token: module.token, reviewVersion: module.reviewVersion, key: payment.key,
    action: 'edit_field', fieldId: 'amount', description: '显示实际付款金额',
  })])[0]);
  assert.equal(changed.pendingCount, 1);
  assert.equal(changed.entities[1].status, 'change-requested');
  assert.equal(changed.canFinalize, false);
  assert.equal(request(repo, [tool('submit_v1_entity_panel', {
    token: module.token, reviewVersion: changed.reviewVersion, action: 'finalize',
  })])[0].isError, true);
  const listed = success(request(repo, [tool('list_v1_entities', { linkToken: module.token })])[0]);
  assert.equal(listed.pendingRequests[0].key, payment.key);
  plan.dataLayer.records[1].fields[0].meaning = '实际付款金额';
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const resolved = success(request(repo, [tool('resolve_v1_entity_decision', {
    linkToken: module.token, requestId: listed.pendingRequests[0].id, keys: [payment.key],
  })])[0]);
  assert.equal(resolved.pendingRequests.length, 0);
  assert.equal(resolved.entities.length, 2);
});

test('实体删除须先确认接手方案，回写须保留功能与验收', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  const entry = { kind: 'function', id: 'submit-registration', description: '提交报名', acceptance: '提交后可回查状态' };
  plan.entries = [entry];
  plan.dataLayer.records[0].verification = { kind: entry.kind, id: entry.id };
  plan.dataLayer.records.push({ id: 'payment', name: '支付记录', meaning: '付款情况',
    fields: [{ id: 'amount', name: '金额', type: '数字', meaning: '支付金额' }] });
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const card = success(request(repo, [tool('show_v1_entity', target)])[0]);
  const submit = (state, entity, action, extra = {}) => request(repo, [tool('submit_v1_entity_panel', {
    token: card.token, reviewVersion: state.reviewVersion, key: entity.key, action, ...extra,
  })])[0];
  let state = success(submit(card, card.entities[0], 'delete_entity'));
  assert.equal(state.entities[0].pendingEntityChange.operation, 'delete');
  assert.equal(state.entities[1].status, 'pending');
  assert.equal(state.canFinalize, false);
  const pending = success(request(repo, [tool('list_v1_entities', { linkToken: card.token })])[0]).pendingRequests[0];
  const resolution = tool('resolve_v1_entity_decision', { linkToken: card.token, requestId: pending.id, keys: [pending.key] });
  const [registration] = plan.dataLayer.records.splice(0, 1);
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  assert.match(request(repo, [resolution])[0].content[0].text, /需要用户确认影响方案/u);
  plan.dataLayer.records.unshift(registration);
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  approveDeletion(repo, card.token, state, state.entities[0], [{
    id: 'register', function: '提交报名', design: '报名状态', acceptance: '提交后可回查状态',
    takeover: '活动记录模块保存状态', entries: [registration.verification],
  }]);
  plan.dataLayer.records.shift();
  plan.entries = [];
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  assert.match(request(repo, [resolution])[0].content[0].text, /保留的方案条目已被删除/u);
  plan.entries = [{ ...entry, acceptance: '' }];
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  assert.match(request(repo, [resolution])[0].content[0].text, /缺少验收说明/u);
  plan.entries = [{ ...entry, acceptance: '可从活动记录回查报名状态' }];
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  success(request(repo, [resolution])[0]);
  state = success(request(repo, [tool('read_v1_entity_panel', { token: card.token })])[0]);
  assert.equal(state.entities[0].status, 'pending');
  assert.equal(state.canFinalize, true);
});

test('单实体链接支持删除回写，且不能处理其他实体', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  plan.dataLayer.records.push({ id: 'payment', name: '支付记录', meaning: '付款情况',
    fields: [{ id: 'amount', name: '金额', type: '数字', meaning: '支付金额' }] });
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const single = success(request(repo, [tool('show_v1_entity', { ...target, key: 'record:registration' })])[0]);
  const changed = success(request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: single.reviewVersion, action: 'delete_entity',
  })])[0]);
  const pending = changed.entity.pendingEntityChange;
  assert.equal(pending.operation, 'delete');
  assert.equal(request(repo, [tool('resolve_v1_entity_decision', {
    linkToken: single.token, requestId: pending.id, keys: ['record:payment'],
  })])[0].isError, true);
  approveDeletion(repo, single.token, changed, changed.entity);
  plan.dataLayer.records.shift();
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const listed = success(request(repo, [tool('list_v1_entities', { linkToken: single.token })])[0]);
  assert.equal(listed.entityRemoved, true);
  assert.deepEqual(listed.entities, []);
  assert.equal(listed.pendingRequests[0].id, pending.id);
  const resolved = success(request(repo, [tool('resolve_v1_entity_decision', {
    linkToken: single.token, requestId: pending.id, keys: ['record:registration'],
  })])[0]);
  assert.deepEqual(resolved.entities, []);
  assert.deepEqual(resolved.pendingRequests, []);
  const current = success(request(repo, [tool('read_v1_entity_panel', { token: single.token })])[0]);
  assert.equal(current.entityRemoved, true);
  assert.deepEqual(current.entities, []);
  assert.equal(current.canFinalize, false);
  assert.equal(request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: current.reviewVersion, action: 'finalize',
  })])[0].isError, true);
  assert.equal(request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: current.reviewVersion, key: 'record:payment', action: 'delete_entity',
  })])[0].isError, true);
});

test('单实体链接仅可移除明确取消的功能与对应验收', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  const verification = { kind: 'function', id: 'registration' };
  const unrelated = { kind: 'function', id: 'receipt', acceptance: '仍可查询凭证' };
  plan.entries = [{ ...verification, acceptance: '可以提交报名' }, unrelated];
  plan.dataLayer.records[0].verification = verification;
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const single = success(request(repo, [tool('show_v1_entity', { ...target, key: 'record:registration' })])[0]);
  const changed = success(request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: single.reviewVersion, action: 'delete_entity',
  })])[0]);
  approveDeletion(repo, single.token, changed, changed.entity, [{
    id: 'register', function: '报名功能', design: '报名表单', acceptance: '可以提交报名',
    takeover: '管理模块接手报名入口', entries: [verification],
  }], ['register']);
  plan.dataLayer = { records: [], noDataReason: '取消报名功能，不再需要报名实体。' };
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const resolution = tool('resolve_v1_entity_decision', {
    linkToken: single.token, requestId: changed.entity.pendingEntityChange.id, keys: ['record:registration'],
  });
  assert.match(request(repo, [resolution])[0].content[0].text, /已取消的方案条目仍然存在/u);
  plan.entries.shift();
  // 批准后新增的凭证实体误用已取消的验收，拒绝结清并保留原请求供纠正。
  plan.dataLayer = { records: [{ id: 'receipt', meaning: '凭证记录', verification,
    fields: [{ id: 'number', type: '字符串', meaning: '凭证编号' }] }] };
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  assert.match(request(repo, [resolution])[0].content[0].text, /receipt 仍引用已取消的验收条目/u);
  plan.dataLayer = { records: [], noDataReason: '凭证查询由已有服务提供，不在本模块维护凭证实体。' };
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  success(request(repo, [resolution])[0]);
  const current = success(request(repo, [tool('read_v1_entity_panel', { token: single.token })])[0]);
  assert.equal(current.entityRemoved, true);
  assert.equal(current.canFinalize, true);
  const final = success(request(repo, [tool('submit_v1_entity_panel', {
    token: single.token, reviewVersion: current.reviewVersion, action: 'finalize',
  })])[0]);
  assert.ok(final.finalizedAt);
  // 删至零项保留删除确认，后续说明编辑不撤销决定。
  const saved = JSON.parse(await readFile(join(repo, target.planPath), 'utf8'));
  assert.deepEqual(saved.dataLayer.records, []);
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(saved));
  saved.dataLayer.noDataReason = '本模块不再提供凭证查询。';
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(saved));
});

test('模块最后一个已确认实体完成删除审批与回写后，仍可对已有审阅记录最终确认', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const card = success(request(repo, [tool('show_v1_entity', target)])[0]);
  // 先确认实体，再走同一模块卡的删除授权，不能用直接改空清单替代影响审批。
  const [entity] = card.entities;
  await recordEntityDecision(repo, target, { reviewVersion: card.reviewVersion,
    key: entity.key, description: entity.description }, 'codex-panel:test-entity-confirm');
  const pending = success(request(repo, [tool('submit_v1_entity_panel', {
    token: card.token, reviewVersion: card.reviewVersion, key: entity.key, action: 'delete_entity',
  })])[0]);
  assert.equal(pending.canFinalize, false);
  approveDeletion(repo, card.token, pending, pending.entities[0]);
  plan.dataLayer = { records: [], noDataReason: '复用其他模块的实体。' };
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const requestId = pending.entities[0].pendingEntityChange.id;
  success(request(repo, [tool('resolve_v1_entity_decision', { linkToken: card.token, requestId, keys: [entity.key] })])[0]);
  const current = success(request(repo, [tool('read_v1_entity_panel', { token: card.token })])[0]);
  assert.deepEqual(current.entities, []);
  assert.equal(current.canFinalize, true);
  const final = success(request(repo, [tool('submit_v1_entity_panel', {
    token: card.token, reviewVersion: current.reviewVersion, action: 'finalize',
  })])[0]);
  assert.ok(final.finalizedAt);
  const { entityReview } = JSON.parse(await readFile(join(repo, target.planPath), 'utf8'));
  assert.deepEqual(entityReview.confirmations, []);
  assert.equal(entityReview.requests.find(row => row.id === requestId)?.status, 'applied');
});

test('首次无实体的模块无需最终确认', { timeout: 15000 }, async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const plan = registrationPlan();
  plan.dataLayer = { records: [], noDataReason: '复用其他模块的实体。' };
  await writeFile(join(repo, target.planPath), JSON.stringify(plan));
  const card = success(request(repo, [tool('show_v1_entity', target)])[0]);
  assert.deepEqual(card.entities, []);
  assert.equal(card.canFinalize, false);
  assert.equal(request(repo, [tool('submit_v1_entity_panel', {
    token: card.token, reviewVersion: card.reviewVersion, action: 'finalize',
  })])[0].isError, true);
});

/** 在相同的原始方案上提交多个属性请求，分别核对各次回写的目标。 */
async function prepareFieldRequests(t, changes) {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const file = join(repo, target.planPath);
  const plan = registrationPlan();
  const fields = plan.dataLayer.records[0].fields;
  fields.push({ id: 'date', type: '日期', meaning: '报名日期' });
  await writeFile(file, JSON.stringify(plan));
  const { reviewVersion, entities: [entity] } = inspectEntityReview(repo, target);
  for (const [index, fieldChange] of changes.entries()) {
    await recordEntityDecision(repo, target, {
      reviewVersion, key: entity.key, fieldChange,
    }, `codex-panel:field-change-${index}`);
  }
  const requests = inspectEntityReview(repo, target).pendingRequests;
  /** 使用请求提交时的实体键绑定回写，避免把下游消费者混入结果。 */
  const resolveField = (index, extra = {}) => resolveEntityDecision(repo, target, {
    requestId: requests[index].id, keys: [entity.key], ...extra,
  });
  /** 只更新方案文件，保留原请求对应的字段快照。 */
  const save = () => writeFile(file, JSON.stringify(plan));
  return { fields, save, resolveField };
}

/** 同一实体的两条新增请求不能用既有属性或共用一份新增结果结清。 */
test('D18 新增请求只接受实际新增且未被其他请求认领的属性 ID', async (t) => {
  const { fields, save, resolveField } = await prepareFieldRequests(t, [
    { action: 'add', description: '增加联系人' }, { action: 'add', description: '增加联系电话' },
  ]);
  fields.push({ id: 'contact', type: '字符串', meaning: '联系人' },
    { id: 'phone', type: '字符串', meaning: '联系电话' });
  await save();
  for (const fieldIds of [undefined, [], ['date'], ['missing'], ['contact', 'contact']]) {
    await assert.rejects(resolveField(0, { fieldIds }), /新增属性须指定/);
  }
  const first = await resolveField(0, { fieldIds: ['contact'] });
  assert.equal(first.pendingRequests.length, 1);
  await assert.rejects(resolveField(1, { fieldIds: ['contact'] }), /新增属性须指定/);
  const last = await resolveField(1, { fieldIds: ['phone'] });
  assert.equal(last.pendingRequests.length, 0);
});

/** 目标字段的存在性与说明要分别核对，不能仅凭实体整体变化结清请求。 */
test('D18 修改须保留原属性 ID，删除须移除目标，两者均不传 fieldIds', async (t) => {
  const { fields, save, resolveField } = await prepareFieldRequests(t, [
    { action: 'edit', fieldId: 'status', description: '增加审核中状态' },
    { action: 'delete', fieldId: 'date' },
  ]);
  fields[1].meaning = '提交报名的日期';
  await save();
  await assert.rejects(resolveField(0), /指定属性尚未写回/);
  await assert.rejects(resolveField(1), /指定属性尚未删除/);
  fields[0].id = 'new-status';
  fields[0].meaning = '待提交、审核中或已提交';
  await save();
  await assert.rejects(resolveField(0), /指定属性尚未写回/);
  fields[0].id = 'status';
  fields.pop();
  await save();
  await assert.rejects(resolveField(0, { keys: ['record:registration', 'record:other'] }), /修改后的实体/);
  for (const index of [0, 1]) {
    await assert.rejects(resolveField(index, { fieldIds: ['status'] }), /仅新增属性/);
  }
  const first = await resolveField(0);
  assert.equal(first.pendingRequests.length, 1);
  const last = await resolveField(1);
  assert.equal(last.pendingRequests.length, 0);
  assert.equal(last.entities[0].status, 'pending');
});

test('在插件外登记聊天决定、回写并复核 V1 最终确认', async (t) => {
  const { repo } = await workspaces(t);
  const target = { planPath: 'plan.json', reviewPath: 'evidence/review.json' };
  const file = join(repo, target.planPath);
  const plan = registrationPlan();
  await writeFile(file, JSON.stringify(plan));
  const previous = inspectEntityReview(repo, target);
  const [entity] = previous.entities;
  await recordEntityDecision(repo, target, {
    reviewVersion: previous.reviewVersion, key: entity.key,
    fieldChange: { action: 'edit', fieldId: 'status', description: '加入处理中的状态' },
  }, 'codex-panel:test-change');
  const state = inspectEntityReview(repo, target);
  const [change] = state.pendingRequests;
  await assert.rejects(() => finalizeEntityReview(repo, target, {
    reviewVersion: state.reviewVersion, decisionRef: 'codex-panel:test-early',
  }), /待处理/);
  const resolution = { requestId: change.id, keys: [entity.key] };
  await assert.rejects(() => resolveEntityDecision(repo, target, resolution), /尚未写回/);
  plan.dataLayer.records[0].fields[0].meaning = '待提交、处理中或已提交';
  plan.purpose = '处理报名及处理中状态';
  await writeFile(file, JSON.stringify(plan));
  const reviewBefore = await readFile(join(repo, target.reviewPath), 'utf8');
  await assert.rejects(() => resolveEntityDecision(repo, target, resolution, {
    binding: { workItemId: 'other', objectId: plan.objectId },
  }), /模块身份已变化/);
  await assert.rejects(() => resolveEntityDecision(repo, target, resolution, {
    binding: { workItemId: plan.workItemId, objectId: plan.objectId, key: 'record:other' },
  }), /链接仅可结清/);
  assert.equal(await readFile(join(repo, target.reviewPath), 'utf8'), reviewBefore);
  const revised = await resolveEntityDecision(repo, target, resolution);
  const [current] = revised.entities;
  await recordEntityDecision(repo, target, {
    reviewVersion: revised.reviewVersion, key: current.key, description: current.description,
  }, 'codex-panel:test-entity-confirm');
  const sealed = await finalizeEntityReview(repo, target, { reviewVersion: revised.reviewVersion, decisionRef: 'codex-panel:test-finalize' });
  assert.ok(sealed.finalizedAt);
  const frozen = JSON.parse(await readFile(file, 'utf8'));
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(frozen));
  await writeFile(file, JSON.stringify({ ...frozen, purpose: '再次变化' }));
  assert.equal(inspectEntityReview(repo, target).finalizedAt, sealed.finalizedAt);

  // 新证据目录不复制旧请求，编辑模块说明不应撤销确认。
  const next = { ...target, reviewPath: 'evidence/next.json' };
  await finalizeEntityReview(repo, next, {
    reviewVersion: inspectEntityReview(repo, next).reviewVersion, confirmAll: true, decisionRef: 'codex-panel:next',
  });
  const updated = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(updated.entityReview.requests, []);
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview(updated));
  assert.doesNotThrow(() => assertFinalizedModuleEntityReview({ ...updated, purpose: '再次调整' }));
});

test('工坊切换已登记工作项并显示阻断', { timeout: 15000 }, async (t) => {
  const { repo, other } = await workspaces(t);
  const empty = success(request(repo, [tool('read_app_workshop', { projectPath: repo })])[0]);
  assert.equal(empty.project.path, await realpath(repo));
  assert.equal(empty.current, null);
  assert.ok(empty.stages.every(({ status }) => status === 'pending'));
  assert.deepEqual(empty.visualStages.map(({ id }) => id), ['V0', 'V1', 'V2', 'V3', 'V4']);
  assert.equal(empty.visualStages[0].label, '生产分析');

  // 先登记独立页面并显式冻结图片路线，后续项目继承同一选择。
  const page = await initializeWork({ repo, args: {
    id: 'registration', stack: 'flutter', type: 'PAGE', objective: '制作报名模块', 'project-id': 'app-a', 'design-image-method': 'host-tool',
  } });
  const launch = await initializeWork({ repo, args: {
    id: 'launch', stack: 'flutter', type: 'PROJECT', objective: '明确产品目标', 'project-id': 'app-a',
  } });
  const path = page.metadata.workItemPath;
  await writeFile(join(repo, '.workflow-control/work-items/damaged.json'), '{');
  await writeFile(join(repo, '.workflow-control/work-items/null.json'), 'null');
  await assert.rejects(initializeWork({ repo, args: { id: 'early-page', stack: 'flutter', type: 'PAGE', objective: '提前制作', 'project-id': 'app-a' } }), /尚未完成/);
  await writeFile(join(repo, 'private.json'), '不应回显的内容');
  await transitionWork({ repo, workItem: path, to: 'BLOCKED', args: { reason: '等待数据范围确认' } });

  const before = await readFile(join(repo, path), 'utf8');
  const [selected, firstStage, otherProject, ...rejected] = request(repo, [
    tool('read_app_workshop', { projectPath: repo, workItemPath: path }),
    tool('read_app_workshop', { projectPath: repo, workItemPath: launch.metadata.workItemPath }),
    tool('read_app_workshop', { projectPath: other }),
    tool('read_app_workshop', { projectPath: repo, workItemPath: join(other, path) }),
    tool('read_app_workshop', { projectPath: repo, workItemPath: 'private.json' }),
  ]);
  const result = success(selected);
  assert.equal(result.selection, 'selected');
  assert.equal(result.current.id, 'registration');
  assert.equal(result.current.visualStage, 'V1');
  assert.equal(result.current.state, 'BLOCKED');
  assert.deepEqual(result.current.blocking, ['等待数据范围确认']);
  assert.ok(result.warnings.some((warning) => warning.includes('damaged.json')));
  assert.equal(success(firstStage).current.stageId, 'commercial-initiation');
  assert.equal(success(otherProject).project.path, await realpath(other));
  assert.equal(success(otherProject).current, null);
  assert.ok(rejected.every(({ isError }) => isError));
  assert.match(rejected.at(-1).content[0].text, /工作项无法读取/);
  assert.doesNotMatch(rejected.at(-1).content[0].text, /不应回显的内容/);
  assert.equal(await readFile(join(repo, path), 'utf8'), before);
});
