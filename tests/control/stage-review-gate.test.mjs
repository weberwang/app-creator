import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assertEngineeringReviews } from '../../skills/app-workflow-control/scripts/runtime/engineering-review-gate.mjs';
import { callStage5ReviewTool, readStage5Submission, reopenStage5Review, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { slotPath } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { approvedPlanIllustrations } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { advanceVisual, initializeWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, prepareReviewAnalysis, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { prepareImplementation } from './module-phase-fixture.mjs';
import { prepareReviewV2 } from './stage5-review-fixture.mjs';
import { productionAnalysisFixture, withModuleRules } from './module-rules-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';

/** 隔离项目和令牌，所有决定都由真实卡片生成。 */
async function setup(t, type = 'MODULE', stack = 'flutter') {
  const context = await createFixture({ type, stack });
  const { repo, workPath: workItem } = context;
  const prior = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (prior === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = prior;
    await rm(repo, { recursive: true, force: true });
  });
  /** 同批次换稿只改变标题，以验证旧决定不能被重新使用。 */
  async function show(stage, kind, reviewId, title = reviewId) {
    const work = loadWork(repo, workItem);
    const item = kind === 'module-plan' ? (await createModuleDiagramFixture(repo, 'cards/' + reviewId)).item
      : { id: 'details', title: '结果', artifacts: [await frozenReview(repo, await put(repo, 'cards/' + reviewId + '.txt'))] };
    const plan = work.visual?.modulePlanRef ?? work.modulePlanRef;
    if (kind === 'module-plan' && plan) item.artifacts.push(plan);
    const manifestPath = await putJson(repo, 'cards/' + reviewId + '.json', {
      schemaVersion: '1.0', workItemId: work.workItemId, stage, kind, reviewId, title, mode: 'all', items: [item],
      ...(type === 'SCENE' && kind === 'module-plan' && { graybox: grayboxSkip }),
      ...(stage === 'V4' && { evidenceRef: await frozenReview(repo, work.evidenceRef.path), productionGroupsRef: work.productionGroupsRef }),
    });
    return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workItem, manifestPath });
  }
  /** 退回意见与通过决定走同一条提交链路。 */
  function submit({ token, kind }, decision = 'APPROVED') {
    return callStage5ReviewTool(repo, 'submit_stage5_review', { token, decision,
      ...(decision === 'APPROVED' && type === 'SCENE' && kind === 'module-plan' && grayboxConsent),
      ...(decision === 'REJECTED' && { feedback: '请改稿' }) });
  }
  /** 仅初始化前置质量门，后续状态必须经控制器迁移。 */
  async function propose() {
    const work = loadWork(repo, workItem);
    work.gateStatus.F0 = work.gateStatus.F1 = 'PASS';
    await putJson(repo, workItem, work);
    await move('BASELINE');
    await move('PROPOSAL');
    await prepareReviewAnalysis(repo, workItem);
  }
  /** 每次迁移重新读取工作项。 */
  function move(to) {
    return transitionWork({ repo, workItem, to, args: {} });
  }
  return { ...context, workItem, show, submit, propose, move };
}

test('可见 V1 按当前批次阻止退回、换版待审及已确认附件变化，全部修订后允许进入 V2', async (t) => {
  const context = await setup(t, 'PAGE');
  const { repo, workItem, show, submit, propose } = context;
  await prepareFormalVisualFixture(context);
  await propose();
  let decision;
  /** 失败时不得写入视觉阶段或生成冻结方案引用。 */
  const advance = () => advanceVisual({ repo, workItem, to: 'V2', decision });
  await submit(await show('V1', 'module-plan', 'plan'), 'REJECTED');
  await submit(await show('V1', 'display-requirements', 'detail'));
  await assert.rejects(advance(), /plan.*已退回/);
  const revised = await show('V1', 'module-plan', 'plan', '修订方案');
  await assert.rejects(advance(), /修订方案.*待用户确认/);
  decision = (await submit(revised)).decisionRef.path;
  await put(repo, 'cards/detail.txt', '修改后的说明');
  const reused = await show('V1', 'display-requirements', 'detail', '修订显示要求');
  assert.equal(reused.decision, 'APPROVED');
  assert.equal(loadWork(repo, workItem).visual.stage, 'V1');
  await advance();
  assert.equal(loadWork(repo, workItem).visual.stage, 'V2');
});

test('V1 确认后示意图变化不影响跨目录交接、推进 V2 和打开正式稿', async (t) => {
  const context = await setup(t, 'PAGE');
  const { repo, workItem, show, submit, propose } = context;
  const old = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  process.env.WORKSHOP_CONTINUATION_STATE_DIR = join(repo, 'continuation');
  t.after(() => { if (old === undefined) delete process.env.WORKSHOP_CONTINUATION_STATE_DIR; else process.env.WORKSHOP_CONTINUATION_STATE_DIR = old; });
  await prepareFormalVisualFixture(context);
  await propose();
  const planCard = await show('V1', 'module-plan', 'plan');
  const result = await submit(planCard);
  const image = 'cards/plan/screen.png', source = 'cards/plan/module-design.drawio';
  await put(repo, image, '不再可显示的图片');
  await rm(join(repo, source));
  const wrapped = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: result });
  const { projectPath, workItemPath, requestId } = wrapped.structuredContent.workshopContinuation;
  const request = { projectPath, workItemPath, requestId, claimId: randomUUID() };
  const previous = await callWorkshopContinuation('claim_workshop_continuation', request);
  assert.ok(previous.claimed);
  const before = loadWork(repo, workItem);
  await advanceVisual({ repo, workItem, to: 'V2', decision: result.decisionRef.path });
  const after = loadWork(repo, workItem);
  assert.notEqual(before.evidenceRoot, after.evidenceRoot);
  assert.deepEqual(approvedPlanIllustrations(repo, after), [image, source]);
  assert.ok((await callWorkshopContinuation('claim_workshop_continuation', request)).claimed);
  const card = await show('V2', 'formal-design', 'design');
  const ready = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: card });
  const receipt = ready.structuredContent.continuationReceipt;
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', receipt)).status, 'opened');
  // 清单后加的附件不能成为工程差异的排除项，失去提交记录时也不能单凭旧决定排除原图。
  const manifest = await readWork(repo, 'cards/plan.json');
  manifest.items[0].artifacts.push({ path: 'assets/production.drawio' });
  await putJson(repo, 'cards/plan.json', manifest);
  assert.deepEqual(approvedPlanIllustrations(repo, after), [image, source]);
  const path = slotPath({ ...planCard, evidenceRoot: before.evidenceRoot });
  const slot = await readWork(repo, path);
  delete slot.submission;
  await putJson(repo, path, slot);
  assert.deepEqual(approvedPlanIllustrations(repo, after), []);
  await assert.rejects(show('V2', 'formal-design', 'new'), /当前版本的人工确认/);
});

test('非视觉 V1 退回阻止生产，V4 退回或追加待审版本阻止通过', async (t) => {
  const context = await setup(t);
  const { repo, workItem, show, submit, propose, move } = context;
  await propose();
  await submit(await show('V1', 'module-plan', 'plan'), 'REJECTED');
  await assert.rejects(advanceVisual({ repo, workItem, to: 'V2' }), /plan.*已退回/);
  const work = loadWork(repo, workItem);
  work.modulePlanRef = await frozenReview(repo, await putJson(repo, 'cards/plan-source.json', {
    schemaVersion: '1.0', workItemId: work.workItemId,
    productionAnalysis: productionAnalysisFixture('feature'),
    entries: [{ kind: 'function', id: 'feature', requirementId: 'fixture-requirement-1', command: 'node --version' }],
  }));
  await putJson(repo, workItem, work);
  const plan = await submit(await show('V1', 'module-plan', 'plan', '已修订'));
  await advanceVisual({ repo, workItem, to: 'V2', decision: plan.decisionRef.path });
  await prepareImplementation(repo, workItem);
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ repo, workItem, to: 'V4' });
  await submit(await show('V4', 'runtime-acceptance', 'main'), 'REJECTED');
  assert.throws(() => assertEngineeringReviews(repo, loadWork(repo, workItem)), /main.*已退回/);
  const approved = await submit(await show('V4', 'runtime-acceptance', 'main', '已复验'));
  const extra = await show('V4', 'runtime-acceptance', 'extra');
  // 复用同一轮已批准和待审的两张卡，确认只读查询不会轮换代次或覆盖原决定。
  await t.test('V4 验证后发生新变化只允许查看原卡，禁止审批与新送审，撤除变更后恢复', async () => {
    const path = await put(repo, 'lib/unreported.dart', 'const unreported = true;');
    const args = { workItemPath: workItem, manifestPath: 'cards/extra.json' };
    const reopened = await reopenStage5Review(repo, { ...args, generation: extra.reviewVersion }, 'runtime-acceptance');
    for (const snapshot of [reopened, await callStage5ReviewTool(repo, 'read_stage5_review', args), readStage5Submission(extra.token)]) {
      assert.equal(snapshot.reviewVersion, extra.reviewVersion);
      assert.equal(snapshot.decision, 'PENDING');
      assert.match(snapshot.deliveryWarning, /[\u4e00-\u9fff].*lib\/unreported\.dart/u);
    }
    const main = await callStage5ReviewTool(repo, 'read_stage5_review', { ...args, manifestPath: 'cards/main.json' });
    assert.equal(main.decision, 'APPROVED');
    assert.deepEqual(main.decisionRef, approved.decisionRef);
    // 原始令牌和重开签发的令牌都必须在提交时重新核对工程。
    for (const card of [extra, reopened]) await assert.rejects(submit(card), { code: 'VERIFICATION_STALE' });
    await assert.rejects(submit(reopened, 'REJECTED'), { code: 'VERIFICATION_STALE' });
    // 变更清单很长时，卡片保留可操作的原因，不能让文件列表覆盖整个编辑区。
    const more = await put(repo, 'lib/' + 'long'.repeat(35) + '.dart', 'const pending = true;');
    const warning = readStage5Submission(reopened.token).deliveryWarning;
    assert.match(warning, /验证后工程内容已变化.*草稿.*重新验证/u);
    assert.ok(warning.length < 100);
    await rm(join(repo, more));
    await assert.rejects(show('V4', 'runtime-acceptance', 'new'), { code: 'VERIFICATION_STALE' });
    await rm(join(repo, path));
    const restored = readStage5Submission(extra.token);
    assert.equal(restored.reviewVersion, extra.reviewVersion);
    assert.equal(restored.decision, 'PENDING');
    assert.equal(restored.deliveryWarning, undefined);
    // 已注册窗口按字段刷新，撤除变更后旧警示也必须解除。
    assert.equal(Object.assign({}, reopened, restored).deliveryWarning, undefined);
  });
  await assert.rejects(transitionWork({ repo, workItem, to: 'PASSED', args: { decision: approved.decisionRef.path } }), /extra.*待用户确认/);
  assert.equal(loadWork(repo, workItem).globalState, 'VALIDATING');
  await submit(extra);
  await transitionWork({ repo, workItem, to: 'PASSED', args: { decision: approved.decisionRef.path } });
  await move('COMPLETE');
});

test('V1 送审及批准复核登记的游戏项目，允许独立增量先开卡及上游失效后退回', async (t) => {
  const { repo, workItem, show, submit, propose } = await setup(t, 'SCENE', 'phaser');
  // 独立游戏模块没有上游基础工程，直接登记带有反馈事件和可达步骤的本地方案。
  const work = loadWork(repo, workItem);
  const plan = withModuleRules({ workItemId: work.workItemId, objectId: work.visual.objectId, entries: [
    { kind: 'function', id: 'enter' }, { kind: 'state', id: 'ready' }, { kind: 'step', id: 'start' },
  ] }, { game: true });
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'cards/local-plan.json', plan));
  await putJson(repo, workItem, work);
  await propose();
  const pending = await show('V1', 'module-plan', 'plan');
  await initializeWork({ repo, args: { id: 'game', stack: 'phaser', type: 'PROJECT', objective: '登记同一项目',
    'project-id': loadWork(repo, workItem).projectId } });
  await assert.rejects(show('V1', 'module-plan', 'new'), /必须绑定游戏阶段基线/);
  await assert.rejects(submit(pending), /必须绑定游戏阶段基线/);
  await submit(pending, 'REJECTED');
});

test('活动槽身份缺失或改写不能把已送审批次伪装成其他阶段或未发起状态', async (t) => {
  const { repo, workItem, show, propose } = await setup(t);
  await propose();
  const work = loadWork(repo, workItem);
  const card = await show('V1', 'module-plan', 'plan');
  const path = slotPath({ ...card, workItemId: work.workItemId, evidenceRoot: work.evidenceRoot });
  const slot = await readWork(repo, path);
  for (const change of [{ reviewId: undefined }, { reviewStage: 'V4' }, { reviewKind: 'blockout' }]) {
    await putJson(repo, path, { ...slot, ...change });
    assert.throws(() => assertEngineeringReviews(repo, work), /批次身份/);
  }
});

test('可见 V2 按需审阅不会阻止自主推进，V3 不再受理中间审阅', async (t) => {
  const { repo, workItem, show, submit } = await setup(t, 'PAGE');
  await prepareReviewV2(repo, workItem);
  await submit(await show('V2', 'formal-design', 'design'), 'REJECTED');
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workItem)));
  // 独立卡退修后仍须经正式母稿确认和分组冻结，才能证明没有阻断 V3 交接。
  const work = await prepareImplementation(repo, workItem);
  assert.equal(work.visual.stage, 'V3');
  await assert.rejects(show('V3', 'native-handoff', 'handoff'), /阶段|类别|类型/);
  assert.doesNotThrow(() => assertEngineeringReviews(repo, loadWork(repo, workItem)));
});
