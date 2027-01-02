import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approveEntityDeletionPlan,
  assertEntityDeletionApplied,
  createEntityDeletionPlan,
} from '../../skills/app-workflow-control/scripts/runtime/module-entity-deletion.mjs';

/** 构造模块或全局实体的相同删除场景，便于验证两种验收引用格式。 */
function deletionFixture({ global = false, shared = false } = {}) {
  const verification = global ? 'process' : { kind: 'step', id: 'process' };
  const reference = global ? { kind: 'flow', id: 'process' } : verification;
  const records = [{ id: 'source', verification }];
  if (shared) records.push({ id: 'other', verification });
  const plan = {
    dataLayer: { records },
    ...(global
      ? { checkedFlows: [{ id: 'process', description: '核对处理结果' }] }
      : { entries: [{ ...reference, acceptance: '核对处理结果' }] }),
  };
  const session = { plan, reviewVersion: 'plan-version', entities: new Map([['record:source', {}]]) };
  const request = { key: 'record:source' };
  const impact = { id: 'remove-feature', function: '处理功能', design: '处理流程',
    acceptance: '核对处理结果', takeover: '按用户选择取消功能', entries: [reference] };
  request.deletionPlan = createEntityDeletionPlan(session, request, { impacts: [impact] });
  return { session, request };
}

/** 以用户选择取消唯一影响项的场景为基础，进入正式回写阶段。 */
function approveCancellation(session, request) {
  approveEntityDeletionPlan(session, request, {
    planVersion: request.deletionPlan.version, cancelImpactIds: ['remove-feature'],
  }, 'codex-panel:test');
}

/** 根据计划类型移除原实体及被取消的专属验收条目。 */
function applyCancellation(session) {
  session.plan.dataLayer.records = [];
  if (session.plan.entries) session.plan.entries = [];
  if (session.plan.checkedFlows) session.plan.checkedFlows = [];
}

test('D19 逐项代理确认的回执不能用于批准实体删除影响', () => {
  const { session, request } = deletionFixture({ global: false });
  const input = { planVersion: request.deletionPlan.version, cancelImpactIds: ['remove-feature'] };
  assert.throws(() => approveEntityDeletionPlan(session, request, input,
    'codex-agent:91af31ce-5f58-47dd-a054-132a9623ea96'), /缺少用户实际审阅决定/);
  assert.equal(request.deletionPlan.approval, undefined);
});

test('D19 批准前已有实体共用验收条目时不能取消', () => {
  for (const global of [false, true]) {
    const { session, request } = deletionFixture({ global, shared: true });
    assert.throws(() => approveCancellation(session, request), /取消项与保留项/);
    assert.equal(request.deletionPlan.approval, undefined);
  }
});

test('D19 批准后新增实体引用已取消验收时拒绝结清', () => {
  for (const global of [false, true]) {
    const { session, request } = deletionFixture({ global });
    approveCancellation(session, request);
    applyCancellation(session);
    // 保留实体在批准后新增验收依赖，原影响计划的快照无法提前覆盖。
    session.plan.dataLayer.records.push({ id: 'receiver',
      verification: global ? 'process' : { kind: 'step', id: 'process' } });
    assert.throws(() => assertEntityDeletionApplied(session, request), /取消项与保留项/);
  }
});

test('D19 无共用验收且已删除专属条目时可以结清', () => {
  for (const global of [false, true]) {
    const { session, request } = deletionFixture({ global });
    approveCancellation(session, request);
    applyCancellation(session);
    assert.doesNotThrow(() => assertEntityDeletionApplied(session, request));
  }
});

test('D19 空影响计划不能遗漏实体已有验收条目', () => {
  for (const global of [false, true]) {
    const { session, request } = deletionFixture({ global });
    assert.throws(() => createEntityDeletionPlan(session, request, {
      impacts: [], noImpactReason: '没有其他影响',
    }), /影响方案必须关联该条目/);
  }
});
