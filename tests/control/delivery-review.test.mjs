import assert from 'node:assert/strict';
import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { advanceVisual, initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { callStage5ReviewTool, readStage5Submission } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { workshopReviewText } from '../../skills/app-workflow-control/scripts/runtime/workshop-handoff-text.mjs';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';
import { frozenReview, prepareExploration, put, putJson, readWork } from './controller-fixture.mjs';
import { acceptFirstLevel, prepareFirstLevel, showLevelPlan } from './accepted-first-level-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';

/** 在真实首关归档后登记两个并列增量，验证集中审批仍然产生独立、可消费的单项决定。 */
async function openDelivery(t, together = false) {
  const context = await prepareFirstLevel(t);
  const { repo, workPath, args } = context;
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = repo + '/test-tabs';
  t.after(() => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
  });
  const first = await acceptFirstLevel(context);
  const scope = await readWork(repo, first.productionScopeRef.path);
  const deliveryPlan = JSON.parse(await readFile(new URL('../../skills/app-workflow-control/templates/level-delivery-plan.json', import.meta.url)));
  const batches = ['north', 'south'].map((batchId, index) => ({
    ...scope.batches[1], batchId, levelContent: { ...scope.batches[1].levelContent, levelIds: [index ? 'L05' : 'L04'] },
  }));
  const extension = await putJson(repo, 'spec/extension.json', {
    schemaVersion: '1.0', extendsLevelScopeRef: first.productionScopeRef, batches, deliveryPlan,
  });
  const dependencies = await putJson(repo, 'spec/deps.json', [{ batchId: 'first', workItemRef: { path: workPath } }]);
  const cards = [];
  for (const { batchId } of batches) {
    const result = await initializeWork({ repo, args: { ...args, id: batchId, type: 'MODULE', objective: '追加棋盘',
      'production-scope': extension, 'production-batch': batchId, 'production-dependencies': dependencies } });
    const path = result.metadata.workItemPath;
    await prepareExploration(repo, path);
    const work = await readWork(repo, path);
    work.globalState = 'PROPOSAL';
    work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
    work.modulePlanRef = await frozenReview(repo, await putJson(repo, 'spec/' + batchId + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId,
      productionAnalysis: productionAnalysisFixture('load'),
      entries: [{ kind: 'function', id: 'load', command: 'node --version', requirementId: 'fixture-requirement-1' }],
    }));
    await putJson(repo, path, work);
    if (!together) cards.push(await showLevelPlan(repo, path));
    else {
      // 没有任何旧审阅槽时，同一次工坊请求仍需登记两份独立清单。
      const manifestPath = await putJson(repo, 'review/' + batchId + '/plan.json', {
        schemaVersion: '1.0', workItemId: batchId, stage: 'V1', kind: 'module-plan', reviewId: 'module',
        mode: 'all', title: '本批关卡', productionBatchId: batchId, graybox: grayboxSkip,
        items: [{ id: 'level-content', title: '棋盘扩关', description: '增加布局并回归首关解锁。',
          artifacts: [work.productionScopeRef, work.modulePlanRef] }],
      });
      cards.push({ args: { workItemPath: path, manifestPath } });
    }
  }
  const [peer, lead] = cards;
  if (together) {
    /** 在同一工坊请求中登记主项和所有附项。 */
    const show = members => callStage5ReviewTool(repo, 'show_stage5_review', { ...lead.args, deliveryManifests: members });
    await assert.rejects(show([lead.args]), /重复/);
    await assert.rejects(show([{ ...peer.args, manifestPath: lead.args.manifestPath }]), /工作项|匹配/);
    lead.card = await show([peer.args]);
  } else assert.equal(peer.card.delivery.peers.length, 0);
  assert.deepEqual(lead.card.delivery.peers.map(item => item.levelIds), [['L04']]);
  assert.equal(lead.card.workItemId, 'south');
  assert.equal(lead.card.delivery.peers[0].workItemId, 'north');
  const { key } = lead.card.delivery.peers[0];
  for (const { args, card } of cards) {
    if (card) await attachWorkshopReviewTabs(card, [repo, 'show_stage5_review', args.workItemPath]);
  }
  /** 原卡和集中入口共享真实活动槽，不允许通过不同令牌重复签发决定。 */
  const submit = deliveryDecisions => callStage5ReviewTool(repo, 'submit_stage5_review',
    { token: lead.card.token, decision: 'APPROVED', ...grayboxConsent, deliveryDecisions });
  return { repo, lead, peer, key, submit };
}

test('集中审阅拒绝缺项、冒用，同路径编辑沿用原卡，按成员退修并支持回读及幂等重试', async t => {
  const { repo, lead, peer, key, submit } = await openDelivery(t);
  await assert.rejects(submit([]), /全部待审/);
  await assert.rejects(submit([{ key: 'unknown-member', decision: 'APPROVED' }]), /成员已变化/);
  await assert.rejects(submit([{ key, decision: 'REJECTED' }]), /修改意见/);
  // 另一张卡在打开集中审阅后新增的逐项意见不能被整组确认覆盖。
  const edit = { token: peer.card.token, id: peer.card.items[0].id };
  await saveWorkshopReviewTab({ ...edit, operation: 'edit', description: '先核对步数' });
  await assert.rejects(submit([{ key, decision: 'APPROVED' }]), /标签修改/);
  await saveWorkshopReviewTab({ ...edit, operation: 'clear' });
  const before = await readFile(repo + '/' + peer.args.manifestPath);
  await put(repo, peer.args.manifestPath, Buffer.concat([before, Buffer.from(' ')]));
  await assert.rejects(submit([{ key, decision: 'APPROVED' }]), /每一项选择/);
  // 清单只改空白时，后续在同一轮提交，无须恢复旧文件。
  assert.equal(readStage5Submission(lead.card.token).decision, 'PENDING');
  assert.equal(readStage5Submission(peer.card.token).decision, 'PENDING');
  const decisions = [{ key, decision: 'REJECTED', feedback: '调整 L04 的步数' }];
  const result = await submit(decisions);
  assert.equal(result.decision, 'APPROVED');
  assert.equal(result.deliveryResults[0].feedback, decisions[0].feedback);
  assert.equal(readStage5Submission(peer.card.token).decision, 'REJECTED');
  assert.deepEqual(readStage5Submission(lead.card.token).deliveryResults, result.deliveryResults);
  // 重开已决定的主卡时没有待审附项快照，须从原交易中找回仍待处理的退修。
  await withChatMcp(repo, async call => {
    const opened = await call('show_app_workshop', { ...lead.args, review: 'stage5_review' });
    assert.ok(opened.editorSession);
    assert.equal(opened.approvalSource, undefined);
  });
  assert.deepEqual((await submit(decisions)).decisionRef, result.decisionRef);
  await assert.rejects(submit([{ key, decision: 'APPROVED', ...grayboxConsent }]), /已有审阅决定/);
  await advanceVisual({ repo, workItem: lead.args.workItemPath, to: 'V2', decision: result.decisionRef.path });
  assert.equal((await readWork(repo, lead.args.workItemPath)).moduleStage, 'V2');
  assert.equal((await readWork(repo, peer.args.workItemPath)).moduleStage, 'V1');
});

test('单项已先行确认时旧集中卡不能追加另一项决定', async t => {
  const { repo, lead, peer, key, submit } = await openDelivery(t);
  await callStage5ReviewTool(repo, 'submit_stage5_review', { token: peer.card.token, decision: 'APPROVED', ...grayboxConsent });
  await assert.rejects(submit([{ key, decision: 'APPROVED' }]), /单独提交/);
  assert.equal(readStage5Submission(lead.card.token).decision, 'PENDING');
  assert.equal((await showLevelPlan(repo, lead.args.workItemPath)).card.delivery.peers.length, 0);
});

test('单次集中登记并确认两个关卡工作项，各自的决定均可回读', async t => {
  const { repo, lead, peer, key, submit } = await openDelivery(t, true);
  await assert.rejects(submit([{ key, decision: 'APPROVED' }]), /每一项选择/);
  const result = await submit([{ key, decision: 'APPROVED', ...grayboxConsent }]);
  assert.deepEqual(result.deliveryResults[0].choiceAnswers, grayboxConsent.choiceAnswers);
  const item = await callStage5ReviewTool(repo, 'read_stage5_review', peer.args);
  assert.deepEqual(item.decisionRef, result.deliveryResults[0].decisionRef);
  assert.notDeepEqual(item.decisionRef, result.decisionRef);
  assert.equal(item.decision, 'APPROVED');
  assert.equal(readStage5Submission(lead.card.token).deliveryResults[0].key, key);
  assert.match(workshopReviewText(result), /north 已确认/);
  await withChatMcp(repo, async call => {
    const args = { ...lead.args, review: 'stage5_review' };
    const approved = await call('show_app_workshop', args);
    assert.equal(approved.approvalSource, 'inherited');
    assert.deepEqual(approved.decisionRef, result.decisionRef);
    // 仅同步附项标题不会改变批次或决定，集中审阅沿用同一条记录。
    const source = await readWork(repo, peer.args.manifestPath);
    await putJson(repo, peer.args.manifestPath, { ...source, title: '调整后的棋盘' });
    const changed = await call('show_app_workshop', args);
    assert.equal(changed.approvalSource, 'inherited');
    assert.deepEqual(changed.decisionRef, result.decisionRef);
  });
});

test('多条长退修意见不会超出续作摘要上限', () => {
  const row = { decision: 'REJECTED', feedback: '改'.repeat(4000) };
  const summary = workshopReviewText({ ...row, deliveryResults: [row, row] });
  assert.match(summary, /退修 3 项/);
  assert.ok(summary.length <= 8000);
});
