import assert from 'node:assert/strict';
import { stage4ArtFixture } from './stage4-art-fixture.mjs';
import { randomUUID } from 'node:crypto';
import { approveMonetization, scopeFixture } from './stage2-gdd-fixture.mjs';
import { confirmExpansion } from './product-expansion-fixture.mjs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { readAppWorkshop } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-state.mjs';
import { advanceProjectReviewStage } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { callStage2ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage2-review-tools.mjs';
import { callStage3ReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage3-review-tools.mjs';
import { callStage4StyleReviewTool, STAGE4_STYLE_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { callStage5ReviewTool, STAGE5_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { attachWorkshopContinuation, attachWorkshopContinuationReceipt, callWorkshopContinuation, canAdvance, prepareWorkshopContinuation, restoreWorkshopContinuation } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation-routing.mjs';
import { continuationInstruction } from '../../skills/app-workflow-control/scripts/runtime/workshop-continuation.mjs';
import { allowWorkshopEditorHandoff } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { createFixture, frozenReview, put, putJson, readWork, projectGrillingFixture } from './controller-fixture.mjs';
import { loadingAlphaFixture, syntheticDesignPng } from './visual-image-fixture.mjs';

/** 审阅令牌全部写入当前测试项目，避免与已运行插件共享状态。 */
async function fixture(t, type, stack) {
  const result = await createFixture({ type, stack });
  for (const name of ['STAGE1_CONCEPT_REVIEW_TOKENS_DIR', 'STAGE2_REVIEW_TOKENS_DIR', 'STAGE3_REVIEW_TOKENS_DIR', 'STAGE5_REVIEW_TOKENS_DIR',
    'WORKSHOP_CONTINUATION_STATE_DIR']) {
    const previous = process.env[name];
    process.env[name] = join(result.repo, name);
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  t.after(() => rm(result.repo, { recursive: true, force: true }));
  return result;
}

test('非游戏项目分组确认 PRD，交付范围与验收通过后才冻结定稿', async (t) => {
  const { repo, workPath } = await fixture(t, 'PROJECT');
  const conceptPath = await put(repo, 'proposal/concept.md', '目标用户与关键使用场景');
  const sections = new Map([
    ['prd-positioning', ['产品定位与用户目标', '项目负责人希望及时知道待确认的变更。']],
    ['prd-user-journey', ['完整用户流程', '变更进入待办，负责人查看差异并作出决定。\n\n[审阅图源文件](../diagrams/journey.drawio)\n[审阅图预览](../diagrams/journey.png)']],
    ['prd-rules', ['核心规则与状态', '申请从待确认进入同意或退回。']],
    ['prd-capabilities', ['功能与依赖', '复用已有变更记录展示受影响的字段。']],
    ['prd-experience', ['体验表达', '待办中优先显示需要负责人处理的记录。']],
    ['prd-release-scope', ['首版范围与产品决定', '首版支持单负责人处理。\n\n' + scopeFixture('paid-download')]],
    ['prd-acceptance', ['验证证据与验收', '给定一条待确认申请，可直接查看差异并处理。']],
  ]);
  const finalKind = 'prd-release-scope';
  const document = [...sections.values(), ['用户问题与产品价值', '在待办直接展示变更差异，负责人可以在同一次操作完成判断，无需逐条查记录。']]
    .map(([title, paragraph]) => `## ${title}\n\n${paragraph}`).join('\n\n');
  const briefPath = await put(repo, 'proposal/requirements.md', document);
  const diagramSource = 'diagrams/journey.drawio';
  const diagramPreview = 'diagrams/journey.png';
  const originalDiagram = '<mxfile><diagram>用户流程</diagram></mxfile>';
  const originalPreview = syntheticDesignPng('用户流程', 6, 6);
  await put(repo, diagramSource, originalDiagram);
  await put(repo, diagramPreview, originalPreview);
  const architecturePath = await put(repo, 'proposal/architecture.md', '接口与模块状态所有权\n\n[审阅图源文件](../diagrams/architecture.drawio)\n[审阅图预览](../diagrams/architecture.png)');
  const architectureSource = 'diagrams/architecture.drawio';
  const architecturePreview = 'diagrams/architecture.png';
  const originalArchitecture = '<mxfile><diagram>系统架构</diagram></mxfile>';
  const originalArchitecturePreview = syntheticDesignPng('系统架构', 6, 6);
  await put(repo, architectureSource, originalArchitecture);
  await put(repo, architecturePreview, originalArchitecturePreview);
  const scope = { workItemPath: workPath };
  const concept = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, conceptPath });
  const decision = await callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token: concept.token, decision: 'APPROVED' });
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: { ...decision.decisionRef, sha256: '0'.repeat(64) } }), /审阅决定/);
  const grilling = await projectGrillingFixture(repo, workPath, decision);
  assert.equal((await advanceProjectReviewStage(repo, { ...scope, ...grilling, decisionRef: decision.decisionRef })).stageId, 'requirements-scope');
  assert.equal((await advanceProjectReviewStage(repo, { ...scope, decisionRef: decision.decisionRef })).changed, false);
  /** 各项通过插件应用卡提交，防止测试直接伪造批准凭据。 */
  const show = (kind) => callStage2ReviewTool(repo, 'show_stage2_review', { ...scope, briefPath, kind });
  /** 使用对应章节当前轮次令牌登记决定。 */
  const approve = (snapshot) => callStage2ReviewTool(repo, 'submit_stage2_review', { token: snapshot.token, decision: 'APPROVED' });
  await assert.rejects(show('prd-positioning'), /盈利模式/);
  await approveMonetization(repo, scope.workItemPath, await put(repo, 'business.md', '暂不商业化。'));
  await approve(await show('prd-positioning'));
  await assert.rejects(show('prd-user-journey'), /创意拓展/);
  await confirmExpansion(repo, workPath);
  // 先满足流程卡的前置条件，避免把创意未确认误判为审阅图校验生效。
  for (const invalid of [
    document.replace('[审阅图预览](../diagrams/journey.png)', ''),
    document.replace('[审阅图预览](../diagrams/journey.png)', '[审阅图预览](../diagrams/journey.png)\n[审阅图预览](../diagrams/journey.png)'),
    document.replace('../diagrams/journey.drawio', '../../outside.drawio'),
  ]) {
    await put(repo, briefPath, invalid);
    await assert.rejects(show('prd-user-journey'), /审阅图/);
  }
  await put(repo, briefPath, document);
  await put(repo, diagramPreview, '不是 PNG');
  await assert.rejects(show('prd-user-journey'), /审阅图预览.*PNG/);
  await put(repo, diagramPreview, originalPreview);
  // 改选后，即使章节内容未变也要按新盈利决定重审。
  await approveMonetization(repo, scope.workItemPath, await put(repo, 'paid.md', '下载前付费。'), 'paid-download');
  const paid = callStage2ReviewTool(repo, 'read_stage2_review', { ...scope, kind: 'monetization', briefPath: 'paid.md' });
  const handoff = await attachWorkshopContinuation('submit_stage2_review', {}, { structuredContent: paid });
  const claim = await callWorkshopContinuation('claim_workshop_continuation', {
    requestId: handoff.structuredContent.workshopContinuation.requestId, claimId: randomUUID(),
  });
  assert.match(claim.instruction, /付费下载.*不重复收费.*留到阶段 5 V1.*PRD 分组/u);
  assert.equal((await show('prd-positioning')).decision, 'PENDING');
  await assert.rejects(show(finalKind), /前置分组/);
  await assert.rejects(show('gdd-positioning'), /PRD/);
  for (const [kind, title] of [['prd-positioning', '产品方案'], ['prd-user-journey', '用户流程与功能设计']]) {
    let snapshot = await show(kind);
    assert.equal(snapshot.reviewLabel, title);
    assert.equal(snapshot.items.length, 3);
    if (kind === 'prd-positioning') assert.match(snapshot.reviewText, /负责人可以在同一次操作完成判断/u);
    if (kind === 'prd-user-journey') {
      assert.equal(snapshot.reviewDiagram.sourceRef.path, diagramSource);
      assert.equal(snapshot.reviewDiagram.previewRef.path, diagramPreview);
      assert.deepEqual(Buffer.from(snapshot.reviewDiagram.previewData, 'base64'), originalPreview);
      // 末尾空白使旧令牌失效，复用同一预览时仍须重新送审原始字节。
      await put(repo, diagramSource, `${originalDiagram}\r\n \t`);
      await assert.rejects(approve(snapshot));
      const renewed = await show(kind);
      assert.notEqual(renewed.reviewVersion, snapshot.reviewVersion);
      assert.notEqual(renewed.reviewDiagram.sourceRef.sha256, snapshot.reviewDiagram.sourceRef.sha256);
      assert.deepEqual(renewed.reviewDiagram.previewRef, snapshot.reviewDiagram.previewRef);
      await put(repo, diagramSource, originalDiagram.replace('用户流程', '用户流程 '));
      await assert.rejects(show(kind), /PNG 预览仍为上一版/);
      await put(repo, diagramPreview, syntheticDesignPng('流程重新导出', 6, 6));
      snapshot = await show(kind);
      await put(repo, diagramPreview, syntheticDesignPng('用户流程修订', 6, 6));
      await assert.rejects(approve(snapshot));
      await put(repo, diagramSource, originalDiagram);
      await put(repo, diagramPreview, originalPreview);
      snapshot = await show(kind);
    } else {
      assert.equal(snapshot.reviewDiagram, undefined);
    }
    const reviewed = await approve(snapshot);
    if (kind === 'prd-positioning') await confirmExpansion(repo, workPath);
    if (kind === 'prd-user-journey') {
      const record = JSON.parse(await readFile(join(repo, reviewed.decisionRef.path), 'utf8'));
      assert.deepEqual(record.basis.reviewDiagram, {
        sourceRef: snapshot.reviewDiagram.sourceRef, previewRef: snapshot.reviewDiagram.previewRef,
      });
    }
    await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: reviewed.decisionRef }), /审阅决定/);
  }
  // 已确认图变更只影响所属章节，末项需等待该章节当前版本确认。
  await put(repo, diagramPreview, syntheticDesignPng('用户流程复审', 6, 6));
  await assert.rejects(show(finalKind));
  assert.equal((await show('prd-positioning')).decision, 'APPROVED');
  await put(repo, diagramPreview, originalPreview);
  const final = await show(finalKind);
  assert.match(final.reviewText, /给定一条待确认申请/u);
  const rejected = await callStage2ReviewTool(repo, 'submit_stage2_review', {
    token: final.token, decision: 'REJECTED', feedback: '一起讨论如何让负责人判断哪些记录值得优先处理',
  });
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: rejected.decisionRef }), /审阅决定/);
  const revision = `${document}\n待办还应显示变更影响，负责人能按影响选择先处理哪条。`;
  await put(repo, briefPath, revision);
  await assert.rejects(show(finalKind), /前置分组/);
  await approve(await show('prd-positioning'));
  await confirmExpansion(repo, workPath);
  const scopeDecision = await approve(await show(finalKind));
  await put(repo, briefPath, `${revision}\n此临时补充尚未确认。`);
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: scopeDecision.decisionRef }), /审阅决定/);
  await put(repo, briefPath, revision);
  await advanceProjectReviewStage(repo, { ...scope, decisionRef: scopeDecision.decisionRef });
  let technical = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  assert.equal(technical.templateVersion, undefined);
  assert.equal(technical.reviewDiagram.sourceRef.path, architectureSource);
  assert.deepEqual(Buffer.from(technical.reviewDiagram.previewData, 'base64'), originalArchitecturePreview);
  await put(repo, architectureSource, `${originalArchitecture}\n`);
  await assert.rejects(callStage3ReviewTool(repo, 'submit_stage3_review', { token: technical.token, decision: 'APPROVED' }));
  const renewed = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  assert.notEqual(renewed.reviewVersion, technical.reviewVersion);
  assert.equal(renewed.decision, 'PENDING');
  await put(repo, architectureSource, originalArchitecture.replace('系统架构', '更新后的系统架构'));
  await assert.rejects(callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath }), /PNG 预览仍为上一版/);
  await put(repo, architectureSource, originalArchitecture);
  technical = await callStage3ReviewTool(repo, 'show_stage3_review', { ...scope, architecturePath });
  const techDecision = await callStage3ReviewTool(repo, 'submit_stage3_review', { token: technical.token, decision: 'APPROVED' });
  const techRecord = JSON.parse(await readFile(join(repo, techDecision.decisionRef.path), 'utf8'));
  assert.deepEqual(techRecord.basis.reviewDiagram, {
    sourceRef: technical.reviewDiagram.sourceRef, previewRef: technical.reviewDiagram.previewRef,
  });
  await put(repo, architecturePreview, syntheticDesignPng('架构修订', 6, 6));
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: techDecision.decisionRef }));
  await put(repo, architecturePreview, originalArchitecturePreview);
  await put(repo, briefPath, `${revision}\n新范围待讨论。`);
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, decisionRef: techDecision.decisionRef }), /已确认的 PRD 内容已变化/);
  await put(repo, briefPath, revision);
  assert.equal((await advanceProjectReviewStage(repo, { ...scope, decisionRef: techDecision.decisionRef })).state, 'COMPLETE');
  assert.deepEqual(readAppWorkshop(repo, scope).current.completedStageIds, ['commercial-initiation', 'requirements-scope', 'global-baseline']);
  await put(repo, briefPath, `${revision}\n新增的需求待评估。`);
  const stale = readAppWorkshop(repo, scope);
  assert.deepEqual(stale.current.completedStageIds, ['commercial-initiation']);
  assert.deepEqual(stale.stages.slice(0, 3).map(({ status }) => status), ['completed', 'stale', 'stale']);
  await put(repo, briefPath, revision);
  const incomplete = await readWork(repo, workPath);
  incomplete.transitionHistory = incomplete.transitionHistory.filter((entry) => entry.projectReviewStage !== 'global-baseline');
  await putJson(repo, workPath, incomplete);
  assert.deepEqual(readAppWorkshop(repo, scope).current.staleStageIds, ['global-baseline']);
});

/** 真实读写卡片决定，验证加载和 Toast 设计稿的归属、批次和基线变更。 */
test('阶段 4 全局视觉确认后，加载稿与一份 Toast 方案同批送审并交接到实现', async (t) => {
  const art = await stage4ArtFixture(t, 'flutter');
  const { repo, workPath, work } = art;
  const { decisionRef: artDecisionRef } = await art.withoutUI();
  /** 仅生成文件身份夹具，不作视觉判断。 */
  const image = async (id) => frozenReview(repo, await put(repo, 'proposal/' + id + '.png', syntheticDesignPng(id, 6, 6)));
  const args = { workItemPath: workPath, manifestPath: 'proposal/loading.json' };
  const base = { schemaVersion: '1.0', workItemId: work.workItemId, stage: '4', mode: 'all',
    kind: 'global-visual-baseline', artDecisionRef, reviewId: 'visual', title: '全局视觉', items: [{ id: 'direction', title: '方向', image: await image('direction') }] };
  const items = [
    { id: 'scene-wait', title: '场景内等待', description: '背包接口与异步弹窗共用等待层', image: await image('wait') },
    { id: 'navigation-progress', title: '跳转进度', description: '进入地图按已加载资源显示进度', image: await image('progress') },
    { id: 'toast', title: 'Toast 提示', description: '信件送达后短暂提示，不阻挡地图操作', image: await image('toast') },
  ];
  const [wait, navigation, toast] = items;
  const loadingIdeas = [
    { name: '出航', source: '送信航线', 'scene-wait': '罗盘轻摆', 'navigation-progress': '按地图包进度航行' },
    { name: '折船', source: '出航前折信', 'scene-wait': '掀起信纸一角', 'navigation-progress': '资源分组就绪后逐步折出纸船' },
  ];
  const draft = { ...base, kind: 'loading-design', reviewId: 'loading', title: '加载与 Toast 方案', items,
    loadingIdeas, recommendationReason: '地图包能报告连续进度，航线更易读。' };
  /** 每次从磁盘重读清单，不能用上一轮的审核结果冒充当前稿。 */
  async function show(changes = {}) {
    await putJson(repo, args.manifestPath, { ...draft, ...changes });
    return callStage5ReviewTool(repo, 'show_art_review', args);
  }
  await assert.rejects(show(), /baselineDecisionRef/u);
  const basePath = await putJson(repo, 'proposal/base.json', base);
  const card = await callStage5ReviewTool(repo, 'show_art_review', { ...args, manifestPath: basePath });
  const decision = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: card.token, decision: 'APPROVED' });
  draft.baselineDecisionRef = decision.decisionRef;
  await assert.rejects(show({ items: [{ ...wait, title: '广告准备中' }, navigation, toast] }), { code: 'AD_PREPARATION_VISIBLE' });
  await assert.rejects(show({ mode: 'select-one' }), /整批确认/u);
  await assert.rejects(show({ items: [wait, navigation] }), /Toast/u);
  await assert.rejects(show({ items: [...items, { ...toast, image: await image('toast-2') }] }), /标识重复.*toast/u);
  await assert.rejects(show({ items: [toast], omittedReason: '单场景无跳转' }), /至少提供一个加载视图/u);
  await assert.rejects(show({ items: [wait, { ...navigation, id: 'other' }, toast] }), /加载视图/u);
  await assert.rejects(show({ items: [wait, toast] }), /不适用原因/u);
  await assert.rejects(show({ items: [navigation, toast], omittedReason: ' ' }), /不适用原因/u);
  await assert.rejects(show({ items: [wait, { ...navigation, image: wait.image }, toast] }), /独立设计图/u);
  for (const invalid of [{ image: undefined }, { image: wait.image }, { description: undefined }, { description: ' ' }]) {
    await assert.rejects(show({ items: [wait, navigation, { ...toast, ...invalid }] }), /独立设计图|审阅项说明/u);
  }
  // 只检查完整画面稿的技术属性。保留透明通道但像素全不透明的稿件也可通过。
  for (const [name, edge, center] of [['仅前景', 0, 255], ['蒙层', 80, 255], ['镂空', 255, 0], ['空白', 0, 0]]) {
    const ref = await frozenReview(repo, await put(repo, 'proposal/' + name + '.png', loadingAlphaFixture(edge, center)));
    await assert.rejects(show({ items: [wait, { ...navigation, image: ref }, toast] }), /独立背景.*不透明完整画面/u);
  }
  /** 省略等待层并将 Toast 排在前面，确保全屏校验依据条目标识。 */
  async function navigationOnly(file, bytes) {
    const ref = await frozenReview(repo, await put(repo, 'proposal/' + file, bytes));
    return show({ reviewId: 'navigation-only', items: [toast, { ...navigation, image: ref }], omittedReason: '只有地图切换需要阻塞' });
  }
  // 首帧完整、次帧半透明时也须拒绝。无透明通道的 JPEG 仍需完整解码。
  const animation = await sharp(Buffer.from([255, 0, 0, 255, 0, 0, 255, 80]),
    { raw: { width: 1, height: 2, channels: 4, pageHeight: 1 } }).webp({ lossless: true, delay: [50, 100] }).toBuffer();
  await assert.rejects(navigationOnly('partial.webp', animation), /不透明完整画面/u);
  const jpeg = await sharp(syntheticDesignPng('跳转', 6, 6)).jpeg().toBuffer();
  await assert.rejects(navigationOnly('broken.jpg', jpeg.subarray(0, 16)), /解码失败/u);
  assert.deepEqual((await navigationOnly('progress.jpg', jpeg)).items.map(({ id }) => id), ['toast', 'navigation-progress']);
  await assert.rejects(show({ loadingIdeas: loadingIdeas.slice(0, 1) }), /至少两种/u);
  await assert.rejects(show({ recommendationReason: ' ' }), /推荐理由/u);
  await assert.rejects(show({ loadingIdeas: [loadingIdeas[0], { ...loadingIdeas[1], source: '' }] }), /项目内容来源/u);
  // 两种加载创意须有不同的加载表现，另写 Toast 文案不算新方向。
  await assert.rejects(show({ loadingIdeas: [loadingIdeas[0],
    { ...loadingIdeas[0], name: '远航', 'scene-wait': '罗盘 轻摆', toast: '送达成功' }] }), /不能重复/u);
  const waitOnly = loadingIdeas.map(({ name, source, 'scene-wait': wait }) => ({ name, source, 'scene-wait': wait }));
  await assert.rejects(show({ loadingIdeas: waitOnly }), /具体表现/u);
  const single = await show({ reviewId: 'wait-only', items: [wait, toast], omittedReason: '单场景无跳转', loadingIdeas: waitOnly });
  assert.deepEqual(single.loadingIdeas, waitOnly);
  const ready = await show();
  assert.deepEqual(ready.loadingIdeas, loadingIdeas);
  assert.equal(ready.recommendationReason, draft.recommendationReason);
  assert.equal(ready.mode, 'all');
  assert.deepEqual(ready.items.map(({ id }) => id), ['scene-wait', 'navigation-progress', 'toast']);
  assert.equal(ready.items[2].imageSha256, toast.image.sha256);
  assert.equal(ready.items[2].description, toast.description);
  const result = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: ready.token, decision: 'APPROVED' });
  assert.equal(result.decision, 'APPROVED');
  await putJson(repo, basePath, { ...base, title: '新全局方向' });
  await assert.rejects(show(), /全局视觉决定或清单已变化/u);
});

test('正式基线选稿返修沿用同一节点，下一卡确认打开后才结束等待', async (t) => {
  const art = await stage4ArtFixture(t);
  const { repo, workPath, work } = art;
  const { decisionRef: artDecisionRef } = await art.withoutUI();
  const draft = await put(repo, 'proposal/target.md', '当前全局代表稿说明');
  const manifestPath = 'proposal/baseline.json';
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: '4', kind: 'global-visual-baseline',
    reviewId: 'foundation', title: '正式全局视觉基线', mode: 'all', artDecisionRef,
    items: [{ ...await art.page('selected', '当前代表方案'), artifacts: [await frozenReview(repo, draft)] }] };
  const args = { workItemPath: workPath, manifestPath };
  await putJson(repo, manifestPath, manifest);
  const shown = await callStage5ReviewTool(repo, 'show_art_review', args);
  const submitted = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: shown.token, decision: 'REJECTED', feedback: '调整视觉层级' });
  const wrapped = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: submitted });
  const { projectPath, workItemPath, requestId, message } = wrapped.structuredContent.workshopContinuation;
  assert.match(message, /正式全局视觉基线.*需要修改/u);
  assert.match(message, /调整视觉层级/u);
  assert.doesNotMatch(message, /\.workflow-control|\.json|projectPath|\$app-creator-workshop/u);
  const restoredFromEditor = await prepareWorkshopContinuation({ snapshot: submitted, scope: { view: 'stage5-review.html' } },
    wrapped.structuredContent.handoffText, () => true);
  assert.equal(restoredFromEditor.requestId, requestId);
  const restored = restoreWorkshopContinuation('show_art_review', { structuredContent: submitted });
  assert.equal(restored.structuredContent.workshopContinuation.requestId, requestId);
  const id = { projectPath, workItemPath, requestId };
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId, claimId: randomUUID() });
  assert.equal(claim.intent, 'revise');
  assert.deepEqual(claim.source, submitted.decisionRef);
  await putJson(repo, manifestPath, { ...manifest, title: '已修改的全局视觉基线' });
  const revision = await callStage5ReviewTool(repo, 'show_art_review', args);
  const previous = { workItemPath, requestId, claimId: claim.claimId };
  const response = await attachWorkshopContinuationReceipt(repo, 'show_art_review', args, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: revision });
  const receipt = response.structuredContent.continuationReceipt;
  assert.equal((await callWorkshopContinuation('read_workshop_continuation', id)).status, 'review-ready');
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', receipt)).status, 'opened');
});

test('游戏阶段 4 先选择关键词搜索或文档推理，再交接到正式风格方案', async (t) => {
  const { repo, workPath } = await fixture(t, 'FOUNDATION', 'phaser');
  const args = { workItemPath: workPath };
  const snapshot = await callStage4StyleReviewTool(repo, 'show_stage4_style_review', args);
  assert.equal(snapshot.styleSourceChoice, true);
  assert.equal(snapshot.reviewRef, undefined);
  const session = { scope: { view: 'stage4-style-review.html' }, snapshot };
  /** 模拟真实前置卡的两种意图，检索词只能作为结构化数据传递。 */
  const message = (keywords, extra) => '$app-creator-workshop:app-workflow-control 请按用户选择确定游戏画面风格。当前选择 '
    + JSON.stringify({ action: 'stage4-style-source', projectPath: snapshot.projectPath, workItemPath: snapshot.workItemPath, keywords, ...extra });
  assert.equal(allowWorkshopEditorHandoff(message('城市', { workItemPath: 'other.json' }), session), false);
  assert.equal(allowWorkshopEditorHandoff(message('画'.repeat(121)), session), false);
  assert.equal(allowWorkshopEditorHandoff(message('城市'), { ...session, scope: { view: 'stage4-app-recommendation.html' } }), false);
  for (const keywords of ['水墨 夜景', '']) {
    const record = await prepareWorkshopContinuation(session, message(keywords), allowWorkshopEditorHandoff);
    const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId: record.requestId, claimId: randomUUID() });
    assert.deepEqual(claim.payload, { action: 'stage4-style-source', context: { keywords } });
    assert.match(claim.instruction, /仅推荐一种画法.*三张草图/u);
    assert.match(claim.instruction, keywords ? /搜索公开美术参考/ : /不联网.*自行推理/);
    const previous = { workItemPath: workPath, requestId: record.requestId, claimId: claim.claimId };
    const receive = (value) => attachWorkshopContinuationReceipt(repo, 'show_stage4_style_review', args, previous,
      { _meta: { ui: STAGE4_STYLE_REVIEW_UI }, structuredContent: value });
    await assert.rejects(receive(snapshot), /尚未核实下一张审阅卡/);
    assert.ok((await receive({ ...snapshot, styleSourceChoice: false })).structuredContent.continuationReceipt);
  }
});

for (const stack of ['phaser', 'flutter', 'expo', 'taro', 'esp32']) test(`${stack} 阶段 4 的续作先接草图和专项，按真实清单决定是否提前制作角色`, async (t) => {
  const { repo, workPath } = await fixture(t, 'FOUNDATION', stack);
  const game = stack === 'phaser';
  const work = await readWork(repo, workPath);
  /** 这里只验证指令和节点选择，不将路由样例登记成正式人工决定。 */
  async function route(kind, name, record) {
    const decision = record?.decision ?? 'APPROVED';
    const path = await putJson(repo, `proposal/${name}.json`, { decision, ...record });
    const previous = { node: work.stageId + '//' + kind, intent: decision === 'APPROVED' ? 'advance' : 'revise',
      source: await frozenReview(repo, path) };
    return { previous, instruction: continuationInstruction(previous, work, record) };
  }
  /** 与同一基础工程的真实阶段和技术栈核对相邻节点。 */
  function allowedTarget(previous, kind) {
    return canAdvance(previous, work.stageId + '//' + kind, true, work, repo, work);
  }
  const style = await route('global-style', 'style');
  const dimensions = game ? ['题材', '世界观', '目标受众', '体验目标', '画法'] : ['核心任务', '承载方式', '界面策略', '真实文案', '信息层级'];
  for (const dimension of [...dimensions, '配色', '光影', '氛围', '视觉 brief', 'styleDecisionRef', 'global-style-sketches']) {
    assert.ok(style.instruction.includes(dimension), dimension);
  }
  assert.match(style.instruction, /(?:复用|沿用|读取|使用|记录).{0,25}视觉 brief/u);
  assert.match(style.instruction, /三(?:个|种|组).{0,12}(?:方向|方案|组合)/u);
  assert.doesNotMatch(style.instruction, /题材本色|反差用光|特色光源|柔和漫射光|方向明确的硬光/u);
  assert.match(style.instruction, game ? /三张低细节草图.*角色第一印象.*show_app_workshop.*art_review/u : /三张完整代表页草图.*show_app_workshop.*art_review/u);
  assert.equal(style.instruction.includes('玩法焦点、关键轮廓和低干扰区域'), game);
  assert.equal(style.instruction.includes('同屏信息'), !game);
  if (!game) {
    assert.doesNotMatch(style.instruction, /游戏|剪影|低细节|初始配色|已选配色/);
    const change = await route('global-style', 'revised', { decision: 'REJECTED', feedback: '优化首屏' });
    assert.match(change.instruction, /修订唯一推荐.*stage4_app_style_review.*确认后再出稿/);
  }
  assert.equal(allowedTarget(style.previous, 'global-visual-baseline'), false);
  assert.equal(allowedTarget(style.previous, 'global-style-sketches'), true);

  for (const kind of ['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-character-design']) {
    const revision = await route(kind, kind + '-revision', { decision: 'REJECTED', feedback: '调整颜色' });
    assert.match(revision.instruction, /reviewId.*show_app_workshop.*art_review.*原(草图|专项|角色|公共规范)卡/u);
    if (kind === 'global-art-boards') assert.match(revision.instruction, /混搭.*原专项卡.*三选一/);
    assert.equal(revision.instruction.includes('先查构图、比例'), game);
    assert.equal(revision.instruction.includes('定位受阻步骤'), !game && kind !== 'global-character-design');
    assert.equal(allowedTarget(revision.previous, 'global-visual-baseline'), false);
    assert.equal(allowedTarget(revision.previous, kind), true);
  }
  for (const hasCharacters of [true, false]) {
    const manifestPath = await putJson(repo, `proposal/sketches-${hasCharacters}.json`, { hasCharacters });
    const selection = await route('global-style-sketches', `selection-${hasCharacters}`, { selectedId: 'B', manifestRef: await frozenReview(repo, manifestPath) });
    assert.match(selection.instruction, /选中草图原图.*sketchDecisionRef.*environment.*materials.*character-style.*effects.*一张专项设定卡/);
    assert.match(selection.instruction, /uiContext.*ui-a.*ui-b.*ui-c.*三选一.*uiOmittedReason.*V2.0.*earlyCharacterReason.*global-art-boards/);
    assert.doesNotMatch(selection.instruction, /所有角色的全身设定|confirmVisualBaseline|controls-icons/);
    assert.equal(selection.instruction.includes('跨页不变特征'), game);
    assert.equal(selection.instruction.includes('信息密度随任务调整'), !game);
    assert.equal(allowedTarget(selection.previous, 'global-art-boards'), true);
    for (const skipped of ['global-character-design', 'global-visual-baseline', 'loading-design', 'foundation-review']) {
      assert.equal(allowedTarget(selection.previous, skipped), false);
    }
  }
  for (const early of [false, true]) {
    const file = await putJson(repo, `proposal/boards-${early}.json`, { kind: 'global-art-boards',
      ...(early && { earlyCharacterReason: '启动画面需要核心角色' }) });
    const boards = await route('global-art-boards', `choice-${early}`, { decision: 'APPROVED',
      manifestRef: await frozenReview(repo, file), choiceAnswers: [{ groupId: 'q1', optionIds: ['o2'] }] });
    assert.match(boards.instruction, /choiceAnswers.*ui-a.*实际|choiceAnswers.*ui-a.*global-ui-standards/);
    assert.equal(allowedTarget(boards.previous, 'global-ui-standards'), true);
    assert.equal(allowedTarget(boards.previous, 'global-character-design'), false);
    assert.equal(allowedTarget(boards.previous, 'global-visual-baseline'), false);
    const manifest = await putJson(repo, 'proposal/standards-' + early + '.json', { kind: 'global-ui-standards', artDecisionRef: boards.previous.source });
    const standards = await route('global-ui-standards', 'standards-result-' + early, { decision: 'APPROVED', manifestRef: await frozenReview(repo, manifest) });
    assert.equal(allowedTarget(standards.previous, 'global-character-design'), early);
    assert.equal(allowedTarget(standards.previous, 'global-visual-baseline'), !early);
    assert.equal(allowedTarget(boards.previous, 'loading-design'), false);
  }
  const characters = await route('global-character-design', 'character-sheet');
  assert.match(characters.instruction, /提前角色设定.*artDecisionRef.*专项设定.*global-visual-baseline/);
  assert.equal(allowedTarget(characters.previous, 'global-visual-baseline'), true);
  assert.equal(allowedTarget(characters.previous, 'loading-design'), false);
  const baseline = await route('global-visual-baseline', 'approved-visual');
  assert.match(baseline.instruction, /脑暴至少两种.*loadingIdeas.*recommendationReason/u);
  assert.match(baseline.instruction, /分别设计共用等待层.*跳转加载进度页.*loading-design/u);
  assert.equal(allowedTarget(baseline.previous, 'loading-design'), true);
  const revision = await route('loading-design', 'revise-loading', { decision: 'REJECTED', feedback: '改用折船' });
  assert.match(revision.instruction, /改选备选创意.*loadingIdeas 首项.*稿件.*原 reviewId/u);
  assert.equal(allowedTarget(revision.previous, 'loading-design'), true);
  const loading = await route('loading-design', 'approved-loading');
  for (const step of [baseline, revision, loading]) {
    assert.match(step.instruction, /Toast 在安全区上半区水平居中.*缓动淡入.*easeOutCubic.*上飘淡出.*easeInCubic/u);
    assert.match(step.instruction, /广告在后台静默准备.*不显示等待层.*按钮加载态/u);
    assert.match(step.instruction, /纯本地加载或缓存命中时不重试.*远程数据或远程资源加载失败.*可安全重试/u);
    assert.match(step.instruction, /跳转加载.*全局宿主上的全屏组件.*独立背景.*完整画面稿.*安全区.*拦截下层输入/u);
  }
  assert.match(loading.instruction, /阶段 4 实现统一加载服务/u);
  assert.match(loading.instruction, game ? /COMPLETE.*自动进入阶段 5.*SCENE.*完整局内循环/u : /COMPLETE.*自动进入阶段 5.*PAGE/u);
  assert.doesNotMatch(revision.instruction, /自动进入阶段 5/u);
});

test('纯返修无账本，风格专项只保存授权的执行参数', async (t) => {
  const { repo, workPath } = await fixture(t, 'FOUNDATION');
  const output = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: {
    projectPath: repo, workItemPath: workPath, title: '球员材质', decision: 'REJECTED', feedbackOnly: true, feedback: '调整纹理',
  } });
  assert.match(output.structuredContent.handoffText, /调整纹理.*重新送审/su);
  const ledger = join(process.env.WORKSHOP_CONTINUATION_STATE_DIR, 'continuations.json');
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });
  const proposal = { path: 'proposal/styles.json', sha256: 'a'.repeat(64) };
  const snapshot = { projectPath: repo, workItemPath: workPath, reviewRef: proposal, decision: 'PENDING', recommendedId: 'current-style' };
  const selection = JSON.stringify({ action: 'stage4-online-reference', projectPath: repo, workItemPath: workPath,
    proposalPath: proposal.path, proposalSha256: proposal.sha256, styleId: 'current-style' });
  const text = `$app-creator-workshop:app-workflow-control 请按「卡片按需联网」处理 stage4-online-reference，只查当前方案缺口和相关参考，将结果更新后重新展示同阶段审阅卡，不自动确认或出稿。当前选择 ${selection}`;
  const scope = { view: 'stage4-style-review.html', projectPath: repo };
  const app = { scope: { ...scope, view: 'stage4-app-recommendation.html' }, snapshot };
  assert.equal(allowWorkshopEditorHandoff(text, app), true);
  assert.equal(allowWorkshopEditorHandoff(text.replace('current-style', 'other-style'), app), false);
  assert.equal(allowWorkshopEditorHandoff(text.replace('{"action"', '{"paletteId":"warm","action"'), app), false);
  const record = await prepareWorkshopContinuation({ scope, snapshot }, text, allowWorkshopEditorHandoff);
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId: record.requestId, claimId: randomUUID() });
  assert.deepEqual(claim.payload, { action: 'stage4-online-reference', context: {
    proposalPath: proposal.path, proposalSha256: proposal.sha256, styleId: 'current-style',
  } });
  assert.doesNotMatch(await readFile(ledger, 'utf8'), /当前选择|调整纹理|"instruction"|"summary"/u);
});

test('游戏和 App 的首卡都不能单独发起配色续作', async (t) => {
  const { repo, workPath } = await fixture(t, 'FOUNDATION');
  const reviewRef = { path: 'proposal/styles.json', sha256: 'a'.repeat(64) };
  const snapshot = { projectPath: repo, workItemPath: workPath, reviewRef, decision: 'PENDING' };
  const context = { proposalPath: reviewRef.path, proposalSha256: reviewRef.sha256,
    styleId: 'native-system', presentationId: 'task-form-list', paletteId: 'clear-blue' };
  /** 构造原有专项消息以核对可发送的卡片和方案版本。 */
  const prompt = (count, tool, selection) => `$app-creator-workshop:app-workflow-control 请遵守阶段 4 风格审阅文档，基于当前项目和选中风格新增${count} AI 配色，保留已有候选，更新方案后调用 ${tool} 在当前对话重新打开卡片。当前选择 ${JSON.stringify(selection)}`;
  const selection = { projectPath: repo, workItemPath: workPath, ...context };
  const game = { scope: { view: 'stage4-style-review.html', projectPath: repo }, snapshot };
  const app = { scope: { view: 'stage4-app-recommendation.html', projectPath: repo }, snapshot };
  const gameTool = 'show_stage4_style_review';
  const appTool = 'show_app_workshop（review 为 stage4_app_style_review）';
  assert.equal(allowWorkshopEditorHandoff(prompt('一套', gameTool, selection), game), false);
  assert.equal(allowWorkshopEditorHandoff(prompt('两到三套', gameTool, selection), game), false);
  assert.equal(allowWorkshopEditorHandoff(prompt('两到三套', appTool, selection), app), false);
  assert.equal(allowWorkshopEditorHandoff(prompt('一套', appTool, { ...selection, proposalSha256: 'b'.repeat(64) }), app), false);
  assert.equal(allowWorkshopEditorHandoff(prompt('一套', appTool, selection), app), false);
});

test('Figma 原生交接可引用结构证据整组送审', async (t) => {
  const { repo, workPath } = await fixture(t, 'PAGE');
  const work = await readWork(repo, workPath);
  await putJson(repo, workPath, { ...work, globalState: 'PROPOSAL', visual: { ...work.visual, stage: 'V2' } });
  const structure = await put(repo, 'proposal/figma-handoff.md', '组件与原生布局交接');
  const manifestPath = 'proposal/handoff.json';
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V2', kind: 'native-handoff',
    reviewId: 'native-structure', title: '原生交接', mode: 'all', items: [{ id: 'structure', title: '组件结构' }] };
  const show = () => callStage5ReviewTool(repo, 'show_stage5_review', { workItemPath: workPath, manifestPath });
  await putJson(repo, manifestPath, manifest);
  await assert.rejects(show(), /引用实际结构/);
  manifest.items[0].artifacts = [await frozenReview(repo, structure)];
  await putJson(repo, manifestPath, manifest);
  assert.equal((await show()).kind, 'native-handoff');
});

test('V1 可直接接续 V4，运行退回后跨验证轮次按原批次重新打开', async (t) => {
  const { repo, workPath } = await fixture(t, 'MODULE', 'nodejs');
  const work = await readWork(repo, workPath);
  const kind = 'runtime-acceptance';
  const args = { workItemPath: workPath, manifestPath: 'acceptance.json' };
  const node = 'scene-production/V4/' + kind;
  const source = { node: 'scene-production/V1/module-plan', intent: 'advance' };
  assert.equal(canAdvance(source, node, true, work, repo, work), false);
  work.moduleStage = 'V4';
  work.globalState = 'VALIDATING';
  assert.equal(canAdvance(source, node, true, work, repo, work), true);
  /** 模拟 V3 复验后重新冻结证据，保留原模块身份和审阅号。 */
  async function show(version) {
    for (const key of ['evidenceRef', 'moduleRunRef', 'productionGroupsRef']) {
      work[key] = await frozenReview(repo, await putJson(repo, version + '/' + key + '.json', { workItemId: work.workItemId, version }));
    }
    await putJson(repo, workPath, work);
    await putJson(repo, args.manifestPath, { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V4', kind,
      reviewId: 'acceptance', title: '模块体验', mode: 'all', items: [{ id: 'actual', title: '实际运行入口' }],
      evidenceRef: work.evidenceRef, productionGroupsRef: work.productionGroupsRef });
    return callStage5ReviewTool(repo, 'show_stage5_review', args);
  }
  const first = await show('first');
  const submitted = await callStage5ReviewTool(repo, 'submit_stage5_review', { token: first.token,
    decision: 'REJECTED', feedback: '调整提交后的响应' });
  const wrapped = await attachWorkshopContinuation('submit_stage5_review', {}, { structuredContent: submitted });
  const { workItemPath, requestId } = wrapped.structuredContent.workshopContinuation;
  const claim = await callWorkshopContinuation('claim_workshop_continuation', { requestId, claimId: randomUUID() });
  assert.equal(claim.intent, 'revise');
  work.evidenceRoot += '-revision-2';
  const revision = await show('second');
  const previous = { workItemPath, requestId, claimId: claim.claimId };
  const response = await attachWorkshopContinuationReceipt(repo, 'show_stage5_review', args, previous,
    { _meta: { ui: STAGE5_REVIEW_UI }, structuredContent: revision });
  const receipt = response.structuredContent.continuationReceipt;
  assert.equal((await callWorkshopContinuation('ack_workshop_continuation_opened', receipt)).status, 'opened');
});

test('立项构想及关键决定原图随各自稿件绑定，图件替换使旧令牌和已签发决定失效', async (t) => {
  const { repo, workPath } = await fixture(t, 'PROJECT');
  const conceptText = '首页 → 选择规格 → 确认\n\n[审阅图源文件](../art/order.drawio)\n[审阅图预览](../art/order.png)';
  const conceptPath = await put(repo, 'docs/concept.md', conceptText);
  const preview = 'art/order.png';
  const source = await put(repo, 'art/order.drawio', '<mxfile><diagram>下单</diagram></mxfile>');
  const scope = { workItemPath: workPath };
  /** 从公开工具进入，核对图解与普通内联文稿都不创建新一轮决定。 */
  const show = (args) => callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', { ...scope, ...args });
  /** 只有用户点击当前稿件的确认动作，才可签发本轮决定。 */
  const approve = (token) => callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', { token, decision: 'APPROVED' });
  await assert.rejects(show({ conceptText }), /Markdown 文件/u);
  const inline = await show({ conceptText: '创建订单 → 确认付款' });
  assert.equal(inline.reviewDiagram, undefined);
  await put(repo, preview, syntheticDesignPng('原稿', 6, 6));
  const first = await show({ conceptPath });
  assert.equal(first.reviewDiagram.title, '立项构想图');
  assert.equal(first.reviewDiagram.sourceRef.path, source);
  await put(repo, preview, syntheticDesignPng('加入配送', 6, 6));
  await assert.rejects(approve(first.token));
  const updated = await show({ conceptPath });
  assert.notEqual(updated.reviewVersion, first.reviewVersion);
  const approval = await approve(updated.token);
  const record = JSON.parse(await readFile(join(repo, approval.decisionRef.path), 'utf8'));
  assert.deepEqual(record.basis.reviewDiagram.previewRef, updated.reviewDiagram.previewRef);
  const critical = await show({ kind: 'critical-decisions', conceptPath });
  assert.equal(critical.reviewDiagram.title, '关键决定图');
  const grilling = await projectGrillingFixture(repo, workPath, approval);
  await put(repo, source, '<mxfile><diagram>另一个设计</diagram></mxfile>');
  await assert.rejects(approve(critical.token));
  await assert.rejects(advanceProjectReviewStage(repo, { ...scope, ...grilling, decisionRef: approval.decisionRef }),
    /当前轮次已通过|来源已变化|图源文件/u);
});

/** 设计退回按产品类型排查，冻结稿拆件只遵循还原规则。 */
test('游戏返修检查结构，应用返修定位受阻步骤，运行偏差先修装配', () => {
  const work = { stack: 'unity', stageId: 'scene-production', workItemType: 'SCENE', visual: { stage: 'V2', designRoute: 'game-ui' } };
  const record = { stage: 'V2', kind: 'formal-design', reviewId: 'visual-target' };
  const entry = { node: 'scene-production/V2/formal-design', source: {}, intent: 'revise' };
  assert.match(continuationInstruction(entry, work, record), /先查构图.*轮廓.*配色.*不默认增加装饰/);
  assert.doesNotMatch(continuationInstruction({ ...entry, intent: 'advance' }, work, record), /先查构图/);
  const app = { ...work, stack: 'flutter', workItemType: 'PAGE', visual: { stage: 'V2' } };
  assert.doesNotMatch(continuationInstruction(entry, app, record), /先查构图/);
  assert.match(continuationInstruction(entry, app, record), /定位受阻步骤.*保留必要条件/);
  assert.doesNotMatch(continuationInstruction({ ...entry, intent: 'advance' }, app, record), /定位受阻步骤/);
  const feedback = { ...entry, node: 'scene-production/V4/runtime-acceptance' };
  assert.match(continuationInstruction(feedback, { ...work, visual: { stage: 'V4' } }, {}), /先修装配.*先查构图/);
  assert.match(continuationInstruction(feedback, { ...app, visual: { stage: 'V4' } }, {}), /先修装配.*定位受阻步骤/);
});

test('范围卡的继续指令区分批准、暂缓、取消和退回，收尾退回不要求重做已验收模块', () => {
  const work = { stageId: 'scene-production', moduleStage: 'V1', globalState: 'PROPOSAL', workItemType: 'MODULE', stack: 'phaser' };
  const entry = { node: 'scene-production/V1/content-plan', source: { path: 'approval.json' }, intent: 'advance' };
  assert.match(continuationInstruction(entry, work, { selectedId: 'approve' }), /本批范围已确认.*module-plan/);
  for (const [selectedId, expected] of [['defer', '已暂缓'], ['cancel', '已取消']]) {
    const instruction = continuationInstruction(entry, work, { selectedId });
    assert.ok(instruction.includes(expected));
    assert.doesNotMatch(instruction, /持续设计|进入 V2/);
  }
  assert.match(continuationInstruction({ ...entry, intent: 'revise' }, work, {}), /尚未获准.*重新送审/);
  const close = { ...entry, node: 'scene-production/V4/version-scope' };
  const finished = { ...work, moduleStage: 'V4', globalState: 'COMPLETE' };
  assert.match(continuationInstruction(close, finished, {}), /阶段 6.*阶段 7/);
  assert.match(continuationInstruction({ ...close, intent: 'revise' }, finished, {}), /保留已验收内容/);
});
