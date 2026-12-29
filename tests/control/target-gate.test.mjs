import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { readFile, rm, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { visualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-command.mjs';
import { assertVisualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-gate.mjs';
import { readTargetComparison } from '../../skills/app-workflow-control/scripts/runtime/target-comparison.mjs';
import { callStage5ReviewTool, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { listWorkshopReviewResults, previewWorkshopReviewReset, applyWorkshopReviewReset } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-results.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation, canAdvance } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { assertContinuationDecision } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-review.mjs';
import { moduleRepair } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-module-overview.mjs';
import { prepareWorkshopRepair } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { readTargetSteps } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { reassessWork } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { freezeReviewContent } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-content.mjs';
import { advanceVisual, assessChange, inspect, loadWork, reviseModule, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { approvePlan, moduleDecision, prepareImplementation, prepareRuntimeReview } from './module-phase-fixture.mjs';
import { fixtureLayout, freezeTarget, reviewTarget, targetBrief, targetStep, viewport } from './target-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 在隔离工程准备真实 V1 审批和最小纯色显示组，不利用测试豁免绕过阶段控制。 */
async function fixture(t) {
  const context = await createFixture({ type: 'PAGE' });
  const { repo, workPath: workItem } = context;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { plan } = await prepareFormalVisualFixture(context);
  await approvePlan(repo, workItem);
  const work = await readWork(repo, workItem);
  const art = [{ target: '底色', kind: 'solid', color: '#254474' }];
  const data = { schemaVersion: '1.0', workItemId: work.workItemId, modulePlanRef: work.visual.modulePlanRef,
    groups: [{ id: 'main', name: '面板', kind: 'ui', art, stateIds: ['ready'], dependsOn: [],
      sourceRef: await frozenReview(repo, await put(repo, 'lib/panel.dart')) }],
    states: [{ stateId: 'ready', groupIds: ['main'] }], noAssetsReason: '只有纯色背景' };
  const groups = await putJson(repo, 'spec/groups.json', data);
  return { context, repo, work, binding: { repo, workItem }, plan, data, groups };
}

/** 通过正式令牌、领取和打开回执验证母稿后追加的独立审阅，不用手填决定跳过任一审批。 */
for (const [kind, reviewId] of [['formal-design', 'content-design'], ['integration-review', 'integration-preview']]) {
  test('阶段 5 母稿确认可接 ' + reviewId + '，经 V3 后可接 V4 实际验收', t => checkReviewChain(t, kind, reviewId));
}

/** 同一页面上的中间材料独立确认，确认后仍要经过工程验证和最终工坊验收。 */
async function checkReviewChain(t, kind, reviewId) {
  const { repo, work, context, binding, groups, plan, data } = await fixture(t);
  const workItemPath = binding.workItem;
  for (const key of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const previous = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  /** 提交卡片后按宿主协议领取，不实际向外发消息。 */
  async function approve(card) {
    const result = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
    const response = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: result });
    const { requestId } = response.structuredContent.workshopContinuation;
    const previous = { projectPath: repo, workItemPath, requestId, claimId: randomUUID() };
    assert.equal((await callWorkshopContinuation('claim_workshop_continuation', previous)).claimed, true);
    return previous;
  }
  /** 响应丢失后重复登记同一张卡，必须取回同一个回执，不能产生第二份待办。 */
  async function receive(previous, card) {
    const output = { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: card };
    const opened = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous, output);
    const receipt = opened.structuredContent.continuationReceipt;
    const again = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous, output);
    assert.deepEqual(again.structuredContent.continuationReceipt, receipt);
    assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', receipt)).status, 'opened');
  }
  const master = await targetStep(binding, 'master', await targetBrief(binding));
  const original = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath, manifestPath: master.reviewManifestRef.path });
  const first = await approve(original);
  const image = await frozenReview(repo, await put(repo, 'spec/tree.png', syntheticDesignPng('tree', 64, 64)));
  const materialPath = await putJson(repo, 'spec/content.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', kind, reviewId,
    mode: 'all', title: '对象预览', items: [{ id: 'tree', title: '树', description: '新增树木外观', image }],
  });
  const material = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath, manifestPath: materialPath });
  await t.test('母稿与后续材料的两个独立批次可以交接', () => receive(first, material));
  const second = await approve(material);
  await targetStep(binding, 'layout', fixtureLayout(plan, data));
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  const { productionGroupsRef } = await targetStep(binding, 'freeze');
  await advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path });
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  const current = loadWork(repo, workItemPath);
  const evidenceRef = await frozenReview(repo, current.evidenceRef.path);
  const manifestPath = await putJson(repo, 'spec/accept.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V4', kind: 'runtime-acceptance', reviewId: 'module',
    mode: 'all', title: '验收', evidenceRef, productionGroupsRef: current.productionGroupsRef,
    items: [{ id: 'result', title: '实际运行', description: '核对运行结果', artifacts: [evidenceRef] }],
  });
  const final = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath, manifestPath });
  await t.test('保留独立母稿确认，中间材料的领取凭据可接验收', () => receive(second, final));
  // 交接成功不等于验收通过，只有本轮 V4 的实际决定可用于归档。
  assert.equal(loadWork(repo, workItemPath).globalState, 'VALIDATING');
  const approval = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: final.token, decision: 'APPROVED' });
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: approval.decisionRef.path } });
  await transitionWork({ ...binding, to: 'COMPLETE', args: {} });
  assert.equal(loadWork(repo, workItemPath).globalState, 'COMPLETE');
}

test('V2 缺稿、无依据豁免、跳步、挪用功能图、路径错误和手填生产清单均不放行', async t => {
  const { repo, work, binding, plan, data, groups } = await fixture(t);
  const original = await readFile(join(repo, binding.workItem));
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups }), /完整视觉目标/);
  await assert.rejects(targetStep(binding, 'preview'), /缺少先决步骤/);
  await assert.rejects(targetStep(binding, 'brief', []), /JSON 对象/);
  await assert.rejects(targetBrief(binding, { mode: 'exempt' }), /豁免/);
  await assert.rejects(targetBrief(binding, { mode: 'reuse', scope: 'layout', reason: '想沿用' }), /必须生成/);
  await assert.rejects(targetBrief(binding, { mode: 'reuse', scope: 'local', reason: '并无上轮' }), /缺少已验收/);
  await assert.rejects(targetBrief(binding, { stateId: 'unknown' }), /代表状态/);
  assert.deepEqual(await readFile(join(repo, binding.workItem)), original);
  const source = await targetBrief(binding);
  await assert.rejects(targetStep(binding, 'master', { ...source, kind: 'runtime-capture' }), /正式设计交稿/);
  await assert.rejects(targetStep(binding, 'master', { ...source, imageRef: { path: 'missing.png' } }), /不存在|缺少/);
  const decision = await readWork(repo, work.modulePlanDecisionRef.path);
  const diagram = (await readWork(repo, decision.manifestRef.path)).items[0].image;
  await assert.rejects(targetStep(binding, 'master', { ...source, imageRef: diagram }), /流程图/);
  const wrong = await frozenReview(repo, await put(repo, 'design/small.png', syntheticDesignPng('小图', 64, 64)));
  await assert.rejects(targetStep(binding, 'master', { ...source, imageRef: wrong }), /尺寸/);
  const current = await targetBrief(binding);
  await assert.rejects(targetStep(binding, 'master', source), /本轮/);
  // 即使文件的尺寸和任务号都正确，也不能重命名旧图充当本次新制主稿。
  await utimes(join(repo, current.imageRef.path), 1, 1);
  await assert.rejects(targetStep(binding, 'master', current), /早于本轮任务/);
  await utimes(join(repo, current.imageRef.path), new Date(), new Date());
  await assert.rejects(targetStep(binding, 'master', { ...current, variants: [null] }), /差异状态/);
  await assert.rejects(targetStep(binding, 'master', { ...current, measurements: undefined }), /独立 measurements/);
  const master = await targetStep(binding, 'master', current);
  const { masterRef } = master;
  const layout = fixtureLayout(plan, data);
  assert.equal(master.nextStep, 'review');
  assert.equal(master.visualTarget.decision, 'PENDING');
  await assert.rejects(targetStep(binding, 'layout', layout), /设计稿须经人工确认/);
  const approved = await reviewTarget(binding, master);
  assert.equal(inspect(binding).metadata.visualTarget.next, 'layout');
  const unmapped = structuredClone(layout);
  unmapped.components[0].elementIds = ['unknown'];
  await assert.rejects(targetStep(binding, 'layout', unmapped), /V1/);
  // 即使自身锚点、边界都能复算，整体错位也不能通过原稿校验。
  const shifted = structuredClone(layout);
  shifted.components[0].bounds = { x: 0, y: 50, width: 320, height: 430 };
  await assert.rejects(targetStep(binding, 'layout', shifted), error =>
    error.code === 'VISUAL_FIDELITY' && error.fidelity.checks[0].delta === 50);
  await targetStep(binding, 'layout', layout);
  const modified = structuredClone(data);
  modified.groups[0].art[0].target = '另一个组件';
  const badGroups = await putJson(repo, 'wrong.json', modified);
  await assert.rejects(targetStep(binding, 'assets', { assets: [] }, badGroups), /美术生产方式/);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await assert.rejects(targetStep(binding, 'freeze'), /先决步骤/);
  const preview = await targetStep(binding, 'preview');
  assert.notEqual(masterRef.path, preview.assembledPreviewRef.path);
  const fake = await putJson(repo, 'manual.json', { ...data, visualTarget: { mode: 'new', masterRef, ...preview } });
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: fake }), /尚未冻结/);
  const { productionGroupsRef } = await targetStep(binding, 'freeze');
  const official = await readWork(repo, productionGroupsRef.path);
  assert.deepEqual(official.visualTarget.reviewManifestRef, master.reviewManifestRef);
  assert.deepEqual(official.visualTarget.designDecisionRef, approved.decisionRef);
  const schema = JSON.parse(await readFile(new URL('../../skills/app-workflow-control/schemas/production-groups.schema.json', import.meta.url)));
  const validate = new Ajv2020({ strict: false }).compile(schema);
  assert.ok(validate(official), JSON.stringify(validate.errors));
  for (const field of ['designDecisionRef', 'reviewManifestRef', 'designMapping', 'measurementsRef', 'layerMetricsRef', 'fidelityRef']) {
    const missing = structuredClone(official);
    delete missing.visualTarget[field];
    assert.equal(validate(missing), false);
  }
  assert.equal(validate({ ...official, visualTarget: { ...official.visualTarget, assembly: true } }), false);
  const renamed = await putJson(repo, 'renamed/groups.json', official);
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: renamed }), /正式分组/);
  // 不仅校验冻结分组中的引用，还须读回工坊当前决定，阻止删除批准后直接拿旧分组放行。
  const decisionBytes = await readFile(join(repo, approved.decisionRef.path));
  // 原卡槽、路径和人工身份均保留，单独替换批准范围仍须阻断。
  for (const field of ['objectId', 'stateId', 'userMessageRef']) {
    const decision = JSON.parse(decisionBytes);
    if (field === 'objectId') decision.obligations.objectId = 'other';
    else if (field === 'userMessageRef') decision.userMessageRef = 'codex-panel:10000000-0000-4000-8000-000000000000';
    else decision.obligations.items[0].stateId = 'other';
    await putJson(repo, approved.decisionRef.path, decision);
    await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path }), /用户决定/);
  }
  await putJson(repo, approved.decisionRef.path, { decision: 'APPROVED' });
  assert.equal(inspect(binding).status, 'BLOCKED');
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path }), /用户决定/);
  await put(repo, approved.decisionRef.path, decisionBytes);
  const bytes = await readFile(join(repo, masterRef.path));
  await put(repo, masterRef.path, syntheticDesignPng('替换', viewport.width, viewport.height));
  // 不能把已审图片替换成尺寸相同的其他稿件。恢复交稿原件后可沿用原决定。
  assert.equal(inspect(binding).status, 'BLOCKED');
  await put(repo, masterRef.path, bytes);
  assert.equal(inspect(binding).status, 'PASS');
  await put(repo, masterRef.path, '无效的设计图');
  assert.equal(inspect(binding).status, 'BLOCKED');
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path }), /PNG|完整效果图|审阅图片/);
  await put(repo, masterRef.path, bytes);
  await advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path });
  await put(repo, preview.assembledPreviewRef.path, '无效预览');
  assert.equal(inspect(binding).status, 'BLOCKED');
});

test('V3 重置 V2.1 卡只保留原稿和 V1，重新批准后旧分组仍失效，重新冻结可进入 V3', async t => {
  const { repo, binding, plan, data, groups } = await fixture(t);
  const previous = process.env.WORKSHOP_RESET_PREVIEWS_DIR;
  process.env.WORKSHOP_RESET_PREVIEWS_DIR = join(repo, 'previews');
  t.after(() => {
    if (previous === undefined) delete process.env.WORKSHOP_RESET_PREVIEWS_DIR;
    else process.env.WORKSHOP_RESET_PREVIEWS_DIR = previous;
  });
  const frozen = await freezeTarget(binding, groups);
  await advanceVisual({ ...binding, to: 'V3', groups: frozen });
  const original = loadWork(repo, binding.workItem);
  const oldSteps = readTargetSteps(repo, original);
  const target = listWorkshopReviewResults(repo, binding.workItem, original, 'scene-production', 'V2')
    .find(card => card.batchId === 'visual-target');
  assert.equal(target.decision, 'APPROVED');
  const preview = await previewWorkshopReviewReset(repo, { workItemPath: binding.workItem, reviewId: target.id, reason: '重新核对主稿' });
  await applyWorkshopReviewReset(repo, preview.token);
  const after = loadWork(repo, binding.workItem);
  assert.equal(after.visual.stage, 'V2');
  assert.deepEqual(after.modulePlanDecisionRef, original.modulePlanDecisionRef);
  assert.deepEqual(after.visual.targetProgressRef, oldSteps.master.ref);
  assert.equal(after.productionGroupsRef, undefined);
  // 已进入工程实施的版本先按已有 RETURN 合同复核范围，恢复前不能提示直接开卡或跳过 F2。
  assert.match(inspect(binding).next.join(' '), /reassess.*--return-resolution/);
  const specPath = await putJson(repo, 'recheck.json', {
    gateAssessments: { F2: { status: 'PASS', reason: '仅重置本轮设计确认，已复核原方案、依赖和验收标准' } },
  });
  await reassessWork({ ...binding, specPath });
  await transitionWork({ ...binding, to: 'REVIEW', args: { 'return-resolution': '保留当前主稿与简报，重新交付审阅' } });
  assert.equal(inspect(binding).metadata.visualTarget.next, 'review');
  const layout = fixtureLayout(plan, data);
  await assert.rejects(targetStep(binding, 'layout', layout), /人工确认/);
  const next = await reviewTarget(binding, oldSteps.master.result);
  assert.notDeepEqual(next.decisionRef, oldSteps.layout.result.designDecisionRef);
  await assert.rejects(advanceVisual({ ...binding, to: 'V3', groups: frozen }), /尚未冻结/);
  const updated = await targetStep(binding, 'layout', layout);
  assert.deepEqual(updated.designDecisionRef, next.decisionRef);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  const { productionGroupsRef } = await targetStep(binding, 'freeze');
  await advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path });
  assert.equal(inspect(binding).status, 'PASS');
});

test('没有人工确认记录的在制主稿迁移后先补审原图，不让已拆的布局获得追认', async t => {
  const { repo, binding, groups, plan, data } = await fixture(t);
  const frozen = await freezeTarget(binding, groups);
  await advanceVisual({ ...binding, to: 'V3', groups: frozen });
  const legacy = loadWork(repo, binding.workItem);
  const steps = readTargetSteps(repo, legacy);
  // 模拟旧控制器只存主稿收据的在制候选。保留真实生成记录、图与 V1，撤去人工确认引用。
  const { ref, ...entry } = steps.master;
  delete entry.result.reviewManifestRef;
  await putJson(repo, ref.path, entry);
  legacy.visual.targetProgressRef = await frozenReview(repo, ref.path);
  await putJson(repo, binding.workItem, legacy);
  const dry = await visualTarget({ ...binding, step: 'migrate', dryRun: true });
  assert.equal(dry.metadata.nextStep, 'review');
  assert.deepEqual(await readWork(repo, binding.workItem), legacy);
  const migrated = await visualTarget({ ...binding, step: 'migrate' });
  assert.equal(migrated.metadata.visualTarget.next, 'review');
  const now = loadWork(repo, binding.workItem);
  const current = readTargetSteps(repo, now);
  assert.equal(current.layout, undefined);
  assert.deepEqual(current.master.result.masterRef, entry.result.masterRef);
  assert.equal(inspect(binding).status, 'PASS');
  await assert.rejects(targetStep(binding, 'layout', fixtureLayout(plan, data)), /人工确认/);
  await reviewTarget(binding, current.master.result);
  assert.equal(inspect(binding).metadata.visualTarget.next, 'layout');
});

test('V4 显示返修拒绝沿用旧确认，重画后续接本工作项的新 V2.1 卡', async t => {
  const { repo, binding } = await fixture(t);
  const workItemPath = binding.workItem;
  for (const key of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const prior = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
  const old = await prepareRuntimeReview(repo, workItemPath);
  const target = (await readWork(repo, old.productionGroupsRef.path)).visualTarget;
  const source = await moduleDecision(repo, workItemPath, 'V4', '重新安排布局');
  const record = await readWork(repo, source.path);
  // 返修中断时从概览或指定批次重新发送，两种入口均应能跟随实际修订回到设计稿。
  const pending = loadWork(repo, workItemPath);
  const rows = listWorkshopReviewResults(repo, workItemPath, pending, pending.stageId, 'V4');
  const { repairKey } = moduleRepair({ id: pending.workItemId, projectId: pending.projectId,
    stageId: pending.stageId, state: pending.globalState, visualStage: 'V4' }, pending, 'V4', rows);
  const claims = [];
  for (const batchId of [undefined, record.reviewId]) {
    const { workshopContinuation } = await prepareWorkshopRepair(repo, { workItemPath, repairKey, batchId });
    const claim = { projectPath: repo, workItemPath, requestId: workshopContinuation.requestId, claimId: randomUUID() };
    assert.equal((await callWorkshopContinuation('claim_workshop_continuation', claim)).claimed, true);
    claims.push(claim);
  }
  const change = { scope: 'production', groupIds: ['main'], reason: '重做主界面布局' };
  const spec = await putJson(repo, 'revision.json', change);
  const { basisVersion } = assessChange({ ...binding, spec }).metadata.impact;
  change.assessment = { basisVersion, decisions: [], display: {
    adjust: ['layout', 'size', 'position'], verify: ['input', 'adaptation', 'appearance'], reason: '复核适配、热区与布局',
  } };
  await putJson(repo, spec, change);
  await reviseModule({ ...binding, spec });
  // 旧批准只能证明原版，局部范围或跨工作项来源都不能覆盖本次布局变化。
  for (const scope of ['local', 'button', 'animation', 'template']) {
    await assert.rejects(targetBrief(binding, { mode: 'reuse', scope, reason: '原稿有效' }), /mode=new/);
  }
  await assert.rejects(targetBrief(binding, { mode: 'reuse', scope: 'local', reason: '另外找旧稿', sourceWorkItem: workItemPath }), /mode=new/);
  const fresh = await targetBrief(binding, { scope: 'layout' });
  const copy = await put(repo, 'copy.png', await readFile(join(repo, target.masterRef.path)));
  await assert.rejects(targetStep(binding, 'master', { ...fresh, imageRef: { ...target.masterRef, path: copy } }), /不能全部使用旧图/);
  const master = await targetStep(binding, 'master', fresh);
  assert.equal(master.nextStep, 'review');
  const { reviewId, reviewVersion } = callStage5ReviewTool(repo, 'read_stage5_review', {
    workItemPath, manifestPath: master.reviewManifestRef.path,
  });
  const work = loadWork(repo, workItemPath);
  const entry = { source, workItemPath, intent: 'revise', node: 'scene-production/V4/runtime-acceptance' };
  const receipt = { workItemPath, reviewId, reviewVersion, node: 'scene-production/V2/formal-design' };
  const current = { repo, work, workItemPath };
  assert.equal(canAdvance(entry, receipt.node, true, work, repo, work), true);
  assert.equal(canAdvance(entry, receipt.node, false, work, repo, work), false);
  assert.doesNotThrow(() => assertContinuationDecision(current, entry, record, receipt));
  assert.throws(() => assertContinuationDecision(current, entry, record, { ...receipt, reviewVersion: record.generation }), /已变化/);
  assert.throws(() => assertContinuationDecision(current, { ...entry, source: target.designDecisionRef }, record, receipt), /原批次/);
  const panel = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath, manifestPath: master.reviewManifestRef.path });
  /** 原批次只准接当前母稿，不能签发给其他图集、旧代次或已被替换的归档。 */
  const open = (previous, card) => attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: card });
  await assert.rejects(open(claims[1], { ...panel, reviewId: 'content-design' }), /尚未核实/);
  await assert.rejects(open(claims[1], { ...panel, reviewVersion: record.generation }), /已变化/);
  const archive = work.moduleRevision.archiveRef.path;
  const archived = await readFile(join(repo, archive));
  await putJson(repo, archive, { work: old });
  await assert.rejects(open(claims[0], panel), /归档/);
  await put(repo, archive, archived);
  for (const previous of claims) {
    const result = await open(previous, panel);
    const opened = await callWorkshopContinuation('ack_workshop_continuation_opened', result.structuredContent.continuationReceipt);
    assert.equal(opened.status, 'opened');
  }
  await assert.rejects(targetStep(binding, 'layout', {}), /人工确认/);
});

test('弹窗蒙版从 V2 冻结到 V3 逐态阻断，缺失、偏移、穿透和伪适配都不能进入 V4', async t => {
  const { repo, binding, context, plan, data, groups } = await fixture(t);
  const master = await targetStep(binding, 'master', await targetBrief(binding));
  await reviewTarget(binding, master);
  const layout = fixtureLayout(plan, data);
  const [component] = layout.components;
  component.dialogBackdrop = 'modal';
  await assert.rejects(targetStep(binding, 'layout', layout), /弹窗蒙版/);
  Object.assign(layout.decisions[0], { root: 'viewport', sizePolicy: 'stretch', responsiveRule: '四边贴齐视口' });
  await targetStep(binding, 'layout', layout);
  await targetStep(binding, 'assets', { assets: [] }, groups);
  await targetStep(binding, 'preview');
  const { productionGroupsRef } = await targetStep(binding, 'freeze');
  await advanceVisual({ ...binding, to: 'V3', groups: productionGroupsRef.path });
  const work = await runEngineeringStage(context, 'V3');
  const manifest = await readWork(repo, work.evidenceRef.path);
  const path = manifest.items.find(item => item.category === 'module-runtime').path;
  const report = await readWork(repo, path);
  /** 复用该轮冻结图和输入，只替换运行记录中待测的字段。 */
  async function advance() {
    // 此用例只检验蒙版采样，报告与独立运行观测使用同一份本轮合成数据。
    const { writeRuntimeFixture } = await import('./controller-fixture.mjs');
    await writeRuntimeFixture(repo, work, report);
    await advanceVisual({ ...binding, to: 'V4' });
  }
  await assert.rejects(advance(), /输入范围/);
  report.visualRestoration.runtimeNodes[0].hitBounds = { x: 0, y: 0, ...viewport };
  await assert.rejects(advance(), /缺少弹窗蒙版运行采样/);
  const samples = ['enter', 'open', 'exit', 'adapted'].map(phase => ({
    id: component.id, parentId: null, phase, bounds: { x: 0, y: 0, ...viewport }, hitBounds: { x: 0, y: 0, ...viewport },
    blockedEdges: { left: true, top: true, right: true, bottom: true },
  }));
  report.observations[0].dialogBackdrops = samples;
  const adapted = samples.at(-1);
  Object.assign(adapted, { viewport, safeArea: { x: 0, y: 0, ...viewport } });
  await assert.rejects(advance(), /安全区边距/);
  adapted.safeArea.y = 20;
  adapted.safeArea.height -= 20;
  samples[0].blockedEdges.left = false;
  await assert.rejects(advance(), /输入均未穿透/);
  samples[0].blockedEdges.left = true;
  samples[2].bounds.x = 1;
  await assert.rejects(advance(), /四边零偏移/);
  samples[2].bounds.x = 0;
  samples.push(adapted);
  await assert.rejects(advance(), /采样重复/);
  samples.pop();
  await advance();
  assert.equal((await readWork(repo, binding.workItem)).visual.stage, 'V4');
});

test('V3 只接受同轮实际画面和采样，V4 三视图按令牌读取并在输入变化后拒绝批准', async t => {
  const { repo, binding, context } = await fixture(t);
  const { workItem } = binding;
  await prepareImplementation(repo, workItem);
  const work = await runEngineeringStage(context, 'V3');
  const manifest = await readWork(repo, work.evidenceRef.path);
  const reportPath = manifest.items.find(item => item.category === 'module-runtime').path;
  const report = await readWork(repo, reportPath);
  const { visualRestoration: original } = report;
  const capturePath = original.runtimeImageRef.path;
  const capture = await frozenReview(repo, capturePath);
  /** 独立验证每种拒绝理由，始终在 V3 复用同一次实际执行。 */
  async function deny(visualRestoration, error) {
    await putJson(repo, reportPath, { ...report, visualRestoration });
    await assert.rejects(advanceVisual({ ...binding, to: 'V4' }), error);
  }
  await deny(undefined, /visualRestoration/);
  await deny({ ...original, stateId: 'wrong' }, /stateId/);
  await deny({ ...original, runtimeNodes: [] }, /运行节点/);
  const drift = structuredClone(original);
  drift.runtimeNodes[0].bounds.x += 2;
  await deny(drift, /位置或尺寸偏离/);
  await deny({ ...original, runtimeImageRef: original.masterRef }, /实际运行画面/);
  await putJson(repo, reportPath, report);
  await advanceVisual({ ...binding, to: 'V4' });
  const pending = loadWork(repo, workItem);
  const expected = [original.masterRef, original.assembledPreviewRef, capture];
  const comparison = readTargetComparison(repo, pending);
  assert.deepEqual(comparison.views.map(row => row.image), expected);
  const evidenceRef = await frozenReview(repo, pending.evidenceRef.path);
  const manifestPath = await putJson(repo, 'final/review.json', { schemaVersion: '1.0', workItemId: work.workItemId,
    stage: 'V4', kind: 'runtime-acceptance', reviewId: 'module', mode: 'all', title: '核对主稿与实际画面',
    evidenceRef, productionGroupsRef: pending.productionGroupsRef,
    items: [{ id: 'result', title: '实际运行', image: capture, artifacts: [evidenceRef] }] });
  const previous = process.env.STAGE5_REVIEW_TOKENS_DIR;
  process.env.STAGE5_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(() => {
    if (previous === undefined) delete process.env.STAGE5_REVIEW_TOKENS_DIR;
    else process.env.STAGE5_REVIEW_TOKENS_DIR = previous;
  });
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workItem, manifestPath });
  assert.equal(card.items[0].hasImage, false);
  assert.deepEqual(card.comparison.views.map(row => row.id), ['master', 'assembled', 'runtime']);
  assert.equal(card.comparison.components[0].name, '主体');
  assert.doesNotMatch(JSON.stringify(card.comparison), /\.png|\.workflow-control/);
  for (const [i, view] of card.comparison.views.entries()) {
    const image = callStage5ReviewTool(repo, 'read_stage5_review_image', { token: card.token, source: 'comparison', itemId: view.id });
    assert.equal(image.mimeType, 'image/png');
    assert.deepEqual(Buffer.from(image.data, 'base64'), await readFile(join(repo, expected[i].path)));
  }
  const saved = [];
  const history = await freezeReviewContent(repo, card, bytes => saved.push(bytes));
  assert.equal(saved.length, 3);
  assert.equal(history.assets.length, 3);
  // 三张图都不变时，缺少分组来源的 V2.3 清单仍须阻断读取和批准。
  const { visualTarget: frozen } = await readWork(repo, pending.productionGroupsRef.path);
  const toV4 = 'scene-production/V4/runtime-acceptance';
  assert.equal(canAdvance({ node: 'scene-production/V1/module-plan', intent: 'advance', source: pending.modulePlanDecisionRef },
    toV4, true, pending, repo, pending), false);
  assert.equal(canAdvance({ node: 'scene-production/V2/formal-design', intent: 'advance', source: frozen.designDecisionRef },
    toV4, true, pending, repo, pending), true);
  assert.equal(canAdvance({ node: 'scene-production/V2/formal-design', intent: 'advance', source: pending.modulePlanDecisionRef },
    toV4, true, pending, repo, pending), false);
  const manifestBytes = await readFile(join(repo, frozen.manifestRef.path));
  await putJson(repo, frozen.manifestRef.path, { assets: [] });
  assert.throws(() => readTargetComparison(repo, pending), /素材分组来源/);
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' }), /素材分组来源/);
  await put(repo, frozen.manifestRef.path, manifestBytes);
  await put(repo, capturePath, '替换运行证据');
  assert.throws(() => callStage5ReviewTool(repo, 'read_stage5_review_image',
    { token: card.token, source: 'comparison', itemId: 'master' }));
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' }));
});

test('迁移旧 V3、V4 保留 V1 和工程，重复调用无写入，已终审和新生产记录不退回', async t => {
  const { repo, binding, context, work: initial, data } = await fixture(t);
  const { workItem } = binding;
  const migrate = dryRun => visualTarget({ ...binding, step: 'migrate', dryRun });
  assert.equal((await migrate()).changed, false);
  const v3 = await prepareImplementation(repo, workItem);
  assert.equal((await migrate()).changed, false);
  await runEngineeringStage(context, 'V3');
  await advanceVisual({ ...binding, to: 'V4' });
  const v4 = await readWork(repo, workItem);
  const approved = await moduleDecision(repo, workItem, 'V4');
  await transitionWork({ ...binding, to: 'PASSED', args: { decision: approved.path } });
  assert.equal((await migrate()).changed, false);
  const accepted = await readWork(repo, workItem);
  for (const candidate of [v3, v4]) {
    const legacy = structuredClone(candidate);
    delete legacy.visual.targetProgressRef;
    legacy.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'legacy/groups.json', data));
    await putJson(repo, workItem, legacy);
    assert.equal(inspect(binding).status, 'BLOCKED');
    const dry = await migrate(true);
    assert.equal(dry.changed, false);
    assert.deepEqual(await readWork(repo, workItem), legacy);
    const changed = await migrate();
    assert.deepEqual(await readWork(repo, changed.metadata.archivePath), legacy);
    const now = await readWork(repo, workItem);
    assert.equal(now.visual.stage, 'V2');
    assert.deepEqual(now.modulePlanDecisionRef, initial.modulePlanDecisionRef);
    assert.deepEqual(now.visual.functionBaselineRef, initial.visual.functionBaselineRef);
    assert.equal(now.moduleRunRef, undefined);
    assert.equal(now.productionGroupsRef, undefined);
    assert.equal((await migrate()).changed, false);
    assert.equal(inspect(binding).status, 'PASS');
  }
  delete accepted.visual.targetProgressRef;
  const legacyData = await readWork(repo, accepted.productionGroupsRef.path);
  delete legacyData.visualTarget;
  await putJson(repo, workItem, accepted);
  assert.equal((await migrate()).changed, false);
  const bound = loadWork(repo, workItem);
  assert.throws(() => assertVisualTarget(repo, bound, {}, legacyData), /完整视觉目标.*保留原终审/);
  assert.throws(() => readTargetComparison(repo, bound), /完整视觉目标/);
  assert.throws(() => assertVisualTarget(repo, { ...bound, globalState: 'VALIDATING' }, {}, legacyData), /完整视觉目标/);
});

test('豁免仅接受有 V1 依据的非显示任务，三维世界不摊平为二维主稿', () => {
  const modulePlanRef = { path: 'plan.json' };
  const work = { moduleStage: 'V2', modulePlanRef };
  const visualTarget = { mode: 'exempt', basisRef: modulePlanRef, reason: '仅处理逻辑输入' };
  const groups = [{ kind: 'logic' }];
  assert.doesNotThrow(() => assertVisualTarget('.', work, {}, { groups, visualTarget }));
  assert.throws(() => assertVisualTarget('.', work, {}, { groups, visualTarget: { ...visualTarget, reason: '' } }), /依据/);
  assert.throws(() => assertVisualTarget('.', work, {}, { groups: [{ kind: 'ui' }], visualTarget }), /豁免/);
  assert.doesNotThrow(() => assertVisualTarget('.', { visual: { designRoute: 'world-3d', modulePlanRef } }, {}, {
    groups: [{ kind: 'world' }], visualTarget: { ...visualTarget, reason: '独立三维场景' },
  }));
});
