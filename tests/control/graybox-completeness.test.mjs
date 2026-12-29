import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setup } from './stage5-review-fixture.mjs';
import { grayboxConsent, grayboxSkip, playableFixture } from './graybox-fixture.mjs';
import { frozenReview, prepareFormalVisualFixture, putJson, readWork } from './controller-fixture.mjs';
import { advanceVisual } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { grayboxChecklist, needsGraybox } from '../../skills/app-workflow-control/scripts/runtime/game-graybox.mjs';
import { evaluateGraybox } from '../../skills/app-workflow-control/scripts/runtime/graybox-verification.mjs';
import { freezeGrayboxScope, gameFacts, grayboxScope, validateGraybox } from '../../skills/app-workflow-control/scripts/runtime/graybox-scope.mjs';
import { continuationInstruction } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { normalizeWorkshopQuality } from '../../skills/app-workflow-control/scripts/runtime/workshop-scoring.mjs';

/** 使用真实审阅和阶段门，临时项目不启动设备、图形窗口或外部服务。 */
async function fixture(t) {
  const f = await setup(t, { type: 'SCENE', stack: 'cocos', designRoute: 'world-2d' });
  await prepareFormalVisualFixture(f);
  const result = await playableFixture(f, true);
  return { ...f, ...result };
}

/** 每次只删一条关键观察，其他实测与高评分保持不变。 */
function without(trace, id) {
  const copy = structuredClone(trace);
  for (const event of copy.sessions[0].events) event.observations = event.observations.filter(row => row.id !== id);
  return copy;
}

test('已确认 GDD 的独立玩法、分支顺序与组合用例不能被模块声明或自填不适用替换', () => {
  const features = new Map(), targets = [];
  const gdd = [
    '## 完整游戏循环', '', '| 循环编号 | 功能顺序 | 验收用例 |', '| --- | --- | --- |',
    '| cycle | take,use,take | repeated |', '', '## 核心规则与状态', '',
    '| 功能编号 | 功能名称 | 所属系统 | 核心玩法 | 玩家操作 | 关联功能 | 失败条件 | 恢复方式 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| take | 获得 | 主流程 | 是 | 选择 | use | 无独立失败：随时可选 | 返回 |',
    '| use | 消耗 | 消费端 | 是 | 点击 | - | 余额不足 | 返回获得 |', '',
    '| 组合编号 | 功能组合 | 验收用例 |', '| --- | --- | --- |', '| cross | take,use | linked |',
  ].join('\n');
  const facts = gameFacts(gdd, (...args) => targets.push(args), features);
  assert.deepEqual(facts.routes, [['take', 'use', 'take']]);
  assert.equal(facts.combinations[0].caseId, 'linked');
  assert.equal(features.size, 2);
  assert.deepEqual(features.get('take').related, ['use']);
  assert.ok(targets.some(row => row[3] === 'repeated'));
  assert.throws(() => gameFacts(gdd.replace('| use | 消耗', '| take | 消耗'), () => {}, new Map()), /重复/);
  assert.throws(() => validateGraybox('scope', { notApplicable: ['loops'] }), /玩法方案/);
});

test('单项、空场景、割裂样本、测试替代实测、缺动作和历史报告均不能送审，方案满分也不能推进', async t => {
  const { repo, workPath, work, trace, submit, automation, scope } = await fixture(t);
  const before = grayboxChecklist(repo, work);
  assert.equal(before.metadata.graybox.checklist.length, 2);
  assert.equal(before.metadata.graybox.implementedCount, 0);
  assert.equal(before.metadata.graybox.metrics.length, 9);
  assert.equal(before.metadata.graybox.repair.stage, 'V1');
  assert.equal(before.metadata.graybox.repair.tasks.length, 2);
  const { events } = trace.sessions[0];
  const local = { ...trace, sessions: [{ sessionId: 'one', entry: 'normal', events: events.slice(0, 3) }] };
  await assert.rejects(submit({ log: local }), /兑换/);
  await assert.rejects(submit({ log: { ...trace, sessions: [] } }), /运行记录/);
  const pieces = { ...trace, sessions: [...local.sessions, { sessionId: 'two', entry: 'normal', events: events.slice(3) }] };
  await assert.rejects(submit({ log: pieces }), /完整循环|组合/);
  await assert.rejects(submit({ run: { executionMode: 'simulation' } }), /运行记录/);
  await assert.rejects(submit({ run: { entryRef: undefined } }), /运行记录/);
  await assert.rejects(submit({ run: { schemaVersion: '1.0' } }), /运行记录/);
  await assert.rejects(submit({ run: { scopeVersion: 'other-scope' } }), /范围/);
  await assert.rejects(submit({ tests: { ...automation, cases: automation.cases.slice(1) } }), /自动用例/);
  for (const id of ['function:exchange', 'state:ready', 'link:open→exchange', 'retry:open', 'combination:use']) {
    await assert.rejects(submit({ log: without(trace, id) }), /退回 V1/);
  }
  const debug = structuredClone(trace);
  debug.sessions[0].entry = 'debug';
  await assert.rejects(submit({ log: debug }), /退回 V1/);
  const broken = structuredClone(trace);
  broken.sessions[0].events[2].from = '不同会话';
  await assert.rejects(submit({ log: broken }), /不连续/);
  const quality = normalizeWorkshopQuality({ target: 9, items: [{ id: 'rules', label: '方案', rubric: 'gameplay',
    criteria: Array.from({ length: 5 }, () => ({ score: 2, reason: '设计分析充分' })) }] });
  assert.equal(quality.items[0].score, 10);
  await assert.rejects(submit({ log: local, data: { quality, complete: true, userApproved: true } }), /退回 V1/);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V2' }), /灰盒/);
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V1');
  const stats = evaluateGraybox(scope, pieces, automation);
  assert.equal(stats.implementedCount, 2);
  assert.equal(stats.metrics.at(-1).passed, 0);
});

test('局部验证须有用户要求及专属授权，不能签成完整；原卡补齐后等待新的人工试玩', async t => {
  const { repo, workPath, trace, submit, call, manifestPath } = await fixture(t);
  /** 通过公开 CLI 走查制作前冻结、局部缺口和完整送审诊断，进程只读写当前临时夹具。 */
  function diagnose(extra, status) {
    const cli = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [cli, 'graybox-checklist', '--repo', repo, '--work-item', workPath, ...extra], { encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr);
    return JSON.parse(result.stdout);
  }
  assert.equal(diagnose([], 0).changed, false);
  const log = structuredClone(trace);
  log.sessions[0].events.length = 3;
  const data = { mode: 'partial', followUp: '联调库存后重新试玩' };
  await assert.rejects(submit({ data, log }), /用户明确/);
  const partial = await submit({ data: { ...data, request: '我先只试获取操作' }, log });
  assert.equal(diagnose(['--manifest', manifestPath], 2).metadata.graybox.repair.stage, 'V1');
  assert.equal(partial.graybox.playableCount, 1);
  assert.equal(partial.graybox.total, 2);
  assert.ok(partial.graybox.gaps.some(text => text.includes('兑换')));
  assert.ok(!partial.graybox.statuses.includes('完整可玩'));
  await assert.rejects(call('submit_stage5_review', { token: partial.token, decision: 'APPROVED' }), /选择/);
  const receipt = await call('submit_stage5_review', { token: partial.token, decision: 'APPROVED', ...grayboxConsent });
  const record = await readWork(repo, receipt.decisionRef.path);
  assert.match(continuationInstruction({}, {}, record), /停在 V1/);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V2', decision: receipt.decisionRef.path }), /局部/);
  const complete = await submit();
  assert.equal(diagnose(['--manifest', manifestPath], 0).status, 'PASS');
  assert.equal(complete.decision, 'PENDING');
  assert.notEqual(complete.reviewVersion, partial.reviewVersion);
  assert.equal(complete.graybox.scores.length, 5);
  assert.equal(complete.graybox.scores.at(-1).value, '待验证');
  assert.ok(complete.graybox.metrics.every(row => row.passed === row.total));
  // 原清单路径未变，局部授权令牌和决定也不能用于补齐后的完整试玩。
  await assert.rejects(call('submit_stage5_review', { token: partial.token, decision: 'APPROVED', ...grayboxConsent }), /变化|版本/);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V2', decision: receipt.decisionRef.path }), /模块方案.*待用户确认/);
  await assert.rejects(advanceVisual({ repo, workItem: workPath, to: 'V2' }), /灰盒|确认|审阅/);
  const approved = await call('submit_stage5_review', { token: complete.token, decision: 'APPROVED', ...grayboxConsent });
  assert.equal(approved.graybox.scores.at(-1).value, '用户试玩通过');
  await advanceVisual({ repo, workItem: workPath, to: 'V2', decision: approved.decisionRef.path });
  assert.equal((await readWork(repo, workPath)).visual.stage, 'V2');
});

test('跳过须明确未验内容与补验，决定由宿主绑定原文、范围、批次和实际用户来源', async t => {
  const { save, call, repo, manifestPath } = await fixture(t);
  for (const field of ['reason', 'unverified', 'risks', 'followUp']) {
    await save({ graybox: { ...grayboxSkip, [field]: '' } });
    await assert.rejects(call('show_stage5_review'), /灰盒/);
  }
  await save({ graybox: grayboxSkip });
  const card = await call('show_stage5_review');
  assert.equal(card.decision, 'PENDING');
  const result = await call('submit_stage5_review', { token: card.token, decision: 'APPROVED', ...grayboxConsent });
  const decision = await readWork(repo, result.decisionRef.path);
  assert.equal(decision.grayboxMode, 'skip');
  assert.equal(decision.manifestRef.path, manifestPath);
  assert.match(decision.userMessageRef, /^codex-panel:/u);
  assert.equal((await readWork(repo, decision.manifestRef.path)).graybox.scope, grayboxSkip.scope);
  assert.equal(result.graybox.scores.at(-1).value, '待验证');
});

test('灰盒范围轮次只随验收条件更新，长清单和普通说明修改不影响报告', async t => {
  const { repo, work, scope, plan, submit } = await fixture(t);
  const edited = { ...work, objective: '补充项目背景说明' };
  assert.equal(grayboxScope(repo, edited).scopeVersion, scope.scopeVersion);
  assert.equal(await freezeGrayboxScope(repo, edited, grayboxScope(repo, edited)), false);
  // 目标编号和路径保持不变，验收要求改变时也不能沿用旧轨迹。
  plan.entries.find(row => row.kind === 'function').acceptance = '获取后库存增加两件';
  await putJson(repo, work.visual.modulePlanRef.path, plan);
  const next = grayboxScope(repo, work);
  assert.notEqual(next.scopeVersion, scope.scopeVersion);
  assert.equal(grayboxScope(repo, work).scopeVersion, next.scopeVersion);
  await assert.rejects(submit(), /已确认要求发生变化/);
  assert.equal(await freezeGrayboxScope(repo, work, next), true);
  assert.equal(grayboxScope(repo, work).scopeVersion, next.scopeVersion);
  await assert.rejects(freezeGrayboxScope(repo, work, scope), /清单轮次已变化/);
  await assert.rejects(submit(), /范围、入口或证据版本不一致/);
  // 多个系统的验收项总长会超过运行记录单个文本字段的 2000 字限制。
  plan.dependencies = Array.from({ length: 200 }, (_, i) => 'inventory-' + i);
  await putJson(repo, work.visual.modulePlanRef.path, plan);
  const expanded = grayboxScope(repo, work);
  assert.ok(expanded.targets.length >= 200);
  assert.notEqual(expanded.scopeVersion, next.scopeVersion);
  assert.ok(expanded.scopeVersion.length <= 2000);
});

test('范围按全版而非本批提取，必要区域、顺序、组合和变化不可删减；纯美术不使玩法失效', async t => {
  const { work, scope, trace, automation, plan, repo } = await fixture(t);
  const art = { ...work, moduleChanges: [{ id: 'palette', kind: 'design', phase: 'V2', status: 'pending' }] };
  assert.equal(grayboxScope(repo, art).scopeVersion, scope.scopeVersion);
  const changed = { ...work, moduleChanges: [{ id: 'input', phase: 'V1', after: '切换输入方式', status: 'pending', verification: ['复测关联操作'] }] };
  assert.notEqual(grayboxScope(repo, changed).scopeVersion, scope.scopeVersion);
  const { projectId, stack } = work;
  const production = { projectId, stack, scopeId: 'all', schemaVersion: '1.0',
    objects: [{ objectId: work.visual.objectId, workItemType: 'SCENE', targetIds: [...new Set(['user', ...(work.visual.targets ?? []).map(row => row.targetId)])] }],
    regions: [{ regionId: 'out', objectId: work.visual.objectId, description: '必经出口' }],
    states: [{ stateId: 'end', objectId: work.visual.objectId, description: '到达', regionIds: ['out'] }],
    steps: ['start', 'leave'].map(stepId => ({ stepId, caseId: stepId, objectIds: [work.visual.objectId], stateIds: ['end'],
      action: '行进', precondition: '开始', expectedResult: '抵达' })),
    paths: [{ pathId: 'journey', stepIds: ['start', 'leave'], caseId: 'travel' }], transitions: [],
    batches: [{ batchId: 'a', objectIds: [work.visual.objectId], stepIds: ['start'], transitionIds: [] },
      { batchId: 'b', objectIds: [work.visual.objectId], stepIds: ['start', 'leave'], transitionIds: [], pathIds: ['journey'] }] };
  const productionScopeRef = await frozenReview(repo, await putJson(repo, 'production.json', production));
  const full = grayboxScope(repo, { ...work, productionBatchId: 'a', productionScopeRef });
  const result = evaluateGraybox(full, trace, automation);
  assert.ok(result.gaps.some(gap => gap.includes('必经出口')));
  assert.ok(result.gaps.some(gap => gap.includes('scope-step:leave')));
  const peer = { ...work, workItemId: 'peer', productionBatchId: 'b', productionScopeRef };
  const peerPlan = { ...plan, workItemId: 'peer', entries: [{ ...plan.entries[0], id: 'unlisted', requirementId: 'cross-system' }] };
  peer.visual = { ...work.visual, modulePlanRef: await frozenReview(repo, await putJson(repo, 'peer-plan.json', peerPlan)) };
  await putJson(repo, '.workflow-control/work-items/peer.json', peer);
  assert.throws(() => grayboxScope(repo, { ...work, productionBatchId: 'a', productionScopeRef }), /unlisted/);
  for (const stack of ['unity', 'phaser', 'cocos', 'threejs', 'roblox', 'custom']) {
    // 各宿主共用玩法规则，不跨栈挪用原项目的基础工程签署文件。
    const other = { ...work, stack, gameMount: 'content', foundationVisualRef: undefined };
    assert.ok(needsGraybox(repo, other));
    assert.equal(grayboxScope(repo, other).features.length, 2);
  }
  plan.grayboxScope.loops = [['open']];
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'revised.json', plan));
  assert.throws(() => grayboxScope(repo, work), /遗漏功能/);
  // 即使换了完整方案和运行报告，也不能通过删除第二套玩法来缩分母。
  plan.grayboxScope.features = [{ ...plan.grayboxScope.features[0], related: [] }];
  plan.grayboxScope.combinations = [];
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'smaller.json', plan));
  await assert.rejects(freezeGrayboxScope(repo, work, grayboxScope(repo, work)), /禁止缩减/);
});
