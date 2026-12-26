import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { checkAcceptanceQuality, gameAcceptancePlan } from '../../skills/app-workflow-control/scripts/runtime/game-final-acceptance.mjs';
import { bindReviewQuality, qualityAction } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-quality.mjs';
import { callStage5ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { initializeWork, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { frozenReview, putJson, readWork } from './controller-fixture.mjs';

/** 独立构造最终集成候选，范围、总报告和每个行为的独立证据分别冻结。 */
async function setup(t, caseIds = ['main']) {
  const repo = await mkdtemp(join(tmpdir(), 'game-final-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const key of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_RESET_PREVIEWS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const previous = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const { metadata: { workItemPath } } = await initializeWork({ repo, args: {
    id: 'game-final', stack: 'phaser', type: 'INTEGRATION', 'integration-purpose': 'final', objective: '确认本版游戏完整流程',
  } });
  const work = await readWork(repo, workItemPath);
  work.globalState = 'VALIDATING';
  Object.assign(work.gateStatus, { F0: 'PASS', F1: 'PASS', F2: 'PASS' });
  const { projectId, workItemId, stack } = work;
  const identity = { schemaVersion: '1.0', projectId, workItemId, stack };
  /** 摘要取自实际写入内容，避免用预设值绕过生产校验。 */
  const freeze = async (path, value) => frozenReview(repo, await putJson(repo, path, { ...identity, ...value }));
  const cases = caseIds.map(caseId => ({ caseId, objectIds: ['a'] }));
  const integrationScopeRef = await freeze('check/scope.json', { cases });
  const results = [];
  for (const entry of cases) {
    const evidenceRef = await freeze('check/' + entry.caseId + '.json', { ...entry, status: 'PASS' });
    results.push({ ...entry, evidenceRef });
  }
  const integrationEvidenceRef = await freeze('check/report.json', { cases: results, status: 'PASS' });
  await putJson(repo, workItemPath, { ...work, integrationScopeRef, integrationEvidenceRef });

  /** 默认仅关联主流程，额外冻结的用例必须显式纳入验收。 */
  function check(id, title, description, status = 'PASS') {
    return { id, title, description, status, caseIds: ['main'], artifacts: [results[0].evidenceRef] };
  }
  const items = [
    check('scope', '需求范围', '完整覆盖开局、采集和结算'),
    { ...check('playthrough', '完整流程', '从开局采集到结算再开启下一局', 'HUMAN'),
      signals: { fun: '连击会提升采集速度', depth: '可组合不同工具', dropoff: '后期等待时间较长', replay: '重开可尝试新路线' } },
    check('balance', '数值平衡', '首轮可获得升级所需的矿石'),
    check('experience', '视觉与操作', '核对采集反馈与触控手感', 'HUMAN'),
    check('operations', '运营体验', '活动入口可返回本局'),
    { ...check('performance', '性能指标', '核对首次加载耗时'),
      metrics: [{ name: '加载', unit: 'ms', actual: 100, limit: 300, rule: 'max' }] },
    { id: 'summary', title: '综合评估', description: '结合本版回归记录和人工体验作出决定' },
  ];
  const manifest = { schemaVersion: '1.0', workItemId, stage: '7', kind: 'final-acceptance', mode: 'all',
    reviewId: 'final-acceptance', title: '本版游戏整体验收', integrationScopeRef, integrationEvidenceRef, items };
  /** 同一清单路径和批次反复送审，验证旧版本令牌不会误批新版。 */
  async function send(input = manifest) {
    const manifestPath = await putJson(repo, 'check/review.json', input);
    return callStage5ReviewTool(repo, 'show_workflow_evidence_review', { workItemPath, manifestPath });
  }
  /** 批准和退回均通过正式的整卡决定接口。 */
  const decide = ({ token }, decision) => callStage5ReviewTool(repo, 'submit_stage5_review', {
    token, decision, ...(decision === 'REJECTED' && { feedback: '请补齐回归并修复后重送' }),
  });
  /** 每次重新读取工作项，验证门禁可独立回查当前决定和证据。 */
  const gate = () => assertEngineeringReviews(repo, loadWork(repo, workItemPath));
  return { repo, workItemPath, manifest, items, send, decide, gate, results };
}

test('阶段 7 游戏须整卡确认一次，重送使旧稿失效，已批准的独立证据变更后阻断', async t => {
  const { repo, manifest, items, send, decide, gate, results } = await setup(t);
  assert.throws(gate, /验收|确认/);
  const first = await send();
  assert.throws(gate, /待用户确认/);
  items[6].description = '按复验后的记录一次确认本版';
  const revised = await send();
  assert.notEqual(revised.reviewVersion, first.reviewVersion);
  await assert.rejects(decide(first, 'APPROVED'), /变化|失效|过期|更新|重新/);
  const { checks, canApprove, candidate } = revised.finalAcceptance;
  assert.equal(candidate, manifest.integrationEvidenceRef.sha256.slice(0, 12));
  assert.equal(canApprove, true);
  assert.deepEqual(checks.map(({ id, status }) => [id, status]), items.map(item => [item.id, item.status ?? 'HUMAN']));
  checks.forEach(({ label }, index) => assert.ok(label.startsWith('7.' + (index + 1))));
  await decide(revised, 'APPROVED');
  assert.doesNotThrow(gate);
  await putJson(repo, results[0].evidenceRef.path, { status: 'FAIL' });
  assert.throws(gate, /变化|失效|不匹配/);
});

test('阶段 7 未通过和待验证的验收项可退回，修复后同批重送才能放行', async t => {
  const { items, send, decide, gate } = await setup(t);
  const original = structuredClone(items);
  Object.assign(items[5], { status: 'FAIL', action: '压缩首屏资源并重新测量' });
  items[5].metrics[0].actual = 450;
  Object.assign(items[3], { status: 'PENDING', action: '补充操作反馈的体验记录' });
  const blocked = await send();
  assert.equal(blocked.finalAcceptance.canApprove, false);
  assert.equal(blocked.finalAcceptance.checks.at(-1).status, 'PENDING');
  await assert.rejects(decide(blocked, 'APPROVED'), /失败、待验证/);
  await decide(blocked, 'REJECTED');
  assert.throws(gate, /已退回/);
  items[3] = original[3];
  items[5] = original[5];
  const revised = await send();
  assert.throws(gate, /待用户确认/);
  await decide(revised, 'APPROVED');
  assert.doesNotThrow(gate);
});

test('阶段 7 拒绝漏项、越界、证据替换、伪造人工结论和未达标性能', async t => {
  const { manifest, send } = await setup(t);
  /** 各反例从同一有效清单独立变化，避免前置错误掩盖预期的失败原因。 */
  async function invalid(change, pattern) {
    const input = structuredClone(manifest);
    change(input.items);
    await assert.rejects(send(input), pattern);
  }
  await invalid(items => items.pop(), /七项/);
  await invalid(items => { items[0].caseIds = ['outside']; }, /范围外用例/);
  await invalid(items => { items[0].artifacts = [manifest.integrationEvidenceRef]; }, /独立 PASS/);
  for (const index of [1, 3]) await invalid(items => { items[index].status = 'PASS'; }, /人工体验/);
  await invalid(items => { delete items[1].signals.dropoff; }, /流失/);
  await invalid(items => { items[5].metrics[0].actual = 301; }, /未达到预算/);
  await invalid(items => { items[5].metrics.push({ name: '帧率', unit: 'fps', actual: 29, limit: 30, rule: 'min' }); }, /未达到预算/);
  await invalid(items => { items[6].status = 'PASS'; }, /系统计算/);
  await invalid(items => { items[0].status = 'PENDING'; }, /修复或补证/);
  assert.equal((await send()).finalAcceptance.canApprove, true);
});

test('阶段 7 回归已通过但未关联所有冻结用例时也禁止批准', async t => {
  const { items, send, decide, results } = await setup(t, ['main', 'restart']);
  const partial = await send();
  assert.equal(partial.finalAcceptance.canApprove, false);
  assert.equal(partial.finalAcceptance.checks.at(-1).status, 'PENDING');
  await assert.rejects(decide(partial, 'APPROVED'), /未覆盖的用例/);
  items[0].caseIds.push('restart');
  items[0].artifacts.push(results[1].evidenceRef);
  assert.equal((await send()).finalAcceptance.canApprove, true);
});

test('阶段 7 按评分改进只交接选中的低分项和候选依据，不会代签或重算未评维度', async t => {
  const { repo, workItemPath, manifest, gate } = await setup(t);
  const work = loadWork(repo, workItemPath);
  const plan = gameAcceptancePlan(work);
  assert.equal(gameAcceptancePlan({ ...work, integrationPurpose: 'feature' }), undefined);
  assert.equal(gameAcceptancePlan({ ...work, stack: 'flutter' }), undefined);
  assert.deepEqual(plan.checks.map(row => row.id), manifest.items.map(row => row.id));
  const quality = { items: plan.checks.slice(0, 6).map(({ id, label, rubric }) => ({
    id, label, rubric, criteria: Array.from({ length: 5 }, (_, index) => {
      if (!index && ['playthrough', 'experience'].includes(id)) return { score: null, method: 'human', reason: '由用户体验' };
      if (!index && id === 'performance') return { score: 2, method: 'measured', evidence: '加载实测 100 ms', reason: '达到预算' };
      return { score: id === 'balance' ? 1 : 2, reason: '核对成长节奏' };
    }),
  })) };
  const manifestPath = await putJson(repo, 'check/graded.json', manifest);
  const args = { workItemPath, manifestPath };
  /** 使用 MCP 的同一送审分发路径，在切换旧槽前检查评分。 */
  const show = input => callStage5ReviewTool(repo, 'show_workflow_evidence_review', args, undefined, input);
  await assert.rejects(show({ items: quality.items.slice(1) }), /全部适用项/);
  const card = await show(quality);
  await bindReviewQuality(card, quality);
  assert.equal(card.quality.score, null);
  assert.equal(card.quality.scored, 4);
  const result = await qualityAction({ scope: { token: card.token }, snapshot: card },
    { action: 'optimize', token: card.token, key: card.qualityKey, ids: ['balance'], target: 9 });
  const { message } = result.structuredContent;
  assert.match(message, /7.7 自动修复并复验/);
  assert.ok(message.includes(manifest.integrationEvidenceRef.sha256));
  assert.ok(message.includes(manifestPath));
  assert.match(message, /"ids":\["balance"\]/);
  assert.throws(gate, /待用户确认/);
});

test('阶段 7 数值和运营可按范围排除，可选评分只覆盖适用项并使用对应量表', async t => {
  const { manifest, items, send, decide, gate } = await setup(t);
  for (const [index, description] of [[2, '本版无成长数值系统'], [4, '本版无盈利与运营活动']]) {
    const { id, title } = items[index];
    items[index] = { id, title, description, status: 'NA', artifacts: [manifest.integrationScopeRef] };
  }
  const card = await send();
  const acceptance = card.finalAcceptance;
  assert.equal(acceptance.canApprove, true);
  assert.deepEqual(acceptance.checks.filter(item => item.status === 'NA').map(item => item.id), ['balance', 'operations']);
  const manual = [{ method: 'human', score: null }];
  const scores = [{ id: 'scope', rubric: 'overall' }, { id: 'playthrough', rubric: 'overall', criteria: manual },
    { id: 'experience', rubric: 'ui', criteria: manual }, { id: 'performance', rubric: 'engineering', criteria: [{ method: 'measured' }] }];
  assert.throws(() => checkAcceptanceQuality(acceptance, { items: scores.map(item => ({ ...item, criteria: [] })) }), /人工维度/);
  assert.throws(() => checkAcceptanceQuality(acceptance, { items: [...scores.slice(0, 3), { ...scores[3], criteria: [] }] }), /实测维度/);
  assert.doesNotThrow(() => checkAcceptanceQuality(acceptance, { items: scores }));
  assert.throws(() => checkAcceptanceQuality(acceptance, { items: scores.slice(1) }), /全部适用项/);
  assert.throws(() => checkAcceptanceQuality(acceptance, { items: [...scores, { id: 'summary', rubric: 'overall' }] }), /重复计分/);
  assert.throws(() => checkAcceptanceQuality(acceptance, { items: [...scores.slice(0, 3), { id: 'performance', rubric: 'ui' }] }), /量表/);
  await decide(card, 'APPROVED');
  assert.doesNotThrow(gate);
});
