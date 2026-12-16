import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { createReviewIndex, localPendingReview } from '../../skills/app-workflow-control/scripts/runtime/workshop-entry.mjs';
import { callStage5ReviewTool, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { visualTarget } from '../../skills/app-workflow-control/scripts/runtime/target-command.mjs';
import { loadProfile } from '../../skills/app-workflow-control/scripts/runtime/validation.mjs';
import { advanceVisual, inspect, loadWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { createFixture, frozenReview, prepareFormalVisualFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { approvePlan } from './module-phase-fixture.mjs';
import { withModuleRules } from './module-rules-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { reviewTarget } from './target-fixture.mjs';

/** 由真实 V1 入口批准两个共用布局的状态，生产中只向工坊派发一套主稿。 */
async function workshopFixture(t) {
  const { repo, workPath } = await createFixture({ type: 'PAGE', id: 'workshop-target', designImageMethod: 'host-tool' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const { plan, planPath } = await prepareFormalVisualFixture({ repo, workPath });
  const ready = plan.entries.find(entry => entry.kind === 'state');
  plan.entries.push({ ...ready, id: 'loading', description: '提交中' });
  await putJson(repo, planPath, withModuleRules(plan));
  const pending = await readWork(repo, workPath);
  pending.visual.modulePlanRef = await frozenReview(repo, planPath);
  await putJson(repo, workPath, pending);
  await approvePlan(repo, workPath);
  const work = await readWork(repo, workPath);
  const scope = { projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage: 'V2' };
  /** 经过正式工坊分发，避免直接调用辅助函数而错过绑定或并发错误。 */
  const call = async (name, args = {}) => callAppWorkshopTool(name, { ...scope, ...args });
  /** 模拟真实作者提交分步资料，保留 CLI 全部校验。 */
  const run = async (step, input, groups) => {
    const spec = input && await putJson(repo, 'spec/' + step + '.json', input);
    const result = await visualTarget({ repo, workItem: workPath, step, spec, groups });
    return result.metadata;
  };
  return { repo, workPath, work, call, run };
}

/** 合成数据是测试文件，仅检查图像类型、路径和摘要，不对内容作视觉判断。 */
async function seedBrief(run) {
  const viewport = { width: 320, height: 480 };
  return run('brief', {
    mode: 'new', scope: 'page', stateId: 'ready', viewport, safeArea: { x: 0, y: 0, ...viewport },
    composition: '完整页面，状态变化只替换内容', constraints: '内容在安全区居中',
  });
}

test('V2.1 主稿与差异稿整批等待人工确认，重连可打开，换稿和重签简报使旧决定及令牌失效', async t => {
  const { repo, workPath, work, run } = await workshopFixture(t);
  const binding = { repo, workItem: workPath };
  for (const key of ['STAGE5_REVIEW_TOKENS_DIR', 'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const old = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const { briefRef, requestId } = await seedBrief(run);
  /** 两张图独立生成测试字节，内容只用于区分文件身份。 */
  const image = async name => frozenReview(repo, await put(repo, 'art/' + name + '.png', syntheticDesignPng(name, 320, 480)));
  const source = { kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    requestId, method: 'host-tool', stateId: 'ready', briefRef, prompt: '代表态', imageRef: await image('main'),
    variants: [{ stateId: 'loading', difference: '只改变提交区域', imageRef: await image('loading') }] };
  const master = await run('master', source);
  const pending = inspect(binding);
  assert.equal(pending.metadata.visualTarget.next, 'review');
  assert.match(pending.metadata.progress, /设计稿待确认/);
  assert.match(pending.next.join(' '), /stage5_review.*等待用户整批确认/);
  assert.doesNotMatch(pending.next.join(' '), /visual-target --step (?:review|layout)|visual-stage --to V3/);
  const dashboard = createReviewIndex().decorate(readAppWorkshop(repo, { workItemPath: workPath }));
  const item = dashboard.workItems.find(row => row.path === workPath);
  assert.equal(item.stateLabel, '设计稿待确认');
  const [entry] = dashboard.reviewEntries.filter(row => row.batchId === 'visual-target');
  assert.equal(entry?.openable, true);
  assert.deepEqual(localPendingReview(repo, item, loadWork(repo, workPath), entry.id).manifestRef, master.reviewManifestRef);
  const args = { workItemPath: workPath, manifestPath: master.reviewManifestRef.path };
  const card = await callStage5ReviewTool(repo, 'show_stage5_review', args);
  assert.deepEqual(card.items.map(row => [row.id, row.hasImage]), [['master', true], ['variant-1', true]]);
  assert.match(card.items[1].title, /提交中/);
  assert.equal(card.mode, 'all');
  const approval = { token: card.token, decision: 'APPROVED' };
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { ...approval, selectedId: 'master' }), /不需要选择/);
  const forged = await readWork(repo, args.manifestPath);
  forged.items.pop();
  const copy = await putJson(repo, 'cards/partial.json', forged);
  await assert.rejects(callStage5ReviewTool(repo, 'show_stage5_review', { ...args, manifestPath: copy }), /当前|本轮/);
  const rejection = await callStage5ReviewTool(repo, 'submit_stage5_review', {
    token: card.token, decision: 'REJECTED', feedback: '只改提交中的画面',
  });
  const rejected = inspect(binding).metadata.visualTarget;
  assert.equal(rejected.feedback, '只改提交中的画面');
  assert.equal(rejected.next, 'master');
  await assert.rejects(run('layout', {}), /已退回/);
  const handoff = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: rejection });
  const { projectPath, workItemPath, requestId: id } = handoff.structuredContent.workshopContinuation;
  const previous = { projectPath, workItemPath, requestId: id, claimId: randomUUID() };
  const claim = await callWorkshopContinuation('claim_workshop_continuation', previous);
  assert.match(claim.instruction, /评估.*整卡送审/);
  source.variants[0].imageRef = await image('revised');
  const revised = await run('master', source);
  assert.equal(revised.masterRef.sha256, master.masterRef.sha256);
  assert.equal(revised.visualTarget.decision, 'PENDING');
  assert.equal(localPendingReview(repo, item, loadWork(repo, workPath), entry.id), undefined);
  await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', approval), /本轮|变化/);
  assert.throws(() => callStage5ReviewTool(repo, 'read_stage5_review_image', { token: card.token, itemId: 'master' }), /本轮|变化/);
  const newCard = await callStage5ReviewTool(repo, 'show_stage5_review', { ...args, manifestPath: revised.reviewManifestRef.path });
  const receipt = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', {}, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: newCard });
  assert.equal(receipt.structuredContent.continuationReceipt.requestId, id);
  // 用户已打开卡片后，无论换掉的是局部图还是交稿记录，都不能签发批准。
  for (const ref of [revised.variants[0].imageRef, revised.recordRef]) {
    const original = await readFile(join(repo, ref.path));
    await put(repo, ref.path, '另一个版本');
    await assert.rejects(callStage5ReviewTool(repo, 'submit_stage5_review', { token: newCard.token, decision: 'APPROVED' }), /变化|摘要/);
    await put(repo, ref.path, original);
  }
  const approved = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: newCard.token, decision: 'APPROVED' });
  assert.deepEqual(inspect(binding).metadata.visualTarget.designDecisionRef, approved.decisionRef);
  const renewed = await run('master', source);
  assert.equal(renewed.nextStep, 'review');
  await assert.rejects(run('layout', {}), /人工确认/);
  await seedBrief(run);
  await assert.rejects(callStage5ReviewTool(repo, 'show_stage5_review', { ...args, manifestPath: renewed.reviewManifestRef.path }), /本轮/);
});

test('工坊按唯一简报出稿，旧任务和错误尺寸拒绝回填，拆解后改为独立素材任务', { timeout: 180000 }, async t => {
  const { repo, workPath, work, call, run } = await workshopFixture(t);
  assert.equal((await call('read_workshop_images')).imageGeneration.targets.length, 0);
  await seedBrief(run);
  /** 每次向当前唯一目标派发一次任务，素材回填与主稿回填沿用相同入口。 */
  async function request(step) {
    const { imageGeneration } = await call('read_app_workshop_stage');
    assert.equal(imageGeneration.targets.length, 1);
    const [job] = imageGeneration.targets;
    assert.equal(job.productionStep, step);
    const { requestId, message } = await call('request_workshop_image', { targetId: job.id, revision: imageGeneration.revision });
    assert.match(message, step === 'master' ? /交稿.*等待用户整批确认/ : /V4 集中人工验收/);
    assert.doesNotMatch(message, /等待人工审阅/);
    return call('read_workshop_image_request', { requestId });
  }
  const expired = await request('master');
  const brief = await seedBrief(run);
  await assert.rejects(call('read_workshop_image_request', { requestId: expired.requestId }), /变化/);
  const { requestId, target, promptInstructions } = await request('master');
  assert.equal(target.designRequestId, brief.requestId);
  assert.deepEqual(target.briefRef, brief.briefRef);
  assert.deepEqual(target.styleBaselineRef, work.globalVisualBaselineRef);
  assert.equal(target.stateId, 'ready');
  assert.match(promptInstructions, /完整高保真效果图/);
  const imagePath = 'art/' + requestId + '.png';
  await put(repo, imagePath, syntheticDesignPng('wrong', 64, 64));
  const completion = { requestId, path: imagePath, status: 'completed' };
  await assert.rejects(call('record_workshop_image', completion), /视口尺寸/);
  await put(repo, imagePath, syntheticDesignPng('master', 320, 480));
  await call('record_workshop_image', completion);
  const master = await run('master', {
    kind: 'visual-master', workItemId: work.workItemId, objectId: work.visual.objectId,
    requestId: target.designRequestId, method: target.method, stateId: target.stateId, briefRef: target.briefRef,
    prompt: '完整代表页面', imageRef: await frozenReview(repo, imagePath),
  });
  const view = await call('read_app_workshop_stage');
  assert.equal(view.imageGeneration, undefined);
  assert.deepEqual(view.outputs.map(row => row.path), [master.masterRef.path]);
  await assert.rejects(run('layout', {}), /人工确认/);
  await reviewTarget({ repo, workItem: workPath }, master);
  const bounds = { x: 32, y: 48, width: 256, height: 384 };
  const production = { method: 'direct-image-generation', width: 256, height: 384, transparent: false,
    material: '纸张', lighting: '左上光', state: '默认' };
  const stateIds = ['ready', 'loading'];
  const layout = await run('layout', {
    components: [{ id: 'paper', name: '背景纸', groupId: 'main', role: 'asset', artTarget: '纸面',
      elementIds: ['open'], bounds, stateIds, production }],
    decisions: [{ id: 'paper', parentId: null, axisAlignment: { horizontal: 'center', vertical: 'center' },
      zOrder: 0, clipPolicy: 'none', sizePolicy: 'fixed', responsiveRule: '安全区居中' }],
  });
  const asset = await request('assets');
  assert.deepEqual(asset.target.tasksRef, layout.tasksRef);
  assert.deepEqual(asset.target.masterRef, master.masterRef);
  assert.deepEqual(asset.target.region.bounds, bounds);
  assert.deepEqual(asset.target.production, production);
  assert.match(asset.promptInstructions, /禁止仅凭文字/);
  const path = await put(repo, 'art/' + asset.requestId + '.png', syntheticDesignPng('paper', 256, 384));
  await call('record_workshop_image', { requestId: asset.requestId, path, status: 'completed' });
  const assetRef = await frozenReview(repo, path);
  const { workItemId, stack } = work;
  const recordRef = await frozenReview(repo, await putJson(repo, 'art/record.json', {
    kind: 'asset-production', workItemId, componentId: 'paper', tasksRef: layout.tasksRef,
    method: 'direct-image-generation', masterRef: master.masterRef, region: asset.target.region, assetRef, prompt: '还原纸面',
  }));
  const productionEvidence = [];
  for (const category of loadProfile(repo, stack).evidenceRequirements.assetImport) {
    const report = await putJson(repo, 'art/' + category + '.json', {
      category, workItemId, stack, groupIds: ['main'], outputs: [assetRef],
    });
    productionEvidence.push({ category, ...await frozenReview(repo, report) });
  }
  const groups = await putJson(repo, 'spec/groups.json', {
    schemaVersion: '1.0', workItemId, modulePlanRef: work.visual.modulePlanRef, productionEvidence,
    groups: [{ id: 'main', name: '主体', kind: 'ui', stateIds, dependsOn: [], art: [{ target: '纸面', kind: 'asset', assetRef }],
      sourceRef: await frozenReview(repo, await put(repo, 'lib/main.dart')) }],
    states: stateIds.map(stateId => ({ stateId, groupIds: ['main'] })),
  });
  const swapped = await frozenReview(repo, await putJson(repo, 'art/swapped.json', {
    ...await readWork(repo, recordRef.path), method: 'artist-export',
  }));
  await assert.rejects(run('assets', { assets: [
    { componentId: 'paper', assetRef, recordRef: swapped, transparent: false },
  ] }, groups), /V2.2 制作方式/);
  await run('assets', { assets: [{ componentId: 'paper', assetRef, recordRef, transparent: false }] }, groups);
  const preview = await run('preview');
  const freeze = await run('freeze');
  const before = await call('read_app_workshop_stage');
  assert.equal(before.imageGeneration, undefined);
  const expected = [master.masterRef.path, preview.assembledPreviewRef.path, preview.annotationRef.path];
  assert.deepEqual(before.outputs.map(row => row.path), expected);
  assert.equal(before.records.filter(row => row.path === freeze.productionGroupsRef.path).length, 1);
  await advanceVisual({ repo, workItem: workPath, to: 'V3', groups: freeze.productionGroupsRef.path });
  const after = await call('read_app_workshop_stage');
  assert.deepEqual(after.outputs.map(row => row.path), expected);
  await put(repo, master.masterRef.path, syntheticDesignPng('modified', 320, 480));
  const stale = await call('read_app_workshop_stage');
  assert.ok(stale.unavailableCount > 0);
  assert.ok(stale.outputs.every(row => !expected.includes(row.path)));
});
