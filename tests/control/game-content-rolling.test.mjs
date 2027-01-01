import { grayboxConsent, grayboxSkip } from './graybox-fixture.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import Ajv2020 from '../../skills/app-skill-runtime/ajv2020.mjs';
import { initializeWork, loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { advanceGameStage, gameArchitectureTemplate } from '../../skills/app-workflow-control/scripts/runtime/game-project.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { callStage5ReviewTool, listGenericWorkshopReviewResults } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { bindingFor, reviewSlotWrite } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-records.mjs';
import { loadManifest } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { assertBatchChoice, gameContentProgress, CONTENT_CHOICES } from '../../skills/app-workflow-control/scripts/runtime/game-content-status.mjs';
import { contentGuidance, reviewGameScope, reviewModuleContent } from '../../skills/app-workflow-control/scripts/runtime/game-content-review.mjs';
import { assertLevelRelease } from '../../skills/app-workflow-control/scripts/runtime/level-production.mjs';
import { freezeProductionDependencies, validateProductionScope } from '../../skills/app-workflow-control/scripts/runtime/production-scope.mjs';
import { validateProductionBatchEvidence, validateProductionIntegration } from '../../skills/app-workflow-control/scripts/runtime/production-coverage.mjs';
import { createFixture, frozenReview, prepareExploration, projectGrillingFixture, put, putJson, readWork } from './controller-fixture.mjs';
import { prepareModuleReviewV4 } from './stage5-review-fixture.mjs';
import { prepareRegisteredFoundation } from './registered-foundation-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';
import { moduleCardPlanFixture } from './module-rules-fixture.mjs';
import { approveGdd, approveMonetization, gddText, miningPlan, prototypeHtml } from './stage2-gdd-fixture.mjs';

/** 校验样例同时符合公开 JSON 合同和运行时额外的项目约束。 */
const validateSchema = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(
  new URL('../../skills/app-workflow-control/schemas/production-scope.schema.json', import.meta.url), 'utf8')));

/** 在独立临时仓库走完真实立项、GDD 和技术方案，所有审阅令牌随仓库清理。 */
async function game(t, scale = '至少2') {
  const { repo, workPath } = await createFixture({ stack: 'phaser', type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  for (const key of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR', 'STAGE5_REVIEW_TOKENS_DIR']) {
    const previous = process.env[key];
    process.env[key] = join(repo, key);
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const project = loadWork(repo, workPath);
  const { stack, projectId, workItemId } = project;
  /** 仅通过公开的项目卡片提交测试用的产品选择。 */
  async function approve(stage, fields) {
    const tool = [callStage1ConceptReviewTool, callStage2ReviewTool, callStage3ReviewTool][stage - 1];
    const name = ['stage1_concept_review', 'stage2_review', 'stage3_review'][stage - 1];
    const card = await tool(repo, 'show_' + name, { workItemPath: workPath, ...fields });
    return tool(repo, 'submit_' + name, { token: card.token, decision: 'APPROVED' });
  }
  /** 保留各阶段规格原件，后续批次必须仍能从真实项目中复核。 */
  async function advance(stage, spec) {
    const specPath = await putJson(repo, 'spec/' + stage + '.json', { schemaVersion: '1.0', workItemId, projectId, stack, stage, ...spec });
    await advanceGameStage({ repo, workItem: workPath, specPath, loadWork });
  }
  const concept = await approve(1, { conceptText: '开采矿石' });
  await advance(1, { conceptRef: concept.approval.targetRef, approval: concept.approval, ...await projectGrillingFixture(repo, workPath, concept) });
  const monetizationReview = await approveMonetization(repo, workPath, await put(repo, 'business.md', '免费'));
  const briefPath = await put(repo, 'gdd.md', gddText().replace('至少2', scale));
  const gddReviews = await approveGdd(repo, workPath, briefPath);
  const prototypePath = await put(repo, 'prototype.html', prototypeHtml);
  const loop = await approve(2, { kind: 'core-loop', briefText: '试玩采矿', prototypePath });
  await advance(2, { productRef: await frozenReview(repo, briefPath), prototypeRef: await frozenReview(repo, prototypePath),
    gddReviews, monetizationReview, approval: loop.approval,
    gameLoop: { start: '进场', action: '采矿', resolution: '判定', feedback: '提示', result: '结算', next: '重玩' } });
  const architecturePath = await put(repo, 'architecture.md', miningPlan);
  const { template } = gameArchitectureTemplate(repo, stack);
  await advance(3, { architectureRef: await frozenReview(repo, architecturePath), templateVersion: template.templateVersion,
    approval: (await approve(3, { architecturePath })).approval });
  /** 写入冻结的材料，测试每一层均按实际字节身份追溯。 */
  const save = async (path, value) => frozenReview(repo, await putJson(repo, path, value));
  const scope = { schemaVersion: '1.0', scopeId: 'mining', projectId, stack,
    objects: [{ objectId: 'cave', workItemType: 'SCENE', targetIds: ['mine'] }],
    states: [{ stateId: 'ready', objectId: 'cave', description: '入场' }],
    steps: [{ stepId: 'dig', objectIds: ['cave'], stateIds: ['ready'], precondition: '入场', action: '采矿', expectedResult: '掉落矿石', caseId: 'collect' }],
    transitions: [], batches: [{ batchId: 'first', contentIds: ['mine1'], objectIds: ['cave'], stepIds: ['dig'], transitionIds: [] }] };
  assert.ok(validateSchema(scope), JSON.stringify(validateSchema.errors));
  const base = await save('scope/first.json', scope);
  /** 用正式初始化命令登记独立工作项，未冻结的依赖在进入制作时再回读。 */
  async function open(id, ref, dependencies = []) {
    const result = await initializeWork({ repo, args: { id, stack, type: 'MODULE', objective: '采矿模块',
      'production-scope': ref.path, 'production-batch': id,
      ...(dependencies.length && { 'production-dependencies': await putJson(repo, 'deps/' + id + '.json', dependencies) }) } });
    const path = result.metadata.workItemPath;
    return { path, work: loadWork(repo, path), result };
  }
  const first = await open('first', base);
  /** 最终范围取实际聚合原件，不能指定某个批次绕过其他批次。 */
  const final = ref => ({ projectId, stack, workItemType: 'INTEGRATION', workItemId: 'final', integrationPurpose: 'final',
    productionScopeRef: ref, gameProjectRef: first.work.gameProjectRef, evidenceRoot: 'evidence/final' });
  /** 生产新矿区时可复用相同的采矿行为，验收编号仍逐批区分。 */
  const batch = (batchId, id) => ({ ...scope.batches[0], batchId, dependsOn: ['first'], contentIds: [id],
    contentPlan: [{ module: '采矿模块', category: '矿区', contentIds: [id], caseId: 'collect', unlock: '完成首矿', description: '增加矿脉' }] });
  /** 模拟已由各专用审阅链生成的封存资料，单测集中检查跨工作项的读取和失效。 */
  async function decision({ work, path }, kind, options = {}) {
    const stage = ['runtime-acceptance', 'version-scope'].includes(kind) ? 'V4' : 'V1';
    const { workItemId, productionScopeRef, productionBatchId } = work;
    if (kind === 'module-plan') {
      await prepareExploration(repo, path);
      work.modulePlanRef = await save(work.evidenceRoot + '/plan.json', { workItemId, ...moduleCardPlanFixture('collect', '采矿') });
    }
    if (kind === 'runtime-acceptance') {
      work.moduleRunRef = await save(work.evidenceRoot + '/run.json', { workItemId, run: 'current' });
      work.productionGroupsRef = await save(work.evidenceRoot + '/groups.json', { workItemId, groups: [] });
      work.evidenceRef = await save(work.evidenceRoot + '/manifest.json', { workItemId, items: [] });
    }
    const manifest = { schemaVersion: '1.0', workItemId, stage, kind, reviewId: kind, mode: 'all', productionScopeRef, productionBatchId,
      ...(kind === 'module-plan' && { graybox: grayboxSkip }),
      ...(kind === 'runtime-acceptance' && { evidenceRef: work.evidenceRef, productionGroupsRef: work.productionGroupsRef }),
      title: kind, items: [{ id: 'amount', title: '本批', artifacts: [productionScopeRef, work.modulePlanRef].filter(Boolean) }], ...options.manifest };
    const ref = await save(work.evidenceRoot + '/' + kind + '.json', manifest);
    const binding = bindingFor(repo, path, work, ref, manifest);
    const slot = reviewSlotWrite(binding, { manifest });
    // 后续批次回查前置 V4 时同时核对决定与卡片回执，测试样本需保留同一次提交的完整身份。
    const submission = { decision: 'APPROVED', userMessageRef: 'codex-panel:' + randomUUID(),
      decisionSource: 'panel', submittedAt: new Date().toISOString() };
    const record = { schemaVersion: '1.0', workItemId, stage, kind, reviewId: kind, slotKey: slot.value.slotKey, generation: slot.value.generation,
      ...(kind === 'module-plan' && { ...grayboxConsent, grayboxMode: 'skip', userText: '跳过灰盒申请：我明确同意本批跳过灰盒验证' }),
      manifestRef: ref, obligations: binding.obligations, closeVersion: binding.closeVersion,
      ...submission, moduleRunRef: binding.moduleRunRef,
      versionAcceptanceRef: binding.versionAcceptanceRef, ...(options.choice && { selectedId: options.choice }) };
    const signed = await save(work.evidenceRoot + '/' + kind + '-decision.json', record);
    await putJson(repo, slot.path, { ...slot.value, decisionRef: signed, submission });
    if (kind === 'module-plan') work.modulePlanDecisionRef = signed;
    if (kind === 'runtime-acceptance') Object.assign(work, { moduleAcceptanceRef: signed, globalState: 'COMPLETE', moduleStage: 'V4' });
    await putJson(repo, path, work);
    return { ...slot, signed };
  }
  return { repo, first, base, scope, save, open, final, batch, decision, dependencies: [{ batchId: 'first', workItemRef: { path: first.path } }] };
}

/** 真实进度只按实际工作项和每一批当前的批准推导。 */
function progress(repo, work) {
  return gameContentProgress(repo, work, validateProductionScope(repo, work));
}

test('最低目标不拦首批，未验收的首批无法放行增量，旧范围及首批编号不能被篡改', async t => {
  const { repo, base, scope, first, final, batch, save, open, dependencies } = await game(t);
  const { work } = first;
  // 已签署的整版最低目标与首批交付分开展示，不从首批编号推断玩家已体验完本版。
  assert.deepEqual(first.result.metadata.requirementExploration.gameContent, [
    { category: '矿区', scale: '至少2', unlock: '首个默认开放，采矿后解锁第二个', firstIds: ['mine1'] },
  ]);
  assert.deepEqual(progress(repo, work).batches, [{ batchId: 'first', status: 'APPROVED', contentIds: ['mine1'] }]);
  assert.throws(() => validateProductionScope(repo, final(base)), /矿区 1\/2/);
  const firstItem = { artifacts: [base] };
  assert.throws(() => reviewModuleContent(repo, work, {}, firstItem, {}), /productionBatchId/);
  reviewModuleContent(repo, work, { productionBatchId: 'first' }, firstItem, {});
  assert.match(firstItem.description, /首批 first.*\n.*mine1.*collect/u);
  const layer = { schemaVersion: '1.0', extendsContentScopeRef: base, batches: [batch('second', 'mine2')] };
  assert.ok(validateSchema(layer), JSON.stringify(validateSchema.errors));
  assert.equal(validateSchema({ ...layer, extendsLevelScopeRef: base }), false);
  assert.equal(validateSchema({ ...layer, batches: [{ ...layer.batches[0], contentPlan: [] }] }), false);
  const ref = await save('scope/next.json', layer);
  const { work: next, result } = await open('second', ref, dependencies);
  assert.equal(result.metadata.contentProductionBlocked, true);
  assert.equal(result.metadata.workflowView.requestedExecutionMode, undefined);
  assert.equal(result.metadata.sceneDesignTask, undefined);
  assert.equal(progress(repo, next).batches[1].status, 'PROPOSED');
  assert.equal(progress(repo, next).targets[0].remainingMinimum, 2);
  assert.throws(() => assertLevelRelease(repo, next), /追加内容须等前置批次完成 V4/);
  assert.match(contentGuidance(repo, next).instruction, /前置批次完成 V4/);
  assert.throws(() => validateProductionScope(repo, { ...next, workflowMode: 'light' }), /标准模式/);
  assert.throws(() => validateProductionScope(repo, { ...next, productionDependencies: [] }), /逐项绑定/);
  assert.throws(() => validateProductionScope(repo, final(ref)), /尚未完成 V4/);
  await putJson(repo, base.path, { ...scope, scopeId: 'new' });
  assert.doesNotThrow(() => validateProductionScope(repo, next));
});

test('达到最低数量后仍可补充，分类完整性仅来自当前人工决定，新增同类内容重新询问', async t => {
  const { repo, base, first, save, open, batch, decision, dependencies } = await game(t, '至少1');
  await decision(first, 'module-plan');
  const manifest = { stage: 'V4', mode: 'all', kind: 'runtime-acceptance', productionScopeRef: base, completeCategories: ['矿区'] };
  const firstItem = {};
  reviewGameScope(repo, first.work, manifest, [firstItem], {});
  assert.match(firstItem.description, /矿区.*mine1/);
  assert.throws(() => reviewGameScope(repo, first.work, { ...manifest, completeCategories: ['角色'] }, [{}], {}), /可扩充类别/);
  assert.throws(() => reviewGameScope(repo, first.work, { ...manifest, closeVersion: true }, [{}], {}), /不能同时收尾/);
  await decision(first, 'runtime-acceptance', { manifest });
  assert.deepEqual(progress(repo, first.work).confirmedCategories, ['矿区']);
  assert.deepEqual(progress(repo, first.work).reviewCollections, []);
  assert.equal(progress(repo, first.work).frozen, false);
  const layer = await save('scope/next.json', { schemaVersion: '1.0', extendsContentScopeRef: base, batches: [batch('second', 'mine2')] });
  const next = await open('second', layer, dependencies);
  await decision(next, 'module-plan');
  const delta = { schemaVersion: '1.0', workItemId: next.work.workItemId, stage: 'V1', kind: 'module-plan', graybox: grayboxSkip,
    reviewId: 'module-plan', mode: 'all', title: '复用采矿机制', productionBatchId: 'second',
    items: [{ id: 'content-delta', title: '矿区变化', description: '只变矿区配置，回归采集。',
      artifacts: [layer, next.work.modulePlanRef, first.work.moduleAcceptanceRef] }] };
  const file = await save('scope/delta.json', delta);
  loadManifest(repo, next.work, file.path, 'module-plan', true, true);
  delta.items[0].artifacts.pop();
  await save(file.path, delta);
  assert.throws(() => loadManifest(repo, next.work, file.path, 'module-plan', true, true), /前置 V4/);
  await decision(next, 'runtime-acceptance');
  assert.deepEqual(progress(repo, next.work).reviewCollections, ['矿区']);
  assert.match(contentGuidance(repo, next.work).instruction, /实际试玩复核 V0.*判断是否需要更多内容.*最小一批和停止条件/);
  assert.deepEqual(progress(repo, next.work).confirmedCategories, []);
});

test('单模块随 V1 确认，跨批次统一选择，暂缓与取消不授权制作也不会被计入收尾', async t => {
  const { repo, base, first, save, open, batch, decision, dependencies, final } = await game(t, '预计10');
  await decision(first, 'module-plan');
  assert.equal(progress(repo, first.work).batches[0].status, 'IN_PROGRESS');
  await decision(first, 'runtime-acceptance');
  assert.equal(progress(repo, first.work).batches[0].status, 'ACCEPTED');
  const single = await save('scope/single.json', { schemaVersion: '1.0', extendsContentScopeRef: base, batches: [batch('single', 'mine2')] });
  const candidate = await open('single', single, dependencies);
  const definition = validateProductionScope(repo, candidate.work);
  assert.doesNotThrow(() => assertBatchChoice(repo, candidate.work, definition));
  const shared = await save('scope/shared.json', { schemaVersion: '1.0', extendsContentScopeRef: base,
    batches: [batch('second', 'mine2'), batch('third', 'mine3')] });
  const lead = await open('second', shared, dependencies);
  const tail = await open('third', shared, dependencies);
  const group = validateProductionScope(repo, tail.work);
  assert.throws(() => assertBatchChoice(repo, tail.work, group), /content-plan.*V0.*生产分析/);
  const common = { stage: 'V1', kind: 'content-plan', reviewId: 'content-plan', mode: 'select-one', productionScopeRef: shared };
  const options = Object.entries(CONTENT_CHOICES).map(([id, title]) => ({ id, title }));
  assert.throws(() => reviewGameScope(repo, tail.work, common, options, {}), /增量首个工作项/);
  assert.throws(() => reviewGameScope(repo, lead.work, common, options.slice(0, 2), {}), /select-one/);
  reviewGameScope(repo, lead.work, common, options, {});
  assert.match(options[0].description, /mine2[\s\S]*mine3/);
  await decision(first, 'version-scope');
  assert.equal(progress(repo, first.work).frozen, true);
  for (const [choice, state] of [['defer', 'DEFERRED'], ['cancel', 'CANCELLED'], ['approve', 'APPROVED']]) {
    const slot = await decision(lead, 'content-plan', { choice, manifest: { ...common, items: options } });
    assert.equal(progress(repo, tail.work).batches[2].status, state);
    assert.equal(progress(repo, tail.work).targets[0].acceptedCount, 1);
    if (choice !== 'approve') {
      assert.throws(() => assertBatchChoice(repo, tail.work, group), /请重新确认/);
      assert.doesNotThrow(() => validateProductionScope(repo, final(base)));
      await putJson(repo, slot.path, slot.value);
      assert.throws(() => assertBatchChoice(repo, tail.work, group), /明确确认本批制作/);
    }
  }
  assert.doesNotThrow(() => assertBatchChoice(repo, tail.work, group));
  assert.equal(progress(repo, first.work).frozen, false);
  assert.throws(() => validateProductionScope(repo, final(base)), /遗漏已确认批次/);
  await putJson(repo, shared.path, { batches: [] });
  assert.throws(() => validateProductionScope(repo, final(base)), /本版遗漏已确认/);
});

test('真实 V4 卡可一并确认本版，或在归档后独立收尾。撤回任一批准会使收尾失效', async t => {
  const { repo, base, first, final } = await game(t, '待定');
  const { path } = first;
  await prepareRegisteredFoundation(repo, first.work.stack);
  // 通过真实迁移冻结首批采矿行为，后面的独立收尾和合并收尾都从这份待审状态开始。
  const validating = await prepareModuleReviewV4(repo, path, {
    scopeId: 'mining', caseId: 'collect', objectIds: ['cave'], stepIds: ['dig'], stateIds: ['ready'],
    contentIds: ['mine1'], output: { mine: 'mine1', drops: 1 },
  });
  const { moduleRunRef, evidenceRef, productionGroupsRef } = validating;
  const run = await readWork(repo, moduleRunRef.path);
  let work = validating;
  const card = { schemaVersion: '1.0', workItemId: work.workItemId, kind: 'runtime-acceptance', reviewId: 'runtime', title: '本次采矿体验',
    stage: 'V4', mode: 'all', productionScopeRef: base, evidenceRef, productionGroupsRef, items: [{ id: 'mine', title: '首次采矿' }] };
  /** 通过真实送审工具创建令牌，保证提交时仍重新读取本版清单。 */
  async function show(manifest) {
    const manifestPath = await putJson(repo, 'review/' + manifest.reviewId + '.json', manifest);
    return callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: path, manifestPath });
  }
  /** 将工坊实际签发的验收决定交给控制器，独立收尾只读取正式归档结果。 */
  async function archive(panel) {
    const accepted = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: panel.token, decision: 'APPROVED' });
    await transitionWork({ repo, workItem: path, to: 'PASSED', args: { decision: accepted.decisionRef.path } });
    await transitionWork({ repo, workItem: path, to: 'COMPLETE', args: {} });
    work = loadWork(repo, path);
  }
  const close = { ...card, reviewId: 'version-scope', kind: 'version-scope' };
  await assert.rejects(show(close), /可审阅/);
  await assert.rejects(show({ ...card, closeVersion: true, productionScopeRef: undefined }), /productionScopeRef/);
  const runtime = await show(card);
  const scope = { projectPath: repo, workItemPath: path };
  await withChatMcp(repo, async (call) => {
    const { reviews } = await call('read_workshop_chat', scope);
    const current = reviews.find((row) => row.kind === 'runtime-acceptance' && row.pending);
    assert.ok(current);
    const attempt = await call('request_workshop_chat_review', { ...scope, targetId: current.targetId, intent: 'approve' });
    assert.equal(attempt.status, 'card-required');
  });
  await archive(runtime);
  assert.throws(() => validateProductionScope(repo, final(base)), /version-scope/);
  const panel = await show(close);
  assert.match(panel.items[0].description, /结束内容扩展[\s\S]*矿区 1 项[\s\S]*mine1/u);
  // 版本范围只有归档后才能独立确认，不能与归档前的人工试玩共用一个授权。
  await withChatMcp(repo, async (call, enqueue) => {
    const { reviews } = await call('read_workshop_chat', scope);
    const current = reviews.find((row) => row.kind === 'version-scope' && row.pending);
    assert.ok(current, JSON.stringify(reviews));
    enqueue((form) => {
      assert.match(form.message, /结束内容扩展[\s\S]*矿区 1 项[\s\S]*mine1/u);
      return { action: 'accept', content: { confirm: true } };
    });
    const signed = await call('request_workshop_chat_review', { ...scope, targetId: current.targetId, intent: 'approve' });
    assert.equal(signed.decisionSource, 'chat');
    assert.equal(signed.decision, 'APPROVED');
    const same = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: panel.token, decision: 'APPROVED' });
    assert.deepEqual(same.decisionRef, signed.decisionRef);
  });
  assert.doesNotThrow(() => validateProductionScope(repo, final(base)));
  assert.equal(contentGuidance(repo, work).progress.frozen, true);
  assert.ok(listGenericWorkshopReviewResults(repo, path, loadWork(repo, path)).some(row => row.kind === 'version-scope' && row.decision === 'APPROVED'));
  // 换一张普通验收卡后不能复用旧收尾，再测试原地改稿并合并批准。
  await putJson(repo, path, validating);
  await archive(await show({ ...card, title: '修改后的首次采矿' }));
  assert.equal(progress(repo, work).frozen, true);
  assert.doesNotThrow(() => validateProductionScope(repo, final(base)));
  await putJson(repo, path, validating);
  const combined = await show({ ...card, closeVersion: true });
  assert.match(combined.items[0].description, /确认本版交付范围/);
  await archive(combined);
  assert.equal(progress(repo, work).frozen, true);
  await putJson(repo, moduleRunRef.path, { run: 'changed' });
  assert.doesNotThrow(() => validateProductionScope(repo, final(base)));
  await putJson(repo, moduleRunRef.path, run);
  // 撤回已冻结的 V1 批准，不能再凭本轮 V4 的决定认定整版已完成。
  const plan = await readWork(repo, work.modulePlanDecisionRef.path);
  const slotPath = work.reviewStageRoots.V1 + '/stage5-card-reviews/' + plan.slotKey + '.json';
  const slot = await readWork(repo, slotPath);
  delete slot.decisionRef;
  await putJson(repo, slotPath, slot);
  assert.throws(() => validateProductionScope(repo, final(base)), /尚未完成 V4/);
});

test('收尾沿父范围复核已验收内容，同一行为在本批只验新编号、最终集成验并集', async t => {
  const { repo, base, first, save, open, batch, decision, dependencies, final } = await game(t);
  await decision(first, 'module-plan');
  await decision(first, 'runtime-acceptance');
  const layer = { schemaVersion: '1.0', extendsContentScopeRef: base, batches: [batch('second', 'mine2')] };
  const ref = await save('scope/layer.json', layer);
  const next = await open('second', ref, dependencies);
  const { work } = next;
  /** 历史证据检查器在依赖单测中已有实链覆盖，此处只检查跨层级引用和版本身份。 */
  const inspect = () => ({ status: 'PASS' });
  freezeProductionDependencies(repo, work, inspect);
  assert.equal(work.productionDependencies[0].workItemRef.path, (await frozenReview(repo, first.path)).path);
  await decision(next, 'module-plan');
  await decision(next, 'runtime-acceptance', { manifest: { closeVersion: true } });
  assert.equal(progress(repo, work).frozen, true);
  const run = { caseId: 'collect', objectIds: ['cave'], stepIds: ['dig'], stateIds: ['ready'], transitions: [] };
  const { stack, projectId, workItemId, productionBatchId } = work;
  const raw = await frozenReview(repo, await put(repo, work.evidenceRoot + '/run.txt', '进入矿区二，采矿成功'));
  const path = work.evidenceRoot + '/coverage.json';
  const items = [{ category: 'production-coverage', path, status: 'PASS' }, { path: raw.path, status: 'PASS' }];
  work.implementationPackageRef = { path: 'packages/second.json' };
  /** 覆盖记录只能列出本轮编号，不能提前借用其它轮次的采矿结果。 */
  async function checkBatch(contentIds) {
    await putJson(repo, path, { schemaVersion: '1.0', stack, projectId, workItemId, productionBatchId, scopeId: 'mining',
      status: 'PASS', implementationPackageRef: work.implementationPackageRef.path, cases: [{ ...run, contentIds, evidenceRef: raw }] });
    validateProductionBatchEvidence(repo, work, { items });
  }
  await checkBatch(['mine2']);
  await assert.rejects(checkBatch(['mine1', 'mine2']), /contentIds/);
  const whole = final(ref);
  const original = await save('scene.json', { projectId, stack, workItemType: 'SCENE', productionScopeRef: base, productionBatchId: 'first',
    visual: { objectId: 'cave', targets: [{ targetId: 'mine' }] } });
  const scope = { productionScopeRef: ref, objects: [{ objectId: 'cave', workItemRef: original }],
    cases: [{ caseId: 'collect', objectIds: ['cave'] }] };
  const evidenceRef = await frozenReview(repo, await put(repo, whole.evidenceRoot + '/full.txt', '依次完成两个矿区'));
  /** 同一用例在最终组合中必须覆盖历次追加的并集。 */
  async function checkFinal(contentIds) {
    const entry = await save('evidence/final/collect.json', { production: { ...run, contentIds, evidenceRef } });
    whole.integrationEvidenceRef = await save('evidence/final/report.json', { cases: [{ caseId: 'collect', evidenceRef: entry }] });
    validateProductionIntegration(repo, whole, scope, { items: [{ path: evidenceRef.path, status: 'PASS' }] });
  }
  await checkFinal(['mine1', 'mine2']);
  await assert.rejects(checkFinal(['mine2']), /contentIds/);
  await assert.rejects(checkFinal(['mine1', 'mine2', 'mine2']), /contentIds/);
  const item = { title: '整体验收' };
  reviewGameScope(repo, whole, { kind: 'final-acceptance' }, [item], {});
  assert.match(item.description, /本版已确认交付清单[\s\S]*mine1[\s\S]*mine2/);
  // 已确认的来源换稿后，现有依赖摘要和验收结果均不再有效。
  await putJson(repo, first.path, { ...first.work, globalState: 'RETURN' });
  assert.throws(() => freezeProductionDependencies(repo, work, inspect), /已完成的前置批次|已完成 V4/);
  assert.throws(() => validateProductionScope(repo, whole), /尚未完成 V4/);
});
